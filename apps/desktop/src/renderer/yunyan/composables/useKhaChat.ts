import { computed, effectScope, onScopeDispose, ref, watch } from 'vue';
import { useConfirmDialog } from '@moonshot-ai/app-client/composables';
import { HANDOFF_TOOL, LIST_AGENTS_TOOL, YUNYAN_ASSISTANT_CONFIG, YUNYAN_ASSISTANT_NAME, assistantNeedsUpdate, isYunyanAssistant } from '../config/assistant';
import { useKhaCatalog } from './useKhaCatalog';
import { v4 as uuid } from 'uuid';
import { createKhaClient, readKhaConfig, KHA_CONFIG_KEY, KHA_DEFAULT_BASE_URL, KHA_DEFAULT_ENVIRONMENT_ID, type KhaAgent, type KhaArtifact, type KhaBalance, type KhaEnvironment, type KhaSseEvent, type KhaUsage } from '../../api/khaClient';
import { KhaError, isKhaRetryableRateLimit, khaErrorText as errorText, khaEventError, retryKhaRateLimit, waitForKhaRetry, type KhaErrorDetails, type KhaRetryWait } from '../../api/khaErrors';

let singleton: ReturnType<typeof createKhaChat> | undefined;
let scope: ReturnType<typeof effectScope> | undefined;

export interface KhaSessionSummary {
  id: string;
  title: string;
  agentId: string;
  updatedAt: string;
  status: string;
}

export function useKhaChat() {
  if (!singleton) {
    scope = effectScope(true);
    singleton = scope.run(createKhaChat)!;
  }
  return singleton;
}

export function resetKhaChatForTest(): void {
  scope?.stop();
  scope = undefined;
  singleton = undefined;
}

export interface KhaChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  thinking: string;
  toolCalls: { name: string; status: 'running' | 'done' | 'error'; summary?: string }[];
  artifacts: KhaArtifact[];
  error?: string;
  stopped?: boolean;
  diagnostic?: KhaErrorDetails;
  usage?: KhaUsage;
  handoff?: KhaHandoff;
}

export interface KhaHandoff {
  toolUseId: string;
  agentId: string;
  agentName: string;
  brief: string;
  reason: string;
  status: 'pending' | 'sending' | 'accepted' | 'declined' | 'expired';
  error?: string;
}

const HANDOFF_ACCEPTED_PREFIX = '用户已同意转交';

function customToolCall(event: KhaSseEvent): { id?: string; name?: string; input: Record<string, unknown>; permission?: unknown } {
  const data = record(event.data.custom_tool_use) ?? event.data;
  const id = data.custom_tool_use_id ?? data.id ?? event.eventId ?? event.id;
  return {
    ...(typeof id === 'string' && id ? { id } : {}),
    ...(typeof data.name === 'string' ? { name: data.name } : {}),
    input: record(data.input) ?? {},
    permission: data.evaluated_permission ?? event.data.evaluated_permission,
  };
}

function customToolResult(event: KhaSseEvent): { id?: string; text: string } {
  const data = record(event.data.custom_tool_result) ?? event.data;
  const id = data.custom_tool_use_id;
  return { ...(typeof id === 'string' && id ? { id } : {}), text: eventText(data) };
}

const SESSION_STATUSES = ['idle', 'running', 'stopping', 'completed', 'error', 'terminated'] as const;
export type KhaSessionStatus = (typeof SESSION_STATUSES)[number];

function isSessionStatus(value: unknown): value is KhaSessionStatus {
  return SESSION_STATUSES.some((status) => status === value);
}

