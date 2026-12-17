import { computed, ref, watch, type ComputedRef, type Ref } from 'vue';
import { v4 as uuid } from 'uuid';
import type { PresetBoardId } from '../presets/catalog';

interface CustomBoard { id: string; name: string; preset?: PresetBoardId; serverOwned?: boolean }

export interface DashboardTask {
  sessionId: string;
  boardId: string;
  sourcePath: string;
  title: string;
  error?: string;
  published?: boolean;
}

export type DashboardRefreshInterval = 0 | 60 | 300 | 900;

export interface ResearchDashboardItem {
  id: string;
  title: string;
  subtitle?: string;
  sourcePath?: string;
  sourceSessionId?: string;
  sourceVersion?: string;
  automationBoards?: Record<string, string>;
  htmlContent?: string;
  refreshSeconds: DashboardRefreshInterval;
  lastRefreshedAt: string;
  pinnedAt: string;
  tags: string[];
  span?: 1 | 2;
  boardName?: string;
  dataSource?: string;
}

const defaultBoardName = '核心投研看板';
const storageKey = 'yunyan.research-dashboards.v1';
const dashboards: Ref<ResearchDashboardItem[]> = ref([]);
const tasks = ref<DashboardTask[]>([]);
const activeDashboardId = ref<string | null>(null);
const builtInBoards = [{ id: 'onboarding', name: '看板入门' }, { id: 'daily-finance', name: '每日财经' }];
const customBoards = ref<CustomBoard[]>([]);
const activeBoardName = ref('看板入门');
const boards: ComputedRef<string[]> = computed(() =>
  [...new Set([...builtInBoards.map((board) => board.name), ...customBoards.value.map((board) => board.name), ...dashboards.value.map((item) => item.boardName ?? defaultBoardName)])],
);
const boardTabs = computed(() => boards.value.map((name) =>
  builtInBoards.find((board) => board.name === name) ?? customBoards.value.find((board) => board.name === name) ?? { id: `board:${name}`, name },
));
const activeBoardId = computed(() => boardTabs.value.find((board) => board.name === activeBoardName.value)?.id ?? null);
const activeBoardPreset = computed(() => {
  const id = activeBoardId.value;
  if (id === 'onboarding' || id === 'daily-finance') return id;
  return customBoards.value.find(board => board.id === id)?.preset ?? null;
});
const visibleDashboards: ComputedRef<ResearchDashboardItem[]> = computed(() =>
  dashboards.value.filter((item) => (item.boardName ?? defaultBoardName) === activeBoardName.value),
);
const storageError = ref<string | null>(null);
const promptDraft = ref('');
const activeDashboard = computed(() =>
  dashboards.value.find((item) => item.id === activeDashboardId.value) ?? null,
);
let initialized = false;


function isDashboard(value: unknown): value is ResearchDashboardItem {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string' && item.id.length > 0
    && typeof item.title === 'string' && item.title.trim().length > 0
    && (item.subtitle === undefined || typeof item.subtitle === 'string')
    && (item.sourcePath === undefined || typeof item.sourcePath === 'string')
    && (item.sourceSessionId === undefined || typeof item.sourceSessionId === 'string')
    && (item.sourceVersion === undefined || typeof item.sourceVersion === 'string')
    && (item.automationBoards === undefined || (item.automationBoards !== null && typeof item.automationBoards === 'object' && !Array.isArray(item.automationBoards) && Object.values(item.automationBoards).every(name => typeof name === 'string')))
    && (item.htmlContent === undefined || typeof item.htmlContent === 'string')
    && (item.span === undefined || item.span === 1 || item.span === 2)
    && (item.boardName === undefined || (typeof item.boardName === 'string' && item.boardName.trim().length > 0))
    && (item.dataSource === undefined || typeof item.dataSource === 'string')
    && typeof item.refreshSeconds === 'number'
    && [0, 60, 300, 900].includes(item.refreshSeconds)
    && typeof item.lastRefreshedAt === 'string' && Number.isFinite(Date.parse(item.lastRefreshedAt))
    && typeof item.pinnedAt === 'string' && Number.isFinite(Date.parse(item.pinnedAt))
    && Array.isArray(item.tags) && item.tags.every((tag: unknown) => typeof tag === 'string');
}

function persist(): void {
  if (!initialized) return;
  try {
    const storage = globalThis.localStorage;
    if (!storage) throw new Error('当前环境未提供本地存储');
    storage.setItem(storageKey, JSON.stringify({
      dashboards: dashboards.value,
      tasks: tasks.value,
      activeDashboardId: activeDashboardId.value,
      activeBoardName: activeBoardName.value,
      customBoards: customBoards.value,
      presetsInstalled: true,
    }));
    storageError.value = null;
  } catch (error) {
    storageError.value = `看板保存失败，本次更改仅保留在内存中：${String(error)}`;
  }
}

