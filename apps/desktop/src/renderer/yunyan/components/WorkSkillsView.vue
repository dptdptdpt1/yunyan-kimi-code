<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue';
import { useKimiWebClient } from '@moonshot-ai/app-client/client';
import { useConfirmDialog, usePlugins } from '@moonshot-ai/app-client/composables';
import { modelsStore } from '@moonshot-ai/app-client/stores';
import type { AppSkill } from '@moonshot-ai/app-core/api';
import { skillIdentity, skillSourceKind } from '@moonshot-ai/app-core/lib';
import { Markdown } from '@moonshot-ai/app-markdown';
import { Button, Dialog, Icon, IconButton, Input, Spinner } from '@moonshot-ai/app-ui';
import { SKILL_MARKET_URL, SKILL_SOURCES, useSkillInstaller, type FoundSkill } from '../composables/useSkillInstaller';

defineEmits<{ openFile: [path: string] }>();
const client = useKimiWebClient();
const models = modelsStore();
const search = ref('');
const category = ref('all');
const selected = ref<AppSkill>();
const loading = ref(false);
const error = ref('');
let request: AbortController | undefined;
const scope = computed(() => client.activeSessionId.value
  ? { kind: 'session' as const, id: client.activeSessionId.value }
  : client.activeWorkspaceId.value ? { kind: 'workspace' as const, id: client.activeWorkspaceId.value } : undefined);
const sources = [
  { key: 'all', label: '全部' },
  { key: 'project', label: '项目' },
  { key: 'plugin', label: '插件' },
  { key: 'global', label: '全局' },
  { key: 'builtin', label: '内置' },
];
const { installedRows } = usePlugins();
function pluginName(skill: AppSkill): string | undefined {
  const id = /[\\/]plugins[\\/]managed[\\/]([^\\/]+)[\\/]/.exec(skill.path)?.[1];
  if (id === undefined) return undefined;
  return installedRows.value.find((row) => (row.installedPlugin?.id ?? row.id) === id)?.displayName ?? id;
}
function sourceLabel(skill: AppSkill): string {
  const kind = skillSourceKind(skill.source);
  const plugin = kind === 'plugin' ? pluginName(skill) : undefined;
  if (plugin !== undefined) return `来自插件 ${plugin}`;
  return sources.find((source) => source.key === kind)?.label ?? skill.source;
}
const visibleSkills = computed(() => client.skills.value.filter((skill) => {
  if (category.value !== 'all' && skillSourceKind(skill.source) !== category.value) return false;
  const query = search.value.trim().toLocaleLowerCase();
  return !query || `${skill.name}\n${skill.description}`.toLocaleLowerCase().includes(query);
}));
async function refresh(): Promise<void> {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  error.value = '';
  const current = scope.value;
  if (!current) {
    loading.value = false;
    return;
  }
  loading.value = true;
  const loaded = await (current.kind === 'session'
    ? models.loadSkillsForSession(current.id, { signal: controller.signal })
    : models.loadSkillsForWorkspace(current.id, { signal: controller.signal }));
  if (controller.signal.aborted) return;
  loading.value = false;
  if (!loaded) error.value = '技能列表加载失败，请重新加载。';
}
watch(scope, () => {
  selected.value = undefined;
  void refresh();
}, { immediate: true });
onScopeDispose(() => request?.abort());

const installer = useSkillInstaller();
const { confirm } = useConfirmDialog();
const view = ref<'installed' | 'discover'>('installed');
const notice = ref('');
const removeError = ref('');
const activeSource = ref<string>(SKILL_SOURCES[0].repo);
const newSource = ref('');
const addingSource = ref(false);
const sourceError = ref('');
const preview = ref<FoundSkill>();
const installError = ref('');
const SCRIPT_FILE = /\.(py|sh|bash|zsh|js|mjs|cjs|ts|rb|pl|ps1|bat|cmd)$/i;
onMounted(() => { void installer.loadRoot(); });
defineExpose({ openDiscover });

