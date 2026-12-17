import { computed, ref, toValue, watch, type MaybeRefOrGetter } from 'vue';
import { getClientApi } from '@moonshot-ai/app-client/client';
import type { AppAutomation } from '@moonshot-ai/app-core/api';
import { useWorkAssets } from './useWorkAssets';
import { useDashboards } from './useDashboards';

export function useAutomationWidget(task: MaybeRefOrGetter<AppAutomation>) {
  const html = ref('');
  const error = ref('');
  const widgetId = ref<string>();
  const boards = useDashboards();
  const work = useWorkAssets();
  const assetWidgetId = computed(() => work.assets.value.bindings.find(item => item.automation_id === toValue(task).id)?.widget_id);
  const current = computed(() => toValue(task));
  let boundTaskId: string | undefined;
  watch([
    () => current.value.id, () => current.value.kind, () => current.value.widget_path,
    () => current.value.runs[0]?.id, () => current.value.runs[0]?.status,
    () => current.value.board_name, assetWidgetId, work.loaded, work.error,
  ], async (_, __, onCleanup) => {
    let disposed = false;
    onCleanup(() => { disposed = true; });
    const value = toValue(task);
    html.value = ''; error.value = ''; widgetId.value = undefined;
    if (value.kind !== 'widget') return;
    if (assetWidgetId.value) {
      boundTaskId = value.id;
      return;
    }
    if (boundTaskId === value.id) {
      error.value = '小组件已删除或已解除关联。';
      return;
    }
    if (!work.loaded.value) {
      if (work.error.value) error.value = `无法读取小组件：${work.error.value}`;
      return;
    }
    if (!value.widget_path) {
      error.value = '尚未生成小组件，任务首次运行完成后会显示在这里。';
      return;
    }
    if (work.assets.value.widgets.some(item => value.widget_path === `${item.workspace_root}/index.html`)) {
      error.value = '小组件已生成，但还没有和此任务关联。请点击「对话编辑」让云研完成关联。';
      return;
    }
    try {
      const file = await getClientApi().readFile(value.runs.find(run => run.status === 'completed' && run.session_id)?.session_id ?? value.source_session_id, { path: value.widget_path, length: 10_485_760 });
      if (file.isBinary || file.truncated || file.encoding !== 'utf-8' || !/<html[\s>]/i.test(file.content)) throw new Error('小组件 HTML 尚未就绪');
      if (disposed) return;
      html.value = file.content;
      const title = new DOMParser().parseFromString(file.content, 'text/html').title.trim() || value.title;
      const boardName = value.board_name?.trim();
      let item = boards.automationDashboard(value);
      if (!item && boardName) {
        item = boards.addDashboard({ title, sourcePath: value.widget_path, sourceSessionId: value.source_session_id, sourceVersion: file.etag, boardName, tags: ['定时任务'], select: false });
      }
      if (!item) {
        error.value = '任务未指定目标看板，请通过对话编辑任务并指定看板。';
        return;
      }
      if (boardName && item.automationBoards?.[value.id] !== boardName) {
        item.automationBoards = { ...item.automationBoards, [value.id]: boardName };
      }
      item.sourceVersion = file.etag;
      widgetId.value = item.id;
    } catch (cause) {
      if (!disposed) error.value = cause instanceof Error ? cause.message : String(cause);
    }
  }, { immediate: true });
  return { html, error, widgetId, assetWidgetId };
}
