import { computed, onScopeDispose, ref, shallowRef } from 'vue';
import { FILE_PREVIEW_MAX_BYTES, type FileData } from '@moonshot-ai/app-core/client';

export interface KhaArtifactPreview {
  name: string;
  contentType: string;
  objectUrl: string;
  blob: Blob;
}

const extensionMimes: Record<string, string> = {
  md: 'text/markdown', mdx: 'text/markdown', txt: 'text/plain', log: 'text/plain',
  csv: 'text/csv', json: 'application/json', html: 'text/html', htm: 'text/html',
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
};

export function useKhaArtifactPreview(releaseUrl: (url: string) => void) {
  const artifact = shallowRef<KhaArtifactPreview>();
  const file = shallowRef<FileData | null>(null);
  const loading = ref(false);
  const error = ref('');
  const typedMediaUrl = ref<string>();
  let generation = 0;

  function close() {
    generation += 1;
    if (typedMediaUrl.value) URL.revokeObjectURL(typedMediaUrl.value);
    typedMediaUrl.value = undefined;
    if (artifact.value) releaseUrl(artifact.value.objectUrl);
    artifact.value = undefined;
    file.value = null;
    error.value = '';
    loading.value = false;
  }

  async function open(payload: KhaArtifactPreview) {
    close();
    artifact.value = payload;
    loading.value = true;
    const current = generation;
    try {
      const extension = payload.name.split('.').at(-1)?.toLowerCase() ?? '';
      const mime = extensionMimes[extension] ?? payload.contentType.split(';')[0]!.trim();
      if ((mime === 'application/pdf' || mime.startsWith('image/')) && payload.blob.type !== mime) {
        typedMediaUrl.value = URL.createObjectURL(payload.blob.slice(0, payload.blob.size, mime));
      }
      const isText = mime.startsWith('text/') || mime === 'application/json';
      if (isText && payload.blob.size > FILE_PREVIEW_MAX_BYTES) throw new Error('文件超过 10 MiB，请下载后查看完整内容');
      const content = isText ? await payload.blob.text() : '';
      if (current !== generation) return;
      file.value = {
        path: payload.name, content, mime, encoding: isText ? 'utf-8' : 'base64',
        isBinary: !isText, size: payload.blob.size,
      };
    } catch (reason) {
      if (current === generation) error.value = `无法预览文件：${reason instanceof Error ? reason.message : String(reason)}`;
    } finally {
      if (current === generation) loading.value = false;
    }
  }

  onScopeDispose(close);
  return { artifact, file, loading, error, mediaUrl: computed(() => typedMediaUrl.value ?? artifact.value?.objectUrl), visible: computed(() => artifact.value !== undefined), open, close };
}
