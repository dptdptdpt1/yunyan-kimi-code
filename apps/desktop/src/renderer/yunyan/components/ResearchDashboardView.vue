<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Button, Icon } from '@moonshot-ai/app-ui';
import { useDashboards, type DashboardRefreshInterval } from '../composables/useDashboards';

const props = defineProps<{
  loadFileHtml?: (path: string) => Promise<string | null>;
}>();
const emit = defineEmits<{
  openSourceFile: [path: string];
  createWithPrompt: [prompt: string];
}>();
const { dashboards, activeDashboard, storageError, selectDashboard, removeDashboard, setRefreshInterval, touchRefresh } = useDashboards();
const html = ref<string | null>(null);
const error = ref('');
const loading = ref(false);
const frameVersion = ref(0);
let requestVersion = 0;
let timer: ReturnType<typeof setInterval> | undefined;
const intervals: { value: DashboardRefreshInterval; label: string }[] = [
  { value: 0, label: '手动' },
  { value: 60, label: '1 分钟' },
  { value: 300, label: '5 分钟' },
  { value: 900, label: '15 分钟' },
];
const refreshedLabel = computed(() => activeDashboard.value
  ? new Date(activeDashboard.value.lastRefreshedAt).toLocaleString('zh-CN') : '');
const createPrompt = '请生成一个可离线打开的金融投研 HTML 看板，包含核心指标、财报拆解和估值对比。先确认研究标的、报告期与数据来源，标明来源和更新时间；缺失数据明确显示未获取。使用内联 CSS，不引用外部脚本或 CDN，将结果保存为工作区 HTML 文件。';
const blankPrompt = '请在工作区创建一个空白投研 HTML 看板模板，包含研究主题、数据来源、核心指标、财报明细和估值对比区块。所有未填写内容显示待补充，不填入虚构业务数据，使用内联 CSS 并支持离线打开。';

async function refresh(): Promise<void> {
  const item = activeDashboard.value;
  const version = ++requestVersion;
  html.value = null;
  error.value = '';
  loading.value = Boolean(item);
  if (!item) return;
  try {
    let content: string | null | undefined;
    if (item.sourcePath && props.loadFileHtml) {
      content = await props.loadFileHtml(item.sourcePath);
      if (content === null) throw new Error('源文件不可用，请检查文件路径和读取权限。');
    } else {
      content = item.htmlContent;
      if (content === undefined && item.sourcePath) throw new Error('尚未连接本地文件读取能力。');
    }
    if (version !== requestVersion) return;
    if (content === undefined || !content.trim()) throw new Error('看板暂无 HTML 内容，请先生成或更新源文件。');
    html.value = content;
    frameVersion.value += 1;
    touchRefresh(item.id);
  } catch (cause) {
    if (version === requestVersion) error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    if (version === requestVersion) loading.value = false;
  }
}

function changeInterval(event: Event): void {
  const seconds = Number((event.target as HTMLSelectElement).value);
  const interval = intervals.find((option) => option.value === seconds);
  if (activeDashboard.value && interval) setRefreshInterval(activeDashboard.value.id, interval.value);
}

watch(
  () => [activeDashboard.value?.id, activeDashboard.value?.sourcePath, activeDashboard.value?.htmlContent, props.loadFileHtml],
  () => { void refresh(); },
  { immediate: true },
);
watch(
  () => [activeDashboard.value?.id, activeDashboard.value?.refreshSeconds],
  () => {
    clearInterval(timer);
    timer = undefined;
    const seconds = activeDashboard.value?.refreshSeconds;
    if (seconds) timer = setInterval(() => { if (!loading.value) void refresh(); }, seconds * 1000);
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  clearInterval(timer);
  requestVersion += 1;
});
</script>

