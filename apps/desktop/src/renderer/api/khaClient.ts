export interface KhaClientConfig {
  baseUrl: string;
  apiKey: string;
  apiVersion?: string;
  fetchImpl?: typeof fetch;
}

export interface KhaAgent {
  id: string;
  name: string;
  description?: string;
  tags?: string[];
}

export interface KhaSession {
  id: string;
  agent_id: string;
  status: string;
  created_at?: string;
}

export interface KhaArtifact {
  id: string;
  name: string;
  mime_type?: string;
  size?: number;
  created_at?: string;
}

export interface KhaSseEvent {
  id?: string;
  type: string;
  data: Record<string, unknown>;
}

export const KHA_DEFAULT_BASE_URL = 'https://api.moonshot.cn';

export function createKhaSseParser(onEvent: (event: KhaSseEvent) => void, initialId?: string) {
  let line = '';
  let skipLf = false;
  let eventType = '';
  let dataLines: string[] = [];
  let lastEventId = initialId;

  function consumeLine(value: string) {
    if (value === '') {
      const type = eventType;
      const lines = dataLines;
      eventType = '';
      dataLines = [];
      if (lines.length === 0) return;
      let data: unknown;
      try {
        data = JSON.parse(lines.join('\n'));
      } catch (cause) {
        throw new Error('KHA SSE 返回了无效的 JSON', { cause });
      }
      if (typeof data !== 'object' || data === null || Array.isArray(data)) {
        throw new Error('KHA SSE 事件数据必须是对象');
      }
      const record = data as Record<string, unknown>;
      onEvent({
        ...(lastEventId === undefined ? {} : { id: lastEventId }),
        type: type || (typeof record.type === 'string' ? record.type : 'message'),
        data: record,
      });
      return;
    }
    if (value.startsWith(':')) return;
    const colon = value.indexOf(':');
    const field = colon === -1 ? value : value.slice(0, colon);
    let content = colon === -1 ? '' : value.slice(colon + 1);
    if (content.startsWith(' ')) content = content.slice(1);
    if (field === 'data') dataLines.push(content);
    else if (field === 'event') eventType = content;
    else if (field === 'id' && !content.includes('\0')) lastEventId = content;
  }

  return {
    get lastEventId() { return lastEventId; },
    push(chunk: string) {
      for (const char of chunk) {
        if (skipLf && char === '\n') {
          skipLf = false;
          continue;
        }
        skipLf = char === '\r';
        if (char === '\r' || char === '\n') {
          const completeLine = line;
          line = '';
          consumeLine(completeLine);
        } else {
          line += char;
        }
      }
    },
  };
}

