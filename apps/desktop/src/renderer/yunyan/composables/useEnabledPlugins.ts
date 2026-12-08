import { computed, effectScope, ref, watch, type ComputedRef, type Ref } from 'vue';
import { logWarn } from '@moonshot-ai/app-core/lib';

export interface HubPluginItem {
  id: string;
  name: string;
  display_name?: string;
  icon_url?: string;
  description?: string;
  categories?: string[];
  keywords?: string[];
  version?: string;
  scope?: string;
  status?: string;
}

export interface HubSkillItem {
  id: string;
  name: string;
  display_name?: string;
  icon_url?: string;
  description?: string;
  categories?: string[];
  latest_version?: string;
  scope?: string;
  status?: string;
}

interface EnabledPlugins {
  enabledPluginNames: Ref<string[]>;
  isPluginEnabled: (name: string) => boolean;
  togglePlugin: (name: string) => void;
  setPluginEnabled: (name: string, enabled: boolean) => void;
  enabledCount: ComputedRef<number>;
}

const STORAGE_KEY = 'yunyan.enabled-plugins.v1';
const DEFAULT_PLUGIN_NAMES = [
  'wind-allskill',
  'ifind',
  'gildata-aifinmarket',
  'dongcai-mx-data',
  'tianyancha',
  'caixin-data-agent',
  'comein-agent',
  'kimi-word',
  'kimi-excel',
  'kimi-pdf',
];

let singleton: EnabledPlugins | undefined;
let scope: ReturnType<typeof effectScope> | undefined;

function loadEnabledPluginNames(): string[] {
  const saved = globalThis.localStorage.getItem(STORAGE_KEY);
  if (saved === null) return [...DEFAULT_PLUGIN_NAMES];
  try {
    const parsed: unknown = JSON.parse(saved);
    if (!Array.isArray(parsed) || !parsed.every((name: unknown) => typeof name === 'string' && name.trim().length > 0)) {
      throw new Error('启用插件列表必须是非空名称的数组');
    }
    return [...new Set(parsed as string[])];
  } catch (error) {
    logWarn('无法读取已保存的插件列表，已恢复默认启用项', error);
    return [...DEFAULT_PLUGIN_NAMES];
  }
}

export function useEnabledPlugins(): EnabledPlugins {
  if (singleton) return singleton;

  const enabledPluginNames = ref(loadEnabledPluginNames());
  const enabledCount = computed(() => enabledPluginNames.value.length);
  const isPluginEnabled = (name: string): boolean => enabledPluginNames.value.includes(name);

  function setPluginEnabled(name: string, enabled: boolean): void {
    if (!name.trim()) throw new Error('插件名称不能为空');
    if (isPluginEnabled(name) === enabled) return;
    enabledPluginNames.value = enabled
      ? [...enabledPluginNames.value, name]
      : enabledPluginNames.value.filter((item) => item !== name);
  }

  scope = effectScope(true);
  scope.run(() => {
    watch(enabledPluginNames, (names) => {
      globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(names));
    }, { deep: true, flush: 'sync' });
  });

  singleton = {
    enabledPluginNames,
    enabledCount,
    isPluginEnabled,
    setPluginEnabled,
    togglePlugin(name) {
      setPluginEnabled(name, !isPluginEnabled(name));
    },
  };
  return singleton;
}

export function resetEnabledPluginsForTest(): void {
  scope?.stop();
  scope = undefined;
  singleton = undefined;
}
