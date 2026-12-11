<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ChatTurn } from '@moonshot-ai/app-core/client/types';
import { Button, Icon, IconButton, Input } from '@moonshot-ai/app-ui';
import {
  artifactCategoryLabel,
  collectSessionArtifacts,
  collectWorkspaceArtifacts,
  filterArtifacts,
  type ArtifactCategory,
  type ArtifactChangesByTurnId,
  type ArtifactItem,
} from '../lib/artifactIndex';

const props = withDefaults(defineProps<{
  turns: readonly ChatTurn[];
  cwd?: string;
  changesByTurnId?: ArtifactChangesByTurnId;
  workspaceChanges?: readonly { path: string; status?: string }[];
  closable?: boolean;
}>(), {
  closable: true,
});

const emit = defineEmits<{
  preview: [path: string];
  openExternal: [path: string];
  reveal: [path: string];
  pinDashboard: [item: ArtifactItem];
  close: [];
}>();

const query = ref('');
const category = ref<ArtifactCategory | 'all'>('all');
const categories: readonly ArtifactCategory[] = ['html', 'pdf', 'office', 'table', 'doc', 'image', 'other'];
const hasTurnChanges = computed(() => {
  const changes = props.changesByTurnId;
  if (changes === undefined) return false;
  const values = typeof changes.values === 'function' ? [...changes.values()] : Object.values(changes);
  return values.some((entries) => entries.length > 0);
});
const items = computed(() => {
  const files = new Map(collectWorkspaceArtifacts(hasTurnChanges.value ? [] : props.workspaceChanges ?? [], props.cwd).map(item => [item.path, item]));
  for (const item of collectSessionArtifacts(props.turns, props.cwd, props.changesByTurnId)) files.set(item.path, item);
  return [...files.values()];
});
const filters = computed(() => [
  { category: 'all' as const, count: items.value.length },
  ...categories.map((value) => ({
    category: value,
    count: items.value.filter((item) => item.category === value).length,
  })).filter((filter) => filter.count > 0),
]);
const visibleItems = computed(() => filterArtifacts(items.value, category.value, query.value));

watch(filters, (next) => {
  if (!next.some((filter) => filter.category === category.value)) category.value = 'all';
});
</script>

<template>
  <section class="artifacts-drawer" aria-label="会话产物">
    <header class="artifacts-drawer__header">
      <Icon name="file" size="sm" />
      <h2>会话产物</h2>
      <span class="artifacts-drawer__count" aria-live="polite">{{ items.length }} 个</span>
      <IconButton v-if="closable" class="artifacts-drawer__close" size="sm" label="关闭产物面板" @click="emit('close')">
        <Icon name="close" size="sm" />
      </IconButton>
    </header>

    <div class="artifacts-drawer__controls">
      <Input v-model="query" type="search" size="sm" placeholder="搜索文件名或路径" aria-label="搜索产物" />
      <div class="artifacts-drawer__filters" role="group" aria-label="产物类型">
        <button
          v-for="filter in filters"
          :key="filter.category"
          type="button"
          class="artifacts-drawer__filter"
          :aria-pressed="category === filter.category"
          @click="category = filter.category"
        >
          {{ artifactCategoryLabel(filter.category) }}
          <span>{{ filter.count }}</span>
        </button>
      </div>
    </div>

    <div class="artifacts-drawer__body">
      <div v-if="items.length === 0" class="artifacts-drawer__empty">
        <Icon name="file-text" size="lg" />
        <h3>还没有产物</h3>
        <p>当前会话生成的研究报告、Excel 模型、PDF 和 HTML 看板会自动汇集在这里。</p>
      </div>
      <div v-else-if="visibleItems.length === 0" class="artifacts-drawer__empty" role="status">
        <Icon name="search" size="lg" />
        <h3>没有匹配的产物</h3>
        <p>试试其他关键词或文件类型。</p>
        <Button size="sm" variant="secondary" @click="query = ''; category = 'all'">清除筛选</Button>
      </div>
      <ul v-else class="artifacts-drawer__list">
        <li v-for="item in visibleItems" :key="item.path" class="artifact-card">
          <div class="artifact-card__meta">
            <span class="artifact-card__type">{{ artifactCategoryLabel(item.category) }}</span>
            <span class="artifact-card__turn">{{ item.turnIndex < 0 ? '工作区变更' : `第 ${item.turnIndex + 1} 轮` }}</span>
          </div>
          <h3 class="artifact-card__name" :title="item.name">{{ item.name }}</h3>
          <p class="artifact-card__directory" :title="item.directory || '.'">{{ item.directory || '当前目录' }}</p>
          <div class="artifact-card__actions">
            <Button v-if="item.isOffice" size="xs" variant="secondary" @click="emit('openExternal', item.path)">本地应用打开</Button>
            <Button v-else size="xs" variant="secondary" @click="emit('preview', item.path)">预览</Button>
            <Button v-if="item.canPinDashboard" size="xs" variant="ghost" icon="pin" @click="emit('pinDashboard', item)">收藏看板</Button>
            <Button v-if="!item.isOffice" size="xs" variant="ghost" @click="emit('openExternal', item.path)">系统打开</Button>
            <Button size="xs" variant="ghost" @click="emit('reveal', item.path)">在文件夹中显示</Button>
          </div>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.artifacts-drawer {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--color-surface);
  color: var(--color-text);
  font-family: var(--font-ui);
  font-size: var(--text-sm);
}

.artifacts-drawer__header {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-2);
  min-height: 48px;
  padding: 0 var(--space-3);
  border-bottom: 1px solid var(--color-line);
}

.artifacts-drawer__header h2 {
  margin: 0;
  font-size: var(--text-sm);
}

.artifacts-drawer__count {
  color: var(--color-text-muted);
  font-size: var(--text-xs);
}

.artifacts-drawer__close {
  margin-left: auto;
}

.artifacts-drawer__controls {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-3);
  border-bottom: 1px solid var(--color-line);
}

.artifacts-drawer__filters,
.artifact-card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.artifacts-drawer__filter {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-lg);
  background: var(--color-surface-raised);
  color: var(--color-text-muted);
  font: inherit;
  font-size: var(--text-xs);
  cursor: pointer;
}

.artifacts-drawer__filter:hover {
  background: var(--color-hover);
}

.artifacts-drawer__filter[aria-pressed='true'] {
  border-color: var(--color-accent);
  color: var(--color-accent);
}

.artifacts-drawer__filter:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.artifacts-drawer__body {
  flex: 1;
  min-height: 0;
  padding: var(--space-3);
  overflow: auto;
}

.artifacts-drawer__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-6) var(--space-3);
  color: var(--color-text-muted);
  text-align: center;
}

.artifacts-drawer__empty h3,
.artifacts-drawer__empty p {
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.6;
}

.artifacts-drawer__list {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.artifact-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-lg);
  background: var(--color-surface-raised);
}

.artifact-card__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  font-size: var(--text-xs);
}

.artifact-card__type,
.artifact-card__turn {
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-md);
  background: var(--color-well);
}

.artifact-card__type {
  color: var(--color-accent);
}

.artifact-card__turn {
  color: var(--color-text-muted);
}

.artifact-card__name {
  margin: 0;
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}

.artifact-card__directory {
  margin: 0;
  color: var(--color-text-faint);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  overflow-wrap: anywhere;
}

.artifact-card__actions {
  padding-top: var(--space-1);
}
</style>