export function createKhaClient(config: KhaClientConfig) {
  const baseUrl = (config.baseUrl.trim() || KHA_DEFAULT_BASE_URL).replace(/\/+$/, '');
  const url = new URL(baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('KHA Base URL 必须是有效的 HTTP(S) 地址，且不能包含凭据、查询或片段');
  }
  const fetchImpl = config.fetchImpl ?? globalThis.fetch.bind(globalThis);

  async function request(path: string, init: RequestInit = {}) {
    if (!config.apiKey.trim()) throw new Error('请先配置 KIMI_API_KEY');
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${config.apiKey.trim()}`);
    headers.set('kimi-api-version', config.apiVersion ?? '2026-09-01-beta');
    headers.set('Content-Type', 'application/json');
    const response = await fetchImpl(`${baseUrl}${path}`, { ...init, headers });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`KHA ${response.status} ${response.statusText}${detail ? `: ${detail}` : ''}`);
    }
    return response;
  }

  return {
    async listAgents(): Promise<KhaAgent[]> {
      const response = await request('/v1/agents', { method: 'GET' });
      const body: unknown = await response.json();
      const list = Array.isArray(body) ? body : (body as { data?: unknown; agents?: unknown } | null)?.data
        ?? (body as { agents?: unknown } | null)?.agents;
      if (!Array.isArray(list) || !list.every((item: unknown) =>
        typeof item === 'object' && item !== null && 'id' in item && typeof item.id === 'string'
        && 'name' in item && typeof item.name === 'string')) {
        throw new Error('KHA Agent 列表格式无效');
      }
      return list as KhaAgent[];
    },

    async createSession(params: { agentId: string; vaultIds?: string[] }): Promise<KhaSession> {
      const response = await request('/v1/sessions', {
        method: 'POST',
        body: JSON.stringify({
          agent_id: params.agentId,
          ...(params.vaultIds === undefined ? {} : {
            resources: params.vaultIds.slice(0, 16).map((vault_id) => ({ type: 'vault', vault_id })),
          }),
        }),
      });
      const session = await response.json() as KhaSession;
      if (!session || typeof session.id !== 'string' || typeof session.agent_id !== 'string' || typeof session.status !== 'string') {
        throw new Error('KHA Session 格式无效');
      }
      return session;
    },

    async streamSessionEvents(sessionId: string, opts: {
      lastEventId?: string;
      signal?: AbortSignal;
      onEvent: (event: KhaSseEvent) => void;
      onOpen?: () => void;
    }): Promise<{ lastEventId?: string }> {
      opts.signal?.throwIfAborted();
      const headers = new Headers({ Accept: 'text/event-stream' });
      if (opts.lastEventId !== undefined) headers.set('Last-Event-ID', opts.lastEventId);
      const response = await request(`/v1/sessions/${encodeURIComponent(sessionId)}/events/stream`, {
        method: 'GET', headers, signal: opts.signal,
      });
      if (!response.body) throw new Error('KHA SSE 响应没有数据流');
      if (!response.headers.get('Content-Type')?.toLowerCase().startsWith('text/event-stream')) {
        await response.body.cancel();
        throw new Error('KHA SSE 响应类型不是 text/event-stream');
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: true });
      const parser = createKhaSseParser((event) => {
        opts.signal?.throwIfAborted();
        opts.onEvent(event);
      }, opts.lastEventId);
      let rejectAbort: (reason?: unknown) => void = () => {};
      const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
      const onAbort = () => rejectAbort(opts.signal?.reason);
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      try {
        opts.signal?.throwIfAborted();
        opts.onOpen?.();
        while (true) {
          const { done, value } = await Promise.race([reader.read(), aborted]);
          opts.signal?.throwIfAborted();
          if (done) {
            parser.push(decoder.decode());
            return parser.lastEventId === undefined ? {} : { lastEventId: parser.lastEventId };
          }
          parser.push(decoder.decode(value, { stream: true }));
        }
      } finally {
        opts.signal?.removeEventListener('abort', onAbort);
        try {
          await reader.cancel();
        } finally {
          reader.releaseLock();
        }
      }
    },

    async sendUserMessage(sessionId: string, text: string): Promise<void> {
      await request(`/v1/sessions/${encodeURIComponent(sessionId)}/events`, {
        method: 'POST',
        body: JSON.stringify({ type: 'user.message', content: [{ type: 'text', text }] }),
      });
    },

    async getArtifact(artifactId: string): Promise<KhaArtifact> {
      const response = await request(`/v1/artifacts/${encodeURIComponent(artifactId)}`, { method: 'GET' });
      const artifact = await response.json() as KhaArtifact;
      if (!artifact || typeof artifact.id !== 'string' || typeof artifact.name !== 'string') {
        throw new Error('KHA Artifact 格式无效');
      }
      return artifact;
    },

    async downloadArtifactContent(artifactId: string): Promise<{ blob: Blob; contentType: string; filename?: string }> {
      const response = await request(`/v1/artifacts/${encodeURIComponent(artifactId)}/content`, { method: 'GET' });
      const disposition = response.headers.get('Content-Disposition') ?? '';
      const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
      const plain = /filename=(?:"([^"]*)"|([^;]+))/i.exec(disposition);
      const filename = encoded === undefined ? (plain?.[1] ?? plain?.[2])?.trim() : decodeURIComponent(encoded.trim());
      return {
        blob: await response.blob(),
        contentType: response.headers.get('Content-Type') ?? 'application/octet-stream',
        ...(filename === undefined ? {} : { filename }),
      };
    },
  };
}
