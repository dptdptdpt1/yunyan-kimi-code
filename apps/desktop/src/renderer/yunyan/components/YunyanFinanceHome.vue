<script setup lang="ts">
import { computed } from 'vue';
import { Icon } from '@moonshot-ai/app-ui';
import { FINANCE_P0_SCENARIOS, YUNYAN_BRAND, YUNYAN_NAV_TABS } from '../config/brand';
import type { YunyanNavTab } from '../composables/useWorkMode';
import YunyanBrandHeader from './YunyanBrandHeader.vue';

const props = defineProps<{
  workspaceName?: string;
  workspaceRoot?: string;
  engineeringMode?: boolean;
}>();

const emit = defineEmits<{
  selectPrompt: [prompt: string, scenarioId: string];
  switchTab: [tab: YunyanNavTab];
  toggleEngineering: [];
}>();

const workspaceLabel = computed(() => props.workspaceName?.trim() || '当前投研工作区');
const quickActions = YUNYAN_NAV_TABS.filter((tab) => tab.id !== 'work');
</script>

<template>
  <section class="finance-home" :aria-label="YUNYAN_BRAND.appName">
    <header class="home-header">
      <YunyanBrandHeader :engineering-mode="engineeringMode ?? false" />
      <button
        type="button"
        class="mode-toggle"
        :aria-pressed="engineeringMode ?? false"
        @click="emit('toggleEngineering')"
      >
        {{ engineeringMode ? '返回投研模式' : '切换工程模式' }}
      </button>
    </header>

    <div class="welcome">
      <span class="edition">{{ YUNYAN_BRAND.badge }}</span>
      <h1>你好，开始今天的投研工作</h1>
      <p class="tagline">{{ YUNYAN_BRAND.tagline }}</p>
      <div class="workspace-pill">
        <Icon name="folder" size="sm" />
        <span class="workspace-label">{{ workspaceLabel }}</span>
      </div>
      <p v-if="engineeringMode && workspaceRoot" class="workspace-path">{{ workspaceRoot }}</p>
    </div>

    <div class="scenario-heading">
      <h2>从一个研究任务开始</h2>
      <span>选择场景，带入研究提示词</span>
    </div>
    <div class="scenario-grid">
      <button
        v-for="scenario in FINANCE_P0_SCENARIOS"
        :key="scenario.id"
        type="button"
        class="scenario-card"
        @click="emit('selectPrompt', scenario.prompt, scenario.id)"
      >
        <span class="scenario-meta">
          <span class="scenario-icon"><Icon :name="scenario.icon" size="lg" /></span>
          <span class="category">{{ scenario.category }}</span>
          <span class="scenario-badge">{{ scenario.badge }}</span>
        </span>
        <span class="scenario-title">{{ scenario.title }}</span>
        <span class="scenario-description">{{ scenario.subtitle }}</span>
        <span class="artifact-list" aria-label="预期产物">
          <span v-for="artifact in scenario.expectedArtifacts" :key="artifact" class="artifact-chip">
            {{ artifact }}
          </span>
        </span>
        <span class="scenario-cta">开始研究 <Icon name="arrow-right" size="sm" /></span>
      </button>
    </div>

    <nav class="quick-actions" aria-label="投研快捷入口">
      <span class="quick-label">继续工作</span>
      <button
        v-for="tab in quickActions"
        :key="tab.id"
        type="button"
        class="quick-action"
        @click="emit('switchTab', tab.id)"
      >
        <Icon :name="tab.icon" size="sm" />
        <span>{{ tab.label }}</span>
        <Icon name="chevron-right" size="sm" />
      </button>
    </nav>
  </section>
</template>

<style scoped>
.finance-home {
  box-sizing: border-box;
  width: 100%;
  max-width: 1040px;
  margin: 0 auto;
  padding: var(--space-8);
  color: var(--color-text);
  background: var(--color-surface);
  font-family: var(--font-ui);
  font-size: var(--text-base);
  container-type: inline-size;
}
.home-header,
.scenario-heading,
.scenario-meta,
.quick-actions {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.home-header,
.scenario-heading {
  justify-content: space-between;
  flex-wrap: wrap;
}
.mode-toggle,
.quick-action,
.scenario-card {
  font: inherit;
  cursor: pointer;
}
.mode-toggle {
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  color: var(--color-text-muted);
  background: var(--color-surface-raised);
  font-size: var(--text-sm);
}
.welcome {
  padding: var(--space-10) 0 var(--space-8);
}
.edition {
  color: var(--color-accent);
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.08em;
}
h1 {
  margin: var(--space-3) 0;
  font-size: var(--text-2xl);
  font-weight: 650;
  line-height: 1.4;
  text-wrap: balance;
}
.tagline {
  margin: 0 0 var(--space-5);
  color: var(--color-text-muted);
  font-size: var(--text-sm);
  line-height: 1.7;
}
.workspace-pill {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  box-sizing: border-box;
  max-width: 100%;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-lg);
  background: var(--color-well);
  color: var(--color-text-muted);
  font-size: var(--text-sm);
}
.workspace-label {
  overflow-wrap: anywhere;
}
.workspace-path {
  margin: var(--space-2) 0 0;
  color: var(--color-text-faint);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  overflow-wrap: anywhere;
}
.scenario-heading {
  margin-bottom: var(--space-4);
}
h2 {
  margin: 0;
  font-size: var(--text-base);
  font-weight: 600;
}
.scenario-heading > span,
.quick-label {
  color: var(--color-text-faint);
  font-size: var(--text-xs);
}
.scenario-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-4);
}
.scenario-card {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-6);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-lg);
  color: var(--color-text);
  background: var(--color-surface-raised);
  text-align: left;
  transition: border-color 140ms ease, background-color 140ms ease;
}
.scenario-card:hover {
  border-color: var(--color-accent);
  background: color-mix(in srgb, var(--color-accent) 3%, var(--color-surface-raised));
}
.scenario-card:focus-visible,
.quick-action:focus-visible,
.mode-toggle:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 3px;
}
.scenario-meta {
  flex-wrap: wrap;
  font-size: var(--text-xs);
}
.scenario-icon {
  display: inline-flex;
  padding: var(--space-2);
  border-radius: var(--radius-md);
  color: var(--color-accent);
  background: color-mix(in srgb, var(--color-accent) 10%, var(--color-surface-raised));
}
.category {
  color: var(--color-text-muted);
}
.scenario-badge {
  margin-left: auto;
  color: var(--color-text-faint);
}
.scenario-title {
  font-size: var(--text-lg);
  font-weight: 600;
  line-height: 1.5;
}
.scenario-description {
  flex: 1;
  color: var(--color-text-muted);
  font-size: var(--text-sm);
  line-height: 1.75;
}
.artifact-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-1);
}
.artifact-chip {
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-md);
  background: var(--color-well);
  color: var(--color-text-muted);
  font-size: var(--text-xs);
  line-height: 1.5;
}
.scenario-cta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: var(--space-2);
  color: var(--color-accent);
  font-size: var(--text-sm);
}
.quick-actions {
  flex-wrap: wrap;
  margin-top: var(--space-6);
  padding-top: var(--space-4);
  border-top: 1px solid var(--color-line);
}
.quick-label {
  margin-right: auto;
}
.quick-action {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text-muted);
  font-size: var(--text-sm);
}
.quick-action:hover,
.mode-toggle:hover {
  background: var(--color-hover);
  color: var(--color-text);
}
@container (max-width: 580px) {
  .scenario-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .scenario-card {
    padding: var(--space-4);
  }
  .quick-label {
    width: 100%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .scenario-card {
    transition: none;
  }
}
</style>
