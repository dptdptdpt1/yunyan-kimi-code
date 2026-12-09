<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useConfirmDialog } from '@moonshot-ai/app-client/composables';
import { useWorkAssets } from '../composables/useWorkAssets';
import { useAutomations, requestAutomationDraft } from '../composables/useAutomations';
import WorkWidgetView from './WorkWidgetView.vue';
import { Button, Dialog } from '@moonshot-ai/app-ui';
import AutomationTaskCard from './AutomationTaskCard.vue';
const props = defineProps<{ canvasId: string }>();
const emit = defineEmits<{ edit: [widgetId: string, prompt: string] }>();
const work = useWorkAssets();
const { tasks, act: actOnAutomation } = useAutomations();
const { confirm } = useConfirmDialog();
const error = ref('');
const grid = ref<HTMLElement>();
const selected = ref<string>();
const detail = computed({ get: () => Boolean(selected.value), set: (open: boolean) => { if (!open) selected.value = undefined; } });
const canvas = computed(() => work.assets.value.canvases.find(item => item.id === props.canvasId));
watch(() => canvas.value?.placements.map(item => item.id) ?? [], async (ids, previous) => {
  const added = previous && ids.find(id => !previous.includes(id));
  if (!added) return;
  await nextTick();
  const mount = Array.from(grid.value?.children ?? []).find(element => (element as HTMLElement).dataset.mountId === added);
  mount?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});
const boundTask = computed(() => tasks.value.find(item => item.id === work.assets.value.bindings.find(binding => binding.widget_id === selected.value)?.automation_id));
async function action(value: Record<string, unknown>): Promise<void> {
  try { error.value = ''; await work.act(value); } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
}
async function remove(mountId: string): Promise<void> {
  if (await confirm({ title: '移除小组件？', message: '仅移除当前看板上的挂载，组件、交互状态和对话中的展示保留。', confirmLabel: '移除', variant: 'danger' })) await action({ operation: 'remove_placement', canvas_id: props.canvasId, mount_id: mountId });
}
function createTask(): void {
  const widget = work.assets.value.widgets.find(item => item.id === selected.value);
  if (!widget) return;
  requestAutomationDraft(`为现有小组件「${widget.title}」安排任务，widget_id=${widget.id}，canvas_id=${props.canvasId}。先用 WorkAssets read_widget 核对输入和数据 Schema，与我确认需求和频率，再创建 Automation 并 bind 到这个 widget_id；不要创建重复组件。`);
  selected.value = undefined;
}
</script>
<template>
  <div v-if="canvas?.placements.length" ref="grid" class="asset-grid">
    <div v-for="placement in canvas.placements" :key="placement.id" :data-mount-id="placement.id" class="asset-mount" :class="{ wide: placement.span === 2 }">
      <WorkWidgetView :widget-id="placement.widget_id" :canvas-id="canvasId" :mount-id="placement.id" />
      <nav aria-label="小组件操作">
        <Button variant="ghost" size="sm" @click="emit('edit', placement.widget_id, `修改现有小组件 widget_id=${placement.widget_id}，请先读取组件，并按我接下来的要求修改。`)">修改</Button>
        <Button variant="ghost" size="sm" @click="selected = placement.widget_id">关联任务</Button>
        <Button variant="ghost" size="sm" @click="action({ operation: 'update_placement', canvas_id: canvasId, mount_id: placement.id, span: placement.span === 2 ? 1 : 2 })">{{ placement.span === 2 ? '单列宽度' : '双列宽度' }}</Button>
        <Button variant="ghost" size="sm" @click="remove(placement.id)">移除</Button>
      </nav>
    </div>
  </div>
  <p v-if="error || work.error.value" role="alert">{{ error || work.error.value }}</p>
  <Dialog v-model:open="detail" title="关联任务" size="lg">
    <template v-if="boundTask"><AutomationTaskCard :task="boundTask" /><Button @click="actOnAutomation(boundTask, boundTask.runs.some(run => run.status === 'running') ? 'cancel' : 'run')">{{ boundTask.runs.some(run => run.status === 'running') ? '取消运行' : '现在运行' }}</Button></template>
    <template v-else><p>这个组件尚未关联任务。</p><Button @click="createTask">通过对话创建任务</Button></template>
  </Dialog>
</template>
<style scoped>
.asset-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin-top: 16px; }
.asset-mount { min-width: 0; }
.wide { grid-column: 1 / -1; }
nav { display: flex; justify-content: flex-end; gap: 4px; padding: 4px; }
[role=alert] { color: var(--color-danger); }
@container (max-width: 760px) { .asset-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
