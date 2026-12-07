import { computed, ref, watch, type Ref } from 'vue';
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
}

const storageKey = 'yunyan.research-dashboards.v1';
const dashboards: Ref<ResearchDashboardItem[]> = ref([]);
const activeDashboardId = ref<string | null>(null);
const storageError = ref<string | null>(null);
const activeDashboard = computed(() =>
  dashboards.value.find((item) => item.id === activeDashboardId.value) ?? null,
);
let initialized = false;

function seedDashboard(): ResearchDashboardItem {
  const now = new Date().toISOString();
  return {
    id: 'demo-q3-earnings',
    title: '示例：头部券商/科技龙头季度业绩跟踪看板',
    subtitle: 'Q3 业绩观察 · 离线演示 · 全部为虚构数据',
    refreshSeconds: 0,
    lastRefreshedAt: now,
    pinnedAt: now,
    tags: ['季度财报', '券商', '科技'],
    htmlContent: `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>季度业绩跟踪 · 演示</title><style>
*{box-sizing:border-box}body{margin:0;background:#f5f7fa;color:#1c293b;font:14px/1.6 system-ui,sans-serif;padding:32px}
header{margin-bottom:24px}h1{font-size:24px;margin:6px 0}h2{font-size:16px;margin:0 0 16px}p{margin:4px 0;color:#627086}
.eyebrow{color:#315caa;letter-spacing:2px;font-size:12px}.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:24px 0}
.card,section{background:#fff;border:1px solid #e1e7ef;border-radius:12px;padding:20px}.value{font-size:30px;font-weight:650;font-variant-numeric:tabular-nums}.unit{font-size:13px;color:#627086}.delta{color:#315caa;font-size:12px}
.table-wrap{overflow-x:auto}table{border-collapse:collapse;width:100%;white-space:nowrap;font-variant-numeric:tabular-nums}th,td{text-align:right;padding:14px 16px;border-bottom:1px solid #edf0f5}th{font-size:12px;color:#627086;font-weight:500;background:#f8fafc}th:first-child,td:first-child{text-align:left}tfoot td{font-size:12px;color:#627086}footer{font-size:12px;color:#627086;margin-top:20px}
@media(max-width:640px){body{padding:16px}.kpis{grid-template-columns:1fr}h1{font-size:20px}}
</style></head><body><header><div class="eyebrow">RESEARCH MONITOR / Q3</div><h1>头部券商 / 科技龙头季度业绩</h1><p>观察增长质量、盈利能力与估值差异</p></header>
<div class="kpis"><article class="card"><p>样本营业收入</p><div class="value">1,860 <span class="unit">亿元</span></div><div class="delta">同比 +12.0% · 三家样本合计</div></article><article class="card"><p>样本归母净利润</p><div class="value">372 <span class="unit">亿元</span></div><div class="delta">净利率 20.0%</div></article><article class="card"><p>跟踪样本</p><div class="value">3 <span class="unit">家</span></div><div class="delta">1 家券商 · 2 家科技企业</div></article></div>
<section><h2>收入、利润与估值拆解</h2><div class="table-wrap"><table><thead><tr><th>样本企业</th><th>营收 / 亿元</th><th>同比</th><th>归母净利 / 亿元</th><th>净利率</th><th>PE / TTM</th><th>PB / MRQ</th></tr></thead><tbody><tr><td>示例券商 A</td><td>360</td><td>+8.0%</td><td>90</td><td>25.0%</td><td>14.2×</td><td>1.3×</td></tr><tr><td>示例科技 B</td><td>900</td><td>+15.0%</td><td>198</td><td>22.0%</td><td>24.8×</td><td>4.6×</td></tr><tr><td>示例科技 C</td><td>600</td><td>+10.2%</td><td>84</td><td>14.0%</td><td>31.5×</td><td>3.8×</td></tr></tbody><tfoot><tr><td colspan="7">金额单位：人民币亿元。估值为虚构时点示意，不用于横向投资评级。</td></tr></tfoot></table></div></section>
<footer>演示数据，非真实公司财报或投资建议。手动刷新仅重新展示此离线样例，不获取行情。</footer></body></html>`,
  };
}

function isDashboard(value: unknown): value is ResearchDashboardItem {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string' && item.id.length > 0
    && typeof item.title === 'string' && item.title.trim().length > 0
    && (item.subtitle === undefined || typeof item.subtitle === 'string')
    && (item.sourcePath === undefined || typeof item.sourcePath === 'string')
    && (item.htmlContent === undefined || typeof item.htmlContent === 'string')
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
    }));
    storageError.value = null;
  } catch (error) {
    storageError.value = `看板保存失败，本次更改仅保留在内存中：${String(error)}`;
  }
}

watch([dashboards, activeDashboardId], persist, { deep: true, flush: 'sync' });

function initialize(): void {
  if (initialized) return;
  let items = [seedDashboard()];
  let selectedId: string | null = items[0]!.id;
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
        || (state.activeDashboardId !== null && typeof state.activeDashboardId !== 'string')) {
        throw new Error('看板存储字段无效');
      }
      items = state.dashboards;
      selectedId = items.find((item) => item.id === state.activeDashboardId)?.id ?? items[0]?.id ?? null;
    }
  } catch (error) {
    storageError.value = `无法读取已保存的看板，已载入离线示例：${String(error)}`;
  }
  dashboards.value = items;
  activeDashboardId.value = selectedId;
  initialized = true;
  if (shouldPersist) persist();
}

function addDashboard(input: {
  title: string;
  subtitle?: string;
  sourcePath?: string;
  htmlContent?: string;
  tags?: string[];
}): ResearchDashboardItem {
  initialize();
  const sourcePath = input.sourcePath?.trim() || undefined;
  const existing = sourcePath ? dashboards.value.find((item) => item.sourcePath === sourcePath) : undefined;
  if (existing) {
    activeDashboardId.value = existing.id;
    return existing;
  }
  const title = input.title.trim();
  if (!title) throw new Error('看板标题不能为空');
  const now = new Date().toISOString();
  const item: ResearchDashboardItem = {
    ...input,
    title,
    sourcePath,
    id: uuid(),
    refreshSeconds: 0,
    lastRefreshedAt: now,
    pinnedAt: now,
    tags: [...(input.tags ?? [])],
  };
  dashboards.value.push(item);
  activeDashboardId.value = item.id;
  return dashboards.value.find((dashboard) => dashboard.id === item.id)!;
}

function removeDashboard(id: string): void {
  dashboards.value = dashboards.value.filter((item) => item.id !== id);
  if (activeDashboardId.value === id) activeDashboardId.value = dashboards.value[0]?.id ?? null;
}

function selectDashboard(id: string): void {
  if (dashboards.value.some((item) => item.id === id)) activeDashboardId.value = id;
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
  storageError.value = null;
}

export function useDashboards() {
  initialize();
  return {
    dashboards,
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
