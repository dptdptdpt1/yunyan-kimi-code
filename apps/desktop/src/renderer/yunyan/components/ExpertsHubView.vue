<script setup lang="ts">
import { isKhaAuthFailureText } from '../../api/khaErrors';
import { computed, ref, watch } from 'vue';
import { Markdown } from '@moonshot-ai/app-markdown';
import { Button, Dialog, Icon, IconButton, Input, Spinner } from '@moonshot-ai/app-ui';
import type { KhaAgent } from '../../api/khaClient';
import { useKhaChat } from '../composables/useKhaChat';
import { useKhaCatalog } from '../composables/useKhaCatalog';
import { useKhaExperts } from '../composables/useKhaExperts';
import { useWorkMode } from '../composables/useWorkMode';

const emit = defineEmits<{ openSettings: []; startConversation: [agentId: string] }>();
const chat = useKhaChat();
const catalog = useKhaCatalog();
const { setNavTab, openCatalogResource } = useWorkMode();
const { rankedAgents, featuredAgents, childAgentIds } = useKhaExperts();
const search = ref('');
const detailId = ref('');
const loadError = chat.agentsError;
const detail = computed(() => chat.agents.value.find((agent) => agent.id === detailId.value));
const detailOpen = computed({ get: () => Boolean(detail.value), set: (open: boolean) => { if (!open) detailId.value = ''; } });
const busy = computed(() => chat.sending.value || chat.loadingHistory.value);
const visibleAgents = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  return rankedAgents.value.filter((agent) => `${agent.name} ${agent.description ?? ''}`.toLocaleLowerCase().includes(query));
});
const model = computed(() => typeof detail.value?.model === 'string' ? detail.value.model : detail.value?.model?.id);

const refresh = chat.refreshAgents;

function openBinding(kind: 'plugins' | 'skills', id: string, version?: string) {
  detailId.value = '';
  openCatalogResource({ kind, id, version });
}

function startConversation(agent: KhaAgent) {
  if (busy.value) return;
  const draft = chat.draft.value;
  chat.startNewSession();
  chat.selectAgent(agent.id);
  chat.draft.value = draft;
  detailId.value = '';
  emit('startConversation', agent.id);
}

watch(chat.configRevision, () => {
  if (chat.apiKey.value && !chat.agents.value.length && !chat.loadingAgents.value) void refresh();
}, { immediate: true });
</script>

