<script setup lang="ts">
import { computed } from 'vue';
import { basename } from '@moonshot-ai/app-core/lib';
import { Button, Icon } from '@moonshot-ai/app-ui';

const props = withDefaults(defineProps<{
  path: string;
  fileName?: string;
  downloadUrl?: string | null;
  canOpenNative?: boolean;
}>(), {
  canOpenNative: false,
});

const emit = defineEmits<{
  openExternal: [];
  reveal: [];
  download: [];
}>();

const name = computed(() => props.fileName || basename(props.path));
const documentType = computed(() => {
  if (/\.docx?$/i.test(props.path)) return 'Word';
  if (/\.xlsx?$/i.test(props.path)) return 'Excel';
  if (/\.pptx?$/i.test(props.path)) return 'PowerPoint';
  return 'Office';
});
</script>

<template>
  <section class="office-preview" aria-label="Office 文档查看">
    <div class="office-preview__heading">
      <span class="office-preview__badge">{{ documentType }}</span>
      <strong class="office-preview__name" :title="name">{{ name }}</strong>
    </div>
    <p class="office-preview__guidance">一期采用本地原生应用高保真查看与下载闭环，支持一键打开或另存</p>
    <div class="office-preview__actions">
      <Button size="sm" variant="secondary" icon="external-link" :disabled="!canOpenNative" @click="emit('openExternal')">本地应用打开</Button>
      <Button size="sm" variant="ghost" icon="folder" :disabled="!canOpenNative" @click="emit('reveal')">访达中定位</Button>
      <a v-if="downloadUrl" class="office-preview__download" :href="downloadUrl" :download="name" @click="emit('download')">
        <Icon name="download" size="sm" />
        下载/保存
      </a>
      <Button v-else size="sm" variant="ghost" icon="download" @click="emit('download')">下载/保存</Button>
    </div>
  </section>
</template>

<style scoped>
.office-preview {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-4);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-lg);
  background: var(--color-surface-raised);
  color: var(--color-text);
  font-family: var(--font-ui);
}

.office-preview__heading {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  min-width: 0;
}

.office-preview__badge {
  flex: none;
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-md);
  background: var(--color-well);
  color: var(--color-accent);
  font-size: var(--text-xs);
}

.office-preview__name {
  min-width: 0;
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}

.office-preview__guidance {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--text-sm);
  line-height: 1.6;
}

.office-preview__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.office-preview__download {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border-radius: var(--radius-md);
  color: var(--color-text-muted);
  font-size: var(--text-sm);
  text-decoration: none;
}

.office-preview__download:hover {
  background: var(--color-hover);
  color: var(--color-text);
}

.office-preview__download:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
</style>