watch([dashboards, tasks, activeDashboardId, activeBoardName, customBoards], persist, { deep: true, flush: 'sync' });

function initialize(): void {
  if (initialized) return;
  let items: ResearchDashboardItem[] = [];
  let boardName = '看板入门';
  let selectedId: string | null = null;
  let savedBoards: CustomBoard[] = [];
  let savedTasks: DashboardTask[] = [];
  let shouldPersist = false;
  let presetsInstalled = false;
  try {
    const storage = globalThis.localStorage;
    if (!storage) throw new Error('当前环境未提供本地存储');
    const raw = storage.getItem(storageKey);
    shouldPersist = raw === null;
    if (raw !== null && raw !== undefined) {
      const stored: unknown = JSON.parse(raw);
      if (typeof stored !== 'object' || stored === null) throw new Error('看板存储格式无效');
      const state = stored as Record<string, unknown>;
      if (state.presetsInstalled !== undefined && typeof state.presetsInstalled !== 'boolean') throw new Error('看板模板状态无效');
      presetsInstalled = state.presetsInstalled === true;
      if (!Array.isArray(state.dashboards) || !state.dashboards.every(isDashboard)
        || new Set(state.dashboards.map((item) => item.id)).size !== state.dashboards.length
        || (state.activeDashboardId !== null && typeof state.activeDashboardId !== 'string')
        || (state.activeBoardName !== undefined && (typeof state.activeBoardName !== 'string' || !state.activeBoardName.trim()))) {
        throw new Error('看板存储字段无效');
      }
      if (state.customBoards !== undefined) {
        if (!Array.isArray(state.customBoards) || !state.customBoards.every((board: unknown) => {
          if (typeof board !== 'object' || board === null) return false;
          const entry = board as Record<string, unknown>;
          return typeof entry.id === 'string' && Boolean(entry.id.trim())
            && typeof entry.name === 'string' && Boolean(entry.name.trim())
            && (entry.serverOwned === undefined || typeof entry.serverOwned === 'boolean')
            && (entry.preset === undefined || entry.preset === 'productivity' || entry.preset === 'cool-stuff')
            && !builtInBoards.some((builtin) => builtin.id === entry.id || builtin.name === entry.name);
        })) throw new Error('自定义看板存储字段无效');
        const validatedBoards = state.customBoards as CustomBoard[];
        if (new Set(validatedBoards.map((board) => board.id)).size !== validatedBoards.length
          || new Set(validatedBoards.map((board) => board.name)).size !== validatedBoards.length) throw new Error('自定义看板重复');
        savedBoards = validatedBoards;
      }
      if (state.tasks !== undefined) {
        if (!Array.isArray(state.tasks) || !state.tasks.every((task: unknown) => {
          if (typeof task !== 'object' || task === null) return false;
          const entry = task as Record<string, unknown>;
          return ['sessionId', 'boardId', 'sourcePath', 'title'].every(key => typeof entry[key] === 'string' && Boolean(entry[key]))
            && (entry.error === undefined || typeof entry.error === 'string')
            && (entry.published === undefined || typeof entry.published === 'boolean');
        })) throw new Error('看板任务存储字段无效');
        savedTasks = state.tasks as DashboardTask[];
      }
      items = state.dashboards.map((item) => ({
        ...item,
        span: item.span ?? 1,
        boardName: item.boardName?.trim() ?? defaultBoardName,
      }));
      const selected = items.find((item) => item.id === state.activeDashboardId) ?? items[0];
      boardName = typeof state.activeBoardName === 'string' && (items.some((item) => item.boardName === state.activeBoardName)
        || [...builtInBoards, ...savedBoards].some((board) => board.name === state.activeBoardName))
        ? state.activeBoardName : selected?.boardName ?? '看板入门';
      selectedId = selected?.boardName === boardName ? selected.id
        : items.find((item) => item.boardName === boardName)?.id ?? null;
    }
  } catch (error) {
    storageError.value = `无法读取已保存的看板，暂未加载保存内容：${String(error)}`;
  }
  if (!storageError.value && !presetsInstalled) {
    shouldPersist = true;
    for (const [preset, title] of [['productivity', '个人效率'], ['cool-stuff', '来点酷的']] as const) {
      if (savedBoards.some(board => board.preset === preset)) continue;
      const names = new Set([...savedBoards.map(board => board.name), ...items.map(item => item.boardName)]);
      let name = title as string;
      let suffix = 2;
      while (names.has(name)) name = `${title} ${suffix++}`;
      savedBoards.push({ id: uuid(), name, preset });
      shouldPersist = true;
    }
  }
  tasks.value = savedTasks;
  customBoards.value = savedBoards;
  dashboards.value = items;
  activeDashboardId.value = selectedId;
  activeBoardName.value = boardName;
  initialized = true;
  if (shouldPersist) persist();
}

