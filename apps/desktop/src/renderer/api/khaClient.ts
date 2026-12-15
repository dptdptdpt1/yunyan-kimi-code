import { KhaError, khaHttpError } from './khaErrors';

export interface KhaClientConfig {
  baseUrl: string;
  apiKey: string;
  apiVersion?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export interface KhaAgent {
  version?: string;
  multiagent?: { agents?: { id: string; version?: string }[] };
  id: string;
  name: string;
  description?: string;
  scope?: string;
  model?: string | { id: string; provider?: string };
  tags?: string[];
  system?: string;
  tools?: { type: string; name?: string; mcp_server_name?: string; description?: string; input_schema?: Record<string, unknown>; default_config?: Record<string, unknown>; configs?: Record<string, unknown>[] }[];
  mcp_servers?: { type: string; name: string; url: string }[];
  plugins?: { plugin_id: string; version?: string }[];
  skills?: { skill_id: string; version?: string }[];
}

export interface KhaAgentInput {
  name: string;
  description: string;
  model: { id: string; provider?: string };
  system: string;
  tools: NonNullable<KhaAgent['tools']>;
  skills: NonNullable<KhaAgent['skills']>;
  plugins: NonNullable<KhaAgent['plugins']>;
}

export interface KhaBalance {
  available: number;
  voucher: number;
  cash: number;
}

export function khaBalanceText(amount: number, baseUrl: string): string {
  const value = amount.toFixed(2);
  const host = new URL(baseUrl.trim() || KHA_DEFAULT_BASE_URL).hostname;
  if (host === 'api.moonshot.cn') return `¥${value}`;
  if (host === 'api.moonshot.ai') return `$${value}`;
  return value;
}

export interface KhaEnvironment {
  id: string;
  name: string;
  description?: string;
  scope?: string;
  build_status?: string;
}

export interface KhaPlugin {
  skills?: { name: string; description: string }[];
  mcp_servers?: { mcp_key: string; name: string; description: string; needs_oauth: boolean; url?: string }[];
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
  page_size?: number;
  status?: string;
  policy_type?: string;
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

export interface KhaTriggerInput {
  name: string;
  agent_id: string;
  environment_id: string;
  initial_events: { type: 'user.message'; data: { content: { type: 'text'; text: string }[] } }[];
  session_mode: 'new_session' | 'reuse_session';
  policy: { type: 'cron'; expression: string; timezone: string };
}

export interface KhaTrigger extends Omit<KhaTriggerInput, 'environment_id' | 'initial_events'> {
  id: string;
  initial_events?: KhaTriggerInput['initial_events'];
  environment_id?: string;
  status: 'active' | 'paused' | 'archived';
  origin_type?: string;
  upcoming_runs_at?: string[];
  last_run_at?: string;
  paused_reason?: { type: string; error?: { type: string; message: string } };
}

export interface KhaTriggerRun {
  id: string;
  trigger_id: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  session_id?: string;
  created_at: string;
  finished_at?: string;
  error?: { type: string; message: string };
}

export interface KhaSseEvent {
  id?: string;
  eventId?: string;
  type: string;
  data: Record<string, unknown>;
}

function parseAgent(body: unknown): KhaAgent {
  if (!isRecord(body) || typeof body.id !== 'string' || typeof body.name !== 'string') throw new Error('KHA Agent 格式无效');
  return body as unknown as KhaAgent;
}

export const KHA_DEFAULT_BASE_URL = 'https://api.moonshot.cn';
export const KHA_DEFAULT_ENVIRONMENT_ID = 'env_01m8vh6s9qeq08b5ggbw05ws7c';
export const KHA_CONFIG_KEY = 'yunyan.kha.config';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTrigger(value: unknown): value is KhaTrigger {
  return isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string'
    && typeof value.agent_id === 'string' && ['active', 'paused', 'archived'].includes(String(value.status))
    && ['new_session', 'reuse_session'].includes(String(value.session_mode))
    && isRecord(value.policy) && value.policy.type === 'cron'
    && typeof value.policy.expression === 'string' && typeof value.policy.timezone === 'string'
    && (value.environment_id === undefined || typeof value.environment_id === 'string')
    && (value.initial_events === undefined || Array.isArray(value.initial_events) && value.initial_events.every((event: unknown) => isRecord(event) && event.type === 'user.message' && isRecord(event.data) && Array.isArray(event.data.content) && event.data.content.every((block: unknown) => isRecord(block) && typeof block.type === 'string')))
    && (value.origin_type === undefined || typeof value.origin_type === 'string')
    && (value.paused_reason === undefined || isRecord(value.paused_reason) && (value.paused_reason.error === undefined || isRecord(value.paused_reason.error) && typeof value.paused_reason.error.message === 'string'))
    && (value.upcoming_runs_at === undefined || Array.isArray(value.upcoming_runs_at) && value.upcoming_runs_at.every((time: unknown) => typeof time === 'string' && Number.isFinite(Date.parse(time))));
}

function isTriggerRun(value: unknown): value is KhaTriggerRun {
  return isRecord(value) && typeof value.id === 'string' && typeof value.trigger_id === 'string'
    && ['pending', 'running', 'completed', 'failed', 'skipped'].includes(String(value.status))
    && typeof value.created_at === 'string' && Number.isFinite(Date.parse(value.created_at))
    && (value.session_id === undefined || typeof value.session_id === 'string')
    && (value.error === undefined || isRecord(value.error) && typeof value.error.message === 'string');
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
      const envelope = data as Record<string, unknown>;
      onEvent({
        ...(lastEventId === undefined ? {} : { id: lastEventId }),
        ...(typeof envelope.type === 'string' && typeof envelope.id === 'string' ? { eventId: envelope.id } : {}),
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
  const apiKey = config.apiKey.trim();
  if (apiKey && !/^[\x21-\x7E]+$/.test(apiKey)) {
    throw new Error('KIMI_API_KEY 包含非法字符。请粘贴有效密钥，不要包含中文、全角符号、空格或换行。');
  }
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
    if (!apiKey) throw new Error('请先配置 KIMI_API_KEY');
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${apiKey}`);
    headers.set('kimi-api-version', config.apiVersion ?? '2026-09-01-beta');
    headers.set('Content-Type', 'application/json');
    if (desktopProxy) headers.set('x-kimi-kha-proxy', '1');
    const signal = init.signal ?? config.signal;
    let response: Response;
    try { response = await fetchImpl(`${requestBaseUrl}${path}`, { ...init, signal, headers }); }
    catch (cause) {
      signal?.throwIfAborted();
      throw new KhaError({ kind: 'network', message: `KHA 网络请求失败：${cause instanceof Error ? cause.message : String(cause)}` });
    }
    if (!response.ok) {
      const detail = await response.text();
      throw khaHttpError(response, detail);
    }
    return response;
  }

  async function list<T>(resource: string, label: string, params: KhaListParams = {}, validate?: (value: unknown) => boolean): Promise<T[]> {
    const items: T[] = [];
    let pageToken = params.page_token;
    const seenTokens = new Set<string>();
    while (true) {
      if (pageToken !== undefined) seenTokens.add(pageToken);
      const query = new URLSearchParams();
      if (params.limit !== undefined) query.set('limit', String(params.limit));
      if (params.page_size !== undefined) query.set('page_size', String(params.page_size));
      if (params.status !== undefined) query.set('status', params.status);
      if (params.policy_type !== undefined) query.set('policy_type', params.policy_type);
      if (pageToken !== undefined) query.set('page_token', pageToken);
      const response = await request(`/v1/${resource}${query.size ? `?${query}` : ''}`, { method: 'GET' });
      const body: unknown = await response.json();
      const entries: unknown = Array.isArray(body) ? body : isRecord(body) ? body.items ?? body.data ?? body[resource] ?? body.agents : undefined;
      if (!Array.isArray(entries) || !entries.every((item: unknown) => validate ? validate(item) : isRecord(item) && typeof item.id === 'string'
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
    async getPlugin(id: string): Promise<KhaPlugin> {
      const response = await request(`/v1/plugins/${encodeURIComponent(id)}`, { method: 'GET' });
      const body: unknown = await response.json();
      if (!isRecord(body) || body.id !== id || typeof body.name !== 'string'
        || (body.skills !== undefined && (!Array.isArray(body.skills) || !body.skills.every((item: unknown) => isRecord(item) && typeof item.name === 'string' && typeof item.description === 'string')))
        || (body.mcp_servers !== undefined && (!Array.isArray(body.mcp_servers) || !body.mcp_servers.every((item: unknown) => isRecord(item) && typeof item.mcp_key === 'string' && typeof item.name === 'string' && typeof item.description === 'string' && typeof item.needs_oauth === 'boolean')))) {
        throw new Error('KHA 插件详情格式无效');
      }
      return body as unknown as KhaPlugin;
    },
    async getSkillContent(id: string, version: string): Promise<string> {
      if (!version.trim()) throw new Error('云端未提供技能版本，无法读取正文');
      const response = await request(`/v1/skills/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}/content?format=markdown`, { method: 'GET' });
      const contentType = response.headers.get('Content-Type')?.split(';')[0]?.trim();
      if (contentType !== 'text/markdown' && contentType !== 'text/plain') throw new Error('KHA 技能正文格式无效');
      const content = await response.text();
      if (!content.trim()) throw new Error('KHA 技能正文为空');
      return content;
    },
    listSessions(params?: KhaListParams): Promise<KhaSession[]> {
      return list('sessions', 'Session', params);
    },

    async listTriggers(includeArchived = false): Promise<KhaTrigger[]> {
      const params = { page_size: 100, policy_type: 'cron' };
      const current = await list<KhaTrigger>('triggers', '定时任务', params, isTrigger);
      if (!includeArchived) return current;
      const archived = await list<KhaTrigger>('triggers', '定时任务', { ...params, status: 'archived' }, isTrigger);
      return [...current, ...archived.filter((task) => !current.some((item) => item.id === task.id))];
    },
    listTriggerRuns(id: string): Promise<KhaTriggerRun[]> {
      return list(`triggers/${encodeURIComponent(id)}/runs`, '执行记录', { page_size: 100 }, isTriggerRun);
    },
    async saveTrigger(input: KhaTriggerInput, id?: string): Promise<KhaTrigger> {
      if (!input.name.trim() || !input.agent_id || !input.environment_id || !input.initial_events.length
        || input.policy.expression.trim().split(/\s+/).length !== 5) throw new Error('请填写任务名称、专家、环境、任务内容和有效的执行时间');
      new Intl.DateTimeFormat('zh-CN', { timeZone: input.policy.timezone }).format();
      const response = await request(id ? `/v1/triggers/${encodeURIComponent(id)}` : '/v1/triggers', {
        method: id ? 'PATCH' : 'POST', body: JSON.stringify(input),
      });
      const task: unknown = await response.json();
      if (!isTrigger(task)) throw new Error('KHA 定时任务格式无效');
      return task;
    },
    async setTriggerState(id: string, action: 'pause' | 'unpause' | 'archive'): Promise<void> {
      await request(`/v1/triggers/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
    },
    async runTrigger(id: string): Promise<KhaTriggerRun> {
      const response = await request(`/v1/triggers/${encodeURIComponent(id)}/run`, { method: 'POST' });
      const run: unknown = await response.json();
      if (!isTriggerRun(run)) throw new Error('KHA 执行记录格式无效');
      return run;
    },

    async listSessionEvents(sessionId: string, opts?: { limit?: number }): Promise<{ items: KhaSseEvent[]; streamCursor?: string }> {
      const limit = opts?.limit ?? 100;
      const items: KhaSseEvent[] = [];
      const seenTokens = new Set<string>();
      let pageToken: string | undefined;
      let streamCursor: string | undefined;
      do {
        const query = new URLSearchParams({ page_size: String(limit) });
        if (pageToken) query.set('page_token', pageToken);
        const response = await request(`/v1/sessions/${encodeURIComponent(sessionId)}/events?${query}`, { method: 'GET' });
        const body: unknown = await response.json();
        if (!isRecord(body) || !Array.isArray(body.items)
          || (body.next_page_token !== undefined && body.next_page_token !== null && typeof body.next_page_token !== 'string')
          || (body.stream_cursor !== undefined && typeof body.stream_cursor !== 'string')) {
          throw new Error('KHA 会话历史格式无效');
        }
        items.push(...body.items.map((item: unknown): KhaSseEvent => {
          if (!isRecord(item) || typeof item.type !== 'string'
            || (item.data !== undefined && !isRecord(item.data))
            || (item.id !== undefined && typeof item.id !== 'string')) {
            throw new Error('KHA 会话历史事件格式无效');
          }
          return { ...(item.id === undefined ? {} : { id: item.id }), type: item.type, data: isRecord(item.data) ? item.data : {} };
        }));
        streamCursor = body.stream_cursor;
        pageToken = typeof body.next_page_token === 'string' && body.next_page_token ? body.next_page_token : undefined;
        if (pageToken && seenTokens.has(pageToken)) throw new Error('KHA 会话历史分页游标重复');
        if (pageToken) seenTokens.add(pageToken);
      } while (pageToken);
      return { items, ...(streamCursor === undefined ? {} : { streamCursor }) };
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
      const response = await request(`/v1/sessions/${encodeURIComponent(sessionId)}/events/stream${opts.lastEventId === undefined ? '?cursor=now' : ''}`, {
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
          const { done, value } = await Promise.race([reader.read(), aborted]).catch((cause: unknown) => {
            opts.signal?.throwIfAborted();
            throw new KhaError({ kind: 'network', message: `KHA 事件流连接断开：${cause instanceof Error ? cause.message : String(cause)}` });
          });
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

    async createAgent(input: KhaAgentInput): Promise<KhaAgent> {
      const response = await request('/v1/agents', { method: 'POST', body: JSON.stringify(input) });
      return parseAgent(await response.json());
    },

    async updateAgent(agentId: string, input: KhaAgentInput & { version?: string }): Promise<KhaAgent> {
      const { version, ...fields } = input;
      const numeric = version === undefined ? undefined : Number(version);
      const response = await request(`/v1/agents/${encodeURIComponent(agentId)}`, {
        method: 'POST',
        body: JSON.stringify({ ...fields, ...(numeric !== undefined && Number.isInteger(numeric) ? { version: numeric } : {}) }),
      });
      return parseAgent(await response.json());
    },

    async sendCustomToolResult(sessionId: string, toolUseId: string, text: string, isError = false): Promise<void> {
      await request(`/v1/sessions/${encodeURIComponent(sessionId)}/events`, {
        method: 'POST',
        body: JSON.stringify({ events: [{
          type: 'user.custom_tool_result',
          data: { custom_tool_use_id: toolUseId, content: [{ type: 'text', text }], ...(isError ? { is_error: true } : {}) },
        }] }),
      });
    },

    async sendUserMessage(sessionId: string, text: string): Promise<void> {
      await request(`/v1/sessions/${encodeURIComponent(sessionId)}/events`, {
        method: 'POST',
        body: JSON.stringify({ events: [{ type: 'user.message', data: { content: [{ type: 'text', text }] } }] }),
      });
    },

    async getBalance(): Promise<KhaBalance> {
      const response = await request('/v1/users/me/balance');
      const body: unknown = await response.json();
      const data = isRecord(body) ? body.data : undefined;
      if (!isRecord(data) || typeof data.available_balance !== 'number' || typeof data.voucher_balance !== 'number' || typeof data.cash_balance !== 'number') {
        throw new Error('KHA 余额数据格式无效');
      }
      return { available: data.available_balance, voucher: data.voucher_balance, cash: data.cash_balance };
    },

    async updateSessionTitle(sessionId: string, title: string): Promise<void> {
      await request(`/v1/sessions/${encodeURIComponent(sessionId)}`, { method: 'PATCH', body: JSON.stringify({ title }) });
    },

    async archiveSession(sessionId: string): Promise<void> {
      await request(`/v1/sessions/${encodeURIComponent(sessionId)}/archive`, { method: 'POST' });
    },

    async deleteSession(sessionId: string): Promise<void> {
      await request(`/v1/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
    },

    async interruptSession(sessionId: string): Promise<{ controlEpoch?: number }> {
      const response = await request(`/v1/sessions/${encodeURIComponent(sessionId)}/events`, {
        method: 'POST',
        body: JSON.stringify({ events: [{ type: 'user.interrupt' }] }),
      });
      const text = await response.text();
      const body: unknown = text.trim() ? JSON.parse(text) : {};
      const epoch = isRecord(body) ? body.control_epoch : undefined;
      if (epoch !== undefined && typeof epoch !== 'number') throw new Error('KHA 停止响应格式无效');
      return epoch === undefined ? {} : { controlEpoch: epoch };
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
