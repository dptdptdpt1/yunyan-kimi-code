// @vitest-environment jsdom
import { computed, createApp, h, nextTick, ref, type App } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createKimiI18n } from '@moonshot-ai/app-i18n';
import type { AppSkill } from '@moonshot-ai/app-core/api';

const mocks = vi.hoisted(() => ({ client: {} as Record<string, unknown>, loadSession: vi.fn(), loadWorkspace: vi.fn() }));
vi.mock('@moonshot-ai/app-client/composables', async (importOriginal) => ({
  ...await importOriginal<typeof import('@moonshot-ai/app-client/composables')>(),
  useWorkspaceViews: () => mocks.client,
}));
vi.mock('@moonshot-ai/app-client/client', () => ({ useKimiWebClient: () => mocks.client }));
vi.mock('@moonshot-ai/app-client/stores', () => ({ modelsStore: () => ({ loadSkillsForSession: mocks.loadSession, loadSkillsForWorkspace: mocks.loadWorkspace }) }));
import { useConfirmDialog } from '@moonshot-ai/app-client/composables';
import WorkSkillsView from './WorkSkillsView.vue';

let app: App | undefined;
let host: HTMLDivElement;
const sessionId = ref<string | null>(null);
const workspaceId = ref<string | null>('workspace');
const skills = ref<AppSkill[]>([]);
const openFile = vi.fn();
async function settle(): Promise<void> {
  for (let index = 0; index < 6; index += 1) await nextTick();
}
async function mount(): Promise<void> {
  app = createApp({ render: () => h(WorkSkillsView, { onOpenFile: openFile }) });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await settle();
}
beforeEach(() => {
  mocks.loadWorkspace.mockReset().mockResolvedValue(true);
  mocks.loadSession.mockReset().mockResolvedValue(true);
  openFile.mockReset();
  sessionId.value = null;
  workspaceId.value = 'workspace';
  skills.value = [
    { name: 'research', description: 'Project research', path: '/project/SKILL.md', source: 'project' },
    { name: 'research', description: 'Global research', path: '/global/SKILL.md', source: 'user' },
  ];
  mocks.client = { activeSessionId: sessionId, activeWorkspaceId: workspaceId, skills: computed(() => skills.value) };
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => { app?.unmount(); host.remove(); document.body.innerHTML = ''; });

it('labels plugin skills with the plugin they came from', async () => {
  skills.value = [{ name: 'valuation', description: '', path: '/Users/example/.kimi-code/plugins/managed/yunyan-valuation/skills/valuation/SKILL.md', source: 'plugin' }];
  await mount();
  expect(host.querySelector('.skill-card')?.textContent).toContain('来自插件 yunyan-valuation');
});

it('shows the SKILL.md of an installed skill directly in its details', async () => {
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const desktop = {
    getSkillsRoot: vi.fn(async () => '/Users/example/.kimi-code/skills'),
    inspectGithubSkills: vi.fn(), installGithubSkills: vi.fn(), removeSkill: vi.fn(), openExternal: vi.fn(),
    readSkillDocument: vi.fn(async () => '---\nname: research\n---\n# 研究流程\n\n先确认口径。'),
  };
  Object.assign(window, { kimiDesktop: desktop });
  try {
    await mount();
    const global = [...host.querySelectorAll<HTMLButtonElement>('.skills-categories button')].find((button) => button.textContent === '全局')!;
    global.click();
    await settle();
    host.querySelector<HTMLButtonElement>('.skill-card')!.click();
    await settle();
    expect(desktop.readSkillDocument).toHaveBeenCalledWith('/global/SKILL.md');
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    await vi.waitFor(() => expect(dialog.querySelector('.skill-preview-body')?.textContent).toContain('研究流程'));
    expect(dialog.querySelector('.skill-preview-body')?.textContent).not.toContain('name: research');
  } finally {
    Reflect.deleteProperty(window, 'kimiDesktop');
    vi.unstubAllGlobals();
  }
});

it('browses same-name skills by source, searches and opens the selected source file', async () => {
  await mount();
  expect(mocks.loadWorkspace).toHaveBeenCalledWith('workspace', { signal: expect.any(AbortSignal) });
  expect(host.querySelectorAll('.skill-card')).toHaveLength(2);
  const global = [...host.querySelectorAll<HTMLButtonElement>('.skills-categories button')].find((button) => button.textContent === '全局')!;
  global.click();
  await settle();
  expect(host.querySelectorAll('.skill-card')).toHaveLength(1);
  host.querySelector<HTMLButtonElement>('.skill-card')!.click();
  await settle();
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain('/global/SKILL.md');
  [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === '查看源文件')!.click();
  expect(openFile).toHaveBeenCalledWith('/global/SKILL.md');
  [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === '关闭')!.click();
  await settle();
  const input = host.querySelector<HTMLInputElement>('input')!;
  input.value = 'absent';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  expect(host.textContent).toContain('没有找到相关技能');
});

it('shows load failures and reloads the active session without hiding errors behind an empty state', async () => {
  sessionId.value = 'session';
  skills.value = [];
  mocks.loadSession.mockResolvedValueOnce(false);
  await mount();
  expect(mocks.loadWorkspace).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('加载失败');
  expect(host.textContent).not.toContain('暂无可用技能');
  host.querySelector<HTMLButtonElement>('[aria-label="重新加载技能"]')!.click();
  await settle();
  expect(mocks.loadSession).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain('暂无可用技能');
});

it('cancels obsolete loads when the selected workspace changes', async () => {
  let finish: (value: boolean) => void = () => {};
  mocks.loadWorkspace.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finish = resolve; }));
  await mount();
  const options = mocks.loadWorkspace.mock.calls[0]![1] as { signal: AbortSignal };
  workspaceId.value = 'new-workspace';
  await settle();
  expect(options.signal.aborted).toBe(true);
  finish(false);
  await settle();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(mocks.loadWorkspace).toHaveBeenLastCalledWith('new-workspace', { signal: expect.any(AbortSignal) });
});

