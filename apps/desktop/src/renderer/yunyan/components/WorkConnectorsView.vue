<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue';
import { useConfirmDialog } from '@moonshot-ai/app-client/composables';
import type { AppMcpAuthState, AppMcpServer, AppMcpServerInput } from '@moonshot-ai/app-core/api';
import { CONNECTOR_MARKETS, CONNECTOR_TEMPLATES, parseMcpServersJson, useConnectors, type ConnectorTemplate } from '../composables/useConnectors';
import { useMcpMarket } from '../composables/useMcpMarket';
import { MCP_MARKET_CATEGORIES, buildMcpMarketServerInput, mcpMarketServerName } from '../../../shared/mcp-market';
import { Markdown } from '@moonshot-ai/app-markdown';
import { Button, Checkbox, Dialog, Icon, IconButton, Input, SegmentedControl, Select, Spinner, Textarea } from '@moonshot-ai/app-ui';

const emit = defineEmits<{ openPlugins: [] }>();
const { confirm } = useConfirmDialog();
const { servers, authStatuses, authorizing, loading, error, refresh, add, addMany, remove: removeConnector, authorize, openMarket } = useConnectors();
const template = ref<ConnectorTemplate>();
const templateKey = ref('');
const templateBusy = ref(false);
const templateError = ref('');
const connectedNames = computed(() => new Set(servers.value.map((server) => server.name)));

function openTemplate(item: ConnectorTemplate): void {
  template.value = item;
  templateKey.value = '';
  templateError.value = '';
}

async function connectTemplate(): Promise<void> {
  const item = template.value;
  if (!item || templateBusy.value || connectedNames.value.has(item.name)) return;
  const key = templateKey.value.trim();
  if (item.auth.kind === 'key' && !key) {
    templateError.value = `请填写${item.auth.label}`;
    return;
  }
  templateBusy.value = true;
  templateError.value = '';
  try {
    await add(item.build(key));
    template.value = undefined;
    if (item.auth.kind === 'oauth') await authorize(item.name);
  } catch (reason) {
    templateError.value = reason instanceof Error ? reason.message : String(reason);
  } finally {
    templateBusy.value = false;
  }
}

function needsAuthorization(server: AppMcpServer): boolean {
  const status = authStatuses.value.get(server.name);
  return server.source === 'global' && (status === 'oauth-required' || status === 'oauth-expired');
}

async function authorizeServer(server: AppMcpServer): Promise<void> {
  actionError.value = '';
  try { await authorize(server.name); } catch (reason) {
    actionError.value = reason instanceof Error ? reason.message : String(reason);
  }
}
const actionError = ref('');
const search = ref('');
const view = ref<'installed' | 'discover'>('installed');
const market = useMcpMarket();
const discoverSource = ref<'recommended' | 'modelscope'>(market.available ? 'modelscope' : 'recommended');
const discoverSources = [{ value: 'modelscope', label: '魔搭 MCP 广场' }, { value: 'recommended', label: '推荐连接器' }];
const marketCategories = MCP_MARKET_CATEGORIES.map((item) => ({ value: item.value || 'all', label: item.label }));
const marketCategory = ref('finance');
const marketId = ref('');
const marketValues = ref<Record<string, string>>({});
const marketTrusted = ref(false);
const marketBusy = ref(false);
const marketError = ref('');
const marketDetail = computed(() => market.details[marketId.value]);
const marketItem = computed(() => marketDetail.value?.item);
const marketConnected = computed(() => {
  const name = marketItem.value ? mcpMarketServerName(marketItem.value.plan) : undefined;
  return name !== undefined && connectedNames.value.has(name);
});
let searchTimer: ReturnType<typeof setTimeout> | undefined;
onScopeDispose(() => clearTimeout(searchTimer));

function searchMarket(): Promise<void> {
  return market.search({ search: search.value, category: marketCategory.value === 'all' ? '' : marketCategory.value });
}

