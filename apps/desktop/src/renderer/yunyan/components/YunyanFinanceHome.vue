<script setup lang="ts">
import { Icon } from '@moonshot-ai/app-ui';
import { KimiCodeWordmark } from '@moonshot-ai/app-components';
import { FINANCE_P0_SCENARIOS } from '../config/brand';
import type { YunyanNavTab } from '../composables/useWorkMode';

defineProps<{ section?: 'wordmark' | 'shortcuts' }>();

const emit = defineEmits<{
  selectPrompt: [prompt: string, scenarioId: string];
  switchTab: [tab: YunyanNavTab];
}>();

const labels: Readonly<Record<string, string>> = {
  'earnings-report': '财报研报',
  'financial-modeling': '财务建模',
  'industry-graph': '产业链图谱',
  'research-kb': '投研知识库',
};
const presentationPrompt = '请基于当前工作区的研报、公告与财务材料制作投研 PPT。先确认研究标的、受众和演示目的，梳理投资逻辑、关键指标、估值与风险，为数据和结论标注来源及日期，缺失材料时明确说明，不编造数据。输出可编辑的 PPT 演示文稿。';
</script>

<template>
  <header v-if="section !== 'shortcuts'" class="finance-home work-wordmark" aria-label="Kimi Work">
    <h1 aria-label="Kimi"><KimiCodeWordmark brand-only /></h1><span>WORK</span>
  </header>
  <nav v-else class="finance-home finance-shortcuts" aria-label="金融研究场景">
    <button
      v-for="scenario in FINANCE_P0_SCENARIOS"
      :key="scenario.id"
      type="button"
      class="scenario-chip"
      :title="scenario.subtitle"
      @click="emit('selectPrompt', scenario.prompt, scenario.id)"
    ><Icon :name="scenario.icon" size="sm" />{{ labels[scenario.id] }}</button>
    <button type="button" class="scenario-chip" @click="emit('selectPrompt', presentationPrompt, 'research-ppt')"><Icon name="file-text" size="sm" />投研 PPT</button>
    <button type="button" class="scenario-chip" @click="emit('switchTab', 'dashboard')"><Icon name="board" size="sm" />金融看板</button>
  </nav>
</template>

<style scoped>
.finance-home { flex: none; color: var(--color-text); font-family: var(--font-ui); }
.work-wordmark { display: flex; align-items: center; justify-content: center; gap: 10px; height: 56px; margin: 0 0 32px; }
h1 { align-self: flex-end; margin: 0; width: 160px; line-height: 1; }
.work-wordmark > span { align-self: flex-start; margin-top: 13px; padding: 3px 6px; border-radius: 999px; background: var(--color-text); color: var(--color-surface); font-size: 9px; font-weight: 700; line-height: 1; }
.finance-shortcuts { display: flex; justify-content: safe center; gap: 12px; margin: 32px 16px 0; overflow-x: auto; padding: 2px; scrollbar-width: thin; }
.scenario-chip { display: inline-flex; align-items: center; flex: none; gap: 6px; padding: 8px 12px; border: .5px solid var(--color-line); border-radius: 999px; background: transparent; color: var(--color-text-muted); font: inherit; font-size: 14px; line-height: 20px; white-space: nowrap; cursor: pointer; }
.scenario-chip:hover { background: var(--color-hover); color: var(--color-text); }
.scenario-chip:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
</style>
