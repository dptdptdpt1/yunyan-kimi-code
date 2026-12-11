import { onScopeDispose, ref, watch } from 'vue';
import { createKhaClient, type KhaClientConfig, type KhaTrigger, type KhaTriggerInput, type KhaTriggerRun } from '../../api/khaClient';

export function useKhaTasks(config: () => KhaClientConfig, revision: () => number, includeArchived: () => boolean = () => false) {
  const tasks = ref<KhaTrigger[]>([]);
  const runs = ref<KhaTriggerRun[]>([]);
  const selectedId = ref('');
  const loading = ref(false);
  const loadingRuns = ref(false);
  const busy = ref(false);
  const error = ref('');
  const runsError = ref('');
  const actionError = ref('');
  const notice = ref('');
  let controller = new AbortController();
  let listVersion = 0;
  let runsVersion = 0;

  function client() {
    return createKhaClient({ ...config(), signal: controller.signal });
  }

  async function refresh() {
    if (busy.value) return;
    const signal = controller.signal;
    const version = ++listVersion;
    loading.value = true;
    error.value = '';
    try {
      const result = await client().listTriggers(includeArchived());
      if (!signal.aborted && version === listVersion) tasks.value = result;
    } catch (reason) {
      if (!signal.aborted && version === listVersion) error.value = String(reason instanceof Error ? reason.message : reason);
    } finally {
      if (!signal.aborted && version === listVersion) loading.value = false;
    }
  }

  async function inspect(id: string) {
    const signal = controller.signal;
    const version = ++runsVersion;
    selectedId.value = id;
    runs.value = [];
    runsError.value = '';
    if (!id) { loadingRuns.value = false; return; }
    loadingRuns.value = true;
    try {
      const result = await client().listTriggerRuns(id);
      if (!signal.aborted && version === runsVersion) runs.value = result;
    } catch (reason) {
      if (!signal.aborted && version === runsVersion) runsError.value = String(reason instanceof Error ? reason.message : reason);
    } finally {
      if (!signal.aborted && version === runsVersion) loadingRuns.value = false;
    }
  }

  async function mutate(operation: (api: ReturnType<typeof createKhaClient>) => Promise<void>): Promise<boolean> {
    if (busy.value || loading.value) return false;
    const signal = controller.signal;
    busy.value = true;
    actionError.value = '';
    notice.value = '';
    try {
      await operation(client());
      return !signal.aborted;
    } catch (reason) {
      if (!signal.aborted) actionError.value = String(reason instanceof Error ? reason.message : reason);
      return false;
    } finally {
      if (!signal.aborted) busy.value = false;
    }
  }

  async function save(input: KhaTriggerInput, id?: string): Promise<boolean> {
    const signal = controller.signal;
    return mutate(async (api) => {
      const task = await api.saveTrigger(input, id);
      if (signal.aborted) return;
      tasks.value = [task, ...tasks.value.filter((item) => item.id !== task.id)];
      notice.value = id ? '任务已保存' : '云端定时任务已创建';
    });
  }

  async function setState(task: KhaTrigger, action: 'pause' | 'unpause' | 'archive'): Promise<boolean> {
    const signal = controller.signal;
    const changed = await mutate(async (api) => {
      await api.setTriggerState(task.id, action);
      if (signal.aborted) return;
      tasks.value = tasks.value.map((item) => item.id === task.id ? {
        ...item, status: action === 'pause' ? 'paused' : action === 'unpause' ? 'active' : 'archived',
        upcoming_runs_at: undefined, paused_reason: undefined,
      } : item);
      notice.value = action === 'pause' ? '任务已暂停' : action === 'unpause' ? '任务已恢复' : '任务已归档';
    });
    if (changed && action === 'unpause') await refresh();
    return changed;
  }

  async function run(task: KhaTrigger): Promise<boolean> {
    const signal = controller.signal;
    return mutate(async (api) => {
      const result = await api.runTrigger(task.id);
      if (signal.aborted) return;
      await inspect(task.id);
      if (signal.aborted) return;
      if (!runs.value.some((item) => item.id === result.id)) runs.value.unshift(result);
      notice.value = result.status === 'failed' || result.status === 'skipped'
        ? `本次触发${result.status === 'failed' ? '失败' : '已跳过'}：${result.error?.message ?? result.status}`
        : '已触发云端会话，可在执行记录中查看结果';
    });
  }

  watch([revision, includeArchived], () => {
    controller.abort();
    controller = new AbortController();
    listVersion += 1;
    runsVersion += 1;
    tasks.value = [];
    runs.value = [];
    selectedId.value = '';
    busy.value = false;
    loadingRuns.value = false;
    error.value = '';
    runsError.value = '';
    actionError.value = '';
    notice.value = '';
    void refresh();
  }, { immediate: true, flush: 'sync' });
  onScopeDispose(() => controller.abort());
  return { tasks, runs, selectedId, loading, loadingRuns, busy, error, runsError, actionError, notice, refresh, inspect, save, setState, run };
}