function selectDiscoverSource(value: string): void {
  discoverSource.value = value === 'modelscope' ? 'modelscope' : 'recommended';
  if (discoverSource.value === 'modelscope' && !market.loaded.value) void searchMarket();
}

function selectMarketCategory(value: string): void {
  marketCategory.value = value;
  void searchMarket();
}

watch(view, (value) => {
  if (value === 'discover' && discoverSource.value === 'modelscope' && !market.loaded.value && !market.loading.value) void searchMarket();
});

watch(search, () => {
  if (view.value !== 'discover' || discoverSource.value !== 'modelscope') return;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { void searchMarket(); }, 400);
});

function openMarketDetail(id: string): void {
  marketId.value = id;
  marketValues.value = {};
  marketTrusted.value = false;
  marketError.value = '';
  void market.openDetail(id);
}

function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}

function secretParam(name: string): boolean {
  return /key|token|secret|auth|password|pwd/i.test(name);
}

async function connectMarket(): Promise<void> {
  const item = marketItem.value;
  if (!item || marketBusy.value || marketConnected.value) return;
  if (item.plan.kind === 'local' && !marketTrusted.value) return;
  marketError.value = '';
  let input;
  try {
    input = buildMcpMarketServerInput(item.plan, marketValues.value);
  } catch (reason) {
    marketError.value = reason instanceof Error ? reason.message : String(reason);
    return;
  }
  if (connectedNames.value.has(input.name)) {
    marketError.value = `已存在名为“${input.name}”的连接器`;
    return;
  }
  marketBusy.value = true;
  try {
    await add(input);
    marketId.value = '';
  } catch (reason) {
    marketError.value = reason instanceof Error ? reason.message : String(reason);
  } finally {
    marketBusy.value = false;
  }
}

const visibleTemplates = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  return CONNECTOR_TEMPLATES.filter((item) => !query || `${item.title}\n${item.description}\n${item.vendor}`.toLocaleLowerCase().includes(query));
});
const category = ref<'all' | 'plugin' | 'global'>('all');
const categories = [
  { key: 'all', label: '全部' },
  { key: 'global', label: '自行添加' },
  { key: 'plugin', label: '来自插件' },
] as const;

const addOpen = ref(false);
const adding = ref(false);
const addError = ref('');
const form = ref({ name: '', transport: 'json' as 'json' | 'http' | 'stdio', json: '', url: '', headers: '', command: '', args: '', env: '', trusted: false });
const transport = computed({
  get: () => form.value.transport,
  set: (value: string) => { form.value.transport = value === 'stdio' ? 'stdio' : value === 'http' ? 'http' : 'json'; },
});
const transportOptions = [
  { value: 'json', label: '粘贴 JSON' },
  { value: 'http', label: '远程服务' },
  { value: 'stdio', label: '本机程序' },
];

const authLabels: Partial<Record<AppMcpAuthState, string>> = {
  'oauth-required': '需要授权',
  'oauth-expired': '授权已过期',
  'oauth-authorized': '已授权',
  unavailable: '不可用',
};

const visibleServers = computed(() => servers.value.filter((server) => {
  if (category.value === 'plugin' && server.source !== 'plugin') return false;
  if (category.value === 'global' && server.source !== 'global') return false;
  const query = search.value.trim().toLocaleLowerCase();
  return !query || `${server.name}\n${server.plugin?.name ?? ''}\n${target(server)}`.toLocaleLowerCase().includes(query);
}));

function target(server: AppMcpServer): string {
  if (server.config.transport === 'stdio') return [server.config.command, ...server.config.args].join(' ');
  try { return new URL(server.config.url).host; } catch { return server.config.url; }
}

function sourceLabel(server: AppMcpServer): string {
  if (server.source === 'plugin') return `来自插件 ${server.plugin?.name ?? ''}`.trim();
  if (server.source === 'global') return '自行添加';
  return '项目配置';
}

