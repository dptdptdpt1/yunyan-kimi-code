// @vitest-environment jsdom
import { effectScope, nextTick, ref } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSession } from '@moonshot-ai/app-core/api';
import { useDashboardTasks } from './useDashboardTasks';
import { resetDashboardsForTest, useDashboards } from './useDashboards';

const mocks = vi.hoisted(() => ({ api: { createSession: vi.fn(), getSession: vi.fn(), readFile: vi.fn(), actOnWorkAsset: vi.fn(), listWorkAssets: vi.fn() }, resolveWorkspace: vi.fn(), selectSession: vi.fn(), persist: vi.fn() }));
const activeSessionId = ref<string | undefined>('original-session');
const activeWorkspaceId = ref<string | null>('original-project');
const initialized = ref(false);
const sessions = ref<AppSession[]>([]);
vi.mock('@moonshot-ai/app-client/composables', () => ({ useWorkspaceViews: () => ({ activeWorkspaceId }), useFileDiffs: () => ({ readFileContent: mocks.api.readFile }) }));
vi.mock('@moonshot-ai/app-client/client', () => ({
  getClientApi: () => mocks.api,
  useKimiWebClient: () => ({ activeSessionId, activeWorkspaceId, initialized, selectSession: mocks.selectSession }),
}));
vi.mock('@moonshot-ai/app-client/stores', () => ({
  modelsStore: () => ({ draftModel: 'example-model' }),
  sessionsStore: () => ({ sessions: sessions.value }),
}));
vi.mock('@moonshot-ai/app-client/lib', () => ({ persistComposerDraftSnapshot: (...args: unknown[]) => mocks.persist(...args) }));
vi.mock('./useWorkTaskWorkspace', () => ({ useWorkTaskWorkspace: () => ({ resolveWorkspace: mocks.resolveWorkspace }) }));
let scope = effectScope();
function mountTasks() { return scope.run(() => useDashboardTasks())!; }
function session(patch: Partial<AppSession> = {}): AppSession {
  return { id: 'widget-session', cwd: '/work', updatedAt: '2026-01-01T01:00:00Z', busy: false, lastTurnReason: 'completed', ...patch } as AppSession;
}
beforeEach(() => {
  vi.resetAllMocks();
  resetDashboardsForTest();
  localStorage.clear();
  scope = effectScope();
  initialized.value = false;
  activeSessionId.value = 'original-session';
  activeWorkspaceId.value = 'original-project';
  sessions.value = [];
  mocks.resolveWorkspace.mockResolvedValue({ id: 'tasks', root: '/work' });
  mocks.api.createSession.mockResolvedValue(session({ lastTurnReason: undefined }));
  mocks.selectSession.mockImplementation(async (id: string) => { activeSessionId.value = id; });
  mocks.api.getSession.mockResolvedValue(session());
  mocks.api.actOnWorkAsset.mockResolvedValue({ result: {} });
  mocks.api.listWorkAssets.mockResolvedValue({ widgets: [], canvases: [], bindings: [], sessions: [] });
  mocks.api.readFile.mockResolvedValue({ content: '<html><body>真实产物</body></html>', encoding: 'utf-8', truncated: false, isBinary: false });
});
afterEach(() => { scope.stop(); resetDashboardsForTest(); vi.restoreAllMocks(); });

it('creates a separate session and attaches explicit canvas context without guessing widget files', async () => {
  const boards = useDashboards();
  const board = boards.addBoard();
  const service = mountTasks();
  const result = await service.create({ boardId: board.id, prompt: '每日简报' });
  expect(mocks.api.createSession).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'tasks', cwd: '/work', model: 'example-model' });
  expect(result?.sessionId).toBe('widget-session');
  expect(mocks.persist).toHaveBeenCalledExactlyOnceWith('widget-session', result?.displayText);
  expect(result?.prompt).toContain('无需搜索飞书');
  expect(result?.prompt).toContain('不要自行安装系统级定时任务');
  expect(mocks.api.actOnWorkAsset).toHaveBeenCalledWith({ operation: 'ensure_canvas', canvas_id: board.id, title: board.name });
  expect(mocks.api.actOnWorkAsset).toHaveBeenCalledWith({ operation: 'attach_session', canvas_id: board.id, session_id: 'widget-session' });
  expect(result?.displayText).toBe('每日简报');
  expect(result?.prompt).toContain('WorkAssets');
  expect(boards.tasks.value).toEqual([]);
  expect(boards.dashboards.value).toEqual([]);
});

