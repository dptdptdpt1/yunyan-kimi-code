<script setup lang="ts">
import { ref } from 'vue';

const emit = defineEmits<{
  addTemplate: [template: 'daily-finance' | 'productivity' | 'research'];
  createWithPrompt: [prompt: string];
}>();
const selectedUseCase = ref(0);
const preview = ref<string | null>(null);
const useCases = [
  { label: 'A 股盯盘', prompt: '帮我盯住 A 股大盘和自选股，每小时更新行情' },
  { label: '业务数据分析', prompt: '把店铺的收入、订单和渠道表现做成一张看板' },
  { label: '项目管理', prompt: '把项目进度、待办事项和关键节点做成一张看板' },
  { label: '每日简报', prompt: '把每天关心的新闻、日程和重要资讯做成一张看板' },
];
const templates = [
  { id: 'daily-finance', title: '每日财经', color: '#ef5367', label: 'MARKET PULSE', value: '10:15', description: '市场脉搏、指数走势与重点股票，一眼看清。', chips: ['腾讯控股', '阿里巴巴', 'NVDA'] },
  { id: 'productivity', title: '个人效率', color: '#2789e9', label: 'TODAY / FOCUS', value: '专注今天', description: '汇总待办、日程与专注计划，让每天有条不紊。', chips: ['待办清单', '番茄时钟', '本周计划'] },
  { id: 'research', title: '投研分析', color: '#a17aeb', label: 'RESEARCH / INSIGHTS', value: '研究工作台', description: '追踪财报、估值与研究线索，搭建自己的工作台。', chips: ['财报追踪', '估值对比', '研究笔记'] },
] as const;
const motif = Array.from({ length: 38 }, (_, row) => Array.from({ length: 50 }, (_, column) => {
  const radius = Math.hypot((column - 36) * .9, row - 16);
  if (radius < 5) return 'K';
  if (radius < 6) return '▲';
  if (radius < 7) return '*';
  const wave = Math.sin(column * .23 + Math.cos(row * .22) * 2.4);
  if (wave > .75) return '/';
  if (wave > .3) return row % 2 ? ')' : '(';
  return (row + column) % 3 === 0 ? '+' : ' ';
}).join(' ')).join('\n');
</script>

<template>
  <div class="onboarding" aria-label="看板入门">
    <section class="hero">
      <pre class="ascii-motif" aria-hidden="true">{{ motif }}</pre>
      <div class="hero-copy"><h1>关心的事<br><span>实时呈现</span></h1><p>行情 项目 资讯 一眼看清</p><div class="use-cases" aria-label="看板用途"><button v-for="(item, index) in useCases" :key="item.label" type="button" :aria-pressed="selectedUseCase === index" @click="selectedUseCase = index">{{ item.label }}</button></div></div>
      <button class="prompt-bubble" type="button" title="用这个想法创建小组件" @click="emit('createWithPrompt', useCases[selectedUseCase]!.prompt)">{{ useCases[selectedUseCase]!.prompt }}</button>
    </section>
    <header class="gallery-heading"><h2>搭建你的第一个看板</h2><p>挑一个喜欢的模板 点卡片预览 喜欢就添加到我的看板</p></header>
    <div class="template-grid">
      <article v-for="item in templates" :key="item.id" class="template-card" :class="[item.id, { previewing: preview === item.id }]">
        <h3><span :style="{ background: item.color }" />{{ item.title }}</h3>
        <button class="template-preview" type="button" :aria-label="`预览${item.title}`" :aria-expanded="preview === item.id" @click="preview = preview === item.id ? null : item.id">
          <div class="mini-window back-window"><span>{{ item.label }}</span><strong>{{ item.value }}</strong></div>
          <div class="mini-window middle-window"><span>{{ item.label }}</span><div class="mini-lines"><i /><i /><i /><i /></div></div>
          <div class="mini-window front-window"><div class="mini-chips"><span v-for="chip in item.chips" :key="chip">{{ chip }}</span></div><template v-if="item.id === 'daily-finance'"><div class="mini-chart"><i v-for="bar in 40" :key="bar" :style="{ height: `${18 + Math.sin(bar * .4) * 13 + bar / 2}px`, marginBottom: `${14 + Math.sin(bar * .2) * 12}px`, background: bar % 3 ? '#35ba80' : '#e97559' }" /></div><span class="mini-caption">K-STATION // DAILY</span></template><template v-else-if="item.id === 'productivity'"><strong>番茄时钟</strong><div class="mini-timer">25:00</div><div class="mini-todos">○ 整理今天的计划<br>○ 留一点时间给自己</div></template><template v-else><strong>重点研究</strong><div class="research-metrics"><span>ROE<br><b>18.5%</b></span><span>PE / TTM<br><b>24.8×</b></span></div><div class="mini-lines"><i /><i /><i /></div></template></div>
        </button>
        <p>{{ item.description }}</p><div v-if="preview === item.id" class="preview-detail"><strong>{{ item.title }}包含</strong><span>{{ item.chips.join(' · ') }}</span><span>{{ item.id === 'daily-finance' ? '五个交互组件 · 离线示例行情' : '可编辑的本地 HTML 小组件' }}</span></div>
        <button type="button" class="add-template" @click="emit('addTemplate', item.id)"><span>+</span> 添加到我的看板</button>
      </article>
    </div>
  </div>
