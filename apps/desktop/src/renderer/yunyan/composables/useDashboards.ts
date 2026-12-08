import { computed, ref, watch, type ComputedRef, type Ref } from 'vue';
import { v4 as uuid } from 'uuid';

export type DashboardRefreshInterval = 0 | 60 | 300 | 900;

export interface ResearchDashboardItem {
  id: string;
  title: string;
  subtitle?: string;
  sourcePath?: string;
  htmlContent?: string;
  refreshSeconds: DashboardRefreshInterval;
  lastRefreshedAt: string;
  pinnedAt: string;
  tags: string[];
  span?: 1 | 2;
  boardName?: string;
  dataSource?: string;
}

const defaultBoardName = '核心投研看板';
const storageKey = 'yunyan.research-dashboards.v1';
const dashboards: Ref<ResearchDashboardItem[]> = ref([]);
const activeDashboardId = ref<string | null>(null);
const builtInBoards = [{ id: 'onboarding', name: '看板入门' }, { id: 'daily-finance', name: '每日财经' }];
const customBoards = ref<{ id: string; name: string }[]>([]);
const activeBoardName = ref('看板入门');
const boards: ComputedRef<string[]> = computed(() =>
  [...new Set([...builtInBoards.map((board) => board.name), ...customBoards.value.map((board) => board.name), ...dashboards.value.map((item) => item.boardName ?? defaultBoardName)])],
);
const boardTabs = computed(() => boards.value.map((name) =>
  builtInBoards.find((board) => board.name === name) ?? customBoards.value.find((board) => board.name === name) ?? { id: `board:${name}`, name },
));
const activeBoardId = computed(() => boardTabs.value.find((board) => board.name === activeBoardName.value)?.id ?? null);
const visibleDashboards: ComputedRef<ResearchDashboardItem[]> = computed(() =>
  dashboards.value.filter((item) => (item.boardName ?? defaultBoardName) === activeBoardName.value),
);
const storageError = ref<string | null>(null);
const activeDashboard = computed(() =>
  dashboards.value.find((item) => item.id === activeDashboardId.value) ?? null,
);
let initialized = false;

