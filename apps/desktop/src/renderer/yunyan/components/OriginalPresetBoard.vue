<script setup lang="ts">
import { ref, watch } from 'vue';
import { presetCatalog, presetTargets, type PresetBoardId } from '../presets/catalog';
import PresetWidgetFrame from './PresetWidgetFrame.vue';
const props = defineProps<{ preset: PresetBoardId; refreshToken?: number }>();
const emit = defineEmits<{ openBoard: [preset: PresetBoardId]; createWithPrompt: [prompt: string] }>();
const expanded = ref<string | null>(null);
watch(() => props.preset, () => { expanded.value = null; });
function openBoard(target: string): void {
  const preset = presetTargets[target];
  if (preset) emit('openBoard', preset);
}
</script>

<template>
  <div class="original-preset" :class="{ expanded: expanded !== null }" :aria-label="`${preset} 原版看板`" @keydown.esc="expanded = null">
    <button v-if="expanded" class="close-expanded" type="button" @click="expanded = null">返回看板</button>
    <article v-for="widget in presetCatalog[preset]" v-show="expanded === null || expanded === widget.id" :key="`${preset}/${widget.id}`" class="original-widget" :class="{ fullscreen: expanded === widget.id }" :style="{ gridColumn: `${widget.x + 1} / span ${widget.w}`, gridRow: `${widget.y + 1} / span ${widget.h}`, '--widget-height': widget.h }">
      <button class="expand-widget" type="button" :aria-label="`放大${widget.title}`" @click="expanded = expanded === widget.id ? null : widget.id">⛶</button>
      <PresetWidgetFrame :widget="widget" :board="preset" :refresh-token="refreshToken ?? 0" @expand="expanded = widget.id" @open-board="openBoard" @create="emit('createWithPrompt', $event)" />
    </article>
  </div>
</template>

<style scoped>
.original-preset { container-type: inline-size; display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); grid-auto-rows: max(24px, calc((100cqw / 2.12 - 132px) / 12)); gap: 12px; }
.original-widget { position: relative; min-width: 0; min-height: 0; overflow: hidden; border: 1px solid light-dark(#e3e3e3, var(--color-line)); border-radius: 12px; background: light-dark(white, var(--color-surface-raised)); }
.expand-widget { position: absolute; top: 10px; right: 10px; z-index: 2; opacity: 0; border: 0; border-radius: 8px; background: light-dark(#fffffff2, var(--color-surface-raised)); color: light-dark(#555, var(--color-text-muted)); width: 28px; height: 28px; cursor: pointer; }
.original-widget:hover .expand-widget, .expand-widget:focus-visible { opacity: 1; }
.original-preset.expanded { display: block; }
.original-widget.fullscreen { height: calc(100vh - 180px); min-height: 500px; }
.close-expanded { margin-bottom: 12px; padding: 8px 12px; border: 1px solid light-dark(#ddd, var(--color-line)); border-radius: 8px; background: light-dark(white, var(--color-surface-raised)); color: var(--color-text); cursor: pointer; }
@container (max-width: 650px) { .original-widget { grid-column: 1 / -1 !important; grid-row: auto !important; height: calc(var(--widget-height) * 32px); } }
</style>
