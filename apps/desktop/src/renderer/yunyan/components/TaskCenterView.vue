<script setup lang="ts">
import { computed, ref } from 'vue';
import type { TaskItem } from '@moonshot-ai/app-core/client/types';
import type { AppAutomation } from '@moonshot-ai/app-core/api';
import { Button } from '@moonshot-ai/app-ui';
import { useIsDark } from '@moonshot-ai/app-core/composables';
import emptyTasks from '../assets/scheduled-tasks-empty.svg';
import emptyTasksDark from '../assets/scheduled-tasks-empty-dark.svg';
import { useAutomations, automationCreatePrompt } from '../composables/useAutomations';
import AutomationTaskCard from './AutomationTaskCard.vue';
import SessionTaskView from './SessionTaskView.vue';

const props = defineProps<{
  tasks: readonly TaskItem[];
  cancellingIds?: ReadonlySet<string>;
  engineeringMode?: boolean;
  sessionId?: string;
  widgetPath?: string;
  boardName?: string;
}>();
const emit = defineEmits<{ cancel: [taskId: string]; inspect: [task: TaskItem]; createTaskPrompt: [prompt: string] }>();
const category = ref<AppAutomation['kind']>(props.widgetPath ? 'widget' : 'conversation');
const { tasks: automations, error, actionError, loading, supported, schedulerEnabled, refresh } = useAutomations();
const visible = computed(() => automations.value.filter(task => props.widgetPath ? task.kind === 'widget' && task.widget_path === props.widgetPath : task.kind === category.value));
const isDark = useIsDark();
function create(): void {
  const prompt = automationCreatePrompt(props.widgetPath ? 'widget' : category.value, props.boardName, props.widgetPath);
  emit('createTaskPrompt', prompt);
}
</script>

<template>
  <section class="task-center" aria-label="投研任务中心">
    <header class="heading"><div><h1>{{ widgetPath ? '已关联任务' : '任务中心' }}</h1><p>{{ category === 'conversation' ? '让云研按计划自动执行任务，并把结果定时发到会话里。' : '让云研按计划自动执行任务，并把结果定时更新到看板上。' }}</p></div><Button variant="primary" size="sm" icon="plus" :disabled="supported === false" :title="supported === false ? '当前版本暂不支持定时任务' : undefined" @click="create">新建任务</Button></header>
    <nav v-if="!widgetPath" class="categories" aria-label="任务分类"><button type="button" :aria-pressed="category === 'conversation'" @click="category = 'conversation'">对话任务</button><button type="button" :aria-pressed="category === 'widget'" @click="category = 'widget'">小组件任务</button><Button variant="ghost" size="sm" icon="refresh" :disabled="loading" @click="refresh">刷新</Button></nav>
    <p v-if="actionError" role="alert" class="error">{{ actionError }}</p>
    <p v-if="error" role="alert" class="error">任务列表加载失败：{{ error }}</p>
    <p v-if="supported === false" class="error">当前版本暂不支持定时任务，请升级云研桌面应用后再试。</p>
    <p v-if="!schedulerEnabled" class="error">定时调度已关闭，任务暂时不会按计划自动执行。</p>
    <div v-if="visible.length" class="task-grid"><AutomationTaskCard v-for="task in visible" :key="task.id" :task="task" /></div>
    <p v-else-if="loading && supported === undefined" role="status">正在读取任务…</p>
    <div v-else-if="!error && supported !== false" class="empty-state"><img :src="isDark ? emptyTasksDark : emptyTasks" width="120" height="120" alt="" /><h2>{{ widgetPath ? '此小组件暂无关联任务' : category === 'conversation' ? '暂无会话任务' : '暂无小组件任务' }}</h2><button type="button" @click="create">新建任务</button></div>
    <p v-if="automations.length" class="schedule-note">任务保存在本机，需保持云研运行；关机期间错过的计划会在下次启动后补执行一次。工具需要确认时，请打开执行会话处理。</p>
    <details v-if="sessionId || (engineeringMode && tasks.length)" class="session-tasks"><summary>当前会话的临时任务{{ engineeringMode ? '与后台活动' : '' }}</summary><SessionTaskView embedded :tasks="tasks" :engineering-mode="engineeringMode" :session-id="sessionId" :cancelling-ids="cancellingIds" @cancel="emit('cancel', $event)" @inspect="emit('inspect', $event)" @create-task-prompt="emit('createTaskPrompt', $event)" /></details>
  </section>
</template>

<style scoped>
.task-center { box-sizing: border-box; display: flex; flex-direction: column; gap: 24px; height: 100%; min-height: 0; overflow: auto; padding: 100px max(56px, calc((100% - 800px) / 2)) 32px; scrollbar-gutter: stable both-edges; background: light-dark(#fff, var(--color-surface)); color: var(--color-text); font-family: var(--font-ui); }
h1,h2,p { margin: 0; }h1 { font-size: 20px; font-weight: 500; line-height: 28px; }
.heading { display: flex; align-items: center; justify-content: space-between; gap: 16px; }.heading p { margin-top: 8px; color: var(--color-text-muted); font-size: 14px; line-height: 20px; }.heading > :deep(.ui-button) { flex: none; border-radius: 10px; background: var(--color-text); color: var(--color-surface); }
.categories { display: flex; align-items: center; gap: 8px; }.categories > button { padding: 8px 12px; border: 0; border-radius: 999px; background: transparent; color: var(--color-text); font: inherit; font-size: 14px; cursor: pointer; }.categories > button[aria-pressed=true] { background: var(--color-well); }.categories > :last-child { margin-left: auto; }
.task-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 16px; }
.empty-state { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 64px 0 0; color: var(--color-text-faint); }.empty-state h2 { font-size: 14px; font-weight: 400; line-height: 20px; }.empty-state button { border: 0; background: transparent; padding: 0; color: var(--color-accent); font: inherit; font-size: 14px; cursor: pointer; }
.error { color: var(--color-danger); font-size: 14px; }.schedule-note { color: var(--color-text-faint); font-size: 12px; line-height: 20px; }.session-tasks { margin-top: auto; color: var(--color-text-muted); font-size: 13px; }.session-tasks summary { cursor: pointer; }.session-tasks :deep(.task-center) { height: auto; padding: 24px 0; }
@media(max-width:760px) { .task-grid { grid-template-columns: minmax(0,1fr); }.task-center { padding: 40px 24px; } }
</style>
