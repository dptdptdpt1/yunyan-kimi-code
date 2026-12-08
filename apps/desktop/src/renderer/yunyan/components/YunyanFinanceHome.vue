<script setup lang="ts">
import { computed } from 'vue';
import { Icon } from '@moonshot-ai/app-ui';
import { FINANCE_P0_SCENARIOS, KHA_FEATURED_FINANCE_AGENTS, YUNYAN_BRAND } from '../config/brand';
import type { YunyanNavTab } from '../composables/useWorkMode';
import YunyanBrandHeader from './YunyanBrandHeader.vue';

const props = defineProps<{
  workspaceName?: string;
  workspaceRoot?: string;
  engineeringMode?: boolean;
  enabledPluginLabels?: readonly string[];
  khaConnected?: boolean;
}>();

const emit = defineEmits<{
  selectPrompt: [prompt: string, scenarioId: string];
  switchTab: [tab: YunyanNavTab];
  toggleEngineering: [];
  launchKhaAgent: [agentId: string, prompt?: string];
}>();

const workspaceLabel = computed(() => props.workspaceName?.trim() || '当前投研工作区');
const enabledLabels = computed(() => new Set(props.enabledPluginLabels?.map(
  (label) => label === 'Excel 三表建模' ? 'Excel 建模' : label,
)));
const dataSources = computed(() => [...new Set([
  'Wind', 'iFinD', '恒生聚源', '天眼查', 'Excel 建模', ...enabledLabels.value,
])]);
</script>

<template>
  <section class="finance-home" :aria-label="YUNYAN_BRAND.appName">
    <header class="welcome">
      <YunyanBrandHeader compact />
      <h1>今天想研究什么？</h1>
      <div class="workspace-pill" :title="workspaceRoot || workspaceLabel">
        <Icon name="folder" size="sm" />
        <span>{{ workspaceLabel }}</span>
        <span class="workspace-location">本地 Work</span>
      </div>
    </header>

    <nav class="data-sources" aria-label="金融数据源与建模插件">
      <span class="section-label">数据与工具</span>
      <button
        v-for="label in dataSources"
        :key="label"
        type="button"
        class="source-chip"
        :class="{ enabled: enabledLabels.has(label) }"
        :aria-label="`${label} · ${enabledLabels.has(label) ? '已启用' : '待接入'}，打开插件中心`"
        :title="enabledLabels.has(label) ? '已启用 · 管理插件' : '待接入 · 查看插件'"
        @click="emit('switchTab', 'plugins')"
      >
        <span class="status-dot" aria-hidden="true" />{{ label }}
      </button>
      <span class="source-status">{{ enabledLabels.size ? `${enabledLabels.size} 项已启用` : '添加你的数据源' }}</span>
    </nav>

    <div class="scenario-grid" aria-label="金融研究场景">
      <button
        v-for="scenario in FINANCE_P0_SCENARIOS"
        :key="scenario.id"
        type="button"
        class="scenario-card"
        :title="`${scenario.subtitle} · 预期产物：${scenario.expectedArtifacts.join('、')}`"
        @click="emit('selectPrompt', scenario.prompt, scenario.id)"
      >
        <span class="scenario-icon"><Icon :name="scenario.icon" size="md" /></span>
        <span class="scenario-copy">
          <span class="scenario-title">{{ scenario.title }}</span>
          <span class="scenario-description">{{ scenario.subtitle }}</span>
          <span class="output-badge">{{ scenario.expectedArtifacts.at(-1) }}</span>
        </span>
        <Icon name="arrow-right" size="sm" class="scenario-arrow" />
      </button>
    </div>

    <section class="specialists" aria-label="KHA 官方金融专家">
      <div class="section-heading">
        <h2>KHA 官方金融专家</h2>
        <span class="cloud-badge"><Icon name="globe" size="sm" />云端 KHA</span>
        <span v-if="khaConnected !== undefined" class="connection-state">{{ khaConnected ? '已连接' : '待连接' }}</span>
      </div>
      <div class="specialist-strip">
        <button
          v-for="agent in KHA_FEATURED_FINANCE_AGENTS"
          :key="agent.id"
          type="button"
          class="specialist"
          :title="`${agent.name} · ${agent.description}`"
          @click="emit('launchKhaAgent', agent.id)"
        >
          <Icon :name="agent.icon" size="sm" />
          <span>{{ agent.name }}</span>
        </button>
      </div>
    </section>

    <footer class="home-footer">
      <span>从本地材料出发，让研究形成作品</span>
      <button type="button" :aria-pressed="engineeringMode ?? false" @click="emit('toggleEngineering')">
        {{ engineeringMode ? '返回投研模式' : '工程模式' }}<Icon name="chevron-right" size="sm" />
      </button>
    </footer>
  </section>
