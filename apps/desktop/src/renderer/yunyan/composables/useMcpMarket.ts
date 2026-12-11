import { reactive, ref } from 'vue';
import type { McpMarketItem, McpMarketPage, McpMarketQuery, McpMarketSummary } from '../../../shared/mcp-market';

interface McpMarketBridge {
  searchMcpMarket: (query: McpMarketQuery) => Promise<McpMarketPage>;
  getMcpMarketServer: (id: string) => Promise<McpMarketItem>;
}

export interface McpMarketDetail {
  loading: boolean;
  error: string;
  item?: McpMarketItem;
}

function bridge(): McpMarketBridge | undefined {
  return (window as Window & { kimiDesktop?: McpMarketBridge }).kimiDesktop;
}

function message(reason: unknown): string {
  const text = reason instanceof Error ? reason.message : String(reason);
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

export function useMcpMarket() {
  const available = typeof bridge()?.searchMcpMarket === 'function';
  const items = ref<McpMarketSummary[]>([]);
  const total = ref(0);
  const hasMore = ref(false);
  const loading = ref(false);
  const error = ref('');
  const loaded = ref(false);
  const details = reactive<Record<string, McpMarketDetail>>({});
  let page = 0;
  let current = { search: '', category: '' };
  let request = 0;

  async function fetchPage(next: number): Promise<void> {
    const api = bridge();
    if (!api) return;
    const id = ++request;
    loading.value = true;
    error.value = '';
    try {
      const result = await api.searchMcpMarket({ ...current, page: next });
      if (id !== request) return;
      items.value = next === 1 ? result.items : [...items.value, ...result.items.filter((item) => !items.value.some((existing) => existing.id === item.id))];
      total.value = result.total;
      hasMore.value = result.hasMore;
      page = result.page;
      loaded.value = true;
    } catch (reason) {
      if (id === request) error.value = message(reason);
    } finally {
      if (id === request) loading.value = false;
    }
  }

  function search(query: { search: string; category: string }): Promise<void> {
    current = { search: query.search.trim(), category: query.category };
    return fetchPage(1);
  }

  function loadMore(): Promise<void> {
    if (loading.value || !hasMore.value) return Promise.resolve();
    return fetchPage(page + 1);
  }

  async function openDetail(id: string, force = false): Promise<McpMarketDetail | undefined> {
    const api = bridge();
    if (!api) return undefined;
    const existing = details[id];
    if (existing && (existing.loading || (existing.item && !force))) return existing;
    const detail: McpMarketDetail = reactive({ loading: true, error: '' });
    details[id] = detail;
    try {
      detail.item = await api.getMcpMarketServer(id);
    } catch (reason) {
      detail.error = message(reason);
    } finally {
      detail.loading = false;
    }
    return detail;
  }

  return { available, items, total, hasMore, loading, error, loaded, details, search, loadMore, openDetail };
}
