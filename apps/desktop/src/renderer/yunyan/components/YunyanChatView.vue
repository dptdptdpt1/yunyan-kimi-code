<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { Markdown } from '@moonshot-ai/app-markdown';
import { Button, Icon, Select, useImeComposition } from '@moonshot-ai/app-ui';
import type { KhaArtifact } from '../../api/khaClient';
import { useKhaChat } from '../composables/useKhaChat';
import { KHA_FEATURED_FINANCE_AGENTS } from '../config/brand';
import YunyanBrandHeader from './YunyanBrandHeader.vue';

const props = defineProps<{
  initialAgentId?: string;
  initialPrompt?: string;
}>();

const emit = defineEmits<{
  openSettings: [];
  previewArtifact: [payload: { name: string; contentType: string; objectUrl: string }];
}>();

const {
  configRevision, apiKey, agents, selectedAgentId,
  messages, artifacts, loadingAgents, sending, error,
  refreshAgents, startNewSession, sendMessage, abortStream, downloadArtifact,
} = useKhaChat();
const { handleCompositionStart, handleCompositionEnd, isComposingKeyEvent } = useImeComposition();
const draft = ref('');
const composerInput = ref<HTMLTextAreaElement>();
const messageList = ref<HTMLElement>();
const followLatest = ref(true);
const busyArtifacts = ref(new Set<string>());
const rankedAgents = computed(() => {
  const source = agents.value.length ? agents.value : KHA_FEATURED_FINANCE_AGENTS;
  return source.toSorted((left, right) => agentRank(left) - agentRank(right));
});
const featuredAgents = KHA_FEATURED_FINANCE_AGENTS;
const agentOptions = computed(() => {
  const options = rankedAgents.value.map((agent) => ({
    value: agent.id, label: agent.name, description: agent.description,
  }));
  if (selectedAgentId.value && !options.some((option) => option.value === selectedAgentId.value)) {
    const metadata = KHA_FEATURED_FINANCE_AGENTS.find((agent) => agent.id === selectedAgentId.value);
    options.unshift({ value: selectedAgentId.value, label: metadata?.name ?? '所选专家', description: '当前账号尚未加载此专家' });
  }
  return options;
});
const selectedAgent = computed({
  get: () => selectedAgentId.value,
  set: (id: string) => selectAgent(id),
});
const starterPrompts = [
  '用 Wind/iFinD 对比宁德时代与比亚迪近 3 年毛利率与估值',
  '生成一份半导体设备龙头 Q3 财报速读与关键指标表',
  '帮我搭一份简化 DCF 估值模型假设框架',
];
const lastPrompt = computed(() => messages.value.findLast((message) => message.role === 'user')?.text ?? '');
const needsSettings = computed(() => !apiKey.value.trim() || /KHA 401\b/.test(error.value));
const canSend = computed(() => Boolean(draft.value.trim()) && !sending.value && !needsSettings.value);
const toolLabels = { running: '执行中', done: '已完成', error: '失败 / 中断' };

function agentRank(agent: { id: string; name: string; tags?: string[] }) {
  const officialIndex = KHA_FEATURED_FINANCE_AGENTS.findIndex((item) => item.id === agent.id);
  if (officialIndex >= 0) return officialIndex;
  return /金融|投研|financial|finance/i.test([agent.name, ...(agent.tags ?? [])].join(' ')) ? 5 : 6;
}

function selectAgent(id: string) {
  selectedAgentId.value = id;
}

async function useStarterPrompt(prompt: string) {
  draft.value = prompt;
  if (canSend.value) await submit();
  else composerInput.value?.focus();
}

async function submit() {
  if (!canSend.value) return;
  const prompt = draft.value.trim();
  draft.value = '';
  followLatest.value = true;
  await sendMessage(prompt);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || isComposingKeyEvent(event)) return;
  event.preventDefault();
  void submit();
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

watch(() => props.initialAgentId, (id) => {
  if (id) selectAgent(id);
}, { immediate: true });

