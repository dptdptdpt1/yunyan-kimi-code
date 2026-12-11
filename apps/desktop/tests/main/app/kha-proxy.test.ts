import { expect, it, vi } from 'vitest';
import { handleKhaProxyRequest } from '../../../src/main/app/kha-proxy';

function request(path = '/v1/agents', init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  headers.set('x-kimi-kha-proxy', '1');
  headers.set('authorization', 'Bearer TEST_KEY');
  headers.set('kimi-api-version', '2026-09-01-beta');
  return new Request(`app://renderer/__kha${path}`, {
    ...init,
    headers,
  });
}

it('forwards authenticated catalog requests only to the fixed official origin', async () => {
  const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ items: [{ id: 'agent', name: 'Agent' }] }));
  const incoming = request('/v1/agents?limit=2', { headers: { cookie: 'private-cookie', origin: 'app://renderer' } });
  const response = await handleKhaProxyRequest(incoming, fetchUpstream);
  expect(await response.json()).toEqual({ items: [{ id: 'agent', name: 'Agent' }] });
  const [url, options] = fetchUpstream.mock.calls[0]!;
  expect(url).toBe('https://api.moonshot.cn/v1/agents?limit=2');
  expect(new Headers(options?.headers).get('authorization')).toBe('Bearer TEST_KEY');
  expect(new Headers(options?.headers).get('cookie')).toBeNull();
  expect(new Headers(options?.headers).get('origin')).toBeNull();
  expect(options).toMatchObject({ credentials: 'omit', redirect: 'error', signal: incoming.signal });
  expect(response.headers.get('cache-control')).toBe('no-store');
});

it.each([
  new Request('app://renderer/__kha/v1/agents'),
  request('/v1/agents', { headers: { origin: 'https://untrusted.example' } }),
  request('/v1/agents', { method: 'OPTIONS' }),
  request('/v1/sessions/session-1/events', { method: 'PATCH' }),
  request('/v1/sessions/session-1/events', { method: 'DELETE' }),
  request('/v1/sessions', { method: 'DELETE' }),
  request('/v1/triggers/trigger-1', { method: 'DELETE' }),
  new Request('app://other/__kha/v1/agents', { headers: { 'x-kimi-kha-proxy': '1' } }),
  request('/v1/models'),
  request('/v1/users/me/balance', { method: 'POST' }),
  request('/v1/users/me'),
  request('/https://untrusted.example'),
])('rejects foreign origins, preflights and unsupported paths', async (incoming) => {
  const fetchUpstream = vi.fn<typeof fetch>();
  expect((await handleKhaProxyRequest(incoming, fetchUpstream)).status).toBeGreaterThanOrEqual(400);
  expect(fetchUpstream).not.toHaveBeenCalled();
});

it('forwards the read-only account balance request', async () => {
  const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ code: 0, data: { available_balance: 0 } }));
  const response = await handleKhaProxyRequest(request('/v1/users/me/balance'), fetchUpstream);
  expect(response.status).toBe(200);
  expect(fetchUpstream).toHaveBeenCalledWith('https://api.moonshot.cn/v1/users/me/balance', expect.objectContaining({ method: 'GET', body: undefined }));
});

it('preserves POST bodies and upstream authentication failures', async () => {
  const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(new Response('invalid key', { status: 401 }));
  const response = await handleKhaProxyRequest(request('/v1/sessions', { method: 'POST', body: '{"agent_id":"agent"}' }), fetchUpstream);
  expect(new TextDecoder().decode(fetchUpstream.mock.calls[0]![1]?.body as ArrayBuffer)).toBe('{"agent_id":"agent"}');
  expect(response.status).toBe(401);
  expect(await response.text()).toBe('invalid key');
});

