// @vitest-environment jsdom
import { createApp, h, nextTick, reactive, type App } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createKimiI18n } from '@moonshot-ai/app-i18n';
import { useConfirmDialog } from '@moonshot-ai/app-client/composables';
import ResearchDashboardView from './components/ResearchDashboardView.vue';
import OriginalPresetBoard from './components/OriginalPresetBoard.vue';
import PresetWidgetFrame from './components/PresetWidgetFrame.vue';
import ConversationWidgets from './components/ConversationWidgets.vue';
import WorkCanvasWidgets from './components/WorkCanvasWidgets.vue';
import WorkWidgetView from './components/WorkWidgetView.vue';
import { useWorkAssets } from './composables/useWorkAssets';
import TaskCenterView from './components/TaskCenterView.vue';
import AutomationTaskCard from './components/AutomationTaskCard.vue';
import ArtifactsDrawerPanel from './components/ArtifactsDrawerPanel.vue';
import type { AppWorkAssets, AppAutomation, AppSession } from '@moonshot-ai/app-core/api';
import { resetWorkModeForTest, useWorkMode } from './composables/useWorkMode';
import { presetCatalog } from './presets/catalog';
import { readPresetStorage } from './presets/storage';
import { resetDashboardsForTest, useDashboards } from './composables/useDashboards';
import { resetDashboardGenerationsForTest, useDashboardGenerations } from './composables/useDashboardGenerations';
import { sessionsStore } from '@moonshot-ai/app-client/stores';

let app: App | undefined;
let host: HTMLDivElement;
const api = vi.hoisted(() => ({ readFile: vi.fn(), actOnWorkAsset: vi.fn(), listWorkAssets: vi.fn(), getMeta: vi.fn(), listAutomations: vi.fn(), actOnAutomation: vi.fn(), selectSession: vi.fn(), listCronTasks: vi.fn(), deleteCronTask: vi.fn() }));
vi.mock('@moonshot-ai/app-client/client', async importOriginal => ({
  ...await importOriginal<typeof import('@moonshot-ai/app-client/client')>(),
  getClientApi: () => api,
  useKimiWebClient: () => ({ selectSession: api.selectSession }),
}));
beforeEach(async () => {
  vi.resetAllMocks();
  resetWorkModeForTest();
  api.getMeta.mockResolvedValue({ capabilities: { cron_tasks: true, work_automations: true } });
  api.listAutomations.mockResolvedValue({ tasks: [], scheduler_enabled: true });
  api.actOnWorkAsset.mockResolvedValue({ result: {} });
  api.listWorkAssets.mockResolvedValue({ widgets: [], canvases: [], bindings: [], sessions: [] });
  await useWorkAssets().refresh();
  api.listCronTasks.mockResolvedValue({ schedulerEnabled: true, timezone: 'Asia/Shanghai', tasks: [{ id: 'daily', prompt: '更新行情', cron: '0 17 * * 1-5', recurring: true, nextFireAt: '2026-12-10T09:00:00Z', lastFiredAt: '2026-12-09T09:00:00Z' }] });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  resetDashboardsForTest();
  resetDashboardGenerationsForTest();
  sessionsStore().setSessions([]);
  resetWorkModeForTest();
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
});

it('shows interactive widgets inside their source conversation and opens the associated board', async () => {
  const boards = useDashboards();
  boards.addBoard('每日行情');
  const widget = boards.addDashboard({ title: '行情', sourcePath: '/work/widget.html', sourceSessionId: 'source-session' });
  api.readFile.mockResolvedValue({ content: '<html><body><button onclick="this.textContent=2">1</button></body></html>', encoding: 'utf-8' });
  app = createApp(ConversationWidgets, { sessionId: 'source-session' });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.querySelector('iframe')).not.toBeNull());
  expect(api.readFile).toHaveBeenCalledWith('source-session', { path: '/work/widget.html', length: 10_485_760 });
  expect(host.querySelector('iframe')?.getAttribute('sandbox')).toBe('allow-scripts');
  expect(host.querySelector('iframe')?.srcdoc).toContain('onclick');
  host.querySelector('button')!.click();
  expect(boards.activeDashboardId.value).toBe(widget.id);
  expect(useWorkMode().navTab.value).toBe('dashboard');
});

it('shows the widget source session schedule and routes data updates back to that session', async () => {
  const boards = useDashboards();
  boards.addBoard('每日行情');
  boards.addDashboard({ title: '行情', sourcePath: '/work/widget.html', sourceSessionId: 'source-session' });
  const taskPrompt = vi.fn();
  app = createApp(ResearchDashboardView, { loadFileHtml: async () => '<html>行情</html>', onTaskPrompt: taskPrompt });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await nextTick();
  host.querySelector<HTMLButtonElement>('[aria-label="查看关联任务：行情"]')!.click();
  await vi.waitFor(() => expect(document.body.textContent).toContain('工作日 17:00'));
  expect(document.body.textContent).not.toContain('0 17 * * 1-5');
  expect(document.body.textContent).toContain('北京时间');
  expect(api.listCronTasks).toHaveBeenCalledWith('source-session', expect.any(Object));
  expect(document.body.textContent).toContain('上次触发');
  [...document.querySelectorAll('button')].find(button => button.textContent === '更新小组件')!.click();
  expect(taskPrompt).toHaveBeenCalledExactlyOnceWith('source-session', expect.stringContaining('/work/widget.html'), true);
});
afterEach(() => {
  app?.unmount();
  app = undefined;
  host.remove();
  resetDashboardsForTest();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function frameToken(frame: HTMLIFrameElement): string {
  return frame.srcdoc.match(/"token":"([^"]+)"/)![1]!;
}

it('renders the original onboarding documents in isolated frames and expands previews', async () => {
  const send = vi.fn();
  app = createApp(OriginalPresetBoard, { preset: 'onboarding', onCreateWithPrompt: send });
  app.mount(host);
  const frames = host.querySelectorAll('iframe');
  expect(frames).toHaveLength(7);
  expect(frames[0]!.srcdoc).toContain('prefers-reduced-motion');
  expect(frames[0]!.srcdoc).toContain('关心的事');
  expect(frames[0]!.srcdoc).toContain('visibilitychange');
  expect(frames[0]!.srcdoc).toContain('每日简报');
  for (const frame of frames) expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
  host.querySelector<HTMLButtonElement>('[aria-label="放大每日财经"]')!.click();
  await nextTick();
  expect(host.querySelector('.original-widget.fullscreen iframe')?.getAttribute('title')).toBe('每日财经');
  expect(send).not.toHaveBeenCalled();
});

it('persists isolated widget data, rejects foreign messages, and reports storage errors', async () => {
  app = createApp(PresetWidgetFrame, { widget: presetCatalog.productivity[0]!, board: 'productivity', refreshToken: 0 });
  app.mount(host);
  const frame = host.querySelector('iframe')!;
  const token = frameToken(frame);
  const response = vi.spyOn(frame.contentWindow!, 'postMessage');
  const message = { type: 'kimi-preset-request', token, id: 1, action: 'write', payload: { key: 'tasks', value: 'saved' } };
  window.dispatchEvent(new MessageEvent('message', { source: window, data: message }));
  await nextTick();
  expect(readPresetStorage('productivity/todo-habits')).toEqual({});
  window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: message }));
  await nextTick();
  expect(readPresetStorage('productivity/todo-habits')).toEqual({ tasks: 'saved' });
  expect(response).toHaveBeenCalledWith(expect.objectContaining({ value: true, id: 1 }), '*');
  app.unmount();
  app = createApp(PresetWidgetFrame, { widget: presetCatalog.productivity[0]!, board: 'productivity', refreshToken: 0 });
  app.mount(host);
  const restored = host.querySelector('iframe')!;
  expect(restored.srcdoc).toContain('"tasks":"saved"');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Quota exceeded'); });
  window.dispatchEvent(new MessageEvent('message', { source: restored.contentWindow, data: { ...message, token: frameToken(restored), payload: { key: 'tasks', value: 'changed' } } }));
  await nextTick();
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('Quota exceeded'));
});