it('asks for a project when no skill scope is selected', async () => {
  workspaceId.value = null;
  await mount();
  expect(host.textContent).toContain('选择项目或会话');
  expect(mocks.loadWorkspace).not.toHaveBeenCalled();
});

it('does not offer a filesystem preview for embedded builtin skills', async () => {
  skills.value = [{ name: 'builtin', description: 'Embedded skill', path: 'builtin://builtin', source: 'builtin' }];
  await mount();
  host.querySelector<HTMLButtonElement>('.skill-card')!.click();
  await settle();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('内置技能随应用提供');
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain('查看源文件');
});

it('browses a skill source, previews a skill and adds it after trusting the source once', async () => {
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  localStorage.clear();
  const catalog = (repo: string) => ({ inspectionId: `inspection-${repo}`, repo, via: 'jsdelivr' as const, skills: [
    { dir: 'skills/report', name: 'report', description: '研报写作', installed: false, content: '---\nname: report\n---\n# 研报写作指南\n\n先读年报。', files: ['SKILL.md', 'scripts/check.py'] },
    { dir: 'skills/notes', name: 'notes', description: '纪要整理', installed: true, content: '# 纪要', files: ['SKILL.md'] },
  ] });
  const desktop = {
    getSkillsRoot: vi.fn(async () => '/Users/example/.kimi-code/skills'),
    inspectGithubSkills: vi.fn(async (source: string) => catalog(source)),
    installGithubSkills: vi.fn(async () => ['report']),
    removeSkill: vi.fn(),
    openExternal: vi.fn(async () => {}),
  };
  Object.assign(window, { kimiDesktop: desktop });
  try {
    await mount();
    [...host.querySelectorAll<HTMLButtonElement>('.skills-views button')].find((item) => item.textContent === '发现')!.click();
    await settle();
    expect(desktop.inspectGithubSkills).toHaveBeenCalledWith('laolaoshiren/claude-code-skills-zh');
    expect(host.querySelector('.discover-select .ui-select__value-text')?.textContent).toBe('中文技能精选');
    const cards = [...host.querySelectorAll<HTMLButtonElement>('.discover .skill-card')];
    expect(cards.map((card) => card.querySelector('.skill-installed')?.textContent ?? '')).toEqual(['', '已添加']);
    cards[0]!.click();
    await settle();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    await vi.waitFor(() => expect(dialog.querySelector('.skill-preview-body')?.textContent).toContain('研报写作指南'));
    expect(dialog.querySelector('.skill-preview-body')?.textContent).not.toContain('name: report');
    expect(dialog.textContent).toContain('这个技能附带 1 个脚本（scripts/check.py）');
    const add = () => [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((item) => ['添加', '已添加'].includes(item.textContent?.trim() ?? ''))!;
    add().click();
    await settle();
    expect(useConfirmDialog().current.value?.title).toBe('信任来自「中文技能精选」的技能？');
    expect(desktop.installGithubSkills).not.toHaveBeenCalled();
    useConfirmDialog().settle(true);
    await settle();
    expect(desktop.installGithubSkills).toHaveBeenCalledWith('inspection-laolaoshiren/claude-code-skills-zh', ['skills/report']);
    expect(host.querySelector('.skills-notice')?.textContent).toBe('已添加技能：report');
    expect(add().textContent?.trim()).toBe('已添加');
    expect(add().disabled).toBe(true);
    expect(JSON.parse(localStorage.getItem('yunyan.trustedSkillSources')!)).toEqual(['laolaoshiren/claude-code-skills-zh']);
    [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('在 GitHub 查看'))!.click();
    expect(desktop.openExternal).toHaveBeenCalledWith('https://github.com/laolaoshiren/claude-code-skills-zh/tree/HEAD/skills/report');
  } finally {
    Reflect.deleteProperty(window, 'kimiDesktop');
    vi.unstubAllGlobals();
  }
});

it('adds and remembers a custom skill source only after it can be read', async () => {
  localStorage.clear();
  const desktop = {
    getSkillsRoot: vi.fn(async () => '/Users/example/.kimi-code/skills'),
    inspectGithubSkills: vi.fn(async (source: string) => {
      if (source === 'acme/missing') throw new Error("Error invoking remote method 'kimi:skills-inspect': Error: 无法下载 acme/missing");
      return { inspectionId: `inspection-${source}`, repo: source, via: 'github' as const, skills: [{ dir: 'report', name: 'report', description: '', installed: false, content: '# report', files: ['SKILL.md'] }] };
    }),
    installGithubSkills: vi.fn(),
    removeSkill: vi.fn(),
    openExternal: vi.fn(async () => {}),
  };
  Object.assign(window, { kimiDesktop: desktop });
  try {
    await mount();
    [...host.querySelectorAll<HTMLButtonElement>('.skills-views button')].find((item) => item.textContent === '发现')!.click();
    await settle();
    [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === '管理来源')!.click();
    await settle();
    const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
    const submit = async (value: string) => {
      const input = dialog()!.querySelector<HTMLInputElement>('[aria-label="添加技能源"]')!;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
      dialog()!.querySelector<HTMLFormElement>('.discover-add')!.dispatchEvent(new Event('submit', { cancelable: true }));
      await settle();
    };
    await submit('acme/missing');
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe('无法下载 acme/missing');
    expect(localStorage.getItem('yunyan.skillSources')).toBeNull();
    await submit('acme/skills');
    expect(dialog()).toBeNull();
    expect(JSON.parse(localStorage.getItem('yunyan.skillSources')!)).toEqual(['acme/skills']);
    expect(host.querySelector('.discover-select .ui-select__value-text')?.textContent).toBe('acme/skills');
    expect(host.querySelectorAll('.discover .skill-card')).toHaveLength(1);
  } finally {
    Reflect.deleteProperty(window, 'kimiDesktop');
  }
});

it('explains when the skills folder cannot be read instead of silently hiding removal', async () => {
  skills.value = [{ name: 'report', description: '研报写作', path: '/Users/example/.kimi-code/skills/report/SKILL.md', source: 'user' }];
  const desktop = {
    getSkillsRoot: vi.fn(async () => { throw new Error("Error invoking remote method 'skills:root': Error: EACCES"); }),
    inspectGithubSkills: vi.fn(),
    installGithubSkills: vi.fn(),
    removeSkill: vi.fn(),
    openExternal: vi.fn(),
  };
  Object.assign(window, { kimiDesktop: desktop });
  try {
    await mount();
    await settle();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('无法读取技能目录，已添加的技能暂时不能删除：EACCES');
  } finally {
    Reflect.deleteProperty(window, 'kimiDesktop');
  }
});
