import { effectScope, nextTick, ref, type EffectScope } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useScheduledTasks } from './useScheduledTasks';

const api = vi.hoisted(() => ({ getMeta: vi.fn(), listCronTasks: vi.fn(), deleteCronTask: vi.fn() }));
vi.mock('@moonshot-ai/app-client/client', () => ({ getClientApi: () => api }));
let scope: EffectScope;
const task = { id: 'job-1', cron: '0 9 * * *', prompt: '研究任务', recurring: true, createdAt: '2026-01-01T00:00:00.000Z', lastFiredAt: null, nextFireAt: null, stale: false };
const listing = { schedulerEnabled: true, timezone: 'Asia/Shanghai', tasks: [task] };

beforeEach(() => {
  vi.resetAllMocks();
  api.getMeta.mockResolvedValue({ capabilities: { cron_tasks: true } });
  api.listCronTasks.mockResolvedValue(listing);
  api.deleteCronTask.mockResolvedValue({ deleted: true });
  scope = effectScope();
});
afterEach(() => scope.stop());

it('loads real session schedules and removes a cancelled task only after success', async () => {
  const session = ref<string>();
  const state = scope.run(() => useScheduledTasks(session, true))!;
  session.value = 'session-1';
  await nextTick();
  await vi.waitFor(() => expect(state.result.value?.tasks).toEqual([task]));
  api.deleteCronTask.mockRejectedValueOnce(new Error('写盘失败'));
  await state.cancel(task.id);
  expect(state.error.value).toBe('写盘失败');
  expect(state.result.value?.tasks).toEqual([task]);
  api.listCronTasks.mockResolvedValue({ ...listing, tasks: [] });
  await state.cancel(task.id);
  expect(api.deleteCronTask).toHaveBeenLastCalledWith('session-1', task.id);
  expect(state.result.value?.tasks).toEqual([]);
  expect(state.cancelling.value.size).toBe(0);
});

it('discards a previous session response and never fetches local tasks in cloud mode', async () => {
  let resolveOld!: (value: typeof listing) => void;
  api.listCronTasks.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }));
  const session = ref('session-1');
  const enabled = ref(true);
  const state = scope.run(() => useScheduledTasks(session, enabled))!;
  await vi.waitFor(() => expect(api.listCronTasks).toHaveBeenCalledTimes(1));
  session.value = 'session-2';
  api.listCronTasks.mockResolvedValue({ ...listing, tasks: [] });
  await nextTick();
  await vi.waitFor(() => expect(state.result.value?.tasks).toEqual([]));
  resolveOld(listing);
  await nextTick();
  expect(state.result.value?.tasks).toEqual([]);
  enabled.value = false;
  await nextTick();
  expect(state.result.value).toBeUndefined();
  expect(api.listCronTasks).toHaveBeenCalledTimes(2);
  await state.cancel(task.id);
  expect(api.deleteCronTask).not.toHaveBeenCalled();
});

it('reports unsupported servers without calling an unavailable endpoint', async () => {
  api.getMeta.mockResolvedValue({ capabilities: {} });
  const state = scope.run(() => useScheduledTasks('session-1', true))!;
  await vi.waitFor(() => expect(state.supported.value).toBe(false));
  expect(state.result.value).toBeUndefined();
  expect(api.listCronTasks).not.toHaveBeenCalled();
});
