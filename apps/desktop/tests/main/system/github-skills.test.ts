import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { zipArchive } from '@moonshot-ai/testkit/fixtures';
import { createGithubSkillInstaller, parseAdvertisedRefs, parseSkillSource, readSkillDocument } from '../../../src/main/system/github-skills';

const skill = (name: string, description: string) => `---\nname: ${name}\ndescription: "${description}"\n---\n\n# ${name}\n`;
const archive = zipArchive({
  'skills-main/README.md': '# repo',
  'skills-main/skills/report/SKILL.md': skill('report', '研报写作'),
  'skills-main/skills/report/scripts/check.py': 'print(1)',
  'skills-main/skills/notes/SKILL.md': skill('notes', '纪要整理'),
  'skills-main/node_modules/ignored/SKILL.md': skill('ignored', 'should be skipped'),
});

const commit = 'c82f95bc9d46711013adb11f692bcd915f559ce0';
const otherCommit = '1111111111111111111111111111111111111111';
const pkt = (line: string) => `${(line.length + 4).toString(16).padStart(4, '0')}${line}`;
const advertisement = `${pkt('# service=git-upload-pack\n')}0000${pkt(`${commit} HEAD\0multi_ack symref=HEAD:refs/heads/main\n`)}${pkt(`${commit} refs/heads/main\n`)}${pkt(`${otherCommit} refs/tags/v1^{}\n`)}0000`;
const mirrorFiles: Record<string, string> = {
  '/README.md': '# repo',
  '/skills/report/SKILL.md': skill('report', '研报写作'),
  '/skills/report/scripts/check.py': 'print(1)',
  '/skills/notes/SKILL.md': skill('notes', '纪要整理'),
};
const sha256 = (text: string) => createHash('sha256').update(text).digest('base64');

const urlOf = (input: Parameters<typeof fetch>[0]) => typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
const cdnUrls = (mock: ReturnType<typeof vi.fn<typeof fetch>>) => mock.mock.calls.map(([input]) => urlOf(input)).filter((url) => url.startsWith('https://cdn.jsdelivr.net/'));

function mirrorFetch(overrides: { listing?: Record<string, string>; corrupt?: string } = {}) {
  return vi.fn<typeof fetch>(async (input) => {
    const url = urlOf(input);
    if (url === 'https://github.com/acme/skills.git/info/refs?service=git-upload-pack') return new Response(advertisement);
    if (url === `https://data.jsdelivr.com/v1/packages/gh/acme/skills@${commit}?structure=flat`) {
      const files = Object.entries(overrides.listing ?? mirrorFiles).map(([name, content]) => ({ name, hash: sha256(content), size: content.length }));
      return Response.json({ type: 'gh', name: 'acme/skills', version: commit, files });
    }
    const prefix = `https://cdn.jsdelivr.net/gh/acme/skills@${commit}`;
    if (url.startsWith(prefix)) {
      const name = decodeURIComponent(url.slice(prefix.length));
      return new Response(name === overrides.corrupt ? 'tampered' : mirrorFiles[name]);
    }
    if (url.startsWith('https://codeload.github.com/')) return new Response(Buffer.from(archive));
    return new Response('not found', { status: 404 });
  });
}

let home: string;
let skillsRoot: string;
const fetchImpl = vi.fn<typeof fetch>();

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'yunyan-skill-test-'));
  skillsRoot = join(home, 'skills');
  fetchImpl.mockReset().mockImplementation(async () => new Response(Buffer.from(archive)));
});
afterEach(async () => { await rm(home, { recursive: true, force: true }); });

describe('parseSkillSource', () => {
  it('accepts owner/repo shorthand, repo URLs and tree URLs with a sub path', () => {
    expect(parseSkillSource('anthropics/skills')).toEqual({ owner: 'anthropics', repo: 'skills' });
    expect(parseSkillSource('https://github.com/vercel-labs/agent-skills.git')).toEqual({ owner: 'vercel-labs', repo: 'agent-skills' });
    expect(parseSkillSource('https://github.com/acme/skills/tree/main/finance/report')).toEqual({ owner: 'acme', repo: 'skills', ref: 'main', path: 'finance/report' });
  });

  it('rejects non-GitHub hosts and unsupported GitHub pages', () => {
    expect(() => parseSkillSource('https://gitlab.com/acme/skills')).toThrow('只支持从 GitHub');
    expect(() => parseSkillSource('https://github.com/acme/skills/issues/1')).toThrow('/tree/');
    expect(() => parseSkillSource('not a repo')).toThrow('owner/repo');
  });
});

