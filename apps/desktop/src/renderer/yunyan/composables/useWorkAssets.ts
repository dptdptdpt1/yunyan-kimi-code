import { onScopeDispose, ref, watch, type Ref } from 'vue';
import { widgetStateBridge } from './useWidgetPin';
import { getClientApi } from '@moonshot-ai/app-client/client';
import type { AppWorkAssets } from '@moonshot-ai/app-core/api';

const assets = ref<AppWorkAssets>({ widgets: [], canvases: [], bindings: [], sessions: [] });
const error = ref('');
const loaded = ref(false);
let generation = 0;
let mutations = 0;
let queue: Promise<unknown> = Promise.resolve();
let controller: AbortController | undefined;
let refreshTask: Promise<void> | undefined;

async function refresh(fresh = false): Promise<void> {
  if (refreshTask) {
    if (!fresh) return refreshTask;
    await refreshTask;
  }
  if (mutations) return;
  if (refreshTask) return refreshTask;
  const task = loadAssets();
  refreshTask = task;
  try { await task; } finally { if (refreshTask === task) refreshTask = undefined; }
}

async function loadAssets(): Promise<void> {
  if (controller) return;
  const current = ++generation;
  controller = new AbortController();
  try {
    const result = await getClientApi().listWorkAssets({ signal: controller.signal, background: true });
    if (generation !== current) return;
    assets.value = result;
    loaded.value = true;
    error.value = '';
  } catch (cause) {
    if (generation === current) error.value = cause instanceof Error ? cause.message : String(cause);
  } finally { if (generation === current) controller = undefined; }
}

function act(action: Record<string, unknown>): Promise<unknown> {
  const work = queue.then(async () => {
    mutations += 1;
    generation += 1;
    controller?.abort();
    controller = undefined;
    try {
      const result = await getClientApi().actOnWorkAsset(action);
      widgetStateBridge()?.notifyWorkAssetsChanged();
      return result.result;
    } finally {
      mutations -= 1;
      await refresh(true);
    }
  });
  queue = work.then(() => undefined, () => undefined);
  return work;
}

export function useWorkAssets(initialized?: Ref<boolean>) {
  if (initialized) {
    const stopUpdates = widgetStateBridge()?.onWorkAssetsChanged(() => { if (initialized.value) void refresh(true); });
    const stop = watch(initialized, ready => { if (ready) void refresh(); }, { immediate: true });
    const timer = setInterval(() => { if (initialized.value && !mutations) void refresh(); }, 1500);
    onScopeDispose(() => { stop(); stopUpdates?.(); clearInterval(timer); generation += 1; controller?.abort(); controller = undefined; });
  }
  return { assets, error, loaded, refresh, act };
}
