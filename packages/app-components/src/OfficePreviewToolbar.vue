<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { Icon, IconButton, Tooltip } from '@moonshot-ai/app-ui';

defineProps<{
  notice: string;
  zoom: number;
  disabled?: boolean;
  page?: { current: number; total: number; label: string };
  minZoom?: number;
  maxZoom?: number;
}>();
const emit = defineEmits<{ previous: []; next: []; zoomOut: []; zoomIn: []; fit: [] }>();
const { t } = useI18n();
</script>

<template>
  <div class="office-toolbar-float" role="toolbar" :aria-label="notice">
    <template v-if="page">
      <IconButton size="sm" :label="t('filePreview.office.previous')" :tooltip="t('filePreview.office.previous')" :disabled="disabled || page.current <= 1" @click="emit('previous')"><Icon name="chevron-left" size="sm" /></IconButton>
      <span class="office-toolbar-page" aria-live="polite" :aria-label="page.label">{{ page.current }} / {{ page.total }}</span>
      <IconButton size="sm" :label="t('filePreview.office.next')" :tooltip="t('filePreview.office.next')" :disabled="disabled || page.current >= page.total" @click="emit('next')"><Icon name="chevron-right" size="sm" /></IconButton>
      <span class="office-toolbar-divider" aria-hidden="true" />
    </template>
    <IconButton size="sm" :label="t('filePreview.presentation.zoomOut')" :tooltip="t('filePreview.presentation.zoomOut')" :disabled="disabled || zoom <= (minZoom ?? 50)" @click="emit('zoomOut')"><Icon name="minus" size="sm" /></IconButton>
    <button type="button" class="office-toolbar-zoom" :disabled="disabled" :title="t('filePreview.presentation.fit')" :aria-label="`${t('filePreview.presentation.fit')} · ${zoom}%`" @click="emit('fit')">{{ zoom }}%</button>
    <IconButton size="sm" :label="t('filePreview.presentation.zoomIn')" :tooltip="t('filePreview.presentation.zoomIn')" :disabled="disabled || zoom >= (maxZoom ?? 200)" @click="emit('zoomIn')"><Icon name="plus" size="sm" /></IconButton>
    <span class="office-toolbar-divider" aria-hidden="true" />
    <Tooltip :text="notice" placement="top" :max-width="280">
      <span class="office-toolbar-note" tabindex="0" :aria-label="notice"><Icon name="info" size="sm" /></span>
    </Tooltip>
  </div>
</template>

<style scoped>
.office-toolbar-float { position: absolute; left: 50%; bottom: 16px; z-index: 2; display: inline-flex; align-items: center; gap: 2px; padding: 4px 6px; transform: translateX(-50%); border: 1px solid var(--color-line); border-radius: 999px; background: var(--color-surface-raised, var(--color-bg)); box-shadow: 0 6px 24px rgb(0 0 0 / 12%); color: var(--color-text-secondary); font-family: var(--font-ui, var(--font-sans)); font-size: 12px; white-space: nowrap; }
.office-toolbar-page { min-width: 44px; text-align: center; font-variant-numeric: tabular-nums; color: var(--color-text); }
.office-toolbar-zoom { min-width: 48px; padding: 4px 6px; border: 0; border-radius: 6px; background: transparent; color: var(--color-text); font: inherit; font-variant-numeric: tabular-nums; cursor: pointer; }
.office-toolbar-zoom:hover:not(:disabled) { background: var(--color-hover); }
.office-toolbar-zoom:disabled { opacity: 0.5; cursor: default; }
.office-toolbar-divider { width: 1px; height: 16px; margin: 0 4px; background: var(--color-line); }
.office-toolbar-note { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 50%; cursor: help; }
.office-toolbar-note:hover, .office-toolbar-note:focus-visible { color: var(--color-text); background: var(--color-hover); }
</style>