it('routes original template buttons and blocks system access from other widgets', async () => {
  const openBoard = vi.fn();
  app = createApp(PresetWidgetFrame, { widget: presetCatalog.onboarding[2]!, board: 'onboarding', refreshToken: 0, onOpenBoard: openBoard });
  app.mount(host);
  const frame = host.querySelector('iframe')!;
  const token = frameToken(frame);
  window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: { type: 'kimi-preset-request', token, id: 1, action: 'open-board', payload: { targetKey: 'example' } } }));
  await nextTick();
  expect(openBoard).toHaveBeenCalledExactlyOnceWith('example');
  window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: { type: 'kimi-preset-request', token, id: 2, action: 'submit', payload: {} } }));
  await nextTick();
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('没有系统读取权限'));
});

it('creates a board with an unsent draft, then renames and removes it from the board menu', async () => {
  const send = vi.fn();
  app = createApp(ResearchDashboardView, { onCreateWithPrompt: send });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  host.querySelector<HTMLButtonElement>('[aria-label="新建看板"]')!.click();
  await nextTick();
  const input = host.querySelector<HTMLTextAreaElement>('[aria-label="描述你想搭建的小组件"]')!;
  expect(input.value).toBe('');
  expect(input.placeholder).toContain('先问我几个问题');
  expect(send).not.toHaveBeenCalled();
  const state = useDashboards();
  const id = state.activeBoardId.value;
  host.querySelector<HTMLButtonElement>('[aria-label="更多看板操作"]')!.click();
  await nextTick();
  [...document.querySelectorAll<HTMLButtonElement>('[aria-label="看板操作"] button')].find((button) => button.textContent?.includes('编辑看板名称'))!.click();
  await nextTick();
  const name = document.querySelector<HTMLInputElement>('[aria-label="看板名称"]')!;
  name.value = '季度观察';
  name.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('.rename-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await nextTick();
  expect(state.activeBoardName.value).toBe('季度观察');
  expect(state.activeBoardId.value).toBe(id);
  host.querySelector<HTMLButtonElement>('[aria-label="更多看板操作"]')!.click();
  await nextTick();
  [...document.querySelectorAll<HTMLButtonElement>('[aria-label="看板操作"] button')].find((button) => button.textContent?.includes('删除看板'))!.click();
  await nextTick();
  expect(state.activeBoardId.value).toBe(id);
  expect(useConfirmDialog().current.value?.title).toBe('删除「季度观察」？');
  useConfirmDialog().settle(true);
  await vi.waitFor(() => expect(state.activeBoardId.value).toBe('onboarding'));
  expect(state.boardTabs.value.some((board) => board.id === id)).toBe(false);
});


it('sends the stable board ID and keeps generation failures visible with a conversation entry', async () => {
  const boards = useDashboards();
  const board = boards.addBoard('新闻观察');
  boards.tasks.value.push({ sessionId: 'example-session', boardId: board.id, sourcePath: '/work/widget.html', title: '每日简报', error: '文件未生成' });
  const send = vi.fn();
  const open = vi.fn();
  app = createApp(ResearchDashboardView, { onCreateWithPrompt: send, onOpenTask: open });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('文件未生成');
  [...host.querySelectorAll('button')].find(button => button.textContent === '打开会话')!.click();
  expect(open).toHaveBeenCalledExactlyOnceWith('example-session');
  const input = host.querySelector<HTMLTextAreaElement>('[aria-label="描述你想搭建的小组件"]')!;
  input.value = '做个简报';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
  host.querySelector<HTMLButtonElement>('[aria-label="发送小组件需求"]')!.click();
  expect(send).toHaveBeenCalledExactlyOnceWith({ boardId: board.id, prompt: '做个简报' });
});

it('loads a pinned widget through its source session after another project is selected', async () => {
  const boards = useDashboards();
  boards.addBoard();
  boards.addDashboard({ title: '简报', sourcePath: '/work/widget.html', sourceSessionId: 'source-session' });
  const load = vi.fn().mockResolvedValue('<html><body>简报</body></html>');
  app = createApp(ResearchDashboardView, { loadFileHtml: load });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.querySelector('iframe')?.srcdoc).toContain('简报'));
  expect(load).toHaveBeenCalledExactlyOnceWith('/work/widget.html', 'source-session');
});

it('shows the two persistent task types across sessions, controls runs and opens bound widgets', async () => {
  const task: AppAutomation = { id: 'conversation-task', title: '每日摘要', description: '把摘要发到会话', prompt: '生成摘要', kind: 'conversation', enabled: false, schedule: { kind: 'manual' }, source_session_id: 'source-elsewhere', workspace_id: 'workspace', cwd: '/work', profile: 'default', created_at: '2026-12-09T00:00:00Z', next_run_at: null, runs: [] };
  const widget: AppAutomation = { ...task, id: 'widget-task', kind: 'widget', title: '行情更新', description: '刷新看板', board_name: '每日行情', widget_path: '/work/widget.html' };
  const boards = useDashboards();
  boards.addBoard('每日行情');
  const originalWidget = boards.addDashboard({ title: '原有行情', sourcePath: '/work/widget.html', sourceSessionId: 'original-source', boardName: '每日行情' });
  api.listAutomations.mockResolvedValue({ tasks: [task, widget], scheduler_enabled: true });
  api.actOnAutomation.mockResolvedValue({ task: { ...task, enabled: true } });
  api.readFile.mockResolvedValue({ content: '<html><title>行情</title><body>已更新</body></html>', encoding: 'utf-8', etag: 'v1' });
  const create = vi.fn();
  app = createApp(TaskCenterView, { tasks: [], onCreateTaskPrompt: create });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.querySelector('.automation-card')?.textContent).toContain('每日摘要'));
  expect(host.textContent).not.toContain('行情更新');
  host.querySelector<HTMLButtonElement>('[role="switch"]')!.click();
  await vi.waitFor(() => expect(api.actOnAutomation).toHaveBeenCalledWith(task.id, 'update', { enabled: true }));
  await vi.waitFor(() => expect(host.querySelector<HTMLButtonElement>('[role="switch"]')!.disabled).toBe(false));
  host.querySelector<HTMLButtonElement>('[aria-label="每日摘要更多操作"]')!.click();
  await nextTick();
  [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] button')].find(button => button.textContent?.includes('现在运行'))!.click();
  await vi.waitFor(() => expect(api.actOnAutomation).toHaveBeenCalledWith(task.id, 'run', undefined));
  host.querySelectorAll<HTMLButtonElement>('.categories button')[1]!.click();
  await vi.waitFor(() => expect(host.querySelector('iframe')?.srcdoc).toContain('已更新'));
  expect(host.textContent).toContain('行情更新');
  host.querySelector<HTMLButtonElement>('.heading button')!.click();
  expect(create).toHaveBeenLastCalledWith(expect.stringContaining('小组件类'));
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '打开组件')!.click();
  expect(useWorkMode().navTab.value).toBe('dashboard');
  expect(boards.dashboards.value).toHaveLength(1);
  expect(boards.activeDashboardId.value).toBe(originalWidget.id);
  expect(boards.dashboards.value[0]!.sourceSessionId).toBe('original-source');
  expect(useDashboards().activeBoardName.value).toBe('每日行情');
});

