<script setup lang="ts">
import { computed, inject } from 'vue';
import { artifactPresentation } from '@moonshot-ai/app-core/client';
import type { ToolCall } from '@moonshot-ai/app-core/client/types';
import { panelApiKey } from '@moonshot-ai/app-client/panel';
import { Icon } from '@moonshot-ai/app-ui';
const props = defineProps<{ tool: ToolCall }>();
const panel = inject(panelApiKey, undefined);
const files = computed(() => {
  const presentation = artifactPresentation(props.tool);
  return presentation?.kind === 'files' ? presentation.files : [];
});
</script>
<template>
  <div class="artifact-files">
    <button v-for="file in files" :key="file.path" type="button" :title="file.path" :data-file-path="file.path" @click="panel?.openFile({ path: file.path })">
      <Icon name="file" size="sm" /><span><strong>{{ file.title }}</strong><small>{{ file.type.toUpperCase() }} · {{ file.size.toLocaleString() }} B</small></span>
    </button>
  </div>
</template>
<style scoped>
.artifact-files { display: flex; flex-wrap: wrap; gap: 10px; margin: 12px 0; }
.artifact-files button { display: flex; align-items: center; gap: 12px; padding: 14px 18px; border: 1px solid var(--color-line); border-radius: 12px; background: var(--color-bg); color: var(--color-text); cursor: pointer; text-align: left; max-width: 100%; }
.artifact-files button:hover { background: var(--color-bg-hover); }
.artifact-files span { display: grid; gap: 5px; min-width: 0; }
.artifact-files strong { overflow-wrap: anywhere; }
.artifact-files small { color: var(--color-text-secondary); }
</style>
