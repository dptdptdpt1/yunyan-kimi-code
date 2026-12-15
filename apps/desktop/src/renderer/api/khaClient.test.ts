import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref, type EffectScope } from 'vue';
import { createKhaClient, createKhaSseParser, khaBalanceText, KHA_DEFAULT_ENVIRONMENT_ID, type KhaSseEvent, type KhaTrigger, type KhaTriggerInput } from './khaClient';
import { KhaError, isKhaAuthFailureText, khaErrorText, khaHttpError, retryKhaRateLimit } from './khaErrors';
import { useKhaTasks } from '../yunyan/composables/useKhaTasks';
import { resetKhaChatForTest, useKhaChat } from '../yunyan/composables/useKhaChat';
import { YUNYAN_ASSISTANT_CONFIG, YUNYAN_ASSISTANT_NAME } from '../yunyan/config/assistant';

vi.mock('../yunyan/composables/useKhaCatalog', () => ({
  useKhaCatalog: () => ({ loadCatalog: vi.fn().mockResolvedValue(undefined) }),
}));

const agents = [{ id: 'research', name: 'Research', description: 'Research agent', tags: ['finance'] }];
const session = { id: 'session-1', agent_id: 'research', status: 'idle' };
const artifact = { id: 'artifact-1', name: '报告.md', mime_type: 'text/markdown', size: 6, created_at: '2026-01-01' };
const scopes: EffectScope[] = [];

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolveValue, rejectValue) => {
    resolve = resolveValue;
    reject = rejectValue;
  });
  return { promise, resolve, reject };
}

function bodyText(init: RequestInit | undefined): string {
  return typeof init?.body === 'string' ? init.body : '';
}

function requestUrl(input: Parameters<typeof fetch>[0]) {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
}

function fixture() {
  const fetchImpl = vi.fn<typeof fetch>();
  const client = createKhaClient({ baseUrl: 'https://example.test/', apiKey: 'YOUR_API_KEY', fetchImpl });
  return { client, fetchImpl };
}

function sseResponse(chunks: Uint8Array[]) {
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
}

function startChat() {
  const scope = effectScope();
  scopes.push(scope);
  return scope.run(() => useKhaChat())!;
}

function streamEvent(type: string, data: Record<string, unknown>, id = '') {
  return new TextEncoder().encode(`${id ? `id: ${id}\n` : ''}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}

beforeEach(() => {
  resetKhaChatForTest();
  vi.stubEnv('VITE_KHA_API_KEY', '');
  vi.stubEnv('VITE_KHA_BASE_URL', '');
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  });
});

afterEach(() => {
  resetKhaChatForTest();
  for (const scope of scopes.splice(0)) scope.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('KHA client HTTP contract', () => {
  it('loads full plugin capabilities and exact versioned skill markdown', async () => {
    const { client, fetchImpl } = fixture();
    const plugin = { id: 'plugin/a', name: 'Data', skills: [{ name: 'Research', description: 'Research workflow' }], mcp_servers: [{ mcp_key: 'data', name: 'Data server', description: 'Query data', needs_oauth: true }] };
    fetchImpl.mockResolvedValueOnce(Response.json(plugin));
    expect(await client.getPlugin('plugin/a')).toEqual(plugin);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://example.test/v1/plugins/plugin%2Fa');
    fetchImpl.mockResolvedValueOnce(new Response('# Workflow\n\nFull instructions', { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } }));
    expect(await client.getSkillContent('skill/a', 'v 2')).toBe('# Workflow\n\nFull instructions');
    expect(fetchImpl.mock.calls[1]?.[0]).toBe('https://example.test/v1/skills/skill%2Fa/versions/v%202/content?format=markdown');
  });

  it('rejects invalid catalog content and surfaces access failures', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValueOnce(Response.json({ id: 'other', name: 'Other' }));
    await expect(client.getPlugin('target')).rejects.toThrow('插件详情格式无效');
    fetchImpl.mockResolvedValueOnce(Response.json({ id: 'target', name: 'Target', skills: [{}] }));
    await expect(client.getPlugin('target')).rejects.toThrow('插件详情格式无效');
    fetchImpl.mockResolvedValueOnce(new Response('<html>Sign in</html>', { headers: { 'Content-Type': 'text/html' } }));
    await expect(client.getSkillContent('target', '1')).rejects.toThrow('技能正文格式无效');
    fetchImpl.mockResolvedValueOnce(new Response('denied', { status: 403 }));
    await expect(client.getSkillContent('target', '1')).rejects.toThrow('KHA 403');
    await expect(client.getSkillContent('target', '')).rejects.toThrow('未提供技能版本');
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it.each([
    { dev: false, origin: 'app://renderer', baseUrl: 'https://api.moonshot.cn', injected: false, expected: 'app://renderer/__kha' },
    { dev: false, origin: 'app://renderer', baseUrl: 'https://api.moonshot.cn', injected: true, expected: 'https://api.moonshot.cn' },
    { dev: true, origin: 'http://localhost:5174', baseUrl: 'https://api.moonshot.cn', injected: false, expected: 'http://localhost:5174/__kha' },
    { dev: true, origin: 'https://localhost:5175', baseUrl: 'https://api.moonshot.cn/', injected: false, expected: 'https://localhost:5175/__kha' },
    { dev: true, origin: 'http://localhost:5174', baseUrl: 'https://api.moonshot.cn', injected: true, expected: 'https://api.moonshot.cn' },
    { dev: false, origin: 'http://localhost:5174', baseUrl: 'https://api.moonshot.cn', injected: false, expected: 'https://api.moonshot.cn' },
    { dev: true, origin: 'null', baseUrl: 'https://api.moonshot.cn', injected: false, expected: 'https://api.moonshot.cn' },
    { dev: true, origin: 'http://localhost:5174', baseUrl: 'https://example.test', injected: false, expected: 'https://example.test' },
  ])('routes browser requests with $dev / $origin / $baseUrl / injected=$injected', async ({ dev, origin, baseUrl, injected, expected }) => {
    vi.stubEnv('DEV', dev);
    vi.stubGlobal('window', { location: { origin } });
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ items: agents }));
    vi.stubGlobal('fetch', fetchImpl);
    const controller = new AbortController();
    const client = createKhaClient({ baseUrl, apiKey: 'YOUR_API_KEY', signal: controller.signal, ...(injected ? { fetchImpl } : {}) });
    await client.listAgents();
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(`${expected}/v1/agents`);
    expect(fetchImpl.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
    expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get('x-kimi-kha-proxy')).toBe(expected.startsWith('app://') ? '1' : null);
  });

  it.each(['listAgents', 'listEnvironments', 'listPlugins', 'listSkills', 'listSessions'] as const)('loads all pages through %s with encoded query parameters', async (method) => {
    const { client, fetchImpl } = fixture();
    const first = method === 'listSessions' ? session : { id: 'first', name: 'First' };
    const second = { ...first, id: 'second' };
    fetchImpl.mockResolvedValueOnce(Response.json({ items: [first], next_page_token: 'next / token' }))
      .mockResolvedValueOnce(Response.json({ items: [second] }));
    await expect(client[method]({ limit: 2, page_token: 'start' })).resolves.toEqual([first, second]);
    const resource = method.slice(4).toLowerCase();
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      `https://example.test/v1/${resource}?limit=2&page_token=start`,
      `https://example.test/v1/${resource}?limit=2&page_token=next+%2F+token`,
    ]);
  });

  it.each([undefined, { limit: 25 }])('loads normalized history with limit %j and preserves the stream cursor', async (opts) => {
    const { client, fetchImpl } = fixture();
    const event = { id: 'sevt-user', type: 'user.message', data: { content: [{ type: 'text', text: '历史问题' }] } };
    fetchImpl.mockResolvedValue(Response.json({ items: [{ ...event, created_at: '2026-01-01' }], stream_cursor: '1679' }));
    await expect(client.listSessionEvents('session / 1', opts)).resolves.toEqual({ items: [event], streamCursor: '1679' });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`https://example.test/v1/sessions/session%20%2F%201/events?page_size=${opts?.limit ?? 100}`);
    expect(init?.method).toBe('GET');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer YOUR_API_KEY');
    expect(new Headers(init?.headers).get('kimi-api-version')).toBe('2026-09-01-beta');
  });

  it('normalizes lifecycle history events without data to empty objects', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValue(Response.json({ items: [
      { id: 'sevt-model', type: 'agent.model_started' },
      { type: 'agent.thinking_started' },
      { id: 'sevt-message', type: 'agent.message_started' },
    ] }));
    await expect(client.listSessionEvents('s')).resolves.toEqual({ items: [
      { id: 'sevt-model', type: 'agent.model_started', data: {} },
      { type: 'agent.thinking_started', data: {} },
      { id: 'sevt-message', type: 'agent.message_started', data: {} },
    ] });
  });

  it('accepts empty history without a cursor and reports HTTP errors', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValueOnce(Response.json({ items: [] }))
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    await expect(client.listSessionEvents('s')).resolves.toEqual({ items: [] });
    await expect(client.listSessionEvents('s')).rejects.toThrow('KHA 503');
  });

  it.each([
    {}, { items: null }, { items: [], stream_cursor: 1679 },
    { items: [{ type: 'user.message', data: null }] },
    { items: [{ type: 'user.message', data: [] }] },
    { items: [{ type: 'agent.model_started', data: 'invalid' }] },
    { items: [{ type: 'agent.thinking_started', data: 0 }] },
    { items: [{ type: 'agent.message_started', data: false }] },
    { items: [{ type: 'user.message', data: {}, id: 1 }] },
    { items: [{ data: {} }] },
  ])('rejects malformed history %j', async (body) => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValue(Response.json(body));
    await expect(client.listSessionEvents('s')).rejects.toThrow('格式无效');
  });

  it('preserves the live catalog fields', async () => {
    const { client, fetchImpl } = fixture();
    const agent = { ...agents[0], scope: 'official', model: { id: 'model', provider: 'example' }, plugins: [{ plugin_id: 'p', version: '1' }], skills: [{ skill_id: 's' }] };
    const plugin = { id: 'p', name: 'finance', display_name: 'Finance', icon_url: 'https://example.test/icon', categories: ['finance'], keywords: ['research'], version: '1', scope: 'official', status: 'active' };
    const skill = { id: 's', name: 'research', display_name: 'Research', latest_version: '2', categories: ['finance'], scope: 'official', status: 'active' };
    const environment = { id: KHA_DEFAULT_ENVIRONMENT_ID, name: 'agent_toolset_20261101', description: 'Compatible', scope: 'official', build_status: 'ready' };
    for (const item of [agent, plugin, skill, environment]) fetchImpl.mockResolvedValueOnce(Response.json({ items: [item] }));
    await expect(client.listAgents()).resolves.toEqual([agent]);
    await expect(client.listPlugins()).resolves.toEqual([plugin]);
    await expect(client.listSkills()).resolves.toEqual([skill]);
    await expect(client.listEnvironments()).resolves.toEqual([environment]);
  });

  it('rejects invalid pagination and a missing environment', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValueOnce(Response.json({ items: agents, next_page_token: 'repeated' }));
    await expect(client.listAgents({ page_token: 'repeated' })).rejects.toThrow('分页标记无效');
    await expect(client.createSession({ agentId: 'research', environmentId: '' })).rejects.toThrow('environment_id');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it.each([agents, { items: agents }, { data: agents }, { agents }])('loads agents with required headers from %j', async (body) => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValue(Response.json(body));
    await expect(client.listAgents()).resolves.toEqual(agents);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://example.test/v1/agents');
    expect(init?.method).toBe('GET');
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe('Bearer YOUR_API_KEY');
    expect(headers.get('kimi-api-version')).toBe('2026-09-01-beta');
    expect(headers.get('Content-Type')).toBe('application/json');
  });

  it('uses the default base URL and accepts an explicit API version', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json([]));
    const client = createKhaClient({ baseUrl: '', apiKey: 'YOUR_API_KEY', apiVersion: 'test-version', fetchImpl });
    await client.listAgents();
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://api.moonshot.cn/v1/agents');
    expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get('kimi-api-version')).toBe('test-version');
  });

  it('creates a session with at most 16 vault bindings without changing the input', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValue(Response.json(session));
    const vaultIds = Array.from({ length: 20 }, (_, index) => `vault-${index}`);
    await expect(client.createSession({ agentId: 'research', environmentId: KHA_DEFAULT_ENVIRONMENT_ID, vaultIds })).resolves.toEqual(session);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://example.test/v1/sessions');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({
      agent_id: 'research',
      environment_id: KHA_DEFAULT_ENVIRONMENT_ID,
      resources: Array.from({ length: 16 }, (_, index) => ({ type: 'vault', vault_id: `vault-${index}` })),
    });
    expect(vaultIds).toHaveLength(20);
  });

  it('omits resources when no vaults are provided and sends exact user.message content', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValueOnce(Response.json(session)).mockResolvedValueOnce(Response.json({ event_id: 'event-1' }, { status: 202 }));
    await client.createSession({ agentId: 'research', environmentId: KHA_DEFAULT_ENVIRONMENT_ID });
    expect(JSON.parse(fetchImpl.mock.calls[0]?.[1]?.body as string)).toEqual({ agent_id: 'research', environment_id: KHA_DEFAULT_ENVIRONMENT_ID });
    await client.sendUserMessage('session/1', '请研究这家公司');
    const [url, init] = fetchImpl.mock.calls[1]!;
    expect(url).toBe('https://example.test/v1/sessions/session%2F1/events');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({
      events: [{ type: 'user.message', data: { content: [{ type: 'text', text: '请研究这家公司' }] } }],
    });
  });

  it('returns artifact metadata and downloadable bytes with the UTF-8 filename', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValueOnce(Response.json(artifact)).mockResolvedValueOnce(new Response('报告', {
      headers: {
        'Content-Type': 'text/markdown',
        'Content-Disposition': `attachment; filename="report.md"; filename*=UTF-8''${encodeURIComponent('报告.md')}`,
      },
    }));
    await expect(client.getArtifact('artifact/1')).resolves.toEqual(artifact);
    const result = await client.downloadArtifactContent('artifact/1');
    expect(result.contentType).toBe('text/markdown');
    expect(result.filename).toBe('报告.md');
    expect(result.blob).toBeInstanceOf(Blob);
    expect(await result.blob.text()).toBe('报告');
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      'https://example.test/v1/artifacts/artifact%2F1', 'https://example.test/v1/artifacts/artifact%2F1/content',
    ]);
    expect(fetchImpl.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
  });

  it.each(['attachment; filename="report.csv"', 'attachment; filename=report.csv'])('reads plain filenames: %s', async (disposition) => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValue(new Response('data', { headers: { 'Content-Disposition': disposition } }));
    expect((await client.downloadArtifactContent('artifact-1')).filename).toBe('report.csv');
  });

  it('surfaces HTTP and malformed response errors instead of returning empty data', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValueOnce(new Response('invalid key', { status: 401, statusText: 'Unauthorized' }))
      .mockResolvedValueOnce(Response.json({ unexpected: [] }))
      .mockResolvedValueOnce(Response.json({ id: 'missing-fields' }))
      .mockResolvedValueOnce(Response.json(null));
    await expect(client.listAgents()).rejects.toThrow('KHA 401 Unauthorized: invalid key');
    await expect(client.listAgents()).rejects.toThrow('Agent 列表格式无效');
    await expect(client.createSession({ agentId: 'research', environmentId: KHA_DEFAULT_ENVIRONMENT_ID })).rejects.toThrow('Session 格式无效');
    await expect(client.getArtifact('missing')).rejects.toThrow('Artifact 格式无效');
  });

  it('rejects a missing key and invalid base URL before making a request', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const client = createKhaClient({ baseUrl: '', apiKey: '', fetchImpl });
    await expect(client.listAgents()).rejects.toThrow('KIMI_API_KEY');
    expect(() => createKhaClient({ baseUrl: 'file:///tmp', apiKey: 'YOUR_API_KEY' })).toThrow('HTTP(S)');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(['错误粘贴内容', 'KEY，VALUE', 'KEY VALUE', 'KEY\nVALUE', 'KEY\tVALUE', 'KEY\u200bVALUE', 'KEY\u0000VALUE', 'KEY\u007fVALUE'])('rejects invalid credential characters without exposing the key: %s', (apiKey) => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect(() => createKhaClient({ baseUrl: 'https://example.test', apiKey, fetchImpl }))
      .toThrow('KIMI_API_KEY 包含非法字符。请粘贴有效密钥，不要包含中文、全角符号、空格或换行。');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('trims surrounding whitespace from valid credentials', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ items: [] }));
    const client = createKhaClient({ baseUrl: 'https://example.test', apiKey: ' \nYOUR_API_KEY\t ', fetchImpl });
    await client.listAgents();
    expect(new Headers(fetchImpl.mock.calls[0]![1]?.headers).get('Authorization')).toBe('Bearer YOUR_API_KEY');
  });
});