it('reads a bound widget from the latest completed run and runs its task directly from the board', async () => {
  const boards = useDashboards();
  boards.addBoard('任务看板');
  boards.addDashboard({ title: '行情', sourcePath: '/work/widget.html', sourceSessionId: 'deleted-source' });
  const task: AppAutomation = { id: 'bound-task', title: '行情任务', description: '更新行情', prompt: '更新文件', kind: 'widget', widget_path: '/work/widget.html', enabled: false, schedule: { kind: 'manual' }, source_session_id: 'deleted-source', workspace_id: 'workspace', cwd: '/work', profile: 'default', created_at: '2026-12-09T00:00:00Z', next_run_at: null, runs: [{ id: 'completed-run', status: 'completed', started_at: '2026-12-09T01:00:00Z', session_id: 'result-session' }] };
  api.listAutomations.mockResolvedValue({ tasks: [task], scheduler_enabled: true });
  api.actOnAutomation.mockResolvedValue({ task });
  const load = vi.fn(async (_path: string, sessionId?: string) => {
    if (sessionId === 'deleted-source') throw new Error('会话已删除');
    return '<html>运行后更新的行情</html>';
  });
  app = createApp(ResearchDashboardView, { loadFileHtml: load });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.querySelector('iframe')?.srcdoc).toContain('运行后更新的行情'));
  expect(load).toHaveBeenCalledWith('/work/widget.html', 'result-session');
  [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '运行')!.click();
  await vi.waitFor(() => expect(api.actOnAutomation).toHaveBeenCalledWith(task.id, 'run', undefined));
});

it('creates a new board when a widget is requested from the built-in onboarding board', async () => {
  const boards = useDashboards();
  boards.addDashboard({ title: '学习提醒', htmlContent: '<html><body><button>打卡</button></body></html>', boardName: '看板入门', select: false });
  const send = vi.fn();
  app = createApp(ResearchDashboardView, { onCreateWithPrompt: send });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  host.querySelector<HTMLButtonElement>('[aria-label="编辑看板"]')!.click();
  await nextTick();
  const input = host.querySelector<HTMLTextAreaElement>('[aria-label="描述你想搭建的小组件"]')!;
  input.value = '添加一个每日学习提醒';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
  await vi.waitFor(() => expect(host.querySelector<HTMLIFrameElement>('.widget-grid iframe')?.srcdoc).toContain('打卡'));
  host.querySelector<HTMLButtonElement>('[aria-label="发送小组件需求"]')!.click();
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  const created = boards.activeBoardId.value;
  expect(created).not.toBe('onboarding');
  expect(send).toHaveBeenCalledWith({ boardId: created, prompt: '添加一个每日学习提醒' });
  expect(api.actOnWorkAsset).toHaveBeenCalledWith(expect.objectContaining({ operation: 'ensure_canvas', canvas_id: created, untitled: true }));
  expect(boards.boardTabs.value.find((board) => board.id === 'onboarding')).toBeDefined();
});

it('persists widget input and broadcasts it to the same widget mounted in conversation and board', async () => {
  const boards = useDashboards();
  boards.addDashboard({ title: '学习提醒', htmlContent: '<html><body>学习</body></html>', sourceSessionId: 'source-session', boardName: '看板入门', select: false });
  app = createApp({ components: { ConversationWidgets, ResearchDashboardView }, template: '<ConversationWidgets session-id="source-session" /><ResearchDashboardView embedded />' });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.querySelector('.conversation-widgets iframe')).not.toBeNull());
  const left = host.querySelector<HTMLIFrameElement>('.conversation-widgets iframe')!;
  const right = host.querySelector<HTMLIFrameElement>('.widget-grid iframe')!;
  const post = vi.spyOn(right.contentWindow!, 'postMessage');
  const token = frameToken(left);
  window.dispatchEvent(new MessageEvent('message', { source: left.contentWindow, data: { type: 'kimi-preset-request', token, id: 1, action: 'save-input', payload: { input: { checked: true } } } }));
  await vi.waitFor(() => expect(readPresetStorage(`generated/${boards.dashboards.value[0]!.id}`)['__widget_input__']).toBe('{"checked":true}'));
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: 'kimi-preset-state', storage: { __widget_input__: '{"checked":true}' } }), '*');
  expect(host.querySelector('[aria-label="看板工具栏"]')).toBeNull();
});


it('keeps the same asset frames alive for input/data/view updates and reloads only changed HTML', async () => {
  const state: AppWorkAssets = {
    widgets: [{ id: 'counter', title: 'Counter', source_session_id: 'source', workspace_root: '/widgets/counter', html: '<html><body>Counter</body></html>', revision: 1, html_revision: 1, status: 'idle', input: { count: 0 }, storage: {}, created_at: '2026-12-09T00:00:00Z' }],
    canvases: [{ id: 'board', title: 'Board', placements: [{ id: 'mount', widget_id: 'counter', span: 2, layout: { mode: 'grid', x: 0, y: 0, w: 12, h: 10 }, view_state: {} }] }], bindings: [], sessions: [],
  };
  api.listWorkAssets.mockImplementation(async () => structuredClone(state));
  api.actOnWorkAsset.mockImplementation(async (action: Record<string, unknown>) => {
    if (action.operation === 'save_input') { state.widgets[0]!.input = action.input as Record<string, unknown>; state.widgets[0]!.revision++; }
    if (action.operation === 'update_placement') state.canvases[0]!.placements[0]!.view_state = action.view_state as Record<string, unknown>;
    return { result: {} };
  });
  await useWorkAssets().refresh();
  app = createApp({ components: { WorkWidgetView }, template: '<WorkWidgetView widget-id="counter" /><WorkWidgetView widget-id="counter" canvas-id="board" mount-id="mount" />' });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.querySelectorAll('iframe')).toHaveLength(2));
  const [left, right] = [...host.querySelectorAll('iframe')] as [HTMLIFrameElement, HTMLIFrameElement];
  const post = vi.spyOn(right.contentWindow!, 'postMessage').mockImplementation(message => { structuredClone(message); });
  const send = (frame: HTMLIFrameElement, action: string, payload: unknown) => window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: { type: 'kimi-preset-request', token: frameToken(frame), id: 1, action, payload } }));
  send(left, 'save-input', { input: { count: 1 } });
  await vi.waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: 'kimi-preset-state', input: { count: 1 } }), '*'));
  expect(post.mock.results.every(result => result.type === 'return')).toBe(true);
  expect(host.textContent).not.toContain('无法读取小组件数据');
  expect(host.querySelectorAll('iframe')[0]).toBe(left);
  expect(host.querySelectorAll('iframe')[1]).toBe(right);
  send(right, 'set-view-state', { viewState: { expanded: true } });
  await vi.waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({ viewState: { expanded: true } }), '*'));
  expect(useWorkAssets().assets.value.widgets[0]!.input).toEqual({ count: 1 });
  Object.assign(state.widgets[0]!, { data: { total: 4 }, status: 'idle', revision: 3 });
  await useWorkAssets().refresh();
  await nextTick();
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ data: { total: 4 } }), '*');
  expect(host.querySelectorAll('iframe')[1]).toBe(right);
  Object.assign(state.widgets[0]!, { html: '<html><body>Edited counter</body></html>', revision: 4, html_revision: 2 });
  await useWorkAssets().refresh();
  await nextTick();
  expect(host.querySelectorAll('iframe')[1]).not.toBe(right);
  expect(host.querySelectorAll('iframe')[1]!.srcdoc).toContain('Edited counter');
  expect(host.querySelectorAll('iframe')[1]!.srcdoc).toContain('"count":1');
  expect(host.querySelectorAll('iframe')[1]!.srcdoc).toContain('"total":4');
});

