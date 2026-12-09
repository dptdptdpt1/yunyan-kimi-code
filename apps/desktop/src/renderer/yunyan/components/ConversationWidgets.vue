<script setup lang="ts">
import { Button } from '@moonshot-ai/app-ui';
import { useDashboards } from '../composables/useDashboards';
import { useConversationWidgets } from '../composables/useConversationWidgets';
import { useWorkMode } from '../composables/useWorkMode';

const props = defineProps<{ sessionId?: string }>();
const boards = useDashboards();
const { setNavTab } = useWorkMode();
const { widgets, content } = useConversationWidgets(() => props.sessionId);
function openBoard(id: string): void {
  boards.selectDashboard(id);
  setNavTab('dashboard');
}
</script>

<template>
  <section v-if="widgets.length" class="conversation-widgets" aria-label="对话中的看板小组件">
    <article v-for="item in widgets" :key="item.id">
      <header><strong>{{ item.title }}</strong><Button variant="ghost" size="sm" @click="openBoard(item.id)">查看看板与定时任务</Button></header>
      <p v-if="content.get(item.id)?.error" role="alert">{{ content.get(item.id)?.error }}</p>
      <iframe v-else-if="content.get(item.id)?.html" :title="item.title" sandbox="allow-scripts" referrerpolicy="no-referrer" :srcdoc="content.get(item.id)?.html" />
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
