export interface McpMarketParam {
  name: string;
  location: 'header' | 'env' | 'query';
  description: string;
  required: boolean;
}

export type McpMarketPlan =
  | { kind: 'remote'; serverName: string; transport: 'http' | 'sse'; url: string; headers: Record<string, string>; params: McpMarketParam[] }
  | { kind: 'local'; serverName: string; command: string; args: string[]; env: Record<string, string>; runtime: string; params: McpMarketParam[] }
  | { kind: 'unsupported'; reason: string };

export interface McpMarketSummary {
  id: string;
  name: string;
  description: string;
  publisher: string;
  logoUrl?: string;
  tags: string[];
  pageUrl: string;
}

export interface McpMarketItem extends McpMarketSummary {
  readme: string;
  plan: McpMarketPlan;
}

export interface McpMarketQuery {
  search: string;
  category: string;
  page: number;
}

export interface McpMarketPage {
  items: McpMarketSummary[];
  total: number;
  page: number;
  hasMore: boolean;
}

export type McpMarketServerInput =
  | { name: string; transport: 'stdio'; command: string; args: string[]; env: Record<string, string> }
  | { name: string; transport: 'http' | 'sse'; url: string; headers: Record<string, string> };

export const MCP_MARKET_CATEGORIES = [
  { value: '', label: '全部分类' },
  { value: 'finance', label: '金融' },
  { value: 'research-and-data', label: '研究与数据' },
  { value: 'search', label: '搜索' },
  { value: 'knowledge-and-memory', label: '知识与记忆' },
  { value: 'communication', label: '沟通协作' },
  { value: 'file-systems', label: '文件' },
  { value: 'browser-automation', label: '浏览器' },
  { value: 'location-services', label: '地图位置' },
  { value: 'calendar-management', label: '日程' },
  { value: 'developer-tools', label: '开发工具' },
  { value: 'other', label: '其他' },
] as const;