it('does not cancel a slow asset read when another poll arrives', async () => {
  let complete!: (value: AppWorkAssets) => void;
  api.listWorkAssets.mockImplementationOnce(() => new Promise<AppWorkAssets>(resolve => { complete = resolve; }));
  const startCount = api.listWorkAssets.mock.calls.length;
  const pending = useWorkAssets().refresh();
  const signal = api.listWorkAssets.mock.calls.at(-1)![0].signal as AbortSignal;
  const overlapping = useWorkAssets().refresh();
  expect(signal.aborted).toBe(false);
  expect(api.listWorkAssets).toHaveBeenCalledTimes(startCount + 1);
  complete({ widgets: [], canvases: [{ id: 'slow', title: 'Slow board', placements: [] }], bindings: [], sessions: [] });
  await Promise.all([pending, overlapping]);
  expect(useWorkAssets().assets.value.canvases[0]!.id).toBe('slow');
});

it('keeps the selected server canvas after rename and removes deleted server mirrors', () => {
  const boards = useDashboards();
  const local = boards.addBoard('Local board');
  boards.syncBoards([{ id: 'server', title: 'Original' }]);
  boards.setActiveBoard('server');
  boards.syncBoards([{ id: 'server', title: 'Renamed' }]);
  expect(boards.activeBoardId.value).toBe('server');
  expect(boards.activeBoardName.value).toBe('Renamed');
  boards.syncBoards([]);
  expect(boards.activeBoardId.value).toBe('onboarding');
  expect(boards.boardTabs.value.some(item => item.id === 'server')).toBe(false);
  expect(boards.boardTabs.value.some(item => item.id === local.id)).toBe(true);
});


it('reveals a newly published widget on the current board without navigating away', async () => {
  const state: AppWorkAssets = { widgets: [{ id: 'published', title: 'Published widget', source_session_id: 'source', workspace_root: '/widgets/published', html: '<html><body>Published widget</body></html>', revision: 1, html_revision: 1, status: 'idle', storage: {}, created_at: '2026-12-09T00:00:00Z' }], canvases: [{ id: 'onboarding', title: '看板入门', placements: [] }], bindings: [], sessions: [] };
  api.listWorkAssets.mockImplementation(async () => structuredClone(state));
  await useWorkAssets().refresh();
  const scroll = vi.fn();
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scroll });
  app = createApp(ResearchDashboardView, { embedded: true });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  state.canvases[0]!.placements.push({ id: 'new-mount', widget_id: 'published', span: 2, layout: { mode: 'grid', x: 0, y: 0, w: 12, h: 10 }, view_state: {} });
  await useWorkAssets().refresh();
  await vi.waitFor(() => expect(scroll).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' }));
  expect(useDashboards().activeBoardId.value).toBe('onboarding');
  expect(host.querySelector('[data-mount-id="new-mount"] iframe')).not.toBeNull();
});


it('moves and resizes a mounted widget, cancels a drag, and renames without reloading its frame', async () => {
  const state: AppWorkAssets = {
    widgets: [{ id: 'counter', title: 'Counter', source_session_id: 'source', workspace_root: '/widgets/counter', html: '<html><body>Counter</body></html>', revision: 1, html_revision: 1, status: 'idle', input: { count: 3 }, storage: {}, created_at: '2026-12-09T00:00:00Z' }],
    canvases: [{ id: 'board', title: 'Board', placements: [{ id: 'mount', widget_id: 'counter', span: 2, layout: { mode: 'grid', x: 0, y: 0, w: 5, h: 8 }, view_state: { tab: 'details' } }] }], bindings: [], sessions: [],
  };
  api.listWorkAssets.mockImplementation(async () => structuredClone(state));
  api.actOnWorkAsset.mockImplementation(async (action: Record<string, unknown>) => {
    if (action.operation === 'update_placement') state.canvases[0]!.placements[0]!.layout = { ...action.layout as AppWorkAssets['canvases'][number]['placements'][number]['layout'] };
    if (action.operation === 'rename_widget') { state.widgets[0]!.title = String(action.title); state.widgets[0]!.revision++; }
    return { result: {} };
  });
  await useWorkAssets().refresh();
  app = createApp(WorkCanvasWidgets, { canvasId: 'board' });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  const frame = host.querySelector('iframe')!;
  const mount = host.querySelector<HTMLElement>('[data-mount-id="mount"]')!;
  Object.defineProperty(host.querySelector('.asset-grid'), 'clientWidth', { value: 1092 });
  const pointer = (target: EventTarget, type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: 'mouse' } });
    target.dispatchEvent(event);
  };
  const handle = host.querySelector<HTMLElement>('[aria-label="拖动Counter"]')!;
  handle.setPointerCapture = vi.fn(); handle.hasPointerCapture = () => false; handle.releasePointerCapture = vi.fn();
  pointer(handle, 'pointerdown', 0, 0);
  pointer(window, 'pointermove', 184, 88);
  await nextTick();
  expect(api.actOnWorkAsset).not.toHaveBeenCalled();
  expect(mount.style.top).toBe('88px');
  pointer(window, 'pointerup', 184, 88);
  await vi.waitFor(() => expect(state.canvases[0]!.placements[0]!.layout).toEqual({ mode: 'grid', x: 2, y: 2, w: 5, h: 8 }));
  await vi.waitFor(() => expect(handle.getAttribute('aria-disabled')).toBe('false'));
  pointer(handle, 'pointerdown', 0, 0);
  pointer(window, 'pointermove', 92, 88);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await nextTick();
  expect(api.actOnWorkAsset).toHaveBeenCalledTimes(1);
  expect(mount.style.top).toBe('88px');
  const resize = host.querySelector<HTMLElement>('[aria-label="缩放Counter"]')!;
  resize.setPointerCapture = vi.fn(); resize.hasPointerCapture = () => false; resize.releasePointerCapture = vi.fn();
  pointer(resize, 'pointerdown', 0, 0);
  pointer(window, 'pointermove', 92, 44);
  pointer(window, 'pointerup', 92, 44);
  await vi.waitFor(() => expect(state.canvases[0]!.placements[0]!.layout).toEqual({ mode: 'grid', x: 2, y: 2, w: 6, h: 9 }));
  await nextTick();
  expect(mount.style.height).toBe('384px');
  expect(host.querySelector('iframe')).toBe(frame);
  host.querySelector<HTMLElement>('[aria-label="更多小组件操作"]')!.click();
  [...host.querySelectorAll('button')].find(button => button.textContent === '重命名')!.click();
  await nextTick();
  const input = document.querySelector<HTMLInputElement>('[aria-label="小组件名称"]')!;
  input.value = '学习计数'; input.dispatchEvent(new Event('input', { bubbles: true }));
  input.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(host.textContent).toContain('学习计数'));
  expect(state.canvases[0]!.title).toBe('Board');
  expect(state.widgets[0]!.input).toEqual({ count: 3 });
  expect(state.canvases[0]!.placements[0]!.view_state).toEqual({ tab: 'details' });
  expect(host.querySelector('iframe')).toBe(frame);
});

