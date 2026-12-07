<script setup lang="ts">
import { computed, ref } from 'vue';
import type { TaskItem } from '@moonshot-ai/app-core/client/types';
import { formatDuration } from '@moonshot-ai/app-core/lib';
import { Button, Icon, StatusDot } from '@moonshot-ai/app-ui';

const props = defineProps<{
  tasks: readonly TaskItem[];
  cancellingIds?: ReadonlySet<string>;
}>();
const emit = defineEmits<{
  cancel: [taskId: string];
  inspect: [task: TaskItem];
  createTaskPrompt: [prompt: string];
}>();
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
  <section class="task-center" aria-label="投研任务中心">
    <header class="heading"><div><h1>任务中心</h1><p>跟踪研究进度，查看结果与异常</p></div><span class="scope-note">当前任务范围</span></header>
    <dl class="metrics">
      <div><dt>总任务</dt><dd>{{ counts.all }}</dd></div>
      <div><dt>运行中</dt><dd>{{ counts.run }}</dd></div>
      <div><dt>已完成</dt><dd>{{ counts.done }}</dd></div>
      <div><dt>异常/已取消</dt><dd>{{ counts.error }}</dd></div>
    </dl>
    <nav class="filters" aria-label="任务状态筛选"><button v-for="item in filters" :key="item.id" type="button" :class="{ selected: filter === item.id }" :aria-pressed="filter === item.id" @click="filter = item.id">{{ item.label }} <span>{{ counts[item.id] }}</span></button></nav>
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
    <div v-else class="empty-state"><Icon name="clock" size="lg" /><h2>{{ tasks.length ? '该状态下暂无任务' : '让重复研究按计划推进' }}</h2><p>{{ tasks.length ? '切换筛选条件查看其他任务，或发起新的研究。' : '从公告监控或财报更新开始，确认数据源与频率后创建任务。' }}</p><Button v-if="tasks.length" variant="secondary" size="sm" @click="filter = 'all'">查看全部任务</Button></div>
    <section class="quick-start" aria-label="发起研究任务"><h2>常用研究任务</h2><div class="quick-actions"><Button v-for="task in quickTasks" :key="task.title" variant="secondary" size="sm" icon="clock" @click="emit('createTaskPrompt', task.prompt)">{{ task.title }}</Button></div><p>发送需求后确认执行计划；可用能力以当前工作区为准。</p></section>
  </section>
</template>

<style scoped>
.task-center { display: flex; flex-direction: column; gap: var(--space-5); height: 100%; min-height: 0; overflow: auto; padding: var(--space-6); background: var(--color-surface); color: var(--color-text); font-family: var(--font-ui); }
h1, h2, p, dl, dd { margin: 0; }
h1 { font-size: var(--text-xl); }
h2 { font-size: var(--text-base); }
.heading { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
.heading p { margin-top: var(--space-2); color: var(--color-text-muted); font-size: var(--text-sm); }
.scope-note { color: var(--color-text-faint); font-size: var(--text-xs); }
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
.task-actions, .quick-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.empty-state { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: var(--space-4); min-height: 200px; padding: var(--space-6); text-align: center; color: var(--color-text-muted); }
.empty-state p, .quick-start p { font-size: var(--text-sm); color: var(--color-text-muted); }
.quick-start { display: grid; gap: var(--space-3); padding-top: var(--space-5); border-top: 1px solid var(--color-line); }
@media (max-width: 640px) { .task-center { padding: var(--space-4); } .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); } .task-row { flex-wrap: wrap; } .task-body { flex-basis: 60%; } .task-actions { margin-left: auto; } }
</style>