</template>

<style scoped>
.onboarding { color: #15181b; container-type: inline-size; }
.hero { position: relative; isolation: isolate; display: flex; align-items: center; aspect-ratio: 2.12; min-height: 330px; overflow: hidden; border: 1px solid #dfe8ee; border-radius: 12px; background: linear-gradient(110deg, #def5ff 0%, #d2eefc 55%, #cce8f8 100%); }
.hero-copy { position: relative; z-index: 1; margin-left: 4%; padding: 32px 0; transform: translateY(16px); }
h1 { margin: 0; font-size: clamp(32px, 4cqw, 56px); line-height: 1.25; font-weight: 700; letter-spacing: -1.3px; }
h1 span { color: #2786d6; }
.hero-copy > p { margin: 24px 0 40px; color: #687e8b; font-size: clamp(16px, 1.55cqw, 22px); letter-spacing: .5px; }
.use-cases { display: grid; grid-template-columns: repeat(2, 176px); gap: 8px; }
.use-cases button { position: relative; height: 48px; background: #f8fafce8; border: 1px solid #edf2f7; border-radius: 10px; color: #71808c; font: inherit; font-size: 18px; cursor: pointer; }
.use-cases button[aria-pressed=true] { color: #2379bd; font-weight: 600; background: #edf7ff; border-color: #cfe6f8; }
.use-cases button[aria-pressed=true]::after { content: ''; position: absolute; bottom: -1px; left: 6px; width: 8px; height: 2px; background: #65b5e8; }
.ascii-motif { position: absolute; z-index: -1; top: 0; right: -4%; width: 72%; height: 100%; margin: 0; overflow: hidden; font: 18px/24px 'SFMono-Regular', Consolas, monospace; color: #699ebc; opacity: .42; user-select: none; mask-image: linear-gradient(90deg, transparent, #000 28%, #000); }
.prompt-bubble { position: absolute; top: 14%; right: 4%; max-width: 48%; padding: 16px 24px; color: #304c60; border: 1px solid #dceaf1; border-radius: 15px 15px 2px 15px; background: #fffffff0; box-shadow: 0 1px 4px #8eacba08; font: inherit; font-size: clamp(16px, 1.6cqw, 24px); font-weight: 600; cursor: pointer; text-align: left; line-height: 1.6; }
.prompt-bubble:hover { background: #fff; box-shadow: 0 3px 12px #7594ab22; }
.gallery-heading { margin-top: 16px; padding: 36px 42px; border: 1px solid #e4e4e5; border-radius: 12px; box-shadow: 0 0 0 1px #f7f7f7; }
h2 { margin: 0; font-size: 40px; line-height: 48px; font-weight: 600; letter-spacing: -.6px; }
.gallery-heading p { margin: 8px 0 0; font-size: 18px; color: #8a8c8f; }
.template-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin-top: 16px; }
.template-card { min-width: 0; padding: 20px 16px; border: 1px solid #e7e8eb; border-radius: 12px; background: linear-gradient(#fff, #f9fafb); overflow: hidden; }
.template-card.productivity { background: linear-gradient(#f5f7ff, #fff); }
.template-card.research { background: linear-gradient(#f9f7ff, #fff); }
h3 { display: flex; align-items: center; gap: 5px; margin: 0 0 16px; font-size: 20px; font-weight: 600; }
h3 > span { width: 10px; height: 10px; border-radius: 3px; }
.template-preview { display: block; width: 100%; height: 190px; position: relative; overflow: hidden; border: 1px solid #e7e8eb; border-radius: 9px; background: #f0f2f5; cursor: pointer; text-align: left; color: inherit; font: inherit; }
.mini-window { position: absolute; border-radius: 7px; width: 86%; height: 162px; padding: 13px; background: #0c1113; color: #c4cdcb; box-shadow: 0 4px 12px #0002; font-size: 7px; }
.back-window { left: -12%; top: 15px; transform: rotate(-9deg); }.middle-window { left: 17%; top: 8px; transform: rotate(6deg); }.front-window { left: 12%; top: 12px; transform: rotate(2deg); transition: transform .25s; background-image: linear-gradient(#22292d44 1px, transparent 1px), linear-gradient(90deg, #22292d44 1px, transparent 1px); background-size: 12px 12px; }
.template-preview:hover .front-window, .previewing .front-window { transform: translateY(-4px); }
.mini-window > span { letter-spacing: 1.4px; }.mini-window strong { display: block; margin-top: 18px; font-size: 16px; }
.mini-chips { display: flex; gap: 5px; white-space: nowrap; }.mini-chips span { padding: 4px 5px; border: 1px solid #303739; border-radius: 4px; font-size: 6px; }.mini-chips span:first-child { background: #eceeeb; color: #20272a; }
.mini-chart { height: 90px; display: flex; align-items: end; gap: 2px; }.mini-chart i { display: block; flex: 1; min-width: 1px; position: relative; }.mini-chart i::after { content: ''; position: absolute; width: 1px; height: calc(100% + 8px); top: -4px; left: 50%; background: inherit; }
.mini-caption { display: block; margin-top: 8px; color: #7c8787; font-size: 6px; }
.mini-lines { display: grid; gap: 7px; margin-top: 18px; }.mini-lines i { height: 3px; width: 85%; background: #52636666; }.mini-lines i:nth-child(2) { width: 60%; }.mini-lines i:nth-child(3) { width: 75%; }
.productivity .mini-window { background: #fcfdff; color: #2c3548; }.productivity .middle-window { background: #aacef2; }.productivity .front-window { background: #e5effc; }.productivity .mini-chips span { border-color: #cbd9ed; }.mini-timer { margin-top: 8px; font-size: 32px; font-weight: 600; letter-spacing: 2px; }.mini-todos { color: #7587a1; font-size: 8px; line-height: 2; }
.research .front-window { background-color: #171b22; }.research-metrics { display: flex; gap: 20px; margin-top: 15px; color: #8c9ba6; font-size: 7px; }.research-metrics b { color: #bbd7c9; font-size: 15px; font-weight: 400; line-height: 2; }
.template-card > p { color: #83878e; font-size: 14px; line-height: 20px; min-height: 40px; margin: 16px 0; }
.add-template { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; min-height: 36px; padding: 8px 12px; background: #fff; border: .5px solid #e0e3e7; border-radius: 8px; color: #333940; font: inherit; font-size: 14px; line-height: 20px; cursor: pointer; }.add-template:hover { background: #f0f5fb; border-color: #c5d5e9; }.add-template > span { font-size: 18px; }
.preview-detail { display: grid; gap: 6px; padding: 10px 0 14px; font-size: 14px; line-height: 20px; color: #737b84; }.preview-detail strong { color: #353f4c; }
button:focus-visible { outline: 2px solid #1d72f3; outline-offset: 2px; }
@container (max-width: 600px) { .hero { min-height: 360px; align-items: end; }.prompt-bubble { max-width: 85%; top: 20px; font-size: 12px; }.hero-copy { padding-bottom: 28px; }.hero-copy > p { margin: 12px 0 18px; }.template-grid { grid-template-columns: 1fr; }.template-preview { height: 210px; }.mini-window { width: 75%; height: 200px; }.gallery-heading { padding: 20px; }h2 { font-size: 20px; } }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
</style>
