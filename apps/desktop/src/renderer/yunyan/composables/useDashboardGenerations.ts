import { computed, ref, watch } from 'vue';
import { sessionsStore } from '@moonshot-ai/app-client/stores';

export interface DashboardGeneration {
  sessionId: string;
  boardId: string;
  title: string;
  widgetId?: string;
}

const generations = ref<DashboardGeneration[]>([]);

export function summarizeGenerationPrompt(prompt: string): string {
  const line = prompt.trim().split('\n')[0]!.trim();
  return line.length > 40 ? `${line.slice(0, 40)}…` : line || '新的小组件';
}

export function useDashboardGenerations() {
  const views = computed(() => generations.value.map((item) => {
    const session = sessionsStore().sessions.find((entry) => entry.id === item.sessionId);
    const running = !session || session.busy || session.mainTurnActive || session.lastTurnReason === undefined;
    const failed = !running && session.lastTurnReason === 'failed';
    return { ...item, running, failed, finished: !running && !failed };
  }));

  watch(views, (current) => {
    const finished = new Set(current.filter((item) => item.finished).map((item) => item.sessionId));
    if (finished.size) generations.value = generations.value.filter((item) => !finished.has(item.sessionId));
  });

  return {
    forBoard: (boardId: string | undefined) => views.value.filter((item) => item.boardId === boardId && !item.widgetId && !item.finished),
    forWidget: (widgetId: string) => views.value.find((item) => item.widgetId === widgetId && !item.finished),
    record: (item: DashboardGeneration) => { generations.value = [...generations.value.filter((entry) => entry.sessionId !== item.sessionId), item]; },
    dismiss: (sessionId: string) => { generations.value = generations.value.filter((item) => item.sessionId !== sessionId); },
  };
}

export function resetDashboardGenerationsForTest(): void {
  generations.value = [];
}
