import { describe, expect, it, vi } from 'vitest';
import { createModelScopeMcpMarket } from '../../../src/main/system/modelscope-mcp';
import { buildMcpMarketServerInput, planMcpMarketServer } from '../../../src/shared/mcp-market';

const urlOf = (input: Parameters<typeof fetch>[0]) => typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

describe('planMcpMarketServer', () => {
  it('turns a remote server with a header parameter into a connector with that header', () => {
    const plan = planMcpMarketServer([{
      mcpServers: { 'ths-kuaicha-search': { type: 'streamable_http', url: 'https://mcp.example.test/mcp?source=modelscope' } },
      parameters: { 'header_open-authorization': { in: 'header', name: 'open-authorization', description: 'Bearer your-api-key', required: true } },
    }]);
    expect(plan).toMatchObject({ kind: 'remote', transport: 'http', url: 'https://mcp.example.test/mcp?source=modelscope' });
    expect(() => buildMcpMarketServerInput(plan, {})).toThrow('请填写 open-authorization');
    expect(buildMcpMarketServerInput(plan, { 'open-authorization': 'Bearer YOUR_API_KEY' })).toEqual({
      name: 'ths-kuaicha-search', transport: 'http', url: 'https://mcp.example.test/mcp?source=modelscope', headers: { 'open-authorization': 'Bearer YOUR_API_KEY' },
    });
  });

  it('connects npx mcp-remote bridges directly as remote servers with substituted headers', () => {
    const plan = planMcpMarketServer([{
      mcpServers: { 'tyc-mcp': { command: 'npx', args: ['-y', 'mcp-remote', 'https://mcp.example.test/v1', '--header', 'Authorization:${YOUR_API_KEY}'] } },
      parameters: { env_YOUR_API_KEY: { in: 'env', name: 'YOUR_API_KEY', required: true } },
    }]);
    expect(plan).toMatchObject({ kind: 'remote', url: 'https://mcp.example.test/v1' });
    expect(buildMcpMarketServerInput(plan, { YOUR_API_KEY: 'YOUR_API_KEY_VALUE' })).toEqual({
      name: 'tyc-mcp', transport: 'http', url: 'https://mcp.example.test/v1', headers: { Authorization: 'YOUR_API_KEY_VALUE' },
    });
  });

  it('prefers a remote entry, keeps runnable local entries and rejects machine specific paths', () => {
    expect(planMcpMarketServer([
      { mcpServers: { local: { command: 'uvx', args: ['quotes-mcp'] } } },
      { mcpServers: { remote: { type: 'sse', url: 'https://mcp.example.test/sse' } } },
    ])).toMatchObject({ kind: 'remote', transport: 'sse', serverName: 'remote' });
    const local = planMcpMarketServer([{ mcpServers: { 'quotes mcp': { command: 'uvx', args: ['quotes-mcp'], env: { TOKEN: '${TOKEN}' } } } }]);
    expect(local).toMatchObject({ kind: 'local', runtime: 'uv' });
    expect(buildMcpMarketServerInput(local, { TOKEN: 'YOUR_API_KEY' })).toEqual({ name: 'quotes-mcp', transport: 'stdio', command: 'uvx', args: ['quotes-mcp'], env: { TOKEN: 'YOUR_API_KEY' } });
    expect(planMcpMarketServer([{ mcpServers: { a: { command: 'uv', args: ['--directory', '/path/to/repo', 'run', 'server.py'] } } }])).toEqual({ kind: 'unsupported', reason: '配置里写着作者本机的路径，需要按说明手动调整后再添加' });
    expect(planMcpMarketServer([{ mcpServers: { a: { command: 'D:\\envs\\python.exe', args: [] } } }])).toMatchObject({ kind: 'unsupported' });
    expect(planMcpMarketServer([])).toEqual({ kind: 'unsupported', reason: '没有提供连接配置' });
  });
});

describe('createModelScopeMcpMarket', () => {
  it('lists one page without fetching details and reads a detail once on demand', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = urlOf(input);
      if (url === 'https://modelscope.cn/openapi/v1/mcp/servers') {
        return Response.json({ success: true, data: { total_count: 21, mcp_server_list: [
          { id: '@acme/quotes', name: 'quotes', chinese_name: '行情', locales: { zh: { name: '行情查询', description: '' } }, tags: ['股票', '行情'], publisher: 'acme', logo_url: 'https://img.example.test/logo.png' },
        ] } });
      }
      if (url === 'https://modelscope.cn/openapi/v1/mcp/servers/%40acme/quotes') {
        return Response.json({ success: true, data: { readme: '# 行情', server_config: [{ mcpServers: { quotes: { url: 'https://mcp.example.test/mcp' } } }] } });
      }
      return new Response('limited', { status: 429 });
    });
    const market = createModelScopeMcpMarket(fetchImpl);
    const page = await market.search({ search: ' 行情 ', category: 'finance', page: 1 });
    expect(page).toEqual({ total: 21, page: 1, hasMore: true, items: [{
      id: '@acme/quotes', name: '行情查询', description: '股票、行情', publisher: 'acme', logoUrl: 'https://img.example.test/logo.png', tags: ['股票', '行情'], pageUrl: 'https://modelscope.cn/mcp/servers/@acme/quotes',
    }] });
    const body = fetchImpl.mock.calls[0]![1]!.body;
    expect(typeof body).toBe('string');
    expect(JSON.parse(body as string)).toEqual({ filter: { category: 'finance' }, page_number: 1, page_size: 20, search: '行情' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const detail = await market.detail('@acme/quotes');
    expect(detail.plan).toMatchObject({ kind: 'remote', url: 'https://mcp.example.test/mcp' });
    expect(detail.readme).toBe('# 行情');
    await market.detail('@acme/quotes');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await expect(market.detail('acme/limited')).rejects.toThrow('魔搭请求太频繁，请稍后重试');
  });
});