const activeCatalog = computed(() => installer.catalogs[activeSource.value]);
const activeLabel = computed(() => installer.sources.value.find((source) => source.key === activeSource.value)?.label ?? activeSource.value);
const discoveredSkills = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  return (activeCatalog.value?.inspection?.skills ?? []).filter((skill) => !query || `${skill.name}\n${skill.description}`.toLocaleLowerCase().includes(query));
});
const previewScripts = computed(() => preview.value?.files.filter((file) => SCRIPT_FILE.test(file)) ?? []);
const previewBody = computed(() => stripFrontmatter(preview.value?.content ?? ''));
const selectedDoc = ref<{ loading: boolean; body: string; error: string }>({ loading: false, body: '', error: '' });
let docRequest = 0;

function stripFrontmatter(markdown: string): string {
  return markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
}

watch(selected, async (skill) => {
  const request = ++docRequest;
  selectedDoc.value = { loading: false, body: '', error: '' };
  if (!skill || skill.path.startsWith('builtin://') || !installer.available) return;
  selectedDoc.value = { loading: true, body: '', error: '' };
  try {
    const content = await installer.readDocument(skill.path);
    if (request === docRequest) selectedDoc.value = { loading: false, body: stripFrontmatter(content), error: '' };
  } catch (reason) {
    if (request === docRequest) selectedDoc.value = { loading: false, body: '', error: `无法读取技能说明：${reason instanceof Error ? reason.message : String(reason)}` };
  }
});

function openDiscover(): void {
  view.value = 'discover';
  void selectSource(activeSource.value);
}

async function selectSource(key: string, force = false): Promise<void> {
  activeSource.value = key;
  sourceError.value = '';
  await installer.browse(key, force);
}

async function addSource(): Promise<void> {
  if (!newSource.value.trim() || addingSource.value) return;
  addingSource.value = true;
  sourceError.value = '';
  try {
    const key = await installer.addSource(newSource.value);
    newSource.value = '';
    await selectSource(key);
  } catch (reason) {
    sourceError.value = reason instanceof Error ? reason.message : String(reason);
  } finally {
    addingSource.value = false;
  }
}

async function removeSource(key: string): Promise<void> {
  if (!await confirm({ title: `移除技能源「${key}」？`, message: '只是从列表中移除，已经添加的技能不受影响。', confirmLabel: '移除' })) return;
  installer.removeSource(key);
  if (activeSource.value === key) await selectSource(SKILL_SOURCES[0].repo);
}

function openPreview(skill: FoundSkill): void {
  installError.value = '';
  preview.value = skill;
}

function sourceUrl(skill: FoundSkill): string {
  const repo = activeCatalog.value?.inspection?.repo ?? activeSource.value;
  return skill.dir === '.' ? `https://github.com/${repo}` : `https://github.com/${repo}/tree/HEAD/${skill.dir.split(/[\\/]/).map(encodeURIComponent).join('/')}`;
}

async function addPreviewed(): Promise<void> {
  const skill = preview.value;
  if (!skill || skill.installed || installer.installing.value) return;
  const key = activeSource.value;
  if (!installer.isTrusted(key)) {
    const accepted = await confirm({
      title: `信任来自「${activeLabel.value}」的技能？`,
      message: '技能会影响云研的工作方式，部分技能还附带脚本，云研可能会在你的电脑上运行它们。请只添加来自可信来源的技能，确认后这个来源以后不再询问。',
      confirmLabel: '信任并添加',
    });
    if (!accepted) return;
    installer.trust(key);
  }
  installError.value = '';
  try {
    const name = await installer.installSkill(key, skill.dir);
    notice.value = `已添加技能：${name}`;
    await refresh();
  } catch (reason) {
    installError.value = `添加失败：${reason instanceof Error ? reason.message : String(reason)}`;
  }
}

function skillDir(skill: AppSkill): string {
  return skill.path.replace(/[\\/]SKILL\.md$/, '');
}