function statusLabel(server: AppMcpServer): string | undefined {
  if (!server.config.enabled) return '已停用';
  const auth = authStatuses.value.get(server.name);
  return auth === undefined ? undefined : authLabels[auth];
}

function openAdd(): void {
  form.value = { name: '', transport: 'json', json: '', url: '', headers: '', command: '', args: '', env: '', trusted: false };
  addError.value = '';
  addOpen.value = true;
}

function parsePairs(text: string, separator: ':' | '=', label: string): Record<string, string> {
  const pairs: Record<string, string> = {};
  for (const line of text.split('\n').map((item) => item.trim()).filter(Boolean)) {
    const index = line.indexOf(separator);
    if (index <= 0) throw new Error(`${label}格式应为“名称${separator}值”：${line}`);
    pairs[line.slice(0, index).trim()] = line.slice(index + 1).trim();
  }
  return pairs;
}

function buildInputs(): AppMcpServerInput[] {
  if (form.value.transport !== 'json') return [buildInput()];
  const inputs = parseMcpServersJson(form.value.json);
  const existing = new Set(servers.value.map((server) => server.name));
  const duplicate = inputs.find((input) => existing.has(input.name));
  if (duplicate) throw new Error(`已存在名为“${duplicate.name}”的连接器`);
  return inputs;
}

