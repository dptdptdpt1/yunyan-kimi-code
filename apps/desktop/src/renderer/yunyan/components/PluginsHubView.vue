<script setup lang="ts">
import { isKhaAuthFailureText } from '../../api/khaErrors';
import { computed, ref, watch } from 'vue';
import CatalogResourceDetails from './CatalogResourceDetails.vue';
import { useWorkMode } from '../composables/useWorkMode';
import { Badge, Button, Icon, IconButton, Input, Spinner } from '@moonshot-ai/app-ui';
import type { KhaAgent } from '../../api/khaClient';
import type { HubPluginItem } from '../composables/catalogItems';
import { useKhaCatalog } from '../composables/useKhaCatalog';
import { useKhaChat } from '../composables/useKhaChat';

const { navTab, setNavTab, catalogResource } = useWorkMode();

const props = withDefaults(defineProps<{
  plugins: readonly HubPluginItem[];
  loading?: boolean;
  error?: string;
  connected?: boolean;
  configured: boolean;
}>(), { loading: false, error: '', connected: false });

const emit = defineEmits<{
  refresh: [];
  usePluginPrompt: [prompt: string, agentId?: string];
  openSettings: [];
}>();

const catalog = useKhaCatalog();
const chat = useKhaChat();
const expertsByPlugin = computed(() => {
  const owners = new Map<string, KhaAgent[]>();
  for (const agent of catalog.agents.value) {
    for (const { plugin_id: pluginId } of agent.plugins ?? []) owners.set(pluginId, [...owners.get(pluginId) ?? [], agent]);
  }
  return owners;
});

function pluginExperts(plugin: HubPluginItem): KhaAgent[] {
  return expertsByPlugin.value.get(plugin.id) ?? [];
}

function launchExpert(plugin: HubPluginItem): string | undefined {
  const experts = pluginExperts(plugin);
  return experts.some((agent) => agent.id === chat.selectedAgentId.value) ? chat.selectedAgentId.value : experts[0]?.id;
}

function usePlugin(plugin: HubPluginItem): void {
  emit('usePluginPrompt', `请使用「${displayName(plugin)}」插件帮我查询并分析：`, launchExpert(plugin));
}
const categories = [
  { id: 'finance', label: '金融数据' },
  { id: 'productivity', label: '通用办公' },
  { id: 'learning', label: '学术与法律' },
  { id: 'all', label: '全部插件' },
] as const;
const category = ref<(typeof categories)[number]['id']>('finance');
const search = ref('');
const detailId = ref('');
const boundVersion = ref<string>();
const detail = computed(() => props.plugins.find((item) => item.id === detailId.value));
const detailOpen = computed({ get: () => Boolean(detailId.value), set: (open: boolean) => { if (!open) detailId.value = ''; } });
watch(catalogResource, (target) => {
  if (target?.kind !== 'plugins') return;
  category.value = 'all';
  search.value = '';
  boundVersion.value = target.version;
  detailId.value = target.id;
}, { immediate: true });
const failedIcons = ref(new Set<string>());
const visiblePlugins = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  return props.plugins.filter((plugin) => {
    const matchesCategory = category.value === 'all' || plugin.categories?.includes(category.value);
    const text = [plugin.name, plugin.display_name, plugin.description, ...(plugin.keywords ?? [])].join(' ').toLocaleLowerCase();
    return matchesCategory && (!query || text.includes(query));
  });
});

function displayName(plugin: HubPluginItem): string {
  return plugin.display_name?.trim() || plugin.name;
}
</script>