const RUNTIMES: Record<string, string> = {
  npx: 'Node.js', node: 'Node.js', pnpm: 'Node.js', bunx: 'Bun', bun: 'Bun',
  uvx: 'uv', uv: 'uv', python: 'Python', python3: 'Python', docker: 'Docker', deno: 'Deno',
};
const PLACEHOLDER = /\$\{([A-Za-z_][A-Za-z0-9_-]*)\}/g;
const MACHINE_PATH = /^(\/|~\/|[A-Za-z]:[\\/])|\/path\/to\b|<[^>]+>/;

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function stringMap(value: unknown): Record<string, string> {
  return Object.fromEntries(Object.entries(record(value) ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

function readParams(value: unknown): McpMarketParam[] {
  const params: McpMarketParam[] = [];
  for (const raw of Object.values(record(value) ?? {})) {
    const param = record(raw);
    const location = param?.['in'];
    const name = param?.['name'];
    if (typeof name !== 'string' || !name || (location !== 'header' && location !== 'env' && location !== 'query')) continue;
    params.push({ name, location, description: typeof param?.['description'] === 'string' ? param['description'] : '', required: param?.['required'] === true });
  }
  return params;
}

function withPlaceholders(params: McpMarketParam[], texts: string[]): McpMarketParam[] {
  const known = new Set(params.map((param) => param.name));
  const extra = [...new Set(texts.flatMap((text) => [...text.matchAll(PLACEHOLDER)].map((match) => match[1]!)))]
    .filter((name) => !known.has(name))
    .map((name): McpMarketParam => ({ name, location: 'env', description: '', required: true }));
  return [...params, ...extra];
}

function transportOf(value: unknown): 'http' | 'sse' {
  return typeof value === 'string' && value.toLowerCase().replace(/[^a-z]/g, '') === 'sse' ? 'sse' : 'http';
}

function remotePlan(serverName: string, config: Record<string, unknown>, fallbackType: unknown, params: McpMarketParam[]): McpMarketPlan | undefined {
  const url = config['url'];
  if (typeof url === 'string' && /^https?:\/\//.test(url)) {
    const headers = stringMap(config['headers']);
    return { kind: 'remote', serverName, transport: transportOf(config['type'] ?? fallbackType), url, headers, params: withPlaceholders(params, [url, ...Object.values(headers)]) };
  }
  const args = strings(config['args']);
  const bridge = args.indexOf('mcp-remote');
  if (bridge < 0) return undefined;
  const target = args.slice(bridge + 1).find((arg) => /^https?:\/\//.test(arg));
  if (!target) return undefined;
  const headers: Record<string, string> = {};
  args.forEach((arg, index) => {
    if (arg !== '--header') return;
    const pair = args[index + 1] ?? '';
    const split = pair.indexOf(':');
    if (split > 0) headers[pair.slice(0, split).trim()] = pair.slice(split + 1).trim();
  });
  const transport = /\/sse\/?(\?|$)/.test(target) ? 'sse' : 'http';
  return { kind: 'remote', serverName, transport, url: target, headers, params: withPlaceholders(params, [target, ...Object.values(headers)]) };
}

function localPlan(serverName: string, config: Record<string, unknown>, params: McpMarketParam[]): McpMarketPlan {
  const command = config['command'];
  if (typeof command !== 'string' || !command) return { kind: 'unsupported', reason: '没有提供启动命令' };
  const runtime = RUNTIMES[command];
  if (!runtime) return { kind: 'unsupported', reason: `启动命令“${command}”不是通用运行环境，可能依赖作者本机` };
  const args = strings(config['args']);
  const env = stringMap(config['env']);
  if (args.some((arg) => MACHINE_PATH.test(arg))) return { kind: 'unsupported', reason: '配置里写着作者本机的路径，需要按说明手动调整后再添加' };
  return { kind: 'local', serverName, command, args, env, runtime, params: withPlaceholders(params, [...args, ...Object.values(env)]) };
}

export function planMcpMarketServer(serverConfig: unknown): McpMarketPlan {
  const configs = Array.isArray(serverConfig) ? serverConfig.map(record).filter((item) => item !== undefined) : [];
  const candidates: McpMarketPlan[] = [];
  for (const config of configs) {
    const params = readParams(config['parameters']);
    for (const [serverName, raw] of Object.entries(record(config['mcpServers']) ?? {})) {
      const server = record(raw);
      if (!server) continue;
      candidates.push(remotePlan(serverName, server, config['transport'], params) ?? localPlan(serverName, server, params));
    }
  }
  return candidates.find((plan) => plan.kind === 'remote')
    ?? candidates.find((plan) => plan.kind === 'local')
    ?? candidates[0]
    ?? { kind: 'unsupported', reason: '没有提供连接配置' };
}

export function mcpMarketServerName(plan: McpMarketPlan): string | undefined {
  if (plan.kind === 'unsupported') return undefined;
  return plan.serverName.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'mcp-server';
}

export function buildMcpMarketServerInput(plan: McpMarketPlan, values: Record<string, string>): McpMarketServerInput {
  if (plan.kind === 'unsupported') throw new Error(plan.reason);
  const filled = Object.fromEntries(plan.params.map((param) => [param.name, values[param.name]?.trim() ?? '']));
  const missing = plan.params.find((param) => param.required && !filled[param.name]);
  if (missing) throw new Error(`请填写 ${missing.name}`);
  const substitute = (text: string) => text.replace(PLACEHOLDER, (match, name: string) => filled[name] || match);
  const unresolved = (texts: string[]) => texts.flatMap((text) => [...substitute(text).matchAll(PLACEHOLDER)].map((match) => match[1]!));
  const name = mcpMarketServerName(plan)!;
  if (plan.kind === 'remote') {
    const url = new URL(substitute(plan.url));
    const headers = Object.fromEntries(Object.entries(plan.headers).map(([key, value]) => [key, substitute(value)]));
    for (const param of plan.params) {
      const value = filled[param.name];
      if (!value) continue;
      if (param.location === 'header') headers[param.name] = value;
      if (param.location === 'query' && !plan.url.includes(`\${${param.name}}`)) url.searchParams.set(param.name, value);
    }
    const pending = unresolved([url.toString(), ...Object.values(headers)]);
    if (pending.length) throw new Error(`请填写 ${pending[0]}`);
    return { name, transport: plan.transport, url: url.toString(), headers };
  }
  const args = plan.args.map(substitute);
  const env = Object.fromEntries(Object.entries(plan.env).map(([key, value]) => [key, substitute(value)]));
  for (const param of plan.params) {
    if (param.location === 'env' && filled[param.name]) env[param.name] = filled[param.name]!;
  }
  const pending = unresolved([...args, ...Object.values(env)]);
  if (pending.length) throw new Error(`请填写 ${pending[0]}`);
  return { name, transport: 'stdio', command: plan.command, args, env };
}
