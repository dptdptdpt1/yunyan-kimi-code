<script setup lang="ts">
import { computed, ref } from 'vue';
import { pinWidget, widgetPinBridge } from '../composables/useWidgetPin';
import { useKimiWebClient } from '@moonshot-ai/app-client/client';
import { useWorkAssets } from '../composables/useWorkAssets';
import { useAutomations } from '../composables/useAutomations';
import { useWorkMode } from '../composables/useWorkMode';
import PresetWidgetFrame from './PresetWidgetFrame.vue';

const props = defineProps<{ widgetId: string; canvasId?: string; mountId?: string }>();
const work = useWorkAssets();
const client = useKimiWebClient();
const { tasks } = useAutomations();
const { setNavTab } = useWorkMode();
const widget = computed(() => work.assets.value.widgets.find(item => item.id === props.widgetId));
const binding = computed(() => work.assets.value.bindings.find(item => item.widget_id === props.widgetId));
const task = computed(() => tasks.value.find(item => item.id === binding.value?.automation_id));
const run = computed(() => task.value?.runs.find(item => item.id === widget.value?.run_id));
const expanded = ref(false);
const pinError = ref('');
const canPin = Boolean(widgetPinBridge());
async function openRun(sessionId: string): Promise<void> {
  await client.selectSession(sessionId);
  setNavTab('work');
}
async function pin(): Promise<void> {
  try { await pinWidget({ widgetId: props.widgetId, canvasId: props.canvasId }); pinError.value = ''; }
  catch (cause) { pinError.value = cause instanceof Error ? cause.message : String(cause); }
}
</script>

<template>
  <article class="work-widget" :class="{ expanded, mounted: Boolean(mountId) }" :aria-label="widget?.title ?? '小组件'">
    <template v-if="widget">
      <header><strong>{{ widget.title }}</strong><span v-if="widget.status === 'running'" role="status">运行中…</span><button v-if="run?.session_id" type="button" @click="openRun(run.session_id)">查看执行</button><button v-if="canPin && !mountId" type="button" @click="pin">固定至桌面</button><button type="button" @click="expanded = !expanded">{{ expanded ? '收起' : '展开' }}</button></header>
      <PresetWidgetFrame v-if="widget.html" :widget="{ id: widget.id, title: widget.title, html: widget.html }" :asset-id="widget.id" :canvas-id="canvasId" :mount-id="mountId" board="generated" :refresh-token="0" :auto-height="!mountId || expanded" @expand="expanded = !expanded" />
      <p v-else role="status">组件正在生成，校验完成后自动显示。</p>
      <p v-if="pinError" role="alert">{{ pinError }}</p>
      <p v-if="widget.error" role="alert">{{ widget.error }}</p>
      <p v-else-if="widget.status === 'cancelled'" role="status">任务已取消，保留上次成功结果。</p>
      <p v-if="binding && !task" role="alert">关联的任务不存在或已被删除。</p>
    </template>
    <p v-else role="status">{{ work.error.value || (work.loaded.value ? '小组件不存在或已被删除。' : '正在读取组件…') }}</p>
  </article>
</template>

<style scoped>
.work-widget { border: 1px solid var(--color-line); border-radius: 16px; overflow: hidden; background: var(--color-bg); min-width: 0; position: relative; }
.mounted { height: 100%; display: flex; flex-direction: column; }
.mounted:not(.expanded) > header { position: absolute; top: 8px; right: 48px; z-index: 4; padding: 4px 8px; border: 1px solid var(--color-line); border-radius: 8px; background: var(--color-bg); opacity: 0; }
.mounted:not(.expanded) > header strong { display: none; }
.mounted:hover > header, .mounted:focus-within > header { opacity: 1; }
.mounted > .preset-frame { flex: 1; min-height: 0; }
header { flex-shrink: 0; display: flex; align-items: center; gap: 12px; padding: 10px 16px; font-size: 13px; }
strong { flex: 1; }
button { border: 0; background: transparent; color: var(--color-text-muted); cursor: pointer; }
p { padding: 12px 16px; font-size: 13px; }
[role=alert] { color: var(--color-danger); }
.expanded { height: auto; position: fixed; inset: 60px 24px 24px; z-index: 150; overflow: auto; }
</style>
