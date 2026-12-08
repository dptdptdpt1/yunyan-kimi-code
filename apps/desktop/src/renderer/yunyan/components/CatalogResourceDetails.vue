<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Markdown } from '@moonshot-ai/app-markdown';
import { createKhaClient, type KhaPlugin } from '../../api/khaClient';
import { useKhaChat } from '../composables/useKhaChat';
import { Button, Dialog, Spinner } from '@moonshot-ai/app-ui';
import type { HubPluginItem, HubSkillItem } from '../composables/useEnabledPlugins';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{
  kind: 'plugins' | 'skills';
  resource?: HubPluginItem | HubSkillItem;
  resourceId: string;
  boundVersion?: string;
  loading: boolean;
  error: string;
  categoryLabels: string[];
}>();
const emit = defineEmits<{ refresh: [] }>();
const chat = useKhaChat();
const plugin = ref<KhaPlugin>();
const content = ref('');
const contentLoading = ref(false);
const contentError = ref('');
const refreshCount = ref(0);
const label = computed(() => props.kind === 'plugins' ? '插件' : '技能');
const version = computed(() => props.kind === 'plugins'
  ? (props.resource as HubPluginItem | undefined)?.version
  : (props.resource as HubSkillItem | undefined)?.latest_version);
const keywords = computed(() => props.kind === 'plugins' ? (props.resource as HubPluginItem | undefined)?.keywords : undefined);
const contentVersion = computed(() => props.boundVersion || version.value);
watch([open, () => props.kind, () => props.resourceId, () => props.resource, contentVersion, chat.configRevision, refreshCount], async (_, __, onCleanup) => {
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  plugin.value = undefined;
  content.value = '';
  contentError.value = '';
  contentLoading.value = false;
  if (!open.value || !props.resource) return;
  contentLoading.value = true;
  try {
    const client = createKhaClient({ baseUrl: chat.baseUrl.value, apiKey: chat.apiKey.value, signal: controller.signal });
    if (props.kind === 'skills') {
      const text = await client.getSkillContent(props.resourceId, contentVersion.value ?? '');
      if (!controller.signal.aborted) content.value = text;
    } else {
      const detail = await client.getPlugin(props.resourceId);
      if (!controller.signal.aborted) plugin.value = detail;
    }
  } catch (error) {
    if (!controller.signal.aborted) contentError.value = error instanceof Error ? error.message : String(error);
  } finally {
    if (!controller.signal.aborted) contentLoading.value = false;
  }
}, { immediate: true });
</script>

<template>
  <Dialog v-model:open="open" :title="resource?.display_name || resource?.name || `${label}详情`" size="lg">
    <div class="catalog-resource-detail">
      <div v-if="loading" class="resource-state" role="status"><Spinner /><p>正在加载{{ label }}详情…</p></div>
      <div v-else-if="error" class="resource-state" role="alert"><p>{{ error }}</p><Button variant="secondary" @click="emit('refresh')">重新加载</Button></div>
      <template v-else-if="resource">
        <p class="resource-description">{{ resource.description || `暂无${label}介绍` }}</p>
        <dl>
          <template v-if="categoryLabels.length"><dt>分类</dt><dd>{{ categoryLabels.join(' · ') }}</dd></template>
          <template v-if="version"><dt>目录版本</dt><dd>{{ version }}</dd></template>
          <template v-if="keywords?.length"><dt>关键词</dt><dd>{{ keywords.join(' · ') }}</dd></template>
          <dt>名称</dt><dd>{{ resource.name }}</dd>
          <dt>{{ label }} ID</dt><dd>{{ resource.id }}</dd>
        </dl>
        <p v-if="boundVersion" class="version-note">专家绑定版本：{{ boundVersion }}</p>
        <div v-if="contentLoading" class="resource-state" role="status"><Spinner /><p>正在读取{{ kind === 'skills' ? '技能正文' : '插件能力' }}…</p></div>
        <div v-else-if="contentError" class="resource-state" role="alert"><p>{{ contentError }}</p><Button variant="secondary" @click="refreshCount++">重新加载详情</Button></div>
        <section v-else-if="kind === 'skills' && content" class="skill-content"><h3>技能正文 <small>{{ contentVersion }}</small></h3><Markdown :text="content" :state-key="`${resourceId}:${contentVersion}`" /></section>
        <template v-else-if="plugin">
          <p v-if="boundVersion && boundVersion !== plugin.version" class="version-note">以下为插件当前版本 {{ plugin.version || '（云端未提供版本号）' }} 的能力说明，与专家绑定版本可能不同。</p>
          <section><h3>内含技能 · {{ plugin.skills?.length ?? 0 }}</h3><ul v-if="plugin.skills?.length" class="capability-list"><li v-for="skill in plugin.skills" :key="skill.name"><h4>{{ skill.name }}</h4><p>{{ skill.description || '云端未提供技能说明' }}</p></li></ul><p v-else class="version-note">云端未列出内含技能。</p><p v-if="plugin.skills?.length" class="version-note">此处为插件提供的技能说明；当前详情接口不包含这些技能的完整正文。</p></section>
          <section><h3>MCP 服务 · {{ plugin.mcp_servers?.length ?? 0 }}</h3><ul v-if="plugin.mcp_servers?.length" class="capability-list"><li v-for="server in plugin.mcp_servers" :key="server.mcp_key"><h4>{{ server.name }}</h4><p>{{ server.description || '云端未提供服务说明' }}</p><p v-if="server.url" class="service-url">{{ server.url }}</p><small v-if="server.needs_oauth">云端提示需要 OAuth 授权</small></li></ul><p v-else class="version-note">云端未列出 MCP 服务。</p></section>
        </template>
        <footer><slot name="actions" /></footer>
      </template>
      <div v-else class="resource-state" role="status"><p>当前目录中找不到此{{ label }}，可能已下架或当前账号无权查看。</p><code>{{ resourceId }}</code><Button variant="secondary" @click="emit('refresh')">刷新目录</Button></div>
    </div>
  </Dialog>
</template>

<style scoped>
.catalog-resource-detail { display: flex; flex-direction: column; gap: 24px; color: var(--color-text); font-size: 14px; line-height: 1.6; overflow-wrap: anywhere; }
h3, h4 { margin: 0 0 10px; font-size: 14px; font-weight: 500; }
h3 small, .service-url { color: var(--color-text-muted); font-weight: 400; }
.capability-list { display: flex; flex-direction: column; gap: 10px; padding: 0; margin: 0 0 12px; list-style: none; }
.capability-list li { padding: 14px; border: 1px solid var(--color-line); border-radius: 10px; white-space: pre-wrap; }
.capability-list li p + p, .capability-list small { display: block; margin-top: 8px; }
.skill-content { min-width: 0; }
p, dl { margin: 0; }
.resource-description { white-space: pre-wrap; }
dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 12px 20px; }
dt, .version-note { color: var(--color-text-muted); }
dd { margin: 0; }
.version-note { font-size: 12px; }
footer { display: flex; align-items: center; justify-content: flex-end; gap: 16px; padding-top: 16px; border-top: 1px solid var(--color-line); }
.resource-state { display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 24px 0; text-align: center; }
.resource-state[role='alert'] { color: var(--color-danger); }
</style>
