import { planMcpMarketServer, type McpMarketItem, type McpMarketPage, type McpMarketQuery, type McpMarketSummary } from '../../shared/mcp-market';

const API = 'https://modelscope.cn/openapi/v1/mcp/servers';
const PAGE_SIZE = 20;
const REQUEST_TIMEOUT_MS = 20_000;

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

async function requestJson(fetchImpl: typeof fetch, url: string, init: RequestInit, label: string): Promise<Record<string, unknown>> {
  const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (response.status === 429) throw new Error(`${label}失败：魔搭请求太频繁，请稍后重试`);
  if (!response.ok) throw new Error(`${label}失败：HTTP ${response.status}`);
  const body = record(await response.json());
  if (body?.['success'] === false) throw new Error(`${label}失败：${text(body['message']) || '魔搭返回错误'}`);
  const data = record(body?.['data']);
  if (!data) throw new Error(`${label}失败：返回格式无效`);
  return data;
}

function localized(server: Record<string, unknown>, field: 'name' | 'description'): string {
  const zh = record(record(server['locales'])?.['zh']);
  return text(zh?.[field]) || (field === 'name' ? text(server['chinese_name']) : '') || text(server[field]);
}

function toSummary(server: Record<string, unknown>): McpMarketSummary {
  const id = text(server['id']);
  const tags = Array.isArray(server['tags']) ? server['tags'].filter((tag): tag is string => typeof tag === 'string') : [];
  const logo = text(server['logo_url']);
  return {
    id,
    name: localized(server, 'name') || id,
    description: localized(server, 'description') || tags.join('、'),
    publisher: text(server['publisher']) || text(server['author']) || id,
    ...(logo.startsWith('https://') ? { logoUrl: logo } : {}),
    tags,
    pageUrl: `https://modelscope.cn/mcp/servers/${id}`,
  };
}

export function createModelScopeMcpMarket(fetchImpl: typeof fetch = fetch) {
  const details = new Map<string, McpMarketItem>();

  return {
    async search(query: McpMarketQuery): Promise<McpMarketPage> {
      const page = Math.max(1, Math.floor(query.page));
      const data = await requestJson(fetchImpl, API, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filter: query.category ? { category: query.category } : {}, page_number: page, page_size: PAGE_SIZE, search: query.search.trim() }),
      }, '读取魔搭 MCP 广场');
      const list = data['mcp_server_list'];
      const total = data['total_count'];
      if (!Array.isArray(list) || typeof total !== 'number') throw new Error('读取魔搭 MCP 广场失败：返回格式无效');
      const items = list.map(record).filter((item): item is Record<string, unknown> => item !== undefined && text(item['id']) !== '').map(toSummary);
      return { items, total, page, hasMore: page * PAGE_SIZE < total };
    },

    async detail(id: string): Promise<McpMarketItem> {
      const cached = details.get(id);
      if (cached) return cached;
      const data = await requestJson(fetchImpl, `${API}/${id.split('/').map(encodeURIComponent).join('/')}`, {}, '读取 MCP 详情');
      const item: McpMarketItem = { ...toSummary({ id, ...data }), readme: text(data['readme']), plan: planMcpMarketServer(data['server_config']) };
      details.set(id, item);
      return item;
    },
  };
}
