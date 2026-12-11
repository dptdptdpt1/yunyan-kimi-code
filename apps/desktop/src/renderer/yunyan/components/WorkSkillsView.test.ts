// @vitest-environment jsdom
import { computed, createApp, h, nextTick, ref, type App } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createKimiI18n } from '@moonshot-ai/app-i18n';
import type { AppSkill } from '@moonshot-ai/app-core/api';

const mocks = vi.hoisted(() => ({ client: {} as Record<string, unknown>, loadSession: vi.fn(), loadWorkspace: vi.fn() }));
vi.mock('@moonshot-ai/app-client/client', () => ({ useKimiWebClient: () => mocks.client }));
vi.mock('@moonshot-ai/app-client/stores', () => ({ modelsStore: () => ({ loadSkillsForSession: mocks.loadSession, loadSkillsForWorkspace: mocks.loadWorkspace }) }));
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

it('adds selected skills from a GitHub source after the trust confirmation', async () => {
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  const desktop = {
    getSkillsRoot: vi.fn(async () => '/Users/example/.kimi-code/skills'),
    inspectGithubSkills: vi.fn(async () => ({ inspectionId: 'inspection-1', repo: 'anthropics/skills', skills: [
      { dir: 'skills/report', name: 'report', description: '研报写作', installed: false },
      { dir: 'skills/notes', name: 'notes', description: '', installed: true },
    ] })),
    installGithubSkills: vi.fn(async () => ['report']),
    removeSkill: vi.fn(),
    openExternal: vi.fn(async () => {}),
  };
  Object.assign(window, { kimiDesktop: desktop });
  try {
    await mount();
    [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === '添加技能')!.click();
    await settle();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === 'Anthropic 官方技能')!.click();
    await settle();
    expect(desktop.inspectGithubSkills).toHaveBeenCalledWith('anthropics/skills');
    const boxes = dialog.querySelectorAll<HTMLInputElement>('.skill-add-list input[type="checkbox"]');
    expect([...boxes].map((box) => [box.checked, box.disabled])).toEqual([[true, false], [false, true]]);
    const submit = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('个技能'))!;
    expect(submit.disabled).toBe(true);
    [...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].at(-1)!.click();
    await settle();
    dialog.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(desktop.installGithubSkills).toHaveBeenCalledWith('inspection-1', ['skills/report']);
    expect(host.querySelector('.skills-notice')?.textContent).toBe('已添加 1 个技能：report');
    expect(mocks.loadWorkspace).toHaveBeenCalledTimes(2);
    [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === '添加技能')!.click();
    await settle();
    [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((item) => item.textContent?.includes('skills.sh'))!.click();
    expect(desktop.openExternal).toHaveBeenCalledWith('https://skills.sh');
  } finally {
    Reflect.deleteProperty(window, 'kimiDesktop');
    vi.unstubAllGlobals();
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
