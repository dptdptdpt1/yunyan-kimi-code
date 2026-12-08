import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';
import { resetWorkModeForTest, useWorkMode } from './useWorkMode';

const STORAGE_KEY = 'yunyan.work-mode';
const values = new Map<string, string>();
const storage = {
  getItem: vi.fn((key: string) => values.get(key) ?? null),
  setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
};

beforeEach(() => {
  resetWorkModeForTest();
  values.clear();
  vi.clearAllMocks();
  vi.stubGlobal('localStorage', storage);
});

afterEach(() => {
  resetWorkModeForTest();
  vi.unstubAllGlobals();
});

describe('useWorkMode', () => {
  it('opens cloud catalog resources without persisting or leaking a detail into later navigation', () => {
    const mode = useWorkMode();
    mode.openCatalogResource({ kind: 'plugins', id: 'plugin-id' });
    expect(mode.appMode.value).toBe('chat');
    expect(mode.navTab.value).toBe('plugins');
    expect(mode.catalogResource.value).toEqual({ kind: 'plugins', id: 'plugin-id' });
    expect(values.get(STORAGE_KEY)).not.toContain('plugin-id');
    mode.setNavTab('experts');
    expect(mode.catalogResource.value).toBeUndefined();
    mode.openCatalogResource({ kind: 'skills', id: 'skill-id' });
    mode.setAppMode('work');
    expect(mode.catalogResource.value).toBeUndefined();
    expect(mode.navTab.value).toBe('work');
  });

  it('defaults to the work tab in office mode', () => {
    const mode = useWorkMode();
    expect(mode.navTab.value).toBe('work');
    expect(mode.appMode.value).toBe('work');
    expect(mode.engineeringMode.value).toBe(false);
    expect(mode.isOfficeMode.value).toBe(true);
  });

  it('shares reactive state between consumers and switches every tab', () => {
    const first = useWorkMode();
    const second = useWorkMode();
    expect(second).toBe(first);
    for (const [tab, appMode] of [
      ['chat', 'chat'], ['dashboard', 'work'], ['plugins', 'work'],
      ['skills', 'chat'], ['experts', 'chat'], ['tasks', 'chat'], ['work', 'work'],
    ] as const) {
      first.setNavTab(tab);
      expect(second.navTab.value).toBe(tab);
      expect(second.appMode.value).toBe(appMode);
    }
  });

  it.each(['work', 'chat', 'dashboard', 'experts', 'plugins', 'skills', 'tasks'] as const)(
    'restores the %s tab and derives its app mode', (tab) => {
      useWorkMode().setNavTab(tab);
      resetWorkModeForTest();
      const restored = useWorkMode();
      expect(restored.navTab.value).toBe(tab);
      expect(restored.appMode.value).toBe(tab === 'chat' || tab === 'skills' || tab === 'experts' ? 'chat' : 'work');
    },
  );

  it.each(['work', 'chat', 'dashboard', 'experts', 'plugins', 'skills', 'tasks'] as const)(
    'switches from %s through Chat and Work without changing engineering mode', (tab) => {
      const first = useWorkMode();
      const second = useWorkMode();
      first.setNavTab(tab);
      first.setEngineeringMode(true);
      first.setAppMode('chat');
      expect(second.navTab.value).toBe('chat');
      expect(second.appMode.value).toBe('chat');
      first.setAppMode('work');
      expect(second.navTab.value).toBe('work');
      expect(second.appMode.value).toBe('work');
      expect(second.engineeringMode.value).toBe(true);
      resetWorkModeForTest();
      expect(useWorkMode().navTab.value).toBe('work');
    },
  );

  it.each(['experts', 'plugins', 'skills', 'tasks'] as const)('keeps cloud mode on %s, including after reload', (tab) => {
    const mode = useWorkMode();
    mode.setAppMode('chat');
    mode.setNavTab(tab);
    expect(mode.navTab.value).toBe(tab);
    expect(mode.appMode.value).toBe('chat');
    expect(JSON.parse(values.get(STORAGE_KEY)!)).toEqual({
      navTab: tab, appMode: 'chat', engineeringMode: false,
    });
    resetWorkModeForTest();
    const restored = useWorkMode();
    expect(restored.navTab.value).toBe(tab);
    expect(restored.appMode.value).toBe('chat');
    restored.setAppMode('work');
    expect(restored.navTab.value).toBe('work');
  });

  it.each(['work', 'dashboard'] as const)('switches Chat to Work when opening %s', (tab) => {
    const mode = useWorkMode();
    mode.setAppMode('chat');
    mode.setNavTab(tab);
    expect(mode.navTab.value).toBe(tab);
    expect(mode.appMode.value).toBe('work');
  });

  it.each(['work', 'chat', undefined] as const)('restores skills in Chat with stored app mode %s', (appMode) => {
    values.set(STORAGE_KEY, JSON.stringify({ navTab: 'skills', appMode, engineeringMode: true }));
    const mode = useWorkMode();
    expect(mode.navTab.value).toBe('skills');
    expect(mode.appMode.value).toBe('chat');
    expect(mode.engineeringMode.value).toBe(true);
  });

  it('restores experts in Chat even with a stale Work mode', () => {
    values.set(STORAGE_KEY, JSON.stringify({ navTab: 'experts', appMode: 'work', engineeringMode: false }));
    expect(useWorkMode().navTab.value).toBe('experts');
    expect(useWorkMode().appMode.value).toBe('chat');
  });

  it('restores cloud task management in Chat', () => {
    values.set(STORAGE_KEY, JSON.stringify({ navTab: 'tasks', appMode: 'chat', engineeringMode: false }));
    const mode = useWorkMode();
    expect(mode.appMode.value).toBe('chat');
    expect(mode.navTab.value).toBe('tasks');
    mode.setAppMode('chat');
    expect(mode.navTab.value).toBe('chat');
    resetWorkModeForTest();
    expect(useWorkMode().appMode.value).toBe('chat');
    expect(useWorkMode().navTab.value).toBe('chat');
  });

  it('persists app mode independently and resets the destination even when the mode is unchanged', () => {
    const mode = useWorkMode();
    mode.appMode.value = 'chat';
    expect(mode.navTab.value).toBe('work');
    resetWorkModeForTest();
    const restored = useWorkMode();
    expect(restored.appMode.value).toBe('chat');
    expect(restored.navTab.value).toBe('work');
    restored.setAppMode('chat');
    expect(restored.navTab.value).toBe('chat');
    restored.setNavTab('tasks');
    restored.setAppMode('chat');
    expect(restored.navTab.value).toBe('chat');
  });

  it('sets and toggles engineering mode while updating office mode', () => {
    const mode = useWorkMode();
    mode.setEngineeringMode(true);
    expect(mode.engineeringMode.value).toBe(true);
    expect(mode.isOfficeMode.value).toBe(false);
    mode.toggleEngineeringMode();
    expect(mode.engineeringMode.value).toBe(false);
    expect(mode.isOfficeMode.value).toBe(true);
    mode.toggleEngineeringMode();
    expect(mode.engineeringMode.value).toBe(true);
    mode.setEngineeringMode(false);
    expect(mode.isOfficeMode.value).toBe(true);
  });

  it('persists changes and restores both values after resetting the singleton', () => {
    const mode = useWorkMode();
    mode.setNavTab('dashboard');
    mode.setEngineeringMode(true);
    expect(JSON.parse(values.get(STORAGE_KEY) ?? 'null')).toEqual({
      navTab: 'dashboard', appMode: 'work', engineeringMode: true,
    });
    resetWorkModeForTest();
    const restored = useWorkMode();
    expect(restored.navTab.value).toBe('dashboard');
    expect(restored.engineeringMode.value).toBe(true);
    expect(restored.isOfficeMode.value).toBe(false);
    restored.setEngineeringMode(false);
    resetWorkModeForTest();
    expect(useWorkMode().engineeringMode.value).toBe(false);
  });

  it('persists direct ref updates after the first consumer scope is disposed', () => {
    const consumer = effectScope();
    consumer.run(() => useWorkMode());
    consumer.stop();
    const mode = useWorkMode();
    mode.navTab.value = 'plugins';
    mode.appMode.value = 'chat';
    mode.engineeringMode.value = true;
    resetWorkModeForTest();
    expect(useWorkMode().navTab.value).toBe('plugins');
    expect(useWorkMode().appMode.value).toBe('chat');
    expect(useWorkMode().engineeringMode.value).toBe(true);
  });

  it.each(['invalid json', 'null', '[]', '42', '"chat"', '{}',
    '{"navTab":"unknown","engineeringMode":"true"}',
    '{"navTab":false,"engineeringMode":1}',
  ])('uses safe defaults for invalid stored state: %s', (stored) => {
    values.set(STORAGE_KEY, stored);
    const mode = useWorkMode();
    expect(mode.navTab.value).toBe('work');
    expect(mode.engineeringMode.value).toBe(false);
    expect(mode.isOfficeMode.value).toBe(true);
  });

  it('validates stored fields independently', () => {
    values.set(STORAGE_KEY, '{"navTab":"chat","engineeringMode":"false"}');
    expect(useWorkMode().navTab.value).toBe('chat');
    expect(useWorkMode().engineeringMode.value).toBe(false);
    resetWorkModeForTest();
    values.set(STORAGE_KEY, '{"navTab":"unknown","engineeringMode":true}');
    expect(useWorkMode().navTab.value).toBe('work');
    expect(useWorkMode().engineeringMode.value).toBe(true);
  });

  it('works in memory when localStorage is unavailable', () => {
    vi.stubGlobal('localStorage', undefined);
    const mode = useWorkMode();
    expect(mode.navTab.value).toBe('work');
    expect(mode.isOfficeMode.value).toBe(true);
    mode.setNavTab('chat');
    mode.toggleEngineeringMode();
    expect(mode.navTab.value).toBe('chat');
    expect(mode.engineeringMode.value).toBe(true);
  });

  it('works in memory when storage reads and writes throw', () => {
    vi.stubGlobal('localStorage', {
      getItem() { throw new Error('Storage access denied'); },
      setItem() { throw new Error('Storage quota exceeded'); },
    });
    const mode = useWorkMode();
    expect(mode.isOfficeMode.value).toBe(true);
    mode.setNavTab('tasks');
    mode.setEngineeringMode(true);
    expect(mode.navTab.value).toBe('tasks');
    expect(mode.isOfficeMode.value).toBe(false);
  });

  it('disposes old persistence watchers when resetting for tests', () => {
    const old = useWorkMode();
    resetWorkModeForTest();
    old.setNavTab('chat');
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(useWorkMode().navTab.value).toBe('work');
  });
});
