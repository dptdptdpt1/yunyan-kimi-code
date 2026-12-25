import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { downloadZip, extractZip } from '@moonshot-ai/agent-core-v2/features/plugin/app/archive';

export interface SkillRepoSource {
  owner: string;
  repo: string;
  ref?: string;
  path?: string;
}

export interface FoundSkill {
  dir: string;
  name: string;
  description: string;
  installed: boolean;
  content: string;
  files: string[];
}

export type SkillDownloadSource = 'jsdelivr' | 'github';

export interface SkillInspection {
  inspectionId: string;
  repo: string;
  via: SkillDownloadSource;
  skills: FoundSkill[];
}

interface MirrorFile {
  name: string;
  hash: string;
  size: number;
}

const MAX_SCAN_DEPTH = 6;
const SKIPPED_DIRS = new Set(['.git', 'node_modules', '.github']);
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const COMMIT_SHA = /^[0-9a-f]{40}$/i;
const MIRROR_REQUEST_TIMEOUT_MS = 60_000;
const MIRROR_CONCURRENCY = 8;

export function parseSkillSource(input: string): SkillRepoSource {
  const value = input.trim().replace(/\.git$/, '').replace(/\/+$/, '');
  const shorthand = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(value);
  if (shorthand) return { owner: shorthand[1]!, repo: shorthand[2]! };
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('请输入 GitHub 仓库，例如 owner/repo 或 https://github.com/owner/repo'); }
  if (url.protocol !== 'https:' || (url.hostname !== 'github.com' && url.hostname !== 'www.github.com')) {
    throw new Error('目前只支持从 GitHub 仓库添加技能');
  }
  const [owner, repo, kind, ref, ...rest] = url.pathname.split('/').filter(Boolean);
  if (!owner || !repo) throw new Error('GitHub 地址缺少仓库名，例如 https://github.com/owner/repo');
  if (kind === undefined) return { owner, repo };
  if (kind !== 'tree' || !ref) throw new Error('只支持仓库首页或 /tree/<分支>/<目录> 形式的 GitHub 地址');
  return { owner, repo, ref, ...(rest.length ? { path: rest.join('/') } : {}) };
}

function frontmatterField(markdown: string, field: string): string | undefined {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1];
  const line = block?.split(/\r?\n/).find((item) => item.startsWith(`${field}:`));
  const value = line?.slice(field.length + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
  return value || undefined;
}

