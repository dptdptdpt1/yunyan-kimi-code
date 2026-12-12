<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useConfirmDialog, usePointerDragSession } from '@moonshot-ai/app-client/composables';
import { useWorkAssets } from '../composables/useWorkAssets';
import { useAutomations, requestAutomationDraft } from '../composables/useAutomations';
import WorkWidgetView from './WorkWidgetView.vue';
import { pinWidget, widgetPinBridge } from '../composables/useWidgetPin';
import type { AppWorkLayout, AppWorkPlacement } from '@moonshot-ai/app-core/api';
import { Button, Dialog, Textarea } from '@moonshot-ai/app-ui';
import { pushDownOverlaps } from '../composables/canvasLayout';
import { useDashboardGenerations } from '../composables/useDashboardGenerations';
import AutomationTaskCard from './AutomationTaskCard.vue';
const props = defineProps<{ canvasId: string }>();
const emit = defineEmits<{ edit: [widgetId: string, request: string]; openTask: [sessionId: string] }>();
const generations = useDashboardGenerations();
const work = useWorkAssets();
const { tasks, act: actOnAutomation } = useAutomations();
const { confirm } = useConfirmDialog();
const error = ref('');
const canPin = Boolean(widgetPinBridge());
async function pin(widgetId: string): Promise<void> {
  try { await pinWidget({ widgetId, canvasId: props.canvasId }); error.value = ''; }
  catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
}
const grid = ref<HTMLElement>();
const selected = ref<string>();
const renaming = ref<string>();
const name = ref('');
const saving = ref(false);
const preview = ref<{ id: string; layout: AppWorkLayout }>();
const pointerOffset = ref({ x: 0, y: 0 });
let gesture: { id: string; layout: AppWorkLayout; x: number; y: number; step: number; resize: boolean } | undefined;
const drag = usePointerDragSession<{ placement: AppWorkPlacement; resize: boolean }>({
  allowTouch: true,
  enabled: () => !saving.value,
  begin: ({ data, origin }) => {
    if (!grid.value || !data.placement.layout) return false;
    gesture = { id: data.placement.id, layout: { ...data.placement.layout }, x: origin.x, y: origin.y, step: (grid.value.clientWidth + 12) / 12, resize: data.resize };
    return true;
  },
  move: point => {
    if (!gesture) return;
    const layout = { ...gesture.layout };
    const dx = point.x - gesture.x;
    const dy = point.y - gesture.y;
    if (layout.mode === 'grid') {
      if (gesture.resize) {
        layout.w = Math.max(2, Math.min(12 - layout.x, layout.w + Math.round(dx / gesture.step)));
        layout.h = Math.max(2, Math.min(33, layout.h + Math.round(dy / 44)));
      } else {
        layout.x = Math.max(0, Math.min(12 - layout.w, layout.x + Math.round(dx / gesture.step)));
        layout.y = Math.max(0, Math.min(10000, layout.y + Math.round(dy / 44)));
      }
    } else if (gesture.resize) {
      layout.w = Math.max(240, Math.min(4000, layout.w + dx));
      layout.h = Math.max(160, Math.min(4000, layout.h + dy));
    } else {
      layout.x = Math.max(0, Math.min(100000, layout.x + dx));
      layout.y = Math.max(0, Math.min(100000, layout.y + dy));
    }
    pointerOffset.value = gesture.resize || layout.mode === 'free' ? { x: 0, y: 0 } : { x: dx - (layout.x - gesture.layout.x) * gesture.step, y: dy - (layout.y - gesture.layout.y) * 44 };
    preview.value = { id: gesture.id, layout };
  },
  end: dropped => {
    gesture = undefined;
    pointerOffset.value = { x: 0, y: 0 };
    const changed = preview.value;
    if (!dropped || !changed) { preview.value = undefined; return; }
    void commitLayout(changed.id, changed.layout).finally(() => { preview.value = undefined; });
  },
});
function layoutOf(placement: AppWorkPlacement): AppWorkLayout {
  return preview.value?.id === placement.id ? preview.value.layout : placement.layout;
}
function mountStyle(placement: AppWorkPlacement, placeholder = false): Record<string, string | number | undefined> {
  const layout = layoutOf(placement);
  const floating = !placeholder && preview.value?.id === placement.id;
  const transform = floating ? `translate(${pointerOffset.value.x}px, ${pointerOffset.value.y}px)` : undefined;
  return layout.mode === 'grid'
    ? { transform, left: `calc(${layout.x} * (100% + 12px) / 12)`, top: `${layout.y * 44}px`, width: `calc(${layout.w} * (100% + 12px) / 12 - 12px)`, height: `${layout.h * 44 - 12}px`, zIndex: floating ? 20 : placeholder ? 0 : undefined }
    : { transform, left: `${layout.x}px`, top: `${layout.y}px`, width: `${layout.w}px`, height: `${layout.h}px`, zIndex: floating ? 20 : placeholder ? 0 : undefined };
}
function keyboardLayout(event: KeyboardEvent, placement: AppWorkPlacement, resize: boolean): void {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  if (saving.value) return;
  const layout = { ...placement.layout };
  const delta = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
  const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
  const step = layout.mode === 'grid' ? 1 : 10;
  if (resize) {
    if (horizontal) layout.w = Math.max(layout.mode === 'grid' ? 2 : 240, Math.min(layout.mode === 'grid' ? 12 - layout.x : 4000, layout.w + delta * step));
    else layout.h = Math.max(layout.mode === 'grid' ? 2 : 160, Math.min(layout.mode === 'grid' ? 33 : 4000, layout.h + delta * step));
  } else if (horizontal) layout.x = Math.max(0, Math.min(layout.mode === 'grid' ? 12 - layout.w : 100000, layout.x + delta * step));
  else layout.y = Math.max(0, Math.min(layout.mode === 'grid' ? 10000 : 100000, layout.y + delta * step));
  void commitLayout(placement.id, layout);
}
async function commitLayout(mountId: string, layout: AppWorkLayout): Promise<void> {
  const items = (canvas.value?.placements ?? []).map(item => ({ id: item.id, layout: item.id === mountId ? layout : item.layout }));
  if (!await action({ operation: 'update_placement', canvas_id: props.canvasId, mount_id: mountId, layout })) return;
  for (const change of pushDownOverlaps(items, mountId)) {
    if (!await action({ operation: 'update_placement', canvas_id: props.canvasId, mount_id: change.id, layout: change.layout })) return;
  }
}
const editing = ref<string>();
const editRequest = ref('');
const editingTitle = computed(() => work.assets.value.widgets.find(item => item.id === editing.value)?.title ?? '小组件');
function startEdit(widgetId: string): void {
  editing.value = widgetId;
  editRequest.value = '';
}
function submitEdit(): void {
  const request = editRequest.value.trim();
  if (!editing.value || !request) return;
  emit('edit', editing.value, request);
  editing.value = undefined;
}
function rename(widgetId: string): void {
  renaming.value = widgetId;
  name.value = work.assets.value.widgets.find(item => item.id === widgetId)?.title ?? '';
}
async function saveName(): Promise<void> {
  if (!name.value.trim() || !renaming.value) return;
  if (await action({ operation: 'rename_widget', widget_id: renaming.value, title: name.value.trim() })) renaming.value = undefined;
}
watch(() => props.canvasId, () => { drag.cancel(); preview.value = undefined; renaming.value = undefined; });
const detail = computed({ get: () => Boolean(selected.value), set: (open: boolean) => { if (!open) selected.value = undefined; } });
const canvas = computed(() => work.assets.value.canvases.find(item => item.id === props.canvasId));
const previewPlacement = computed(() => canvas.value?.placements.find(item => item.id === preview.value?.id));
const canvasHeight = computed(() => Math.max(0, ...(canvas.value?.placements ?? []).map(item => {
  const layout = layoutOf(item);
  return layout.mode === 'grid' ? (layout.y + layout.h) * 44 - 12 : layout.y + layout.h;
})));
watch(() => canvas.value?.placements.map(item => item.id) ?? [], async (ids, previous) => {
  const added = previous && ids.find(id => !previous.includes(id));
  if (!added) return;
  await nextTick();
  const mount = Array.from(grid.value?.children ?? []).find(element => (element as HTMLElement).dataset.mountId === added);
  mount?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});
