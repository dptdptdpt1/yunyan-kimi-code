<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { v4 as uuid } from 'uuid';
import { presetDocument } from '../presets/runtime';
import { readPresetStorage, writePresetStorage, subscribePresetStorage } from '../presets/storage';
import type { PresetWidget } from '../presets/catalog';
import { usePresetPlatform } from '../composables/usePresetPlatform';
import { useWorkAssets } from '../composables/useWorkAssets';
import { useIsDark } from '@moonshot-ai/app-core/composables';

const props = defineProps<{ widget: Pick<PresetWidget, 'id' | 'title' | 'html'>; board: string; refreshToken: number; autoHeight?: boolean; assetId?: string; canvasId?: string; mountId?: string }>();
const emit = defineEmits<{ expand: []; openBoard: [target: string]; create: [prompt: string] }>();
const frame = ref<HTMLIFrameElement>();
const documentHtml = ref('');
const error = ref('');
const height = ref(420);
const work = useWorkAssets();
const asset = computed(() => work.assets.value.widgets.find(item => item.id === props.assetId));
const placement = computed(() => work.assets.value.canvases.find(item => item.id === props.canvasId)?.placements.find(item => item.id === props.mountId));
const isDark = useIsDark();
const { openLink, readSystemSnapshot } = usePresetPlatform();
let token = '';
let runIndex = 0;
let running = false;
let disposed = false;
function prepare(): void {
  token = uuid();
  error.value = '';
  try {
    const html = props.board === 'productivity'
      ? props.widget.html.replaceAll('本机 managed Python', '本机系统接口').replaceAll('本机 Python 标准库', '本机系统接口').replaceAll('本机 Python', '本机系统接口').replaceAll('点 ⋯ → Pin 到窗口，钉在桌面', '点击按钮，读取本机状态')
      : props.widget.html;
    documentHtml.value = presetDocument(html, { token, widgetId: props.widget.id, title: props.widget.title, theme: isDark.value ? 'dark' : 'light', persistent: props.board === 'generated', storage: props.assetId ? asset.value?.storage ?? {} : readPresetStorage(`${props.board}/${props.widget.id}`), asset: Boolean(props.assetId), input: asset.value?.input, data: asset.value?.data, status: asset.value?.status, canvas: props.mountId ? { mountId: props.mountId, viewState: placement.value?.view_state ?? {} } : undefined, autoSubmit: props.board === 'productivity' && props.widget.id === 'storage' });
  } catch (cause) {
    documentHtml.value = '';
    error.value = `无法读取小组件数据：${String(cause)}`;
  }
}
watch([() => props.board, () => props.widget.id, () => props.widget.html, () => props.refreshToken], prepare, { immediate: true });
watch(() => `${props.board}/${props.widget.id}`, (namespace, _, onCleanup) => {
  if (props.assetId) return;
  onCleanup(subscribePresetStorage(namespace, storage => {
    frame.value?.contentWindow?.postMessage({ type: 'kimi-preset-state', token, storage }, '*');
  }));
}, { immediate: true });
function syncState(): void {
  try {
    const storage = props.assetId ? asset.value?.storage ?? {} : readPresetStorage(`${props.board}/${props.widget.id}`);
    const state: unknown = JSON.parse(JSON.stringify({ type: 'kimi-preset-state', token, title: props.widget.title, storage, input: asset.value?.input, data: asset.value?.data, status: asset.value?.status, viewState: placement.value?.view_state, theme: isDark.value ? 'dark' : 'light' }));
    frame.value?.contentWindow?.postMessage(state, '*');
  } catch (cause) {
    error.value = `无法读取小组件数据：${String(cause)}`;
  }
}
watch(() => [asset.value?.revision, JSON.stringify(placement.value?.view_state), isDark.value], syncState);
async function handle(action: string, payload: Record<string, unknown>): Promise<unknown> {
  const namespace = `${props.board}/${props.widget.id}`;
  if (props.assetId) {
    if (action === 'read') {
      if (typeof payload.key !== 'string' || !Object.hasOwn(asset.value?.storage ?? {}, payload.key)) throw Object.assign(new Error('文件尚未创建'), { code: 'not_found' });
      return asset.value!.storage[payload.key];
    }
    if (action === 'save-input') return work.act({ operation: 'save_input', widget_id: props.assetId, input: payload.input });
    if (action === 'submit') return work.act({ operation: 'submit', widget_id: props.assetId, input: payload.input });
    if (action === 'write' || action === 'remove') return work.act({ operation: 'write_storage', widget_id: props.assetId, key: payload.key, value: action === 'remove' ? null : payload.value });
    if (action === 'set-view-state' && props.canvasId && props.mountId) return work.act({ operation: 'update_placement', canvas_id: props.canvasId, mount_id: props.mountId, view_state: payload.viewState });
    if (action !== 'expand') throw new Error('不支持的小组件操作');
  }
  if (action === 'save-input') {
    if (props.board !== 'generated' || !payload.input || typeof payload.input !== 'object' || Array.isArray(payload.input)) throw new Error('无效的小组件输入状态');
    writePresetStorage(namespace, '__widget_input__', JSON.stringify(payload.input));
    return true;
  }
  if (action === 'read' || action === 'write' || action === 'remove') {
    if (typeof payload.key !== 'string') throw new Error('无效的存储请求');
    if (action === 'read') {
      const values = readPresetStorage(namespace);
      if (!Object.hasOwn(values, payload.key)) throw Object.assign(new Error('文件尚未创建'), { code: 'not_found' });
      return values[payload.key];
    }
    if (action === 'write' && typeof payload.value !== 'string') throw new Error('无效的存储内容');
    writePresetStorage(namespace, payload.key, action === 'remove' ? null : payload.value as string);
    return true;
  }
  if (action === 'expand') { emit('expand'); return true; }
  if (action === 'open-board') {
    if (props.board !== 'onboarding' || typeof payload.targetKey !== 'string' || !['example', 'efficiency', 'cool'].includes(payload.targetKey)) throw new Error('无效的看板目标');
    emit('openBoard', payload.targetKey);
    return true;
  }
  if (action === 'create') {
    if (props.board !== 'onboarding' || typeof payload.prompt !== 'string' || !payload.prompt.trim() || payload.prompt.length > 10000) throw new Error('无效的小组件描述');
    emit('create', payload.prompt);
    return true;
  }
  if (action === 'open-link') {
    if (props.board !== 'onboarding' || typeof payload.url !== 'string') throw new Error('无效链接');
    const url = new URL(payload.url);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('不支持的链接');
    await openLink(url.href);
    return true;
  }
  if (action === 'submit') {
    if (props.board !== 'productivity' || !['storage', 'run-health'].includes(props.widget.id)) throw new Error('该小组件没有系统读取权限');
    if (running) throw new Error('检查正在进行');
    running = true;
    const started = performance.now();
    try {
      const snapshot = await readSystemSnapshot();
      runIndex += 1;
      if (props.widget.id === 'storage') return { ...snapshot.disk, scannedAt: snapshot.collectedAt, pathLabel: '用户所在磁盘', platform: snapshot.platform };
      const metrics = [
        { label: '内存', pct: (1 - snapshot.memory.freeBytes / snapshot.memory.totalBytes) * 100, note: `${(snapshot.memory.totalBytes / 1024 ** 3).toFixed(1)} GB 总内存` },
        { label: '磁盘', pct: snapshot.disk.usedPct, note: `${(snapshot.disk.freeBytes / 1024 ** 3).toFixed(1)} GB 可用` },
      ];
      if (snapshot.load && snapshot.load.cores > 0) metrics.unshift({ label: 'CPU 负载', pct: Math.min(100, snapshot.load.average / snapshot.load.cores * 100), note: `1 分钟平均负载 ${snapshot.load.average.toFixed(2)} / ${snapshot.load.cores} 核` });
      return { ranAt: new Date(snapshot.collectedAt).toLocaleString('zh-CN'), tookMs: performance.now() - started, runIndex, platform: snapshot.platform, headline: '体检完成，以下为本机实时读数', metrics };
    } finally { running = false; }
  }
  throw new Error('不支持的小组件操作');
}
async function onMessage(event: MessageEvent): Promise<void> {
  const source = frame.value?.contentWindow;
  const message = event.data;
  if (!source || event.source !== source || !message || message.token !== token) return;
  if (message.type === 'kimi-preset-size') {
    if (props.autoHeight && typeof message.height === 'number' && Number.isFinite(message.height)) height.value = Math.max(160, Math.min(900, message.height));
    return;
  }
  if (message.type === 'kimi-preset-error') {
    error.value = typeof message.message === 'string' ? message.message : '小组件运行失败';
    return;
  }
  if (message.type !== 'kimi-preset-request' || !Number.isSafeInteger(message.id) || typeof message.action !== 'string'
    || !message.payload || typeof message.payload !== 'object' || Array.isArray(message.payload)) return;
  const requestToken = token;
  const response: Record<string, unknown> = { type: 'kimi-preset-response', token: requestToken, id: message.id };
  try {
    response.value = await handle(message.action, message.payload);
    if (token === requestToken) error.value = '';
  } catch (cause) {
    const failure = cause as { message?: string; code?: string };
    response.error = failure.message ?? String(cause);
    response.code = failure.code;
    if (failure.code !== 'not_found' && token === requestToken) error.value = String(response.error);
  }
  if (!disposed && token === requestToken && source === frame.value?.contentWindow) source.postMessage(response, '*');
}
onMounted(() => window.addEventListener('message', onMessage));
onBeforeUnmount(() => { disposed = true; window.removeEventListener('message', onMessage); });
</script>

<template>
  <div class="preset-frame" :style="autoHeight ? { height: `${height}px` } : undefined">
    <iframe v-if="documentHtml" :key="token" ref="frame" :title="widget.title" :srcdoc="documentHtml" sandbox="allow-scripts" referrerpolicy="no-referrer" @load="syncState" />
    <div v-if="error" class="preset-error" role="alert">{{ error }}<button type="button" @click="prepare">重新加载</button></div>
  </div>
</template>

<style scoped>
.preset-frame { position: relative; width: 100%; height: 100%; }
iframe { display: block; border: 0; width: 100%; height: 100%; background: transparent; }
.preset-error { position: absolute; bottom: 8px; left: 8px; right: 8px; padding: 8px 12px; border: 1px solid color-mix(in srgb, var(--color-danger) 35%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--color-danger) 8%, var(--color-surface-raised)); color: var(--color-danger); font-size: 12px; line-height: 18px; }
button { margin-left: 12px; border: 0; border-radius: 4px; padding: 3px 6px; cursor: pointer; font: inherit; }
</style>
