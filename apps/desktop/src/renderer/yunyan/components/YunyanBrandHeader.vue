<script setup lang="ts">
import { YUNYAN_BRAND } from '../config/brand';

defineProps<{
  compact?: boolean;
  engineeringMode?: boolean;
}>();
</script>

<template>
  <div class="yunyan-brand" :class="{ compact }">
    <svg class="brand-mark" viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <path d="M20 2 38 20 20 38 2 20Z" class="mark-diamond" />
      <path d="m11 25 6-7 5 4 8-11" class="mark-chart" />
      <path d="M24 11h6v6" class="mark-chart" />
    </svg>
    <div class="brand-copy">
      <span class="brand-name">{{ YUNYAN_BRAND.shortName }}</span>
      <span v-if="!compact" class="brand-english">{{ YUNYAN_BRAND.englishName }}</span>
    </div>
    <span v-if="engineeringMode !== undefined" class="mode-badge">
      {{ engineeringMode ? '工程' : '投研' }}
    </span>
  </div>
</template>

<style scoped>
.yunyan-brand {
  display: inline-flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
  color: var(--color-text);
  font-family: var(--font-ui);
}
.brand-mark {
  flex: none;
  width: 40px;
  height: 40px;
}
.mark-diamond {
  fill: color-mix(in srgb, var(--color-accent) 12%, var(--color-surface-raised));
  stroke: color-mix(in srgb, var(--color-accent) 60%, #6366f1);
  stroke-width: 1.5;
  stroke-linejoin: round;
}
.mark-chart {
  stroke: color-mix(in srgb, var(--color-accent) 75%, #6366f1);
  stroke-width: 2.2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.brand-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: var(--space-05);
}
.brand-name {
  font-size: var(--text-lg);
  font-weight: 650;
  white-space: nowrap;
}
.brand-english {
  color: var(--color-text-faint);
  font-size: var(--text-xs);
  letter-spacing: 0.04em;
}
.mode-badge {
  flex: none;
  padding: var(--space-05) var(--space-2);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  color: var(--color-text-muted);
  background: var(--color-well);
  font-size: var(--text-xs);
}
.compact {
  gap: var(--space-2);
}
.compact .brand-mark {
  width: 28px;
  height: 28px;
}
.compact .brand-name {
  font-size: var(--text-base);
}
</style>