const boundTask = computed(() => tasks.value.find(item => item.id === work.assets.value.bindings.find(binding => binding.widget_id === selected.value)?.automation_id));
async function action(value: Record<string, unknown>): Promise<boolean> {
  saving.value = true;
  try { error.value = ''; await work.act(value); return true; } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); return false; } finally { saving.value = false; }
}
async function remove(mountId: string): Promise<void> {
  if (await confirm({ title: '移除小组件？', message: '仅从当前看板移除，组件、交互状态和对话中的展示保留。', confirmLabel: '移除', variant: 'danger' })) await action({ operation: 'remove_placement', canvas_id: props.canvasId, mount_id: mountId });
}
function createTask(): void {
  const widget = work.assets.value.widgets.find(item => item.id === selected.value);
  if (!widget) return;
  requestAutomationDraft(`为现有小组件「${widget.title}」安排定时更新任务（组件编号 ${widget.id}，看板编号 ${props.canvasId}）。请先读取组件当前的输入和数据结构，和我确认更新内容和频率，再创建定时任务并关联到这个组件，不要重复创建组件。`);
  selected.value = undefined;
}
</script>
<template>
  <div v-if="canvas?.placements.length" ref="grid" class="asset-grid" :class="{ dragging: drag.active.value }" :style="{ height: `${canvasHeight}px` }">
    <div v-if="previewPlacement" class="asset-placeholder" aria-hidden="true" :style="mountStyle(previewPlacement, true)" />
    <div v-for="placement in canvas.placements" :key="placement.id" :data-mount-id="placement.id" class="asset-mount" :class="{ moving: drag.active.value && preview?.id === placement.id }" :style="mountStyle(placement)">
      <button type="button" class="drag-handle" :aria-label="`拖动${work.assets.value.widgets.find(item => item.id === placement.widget_id)?.title ?? '小组件'}`" title="拖动以移动；方向键微调" :aria-disabled="saving" @pointerdown="drag.onPointerDown($event, { placement, resize: false })" @keydown="keyboardLayout($event, placement, false)"></button>
      <WorkWidgetView :widget-id="placement.widget_id" :canvas-id="canvasId" :mount-id="placement.id" />
      <div v-if="generations.forWidget(placement.widget_id)" class="widget-editing" :class="{ failed: generations.forWidget(placement.widget_id)?.failed }" :role="generations.forWidget(placement.widget_id)?.failed ? 'alert' : 'status'">
        <template v-if="generations.forWidget(placement.widget_id)?.failed">修改失败<button type="button" @click="emit('openTask', generations.forWidget(placement.widget_id)!.sessionId)">打开会话</button><button type="button" :aria-label="`关闭提示：${generations.forWidget(placement.widget_id)!.title}`" @click="generations.dismiss(generations.forWidget(placement.widget_id)!.sessionId)">×</button></template>
        <template v-else><span class="widget-editing-dot" aria-hidden="true" />AI 正在修改…<button type="button" @click="emit('openTask', generations.forWidget(placement.widget_id)!.sessionId)">查看</button></template>
      </div>
      <details class="widget-menu"><summary aria-label="更多小组件操作">⋯</summary><nav aria-label="小组件操作">
        <Button variant="ghost" size="sm" @click="startEdit(placement.widget_id)">让 AI 修改</Button>
        <Button v-if="canPin" variant="ghost" size="sm" @click="pin(placement.widget_id)">固定至桌面</Button>
        <Button variant="ghost" size="sm" @click="rename(placement.widget_id)">重命名</Button>
        <Button variant="ghost" size="sm" @click="selected = placement.widget_id">关联任务</Button>
        <Button variant="ghost" size="sm" @click="remove(placement.id)">移除</Button>
      </nav></details>
      <button type="button" class="resize-handle" :aria-label="`缩放${work.assets.value.widgets.find(item => item.id === placement.widget_id)?.title ?? '小组件'}`" title="拖动以缩放；方向键微调" :aria-disabled="saving" @pointerdown="drag.onPointerDown($event, { placement, resize: true })" @keydown="keyboardLayout($event, placement, true)">◢</button>
    </div>
  </div>
  <Dialog :open="Boolean(editing)" :title="`让 AI 修改「${editingTitle}」`" size="md" initial-focus="input" @update:open="open => { if (!open) editing = undefined; }">
    <form id="widget-edit-form" class="widget-edit" @submit.prevent="submitEdit">
      <Textarea v-model="editRequest" :rows="4" aria-label="修改要求" placeholder="想怎么改？例如：改成按行业分组，涨跌幅保留两位小数，加一列成交额" @keydown.enter.meta.prevent="submitEdit" @keydown.enter.ctrl.prevent="submitEdit" />
      <p class="widget-edit-hint">AI 会读取这个组件并在原组件上修改，不会新建组件。</p>
    </form>
    <template #foot>
      <Button variant="secondary" @click="editing = undefined">取消</Button>
      <Button type="submit" form="widget-edit-form" variant="primary" :disabled="!editRequest.trim()">发送</Button>
    </template>
  </Dialog>
  <Dialog :open="Boolean(renaming)" title="重命名小组件" @update:open="open => { if (!open) renaming = undefined; }">
    <form @submit.prevent="saveName"><input v-model="name" aria-label="小组件名称" maxlength="120" autofocus /><Button type="submit" :disabled="saving || !name.trim()">保存</Button></form><p v-if="error" role="alert">{{ error }}</p>
  </Dialog>
  <p v-if="error || work.error.value" role="alert">{{ error || work.error.value }}</p>
  <Dialog v-model:open="detail" title="关联任务" size="lg">
    <template v-if="boundTask"><AutomationTaskCard :task="boundTask" /><Button @click="actOnAutomation(boundTask, boundTask.runs.some(run => run.status === 'running') ? 'cancel' : 'run')">{{ boundTask.runs.some(run => run.status === 'running') ? '取消运行' : '现在运行' }}</Button></template>
    <template v-else><p>这个组件尚未关联任务。</p><Button @click="createTask">通过对话创建任务</Button></template>
  </Dialog>