function isUserInstalled(skill: AppSkill): boolean {
  const root = installer.skillsRoot.value;
  return root !== '' && skillDir(skill).startsWith(root) && /^[\\/][^\\/]+$/.test(skillDir(skill).slice(root.length));
}

async function removeSkill(skill: AppSkill): Promise<void> {
  if (!await confirm({ title: `删除技能「${skill.name}」？`, message: '删除后云研将不再使用这个技能，可以随时从 GitHub 重新添加。', confirmLabel: '删除', variant: 'danger' })) return;
  removeError.value = '';
  try {
    await installer.remove(skillDir(skill));
    selected.value = undefined;
    notice.value = `已删除技能 ${skill.name}`;
    await refresh();
  } catch (reason) {
    removeError.value = `删除失败：${reason instanceof Error ? reason.message : String(reason)}`;
  }
}
</script>

<template>
  <div class="work-skills-body">
    <section class="work-skills" aria-label="本地技能">
      <header class="skills-heading">
        <div><h1>技能</h1><p>让云研掌握专业技能，对话中输入 / 即可调用</p></div>
        <div class="skills-tools">
          <label class="skills-search"><Icon name="search" size="sm" /><input v-model="search" aria-label="搜索技能" placeholder="搜索技能" /></label>
          <IconButton v-if="view === 'installed'" label="重新加载技能" :disabled="loading || !scope" @click="refresh"><Icon name="refresh" size="sm" /></IconButton>
          <IconButton v-else label="刷新技能源" :disabled="activeCatalog?.loading" @click="selectSource(activeSource, true)"><Icon name="refresh" size="sm" /></IconButton>
        </div>
      </header>
      <nav v-if="installer.available" class="skills-views" aria-label="技能视图">
        <button type="button" :aria-pressed="view === 'installed'" @click="view = 'installed'">已添加</button>
        <button type="button" :aria-pressed="view === 'discover'" @click="openDiscover">发现</button>
      </nav>
      <p v-if="installer.rootError.value" class="skills-error" role="alert">{{ installer.rootError.value }}</p>
      <p v-if="notice" class="skills-notice" role="status">{{ notice }}</p>
      <template v-if="view === 'installed'">
      <nav class="skills-categories" aria-label="技能来源">
        <button v-for="source in sources" :key="source.key" type="button" :aria-pressed="category === source.key" @click="category = source.key">{{ source.label }}</button>
      </nav>
      <p v-if="error" class="skills-error" role="alert">{{ error }}</p>
      <div v-if="loading" class="skills-empty" role="status"><Spinner size="sm" />正在加载技能…</div>
      <p v-else-if="!scope" class="skills-empty">选择项目或会话，查看可用技能</p>
      <div v-else-if="visibleSkills.length" class="skills-grid">
        <button v-for="skill in visibleSkills" :key="skillIdentity(skill)" class="skill-card" type="button" @click="selected = skill">
          <span class="skill-icon"><Icon name="file-text" /></span>
          <span class="skill-info"><strong>{{ skill.name }}</strong><span>{{ skill.description || sourceLabel(skill) }}</span></span>
          <Icon name="chevron-right" size="sm" />
        </button>
      </div>
      <p v-else-if="!error" class="skills-empty">{{ search.trim() ? '没有找到相关技能' : '暂无可用技能' }}</p>
      <Dialog v-if="selected" :open="true" :title="selected.name" size="lg" @close="selected = undefined">
        <div class="skill-preview">
          <p v-if="selected.description" class="skill-preview-desc">{{ selected.description }}</p>
          <p class="skill-preview-meta">{{ sourceLabel(selected) }}<template v-if="!selected.path.startsWith('builtin://')"> · {{ selected.path }}</template></p>
          <p v-if="selected.path.startsWith('builtin://')" class="skill-preview-meta">内置技能随应用提供，无法作为本地文件打开。</p>
          <div v-else-if="selectedDoc.loading" class="skills-empty" role="status"><Spinner size="sm" />正在读取技能说明…</div>
          <p v-else-if="selectedDoc.error" class="skills-error" role="alert">{{ selectedDoc.error }}</p>
          <Markdown v-else-if="selectedDoc.body" class="skill-preview-body" :text="selectedDoc.body" :state-key="`skill-installed-${selected.path}`" />
        </div>
        <p v-if="removeError" class="skills-error" role="alert">{{ removeError }}</p>
        <template #foot><Button v-if="isUserInstalled(selected)" variant="ghost" class="skill-remove" @click="removeSkill(selected)">删除技能</Button><Button variant="secondary" @click="selected = undefined">关闭</Button><Button v-if="!selected.path.startsWith('builtin://')" @click="$emit('openFile', selected.path)">查看源文件</Button></template>
      </Dialog>
      </template>
      <div v-else class="discover">
        <aside class="discover-sources" aria-label="技能源">
          <div v-for="source in installer.sources.value" :key="source.key" class="discover-source-row">
            <button type="button" class="discover-source" :aria-pressed="activeSource === source.key" :title="source.key" @click="selectSource(source.key)">
              {{ source.label }}
            </button>
            <IconButton v-if="!source.builtin" size="xs" class="discover-source-remove" :label="`移除技能源 ${source.key}`" @click="removeSource(source.key)"><Icon name="close" size="sm" /></IconButton>
          </div>
          <form class="discover-add" @submit.prevent="addSource">
            <Input v-model="newSource" size="sm" :disabled="addingSource" placeholder="owner/repo 或 GitHub 链接" aria-label="添加技能源" />
            <Button type="submit" size="xs" variant="ghost" :loading="addingSource" :disabled="!newSource.trim()">添加技能源</Button>
          </form>
          <p v-if="sourceError" class="skills-error" role="alert">{{ sourceError }}</p>
          <p v-if="installer.storageError.value" class="skills-error" role="alert">{{ installer.storageError.value }}</p>
          <button type="button" class="discover-market" @click="installer.openExternal(SKILL_MARKET_URL)">在 skills.sh 找更多技能源<Icon name="external-link" size="sm" /></button>
        </aside>
        <div class="discover-main" :aria-busy="activeCatalog?.loading">
          <div class="discover-heading"><h2>{{ activeLabel }}</h2><span v-if="activeCatalog?.inspection" class="discover-via">{{ activeCatalog.inspection.via === 'jsdelivr' ? '通过国内镜像 jsDelivr 获取' : '从 GitHub 获取' }}</span></div>
          <div v-if="!activeCatalog || activeCatalog.loading" class="skills-empty" role="status"><Spinner size="sm" />正在读取技能列表…</div>
          <div v-else-if="activeCatalog.error" class="skills-empty discover-error" role="alert"><span>{{ activeCatalog.error }}</span><Button size="sm" variant="secondary" @click="selectSource(activeSource, true)">重试</Button></div>
          <div v-else-if="discoveredSkills.length" class="skills-grid">
            <button v-for="skill in discoveredSkills" :key="skill.dir" class="skill-card" type="button" @click="openPreview(skill)">
              <span class="skill-icon"><Icon name="skill" /></span>
              <span class="skill-info"><strong>{{ skill.name }}</strong><span>{{ skill.description || skill.dir }}</span></span>
              <span v-if="skill.installed" class="skill-installed">已添加</span>
              <Icon v-else name="chevron-right" size="sm" />
            </button>
          </div>
          <p v-else class="skills-empty">没有找到相关技能</p>
          <p class="skill-add-hint">优先通过国内镜像 jsDelivr 下载并逐个校验文件，失败时改从 GitHub 下载。</p>
        </div>
      </div>
      <Dialog v-if="preview" :open="true" :title="preview.name" size="lg" @close="preview = undefined">
        <div class="skill-preview">
          <p v-if="preview.description" class="skill-preview-desc">{{ preview.description }}</p>
          <div v-if="previewScripts.length" class="skill-add-warning" role="note"><Icon name="alert-triangle" size="sm" /><span>这个技能附带 {{ previewScripts.length }} 个脚本（{{ previewScripts.slice(0, 3).join('、') }}{{ previewScripts.length > 3 ? ' 等' : '' }}），云研可能会在你的电脑上运行它们。</span></div>
          <Markdown class="skill-preview-body" :text="previewBody" :state-key="`skill-preview-${preview.dir}`" />
          <details class="skill-preview-files"><summary>包含 {{ preview.files.length }} 个文件</summary><ul><li v-for="file in preview.files" :key="file">{{ file }}</li></ul></details>
          <p v-if="installError" class="skills-error" role="alert">{{ installError }}</p>
        </div>
        <template #foot>
          <Button variant="ghost" class="skill-preview-source" @click="installer.openExternal(sourceUrl(preview))">在 GitHub 查看<Icon name="external-link" size="sm" /></Button>
          <Button variant="secondary" @click="preview = undefined">关闭</Button>
          <Button variant="primary" :loading="installer.installing.value === preview.dir" :disabled="preview.installed || Boolean(installer.installing.value)" @click="addPreviewed">{{ preview.installed ? '已添加' : '添加' }}</Button>
        </template>
      </Dialog>
    </section>
  </div>