it.each([
  ['GET', '/v1/triggers?page_size=100&policy_type=cron'],
  ['POST', '/v1/triggers'],
  ['PATCH', '/v1/triggers/trigger-1'],
  ['POST', '/v1/triggers/trigger-1/pause'],
  ['POST', '/v1/triggers/trigger-1/unpause'],
  ['POST', '/v1/triggers/trigger-1/archive'],
  ['POST', '/v1/triggers/trigger-1/run'],
  ['GET', '/v1/triggers/trigger-1/runs'],
])('forwards cloud task %s %s through the desktop proxy', async (method, path) => {
  const body = method === 'GET' ? undefined : JSON.stringify({ name: 'Scheduled task' });
  const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
  const response = await handleKhaProxyRequest(request(path, { method, body }), fetchUpstream);
  expect(response.status).toBe(204);
  expect(fetchUpstream.mock.calls[0]![0]).toBe(`https://api.moonshot.cn${path}`);
  expect(fetchUpstream.mock.calls[0]![1]?.method).toBe(method);
  expect(new TextDecoder().decode(fetchUpstream.mock.calls[0]![1]?.body as ArrayBuffer | undefined)).toBe(body ?? '');
});

it.each([
  ['PATCH', '/v1/sessions/session-1', JSON.stringify({ title: '新标题' })],
  ['POST', '/v1/sessions/session-1/archive', ''],
  ['DELETE', '/v1/sessions/session-1', undefined],
])('forwards cloud session management %s %s', async (method, path, body) => {
  const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
  const response = await handleKhaProxyRequest(request(path, { method, body }), fetchUpstream);
  expect(response.status).toBe(204);
  expect(fetchUpstream.mock.calls[0]![0]).toBe(`https://api.moonshot.cn${path}`);
  expect(fetchUpstream.mock.calls[0]![1]?.method).toBe(method);
  expect(new TextDecoder().decode(fetchUpstream.mock.calls[0]![1]?.body as ArrayBuffer | undefined)).toBe(body ?? '');
});

it('passes SSE chunks through without buffering until completion', async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start(value) { controller = value; } });
  const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(new Response(stream, { headers: { 'content-type': 'text/event-stream', 'content-encoding': 'gzip', 'content-length': '999' } }));
  const response = await handleKhaProxyRequest(request('/v1/sessions/session/events/stream', { headers: { 'last-event-id': 'event-1' } }), fetchUpstream);
  const reader = response.body!.getReader();
  controller.enqueue(new TextEncoder().encode('data: first\n\n'));
  expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: first\n\n');
  expect(response.headers.get('content-type')).toBe('text/event-stream');
  expect(response.headers.get('content-encoding')).toBeNull();
  expect(response.headers.get('content-length')).toBeNull();
  expect(new Headers(fetchUpstream.mock.calls[0]![1]?.headers).get('last-event-id')).toBe('event-1');
  controller.close();
  expect((await reader.read()).done).toBe(true);
});

it('returns an actionable network error without exposing credentials', async () => {
  const fetchUpstream = vi.fn<typeof fetch>().mockRejectedValue(new Error('network failed TEST_KEY'));
  const response = await handleKhaProxyRequest(request(), fetchUpstream);
  expect(response.status).toBe(502);
  const message = await response.text();
  expect(message).toContain('网络');
  expect(message).not.toContain('TEST_KEY');
});

it('preserves request cancellation', async () => {
  const controller = new AbortController();
  controller.abort();
  const incoming = request('/v1/agents', { signal: controller.signal });
  const fetchUpstream = vi.fn<typeof fetch>().mockRejectedValue(controller.signal.reason);
  await expect(handleKhaProxyRequest(incoming, fetchUpstream)).rejects.toThrow();
});

it('forwards rate-limit diagnostics without forwarding private upstream headers', async () => {
  const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(new Response('limited', { status: 429, headers: {
    'retry-after': '15', 'x-request-id': 'request-1', 'request-id': 'request-2', 'set-cookie': 'private-cookie',
  } }));
  const response = await handleKhaProxyRequest(request(), fetchUpstream);
  expect(response.status).toBe(429);
  expect(response.headers.get('retry-after')).toBe('15');
  expect(response.headers.get('x-request-id')).toBe('request-1');
  expect(response.headers.get('request-id')).toBe('request-2');
  expect(response.headers.get('set-cookie')).toBeNull();
});
