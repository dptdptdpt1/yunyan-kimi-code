import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDashboardsForTest, useDashboards } from './useDashboards';

const entries = new Map<string, string>();
const storage: Storage = {
  get length() { return entries.size; },
  clear: () => entries.clear(),
  getItem: (key) => entries.get(key) ?? null,
  key: (index) => [...entries.keys()][index] ?? null,
  removeItem: (key) => { entries.delete(key); },
  setItem: (key, value) => { entries.set(key, value); },
};

beforeEach(() => {
  resetDashboardsForTest();
  storage.clear();
  vi.stubGlobal('localStorage', storage);
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
});

afterEach(() => {
  resetDashboardsForTest();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useDashboards', () => {
  it('seeds one offline demo and shares reactive state between consumers', () => {
    const first = useDashboards();
    const second = useDashboards();
    expect(first.dashboards).toBe(second.dashboards);
    expect(first.activeDashboardId).toBe(second.activeDashboardId);
    expect(first.dashboards.value).toHaveLength(1);
    expect(storage.length).toBe(1);
    expect(first.activeDashboard.value).toMatchObject({
      id: 'demo-q3-earnings',
      title: '示例：头部券商/科技龙头季度业绩跟踪看板',
      refreshSeconds: 0,
    });
    const content = first.activeDashboard.value?.htmlContent;
    expect(content).toContain('<table>');
    expect(content).toContain('PE / TTM');
    expect(content).toContain('演示数据');
    expect(content).not.toMatch(/<script|<link|https?:/i);
  });

  it('adds a dashboard, copies tags and selects the pinned source on duplicate adds', () => {
    const state = useDashboards();
    const tags = ['财报'];
    const item = state.addDashboard({ title: '季度跟踪', sourcePath: '/research/q3.html', htmlContent: '<h1>季度</h1>', tags });
    tags.push('不应共享');
    expect(state.activeDashboard.value).toBe(item);
    expect(item.tags).toEqual(['财报']);
    expect(item.pinnedAt).toBe('2026-01-01T00:00:00.000Z');
    state.selectDashboard('demo-q3-earnings');
    const duplicate = state.addDashboard({ title: '另一个标题', sourcePath: ' /research/q3.html ' });
    expect(duplicate).toBe(item);
    expect(duplicate.title).toBe('季度跟踪');
    expect(state.activeDashboardId.value).toBe(item.id);
    expect(state.dashboards.value).toHaveLength(2);
  });

  it('keeps source-free dashboards distinct and rejects an empty title', () => {
    const state = useDashboards();
    const first = state.addDashboard({ title: '研究' });
    const second = state.addDashboard({ title: '研究' });
    expect(first.id).not.toBe(second.id);
    expect(() => state.addDashboard({ title: ' ' })).toThrow('看板标题不能为空');
    expect(state.dashboards.value).toHaveLength(3);
  });

  it('removes active and inactive dashboards and leaves an empty collection empty after reload', () => {
    const state = useDashboards();
    const first = state.addDashboard({ title: '研究 A' });
    const second = state.addDashboard({ title: '研究 B' });
    state.removeDashboard(first.id);
    expect(state.activeDashboardId.value).toBe(second.id);
    state.removeDashboard(second.id);
    expect(state.activeDashboardId.value).toBe('demo-q3-earnings');
    state.removeDashboard('demo-q3-earnings');
    expect(state.activeDashboard.value).toBeNull();
    resetDashboardsForTest();
    expect(useDashboards().dashboards.value).toEqual([]);
    expect(useDashboards().activeDashboardId.value).toBeNull();
  });

  it('updates all supported refresh intervals and records refresh time separately from pin time', () => {
    const state = useDashboards();
    for (const seconds of [60, 300, 900, 0] as const) {
      state.setRefreshInterval('demo-q3-earnings', seconds);
      expect(state.activeDashboard.value?.refreshSeconds).toBe(seconds);
    }
    vi.setSystemTime(new Date('2026-01-01T00:05:00.000Z'));
    state.touchRefresh('demo-q3-earnings');
    expect(state.activeDashboard.value?.lastRefreshedAt).toBe('2026-01-01T00:05:00.000Z');
    expect(state.activeDashboard.value?.pinnedAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('persists content, metadata, interval and selection across a store reset', () => {
    const state = useDashboards();
    const item = state.addDashboard({ title: '持久化研究', subtitle: '季度更新', sourcePath: '/research/report.html', htmlContent: '<p>财报</p>', tags: ['科技'] });
    state.setRefreshInterval(item.id, 300);
    vi.setSystemTime(new Date('2026-01-02T00:00:00.000Z'));
    state.touchRefresh(item.id);
    state.selectDashboard('demo-q3-earnings');
    const expected = JSON.parse(JSON.stringify(state.dashboards.value)) as unknown;
    expect(storage.length).toBe(1);
    resetDashboardsForTest();
    const restored = useDashboards();
    expect(restored.dashboards.value).toEqual(expected);
    expect(restored.activeDashboardId.value).toBe('demo-q3-earnings');
    restored.selectDashboard(item.id);
    expect(restored.activeDashboard.value?.htmlContent).toBe('<p>财报</p>');
  });

  it('ignores operations on missing IDs without disrupting the active dashboard', () => {
    const state = useDashboards();
    const before = JSON.stringify(state.dashboards.value);
    state.selectDashboard('missing');
    state.setRefreshInterval('missing', 900);
    state.touchRefresh('missing');
    state.removeDashboard('missing');
    expect(JSON.stringify(state.dashboards.value)).toBe(before);
    expect(state.activeDashboardId.value).toBe('demo-q3-earnings');
  });

  it('keeps working in memory when browser storage is unavailable', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('Storage denied'); },
      setItem: () => { throw new Error('Quota exceeded'); },
    });
    const state = useDashboards();
    expect(state.storageError.value).toContain('Storage denied');
    const item = state.addDashboard({ title: '内存看板' });
    expect(state.activeDashboard.value?.id).toBe(item.id);
    expect(state.dashboards.value).toHaveLength(2);
    expect(state.storageError.value).toContain('本次更改仅保留在内存中');
    expect(state.storageError.value).toContain('Quota exceeded');
  });

  it.each(['{', '{"dashboards":[{"id":"bad"}],"activeDashboardId":"bad"}'])(
    'rejects malformed persisted data and reports the recovery (%s)',
    (raw) => {
      useDashboards().addDashboard({ title: '用于取得存储键' });
      const key = storage.key(0)!;
      storage.setItem(key, raw);
      resetDashboardsForTest();
      expect(useDashboards().activeDashboardId.value).toBe('demo-q3-earnings');
      expect(useDashboards().storageError.value).toContain('无法读取已保存的看板');
      expect(storage.getItem(key)).toBe(raw);
    },
  );
});
