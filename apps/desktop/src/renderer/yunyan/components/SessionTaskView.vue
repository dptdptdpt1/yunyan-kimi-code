<script setup lang="ts">
import { computed, ref } from 'vue';
import type { TaskItem } from '@moonshot-ai/app-core/client/types';
import { cronScheduleText, formatDuration } from '@moonshot-ai/app-core/lib';
import { useI18n } from 'vue-i18n';
import { Button, Icon, IconButton, Menu, MenuItem, StatusDot, focusMenuContainerItem } from '@moonshot-ai/app-ui';
import { useIsDark } from '@moonshot-ai/app-core/composables';
import { useAnchoredMenu } from '@moonshot-ai/app-components';
import emptyTasks from '../assets/scheduled-tasks-empty.svg';
import emptyTasksDark from '../assets/scheduled-tasks-empty-dark.svg';
import { useConfirmDialog } from '@moonshot-ai/app-client/composables';
import { useScheduledTasks } from '../composables/useScheduledTasks';

const props = defineProps<{
  tasks: readonly TaskItem[];
  cancellingIds?: ReadonlySet<string>;
  engineeringMode?: boolean;
  sessionId?: string;
  embedded?: boolean;
}>();
const category = ref<'scheduled' | 'activity'>(props.engineeringMode && props.tasks.length ? 'activity' : 'scheduled');
const { result: scheduled, supported, loading, error, cancelling, refresh, cancel } = useScheduledTasks(() => props.sessionId, () => true);
const { confirm } = useConfirmDialog();
const isDark = useIsDark();
const createMenu = ref<InstanceType<typeof Menu> | null>(null);
const { open: createMenuOpen, menuStyle: createMenuStyle, toggleAnchored: toggleCreateMenu, close: closeCreateMenu } = useAnchoredMenu(createMenu);
const hasTasks = computed(() => props.tasks.length > 0 || Boolean(scheduled.value?.tasks.length));
const activeCategory = computed(() => props.engineeringMode && hasTasks.value ? category.value : 'scheduled');
let createTrigger: HTMLElement | null = null;
async function openCreateMenu(event: MouseEvent): Promise<void> {
  createTrigger = event.currentTarget as HTMLElement;
  await toggleCreateMenu(event, 'right');
  createMenu.value?.el?.querySelector<HTMLButtonElement>('button')?.focus();
}
function onCreateMenuKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeCreateMenu();
    createTrigger?.focus();
  } else if (createMenu.value?.el && focusMenuContainerItem(createMenu.value.el, event.key, event.shiftKey)) {
    event.preventDefault();
  }
}
async function cancelScheduledTask(id: string): Promise<void> {
  const sessionId = props.sessionId;
  const approved = await confirm({ title: '取消定时任务？', message: '取消后不会再定时执行，已经开始的执行不受影响。', confirmLabel: '取消任务', cancelLabel: '保留任务', variant: 'danger' });
  if (approved && sessionId === props.sessionId) await cancel(id);
}
const emit = defineEmits<{
  cancel: [taskId: string];
  inspect: [task: TaskItem];
  createTaskPrompt: [prompt: string];
}>();
const { t } = useI18n();
const filter = ref<'all' | 'run' | 'done' | 'error'>('all');
const filters = [
  { id: 'all', label: '全部' },
  { id: 'run', label: '运行中' },
  { id: 'done', label: '已完成' },
  { id: 'error', label: '异常' },
] as const;
const stateLabels: Record<TaskItem['state'], string> = { run: '运行中', done: '已完成', fail: '异常', cancelled: '已取消' };
const counts = computed(() => {
  const summary = { all: props.tasks.length, run: 0, done: 0, error: 0 };
  for (const task of props.tasks) {
    if (task.state === 'run') summary.run += 1;
    else if (task.state === 'done') summary.done += 1;
    else summary.error += 1;
  }
  return summary;
});
const visibleTasks = computed(() => props.tasks.filter((task) =>
  filter.value === 'all' || (filter.value === 'error'
    ? task.state === 'fail' || task.state === 'cancelled' : task.state === filter.value),
));
const quickTasks = [
  { title: '每日盘前公告监控', prompt: '请协助创建每日盘前公告监控任务。先确认关注标的、交易日、时区、执行时间与授权数据源，再使用当前可用的定时或后台任务能力配置，汇总重大公告、来源链接与待核实风险。如果当前环境不支持定时执行，请明确告知，不要宣称已创建。' },
  { title: '定期财报数据更新', prompt: '请协助创建定期财报数据更新任务。先确认研究标的、财报口径、更新频率和本地输出位置，再通过授权只读数据源更新财报摘要及看板，标注来源和时间；缺失项显示未获取。请说明实际可用的定时或后台执行方式，并在执行前确认必要权限。' },
];
const createTaskPrompt = '请帮我创建一个任务。先确认任务目标、输入材料、执行时间和交付结果；如需定时执行，请确认当前环境支持的调度能力，说明执行条件后再创建。';

