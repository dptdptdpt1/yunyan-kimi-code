import { computed, ref, toValue, watch, type MaybeRefOrGetter } from 'vue';
import { getClientApi } from '@moonshot-ai/app-client/client';
import { useDashboards } from './useDashboards';

export function useConversationWidgets(sessionId: MaybeRefOrGetter<string | undefined>) {
  const boards = useDashboards();
  const widgets = computed(() => boards.dashboards.value.filter(item => item.sourceSessionId === toValue(sessionId)));
  const content = ref(new Map<string, { html?: string; error?: string }>());
  watch(() => widgets.value.map(({ id, sourceSessionId, sourcePath, sourceVersion, htmlContent }) => ({ id, sourceSessionId, sourcePath, sourceVersion, htmlContent })), async (items, _, onCleanup) => {
    let cancelled = false;
    onCleanup(() => { cancelled = true; });
    content.value = new Map();
    await Promise.all(items.map(async item => {
      try {
        let html = item.htmlContent;
        if (item.sourceSessionId && item.sourcePath) {
          const file = await getClientApi().readFile(item.sourceSessionId, { path: item.sourcePath, length: 10_485_760 });
          if (file.isBinary || file.truncated || file.encoding !== 'utf-8') throw new Error('小组件文件无法完整读取');
          html = file.content;
        }
        if (!html?.trim()) throw new Error('小组件暂无内容');
        if (!cancelled) content.value.set(item.id, { html });
      } catch (cause) {
        if (!cancelled) content.value.set(item.id, { error: cause instanceof Error ? cause.message : String(cause) });
      }
    }));
  }, { immediate: true });
  return { widgets, content };
}
