import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { zipArchive } from '@moonshot-ai/testkit/fixtures';
import { createGithubSkillInstaller, parseSkillSource } from '../../../src/main/system/github-skills';

const skill = (name: string, description: string) => `---\nname: ${name}\ndescription: "${description}"\n---\n\n# ${name}\n`;
const archive = zipArchive({
  'skills-main/README.md': '# repo',
  'skills-main/skills/report/SKILL.md': skill('report', '研报写作'),
  'skills-main/skills/report/scripts/check.py': 'print(1)',
  'skills-main/skills/notes/SKILL.md': skill('notes', '纪要整理'),
  'skills-main/node_modules/ignored/SKILL.md': skill('ignored', 'should be skipped'),
});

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

describe('GitHub skill installer', () => {
  it('lists skills from the repository archive and installs only the selected ones', async () => {
    await mkdir(join(skillsRoot, 'notes'), { recursive: true });
    const installer = createGithubSkillInstaller({ skillsRoot, fetchImpl });
    const inspection = await installer.inspect('acme/skills');
    expect(fetchImpl).toHaveBeenCalledWith('https://codeload.github.com/acme/skills/zip/HEAD', expect.anything());
    expect(inspection.repo).toBe('acme/skills');
    expect(inspection.skills.map(({ name, description, installed }) => ({ name, description, installed })).toSorted((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'notes', description: '纪要整理', installed: true },
      { name: 'report', description: '研报写作', installed: false },
    ]);
    const report = inspection.skills.find((item) => item.name === 'report')!;
    expect(await installer.install(inspection.inspectionId, [report.dir])).toEqual(['report']);
    expect(await readFile(join(skillsRoot, 'report', 'scripts', 'check.py'), 'utf8')).toBe('print(1)');
    await expect(installer.install(inspection.inspectionId, [report.dir])).rejects.toThrow('已过期');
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

  it('reports download failures with the repository name', async () => {
    fetchImpl.mockResolvedValue(new Response('missing', { status: 404, statusText: 'Not Found' }));
    const installer = createGithubSkillInstaller({ skillsRoot, fetchImpl });
    await expect(installer.inspect('acme/missing')).rejects.toThrow('无法下载 acme/missing');
  });
});