function canInspect(task: TaskItem): boolean {
  return task.kind === 'subagent' || task.kind === 'tool' || Boolean(task.meta || task.output?.length);
}

function kindLabel(task: TaskItem): string {
  if (task.kind === 'subagent') return '子任务';
  if (task.kind === 'tool') return '工具';
  return '后台';
}

function durationLabel(task: TaskItem): string {
  return task.durationMs === undefined ? task.timing : formatDuration(task.durationMs, { h: '时', m: '分', s: '秒' });
}
</script>

<template>
  <section class="task-center" :class="{ embedded }" :aria-label="embedded ? '当前会话的临时任务' : '投研任务中心'">
    <header v-if="!embedded" class="heading"><div><h1>任务中心</h1><p>{{ activeCategory === 'activity' ? '跟踪当前会话的任务进度，查看结果与异常' : '让云研按计划自动执行任务，并把结果定时送达' }}</p></div><div class="create-actions"><Button variant="primary" size="sm" icon="plus" @click="emit('createTaskPrompt', createTaskPrompt)">新建任务</Button><IconButton class="create-presets" size="sm" label="常用研究任务" :aria-expanded="createMenuOpen" aria-haspopup="menu" @click="openCreateMenu"><Icon name="chevron-down" /></IconButton></div></header>
    <Teleport to="body"><Menu v-if="createMenuOpen" ref="createMenu" class="ui-menu-floating task-create-menu" :style="createMenuStyle" aria-label="常用研究任务" @keydown="onCreateMenuKeydown"><MenuItem v-for="task in quickTasks" :key="task.title" @click="closeCreateMenu(); emit('createTaskPrompt', task.prompt)"><template #icon><Icon name="calendar-schedule" /></template>{{ task.title }}</MenuItem><MenuItem v-if="sessionId" separator /><MenuItem v-if="sessionId" :disabled="loading || cancelling.size > 0" @click="closeCreateMenu(); refresh()"><template #icon><Icon name="refresh" /></template>刷新定时任务</MenuItem></Menu></Teleport>
    <nav v-if="engineeringMode && hasTasks" class="categories" aria-label="任务类型"><button type="button" :aria-pressed="activeCategory === 'scheduled'" @click="category = 'scheduled'">定时任务</button><button type="button" :aria-pressed="activeCategory === 'activity'" @click="category = 'activity'">会话任务<span v-if="tasks.length">{{ tasks.length }}</span></button><Button v-if="activeCategory === 'scheduled' && sessionId" variant="ghost" size="sm" icon="refresh" :disabled="loading || cancelling.size > 0" @click="refresh">刷新</Button></nav>
    <template v-if="activeCategory === 'scheduled'">
      <p v-if="error" class="task-error" role="alert">{{ error }}</p>
      <p v-if="loading" class="loading-state" role="status">正在读取定时任务…</p>
      <ul v-if="scheduled?.tasks.length" class="scheduled-list">
        <li v-for="task in scheduled.tasks" :key="task.id" class="scheduled-card">
          <div class="scheduled-top"><Icon name="clock" /><strong>{{ task.recurring ? '重复任务' : '单次任务' }}</strong><Button variant="ghost" size="sm" :disabled="cancelling.has(task.id)" :aria-label="`取消定时任务：${task.prompt}`" @click="cancelScheduledTask(task.id)">{{ cancelling.has(task.id) ? '取消中…' : '取消任务' }}</Button></div>
          <p class="scheduled-prompt">{{ task.prompt }}</p>
          <footer><span :title="task.cron">{{ cronScheduleText(t, task.cron) }}</span><span>{{ scheduled.timezone === 'Asia/Shanghai' ? '北京时间' : scheduled.timezone }}</span><span v-if="task.lastFiredAt">上次触发 {{ new Date(task.lastFiredAt).toLocaleString('zh-CN', { timeZone: scheduled.timezone }) }}</span><span v-if="task.nextFireAt">下次预计 {{ new Date(task.nextFireAt).toLocaleString('zh-CN', { timeZone: scheduled.timezone }) }}</span><span v-else>暂无下次执行时间</span><span v-if="task.stale">已过期，稍后会自动清理</span></footer>
        </li>
      </ul>
      <div v-else-if="!loading && !error" class="empty-state scheduled-empty"><img v-if="!embedded" :src="isDark ? emptyTasksDark : emptyTasks" width="120" height="120" alt="" /><h2>{{ !sessionId ? '选择会话查看定时任务' : supported === false ? '当前版本暂不支持定时任务，请升级云研桌面应用' : '当前会话暂无定时任务' }}</h2><button v-if="supported !== false && !embedded" type="button" class="empty-create" @click="emit('createTaskPrompt', createTaskPrompt)">新建任务</button></div>
      <p v-if="scheduled?.tasks.length" class="schedule-note">{{ scheduled.schedulerEnabled ? '当前会话的定时调度已启用' : '当前会话的定时调度未启用' }}。需保持云研运行；时间为预计值，云研忙碌时可能顺延执行。</p>
    </template>
    <template v-else>
    <dl v-if="tasks.length" class="metrics">
      <div><dt>总任务</dt><dd>{{ counts.all }}</dd></div>
      <div><dt>运行中</dt><dd>{{ counts.run }}</dd></div>
      <div><dt>已完成</dt><dd>{{ counts.done }}</dd></div>
      <div><dt>异常/已取消</dt><dd>{{ counts.error }}</dd></div>
    </dl>
    <nav v-if="tasks.length" class="filters" aria-label="任务状态筛选"><button v-for="item in filters" :key="item.id" type="button" :class="{ selected: filter === item.id }" :aria-pressed="filter === item.id" @click="filter = item.id">{{ item.label }} <span>{{ counts[item.id] }}</span></button></nav>
    <ul v-if="visibleTasks.length" class="task-list">
      <li v-for="task in visibleTasks" :key="task.id" class="task-row">
        <span class="state" :class="{ failed: task.state === 'fail' }"><StatusDot :status="task.state" />{{ stateLabels[task.state] }}</span>
        <div class="task-body"><div class="task-title"><strong>{{ task.name }}</strong><span class="kind">{{ kindLabel(task) }}</span></div><div class="meta"><span v-if="task.meta">{{ task.meta }}</span><span v-if="durationLabel(task)" class="duration">{{ durationLabel(task) }}</span></div></div>
        <div class="task-actions">
          <Button v-if="task.state === 'run'" variant="ghost" size="sm" icon="stop" :disabled="cancellingIds?.has(task.id)" @click="emit('cancel', task.id)">{{ cancellingIds?.has(task.id) ? '取消中…' : '取消' }}</Button>
          <Button v-if="canInspect(task)" variant="secondary" size="sm" trailing-icon="chevron-right" :aria-label="`查看任务：${task.name}`" @click="emit('inspect', task)">查看</Button>
        </div>
      </li>
    </ul>
    <div v-else class="empty-state"><Icon name="clock" size="lg" /><h2>{{ tasks.length ? '该状态下暂无任务' : '当前会话暂无任务' }}</h2><p>{{ tasks.length ? '切换筛选条件查看其他任务，或发起新的研究。' : '通过会话告诉云研你想完成什么。' }}</p><Button v-if="tasks.length" variant="secondary" size="sm" @click="filter = 'all'">查看全部任务</Button><Button v-else-if="!embedded" variant="secondary" size="sm" icon="plus" @click="emit('createTaskPrompt', createTaskPrompt)">新建任务</Button></div>
    </template>
  </section>