function addDashboard(input: {
  title: string;
  subtitle?: string;
  sourcePath?: string;
  sourceSessionId?: string;
  sourceVersion?: string;
  htmlContent?: string;
  tags?: string[];
  span?: 1 | 2;
  boardName?: string;
  dataSource?: string;
  select?: boolean;
}): ResearchDashboardItem {
  initialize();
  const sourcePath = input.sourcePath?.trim() || undefined;
  const existing = sourcePath ? dashboards.value.find((item) => item.sourcePath === sourcePath && item.sourceSessionId === input.sourceSessionId && (input.boardName === undefined || item.boardName === input.boardName)) : undefined;
  if (existing) {
    if (input.sourceVersion !== undefined) existing.sourceVersion = input.sourceVersion;
    if (input.select !== false) selectDashboard(existing.id);
    return existing;
  }
  const title = input.title.trim();
  if (!title) throw new Error('看板标题不能为空');
  const pinTarget = activeBoardId.value === 'daily-finance'
    || customBoards.value.some((board) => board.name === activeBoardName.value)
    ? activeBoardName.value : defaultBoardName;
  const boardName = input.boardName?.trim() ?? pinTarget;
  if (!boardName) throw new Error('看板名称不能为空');
  if (input.span !== undefined && input.span !== 1 && input.span !== 2) throw new Error('不支持的小组件列宽');
  const now = new Date().toISOString();
  const { select, ...fields } = input;
  const item: ResearchDashboardItem = {
    ...fields,
    title,
    sourcePath,
    boardName,
    span: input.span ?? 1,
    id: uuid(),
    refreshSeconds: 0,
    lastRefreshedAt: now,
    pinnedAt: now,
    tags: [...(input.tags ?? [])],
  };
  dashboards.value.push(item);
  if (select !== false) selectDashboard(item.id);
  return dashboards.value.find((dashboard) => dashboard.id === item.id)!;
}

function automationDashboard(task: { id: string; widget_path?: string; board_name?: string }): ResearchDashboardItem | undefined {
  if (!task.widget_path) return undefined;
  const matches = dashboards.value.filter(item => item.sourcePath === task.widget_path);
  const target = task.board_name?.trim();
  if (target) return matches.find(item => item.automationBoards?.[task.id] === target) ?? matches.find(item => item.boardName === target);
  return matches.length === 1 ? matches[0] : undefined;
}

function removeDashboard(id: string): void {
  const removed = dashboards.value.find((item) => item.id === id);
  if (!removed) return;
  const boardId = boardTabs.value.find(board => board.name === removed.boardName)?.id;
  tasks.value = tasks.value.filter(task => task.boardId !== boardId || task.sessionId !== removed.sourceSessionId || task.sourcePath !== removed.sourcePath);
  dashboards.value = dashboards.value.filter((item) => item.id !== id);
  if (activeDashboardId.value === id || !visibleDashboards.value.length) {
    const keepBoard = [...builtInBoards, ...customBoards.value].some((board) => board.name === activeBoardName.value);
    const next = visibleDashboards.value[0] ?? (keepBoard ? undefined : dashboards.value[0]);
    activeDashboardId.value = next?.id ?? null;
    if (next) activeBoardName.value = next.boardName ?? defaultBoardName;
    else if (!keepBoard) activeBoardName.value = '看板入门';
  }
}

function selectDashboard(id: string): void {
  if (boardTabs.value.some((board) => board.id === id)) {
    setActiveBoard(id);
    return;
  }
  const item = dashboards.value.find((dashboard) => dashboard.id === id);
  if (item) {
    activeDashboardId.value = id;
    activeBoardName.value = item.boardName ?? defaultBoardName;
  }
}

function setActiveBoard(name: string): void {
  const board = boardTabs.value.find((item) => item.id === name || item.name === name);
  if (!board) return;
  activeBoardName.value = board.name;
  if (!visibleDashboards.value.some((item) => item.id === activeDashboardId.value)) {
    activeDashboardId.value = visibleDashboards.value[0]?.id ?? null;
  }
}

function availableBoardName(title: string, id: string): string {
  const base = title.trim() || '未命名看板';
  const taken = new Set(boardTabs.value.filter(item => item.id !== id).map(item => item.name));
  let name = base;
  for (let suffix = 2; taken.has(name); suffix += 1) name = `${base} ${suffix}`;
  return name;
}