</template>

<style scoped>
.finance-home {
  box-sizing: border-box;
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  padding: 24px 24px 12px;
  color: var(--color-text);
  font-family: var(--font-ui);
  font-size: var(--text-sm);
  container-type: inline-size;
}
button { font: inherit; cursor: pointer; }
button:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 3px; }
.welcome { display: flex; flex-direction: column; align-items: center; gap: 12px; margin-bottom: 24px; }
h1 { margin: 0; font-size: clamp(24px, 4cqi, 32px); line-height: 1.4; font-weight: 550; letter-spacing: -0.04em; }
.workspace-pill { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; color: var(--color-text-muted); font-size: var(--text-xs); }
.workspace-pill > span:first-of-type { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.workspace-location { flex: none; border-radius: 999px; padding: 3px 7px; background: var(--color-well); color: var(--color-text-faint); }
.data-sources { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 7px; margin-bottom: 18px; }
.section-label, .source-status { color: var(--color-text-faint); font-size: var(--text-xs); }
.source-chip { display: inline-flex; align-items: center; gap: 5px; padding: 5px 9px; border: 1px solid color-mix(in srgb, var(--color-line) 65%, transparent); border-radius: 999px; background: transparent; color: var(--color-text-muted); font-size: var(--text-xs); }
.status-dot { width: 4px; height: 4px; border-radius: 50%; background: var(--color-text-faint); }
.enabled .status-dot { background: var(--color-success); }
.source-chip:hover { border-color: var(--color-text-faint); background: var(--color-hover); }
.scenario-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.scenario-card { display: flex; align-items: flex-start; gap: 12px; min-width: 0; padding: 16px; border: 1px solid color-mix(in srgb, var(--color-line) 65%, transparent); border-radius: 16px; background: color-mix(in srgb, var(--color-surface-raised) 55%, transparent); color: var(--color-text); text-align: left; transition: transform 160ms ease, border-color 160ms ease, box-shadow 160ms ease; }
.scenario-card:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--color-accent) 40%, var(--color-line)); box-shadow: 0 5px 20px color-mix(in srgb, var(--color-accent) 6%, transparent); }
.scenario-icon { display: inline-flex; flex: none; padding: 8px; border-radius: 10px; background: var(--color-well); color: var(--color-text-muted); }
.scenario-copy { display: flex; flex: 1; flex-direction: column; align-items: flex-start; gap: 6px; min-width: 0; }
.scenario-title { font-weight: 550; line-height: 1.5; }
.scenario-description { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-muted); font-size: var(--text-xs); line-height: 1.5; }
.output-badge { padding: 2px 6px; border-radius: 5px; background: var(--color-well); color: var(--color-text-faint); font-size: 10px; line-height: 1.5; }
.scenario-arrow { flex: none; margin-top: 3px; color: var(--color-text-faint); }
.specialists { margin-top: 22px; }
.section-heading { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
h2 { margin: 0; font-size: var(--text-xs); font-weight: 550; color: var(--color-text-muted); }
.cloud-badge { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border-radius: 999px; background: var(--color-well); color: var(--color-text-faint); font-size: 10px; }
.connection-state { margin-left: auto; font-size: 10px; color: var(--color-text-faint); }
.specialist-strip { display: flex; gap: 6px; flex-wrap: wrap; }
.specialist { display: inline-flex; align-items: center; gap: 5px; padding: 7px 8px; border: 0; border-radius: 9px; background: transparent; color: var(--color-text-muted); font-size: var(--text-xs); }
.specialist:hover { background: var(--color-hover); color: var(--color-text); }
.home-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 18px; color: var(--color-text-faint); font-size: 10px; }
.home-footer button { display: inline-flex; align-items: center; gap: 3px; padding: 4px; border: 0; border-radius: 5px; background: transparent; color: inherit; }
.home-footer button:hover { color: var(--color-text); }
@container (max-width: 480px) {
  .scenario-grid { grid-template-columns: minmax(0, 1fr); }
  .scenario-card { padding: 12px; }
  .welcome { margin-bottom: 18px; }
  .source-status { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .scenario-card { transition: none; }
  .scenario-card:hover { transform: none; }
}
</style>
