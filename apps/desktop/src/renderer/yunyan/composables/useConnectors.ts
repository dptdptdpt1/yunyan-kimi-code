import { ref } from 'vue';
import { getClientApi } from '@moonshot-ai/app-client/client';
import type { AppMcpAuthState, AppMcpServer, AppMcpServerInput } from '@moonshot-ai/app-core/api';

function message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export interface ConnectorTemplate {
  id: string;
  name: string;
  title: string;
  description: string;
  glyph: string;
  color: string;
  vendor: string;
  auth: { kind: 'key'; label: string; placeholder: string; helpUrl: string } | { kind: 'oauth' };
  build: (key: string) => AppMcpServerInput;
}

export const CONNECTOR_TEMPLATES: readonly ConnectorTemplate[] = [
  {
    id: 'bailian-websearch', name: 'bailian-websearch', title: '百炼联网搜索', vendor: '阿里云百炼',
    description: '实时搜索新闻、公告和网页资讯', glyph: '搜', color: '#FF6A00',
    auth: { kind: 'key', label: '百炼 API Key', placeholder: 'sk-…', helpUrl: 'https://bailian.console.aliyun.com/' },
    build: (key) => ({ name: 'bailian-websearch', transport: 'http', url: 'https://dashscope.aliyuncs.com/api/v1/mcps/WebSearch/mcp', headers: { Authorization: `Bearer ${key}` } }),
  },
  {
    id: 'amap', name: 'amap', title: '高德地图', vendor: '高德开放平台',
    description: '地点检索、周边查询与路线规划', glyph: '图', color: '#1E6FFF',
    auth: { kind: 'key', label: '高德 Web 服务 Key', placeholder: '在高德控制台创建的 Web 服务 Key', helpUrl: 'https://console.amap.com/dev/key/app' },
    build: (key) => ({ name: 'amap', transport: 'http', url: `https://mcp.amap.com/mcp?key=${encodeURIComponent(key)}`, headers: {} }),
  },
  {
    id: 'notion', name: 'notion', title: 'Notion', vendor: 'Notion',
    description: '读取和整理 Notion 中的研究笔记与资料库', glyph: 'N', color: '#191919',
    auth: { kind: 'oauth' },
    build: () => ({ name: 'notion', transport: 'http', url: 'https://mcp.notion.com/mcp', headers: {}, oauth: true }),
  },
];

const AUTHORIZATION_TIMEOUT_MS = 5 * 60 * 1000;

export function useConnectors() {
  const servers = ref<AppMcpServer[]>([]);
  const authorizing = ref(new Set<string>());
  const authStatuses = ref(new Map<string, AppMcpAuthState>());
  const loading = ref(false);
  const error = ref('');

  async function refresh(): Promise<void> {
    loading.value = true;
    error.value = '';
    try {
      const [list, auth] = await Promise.all([getClientApi().listMcpServers(), getClientApi().getMcpAuthStatuses()]);
      servers.value = list;
      authStatuses.value = new Map(auth.map((item) => [item.name, item.authStatus]));
    } catch (reason) {
      error.value = `连接器列表加载失败：${message(reason)}`;
    } finally {
      loading.value = false;
    }
  }

  async function add(input: AppMcpServerInput): Promise<void> {
    try {
      servers.value = await getClientApi().addMcpServer(input);
    } catch (reason) {
      throw new Error(`添加失败：${message(reason)}`, { cause: reason });
    }
    void refresh();
  }

  async function addMany(inputs: AppMcpServerInput[]): Promise<void> {
    for (const [index, input] of inputs.entries()) {
      try {
        servers.value = await getClientApi().addMcpServer(input);
      } catch (reason) {
        const done = inputs.slice(0, index).map((item) => item.name);
        throw new Error(`添加“${input.name}”失败：${message(reason)}${done.length ? `（已添加：${done.join('、')}）` : ''}`, { cause: reason });
      }
    }
    void refresh();
  }

  async function authorize(name: string): Promise<void> {
    if (authorizing.value.has(name)) return;
    authorizing.value = new Set([...authorizing.value, name]);
    try {
      const begin = await getClientApi().beginMcpAuth({ source: 'global', name });
      if (begin.status === 'authorization-required') {
        openMarket(begin.authorizationUrl);
        await getClientApi().completeMcpAuth({ flowId: begin.flowId, timeoutMs: AUTHORIZATION_TIMEOUT_MS });
      }
    } catch (reason) {
      throw new Error(`授权失败：${message(reason)}`, { cause: reason });
    } finally {
      authorizing.value = new Set([...authorizing.value].filter((item) => item !== name));
      void refresh();
    }
  }

  function openMarket(url: string): void {
    void (window as Window & { kimiDesktop?: { openExternal: (target: string) => Promise<void> } }).kimiDesktop?.openExternal(url);
  }

  async function remove(name: string): Promise<void> {
    try {
      servers.value = await getClientApi().removeMcpServer(name);
    } catch (reason) {
      throw new Error(`删除失败：${message(reason)}`, { cause: reason });
    }
  }

  return { servers, authStatuses, authorizing, loading, error, refresh, add, addMany, remove, authorize, openMarket };
}

export const CONNECTOR_MARKETS = [
  { label: '魔搭 MCP 广场', url: 'https://modelscope.cn/mcp' },
  { label: 'MCP Registry', url: 'https://registry.modelcontextprotocol.io' },
  { label: 'mcp.so', url: 'https://mcp.so' },
] as const;

function stringRecord(value: unknown, label: string): Record<string, string> {
  if (value === undefined) return {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${label} 必须是对象`);
  const entries = Object.entries(value);
  if (!entries.every(([, item]) => typeof item === 'string')) throw new Error(`${label} 的值必须是字符串`);
  return Object.fromEntries(entries) as Record<string, string>;
}

export function parseMcpServersJson(text: string): AppMcpServerInput[] {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch (reason) {
    throw new Error(`JSON 格式有误：${message(reason)}`, { cause: reason });
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('JSON 顶层必须是对象');
  const root = parsed as Record<string, unknown>;
  const servers = root['mcpServers'] ?? root['servers'] ?? root;
  if (typeof servers !== 'object' || servers === null || Array.isArray(servers)) throw new Error('mcpServers 必须是对象');
  const entries = Object.entries(servers);
  if (!entries.length) throw new Error('没有找到任何连接器配置');
  return entries.map(([name, raw]) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(`连接器“${name}”的配置必须是对象`);
    const config = raw as Record<string, unknown>;
    if (typeof config['command'] === 'string' && config['command'].trim()) {
      const args = config['args'] ?? [];
      if (!Array.isArray(args) || !args.every((item) => typeof item === 'string')) throw new Error(`连接器“${name}”的 args 必须是字符串数组`);
      return { name, transport: 'stdio', command: config['command'], args, env: stringRecord(config['env'], `连接器“${name}”的 env`) };
    }
    const url = config['url'] ?? config['serverUrl'];
    if (typeof url !== 'string' || !/^https?:\/\//.test(url)) throw new Error(`连接器“${name}”缺少 command 或 http(s) 的 url`);
    const kind = config['type'] ?? config['transport'];
    return { name, transport: kind === 'sse' ? 'sse' : 'http', url, headers: stringRecord(config['headers'], `连接器“${name}”的 headers`) };
  });
}
