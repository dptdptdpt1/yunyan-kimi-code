<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, watch } from 'vue';
import { Markdown } from '@moonshot-ai/app-markdown';
import { copyTextToClipboard } from '@moonshot-ai/app-core/lib';
import { KimiCodeWordmark, KimiMascot, WorkingIndicator } from '@moonshot-ai/app-components';
import { Button, Icon, IconButton, isImeKeyEvent, Spinner, Textarea } from '@moonshot-ai/app-ui';
import { khaBalanceText, type KhaArtifact } from '../../api/khaClient';
import { isKhaAuthFailureText, isKhaQuotaError } from '../../api/khaErrors';
import { useKhaChat, type KhaChatMessage } from '../composables/useKhaChat';
import { YUNYAN_ASSISTANT_NAME } from '../config/assistant';
import { useKhaExperts } from '../composables/useKhaExperts';
import { useWorkMode } from '../composables/useWorkMode';

defineProps<{
  expertPluginLabels?: readonly string[];
  expertPluginIcons?: readonly { name: string; url: string }[];
}>();

const emit = defineEmits<{
  openSettings: [];
  previewArtifact: [payload: { name: string; contentType: string; objectUrl: string; blob: Blob }];
}>();

const {
  configRevision, baseUrl, apiKey, selectedAgentId, balance, checkingBalance, refreshBalance,
  messages, draft, artifacts, artifactError, loadingAgents, sending, error, sessionId, sessionTitle, loadingHistory,
  refreshAgents, startNewSession, sendMessage, abortStream, stopTurn, stopping, downloadArtifact, releaseArtifactUrl,
  retryWait, retrySeconds, recoveryLabel, awaitingRecovery, recoverLastTurn,
  sessionAgentId, handoffFrom, agentName, respondHandoff, selectSession,
} = useKhaChat();
const { setNavTab, engineeringMode } = useWorkMode();
const hasConversation = computed(() => messages.value.length > 0 || sessionId.value !== null);
const composerInput = ref<InstanceType<typeof Textarea>>();
const messageList = ref<HTMLElement>();
const followLatest = ref(true);
const busyArtifacts = ref(new Map<string, 'preview' | 'download'>());
const { featuredAgents } = useKhaExperts();
const selectedExpertName = computed(() => selectedAgentId.value ? agentName(selectedAgentId.value) : '');
const responderName = computed(() => {
  const id = sessionAgentId.value || selectedAgentId.value;
  return id ? agentName(id) : YUNYAN_ASSISTANT_NAME;
});
const bannerError = computed(() => error.value && !messages.value.some((message) => message.error === error.value) ? error.value : '');
const needsSettings = computed(() => !apiKey.value.trim() || isKhaAuthFailureText(error.value));
const exhaustedBalanceText = computed(() => !needsSettings.value && balance.value !== undefined && balance.value.available <= 0
  ? khaBalanceText(balance.value.available, baseUrl.value) : '');
const canSend = computed(() => Boolean(draft.value.trim()) && !sending.value && !loadingHistory.value && !needsSettings.value && !awaitingRecovery.value);
const composerPlaceholder = computed(() => {
  if (loadingHistory.value) return '正在加载会话历史…';
  if (awaitingRecovery.value) return `上一轮输出状态未确认，请先点击「${recoveryLabel.value}」`;
  if (hasConversation.value) return '继续追问…';
  return selectedExpertName.value ? `向${selectedExpertName.value}描述你的任务…` : '有什么可以帮你？';
});
const toolLabels = { running: '执行中', done: '已完成', error: '失败 / 中断' };
const copiedMessageId = ref('');
const copyError = ref<{ id: string; message: string }>();
let copyResetTimer: ReturnType<typeof setTimeout> | undefined;
let copyGeneration = 0;

function isStreaming(message: KhaChatMessage): boolean {
  return sending.value && message === messages.value.at(-1);
}

function isThinking(message: KhaChatMessage): boolean {
  return isStreaming(message) && !message.text && !message.toolCalls.length && !message.error;
}