<template>
  <section class="experts-hub" aria-label="云端专家">
    <header class="catalog-bar">
      <nav aria-label="专家、插件与技能">
        <button type="button" aria-current="page">专家</button>
        <button type="button" @click="setNavTab('plugins')">插件</button>
        <button type="button" @click="setNavTab('skills')">技能</button>
      </nav>
      <IconButton size="sm" label="关闭目录" @click="setNavTab('chat')"><Icon name="close" /></IconButton>
    </header>
    <div class="catalog-scroll"><div class="catalog-content">
      <header class="hub-heading">
        <div class="heading-copy"><h1>专家</h1><p>选择适合的专家，开始你的研究与创作</p></div>
        <Button variant="secondary" size="sm" :disabled="!chat.apiKey.value || chat.loadingAgents.value" @click="refresh">刷新</Button>
      </header>
      <div class="expert-toolbar">
        <span role="status">{{ visibleAgents.length }} 位专家</span>
        <Input v-model="search" type="search" size="sm" aria-label="搜索专家" placeholder="搜索专家名称或能力" />
      </div>
      <p v-if="loadError" class="hub-error" role="alert">{{ loadError }}</p>
      <p v-if="busy" class="busy-hint" role="status">当前对话正在处理，请结束后再开始专家对话。</p>
      <div v-if="chat.loadingAgents.value" class="hub-state" role="status"><Spinner size="lg" /><p>正在加载专家…</p></div>
      <div v-else-if="!chat.apiKey.value" class="hub-state"><p>配置云端连接后查看专家</p><Button variant="secondary" @click="emit('openSettings')">配置云端连接</Button></div>
      <div v-else-if="isKhaAuthFailureText(loadError)" class="hub-state"><p>云端服务认证失败，请检查 API Key。</p><Button variant="secondary" @click="emit('openSettings')">检查连接配置</Button></div>
      <ul v-else-if="visibleAgents.length" class="expert-grid">
        <li v-for="agent in visibleAgents" :key="agent.id" class="expert-card">
          <div class="card-heading">
            <span class="expert-icon" aria-hidden="true"><Icon :name="featuredAgents.find((item) => item.id === agent.id)?.icon ?? 'side-chat'" /></span>
            <h2>{{ agent.name }}</h2>
            <span v-if="childAgentIds.has(agent.id)" class="child-badge">子专家</span>
          </div>
          <p class="description" :title="agent.description">{{ agent.description || '暂无专家介绍' }}</p>
          <footer>
            <button type="button" class="details-link" :aria-label="`查看详情：${agent.name}`" @click="detailId = agent.id">查看详情<Icon name="chevron-right" size="sm" /></button>
            <Button variant="secondary" size="sm" :disabled="busy" :aria-label="`开始对话：${agent.name}`" @click="startConversation(agent)">开始对话</Button>
          </footer>
        </li>
      </ul>
      <div v-else-if="!loadError" class="hub-state"><p>{{ search.trim() ? '未找到匹配的专家' : '当前账号暂无可用专家' }}</p></div>
    </div></div>
    <Dialog v-model:open="detailOpen" :title="detail?.name ?? '专家详情'" size="lg">
      <div v-if="detail" class="expert-detail">
        <p class="detail-description">{{ detail.description || '暂无专家介绍' }}</p>
        <section v-if="detail.multiagent?.agents?.length"><h3>协作子专家 · {{ detail.multiagent.agents.length }}</h3><ul><li v-for="child in detail.multiagent.agents" :key="child.id">{{ chat.agents.value.find((agent) => agent.id === child.id)?.name ?? child.id }}<span v-if="child.version">{{ child.version }}</span></li></ul></section>
        <section><h3>绑定插件 · {{ detail.plugins?.length ?? 0 }}</h3>
          <ul v-if="detail.plugins?.length"><li v-for="plugin in detail.plugins" :key="plugin.plugin_id">
            <button v-if="catalog.plugins.value.some((item) => item.id === plugin.plugin_id)" type="button" class="binding-link" :aria-label="`查看插件：${catalog.plugins.value.find((item) => item.id === plugin.plugin_id)?.display_name || catalog.plugins.value.find((item) => item.id === plugin.plugin_id)?.name}`" @click="openBinding('plugins', plugin.plugin_id, plugin.version)">{{ catalog.plugins.value.find((item) => item.id === plugin.plugin_id)?.display_name || catalog.plugins.value.find((item) => item.id === plugin.plugin_id)?.name }}<Icon name="chevron-right" size="sm" /></button>
            <span v-else class="unavailable-binding">{{ plugin.plugin_id }}<small>当前目录不可用</small></span>
            <span v-if="plugin.version">{{ plugin.version }}</span>
          </li></ul><p v-else>未直接绑定插件</p>
        </section>
        <section><h3>直接绑定的技能 · {{ detail.skills?.length ?? 0 }}</h3>
          <ul v-if="detail.skills?.length"><li v-for="skill in detail.skills" :key="skill.skill_id">
            <button v-if="catalog.skills.value.some((item) => item.id === skill.skill_id)" type="button" class="binding-link" :aria-label="`查看技能：${catalog.skills.value.find((item) => item.id === skill.skill_id)?.display_name || catalog.skills.value.find((item) => item.id === skill.skill_id)?.name}`" @click="openBinding('skills', skill.skill_id, skill.version)">{{ catalog.skills.value.find((item) => item.id === skill.skill_id)?.display_name || catalog.skills.value.find((item) => item.id === skill.skill_id)?.name }}<Icon name="chevron-right" size="sm" /></button>
            <span v-else class="unavailable-binding">{{ skill.skill_id }}<small>当前目录不可用</small></span>
            <span v-if="skill.version">{{ skill.version }}</span>
          </li></ul><p v-else>未直接绑定技能；插件也可以提供技能。</p>
        </section>
        <p v-if="catalog.loading.value" role="status">正在加载插件与技能名称…</p>
        <p v-if="catalog.error.value" class="hub-error" role="alert">{{ catalog.error.value }}。未解析的绑定显示资源 ID。<button type="button" class="details-link" @click="catalog.loadCatalog(true)">重新加载目录</button></p>
        <section class="expert-instructions"><h3>工作指令</h3><Markdown v-if="detail.system" :text="detail.system" :state-key="detail.id + ':' + detail.version" /><p v-else>云端未提供工作指令。</p></section>
        <section><h3>工具配置 · {{ detail.tools?.length ?? 0 }}</h3>
          <ul v-if="detail.tools?.length"><li v-for="(tool, index) in detail.tools" :key="index" class="tool-detail"><strong>{{ tool.name || tool.mcp_server_name || tool.type }}</strong><small>{{ tool.type }}</small><p v-if="tool.description">{{ tool.description }}</p><details v-if="tool.input_schema || tool.configs || tool.default_config"><summary>查看参数与配置</summary><pre>{{ JSON.stringify({ input_schema: tool.input_schema, default_config: tool.default_config, configs: tool.configs }, null, 2) }}</pre></details></li></ul><p v-else>未单独声明工具配置。</p>
        </section>
        <section v-if="detail.mcp_servers?.length"><h3>直接连接的 MCP 服务</h3><ul><li v-for="server in detail.mcp_servers" :key="server.name" class="tool-detail"><strong>{{ server.name }}</strong><p>{{ server.url }}</p></li></ul></section>
        <dl class="expert-metadata"><template v-if="model"><dt>模型</dt><dd>{{ model }}</dd></template><template v-if="detail.version"><dt>版本</dt><dd>{{ detail.version }}</dd></template><dt>专家 ID</dt><dd>{{ detail.id }}</dd></dl>
        <Button :disabled="busy" @click="startConversation(detail)">开始对话</Button>
      </div>
    </Dialog>
  </section>
