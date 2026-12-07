<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { Markdown } from '@moonshot-ai/app-markdown';
import { Button, Icon, Input, Select, useImeComposition } from '@moonshot-ai/app-ui';
import type { KhaArtifact } from '../../api/khaClient';
import { useKhaChat } from '../composables/useKhaChat';

const emit = defineEmits<{
  handoffToLocalWork: [prompt: string];
  previewArtifact: [payload: { name: string; contentType: string; objectUrl: string }];
}>();

const {
  mode, baseUrl, apiKey, agents, selectedAgentId, sessionId, sessionStatus,
  messages, artifacts, loadingAgents, sending, error,
  saveConfig, refreshAgents, startNewSession, sendMessage, abortStream, downloadArtifact,
} = useKhaChat();
const { handleCompositionStart, handleCompositionEnd, isComposingKeyEvent } = useImeComposition();
const draft = ref('');
const configOpen = ref(false);
const configBaseUrl = ref(baseUrl.value);
const configApiKey = ref(apiKey.value);
const messageList = ref<HTMLElement>();
const followLatest = ref(true);
const busyArtifacts = ref(new Set<string>());
const agentOptions = computed(() => agents.value.map((agent) => ({
  value: agent.id, label: agent.name, description: agent.description,
})));
const lastPrompt = computed(() => messages.value.findLast((message) => message.role === 'user')?.text ?? '');
const handoffPrompt = computed(() => draft.value.trim() || lastPrompt.value);
const canSend = computed(() => Boolean(draft.value.trim()) && !sending.value && !loadingAgents.value
  && (mode.value === 'local' || Boolean(apiKey.value.trim() && selectedAgentId.value)));
const statusLabels = { idle: '就绪', running: '处理中', completed: '已完成', error: '执行失败' };
const toolLabels = { running: '执行中', done: '已完成', error: '失败 / 中断' };

function toggleConfig() {
  if (!configOpen.value) {
    configBaseUrl.value = baseUrl.value;
    configApiKey.value = apiKey.value;
  }
  configOpen.value = !configOpen.value;
}

async function loadConfig() {
  if (saveConfig({ baseUrl: configBaseUrl.value, apiKey: configApiKey.value }) && apiKey.value) {
    await refreshAgents();
  }
}

async function submit() {
  if (!canSend.value) return;
  const prompt = draft.value.trim();
  draft.value = '';
  followLatest.value = true;
  if (mode.value === 'local') emit('handoffToLocalWork', prompt);
  else await sendMessage(prompt);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || isComposingKeyEvent(event)) return;
  event.preventDefault();
  void submit();
}

function handoff() {
  if (!handoffPrompt.value) return;
  const prompt = handoffPrompt.value;
  abortStream();
  emit('handoffToLocalWork', prompt);
}

async function retry() {
  const prompt = lastPrompt.value;
  if (!prompt || sending.value) return;
  startNewSession();
  await sendMessage(prompt);
}