</template>

<style scoped>
.task-center { box-sizing: border-box; display: flex; flex-direction: column; gap: 24px; height: 100%; min-height: 0; overflow: auto; padding: 100px max(56px, calc((100% - 800px) / 2)) 32px; scrollbar-gutter: stable both-edges; background: light-dark(#fff, var(--color-surface)); color: var(--color-text); font-family: var(--font-ui); }
h1, h2, p, dl, dd { margin: 0; }
h1 { font-size: 20px; font-weight: 500; line-height: 28px; }
.categories { display: flex; align-items: center; gap: 8px; }
.categories > button { padding: 8px 12px; border: 0; border-radius: 999px; background: transparent; color: var(--color-text); font: inherit; font-size: 14px; line-height: 20px; cursor: pointer; }
.categories > button[aria-pressed=true] { background: var(--color-well); }
.categories span { margin-left: 6px; }
.categories > :last-child:not([aria-pressed]) { margin-left: auto; }
.scheduled-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; padding: 0; margin: 0; list-style: none; }
.scheduled-card { min-width: 0; padding: 18px; border: .5px solid var(--color-line); border-radius: 18px; }
.scheduled-top { display: flex; align-items: center; gap: 8px; font-size: 14px; }
.scheduled-top strong { flex: 1; font-weight: 500; }
.scheduled-prompt { margin: 12px 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14px; line-height: 20px; color: var(--color-text-muted); }
.scheduled-card footer { display: flex; flex-wrap: wrap; gap: 6px 12px; padding-top: 12px; color: var(--color-text-faint); font-size: 12px; line-height: 18px; }
.task-error { color: var(--color-danger); font-size: 14px; }
.schedule-note, .loading-state { font-size: 14px; line-height: 20px; color: var(--color-text-muted); }
@media (max-width: 760px) { .scheduled-list { grid-template-columns: minmax(0, 1fr); } }
h2 { font-size: var(--text-base); }
.task-center.embedded { height: auto; gap: 16px; padding: 16px 0 0; overflow: visible; scrollbar-gutter: auto; background: transparent; }
.task-center.embedded .empty-state { min-height: 0; padding: 16px; }
.heading { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
.heading p { margin-top: 8px; color: var(--color-text-muted); font-size: 14px; line-height: 20px; }
.heading .create-actions { position: relative; flex: none; }
.heading .create-actions > :deep(.ui-button) { height: 32px; padding: 6px 12px; border: 0; border-radius: 10px; background: var(--color-text); color: var(--color-surface); font-size: 14px; font-weight: 400; line-height: 20px; }
.heading .create-presets { position: absolute; left: calc(100% + 4px); top: 2px; opacity: 0; color: var(--color-text-muted); }
.heading .create-actions:hover .create-presets, .heading .create-actions:focus-within .create-presets { opacity: 1; }
.task-create-menu { z-index: 100; font-family: var(--font-work-ui); font-size: 14px; }
.metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-3); }
.metrics > div { background: var(--color-surface-raised); border: 1px solid var(--color-line); border-radius: var(--radius-lg); padding: var(--space-4); }
dt { font-size: var(--text-sm); color: var(--color-text-muted); }
dd { margin-top: var(--space-3); font-size: var(--text-2xl); font-variant-numeric: tabular-nums; }
.filters { display: flex; gap: var(--space-2); flex-wrap: wrap; }
.filters button { padding: var(--space-2) var(--space-3); border: 1px solid transparent; border-radius: var(--radius-md); background: transparent; color: var(--color-text-muted); font: inherit; font-size: var(--text-sm); cursor: pointer; }
.filters button:hover { background: var(--color-hover); }
.filters button.selected { border-color: var(--color-line); background: var(--color-surface-raised); color: var(--color-accent); }
.filters button:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
.filters span { margin-left: var(--space-1); font-variant-numeric: tabular-nums; }
.task-list { display: flex; flex-direction: column; gap: var(--space-2); list-style: none; padding: 0; margin: 0; }
.task-row { display: flex; align-items: center; gap: var(--space-4); padding: var(--space-4); border: 1px solid var(--color-line); border-radius: var(--radius-lg); background: var(--color-surface-raised); }
.state { display: flex; align-items: center; gap: var(--space-2); min-width: 72px; color: var(--color-text-muted); font-size: var(--text-xs); }
.state.failed { color: var(--color-danger); }
.task-body { flex: 1; min-width: 0; }
.task-title { display: flex; align-items: baseline; flex-wrap: wrap; gap: var(--space-2); }
.task-title strong { font-size: var(--text-sm); overflow-wrap: anywhere; }
.kind { padding: var(--space-05) var(--space-2); border-radius: var(--radius-md); background: var(--color-well); font-size: var(--text-xs); color: var(--color-text-muted); }
.meta { display: flex; flex-wrap: wrap; gap: var(--space-3); margin-top: var(--space-1); font-size: var(--text-xs); color: var(--color-text-faint); overflow-wrap: anywhere; }
.duration { font-family: var(--font-mono); }
.task-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.empty-state { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: var(--space-4); min-height: 200px; padding: var(--space-6); text-align: center; color: var(--color-text-muted); }
.empty-state p { font-size: var(--text-sm); color: var(--color-text-muted); }
.scheduled-empty { flex: none; min-height: 0; padding: 64px 0 0; gap: 4px; color: var(--color-text-faint); }
.scheduled-empty img { flex: none; width: 120px; height: 120px; margin-bottom: 4px; user-select: none; }
.scheduled-empty h2 { font-size: 14px; font-weight: 400; line-height: 20px; }
.empty-create { border: 0; padding: 0; background: transparent; color: var(--color-accent); font: inherit; font-size: 14px; line-height: 20px; cursor: pointer; }
.empty-create:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 3px; }

@media (max-width: 640px) { .task-center { padding: var(--space-4); } .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); } .task-row { flex-wrap: wrap; } .task-body { flex-basis: 60%; } .task-actions { margin-left: auto; } }
</style>
