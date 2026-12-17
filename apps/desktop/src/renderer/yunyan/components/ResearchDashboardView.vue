<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Button, Dialog, Icon, Input, Menu, MenuItem } from '@moonshot-ai/app-ui';
import type { DashboardTaskRequest } from '../composables/useDashboardTasks';
import { useDashboards, type DashboardRefreshInterval, type DashboardTask, type ResearchDashboardItem } from '../composables/useDashboards';
import { useAnchoredMenu } from '@moonshot-ai/app-components';
import { useConfirmDialog } from '@moonshot-ai/app-client/composables';
import OriginalPresetBoard from './OriginalPresetBoard.vue';
import PresetWidgetFrame from './PresetWidgetFrame.vue';
import TaskCenterView from './TaskCenterView.vue';
import WorkCanvasWidgets from './WorkCanvasWidgets.vue';
import { useWorkAssets } from '../composables/useWorkAssets';
import { useDashboardGenerations } from '../composables/useDashboardGenerations';
import { useAutomations, requestAutomationDraft } from '../composables/useAutomations';
import { useIsDark } from '@moonshot-ai/app-core/composables';
import emptyBoard from '../assets/board-empty.svg';
import emptyBoardDark from '../assets/board-empty-dark.svg';

const props = defineProps<{
  loadFileHtml?: (path: string, sessionId?: string) => Promise<string | null>;
  creating?: boolean;
  embedded?: boolean;
}>();
const emit = defineEmits<{
  openSourceFile: [path: string, sessionId?: string];
  createWithPrompt: [request: DashboardTaskRequest];
  openTask: [sessionId: string];
  checkTask: [task: DashboardTask];
  taskPrompt: [sessionId: string, prompt: string, send: boolean, displayText?: string];
}>();
const {
  automationDashboard, tasks, boardTabs, activeBoardPreset, openPresetBoard, activeBoardId, activeBoardName, visibleDashboards, storageError, addBoard,
  setActiveBoard, selectDashboard, removeDashboard, toggleWidgetSpan, renameBoard, removeBoard,
  setRefreshInterval, touchRefresh, refreshAllOnBoard, removeTask, promptDraft: prompt,
} = useDashboards();
const { tasks: automations, loading: loadingAutomations, error: loadAutomationError, act: actOnAutomation, pending: pendingAutomations, actionError: automationError } = useAutomations();
const work = useWorkAssets();
const assetCanvas = computed(() => work.assets.value.canvases.find(item => item.id === activeBoardId.value));
const boardActionError = ref('');
function editAsset(widgetId: string, request: string): void {
  const widget = work.assets.value.widgets.find(item => item.id === widgetId);
  if (!widget || !activeBoardId.value) return;
  const displayText = `修改「${widget.title}」：${request}`;
  const text = `${displayText}\n\n这是看板上已有的小组件（widget_id=${widget.id}）。先用 WorkAssets 的 read_widget 读取它，在原组件的 index.html 上修改，保留已有交互和存储，再 validate_widget 并 show_widget 展示；不要新建组件。`;
  if (props.embedded) {
    generations.recordInExistingSession({ sessionId: widget.source_session_id, boardId: activeBoardId.value, title: displayText, widgetId: widget.id });
    emit('taskPrompt', widget.source_session_id, text, true, displayText);
  }
  else emit('createWithPrompt', { boardId: activeBoardId.value, prompt: text, displayText, widgetId: widget.id });
}
const pendingTasks = computed(() => tasks.value.filter(task => task.boardId === activeBoardId.value && (!task.published || task.error)));
const generations = useDashboardGenerations();
const boardBusy = computed(() => generations.boardBusy(activeBoardId.value ?? undefined));
const taskWidgetId = ref<string>();
const taskWidget = computed(() => visibleDashboards.value.find(item => item.id === taskWidgetId.value));
const taskDialogOpen = computed({ get: () => Boolean(taskWidget.value), set: (open: boolean) => { if (!open) taskWidgetId.value = undefined; } });
function requestWidgetTask(prompt: string, send = false): void {
  const item = taskWidget.value;
  if (!item?.sourceSessionId || !item.sourcePath) return;
  const request = `${prompt}\n\n目标是「${item.title}」小组件，更新现有小组件文件：${item.sourcePath}。辅助脚本和数据在同一目录；保持现有交互，标注来源与更新时间，缺失数据如实说明。`;
  if (send) emit('taskPrompt', item.sourceSessionId, request, true);
  else requestAutomationDraft(request);
  taskWidgetId.value = undefined;
}
function boundTasks(item: ResearchDashboardItem) {
  return automations.value.filter(task => task.kind === 'widget' && automationDashboard(task)?.id === item.id);
}
function runWidget(item: ResearchDashboardItem): void {
  const bound = boundTasks(item);
  if (bound.length) { for (const task of bound) void actOnAutomation(task, 'run'); return; }
  taskWidgetId.value = item.id;
  requestWidgetTask('请立即运行数据更新流程，重新生成这个小组件。', true);
}
watch(() => automations.value.map(task => ({ path: task.widget_path, completed: task.runs.find(run => run.status === 'completed')?.id })), (current, previous) => {
  for (const task of current) {
    if (!task.completed || task.completed === previous?.find(old => old.path === task.path)?.completed) continue;
    for (const item of visibleDashboards.value) if (item.sourcePath === task.path) void refresh(item.id);
  }
});
interface WidgetView {
  html: string | null;
  error: string;
  loading: boolean;
  version: number;
}
const views = ref(new Map<string, WidgetView>());
const isDark = useIsDark();
const widgetMenu = ref<InstanceType<typeof Menu> | null>(null);
const { open: widgetMenuOpen, menuStyle: widgetMenuStyle, toggleAnchored: toggleWidgetMenu, close: closeWidgetMenu } = useAnchoredMenu(widgetMenu);
const menuWidgetId = ref<string>();
const menuWidget = computed(() => visibleDashboards.value.find((item) => item.id === menuWidgetId.value));
const { confirm } = useConfirmDialog();
const boardMenu = ref<InstanceType<typeof Menu> | null>(null);
const { open: boardMenuOpen, menuStyle: boardMenuStyle, toggleAnchored: toggleBoardMenu, close: closeBoardMenu } = useAnchoredMenu(boardMenu);
const boardEditable = computed(() => activeBoardId.value !== 'onboarding' && activeBoardId.value !== 'daily-finance');
const renameOpen = ref(false);
const boardTitle = ref('');
const renameError = ref('');
let editingBoardId: string | null = null;
function editBoardName(): void {
  closeBoardMenu();
  editingBoardId = activeBoardId.value;
  boardTitle.value = activeBoardName.value;
  renameError.value = '';
  renameOpen.value = true;
}
async function saveBoardName(): Promise<void> {
  if (!editingBoardId) return;
  try {
    if (assetCanvas.value) await work.act({ operation: 'rename_canvas', canvas_id: editingBoardId, title: boardTitle.value });
    renameBoard(editingBoardId, boardTitle.value);
    renameOpen.value = false;
  } catch (cause) {
    renameError.value = cause instanceof Error ? cause.message : String(cause);
  }
}
async function deleteBoard(): Promise<void> {
  const id = activeBoardId.value;
  const name = activeBoardName.value;
  closeBoardMenu();
  boardActionError.value = '';
  if (id && await confirm({ title: `删除「${name}」？`, message: '看板会被删除，其中的小组件和源文件会保留。', confirmLabel: '删除看板', variant: 'danger' })) {
    try {
      if (assetCanvas.value) await work.act({ operation: 'remove_canvas', canvas_id: id });
      removeBoard(id);
    } catch (cause) { boardActionError.value = `删除看板失败：${cause instanceof Error ? cause.message : String(cause)}`; }
  }
}

