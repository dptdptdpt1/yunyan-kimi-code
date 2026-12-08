<script setup lang="ts">
import { YUNYAN_BRAND } from '../config/brand';

defineProps<{
  compact?: boolean;
  engineeringMode?: boolean;
}>();
</script>

<template>
  <div class="yunyan-brand" :class="{ compact }">
    <svg class="brand-mark" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="28" height="28" rx="9" fill="currentColor" />
      <path d="M10 11v10m12-10-6 10m-6-5h9" class="mark-stroke" />
    </svg>
    <span class="brand-name">{{ YUNYAN_BRAND.shortName }}</span>
  </div>
</template>

<style scoped>
.yunyan-brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  color: var(--color-text);
  font-family: var(--font-ui);
}
.brand-mark { flex: none; width: 32px; height: 32px; }
.mark-stroke { stroke: var(--color-surface); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.brand-name { font-size: var(--text-base); font-weight: 600; letter-spacing: -0.03em; white-space: nowrap; }
.compact .brand-mark { width: 26px; height: 26px; }
.compact { gap: 7px; }
</style>
