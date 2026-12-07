import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, type EffectScope } from 'vue';
import { createKhaClient, createKhaSseParser, type KhaSseEvent } from './khaClient';
import { useKhaChat } from '../yunyan/composables/useKhaChat';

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
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  });
});

afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('KHA client HTTP contract', () => {
  it.each([agents, { data: agents }, { agents }])('loads agents with required headers from %j', async (body) => {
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
    await expect(client.createSession({ agentId: 'research', vaultIds })).resolves.toEqual(session);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://example.test/v1/sessions');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({
      agent_id: 'research',
      resources: Array.from({ length: 16 }, (_, index) => ({ type: 'vault', vault_id: `vault-${index}` })),
    });
    expect(vaultIds).toHaveLength(20);
  });

  it('omits resources when no vaults are provided and sends exact user.message content', async () => {
    const { client, fetchImpl } = fixture();
    fetchImpl.mockResolvedValueOnce(Response.json(session)).mockResolvedValueOnce(new Response(null, { status: 204 }));
    await client.createSession({ agentId: 'research' });
    expect(JSON.parse(fetchImpl.mock.calls[0]?.[1]?.body as string)).toEqual({ agent_id: 'research' });
    await client.sendUserMessage('session/1', '请研究这家公司');
    const [url, init] = fetchImpl.mock.calls[1]!;
    expect(url).toBe('https://example.test/v1/sessions/session%2F1/events');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({
      type: 'user.message', content: [{ type: 'text', text: '请研究这家公司' }],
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
    await expect(client.createSession({ agentId: 'research' })).rejects.toThrow('Session 格式无效');
    await expect(client.getArtifact('missing')).rejects.toThrow('Artifact 格式无效');
  });

  it('rejects a missing key and invalid base URL before making a request', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const client = createKhaClient({ baseUrl: '', apiKey: '', fetchImpl });
    await expect(client.listAgents()).rejects.toThrow('KIMI_API_KEY');
    expect(() => createKhaClient({ baseUrl: 'file:///tmp', apiKey: 'YOUR_API_KEY' })).toThrow('HTTP(S)');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('KHA incremental SSE', () => {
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

describe('KHA chat state', () => {
  it('persists config and explicit mode, defaults to local without a key, and reports invalid saved config', () => {
    const chat = startChat();
    expect(chat.mode.value).toBe('local');
    expect(chat.baseUrl.value).toBe('https://api.moonshot.cn');
    expect(chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' })).toBe(true);
    expect(chat.mode.value).toBe('kha');
    expect(startChat().apiKey.value).toBe('YOUR_API_KEY');
    chat.mode.value = 'local';
    expect(startChat().mode.value).toBe('local');
    localStorage.setItem('yunyan.kha.config', '{broken');
    expect(startChat().error.value).not.toBe('');
  });

  it('completes the five-step flow after SSE readiness, maps events, and exposes an artifact preview URL', async () => {
    const openedRequest = deferred<void>();
    const streamResponse = deferred<Response>();
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ start(controller) { source = controller; }, cancel });
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input);
      if (url.endsWith('/agents')) return Response.json({ agents });
      if (url.endsWith('/sessions')) return Response.json(session);
      if (url.endsWith('/events/stream')) {
        openedRequest.resolve();
        return streamResponse.promise;
      }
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
    expect(chat.selectedAgentId.value).toBe('research');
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
    expect(cancel).toHaveBeenCalledOnce();
    await expect(chat.downloadArtifact(artifact)).resolves.toEqual({ name: artifact.name, contentType: 'text/markdown', objectUrl: 'blob:example' });
    expect(createUrl).toHaveBeenCalledOnce();
    scopes.at(-1)!.stop();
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
      if (url.endsWith('/events/stream')) {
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
    const streams = fetchImpl.mock.calls.filter(([url]) => requestUrl(url).endsWith('/events/stream'));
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

  it('does not create a preview URL when a download finishes after disposal', async () => {
    const download = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockReturnValue(download.promise));
    const createUrl = vi.spyOn(URL, 'createObjectURL');
    const chat = startChat();
    chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    const preview = chat.downloadArtifact(artifact);
    scopes.at(-1)!.stop();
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
