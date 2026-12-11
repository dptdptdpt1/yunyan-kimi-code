const KHA_ORIGIN = 'https://api.moonshot.cn';
const PROXY_PREFIX = '/__kha';
const REQUEST_HEADERS = ['authorization', 'content-type', 'accept', 'kimi-api-version', 'last-event-id'];
const RESPONSE_HEADERS = ['content-type', 'content-disposition', 'retry-after', 'x-request-id', 'request-id'];

export async function handleKhaProxyRequest(request: Request, fetchUpstream: (url: string, options: RequestInit) => Promise<Response>): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  const path = url.pathname.slice(PROXY_PREFIX.length);
  const isTriggerPatch = request.method === 'PATCH' && /^\/v1\/triggers\/[^/]+$/.test(path);
  const isSessionPatch = request.method === 'PATCH' && /^\/v1\/sessions\/[^/]+$/.test(path);
  const isSessionDelete = request.method === 'DELETE' && /^\/v1\/sessions\/[^/]+$/.test(path);
  const isBalance = request.method === 'GET' && path === '/v1/users/me/balance';
  if (url.protocol !== 'app:' || url.host !== 'renderer' || request.headers.get('x-kimi-kha-proxy') !== '1'
    || (origin !== null && origin !== 'app://renderer')
    || (!['GET', 'POST'].includes(request.method) && !isTriggerPatch && !isSessionPatch && !isSessionDelete)) {
    return new Response('Forbidden KHA proxy request', { status: 403 });
  }
  if (!url.pathname.startsWith(`${PROXY_PREFIX}/`) || (!isBalance && !/^\/v1\/(agents|plugins|skills|environments|sessions|artifacts|triggers)(\/|$)/.test(path))) {
    return new Response('Unknown KHA route', { status: 404 });
  }
  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  try {
    const upstream = await fetchUpstream(`${KHA_ORIGIN}${path}${url.search}`, {
      method: request.method,
      headers,
      body: request.method === 'POST' || isTriggerPatch || isSessionPatch ? await request.arrayBuffer() : undefined,
      signal: request.signal,
      credentials: 'omit',
      redirect: 'error',
    });
    const responseHeaders = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    for (const name of RESPONSE_HEADERS) {
      const value = upstream.headers.get(name);
      if (value !== null) responseHeaders.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: responseHeaders });
  } catch (error) {
    if (request.signal.aborted) throw error;
    return new Response('KHA 云端请求失败，请检查网络或系统代理连接。', { status: 502 });
  }
}