watch(() => props.initialPrompt, (prompt) => {
  if (prompt !== undefined) draft.value = prompt;
}, { immediate: true });

watch(configRevision, () => {
  if (apiKey.value) void refreshAgents();
}, { immediate: true });
</script>

<template>
  <section class="kha-chat" aria-label="云研对话">
    <header class="chat-toolbar">
      <Select
        v-model="selectedAgent"
        class="agent-select"
        :options="agentOptions"
        :disabled="sending"
        :placeholder="loadingAgents ? '加载 Agent…' : '选择 Agent'"
        aria-label="选择云端 Agent"
        size="sm"
      />
      <Button variant="ghost" size="sm" icon="plus" @click="startNewSession">新会话</Button>
    </header>

    <div ref="messageList" class="message-list" role="log" aria-label="对话消息" @scroll="onScroll">
      <div v-if="!messages.length" class="empty-state">
        <YunyanBrandHeader compact />
        <h1>让专业研究，从对话开始</h1>
        <p>选择你的研究搭档，把问题变成报告、模型与洞察。</p>
        <div class="experts-heading">
          <span>KHA 官方金融专家</span>
          <span class="cloud-label"><Icon name="globe" size="sm" />云端 KHA</span>
        </div>
        <div class="expert-grid">
          <button
            v-for="agent in featuredAgents"
            :key="agent.id"
            type="button"
            class="expert-card"
            :class="{ selected: selectedAgentId === agent.id }"
            :aria-pressed="selectedAgentId === agent.id"
            :disabled="sending"
            @click="selectAgent(agent.id)"
          >
            <Icon :name="KHA_FEATURED_FINANCE_AGENTS.find((item) => item.id === agent.id)?.icon ?? 'robot'" size="md" />
            <span class="expert-name">{{ agent.name }}</span>
            <span class="expert-description" :title="agent.description">{{ agent.description || '与你一起探索研究问题' }}</span>
          </button>
        </div>
        <div class="starter-prompts" aria-label="研究问题示例">
          <button v-for="prompt in starterPrompts" :key="prompt" type="button" @click="useStarterPrompt(prompt)">
            <Icon name="side-chat" size="sm" /><span>{{ prompt }}</span><Icon name="arrow-up" size="sm" />
          </button>
        </div>
      </div>
      <article v-for="message in messages" :key="message.id" class="message" :class="message.role">
        <div class="message-role">{{ message.role === 'user' ? '你' : agentOptions.find((agent) => agent.value === selectedAgentId)?.label || 'KHA' }}</div>
        <div v-if="message.role === 'user'" class="user-text">{{ message.text }}</div>
        <template v-else>
          <details v-if="message.thinking" class="thinking">
            <summary>思考过程</summary>
            <div>{{ message.thinking }}</div>
          </details>
          <ul v-if="message.toolCalls.length" class="tool-list" aria-label="工具执行状态">
            <li v-for="(tool, index) in message.toolCalls" :key="index" class="tool-chip" :class="{ failed: tool.status === 'error', running: tool.status === 'running' }" :title="tool.summary">
              <Icon :name="tool.status === 'done' ? 'check' : tool.status === 'error' ? 'warning' : 'refresh'" size="sm" />
              {{ tool.name }} · {{ toolLabels[tool.status] }}
              <span v-if="tool.summary" class="tool-summary">{{ tool.summary }}</span>
            </li>
          </ul>
          <Markdown v-if="message.text" :text="message.text" :streaming="sending && message === messages.at(-1)" :state-key="message.id" />
          <p v-else-if="sending && message === messages.at(-1)" class="waiting">正在处理…</p>
          <p v-if="message.artifacts.length" class="artifact-count">已生成 {{ message.artifacts.length }} 个产物</p>
          <p v-if="message.error && !needsSettings" class="message-error">{{ message.error }}</p>
          <p v-if="message.usage" class="usage-footer">输入 {{ message.usage.input_tokens }} · 输出 {{ message.usage.output_tokens }} · 共 {{ message.usage.total_tokens }} tokens</p>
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

    <div v-if="needsSettings" class="connection-notice" role="status">
      <span>{{ apiKey.trim() ? 'KHA 认证失败，请检查连接配置。' : '配置 KHA 云端连接后即可开始对话。' }}</span>
      <Button variant="ghost" size="sm" @click="emit('openSettings')">前往设置配置</Button>
    </div>
    <div v-else-if="error" class="error-banner" role="alert">
      <span>{{ error }}</span>
      <Button v-if="lastPrompt" variant="ghost" size="sm" :disabled="sending" @click="retry">新会话重试</Button>
      <Button v-else-if="apiKey" variant="ghost" size="sm" :loading="loadingAgents" @click="refreshAgents">重新加载 Agents</Button>
    </div>

    <form class="composer" @submit.prevent="submit">
      <textarea
        ref="composerInput"
        v-model="draft"
        rows="2"
        aria-label="研究任务"
        placeholder="描述你的研究问题，或交给专家一项任务…"
        @keydown="onKeydown"
        @compositionstart="handleCompositionStart"
        @compositionend="handleCompositionEnd"
      />
      <div class="composer-actions">
        <span class="keyboard-hint">Enter 发送 · Shift+Enter 换行</span>
        <Button v-if="sending" variant="secondary" size="sm" icon="stop" @click="abortStream">停止接收</Button>
        <button v-else type="submit" class="send-button" aria-label="发送" :disabled="!canSend"><Icon name="arrow-up" size="md" /></button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.kha-chat { display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0; background: var(--color-surface); color: var(--color-text); font-family: var(--font-ui); font-size: var(--text-base); container-type: inline-size; }