async function openArtifact(artifact: KhaArtifact, preview: boolean) {
  if (busyArtifacts.value.has(artifact.id)) return;
  busyArtifacts.value.add(artifact.id);
  try {
    const payload = await downloadArtifact(artifact);
    if (!payload) return;
    if (preview) emit('previewArtifact', payload);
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

watch(messages, async () => {
  if (!followLatest.value) return;
  await nextTick();
  const list = messageList.value;
  if (list) list.scrollTop = list.scrollHeight;
}, { deep: true, flush: 'post' });

onMounted(() => {
  if (apiKey.value) void refreshAgents();
});
</script>

<template>
  <section class="kha-chat" aria-label="云研对话">
    <header class="chat-toolbar">
      <button
        class="mode-pill"
        :disabled="sending"
        :aria-label="mode === 'kha' ? '切换到本地 Agent 通道' : '切换到云端 KHA'"
        @click="mode = mode === 'kha' ? 'local' : 'kha'"
      >
        <Icon name="robot" size="sm" />
        {{ mode === 'kha' ? '云端 KHA' : '本地 Agent 通道' }}
      </button>
      <Select
        v-if="mode === 'kha'"
        v-model="selectedAgentId"
        class="agent-select"
        :options="agentOptions"
        :disabled="sending || loadingAgents"
        :placeholder="loadingAgents ? '加载 Agent…' : '选择 Agent'"
        aria-label="选择云端 Agent"
        size="sm"
      />
      <span class="session-status" :title="sessionId ?? undefined">{{ statusLabels[sessionStatus] }}</span>
      <Button variant="ghost" size="sm" icon="plus" @click="startNewSession">新会话</Button>
      <Button variant="ghost" size="sm" icon="settings" :aria-expanded="configOpen" @click="toggleConfig">KHA 配置</Button>
    </header>

    <form v-if="configOpen" class="config-panel" aria-label="KHA 配置" @submit.prevent="loadConfig">
      <label>Base URL<Input v-model="configBaseUrl" type="url" placeholder="https://api.moonshot.cn" :disabled="sending" /></label>
      <label>KIMI_API_KEY<Input v-model="configApiKey" type="password" autocomplete="off" :disabled="sending" /></label>
      <div class="config-actions">
        <span>配置保存在此设备的浏览器存储中。</span>
        <Button type="submit" size="sm" icon="refresh" :loading="loadingAgents" :disabled="sending">保存并加载 Agents</Button>
      </div>
    </form>

    <div v-if="mode === 'kha' && !apiKey.trim()" class="guidance" role="status">
      请在「KHA 配置」中填写 KIMI_API_KEY 并加载 Agents，或切换到本地 Agent 通道。
    </div>
    <div v-else-if="mode === 'local'" class="guidance">
      输入研究任务后，将交给本地 Work 执行。
    </div>
    <div v-else-if="!loadingAgents && !agents.length" class="guidance">
      尚无可用 Agent。请打开 KHA 配置，检查密钥并加载 Agents。
    </div>

    <div ref="messageList" class="message-list" role="log" aria-label="对话消息" @scroll="onScroll">
      <div v-if="!messages.length" class="empty-state">
        <Icon name="robot" size="lg" />
        <h2>开始一项研究</h2>
        <p>提出问题、跟进分析，并在这里查看研究产物。</p>
      </div>
      <article v-for="message in messages" :key="message.id" class="message" :class="message.role">
        <div class="message-role">{{ message.role === 'user' ? '你' : 'Agent' }}</div>
        <div v-if="message.role === 'user'" class="user-text">{{ message.text }}</div>
        <template v-else>
          <details v-if="message.thinking" class="thinking">
            <summary>思考过程</summary>
            <div>{{ message.thinking }}</div>
          </details>
          <ul v-if="message.toolCalls.length" class="tool-list" aria-label="工具执行状态">
            <li v-for="(tool, index) in message.toolCalls" :key="index" class="tool-chip" :class="{ failed: tool.status === 'error' }" :title="tool.summary">
              <Icon :name="tool.status === 'done' ? 'check' : tool.status === 'error' ? 'warning' : 'refresh'" size="sm" />
              {{ tool.name }} · {{ toolLabels[tool.status] }}
              <span v-if="tool.summary" class="tool-summary">{{ tool.summary }}</span>
            </li>
          </ul>
          <Markdown v-if="message.text" :text="message.text" :streaming="sending && message === messages.at(-1)" :state-key="message.id" />
          <p v-else-if="sending && message === messages.at(-1)" class="waiting">正在处理…</p>
          <p v-if="message.artifacts.length" class="artifact-count">已生成 {{ message.artifacts.length }} 个产物</p>
          <p v-if="message.error" class="message-error">{{ message.error }}</p>
        </template>
      </article>
    </div>

    <aside v-if="artifacts.length" class="artifact-bar" aria-label="研究产物">
      <span class="artifact-heading">产物 · {{ artifacts.length }}</span>
      <div v-for="artifact in artifacts" :key="artifact.id" class="artifact-item">
        <Icon name="file-text" size="sm" />
        <span class="artifact-name" :title="artifact.name">{{ artifact.name }}</span>
        <Button variant="ghost" size="xs" icon="eye" :disabled="busyArtifacts.has(artifact.id)" :aria-label="`预览 ${artifact.name}`" @click="openArtifact(artifact, true)">预览</Button>
        <Button variant="ghost" size="xs" icon="download" :disabled="busyArtifacts.has(artifact.id)" :aria-label="`下载 ${artifact.name}`" @click="openArtifact(artifact, false)">下载</Button>
      </div>
    </aside>

    <div v-if="error" class="error-banner" role="alert">
      <span>{{ error }}</span>
      <Button v-if="lastPrompt && mode === 'kha'" variant="ghost" size="sm" :disabled="sending" @click="retry">新会话重试</Button>
      <Button v-else-if="apiKey" variant="ghost" size="sm" :loading="loadingAgents" @click="refreshAgents">重新加载 Agents</Button>
    </div>

    <form class="composer" @submit.prevent="submit">
      <textarea
        v-model="draft"
        rows="3"
        aria-label="研究任务"
        placeholder="输入研究问题或任务…"
        @keydown="onKeydown"
        @compositionstart="handleCompositionStart"
        @compositionend="handleCompositionEnd"
      />
      <div class="composer-actions">
        <span class="keyboard-hint">Enter 发送 · Shift+Enter 换行</span>
        <Button v-if="mode === 'kha'" variant="ghost" size="sm" :disabled="!handoffPrompt" @click="handoff">转到本地 Work 执行</Button>
        <Button v-if="sending" variant="secondary" size="sm" icon="stop" @click="abortStream">停止接收</Button>
        <Button v-else type="submit" size="sm" icon="send" :disabled="!canSend">{{ mode === 'local' ? '交给 Work' : '发送' }}</Button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.kha-chat { display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0; background: var(--color-surface); color: var(--color-text); font-family: var(--font-ui); font-size: var(--text-base); }
.chat-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--color-line); }
.mode-pill { display: inline-flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3); border: 1px solid var(--color-line); border-radius: var(--radius-lg); background: var(--color-surface-raised); color: var(--color-accent); font: inherit; font-size: var(--text-sm); cursor: pointer; }
.mode-pill:hover:not(:disabled) { background: var(--color-hover); }
.mode-pill:focus-visible, textarea:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
.mode-pill:disabled { opacity: 0.5; cursor: default; }
.agent-select { min-width: 140px; max-width: 260px; }
.session-status { margin-right: auto; color: var(--color-text-faint); font-size: var(--text-xs); }
.config-panel { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); padding: var(--space-4); border-bottom: 1px solid var(--color-line); background: var(--color-surface-raised); }
.config-panel label { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; font-size: var(--text-sm); }
.config-actions { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--space-2); color: var(--color-text-muted); font-size: var(--text-xs); }
.guidance { padding: var(--space-3) var(--space-4); background: var(--color-well); color: var(--color-text-muted); font-size: var(--text-sm); }
.message-list { flex: 1; min-height: 0; overflow: auto; padding: var(--space-5); }
.empty-state { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; min-height: 160px; text-align: center; color: var(--color-text-muted); }
.empty-state h2 { margin: var(--space-3) 0 0; color: var(--color-text); font-size: var(--text-lg); font-weight: 500; }
.empty-state p { font-size: var(--text-sm); }
.message { max-width: 880px; margin: 0 auto var(--space-5); overflow-wrap: anywhere; }
.message-role { margin-bottom: var(--space-2); font-size: var(--text-xs); color: var(--color-text-muted); }
.user { width: fit-content; max-width: min(85%, 880px); margin-right: 0; padding: var(--space-3) var(--space-4); border-radius: var(--radius-lg); background: var(--color-surface-raised); }
.user-text, .thinking div { white-space: pre-wrap; line-height: 1.6; }
.thinking { margin-bottom: var(--space-3); padding: var(--space-3); background: var(--color-well); border-radius: var(--radius-md); color: var(--color-text-muted); font-size: var(--text-sm); }
.thinking summary { cursor: pointer; }
.thinking div { margin-top: var(--space-2); }
.tool-list { display: flex; flex-wrap: wrap; gap: var(--space-2); padding: 0; list-style: none; }
.tool-chip { display: inline-flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); max-width: 100%; padding: var(--space-2); border: 1px solid var(--color-line); border-radius: var(--radius-md); color: var(--color-text-muted); font-family: var(--font-mono); font-size: var(--text-xs); }
.tool-summary { flex-basis: 100%; white-space: pre-wrap; }
.waiting, .artifact-count { color: var(--color-text-faint); font-size: var(--text-sm); }
.message-error, .failed { color: var(--color-danger); }
.artifact-bar { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); max-height: 180px; overflow: auto; padding: var(--space-3) var(--space-4); border-top: 1px solid var(--color-line); background: var(--color-surface-raised); }
.artifact-heading { color: var(--color-text-muted); font-size: var(--text-xs); }
.artifact-item { display: flex; align-items: center; gap: var(--space-2); min-width: 0; max-width: 100%; padding: var(--space-1) var(--space-2); border: 1px solid var(--color-line); border-radius: var(--radius-md); }
.artifact-name { min-width: 0; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--text-sm); }
.error-banner { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-4); color: var(--color-danger); overflow-wrap: anywhere; }
.error-banner span { flex: 1; min-width: 0; }
.composer { margin: var(--space-3) var(--space-4) var(--space-4); border: 1px solid var(--color-line); border-radius: var(--radius-lg); background: var(--color-surface-raised); }
.composer textarea { display: block; box-sizing: border-box; width: 100%; max-height: 240px; resize: vertical; border: none; border-radius: var(--radius-lg); padding: var(--space-3); background: transparent; color: var(--color-text); font: inherit; line-height: 1.5; }
.composer textarea::placeholder { color: var(--color-text-faint); }
.composer-actions { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); padding: var(--space-2) var(--space-3); }
.keyboard-hint { margin-right: auto; color: var(--color-text-faint); font-size: var(--text-xs); }
@media (max-width: 640px) {
  .config-panel { grid-template-columns: 1fr; }
  .message-list { padding: var(--space-3); }
  .keyboard-hint { display: none; }
  .composer-actions { justify-content: flex-end; }
}
</style>