it('pins an existing widget from its conversation and canvas menus', async () => {
  const pinWidget = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('kimiDesktop', { pinWidget });
  api.listWorkAssets.mockResolvedValue({
    widgets: [{ id: 'counter', title: 'Counter', source_session_id: 'source', workspace_root: '/widgets/counter', html: '<html><body>Counter</body></html>', revision: 1, html_revision: 1, status: 'idle', storage: {}, created_at: '2026-12-09T00:00:00Z' }],
    canvases: [{ id: 'board', title: 'Board', placements: [{ id: 'mount', widget_id: 'counter', span: 2, layout: { mode: 'grid', x: 0, y: 0, w: 12, h: 10 }, view_state: {} }] }], bindings: [], sessions: [],
  });
  await useWorkAssets().refresh();
  app = createApp({ components: { WorkWidgetView, WorkCanvasWidgets }, template: '<WorkWidgetView widget-id="counter" /><WorkCanvasWidgets canvas-id="board" />' });
  app.use(createKimiI18n({ locale: 'zh' })); app.mount(host);
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button')].filter(button => button.textContent === '固定至桌面');
  expect(buttons).toHaveLength(2);
  buttons[0]!.click(); await nextTick();
  expect(pinWidget).toHaveBeenLastCalledWith({ widgetId: 'counter', canvasId: undefined });
  buttons[1]!.click(); await nextTick();
  expect(pinWidget).toHaveBeenLastCalledWith({ widgetId: 'counter', canvasId: 'board' });
});

it('refreshes widget data from a different window without replacing the frame and reloads changed HTML', async () => {
  const { default: PinnedWidget } = await import('../widget-pin/PinnedWidget.vue');
  let invalidate: (() => void) | undefined;
  const stop = vi.fn();
  const notifyWorkAssetsChanged = vi.fn();
  vi.stubGlobal('kimiWidget', {
    state: async () => ({ widgetId: 'counter', canvasId: 'board', alwaysOnTop: false }),
    onError: () => vi.fn(), command: vi.fn(),
    notifyWorkAssetsChanged,
    onWorkAssetsChanged: (callback: () => void) => { invalidate = callback; return stop; },
  });
  const state: AppWorkAssets = {
    widgets: [{ id: 'counter', title: 'Counter', source_session_id: 'source', workspace_root: '/widgets/counter', html: '<html><body>Counter</body></html>', revision: 1, html_revision: 1, status: 'idle', input: { count: 0 }, storage: {}, created_at: '2026-12-09T00:00:00Z' }], canvases: [], bindings: [], sessions: [],
  };
  api.listWorkAssets.mockImplementation(async () => structuredClone(state));
  api.actOnWorkAsset.mockImplementation(async (action: Record<string, unknown>) => { state.widgets[0]!.input = action.input as Record<string, unknown>; state.widgets[0]!.revision++; return { result: {} }; });
  app = createApp(PinnedWidget); app.mount(host);
  await vi.waitFor(() => expect(host.querySelector('iframe')).not.toBeNull());
  const frame = host.querySelector('iframe')!;
  const post = vi.spyOn(frame.contentWindow!, 'postMessage');
  state.widgets[0]!.input = { count: 4 }; state.widgets[0]!.revision++;
  invalidate!();
  await vi.waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({ input: { count: 4 } }), '*'));
  expect(host.querySelector('iframe')).toBe(frame);
  window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: { type: 'kimi-preset-request', token: frameToken(frame), id: 1, action: 'save-input', payload: { input: { count: 5 } } } }));
  await vi.waitFor(() => expect(notifyWorkAssetsChanged).toHaveBeenCalledOnce());
  expect(state.widgets[0]!.input).toEqual({ count: 5 });
  state.widgets[0]!.html = '<html><body>Updated widget</body></html>'; state.widgets[0]!.html_revision++;
  invalidate!();
  await vi.waitFor(() => expect(host.querySelector('iframe')?.srcdoc).toContain('Updated widget'));
  expect(host.querySelector('iframe')).not.toBe(frame);
  app.unmount(); app = undefined;
  expect(stop).toHaveBeenCalledOnce();
});

it('keeps an unsent widget request after a failed create and clears it once the task session opens', async () => {
  const send = vi.fn();
  const props = reactive({ creating: false });
  const mount = () => {
    app = createApp({ render: () => h(ResearchDashboardView, { creating: props.creating, onCreateWithPrompt: send }) });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
  };
  mount();
  host.querySelector<HTMLButtonElement>('[aria-label="编辑看板"]')!.click();
  await nextTick();
  const input = () => host.querySelector<HTMLTextAreaElement>('[aria-label="描述你想搭建的小组件"]')!;
  input().value = '做一个估值小组件';
  input().dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
  host.querySelector<HTMLButtonElement>('[aria-label="发送小组件需求"]')!.click();
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  props.creating = true;
  await nextTick();
  props.creating = false;
  await nextTick();
  expect(input().value).toBe('做一个估值小组件');
  app?.unmount();
  mount();
  await nextTick();
  expect(useDashboards().activeBoardId.value).not.toBe('onboarding');
  expect(input().value).toBe('做一个估值小组件');
  host.querySelector<HTMLButtonElement>('[aria-label="发送小组件需求"]')!.click();
  await vi.waitFor(() => expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: '做一个估值小组件' })));
  expect(useDashboards().promptDraft.value).toBe('做一个估值小组件');
});

it('lets a failed generation card be dismissed and shows dismissible board action errors', async () => {
  const boards = useDashboards();
  const board = boards.addBoard('新闻观察');
  boards.tasks.value.push({ sessionId: 'failed-session', boardId: board.id, sourcePath: '/work/widget.html', title: '每日简报', error: '文件未生成' });
  app = createApp(ResearchDashboardView);
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  host.querySelector<HTMLButtonElement>('[aria-label="移除生成任务：每日简报"]')!.click();
  await nextTick();
  expect(boards.tasks.value).toHaveLength(0);
  expect(host.querySelector('.board-task')).toBeNull();
  api.actOnWorkAsset.mockRejectedValue(new Error('磁盘已满'));
  const tabsBefore = boards.boardTabs.value.map(item => item.id);
  host.querySelector<HTMLButtonElement>('[aria-label="新建看板"]')!.click();
  await vi.waitFor(() => expect(host.querySelector('.board-action-error')?.textContent).toContain('新建看板失败：磁盘已满'));
  expect(boards.boardTabs.value.map(item => item.id)).toEqual(tabsBefore);
  host.querySelector<HTMLButtonElement>('[aria-label="关闭错误提示"]')!.click();
  await nextTick();
  expect(host.querySelector('.board-action-error')).toBeNull();
});

it('runs every task bound to a widget instead of doing nothing', async () => {
  const boards = useDashboards();
  boards.addBoard('任务看板');
  boards.addDashboard({ title: '行情', sourcePath: '/work/widget.html', sourceSessionId: 'source', htmlContent: '<html>行情</html>' });
  const base: AppAutomation = { id: 'first', title: '早盘', description: '更新', prompt: '更新', kind: 'widget', widget_path: '/work/widget.html', enabled: true, schedule: { kind: 'manual' }, source_session_id: 'source', workspace_id: 'workspace', cwd: '/work', profile: 'default', created_at: '2026-12-09T00:00:00Z', next_run_at: null, runs: [] };
  api.listAutomations.mockResolvedValue({ tasks: [base, { ...base, id: 'second', title: '收盘' }], scheduler_enabled: true });
  api.actOnAutomation.mockResolvedValue({});
  app = createApp(ResearchDashboardView);
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect([...host.querySelectorAll('button')].some(button => button.textContent?.trim() === '运行')).toBe(true));
  [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '运行')!.click();
  await vi.waitFor(() => expect(api.actOnAutomation).toHaveBeenCalledTimes(2));
  expect(api.actOnAutomation).toHaveBeenCalledWith('first', 'run', undefined);
  expect(api.actOnAutomation).toHaveBeenCalledWith('second', 'run', undefined);
});

