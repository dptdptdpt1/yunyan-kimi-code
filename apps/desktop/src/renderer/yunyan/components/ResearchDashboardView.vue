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
const {
  boards, activeBoardName, visibleDashboards, storageError,
  setActiveBoard, selectDashboard, removeDashboard, toggleWidgetSpan,
  setRefreshInterval, touchRefresh, refreshAllOnBoard,
} = useDashboards();
interface WidgetView {
  html: string | null;
  error: string;
  loading: boolean;
  version: number;
}
const views = ref(new Map<string, WidgetView>());
const timers = new Map<string, ReturnType<typeof setInterval>>();
const focusedId = ref<string | null>(null);
const showPresets = ref(false);
const boardLoading = computed(() => visibleDashboards.value.some((item) => views.value.get(item.id)?.loading));
const intervals: { value: DashboardRefreshInterval; label: string }[] = [
  { value: 0, label: '手动' },
  { value: 60, label: '1m' },
  { value: 300, label: '5m' },
  { value: 900, label: '15m' },
];
const presets = [
  { title: '财报业绩追踪小组件', description: '营收、利润、ROE 与三表勾稽', prompt: '生成财报业绩追踪小组件，包含营业收入、同比、归母净利润、ROE 以及资产负债表、利润表和现金流量表的勾稽状态，适合双列宽表格。' },
  { title: '估值对比小组件', description: '重点标的 PE / PB 与历史分位', prompt: '生成估值对比小组件，展示重点标的涨跌、PE / PB、历史分位与同业对比，适合半宽指标卡。' },
  { title: '产业链事件追踪小组件', description: '上下游事件、影响与跟进日历', prompt: '生成产业链事件追踪小组件，按上游、中游、下游整理事件日期、来源、影响标的和待验证事项，附跟进日历。' },
];

function createWidget(prompt: string): void {
  showPresets.value = false;
  emit('createWithPrompt', `${prompt}用于「${activeBoardName.value}」金融看板。先确认研究标的、报告期和数据来源，标明来源、单位与更新时间；缺失数据明确显示未获取，不虚构业务数据。输出可离线打开的独立 HTML 文件，使用内联 CSS、表格数字等宽排版和响应式布局，不引用外部脚本或 CDN，设置严格 CSP，将结果保存为工作区 HTML 文件。`);
}

async function refresh(id: string): Promise<boolean> {
  const item = visibleDashboards.value.find((widget) => widget.id === id);
  if (!item) return false;
  if (!views.value.has(id)) views.value.set(id, { html: null, error: '', loading: false, version: 0 });
  const view = views.value.get(id)!;
  const version = ++view.version;
  view.html = null;
  view.error = '';
  view.loading = true;
  try {
    let content: string | null | undefined;
    if (item.sourcePath && props.loadFileHtml) {
      content = await props.loadFileHtml(item.sourcePath);
      if (content === null) throw new Error('源文件不可用，请检查文件路径和读取权限。');
    } else {
      content = item.htmlContent;
      if (content === undefined && item.sourcePath) throw new Error('尚未连接本地文件读取能力。');
    }
    if (views.value.get(id) !== view || version !== view.version) return false;
    if (content === undefined || !content.trim()) throw new Error('小组件暂无 HTML 内容，请先生成或更新源文件。');
    view.html = content;
    touchRefresh(id);
    return true;
  } catch (cause) {
    if (views.value.get(id) === view && version === view.version) {
      view.error = cause instanceof Error ? cause.message : String(cause);
    }
    return false;
  } finally {
    if (views.value.get(id) === view && version === view.version) view.loading = false;
  }
}

async function refreshBoard(): Promise<void> {
  const boardName = activeBoardName.value;
  const ids = visibleDashboards.value.map((item) => item.id);
  const results = await Promise.all(ids.map((id) => refresh(id)));
  if (results.every(Boolean) && activeBoardName.value === boardName
    && visibleDashboards.value.length === ids.length
    && visibleDashboards.value.every((item) => ids.includes(item.id))) refreshAllOnBoard();
}