<template>
  <section class="research-dashboard" aria-label="投研看板">
    <header class="heading">
      <div><h1>投研看板</h1><p>将研究成果固定为可持续跟踪的视图</p></div>
      <div class="actions">
        <Button variant="secondary" size="sm" @click="emit('createWithPrompt', blankPrompt)">新建空白看板</Button>
        <Button size="sm" icon="microscope" @click="emit('createWithPrompt', createPrompt)">提示生成看板</Button>
      </div>
    </header>
    <p v-if="storageError" class="storage-error" role="alert">{{ storageError }}</p>
    <div v-if="dashboards.length" class="switcher" aria-label="选择看板">
      <article v-for="item in dashboards" :key="item.id" class="dashboard-card" :class="{ selected: item.id === activeDashboard?.id }">
        <button class="card-select" type="button" :aria-pressed="item.id === activeDashboard?.id" @click="selectDashboard(item.id)">
          <strong>{{ item.title }}</strong>
          <span v-if="item.subtitle">{{ item.subtitle }}</span>
          <span v-if="item.tags.length" class="tags"><span v-for="tag in item.tags" :key="tag">{{ tag }}</span></span>
        </button>
        <button class="delete-button" type="button" :aria-label="`删除看板：${item.title}`" title="删除看板" @click="removeDashboard(item.id)"><Icon name="trash" size="sm" /></button>
      </article>
    </div>
    <template v-if="activeDashboard">
      <div class="viewer-toolbar">
        <div class="viewer-title"><strong>{{ activeDashboard.title }}</strong><span>最近刷新 {{ refreshedLabel }}</span></div>
        <div class="actions">
          <label class="interval-label">刷新频率
            <select :value="activeDashboard.refreshSeconds" @change="changeInterval"><option v-for="option in intervals" :key="option.value" :value="option.value">{{ option.label }}</option></select>
          </label>
          <Button v-if="activeDashboard.sourcePath" variant="secondary" size="sm" icon="file-text" @click="emit('openSourceFile', activeDashboard.sourcePath)">源文件</Button>
          <Button variant="secondary" size="sm" icon="refresh" :loading="loading" @click="refresh">刷新</Button>
        </div>
      </div>
      <div class="viewer" :aria-busy="loading">
        <p v-if="loading" class="viewer-message" role="status">正在加载看板…</p>
        <div v-else-if="error" class="viewer-message error" role="alert"><Icon name="warning" /><p>{{ error }}</p><Button variant="secondary" size="sm" @click="refresh">重新加载</Button></div>
        <iframe v-else-if="html !== null" :key="frameVersion" :title="activeDashboard.title" sandbox="allow-scripts" referrerpolicy="no-referrer" :srcdoc="html" />
      </div>
    </template>
    <div v-else class="empty-state"><Icon name="microscope" size="lg" /><h2>建立你的第一张投研看板</h2><p>生成 HTML 研究成果后，可将文件固定到这里。</p><Button size="sm" @click="emit('createWithPrompt', createPrompt)">生成投研看板</Button></div>
  </section>
</template>

<style scoped>
.research-dashboard { display: flex; flex-direction: column; gap: var(--space-5); height: 100%; min-height: 0; overflow: auto; padding: var(--space-6); color: var(--color-text); background: var(--color-surface); font-family: var(--font-ui); }
.heading, .viewer-toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--space-4); }
h1, h2, p { margin: 0; }
h1 { font-size: var(--text-xl); }
h2 { font-size: var(--text-lg); }
.heading p, .empty-state p { margin-top: var(--space-2); color: var(--color-text-muted); font-size: var(--text-sm); }
.actions { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); }
.switcher { display: flex; gap: var(--space-3); overflow-x: auto; flex: none; padding-bottom: var(--space-1); }
.dashboard-card { position: relative; display: flex; min-width: 240px; max-width: 360px; flex: 0 0 300px; border: 1px solid var(--color-line); border-radius: var(--radius-lg); background: var(--color-surface-raised); }
.dashboard-card.selected { border-color: var(--color-accent); }
.card-select { display: flex; flex: 1; min-width: 0; flex-direction: column; align-items: flex-start; gap: var(--space-2); padding: var(--space-4); padding-right: var(--space-10); border: 0; border-radius: var(--radius-lg); background: transparent; color: var(--color-text); text-align: left; font: inherit; cursor: pointer; }
.card-select strong { font-size: var(--text-sm); overflow-wrap: anywhere; }
.card-select > span { color: var(--color-text-muted); font-size: var(--text-xs); }
.tags { display: flex; flex-wrap: wrap; gap: var(--space-1); }
.tags span { padding: var(--space-05) var(--space-2); background: var(--color-well); border-radius: var(--radius-md); }
.delete-button { position: absolute; top: var(--space-2); right: var(--space-2); display: flex; padding: var(--space-2); border: 0; border-radius: var(--radius-md); background: transparent; color: var(--color-text-faint); cursor: pointer; }
.delete-button:hover { color: var(--color-danger); background: var(--color-hover); }
.card-select:hover { background: var(--color-hover); }
button:focus-visible, select:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
.viewer-title { display: grid; gap: var(--space-1); min-width: 0; overflow-wrap: anywhere; }
.viewer-title strong { font-size: var(--text-sm); }
.viewer-title span { font-size: var(--text-xs); color: var(--color-text-faint); }
.interval-label { display: flex; align-items: center; gap: var(--space-2); color: var(--color-text-muted); font-size: var(--text-sm); }
select { padding: var(--space-2); color: var(--color-text); background: var(--color-surface-raised); border: 1px solid var(--color-line); border-radius: var(--radius-md); font: inherit; }
.viewer { display: flex; flex: 1; min-height: 360px; border: 1px solid var(--color-line); border-radius: var(--radius-lg); overflow: hidden; background: var(--color-surface-raised); }
iframe { width: 100%; min-height: 360px; flex: 1; border: 0; }
.viewer-message, .empty-state { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: var(--space-4); padding: var(--space-8); text-align: center; color: var(--color-text-muted); }
.error { color: var(--color-danger); }
.storage-error { padding: var(--space-3); border: 1px solid var(--color-danger); border-radius: var(--radius-md); color: var(--color-danger); font-size: var(--text-sm); }
@media (max-width: 640px) { .research-dashboard { padding: var(--space-4); } .dashboard-card { flex-basis: 260px; } }
</style>
