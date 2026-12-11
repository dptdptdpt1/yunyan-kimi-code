import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { downloadZip, extractZip } from '@moonshot-ai/agent-core-v2/app/plugin/archive';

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
}

export interface SkillInspection {
  inspectionId: string;
  repo: string;
  skills: FoundSkill[];
}

const MAX_SCAN_DEPTH = 6;
const SKIPPED_DIRS = new Set(['.git', 'node_modules', '.github']);
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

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

function within(root: string, target: string): boolean {
  return target === root || target.startsWith(root + sep);
}

export function createGithubSkillInstaller(deps: { skillsRoot: string; fetchImpl?: typeof fetch }) {
  const inspections = new Map<string, { root: string; tempDir: string; skills: Map<string, { path: string; name: string }> }>();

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

  return {
    async inspect(input: string): Promise<SkillInspection> {
      for (const id of Array.from(inspections.keys())) await discard(id);
      const source = parseSkillSource(input);
      const url = `https://codeload.github.com/${source.owner}/${source.repo}/zip/${encodeURIComponent(source.ref ?? 'HEAD')}`;
      const buffer = await downloadZip(url, undefined, deps.fetchImpl).catch((error: unknown) => {
        throw new Error(`无法下载 ${source.owner}/${source.repo}：${error instanceof Error ? error.message : String(error)}`, { cause: error });
      });
      const tempDir = await mkdtemp(join(tmpdir(), 'yunyan-skills-'));
      try {
        const extracted = await extractZip(buffer, tempDir);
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
          const key = relative(extracted, dir) || '.';
          skills.set(key, { path: dir, name });
          result.push({ dir: key, name, description: frontmatterField(markdown, 'description') ?? '', installed: installed.has(name) });
        }
        const inspectionId = randomUUID();
        inspections.set(inspectionId, { root: extracted, tempDir, skills });
        return { inspectionId, repo: `${source.owner}/${source.repo}`, skills: result };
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
      await mkdir(deps.skillsRoot, { recursive: true });
      for (const skill of selected) {
        await cp(skill.path, join(deps.skillsRoot, skill.name), { recursive: true, errorOnExist: true, force: false });
      }
      await discard(inspectionId);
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
