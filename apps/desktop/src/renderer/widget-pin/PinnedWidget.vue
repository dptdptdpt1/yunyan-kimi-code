<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from 'vue';
import type { PinnedWidgetBridge, WidgetPinCommand, WidgetPinState } from '../../shared/widget-pin';
import { useWorkAssets } from '../yunyan/composables/useWorkAssets';
import PresetWidgetFrame from '../yunyan/components/PresetWidgetFrame.vue';

const bridge = (window as Window & { kimiWidget?: PinnedWidgetBridge }).kimiWidget;
const state = ref<WidgetPinState>();
const error = ref('');
const work = useWorkAssets(ref(true));
const widget = computed(() => work.assets.value.widgets.find(item => item.id === state.value?.widgetId));
let stopErrors: (() => void) | undefined;
async function command(action: WidgetPinCommand): Promise<void> {
  if (!bridge) return;
  try { state.value = await bridge.command(action); error.value = ''; }
  catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
}
onMounted(async () => {
  if (!bridge) { error.value = '桌面小组件窗口接口不可用'; return; }
  stopErrors = bridge.onError(message => { error.value = message; });
  try { state.value = await bridge.state(); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
});
onScopeDispose(() => stopErrors?.());
</script>
<template>
  <main class="pinned-widget" :aria-label="widget?.title ?? '桌面小组件'">
    <header class="drag-region"><span>{{ widget?.title ?? '桌面小组件' }}</span><nav aria-label="桌面小组件操作">
      <button type="button" :aria-label="state?.alwaysOnTop ? '取消置顶到顶部' : '置顶到顶部'" :aria-pressed="state?.alwaysOnTop" @click="command('toggle-top')">{{ state?.alwaysOnTop ? '取消置顶' : '置顶' }}</button>
      <button type="button" @click="command('open-board')">回到看板</button>
      <button type="button" aria-label="关闭桌面小组件" @click="command('close')">关闭</button>
    </nav></header>
    <PresetWidgetFrame v-if="widget?.html" :widget="widget" :asset-id="widget.id" board="generated" :refresh-token="0" @expand="command('open-board')" />
    <p v-else-if="work.loaded.value && state" role="alert">{{ widget ? '小组件尚未生成完成' : '小组件不存在或已被删除' }}</p>
    <p v-else role="status">正在读取小组件…</p>
    <p v-if="error || work.error.value || widget?.error" class="error" role="alert">{{ error || work.error.value || widget?.error }}</p>
  </main>
</template>
<style scoped>
.pinned-widget { height: 100%; position: relative; border: 1px solid var(--color-line); border-radius: 16px; overflow: hidden; background: var(--color-bg); color: var(--color-text); font: 13px/1.5 system-ui, sans-serif; }
.drag-region { position: absolute; z-index: 10; inset: 0 0 auto; height: 40px; display: flex; align-items: center; gap: 8px; padding: 4px 8px 4px 12px; -webkit-app-region: drag; cursor: grab; }
.drag-region span { min-width: 0; flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.drag-region span, nav { opacity: 0; transition: opacity .15s; }
.pinned-widget:hover .drag-region, .pinned-widget:focus-within .drag-region { background: var(--color-bg); }
.pinned-widget:hover .drag-region span, .pinned-widget:focus-within .drag-region span, .pinned-widget:hover nav, .pinned-widget:focus-within nav { opacity: 1; }
nav { display: flex; gap: 4px; -webkit-app-region: no-drag; }
button { cursor: pointer; font: inherit; color: inherit; border: 1px solid var(--color-line); border-radius: 6px; background: var(--color-bg); padding: 3px 6px; }
p { padding: 40px 16px 12px; }
.error { position: absolute; inset: auto 8px 8px; margin: 0; padding: 8px; border-radius: 8px; color: var(--color-danger); background: var(--color-bg); }
</style>
