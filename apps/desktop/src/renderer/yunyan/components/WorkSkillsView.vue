<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue';
import { useKimiWebClient } from '@moonshot-ai/app-client/client';
import { modelsStore } from '@moonshot-ai/app-client/stores';
import type { AppSkill } from '@moonshot-ai/app-core/api';
import { skillIdentity, skillSourceKind } from '@moonshot-ai/app-core/lib';
import { Button, Dialog, Icon, IconButton, Spinner } from '@moonshot-ai/app-ui';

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
function sourceLabel(skill: AppSkill): string {
  return sources.find((source) => source.key === skillSourceKind(skill.source))?.label ?? skill.source;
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
</script>

<template>
  <div class="work-skills-body">
    <section class="work-skills" aria-label="本地技能">
      <header class="skills-heading">
        <div><h1>技能</h1><p>让 Kimi 掌握专业技能，对话中输入 / 即可调用</p></div>
        <div class="skills-tools">
          <label class="skills-search"><Icon name="search" size="sm" /><input v-model="search" aria-label="搜索技能" placeholder="搜索技能" /></label>
          <IconButton label="重新加载技能" :disabled="loading || !scope" @click="refresh"><Icon name="refresh" size="sm" /></IconButton>
        </div>
      </header>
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
      <Dialog v-if="selected" :open="true" :title="selected.name" size="md" @close="selected = undefined">
        <div class="skill-detail"><p>{{ selected.description }}</p><dl><dt>来源</dt><dd>{{ sourceLabel(selected) }}</dd><dt>文件</dt><dd>{{ selected.path }}</dd></dl><p v-if="selected.path.startsWith('builtin://')">内置技能随应用提供，无法作为本地文件打开。</p></div>
        <template #foot><Button variant="secondary" @click="selected = undefined">关闭</Button><Button v-if="!selected.path.startsWith('builtin://')" @click="$emit('openFile', selected.path)">查看源文件</Button></template>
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
.skill-detail { font-size: 14px; line-height: 1.6; overflow-wrap: anywhere; }
.skill-detail dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px 16px; }
.skill-detail dt { color: var(--color-text-muted); }
.skill-detail dd { margin: 0; }
@container (max-width: 720px) { .work-skills-body { padding: 32px 16px; } .skills-heading { flex-wrap: wrap; } .skills-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