async function removeWidget(id: string): Promise<void> {
  closeWidgetMenu();
  const item = visibleDashboards.value.find(widget => widget.id === id);
  if (!item) return;
  if (item.sourcePath && (loadingAutomations.value || loadAutomationError.value)) {
    boardActionError.value = loadAutomationError.value || '正在读取关联任务，请稍后再移除';
    return;
  }
  const linked = boundTasks(item);
  const message = linked.length ? `将一并删除关联任务及运行记录：${linked.map(task => task.title).join('、')}。源文件会保留。` : '源文件会保留。';
  if (!await confirm({ title: '移除小组件？', message, confirmLabel: '移除', variant: 'danger' })) return;
  if (linked.some(task => pendingAutomations.value.has(task.id) || task.runs.some(run => run.status === 'running'))) {
    boardActionError.value = '关联任务正在执行，请先停止任务';
    return;
  }
  for (const task of linked) {
    await actOnAutomation(task, 'delete');
    if (automationError.value) return;
  }
  removeDashboard(id);
}

const timers = new Map<string, ReturnType<typeof setInterval>>();
const focusedId = ref<string | null>(null);
const showPresets = ref(false);
const showPrompt = ref(false);
const organizing = ref(false);
const layoutStatus = ref('');
const expandedBoard = ref(false);
const financeRefresh = ref(0);
const promptPlaceholder = '结合你的技能，用易懂的话介绍能搭建的「小组件」和「小组件任务」。先问我几个问题、确认具体需求后，再搭建一个放进新「看板」';
const toolbarButtons = [
  { id: 'edit', label: '编辑看板', path: 'm4 15 1-4L14 2l4 4-9 9-5 1Zm8-11 4 4M4 19h14' },
  { id: 'grid', label: '整理看板', path: 'M3 3h14v14H3zM3 8h14M3 12h14M8 3v14M12 3v14' },
  { id: 'refresh', label: '刷新看板', path: 'M17 7a7 7 0 1 0 0 7M17 2v5h-5' },
  { id: 'expand', label: '展开看板', path: 'M4 9V4h5M16 11v5h-5' },
  { id: 'more', label: '更多看板操作', path: 'M4 10h.1M10 10h.1M16 10h.1' },
];
watch(activeBoardId, () => { boardActionError.value = ''; }, { flush: 'sync' });
watch(activeBoardId, () => {
  layoutStatus.value = '';
  closeWidgetMenu();
  closeBoardMenu();
  showPrompt.value = !activeBoardPreset.value && visibleDashboards.value.length === 0;
  showPresets.value = false;
}, { immediate: true });
async function createBoard(): Promise<void> {
  const board = addBoard();
  prompt.value = '';
  showPrompt.value = true;
  try { await work.act({ operation: 'ensure_canvas', canvas_id: board.id, title: board.name, untitled: true }); } catch (cause) {
    removeBoard(board.id);
    boardActionError.value = `新建看板失败：${cause instanceof Error ? cause.message : String(cause)}`;
  }
}
function submitPrompt(): void {
  const text = prompt.value.trim();
  if (!text || props.creating) return;
  void createWidget(text);
}
async function organize(): Promise<void> {
  if (!activeBoardId.value || organizing.value) return;
  organizing.value = true;
  try { boardActionError.value = ''; await work.act({ operation: 'tidy_canvas', canvas_id: activeBoardId.value }); layoutStatus.value = '已整理'; } catch (cause) { boardActionError.value = `整理看板失败：${cause instanceof Error ? cause.message : String(cause)}`; } finally { organizing.value = false; }
}
function toolbarAction(id: string, event: MouseEvent): void {
  if (id === 'edit') showPrompt.value = !showPrompt.value;
  if (id === 'grid') void organize();
  if (id === 'refresh') void refreshBoard();
  if (id === 'expand') expandedBoard.value = !expandedBoard.value;
  if (id === 'more') void toggleBoardMenu(event, 'right');
}

