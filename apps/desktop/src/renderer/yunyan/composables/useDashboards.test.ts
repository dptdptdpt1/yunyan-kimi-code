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
  it('seeds three cohesive offline financial widgets and shares state between consumers', () => {
    const first = useDashboards();
    const second = useDashboards();
    expect(first.dashboards).toBe(second.dashboards);
    expect(first.activeDashboardId).toBe(second.activeDashboardId);
    expect(first.activeBoardName).toBe(second.activeBoardName);
    expect(first.boards.value).toEqual(['核心投研看板']);
    expect(first.visibleDashboards.value).toEqual(first.dashboards.value);
    expect(first.dashboards.value.map(({ id, span, boardName, dataSource }) => ({ id, span, boardName, dataSource }))).toEqual([
      { id: 'demo-market-pulse', span: 1, boardName: '核心投研看板', dataSource: '离线演示' },
      { id: 'demo-macro-liquidity', span: 1, boardName: '核心投研看板', dataSource: '离线演示' },
      { id: 'demo-q3-earnings', span: 2, boardName: '核心投研看板', dataSource: '离线演示' },
    ]);
    expect(storage.length).toBe(1);
    expect(first.activeDashboard.value).toMatchObject({ id: 'demo-market-pulse', refreshSeconds: 0 });
    for (const item of first.dashboards.value) {
      expect(item.htmlContent).toContain('离线演示');
      expect(item.htmlContent).toContain('全部为虚构数据');
      expect(item.htmlContent).toContain('font-variant-numeric:tabular-nums');
      expect(item.htmlContent).toContain("default-src 'none'");
      expect(item.htmlContent).toContain("script-src 'none'");
      expect(item.htmlContent).not.toMatch(/<script|<link|https?:/i);
    }
    expect(first.dashboards.value[0]?.htmlContent).toContain('PE / PB');
    expect(first.dashboards.value[1]?.htmlContent).toContain('10Y 国债收益率');
    expect(first.dashboards.value[1]?.htmlContent).toContain('政策窗口日历');
    const earnings = first.dashboards.value[2]?.htmlContent;
    for (const label of ['<table>', 'PE / TTM', 'PB / MRQ', 'ROE', '三表已核对', '资产负债表', '利润表', '现金流量表']) {
      expect(earnings).toContain(label);
    }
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
    expect(state.dashboards.value).toHaveLength(4);
  });

  it('keeps source-free dashboards distinct and rejects an empty title', () => {
    const state = useDashboards();
    const first = state.addDashboard({ title: '研究' });
    const second = state.addDashboard({ title: '研究' });
    expect(first.id).not.toBe(second.id);
    expect(() => state.addDashboard({ title: ' ' })).toThrow('看板标题不能为空');
    expect(state.dashboards.value).toHaveLength(5);
  });

  it('removes active and inactive dashboards and leaves an empty collection empty after reload', () => {
    const state = useDashboards();
    const first = state.addDashboard({ title: '研究 A' });
    const second = state.addDashboard({ title: '研究 B' });
    state.removeDashboard(first.id);
    expect(state.activeDashboardId.value).toBe(second.id);
    state.removeDashboard(second.id);
    expect(state.activeDashboardId.value).toBe('demo-market-pulse');
    for (const item of state.dashboards.value) state.removeDashboard(item.id);
    expect(state.activeDashboard.value).toBeNull();
    resetDashboardsForTest();
    expect(useDashboards().dashboards.value).toEqual([]);
    expect(useDashboards().activeDashboardId.value).toBeNull();
  });

  it('updates all supported refresh intervals and records refresh time separately from pin time', () => {
    const state = useDashboards();
    state.selectDashboard('demo-q3-earnings');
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

  it('filters boards and selects the existing source across boards without duplicating it', () => {
    const state = useDashboards();
    const risk = state.addDashboard({ title: '持仓风险', boardName: ' 持仓与风险监控 ', sourcePath: '/research/risk.html', span: 2, dataSource: '本地财报模型' });
    const exposure = state.addDashboard({ title: '行业敞口', boardName: '持仓与风险监控' });
    expect(state.boards.value).toEqual(['核心投研看板', '持仓与风险监控']);
    expect(state.activeBoardName.value).toBe('持仓与风险监控');
    expect(state.visibleDashboards.value.map((item) => item.id)).toEqual([risk.id, exposure.id]);
    state.setActiveBoard('核心投研看板');
    expect(state.visibleDashboards.value).toHaveLength(3);
    expect(state.activeDashboardId.value).toBe('demo-market-pulse');
    const duplicate = state.addDashboard({ title: '重复收藏', sourcePath: '/research/risk.html' });
    expect(duplicate).toBe(risk);
    expect(state.activeBoardName.value).toBe('持仓与风险监控');
    expect(state.activeDashboard.value).toBe(risk);
    expect(state.dashboards.value).toHaveLength(5);
    state.removeDashboard(risk.id);
    expect(state.activeDashboard.value).toBe(exposure);
    state.removeDashboard(exposure.id);
    expect(state.activeBoardName.value).toBe('核心投研看板');
    expect(state.boards.value).toEqual(['核心投研看板']);
  });

  it('toggles widget widths independently and defaults old callers to the core board', () => {
    const state = useDashboards();
    state.addDashboard({ title: '风险', boardName: '持仓与风险监控' });
    const item = state.addDashboard({ title: '旧调用方式' });
    expect(item).toMatchObject({ span: 1, boardName: '核心投研看板' });
    state.toggleWidgetSpan(item.id);
    expect(item.span).toBe(2);
    state.toggleWidgetSpan(item.id);
    expect(item.span).toBe(1);
    state.toggleWidgetSpan('demo-q3-earnings');
    expect(state.dashboards.value.find((widget) => widget.id === 'demo-q3-earnings')?.span).toBe(1);
    expect(state.dashboards.value[0]?.span).toBe(1);
    expect(() => state.addDashboard({ title: '无效看板', boardName: ' ' })).toThrow('看板名称不能为空');
  });

  it('refreshes only the active board and persists layout, source and board selection', () => {
    const state = useDashboards();
    const risk = state.addDashboard({ title: '持仓风险', boardName: '持仓与风险监控', dataSource: '本地财报模型' });
    const exposure = state.addDashboard({ title: '行业敞口', boardName: '持仓与风险监控' });
    state.toggleWidgetSpan(risk.id);
    state.setRefreshInterval(exposure.id, 60);
    state.selectDashboard(risk.id);
    vi.setSystemTime(new Date('2026-01-02T00:00:00.000Z'));
    state.refreshAllOnBoard();
    expect(risk.lastRefreshedAt).toBe('2026-01-02T00:00:00.000Z');
    expect(exposure.lastRefreshedAt).toBe(risk.lastRefreshedAt);
    expect(risk.pinnedAt).toBe('2026-01-01T00:00:00.000Z');
    for (const widget of state.dashboards.value.filter((item) => item.boardName === '核心投研看板')) {
      expect(widget.lastRefreshedAt).toBe('2026-01-01T00:00:00.000Z');
    }
    resetDashboardsForTest();
    const restored = useDashboards();
    expect(restored.boards.value).toEqual(['核心投研看板', '持仓与风险监控']);
    expect(restored.activeBoardName.value).toBe('持仓与风险监控');
    expect(restored.activeDashboard.value).toEqual(risk);
    expect(restored.visibleDashboards.value).toEqual([risk, exposure]);
    restored.setActiveBoard('核心投研看板');
    resetDashboardsForTest();
    expect(useDashboards().activeBoardName.value).toBe('核心投研看板');
  });

  it('restores the previous storage format without replacing saved widgets or content', () => {
    const state = useDashboards();
    const item = state.addDashboard({ title: '旧版看板', sourcePath: '/research/legacy.html', htmlContent: '<p>原有内容</p>' });
    const legacy = { ...item };
    delete legacy.span;
    delete legacy.boardName;
    delete legacy.dataSource;
    storage.setItem(storage.key(0)!, JSON.stringify({ dashboards: [legacy], activeDashboardId: legacy.id }));
    resetDashboardsForTest();
    const restored = useDashboards();
    expect(restored.dashboards.value).toEqual([{ ...legacy, span: 1, boardName: '核心投研看板' }]);
    expect(restored.activeDashboardId.value).toBe(legacy.id);
    expect(restored.visibleDashboards.value).toEqual(restored.dashboards.value);
    expect(restored.storageError.value).toBeNull();
    restored.toggleWidgetSpan(legacy.id);
    resetDashboardsForTest();
    expect(useDashboards().activeDashboard.value?.span).toBe(2);
  });

  it.each([{ span: 3 }, { boardName: '' }, { dataSource: 42 }])('reports invalid persisted widget metadata (%j)', (invalid) => {
    const state = useDashboards();
    const key = storage.key(0)!;
    const raw = JSON.stringify({ dashboards: [{ ...state.dashboards.value[0], ...invalid }], activeDashboardId: 'demo-market-pulse' });
    storage.setItem(key, raw);
    resetDashboardsForTest();
    expect(useDashboards().storageError.value).toContain('看板存储字段无效');
    expect(storage.getItem(key)).toBe(raw);
  });

  it('ignores operations on missing IDs without disrupting the active dashboard', () => {
    const state = useDashboards();
    const before = JSON.stringify(state.dashboards.value);
    state.selectDashboard('missing');
    state.setRefreshInterval('missing', 900);
    state.touchRefresh('missing');
    state.removeDashboard('missing');
    state.toggleWidgetSpan('missing');
    state.setActiveBoard('不存在的看板');
    expect(JSON.stringify(state.dashboards.value)).toBe(before);
    expect(state.activeDashboardId.value).toBe('demo-market-pulse');
    expect(state.activeBoardName.value).toBe('核心投研看板');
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
    expect(state.dashboards.value).toHaveLength(4);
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
      expect(useDashboards().activeDashboardId.value).toBe('demo-market-pulse');
      expect(useDashboards().storageError.value).toContain('无法读取已保存的看板');
      expect(storage.getItem(key)).toBe(raw);
    },
  );
});
