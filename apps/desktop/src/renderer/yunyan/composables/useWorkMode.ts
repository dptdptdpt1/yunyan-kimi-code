import { computed, effectScope, ref, watch, type ComputedRef, type Ref } from 'vue';

export type YunyanNavTab = 'work' | 'chat' | 'dashboard' | 'plugins' | 'skills' | 'tasks';

interface WorkMode {
  navTab: Ref<YunyanNavTab>;
  appMode: ComputedRef<'work' | 'chat'>;
  setAppMode: (mode: 'work' | 'chat') => void;
  engineeringMode: Ref<boolean>;
  isOfficeMode: ComputedRef<boolean>;
  setNavTab: (tab: YunyanNavTab) => void;
  setEngineeringMode: (enabled: boolean) => void;
  toggleEngineeringMode: () => void;
}

const STORAGE_KEY = 'yunyan.work-mode';
let singleton: WorkMode | undefined;
let scope: ReturnType<typeof effectScope> | undefined;

function loadWorkMode(): { navTab: YunyanNavTab; appMode: 'work' | 'chat'; engineeringMode: boolean } {
  const defaults = { navTab: 'work' as const, appMode: 'work' as const, engineeringMode: false };
  try {
    const stored: unknown = JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return defaults;
    const navTab = 'navTab' in stored ? stored.navTab : undefined;
    return {
      appMode: navTab === 'chat' || ((navTab === 'plugins' || navTab === 'tasks') && 'appMode' in stored && stored.appMode === 'chat') ? 'chat' : 'work',
      navTab: navTab === 'work' || navTab === 'chat' || navTab === 'dashboard'
        || navTab === 'plugins' || navTab === 'skills' || navTab === 'tasks'
        ? navTab
        : 'work',
      engineeringMode: 'engineeringMode' in stored && stored.engineeringMode === true,
    };
  } catch {
    return defaults;
  }
}

export function useWorkMode(): WorkMode {
  if (singleton) return singleton;
  const stored = loadWorkMode();
  const navTab = ref<YunyanNavTab>(stored.navTab);
  const currentAppMode = ref(stored.appMode);
  const appMode = computed(() => currentAppMode.value);
  const engineeringMode = ref(stored.engineeringMode);
  const isOfficeMode = computed(() => !engineeringMode.value);

  scope = effectScope(true);
  scope.run(() => {
    watch(navTab, (tab) => {
      if (tab === 'chat' || tab === 'work') currentAppMode.value = tab;
      else if (tab === 'dashboard' || tab === 'skills') currentAppMode.value = 'work';
    }, { flush: 'sync' });
    watch([navTab, engineeringMode, appMode], ([tab, enabled, mode]) => {
      try {
        globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify({
          navTab: tab,
          appMode: mode,
          engineeringMode: enabled,
        }));
      } catch {
        return;
      }
    }, { flush: 'sync' });
  });

  singleton = {
    navTab,
    appMode,
    setAppMode(mode) {
      navTab.value = mode;
    },
    engineeringMode,
    isOfficeMode,
    setNavTab(tab) {
      navTab.value = tab;
    },
    setEngineeringMode(enabled) {
      engineeringMode.value = enabled;
    },
    toggleEngineeringMode() {
      engineeringMode.value = !engineeringMode.value;
    },
  };
  return singleton;
}

export function resetWorkModeForTest(): void {
  scope?.stop();
  scope = undefined;
  singleton = undefined;
}
