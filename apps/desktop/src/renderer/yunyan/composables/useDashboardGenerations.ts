import { computed, ref, watch } from 'vue';
import { sessionsStore } from '@moonshot-ai/app-client/stores';

export interface DashboardGeneration {
  sessionId: string;
  boardId: string;
  title: string;
  widgetId?: string;
  since?: string;
}

const generations = ref<DashboardGeneration[]>([]);

export function summarizeGenerationPrompt(prompt: string): string {
  const line = prompt.trim().split('\n')[0]!.trim();
  return line.length > 40 ? `${line.slice(0, 40)}…` : line || '新的小组件';
}

export function useDashboardGenerations() {
  const views = computed(() => generations.value.map((item) => {
    const session = sessionsStore().sessions.find((entry) => entry.id === item.sessionId);
    const running = !session || session.busy || session.mainTurnActive || session.lastTurnReason === undefined || session.updatedAt === item.since;
    return { ...item, finished: !running };
  }));

  watch(views, (current) => {
    const finished = new Set(current.filter((item) => item.finished).map((item) => item.sessionId));
    if (finished.size) generations.value = generations.value.filter((item) => !finished.has(item.sessionId));
  });

  return {
    boardBusy: (boardId: string | undefined) => views.value.some((item) => item.boardId === boardId && !item.widgetId && !item.finished),
    widgetBusy: (widgetId: string) => views.value.some((item) => item.widgetId === widgetId && !item.finished),
    record: (item: DashboardGeneration) => { generations.value = [...generations.value.filter((entry) => entry.sessionId !== item.sessionId), item]; },
    recordInExistingSession: (item: DashboardGeneration) => {
      const since = sessionsStore().sessions.find((entry) => entry.id === item.sessionId)?.updatedAt;
      generations.value = [...generations.value.filter((entry) => entry.sessionId !== item.sessionId), { ...item, ...(since === undefined ? {} : { since }) }];
    },
  };
}

export function resetDashboardGenerationsForTest(): void {
  generations.value = [];
}