<template>
  <section class="plugins-hub" aria-label="插件中心" :aria-busy="loading">
    <header class="catalog-bar"><nav aria-label="专家、插件与技能"><button type="button" @click="setNavTab('experts')">专家</button><button type="button" :aria-current="navTab === 'plugins' ? 'page' : undefined" @click="setNavTab('plugins')">插件</button><button type="button" :aria-current="navTab === 'skills' ? 'page' : undefined" @click="setNavTab('skills')">技能</button></nav><IconButton size="sm" label="关闭目录" @click="setNavTab('chat')"><Icon name="close" /></IconButton></header>
    <div class="catalog-scroll"><div class="catalog-content">
    <header class="hub-heading">
      <div class="heading-copy">
        <div class="title-line"><h1>插件</h1><Badge>共 {{ plugins.length }} 个</Badge></div>
        <p>插件由云端专家按需调用，选择内置该插件的专家即可使用</p>
      </div>
      <div class="heading-actions">
        <Badge :variant="connected ? 'success' : 'neutral'" dot>{{ connected ? '云端已连接' : '云端未连接' }}</Badge>
        <Button variant="secondary" size="sm" icon="refresh" :loading="loading" :disabled="!configured" @click="emit('refresh')">刷新</Button>
      </div>
    </header>

    <div class="hub-toolbar">
      <nav class="category-tabs" aria-label="插件分类">
        <button v-for="item in categories" :key="item.id" type="button" :class="{ selected: category === item.id }" :aria-pressed="category === item.id" @click="category = item.id">{{ item.label }}</button>
      </nav>
      <div class="hub-search">
        <Icon name="search" size="sm" />
        <Input v-model="search" type="search" size="sm" aria-label="搜索插件" placeholder="搜索插件，如 Wind / iFinD / 天眼查 / Excel" />
      </div>
    </div>

    <div v-if="error" class="hub-error" role="alert"><Icon name="mcp" size="sm" /><span>{{ error }}</span></div>
    <div v-if="loading" class="hub-state" role="status"><Spinner size="lg" /><h2>正在加载插件</h2><p>正在获取 云端插件列表…</p></div>
    <div v-else-if="!configured" class="hub-state">
      <span class="state-icon"><Icon name="mcp" size="lg" /></span>
      <h2>连接你的专业数据源</h2><p>配置云端连接后，浏览金融数据库与通用办公插件。</p>
      <Button variant="secondary" icon="settings" @click="emit('openSettings')">配置云端连接</Button>
    </div>
    <div v-else-if="isKhaAuthFailureText(error)" class="hub-state"><h2>云端服务认证失败</h2><p>请检查 API Key 后重新加载。</p><Button variant="secondary" @click="emit('openSettings')">检查连接配置</Button></div>
    <div v-else-if="error" class="hub-state"><h2>插件列表加载失败</h2><p>请检查连接配置后重新刷新。</p><Button variant="secondary" @click="emit('refresh')">重新加载</Button></div>
    <template v-else-if="visiblePlugins.length">
      <p class="result-count" role="status">{{ visiblePlugins.length }} 个插件</p>
      <ul class="plugin-grid">
        <li v-for="plugin in visiblePlugins" :key="plugin.id" class="plugin-card">
          <div class="card-heading">
            <span class="plugin-icon" aria-hidden="true">
              <img v-if="plugin.icon_url && !failedIcons.has(plugin.icon_url)" :src="plugin.icon_url" alt="" loading="lazy" @error="failedIcons.add(plugin.icon_url)">
              <span v-else>{{ Array.from(displayName(plugin))[0]?.toLocaleUpperCase() }}</span>
            </span>
            <div class="plugin-info">
              <h2>{{ displayName(plugin) }}</h2>
              <div class="plugin-meta"><Badge size="sm" variant="soft">官方</Badge><span v-if="plugin.version" class="version">{{ plugin.version }}</span></div>
            </div>
          </div>
          <p class="description" :title="plugin.description">{{ plugin.description || '暂无插件介绍' }}</p>
          <footer class="card-footer"><Button variant="ghost" size="sm" :aria-label="`查看插件详情：${displayName(plugin)}`" @click="boundVersion = undefined; detailId = plugin.id">查看详情</Button>
            <span class="expert-label" :title="pluginExperts(plugin).map((agent) => agent.name).join(' / ')">{{ pluginExperts(plugin).length ? `${pluginExperts(plugin).length} 位专家内置` : '暂无专家内置' }}</span>
            <Button variant="ghost" size="sm" trailing-icon="chevron-right" :aria-label="`立即调用 ${displayName(plugin)}`" @click="usePlugin(plugin)">立即调用</Button>
          </footer>
        </li>
      </ul>
    </template>
    <div v-else class="hub-state" role="status">
      <span class="state-icon"><Icon name="search" size="lg" /></span>
      <h2>{{ search.trim() ? '未找到匹配的插件' : '当前分类暂无插件' }}</h2><p>试试其他关键词，或查看全部插件。</p>
      <Button variant="secondary" size="sm" @click="search = ''; category = 'all'">查看全部插件</Button>
    </div>
    </div></div>
    <CatalogResourceDetails v-model:open="detailOpen" kind="plugins" :resource="detail" :resource-id="detailId" :bound-version="boundVersion" :loading="loading" :error="error" :category-labels="categories.filter((item) => item.id !== 'all' && detail?.categories?.includes(item.id)).map((item) => item.label)" @refresh="emit('refresh')">
      <template v-if="detail" #actions>
        <p class="detail-experts">{{ pluginExperts(detail).length ? `内置专家：${pluginExperts(detail).map((agent) => agent.name).join('、')}` : '暂无专家内置此插件' }}</p>
        <Button @click="usePlugin(detail)">立即调用</Button>
      </template>
    </CatalogResourceDetails>
  </section>
