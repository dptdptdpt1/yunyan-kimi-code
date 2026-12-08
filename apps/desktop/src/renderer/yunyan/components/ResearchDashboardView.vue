<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Button, Icon } from '@moonshot-ai/app-ui';
import { useDashboards, type DashboardRefreshInterval } from '../composables/useDashboards';
import DailyFinanceBoard from './DailyFinanceBoard.vue';
import DashboardOnboardingView from './DashboardOnboardingView.vue';

const props = defineProps<{
  loadFileHtml?: (path: string) => Promise<string | null>;
}>();
const emit = defineEmits<{
  openSourceFile: [path: string];
  createWithPrompt: [prompt: string];
}>();
const {
  boardTabs, activeBoardId, activeBoardName, visibleDashboards, storageError, addBoard, addDashboard,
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
const showPrompt = ref(false);
const prompt = ref('');
const gridVisible = ref(false);
const expandedBoard = ref(false);
const financeRefresh = ref(0);
const promptPlaceholder = '结合你的技能，用易懂的话介绍能搭建的「小组件」和「小组件任务」。先问我几个问题、确认具体需求后，再搭建一个放进新「看板」';
const toolbarButtons = [
  { id: 'edit', label: '编辑看板', path: 'm4 15 1-4L14 2l4 4-9 9-5 1Zm8-11 4 4M4 19h14' },
  { id: 'grid', label: '切换网格辅助线', path: 'M3 3h14v14H3zM3 8h14M3 12h14M8 3v14M12 3v14' },
  { id: 'refresh', label: '刷新看板', path: 'M17 7a7 7 0 1 0 0 7M17 2v5h-5' },
  { id: 'expand', label: '展开看板', path: 'M4 9V4h5M16 11v5h-5' },
  { id: 'more', label: '更多看板操作', path: 'M4 10h.1M10 10h.1M16 10h.1' },
];
watch(activeBoardId, (id) => {
  showPrompt.value = id !== 'onboarding' && id !== 'daily-finance' && visibleDashboards.value.length === 0;
  showPresets.value = false;
}, { immediate: true });
function createBoard(): void {
  addBoard();
  showPrompt.value = true;
}
function submitPrompt(): void {
  const text = prompt.value.trim();
  if (!text) return;
  createWidget(text);
  prompt.value = '';
}
function addTemplate(template: 'daily-finance' | 'productivity' | 'research'): void {
  if (template === 'daily-finance') { setActiveBoard(template); return; }
  const board = addBoard(template === 'productivity' ? '个人效率' : '投研分析');
  const widgets = template === 'productivity'
    ? [{ title: '今日待办', body: '<h1>专注今天</h1><p>写下最重要的三件事</p><label><input type="checkbox"><input aria-label="待办一" placeholder="今天最重要的一件事"></label><label><input type="checkbox"><input aria-label="待办二" placeholder="接下来要做的事"></label><label><input type="checkbox"><input aria-label="待办三" placeholder="留一点时间给自己"></label>' }, { title: '本周计划', body: '<h1>留一点空间给计划</h1><p>目标 · 行动 · 复盘</p><textarea aria-label="本周计划" placeholder="这周想完成什么？"></textarea>' }]
    : [{ title: '研究笔记', body: '<h1>从一个好问题开始</h1><p>研究标的 · 数据来源 · 待验证假设</p><textarea aria-label="研究笔记" placeholder="记录你的研究问题和来源链接"></textarea>' }, { title: '财报追踪', body: '<h1>财报观察清单</h1><p>尚未接入数据源，请填写报告期与来源。</p><label>报告期<input aria-label="报告期" placeholder="例如：2026 年三季报"></label><label>数据来源<input aria-label="数据来源" placeholder="财报文件或公开链接"></label><textarea aria-label="待核对指标" placeholder="营收、利润、现金流与待核对事项"></textarea>' }];
  for (const widget of widgets) addDashboard({ title: widget.title, boardName: board.name, dataSource: '本地模板', htmlContent: `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>body{margin:0;padding:24px;font:14px/1.7 system-ui;color:#27364b;background:#f7faff}h1{font-size:23px}p,footer{color:#8993a2;font-size:12px}label{display:flex;align-items:center;gap:10px;margin:12px 0}input:not([type=checkbox]),textarea{box-sizing:border-box;width:100%;padding:10px;border:1px solid #dce3ed;border-radius:8px;background:#fff;font:inherit;color:inherit}textarea{height:110px;resize:vertical}footer{margin-top:24px}</style></head><body>${widget.body}<footer>临时草稿，刷新后清空。请复制保存，或通过编辑看板生成可保存的小组件。</footer></body></html>` });
}
function toolbarAction(id: string): void {
  if (id === 'edit') showPrompt.value = !showPrompt.value;
  if (id === 'grid') gridVisible.value = !gridVisible.value;
  if (id === 'refresh') void refreshBoard();
  if (id === 'expand') expandedBoard.value = !expandedBoard.value;
  if (id === 'more') showPresets.value = !showPresets.value;
}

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
  if (activeBoardId.value === 'onboarding') createBoard();
  showPresets.value = false;
  emit('createWithPrompt', `${prompt}用于「${activeBoardName.value}」看板。先确认具体需求和数据来源，标明来源、单位与更新时间；缺失数据明确显示未获取，不虚构业务数据。输出可离线打开的独立 HTML 文件，使用内联 CSS、表格数字等宽排版和响应式布局，不引用外部脚本或 CDN，设置严格 CSP，将结果保存为工作区 HTML 文件。`);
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
  financeRefresh.value += 1;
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
  <section class="research-dashboard" :class="{ 'board-expanded': expandedBoard }" aria-label="投研看板" @keydown.esc="expandedBoard = false; showPresets = false">
    <nav class="board-tabs" aria-label="选择看板" role="tablist">
      <button v-for="board in boardTabs" :id="`tab-${board.id}`" :key="board.id" type="button" role="tab" :aria-selected="board.id === activeBoardId" aria-controls="active-board-panel" @click="setActiveBoard(board.id)"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="2" /><path d="M6 2v12M9 5h3M9 8h3" /></svg>{{ board.name }}</button>
      <button type="button" class="add-board" aria-label="新建看板" title="新建看板" @click="createBoard"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg></button>
    </nav>
    <p v-if="storageError" class="storage-error" role="alert">{{ storageError }}</p>
    <div id="active-board-panel" class="board-content" :class="{ 'show-grid': gridVisible }" role="tabpanel" :aria-labelledby="`tab-${activeBoardId}`">
      <DashboardOnboardingView v-if="activeBoardId === 'onboarding'" @add-template="addTemplate" @create-with-prompt="createWidget" />
      <DailyFinanceBoard v-if="activeBoardId === 'daily-finance'" :refresh-token="financeRefresh" />
    <div v-if="focusedId" class="focus-toolbar"><Button variant="secondary" size="sm" @click="focusedId = null">← 返回看板网格</Button><span>专注视图</span></div>
    <div v-if="activeBoardId !== 'onboarding' && visibleDashboards.length" class="widget-grid" :class="{ focused: focusedId !== null }">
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
      <div v-if="activeBoardId !== 'onboarding' && activeBoardId !== 'daily-finance' && !visibleDashboards.length" class="empty-state">
        <svg class="empty-icon" viewBox="0 0 72 64" fill="none" aria-hidden="true"><rect x="7" y="8" width="48" height="40" rx="6" transform="rotate(-7 7 8)" /><rect x="12" y="12" width="48" height="40" rx="6" transform="rotate(-3 12 12)" /><rect class="front-sheet" x="18" y="16" width="48" height="40" rx="6" /><rect x="24" y="23" width="13" height="15" rx="3" /><rect x="41" y="23" width="18" height="15" rx="3" /><rect x="24" y="42" width="35" height="7" rx="2" /></svg>
        <p>看板是展示小组件的地方<br>描述一个小组件让 Kimi 做出来放这</p>
      </div>
    </div>
    <div class="floating-controls" :class="{ 'with-prompt': showPrompt }">
      <div v-if="showPresets" id="financial-widget-presets" class="presets" aria-label="选择金融小组件">
        <button v-for="preset in presets" :key="preset.title" type="button" @click="createWidget(preset.prompt)"><strong>{{ preset.title }}</strong><span>{{ preset.description }}</span></button>
        <button type="button" @click="setActiveBoard('onboarding')">浏览看板模板 <span>从一个喜欢的模板开始</span></button>
      </div>
      <div class="floating-toolbar" role="toolbar" aria-label="看板工具栏"><button v-for="item in toolbarButtons" :key="item.id" type="button" :class="{ active: item.id === 'edit' && showPrompt }" :aria-label="item.id === 'expand' && expandedBoard ? '收起看板' : item.label" :title="item.label" :aria-pressed="item.id === 'edit' ? showPrompt : item.id === 'grid' ? gridVisible : item.id === 'expand' ? expandedBoard : item.id === 'more' ? showPresets : undefined" :disabled="item.id === 'refresh' && boardLoading" @click="toolbarAction(item.id)"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" :stroke-width="item.id === 'more' ? 2 : 1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="item.path" /></svg></button></div>
      <form v-if="showPrompt" class="prompt-card" @submit.prevent="submitPrompt"><textarea v-model="prompt" :placeholder="promptPlaceholder" aria-label="描述你想搭建的小组件" rows="2" @keydown.enter.exact.prevent="!$event.isComposing && submitPrompt()" /><div class="prompt-footer"><button type="button" aria-label="选择小组件模板" @click="showPresets = !showPresets"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true"><path d="M10 4v12M4 10h12" /></svg></button><span class="prompt-hint">描述需求，让 Kimi 帮你搭建</span><button type="submit" class="send-prompt" aria-label="发送小组件需求" :disabled="!prompt.trim()"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M10 15V5m-4 4 4-4 4 4" /></svg></button></div></form>
    </div>
  </section>
</template>

<style scoped>
.research-dashboard { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: hidden; color: #242629; background: #fff; font-family: var(--font-ui); container-type: inline-size; }
.research-dashboard.board-expanded { position: fixed; inset: 0; z-index: 100; }
.board-tabs { display: flex; align-items: center; flex: 0 0 26px; gap: 3px; padding: 2px 9px; border-bottom: 1px solid #f3f3f3; overflow-x: auto; scrollbar-width: none; }
.board-tabs button { display: inline-flex; flex-shrink: 0; align-items: center; justify-content: center; gap: 5px; height: 20px; padding: 2px 6px; background: transparent; border: 0; border-radius: 5px; color: #777; font: inherit; font-size: 10px; cursor: pointer; white-space: nowrap; }
.board-tabs button[aria-selected=true] { color: #333; background: #efefef; }
.board-tabs svg { width: 12px; height: 12px; }.board-tabs .add-board { width: 26px; padding: 4px; }.board-tabs .add-board svg { width: 16px; height: 16px; }
.board-content { flex: 1; min-height: 0; position: relative; overflow: auto; padding: 10px 10px 85px; scrollbar-width: thin; }
.board-content.show-grid { background-image: radial-gradient(#c8ced4 1px, transparent 1px); background-size: 20px 20px; }
.empty-state { position: absolute; inset: 0 0 45px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 20px; pointer-events: none; }
.empty-icon { width: 56px; height: 48px; stroke: #c8cacb; stroke-width: .8; }.empty-icon .front-sheet { fill: #fcfcfc; }
.empty-state p { text-align: center; font-size: 9px; line-height: 1.7; color: #97999b; }
.floating-controls { position: absolute; z-index: 5; bottom: 18px; left: 50%; display: flex; flex-direction: column; align-items: center; gap: 9px; transform: translateX(-50%); max-width: calc(100% - 24px); }
.floating-controls.with-prompt { bottom: 12px; }
.floating-toolbar { display: flex; align-items: center; gap: 4px; padding: 4px; border: 1px solid #e8e9e9; border-radius: 16px; box-shadow: 0 2px 8px #00000014, 0 1px 3px #00000005; background: #fffffff2; backdrop-filter: blur(16px); }
.floating-toolbar button { display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 3px; border: 0; border-radius: 8px; color: #686e70; background: transparent; cursor: pointer; }.floating-toolbar button.active { color: #fff; background: #222625; }.floating-toolbar button[aria-pressed=true]:not(.active) { background: #e8edef; color: #20282d; }.floating-toolbar svg { width: 14px; height: 14px; }
.prompt-card { width: min(540px, max(320px, 52cqw), calc(100cqw - 30px)); padding: 8px 11px 6px; border: 1px solid #ececec; border-radius: 20px; box-shadow: 0 2px 12px #0000000a; background: #fffffff5; backdrop-filter: blur(16px); }
.prompt-card textarea { display: block; box-sizing: border-box; width: 100%; min-height: 30px; max-height: 140px; resize: vertical; padding: 0; border: 0; outline: none; background: transparent; color: #42474b; font: inherit; font-size: 10px; line-height: 1.5; }.prompt-card textarea::placeholder { color: #a3a5a6; }.prompt-card:focus-within { border-color: #c4cdd6; }
.prompt-footer { display: flex; align-items: center; gap: 8px; margin-top: 3px; }.prompt-footer button { display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; border: 0; border-radius: 50%; background: transparent; color: #555; cursor: pointer; }.prompt-footer svg { width: 18px; height: 18px; }.prompt-hint { color: #979ca0; font-size: 9px; }.prompt-footer .send-prompt { margin-left: auto; color: #fff; background: #252a2e; }.prompt-footer .send-prompt:disabled { opacity: 1; background: #d9dbdc; cursor: default; }
.widget-header { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--space-3); }
h2, p { margin: 0; }
h2 { font-size: var(--text-sm); line-height: 1.5; font-weight: 600; }
.widget-actions, .widget-meta { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); }
.widget-grid { margin-top: 12px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-5); align-items: start; }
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
.presets { position: absolute; bottom: calc(100% + 12px); display: grid; width: 280px; max-width: calc(100cqw - 32px); padding: 6px; border: 1px solid #e5e7e9; border-radius: 12px; background: #fff; box-shadow: 0 6px 30px #0002; }
.presets button { display: flex; flex-direction: column; gap: 5px; padding: 12px; border: 0; border-radius: 7px; text-align: left; background: #fff; color: #353b40; font: inherit; cursor: pointer; }.presets button:hover { background: #f4f6f8; }
.presets strong { font-size: var(--text-sm); }
.presets span { color: var(--color-text-muted); font-size: var(--text-xs); }
.viewer-message { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: var(--space-4); padding: var(--space-6); text-align: center; color: var(--color-text-muted); }
.error { color: var(--color-danger); }
.storage-error { padding: var(--space-3); border: 1px solid var(--color-danger); border-radius: var(--radius-md); color: var(--color-danger); font-size: var(--text-sm); }
@container (max-width: 760px) { .widget-grid { grid-template-columns: minmax(0, 1fr); } .widget-card.wide { grid-column: auto; } .presets { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 640px) { .board-content { padding: 8px 8px 90px; }.board-tabs { padding-inline: 5px; } }
</style>