const turnStartedAt = ref(0);
const now = ref(Date.now());
watch(sending, (active, _old, cleanup) => {
  if (!active) return;
  turnStartedAt.value = Date.now();
  now.value = turnStartedAt.value;
  const timer = setInterval(() => { now.value = Date.now(); }, 1000);
  cleanup(() => clearInterval(timer));
}, { immediate: true });

const elapsedLabel = computed(() => {
  const seconds = Math.max(0, Math.floor((now.value - turnStartedAt.value) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
});

function activityLabel(message: KhaChatMessage): string {
  if (stopping.value) return '正在停止云端任务…';
  const runningTool = message.toolCalls.findLast((tool) => tool.status === 'running');
  if (runningTool) {
    const label = toolLabel(runningTool.name);
    return label === runningTool.name ? `正在调用 ${label}…` : `正在${label}…`;
  }
  if (message.text) return '正在生成回复…';
  if (message.thinking) return '思考中…';
  if (message.toolCalls.length) return '正在整理结果…';
  return sessionId.value ? '已提交，等待云端响应…' : '正在创建云端会话…';
}

const TOOL_LABELS: Record<string, string> = {
  read: '读取文件', write: '写入文件', edit: '编辑文件', bash: '运行代码', glob: '查找文件', grep: '检索文件内容',
  web_search: '联网搜索', web_fetch: '读取网页',
  list_agents: '查看可用专家', handoff_to_agent: '建议转交专家',
};

function toolLabel(name: string): string {
  const mcp = /^mcp__(.+?)__/.exec(name);
  if (mcp) return `调用数据源 ${mcp[1]}`;
  return TOOL_LABELS[name] ?? name;
}

function isQuotaMessage(message: KhaChatMessage): boolean {
  return isKhaQuotaError(message.diagnostic);
}

async function copyMessage(message: KhaChatMessage): Promise<void> {
  const generation = ++copyGeneration;
  copyError.value = undefined;
  copiedMessageId.value = '';
  const copied = await copyTextToClipboard(message.text);
  if (generation !== copyGeneration) return;
  if (!copied) {
    copyError.value = { id: message.id, message: '复制失败，请选择文字后手动复制。' };
    return;
  }
  copiedMessageId.value = message.id;
  clearTimeout(copyResetTimer);
  copyResetTimer = setTimeout(() => { copiedMessageId.value = ''; }, 1500);
}

watch(sessionId, () => {
  copyGeneration += 1;
  copiedMessageId.value = '';
  copyError.value = undefined;
  clearTimeout(copyResetTimer);
});
onScopeDispose(() => { copyGeneration += 1; clearTimeout(copyResetTimer); });

function selectAgent(id: string) {
  selectedAgentId.value = selectedAgentId.value === id ? '' : id;
}

function clearExpert() {
  selectedAgentId.value = '';
}

const handoffStatusText = { accepted: '已转交，在新对话中继续', declined: '已选择留在当前对话', expired: '这条建议已失效，可以直接告诉我接下来怎么做' } as const;

async function submit() {
  if (!canSend.value) return;
  const prompt = draft.value.trim();
  draft.value = '';
  followLatest.value = true;
  await sendMessage(prompt);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || isImeKeyEvent(event)) return;
  event.preventDefault();
  void submit();
}



let previewGeneration = 0;

async function openArtifact(artifact: KhaArtifact, preview: boolean) {
  if (busyArtifacts.value.has(artifact.id)) return;
  busyArtifacts.value.set(artifact.id, preview ? 'preview' : 'download');
  const currentPreview = preview ? ++previewGeneration : previewGeneration;
  try {
    const payload = await downloadArtifact(artifact);
    if (!payload) return;
    if (preview && currentPreview !== previewGeneration) releaseArtifactUrl(payload.objectUrl);
    else if (preview) emit('previewArtifact', payload);
    else {
      const link = document.createElement('a');
      link.href = payload.objectUrl;
      link.download = payload.name;
      document.body.append(link);
      link.click();
      link.remove();
    }
  } finally {
    busyArtifacts.value.delete(artifact.id);
  }
}

function onScroll() {
  const list = messageList.value;
  if (list) followLatest.value = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
}

watch(messages, () => { followLatest.value = true; });

watch(messages, async () => {
  if (!followLatest.value) return;
  await nextTick();
  const list = messageList.value;
  if (list) list.scrollTop = list.scrollHeight;
}, { deep: true, flush: 'post' });

watch(configRevision, () => {
  if (!apiKey.value) return;
  void refreshAgents();
  void refreshBalance();
}, { immediate: true });

watch(() => {
  const last = messages.value.at(-1);
  return last !== undefined && isQuotaMessage(last);
}, (quota) => {
  if (quota) void refreshBalance();
});
</script>

<template>
  <section class="kha-chat" :class="{ 'chat-home': !hasConversation }" aria-label="Kimi 对话">
    <header v-if="hasConversation" class="chat-toolbar">
      <div class="conversation-heading">
        <h1 class="conversation-title">{{ sessionTitle || responderName }}</h1>
        <p class="conversation-responder">
          <span>{{ responderName }}</span>
          <template v-if="handoffFrom"><span aria-hidden="true">·</span><span>由{{ YUNYAN_ASSISTANT_NAME }}转交</span><button type="button" class="handoff-back" @click="selectSession(handoffFrom.sessionId)">返回原对话</button></template>
        </p>
      </div>
      <Button variant="ghost" size="sm" icon="plus" @click="startNewSession">新会话</Button>
    </header>
    <h1 v-else class="chat-wordmark" aria-label="Kimi"><KimiCodeWordmark brand-only /></h1>

    <div v-if="hasConversation" ref="messageList" class="message-list" role="log" aria-label="对话消息" @scroll="onScroll">
      <WorkingIndicator v-if="loadingHistory" class="history-notice" label="正在加载云端会话历史…" />
      <article v-for="message in messages" :key="message.id" class="message" :class="message.role">
        <KimiMascot v-if="message.role === 'assistant'" class="chat-avatar" :animated="isStreaming(message)" />
        <div v-if="message.role === 'user'" class="user-text">{{ message.text }}</div>
        <div v-else class="assistant-content">
          <details v-if="message.thinking" class="thinking">
            <summary><Icon name="thinking" class="thinking-icon" /><Icon name="chevron-down" class="thinking-chevron" /><span :class="{ 'thinking-live': isThinking(message) }">{{ isThinking(message) ? '思考中…' : message.error ? '思考已结束' : '思考已完成' }}</span></summary>
            <div class="thinking-content">{{ message.thinking }}</div>
          </details>
          <ul v-if="message.toolCalls.length" class="tool-list" aria-label="工具执行状态">
            <li v-for="(tool, index) in message.toolCalls" :key="index" class="tool-chip" :class="{ failed: tool.status === 'error', running: tool.status === 'running' }">
              <details v-if="tool.summary" class="tool-details">
                <summary><Spinner v-if="tool.status === 'running'" size="sm" /><Icon v-else :name="tool.status === 'done' ? 'check' : 'alert-triangle'" size="sm" /><span class="tool-name" :title="tool.name">{{ toolLabel(tool.name) }}</span><span class="tool-status">{{ toolLabels[tool.status] }}</span><Icon name="chevron-right" class="tool-chevron" size="sm" /></summary>
                <div class="tool-summary">{{ tool.summary }}</div>
              </details>
              <div v-else class="tool-status-row" role="status"><Spinner v-if="tool.status === 'running'" size="sm" /><Icon v-else :name="tool.status === 'done' ? 'check' : 'alert-triangle'" size="sm" /><span class="tool-name" :title="tool.name">{{ toolLabel(tool.name) }}</span><span class="tool-status">{{ toolLabels[tool.status] }}</span></div>
            </li>
          </ul>
          <div v-if="message.handoff" class="handoff-card" role="group" :aria-label="`建议交给${message.handoff.agentName}`">
            <p class="handoff-title"><Icon name="side-chat" size="sm" />建议交给「{{ message.handoff.agentName }}」继续</p>
            <p v-if="message.handoff.reason" class="handoff-reason">{{ message.handoff.reason }}</p>
            <details class="handoff-brief"><summary>转交的任务说明</summary><div>{{ message.handoff.brief }}</div></details>
            <div v-if="message.handoff.status === 'pending' || message.handoff.status === 'sending'" class="handoff-actions">
              <Button variant="primary" size="sm" :loading="message.handoff.status === 'sending'" :disabled="message.handoff.status === 'sending'" @click="respondHandoff(message, true)">交给{{ message.handoff.agentName }}</Button>
              <Button variant="ghost" size="sm" :disabled="message.handoff.status === 'sending'" @click="respondHandoff(message, false)">留在这里继续</Button>
            </div>
            <p v-else class="handoff-status" role="status">{{ handoffStatusText[message.handoff.status] }}</p>
            <p v-if="message.handoff.error" class="message-error" role="alert">{{ message.handoff.error }}</p>
          </div>
          <Markdown v-if="message.text" class="assistant-text" :text="message.text" :streaming="isStreaming(message)" :state-key="message.id" />
          
          <p v-if="message.artifacts.length" class="artifact-count">已生成 {{ message.artifacts.length }} 个产物</p>
          <WorkingIndicator v-if="isStreaming(message) && !retryWait" class="turn-activity" :label="activityLabel(message)" :label-detail="elapsedLabel" />
          <p v-if="message.stopped" class="message-stopped" role="status">已停止生成</p>
          <p v-if="message.error && !needsSettings" class="message-error" role="alert">{{ message.error }}</p>
          <Button v-if="message.error && isQuotaMessage(message) && !needsSettings" variant="ghost" size="sm" @click="emit('openSettings')">前往设置更换 Key</Button>
          <details v-if="message.diagnostic && !needsSettings" class="error-details">
            <summary>错误详情</summary>
            <div>来源：{{ { http: 'HTTP 请求', session: '云端执行', stream: '事件流', network: '网络连接' }[message.diagnostic.kind] }}</div>
            <div v-if="message.diagnostic.status">HTTP {{ message.diagnostic.status }}</div>
            <div v-if="message.diagnostic.errorType">类型：{{ message.diagnostic.errorType }}</div>
            <div v-if="message.diagnostic.requestId">请求 ID：{{ message.diagnostic.requestId }}</div>
            <div v-if="message.diagnostic.retryAfter">Retry-After：{{ message.diagnostic.retryAfter }}</div>
            <div v-if="message.diagnostic.retryAt">服务端建议重试时间：{{ new Date(message.diagnostic.retryAt).toLocaleString() }}</div>
          </details>
          <div v-if="message === messages.at(-1) && retryWait" class="retry-status" role="status">
            {{ retryWait.kind === 'rate-limit' ? '请求被限流' : '连接已断开' }}，{{ retrySeconds }} 秒后自动{{ retryWait.kind === 'rate-limit' ? '重试' : '重新接收' }}（{{ retryWait.attempt }}/3）
            <Button variant="ghost" size="sm" @click="abortStream">取消等待</Button>
          </div>
          <Button v-if="message === messages.at(-1) && !sending && recoveryLabel && !needsSettings" variant="ghost" size="sm" :disabled="loadingHistory" @click="recoverLastTurn">{{ recoveryLabel }}</Button>
          <p v-if="engineeringMode && message.usage" class="usage-footer">输入 {{ message.usage.input_tokens }} · 输出 {{ message.usage.output_tokens }} · 共 {{ message.usage.total_tokens }} tokens</p>
        </div>
        <div v-if="message.text && (message.role === 'user' || !isStreaming(message))" class="message-actions">
          <IconButton size="sm" :label="copiedMessageId === message.id ? '已复制' : message.role === 'user' ? '复制消息' : '复制回复'" :tooltip="copiedMessageId === message.id ? '已复制' : '复制'" @click="copyMessage(message)"><Icon :name="copiedMessageId === message.id ? 'check' : 'copy'" /></IconButton>
        </div>
        <p v-if="copyError?.id === message.id" class="copy-error" role="alert">{{ copyError.message }}</p>
      </article>
    </div>

    <p v-if="artifactError" class="artifact-error" role="alert">{{ artifactError }}</p>
    <aside v-if="artifacts.length" class="artifact-bar" aria-label="研究产物">
      <span class="artifact-heading">产物 · {{ artifacts.length }}</span>
      <div v-for="artifact in artifacts" :key="artifact.id" class="artifact-item">
        <Icon name="file-text" size="sm" />
        <span class="artifact-name" :title="artifact.name">{{ artifact.name }}</span>
        <Button variant="ghost" size="xs" icon="eye" :loading="busyArtifacts.get(artifact.id) === 'preview'" :disabled="busyArtifacts.has(artifact.id)" :aria-label="`预览 ${artifact.name}`" @click="openArtifact(artifact, true)">预览</Button>
        <Button variant="ghost" size="xs" icon="download" :loading="busyArtifacts.get(artifact.id) === 'download'" :disabled="busyArtifacts.has(artifact.id)" :aria-label="`下载 ${artifact.name}`" @click="openArtifact(artifact, false)">下载</Button>
      </div>
    </aside>

    <div v-if="needsSettings" class="connection-notice" role="status">
      <span>{{ apiKey.trim() ? '云端服务认证失败，请检查 API Key。' : '配置云端服务连接后即可开始对话。' }}</span>
      <Button variant="ghost" size="sm" @click="emit('openSettings')">前往设置配置</Button>
    </div>
    <div v-else-if="bannerError" class="error-banner" role="alert">
      <span>{{ bannerError }}</span>
      <Button v-if="recoveryLabel && !messages.length" variant="ghost" size="sm" :disabled="sending || loadingHistory" @click="recoverLastTurn">{{ recoveryLabel }}</Button>
      <Button v-if="!hasConversation && apiKey" variant="ghost" size="sm" :loading="loadingAgents" @click="refreshAgents">重新加载专家</Button>
    </div>

    <div v-if="exhaustedBalanceText" class="error-banner balance-banner" role="alert">
      <span>账户可用余额为 {{ exhaustedBalanceText }}，无法发起对话，请充值后再试。</span>
      <Button variant="ghost" size="sm" :loading="checkingBalance" :disabled="checkingBalance" @click="refreshBalance">重新检查</Button>
    </div>

    <form class="composer" @submit.prevent="submit">
      <Textarea
        ref="composerInput"
        v-model="draft"
        :rows="1"
        autosize
        :resize="false"
        aria-label="对话输入"
        :placeholder="composerPlaceholder"
        @keydown="onKeydown"
      />
      <div class="composer-actions">
        <div class="agent-picker">
          <span v-if="selectedExpertName && !hasConversation" class="expert-tag">
            <span>{{ selectedExpertName }}</span>
            <button type="button" class="expert-tag-clear" :aria-label="`不使用${selectedExpertName}`" :disabled="sending" @click="clearExpert"><Icon name="close" size="sm" /></button>
          </span>
        </div>
        <Button v-if="sending" variant="secondary" size="sm" icon="stop" :loading="stopping" :disabled="stopping" @click="stopTurn">{{ stopping ? '停止中…' : '停止' }}</Button>
        <button v-else type="submit" class="send-button" aria-label="发送" :disabled="!canSend"><Icon name="arrow-up" size="md" /></button>
      </div>
    </form>
    <p v-if="hasConversation" class="chat-disclaimer">内容由AI生成，请仔细甄别</p>
    <template v-if="!hasConversation">
      <div class="plugin-tray">
        <button type="button" class="plugin-entry" :title="expertPluginLabels?.length ? `当前专家内置：${expertPluginLabels.join(' / ')}` : undefined" aria-label="查看插件" @click="setNavTab('plugins')">
          <span v-if="expertPluginIcons?.length" class="plugin-icons" aria-hidden="true"><img v-for="plugin in expertPluginIcons" :key="plugin.url" :src="plugin.url" alt="" /></span>
          <Icon v-else name="plugin" size="sm" /><span>{{ expertPluginLabels?.length ? `专家内置 ${expertPluginLabels.length} 个插件` : '插件' }}</span>
        </button>
      </div>
      <nav class="expert-shortcuts" aria-label="专家">
        <button
          v-for="agent in featuredAgents"
          :key="agent.id"
          type="button"
          class="expert-chip"
          :aria-pressed="selectedAgentId === agent.id"
          :title="agent.name"
          @click="selectAgent(agent.id)"
        ><Icon :name="agent.icon" size="sm" />{{ agent.label }}</button>
        <button type="button" class="expert-more" @click="setNavTab('experts')">更多专家<Icon name="chevron-right" size="sm" /></button>
      </nav>
    </template>
  </section>
</template>

<style scoped>
.retry-status, .error-details { margin: 8px 0; color: var(--color-text-muted); font-size: 12px; overflow-wrap: anywhere; }
.error-details summary { cursor: pointer; }
.expert-more { display: inline-flex; align-items: center; gap: 4px; padding: 8px; border: 0; background: transparent; color: var(--color-text-muted); font: inherit; cursor: pointer; }
.kha-chat { box-sizing: border-box; display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0; background: light-dark(#fff, var(--color-surface)); color: var(--color-text); font-family: var(--font-ui); font-size: var(--text-base); container-type: inline-size; }
.chat-toolbar { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 8px; box-sizing: border-box; height: 44px; padding: 8px 20px; }
.conversation-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin: 0; font-size: 14px; line-height: 20px; font-weight: 400; }
button:focus-visible, textarea:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 3px; }
button:disabled { opacity: 0.5; cursor: default; }
.agent-picker { flex: 0 1 auto; max-width: calc(100% - 90px); min-width: 0; margin-right: auto; }
.agent-picker :deep(.ui-select) { width: auto; }
.agent-picker :deep(.ui-select__trigger) { border-color: transparent; border-radius: 999px; padding: 0 8px; font-size: 14px; line-height: 20px; }
.message-list { flex: 1; min-height: 0; overflow: auto; padding: 16px max(24px, calc((100% - 768px) / 2)) 32px; }
.chat-wordmark { display: flex; align-items: center; flex: none; margin: 0 auto 32px; width: 160px; height: 56px; color: var(--color-text); }
.chat-home { justify-content: safe center; overflow-y: auto; padding: 28px 0 60px; }
.chat-home > * { flex-shrink: 0; }
.chat-home .composer { width: min(768px, calc(100% - 40px)); margin: 0 auto; position: relative; z-index: 1; }
.chat-home .connection-notice, .chat-home .error-banner, .chat-home .balance-banner { order: 1; width: min(768px, calc(100% - 40px)); box-sizing: border-box; margin: 12px auto 0; }
.plugin-tray { box-sizing: border-box; display: flex; align-items: center; gap: 12px; width: min(728px, calc(100% - 80px)); min-height: 56px; margin: -8px auto 0; padding: 14px 16px 6px; border-radius: 0 0 28px 28px; background: var(--color-well); }
.plugin-entry { display: inline-flex; align-items: center; gap: 8px; border: 0; border-radius: 999px; padding: 6px 4px; background: transparent; color: var(--color-text-muted); font: inherit; font-size: 14px; line-height: 24px; cursor: pointer; }
.plugin-entry:hover { background: var(--color-hover); color: var(--color-text); }
.plugin-icons { display: flex; padding-left: 4px; }
.plugin-icons img { width: 16px; height: 16px; box-sizing: content-box; padding: 1px; margin-left: -3px; border: 1px solid var(--color-line); border-radius: 6px; background: var(--color-surface-raised); object-fit: contain; }
.expert-shortcuts { display: flex; justify-content: safe center; gap: 12px; max-width: calc(100% - 40px); margin: 32px auto 0; padding: 2px; overflow-x: auto; }
.conversation-heading { min-width: 0; }
.conversation-responder { display: flex; align-items: center; gap: 4px; margin: 0; color: var(--color-text-muted); font-size: 12px; line-height: 16px; }
.handoff-back { padding: 0 4px; border: 0; background: transparent; color: var(--color-accent); font: inherit; cursor: pointer; }
.expert-tag { display: inline-flex; align-items: center; gap: 2px; max-width: 100%; padding: 2px 4px 2px 10px; border-radius: 999px; background: var(--color-well); color: var(--color-text); font-size: 13px; line-height: 20px; }
.expert-tag > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.expert-tag-clear { display: inline-flex; padding: 2px; border: 0; border-radius: 999px; background: transparent; color: var(--color-text-muted); cursor: pointer; }
.expert-tag-clear:hover { background: var(--color-hover); color: var(--color-text); }
.handoff-card { display: flex; flex-direction: column; gap: 8px; margin: 8px 0; padding: 12px 14px; border: var(--p-hairline, .5px) solid var(--color-line); border-radius: 12px; background: var(--color-surface); }
.handoff-title { display: flex; align-items: center; gap: 6px; margin: 0; font-weight: 500; }
.handoff-reason, .handoff-status { margin: 0; color: var(--color-text-muted); font-size: 13px; }
.handoff-brief summary { color: var(--color-text-muted); font-size: 13px; cursor: pointer; }
.handoff-brief div { margin-top: 6px; white-space: pre-wrap; font-size: 13px; line-height: 20px; }
.handoff-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.expert-chip { display: inline-flex; align-items: center; flex: none; gap: 6px; padding: 8px 12px; border: .5px solid var(--color-line); border-radius: 999px; background: transparent; color: var(--color-text-muted); font: inherit; font-size: 14px; line-height: 20px; white-space: nowrap; cursor: pointer; }
.expert-chip:hover, .expert-chip[aria-pressed='true'] { background: var(--color-hover); color: var(--color-text); border-color: var(--color-text-faint); }
.history-notice { margin-bottom: 16px; font-size: 12px; }
.turn-activity { margin: 4px 0 8px; --markdown-font-family: var(--font-ui); --markdown-body-font-size: 13px; --markdown-body-line-height: 20px; }
.thinking-live { animation: ui-breathe 1.6s var(--ease-in-out) infinite; }
@media (prefers-reduced-motion: reduce) { .thinking-live { animation: none; } }
.message { position: relative; margin: 0 0 36px; overflow-wrap: anywhere; font-size: 14px; line-height: 24px; }
.message:last-child { margin-bottom: 0; }
.message.user { display: flex; flex-direction: column; align-items: flex-end; margin-bottom: 44px; }
.user-text { box-sizing: border-box; width: fit-content; max-width: 85%; padding: 12px; border-radius: 16px 16px 4px 16px; background: var(--color-well); white-space: pre-wrap; line-height: 20px; }
.message.assistant { padding-left: 60px; min-height: 28px; }
.chat-avatar { position: absolute; top: 0; left: 14px; width: 28px; height: 28px; }
.assistant-content { min-width: 0; }
.assistant-text { --markdown-font-family: var(--font-ui); --markdown-body-font-size: 14px; --markdown-body-line-height: 24px; font-size: 14px; line-height: 24px; }
.assistant-text > :deep(.markdown-renderer:first-child > .node-slot:first-child) { padding-top: 0; }
.thinking { margin: 0 0 16px; color: var(--color-text-faint); font-size: 14px; line-height: 24px; }
.thinking summary { display: flex; align-items: center; gap: 12px; width: fit-content; min-height: 28px; cursor: pointer; list-style: none; }
.thinking summary::-webkit-details-marker, .tool-details summary::-webkit-details-marker { display: none; }
.thinking summary:hover { color: var(--color-text-muted); }
.thinking summary > :deep(svg) { flex: none; width: 16px; height: 16px; margin: 0 2px; }
.thinking .thinking-chevron { display: none; }
.thinking[open] .thinking-chevron { display: block; }
.thinking[open] .thinking-icon { display: none; }
.thinking-content { padding: 12px 0 0 28px; color: var(--color-text-muted); white-space: pre-wrap; }
.tool-list { display: flex; flex-direction: column; gap: 8px; padding: 0; margin: 0 0 16px; list-style: none; }
.tool-chip { min-width: 0; color: var(--color-text-muted); font-size: 13px; line-height: 20px; }
.tool-details summary, .tool-status-row { display: flex; align-items: center; gap: 8px; min-height: 28px; list-style: none; }
.tool-details summary { width: fit-content; max-width: 100%; cursor: pointer; }
.tool-details summary > :deep(svg), .tool-status-row > :deep(svg) { flex: none; }
.tool-name { overflow-wrap: anywhere; }
.tool-status { flex: none; color: var(--color-text-faint); font-size: 12px; }
.tool-chip.running .tool-status { color: var(--color-accent); }
.tool-chip.failed, .tool-chip.failed .tool-status { color: var(--color-danger); }
.tool-details[open] .tool-chevron { transform: rotate(90deg); }
.tool-summary { max-height: 240px; overflow: auto; padding: 12px; margin: 8px 0 0 24px; border-radius: 12px; background: var(--color-well); white-space: pre-wrap; }
.message-actions { display: flex; gap: 4px; margin-top: 16px; color: var(--color-text-muted); }
.message-actions :deep(.ui-icon-button) { width: 28px; height: 28px; }
.user .message-actions { position: absolute; top: 100%; right: 0; margin-top: 4px; opacity: 0; }
.user:hover .message-actions, .user:focus-within .message-actions { opacity: 1; }
.copy-error, .message-error { margin: 8px 0; color: var(--color-danger); font-size: 12px; }
.user .copy-error { max-width: 85%; }
.message-stopped, .artifact-count, .usage-footer { color: var(--color-text-faint); font-size: 12px; }
.chat-disclaimer { flex: none; margin: 8px 20px 6px; text-align: center; color: var(--color-text-faint); font-size: 12px; line-height: 16px; }
.kha-chat:not(.chat-home) .composer { width: min(768px, calc(100% - 40px)); box-sizing: border-box; margin: 8px auto 0; border-radius: 24px; }
@media (hover: none) { .user .message-actions { position: static; opacity: 1; } }
.artifact-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; max-height: 140px; overflow: auto; margin: 0 max(20px, calc((100% - 800px) / 2)); padding: 8px 0; }
.artifact-error { margin: 0 max(20px, calc((100% - 800px) / 2)); padding: 4px 0; color: var(--color-danger); font-size: var(--text-xs); overflow-wrap: anywhere; }
.artifact-heading { color: var(--color-text-faint); font-size: var(--text-xs); }
.artifact-item { display: flex; align-items: center; gap: 8px; min-width: 0; max-width: 100%; padding: 6px 10px; border: 1px solid var(--color-line); border-radius: 12px; }
.artifact-name { min-width: 0; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--text-xs); }
.connection-notice { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 max(20px, calc((100% - 800px) / 2)); padding: 8px 0; color: var(--color-text-muted); font-size: var(--text-xs); }
.error-banner { display: flex; align-items: center; gap: 12px; padding: 8px 20px; color: var(--color-danger); font-size: var(--text-sm); overflow-wrap: anywhere; }
.error-banner span { flex: 1; min-width: 0; }
.balance-banner { width: min(768px, calc(100% - 40px)); box-sizing: border-box; margin: 0 auto; padding: 8px 4px; }
.composer { flex: none; margin: 8px max(20px, calc((100% - 800px) / 2)) 20px; border: 1px solid var(--color-line); border-radius: 24px; background: var(--color-surface-raised); box-shadow: 0 4px 20px rgb(0 0 0 / 3%); }
.composer:focus-within { border-color: color-mix(in srgb, var(--color-text-faint) 50%, var(--color-line)); }
.composer :deep(textarea) { display: block; box-sizing: border-box; width: 100%; min-height: 64px; max-height: 200px; overflow-y: auto; resize: none; border: none; border-radius: 20px; padding: 16px; background: transparent; color: var(--color-text); font: inherit; font-size: 14px; line-height: 20px; box-shadow: none; }
.composer :deep(textarea:focus) { outline: none; box-shadow: none; }
.composer :deep(textarea::placeholder) { color: var(--color-text-faint); }
.composer-actions { display: flex; align-items: center; gap: 8px; padding: 4px 8px 8px; }
.send-button { display: grid; place-items: center; flex: none; width: 32px; height: 32px; border: 0; border-radius: 50%; background: var(--color-text); color: var(--color-surface); cursor: pointer; }
@container (max-width: 440px) {
  .message-list { padding: 12px; }
  .message.assistant { padding-left: 40px; }
  .chat-avatar { left: 0; }
  .chat-toolbar { padding: 10px 12px; }
  .composer { margin: 8px 12px 12px; }
}
</style>