function untitledSessionName(createdAt: string | undefined): string {
  const time = createdAt ? new Date(createdAt) : undefined;
  if (!time || Number.isNaN(time.getTime())) return '未命名对话';
  return `对话 · ${time.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function eventText(data: Record<string, unknown>, contentType: 'text' | 'thinking' = 'text'): string {
  if (typeof data.delta === 'string') return data.delta;
  if (typeof data.text === 'string') return data.text;
  if (typeof data.thinking === 'string') return data.thinking;
  if (typeof data.content === 'string') return data.content;
  if (Array.isArray(data.content)) {
    return data.content.map((part: unknown) => {
      const block = record(part);
      const value = block?.[contentType];
      return block?.type === contentType && typeof value === 'string' ? value : '';
    }).join('');
  }
  return '';
}

function eventArtifactIds(data: Record<string, unknown>): string[] {
  const artifacts: unknown[] = Array.isArray(data.artifacts) ? data.artifacts : [];
  const content: unknown[] = Array.isArray(data.content) ? data.content : [];
  const values = [data.artifact_id, data.artifact, ...artifacts,
    ...content.filter((block) => record(block)?.type === 'artifact')];
  return [...new Set(values.flatMap((value) => {
    const item = record(value);
    const id = typeof value === 'string' ? value : item?.artifact_id ?? item?.id;
    return typeof id === 'string' && id ? [id] : [];
  }))];
}

function createKhaChat() {
  const configRevision = ref(0);
  const baseUrl = ref(KHA_DEFAULT_BASE_URL);
  const apiKey = ref('');
  const agents = ref<KhaAgent[]>([]);
  const selectedAgentId = ref('');
  const assistantAgentId = ref('');
  const sessionAgentId = ref('');
  const handoffFrom = ref<{ sessionId: string; title: string }>();
  const pendingHandoffs = new Map<string, { sessionId: string; client: ReturnType<typeof createKhaClient>; finish: () => Promise<void> }>();
  const environments = ref<KhaEnvironment[]>([]);
  const selectedEnvironmentId = ref(KHA_DEFAULT_ENVIRONMENT_ID);
  const sessionId = ref<string | null>(null);
  const sessions = ref<KhaSessionSummary[]>([]);
  const loadingSessions = ref(false);
  const sessionsError = ref('');
  const loadingHistory = ref(false);
  let historyController: AbortController | undefined;
  const sessionCache = new Map<string, {
    artifacts: KhaArtifact[];
    environmentId: string;
  }>();
  let sessionsController: AbortController | undefined;
  const sessionTitle = ref('');
  const lastUsage = ref<KhaUsage | null>(null);
  const sessionStatus = ref<KhaSessionStatus>('idle');
  const stopping = ref(false);
  let activeStop: { sessionId: string; requested: boolean; epoch?: number; submitted: () => boolean } | undefined;
  const messages = ref<KhaChatMessage[]>([]);
  const draft = ref('');
  const artifacts = ref<KhaArtifact[]>([]);
  const artifactError = ref('');
  const loadingAgents = ref(false);
  const agentsError = ref('');
  const balance = ref<KhaBalance>();
  const balanceError = ref('');
  const checkingBalance = ref(false);
  let balanceController: AbortController | undefined;
  const sending = ref(false);
  const error = ref('');
  const retryWait = ref<KhaRetryWait>();
  const retrySeconds = ref(0);
  const recoveryMode = ref<'send' | 'listen' | 'refresh' | 'continue' | ''>('');
  const recoveryLabel = computed(() => ({ send: '重试发送', listen: '重新接收输出', refresh: '刷新会话', continue: '继续当前对话', '': '' })[recoveryMode.value]);
  const awaitingRecovery = computed(() => recoveryMode.value === 'listen' || recoveryMode.value === 'refresh');
  let recoveryAction: (() => Promise<void>) | undefined;
  watch(retryWait, (wait, _old, cleanup) => {
    if (!wait) { retrySeconds.value = 0; return; }
    const update = () => { retrySeconds.value = Math.max(0, Math.ceil((wait.retryAt - Date.now()) / 1000)); };
    update();
    const timer = setInterval(update, 250);
    cleanup(() => clearInterval(timer));
  }, { flush: 'sync' });

  function setRecovery(mode: typeof recoveryMode.value, action?: () => Promise<void>) {
    recoveryMode.value = mode;
    recoveryAction = action;
  }

  async function recoverLastTurn() {
    if (sending.value || loadingHistory.value) return;
    await recoveryAction?.();
  }

  let activeController: AbortController | undefined;
  let activeArtifactController: AbortController | undefined;
  let agentsController: AbortController | undefined;
  let generation = 0;
  let disposed = false;
  let lastEventId: string | undefined;
  const seenEventIds = new Set<string>();
  const objectUrls = new Set<string>();

  try {
    const cfg = readKhaConfig();
    createKhaClient(cfg);
    baseUrl.value = cfg.baseUrl;
    apiKey.value = cfg.apiKey;
  } catch (reason) {
    error.value = errorText(reason);
  }

  function abortStream() {
    generation += 1;
    historyController?.abort();
    historyController = undefined;
    loadingHistory.value = false;
    activeController?.abort();
    activeArtifactController?.abort();
    activeController = undefined;
    activeArtifactController = undefined;
    if (sending.value) {
      const response = messages.value.at(-1);
      if (response?.role === 'assistant') {
        response.error = retryWait.value ? '已取消自动等待。' : '已停止接收；云端任务可能仍在运行。';
        error.value = response.error;
      }
      sessionStatus.value = 'idle';
    }
    retryWait.value = undefined;
    sending.value = false;
  }

  function startNewSession() {
    if (sessionId.value && !loadingHistory.value) {
      sessionCache.set(sessionId.value, {
        artifacts: artifacts.value, environmentId: selectedEnvironmentId.value,
      });
    }
    abortStream();
    setRecovery('');
    draft.value = '';
    sessionId.value = null;
    sessionAgentId.value = '';
    handoffFrom.value = undefined;
    sessionTitle.value = '';
    lastUsage.value = null;
    lastEventId = undefined;
    seenEventIds.clear();
    sessionStatus.value = 'idle';
    messages.value = [];
    artifacts.value = [];
    artifactError.value = '';
    error.value = '';
  }

  async function confirmLeaveCurrentTurn(target: { sessionId?: string; keepDraft?: boolean } = {}): Promise<boolean> {
    if (target.sessionId !== undefined && target.sessionId === sessionId.value && !error.value) return true;
    const running = sending.value;
    const losesDraft = !target.keepDraft && Boolean(draft.value.trim());
    if (!running && !losesDraft) return true;
    const consequences = [
      running ? '当前回复将停止接收（云端任务可能仍在运行，稍后可在对话列表中重新打开查看）' : '',
      losesDraft ? '输入框中未发送的内容将被清空' : '',
    ].filter(Boolean);
    return useConfirmDialog().confirm({
      title: running ? '离开正在生成的回复？' : '放弃未发送的内容？',
      message: `${consequences.join('；')}。`,
      confirmLabel: '离开',
      cancelLabel: '留在当前对话',
      initialFocus: 'cancel',
    });
  }

  function startCatalogConversation(prompt: string, agentId?: string) {
    startNewSession();
    if (agentId) selectedAgentId.value = agentId;
    draft.value = prompt;
  }

  async function launchCatalogConversation(prompt: string, agentId?: string): Promise<boolean> {
    if (!await confirmLeaveCurrentTurn({ keepDraft: prompt === draft.value })) return false;
    startCatalogConversation(prompt, agentId);
    return true;
  }

  async function selectSession(id: string, force = false) {
    if (sessionId.value === id && !error.value && !force) return;
    const session = sessions.value.find((item) => item.id === id);
    if (!session) {
      sessionsError.value = '找不到此云端会话，请刷新对话列表。';
      return;
    }
    startNewSession();
    const cached = sessionCache.get(id);
    selectedAgentId.value = isAssistantAgent(session.agentId) ? '' : session.agentId;
    sessionAgentId.value = session.agentId;
    if (cached) selectedEnvironmentId.value = cached.environmentId;
    sessionTitle.value = session.title;
    sessionId.value = id;
    if (session.status === 'running' || session.status === 'stopping') sessionStatus.value = session.status;
    setRecovery('refresh', () => selectSession(id, true));
    const turn = generation;
    const controller = new AbortController();
    historyController = controller;
    loadingHistory.value = true;
    try {
      const client = createKhaClient({ baseUrl: baseUrl.value, apiKey: apiKey.value, signal: controller.signal });
      const history = await client.listSessionEvents(id);
      if (turn !== generation || controller.signal.aborted) return;
      const replayed: KhaChatMessage[] = [];
      const toolIndices = new Map<string, number>();
      let response: KhaChatMessage | undefined;
      const artifactOwners = new Map<string, KhaChatMessage | undefined>();
      for (const event of history.items) {
        if (event.id) seenEventIds.add(event.id);
        if (event.type === 'user.message') {
          replayed.push({ id: event.id ?? uuid(), role: 'user', text: eventText(event.data), thinking: '', toolCalls: [], artifacts: [] });
          response = undefined;
          toolIndices.clear();
        } else {
          if (['agent.thinking', 'agent.tool_use', 'agent.tool_result', 'agent.custom_tool_use', 'agent.message', 'session.error'].includes(event.type) && !response) {
            response = { id: event.id ?? uuid(), role: 'assistant', text: '', thinking: '', toolCalls: [], artifacts: [] };
            replayed.push(response);
          }
          if (event.type === 'session.status') {
            const status = event.data.status;
            if (!isSessionStatus(status)) {
              throw new Error(`未知的 KHA 会话状态：${String(status)}`);
            }
            sessionStatus.value = status;
          } else if (event.type === 'session.error' && response) {
            const reason = khaEventError(event.data, 'session');
            response.error = errorText(reason);
            response.diagnostic = reason.details;
          } else {
            applyMessageEvent(event, response, toolIndices);
          }
        }
        for (const id of eventArtifactIds(event.data)) artifactOwners.set(id, response);
      }
      const restoredArtifacts = new Map((cached?.artifacts ?? []).map((artifact) => [artifact.id, artifact]));
      let failedArtifacts = 0;
      let artifactFailure = '';
      await Promise.all([...artifactOwners].map(async ([artifactId, owner]) => {
        try {
          const artifact = await client.getArtifact(artifactId);
          if (turn !== generation || controller.signal.aborted) return;
          restoredArtifacts.set(artifactId, artifact);
          owner?.artifacts.push(artifact);
        } catch (reason) {
          failedArtifacts += 1;
          artifactFailure = errorText(reason);
        }
      }));
      if (turn !== generation || controller.signal.aborted) return;
      for (const message of replayed) {
        if (message.handoff?.status === 'pending') message.handoff.status = 'expired';
      }
      messages.value = replayed;
      artifacts.value = [...restoredArtifacts.values()];
      if (failedArtifacts) artifactError.value = `${failedArtifacts} 个产物加载失败：${artifactFailure}`;
      lastEventId = history.streamCursor;
      setRecovery('');
      const live = sessionStatus.value === 'running' || sessionStatus.value === 'stopping';
      if (live && messages.value.at(-1)?.role !== 'assistant') {
        messages.value.push({ id: uuid(), role: 'assistant', text: '', thinking: '', toolCalls: [], artifacts: [] });
      }
      const latest = messages.value.at(-1);
      if (latest?.role === 'assistant' && (live || latest.error)) {
        if (latest.diagnostic?.kind === 'session') setRecovery('continue', continueSession);
        else setStreamRecovery(latest, toolIndices);
      }
    } catch (reason) {
      if (turn === generation && !controller.signal.aborted) error.value = `无法加载云端会话历史：${errorText(reason)}`;
    } finally {
      if (historyController === controller) {
        loadingHistory.value = false;
        historyController = undefined;
      }
    }
  }

  function updateSessionSummary() {
    const id = sessionId.value;
    if (!id) return;
    const previous = sessions.value.find((item) => item.id === id);
    sessions.value = [{
      id, title: sessionTitle.value || previous?.title || '新会话',
      agentId: sessionAgentId.value || selectedAgentId.value, updatedAt: new Date().toISOString(), status: sessionStatus.value,
    }, ...sessions.value.filter((item) => item.id !== id)];
  }

  watch([sessionTitle, sessionStatus], updateSessionSummary, { flush: 'sync' });

  async function refreshSessions() {
    sessionsController?.abort();
    const controller = new AbortController();
    sessionsController = controller;
    loadingSessions.value = true;
    sessionsError.value = '';
    const before = new Map(sessions.value.map((session) => [session.id, session]));
    try {
      const client = createKhaClient({ baseUrl: baseUrl.value, apiKey: apiKey.value, signal: controller.signal });
      const result = await client.listSessions();
      if (controller.signal.aborted) return;
      const changed = sessions.value.filter((session) => before.get(session.id) !== session || session.id === sessionId.value);
      const changedIds = new Set(changed.map((session) => session.id));
      sessions.value = [...changed, ...result.filter((session) => !changedIds.has(session.id)).map((session) => {
        const metadata = record(session);
        return {
          id: session.id, agentId: session.agent_id, status: session.status,
          title: typeof metadata?.title === 'string' && metadata.title.trim() ? metadata.title : untitledSessionName(session.created_at),
          updatedAt: typeof metadata?.updated_at === 'string' ? metadata.updated_at : session.created_at ?? '',
        };
      })].toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    } catch (reason) {
      if (!controller.signal.aborted) sessionsError.value = errorText(reason);
    } finally {
      if (sessionsController === controller) {
        loadingSessions.value = false;
        sessionsController = undefined;
      }
    }
  }

  async function renameSession(id: string, title: string): Promise<void> {
    const next = title.trim();
    if (!next) throw new Error('标题不能为空');
    if (next.length > 200) throw new Error('标题不能超过 200 个字');
    try {
      await createKhaClient({ baseUrl: baseUrl.value, apiKey: apiKey.value }).updateSessionTitle(id, next);
    } catch (reason) {
      throw new Error(`重命名失败：${errorText(reason)}`, { cause: reason });
    }
    sessions.value = sessions.value.map((item) => item.id === id ? { ...item, title: next } : item);
    if (sessionId.value === id) sessionTitle.value = next;
  }

  async function deleteSession(id: string): Promise<void> {
    const session = sessions.value.find((item) => item.id === id);
    if ((sessionId.value === id && sending.value) || session?.status === 'running' || session?.status === 'stopping') {
      throw new Error('对话正在运行，请先停止后再删除');
    }
    const client = createKhaClient({ baseUrl: baseUrl.value, apiKey: apiKey.value });
    try {
      if (session?.status !== 'terminated') await client.archiveSession(id);
      await client.deleteSession(id);
    } catch (reason) {
      const conflict = reason instanceof KhaError && reason.details.status === 409;
      throw new Error(conflict ? '云端还在收尾这个对话，请稍后再删除' : `删除失败：${errorText(reason)}`, { cause: reason });
    }
    sessions.value = sessions.value.filter((item) => item.id !== id);
    sessionCache.delete(id);
    if (sessionId.value === id) startNewSession();
  }

  watch([selectedAgentId, selectedEnvironmentId], () => {
    const prompt = draft.value;
    startNewSession();
    draft.value = prompt;
  }, { flush: 'sync' });

  function selectAgent(agentId: string) {
    selectedAgentId.value = agentId;
  }

  async function refreshBalance(): Promise<void> {
    balanceController?.abort();
    const controller = new AbortController();
    balanceController = controller;
    checkingBalance.value = true;
    balanceError.value = '';
    try {
      const result = await createKhaClient({ baseUrl: baseUrl.value, apiKey: apiKey.value, signal: controller.signal }).getBalance();
      if (!controller.signal.aborted) balance.value = result;
    } catch (reason) {
      if (controller.signal.aborted) return;
      balance.value = undefined;
      balanceError.value = `余额查询失败：${errorText(reason)}`;
    } finally {
      if (balanceController === controller) {
        checkingBalance.value = false;
        balanceController = undefined;
      }
    }
  }

  watch(configRevision, () => {
    agentsController?.abort();
    balanceController?.abort();
    balanceController = undefined;
    checkingBalance.value = false;
    balance.value = undefined;
    balanceError.value = '';
    sessionsController?.abort();
    sessionsController = undefined;
    loadingSessions.value = false;
    sessionsError.value = '';
    sessions.value = [];
    agentsController = undefined;
    loadingAgents.value = false;
    agentsError.value = '';
    startNewSession();
    sessionCache.clear();
    const cfg = readKhaConfig();
    baseUrl.value = cfg.baseUrl;
    apiKey.value = cfg.apiKey;
    agents.value = [];
    environments.value = [];
    selectedEnvironmentId.value = KHA_DEFAULT_ENVIRONMENT_ID;
    selectedAgentId.value = '';
    assistantAgentId.value = '';
  }, { flush: 'sync' });

  function saveConfig(cfg: { baseUrl: string; apiKey: string }): boolean {
    try {
      const next = { baseUrl: cfg.baseUrl.trim(), apiKey: cfg.apiKey.trim() };
      if (!next.baseUrl) throw new Error('请填写 KHA Base URL');
      if (!next.apiKey) throw new Error('请填写 KIMI_API_KEY');
      createKhaClient(next);
      localStorage.setItem(KHA_CONFIG_KEY, JSON.stringify(next));
      configRevision.value += 1;
      void useKhaCatalog().loadCatalog(true);
      return true;
    } catch (reason) {
      error.value = `无法保存 KHA 配置：${errorText(reason)}`;
      return false;
    }
  }

  function resetConfigToDefault(): boolean {
    try {
      localStorage.removeItem(KHA_CONFIG_KEY);
      configRevision.value += 1;
      void useKhaCatalog().loadCatalog(true);
      return true;
    } catch (reason) {
      error.value = `无法恢复 KHA 默认配置：${errorText(reason)}`;
      return false;
    }
  }

  async function refreshAgents() {
    agentsController?.abort();
    const controller = new AbortController();
    agentsController = controller;
    loadingAgents.value = true;
    agentsError.value = '';
    error.value = '';
    try {
      const client = createKhaClient({
        baseUrl: baseUrl.value, apiKey: apiKey.value,
        signal: controller.signal,
      });
      const [result, availableEnvironments] = await Promise.all([client.listAgents(), client.listEnvironments()]);
      if (controller.signal.aborted) return;
      agents.value = result;
      assistantAgentId.value = result.find(isYunyanAssistant)?.id ?? assistantAgentId.value;
      environments.value = availableEnvironments;
      if (messages.value.length || sessionId.value) return;
      if (selectedEnvironmentId.value === KHA_DEFAULT_ENVIRONMENT_ID
        || !availableEnvironments.some((environment) => environment.id === selectedEnvironmentId.value)) {
        selectedEnvironmentId.value = availableEnvironments.find((environment) => environment.name.includes('20261101'))?.id
          ?? availableEnvironments.find((environment) => environment.id === KHA_DEFAULT_ENVIRONMENT_ID)?.id
          ?? KHA_DEFAULT_ENVIRONMENT_ID;
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        agentsError.value = errorText(reason);
        error.value = agentsError.value;
      }
    } finally {
      if (agentsController === controller) {
        loadingAgents.value = false;
        agentsController = undefined;
      }
    }
  }

  function applyMessageEvent(event: KhaSseEvent, response: KhaChatMessage | undefined, toolIndices: Map<string, number>) {
    const data = event.data;
    if (event.type === 'session.title_updated') {
      if (typeof data.title !== 'string') throw new Error('KHA 会话标题格式无效');
      sessionTitle.value = data.title;
    } else if (event.type === 'session.usage') {
      const usage = record(data.usage);
      if (!usage || typeof usage.input_tokens !== 'number' || typeof usage.output_tokens !== 'number'
        || typeof usage.total_tokens !== 'number') throw new Error('KHA 会话用量格式无效');
      lastUsage.value = { input_tokens: usage.input_tokens, output_tokens: usage.output_tokens, total_tokens: usage.total_tokens };
      if (response) response.usage = lastUsage.value;
    } else if (!response) {
      return;
    } else if (event.type === 'agent.thinking') {
      response.thinking += eventText(data, 'thinking');
    } else if (event.type === 'agent.message') {
      const textValue = eventText(data);
      if (typeof data.delta === 'string') response.text += textValue;
      else if (textValue) response.text = textValue;
    } else if (event.type === 'agent.tool_use') {
      const tool = data.tool_use === undefined ? data : record(data.tool_use);
      if (!tool) throw new Error('KHA 工具调用格式无效');
      const name = tool.name ?? tool.tool_name;
      if (typeof name !== 'string' || !name.trim()) throw new Error('KHA 工具事件缺少名称');
      const callId = tool.tool_call_id ?? tool.id;
      if (data.tool_use !== undefined && (typeof callId !== 'string' || !callId)) throw new Error('KHA 工具调用缺少标识');
      if (typeof callId === 'string') toolIndices.set(callId, response.toolCalls.length);
      response.toolCalls.push({ name, status: 'running' });
    } else if (event.type === 'agent.custom_tool_use') {
      const call = customToolCall(event);
      if (!call.name) throw new Error('KHA 自定义工具事件缺少名称');
      if (call.id) toolIndices.set(call.id, response.toolCalls.length);
      response.toolCalls.push({ name: call.name, status: 'running' });
      if (call.name === HANDOFF_TOOL && call.id) {
        const agentId = typeof call.input.agent_id === 'string' ? call.input.agent_id : '';
        response.handoff = {
          toolUseId: call.id, agentId, agentName: agentName(agentId),
          brief: typeof call.input.brief === 'string' ? call.input.brief : '',
          reason: typeof call.input.reason === 'string' ? call.input.reason : '',
          status: 'pending',
        };
      }
    } else if (event.type === 'user.custom_tool_result') {
      const result = customToolResult(event);
      const index = result.id === undefined ? undefined : toolIndices.get(result.id);
      const call = index === undefined ? undefined : response.toolCalls[index];
      if (call) call.status = event.data.is_error === true ? 'error' : 'done';
      if (response.handoff && response.handoff.toolUseId === result.id && response.handoff.status !== 'accepted' && response.handoff.status !== 'declined') {
        response.handoff.status = result.text.startsWith(HANDOFF_ACCEPTED_PREFIX) ? 'accepted' : 'declined';
      }
    } else if (event.type === 'agent.tool_result') {
      const result = data.tool_result === undefined ? data : record(data.tool_result);
      if (!result) throw new Error('KHA 工具结果格式无效');
      const callId = result.tool_use_id ?? result.tool_call_id ?? result.id;
      if (data.tool_result !== undefined && (typeof callId !== 'string' || !callId)) throw new Error('KHA 工具结果缺少调用标识');
      const name = result.name ?? result.tool_name;
      const index = typeof callId === 'string' ? toolIndices.get(callId)
        : response.toolCalls.findLastIndex((call) => call.status === 'running' && (name === undefined || name === call.name));
      const call = index === undefined ? undefined : response.toolCalls[index];
      if (!call) throw new Error('KHA 工具结果找不到对应的工具调用');
      call.status = result.error || result.is_error || result.status === 'error' ? 'error' : 'done';
      const summary = typeof result.summary === 'string' ? result.summary : eventText(result);
      if (summary) call.summary = summary;
    }
  }

  async function continueSession() {
    setRecovery('');
    await sendMessage('请从刚才中断的位置继续完成任务。');
  }

  function setStreamRecovery(response: KhaChatMessage, toolIndices: Map<string, number>) {
    if (lastEventId) {
      setRecovery('listen', () => runTurn('', { response, toolIndices, listenOnly: true }));
    } else {
      const id = sessionId.value;
      setRecovery('refresh', async () => {
        if (!id) return;
        const turn = generation;
        await refreshSessions();
        if (turn === generation && sessionId.value === id) await selectSession(id, true);
      });
    }
  }

  async function sendMessage(text: string) {
    if (awaitingRecovery.value) return;
    await runTurn(text);
  }

  async function runTurn(text: string, resume?: { response: KhaChatMessage; toolIndices: Map<string, number>; listenOnly: boolean }) {
    const prompt = text.trim();
    if ((!prompt && !resume?.listenOnly) || sending.value || loadingHistory.value) return;
    if (!apiKey.value.trim()) {
      error.value = '请先配置 KIMI_API_KEY';
      return;
    }
    const turn = ++generation;
    const controller = new AbortController();
    const artifactController = new AbortController();
    activeController = controller;
    activeArtifactController = artifactController;
    sending.value = true;
    lastUsage.value = null;
    error.value = '';
    if (!resume) {
      messages.value.push({ id: uuid(), role: 'user', text: prompt, thinking: '', toolCalls: [], artifacts: [] });
      messages.value.push({ id: uuid(), role: 'assistant', text: '', thinking: '', toolCalls: [], artifacts: [] });
    }
    const response = resume?.response ?? messages.value[messages.value.length - 1]!;
    response.error = undefined;
    response.diagnostic = undefined;
    const toolIndices = resume?.toolIndices ?? new Map<string, number>();
    setRecovery('');
    const retrySend = () => runTurn(prompt, { response, toolIndices, listenOnly: false });
    const onWait = (wait: KhaRetryWait | undefined) => { if (turn === generation) retryWait.value = wait; };

    const artifactLoads = new Map<string, Promise<void>>();
    let submitted = resume?.listenOnly ?? false;
    let terminal = false;
    stopping.value = false;
    activeStop = undefined;
    let observedActivity = resume?.listenOnly ?? false;
    let stream: Promise<void> | undefined;
    let streamError: unknown;
    let markTurnDone: () => void = () => {};
    const turnDone = new Promise<void>((resolve) => { markTurnDone = resolve; });
    const turnHandoffs = new Set<string>();

    try {
      const config = { baseUrl: baseUrl.value, apiKey: apiKey.value };
      const artifactClient = createKhaClient({
        ...config, signal: artifactController.signal,
      });
      const client = createKhaClient({
        ...config, signal: controller.signal,
      });
      if (!sessionId.value) {
        const agentId = selectedAgentId.value || await ensureAssistant(client);
        if (turn !== generation) return;
        const session = await retryKhaRateLimit(async () => {
          setRecovery('');
          try { return await client.createSession({ agentId, environmentId: selectedEnvironmentId.value }); }
          catch (reason) {
            if (turn === generation && !controller.signal.aborted && reason instanceof KhaError && reason.details.status === 429) setRecovery('send', retrySend);
            throw reason;
          }
        }, controller.signal, onWait);
        if (turn !== generation) return;
        sessionId.value = session.id;
        sessionAgentId.value = agentId;
        sessionTitle.value = prompt.slice(0, 80);
        updateSessionSummary();
      }
      controller.signal.throwIfAborted();
      const id = sessionId.value;
      if (id) activeStop = { sessionId: id, requested: false, submitted: () => submitted };
      if (resume?.listenOnly) setStreamRecovery(response, toolIndices);
      else setRecovery('send', retrySend);
      let markReady: () => void = () => {};
      let failReady: (reason: unknown) => void = () => {};
      const ready = new Promise<void>((resolve, reject) => {
        markReady = resolve;
        failReady = reject;
      });

      function collectArtifact(value: unknown) {
        const item = record(value);
        const artifactId = typeof value === 'string' ? value
          : typeof item?.artifact_id === 'string' ? item.artifact_id
          : typeof item?.id === 'string' ? item.id : undefined;
        if (!artifactId || artifactLoads.has(artifactId)) return;
        artifactLoads.set(artifactId, artifactClient.getArtifact(artifactId).then((artifact) => {
          if (turn !== generation) return;
          response.artifacts.push(artifact);
          const index = artifacts.value.findIndex((existing) => existing.id === artifact.id);
          if (index < 0) artifacts.value.push(artifact);
          else artifacts.value[index] = artifact;
        }).catch((reason: unknown) => {
          if (turn !== generation) return;
          artifactError.value = `有产物加载失败：${errorText(reason)}`;
        }));
      }

      function onEvent(event: KhaSseEvent) {
        if (turn !== generation || terminal) return;
        if (event.id !== undefined) lastEventId = event.id;
        if (event.eventId && seenEventIds.has(event.eventId)) return;
        if (event.eventId) seenEventIds.add(event.eventId);
        const data = event.data;
        if (event.type === 'error') throw khaEventError(data, 'stream');
        if (!submitted) return;
        setStreamRecovery(response, toolIndices);
        if (submitted && event.type.startsWith('agent.')) observedActivity = true;
        if (event.type === 'session.status') {
          const status = data.status;
          if (!isSessionStatus(status)) {
            throw new Error(`未知的 KHA 会话状态：${String(status)}`);
          }
          if (submitted && (status === 'running' || status === 'stopping')) observedActivity = true;
          const stopConfirmed = activeStop?.requested === true && (status === 'idle' || status === 'terminated')
            && (activeStop.epoch === undefined || typeof data.control_epoch !== 'number' || data.control_epoch >= activeStop.epoch);
          if (stopConfirmed) {
            sessionStatus.value = status;
            response.stopped = true;
            terminal = true;
            controller.abort();
          } else if (submitted && (status === 'running' || status === 'error' || observedActivity)) {
            sessionStatus.value = status;
            if (status === 'completed' || status === 'error' || status === 'terminated'
              || (status === 'idle' && record(data.stop_reason)?.type === 'end_turn')) {
              terminal = true;
              if (status === 'error') {
                const reason = khaEventError(data, 'session');
                response.error = errorText(reason);
                response.diagnostic = reason.details;
                setRecovery('continue', continueSession);
                error.value = response.error;
              }
              controller.abort();
            }
          }
        } else if (event.type === 'session.error') {
          const reason = khaEventError(data, 'session');
          response.error = errorText(reason);
          response.diagnostic = reason.details;
          setRecovery('continue', continueSession);
          error.value = response.error;
          sessionStatus.value = 'error';
          terminal = true;
          controller.abort();
        } else {
          applyMessageEvent(event, response, toolIndices);
          if (event.type === 'agent.custom_tool_use') void runCustomTool(event);
        }
        eventArtifactIds(data).forEach(collectArtifact);
      }

      async function runCustomTool(event: KhaSseEvent) {
        const call = customToolCall(event);
        const index = call.id === undefined ? undefined : toolIndices.get(call.id);
        const entry = index === undefined ? undefined : response.toolCalls[index];
        const fail = (summary: string) => {
          if (entry) { entry.status = 'error'; entry.summary = summary; }
          const handoff = response.handoff;
          if (handoff && handoff.toolUseId === call.id) handoff.status = 'expired';
        };
        if (!call.id) { fail('工具调用缺少标识，无法回传结果'); return; }
        if (call.permission !== undefined && call.permission !== 'allow') { fail('该工具调用未获允许'); return; }
        const reply = async (text: string, isError = false) => {
          await client.sendCustomToolResult(id!, call.id!, text, isError);
          if (entry && turn === generation) { entry.status = isError ? 'error' : 'done'; if (isError) entry.summary = text; }
        };
        try {
          if (call.name === LIST_AGENTS_TOOL) {
            await reply(JSON.stringify(await handoffCatalog(client)));
          } else if (call.name === HANDOFF_TOOL) {
            const handoff = response.handoff;
            const catalog = await handoffCatalog(client);
            if (!handoff || !catalog.some((agent) => agent.id === handoff.agentId) || !handoff.brief.trim()) {
              if (handoff) handoff.status = 'expired';
              await reply(`无法转交：专家 ${handoff?.agentId ?? ''} 不在可用列表中或任务说明为空。请先调用 ${LIST_AGENTS_TOOL} 并使用返回的 id。`, true);
              return;
            }
            handoff.agentName = catalog.find((agent) => agent.id === handoff.agentId)!.name;
            turnHandoffs.add(call.id);
            pendingHandoffs.set(call.id, {
              sessionId: id!, client,
              finish: async () => {
                terminal = true;
                controller.abort();
                await turnDone;
              },
            });
          } else {
            await reply(`未知工具：${call.name ?? ''}`, true);
          }
        } catch (reason) {
          if (turn === generation) fail(`工具结果回传失败：${errorText(reason)}`);
        }
      }

      stream = (async () => {
        const delays = [5000, 15000, 30000];
        let opened = false;
        for (let attempt = 0; ; attempt++) {
          try {
            await client.streamSessionEvents(id, {
              signal: controller.signal, lastEventId, onEvent,
              onOpen: () => { opened = true; markReady(); },
            });
            if (terminal || turn !== generation) return;
            throw new KhaError({ kind: 'network', message: 'KHA 事件流在回合结束前断开。' });
          } catch (reason) {
            if (terminal || controller.signal.aborted || turn !== generation) throw reason;
            const limited = isKhaRetryableRateLimit(reason);
            const disconnected = reason instanceof KhaError && reason.details.kind === 'network' && opened && submitted && lastEventId;
            if ((!limited && !disconnected) || attempt >= delays.length) throw reason;
            const delay = Math.max(delays[attempt]!, limited ? (reason.details.retryAt ?? 0) - Date.now() : 0);
            if (delay > 300000) throw reason;
            onWait({ kind: limited ? 'rate-limit' : 'reconnect', attempt: attempt + 1, retryAt: Date.now() + delay });
            try { await waitForKhaRetry(delay, controller.signal); }
            finally { onWait(undefined); }
          }
        }
      })().catch((reason: unknown) => {
        failReady(reason);
        if (!terminal && turn === generation) {
          streamError = reason;
          controller.abort();
        }
      });
      await ready;
      controller.signal.throwIfAborted();
      sessionStatus.value = 'running';
      if (!resume?.listenOnly) {
        await retryKhaRateLimit(async () => {
          submitted = true;
          setStreamRecovery(response, toolIndices);
          try { await client.sendUserMessage(id, prompt); }
          catch (reason) {
            if (turn === generation && !controller.signal.aborted && reason instanceof KhaError && reason.details.kind === 'http' && reason.details.status! >= 400 && reason.details.status! < 500) {
              submitted = false;
              setRecovery('send', retrySend);
            }
            throw reason;
          }
        }, controller.signal, onWait);
      }
      await stream;
      if (streamError !== undefined) throw streamError instanceof Error ? streamError : new Error(errorText(streamError));
    } catch (reason) {
      if (turn === generation && !terminal) {
        const failure = streamError ?? reason;
        response.error = errorText(failure);
        response.diagnostic = failure instanceof KhaError ? failure.details : undefined;
        if (submitted) setStreamRecovery(response, toolIndices);
        error.value = response.error;
        sessionStatus.value = 'error';
      }
    } finally {
      controller.abort();
      await stream;
      await Promise.all(artifactLoads.values());
      if (turn === generation) {
        retryWait.value = undefined;
        if (terminal && response.diagnostic?.kind !== 'session') setRecovery('');
        for (const call of response.toolCalls) {
          if (call.status === 'running' && terminal) {
            call.status = 'error';
            call.summary = '未收到工具执行结果';
          }
        }
        sending.value = false;
        stopping.value = false;
        activeStop = undefined;
        activeController = undefined;
        activeArtifactController = undefined;
      }
      for (const toolUseId of turnHandoffs) {
        if (!pendingHandoffs.delete(toolUseId)) continue;
        if (response.handoff?.toolUseId === toolUseId && response.handoff.status === 'pending') response.handoff.status = 'expired';
      }
      markTurnDone();
    }
  }

  function isAssistantAgent(agentId: string): boolean {
    if (agentId && agentId === assistantAgentId.value) return true;
    const agent = agents.value.find((item) => item.id === agentId);
    return agent !== undefined && isYunyanAssistant(agent);
  }

  function agentName(agentId: string): string {
    if (isAssistantAgent(agentId)) return YUNYAN_ASSISTANT_NAME;
    return agents.value.find((agent) => agent.id === agentId)?.name ?? '专家';
  }

  async function ensureAssistant(client: ReturnType<typeof createKhaClient>): Promise<string> {
    const list = await client.listAgents();
    agents.value = list;
    const existing = list.find(isYunyanAssistant);
    try {
      const agent = !existing ? await client.createAgent(YUNYAN_ASSISTANT_CONFIG)
        : assistantNeedsUpdate(existing) ? await client.updateAgent(existing.id, { ...YUNYAN_ASSISTANT_CONFIG, ...(existing.version === undefined ? {} : { version: existing.version }) })
        : existing;
      assistantAgentId.value = agent.id;
      if (!agents.value.some((item) => item.id === agent.id)) agents.value = [...agents.value, agent];
      return agent.id;
    } catch (reason) {
      throw new Error(`无法${existing ? '更新' : '初始化'}${YUNYAN_ASSISTANT_NAME}：${errorText(reason)}`, { cause: reason });
    }
  }

  async function handoffCatalog(client: ReturnType<typeof createKhaClient>): Promise<{ id: string; name: string; description: string }[]> {
    if (!agents.value.length) agents.value = await client.listAgents();
    const children = new Set(agents.value.flatMap((agent) => agent.multiagent?.agents?.map((child) => child.id) ?? []));
    return agents.value
      .filter((agent) => !children.has(agent.id) && !isYunyanAssistant(agent) && agent.id !== assistantAgentId.value)
      .map((agent) => ({ id: agent.id, name: agent.name, description: agent.description ?? '' }));
  }

  async function respondHandoff(message: KhaChatMessage, accept: boolean): Promise<void> {
    const handoff = message.handoff;
    const pending = handoff ? pendingHandoffs.get(handoff.toolUseId) : undefined;
    if (!handoff || !pending || handoff.status !== 'pending') return;
    handoff.status = 'sending';
    handoff.error = undefined;
    try {
      await pending.client.sendCustomToolResult(pending.sessionId, handoff.toolUseId, accept
        ? `${HANDOFF_ACCEPTED_PREFIX}，将在新对话中交给「${handoff.agentName}」继续。请用一句话告诉用户已转交，不要继续执行这个任务。`
        : '用户选择留在当前对话，请你直接完成这个任务。');
    } catch (reason) {
      handoff.status = 'pending';
      handoff.error = `操作失败：${errorText(reason)}`;
      return;
    }
    pendingHandoffs.delete(handoff.toolUseId);
    handoff.status = accept ? 'accepted' : 'declined';
    if (!accept) return;
    const source = { sessionId: pending.sessionId, title: sessionTitle.value };
    await pending.finish();
    startNewSession();
    selectedAgentId.value = handoff.agentId;
    handoffFrom.value = source;
    await sendMessage(handoff.brief);
  }

  async function stopTurn() {
    if (!sending.value || stopping.value) return;
    const stop = activeStop;
    if (!stop || retryWait.value || !stop.submitted()) {
      abortStream();
      return;
    }
    stopping.value = true;
    error.value = '';
    try {
      const client = createKhaClient({ baseUrl: baseUrl.value, apiKey: apiKey.value });
      const result = await client.interruptSession(stop.sessionId);
      if (activeStop !== stop) return;
      stop.requested = true;
      stop.epoch = result.controlEpoch;
    } catch (reason) {
      if (activeStop !== stop) return;
      stopping.value = false;
      error.value = `停止失败：${errorText(reason)}。云端任务可能仍在运行，可以再试一次。`;
    }
  }

  function releaseArtifactUrl(objectUrl: string) {
    if (objectUrls.delete(objectUrl)) URL.revokeObjectURL(objectUrl);
  }

  async function downloadArtifact(artifact: KhaArtifact) {
    const contextSession = sessionId.value;
    const contextRevision = configRevision.value;
    try {
      const client = createKhaClient({ baseUrl: baseUrl.value, apiKey: apiKey.value });
      const result = await client.downloadArtifactContent(artifact.id);
      if (disposed || contextSession !== sessionId.value || contextRevision !== configRevision.value) return undefined;
      const objectUrl = URL.createObjectURL(result.blob);
      objectUrls.add(objectUrl);
      return { name: result.filename ?? artifact.name, contentType: result.contentType, objectUrl, blob: result.blob };
    } catch (reason) {
      if (!disposed && contextSession === sessionId.value && contextRevision === configRevision.value) error.value = `无法下载产物：${errorText(reason)}`;
      return undefined;
    }
  }

  onScopeDispose(() => {
    disposed = true;
    abortStream();
    agentsController?.abort();
    sessionsController?.abort();
    balanceController?.abort();
    sessionCache.clear();
    for (const objectUrl of objectUrls) URL.revokeObjectURL(objectUrl);
    objectUrls.clear();
  });

  return {
    configRevision, baseUrl, apiKey, agents, selectedAgentId, assistantAgentId, sessionAgentId, handoffFrom, isAssistantAgent, agentName, respondHandoff, environments, selectedEnvironmentId, sessionId, sessionTitle, lastUsage, sessionStatus, messages, draft, artifacts, artifactError,
    sessions, loadingSessions, sessionsError, loadingHistory, refreshSessions, selectSession, renameSession, deleteSession, confirmLeaveCurrentTurn, launchCatalogConversation,
    retryWait, retrySeconds, recoveryLabel, awaitingRecovery, recoverLastTurn,
    balance, balanceError, checkingBalance, refreshBalance,
    loadingAgents, agentsError, sending, error, saveConfig, resetConfigToDefault, refreshAgents, selectAgent, startNewSession, startCatalogConversation, sendMessage, abortStream, stopTurn, stopping, downloadArtifact, releaseArtifactUrl,
  };
}