describe('KHA incremental SSE', () => {
  it('subscribes from now for a new stream without replaying prior errors', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValue(sseResponse([]));
    await client.streamSessionEvents('s', { onEvent: vi.fn() });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://example.test/v1/sessions/s/events/stream?cursor=now');
  });
  it('keeps flat tool call IDs separate from stream IDs and honors an explicit SSE ID', () => {
    const events: KhaSseEvent[] = [];
    const parser = createKhaSseParser((event) => events.push(event), 'previous');
    parser.push('event: agent.tool_use\ndata: {"id":"call-1","name":"search"}\n\n');
    parser.push('id: frame-id\nevent: message\ndata: {"id":"envelope-id","type":"agent.message","data":{"text":"联通"}}\n\n');
    expect(events).toEqual([
      { id: 'previous', type: 'agent.tool_use', data: { id: 'call-1', name: 'search' } },
      { id: 'frame-id', eventId: 'envelope-id', type: 'agent.message', data: { text: '联通' } },
    ]);
    expect(parser.lastEventId).toBe('frame-id');
  });

  it('keeps business event IDs separate from the resume cursor when frames have no ID', async () => {
    const { client, fetchImpl } = fixture();
    const envelopes = [
      { id: '1', type: 'session.status', data: { status: 'running' } },
      { id: '2', type: 'agent.thinking', data: { content: [{ type: 'thinking', thinking: '分析' }] } },
      { id: '3', type: 'agent.message', data: { content: [{ type: 'text', text: '联通' }] } },
      { id: '4', type: 'session.title_updated', data: { title: '联通研究' } },
      { id: '5', type: 'session.usage', data: { usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30 } } },
      { id: '6', type: 'session.status', data: { status: 'idle', stop_reason: { type: 'end_turn' } } },
    ];
    const wire = envelopes.map((envelope) => `data: ${JSON.stringify({ ...envelope, processed_at: '2026-01-01T00:00:00Z' })}\n\n`).join('');
    fetchImpl.mockResolvedValue(sseResponse(Array.from(new TextEncoder().encode(wire), (byte) => Uint8Array.of(byte))));
    const events: KhaSseEvent[] = [];
    await expect(client.streamSessionEvents('s', { lastEventId: 'previous', onEvent: (event) => events.push(event) }))
      .resolves.toEqual({ lastEventId: 'previous' });
    expect(events).toEqual(envelopes.map(({ id, ...event }) => ({ ...event, id: 'previous', eventId: id })));
  });

  it('parses multiline events across every byte boundary and returns the final event ID', async () => {
    const { client, fetchImpl } = fixture();
    const wire = '\uFEFF: heartbeat\r\n\r\n'
      + 'id: 1\r\nevent: session.status\r\ndata: {"status":\r\ndata: "running"}\r\n\r\n'
      + 'id: 2\nevent: agent.thinking\ndata: {"text":"分析中文😀"}\n\n'
      + 'id: 3\revent: agent.tool_use\rdata: {"name":"search"}\r\r'
      + 'id: 4\nevent: agent.message\ndata: {"content":[{"type":"text","text":"结论"}]}\n\n';
    const bytes = new TextEncoder().encode(wire);
    fetchImpl.mockResolvedValue(sseResponse(Array.from(bytes, (byte) => Uint8Array.of(byte))));
    const events: KhaSseEvent[] = [];
    const onOpen = vi.fn();
    await expect(client.streamSessionEvents('session/1', { lastEventId: '0', onEvent: (event) => events.push(event), onOpen }))
      .resolves.toEqual({ lastEventId: '4' });
    expect(onOpen).toHaveBeenCalledOnce();
    expect(events).toEqual([
      { id: '1', type: 'session.status', data: { status: 'running' } },
      { id: '2', type: 'agent.thinking', data: { text: '分析中文😀' } },
      { id: '3', type: 'agent.tool_use', data: { name: 'search' } },
      { id: '4', type: 'agent.message', data: { content: [{ type: 'text', text: '结论' }] } },
    ]);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://example.test/v1/sessions/session%2F1/events/stream');
    expect(init?.method).toBe('GET');
    expect(new Headers(init?.headers).get('Accept')).toBe('text/event-stream');
    expect(new Headers(init?.headers).get('Last-Event-ID')).toBe('0');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer YOUR_API_KEY');
  });

  it('inherits and resets IDs, ignores null IDs and comments, and resets event names', () => {
    const events: KhaSseEvent[] = [];
    const parser = createKhaSseParser((event) => events.push(event), 'previous');
    parser.push(': comment\nretry: 1000\nevent: agent.thinking\ndata: {}\n\n');
    parser.push('id: ignored\0id\ndata: {"type":"agent.message"}\n\n');
    parser.push('id\ndata: {}\n\n');
    expect(events.map(({ id, type }) => ({ id, type }))).toEqual([
      { id: 'previous', type: 'agent.thinking' }, { id: 'previous', type: 'agent.message' }, { id: '', type: 'message' },
    ]);
    expect(parser.lastEventId).toBe('');
  });

  it('does not dispatch incomplete events at EOF or invent an ID', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValue(sseResponse([new TextEncoder().encode('data: {}\n\ndata: {"unfinished":true}\n')]));
    const onEvent = vi.fn();
    await expect(client.streamSessionEvents('s', { onEvent })).resolves.toEqual({});
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ type: 'message', data: {} });
  });

  it.each(['data: invalid\n\n', 'data: []\n\n'])('rejects malformed event data: %s', async (wire) => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValue(sseResponse([new TextEncoder().encode(wire)]));
    await expect(client.streamSessionEvents('s', { onEvent: vi.fn() })).rejects.toThrow('KHA SSE');
  });

  it('rejects a non-SSE response and reports HTTP errors before opening', async () => {
    const { client, fetchImpl } = fixture();
    const onOpen = vi.fn();
    fetchImpl.mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(new Response('forbidden', { status: 403 }));
    await expect(client.streamSessionEvents('s', { onEvent: vi.fn(), onOpen })).rejects.toThrow('text/event-stream');
    await expect(client.streamSessionEvents('s', { onEvent: vi.fn(), onOpen })).rejects.toThrow('403');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('aborts a blocked reader and cancels its underlying stream', async () => {
    const { client, fetchImpl } = fixture();
    const cancel = vi.fn();
    fetchImpl.mockResolvedValue(new Response(new ReadableStream({ cancel }), { headers: { 'Content-Type': 'text/event-stream' } }));
    const controller = new AbortController();
    const opened = deferred<void>();
    const stream = client.streamSessionEvents('s', { signal: controller.signal, onEvent: vi.fn(), onOpen: () => opened.resolve() });
    const assertion = expect(stream).rejects.toMatchObject({ name: 'AbortError' });
    await opened.promise;
    controller.abort();
    await assertion;
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
  });

  it('does not fetch when already aborted', async () => {
    const { client, fetchImpl } = fixture();
    const controller = new AbortController();
    controller.abort();
    await expect(client.streamSessionEvents('s', { signal: controller.signal, onEvent: vi.fn() })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('handles cancellation from onOpen without dispatching buffered events', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValue(sseResponse([streamEvent('agent.message', { text: 'late' })]));
    const controller = new AbortController();
    const onEvent = vi.fn();
    await expect(client.streamSessionEvents('s', {
      signal: controller.signal, onEvent, onOpen: () => controller.abort(),
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(onEvent).not.toHaveBeenCalled();
  });
});

it('keeps a rate-limited conversation and ignores its replayed error when the user continues', async () => {
  let source!: ReadableStreamDefaultController<Uint8Array>;
  let round = 0;
  const failure = { id: 'failed-event', type: 'session.error', data: { error_type: 'rate_limited', message: 'The model is rate limited. Please retry shortly.' } };
  const fetchImpl = vi.fn<typeof fetch>(async input => {
    const url = requestUrl(input);
    if (url.endsWith('/sessions')) return Response.json(session);
    if (new URL(url).pathname.endsWith('/events/stream')) {
      return new Response(new ReadableStream<Uint8Array>({ start(controller) { source = controller; } }), { headers: { 'Content-Type': 'text/event-stream' } });
    }
    if (url.endsWith('/events')) {
      round += 1;
      source.enqueue(streamEvent('session.error', failure, 'cursor-error'));
      if (round === 2) {
        source.enqueue(streamEvent('session.status', { status: 'running' }, 'cursor-running'));
        source.enqueue(streamEvent('agent.message', { text: '接着上文完成分析' }, 'cursor-answer'));
        source.enqueue(streamEvent('session.status', { status: 'idle', stop_reason: { type: 'end_turn' } }, 'cursor-done'));
      }
      return new Response(null, { status: 202 });
    }
    throw new Error(`Unexpected URL ${url}`);
  });
  vi.stubGlobal('fetch', fetchImpl);
  const chat = startChat();
  chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
  chat.selectedAgentId.value = 'research';
  await chat.sendMessage('先分析我的材料');
  expect(chat.error.value).toContain('云端模型当前限流');
  expect(chat.sessionId.value).toBe(session.id);
  expect(round).toBe(1);
  await chat.sendMessage('继续');
  expect(chat.error.value).toBe('');
  expect(chat.messages.value.at(-1)?.text).toBe('接着上文完成分析');
  expect(chat.messages.value[0]?.text).toBe('先分析我的材料');
  expect(fetchImpl.mock.calls.filter(([input]) => requestUrl(input).endsWith('/sessions'))).toHaveLength(1);
  const streams = fetchImpl.mock.calls.filter(([input]) => new URL(requestUrl(input)).pathname.endsWith('/events/stream'));
  expect(new Headers(streams[1]?.[1]?.headers).get('Last-Event-ID')).toBe('cursor-error');
});

it('loads every history page and preserves a failed response after reopening the conversation', async () => {
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ items: [{ id: 'user', type: 'user.message', data: { text: '分析材料' } }], next_page_token: 'next/page', stream_cursor: 'first' }))
    .mockResolvedValueOnce(Response.json({ items: [{ id: 'error', type: 'session.error', data: { error_type: 'rate_limited', message: 'The model is rate limited.' } }], stream_cursor: 'last' }));
  vi.stubGlobal('fetch', fetchImpl);
  const chat = startChat();
  chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
  chat.sessions.value = [{ id: session.id, title: '分析材料', agentId: 'research', status: 'idle', updatedAt: '' }];
  await chat.selectSession(session.id);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(requestUrl(fetchImpl.mock.calls[1]![0])).toContain('page_token=next%2Fpage');
  expect(chat.messages.value.at(-1)?.error).toContain('云端模型当前限流');
  expect(chat.sessionId.value).toBe(session.id);
});

describe('KHA chat state', () => {
  it.each(['live', 'history'])('reads hosted tool envelopes and matches parallel results by ID in %s events', async (mode) => {
    const events = [
      { type: 'agent.tool_use', data: { tool_use: { id: 'read:1', name: 'read', input: { file_path: '/workspace/first.txt' } }, evaluated_permission: 'always_allow' } },
      { type: 'agent.tool_use', data: { tool_use: { id: 'read:2', name: 'read', input: { file_path: '/workspace/second.txt' } } } },
      { type: 'agent.tool_started', data: { tool_use: { id: 'read:2', name: 'read' } } },
      { type: 'agent.tool_result', data: { tool_result: { tool_use_id: 'read:2', content: [{ type: 'text', text: '第二个文件不可读' }], is_error: true } } },
      { type: 'agent.tool_result', data: { tool_result: { tool_use_id: 'read:1', content: [{ type: 'text', text: '第一个文件内容' }], is_error: false } } },
      { type: 'agent.message', data: { content: [{ type: 'text', text: '请确认研究范围。' }] } },
      { type: 'session.status', data: { status: 'idle', stop_reason: { type: 'end_turn' } } },
    ];
    let source!: ReadableStreamDefaultController<Uint8Array>;
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input);
      if (url.endsWith('/sessions')) return Response.json(session);
      if (url.endsWith('/events?page_size=100')) return Response.json({ items: [{ type: 'user.message', data: { content: [{ type: 'text', text: '研究公司' }] } }, ...events], stream_cursor: '7' });
      if (new URL(url).pathname.endsWith('/events/stream')) return new Response(new ReadableStream<Uint8Array>({ start(controller) { source = controller; } }), { headers: { 'Content-Type': 'text/event-stream' } });
      if (url.endsWith('/events')) {
        for (const [index, event] of events.entries()) source.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ id: String(index), ...event })}\n\n`));
        return new Response(null, { status: 202 });
      }
      throw new Error(`Unexpected URL ${url}`);
    }));
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.selectedAgentId.value = 'research';
    if (mode === 'live') await chat.sendMessage('研究公司');
    else {
      chat.sessions.value = [{ id: session.id, agentId: 'research', title: '研究公司', status: 'idle', updatedAt: '' }];
      await chat.selectSession(session.id);
    }
    expect(chat.error.value).toBe('');
    expect(chat.sessionStatus.value).toBe('idle');
    expect(chat.messages.value).toHaveLength(2);
    expect(chat.messages.value[1]).toMatchObject({ text: '请确认研究范围。', toolCalls: [
      { name: 'read', status: 'done', summary: '第一个文件内容' },
      { name: 'read', status: 'error', summary: '第二个文件不可读' },
    ] });
  });

  it.each([
    { type: 'agent.tool_use', data: { tool_use: { id: 'bad' } }, failure: '缺少名称' },
    { type: 'agent.tool_result', data: { tool_result: { content: [] } }, failure: '缺少调用标识' },
    { type: 'agent.tool_result', data: { tool_result: { tool_use_id: 'unknown', content: [] } }, failure: '找不到对应的工具调用' },
  ])('rejects malformed hosted tool events without guessing: $failure', async ({ type, data, failure }) => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(Response.json({ items: [
      { type: 'agent.tool_use', data: { tool_use: { id: 'read:1', name: 'read' } } },
      { type, data },
    ], stream_cursor: '2' })));
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.sessions.value = [{ id: session.id, agentId: 'research', title: '研究公司', status: 'idle', updatedAt: '' }];
    await chat.selectSession(session.id);
    expect(chat.error.value).toContain(failure);
  });

  it('shares cloud state after a consumer unmounts and loads empty remote history', async () => {
    vi.stubEnv('VITE_KHA_API_KEY', 'YOUR_API_KEY');
    vi.stubEnv('VITE_KHA_BASE_URL', 'https://example.test');
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ items: [
      { ...session, title: '已有研究', updated_at: '2026-01-02T00:00:00Z' },
    ] })).mockResolvedValueOnce(Response.json({ items: [], stream_cursor: '0' })));
    const first = startChat();
    await first.refreshSessions();
    expect(first.sessions.value).toEqual([{ id: session.id, title: '已有研究', agentId: 'research', updatedAt: '2026-01-02T00:00:00Z', status: 'idle' }]);
    scopes.at(-1)!.stop();
    const second = startChat();
    expect(second).toBe(first);
    await second.selectSession(session.id);
    expect(first.sessionId.value).toBe(session.id);
    expect(first.selectedAgentId.value).toBe('research');
    expect(first.sessionTitle.value).toBe('已有研究');
    expect(first.loadingHistory.value).toBe(false);
    expect(first.messages.value).toEqual([]);
    second.startNewSession();
    expect(first.sessionId.value).toBeNull();
    expect(first.sessions.value).toHaveLength(1);
  });

  it('starts a fresh catalog conversation even when the expert and prompt are unchanged', () => {
    const fetchImpl = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    const prompt = '分析公司的财务状况';
    for (let attempt = 0; attempt < 2; attempt += 1) {
      chat.sessionId.value = `previous-${attempt}`;
      chat.messages.value = [{ id: 'old', role: 'user', text: '之前的问题', thinking: '', toolCalls: [], artifacts: [] }];
      chat.draft.value = '旧草稿';
      chat.startCatalogConversation(prompt, 'research');
      expect(chat.sessionId.value).toBeNull();
      expect(chat.messages.value).toEqual([]);
      expect(chat.selectedAgentId.value).toBe('research');
      expect(chat.draft.value).toBe(prompt);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('replays multiple historical turns and continues with the stream cursor', async () => {
    const history = deferred<Response>();
    const usage = { input_tokens: 3747, output_tokens: 60, total_tokens: 3807 };
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input);
      if (url.endsWith('/events?page_size=100')) return history.promise;
      if (new URL(url).pathname.endsWith('/events/stream')) return new Response(new ReadableStream<Uint8Array>({ start(controller) { source = controller; } }), { headers: { 'Content-Type': 'text/event-stream' } });
      if (url.endsWith('/events')) {
        source.enqueue(streamEvent('agent.message', { content: [{ type: 'text', text: '续聊回答' }] }, '1680'));
        source.enqueue(streamEvent('session.status', { status: 'idle', stop_reason: { type: 'end_turn' } }, '1681'));
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.sessions.value = [{ id: session.id, agentId: 'research', title: '旧标题', status: 'idle', updatedAt: '' }];
    chat.messages.value = [{ id: 'old', role: 'user', text: '其他会话', thinking: '', toolCalls: [], artifacts: [] }];
    const loading = chat.selectSession(session.id);
    expect(chat.loadingHistory.value).toBe(true);
    expect(chat.sessionId.value).toBe(session.id);
    expect(chat.selectedAgentId.value).toBe('research');
    expect(chat.messages.value).toEqual([]);
    await chat.sendMessage('加载期间不发送');
    expect(fetchImpl).toHaveBeenCalledOnce();
    history.resolve(Response.json({ items: [
      { id: 'sevt-1', type: 'user.message', data: { content: [{ type: 'text', text: '问题一' }] } },
      { id: 'sevt-2', type: 'agent.thinking', data: { content: [{ type: 'thinking', thinking: '分析一' }] } },
      { id: 'sevt-3', type: 'agent.tool_use', data: { id: 'call', name: 'search' } },
      { id: 'sevt-4', type: 'agent.tool_result', data: { tool_call_id: 'call', summary: '找到资料' } },
      { id: 'sevt-5', type: 'agent.message', data: { content: [{ type: 'text', text: '回答一' }] } },
      { id: 'sevt-6', type: 'session.usage', data: { usage } },
      { id: 'sevt-7', type: 'session.status', data: { status: 'idle', stop_reason: { type: 'end_turn' } } },
      { id: 'sevt-8', type: 'user.message', data: { content: [{ type: 'text', text: '问题二' }] } },
      { id: 'sevt-9', type: 'agent.tool_use', data: { id: 'call', name: 'search' } },
      { id: 'sevt-10', type: 'agent.tool_result', data: { tool_call_id: 'call', is_error: true, summary: '检索失败' } },
      { id: 'sevt-11', type: 'agent.message', data: { delta: '回答' } },
      { id: 'sevt-12', type: 'agent.message', data: { delta: '二' } },
      { id: 'sevt-13', type: 'session.title_updated', data: { title: '历史标题' } },
      { id: 'sevt-14', type: 'session.status', data: { status: 'idle', stop_reason: { type: 'end_turn' } } },
    ], stream_cursor: '1679' }));
    await loading;
    expect(chat.loadingHistory.value).toBe(false);
    expect(chat.error.value).toBe('');
    expect(chat.messages.value).toMatchObject([
      { id: 'sevt-1', role: 'user', text: '问题一' },
      { role: 'assistant', text: '回答一', thinking: '分析一', toolCalls: [{ name: 'search', status: 'done', summary: '找到资料' }], usage },
      { id: 'sevt-8', role: 'user', text: '问题二' },
      { role: 'assistant', text: '回答二', toolCalls: [{ name: 'search', status: 'error', summary: '检索失败' }] },
    ]);
    expect(chat.sessionTitle.value).toBe('历史标题');
    expect(chat.lastUsage.value).toEqual(usage);
    expect(chat.sessionStatus.value).toBe('idle');
    await chat.sendMessage('继续');
    expect(chat.messages.value).toHaveLength(6);
    expect(chat.messages.value[5]?.text).toBe('续聊回答');
    const streamRequest = fetchImpl.mock.calls.find(([url]) => new URL(requestUrl(url)).pathname.endsWith('/events/stream'))!;
    expect(new Headers(streamRequest[1]?.headers).get('Last-Event-ID')).toBe('1679');
    expect(fetchImpl.mock.calls.some(([url]) => requestUrl(url).endsWith('/sessions'))).toBe(false);
  });

  it.each(['success', 'failure'] as const)('ignores stale history %s without clearing the next loading state', async (outcome) => {
    const old = deferred<Response>();
    const current = deferred<Response>();
    const fetchImpl = vi.fn<typeof fetch>().mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.sessions.value = ['old', 'current'].map((id) => ({ id, agentId: id, title: id, status: 'idle', updatedAt: '' }));
    const first = chat.selectSession('old');
    const second = chat.selectSession('current');
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    if (outcome === 'success') old.resolve(Response.json({ items: [
      { type: 'agent.message', data: { text: '过期回答' } },
      { type: 'session.title_updated', data: { title: '过期标题' } },
      { type: 'session.usage', data: { usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } },
    ], stream_cursor: 'old-cursor' }));
    else old.reject(new Error('过期错误'));
    await first;
    expect(chat.loadingHistory.value).toBe(true);
    expect(chat.sessionId.value).toBe('current');
    expect(chat.selectedAgentId.value).toBe('current');
    expect(chat.sessionTitle.value).toBe('current');
    expect(chat.lastUsage.value).toBeNull();
    expect(chat.messages.value).toEqual([]);
    expect(chat.error.value).toBe('');
    current.resolve(Response.json({ items: [{ type: 'agent.message', data: { text: '当前回答' } }], stream_cursor: 'new-cursor' }));
    await second;
    expect(chat.loadingHistory.value).toBe(false);
    expect(chat.messages.value.map((message) => message.text)).toEqual(['当前回答']);
  });

  it.each(['new session', 'catalog selection', 'config', 'dispose'] as const)('discards pending history after %s', async (action) => {
    const pending = deferred<Response>();
    const fetchImpl = vi.fn<typeof fetch>().mockReturnValue(pending.promise);
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.sessions.value = [{ id: session.id, agentId: 'research', title: '历史', status: 'idle', updatedAt: '' }];
    const loading = chat.selectSession(session.id);
    if (action === 'new session') chat.startNewSession();
    else if (action === 'catalog selection') chat.startCatalogConversation('请使用估值分析技能');
    else if (action === 'config') chat.saveConfig({ baseUrl: 'https://other.example.test', apiKey: 'OTHER_API_KEY' });
    else resetKhaChatForTest();
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    pending.resolve(Response.json({ items: [{ type: 'agent.message', data: { text: '过期回答' } }], stream_cursor: 'old-cursor' }));
    await loading;
    expect(chat.loadingHistory.value).toBe(false);
    expect(chat.messages.value).toEqual([]);
    expect(chat.error.value).toBe('');
  });

  it('reports history loading failures and allows reselecting the session to retry', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ items: [{ type: 'user.message', data: { text: '恢复的问题' } }] }));
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.sessions.value = [{ id: session.id, agentId: 'research', title: '历史', status: 'idle', updatedAt: '' }];
    await chat.selectSession(session.id);
    expect(chat.error.value).toMatch(/^无法加载云端会话历史：云端服务暂时不可用.*KHA 503/);
    expect(chat.loadingHistory.value).toBe(false);
    expect(chat.messages.value).toEqual([]);
    await chat.selectSession(session.id);
    expect(chat.error.value).toBe('');
    expect(chat.messages.value[0]?.text).toBe('恢复的问题');
  });

  it('reports history failures and discards a previous account history response', async () => {
    const history = deferred<Response>();
    const fetchImpl = vi.fn<typeof fetch>().mockReturnValueOnce(history.promise)
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    const loading = chat.refreshSessions();
    chat.saveConfig({ baseUrl: 'https://other.example.test', apiKey: 'OTHER_API_KEY' });
    history.resolve(Response.json({ items: [session] }));
    await loading;
    expect(chat.sessions.value).toEqual([]);
    await chat.refreshSessions();
    expect(chat.sessionsError.value).toContain('503');
    expect(chat.loadingSessions.value).toBe(false);
  });

  it('uses environment defaults and gives saved configuration priority', () => {
    vi.stubEnv('VITE_KHA_API_KEY', 'ENV_API_KEY');
    vi.stubEnv('VITE_KHA_BASE_URL', 'https://dev.example.test');
    const chat = startChat();
    expect(chat.apiKey.value).toBe('ENV_API_KEY');
    expect(chat.baseUrl.value).toBe('https://dev.example.test');
    expect(chat.selectedEnvironmentId.value).toBe(KHA_DEFAULT_ENVIRONMENT_ID);
    localStorage.setItem('yunyan.kha.config', JSON.stringify({ apiKey: 'SAVED_API_KEY', baseUrl: 'https://saved.example.test' }));
    resetKhaChatForTest();
    expect(startChat().apiKey.value).toBe('SAVED_API_KEY');
    expect(startChat().baseUrl.value).toBe('https://saved.example.test');
    localStorage.setItem('yunyan.kha.config', JSON.stringify({ apiKey: '' }));
    resetKhaChatForTest();
    expect(startChat().apiKey.value).toBe('');
  });

  it.each(['end_turn', 'error'] as const)('maps nested live events into chat state through %s', async (ending) => {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const usage = { input_tokens: 10, output_tokens: 20, total_tokens: 30 };
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input);
      if (url.endsWith('/sessions')) return Response.json(session);
      if (new URL(url).pathname.endsWith('/events/stream')) return new Response(new ReadableStream<Uint8Array>({ start(controller) { source = controller; } }), { headers: { 'Content-Type': 'text/event-stream' } });
      if (url.endsWith('/events')) {
        const events = [
          { type: 'session.status', data: { status: 'running' } },
          { type: 'agent.thinking', data: { content: [{ type: 'thinking', thinking: '分析中' }] } },
          { type: 'agent.tool_use', data: { id: 'call', name: 'search' } },
          { type: 'agent.tool_result', data: { tool_call_id: 'call', summary: '找到资料', artifacts: [{ artifact_id: artifact.id }] } },
          { type: 'agent.message', data: { content: [{ type: 'text', text: '联通' }] } },
          { type: 'session.title_updated', data: { title: '联通研究' } },
          { type: 'session.usage', data: { usage } },
          ending === 'end_turn'
            ? { type: 'session.status', data: { status: 'idle', stop_reason: { type: 'end_turn' } } }
            : { type: 'session.error', data: { error: { message: 'quota exhausted' } } },
        ];
        for (const [index, event] of events.entries()) {
          source.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ id: String(index), ...event })}\n\n`));
        }
        return Response.json({ event_id: 'accepted' }, { status: 202 });
      }
      if (url.endsWith(`/artifacts/${artifact.id}`)) return Response.json(artifact);
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.selectAgent('research');
    await chat.sendMessage('研究联通');
    expect(JSON.parse(fetchImpl.mock.calls[0]?.[1]?.body as string)).toEqual({ agent_id: 'research', environment_id: KHA_DEFAULT_ENVIRONMENT_ID });
    expect(chat.messages.value[1]).toMatchObject({ text: '联通', thinking: '分析中', toolCalls: [{ name: 'search', status: 'done', summary: '找到资料' }], artifacts: [artifact] });
    expect(chat.sessionTitle.value).toBe('联通研究');
    expect(chat.sessions.value[0]).toMatchObject({ id: session.id, title: '联通研究', agentId: 'research', status: ending === 'end_turn' ? 'idle' : 'error' });
    expect(chat.lastUsage.value).toEqual(usage);
    expect(chat.sending.value).toBe(false);
    expect(chat.sessionStatus.value).toBe(ending === 'end_turn' ? 'idle' : 'error');
    expect(chat.error.value).toMatch(ending === 'end_turn' ? /^$/ : /额度已用尽.*原始原因：quota exhausted$/);
    chat.selectAgent('another');
    expect(chat.sessionId.value).toBeNull();
    expect(chat.messages.value).toEqual([]);
    expect(chat.sessionTitle.value).toBe('');
    expect(chat.lastUsage.value).toBeNull();
  });

  it('shares saved settings with mounted chats, restores environment defaults, and reports invalid config', () => {
    vi.stubEnv('VITE_KHA_API_KEY', 'ENV_API_KEY');
    const chat = startChat();
    const settings = startChat();
    expect(chat.baseUrl.value).toBe('https://api.moonshot.cn');
    expect(settings.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' })).toBe(true);
    expect(chat.apiKey.value).toBe('YOUR_API_KEY');
    expect(chat.baseUrl.value).toBe('https://example.test');
    expect(startChat().apiKey.value).toBe('YOUR_API_KEY');
    expect(settings.resetConfigToDefault()).toBe(true);
    expect(chat.apiKey.value).toBe('ENV_API_KEY');
    expect(chat.baseUrl.value).toBe('https://api.moonshot.cn');
    expect(localStorage.getItem('yunyan.kha.config')).toBeNull();
    localStorage.setItem('yunyan.kha.config', '{broken');
    resetKhaChatForTest();
    expect(startChat().error.value).not.toBe('');
  });

  it('requires cloud credentials even when the saved preference was local', async () => {
    localStorage.setItem('yunyan.kha.config', JSON.stringify({ mode: 'local', apiKey: '' }));
    const fetchImpl = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    await chat.sendMessage('research');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(chat.error.value).toContain('KIMI_API_KEY');
  });

  it('does not preselect an expert when the catalog loads', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input) => Response.json({
      items: requestUrl(input).endsWith('/agents') ? [{ id: 'general', name: 'General' }, ...agents] : [],
    })));
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    await chat.refreshAgents();
    expect(chat.selectedAgentId.value).toBe('');
  });

  it('creates the assistant in the user project on the first message and reuses it afterwards', async () => {
    const official = [...agents, { id: 'default', name: 'Default', scope: 'official' }];
    const created = { id: 'agent-yunyan', scope: 'project', version: '1', ...YUNYAN_ASSISTANT_CONFIG };
    let stored: unknown[] = official;
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = requestUrl(input);
      const path = new URL(url).pathname;
      if (path === '/v1/agents' && init?.method === 'POST') { stored = [...official, created]; return Response.json(created); }
      if (path === '/v1/agents') return Response.json({ items: stored });
      if (path === '/v1/sessions') return Response.json({ ...session, agent_id: created.id });
      if (path.endsWith('/events/stream')) return new Response(new ReadableStream<Uint8Array>({ start(controller) { source = controller; } }), { headers: { 'Content-Type': 'text/event-stream' } });
      if (path.endsWith('/events')) {
        source.enqueue(streamEvent('agent.message', { text: '你好' }, '1'));
        source.enqueue(streamEvent('session.status', { status: 'idle', stop_reason: { type: 'end_turn' } }, '2'));
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    await chat.sendMessage('你好');
    const creations = fetchImpl.mock.calls.filter(([url, init]) => new URL(requestUrl(url)).pathname === '/v1/agents' && init?.method === 'POST');
    expect(creations).toHaveLength(1);
    expect(JSON.parse(creations[0]![1]!.body as string)).toEqual(YUNYAN_ASSISTANT_CONFIG);
    const sessionCreation = fetchImpl.mock.calls.find(([url]) => new URL(requestUrl(url)).pathname === '/v1/sessions');
    expect(JSON.parse(sessionCreation![1]!.body as string).agent_id).toBe('agent-yunyan');
    expect(chat.selectedAgentId.value).toBe('');
    expect(chat.agentName(chat.sessionAgentId.value)).toBe(YUNYAN_ASSISTANT_NAME);
    expect(chat.messages.value.at(-1)?.text).toBe('你好');
    chat.startNewSession();
    await chat.sendMessage('再来一次');
    expect(fetchImpl.mock.calls.filter(([url, init]) => new URL(requestUrl(url)).pathname === '/v1/agents' && init?.method === 'POST')).toHaveLength(1);
  });

  it('updates an outdated assistant with its stored version and reports a failed initialization', async () => {
    const outdated = { id: 'agent-yunyan', scope: 'project', version: '3', ...YUNYAN_ASSISTANT_CONFIG, system: '旧提示词' };
    let updateBody: unknown;
    let failCreate = false;
    let stored: unknown[] = [outdated];
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const path = new URL(requestUrl(input)).pathname;
      if (path === '/v1/agents/agent-yunyan' && init?.method === 'POST') {
        updateBody = JSON.parse(init.body as string);
        return Response.json({ ...outdated, ...YUNYAN_ASSISTANT_CONFIG, version: '4' });
      }
      if (path === '/v1/agents' && init?.method === 'POST' && failCreate) {
        return Response.json({ error: { type: 'exceeded_current_quota_error', message: 'Quota suspended or budget exhausted.' } }, { status: 429 });
      }
      if (path === '/v1/agents') return Response.json({ items: stored });
      if (path === '/v1/sessions') return new Response(null, { status: 500 });
      throw new Error(`Unexpected path ${path}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    await chat.sendMessage('你好');
    expect(updateBody).toEqual({ ...YUNYAN_ASSISTANT_CONFIG, version: 3 });
    stored = [];
    failCreate = true;
    chat.startNewSession();
    await chat.sendMessage('你好');
    expect(chat.error.value).toContain(`无法初始化${YUNYAN_ASSISTANT_NAME}`);
    expect(fetchImpl.mock.calls.filter(([url]) => new URL(requestUrl(url)).pathname === '/v1/sessions')).toHaveLength(1);
  });

  async function runHandoff(choice: 'accept' | 'decline') {
    const catalog = [
      { id: 'agent-yunyan', scope: 'project', ...YUNYAN_ASSISTANT_CONFIG },
      { id: 'panel', name: '分析面板', description: '多视角分析', multiagent: { agents: [{ id: 'child' }] } },
      { id: 'child', name: '子视角', description: '只给面板调用' },
      { id: 'ppt', name: 'PPT助手', description: '制作演示文稿' },
    ];
    const sentEvents: { session: string; event: Record<string, unknown> }[] = [];
    const sources = new Map<string, ReadableStreamDefaultController<Uint8Array>>();
    let sessionCount = 0;
    const toolUseId = (event: Record<string, unknown>) => (event.data as Record<string, unknown> | undefined)?.custom_tool_use_id;
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const path = new URL(requestUrl(input)).pathname;
      if (path === '/v1/agents') return Response.json({ items: catalog });
      if (path === '/v1/sessions') {
        sessionCount += 1;
        return Response.json({ id: `session-${sessionCount}`, agent_id: JSON.parse(init!.body as string).agent_id, status: 'idle' });
      }
      const id = /\/v1\/sessions\/([^/]+)\//.exec(path)?.[1] ?? '';
      if (path.endsWith('/events/stream')) return new Response(new ReadableStream<Uint8Array>({ start(controller) { sources.set(id, controller); } }), { headers: { 'Content-Type': 'text/event-stream' } });
      if (path.endsWith('/events')) {
        const event = JSON.parse(init!.body as string).events[0] as Record<string, unknown>;
        sentEvents.push({ session: id, event });
        const source = sources.get(id)!;
        if (id === 'session-1' && event.type === 'user.message') {
          source.enqueue(streamEvent('agent.custom_tool_use', { id: 'sevt-list', name: 'list_agents', input: {} }, '1'));
        } else if (id === 'session-1' && toolUseId(event) === 'sevt-list') {
          source.enqueue(streamEvent('agent.custom_tool_use', { id: 'sevt-handoff', name: 'handoff_to_agent', input: { agent_id: 'ppt', brief: '为季度复盘做 10 页 PPT', reason: 'PPT助手更擅长排版' } }, '2'));
          source.enqueue(streamEvent('session.status', { status: 'idle', stop_reason: { type: 'requires_action' } }, '3'));
        } else if (id === 'session-1' && toolUseId(event) === 'sevt-handoff' && choice === 'decline') {
          source.enqueue(streamEvent('agent.message', { text: '好的，我来做' }, '4'));
          source.enqueue(streamEvent('session.status', { status: 'idle', stop_reason: { type: 'end_turn' } }, '5'));
        } else if (id === 'session-2') {
          source.enqueue(streamEvent('agent.message', { text: '开始制作' }, '1'));
          source.enqueue(streamEvent('session.status', { status: 'idle', stop_reason: { type: 'end_turn' } }, '2'));
        }
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected path ${path}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    const turn = chat.sendMessage('帮我做季度复盘的 PPT');
    await vi.waitFor(() => expect(chat.messages.value.at(-1)?.handoff?.status).toBe('pending'));
    const listResult = sentEvents.find(({ event }) => toolUseId(event) === 'sevt-list')!.event;
    expect(listResult.type).toBe('user.custom_tool_result');
    const listed = JSON.parse((listResult.data as { content: { text: string }[] }).content[0]!.text) as { id: string }[];
    expect(listed.map((agent) => agent.id)).toEqual(['panel', 'ppt']);
    const card = chat.messages.value.at(-1)!;
    expect(card.handoff).toMatchObject({ agentId: 'ppt', agentName: 'PPT助手', brief: '为季度复盘做 10 页 PPT', reason: 'PPT助手更擅长排版' });
    expect(sentEvents.some(({ event }) => toolUseId(event) === 'sevt-handoff')).toBe(false);
    await chat.respondHandoff(card, choice === 'accept');
    await turn;
    const handoffResult = sentEvents.find(({ event }) => toolUseId(event) === 'sevt-handoff')!.event;
    const resultText = (handoffResult.data as { content: { text: string }[] }).content[0]!.text;
    return { chat, card, sentEvents, resultText, sessionCount: () => sessionCount };
  }

  it('answers the expert catalog and moves to a new conversation after the user accepts a handoff', async () => {
    const { chat, card, sentEvents, resultText } = await runHandoff('accept');
    expect(resultText).toContain('用户已同意转交');
    expect(card.handoff?.status).toBe('accepted');
    expect(card.error).toBeUndefined();
    expect(chat.sessionId.value).toBe('session-2');
    expect(chat.selectedAgentId.value).toBe('ppt');
    expect(chat.handoffFrom.value).toEqual({ sessionId: 'session-1', title: '帮我做季度复盘的 PPT' });
    expect(sentEvents.find(({ session: id }) => id === 'session-2')?.event).toMatchObject({ type: 'user.message', data: { content: [{ type: 'text', text: '为季度复盘做 10 页 PPT' }] } });
    expect(chat.messages.value.at(-1)?.text).toBe('开始制作');
  });

  it('keeps the assistant working in the same conversation when the user declines a handoff', async () => {
    const { chat, card, resultText, sessionCount } = await runHandoff('decline');
    expect(resultText).toContain('留在当前对话');
    expect(card.handoff?.status).toBe('declined');
    expect(chat.sessionId.value).toBe('session-1');
    expect(card.text).toBe('好的，我来做');
    expect(sessionCount()).toBe(1);
  });

  it('completes the five-step flow after SSE readiness, maps events, and exposes an artifact preview URL', async () => {
    const openedRequest = deferred<void>();
    const streamResponse = deferred<Response>();
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ start(controller) { source = controller; }, cancel });
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input);
      if (url.endsWith('/agents')) return Response.json({ items: agents });
      if (url.endsWith('/environments')) return Response.json({ items: [{ id: 'env-compatible', name: 'agent_toolset_20261101' }] });
      if (url.endsWith('/sessions')) return Response.json(session);
      if (new URL(url).pathname.endsWith('/events/stream')) {
        openedRequest.resolve();
        return streamResponse.promise;
      }
      if (url.endsWith('/events?page_size=100')) return Response.json({ items: [
        { type: 'user.message', data: { text: '研究公司' } },
        { type: 'agent.message', data: { text: '研究结论' } },
      ], stream_cursor: '7' });
      if (url.endsWith('/events')) {
        source.enqueue(streamEvent('session.status', { status: 'running' }, '1'));
        source.enqueue(streamEvent('agent.thinking', { text: '分析中' }, '2'));
        source.enqueue(streamEvent('agent.tool_use', { id: 'call-1', name: 'search' }, '3'));
        source.enqueue(streamEvent('agent.tool_result', { tool_call_id: 'call-1', summary: '找到资料' }, '4'));
        source.enqueue(streamEvent('agent.message', { delta: '研究' }, '5'));
        source.enqueue(streamEvent('agent.message', { delta: '结论', artifacts: [{ artifact_id: artifact.id }] }, '6'));
        source.enqueue(streamEvent('session.status', { status: 'completed' }, '7'));
        return new Response(null, { status: 204 });
      }
      if (url.endsWith(`/artifacts/${artifact.id}`)) return Response.json(artifact);
      if (url.endsWith('/content')) return new Response('报告', { headers: { 'Content-Type': 'text/markdown' } });
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:example');
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    await chat.refreshAgents();
    chat.selectedAgentId.value = 'research';
    expect(chat.selectedEnvironmentId.value).toBe('env-compatible');
    const turn = chat.sendMessage('研究公司');
    await openedRequest.promise;
    expect(fetchImpl.mock.calls.some(([url]) => requestUrl(url).endsWith('/events'))).toBe(false);
    streamResponse.resolve(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    await turn;
    expect(chat.messages.value).toHaveLength(2);
    expect(chat.messages.value[1]).toMatchObject({
      role: 'assistant', text: '研究结论', thinking: '分析中',
      toolCalls: [{ name: 'search', status: 'done', summary: '找到资料' }], artifacts: [artifact],
    });
    expect(chat.sessionStatus.value).toBe('completed');
    expect(chat.sending.value).toBe(false);
    expect(chat.error.value).toBe('');
    expect(chat.artifacts.value).toEqual([artifact]);
    expect(chat.sessions.value[0]).toMatchObject({ id: session.id, title: '研究公司', agentId: 'research', status: 'completed' });
    chat.startNewSession();
    await chat.selectSession(session.id);
    expect(chat.messages.value[1]?.text).toBe('研究结论');
    expect(chat.artifacts.value).toEqual([artifact]);
    expect(chat.loadingHistory.value).toBe(false);
    expect(cancel).toHaveBeenCalledOnce();
    await expect(chat.downloadArtifact(artifact)).resolves.toEqual({ name: artifact.name, contentType: 'text/markdown', objectUrl: 'blob:example', blob: expect.any(Blob) });
    expect(createUrl).toHaveBeenCalledOnce();
    resetKhaChatForTest();
    expect(revokeUrl).toHaveBeenCalledWith('blob:example');
  });

  it('does not send after cancelling session creation or let a late response restore the old session', async () => {
    const created = deferred<Response>();
    const fetchImpl = vi.fn<typeof fetch>().mockReturnValue(created.promise);
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.selectedAgentId.value = 'research';
    const turn = chat.sendMessage('research');
    chat.startNewSession();
    created.resolve(Response.json(session));
    await turn;
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(chat.sessionId.value).toBeNull();
    expect(chat.messages.value).toEqual([]);
    expect(chat.sending.value).toBe(false);
  });

  it('continues the same session with Last-Event-ID and ignores the previous completed status', async () => {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    let round = 0;
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input);
      if (url.endsWith('/sessions')) return Response.json(session);
      if (new URL(url).pathname.endsWith('/events/stream')) {
        return new Response(new ReadableStream<Uint8Array>({ start(controller) { source = controller; } }), {
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }
      if (url.endsWith('/events')) {
        round += 1;
        source.enqueue(streamEvent('session.status', { status: 'completed' }, `previous-${round}`));
        source.enqueue(streamEvent('session.status', { status: 'running' }, `running-${round}`));
        source.enqueue(streamEvent('agent.message', { content: [{ type: 'text', text: `answer-${round}` }] }, `message-${round}`));
        source.enqueue(streamEvent('session.status', { status: 'completed' }, `end-${round}`));
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.selectedAgentId.value = 'research';
    await chat.sendMessage('first');
    expect(chat.messages.value[1]?.text).toBe('answer-1');
    await chat.sendMessage('second');
    expect(chat.messages.value[3]?.text).toBe('answer-2');
    expect(chat.error.value).toBe('');
    expect(fetchImpl.mock.calls.filter(([url]) => requestUrl(url).endsWith('/sessions'))).toHaveLength(1);
    const streams = fetchImpl.mock.calls.filter(([url]) => new URL(requestUrl(url)).pathname.endsWith('/events/stream'));
    expect(new Headers(streams[1]?.[1]?.headers).get('Last-Event-ID')).toBe('end-1');
  });

  it('reports stream setup failure and never submits a message without a stream', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(new Response('stream unavailable', { status: 503 }));
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.selectedAgentId.value = 'research';
    await chat.sendMessage('research');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(chat.error.value).toContain('503');
    expect(chat.sessionStatus.value).toBe('error');
    expect(chat.sending.value).toBe(false);
  });

  it.each(['disposal', 'session change', 'config change'])('does not create a preview URL when a download finishes after %s', async (change) => {
    const download = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockReturnValue(download.promise));
    const createUrl = vi.spyOn(URL, 'createObjectURL');
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    const preview = chat.downloadArtifact(artifact);
    if (change === 'disposal') resetKhaChatForTest();
    else if (change === 'session change') chat.sessionId.value = 'another-session';
    else chat.saveConfig({ baseUrl: 'https://other.example.test', apiKey: 'OTHER_API_KEY' });
    download.resolve(new Response('report'));
    await expect(preview).resolves.toBeUndefined();
    expect(createUrl).not.toHaveBeenCalled();
  });

  it.each(['session.error', 'eof'])('reports an unsuccessful turn: %s', async (ending) => {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(controller) { source = controller; } });
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }))
      .mockImplementationOnce(async () => {
        source.enqueue(streamEvent('session.status', { status: 'running' }));
        if (ending === 'session.error') source.enqueue(streamEvent('session.error', { error: { message: 'quota exhausted' } }));
        else source.close();
        return new Response(null, { status: 204 });
      });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.selectedAgentId.value = 'research';
    await chat.sendMessage('research');
    expect(chat.sessionStatus.value).toBe('error');
    expect(chat.error.value).toContain(ending === 'session.error' ? 'quota exhausted' : '断开');
    expect(chat.sending.value).toBe(false);
  });
});

describe('KHA rate limits and recovery', () => {
  it.each(['20', 'Wed, 09 Dec 2026 00:00:20 GMT'])('preserves diagnostic fields and Retry-After %s', async (retryAfter) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-09T00:00:00Z'));
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValue(Response.json({ error: { type: 'rate_limit_error', message: 'slow down' } }, {
      status: 429, headers: { 'retry-after': retryAfter, 'x-request-id': 'request-1' },
    }));
    await expect(client.createSession({ agentId: 'research', environmentId: 'env' })).rejects.toMatchObject({
      details: { kind: 'http', status: 429, errorType: 'rate_limit_error', requestId: 'request-1', retryAfter, retryAt: Date.now() + 20000 },
    });
  });

  it('bounds 429 retries and obeys a longer server cooldown', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const operation = vi.fn(async () => { throw khaHttpError(new Response('limited', { status: 429, headers: { 'retry-after': '20' } }), 'limited'); });
    const onWait = vi.fn();
    const result = retryKhaRateLimit(operation, controller.signal, onWait).catch((reason: unknown) => reason);
    await vi.advanceTimersByTimeAsync(19999);
    expect(operation).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(operation).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(20000);
    expect(operation).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(30000);
    expect(operation).toHaveBeenCalledTimes(4);
    expect(await result).toBeInstanceOf(KhaError);
    expect(onWait).toHaveBeenLastCalledWith(undefined);
  });

  it('does not retry an exhausted quota and explains how to recover', async () => {
    const quota = khaHttpError(new Response(null, { status: 429 }), JSON.stringify({ error: { type: 'exceeded_current_quota_error', message: 'Quota suspended or budget exhausted.' } }));
    const operation = vi.fn(async () => { throw quota; });
    const onWait = vi.fn();
    await expect(retryKhaRateLimit(operation, new AbortController().signal, onWait)).rejects.toBe(quota);
    expect(operation).toHaveBeenCalledOnce();
    expect(onWait).not.toHaveBeenCalled();
    expect(khaErrorText(quota)).toContain('额度已用尽');
    expect(khaErrorText(quota)).not.toContain('限流');
  });

  it.each([
    [401, '云端服务认证失败', true], [403, '云端服务认证失败', true], [404, '云端资源不存在', false], [500, '云端服务暂时不可用', false],
  ] as const)('explains HTTP %s in Chinese and keeps the raw reason', (status, hint, auth) => {
    const text = khaErrorText(khaHttpError(new Response(null, { status }), JSON.stringify({ error: { message: 'upstream detail' } })));
    expect(text).toMatch(new RegExp(`^${hint}.*原始原因：KHA ${status}: upstream detail$`));
    expect(isKhaAuthFailureText(text)).toBe(auth);
  });

  it.each([401, 503])('does not automatically retry HTTP %s', async (status) => {
    const operation = vi.fn(async () => { throw khaHttpError(new Response('failed', { status }), 'failed'); });
    await expect(retryKhaRateLimit(operation, new AbortController().signal, vi.fn())).rejects.toMatchObject({ details: { status } });
    expect(operation).toHaveBeenCalledOnce();
  });

  it('retries rejected input in place and keeps a single accepted input', async () => {
    vi.useFakeTimers();
    let source!: ReadableStreamDefaultController<Uint8Array>;
    let posts = 0;
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = requestUrl(input);
      if (url.endsWith('/sessions')) return Response.json(session);
      if (url.includes('/events/stream')) return new Response(new ReadableStream({ start(value) { source = value; } }), { headers: { 'Content-Type': 'text/event-stream' } });
      if (init?.method === 'POST') {
        if (++posts === 1) return new Response('limited', { status: 429 });
        source.enqueue(streamEvent('agent.message', { text: '完成' }, 'cursor-1'));
        source.enqueue(streamEvent('session.status', { status: 'completed' }, 'cursor-2'));
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.selectedAgentId.value = 'research';
    const turn = chat.sendMessage('research');
    await vi.advanceTimersByTimeAsync(0);
    expect(chat.retrySeconds.value).toBe(5);
    expect(chat.sending.value).toBe(true);
    await chat.sendMessage('duplicate');
    await vi.advanceTimersByTimeAsync(5000);
    await turn;
    expect(posts).toBe(2);
    expect(chat.messages.value).toHaveLength(2);
    expect(chat.messages.value[1]?.text).toBe('完成');
    expect(chat.error.value).toBe('');
    expect(chat.retryWait.value).toBeUndefined();
    expect(chat.recoveryLabel.value).toBe('');
  });

  it.each(['cancel', 'switch', 'dispose'])('stops pending retries on %s', async (action) => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => new Response('limited', { status: 429 }));
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.selectedAgentId.value = 'research';
    const turn = chat.sendMessage('research');
    await vi.advanceTimersByTimeAsync(0);
    expect(chat.retryWait.value?.kind).toBe('rate-limit');
    if (action === 'cancel') chat.abortStream();
    else if (action === 'switch') chat.startNewSession();
    else resetKhaChatForTest();
    await turn;
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(chat.sending.value).toBe(false);
    expect(chat.retryWait.value).toBeUndefined();
    const expected = action === 'switch' ? { messageCount: 0, recovery: '' } : { messageCount: 2, recovery: '重试发送' };
    expect({ messageCount: chat.messages.value.length, recovery: chat.recoveryLabel.value }).toEqual(expected);
  });

  it('ignores a rejected request that arrives after switching sessions', async () => {
    const pending = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockReturnValue(pending.promise));
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    const turn = chat.sendMessage('old input');
    chat.startNewSession();
    pending.resolve(new Response('limited', { status: 429 }));
    await turn;
    expect(chat.messages.value).toEqual([]);
    expect(chat.recoveryLabel.value).toBe('');
    expect(chat.retryWait.value).toBeUndefined();
  });

  it('keeps reception blocked when refreshing a session fails, then restores its pending output', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.sessions.value = [{ id: session.id, title: 'Research', agentId: 'research', status: 'running', updatedAt: '' }];
    await chat.selectSession(session.id);
    expect(chat.recoveryLabel.value).toBe('刷新会话');
    await chat.sendMessage('duplicate');
    expect(fetchImpl).toHaveBeenCalledOnce();
    fetchImpl.mockResolvedValueOnce(Response.json({ items: [{ id: 'user-1', type: 'user.message', data: { text: 'original' } }], stream_cursor: 'cursor-0' }));
    await chat.recoverLastTurn();
    expect(chat.recoveryLabel.value).toBe('重新接收输出');
    expect(chat.messages.value).toHaveLength(2);
    fetchImpl.mockResolvedValueOnce(sseResponse([streamEvent('agent.message', { text: 'completed' }), streamEvent('session.status', { status: 'completed' })]));
    await chat.recoverLastTurn();
    expect(chat.messages.value[1]?.text).toBe('completed');
    expect(chat.awaitingRecovery.value).toBe(false);
    expect(fetchImpl.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
  });

  it('reconnects with the transport cursor, deduplicates replay, and never resubmits accepted input', async () => {
    vi.useFakeTimers();
    let source!: ReadableStreamDefaultController<Uint8Array>;
    let streams = 0;
    const message = new TextEncoder().encode('id: cursor-1\ndata: {"id":"business-1","type":"agent.message","data":{"delta":"结果"}}\n\n');
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input);
      if (url.endsWith('/sessions')) return Response.json(session);
      if (url.includes('/events/stream')) {
        if (++streams === 1) return new Response(new ReadableStream({ start(value) { source = value; } }), { headers: { 'Content-Type': 'text/event-stream' } });
        return sseResponse([message, streamEvent('agent.message', { delta: '完成' }, 'cursor-2'), streamEvent('session.status', { status: 'completed' }, 'cursor-3')]);
      }
      source.enqueue(message);
      source.close();
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.selectedAgentId.value = 'research';
    const turn = chat.sendMessage('research');
    await vi.advanceTimersByTimeAsync(0);
    expect(chat.retryWait.value?.kind).toBe('reconnect');
    await vi.advanceTimersByTimeAsync(5000);
    await turn;
    const connections = fetchImpl.mock.calls.filter(([url]) => requestUrl(url).includes('/events/stream'));
    expect(connections).toHaveLength(2);
    expect(new Headers(connections[1]?.[1]?.headers).get('Last-Event-ID')).toBe('cursor-1');
    expect(chat.messages.value[1]?.text).toBe('结果完成');
    expect(chat.sessionId.value).toBe(session.id);
    expect(chat.error.value).toBe('');
    expect(fetchImpl.mock.calls.filter(([url, init]) => requestUrl(url).endsWith('/events') && init?.method === 'POST')).toHaveLength(1);
  });

  it('reads the account balance and formats it in the platform currency', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValueOnce(Response.json({ code: 0, data: { available_balance: 0, voucher_balance: 0, cash_balance: -1.5 }, scode: '0x0', status: true }));
    expect(await client.getBalance()).toEqual({ available: 0, voucher: 0, cash: -1.5 });
    expect(fetchImpl.mock.calls[0]![0]).toBe('https://example.test/v1/users/me/balance');
    fetchImpl.mockResolvedValueOnce(Response.json({ code: 0, data: { available_balance: '12' } }));
    await expect(client.getBalance()).rejects.toThrow('KHA 余额数据格式无效');
    expect(khaBalanceText(49.58894, 'https://api.moonshot.cn')).toBe('¥49.59');
    expect(khaBalanceText(3, 'https://api.moonshot.ai/')).toBe('$3.00');
    expect(khaBalanceText(3, 'https://example.test')).toBe('3.00');
  });

  it('keeps the latest balance per connection and reports lookup failures', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ code: 0, data: { available_balance: 0, voucher_balance: 0, cash_balance: 0 } }));
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    await chat.refreshBalance();
    expect(chat.balance.value?.available).toBe(0);
    expect(chat.balanceError.value).toBe('');
    fetchImpl.mockResolvedValueOnce(new Response('denied', { status: 403 }));
    await chat.refreshBalance();
    expect(chat.balance.value).toBeUndefined();
    expect(chat.balanceError.value).toMatch(/^余额查询失败：/);
    await chat.refreshBalance();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'OTHER_API_KEY' });
    expect(chat.balance.value).toBeUndefined();
    expect(chat.balanceError.value).toBe('');
  });

  it('renames and deletes cloud sessions through the documented session endpoints', async () => {
    const calls: { method: string; path: string; body: string }[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(requestUrl(input));
      calls.push({ method: init?.method ?? 'GET', path: url.pathname, body: bodyText(init) });
      if (url.pathname.endsWith('/sessions') && (init?.method ?? 'GET') === 'GET') {
        return Response.json({ items: [
          { id: 'session-a', agent_id: 'research', status: 'idle', title: '研究 A', created_at: '2026-12-09T02:35:00Z' },
          { id: 'session-b', agent_id: 'research', status: 'idle', title: null, created_at: '2026-12-09T02:35:00Z' },
          { id: 'session-c', agent_id: 'research', status: 'running', title: '运行中', created_at: '2026-12-09T03:00:00Z' },
        ] });
      }
      return new Response(null, { status: init?.method === 'PATCH' ? 200 : 204 });
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    await chat.refreshSessions();
    expect(chat.sessions.value.find((item) => item.id === 'session-b')?.title).toMatch(/^对话 · /);

    chat.sessionId.value = 'session-a';
    await chat.renameSession('session-a', '  新标题  ');
    expect(calls.at(-1)).toEqual({ method: 'PATCH', path: '/v1/sessions/session-a', body: JSON.stringify({ title: '新标题' }) });
    expect(chat.sessions.value.find((item) => item.id === 'session-a')?.title).toBe('新标题');
    expect(chat.sessionTitle.value).toBe('新标题');
    await expect(chat.renameSession('session-a', '   ')).rejects.toThrow('标题不能为空');

    await expect(chat.deleteSession('session-c')).rejects.toThrow('对话正在运行，请先停止后再删除');
    await chat.deleteSession('session-a');
    expect(calls.slice(-2).map(({ method, path }) => `${method} ${path}`)).toEqual(['POST /v1/sessions/session-a/archive', 'DELETE /v1/sessions/session-a']);
    expect(chat.sessions.value.some((item) => item.id === 'session-a')).toBe(false);
    expect(chat.sessionId.value).toBeNull();
  });

  it('explains a delete conflict while the cloud is still finishing the session', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(requestUrl(input));
      if (init?.method === 'DELETE') return Response.json({ error: { type: 'conflict_error', message: 'busy' } }, { status: 409 });
      if (url.pathname.endsWith('/sessions')) return Response.json({ items: [{ id: 'session-a', agent_id: 'research', status: 'idle', title: '研究 A' }] });
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    await chat.refreshSessions();
    await expect(chat.deleteSession('session-a')).rejects.toThrow('云端还在收尾这个对话，请稍后再删除');
    expect(chat.sessions.value.some((item) => item.id === 'session-a')).toBe(true);
  });

  it('stops the cloud turn with user.interrupt and waits for the matching idle status', async () => {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const posted: unknown[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = requestUrl(input);
      if (url.endsWith('/sessions')) return Response.json(session);
      if (url.includes('/events/stream')) return new Response(new ReadableStream({ start(value) { source = value; } }), { headers: { 'Content-Type': 'text/event-stream' } });
      const body = JSON.parse(bodyText(init)) as { events: { type: string }[] };
      posted.push(body);
      if (body.events[0]?.type === 'user.interrupt') return Response.json({ control_epoch: 3 }, { status: 202 });
      source.enqueue(streamEvent('session.status', { status: 'running' }, 'cursor-1'));
      source.enqueue(streamEvent('agent.message', { delta: '部分结论' }, 'cursor-2'));
      return Response.json({ event_id: 'sevt-1' }, { status: 202 });
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.selectedAgentId.value = 'research';
    const turn = chat.sendMessage('research');
    await vi.waitFor(() => expect(chat.messages.value[1]?.text).toBe('部分结论'));
    await chat.stopTurn();
    expect(posted.at(-1)).toEqual({ events: [{ type: 'user.interrupt' }] });
    expect(chat.stopping.value).toBe(true);
    source.enqueue(streamEvent('session.status', { status: 'stopping', control_epoch: 3 }, 'cursor-3'));
    source.enqueue(streamEvent('session.status', { status: 'idle', control_epoch: 2 }, 'cursor-4'));
    await Promise.resolve();
    expect(chat.sending.value).toBe(true);
    source.enqueue(streamEvent('session.status', { status: 'idle', control_epoch: 3 }, 'cursor-5'));
    await turn;
    expect(chat.messages.value[1]).toMatchObject({ text: '部分结论', stopped: true });
    expect(chat.messages.value[1]?.error).toBeUndefined();
    expect(chat.error.value).toBe('');
    expect(chat.sending.value).toBe(false);
    expect(chat.stopping.value).toBe(false);
  });

  it('keeps receiving and explains when the cloud stop request fails', async () => {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = requestUrl(input);
      if (url.endsWith('/sessions')) return Response.json(session);
      if (url.includes('/events/stream')) return new Response(new ReadableStream({ start(value) { source = value; } }), { headers: { 'Content-Type': 'text/event-stream' } });
      if (bodyText(init).includes('user.interrupt')) return Response.json({ error: { message: 'boom' } }, { status: 503 });
      source.enqueue(streamEvent('session.status', { status: 'running' }, 'cursor-1'));
      return Response.json({ event_id: 'sevt-1' }, { status: 202 });
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.selectedAgentId.value = 'research';
    const turn = chat.sendMessage('research');
    await vi.waitFor(() => expect(chat.sessionStatus.value).toBe('running'));
    await chat.stopTurn();
    expect(chat.error.value).toMatch(/^停止失败：云端服务暂时不可用.*云端任务可能仍在运行/);
    expect(chat.stopping.value).toBe(false);
    expect(chat.sending.value).toBe(true);
    source.enqueue(streamEvent('session.status', { status: 'idle', stop_reason: { type: 'end_turn' } }, 'cursor-2'));
    await turn;
    expect(chat.messages.value[1]?.stopped).toBeUndefined();
  });

  it('only disconnects locally when nothing has reached the cloud yet', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input);
      if (url.endsWith('/sessions')) return new Promise<Response>(() => {});
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    void chat.sendMessage('research');
    await vi.waitFor(() => expect(chat.sending.value).toBe(true));
    await chat.stopTurn();
    expect(chat.sending.value).toBe(false);
    expect(fetchImpl.mock.calls.some(([, init]) => bodyText(init).includes('user.interrupt'))).toBe(false);
  });

  it('does not block a completed session when loading its artifact fails', async () => {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input);
      if (url.endsWith('/sessions')) return Response.json(session);
      if (url.includes('/events/stream')) return new Response(new ReadableStream({ start(value) { source = value; } }), { headers: { 'Content-Type': 'text/event-stream' } });
      if (url.includes('/artifacts/')) return new Response('unavailable', { status: 503 });
      source.enqueue(streamEvent('agent.message', { text: '报告已生成', artifacts: [artifact.id] }, 'cursor-1'));
      source.enqueue(streamEvent('session.status', { status: 'completed' }, 'cursor-2'));
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.selectedAgentId.value = 'research';
    await chat.sendMessage('research');
    expect(chat.messages.value[1]?.error).toBeUndefined();
    expect(chat.artifactError.value).toContain('有产物加载失败');
    expect(chat.sessionStatus.value).toBe('completed');
    expect(chat.awaitingRecovery.value).toBe(false);
    expect(chat.recoveryLabel.value).toBe('');
  });

  it('preserves cloud model errors without automatically adding a continuation', async () => {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(new Response(new ReadableStream({ start(value) { source = value; } }), { headers: { 'Content-Type': 'text/event-stream' } }))
      .mockImplementationOnce(async () => {
        source.enqueue(streamEvent('session.error', { error_type: 'model_rate_limit', message: 'rate limited', request_id: 'request-2' }, 'cursor-1'));
        return new Response(null, { status: 204 });
      });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.selectedAgentId.value = 'research';
    await chat.sendMessage('research');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(chat.messages.value[1]?.diagnostic).toMatchObject({ kind: 'session', errorType: 'model_rate_limit', requestId: 'request-2' });
    expect(chat.recoveryLabel.value).toBe('继续当前对话');
    expect(chat.sessionId.value).toBe(session.id);
  });

  it('does not replay an input whose network response is unknown', async () => {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(new Response(new ReadableStream({ start(value) { source = value; } }), { headers: { 'Content-Type': 'text/event-stream' } }))
      .mockImplementationOnce(async () => {
        source.enqueue(streamEvent('control', {}, 'cursor-0'));
        throw new Error('connection reset');
      });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    chat.selectedAgentId.value = 'research';
    await chat.sendMessage('research');
    expect(chat.sessionId.value).toBe(session.id);
    expect(chat.awaitingRecovery.value).toBe(true);
    await chat.sendMessage('duplicate');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    fetchImpl.mockResolvedValueOnce(sseResponse([streamEvent('agent.message', { text: '已完成' }, 'cursor-1'), streamEvent('session.status', { status: 'completed' }, 'cursor-2')]));
    await chat.recoverLastTurn();
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(fetchImpl.mock.calls[3]?.[1]?.method).toBe('GET');
    expect(chat.messages.value).toHaveLength(2);
    expect(chat.messages.value[1]?.text).toBe('已完成');
  });
});

const scheduledInput: KhaTriggerInput = {
  name: '每日摘要', agent_id: 'research', environment_id: 'environment-1',
  session_mode: 'new_session', policy: { type: 'cron', expression: '0 8 * * *', timezone: 'Asia/Shanghai' },
  initial_events: [{ type: 'user.message', data: { content: [{ type: 'text', text: '汇总公开新闻' }] } }],
};
const scheduledTask: KhaTrigger = { ...scheduledInput, id: 'trigger-1', status: 'active' };
const scheduledRun = { id: 'run-1', trigger_id: 'trigger-1', status: 'completed', session_id: 'session-1', created_at: '2026-01-01T00:00:00Z' };

describe('KHA cloud scheduled tasks', () => {
  it('creates, edits, pauses, resumes, runs and archives through the published Trigger API', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValueOnce(Response.json(scheduledTask, { status: 201 }));
    expect(await client.saveTrigger(scheduledInput)).toEqual(scheduledTask);
    expect(fetchImpl.mock.calls[0]![0]).toBe('https://example.test/v1/triggers');
    const body = fetchImpl.mock.calls[0]![1]!.body;
    expect(typeof body).toBe('string');
    expect(JSON.parse(body as string)).toEqual(scheduledInput);
    const headers = fetchImpl.mock.calls[0]![1]!.headers as Headers;
    expect(headers.get('Authorization')).toBe('Bearer YOUR_API_KEY');
    expect(headers.get('kimi-api-version')).toBe('2026-09-01-beta');
    fetchImpl.mockResolvedValueOnce(Response.json({ ...scheduledTask, name: '周报' }));
    expect((await client.saveTrigger({ ...scheduledInput, name: '周报' }, 'trigger/1')).name).toBe('周报');
    expect(fetchImpl.mock.calls[1]![0]).toBe('https://example.test/v1/triggers/trigger%2F1');
    expect(fetchImpl.mock.calls[1]![1]!.method).toBe('PATCH');
    for (const action of ['pause', 'unpause', 'archive'] as const) {
      fetchImpl.mockResolvedValueOnce(new Response(null, { status: 204 }));
      await client.setTriggerState('trigger/1', action);
      expect(fetchImpl).toHaveBeenLastCalledWith(`https://example.test/v1/triggers/trigger%2F1/${action}`, expect.objectContaining({ method: 'POST' }));
    }
    fetchImpl.mockResolvedValueOnce(Response.json(scheduledRun, { status: 201 }));
    expect(await client.runTrigger('trigger-1')).toEqual(scheduledRun);
    expect(fetchImpl).toHaveBeenLastCalledWith('https://example.test/v1/triggers/trigger-1/run', expect.objectContaining({ method: 'POST' }));
  });

  it('reads every page of tasks and execution history using page_size', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValueOnce(Response.json({ items: [scheduledTask], next_page_token: 'page2' }))
      .mockResolvedValueOnce(Response.json({ items: [{ ...scheduledTask, id: 'trigger-2' }] }));
    expect(await client.listTriggers()).toHaveLength(2);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      'https://example.test/v1/triggers?page_size=100&policy_type=cron', 'https://example.test/v1/triggers?page_size=100&policy_type=cron&page_token=page2',
    ]);
    fetchImpl.mockResolvedValueOnce(Response.json({ items: [scheduledRun], next_page_token: 'next' }))
      .mockResolvedValueOnce(Response.json({ items: [{ ...scheduledRun, id: 'run-2' }] }));
    expect(await client.listTriggerRuns('trigger-1')).toHaveLength(2);
    expect(fetchImpl.mock.calls[3]![0]).toBe('https://example.test/v1/triggers/trigger-1/runs?page_size=100&page_token=next');
    fetchImpl.mockResolvedValueOnce(Response.json({ items: [scheduledTask] }))
      .mockResolvedValueOnce(Response.json({ items: [{ ...scheduledTask, id: 'archived-1', status: 'archived' }] }));
    expect(await client.listTriggers(true)).toHaveLength(2);
    expect(fetchImpl.mock.calls[5]![0]).toBe('https://example.test/v1/triggers?page_size=100&status=archived&policy_type=cron');
  });

  it('reports invalid responses, cyclic pages, invalid schedules and permissions without claiming success', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValueOnce(Response.json({ items: [{ ...scheduledTask, status: 'unknown' }] }));
    await expect(client.listTriggers()).rejects.toThrow('格式无效');
    fetchImpl.mockImplementation(async () => Response.json({ items: [scheduledTask], next_page_token: 'same' }));
    await expect(client.listTriggers()).rejects.toThrow('分页标记无效');
    const count = fetchImpl.mock.calls.length;
    await expect(client.saveTrigger({ ...scheduledInput, policy: { ...scheduledInput.policy, expression: '* *' } })).rejects.toThrow('有效的执行时间');
    expect(fetchImpl).toHaveBeenCalledTimes(count);
    fetchImpl.mockResolvedValueOnce(new Response('not allowed', { status: 403 }));
    await expect(client.setTriggerState('trigger-1', 'pause')).rejects.toThrow('KHA 403');
  });

  it('reloads the task list after resuming so the next run time is shown', async () => {
    const paused = { ...scheduledTask, status: 'paused', upcoming_runs_at: undefined };
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ items: [paused] }));
    const scope = effectScope(); scopes.push(scope);
    const tasks = scope.run(() => useKhaTasks(() => ({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY', fetchImpl }), () => 0))!;
    await vi.waitFor(() => expect(tasks.tasks.value).toHaveLength(1));
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ items: [{ ...scheduledTask, status: 'active', upcoming_runs_at: ['2026-12-12T00:00:00Z'] }] }));
    expect(await tasks.setState(tasks.tasks.value[0]!, 'unpause')).toBe(true);
    expect(tasks.tasks.value[0]!.upcoming_runs_at).toEqual(['2026-12-12T00:00:00Z']);
    expect(tasks.notice.value).toBe('任务已恢复');
    expect(tasks.loading.value).toBe(false);
  });

  it('keeps cloud task mutations and history isolated when the connection changes', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ items: [scheduledTask] }));
    const revision = ref(0);
    const scope = effectScope(); scopes.push(scope);
    const tasks = scope.run(() => useKhaTasks(() => ({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY', fetchImpl }), () => revision.value))!;
    await vi.waitFor(() => expect(tasks.tasks.value).toHaveLength(1));
    const staleSave = deferred<Response>();
    fetchImpl.mockImplementationOnce(() => staleSave.promise);
    const saving = tasks.save({ ...scheduledInput, name: '旧账号任务' });
    const oldSignal = fetchImpl.mock.calls.at(-1)![1]!.signal!;
    revision.value += 1;
    await nextTick();
    expect(oldSignal.aborted).toBe(true);
    expect(tasks.busy.value).toBe(false);
    staleSave.resolve(Response.json({ ...scheduledTask, name: '旧账号任务' }));
    expect(await saving).toBe(false);
    await vi.waitFor(() => expect(tasks.loading.value).toBe(false));
    expect(tasks.tasks.value[0]!.name).toBe('每日摘要');
    expect(tasks.notice.value).toBe('');
    const staleRuns = deferred<Response>();
    fetchImpl.mockImplementationOnce(() => staleRuns.promise);
    const reading = tasks.inspect('trigger-1');
    revision.value += 1;
    staleRuns.resolve(Response.json({ items: [scheduledRun] }));
    await reading;
    expect(tasks.runs.value).toEqual([]);
    expect(tasks.selectedId.value).toBe('');
    fetchImpl.mockResolvedValueOnce(new Response('permission denied', { status: 403 }));
    await tasks.refresh();
    expect(tasks.error.value).toContain('403');
  });

  it('restores generated artifacts when opening a scheduled cloud session without a cache', async () => {
    vi.stubEnv('VITE_KHA_API_KEY', 'YOUR_API_KEY');
    vi.stubEnv('VITE_KHA_BASE_URL', 'https://example.test');
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input);
      if (url.endsWith('/sessions')) return Response.json({ items: [session] });
      if (url.includes('/events?')) return Response.json({ items: [
        { type: 'user.message', data: { content: [{ type: 'text', text: '生成报告' }] } },
        { type: 'agent.message', data: { content: [{ type: 'text', text: '报告已生成' }, { type: 'artifact', artifact_id: artifact.id }] } },
      ] });
      if (url.endsWith('/artifacts/' + artifact.id)) return Response.json(artifact);
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = startChat();
    await chat.refreshSessions();
    await chat.selectSession(session.id);
    expect(chat.messages.value.at(-1)?.text).toBe('报告已生成');
    expect(chat.artifacts.value).toEqual([artifact]);
    expect(chat.messages.value.at(-1)?.artifacts).toEqual([artifact]);
    expect(chat.error.value).toBe('');
  });
});