</template>

<style scoped>
.work-skills-body { flex: 1; min-height: 0; overflow: auto; padding: 56px 32px 32px; }
.work-skills { max-width: 800px; margin: 0 auto; }
.skills-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 24px; }
h1 { margin: 0; font-size: 20px; font-weight: 500; line-height: 28px; }
.skills-heading p { margin: 8px 0 0; color: var(--color-text-faint); font-size: 14px; line-height: 20px; }
.skills-tools { display: flex; align-items: center; gap: 8px; padding-top: 8px; }
.skills-search { display: flex; align-items: center; gap: 8px; box-sizing: border-box; width: 32px; height: 32px; padding: 8px; overflow: hidden; border-radius: 12px; background: var(--color-well); transition: width .15s ease; }
.skills-search:focus-within, .skills-search:has(input:not(:placeholder-shown)) { width: 200px; }
.skills-search > :first-child { flex: none; }
.skills-search input { width: 100%; min-width: 0; padding: 0; border: 0; outline: none; background: transparent; color: var(--color-text); font: inherit; font-size: 14px; }
.skills-categories { display: flex; gap: 8px; margin-bottom: 24px; overflow-x: auto; }
.skills-categories button { flex: none; height: 36px; padding: 0 12px; border: 0; border-radius: 999px; background: transparent; color: var(--color-text-muted); font: inherit; font-size: 14px; cursor: pointer; }
.skills-categories button[aria-pressed="true"] { background: var(--color-well); color: var(--color-text); }
.skills-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.skill-card { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 78px; padding: 16px; border: .5px solid var(--color-line); border-radius: 16px; color: var(--color-text); background: transparent; font: inherit; text-align: left; cursor: pointer; }
.skill-card:hover { background: var(--color-hover); }
.skill-icon { display: grid; flex: none; place-items: center; width: 44px; height: 44px; border-radius: 12px; background: var(--color-well); }
.skill-info { display: flex; flex: 1; flex-direction: column; min-width: 0; }
.skill-info strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 16px; font-weight: 500; line-height: 24px; }
.skill-info > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-faint); font-size: 14px; line-height: 20px; }
.skills-empty { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 0; padding: 64px 16px; color: var(--color-text-muted); font-size: 14px; }
.skills-error { color: var(--color-danger); font-size: 14px; }
.skills-notice { color: var(--color-text-muted); font-size: 14px; }
.skills-tools :deep(.skills-add) { border-radius: 999px; }
.skill-remove { margin-right: auto; color: var(--color-danger); }
.skill-add-warning { display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px; border-radius: 8px; background: color-mix(in srgb, var(--color-warning, #a9610a) 10%, transparent); font-size: 12px; line-height: 18px; }
.skill-add-warning :deep(svg) { flex: none; margin-top: 1px; color: var(--color-warning, #a9610a); }
.skill-detail { font-size: 14px; line-height: 1.6; overflow-wrap: anywhere; }
.skill-detail dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px 16px; }
.skill-detail dt { color: var(--color-text-muted); }
.skill-detail dd { margin: 0; }
.skill-add-hint { margin: 16px 0 0; color: var(--color-text-faint); font-size: 12px; }
.skills-views { display: inline-flex; gap: 2px; margin-bottom: 20px; padding: 2px; border-radius: 10px; background: var(--color-well); }
.skills-views button { height: 30px; padding: 0 14px; border: 0; border-radius: 8px; background: transparent; color: var(--color-text-muted); font: inherit; font-size: 13px; cursor: pointer; }
.skills-views button[aria-pressed="true"] { background: var(--color-surface-raised, var(--color-surface)); color: var(--color-text); box-shadow: 0 1px 2px rgb(0 0 0 / 8%); }
.discover { display: grid; grid-template-columns: 168px minmax(0, 1fr); gap: 28px; align-items: start; }
.discover-sources { display: flex; flex-direction: column; gap: 2px; position: sticky; top: 0; padding-top: 2px; }
.discover-source-row { position: relative; }
.discover-source { display: block; width: 100%; padding: 5px 8px; overflow: hidden; border: 0; border-radius: 6px; background: transparent; color: var(--color-text-faint); font: inherit; font-size: 13px; line-height: 20px; text-align: left; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.discover-source:hover { color: var(--color-text-muted); }
.discover-source[aria-pressed="true"] { color: var(--color-text); font-weight: 500; }
.discover-source-row:has(.discover-source-remove) .discover-source { padding-right: 32px; }
.discover-source-remove { position: absolute; top: 50%; right: 6px; transform: translateY(-50%); opacity: 0; }
.discover-source-row:hover .discover-source-remove, .discover-source-row:focus-within .discover-source-remove { opacity: 1; }
.discover-add { display: flex; flex-direction: column; gap: 6px; margin-top: 14px; padding-top: 14px; border-top: .5px solid var(--color-line); }
.discover-market { display: inline-flex; align-items: center; gap: 4px; margin-top: 6px; padding: 0 8px; border: 0; background: transparent; color: var(--color-text-faint); font: inherit; font-size: 12px; cursor: pointer; }
.discover-market:hover { color: var(--color-text-muted); }
.discover-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
.discover-heading h2 { margin: 0; font-size: 16px; font-weight: 500; }
.discover-via { color: var(--color-text-faint); font-size: 12px; }
.discover-error { flex-direction: column; color: var(--color-danger); text-align: center; overflow-wrap: anywhere; }
.skill-installed { flex: none; padding: 2px 8px; border-radius: 999px; background: var(--color-well); color: var(--color-text-faint); font-size: 12px; }
.skill-preview { display: flex; flex-direction: column; gap: 12px; font-size: 14px; line-height: 1.6; overflow-wrap: anywhere; }
.skill-preview-desc { margin: 0; color: var(--color-text-muted); }
.skill-preview-meta { margin: 0; color: var(--color-text-faint); font-size: 12px; }
.skill-preview-body { max-height: 52vh; overflow: auto; padding: 12px 16px; border: .5px solid var(--color-line); border-radius: 12px; }
.skill-preview-files summary { color: var(--color-text-muted); font-size: 13px; cursor: pointer; }
.skill-preview-files ul { max-height: 160px; margin: 8px 0 0; padding-left: 18px; overflow: auto; color: var(--color-text-faint); font-family: var(--font-mono, monospace); font-size: 12px; }
.skill-preview-source { margin-right: auto; }
@container (max-width: 720px) { .work-skills-body { padding: 32px 16px; } .skills-heading { flex-wrap: wrap; } .skills-grid { grid-template-columns: minmax(0, 1fr); } .discover { grid-template-columns: minmax(0, 1fr); } .discover-sources { position: static; } }
</style>