const boardLoading = computed(() => visibleDashboards.value.some((item) => views.value.get(item.id)?.loading));
const intervals: { value: DashboardRefreshInterval; label: string }[] = [
  { value: 0, label: '手动' },
  { value: 60, label: '1m' },
  { value: 300, label: '5m' },
  { value: 900, label: '15m' },
];
const presets = [
  { title: '财报业绩追踪小组件', description: '营收、利润、ROE 与三表勾稽', prompt: '生成财报业绩追踪小组件，包含营业收入、同比、归母净利润、ROE 以及资产负债表、利润表和现金流量表的勾稽状态，适合双列宽表格。' },
  { title: '估值对比小组件', description: '重点标的 PE / PB 与历史分位', prompt: '生成估值对比小组件，展示重点标的涨跌、PE / PB、历史分位与同业对比，适合半宽指标卡。' },
  { title: '产业链事件追踪小组件', description: '上下游事件、影响与跟进日历', prompt: '生成产业链事件追踪小组件，按上游、中游、下游整理事件日期、来源、影响标的和待验证事项，附跟进日历。' },
];

async function createWidget(prompt: string): Promise<void> {
  showPresets.value = false;
  if (!activeBoardId.value) return;
  if (boardEditable.value) {
    emit('createWithPrompt', { boardId: activeBoardId.value, prompt });
    return;
  }
  const board = addBoard();
  try {
    await work.act({ operation: 'ensure_canvas', canvas_id: board.id, title: board.name, untitled: true });
  } catch (cause) {
    removeBoard(board.id);
    boardActionError.value = `新建看板失败：${cause instanceof Error ? cause.message : String(cause)}`;
    return;
  }
  emit('createWithPrompt', { boardId: board.id, prompt });
}

