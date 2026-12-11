<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue';
import { useKimiWebClient } from '@moonshot-ai/app-client/client';
import { useConfirmDialog, usePlugins } from '@moonshot-ai/app-client/composables';
import { modelsStore } from '@moonshot-ai/app-client/stores';
import type { AppSkill } from '@moonshot-ai/app-core/api';
import { skillIdentity, skillSourceKind } from '@moonshot-ai/app-core/lib';
import { Button, Checkbox, Dialog, Icon, IconButton, Input, Spinner } from '@moonshot-ai/app-ui';
import { SKILL_MARKET_URL, SKILL_SOURCES, useSkillInstaller } from '../composables/useSkillInstaller';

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
const addOpen = ref(false);
const addSource = ref('');
const selectedDirs = ref<string[]>([]);
const trusted = ref(false);
const notice = ref('');
const removeError = ref('');
onMounted(() => { void installer.loadRoot(); });
defineExpose({ openAdd });

function openAdd(): void {
  installer.reset();
  addSource.value = '';
  selectedDirs.value = [];
  trusted.value = false;
  addOpen.value = true;
}

async function findSkills(source?: string): Promise<void> {
  if (source !== undefined) addSource.value = source;
  if (!addSource.value.trim()) return;
  selectedDirs.value = [];
  await installer.inspect(addSource.value);
  selectedDirs.value = installer.inspection.value?.skills.filter((skill) => !skill.installed).map((skill) => skill.dir) ?? [];
}

function toggleDir(dir: string, on: boolean): void {
  selectedDirs.value = on ? [...selectedDirs.value, dir] : selectedDirs.value.filter((item) => item !== dir);
}