function buildInput(): AppMcpServerInput {
  const value = form.value;
  const name = value.name.trim();
  if (!name) throw new Error('请填写连接器名称');
  if (servers.value.some((server) => server.name === name)) throw new Error(`已存在名为“${name}”的连接器`);
  if (value.transport === 'http') {
    const url = value.url.trim();
    if (!/^https?:\/\//.test(url)) throw new Error('请填写以 http:// 或 https:// 开头的服务地址');
    return { name, transport: 'http', url, headers: parsePairs(value.headers, ':', '请求头') };
  }
  const command = value.command.trim();
  if (!command) throw new Error('请填写启动命令');
  return { name, transport: 'stdio', command, args: value.args.split('\n').map((item) => item.trim()).filter(Boolean), env: parsePairs(value.env, '=', '环境变量') };
}

async function submitAdd(): Promise<void> {
  if (adding.value || !form.value.trusted) return;
  addError.value = '';
  let inputs: AppMcpServerInput[];
  try { inputs = buildInputs(); } catch (reason) {
    addError.value = reason instanceof Error ? reason.message : String(reason);
    return;
  }
  adding.value = true;
  try {
    if (inputs.length === 1) await add(inputs[0]!);
    else await addMany(inputs);
    addOpen.value = false;
  } catch (reason) {
    addError.value = reason instanceof Error ? reason.message : String(reason);
  } finally {
    adding.value = false;
  }
}

async function remove(server: AppMcpServer): Promise<void> {
  if (!await confirm({ title: `删除连接器「${server.name}」？`, message: '删除后，云研将无法再通过它访问对应的服务。', confirmLabel: '删除', variant: 'danger' })) return;
  actionError.value = '';
  try {
    await removeConnector(server.name);
  } catch (reason) {
    actionError.value = reason instanceof Error ? reason.message : String(reason);
  }
}

onMounted(() => { void refresh(); });
defineExpose({ openAdd, openDiscover });

function openDiscover(): void {
  view.value = 'discover';
}
</script>

<template>
  <div class="work-connectors-body">
    <section class="work-connectors" aria-label="连接器">
      <header class="connectors-heading">
        <div><h1>连接器</h1><p>让云研连接外部数据和服务，对话中按需调用</p></div>
        <div class="connectors-tools">
          <label class="connectors-search"><Icon name="search" size="sm" /><input v-model="search" aria-label="搜索连接器" placeholder="搜索连接器" /></label>
          <IconButton label="重新加载连接器" :disabled="loading" @click="refresh"><Icon name="refresh" size="sm" /></IconButton>
        </div>
      </header>
      <nav class="connectors-views" aria-label="连接器视图">
        <button type="button" :aria-pressed="view === 'installed'" @click="view = 'installed'">已添加</button>
        <button type="button" :aria-pressed="view === 'discover'" @click="view = 'discover'">发现</button>
      </nav>
      <p v-if="actionError" class="connectors-error" role="alert">{{ actionError }}</p>
      <template v-if="view === 'installed'">
      <nav class="connectors-categories" aria-label="连接器来源">
        <button v-for="item in categories" :key="item.key" type="button" :aria-pressed="category === item.key" @click="category = item.key">{{ item.label }}</button>
      </nav>
      <p v-if="error" class="connectors-error" role="alert">{{ error }}</p>
      <div v-if="loading && !servers.length" class="connectors-empty" role="status"><Spinner size="sm" />正在加载连接器…</div>
      <ul v-else-if="visibleServers.length" class="connectors-list">
        <li v-for="server in visibleServers" :key="`${server.source}:${server.plugin?.id ?? ''}:${server.name}`" class="connector-card">
          <span class="connector-icon"><Icon :name="server.config.transport === 'stdio' ? 'terminal' : 'globe'" /></span>
          <span class="connector-info">
            <strong>{{ server.name }}</strong>
            <span class="connector-target" :title="target(server)">{{ server.config.transport === 'stdio' ? '本机程序' : '远程服务' }} · {{ target(server) }}</span>
            <span class="connector-badges">
              <span class="connector-badge">{{ sourceLabel(server) }}</span>
              <span v-if="statusLabel(server)" class="connector-badge" :class="{ warn: statusLabel(server) !== '已授权' }">{{ statusLabel(server) }}</span>
            </span>
          </span>
          <Button v-if="needsAuthorization(server)" size="sm" variant="secondary" :loading="authorizing.has(server.name)" @click="authorizeServer(server)">授权</Button>
          <Button v-if="server.source === 'plugin'" size="sm" variant="ghost" @click="emit('openPlugins')">在插件中管理</Button>
          <IconButton v-else-if="server.mutable" size="sm" :label="`删除连接器 ${server.name}`" @click="remove(server)"><Icon name="trash" size="sm" /></IconButton>
        </li>
      </ul>
      <div v-else-if="!error" class="connectors-empty">
        <span>{{ search.trim() ? '没有找到相关连接器' : '还没有连接器。去「发现」里连接常用服务，或手动添加一个。' }}</span>
        <Button v-if="!search.trim()" size="sm" variant="secondary" @click="view = 'discover'">去发现</Button>
      </div>
      </template>
      <div v-else class="discover">
        <div class="discover-toolbar">
          <template v-if="market.available">
            <span>来源</span>
            <Select class="discover-select" size="sm" :model-value="discoverSource" :options="discoverSources" aria-label="连接器来源" @update:model-value="selectDiscoverSource" />
            <Select v-if="discoverSource === 'modelscope'" class="discover-category" size="sm" :model-value="marketCategory" :options="marketCategories" aria-label="魔搭分类" @update:model-value="selectMarketCategory" />
          </template>
          <span v-else>推荐连接器</span>
          <Button class="discover-manual" size="xs" variant="ghost" @click="openAdd">手动添加</Button>
        </div>
        <template v-if="discoverSource === 'recommended'">
          <div v-if="visibleTemplates.length" class="discover-grid">
            <button v-for="item in visibleTemplates" :key="item.id" class="discover-card" type="button" @click="openTemplate(item)">
              <span class="connector-template-icon" :style="{ background: item.color }" aria-hidden="true">{{ item.glyph }}</span>
              <span class="discover-info"><strong>{{ item.title }}</strong><span>{{ item.description }}</span></span>
              <span v-if="connectedNames.has(item.name)" class="connector-badge">已添加</span>
              <Icon v-else name="chevron-right" size="sm" />
            </button>
          </div>
          <p v-else class="connectors-empty">没有找到相关连接器</p>
          <p class="connectors-markets">
            <span>更多连接器：</span>
            <button v-for="link in CONNECTOR_MARKETS" :key="link.url" type="button" @click="openMarket(link.url)">{{ link.label }}<Icon name="external-link" size="sm" /></button>
          </p>
        </template>
        <template v-else>
          <div v-if="market.error.value && !market.items.value.length" class="connectors-empty" role="alert"><span>{{ market.error.value }}</span><Button size="sm" variant="secondary" @click="searchMarket">重试</Button></div>
          <div v-else-if="market.loading.value && !market.items.value.length" class="connectors-empty" role="status"><Spinner size="sm" />正在读取魔搭 MCP 广场…</div>
          <div v-else-if="market.items.value.length" class="discover-grid">
            <button v-for="item in market.items.value" :key="item.id" class="discover-card" type="button" @click="openMarketDetail(item.id)">
              <img v-if="item.logoUrl" class="market-logo" :src="item.logoUrl" alt="" referrerpolicy="no-referrer" />
              <span v-else class="connector-template-icon market-glyph" aria-hidden="true">{{ item.name.slice(0, 1) }}</span>
              <span class="discover-info"><strong>{{ item.name }}</strong><span>{{ item.description || item.publisher }}</span></span>
              <Icon name="chevron-right" size="sm" />
            </button>
          </div>
          <p v-else-if="market.loaded.value" class="connectors-empty">没有找到相关 MCP</p>
          <p v-if="market.error.value && market.items.value.length" class="connectors-error" role="alert">{{ market.error.value }}</p>
          <div v-if="market.hasMore.value && market.items.value.length" class="market-more">
            <Button size="sm" variant="ghost" :loading="market.loading.value" @click="market.loadMore">加载更多</Button>
          </div>
          <p v-if="market.loaded.value" class="connectors-markets"><span>共 {{ market.total.value }} 个，数据来自魔搭社区，连接前请确认服务来源可信</span></p>
        </template>
      </div>
    </section>

    <Dialog v-if="marketId" :open="true" :title="marketItem?.name ?? market.items.value.find((item) => item.id === marketId)?.name ?? marketId" size="lg" initial-focus="input" :close-on-overlay="!marketBusy" :close-on-esc="!marketBusy" @close="marketId = ''">
      <form id="connector-market-form" class="connector-form" @submit.prevent="connectMarket">
        <p class="market-meta">{{ marketItem?.publisher ?? marketId }}<button type="button" class="connector-help" @click="openMarket(`https://modelscope.cn/mcp/servers/${marketId}`)">在魔搭查看<Icon name="external-link" size="sm" /></button></p>
        <div v-if="marketDetail?.loading" class="connectors-empty" role="status"><Spinner size="sm" />正在读取连接配置…</div>
        <div v-else-if="marketDetail?.error" class="connectors-error" role="alert">{{ marketDetail.error }} <Button size="xs" variant="ghost" @click="market.openDetail(marketId, true)">重试</Button></div>
        <template v-else-if="marketItem">
          <p v-if="marketItem.plan.kind === 'unsupported'" class="connectors-error" role="alert">暂不能直接添加：{{ marketItem.plan.reason }}。可以按说明整理好配置后，用「手动添加」粘贴 JSON。</p>
          <p v-else-if="marketItem.plan.kind === 'remote'" class="connector-hint">远程服务 · {{ hostOf(marketItem.plan.url) }}</p>
          <div v-else class="connector-warning" role="note"><Icon name="alert-triangle" size="sm" /><span>需要本机安装 {{ marketItem.plan.runtime }}。连接后云研会在你的电脑上运行：{{ [marketItem.plan.command, ...marketItem.plan.args].join(' ') }}</span></div>
          <template v-if="marketItem.plan.kind !== 'unsupported'">
            <label v-for="param in marketItem.plan.params" :key="param.name">
              <span>{{ param.name }}<em v-if="param.required" class="market-required">必填</em></span>
              <Input v-model="marketValues[param.name]" :type="secretParam(param.name) ? 'password' : 'text'" :disabled="marketBusy" :placeholder="param.description || undefined" />
            </label>
            <Checkbox v-if="marketItem.plan.kind === 'local'" v-model="marketTrusted" :disabled="marketBusy">我确认这个程序来源可信</Checkbox>
          </template>
          <Markdown v-if="marketItem.readme" class="market-readme" :text="marketItem.readme" :state-key="`mcp-market-${marketId}`" />
        </template>
        <p v-if="marketError" class="connectors-error" role="alert">{{ marketError }}</p>
      </form>
      <template #foot>
        <Button variant="secondary" :disabled="marketBusy" @click="marketId = ''">关闭</Button>
        <Button type="submit" form="connector-market-form" :loading="marketBusy" :disabled="!marketItem || marketItem.plan.kind === 'unsupported' || marketConnected || (marketItem.plan.kind === 'local' && !marketTrusted)">{{ marketConnected ? '已添加' : '连接' }}</Button>
      </template>
    </Dialog>

    <Dialog v-if="template" :open="true" :title="`连接${template.title}`" size="sm" initial-focus="input" :close-on-overlay="!templateBusy" :close-on-esc="!templateBusy" @close="template = undefined">
      <form id="connector-template-form" class="connector-form" @submit.prevent="connectTemplate">
        <p class="connector-template-desc">{{ template.description }}。由{{ template.vendor }}提供，对话中需要时，相关内容会发送给该服务。</p>
        <p class="connector-hint">{{ template.auth.kind === 'oauth' ? '连接方式：网页登录授权' : `连接方式：填写${template.auth.label}` }}</p>
        <template v-if="template.auth.kind === 'key'">
          <label>{{ template.auth.label }}<Input v-model="templateKey" type="password" :disabled="templateBusy" :placeholder="template.auth.placeholder" /></label>
          <button type="button" class="connector-help" @click="openMarket(template.auth.helpUrl)">还没有 Key？去{{ template.vendor }}获取<Icon name="external-link" size="sm" /></button>
        </template>
        <p v-else class="connector-hint">点击“连接”后会打开浏览器，在{{ template.vendor }}登录并同意授权即可，不需要填写密钥。</p>
        <p v-if="templateError" class="connectors-error" role="alert">{{ templateError }}</p>
      </form>
      <template #foot>
        <Button variant="secondary" :disabled="templateBusy" @click="template = undefined">取消</Button>
        <Button type="submit" form="connector-template-form" :loading="templateBusy" :disabled="connectedNames.has(template.name)">{{ connectedNames.has(template.name) ? '已添加' : '连接' }}</Button>
      </template>
    </Dialog>

    <Dialog v-if="addOpen" :open="true" title="添加连接器" size="md" initial-focus="input" :close-on-overlay="!adding" :close-on-esc="!adding" @close="addOpen = false">
      <form id="connector-add-form" class="connector-form" @submit.prevent="submitAdd">
        <SegmentedControl v-model="transport" :options="transportOptions" aria-label="连接方式" />
        <template v-if="form.transport === 'json'">
          <label>连接器配置<Textarea v-model="form.json" :disabled="adding" :rows="8" class="connector-json" placeholder='{"mcpServers": {"名称": {"url": "https://…"}}}' /></label>
          <p class="connector-hint">粘贴连接器市场或服务文档里提供的 JSON（mcpServers 格式），可以一次添加多个。</p>
        </template>
        <label v-else>名称<Input v-model="form.name" :disabled="adding" placeholder="例如：公司研究数据库" /></label>
        <template v-if="form.transport === 'http'">
          <label>服务地址<Input v-model="form.url" :disabled="adding" placeholder="https://example.com/mcp" /></label>
          <label>请求头（可选）<Textarea v-model="form.headers" :disabled="adding" :rows="2" placeholder="每行一个，例如 Authorization: Bearer xxx" /></label>
        </template>
        <template v-else-if="form.transport === 'stdio'">
          <label>启动命令<Input v-model="form.command" :disabled="adding" placeholder="例如：uvx 或 npx" /></label>
          <label>参数（可选）<Textarea v-model="form.args" :disabled="adding" :rows="2" placeholder="每行一个参数" /></label>
          <label>环境变量（可选）<Textarea v-model="form.env" :disabled="adding" :rows="2" placeholder="每行一个，例如 API_KEY=xxx" /></label>
          <p class="connector-hint">本机程序需要电脑上已安装对应的运行环境（如 Python 的 uv、Node.js）。</p>
        </template>
        <div class="connector-warning" role="note"><Icon name="alert-triangle" size="sm" /><span>连接器会把对话中需要的数据发送给对应服务，本机程序还会在电脑上运行代码。请只添加来自可信来源的连接器。</span></div>
        <Checkbox v-model="form.trusted" :disabled="adding">我确认连接器来源可信</Checkbox>
        <p v-if="addError" class="connectors-error" role="alert">{{ addError }}</p>
      </form>
      <template #foot>
        <Button variant="secondary" :disabled="adding" @click="addOpen = false">取消</Button>
        <Button type="submit" form="connector-add-form" :loading="adding" :disabled="!form.trusted">添加</Button>
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
.work-connectors-body { flex: 1; min-height: 0; overflow: auto; padding: 56px 32px 32px; }
.work-connectors { max-width: 800px; margin: 0 auto; }
.connectors-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 24px; }
h1 { margin: 0; font-size: 20px; font-weight: 500; line-height: 28px; }
.connectors-heading p { margin: 8px 0 0; color: var(--color-text-faint); font-size: 14px; line-height: 20px; }
.connectors-tools { display: flex; align-items: center; gap: 8px; padding-top: 8px; }
.connectors-search { display: flex; align-items: center; gap: 8px; box-sizing: border-box; width: 32px; height: 32px; padding: 8px; overflow: hidden; border-radius: 12px; background: var(--color-well); transition: width .15s ease; }
.connectors-search:focus-within, .connectors-search:has(input:not(:placeholder-shown)) { width: 200px; }
.connectors-search > :first-child { flex: none; }
.connectors-search input { width: 100%; min-width: 0; padding: 0; border: 0; outline: none; background: transparent; color: var(--color-text); font: inherit; font-size: 14px; }
.connectors-tools :deep(.ui-button) { border-radius: 999px; }
.connectors-categories { display: flex; gap: 8px; margin-bottom: 24px; overflow-x: auto; }
.connectors-categories button { flex: none; height: 36px; padding: 0 12px; border: 0; border-radius: 999px; background: transparent; color: var(--color-text-muted); font: inherit; font-size: 14px; cursor: pointer; }
.connectors-categories button[aria-pressed="true"] { background: var(--color-well); color: var(--color-text); }
.connectors-list { display: flex; flex-direction: column; gap: 12px; margin: 0; padding: 0; list-style: none; }
.connector-card { display: flex; align-items: center; gap: 12px; min-width: 0; padding: 16px; border: .5px solid var(--color-line); border-radius: 16px; }
.connector-icon { display: grid; flex: none; place-items: center; width: 44px; height: 44px; border-radius: 12px; background: var(--color-well); color: var(--color-text-muted); }
.connector-info { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; }
.connector-info strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 16px; font-weight: 500; line-height: 24px; }
.connector-target { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-faint); font-size: 13px; line-height: 20px; }
.connector-badges { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.connector-badge { padding: 1px 8px; border-radius: 999px; background: var(--color-well); color: var(--color-text-muted); font-size: 12px; line-height: 18px; }
.connector-badge.warn { background: color-mix(in srgb, var(--color-warning, #a9610a) 12%, transparent); color: var(--color-warning, #a9610a); }
.connectors-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; margin: 0; padding: 64px 16px; color: var(--color-text-muted); font-size: 14px; text-align: center; }
.connectors-error { margin: 0 0 12px; color: var(--color-danger); font-size: 14px; overflow-wrap: anywhere; }
.connector-template-icon { display: grid; flex: none; place-items: center; width: 44px; height: 44px; border-radius: 12px; color: #fff; font-size: 17px; font-weight: 600; }
.connector-template-desc { margin: 0; color: var(--color-text-muted); font-size: 13px; line-height: 20px; }
.connector-help { display: inline-flex; align-items: center; gap: 4px; align-self: flex-start; padding: 0; border: 0; background: transparent; color: var(--color-accent); font: inherit; font-size: 12px; cursor: pointer; }
.connectors-markets { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; margin: 20px 0 0; color: var(--color-text-faint); font-size: 12px; }
.connectors-markets button { display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; background: transparent; color: var(--color-text-faint); font: inherit; cursor: pointer; }
.connector-form :deep(.connector-json textarea) { font-family: var(--font-mono, monospace); font-size: 12px; }
.connector-form { display: flex; flex-direction: column; gap: 14px; }
.connector-form label { display: flex; flex-direction: column; gap: 6px; color: var(--color-text-muted); font-size: 13px; }
.connector-hint { margin: -4px 0 0; color: var(--color-text-faint); font-size: 12px; }
.connector-warning { display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px; border-radius: 8px; background: color-mix(in srgb, var(--color-warning, #a9610a) 10%, transparent); color: var(--color-text); font-size: 12px; line-height: 18px; }
.connector-warning :deep(svg) { flex: none; margin-top: 1px; color: var(--color-warning, #a9610a); }
.connectors-views { display: inline-flex; gap: 2px; margin-bottom: 20px; padding: 2px; border-radius: 10px; background: var(--color-well); }
.connectors-views button { height: 30px; padding: 0 14px; border: 0; border-radius: 8px; background: transparent; color: var(--color-text-muted); font: inherit; font-size: 13px; cursor: pointer; }
.connectors-views button[aria-pressed="true"] { background: var(--color-surface-raised, var(--color-surface)); color: var(--color-text); box-shadow: 0 1px 2px rgb(0 0 0 / 8%); }
.discover-toolbar { display: flex; align-items: center; gap: 8px; margin-bottom: 16px; color: var(--color-text-faint); font-size: 13px; }
.discover-manual { margin-left: auto; color: var(--color-text-faint); }
.discover-select { width: 160px; }
.discover-category { width: 132px; }
.market-logo { flex: none; width: 44px; height: 44px; border-radius: 12px; object-fit: cover; background: var(--color-well); }
.market-glyph { background: var(--color-well); color: var(--color-text-muted); }
.market-more { display: flex; justify-content: center; margin-top: 16px; }
.market-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; margin: 0; color: var(--color-text-faint); font-size: 13px; }
.market-required { margin-left: 6px; color: var(--color-danger); font-size: 12px; font-style: normal; }
.market-readme { max-height: 40vh; overflow: auto; padding: 12px 16px; border: .5px solid var(--color-line); border-radius: 12px; font-size: 14px; }
.discover-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.discover-card { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 78px; padding: 16px; border: .5px solid var(--color-line); border-radius: 16px; color: var(--color-text); background: transparent; font: inherit; text-align: left; cursor: pointer; }
.discover-card:hover { background: var(--color-hover); }
.discover-info { display: flex; flex: 1; flex-direction: column; min-width: 0; }
.discover-info strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 16px; font-weight: 500; line-height: 24px; }
.discover-info > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-faint); font-size: 14px; line-height: 20px; }
@container (max-width: 720px) { .work-connectors-body { padding: 32px 16px; } .connectors-heading { flex-wrap: wrap; } .discover-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
