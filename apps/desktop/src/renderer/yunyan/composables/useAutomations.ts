import { onScopeDispose, ref } from 'vue';
import { getClientApi } from '@moonshot-ai/app-client/client';
import type { AppAutomation } from '@moonshot-ai/app-core/api';

const tasks = ref<AppAutomation[]>([]);
const error = ref('');
const actionError = ref('');
const loading = ref(false);
const supported = ref<boolean>();
const schedulerEnabled = ref(true);
const pending = ref(new Set<string>());
const draftRequest = ref<{ prompt: string; sequence: number }>();
let subscribers = 0;
let timer: ReturnType<typeof setInterval> | undefined;
let generation = 0;
let controller: AbortController | undefined;

async function refresh(): Promise<void> {
  if (loading.value) return;
  const current = generation;
  controller = new AbortController();
  loading.value = true;
  try {
    const api = getClientApi();
    if (supported.value === undefined) {
      const meta = await api.getMeta();
      if (current !== generation) return;
      supported.value = meta.capabilities.work_automations === true;
    }
    if (!supported.value) return;
    const result = await api.listAutomations({ signal: controller.signal, background: true });
    if (current !== generation) return;
    tasks.value = result.tasks;
    schedulerEnabled.value = result.scheduler_enabled;
    error.value = result.error ?? '';
  } catch (cause) {
    if (current === generation) error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    if (current === generation) loading.value = false;
  }
}

const actionLabels = { run: '运行', cancel: '取消运行', delete: '删除', update: '开启或暂停' } as const;

async function act(task: AppAutomation, action: 'run' | 'cancel' | 'delete' | 'update', enabled?: boolean): Promise<void> {
  if (pending.value.has(task.id)) return;
  controller?.abort();
  generation += 1;
  loading.value = false;
  pending.value.add(task.id);
  actionError.value = '';
  try {
    const result = await getClientApi().actOnAutomation(task.id, action, enabled === undefined ? undefined : { enabled });
    if (action === 'delete') tasks.value = tasks.value.filter(item => item.id !== task.id);
    else if (result.task) tasks.value = tasks.value.map(item => item.id === task.id ? result.task! : item);
    await refresh();
  } catch (cause) {
    actionError.value = `「${task.title}」${actionLabels[action]}失败：${cause instanceof Error ? cause.message : String(cause)}`;
  } finally {
    pending.value.delete(task.id);
  }
}

export function requestAutomationDraft(prompt: string): void {
  draftRequest.value = { prompt, sequence: (draftRequest.value?.sequence ?? 0) + 1 };
}

export function useAutomations() {
  subscribers += 1;
  if (subscribers === 1) {
    void refresh();
    timer = setInterval(() => { void refresh(); }, 3000);
  }
  onScopeDispose(() => {
    subscribers -= 1;
    if (subscribers) return;
    if (timer) clearInterval(timer);
    controller?.abort();
    generation += 1;
    loading.value = false;
    supported.value = undefined;
    tasks.value = [];
    error.value = '';
    actionError.value = '';
  });
  return { tasks, error, actionError, loading, supported, schedulerEnabled, pending, refresh, act, draftRequest };
}

export function automationEditPrompt(task: AppAutomation): string {
  return `请修改定时任务「${task.title}」（任务编号 ${task.id}）。当前说明：${task.description}。请先读取这个任务和它关联的小组件，再按我接下来的要求修改。`;
}

export function automationCreatePrompt(kind: AppAutomation['kind'], boardName?: string, widgetPath?: string): string {
  const target = kind === 'widget' ? `「小组件类」的定时任务，放到「${boardName ?? '看板名称'}」内` : '「对话类」的定时任务';
  return `帮我做一个${target}，具体要求是：\n\n请先和我确认执行内容和频率，再创建可以长期按计划运行的定时任务。${widgetPath ? `任务关联现有小组件文件 ${widgetPath}，不要重复创建小组件。` : ''}`;
}