it('starts a new board request without overwriting an existing widget', async () => {
  const boards = useDashboards();
  const board = boards.addBoard();
  const existing = boards.addDashboard({ title: 'Existing', sourcePath: '/work/existing.html', sourceSessionId: 'existing-session', boardName: board.name });
  const result = await mountTasks().create({ boardId: board.id, prompt: '添加每日学习提醒' });
  expect(result?.sessionId).toBe('widget-session');
  expect(boards.dashboards.value).toEqual([existing]);
  expect(boards.tasks.value).toEqual([]);
});

function seedExistingTask(boardId: string): void {
  useDashboards().tasks.value.push({ boardId, sessionId: 'widget-session', sourcePath: '/work/widgets/existing/index.html', title: 'Existing HTML widget' });
}

it('publishes a complete widget during an active turn on the current onboarding board', async () => {
  const boards = useDashboards();
  const service = mountTasks();
  seedExistingTask('onboarding');
  expect(boards.activeBoardId.value).toBe('onboarding');
  await service.check(boards.tasks.value[0]!, session({ busy: true, lastTurnReason: undefined }), true);
  expect(boards.dashboards.value[0]).toMatchObject({ boardName: '看板入门', sourceSessionId: 'widget-session' });
  expect(boards.tasks.value[0]!.published).toBe(true);
});

it('publishes a shell-generated HTML to the original renamed board without changing the selected board', async () => {
  const boards = useDashboards();
  const target = boards.addBoard();
  const service = mountTasks();
  seedExistingTask(target.id);
  boards.renameBoard(target.id, '每日观察');
  const other = boards.addBoard('另一看板');
  activeSessionId.value = 'unrelated-session';
  await service.check(boards.tasks.value[0]!);
  expect(mocks.api.readFile).toHaveBeenCalledWith('widget-session', { path: boards.tasks.value[0]!.sourcePath, length: 10_485_760 });
  expect(boards.dashboards.value).toHaveLength(1);
  expect(boards.dashboards.value[0]).toMatchObject({ boardName: '每日观察', sourceSessionId: 'widget-session', sourcePath: boards.tasks.value[0]!.sourcePath });
  expect(boards.activeBoardId.value).toBe(other.id);
  await service.check(boards.tasks.value[0]!);
  expect(boards.dashboards.value).toHaveLength(1);
});

it('uses the generated HTML title for the widget and keeps it on later updates', async () => {
  const boards = useDashboards();
  const board = boards.addBoard();
  const service = mountTasks();
  seedExistingTask(board.id);
  mocks.api.readFile.mockResolvedValue({ content: '<html><head><title>简单计数器</title></head><body>0</body></html>', encoding: 'utf-8', truncated: false, isBinary: false });
  await service.check(boards.tasks.value[0]!);
  expect(boards.dashboards.value[0]?.title).toBe('简单计数器');
  mocks.api.readFile.mockResolvedValue({ content: '<html><head><title>改版计数器</title></head><body>0</body></html>', encoding: 'utf-8', truncated: false, isBinary: false });
  await service.check(boards.tasks.value[0]!);
  expect(boards.dashboards.value[0]?.title).toBe('简单计数器');
});

it('restores bindings and publishes a completed task after reopening the app', async () => {
  const boards = useDashboards();
  const target = boards.addBoard();
  seedExistingTask(target.id);
  scope.stop();
  resetDashboardsForTest();
  scope = effectScope();
  initialized.value = true;
  mountTasks();
  await vi.waitFor(() => expect(useDashboards().dashboards.value).toHaveLength(1));
  expect(useDashboards().tasks.value[0]?.published).toBe(true);
});

it('waits for completion and reacts when the bound session finishes in the background', async () => {
  const boards = useDashboards();
  const target = boards.addBoard();
  mountTasks();
  seedExistingTask(target.id);
  sessions.value = [session({ busy: true, mainTurnActive: true })];
  initialized.value = true;
  await nextTick();
  expect(mocks.api.readFile).not.toHaveBeenCalled();
  sessions.value = [session({ updatedAt: '2026-01-01T02:00:00Z' })];
  await vi.waitFor(() => expect(boards.dashboards.value).toHaveLength(1));
});