</template>

<style scoped>
.plugins-hub { box-sizing: border-box; display: flex; flex-direction: column; gap: var(--space-5); height: 100%; min-height: 0; overflow: auto; padding: var(--space-6); background: var(--color-surface); color: var(--color-text); font-family: var(--font-ui); }
h1, h2, p { margin: 0; }
h1 { font-size: var(--text-xl); font-weight: 600; letter-spacing: -0.02em; }
.hub-heading, .title-line, .heading-actions { display: flex; align-items: center; gap: var(--space-3); }
.hub-heading { justify-content: space-between; flex-wrap: wrap; gap: var(--space-4); }
.heading-copy { min-width: 0; }
.heading-copy > p { margin-top: var(--space-2); color: var(--color-text-muted); font-size: var(--text-sm); line-height: 1.6; }
.heading-actions { flex-shrink: 0; }
.hub-toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--space-4); padding-bottom: var(--space-4); border-bottom: 1px solid var(--color-line); }
.category-tabs { display: flex; flex-wrap: wrap; gap: var(--space-1); }
.category-tabs button { padding: var(--space-2) var(--space-3); border: 1px solid transparent; border-radius: var(--radius-md); background: transparent; color: var(--color-text-muted); font: inherit; font-size: var(--text-sm); cursor: pointer; }
.category-tabs button:hover { background: var(--color-hover); color: var(--color-text); }
.category-tabs button.selected { background: var(--color-well); color: var(--color-text); font-weight: 600; border-color: var(--color-line); }
.category-tabs button:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
.hub-search { position: relative; flex: 0 1 350px; min-width: 0; }
.hub-search > .kw-icon { position: absolute; z-index: 1; left: var(--space-3); top: 50%; transform: translateY(-50%); color: var(--color-text-faint); pointer-events: none; }
.hub-search :deep(input) { box-sizing: border-box; padding-left: var(--space-8); background: var(--color-surface-raised); border-color: var(--color-line); }
.result-count { font-size: var(--text-xs); color: var(--color-text-faint); }
.plugin-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4); list-style: none; padding: 0; margin: 0; }
.plugin-card { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; padding: var(--space-5); border: 1px solid var(--color-line); border-radius: var(--radius-lg); background: var(--color-surface-raised); }
.card-heading { display: flex; align-items: center; gap: var(--space-3); }
.plugin-icon { display: grid; place-items: center; width: 40px; height: 40px; flex: none; overflow: hidden; border-radius: var(--radius-md); background: var(--color-well); color: var(--color-accent); border: 1px solid var(--color-line); font-size: var(--text-lg); font-weight: 600; }
.plugin-icon img { width: 100%; height: 100%; object-fit: contain; }
.plugin-info { flex: 1; min-width: 0; }
.plugin-info h2 { font-size: var(--text-base); line-height: 1.5; overflow-wrap: anywhere; }
.plugin-meta { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-top: var(--space-1); }
.version { color: var(--color-text-faint); font-size: var(--text-xs); overflow-wrap: anywhere; }
.description { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 3.2em; color: var(--color-text-muted); font-size: var(--text-sm); line-height: 1.6; overflow-wrap: anywhere; }
.card-footer { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); margin-top: auto; }
.expert-label { min-width: 0; overflow: hidden; color: var(--color-text-faint); font-size: var(--text-xs); text-overflow: ellipsis; white-space: nowrap; }
.detail-experts { flex: 1; min-width: 0; color: var(--color-text-muted); font-size: var(--text-xs); line-height: 1.6; overflow-wrap: anywhere; }
.hub-state { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: var(--space-4); min-height: 260px; padding: var(--space-6); text-align: center; }
.hub-state h2 { font-size: var(--text-lg); }
.hub-state p { color: var(--color-text-muted); font-size: var(--text-sm); line-height: 1.6; }
.state-icon { display: grid; place-items: center; width: 56px; height: 56px; border-radius: var(--radius-lg); background: var(--color-well); color: var(--color-text-muted); }
.hub-error { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-3); border-radius: var(--radius-md); background: var(--color-danger-soft); color: var(--color-danger); font-size: var(--text-sm); overflow-wrap: anywhere; }
@media (max-width: 720px) {
  .plugins-hub { padding: var(--space-4); }
  .plugin-grid { grid-template-columns: minmax(0, 1fr); }
  .hub-search { flex-basis: 100%; }
  .plugin-card { padding: var(--space-4); }
}
</style>

<style scoped src="./catalog-layout.css"></style>
