import { computed, effectScope, ref, watch, type ComputedRef, type Ref } from 'vue';

export type YunyanNavTab = 'work' | 'chat' | 'dashboard' | 'tasks';

interface WorkMode {
  navTab: Ref<YunyanNavTab>;
  engineeringMode: Ref<boolean>;
  isOfficeMode: ComputedRef<boolean>;
  setNavTab: (tab: YunyanNavTab) => void;
  setEngineeringMode: (enabled: boolean) => void;
  toggleEngineeringMode: () => void;
}

const STORAGE_KEY = 'yunyan.work-mode';
let singleton: WorkMode | undefined;
let scope: ReturnType<typeof effectScope> | undefined;

function loadWorkMode(): { navTab: YunyanNavTab; engineeringMode: boolean } {
  const defaults = { navTab: 'work' as const, engineeringMode: false };
  try {
    const stored: unknown = JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return defaults;
    const navTab = 'navTab' in stored ? stored.navTab : undefined;
    return {
      navTab: navTab === 'work' || navTab === 'chat' || navTab === 'dashboard' || navTab === 'tasks'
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
  const engineeringMode = ref(stored.engineeringMode);
  const isOfficeMode = computed(() => !engineeringMode.value);

  scope = effectScope(true);
  scope.run(() => {
    watch([navTab, engineeringMode], ([tab, enabled]) => {
      try {
        globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify({
          navTab: tab,
          engineeringMode: enabled,
        }));
      } catch {
        return;
      }
    }, { flush: 'sync' });
  });

  singleton = {
    navTab,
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