function changeInterval(id: string, event: Event): void {
  const seconds = Number((event.target as HTMLSelectElement).value);
  const interval = intervals.find((option) => option.value === seconds);
  if (interval) setRefreshInterval(id, interval.value);
}

function toggleFocus(id: string): void {
  focusedId.value = focusedId.value === id ? null : id;
  selectDashboard(id);
}

watch(
  () => ({
    widgets: visibleDashboards.value.map(({ id, sourcePath, htmlContent }) => ({ id, sourcePath, htmlContent })),
    loader: props.loadFileHtml,
  }),
  (current, previous) => {
    const ids = new Set(current.widgets.map((item) => item.id));
    for (const id of views.value.keys()) if (!ids.has(id)) views.value.delete(id);
    if (focusedId.value && !ids.has(focusedId.value)) focusedId.value = null;
    for (const item of current.widgets) {
      const old = previous?.widgets.find((widget) => widget.id === item.id);
      if (!old || old.sourcePath !== item.sourcePath || old.htmlContent !== item.htmlContent
        || current.loader !== previous?.loader) void refresh(item.id);
    }
  },
  { immediate: true },
);
watch(
  () => visibleDashboards.value.map(({ id, refreshSeconds }) => ({ id, refreshSeconds })),
  (widgets) => {
    for (const timer of timers.values()) clearInterval(timer);
    timers.clear();
    for (const { id, refreshSeconds } of widgets) {
      if (refreshSeconds) timers.set(id, setInterval(() => {
        if (!views.value.get(id)?.loading) void refresh(id);
      }, refreshSeconds * 1000));
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  for (const timer of timers.values()) clearInterval(timer);
  timers.clear();
  views.value.clear();
});
</script>

<template>
  <section class="research-dashboard" aria-label="投研看板">
    <header class="heading">
      <div><div class="eyebrow">FINANCIAL RESEARCH</div><h1>投研看板</h1><p>市场脉搏、资金动向与财报线索，一屏持续跟踪</p></div>
      <div class="actions">
        <Button variant="secondary" size="sm" icon="refresh" :loading="boardLoading" :disabled="!visibleDashboards.length" @click="refreshBoard">全部刷新</Button>
        <Button size="sm" :aria-expanded="showPresets" aria-controls="financial-widget-presets" @click="showPresets = !showPresets">+ 生成金融小组件</Button>
      </div>
    </header>
    <div v-if="showPresets" id="financial-widget-presets" class="presets" aria-label="选择金融小组件" @keydown.esc="showPresets = false">
      <button v-for="preset in presets" :key="preset.title" type="button" @click="createWidget(preset.prompt)"><strong>{{ preset.title }}</strong><span>{{ preset.description }}</span><span class="preset-action">AI 生成 →</span></button>
    </div>
    <p v-if="storageError" class="storage-error" role="alert">{{ storageError }}</p>
    <div class="board-toolbar">
      <nav class="board-switcher" aria-label="选择看板">
        <button v-for="board in boards" :key="board" type="button" :class="{ selected: board === activeBoardName }" :aria-pressed="board === activeBoardName" @click="setActiveBoard(board)">{{ board }}</button>
        <span v-if="!boards.length">{{ activeBoardName }}</span>
      </nav>
      <span class="widget-count">{{ visibleDashboards.length }} 个小组件</span>
    </div>
    <div v-if="focusedId" class="focus-toolbar"><Button variant="secondary" size="sm" @click="focusedId = null">← 返回看板网格</Button><span>专注视图</span></div>
    <div v-if="visibleDashboards.length" class="widget-grid" :class="{ focused: focusedId !== null }">
      <article v-for="item in visibleDashboards" v-show="!focusedId || focusedId === item.id" :key="item.id" class="widget-card" :class="{ wide: item.span === 2, expanded: focusedId === item.id }" :aria-label="item.title">
        <header class="widget-header">
          <div class="widget-heading"><h2>{{ item.title }}</h2><div class="widget-meta"><span v-if="item.dataSource" class="source-badge">{{ item.dataSource }}</span><span v-if="item.subtitle">{{ item.subtitle }}</span></div></div>
          <div class="widget-actions">
            <label class="interval-label">刷新
              <select :value="item.refreshSeconds" :aria-label="`${item.title}刷新频率`" @change="changeInterval(item.id, $event)"><option v-for="option in intervals" :key="option.value" :value="option.value">{{ option.label }}</option></select>
            </label>
            <button type="button" :aria-label="`${item.title}切换为${item.span === 2 ? '标准' : '宽屏'}`" :title="item.span === 2 ? '切换为单列宽度' : '切换为双列宽度'" @click="toggleWidgetSpan(item.id)">{{ item.span === 2 ? '标准' : '宽屏' }}</button>
            <button type="button" :disabled="views.get(item.id)?.loading" :aria-label="`刷新：${item.title}`" title="刷新小组件" @click="refresh(item.id)"><Icon name="refresh" size="sm" /></button>
            <button type="button" :aria-label="`聚焦：${item.title}`" :aria-pressed="focusedId === item.id" title="切换专注视图" @click="toggleFocus(item.id)">{{ focusedId === item.id ? '收起' : '聚焦' }}</button>
            <button v-if="item.sourcePath" type="button" :aria-label="`打开源文件：${item.title}`" title="打开源文件" @click="emit('openSourceFile', item.sourcePath)"><Icon name="file-text" size="sm" /></button>
            <button class="remove-button" type="button" :aria-label="`移除小组件：${item.title}`" title="移除小组件" @click="removeDashboard(item.id)"><Icon name="trash" size="sm" /></button>
          </div>
        </header>
        <div class="viewer" :aria-busy="views.get(item.id)?.loading">
          <p v-if="views.get(item.id)?.loading" class="viewer-message" role="status">正在加载小组件…</p>
          <div v-else-if="views.get(item.id)?.error" class="viewer-message error" role="alert"><Icon name="warning" /><p>{{ views.get(item.id)?.error }}</p><Button variant="secondary" size="sm" @click="refresh(item.id)">重新加载</Button></div>
          <iframe v-else-if="views.get(item.id)?.html != null" :key="views.get(item.id)?.version" :title="item.title" sandbox="allow-scripts" referrerpolicy="no-referrer" :srcdoc="views.get(item.id)?.html ?? ''" />
        </div>
        <footer class="widget-footer"><span>{{ item.sourcePath ? '文件小组件' : 'HTML 小组件' }}</span><span>最近刷新 {{ new Date(item.lastRefreshedAt).toLocaleString('zh-CN') }}</span></footer>
      </article>
    </div>
    <div v-else class="empty-state"><Icon name="microscope" size="lg" /><h2>建立你的第一张投研看板</h2><p>生成金融小组件，将 HTML 研究成果固定到这里。</p><Button size="sm" @click="showPresets = true">+ 生成金融小组件</Button></div>
  </section>
</template>

<style scoped>
.research-dashboard { display: flex; flex-direction: column; gap: var(--space-5); height: 100%; min-height: 0; overflow: auto; padding: var(--space-6); color: var(--color-text); background: var(--color-surface); font-family: var(--font-ui); container-type: inline-size; }
.heading, .board-toolbar, .widget-header { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--space-3); }
h1, h2, p { margin: 0; }
h1 { font-size: var(--text-xl); margin-top: var(--space-1); }
h2 { font-size: var(--text-sm); line-height: 1.5; font-weight: 600; }
.eyebrow { color: var(--color-text-faint); font-size: 10px; letter-spacing: 1.8px; }
.heading p, .empty-state p { margin-top: var(--space-2); color: var(--color-text-muted); font-size: var(--text-sm); }
.actions, .widget-actions, .widget-meta { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); }
.board-toolbar { padding-bottom: var(--space-3); border-bottom: 1px solid var(--color-line); }
.board-switcher { display: flex; gap: var(--space-2); overflow-x: auto; min-width: 0; }
.board-switcher button { flex: none; padding: var(--space-2) var(--space-4); border: 1px solid transparent; border-radius: 999px; background: transparent; color: var(--color-text-muted); font: inherit; font-size: var(--text-sm); cursor: pointer; }
.board-switcher button.selected { background: var(--color-surface-raised); border-color: var(--color-line); color: var(--color-text); font-weight: 600; }
.widget-count { color: var(--color-text-faint); font-size: var(--text-xs); font-variant-numeric: tabular-nums; }
.widget-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-5); align-items: start; }
.widget-card { min-width: 0; overflow: hidden; border: 1px solid var(--color-line); border-radius: var(--radius-lg); background: var(--color-surface-raised); }
.widget-card.wide { grid-column: span 2; }
.widget-header { padding: var(--space-4); align-items: flex-start; }
.widget-heading { flex: 1 1 220px; min-width: 0; overflow-wrap: anywhere; }
.widget-meta { margin-top: var(--space-2); color: var(--color-text-faint); font-size: var(--text-xs); }
.source-badge { padding: 2px 6px; border: 1px solid var(--color-line); border-radius: var(--radius-sm); color: var(--color-text-muted); white-space: nowrap; }
.widget-actions { gap: var(--space-1); }
.widget-actions button { display: inline-flex; align-items: center; justify-content: center; min-height: 28px; padding: var(--space-1) var(--space-2); border: 0; border-radius: var(--radius-md); background: transparent; color: var(--color-text-muted); font: inherit; font-size: var(--text-xs); cursor: pointer; }
button:hover { background: var(--color-hover); }
.widget-actions .remove-button:hover { color: var(--color-danger); }
button:disabled { opacity: .5; cursor: wait; }
button:focus-visible, select:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
.interval-label { display: flex; align-items: center; gap: var(--space-1); color: var(--color-text-muted); font-size: var(--text-xs); }
select { padding: var(--space-1); color: var(--color-text); background: var(--color-surface-raised); border: 1px solid var(--color-line); border-radius: var(--radius-md); font: inherit; }
.viewer { display: flex; height: 320px; border-top: 1px solid var(--color-line); overflow: hidden; background: var(--color-surface-raised); }
.wide .viewer { height: 420px; }
iframe { display: block; width: 100%; height: 100%; border: 0; }
.widget-footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--space-2); padding: var(--space-2) var(--space-4); border-top: 1px solid var(--color-line); color: var(--color-text-faint); font-size: 10px; font-variant-numeric: tabular-nums; }
.focus-toolbar { display: flex; align-items: center; gap: var(--space-3); color: var(--color-text-muted); font-size: var(--text-xs); }
.widget-grid.focused { grid-template-columns: minmax(0, 1fr); flex: 1; }
.widget-card.expanded { grid-column: 1 / -1; display: flex; flex-direction: column; height: 100%; }
.expanded .viewer { flex: 1; height: auto; min-height: 420px; }
.presets { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); }
.presets button { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4); border: 1px solid var(--color-line); border-radius: var(--radius-lg); text-align: left; background: var(--color-surface-raised); color: var(--color-text); font: inherit; cursor: pointer; }
.presets button:hover { border-color: var(--color-accent); }
.presets strong { font-size: var(--text-sm); }
.presets span { color: var(--color-text-muted); font-size: var(--text-xs); }
.presets .preset-action { color: var(--color-accent); }
.viewer-message, .empty-state { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: var(--space-4); padding: var(--space-6); text-align: center; color: var(--color-text-muted); }
.error { color: var(--color-danger); }
.storage-error { padding: var(--space-3); border: 1px solid var(--color-danger); border-radius: var(--radius-md); color: var(--color-danger); font-size: var(--text-sm); }
@container (max-width: 760px) { .widget-grid { grid-template-columns: minmax(0, 1fr); } .widget-card.wide { grid-column: auto; } .presets { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 640px) { .research-dashboard { padding: var(--space-4); } }
</style>
