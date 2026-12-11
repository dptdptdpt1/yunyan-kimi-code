<script setup lang="ts">
import { v4 as uuid } from 'uuid';
import { computed, onScopeDispose, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { FILE_PREVIEW_MAX_BYTES, type FileData } from '@moonshot-ai/app-core/client';
import { Icon, Spinner } from '@moonshot-ai/app-ui';
import OfficePreviewToolbar from './OfficePreviewToolbar.vue';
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
    <p v-if="legacy" class="presentation-status presentation-status--block" role="status"><Icon name="info" size="lg" /><span>{{ t('filePreview.presentation.legacy') }}</span></p>
    <template v-else>
      <div v-if="loading" class="presentation-status presentation-status--overlay" role="status"><Spinner size="md" /><span>{{ t('filePreview.loading') }}</span></div>
      <div v-if="error" class="presentation-status presentation-status--overlay" role="alert">
        <Icon name="alert-triangle" size="lg" />
        <strong>{{ t('filePreview.presentation.failed') }}</strong>
        <span>{{ t('filePreview.office.failedHint') }}</span>
        <code class="presentation-status-detail">{{ error }}</code>
      </div>
      <p v-if="warning" class="presentation-warning" role="status">{{ t('filePreview.presentation.partial', { reason: warning }) }}</p>
      <div class="presentation-stage" :class="{ 'is-hidden': loading || error }">
        <iframe ref="frame" class="presentation-frame" sandbox="allow-scripts" :srcdoc="frameHtml" :title="file.path" />
        <OfficePreviewToolbar
          v-if="slideCount"
          :notice="t('filePreview.presentation.notice')"
          :zoom="zoom"
          :disabled="busy || loading"
          :page="{ current: slideIndex + 1, total: slideCount, label: t('filePreview.presentation.page', { current: slideIndex + 1, total: slideCount }) }"
          @previous="navigate('previous')"
          @next="navigate('next')"
          @zoom-out="navigate('zoomOut')"
          @zoom-in="navigate('zoomIn')"
          @fit="navigate('fit')"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
.presentation-preview { display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0; overflow: hidden; font-family: var(--font-ui, var(--font-sans)); }
.presentation-status { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; margin: 0; padding: 32px; color: var(--color-text-secondary); font-size: 13px; line-height: 20px; text-align: center; overflow-wrap: anywhere; }
.presentation-status > span { max-width: 360px; }
.presentation-status strong { color: var(--color-text); font-size: 14px; font-weight: 550; }
.presentation-status-detail { max-width: 420px; margin-top: 4px; padding: 8px 12px; border-radius: 8px; background: var(--color-hover); color: var(--color-text-secondary); font: 11px/16px var(--font-mono, monospace); text-align: left; overflow-wrap: anywhere; }
.presentation-status--block { flex: 1; }
.presentation-status--overlay { position: absolute; inset: 0; z-index: 3; background: var(--color-surface, var(--color-bg)); }
.presentation-preview { position: relative; }
.presentation-stage.is-hidden { visibility: hidden; }
.presentation-warning { margin: 0; padding: 6px 12px; font-size: 12px; color: var(--color-text-secondary); border-bottom: 1px solid var(--color-line); overflow-wrap: anywhere; }
.presentation-stage { position: relative; display: flex; flex: 1; min-height: 0; }
.presentation-frame { flex: 1; width: 100%; min-height: 0; border: 0; background: #f6f7f9; }
</style>
