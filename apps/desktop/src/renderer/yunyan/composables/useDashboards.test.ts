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
  storage.setItem('yunyan.research-dashboards.v1', JSON.stringify({
    dashboards: ['demo-market-pulse', 'demo-macro-liquidity', 'demo-q3-earnings'].map((id, index) => ({
      id, title: id, span: index === 2 ? 2 : 1, boardName: '每日财经', dataSource: '离线演示',
      htmlContent: '<p>保存的旧版内容</p>', refreshSeconds: 0, tags: [],
      lastRefreshedAt: '2026-01-01T00:00:00.000Z', pinnedAt: '2026-01-01T00:00:00.000Z',
    })),
    activeDashboardId: null, activeBoardName: '看板入门',
  }));
});

afterEach(() => {
  resetDashboardsForTest();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useDashboards', () => {
  it('keeps a removed preset absent after reload and can explicitly reopen it', () => {
    storage.clear();
    const state = useDashboards();
    state.openPresetBoard('productivity');
    state.removeBoard(state.activeBoardId.value!);
    resetDashboardsForTest();
    const restored = useDashboards();
    expect(restored.boards.value).not.toContain('个人效率');
    restored.openPresetBoard('productivity');
    expect(restored.activeBoardPreset.value).toBe('productivity');
  });
  it('renames and deletes a custom board without changing other boards or source files', () => {
    const state = useDashboards();
    const board = state.addBoard('研究计划');
    const widget = state.addDashboard({ title: '财报', sourcePath: '/research/report.html', boardName: board.name });
    const other = state.addBoard('另一看板');
    state.setActiveBoard(board.id);
    expect(() => state.renameBoard(board.id, other.name)).toThrow('看板名称已存在');
    expect(() => state.renameBoard(board.id, ' ')).toThrow('看板名称不能为空');
    expect(() => state.removeBoard('daily-finance')).toThrow('内置看板不能删除');
    state.renameBoard(board.id, '季度研究');
    expect(state.activeBoardId.value).toBe(board.id);
    expect(state.activeBoardName.value).toBe('季度研究');
    expect(state.visibleDashboards.value[0]).toMatchObject({ id: widget.id, sourcePath: '/research/report.html', boardName: '季度研究' });
    resetDashboardsForTest();
    const restored = useDashboards();
    expect(restored.activeBoardId.value).toBe(board.id);
    restored.removeBoard(board.id);
    expect(restored.activeBoardId.value).toBe('onboarding');
    expect(restored.boardTabs.value.some((entry) => entry.id === other.id)).toBe(true);
    expect(restored.dashboards.value.some((entry) => entry.id === widget.id)).toBe(false);
    resetDashboardsForTest();
    expect(useDashboards().boardTabs.value.some((entry) => entry.id === board.id)).toBe(false);
  });
  it('installs original presets without fabricated finance widgets and shares state', () => {
    storage.clear();
    const first = useDashboards();
    const second = useDashboards();
    expect(first.dashboards).toBe(second.dashboards);
    expect(first.activeDashboardId).toBe(second.activeDashboardId);
    expect(first.boards.value).toEqual(['看板入门', '每日财经', '个人效率', '来点酷的']);
    expect(first.dashboards.value).toEqual([]);
    expect(first.activeBoardPreset.value).toBe('onboarding');
    first.openPresetBoard('productivity');
    const id = first.activeBoardId.value;
    expect(first.activeBoardPreset.value).toBe('productivity');
    resetDashboardsForTest();
    const restored = useDashboards();
    expect(restored.activeBoardId.value).toBe(id);
    expect(restored.activeBoardPreset.value).toBe('productivity');
    restored.openPresetBoard('cool-stuff');
    expect(restored.activeBoardPreset.value).toBe('cool-stuff');
    restored.openPresetBoard('daily-finance');
    expect(restored.activeBoardPreset.value).toBe('daily-finance');
    expect(restored.visibleDashboards.value).toEqual([]);
  });

  it('keeps a legacy productivity board and its contents when installing the original preset', () => {
    const first = useDashboards();
    const item = first.addDashboard({ title: '旧待办', boardName: '个人效率', htmlContent: '<p>不能覆盖</p>' });
    storage.setItem('yunyan.research-dashboards.v1', JSON.stringify({ dashboards: [item], activeDashboardId: item.id, activeBoardName: '个人效率' }));
    resetDashboardsForTest();
    const restored = useDashboards();
    expect(restored.activeDashboard.value).toEqual(item);
    expect(restored.activeBoardPreset.value).toBeNull();
    restored.openPresetBoard('productivity');
    expect(restored.activeBoardName.value).toBe('个人效率 2');
    expect(restored.dashboards.value).toEqual([item]);
  });

  it('creates distinct empty custom boards through the add action and restores their tabs after reload', () => {
    const state = useDashboards();
    const first = state.addBoard();
    const second = state.addBoard();
    expect(first.name).toBe('未命名看板');
    expect(second.name).toBe('未命名看板 2');
    expect(first.id).not.toBe(second.id);
    expect(state.activeBoardId.value).toBe(second.id);
    expect(state.activeDashboard.value).toBeNull();
    expect(state.visibleDashboards.value).toEqual([]);
    expect(state.boardTabs.value.slice(4)).toEqual([first, second]);
    resetDashboardsForTest();
    const restored = useDashboards();
    expect(restored.boardTabs.value.slice(4)).toEqual([first, second]);
    expect(restored.activeBoardId.value).toBe(second.id);
    restored.setActiveBoard(first.id);
    expect(restored.activeBoardName.value).toBe(first.name);
    expect(restored.visibleDashboards.value).toEqual([]);
    expect(() => restored.addBoard(' ')).toThrow('看板名称不能为空');
  });

  it('pins generated HTML into the selected new board without changing the legacy default target', () => {
    const state = useDashboards();
    const original = state.addDashboard({ title: '旧调用' });
    expect(original.boardName).toBe('核心投研看板');
    const board = state.addBoard();
    const generated = state.addDashboard({ title: '生成的小组件', sourcePath: '/research/generated.html', htmlContent: '<p>已生成</p>' });
    expect(generated.boardName).toBe(board.name);
    expect(state.visibleDashboards.value).toEqual([generated]);
    state.setActiveBoard('daily-finance');
    const finance = state.addDashboard({ title: '财经补充' });
    expect(finance.boardName).toBe('每日财经');
    state.setActiveBoard('onboarding');
    const duplicate = state.addDashboard({ title: '重复固定', sourcePath: generated.sourcePath });
    expect(duplicate).toBe(generated);
    expect(state.activeBoardId.value).toBe(board.id);
    resetDashboardsForTest();
    expect(useDashboards().activeDashboard.value).toEqual(generated);
  });

  it('keeps empty custom boards selected after their last widget is removed', () => {
    const state = useDashboards();
    const board = state.addBoard();
    const item = state.addDashboard({ title: '自定义组件', boardName: board.name, htmlContent: '<p>原有内容</p>' });
    expect(state.visibleDashboards.value).toEqual([item]);
    state.setRefreshInterval(item.id, 60);
    state.toggleWidgetSpan(item.id);
    expect(item).toMatchObject({ refreshSeconds: 60, span: 2 });
    state.removeDashboard(item.id);
    state.removeDashboard('missing');
    expect(state.activeBoardId.value).toBe(board.id);
    expect(state.activeDashboard.value).toBeNull();
    resetDashboardsForTest();
    expect(useDashboards().activeBoardId.value).toBe(board.id);
  });

  it.each([['onboarding', 0], ['daily-finance', 3]] as const)('selects and persists the built-in %s tab through the existing selection API', (id, widgetCount) => {
    const state = useDashboards();
    state.addBoard();
    state.selectDashboard(id);
    expect(state.activeBoardId.value).toBe(id);
    expect(state.visibleDashboards.value).toHaveLength(widgetCount);
    resetDashboardsForTest();
    expect(useDashboards().activeBoardId.value).toBe(id);
  });

  it('preserves named legacy boards, selected widgets and HTML when adding the built-in tabs', () => {
    const state = useDashboards();
    const item = state.addDashboard({ title: '原有研究', boardName: '核心投研看板', htmlContent: '<h1>不可覆盖</h1>' });
    storage.setItem(storage.key(0)!, JSON.stringify({ dashboards: [item], activeDashboardId: item.id, activeBoardName: '核心投研看板' }));
    resetDashboardsForTest();
    const restored = useDashboards();
    expect(restored.boards.value).toEqual(['看板入门', '每日财经', '个人效率', '来点酷的', '核心投研看板']);
    expect(restored.activeBoardName.value).toBe('核心投研看板');
    expect(restored.activeDashboard.value).toEqual(item);
    restored.setActiveBoard('daily-finance');
    expect(restored.visibleDashboards.value).toEqual([]);
    restored.selectDashboard(item.id);
    expect(restored.activeDashboard.value?.htmlContent).toBe('<h1>不可覆盖</h1>');
  });

  it.each([
    [{ id: 'onboarding', name: '自定义' }],
    [{ id: 'a', name: '每日财经' }],
    [{ id: 'a', name: '' }],
    [{ id: 'a', name: '看板' }, { id: 'a', name: '看板 2' }],
    [{ id: 'a', name: '看板' }, { id: 'b', name: '看板' }],
  ])('reports invalid custom-board metadata without overwriting the stored data (%j)', (...customBoards) => {
    const state = useDashboards();
    const key = storage.key(0)!;
    const raw = JSON.stringify({ dashboards: state.dashboards.value, activeDashboardId: null, customBoards });
    storage.setItem(key, raw);
    resetDashboardsForTest();
    expect(useDashboards().storageError.value).not.toBeNull();
    expect(useDashboards().boardTabs.value.map((board) => board.id)).toEqual(['onboarding', 'daily-finance']);
    expect(storage.getItem(key)).toBe(raw);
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
    expect(state.boards.value).toEqual(['看板入门', '每日财经', '个人效率', '来点酷的', '持仓与风险监控']);
    expect(state.activeBoardName.value).toBe('持仓与风险监控');
    expect(state.visibleDashboards.value.map((item) => item.id)).toEqual([risk.id, exposure.id]);
    state.setActiveBoard('daily-finance');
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
    expect(state.activeBoardName.value).toBe('每日财经');
    expect(state.boards.value).toEqual(['看板入门', '每日财经', '个人效率', '来点酷的']);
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
    for (const widget of state.dashboards.value.filter((item) => item.boardName === '每日财经')) {
      expect(widget.lastRefreshedAt).toBe('2026-01-01T00:00:00.000Z');
    }
    resetDashboardsForTest();
    const restored = useDashboards();
    expect(restored.boards.value).toEqual(['看板入门', '每日财经', '个人效率', '来点酷的', '持仓与风险监控']);
    expect(restored.activeBoardName.value).toBe('持仓与风险监控');
    expect(restored.activeDashboard.value).toEqual(risk);
    expect(restored.visibleDashboards.value).toEqual([risk, exposure]);
    restored.setActiveBoard('daily-finance');
    resetDashboardsForTest();
    expect(useDashboards().activeBoardName.value).toBe('每日财经');
  });

  it('opens onboarding for an empty legacy store and after the last legacy widget is removed', () => {
    useDashboards();
    storage.setItem(storage.key(0)!, JSON.stringify({ dashboards: [], activeDashboardId: null, activeBoardName: '核心投研看板' }));
    resetDashboardsForTest();
    const state = useDashboards();
    expect(state.activeBoardId.value).toBe('onboarding');
    expect(state.activeDashboard.value).toBeNull();
    const legacy = state.addDashboard({ title: '最后一个旧组件' });
    state.removeDashboard(legacy.id);
    expect(state.activeBoardId.value).toBe('onboarding');
    expect(state.boards.value).toEqual(['看板入门', '每日财经', '个人效率', '来点酷的']);
    resetDashboardsForTest();
    expect(useDashboards().activeBoardId.value).toBe('onboarding');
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
    state.setActiveBoard('daily-finance');
    const before = JSON.stringify(state.dashboards.value);
    state.selectDashboard('missing');
    state.setRefreshInterval('missing', 900);
    state.touchRefresh('missing');
    state.removeDashboard('missing');
    state.toggleWidgetSpan('missing');
    state.setActiveBoard('不存在的看板');
    expect(JSON.stringify(state.dashboards.value)).toBe(before);
    expect(state.activeDashboardId.value).toBe('demo-market-pulse');
    expect(state.activeBoardName.value).toBe('每日财经');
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
    expect(state.dashboards.value).toHaveLength(1);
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
      expect(useDashboards().activeDashboardId.value).toBeNull();
      expect(useDashboards().storageError.value).toContain('无法读取已保存的看板');
      expect(storage.getItem(key)).toBe(raw);
    },
  );
});