async function refresh(id: string): Promise<boolean> {
  const item = visibleDashboards.value.find((widget) => widget.id === id);
  if (!item) return false;
  if (!views.value.has(id)) views.value.set(id, { html: null, error: '', loading: false, version: 0 });
  const view = views.value.get(id)!;
  const version = ++view.version;
  view.error = '';
  view.loading = view.html === null;
  try {
    let content: string | null | undefined;
    if (item.sourcePath && props.loadFileHtml) {
      const latestRun = boundTasks(item).flatMap(task => task.runs)
        .filter(run => run.status === 'completed' && run.session_id)
        .toSorted((a, b) => b.started_at.localeCompare(a.started_at))[0];
      content = await props.loadFileHtml(item.sourcePath, latestRun?.session_id ?? item.sourceSessionId);
      if (content === null) throw new Error('源文件不可用，请检查文件路径和读取权限。');
    } else {
      content = item.htmlContent;
      if (content === undefined && item.sourcePath) throw new Error('尚未连接本地文件读取能力。');
    }
    if (views.value.get(id) !== view || version !== view.version) return false;
    if (content === undefined || !content.trim()) throw new Error('小组件暂无 HTML 内容，请先生成或更新源文件。');
    if (view.html !== content) view.html = content;
    touchRefresh(id);
    return true;
  } catch (cause) {
    if (views.value.get(id) === view && version === view.version) {
      view.error = cause instanceof Error ? cause.message : String(cause);
    }
    return false;
  } finally {
    if (views.value.get(id) === view && version === view.version) view.loading = false;
  }
}

async function refreshBoard(): Promise<void> {
  financeRefresh.value += 1;
  await work.refresh();
  const boardName = activeBoardName.value;
  const ids = visibleDashboards.value.map((item) => item.id);
  const results = await Promise.all(ids.map((id) => refresh(id)));
  if (results.every(Boolean) && activeBoardName.value === boardName
    && visibleDashboards.value.length === ids.length
    && visibleDashboards.value.every((item) => ids.includes(item.id))) refreshAllOnBoard();
}

function toggleFocus(id: string): void {
  focusedId.value = focusedId.value === id ? null : id;
  selectDashboard(id);
}