it.each(['cancelled', 'failed'] as const)('does not publish an unfinished %s turn', async (reason) => {
  const boards = useDashboards();
  const target = boards.addBoard();
  const service = mountTasks();
  seedExistingTask(target.id);
  await service.check(boards.tasks.value[0]!, session({ lastTurnReason: reason }));
  expect(mocks.api.readFile).not.toHaveBeenCalled();
  expect(boards.tasks.value[0]?.error).toContain(reason === 'failed' ? '任务失败' : '任务已停止');
  expect(boards.dashboards.value).toEqual([]);
});

it.each(['missing', 'binary', 'truncated', 'not-html'])('exposes a %s output instead of reporting success', async (kind) => {
  const boards = useDashboards();
  const target = boards.addBoard();
  const service = mountTasks();
  seedExistingTask(target.id);
  if (kind === 'missing') mocks.api.readFile.mockRejectedValue(new Error('file not found'));
  else mocks.api.readFile.mockResolvedValue({ content: kind === 'not-html' ? 'plain text' : '<html></html>', encoding: 'utf-8', isBinary: kind === 'binary', truncated: kind === 'truncated' });
  await service.check(boards.tasks.value[0]!);
  expect(boards.tasks.value[0]?.error).toContain('小组件尚未就绪');
  expect(boards.dashboards.value).toEqual([]);
});

it('does not resurrect a deleted board when a pending file read finishes', async () => {
  const boards = useDashboards();
  const target = boards.addBoard();
  const service = mountTasks();
  seedExistingTask(target.id);
  let resolveRead!: (value: object) => void;
  const read = new Promise<object>(resolve => { resolveRead = resolve; });
  mocks.api.readFile.mockReturnValue(read);
  const checking = service.check(boards.tasks.value[0]!, session());
  boards.removeBoard(target.id);
  resolveRead({ content: '<html></html>', encoding: 'utf-8' });
  await checking;
  expect(boards.dashboards.value).toEqual([]);
  expect(boards.tasks.value).toEqual([]);
});

it('surfaces creation failures and does not overwrite or navigate the original session', async () => {
  const boards = useDashboards();
  const target = boards.addBoard();
  mocks.api.createSession.mockRejectedValue(new Error('connection failed'));
  await expect(mountTasks().create({ boardId: target.id, prompt: '简报' })).rejects.toThrow('connection failed');
  expect(mocks.persist).not.toHaveBeenCalled();
  expect(mocks.selectSession).not.toHaveBeenCalled();
});

it('keeps the new task recoverable without stealing focus after navigation during creation', async () => {
  const boards = useDashboards();
  const target = boards.addBoard();
  mocks.api.createSession.mockImplementation(async () => { activeSessionId.value = 'new-selection'; return session(); });
  await expect(mountTasks().create({ boardId: target.id, prompt: '简报' })).rejects.toThrow('已切换会话');
  expect(mocks.selectSession).not.toHaveBeenCalled();
  expect(mocks.persist).toHaveBeenCalled();
  expect(mocks.api.actOnWorkAsset).toHaveBeenCalledWith({ operation: 'attach_session', canvas_id: target.id, session_id: 'widget-session' });
});


it('reads widgets through their bound session without using the active project', async () => {
  const service = mountTasks();
  activeSessionId.value = 'another-project-session';
  expect(await service.loadFileHtml('/work/widget.html', 'source-session')).toContain('真实产物');
  expect(mocks.api.readFile).toHaveBeenCalledExactlyOnceWith('source-session', { path: '/work/widget.html', length: 10_485_760 });
  mocks.api.readFile.mockResolvedValueOnce({ content: '<html></html>', encoding: 'utf-8', truncated: true });
  expect(await service.loadFileHtml('/work/widget.html', 'source-session')).toBeNull();
});

it('updates the rendered revision without duplicating the widget and respects widget removal', async () => {
  const boards = useDashboards();
  const target = boards.addBoard();
  const service = mountTasks();
  seedExistingTask(target.id);
  mocks.api.readFile.mockResolvedValue({ content: '<html>更新</html>', encoding: 'utf-8', etag: 'revision-1' });
  await service.check(boards.tasks.value[0]!);
  mocks.api.readFile.mockResolvedValue({ content: '<html>新版</html>', encoding: 'utf-8', etag: 'revision-2' });
  await service.check(boards.tasks.value[0]!);
  expect(boards.dashboards.value).toHaveLength(1);
  expect(boards.dashboards.value[0]?.sourceVersion).toBe('revision-2');
  boards.removeDashboard(boards.dashboards.value[0]!.id);
  expect(boards.tasks.value).toEqual([]);
});
