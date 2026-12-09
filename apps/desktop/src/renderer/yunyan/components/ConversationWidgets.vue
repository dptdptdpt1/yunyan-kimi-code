<script setup lang="ts">
import { computed } from 'vue';
import AutomationTaskCard from './AutomationTaskCard.vue';
import PresetWidgetFrame from './PresetWidgetFrame.vue';
import { useAutomations } from '../composables/useAutomations';
import { Button } from '@moonshot-ai/app-ui';
import { useDashboards } from '../composables/useDashboards';
import { useConversationWidgets } from '../composables/useConversationWidgets';
import { useWorkMode } from '../composables/useWorkMode';

const props = defineProps<{ sessionId?: string }>();
const boards = useDashboards();
const { tasks } = useAutomations();
const automations = computed(() => tasks.value.filter(task => task.source_session_id === props.sessionId));
const { setNavTab } = useWorkMode();
const { widgets, content } = useConversationWidgets(() => props.sessionId);
function openBoard(id: string): void {
  boards.selectDashboard(id);
  setNavTab('dashboard');
}
</script>

<template>
  <div v-if="automations.length" class="conversation-widgets" aria-label="对话中的定时任务"><AutomationTaskCard v-for="task in automations" :key="task.id" :task="task" /></div>
  <section v-if="widgets.length" class="conversation-widgets" aria-label="对话中的看板小组件">
    <article v-for="item in widgets" :key="item.id">
      <header><strong>{{ item.title }}</strong><Button variant="ghost" size="sm" @click="openBoard(item.id)">查看看板与定时任务</Button></header>
      <p v-if="content.get(item.id)?.error" role="alert">{{ content.get(item.id)?.error }}</p>
      <PresetWidgetFrame v-else-if="content.get(item.id)?.html" board="generated" :widget="{ id: item.id, title: item.title, html: content.get(item.id)?.html ?? '' }" :refresh-token="0" auto-height />
      <p v-else role="status">正在加载小组件…</p>
    </article>
  </section>
</template>

<style scoped>
.conversation-widgets { display: grid; gap: 16px; margin: 24px 0; }
article { overflow: hidden; border: 1px solid var(--color-line); border-radius: 16px; }
header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; }
strong { font-size: 14px; font-weight: 500; }
iframe { display: block; width: 100%; height: 420px; border: 0; }
p { padding: 16px; color: var(--color-text-muted); }
[role=alert] { color: var(--color-danger); }
</style>