</template>
<style scoped>
.asset-grid { position: relative; min-width: 360px; margin-top: 16px; }
.asset-mount { position: absolute; display: flex; flex-direction: column; min-width: 0; border-radius: 16px; }
.asset-mount > .work-widget { flex: 1; min-height: 0; }
.widget-menu { position: absolute; top: 8px; right: 8px; z-index: 5; }
summary { list-style: none; cursor: pointer; border: 1px solid var(--color-line); border-radius: 8px; padding: 4px 8px; background: var(--color-bg); opacity: 0; }
summary::-webkit-details-marker { display: none; }
.asset-mount:hover summary, .widget-menu:focus-within summary, .widget-menu[open] summary { opacity: 1; }
.drag-handle, .resize-handle { position: absolute; z-index: 3; border: 0; background: transparent; color: var(--color-text-muted); touch-action: none; user-select: none; opacity: 0; }
.drag-handle { left: 50%; top: 2px; width: 72px; height: 16px; transform: translateX(-50%); cursor: grab; border-radius: 8px; }
.drag-handle::before { content: ''; position: absolute; left: 22px; right: 22px; top: 6px; height: 4px; border-radius: 2px; background: var(--color-text-faint); }
.drag-handle:hover { background: var(--color-hover); }
.resize-handle { bottom: 0; right: 0; width: 24px; height: 24px; cursor: nwse-resize; border-radius: 0 0 12px; }
.asset-mount:has(.drag-handle:hover), .asset-mount.moving { outline: 2px solid color-mix(in srgb, var(--color-accent) 35%, transparent); }
.asset-mount.moving { box-shadow: var(--shadow-menu); cursor: grabbing; }
.asset-mount.moving .drag-handle { cursor: grabbing; }
.asset-placeholder { position: absolute; border: 2px solid color-mix(in srgb, var(--color-accent) 35%, transparent); border-radius: 16px; background: color-mix(in srgb, var(--color-accent) 6%, transparent); pointer-events: none; }
.asset-mount:hover > button, .asset-mount:focus-within > button, .dragging .asset-mount > button { opacity: 1; }
.dragging :deep(iframe) { pointer-events: none; }
.widget-editing { position: absolute; top: 8px; left: 8px; z-index: 4; display: inline-flex; align-items: center; gap: 6px; padding: 4px 6px 4px 10px; border: .5px solid var(--color-line); border-radius: 999px; background: var(--color-surface-raised); box-shadow: var(--shadow-menu); color: var(--color-text-muted); font-size: 12px; }
.widget-editing.failed { color: var(--color-danger); }
.widget-editing button { padding: 2px 8px; border: 0; border-radius: 999px; background: var(--color-hover); color: inherit; font: inherit; cursor: pointer; }
.widget-editing-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--color-accent); animation: widget-editing-pulse 1.4s ease-in-out infinite; }
@keyframes widget-editing-pulse { 0%, 100% { opacity: .35; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .widget-editing-dot { animation: none; } }
.widget-edit { display: flex; flex-direction: column; gap: 8px; }
.widget-edit-hint { margin: 0; color: var(--color-text-faint); font-size: 12px; }
nav { position: absolute; right: 0; top: 34px; display: flex; flex-direction: column; min-width: 112px; padding: 6px; background: var(--color-bg); border: 1px solid var(--color-line); border-radius: 10px; box-shadow: 0 8px 24px #0002; }
[role=alert] { color: var(--color-danger); }
form { display: flex; gap: 12px; }
input { min-width: 0; flex: 1; border: 1px solid var(--color-line); border-radius: 8px; padding: 8px 12px; }
@container (max-width: 650px) {
  .asset-grid { display: flex; flex-direction: column; gap: 12px; min-width: 0; height: auto !important; }
  .asset-mount { position: relative; left: auto !important; top: auto !important; width: auto !important; min-height: 220px; transform: none !important; }
  .asset-placeholder, .drag-handle, .resize-handle { display: none; }
}
</style>
