<script setup lang="ts">
import { computed, inject } from 'vue';
import type { ToolCall } from '@moonshot-ai/app-core/client/types';
import { WorkWidgetRendererKey } from '@moonshot-ai/app-client/contracts';
import { workWidgetResult } from './workWidgetResult';
import GenericTool from './GenericTool.vue';
const props = defineProps<{ tool: ToolCall; mobile?: boolean }>();
const renderer = inject(WorkWidgetRendererKey, undefined);
const widget = computed(() => workWidgetResult(props.tool));
</script>
<template>
  <component :is="renderer" v-if="renderer && widget" :widget-id="widget.widget_id" />
  <GenericTool v-else :tool="tool" :mobile="mobile" />
</template>