it('keeps a failed task action visible across list polling', async () => {
  const task: AppAutomation = { id: 'daily', title: '每日摘要', description: '摘要', prompt: '摘要', kind: 'conversation', enabled: true, schedule: { kind: 'manual' }, source_session_id: 'source', workspace_id: 'workspace', cwd: '/work', profile: 'default', created_at: '2026-12-09T00:00:00Z', next_run_at: null, runs: [] };
  api.listAutomations.mockResolvedValue({ tasks: [task], scheduler_enabled: true });
  api.actOnAutomation.mockRejectedValue(new Error('本地服务未响应'));
  app = createApp(TaskCenterView, { tasks: [] });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.querySelector('[role="switch"]')).not.toBeNull());
  host.querySelector<HTMLButtonElement>('[role="switch"]')!.click();
  await vi.waitFor(() => expect(host.querySelector('.error[role="alert"]')?.textContent).toBe('「每日摘要」开启或暂停失败：本地服务未响应'));
  const calls = api.listAutomations.mock.calls.length;
  await vi.waitFor(() => expect(api.listAutomations.mock.calls.length).toBeGreaterThan(calls), { timeout: 4000 });
  await nextTick();
  expect(host.querySelector('.error[role="alert"]')?.textContent).toBe('「每日摘要」开启或暂停失败：本地服务未响应');
});

it('explains a widget task without a generated widget instead of loading forever', async () => {
  const task: AppAutomation = { id: 'widget-task', title: '行情更新', description: '刷新', prompt: '刷新', kind: 'widget', enabled: true, schedule: { kind: 'cron', expression: '0 8 * * 1-5', timezone: 'Asia/Shanghai' }, source_session_id: 'source', workspace_id: 'workspace', cwd: '/work', profile: 'default', created_at: '2026-12-09T00:00:00Z', next_run_at: null, runs: [] };
  app = createApp(AutomationTaskCard, { task });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await nextTick();
  expect(host.querySelector('.widget-error')?.textContent).toBe('尚未生成小组件，任务首次运行完成后会显示在这里。');
  expect(host.querySelector('footer')?.textContent).toContain('北京时间');
});

it('opens the run conversation from a board widget in the Work view', async () => {
  useWorkMode().setNavTab('dashboard');
  const task: AppAutomation = { id: 'widget-task', title: '行情更新', description: '刷新', prompt: '刷新', kind: 'widget', enabled: true, schedule: { kind: 'manual' }, source_session_id: 'source', workspace_id: 'workspace', cwd: '/work', profile: 'default', created_at: '2026-12-09T00:00:00Z', next_run_at: null, runs: [{ id: 'run-1', status: 'completed', started_at: '2026-12-09T01:00:00Z', session_id: 'run-session' }] };
  api.listAutomations.mockResolvedValue({ tasks: [task], scheduler_enabled: true });
  api.listWorkAssets.mockResolvedValue({
    widgets: [{ id: 'counter', title: 'Counter', source_session_id: 'source', workspace_root: '/widgets/counter', html: '<html><body>Counter</body></html>', revision: 1, html_revision: 1, status: 'idle', run_id: 'run-1', storage: {}, created_at: '2026-12-09T00:00:00Z' }],
    canvases: [], bindings: [{ id: 'binding', widget_id: 'counter', automation_id: 'widget-task', enabled: true }], sessions: [],
  });
  await useWorkAssets().refresh();
  app = createApp(WorkWidgetView, { widgetId: 'counter' });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect([...host.querySelectorAll('button')].some(button => button.textContent === '查看执行')).toBe(true));
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '查看执行')!.click();
  await vi.waitFor(() => expect(useWorkMode().navTab.value).toBe('work'));
  expect(api.selectSession).toHaveBeenCalledWith('run-session');
});

it('shows a single open action for Office artifacts', () => {
  app = createApp(ArtifactsDrawerPanel, { turns: [], cwd: '/work', workspaceChanges: [{ path: '/work/report.docx', status: 'added' }] });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  const labels = [...host.querySelectorAll('.artifact-card__actions button')].map(button => button.textContent?.trim());
  expect(labels).toEqual(['本地应用打开', '在文件夹中显示']);
});

it('embeds session tasks inside the task center without a second heading or create button', async () => {
  api.listAutomations.mockResolvedValue({ tasks: [], scheduler_enabled: true });
  api.listCronTasks.mockResolvedValue({ tasks: [] });
  app = createApp(TaskCenterView, { tasks: [], sessionId: 'session-1' });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.querySelector('.session-tasks')).not.toBeNull());
  expect(host.querySelectorAll('h1')).toHaveLength(1);
  const embedded = host.querySelector('.session-tasks .task-center')!;
  expect(embedded.classList.contains('embedded')).toBe(true);
  expect(embedded.getAttribute('aria-label')).toBe('当前会话的临时任务');
  expect(embedded.querySelector('.heading')).toBeNull();
  expect(embedded.querySelector('img')).toBeNull();
  expect([...embedded.querySelectorAll('button')].some((button) => button.textContent?.trim() === '新建任务')).toBe(false);
});

it('glows around the board and its conversation preview only while a new widget is generated there', async () => {
  const boards = useDashboards();
  const board = boards.addBoard('估值观察');
  const session = (overrides: Record<string, unknown>) => ({ id: 'board-session', title: '', workspaceId: 'w', cwd: '/w', busy: false, createdAt: '', updatedAt: '', ...overrides }) as unknown as AppSession;
  sessionsStore().setSessions([session({ busy: true })]);
  useDashboardGenerations().record({ sessionId: 'board-session', boardId: board.id, title: '估值对比小组件' });
  app = createApp({ render: () => [h(ResearchDashboardView), h('div', { class: 'preview' }, [h(ResearchDashboardView, { embedded: true })])] });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await nextTick();
  expect(host.querySelectorAll('.research-dashboard.ai-working')).toHaveLength(2);
  expect(host.textContent).not.toContain('正在生成小组件');

  sessionsStore().setSessions([session({ lastTurnReason: 'failed' })]);
  await vi.waitFor(() => expect(host.querySelector('.research-dashboard.ai-working')).toBeNull());
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('keeps a legacy widget mounted while refreshing unchanged content', async () => {
  const boards = useDashboards();
  boards.addBoard('行情');
  boards.addDashboard({ title: '行情', htmlContent: '<html><body>行情</body></html>' });
  app = createApp(ResearchDashboardView);
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.querySelector('.widget-grid iframe')).not.toBeNull());
  const frame = host.querySelector('.widget-grid iframe');
  host.querySelector<HTMLButtonElement>('[aria-label="刷新看板"]')!.click();
  await nextTick();
  expect(host.querySelector('.viewer-message')).toBeNull();
  await nextTick();
  expect(host.querySelector('.widget-grid iframe')).toBe(frame);
});

it('renames synced boards with a suffix instead of failing on a duplicate name', () => {
  const boards = useDashboards();
  boards.addBoard('每日行情');
  boards.syncBoards([{ id: 'canvas-1', title: '每日行情' }, { id: 'canvas-2', title: '看板入门' }]);
  expect(boards.boardTabs.value.find((board) => board.id === 'canvas-1')?.name).toBe('每日行情 2');
  expect(boards.boardTabs.value.find((board) => board.id === 'canvas-2')?.name).toBe('看板入门 2');
});

