import { onScopeDispose, ref, toValue, watch, type MaybeRefOrGetter } from 'vue';
import type { AppCronTaskList } from '@moonshot-ai/app-core/api';
import { getClientApi } from '@moonshot-ai/app-client/client';

export function useScheduledTasks(sessionId: MaybeRefOrGetter<string | undefined>, enabled: MaybeRefOrGetter<boolean>) {
  const result = ref<AppCronTaskList>();
  const supported = ref<boolean>();
  const loading = ref(false);
  const error = ref('');
  const cancelling = ref(new Set<string>());
  let scopeGeneration = 0;
  let loadGeneration = 0;
  let controller: AbortController | undefined;

  async function refresh(): Promise<void> {
    controller?.abort();
    const generation = ++loadGeneration;
    const id = toValue(sessionId);
    if (!toValue(enabled) || !id) return;
    controller = new AbortController();
    const signal = controller.signal;
    loading.value = true;
    error.value = '';
    try {
      const api = getClientApi();
      const meta = await api.getMeta();
      if (generation !== loadGeneration) return;
      supported.value = meta.capabilities.cron_tasks === true;
      if (!supported.value) return;
      const tasks = await api.listCronTasks(id, { signal });
      if (generation === loadGeneration) result.value = tasks;
    } catch (cause) {
      if (generation === loadGeneration) error.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (generation === loadGeneration) loading.value = false;
    }
  }

  async function cancel(taskId: string): Promise<void> {
    const id = toValue(sessionId);
    if (!id || !toValue(enabled) || cancelling.value.has(taskId)) return;
    const generation = scopeGeneration;
    controller?.abort();
    loadGeneration += 1;
    loading.value = false;
    cancelling.value.add(taskId);
    error.value = '';
    try {
      await getClientApi().deleteCronTask(id, taskId);
      if (generation !== scopeGeneration) return;
      if (result.value) result.value.tasks = result.value.tasks.filter((task) => task.id !== taskId);
      await refresh();
    } catch (cause) {
      if (generation === scopeGeneration) error.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (generation === scopeGeneration) cancelling.value.delete(taskId);
    }
  }

  watch(() => [toValue(sessionId), toValue(enabled)], () => {
    scopeGeneration += 1;
    loadGeneration += 1;
    controller?.abort();
    result.value = undefined;
    supported.value = undefined;
    loading.value = false;
    error.value = '';
    cancelling.value.clear();
    void refresh();
  }, { immediate: true });
  onScopeDispose(() => {
    scopeGeneration += 1;
    loadGeneration += 1;
    controller?.abort();
  });
  return { result, supported, loading, error, cancelling, refresh, cancel };
}