function registerBoard(id: string, title: string): void {
  initialize();
  if (builtInBoards.some(item => item.id === id)) return;
  const existing = customBoards.value.find(item => item.id === id);
  const name = availableBoardName(title, id);
  if (existing) {
    if (existing.name !== name) renameBoard(id, name);
    existing.serverOwned = true;
  }
  else customBoards.value.push({ id, name, serverOwned: true });
}

function syncBoards(canvases: Array<{ id: string; title: string }>): void {
  initialize();
  for (const board of customBoards.value) if (board.serverOwned && !canvases.some(item => item.id === board.id)) removeBoard(board.id);
  for (const canvas of canvases) registerBoard(canvas.id, canvas.title);
}

function addBoard(title = '未命名看板'): { id: string; name: string } {
  initialize();
  const base = title.trim();
  if (!base) throw new Error('看板名称不能为空');
  let name = base;
  let suffix = 2;
  while (boards.value.includes(name)) name = `${base} ${suffix++}`;
  const board = { id: uuid(), name };
  customBoards.value.push(board);
  setActiveBoard(board.id);
  return board;
}

function openPresetBoard(preset: PresetBoardId): void {
  initialize();
  if (preset === 'onboarding' || preset === 'daily-finance') { setActiveBoard(preset); return; }
  const existing = customBoards.value.find(board => board.preset === preset);
  if (existing) { setActiveBoard(existing.id); return; }
  const board = addBoard(preset === 'productivity' ? '个人效率' : '来点酷的');
  const saved = customBoards.value.find(item => item.id === board.id)!;
  saved.preset = preset;
}

function toggleWidgetSpan(id: string): void {
  const item = dashboards.value.find((dashboard) => dashboard.id === id);
  if (item) item.span = item.span === 2 ? 1 : 2;
}

function renameBoard(id: string, title: string): void {
  const board = boardTabs.value.find((item) => item.id === id);
  if (!board) throw new Error('看板不存在');
  if (builtInBoards.some((item) => item.id === id)) throw new Error('内置看板不能重命名');
  const name = title.trim();
  if (!name) throw new Error('看板名称不能为空');
  if (board.name === name) return;
  if (boards.value.includes(name)) throw new Error('看板名称已存在');
  const oldName = board.name;
  const custom = customBoards.value.find((item) => item.id === id);
  if (custom) custom.name = name;
  else customBoards.value.push({ id, name });
  for (const item of dashboards.value) {
    if ((item.boardName ?? defaultBoardName) === oldName) item.boardName = name;
  }
  if (activeBoardName.value === oldName) activeBoardName.value = name;
}

function removeBoard(id: string): void {
  const board = boardTabs.value.find((item) => item.id === id);
  if (!board) return;
  if (builtInBoards.some((item) => item.id === id)) throw new Error('内置看板不能删除');
  const name = board.name;
  tasks.value = tasks.value.filter(task => task.boardId !== id);
  dashboards.value = dashboards.value.filter((item) => (item.boardName ?? defaultBoardName) !== name);
  customBoards.value = customBoards.value.filter((item) => item.id !== id);
  if (activeBoardName.value === name) setActiveBoard('onboarding');
}

function removeTask(sessionId: string): void {
  tasks.value = tasks.value.filter(task => task.sessionId !== sessionId);
}

function refreshAllOnBoard(): void {
  const now = new Date().toISOString();
  for (const item of visibleDashboards.value) item.lastRefreshedAt = now;
}

function setRefreshInterval(id: string, seconds: DashboardRefreshInterval): void {
  if (![0, 60, 300, 900].includes(seconds)) throw new Error('不支持的看板刷新间隔');
  const item = dashboards.value.find((dashboard) => dashboard.id === id);
  if (item) item.refreshSeconds = seconds;
}

function touchRefresh(id: string): void {
  const item = dashboards.value.find((dashboard) => dashboard.id === id);
  if (item) item.lastRefreshedAt = new Date().toISOString();
}

export function resetDashboardsForTest(): void {
  initialized = false;
  dashboards.value = [];
  tasks.value = [];
  activeDashboardId.value = null;
  activeBoardName.value = '看板入门';
  customBoards.value = [];
  storageError.value = null;
  promptDraft.value = '';
}

export function useDashboards() {
  initialize();
  return {
    dashboards,
    tasks,
    boards,
    boardTabs,
    activeBoardPreset,
    openPresetBoard,
    activeBoardId,
    addBoard,
    registerBoard,
    syncBoards,
    renameBoard,
    removeBoard,
    removeTask,
    promptDraft,
    activeBoardName,
    setActiveBoard,
    visibleDashboards,
    toggleWidgetSpan,
    refreshAllOnBoard,
    activeDashboardId,
    activeDashboard,
    storageError,
    addDashboard,
    removeDashboard,
    automationDashboard,
    selectDashboard,
    setRefreshInterval,
    touchRefresh,
    resetDashboardsForTest,
  };
}