it('asks AI to edit one widget from its menu on the same board', async () => {
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  const boards = useDashboards();
  const board = boards.addBoard('估值观察');
  const state: AppWorkAssets = {
    widgets: [{ id: 'valuation', title: '估值对比', source_session_id: 'source', workspace_root: '/widgets/valuation', html: '<html><body>估值</body></html>', revision: 1, html_revision: 1, status: 'idle', storage: {}, created_at: '2026-12-09T00:00:00Z' }],
    canvases: [{ id: board.id, title: '估值观察', placements: [{ id: 'mount', widget_id: 'valuation', span: 2, layout: { mode: 'grid', x: 0, y: 0, w: 6, h: 8 }, view_state: {} }] }], bindings: [], sessions: [],
  } as AppWorkAssets;
  api.listWorkAssets.mockImplementation(async () => structuredClone(state));
  await useWorkAssets().refresh(true);
  const send = vi.fn();
  app = createApp(ResearchDashboardView, { onCreateWithPrompt: send });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.querySelector('.widget-menu')).not.toBeNull());
  const openEdit = async () => {
    [...host.querySelectorAll<HTMLButtonElement>('.widget-menu button')].find((button) => button.textContent?.trim() === '让 AI 修改')!.click();
    await nextTick();
  };
  await openEdit();
  expect(host.querySelector('[data-mount-id="mount"]')?.classList.contains('ai-working')).toBe(true);
  [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((button) => button.textContent?.trim() === '取消')!.click();
  await nextTick();
  expect(host.querySelector('[data-mount-id="mount"]')?.classList.contains('ai-working')).toBe(false);
  await openEdit();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog.textContent).toContain('让 AI 修改「估值对比」');
  const textarea = dialog.querySelector<HTMLTextAreaElement>('textarea')!;
  textarea.value = '改成按行业分组';
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
  dialog.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await nextTick();
  expect(send).toHaveBeenCalledWith({
    boardId: board.id, widgetId: 'valuation', displayText: '修改「估值对比」：改成按行业分组',
    prompt: expect.stringMatching(/^修改「估值对比」：改成按行业分组[\s\S]*widget_id=valuation[\s\S]*不要新建组件/),
  });
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  const editSession = (overrides: Record<string, unknown>) => ({ id: 'edit-session', title: '', workspaceId: 'w', cwd: '/w', busy: false, createdAt: '', updatedAt: '', ...overrides }) as unknown as AppSession;
  sessionsStore().setSessions([editSession({ busy: true })]);
  useDashboardGenerations().record({ sessionId: 'edit-session', boardId: board.id, title: '修改「估值对比」：改成按行业分组', widgetId: 'valuation' });
  await nextTick();
  expect(host.querySelector('[data-mount-id="mount"]')?.classList.contains('ai-working')).toBe(true);
  expect(host.querySelector('.research-dashboard.ai-working')).toBeNull();
  sessionsStore().setSessions([editSession({ lastTurnReason: 'completed' })]);
  await vi.waitFor(() => expect(host.querySelector('.asset-mount.ai-working')).toBeNull());
});

it('pushes a widget down instead of overlapping it when another widget moves onto it', async () => {
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  const widget = (id: string) => ({ id, title: id, source_session_id: 'source', workspace_root: `/widgets/${id}`, html: '<html><body>w</body></html>', revision: 1, html_revision: 1, status: 'idle', storage: {}, created_at: '2026-12-09T00:00:00Z' });
  const state = {
    widgets: [widget('top'), widget('below')],
    canvases: [{ id: 'board', title: 'Board', placements: [
      { id: 'top-mount', widget_id: 'top', span: 2, layout: { mode: 'grid', x: 0, y: 0, w: 6, h: 8 }, view_state: {} },
      { id: 'below-mount', widget_id: 'below', span: 2, layout: { mode: 'grid', x: 0, y: 8, w: 6, h: 8 }, view_state: {} },
    ] }], bindings: [], sessions: [],
  } as AppWorkAssets;
  api.listWorkAssets.mockImplementation(async () => structuredClone(state));
  await useWorkAssets().refresh(true);
  app = createApp(WorkCanvasWidgets, { canvasId: 'board' });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.querySelector('[aria-label="拖动top"]')).not.toBeNull());
  host.querySelector<HTMLButtonElement>('[aria-label="拖动top"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  await vi.waitFor(() => expect(api.actOnWorkAsset).toHaveBeenCalledTimes(2));
  expect(api.actOnWorkAsset.mock.calls.map(([action]) => action)).toEqual([
    { operation: 'update_placement', canvas_id: 'board', mount_id: 'top-mount', layout: { mode: 'grid', x: 0, y: 1, w: 6, h: 8 } },
    { operation: 'update_placement', canvas_id: 'board', mount_id: 'below-mount', layout: { mode: 'grid', x: 0, y: 9, w: 6, h: 8 } },
  ]);
});

it('glows on a widget edited from the conversation preview until that session replies', async () => {
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  const boards = useDashboards();
  const board = boards.addBoard('估值观察');
  const state = {
    widgets: [{ id: 'valuation', title: '估值对比', source_session_id: 'source', workspace_root: '/widgets/valuation', html: '<html><body>估值</body></html>', revision: 1, html_revision: 1, status: 'idle', storage: {}, created_at: '2026-12-09T00:00:00Z' }],
    canvases: [{ id: board.id, title: '估值观察', placements: [{ id: 'mount', widget_id: 'valuation', span: 2, layout: { mode: 'grid', x: 0, y: 0, w: 6, h: 8 }, view_state: {} }] }], bindings: [], sessions: [],
  } as AppWorkAssets;
  api.listWorkAssets.mockImplementation(async () => structuredClone(state));
  await useWorkAssets().refresh(true);
  const source = (overrides: Record<string, unknown>) => ({ id: 'source', title: '', workspaceId: 'w', cwd: '/w', busy: false, lastTurnReason: 'completed', createdAt: '', updatedAt: 't1', ...overrides }) as unknown as AppSession;
  sessionsStore().setSessions([source({})]);
  const taskPrompt = vi.fn();
  app = createApp(ResearchDashboardView, { embedded: true, onTaskPrompt: taskPrompt });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.querySelector('.widget-menu')).not.toBeNull());
  [...host.querySelectorAll<HTMLButtonElement>('.widget-menu button')].find((button) => button.textContent?.trim() === '让 AI 修改')!.click();
  await nextTick();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const textarea = dialog.querySelector<HTMLTextAreaElement>('textarea')!;
  textarea.value = '加一列成交额';
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
  dialog.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await nextTick();
  expect(taskPrompt).toHaveBeenCalledWith('source', expect.stringContaining('widget_id=valuation'), true, '修改「估值对比」：加一列成交额');
  expect(host.querySelector('[data-mount-id="mount"]')?.classList.contains('ai-working')).toBe(true);
  sessionsStore().setSessions([source({ busy: true, updatedAt: 't2' })]);
  await nextTick();
  expect(host.querySelector('[data-mount-id="mount"]')?.classList.contains('ai-working')).toBe(true);
  sessionsStore().setSessions([source({ updatedAt: 't3' })]);
  await vi.waitFor(() => expect(host.querySelector('.asset-mount.ai-working')).toBeNull());
});

it('keeps sibling frames and ignores a stale conversation widget read after removal', async () => {
  const boards = useDashboards();
  const sourceSessionId = 'conversation';
  const first = boards.addDashboard({ title: '行情', sourcePath: '/first.html', sourceSessionId });
  api.readFile.mockResolvedValue({ content: '<html>行情</html>', encoding: 'utf-8' });
  app = createApp(ConversationWidgets, { sessionId: sourceSessionId });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.querySelector('iframe')).not.toBeNull());
  const frame = host.querySelector('iframe');
  let resolveFile!: (file: { content: string; encoding: string }) => void;
  api.readFile.mockReturnValueOnce(new Promise(resolve => { resolveFile = resolve; }));
  const second = boards.addDashboard({ title: '简报', sourcePath: '/second.html', sourceSessionId });
  await nextTick();
  expect(api.readFile).toHaveBeenCalledTimes(2);
  expect(host.querySelector('iframe')).toBe(frame);
  boards.removeDashboard(second.id);
  await nextTick();
  resolveFile({ content: '<html>已删除</html>', encoding: 'utf-8' });
  await nextTick();
  expect(host.querySelectorAll('iframe')).toHaveLength(1);
  expect(host.querySelector('iframe')).toBe(frame);
  api.readFile.mockResolvedValue({ content: '<html>新版</html>', encoding: 'utf-8' });
  first.sourceVersion = '2';
  await vi.waitFor(() => expect(host.querySelector('iframe')?.srcdoc).toContain('新版'));
  expect(api.readFile).toHaveBeenCalledTimes(3);
});

