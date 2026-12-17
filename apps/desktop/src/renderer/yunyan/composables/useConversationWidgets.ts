import { computed, onScopeDispose, ref, toValue, watch, type MaybeRefOrGetter } from 'vue';
import { getClientApi } from '@moonshot-ai/app-client/client';
import { useDashboards } from './useDashboards';

export function useConversationWidgets(sessionId: MaybeRefOrGetter<string | undefined>) {
  const boards = useDashboards();
  const widgets = computed(() => boards.dashboards.value.filter(item => item.sourceSessionId === toValue(sessionId)));
  const content = ref(new Map<string, { html?: string; error?: string }>());
  const loads = new Map<string, () => void>();
  watch(() => widgets.value.map(item => item.id), ids => {
    const current = new Set(ids);
    for (const [id, stop] of loads) {
      if (current.has(id)) continue;
      stop();
      loads.delete(id);
      content.value.delete(id);
    }
    for (const id of ids) {
      if (loads.has(id)) continue;
      const widget = computed(() => widgets.value.find(item => item.id === id));
      const stop = watch([
        () => widget.value?.sourceSessionId, () => widget.value?.sourcePath,
        () => widget.value?.htmlContent, () => widget.value?.sourceVersion,
      ], async ([source, path, inline], _, onCleanup) => {
        let cancelled = false;
        onCleanup(() => { cancelled = true; });
        try {
          let html = inline;
          if (source && path) {
            const file = await getClientApi().readFile(source, { path, length: 10_485_760 });
            if (file.isBinary || file.truncated || file.encoding !== 'utf-8') throw new Error('小组件文件无法完整读取');
            html = file.content;
          }
          if (!html?.trim()) throw new Error('小组件暂无内容');
          if (!cancelled) content.value.set(id, { html });
        } catch (cause) {
          if (!cancelled) content.value.set(id, { error: cause instanceof Error ? cause.message : String(cause) });
        }
      }, { immediate: true });
      loads.set(id, stop);
    }
  }, { immediate: true });
  onScopeDispose(() => { for (const stop of loads.values()) stop(); });
  return { widgets, content };
}
