import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';
import { resetEnabledPluginsForTest, useEnabledPlugins } from './useEnabledPlugins';

const STORAGE_KEY = 'yunyan.enabled-plugins.v1';
const defaults = [
  'wind-allskill', 'ifind', 'gildata-aifinmarket', 'dongcai-mx-data', 'tianyancha',
  'caixin-data-agent', 'comein-agent', 'kimi-word', 'kimi-excel', 'kimi-pdf',
];
const values = new Map<string, string>();
const storage = {
  getItem: vi.fn((key: string) => values.get(key) ?? null),
  setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
};

beforeEach(() => {
  resetEnabledPluginsForTest();
  values.clear();
  vi.clearAllMocks();
  vi.stubGlobal('localStorage', storage);
});

afterEach(() => {
  resetEnabledPluginsForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useEnabledPlugins', () => {
  it('pre-enables the ten financial and office plugins on first use', () => {
    const plugins = useEnabledPlugins();
    expect(plugins.enabledPluginNames.value).toEqual(defaults);
    expect(plugins.enabledCount.value).toBe(10);
    for (const name of defaults) expect(plugins.isPluginEnabled(name)).toBe(true);
    expect(plugins.isPluginEnabled('example-plugin')).toBe(false);
  });

  it('shares reactive enabled state between consumers', () => {
    const first = useEnabledPlugins();
    const second = useEnabledPlugins();
    expect(second).toBe(first);
    first.setPluginEnabled('ifind', false);
    expect(second.isPluginEnabled('ifind')).toBe(false);
    expect(second.enabledCount.value).toBe(9);
  });

  it('toggles an enabled plugin off and back on', () => {
    const plugins = useEnabledPlugins();
    plugins.togglePlugin('wind-allskill');
    expect(plugins.isPluginEnabled('wind-allskill')).toBe(false);
    expect(plugins.enabledCount.value).toBe(9);
    plugins.togglePlugin('wind-allskill');
    expect(plugins.isPluginEnabled('wind-allskill')).toBe(true);
    expect(plugins.enabledCount.value).toBe(10);
  });

  it('enables a newly discovered plugin and removes it when toggled again', () => {
    const plugins = useEnabledPlugins();
    plugins.togglePlugin('example-plugin');
    expect(plugins.isPluginEnabled('example-plugin')).toBe(true);
    expect(plugins.enabledCount.value).toBe(11);
    plugins.togglePlugin('example-plugin');
    expect(plugins.enabledPluginNames.value).toEqual(defaults);
    expect(plugins.enabledCount.value).toBe(10);
  });

  it('sets plugin state idempotently without duplicates or unnecessary writes', () => {
    const plugins = useEnabledPlugins();
    plugins.setPluginEnabled('wind-allskill', true);
    plugins.setPluginEnabled('example-plugin', false);
    expect(storage.setItem).not.toHaveBeenCalled();
    plugins.setPluginEnabled('example-plugin', true);
    plugins.setPluginEnabled('example-plugin', true);
    expect(plugins.enabledPluginNames.value).toEqual([...defaults, 'example-plugin']);
    expect(plugins.enabledCount.value).toBe(11);
    plugins.setPluginEnabled('example-plugin', false);
    plugins.setPluginEnabled('example-plugin', false);
    expect(plugins.enabledPluginNames.value).toEqual(defaults);
    expect(storage.setItem).toHaveBeenCalledTimes(2);
  });

  it('persists changes immediately and restores them after a fresh initialization', () => {
    const plugins = useEnabledPlugins();
    plugins.setPluginEnabled('kimi-pdf', false);
    plugins.setPluginEnabled('example-plugin', true);
    const expected = [...defaults.filter((name) => name !== 'kimi-pdf'), 'example-plugin'];
    expect(storage.setItem).toHaveBeenLastCalledWith(STORAGE_KEY, JSON.stringify(expected));
    resetEnabledPluginsForTest();
    const restored = useEnabledPlugins();
    expect(restored.enabledPluginNames.value).toEqual(expected);
    expect(restored.isPluginEnabled('kimi-pdf')).toBe(false);
    expect(restored.isPluginEnabled('example-plugin')).toBe(true);
    expect(restored.enabledCount.value).toBe(10);
  });

  it('preserves an intentionally empty list across reloads', () => {
    const plugins = useEnabledPlugins();
    for (const name of defaults) plugins.setPluginEnabled(name, false);
    expect(plugins.enabledCount.value).toBe(0);
    expect(values.get(STORAGE_KEY)).toBe('[]');
    resetEnabledPluginsForTest();
    expect(useEnabledPlugins().enabledPluginNames.value).toEqual([]);
    expect(useEnabledPlugins().isPluginEnabled('wind-allskill')).toBe(false);
  });

  it('restores only saved names and counts duplicate entries once', () => {
    values.set(STORAGE_KEY, '["example-plugin","ifind","ifind"]');
    const plugins = useEnabledPlugins();
    expect(plugins.enabledPluginNames.value).toEqual(['example-plugin', 'ifind']);
    expect(plugins.enabledCount.value).toBe(2);
    expect(plugins.isPluginEnabled('wind-allskill')).toBe(false);
  });

  it.each(['invalid json', 'null', '{}', '42', '"ifind"', '["ifind",1]', '[null]', '[""]', '[" "]'])('reports invalid stored data and restores defaults: %s', (saved) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    values.set(STORAGE_KEY, saved);
    const plugins = useEnabledPlugins();
    expect(plugins.enabledPluginNames.value).toEqual(defaults);
    expect(plugins.enabledCount.value).toBe(10);
    expect(warn).toHaveBeenCalledWith('无法读取已保存的插件列表，已恢复默认启用项', expect.any(Error));
    plugins.setPluginEnabled('ifind', false);
    resetEnabledPluginsForTest();
    expect(useEnabledPlugins().isPluginEnabled('ifind')).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('persists direct ref edits after the first consumer has unmounted', () => {
    const consumer = effectScope();
    consumer.run(() => useEnabledPlugins());
    consumer.stop();
    const plugins = useEnabledPlugins();
    plugins.enabledPluginNames.value = ['ifind'];
    plugins.enabledPluginNames.value.push('kimi-excel');
    expect(plugins.enabledCount.value).toBe(2);
    resetEnabledPluginsForTest();
    expect(useEnabledPlugins().enabledPluginNames.value).toEqual(['ifind', 'kimi-excel']);
  });

  it('stops old persistence watchers when reset', () => {
    const old = useEnabledPlugins();
    resetEnabledPluginsForTest();
    old.togglePlugin('ifind');
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(useEnabledPlugins().enabledPluginNames.value).toEqual(defaults);
  });

  it('rejects blank plugin names without changing saved preferences', () => {
    const plugins = useEnabledPlugins();
    expect(() => plugins.setPluginEnabled('', true)).toThrow('插件名称不能为空');
    expect(() => plugins.togglePlugin(' ')).toThrow('插件名称不能为空');
    expect(plugins.enabledPluginNames.value).toEqual(defaults);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('surfaces storage read failures instead of silently discarding preferences', () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('Storage access denied'); } });
    expect(() => useEnabledPlugins()).toThrow('Storage access denied');
  });
});