async function installSelected(): Promise<void> {
  if (!trusted.value || !selectedDirs.value.length) return;
  const names = await installer.install(selectedDirs.value);
  if (!names) return;
  addOpen.value = false;
  notice.value = `已添加 ${names.length} 个技能：${names.join('、')}`;
  await refresh();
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
          <IconButton label="重新加载技能" :disabled="loading || !scope" @click="refresh"><Icon name="refresh" size="sm" /></IconButton>
          <Button v-if="installer.available" size="sm" variant="secondary" icon="plus" class="skills-add" @click="openAdd">添加技能</Button>
        </div>
      </header>
      <nav class="skills-categories" aria-label="技能来源">
        <button v-for="source in sources" :key="source.key" type="button" :aria-pressed="category === source.key" @click="category = source.key">{{ source.label }}</button>
      </nav>
      <p v-if="error" class="skills-error" role="alert">{{ error }}</p>
      <p v-if="installer.rootError.value" class="skills-error" role="alert">{{ installer.rootError.value }}</p>
      <p v-if="notice" class="skills-notice" role="status">{{ notice }}</p>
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
      <Dialog v-if="selected" :open="true" :title="selected.name" size="md" @close="selected = undefined">
        <div class="skill-detail"><p>{{ selected.description }}</p><dl><dt>来源</dt><dd>{{ sourceLabel(selected) }}</dd><dt>文件</dt><dd>{{ selected.path }}</dd></dl><p v-if="selected.path.startsWith('builtin://')">内置技能随应用提供，无法作为本地文件打开。</p></div>
        <p v-if="removeError" class="skills-error" role="alert">{{ removeError }}</p>
        <template #foot><Button v-if="isUserInstalled(selected)" variant="ghost" class="skill-remove" @click="removeSkill(selected)">删除技能</Button><Button variant="secondary" @click="selected = undefined">关闭</Button><Button v-if="!selected.path.startsWith('builtin://')" @click="$emit('openFile', selected.path)">查看源文件</Button></template>
      </Dialog>
      <Dialog v-if="addOpen" :open="true" title="添加技能" size="md" initial-focus="input" :close-on-overlay="!installer.installing.value" :close-on-esc="!installer.installing.value" @close="addOpen = false">
        <form id="skill-add-form" class="skill-add" @submit.prevent="installer.inspection.value ? installSelected() : findSkills()">
          <div class="skill-add-source">
            <Input v-model="addSource" :disabled="installer.inspecting.value || installer.installing.value" placeholder="GitHub 仓库，例如 owner/repo 或仓库链接" aria-label="GitHub 仓库" @update:model-value="installer.reset()" />
            <Button type="button" variant="secondary" :loading="installer.inspecting.value" :disabled="!addSource.trim() || installer.installing.value" @click="findSkills()">查找技能</Button>
          </div>
          <div class="skill-add-sources">
            <span>常用来源：</span>
            <button v-for="source in SKILL_SOURCES" :key="source.repo" type="button" :disabled="installer.inspecting.value" @click="findSkills(source.repo)">{{ source.label }}</button>
            <button type="button" class="skill-add-market" @click="installer.openMarket(SKILL_MARKET_URL)">在 skills.sh 浏览更多<Icon name="external-link" size="sm" /></button>
          </div>
          <p class="skill-add-hint">技能是带有 SKILL.md 的文件夹，添加后保存在本机，所有项目都能使用。</p>
          <ul v-if="installer.inspection.value?.skills.length" class="skill-add-list" :aria-label="`${installer.inspection.value.repo} 中的技能`">
            <li v-for="skill in installer.inspection.value.skills" :key="skill.dir">
              <Checkbox :model-value="selectedDirs.includes(skill.dir)" :disabled="skill.installed || installer.installing.value" @update:model-value="toggleDir(skill.dir, $event)">
                <span class="skill-add-item"><strong>{{ skill.name }}</strong><span v-if="skill.installed" class="skill-add-installed">已添加</span><span class="skill-add-desc">{{ skill.description || skill.dir }}</span></span>
              </Checkbox>
            </li>
          </ul>
          <template v-if="installer.inspection.value?.skills.length">
            <div class="skill-add-warning" role="note"><Icon name="alert-triangle" size="sm" /><span>技能会影响云研的工作方式，部分技能还附带脚本，云研可能会在你的电脑上运行它们。请只添加来自可信来源的技能。</span></div>
            <Checkbox v-model="trusted" :disabled="installer.installing.value">我确认技能来源可信</Checkbox>
          </template>
          <p v-if="installer.error.value" class="skills-error" role="alert">{{ installer.error.value }}</p>
        </form>
        <template #foot>
          <Button variant="secondary" :disabled="installer.installing.value" @click="addOpen = false">取消</Button>
          <Button v-if="installer.inspection.value?.skills.length" type="submit" form="skill-add-form" :loading="installer.installing.value" :disabled="!trusted || !selectedDirs.length">添加 {{ selectedDirs.length || '' }} 个技能</Button>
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
.skill-add { display: flex; flex-direction: column; gap: 12px; }
.skill-add-source { display: flex; gap: 8px; }
.skill-add-source > :first-child { flex: 1; min-width: 0; }
.skill-add-sources { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; color: var(--color-text-faint); font-size: 12px; }
.skill-add-sources button { display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border: .5px solid var(--color-line); border-radius: 999px; background: transparent; color: var(--color-text-muted); font: inherit; cursor: pointer; }
.skill-add-sources button:hover:not(:disabled) { background: var(--color-hover); color: var(--color-text); }
.skill-add-sources .skill-add-market { border: 0; color: var(--color-accent); }
.skill-add-hint { margin: 0; color: var(--color-text-faint); font-size: 12px; }
.skill-add-list { display: flex; flex-direction: column; gap: 8px; max-height: 260px; margin: 0; padding: 0; overflow: auto; list-style: none; }
.skill-add-item { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; min-width: 0; }
.skill-add-item strong { font-size: 13px; font-weight: 550; }
.skill-add-installed { padding: 0 6px; border-radius: 999px; background: var(--color-well); color: var(--color-text-faint); font-size: 11px; }
.skill-add-desc { flex-basis: 100%; color: var(--color-text-faint); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
.skill-add-warning { display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px; border-radius: 8px; background: color-mix(in srgb, var(--color-warning, #a9610a) 10%, transparent); font-size: 12px; line-height: 18px; }
.skill-add-warning :deep(svg) { flex: none; margin-top: 1px; color: var(--color-warning, #a9610a); }
.skill-detail { font-size: 14px; line-height: 1.6; overflow-wrap: anywhere; }
.skill-detail dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px 16px; }
.skill-detail dt { color: var(--color-text-muted); }
.skill-detail dd { margin: 0; }
@container (max-width: 720px) { .work-skills-body { padding: 32px 16px; } .skills-heading { flex-wrap: wrap; } .skills-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