async function findSkillDirs(dir: string, depth: number, found: string[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  if (entries.some((entry) => entry.isFile() && entry.name === 'SKILL.md')) {
    found.push(dir);
    return;
  }
  if (depth >= MAX_SCAN_DEPTH) return;
  for (const entry of entries) {
    if (entry.isDirectory() && !SKIPPED_DIRS.has(entry.name)) await findSkillDirs(join(dir, entry.name), depth + 1, found);
  }
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .toSorted();
}

function sourceKey(source: SkillRepoSource): string {
  return `${source.owner}/${source.repo}@${source.ref ?? ''}:${source.path ?? ''}`.toLowerCase();
}

function within(root: string, target: string): boolean {
  return target === root || target.startsWith(root + sep);
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function fetchOk(fetchImpl: typeof fetch, url: string, label: string): Promise<Response> {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(MIRROR_REQUEST_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${label}失败：HTTP ${response.status}`);
  return response;
}

export function parseAdvertisedRefs(text: string): Map<string, string> {
  const refs = new Map<string, string>();
  let position = 0;
  while (position + 4 <= text.length) {
    const length = Number.parseInt(text.slice(position, position + 4), 16);
    if (!Number.isFinite(length)) break;
    if (length === 0) {
      position += 4;
      continue;
    }
    const match = /^([0-9a-f]{40}) ([^\0\n]+)/.exec(text.slice(position + 4, position + length));
    if (match) refs.set(match[2]!, match[1]!);
    position += length;
  }
  return refs;
}

async function resolveCommit(source: SkillRepoSource, fetchImpl: typeof fetch): Promise<string> {
  if (source.ref && COMMIT_SHA.test(source.ref)) return source.ref.toLowerCase();
  const response = await fetchOk(fetchImpl, `https://github.com/${source.owner}/${source.repo}.git/info/refs?service=git-upload-pack`, '读取仓库最新版本');
  const refs = parseAdvertisedRefs(await response.text());
  const candidates = source.ref ? [`refs/heads/${source.ref}`, `refs/tags/${source.ref}^{}`, `refs/tags/${source.ref}`] : ['HEAD'];
  const commit = candidates.map((name) => refs.get(name)).find((value) => value !== undefined);
  if (!commit) throw new Error(source.ref ? `仓库中找不到分支或标签 ${source.ref}` : '无法确定仓库的默认分支');
  return commit;
}

function isMirrorFile(value: unknown): value is MirrorFile {
  const file = value as Partial<MirrorFile> | null;
  return typeof file === 'object' && file !== null && typeof file.name === 'string' && file.name.startsWith('/')
    && typeof file.hash === 'string' && typeof file.size === 'number';
}

interface MirrorSnapshot {
  root: string;
  filesIn(dir: string): string[];
  fetchFolders(dirs: string[]): Promise<void>;
}

async function openMirror(source: SkillRepoSource, fetchImpl: typeof fetch, targetDir: string): Promise<MirrorSnapshot> {
  const commit = await resolveCommit(source, fetchImpl);
  const listing: unknown = await (await fetchOk(fetchImpl, `https://data.jsdelivr.com/v1/packages/gh/${source.owner}/${source.repo}@${commit}?structure=flat`, '读取镜像文件列表')).json();
  const files: unknown = (listing as { files?: unknown } | null)?.files;
  if (!Array.isArray(files) || !files.every(isMirrorFile)) throw new Error('镜像文件列表格式无效');
  const prefix = source.path ? `/${source.path}/` : '/';
  const available = files.filter((file) => file.name.startsWith(prefix));
  if (!available.length) throw new Error(source.path ? `镜像中找不到目录 ${source.path}` : '镜像中没有文件');
  const root = join(targetDir, `${source.repo}-${commit}`);
  const fetched = new Set<string>();

  async function downloadFile(file: MirrorFile): Promise<void> {
    const target = join(root, ...file.name.slice(1).split('/'));
    if (!within(root, target)) throw new Error(`镜像文件路径无效：${file.name}`);
    const path = file.name.split('/').map(encodeURIComponent).join('/');
    const response = await fetchOk(fetchImpl, `https://cdn.jsdelivr.net/gh/${source.owner}/${source.repo}@${commit}${path}`, `下载 ${file.name} `);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(bytes).digest('base64') !== file.hash) throw new Error(`镜像文件校验失败：${file.name}`);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
    fetched.add(file.name);
  }

  async function fetchFiles(wanted: MirrorFile[]): Promise<void> {
    const queue = wanted.filter((file) => !fetched.has(file.name));
    async function worker(): Promise<void> {
      for (let file = queue.shift(); file; file = queue.shift()) {
        try {
          await downloadFile(file);
        } catch (error) {
          queue.length = 0;
          throw error;
        }
      }
    }
    const results = await Promise.allSettled(Array.from({ length: Math.min(MIRROR_CONCURRENCY, queue.length) }, worker));
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
  }

  await fetchFiles(available.filter((file) => file.name.endsWith('/SKILL.md')));
  return {
    root,
    filesIn: (dir) => available.filter((file) => file.name.startsWith(dir === '' ? '/' : `/${dir}/`)).map((file) => file.name.slice(dir === '' ? 1 : dir.length + 2)),
    fetchFolders: (dirs) => fetchFiles(available.filter((file) => dirs.some((dir) => dir === '' || file.name.startsWith(`/${dir}/`)))),
  };
}

const MAX_SKILL_DOCUMENT_BYTES = 1024 * 1024;

export async function readSkillDocument(path: string): Promise<string> {
  if (!isAbsolute(path) || basename(path) !== 'SKILL.md') throw new Error('只能读取技能的 SKILL.md');
  const target = await realpath(path);
  if (basename(target) !== 'SKILL.md') throw new Error('只能读取技能的 SKILL.md');
  const info = await stat(target);
  if (!info.isFile()) throw new Error('SKILL.md 不是文件');
  if (info.size > MAX_SKILL_DOCUMENT_BYTES) throw new Error('SKILL.md 超过 1 MB，请查看源文件');
  return readFile(target, 'utf8');
}

export function createGithubSkillInstaller(deps: { skillsRoot: string; fetchImpl?: typeof fetch }) {
  const inspections = new Map<string, { key: string; source: SkillRepoSource; root: string; tempDir: string; mirror?: MirrorSnapshot; skills: Map<string, { path: string; name: string }> }>();

  async function discard(id: string): Promise<void> {
    const inspection = inspections.get(id);
    inspections.delete(id);
    if (inspection) await rm(inspection.tempDir, { recursive: true, force: true });
  }

  async function installedNames(): Promise<Set<string>> {
    try {
      return new Set((await readdir(deps.skillsRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set();
      throw error;
    }
  }

  async function downloadFromGithub(source: SkillRepoSource, tempDir: string): Promise<string> {
    const url = `https://codeload.github.com/${source.owner}/${source.repo}/zip/${encodeURIComponent(source.ref ?? 'HEAD')}`;
    const buffer = await downloadZip(url, undefined, deps.fetchImpl);
    const destination = await extractZip(buffer, join(tempDir, 'github'));
    const entries = await readdir(destination, { withFileTypes: true });
    if (entries.length !== 1 || !entries[0]!.isDirectory()) throw new Error('GitHub 压缩包结构无效');
    return join(destination, entries[0]!.name);
  }

  async function download(source: SkillRepoSource, tempDir: string): Promise<{ extracted: string; mirror?: MirrorSnapshot }> {
    const mirrorDir = join(tempDir, 'mirror');
    let mirrorError: unknown;
    try {
      const mirror = await openMirror(source, deps.fetchImpl ?? fetch, mirrorDir);
      return { extracted: mirror.root, mirror };
    } catch (error) {
      mirrorError = error;
      await rm(mirrorDir, { recursive: true, force: true });
    }
    try {
      return { extracted: await downloadFromGithub(source, tempDir) };
    } catch (error) {
      throw new Error(`无法下载 ${source.owner}/${source.repo}：国内镜像（jsDelivr）${reason(mirrorError)}；GitHub ${reason(error)}`, { cause: error });
    }
  }

  return {
    async inspect(input: string): Promise<SkillInspection> {
      const source = parseSkillSource(input);
      const key = sourceKey(source);
      for (const [id, inspection] of Array.from(inspections)) {
        if (inspection.key === key) await discard(id);
      }
      const tempDir = await mkdtemp(join(tmpdir(), 'yunyan-skills-'));
      try {
        const { extracted, mirror } = await download(source, tempDir);
        const root = source.path ? join(extracted, source.path) : extracted;
        if (!within(extracted, root) || !(await stat(root).catch(() => undefined))?.isDirectory()) {
          throw new Error(`仓库中找不到目录 ${source.path}`);
        }
        const dirs: string[] = [];
        await findSkillDirs(root, 0, dirs);
        const installed = await installedNames();
        const skills = new Map<string, { path: string; name: string }>();
        const result: FoundSkill[] = [];
        for (const dir of dirs) {
          const markdown = await readFile(join(dir, 'SKILL.md'), 'utf8');
          const name = frontmatterField(markdown, 'name') ?? basename(dir);
          const relativeDir = relative(extracted, dir);
          const id = relativeDir || '.';
          const files = mirror ? mirror.filesIn(relativeDir.split(sep).join('/')) : await listFiles(dir);
          skills.set(id, { path: dir, name });
          result.push({ dir: id, name, description: frontmatterField(markdown, 'description') ?? '', installed: installed.has(name), content: markdown, files });
        }
        const inspectionId = randomUUID();
        inspections.set(inspectionId, { key, source, root: extracted, tempDir, ...(mirror ? { mirror } : {}), skills });
        return { inspectionId, repo: `${source.owner}/${source.repo}`, via: mirror ? 'jsdelivr' : 'github', skills: result };
      } catch (error) {
        await rm(tempDir, { recursive: true, force: true });
        throw error;
      }
    },

    async install(inspectionId: string, dirs: string[]): Promise<string[]> {
      const inspection = inspections.get(inspectionId);
      if (!inspection) throw new Error('技能列表已过期，请重新查找');
      const selected = dirs.map((dir) => {
        const skill = inspection.skills.get(dir);
        if (!skill) throw new Error(`未找到技能 ${dir}`);
        if (!SKILL_NAME.test(skill.name)) throw new Error(`技能名称“${skill.name}”不能用作文件夹名`);
        return skill;
      });
      const installed = await installedNames();
      const duplicate = selected.find((skill) => installed.has(skill.name));
      if (duplicate) throw new Error(`已存在名为“${duplicate.name}”的技能，请先删除后再安装`);
      let folders = selected.map((skill) => skill.path);
      const mirror = inspection.mirror;
      if (mirror) {
        const relativeDirs = folders.map((folder) => relative(mirror.root, folder));
        try {
          await mirror.fetchFolders(relativeDirs.map((dir) => dir.split(sep).join('/')));
        } catch (mirrorError) {
          const extracted = await downloadFromGithub(inspection.source, inspection.tempDir).catch((error: unknown) => {
            throw new Error(`下载技能文件失败：国内镜像（jsDelivr）${reason(mirrorError)}；GitHub ${reason(error)}`, { cause: error });
          });
          folders = relativeDirs.map((dir) => join(extracted, dir));
        }
      }
      await mkdir(deps.skillsRoot, { recursive: true });
      for (const [index, skill] of selected.entries()) {
        await cp(folders[index]!, join(deps.skillsRoot, skill.name), { recursive: true, errorOnExist: true, force: false });
      }
      return selected.map((skill) => skill.name);
    },

    async remove(skillDir: string): Promise<void> {
      const root = await realpath(deps.skillsRoot);
      const target = await realpath(skillDir);
      if (!within(root, target) || target === root || relative(root, target).includes(sep)) {
        throw new Error('只能删除通过云研添加的技能');
      }
      await rm(target, { recursive: true });
    },

    dispose(): Promise<void[]> {
      return Promise.all([...inspections.keys()].map(discard));
    },
  };
}
