<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { AppAutomation } from '@moonshot-ai/app-core/api';
import { cronScheduleText } from '@moonshot-ai/app-core/lib';
import { useKimiWebClient } from '@moonshot-ai/app-client/client';
import { useConfirmDialog } from '@moonshot-ai/app-client/composables';
import { Button, Dialog, Icon, IconButton, Menu, MenuItem, Switch } from '@moonshot-ai/app-ui';
import { useAnchoredMenu } from '@moonshot-ai/app-components';
import { useAutomations, automationEditPrompt, requestAutomationDraft } from '../composables/useAutomations';
import { useAutomationWidget } from '../composables/useAutomationWidget';
import { useDashboards } from '../composables/useDashboards';
import { useWorkMode } from '../composables/useWorkMode';
import WorkWidgetView from './WorkWidgetView.vue';
import { useWorkAssets } from '../composables/useWorkAssets';
import PresetWidgetFrame from './PresetWidgetFrame.vue';

const props = defineProps<{ task: AppAutomation }>();
const client = useKimiWebClient();
const boards = useDashboards();
const work = useWorkAssets();
const { setNavTab } = useWorkMode();
const { t } = useI18n();
const { act, pending, actionError } = useAutomations();
const { html, error: widgetError, widgetId, assetWidgetId } = useAutomationWidget(() => props.task);
const { confirm } = useConfirmDialog();
const detail = ref(false);
const menu = ref<InstanceType<typeof Menu> | null>(null);
const { open, menuStyle, toggleAnchored, close } = useAnchoredMenu(menu);
const running = computed(() => props.task.runs.find(run => run.status === 'running'));
const schedule = computed(() => {
  const value = props.task.schedule;
  if (value.kind === 'manual') return '手动运行';
  if (value.kind === 'once') return `单次 ${formatTime(value.at)}`;
  if (value.kind === 'interval') return `每 ${value.minutes} 分钟`;
  return `${cronScheduleText(t, value.expression)} · ${value.timezone === 'Asia/Shanghai' ? '北京时间' : value.timezone}`;
});
const statuses = { running: '运行中', completed: '成功', failed: '失败', cancelled: '已取消' };
function formatTime(value: string): string {
  return new Date(value).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
async function openConversation(id: string): Promise<void> {
  await client.selectSession(id);
  setNavTab('work');
  detail.value = false;
}
function openWidget(): void {
  if (assetWidgetId.value) {
    const canvas = work.assets.value.canvases.find(item => item.placements.some(mount => mount.widget_id === assetWidgetId.value));
    if (canvas) { boards.registerBoard(canvas.id, canvas.title); boards.setActiveBoard(canvas.id); setNavTab('dashboard'); detail.value = false; }
    return;
  }
  if (!widgetId.value) return;
  boards.selectDashboard(widgetId.value);
  setNavTab('dashboard');
  detail.value = false;
}
function edit(): void {
  detail.value = false;
  requestAutomationDraft(automationEditPrompt(props.task));
}
async function remove(): Promise<void> {
  close();
  if (await confirm({ title: `删除「${props.task.title}」？`, message: props.task.kind === 'widget' ? '将停止后续执行并删除任务及运行记录。已生成的小组件和会话保留，看板将不再自动更新。' : '将停止后续执行并删除任务及运行记录。已生成的结果会话保留。', confirmLabel: '删除任务', cancelLabel: '取消', variant: 'danger' })) await act(props.task, 'delete');
}
</script>

<template>
  <article class="automation-card" :aria-label="task.title">
    <header><button type="button" class="task-title" @click="detail = true">{{ task.title }}</button><Switch :model-value="task.enabled" :disabled="pending.has(task.id)" :label="`开启或暂停 ${task.title}`" @update:model-value="act(task, 'update', $event)" /><IconButton :label="`${task.title}更多操作`" :aria-expanded="open" aria-haspopup="menu" @click="toggleAnchored($event, 'right')"><Icon name="dots-horizontal" /></IconButton></header>
    <p class="description">{{ task.description }}</p>
    <div v-if="task.kind === 'widget'" class="widget-preview"><WorkWidgetView v-if="assetWidgetId" :widget-id="assetWidgetId" /><PresetWidgetFrame v-else-if="html && widgetId" board="generated" :widget="{ id: widgetId, title: task.title, html }" :refresh-token="0" /><p v-else class="widget-error">{{ widgetError || '正在加载小组件…' }}</p><Button variant="ghost" :disabled="!widgetId && !assetWidgetId" @click="openWidget">打开组件</Button></div>
    <footer><Icon name="clock" /><span>{{ schedule }}</span><span v-if="running">运行中</span><span v-else-if="!task.enabled">已暂停</span><span v-else-if="task.next_run_at">下次执行：{{ formatTime(task.next_run_at) }}</span></footer>
  </article>
  <Teleport to="body"><Menu v-if="open" ref="menu" :style="menuStyle" class="ui-menu-floating automation-menu" @keydown.esc="close"><MenuItem :disabled="pending.has(task.id)" @click="close(); act(task, running ? 'cancel' : 'run')">{{ running ? '取消运行' : '现在运行' }}</MenuItem><MenuItem @click="close(); detail = true">任务详情</MenuItem><MenuItem danger :disabled="Boolean(running) || pending.has(task.id)" @click="remove">删除</MenuItem></Menu></Teleport>
  <Dialog v-model:open="detail" title="任务详情" size="lg">
    <div class="task-details">
      <div class="status-row"><span>任务状态</span><Switch :model-value="task.enabled" :disabled="pending.has(task.id)" :label="`开启或暂停 ${task.title}`" @update:model-value="act(task, 'update', $event)" /></div>
      <h3>名称</h3><p class="field">{{ task.title }}</p><h3>需求说明</h3><p class="field">{{ task.description }}</p>
      <template v-if="task.kind === 'widget'"><h3>已绑定小组件</h3><div class="bound-widget"><WorkWidgetView v-if="assetWidgetId" :widget-id="assetWidgetId" /><PresetWidgetFrame v-else-if="html && widgetId" board="generated" :widget="{ id: widgetId, title: task.title, html }" :refresh-token="0" /><p v-else>{{ widgetError }}</p><Button :disabled="!widgetId && !assetWidgetId" variant="ghost" @click="openWidget">{{ task.board_name }} · 打开组件</Button></div></template>
      <h3>近期运行</h3><div class="run-list"><p v-if="!task.runs.length">暂无运行记录</p><div v-for="run in task.runs" :key="run.id" class="run"><div><time>{{ formatTime(run.started_at) }}</time><span :class="run.delivery_error ? 'failed' : run.status">{{ run.delivery_error ? '结果投递失败' : statuses[run.status] }}</span><Button v-if="run.session_id" variant="ghost" size="sm" @click="openConversation(run.session_id)">查看会话</Button></div><p v-if="run.error || run.delivery_error" class="error">{{ run.error || run.delivery_error }}</p><p v-if="run.status === 'running'">如需工具权限确认，请打开执行会话处理。</p></div></div>
      <p v-if="actionError" class="error" role="alert">{{ actionError }}</p>
      <div class="detail-actions"><Button variant="ghost" @click="openConversation(task.source_session_id)">查看来源会话</Button><Button variant="primary" @click="edit">对话编辑</Button></div>
    </div>
  </Dialog>
</template>

<style scoped>
.automation-card { min-width: 0; border: 1px solid var(--color-line); border-radius: 18px; padding: 18px; }
header { display: flex; align-items: center; gap: 8px; }
.task-title { flex: 1; padding: 0; border: 0; background: transparent; color: var(--color-text); font: inherit; font-size: 16px; font-weight: 500; text-align: left; cursor: pointer; overflow-wrap: anywhere; }
.description { margin: 16px 0; font-size: 14px; line-height: 1.6; color: var(--color-text-muted); white-space: pre-wrap; }
footer { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 16px; font-size: 12px; color: var(--color-text-faint); }
.widget-preview, .bound-widget { overflow: hidden; border-radius: 12px; background: var(--color-well); }
.widget-preview > .preset-frame, .bound-widget > .preset-frame { display: block; width: 100%; height: 240px; border: 0; background: white; }
.widget-error { padding: 16px; font-size: 13px; color: var(--color-text-muted); }
.automation-menu { z-index: 100; }
.task-details { display: flex; flex-direction: column; gap: 12px; font-size: 14px; }
.task-details h3 { margin: 12px 0 0; font-size: 14px; font-weight: 500; }
.status-row { display: flex; justify-content: space-between; align-items: center; }
.field { border-radius: 12px; background: var(--color-well); padding: 14px; margin: 0; white-space: pre-wrap; }
.run-list { padding: 14px; border-radius: 12px; background: var(--color-well); max-height: 220px; min-height: 120px; overflow: auto; }
.run + .run { border-top: 1px solid var(--color-line); padding-top: 8px; margin-top: 8px; }
.run > div { display: flex; align-items: center; gap: 12px; }.run time { flex: 1; }.run p { font-size: 12px; overflow-wrap: anywhere; }
.error, .failed { color: var(--color-danger); }.completed { color: var(--color-text-muted); }
.detail-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
</style>