</template>

<style scoped>
.binding-link { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 0; border: 0; background: transparent; color: var(--color-text); text-align: left; font: inherit; cursor: pointer; overflow-wrap: anywhere; }
.binding-link:hover { text-decoration: underline; }
.unavailable-binding small { display: block; }
.experts-hub { display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: hidden; background: var(--color-surface); color: var(--color-text); font-family: var(--font-ui); container-type: inline-size; }
h1, h2, h3, p { margin: 0; }
.hub-heading, .expert-toolbar, .card-heading, footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.heading-copy p { margin-top: 8px; }
.expert-toolbar { color: var(--color-text-faint); font-size: 14px; }
.expert-toolbar :deep(input) { width: min(280px, 50cqw); }
.expert-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin: 0; padding: 0; list-style: none; }
.expert-card { display: flex; flex-direction: column; gap: 16px; min-width: 0; padding: 20px; border: .5px solid var(--color-line); border-radius: 16px; }
.card-heading { justify-content: flex-start; }
.card-heading h2 { flex: 1; font-size: 16px; line-height: 24px; font-weight: 500; overflow-wrap: anywhere; }
.expert-icon { display: grid; place-items: center; width: 44px; height: 44px; flex: none; border-radius: 12px; background: var(--color-hover); }
.child-badge { padding: 3px 6px; border-radius: 6px; background: var(--color-hover); color: var(--color-text-muted); font-size: 12px; white-space: nowrap; }
.description { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 40px; color: var(--color-text-muted); font-size: 14px; line-height: 20px; }
footer { margin-top: auto; }
.details-link { display: inline-flex; align-items: center; gap: 4px; border: 0; padding: 4px 0; background: transparent; color: var(--color-text-muted); font: inherit; font-size: 13px; cursor: pointer; }
button:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 3px; }
footer :deep(button) { border-radius: 8px; box-shadow: none; }
.hub-state { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; min-height: 260px; color: var(--color-text-muted); }
.hub-error { color: var(--color-danger); font-size: 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
.busy-hint { color: var(--color-text-muted); font-size: 14px; }
.expert-detail { display: flex; flex-direction: column; gap: 24px; font-size: 14px; line-height: 1.6; overflow-wrap: anywhere; }
.expert-detail .tool-detail { flex-direction: column; gap: 6px; }
.expert-detail pre { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; }
.expert-instructions { min-width: 0; }
.detail-description { white-space: pre-wrap; color: var(--color-text-muted); }
.expert-detail h3 { margin-bottom: 8px; font-size: 14px; font-weight: 500; }
.expert-detail section > p { color: var(--color-text-muted); }
.expert-detail ul { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.expert-detail li { display: flex; justify-content: space-between; gap: 16px; padding: 8px 12px; border-radius: 8px; background: var(--color-hover); }
.expert-detail li span { color: var(--color-text-faint); }
.expert-metadata { display: grid; grid-template-columns: auto 1fr; gap: 8px 16px; margin: 0; padding-top: 16px; border-top: 1px solid var(--color-line); color: var(--color-text-muted); }
.expert-metadata dd { margin: 0; }
@container (max-width: 600px) { .expert-grid { grid-template-columns: minmax(0, 1fr); } }
</style>

<style scoped src="./catalog-layout.css"></style>