watch(
  () => ({
    widgets: visibleDashboards.value.map(({ id, sourcePath, sourceSessionId, sourceVersion, htmlContent }) => ({ id, sourcePath, sourceSessionId, sourceVersion, htmlContent })),
    loader: props.loadFileHtml,
  }),
  (current, previous) => {
    const ids = new Set(current.widgets.map((item) => item.id));
    for (const id of views.value.keys()) if (!ids.has(id)) views.value.delete(id);
    if (focusedId.value && !ids.has(focusedId.value)) focusedId.value = null;
    for (const item of current.widgets) {
      const old = previous?.widgets.find((widget) => widget.id === item.id);
      if (!old || old.sourcePath !== item.sourcePath || old.htmlContent !== item.htmlContent
        || old.sourceSessionId !== item.sourceSessionId || old.sourceVersion !== item.sourceVersion
        || current.loader !== previous?.loader) void refresh(item.id);
    }
  },
  { immediate: true },
);
watch(
  () => visibleDashboards.value.map(({ id, refreshSeconds }) => ({ id, refreshSeconds })),
  (widgets) => {
    for (const timer of timers.values()) clearInterval(timer);
    timers.clear();
    for (const { id, refreshSeconds } of widgets) {
      if (refreshSeconds) timers.set(id, setInterval(() => {
        if (!views.value.get(id)?.loading) void refresh(id);
      }, refreshSeconds * 1000));
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  for (const timer of timers.values()) clearInterval(timer);
  timers.clear();
  views.value.clear();
});
</script>

<template>
  <section class="research-dashboard" :class="{ 'board-expanded': expandedBoard, 'ai-working': boardBusy }" aria-label="投研看板" @keydown.esc="expandedBoard = false; showPresets = false">
    <nav v-if="!embedded" class="board-tabs" aria-label="选择看板" role="tablist">
      <button v-for="board in boardTabs" :id="`tab-${board.id}`" :key="board.id" type="button" role="tab" :aria-selected="board.id === activeBoardId" aria-controls="active-board-panel" :title="board.name" @click="setActiveBoard(board.id)"><Icon name="board" /><span class="tab-name">{{ board.name }}</span></button>
      <button type="button" class="add-board" aria-label="新建看板" title="新建看板" @click="createBoard"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg></button>
    </nav>
    <div v-if="boardActionError" class="storage-error board-action-error" role="alert"><span>{{ boardActionError }}</span><button type="button" aria-label="关闭错误提示" @click="boardActionError = ''"><Icon name="close" size="sm" /></button></div>
    <p v-if="storageError" class="storage-error" role="alert">{{ storageError }}</p>
    <div id="active-board-panel" class="board-content" :role="embedded ? 'region' : 'tabpanel'" :aria-label="embedded ? activeBoardName : undefined" :aria-labelledby="embedded ? undefined : `tab-${activeBoardId}`">
      <OriginalPresetBoard v-if="activeBoardPreset" :preset="activeBoardPreset" :refresh-token="financeRefresh" @open-board="openPresetBoard" @create-with-prompt="createWidget" />
      <div v-if="pendingTasks.length" class="board-tasks" aria-label="看板生成任务">
        <article v-for="task in pendingTasks" :key="task.sessionId" class="board-task">
          <strong>{{ task.title }}</strong>
          <p :role="task.error ? 'alert' : 'status'">{{ task.error || '小组件准备中，完成后会自动展示在这里' }}</p>
          <div><Button variant="secondary" size="sm" @click="emit('openTask', task.sessionId)">打开会话</Button><Button variant="ghost" size="sm" @click="emit('checkTask', task)">检查产物</Button><Button v-if="task.error" variant="ghost" size="sm" :aria-label="`移除生成任务：${task.title}`" @click="removeTask(task.sessionId)">移除</Button></div>
        </article>
      </div>
    <div v-if="focusedId" class="focus-toolbar"><Button variant="secondary" size="sm" @click="focusedId = null">← 返回看板网格</Button><span>专注视图</span></div>
    <div v-if="visibleDashboards.length" class="widget-grid" :class="{ focused: focusedId !== null }">
      <article v-for="item in visibleDashboards" v-show="!focusedId || focusedId === item.id" :key="item.id" class="widget-card" :class="{ wide: item.span === 2, expanded: focusedId === item.id }" :aria-label="item.title">
        <header class="widget-header">
          <button v-if="item.sourceSessionId" type="button" class="task-link" :aria-label="`查看关联任务：${item.title}`" @click="taskWidgetId = item.id"><Icon name="clock" size="sm" />{{ boundTasks(item).length ? '已关联任务' : '关联任务' }}</button><Button v-if="boundTasks(item).length" variant="ghost" size="sm" :disabled="boundTasks(item).some(task => pendingAutomations.has(task.id) || task.runs.some(run => run.status === 'running'))" @click="runWidget(item)">运行</Button>
          <button type="button" :aria-label="`聚焦：${item.title}`" :aria-pressed="focusedId === item.id" title="切换专注视图" @click="toggleFocus(item.id)"><Icon name="expand" size="sm" /></button>
          <button type="button" :aria-label="`更多操作：${item.title}`" :aria-expanded="widgetMenuOpen && menuWidgetId === item.id" aria-haspopup="menu" @click="menuWidgetId = item.id; toggleWidgetMenu($event, 'right')"><svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="4" cy="10" r="1" fill="currentColor" /><circle cx="10" cy="10" r="1" fill="currentColor" /><circle cx="16" cy="10" r="1" fill="currentColor" /></svg></button>
        </header>
        <div class="viewer" :aria-busy="views.get(item.id)?.loading">
          <p v-if="views.get(item.id)?.loading" class="viewer-message" role="status">正在加载小组件…</p>
          <div v-else-if="views.get(item.id)?.error" class="viewer-message error" role="alert"><Icon name="alert-triangle" /><p>{{ views.get(item.id)?.error }}</p><Button variant="secondary" size="sm" @click="refresh(item.id)">重新加载</Button></div>
          <PresetWidgetFrame v-else-if="views.get(item.id)?.html != null" board="generated" :widget="{ id: item.id, title: item.title, html: views.get(item.id)?.html ?? '' }" :refresh-token="0" auto-height />
        </div>

      </article>
    </div>
      <WorkCanvasWidgets v-if="activeBoardId" :canvas-id="activeBoardId" @edit="editAsset" />
      <div v-if="!activeBoardPreset && !visibleDashboards.length && !pendingTasks.length && !assetCanvas?.placements.length" class="empty-state">
        <img class="empty-icon" :src="isDark ? emptyBoardDark : emptyBoard" width="120" height="120" alt="" />
        <p>看板是展示小组件的地方<br>描述一个小组件，让云研做出来放在这里</p>
      </div>
    </div>
    <Dialog v-model:open="renameOpen" title="编辑看板名称" size="sm" initial-focus="input">
      <form class="rename-form" @submit.prevent="saveBoardName"><Input v-model="boardTitle" aria-label="看板名称" autofocus /><p v-if="renameError" class="error" role="alert">{{ renameError }}</p><Button type="submit" variant="primary" :disabled="!boardTitle.trim()">保存</Button></form>
    </Dialog>
    <p v-if="automationError" class="error" role="alert">{{ automationError }}</p>
    <Dialog v-model:open="taskDialogOpen" :title="taskWidget?.title ?? '关联任务'" size="lg">
      <template v-if="taskWidget?.sourceSessionId">
        <div class="widget-task-actions"><Button variant="secondary" @click="emit('openTask', taskWidget.sourceSessionId); taskWidgetId = undefined">打开来源对话</Button><Button variant="primary" @click="runWidget(taskWidget)">更新小组件</Button></div>
        <TaskCenterView class="widget-task-center" :tasks="[]" :session-id="taskWidget.sourceSessionId" :widget-path="taskWidget.sourcePath" :board-name="taskWidget.boardName" @create-task-prompt="requestWidgetTask($event)" />
      </template>
    </Dialog>
    <Teleport to="body">
      <Menu v-if="boardMenuOpen" ref="boardMenu" class="widget-menu" :style="boardMenuStyle" aria-label="看板操作">
        <MenuItem :disabled="!boardEditable" :description="boardEditable ? undefined : '内置看板不支持修改'" @click="editBoardName">编辑看板名称</MenuItem>
        <MenuItem danger :disabled="!boardEditable" :description="boardEditable ? undefined : '内置看板不支持删除'" @click="deleteBoard">删除看板</MenuItem>
      </Menu>
      <Menu v-if="widgetMenuOpen && menuWidget" ref="widgetMenu" class="widget-menu" :style="widgetMenuStyle" :aria-label="`${menuWidget.title}操作`">
        <div class="widget-menu-heading"><strong>{{ menuWidget.title }}</strong><span v-if="menuWidget.subtitle">{{ menuWidget.subtitle }}</span><span v-if="menuWidget.dataSource">{{ menuWidget.dataSource }}</span><span>最近刷新 {{ new Date(menuWidget.lastRefreshedAt).toLocaleString('zh-CN') }}</span></div>
        <MenuItem :disabled="views.get(menuWidget.id)?.loading" @click="refresh(menuWidget.id); closeWidgetMenu()">重新加载小组件</MenuItem>
        <MenuItem v-if="menuWidget.sourceSessionId" @click="taskWidgetId = menuWidget.id; closeWidgetMenu()">查看关联任务</MenuItem>
        <MenuItem @click="toggleWidgetSpan(menuWidget.id); closeWidgetMenu()">{{ menuWidget.span === 2 ? '切换为单列宽度' : '切换为双列宽度' }}</MenuItem>
        <MenuItem v-if="menuWidget.sourcePath" @click="emit('openSourceFile', menuWidget.sourcePath, menuWidget.sourceSessionId); closeWidgetMenu()">打开源文件</MenuItem>
        <MenuItem separator />
        <MenuItem v-for="interval in intervals" :key="interval.value" role="menuitemradio" :selected="menuWidget.refreshSeconds === interval.value" @click="setRefreshInterval(menuWidget.id, interval.value); closeWidgetMenu()">{{ interval.value === 0 ? '手动刷新' : `每 ${interval.value / 60} 分钟刷新` }}</MenuItem>
        <MenuItem separator />
        <MenuItem danger @click="removeWidget(menuWidget.id)">移除小组件</MenuItem>
      </Menu>
    </Teleport>
    <div v-if="!embedded" class="floating-controls" :class="{ 'with-prompt': showPrompt }">
      <div v-if="showPresets" id="financial-widget-presets" class="presets" aria-label="选择金融小组件">
        <button v-for="preset in presets" :key="preset.title" type="button" @click="createWidget(preset.prompt)"><strong>{{ preset.title }}</strong><span>{{ preset.description }}</span></button>
        <button type="button" @click="setActiveBoard('onboarding')">浏览看板模板 <span>从一个喜欢的模板开始</span></button>
      </div>
      <span v-if="layoutStatus" role="status">{{ layoutStatus }}</span><div class="floating-toolbar" role="toolbar" aria-label="看板工具栏"><button v-for="item in toolbarButtons" :key="item.id" type="button" :class="{ active: item.id === 'edit' && showPrompt }" :aria-label="item.id === 'expand' && expandedBoard ? '收起看板' : item.label" :title="item.label" :aria-pressed="item.id === 'edit' ? showPrompt : item.id === 'expand' ? expandedBoard : item.id === 'more' ? boardMenuOpen : undefined" :disabled="(item.id === 'refresh' && boardLoading) || (item.id === 'grid' && (organizing || !assetCanvas?.placements.length))" @click="toolbarAction(item.id, $event)"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" :stroke-width="item.id === 'more' ? 2 : 1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="item.path" /></svg></button></div>
      <form v-if="showPrompt" class="prompt-card" @submit.prevent="submitPrompt"><textarea v-model="prompt" :placeholder="promptPlaceholder" aria-label="描述你想搭建的小组件" rows="2" @keydown.enter.exact.prevent="!$event.isComposing && submitPrompt()" /><div class="prompt-footer"><button type="button" aria-label="选择小组件模板" @click="showPresets = !showPresets"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true"><path d="M10 4v12M4 10h12" /></svg></button><span class="prompt-hint">描述需求，让云研帮你搭建</span><button type="submit" class="send-prompt" aria-label="发送小组件需求" :disabled="!prompt.trim() || creating"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M10 15V5m-4 4 4-4 4 4" /></svg></button></div></form>
    </div>
  </section>
</template>

<style scoped>
.research-dashboard { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: hidden; color: var(--color-text); background: var(--color-surface); font-family: var(--font-ui); container-type: inline-size; }
.research-dashboard.board-expanded { position: fixed; inset: 0; z-index: 100; }
.board-tabs { display: flex; align-items: center; box-sizing: border-box; flex: 0 0 44px; gap: 4px; padding: 6px 16px 6px 10px; border-bottom: .5px solid var(--color-line); -webkit-app-region: drag; overflow-x: auto; scrollbar-width: none; }
.board-tabs button { display: inline-flex; flex-shrink: 0; align-items: center; justify-content: center; gap: 4px; height: 32px; padding: 0 6px; background: transparent; border: 0; border-radius: 8px; color: var(--color-text-muted); font: inherit; font-size: 14px; line-height: 20px; -webkit-app-region: no-drag; cursor: pointer; white-space: nowrap; max-width: 220px; }
.board-tabs button > .tab-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.board-tabs button[aria-selected=true] { color: var(--color-text); background: var(--color-hover); }
.board-tabs svg { width: 16px; height: 16px; }.board-tabs .add-board { width: 32px; padding: 0; }.board-tabs .add-board svg { width: 20px; height: 20px; }
.board-content { flex: 1; min-height: 0; position: relative; overflow: auto; padding: 16px 16px 88px; scrollbar-width: thin; }
.board-content.show-grid { background-image: radial-gradient(light-dark(#c8ced4, var(--color-line)) 1px, transparent 1px); background-size: 20px 20px; }
.empty-state { position: absolute; inset: 0 0 45px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; pointer-events: none; }
.empty-icon { width: 120px; height: 120px; user-select: none; }
.empty-state p { text-align: center; font-size: 14px; line-height: 20px; color: var(--color-text-muted); }
.floating-controls { position: absolute; z-index: 5; bottom: 20px; left: 50%; display: flex; flex-direction: column; align-items: center; gap: 20px; transform: translateX(-50%); max-width: calc(100% - 24px); }
.floating-controls.with-prompt { bottom: 20px; }
.floating-toolbar { display: flex; align-items: center; gap: 8px; padding: 6px; border: .5px solid var(--color-line); border-radius: 16px; box-shadow: 0 2px 10px 2px #0000001a; background: light-dark(#fffffff2, var(--color-surface-raised)); backdrop-filter: blur(16px); }
.floating-toolbar button { display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; padding: 4px; border: 0; border-radius: 12px; color: light-dark(#686e70, var(--color-text-muted)); background: transparent; cursor: pointer; }.floating-toolbar button.active { color: light-dark(#fff, var(--color-bg)); background: light-dark(#222625, var(--color-text)); }.floating-toolbar button[aria-pressed=true]:not(.active) { background: light-dark(#e8edef, var(--color-hover)); color: light-dark(#20282d, var(--color-text)); }.floating-toolbar svg { width: 20px; height: 20px; }
.prompt-card { box-sizing: border-box; width: min(768px, calc(100cqw - 32px)); padding: 16px 16px 12px; border: 1px solid light-dark(#ececec, var(--color-line)); border-radius: 24px; box-shadow: 0 2px 12px #0000000a; background: light-dark(#fffffff5, var(--color-surface-raised)); backdrop-filter: blur(16px); }
.prompt-card textarea { display: block; box-sizing: border-box; width: 100%; min-height: 48px; max-height: 240px; resize: vertical; padding: 0; border: 0; outline: none; background: transparent; color: light-dark(#42474b, var(--color-text)); font: inherit; font-size: 16px; line-height: 24px; }.prompt-card textarea::placeholder { color: light-dark(#a3a5a6, var(--color-text-faint)); }.prompt-card:focus-within { border-color: light-dark(#c4cdd6, var(--color-text-faint)); }
.prompt-footer { display: flex; align-items: center; gap: 8px; margin-top: 12px; }.prompt-footer button { display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; border: 0; border-radius: 50%; background: transparent; color: light-dark(#555, var(--color-text-muted)); cursor: pointer; }.prompt-footer svg { width: 18px; height: 18px; }.prompt-hint { color: var(--color-text-faint); font-size: 14px; }.prompt-footer .send-prompt { margin-left: auto; color: light-dark(#fff, var(--color-bg)); background: light-dark(#252a2e, var(--color-text)); }.prompt-footer .send-prompt:disabled { opacity: 1; background: light-dark(#d9dbdc, var(--color-line)); cursor: default; }
h2, p { margin: 0; }
h2 { font-size: var(--text-sm); line-height: 1.5; font-weight: 600; }
.widget-card.wide { grid-column: span 2; }
button:hover { background: var(--color-hover); }
button:disabled { opacity: .5; cursor: wait; }
button:focus-visible, select:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
.wide .viewer { min-height: 420px; }
iframe { display: block; width: 100%; height: 100%; border: 0; }
.focus-toolbar { display: flex; align-items: center; gap: var(--space-3); color: var(--color-text-muted); font-size: var(--text-xs); }
.widget-grid.focused { grid-template-columns: minmax(0, 1fr); flex: 1; }
.widget-card.expanded { grid-column: 1 / -1; display: flex; flex-direction: column; height: 100%; }
.expanded .viewer { flex: 1; height: auto; min-height: 420px; }
.presets { position: absolute; bottom: calc(100% + 12px); display: grid; width: 280px; max-width: calc(100cqw - 32px); padding: 6px; border: 1px solid light-dark(#e5e7e9, var(--color-line)); border-radius: 12px; background: light-dark(#fff, var(--color-surface-raised)); box-shadow: 0 6px 30px #0002; }
.presets button { display: flex; flex-direction: column; gap: 5px; padding: 12px; border: 0; border-radius: 7px; text-align: left; background: light-dark(#fff, var(--color-surface-raised)); color: light-dark(#353b40, var(--color-text)); font: inherit; cursor: pointer; }.presets button:hover { background: light-dark(#f4f6f8, var(--color-hover)); }
.presets strong { font-size: var(--text-sm); }
.presets span { color: var(--color-text-muted); font-size: var(--text-xs); }
.viewer-message { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: var(--space-4); padding: var(--space-6); text-align: center; color: var(--color-text-muted); }
.error { color: var(--color-danger); }
.board-action-error { display: flex; align-items: center; gap: 8px; margin: 8px 16px 0; }.board-action-error span { flex: 1; min-width: 0; overflow-wrap: anywhere; }.board-action-error button { display: inline-flex; padding: 2px; border: 0; background: transparent; color: inherit; cursor: pointer; }
.storage-error { padding: var(--space-3); border: 1px solid var(--color-danger); border-radius: var(--radius-md); color: var(--color-danger); font-size: var(--text-sm); }
.rename-form { display: flex; flex-direction: column; gap: 16px; }
.rename-form > :last-child { align-self: flex-end; }
.board-tasks { display: grid; gap: 16px; margin-top: 16px; }
.board-task { padding: 24px; border: .5px solid var(--color-line); border-radius: 16px; background: var(--color-surface-raised); }
.board-task p { color: var(--color-text-muted); margin: 12px 0; }
.board-task [role="alert"] { color: var(--color-danger); }
.board-task > div { display: flex; gap: 8px; }
@keyframes ai-working-board { 0%, 100% { box-shadow: inset 0 0 0 1px #3b82f666, inset 0 0 16px #3b82f633; } 50% { box-shadow: inset 0 0 0 2px #3b82f6cc, inset 0 0 40px #3b82f666; } }
.research-dashboard.ai-working::after { content: ''; position: absolute; inset: 0; z-index: 30; border-radius: inherit; pointer-events: none; animation: ai-working-board 1.8s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .research-dashboard.ai-working::after { animation: none; box-shadow: inset 0 0 0 2px #3b82f6cc, inset 0 0 28px #3b82f659; } }
.widget-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; margin-top: 16px; gap: 16px; }
.widget-card { position: relative; min-width: 0; overflow: hidden; background: var(--color-surface-raised); border: .5px solid var(--color-line); border-radius: 16px; }
.widget-header { position: absolute; z-index: 1; top: 8px; right: 8px; display: flex; flex-wrap: nowrap; gap: 4px; padding: 0; opacity: 0; transition: opacity .15s; }
.widget-card:hover .widget-header, .widget-card:focus-within .widget-header { opacity: 1; }
.widget-header button { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 4px; border: .5px solid var(--color-line); border-radius: 8px; background: var(--color-surface); color: var(--color-text-muted); cursor: pointer; }
.widget-header .task-link { width: auto; gap: 4px; padding-inline: 8px; font-size: 12px; }
.widget-task-actions { display: flex; gap: 12px; }
.widget-task-center { padding: 24px 0 0; height: auto; min-height: 260px; }
.viewer { display: flex; overflow: hidden; background: var(--color-surface-raised); border: 0; min-height: 160px; }
.widget-menu { position: fixed; z-index: var(--z-popover, 1000); max-width: 300px; }
.widget-menu-heading { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; color: var(--color-text-faint); font-size: 12px; overflow-wrap: anywhere; }
.widget-menu-heading strong { font-size: 14px; font-weight: 500; color: var(--color-text); }
@media (hover: none) { .widget-header { opacity: 1; } }
@container (max-width: 760px) { .widget-grid { grid-template-columns: minmax(0, 1fr); } .widget-card.wide { grid-column: auto; } .presets { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 640px) { .board-content { padding: 8px 8px 90px; }.board-tabs { padding-inline: 5px; } }
</style>