.chat-toolbar { display: flex; align-items: center; gap: 8px; padding: 10px 20px; }
button:focus-visible, textarea:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 3px; }
button:disabled { opacity: 0.5; cursor: default; }
.agent-select { flex: 0 1 240px; min-width: 0; margin-right: auto; }
.message-list { flex: 1; min-height: 0; overflow: auto; padding: 16px max(24px, calc((100% - 780px) / 2)); scrollbar-gutter: stable; }
.empty-state { display: flex; flex-direction: column; align-items: center; justify-content: center; box-sizing: border-box; min-height: 100%; max-width: 780px; margin: auto; padding: 24px 0; text-align: center; color: var(--color-text-muted); }
.empty-state h1 { margin: 18px 0 8px; color: var(--color-text); font-size: clamp(24px, 4cqi, 30px); line-height: 1.4; font-weight: 550; letter-spacing: -0.04em; }
.empty-state > p { margin: 0 0 28px; font-size: var(--text-sm); line-height: 1.6; }
.experts-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; width: 100%; margin-bottom: 10px; color: var(--color-text-faint); font-size: var(--text-xs); }
.cloud-label { display: inline-flex; align-items: center; gap: 5px; }
.expert-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; width: 100%; }
.expert-card { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; min-width: 0; padding: 14px 12px; border: 1px solid color-mix(in srgb, var(--color-line) 65%, transparent); border-radius: 14px; background: color-mix(in srgb, var(--color-surface-raised) 55%, transparent); color: var(--color-text-muted); font: inherit; text-align: left; cursor: pointer; transition: border-color 160ms ease, background-color 160ms ease; }
.expert-card:hover, .expert-card.selected { border-color: color-mix(in srgb, var(--color-accent) 45%, var(--color-line)); background: var(--color-hover); }
.expert-card.selected > .icon { color: var(--color-accent); }
.expert-name { color: var(--color-text); font-size: var(--text-xs); font-weight: 550; line-height: 1.5; overflow-wrap: anywhere; }
.expert-description { display: -webkit-box; overflow: hidden; -webkit-line-clamp: 2; -webkit-box-orient: vertical; color: var(--color-text-faint); font-size: 10px; line-height: 1.6; }
.starter-prompts { display: flex; flex-direction: column; gap: 4px; width: 100%; margin-top: 20px; }
.starter-prompts button { display: flex; align-items: center; gap: 10px; width: 100%; padding: 10px 12px; border: 0; border-radius: 10px; background: transparent; color: var(--color-text-muted); font: inherit; font-size: var(--text-xs); line-height: 1.6; text-align: left; cursor: pointer; }
.starter-prompts button:hover { background: var(--color-hover); color: var(--color-text); }
.starter-prompts button > span { flex: 1; }
.message { margin: 0 0 28px; overflow-wrap: anywhere; line-height: 1.7; }
.message-role { margin-bottom: 8px; font-size: var(--text-xs); color: var(--color-text-faint); }
.user { width: fit-content; max-width: 85%; margin-left: auto; padding: 12px 18px; border-radius: 20px 20px 6px 20px; background: var(--color-well); }
.user .message-role { display: none; }
.user-text, .thinking div { white-space: pre-wrap; line-height: 1.7; }
.thinking { margin-bottom: 14px; padding: 8px 12px; border-left: 2px solid var(--color-line); color: var(--color-text-muted); font-size: var(--text-sm); }
.thinking summary { cursor: pointer; font-size: var(--text-xs); }
.thinking div { margin-top: 8px; }
.tool-list { display: flex; flex-wrap: wrap; gap: 6px; padding: 0; list-style: none; }
.tool-chip { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; max-width: 100%; padding: 5px 9px; border-radius: 12px; background: var(--color-well); color: var(--color-text-muted); font-size: var(--text-xs); }
.tool-chip.running { color: var(--color-accent); }
.tool-summary { flex-basis: 100%; white-space: pre-wrap; }
.waiting, .artifact-count, .usage-footer { color: var(--color-text-faint); font-size: var(--text-xs); }
.message-error, .failed { color: var(--color-danger); }
.artifact-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; max-height: 140px; overflow: auto; margin: 0 max(20px, calc((100% - 800px) / 2)); padding: 8px 0; }
.artifact-heading { color: var(--color-text-faint); font-size: var(--text-xs); }
.artifact-item { display: flex; align-items: center; gap: 8px; min-width: 0; max-width: 100%; padding: 6px 10px; border: 1px solid var(--color-line); border-radius: 12px; }
.artifact-name { min-width: 0; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--text-xs); }
.connection-notice { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 max(20px, calc((100% - 800px) / 2)); padding: 8px 0; color: var(--color-text-muted); font-size: var(--text-xs); }
.error-banner { display: flex; align-items: center; gap: 12px; padding: 8px 20px; color: var(--color-danger); font-size: var(--text-sm); overflow-wrap: anywhere; }
.error-banner span { flex: 1; min-width: 0; }
.composer { flex: none; margin: 8px max(20px, calc((100% - 800px) / 2)) 20px; border: 1px solid var(--color-line); border-radius: 20px; background: var(--color-surface-raised); box-shadow: 0 4px 20px rgb(0 0 0 / 3%); }
.composer:focus-within { border-color: color-mix(in srgb, var(--color-text-faint) 50%, var(--color-line)); }
.composer textarea { display: block; box-sizing: border-box; width: 100%; max-height: 200px; resize: vertical; border: none; border-radius: 20px; padding: 16px; background: transparent; color: var(--color-text); font: inherit; font-size: var(--text-sm); line-height: 1.6; }
.composer textarea::placeholder { color: var(--color-text-faint); }
.composer-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 6px 12px 12px; }
.send-button { display: grid; place-items: center; flex: none; width: 32px; height: 32px; border: 0; border-radius: 50%; background: var(--color-text); color: var(--color-surface); cursor: pointer; }
.keyboard-hint { margin-right: auto; color: var(--color-text-faint); font-size: 10px; }
@container (max-width: 680px) {
  .expert-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .keyboard-hint { display: none; }
  .composer-actions { justify-content: flex-end; }
}
@container (max-width: 440px) {
  .expert-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .message-list { padding: 12px; }
  .chat-toolbar { padding: 10px 12px; }
  .composer { margin: 8px 12px 12px; }
  .empty-state { padding: 12px 0; }
}
@media (prefers-reduced-motion: reduce) {
  .expert-card { transition: none; }
}
</style>
