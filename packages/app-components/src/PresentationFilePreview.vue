<script setup lang="ts">
import { v4 as uuid } from 'uuid';
import { computed, onScopeDispose, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { FILE_PREVIEW_MAX_BYTES, type FileData } from '@moonshot-ai/app-core/client';
import { Button, Spinner } from '@moonshot-ai/app-ui';
import { presentationSandbox } from './lib/presentationSandbox';

const props = defineProps<{ file: FileData; blob?: Blob }>();
const { t } = useI18n();
const frame = ref<HTMLIFrameElement>();
const frameHtml = ref('');
const loading = ref(false);
const error = ref('');
const warning = ref('');
const slideIndex = ref(0);
const slideCount = ref(0);
const zoom = ref(100);
const busy = ref(false);
const legacy = computed(() => /\.ppt$/i.test(props.file.path) || (!/\.pptx$/i.test(props.file.path) && props.file.mime === 'application/vnd.ms-powerpoint'));
let generation = 0;
let loadedPath = '';
let channel = '';
let bytes: ArrayBuffer | undefined;

function send(command: Record<string, unknown>) {
  frame.value?.contentWindow?.postMessage({ channel, ...command }, '*');
}

function receive(event: MessageEvent) {
  if (event.source !== frame.value?.contentWindow || event.data?.channel !== channel) return;
  const state = event.data;
  if (state.type === 'ready' && bytes) {
    send({ action: 'open', bytes, zoom: zoom.value, index: slideIndex.value, emptyMessage: t('filePreview.presentation.empty') });
    bytes = undefined;
  } else if (state.type === 'complete') {
    slideCount.value = state.count;
    slideIndex.value = state.index;
    loadedPath = props.file.path;
  } else if (state.type === 'page') {
    slideIndex.value = state.index;
  } else if (state.type === 'idle') {
    loading.value = false;
    busy.value = false;
  } else if (state.type === 'error') {
    error.value = state.error;
    loading.value = false;
    busy.value = false;
  } else if (state.type === 'warning') {
    warning.value = state.error;
  }
}
window.addEventListener('message', receive);

async function load() {
  const current = ++generation;
  channel = uuid();
  frameHtml.value = '';
  bytes = undefined;
  error.value = '';
  warning.value = '';
  slideCount.value = 0;
  busy.value = false;
  if (loadedPath !== props.file.path) { slideIndex.value = 0; zoom.value = 100; }
  if (legacy.value) { loading.value = false; return; }
  loading.value = true;
  try {
    if (props.file.truncated || props.file.size > FILE_PREVIEW_MAX_BYTES || (props.blob?.size ?? 0) > FILE_PREVIEW_MAX_BYTES) throw new Error(t('filePreview.errors.tooLarge'));
    if (!props.blob && props.file.encoding !== 'base64') throw new Error(t('filePreview.office.invalidBinary'));
    const data = props.blob ? await props.blob.arrayBuffer() : Uint8Array.from(atob(props.file.content), character => character.charCodeAt(0)).buffer;
    const { default: source } = await import('@aiden0z/pptx-renderer/browser?raw');
    if (current !== generation) return;
    bytes = data;
    frameHtml.value = presentationSandbox(source, channel);
  } catch (reason) {
    if (current === generation) {
      error.value = reason instanceof Error ? reason.message : String(reason);
      loading.value = false;
    }
  }
}

function navigate(action: 'previous' | 'next' | 'zoomOut' | 'zoomIn' | 'fit') {
  if (busy.value || !slideCount.value) return;
  busy.value = true;
  error.value = '';
  warning.value = '';
  if (action === 'previous' || action === 'next') {
    send({ action: 'page', index: slideIndex.value + (action === 'next' ? 1 : -1) });
  } else {
    zoom.value = action === 'fit' ? 100 : Math.max(50, Math.min(200, zoom.value + (action === 'zoomIn' ? 25 : -25)));
    send({ action: 'zoom', zoom: zoom.value });
  }
}

watch(() => [props.file, props.blob] as const, () => { void load(); }, { immediate: true });
onScopeDispose(() => { generation += 1; bytes = undefined; window.removeEventListener('message', receive); });
</script>

<template>
  <div class="presentation-preview" data-panel-content>
    <p v-if="legacy" class="presentation-status" role="status">{{ t('filePreview.presentation.legacy') }}</p>
    <template v-else>
      <p class="presentation-notice">{{ t('filePreview.presentation.notice') }}</p>
      <div v-if="loading" class="presentation-status" role="status"><Spinner size="sm" />{{ t('filePreview.loading') }}</div>
      <p v-if="error" class="presentation-status" role="alert">{{ t('filePreview.presentation.failed', { reason: error }) }}</p>
      <p v-if="warning" class="presentation-notice" role="status">{{ t('filePreview.presentation.partial', { reason: warning }) }}</p>
      <div v-if="slideCount" class="presentation-toolbar">
        <Button size="xs" variant="secondary" :disabled="busy || loading || slideIndex === 0" @click="navigate('previous')">{{ t('filePreview.office.previous') }}</Button>
        <span aria-live="polite">{{ t('filePreview.presentation.page', { current: slideIndex + 1, total: slideCount }) }}</span>
        <Button size="xs" variant="secondary" :disabled="busy || loading || slideIndex + 1 >= slideCount" @click="navigate('next')">{{ t('filePreview.office.next') }}</Button>
        <Button size="xs" variant="secondary" :aria-label="t('filePreview.presentation.zoomOut')" :disabled="busy || loading || zoom <= 50" @click="navigate('zoomOut')">−</Button>
        <span>{{ zoom }}%</span>
        <Button size="xs" variant="secondary" :aria-label="t('filePreview.presentation.zoomIn')" :disabled="busy || loading || zoom >= 200" @click="navigate('zoomIn')">+</Button>
        <Button size="xs" variant="secondary" :disabled="busy || loading" @click="navigate('fit')">{{ t('filePreview.presentation.fit') }}</Button>
      </div>
      <iframe ref="frame" class="presentation-frame" sandbox="allow-scripts" :srcdoc="frameHtml" :title="file.path" />
    </template>
  </div>
</template>

<style scoped>
.presentation-preview { display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0; overflow: hidden; }
.presentation-status { display: flex; align-items: center; gap: 8px; margin: 0; padding: 16px; overflow-wrap: anywhere; }
.presentation-notice { margin: 0; padding: 8px 12px; font-size: 12px; color: var(--color-text-secondary); border-bottom: 1px solid var(--color-line); overflow-wrap: anywhere; }
.presentation-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px; padding: 8px; border-bottom: 1px solid var(--color-line); }
.presentation-frame { flex: 1; width: 100%; min-height: 0; border: 0; background: #eee; }
</style>