describe('readSkillDocument', () => {
  it('reads only files named SKILL.md', async () => {
    await mkdir(join(skillsRoot, 'report'), { recursive: true });
    await writeFile(join(skillsRoot, 'report', 'SKILL.md'), '# 研报');
    await writeFile(join(skillsRoot, 'report', 'secret.txt'), 'secret');
    expect(await readSkillDocument(join(skillsRoot, 'report', 'SKILL.md'))).toBe('# 研报');
    await expect(readSkillDocument(join(skillsRoot, 'report', 'secret.txt'))).rejects.toThrow('只能读取技能的 SKILL.md');
    await expect(readSkillDocument('report/SKILL.md')).rejects.toThrow('只能读取技能的 SKILL.md');
  });
});

describe('parseAdvertisedRefs', () => {
  it('reads commits for HEAD, branches and peeled tags from a git ref advertisement', () => {
    const refs = parseAdvertisedRefs(advertisement);
    expect(refs.get('HEAD')).toBe(commit);
    expect(refs.get('refs/heads/main')).toBe(commit);
    expect(refs.get('refs/tags/v1^{}')).toBe(otherCommit);
  });
});

describe('GitHub skill installer', () => {
  it('lists skills from mirrored SKILL.md files and fetches the rest only for the selected skill', async () => {
    const mirror = mirrorFetch();
    const installer = createGithubSkillInstaller({ skillsRoot, fetchImpl: mirror });
    const inspection = await installer.inspect('acme/skills');
    expect(inspection.via).toBe('jsdelivr');
    expect(mirror.mock.calls.some(([input]) => urlOf(input).startsWith('https://codeload.github.com/'))).toBe(false);
    expect(inspection.skills.map((item) => item.name).toSorted()).toEqual(['notes', 'report']);
    const reportPreview = inspection.skills.find((item) => item.name === 'report')!;
    expect(reportPreview.content).toBe(mirrorFiles['/skills/report/SKILL.md']);
    expect(reportPreview.files).toEqual(['SKILL.md', 'scripts/check.py']);
    expect(cdnUrls(mirror).toSorted()).toEqual([
      `https://cdn.jsdelivr.net/gh/acme/skills@${commit}/skills/notes/SKILL.md`,
      `https://cdn.jsdelivr.net/gh/acme/skills@${commit}/skills/report/SKILL.md`,
    ]);
    const report = inspection.skills.find((item) => item.name === 'report')!;
    expect(await installer.install(inspection.inspectionId, [report.dir])).toEqual(['report']);
    expect(cdnUrls(mirror).at(-1)).toBe(`https://cdn.jsdelivr.net/gh/acme/skills@${commit}/skills/report/scripts/check.py`);
    expect(cdnUrls(mirror)).toHaveLength(3);
    expect(await readFile(join(skillsRoot, 'report', 'scripts', 'check.py'), 'utf8')).toBe('print(1)');
  });

  it('installs from GitHub when a selected skill file fails verification on the mirror', async () => {
    const mirror = mirrorFetch({ corrupt: '/skills/report/scripts/check.py' });
    const installer = createGithubSkillInstaller({ skillsRoot, fetchImpl: mirror });
    const inspection = await installer.inspect('acme/skills');
    expect(inspection.via).toBe('jsdelivr');
    const report = inspection.skills.find((item) => item.name === 'report')!;
    expect(await installer.install(inspection.inspectionId, [report.dir])).toEqual(['report']);
    expect(mirror).toHaveBeenCalledWith('https://codeload.github.com/acme/skills/zip/HEAD', expect.anything());
    expect(await readFile(join(skillsRoot, 'report', 'scripts', 'check.py'), 'utf8')).toBe('print(1)');
  });

  it('only fetches the requested folder from the mirror for tree URLs', async () => {
    const mirror = mirrorFetch();
    const installer = createGithubSkillInstaller({ skillsRoot, fetchImpl: mirror });
    const inspection = await installer.inspect('https://github.com/acme/skills/tree/main/skills/notes');
    expect(inspection.via).toBe('jsdelivr');
    expect(inspection.skills.map((item) => item.name)).toEqual(['notes']);
    const downloaded = cdnUrls(mirror);
    expect(downloaded).toEqual([`https://cdn.jsdelivr.net/gh/acme/skills@${commit}/skills/notes/SKILL.md`]);
  });

  it('switches to GitHub when a mirrored file does not match its published hash', async () => {
    const installer = createGithubSkillInstaller({ skillsRoot, fetchImpl: mirrorFetch({ corrupt: '/skills/report/SKILL.md' }) });
    const inspection = await installer.inspect('acme/skills');
    expect(inspection.via).toBe('github');
    expect(inspection.skills.map((item) => item.name).toSorted()).toEqual(['notes', 'report']);
  });


  it('lists skills from the repository archive and installs only the selected ones', async () => {
    await mkdir(join(skillsRoot, 'notes'), { recursive: true });
    const installer = createGithubSkillInstaller({ skillsRoot, fetchImpl });
    const inspection = await installer.inspect('acme/skills');
    expect(fetchImpl).toHaveBeenCalledWith('https://codeload.github.com/acme/skills/zip/HEAD', expect.anything());
    expect(inspection.via).toBe('github');
    expect(inspection.repo).toBe('acme/skills');
    expect(inspection.skills.find((item) => item.name === 'report')!.files).toEqual(['SKILL.md', 'scripts/check.py']);
    expect(inspection.skills.map(({ name, description, installed }) => ({ name, description, installed })).toSorted((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'notes', description: '纪要整理', installed: true },
      { name: 'report', description: '研报写作', installed: false },
    ]);
    const report = inspection.skills.find((item) => item.name === 'report')!;
    expect(await installer.install(inspection.inspectionId, [report.dir])).toEqual(['report']);
    expect(await readFile(join(skillsRoot, 'report', 'scripts', 'check.py'), 'utf8')).toBe('print(1)');
    await expect(installer.install(inspection.inspectionId, [report.dir])).rejects.toThrow('已存在名为“report”的技能');
  });

  it('refuses to overwrite an existing skill and only removes skills inside the skills folder', async () => {
    await mkdir(join(skillsRoot, 'report'), { recursive: true });
    await writeFile(join(skillsRoot, 'report', 'SKILL.md'), 'mine');
    const installer = createGithubSkillInstaller({ skillsRoot, fetchImpl });
    const inspection = await installer.inspect('acme/skills');
    const report = inspection.skills.find((item) => item.name === 'report')!;
    await expect(installer.install(inspection.inspectionId, [report.dir])).rejects.toThrow('已存在名为“report”的技能');
    expect(await readFile(join(skillsRoot, 'report', 'SKILL.md'), 'utf8')).toBe('mine');
    await expect(installer.remove(home)).rejects.toThrow('只能删除');
    await installer.remove(join(skillsRoot, 'report'));
    expect(await readdir(skillsRoot)).toEqual([]);
  });

  it('finds the folder of a tree URL inside the GitHub archive', async () => {
    const installer = createGithubSkillInstaller({ skillsRoot, fetchImpl });
    const inspection = await installer.inspect('https://github.com/acme/skills/tree/main/skills/notes');
    expect(inspection.via).toBe('github');
    expect(inspection.skills.map((item) => [item.name, item.dir])).toEqual([['notes', join('skills', 'notes')]]);
  });

  it('reports download failures with the repository name', async () => {
    fetchImpl.mockResolvedValue(new Response('missing', { status: 404, statusText: 'Not Found' }));
    const installer = createGithubSkillInstaller({ skillsRoot, fetchImpl });
    await expect(installer.inspect('acme/missing')).rejects.toThrow('无法下载 acme/missing：国内镜像（jsDelivr）读取仓库最新版本失败：HTTP 404；GitHub Failed to download zip: HTTP 404');
  });
});
