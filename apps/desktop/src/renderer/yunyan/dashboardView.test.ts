// @vitest-environment jsdom
import { createApp, nextTick, type App } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createKimiI18n } from '@moonshot-ai/app-i18n';
import { useConfirmDialog } from '@moonshot-ai/app-client/composables';
import ResearchDashboardView from './components/ResearchDashboardView.vue';
import OriginalPresetBoard from './components/OriginalPresetBoard.vue';
import PresetWidgetFrame from './components/PresetWidgetFrame.vue';
import ConversationWidgets from './components/ConversationWidgets.vue';
import { resetWorkModeForTest, useWorkMode } from './composables/useWorkMode';
import { presetCatalog } from './presets/catalog';
import { readPresetStorage } from './presets/storage';
import { resetDashboardsForTest, useDashboards } from './composables/useDashboards';

let app: App | undefined;
let host: HTMLDivElement;
const api = vi.hoisted(() => ({ readFile: vi.fn(), getMeta: vi.fn(), listCronTasks: vi.fn(), deleteCronTask: vi.fn() }));
vi.mock('@moonshot-ai/app-client/client', async importOriginal => ({
  ...await importOriginal<typeof import('@moonshot-ai/app-client/client')>(),
  getClientApi: () => api,
}));
beforeEach(() => {
  vi.resetAllMocks();
  resetWorkModeForTest();
  api.getMeta.mockResolvedValue({ capabilities: { cron_tasks: true } });
  api.listCronTasks.mockResolvedValue({ schedulerEnabled: true, timezone: 'Asia/Shanghai', tasks: [{ id: 'daily', prompt: '更新行情', cron: '0 17 * * 1-5', recurring: true, nextFireAt: '2026-12-10T09:00:00Z', lastFiredAt: '2026-12-09T09:00:00Z' }] });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  resetDashboardsForTest();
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
  await vi.waitFor(() => expect(document.body.textContent).toContain('0 17 * * 1-5'));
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
  window.dispatchEvent(new MessageEvent('message', { source: restored.contentWindow, data: { ...message, token: frameToken(restored) } }));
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
  expect(input.value).toContain('先问我几个问题');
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
  await nextTick();
  expect(state.activeBoardId.value).toBe('onboarding');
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
