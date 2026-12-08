export interface KhaClientConfig {
  baseUrl: string;
  apiKey: string;
  apiVersion?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export interface KhaAgent {
  id: string;
  name: string;
  description?: string;
  scope?: string;
  model?: string | { id: string; provider?: string };
  tags?: string[];
  plugins?: { plugin_id: string; version?: string }[];
  skills?: { skill_id: string; version?: string }[];
}

export interface KhaEnvironment {
  id: string;
  name: string;
  description?: string;
  scope?: string;
  build_status?: string;
}

export interface KhaPlugin {
  id: string;
  name: string;
  display_name?: string;
  icon_url?: string;
  description?: string;
  categories?: string[];
  keywords?: string[];
  version?: string;
  scope?: string;
  status?: string;
}

export interface KhaSkill {
  id: string;
  name: string;
  display_name?: string;
  icon_url?: string;
  description?: string;
  categories?: string[];
  latest_version?: string;
  scope?: string;
  status?: string;
}

export interface KhaUsage {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
}

export interface KhaListParams {
  limit?: number;
  page_token?: string;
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
export const KHA_DEFAULT_ENVIRONMENT_ID = 'env_01m8vh6s9qeq08b5ggbw05ws7c';
export const KHA_CONFIG_KEY = 'yunyan.kha.config';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readKhaConfig(): { baseUrl: string; apiKey: string } {
  const saved = localStorage.getItem(KHA_CONFIG_KEY);
  const config: unknown = saved === null ? {} : JSON.parse(saved);
  if (!isRecord(config)
    || (config.baseUrl !== undefined && typeof config.baseUrl !== 'string')
    || (config.apiKey !== undefined && typeof config.apiKey !== 'string')
    || (config.mode !== undefined && config.mode !== 'local' && config.mode !== 'kha')) {
    throw new Error('已保存的 KHA 配置格式无效，请重新保存');
  }
  const envKey: unknown = import.meta.env.VITE_KHA_API_KEY;
  const envUrl: unknown = import.meta.env.VITE_KHA_BASE_URL;
  const apiKey = (typeof config.apiKey === 'string' ? config.apiKey : typeof envKey === 'string' ? envKey : '').trim();
  const baseUrl = (typeof config.baseUrl === 'string' ? config.baseUrl : typeof envUrl === 'string' ? envUrl : '').trim()
    || KHA_DEFAULT_BASE_URL;
  return { baseUrl, apiKey };
}

export function createKhaSseParser(onEvent: (event: KhaSseEvent) => void, initialId?: string) {
  let line = '';
  let skipLf = false;
  let eventType = '';
  let dataLines: string[] = [];
  let lastEventId = initialId;
  let hasEventId = false;

  function consumeLine(value: string) {
    if (value === '') {
      const type = eventType;
      const lines = dataLines;
      const explicitId = hasEventId;
      eventType = '';
      dataLines = [];
      hasEventId = false;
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
      const envelope = data as Record<string, unknown>;
      if (!explicitId && typeof envelope.type === 'string' && typeof envelope.id === 'string' && !envelope.id.includes('\0')) lastEventId = envelope.id;
      onEvent({
        ...(lastEventId === undefined ? {} : { id: lastEventId }),
        type: type && type !== 'message' ? type : typeof envelope.type === 'string' ? envelope.type : 'message',
        data: isRecord(envelope.data) ? envelope.data : envelope,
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
    else if (field === 'id' && !content.includes('\0')) {
      lastEventId = content;
      hasEventId = true;
    }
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

  const desktopProxy = !config.fetchImpl && baseUrl === KHA_DEFAULT_BASE_URL
    && typeof window !== 'undefined' && window.location.origin === 'app://renderer';
  const devProxy = !config.fetchImpl && import.meta.env?.DEV && baseUrl === KHA_DEFAULT_BASE_URL
    && typeof window !== 'undefined' && /^https?:/.test(window.location.origin);
  const requestBaseUrl = desktopProxy || devProxy ? `${window.location.origin}/__kha` : baseUrl;

  async function request(path: string, init: RequestInit = {}) {
    if (!config.apiKey.trim()) throw new Error('请先配置 KIMI_API_KEY');
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${config.apiKey.trim()}`);
    headers.set('kimi-api-version', config.apiVersion ?? '2026-09-01-beta');
    headers.set('Content-Type', 'application/json');
    if (desktopProxy) headers.set('x-kimi-kha-proxy', '1');
    const response = await fetchImpl(`${requestBaseUrl}${path}`, { ...init, signal: init.signal ?? config.signal, headers });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`KHA ${response.status} ${response.statusText}${detail ? `: ${detail}` : ''}`);
    }
    return response;
  }

  async function list<T>(resource: string, label: string, params: KhaListParams = {}): Promise<T[]> {
    const items: T[] = [];
    let pageToken = params.page_token;
    const seenTokens = new Set<string>();
    while (true) {
      if (pageToken !== undefined) seenTokens.add(pageToken);
      const query = new URLSearchParams();
      if (params.limit !== undefined) query.set('limit', String(params.limit));
      if (pageToken !== undefined) query.set('page_token', pageToken);
      const response = await request(`/v1/${resource}${query.size ? `?${query}` : ''}`, { method: 'GET' });
      const body: unknown = await response.json();
      const entries: unknown = Array.isArray(body) ? body : isRecord(body) ? body.items ?? body.data ?? body[resource] ?? body.agents : undefined;
      if (!Array.isArray(entries) || !entries.every((item: unknown) => isRecord(item) && typeof item.id === 'string'
        && (resource === 'sessions' ? typeof item.agent_id === 'string' && typeof item.status === 'string' : typeof item.name === 'string'))) {
        throw new Error(`KHA ${label} 列表格式无效`);
      }
      items.push(...entries as T[]);
      const next: unknown = isRecord(body) ? body.next_page_token : undefined;
      if (next === undefined || next === '') return items;
      if (typeof next !== 'string' || seenTokens.has(next)) throw new Error(`KHA ${label} 分页标记无效`);
      pageToken = next;
    }
  }

  return {
    listAgents(params?: KhaListParams): Promise<KhaAgent[]> {
      return list('agents', 'Agent', params);
    },
    listEnvironments(params?: KhaListParams): Promise<KhaEnvironment[]> {
      return list('environments', 'Environment', params);
    },
    listPlugins(params?: KhaListParams): Promise<KhaPlugin[]> {
      return list('plugins', 'Plugin', params);
    },
    listSkills(params?: KhaListParams): Promise<KhaSkill[]> {
      return list('skills', 'Skill', params);
    },
    listSessions(params?: KhaListParams): Promise<KhaSession[]> {
      return list('sessions', 'Session', params);
    },

    async listSessionEvents(sessionId: string, opts?: { limit?: number }): Promise<{ items: KhaSseEvent[]; streamCursor?: string }> {
      const limit = opts?.limit ?? 100;
      const response = await request(`/v1/sessions/${encodeURIComponent(sessionId)}/events?limit=${limit}`, { method: 'GET' });
      const body: unknown = await response.json();
      if (!isRecord(body) || !Array.isArray(body.items)
        || (body.stream_cursor !== undefined && typeof body.stream_cursor !== 'string')) {
        throw new Error('KHA 会话历史格式无效');
      }
      const items = body.items.map((item: unknown): KhaSseEvent => {
        if (!isRecord(item) || typeof item.type !== 'string'
          || (item.data !== undefined && !isRecord(item.data))
          || (item.id !== undefined && typeof item.id !== 'string')) {
          throw new Error('KHA 会话历史事件格式无效');
        }
        return { ...(item.id === undefined ? {} : { id: item.id }), type: item.type, data: isRecord(item.data) ? item.data : {} };
      });
      return { items, ...(body.stream_cursor === undefined ? {} : { streamCursor: body.stream_cursor }) };
    },

    async createSession(params: { agentId: string; environmentId: string; vaultIds?: string[] }): Promise<KhaSession> {
      if (!params.environmentId.trim()) throw new Error('KHA 创建会话必须指定 environment_id');
      const response = await request('/v1/sessions', {
        method: 'POST',
        body: JSON.stringify({
          agent_id: params.agentId,
          environment_id: params.environmentId,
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
        body: JSON.stringify({ events: [{ type: 'user.message', data: { content: [{ type: 'text', text }] } }] }),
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