function financialWidgetHtml(title: string, body: string): string {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${title}</title><style>
*{box-sizing:border-box}body{margin:0;padding:16px;background:#fff;color:#1e293b;font:13px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums}
h1{margin:3px 0;font-size:17px;font-weight:650;letter-spacing:-.3px}h2{margin:0 0 10px;font-size:13px}p{margin:0;color:#64748b}.eyebrow{color:#426799;font-size:10px;letter-spacing:1.8px}header{margin-bottom:12px}
.kpis{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.metric{padding:10px;border:1px solid #e2e8f0;border-radius:10px;background:#f8fafc}.label{display:flex;justify-content:space-between;gap:8px;color:#64748b;font-size:11px}.value{font-size:24px;font-weight:650;line-height:1.35;color:#0f172a}.unit{font-size:12px;font-weight:400;color:#64748b}.up,.down,.badge{display:inline-block;padding:2px 6px;border-radius:4px;font-size:10px;white-space:nowrap}.up{color:#be3455;background:#fff1f2}.down,.badge{color:#047857;background:#ecfdf5}.detail{font-size:11px;color:#64748b}.bar{height:5px;margin:8px 0;background:#e2e8f0;border-radius:4px;overflow:hidden}.bar span{height:100%;display:block;background:#678bb9;border-radius:4px}.funds{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:14px 0}.funds strong{font-size:15px}.calendar{display:flex;gap:8px;flex-wrap:wrap;padding-top:10px;border-top:1px solid #e2e8f0}.calendar span{background:#f1f5f9;padding:5px 8px;border-radius:5px;font-size:11px;color:#475569}
.table-wrap{overflow-x:auto}table{width:100%;border-collapse:collapse;white-space:nowrap}th,td{padding:11px 12px;border-bottom:1px solid #e2e8f0;text-align:right}th{font-size:11px;font-weight:500;color:#64748b;background:#f8fafc}th:first-child,td:first-child{text-align:left}td:first-child{font-weight:550}.reconcile{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:16px}.reconcile div{padding:10px;background:#f8fafc;border-radius:8px;font-size:11px}.reconcile strong{display:block;margin-bottom:5px;font-size:12px}footer{margin-top:14px;color:#64748b;font-size:10px}
@media(max-width:400px){body{padding:12px}.value{font-size:22px}.reconcile{grid-template-columns:1fr}}
</style></head><body>${body}<footer>离线演示 · 全部为虚构数据，非投资建议。刷新仅重新展示样例，不获取实时行情。</footer></body></html>`;
}

function seedDashboards(): ResearchDashboardItem[] {
  const now = new Date().toISOString();
  const widgets: Pick<ResearchDashboardItem, 'id' | 'title' | 'span' | 'tags' | 'htmlContent'>[] = [
    {
      id: 'demo-market-pulse',
      title: '重点跟踪标的估值与涨跌概览',
      span: 1,
      tags: ['重点标的', '估值分位'],
      htmlContent: financialWidgetHtml('重点标的 · 估值与涨跌', `
<header><div class="eyebrow">MARKET PULSE / WATCHLIST</div><h1>重点标的估值温度</h1><p>4 家跟踪样本 · PE / PB 历史分位（示意）</p></header>
<div class="kpis">
<article class="metric"><div class="label">示例券商 A <span class="up">+1.24%</span></div><div class="value">18.62 <span class="unit">元</span></div><div class="detail">PE 14.2× · 32% 分位 / PB 1.3× · 28%</div></article>
<article class="metric"><div class="label">示例科技 B <span class="up">+2.18%</span></div><div class="value">126.80 <span class="unit">元</span></div><div class="detail">PE 24.8× · 56% 分位 / PB 4.6× · 62%</div></article>
<article class="metric"><div class="label">示例科技 C <span class="down">−0.86%</span></div><div class="value">42.35 <span class="unit">元</span></div><div class="detail">PE 31.5× · 71% 分位 / PB 3.8× · 58%</div></article>
<article class="metric"><div class="label">示例制造 D <span class="down">−0.32%</span></div><div class="value">28.90 <span class="unit">元</span></div><div class="detail">PE 18.6× · 41% 分位 / PB 2.1× · 36%</div></article>
</div>`),
    },
    {
      id: 'demo-macro-liquidity',
      title: '宏观利率与资金面观察',
      span: 1,
      tags: ['利率', '流动性'],
      htmlContent: financialWidgetHtml('宏观 · 利率与资金面', `
<header><div class="eyebrow">MACRO MONITOR / LIQUIDITY</div><h1>利率与资金面</h1><p>周度观察 · 趋势与政策窗口均为情景示意</p></header>
<div class="metric"><div class="label">10Y 国债收益率 <span class="down">周变动 −3 bp</span></div><div class="value">2.08 <span class="unit">%</span></div><div class="detail">上周 2.11% → 本周 2.08% · 资金利率温和回落</div></div>
<div class="funds"><div><p>北向净流入 / 亿元</p><strong>+18 → +26 → +42</strong><div class="bar"><span style="width:72%"></span></div><p class="detail">近三周示意 · 持续净流入</p></div><div><p>融资余额 / 万亿元</p><strong>1.81 → 1.83 → 1.86</strong><div class="bar"><span style="width:86%;background:#059669"></span></div><p class="detail">近三周示意 · 环比 +1.6%</p></div></div>
<div class="calendar" aria-label="政策窗口日历"><span>示例月 15 日 · MLF 窗口</span><span>示例月 20 日 · LPR 窗口</span><span>月末 · 流动性观察</span></div>`),
    },
    {
      id: 'demo-q3-earnings',
      title: '头部券商 / 科技龙头季度业绩与三表勾稽拆解',
      span: 2,
      tags: ['季度财报', '券商', '科技'],
      htmlContent: financialWidgetHtml('季度业绩 · 三表勾稽', `
<header><div class="eyebrow">EARNINGS REVIEW / Q3</div><h1>头部券商 / 科技龙头季度业绩</h1><p>营收合计 1,860 亿元 · 归母净利 372 亿元 · 净利率 20.0%</p></header>
<div class="table-wrap"><table><thead><tr><th>跟踪标的</th><th>营收 / 亿元</th><th>同比</th><th>归母净利 / 亿元</th><th>ROE / 年化</th><th>PE / TTM</th><th>PB / MRQ</th><th>勾稽状态</th></tr></thead><tbody>
<tr><td>示例券商 A</td><td>360</td><td><span class="up">+8.0%</span></td><td>90</td><td>9.2%</td><td>14.2×</td><td>1.3×</td><td><span class="badge">三表已核对</span></td></tr>
<tr><td>示例科技 B</td><td>900</td><td><span class="up">+15.0%</span></td><td>198</td><td>18.5%</td><td>24.8×</td><td>4.6×</td><td><span class="badge">三表已核对</span></td></tr>
<tr><td>示例科技 C</td><td>600</td><td><span class="up">+10.2%</span></td><td>84</td><td>12.1%</td><td>31.5×</td><td>3.8×</td><td><span class="badge">三表已核对</span></td></tr>
</tbody></table></div>
<div class="reconcile"><div><strong>资产负债表 · 恒等式</strong>资产 12,800 = 负债 9,700 + 权益 3,100<br><span class="badge">差额 0 · 样本合计 / 亿元</span></div><div><strong>利润表 → 权益</strong>期初未分配利润 880 + 净利 372 − 分红 112 = 期末 1,140<br><span class="badge">差额 0 · 简化口径 / 亿元</span></div><div><strong>现金流量表 → 资产负债表</strong>期初现金 510 + 经营 420 − 投资 180 − 筹资 90 = 期末 660<br><span class="badge">差额 0 · 简化口径 / 亿元</span></div></div>`),
    },
  ];
  return widgets.map((widget) => ({
    ...widget,
    subtitle: '离线演示 · 全部为虚构数据',
    boardName: '每日财经',
    dataSource: '离线演示',
    refreshSeconds: 0,
    lastRefreshedAt: now,
    pinnedAt: now,
  }));
}

function isDashboard(value: unknown): value is ResearchDashboardItem {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string' && item.id.length > 0
    && typeof item.title === 'string' && item.title.trim().length > 0
    && (item.subtitle === undefined || typeof item.subtitle === 'string')
    && (item.sourcePath === undefined || typeof item.sourcePath === 'string')
    && (item.htmlContent === undefined || typeof item.htmlContent === 'string')
    && (item.span === undefined || item.span === 1 || item.span === 2)
    && (item.boardName === undefined || (typeof item.boardName === 'string' && item.boardName.trim().length > 0))
    && (item.dataSource === undefined || typeof item.dataSource === 'string')
    && typeof item.refreshSeconds === 'number'
    && [0, 60, 300, 900].includes(item.refreshSeconds)
    && typeof item.lastRefreshedAt === 'string' && Number.isFinite(Date.parse(item.lastRefreshedAt))
    && typeof item.pinnedAt === 'string' && Number.isFinite(Date.parse(item.pinnedAt))
    && Array.isArray(item.tags) && item.tags.every((tag: unknown) => typeof tag === 'string');
}

function persist(): void {
  if (!initialized) return;
  try {
    const storage = globalThis.localStorage;
    if (!storage) throw new Error('当前环境未提供本地存储');
    storage.setItem(storageKey, JSON.stringify({
      dashboards: dashboards.value,
      activeDashboardId: activeDashboardId.value,
      activeBoardName: activeBoardName.value,
      customBoards: customBoards.value,
    }));
    storageError.value = null;
  } catch (error) {
    storageError.value = `看板保存失败，本次更改仅保留在内存中：${String(error)}`;
  }
}

watch([dashboards, activeDashboardId, activeBoardName, customBoards], persist, { deep: true, flush: 'sync' });

function initialize(): void {
  if (initialized) return;
  let items = seedDashboards();
  let boardName = '看板入门';
  let selectedId: string | null = null;
  let savedBoards: { id: string; name: string }[] = [];
  let shouldPersist = false;
  try {
    const storage = globalThis.localStorage;
    if (!storage) throw new Error('当前环境未提供本地存储');
    const raw = storage.getItem(storageKey);
    shouldPersist = raw === null;
    if (raw !== null && raw !== undefined) {
      const stored: unknown = JSON.parse(raw);
      if (typeof stored !== 'object' || stored === null) throw new Error('看板存储格式无效');
      const state = stored as Record<string, unknown>;
      if (!Array.isArray(state.dashboards) || !state.dashboards.every(isDashboard)
        || new Set(state.dashboards.map((item) => item.id)).size !== state.dashboards.length
        || (state.activeDashboardId !== null && typeof state.activeDashboardId !== 'string')
        || (state.activeBoardName !== undefined && (typeof state.activeBoardName !== 'string' || !state.activeBoardName.trim()))) {
        throw new Error('看板存储字段无效');
      }
      if (state.customBoards !== undefined) {
        if (!Array.isArray(state.customBoards) || !state.customBoards.every((board: unknown) => {
          if (typeof board !== 'object' || board === null) return false;
          const entry = board as Record<string, unknown>;
          return typeof entry.id === 'string' && Boolean(entry.id.trim())
            && typeof entry.name === 'string' && Boolean(entry.name.trim())
            && !builtInBoards.some((builtin) => builtin.id === entry.id || builtin.name === entry.name);
        })) throw new Error('自定义看板存储字段无效');
        const validatedBoards = state.customBoards as { id: string; name: string }[];
        if (new Set(validatedBoards.map((board) => board.id)).size !== validatedBoards.length
          || new Set(validatedBoards.map((board) => board.name)).size !== validatedBoards.length) throw new Error('自定义看板重复');
        savedBoards = validatedBoards;
      }
      items = state.dashboards.map((item) => ({
        ...item,
        span: item.span ?? 1,
        boardName: item.boardName?.trim() ?? defaultBoardName,
      }));
      const selected = items.find((item) => item.id === state.activeDashboardId) ?? items[0];
      boardName = typeof state.activeBoardName === 'string' && (items.some((item) => item.boardName === state.activeBoardName)
        || [...builtInBoards, ...savedBoards].some((board) => board.name === state.activeBoardName))
        ? state.activeBoardName : selected?.boardName ?? '看板入门';
      selectedId = selected?.boardName === boardName ? selected.id
        : items.find((item) => item.boardName === boardName)?.id ?? null;
    }
  } catch (error) {
    storageError.value = `无法读取已保存的看板，已载入离线示例：${String(error)}`;
  }
  customBoards.value = savedBoards;
  dashboards.value = items;
  activeDashboardId.value = selectedId;
  activeBoardName.value = boardName;
  initialized = true;
  if (shouldPersist) persist();
}

function addDashboard(input: {
  title: string;
  subtitle?: string;
  sourcePath?: string;
  htmlContent?: string;
  tags?: string[];
  span?: 1 | 2;
  boardName?: string;
  dataSource?: string;
}): ResearchDashboardItem {
  initialize();
  const sourcePath = input.sourcePath?.trim() || undefined;
  const existing = sourcePath ? dashboards.value.find((item) => item.sourcePath === sourcePath) : undefined;
  if (existing) {
    selectDashboard(existing.id);
    return existing;
  }
  const title = input.title.trim();
  if (!title) throw new Error('看板标题不能为空');
  const pinTarget = activeBoardId.value === 'daily-finance'
    || customBoards.value.some((board) => board.name === activeBoardName.value)
    ? activeBoardName.value : defaultBoardName;
  const boardName = input.boardName?.trim() ?? pinTarget;
  if (!boardName) throw new Error('看板名称不能为空');
  if (input.span !== undefined && input.span !== 1 && input.span !== 2) throw new Error('不支持的小组件列宽');
  const now = new Date().toISOString();
  const item: ResearchDashboardItem = {
    ...input,
    title,
    sourcePath,
    boardName,
    span: input.span ?? 1,
    id: uuid(),
    refreshSeconds: 0,
    lastRefreshedAt: now,
    pinnedAt: now,
    tags: [...(input.tags ?? [])],
  };
  dashboards.value.push(item);
  selectDashboard(item.id);
  return dashboards.value.find((dashboard) => dashboard.id === item.id)!;
}

function removeDashboard(id: string): void {
  if (!dashboards.value.some((item) => item.id === id)) return;
  dashboards.value = dashboards.value.filter((item) => item.id !== id);
  if (activeDashboardId.value === id || !visibleDashboards.value.length) {
    const keepBoard = [...builtInBoards, ...customBoards.value].some((board) => board.name === activeBoardName.value);
    const next = visibleDashboards.value[0] ?? (keepBoard ? undefined : dashboards.value[0]);
    activeDashboardId.value = next?.id ?? null;
    if (next) activeBoardName.value = next.boardName ?? defaultBoardName;
    else if (!keepBoard) activeBoardName.value = '看板入门';
  }
}

function selectDashboard(id: string): void {
  if (boardTabs.value.some((board) => board.id === id)) {
    setActiveBoard(id);
    return;
  }
  const item = dashboards.value.find((dashboard) => dashboard.id === id);
  if (item) {
    activeDashboardId.value = id;
    activeBoardName.value = item.boardName ?? defaultBoardName;
  }
}

function setActiveBoard(name: string): void {
  const board = boardTabs.value.find((item) => item.id === name || item.name === name);
  if (!board) return;
  activeBoardName.value = board.name;
  if (!visibleDashboards.value.some((item) => item.id === activeDashboardId.value)) {
    activeDashboardId.value = visibleDashboards.value[0]?.id ?? null;
  }
}

function addBoard(title = '未命名看板'): { id: string; name: string } {
  initialize();
  const base = title.trim();
  if (!base) throw new Error('看板名称不能为空');
  let name = base;
  let suffix = 2;
  while (boards.value.includes(name)) name = `${base} ${suffix++}`;
  const board = { id: uuid(), name };
  customBoards.value.push(board);
  setActiveBoard(board.id);
  return board;
}

function toggleWidgetSpan(id: string): void {
  const item = dashboards.value.find((dashboard) => dashboard.id === id);
  if (item) item.span = item.span === 2 ? 1 : 2;
}

function renameBoard(id: string, title: string): void {
  const board = boardTabs.value.find((item) => item.id === id);
  if (!board) throw new Error('看板不存在');
  if (builtInBoards.some((item) => item.id === id)) throw new Error('内置看板不能重命名');
  const name = title.trim();
  if (!name) throw new Error('看板名称不能为空');
  if (board.name === name) return;
  if (boards.value.includes(name)) throw new Error('看板名称已存在');
  const oldName = board.name;
  const custom = customBoards.value.find((item) => item.id === id);
  if (custom) custom.name = name;
  else customBoards.value.push({ id, name });
  for (const item of dashboards.value) {
    if ((item.boardName ?? defaultBoardName) === oldName) item.boardName = name;
  }
  if (activeBoardName.value === oldName) activeBoardName.value = name;
}

function removeBoard(id: string): void {
  const board = boardTabs.value.find((item) => item.id === id);
  if (!board) return;
  if (builtInBoards.some((item) => item.id === id)) throw new Error('内置看板不能删除');
  const name = board.name;
  dashboards.value = dashboards.value.filter((item) => (item.boardName ?? defaultBoardName) !== name);
  customBoards.value = customBoards.value.filter((item) => item.id !== id);
  if (activeBoardName.value === name) setActiveBoard('onboarding');
}

function refreshAllOnBoard(): void {
  const now = new Date().toISOString();
  for (const item of visibleDashboards.value) item.lastRefreshedAt = now;
}

function setRefreshInterval(id: string, seconds: DashboardRefreshInterval): void {
  if (![0, 60, 300, 900].includes(seconds)) throw new Error('不支持的看板刷新间隔');
  const item = dashboards.value.find((dashboard) => dashboard.id === id);
  if (item) item.refreshSeconds = seconds;
}

function touchRefresh(id: string): void {
  const item = dashboards.value.find((dashboard) => dashboard.id === id);
  if (item) item.lastRefreshedAt = new Date().toISOString();
}

export function resetDashboardsForTest(): void {
  initialized = false;
  dashboards.value = [];
  activeDashboardId.value = null;
  activeBoardName.value = '看板入门';
  customBoards.value = [];
  storageError.value = null;
}

export function useDashboards() {
  initialize();
  return {
    dashboards,
    boards,
    boardTabs,
    activeBoardId,
    addBoard,
    renameBoard,
    removeBoard,
    activeBoardName,
    setActiveBoard,
    visibleDashboards,
    toggleWidgetSpan,
    refreshAllOnBoard,
    activeDashboardId,
    activeDashboard,
    storageError,
    addDashboard,
    removeDashboard,
    selectDashboard,
    setRefreshInterval,
    touchRefresh,
    resetDashboardsForTest,
  };
}