it('does not assign a scheduled widget to the selected tab or reload it on identical task polls', async () => {
  const boards = useDashboards();
  boards.addBoard('当前页');
  const task: AppAutomation = { id: 'scheduled', title: '行情', description: '行情', prompt: '更新', kind: 'widget', widget_path: '/market.html', enabled: false, schedule: { kind: 'manual' }, source_session_id: 'source', workspace_id: 'workspace', cwd: '/work', profile: 'default', created_at: '2026-12-09T00:00:00Z', next_run_at: null, runs: [] };
  const state = reactive({ task });
  api.readFile.mockResolvedValue({ content: '<html>行情</html>', encoding: 'utf-8', etag: '1' });
  app = createApp({ render: () => h(AutomationTaskCard, { task: state.task }) });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.textContent).toContain('未指定目标看板'));
  expect(boards.dashboards.value).toHaveLength(0);
  state.task = { ...task, board_name: '大盘' };
  await vi.waitFor(() => expect(host.querySelector('iframe')).not.toBeNull());
  const frame = host.querySelector('iframe');
  const calls = api.readFile.mock.calls.length;
  state.task = { ...state.task };
  await nextTick();
  expect(api.readFile).toHaveBeenCalledTimes(calls);
  expect(host.querySelector('iframe')).toBe(frame);
  expect(boards.dashboards.value.map(item => item.boardName)).toEqual(['大盘']);
  expect(boards.activeBoardName.value).toBe('当前页');
  const board = boards.boardTabs.value.find(item => item.name === '大盘')!;
  boards.renameBoard(board.id, '指数');
  state.task = { ...state.task, runs: [{ id: 'next', status: 'completed', started_at: task.created_at }] };
  await vi.waitFor(() => expect(api.readFile).toHaveBeenCalledTimes(calls + 1));
  expect(boards.dashboards.value.map(item => item.boardName)).toEqual(['指数']);
});

it('asks before deleting the last placement and preserves a shared widget', async () => {
  const placement = { id: 'one', widget_id: 'market', span: 1, layout: { mode: 'grid', x: 0, y: 0, w: 6, h: 8 }, view_state: {} };
  const assets = { widgets: [], bindings: [{ id: 'binding', widget_id: 'market', automation_id: 'daily', enabled: true }], sessions: [],
    canvases: [{ id: 'a', title: 'A', placements: [placement] }, { id: 'b', title: 'B', placements: [{ ...placement, id: 'two' }] }] };
  api.listWorkAssets.mockResolvedValue(assets);
  await useWorkAssets().refresh();
  app = createApp(WorkCanvasWidgets, { canvasId: 'a' });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  const remove = () => [...host.querySelectorAll<HTMLButtonElement>('.widget-menu button')].find(item => item.textContent?.trim() === '移除')!.click();
  remove();
  expect(useConfirmDialog().current.value?.message).toContain('其他看板');
  useConfirmDialog().settle(true);
  await vi.waitFor(() => expect(api.actOnWorkAsset).toHaveBeenCalledWith({ operation: 'remove_placement', canvas_id: 'a', mount_id: 'one' }));
  api.listWorkAssets.mockResolvedValue({ ...assets, canvases: assets.canvases.slice(0, 1) });
  await useWorkAssets().refresh(true);
  remove();
  expect(useConfirmDialog().current.value?.message).toContain('定时任务及运行记录');
  useConfirmDialog().settle(false);
  await nextTick();
  expect(api.actOnWorkAsset).toHaveBeenCalledTimes(1);
  remove();
  useConfirmDialog().settle(true);
  await vi.waitFor(() => expect(api.actOnWorkAsset).toHaveBeenCalledWith({ operation: 'remove_placement', canvas_id: 'a', mount_id: 'one', delete_unshared: { widget_id: 'market', automation_id: 'daily' } }));
});

it('keeps a legacy widget on failed task deletion and only deletes tasks on its own board', async () => {
  const boards = useDashboards();
  const board = boards.addBoard('行情');
  const item = boards.addDashboard({ title: '行情表', sourcePath: '/market.html', sourceSessionId: 'source' });
  boards.addDashboard({ title: '另一份', sourcePath: '/market.html', sourceSessionId: 'source', boardName: '其他', select: false });
  const task: AppAutomation = { id: 'market', title: '早盘', description: '行情', prompt: '更新', kind: 'widget', board_name: board.name, widget_path: '/market.html', enabled: false, schedule: { kind: 'manual' }, source_session_id: 'source', workspace_id: 'workspace', cwd: '/work', profile: 'default', created_at: '2026-12-09T00:00:00Z', next_run_at: null, runs: [] };
  api.listAutomations.mockResolvedValue({ tasks: [task, { ...task, id: 'other', board_name: '其他', title: '收盘' }], scheduler_enabled: true });
  api.actOnAutomation.mockRejectedValueOnce(new Error('无法删除')).mockResolvedValue({});
  app = createApp(ResearchDashboardView, { loadFileHtml: async () => '<html>行情</html>' });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await vi.waitFor(() => expect(host.textContent).toContain('已关联任务'));
  const remove = async () => {
    host.querySelector<HTMLButtonElement>('[aria-label="更多操作：行情表"]')!.click();
    await nextTick();
    [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] button')].find(button => button.textContent?.includes('移除小组件'))!.click();
    await nextTick();
    expect(useConfirmDialog().current.value?.message).toContain('早盘');
    expect(useConfirmDialog().current.value?.message).not.toContain('收盘');
    useConfirmDialog().settle(true);
  };
  await remove();
  await vi.waitFor(() => expect(host.textContent).toContain('无法删除'));
  expect(boards.visibleDashboards.value).toContain(item);
  api.listAutomations.mockResolvedValue({ tasks: [], scheduler_enabled: true });
  await remove();
  await vi.waitFor(() => expect(boards.visibleDashboards.value).toHaveLength(0));
  expect(boards.dashboards.value.map(widget => widget.title)).toEqual(['另一份']);
  expect(api.actOnAutomation.mock.calls.map(call => call[0])).toEqual(['market', 'market']);
});

it('does not reimport a removed asset as a legacy file while the task list is refreshing', async () => {
  const work = useWorkAssets();
  const task: AppAutomation = { id: 'bound', title: '行情', description: '行情', prompt: '更新', kind: 'widget', widget_path: '/market.html', board_name: '行情', enabled: false, schedule: { kind: 'manual' }, source_session_id: 'source', workspace_id: 'workspace', cwd: '/work', profile: 'default', created_at: '2026-12-09T00:00:00Z', next_run_at: null, runs: [] };
  work.assets.value.bindings.push({ id: 'binding', widget_id: 'widget', automation_id: task.id, enabled: true });
  app = createApp(AutomationTaskCard, { task });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  work.assets.value.bindings = [];
  await nextTick();
  expect(host.textContent).toContain('已解除关联');
  expect(api.readFile).not.toHaveBeenCalled();
});
