<script setup lang="ts">
import { computed, defineComponent, h, onBeforeUnmount, ref, watch } from 'vue';

const props = defineProps<{ refreshToken?: number }>();
const now = ref(new Date());
const refreshedAt = ref(new Date());
const timer = setInterval(() => { now.value = new Date(); }, 1000);
onBeforeUnmount(() => clearInterval(timer));
watch(() => props.refreshToken, () => { refreshedAt.value = new Date(); });
const stockIndex = ref(0);
const timeframe = ref(150);
const indexSelection = ref(0);
const hovered = ref<number | null>(null);
const expanded = ref<string | null>(null);
const showSource = ref(false);
const stocks = [
  { name: '腾讯控股', price: 347.8, seed: 3 }, { name: '阿里巴巴', price: 86.4, seed: 7 },
  { name: '贵州茅台', price: 1518.6, seed: 11 }, { name: '宁德时代', price: 256.3, seed: 17 },
  { name: '中芯国际', price: 92.5, seed: 23 }, { name: 'NVDA', price: 142.8, seed: 31 },
  { name: 'AAPL', price: 237.4, seed: 43 }, { name: 'TSLA', price: 358.2, seed: 53 },
];
const indices = [
  { name: '上证', title: '上证指数', price: 3607.08, change: '+0.18%', seed: 61 },
  { name: '深证', title: '深证成指', price: 11628.31, change: '-0.24%', seed: 71 },
  { name: '恒生', title: '恒生指数', price: 23841.62, change: '+0.63%', seed: 83 },
];
const stock = computed(() => stocks[stockIndex.value]!);
const selectedIndex = computed(() => indices[indexSelection.value]!);
const digitPatterns: Record<string, string[]> = {
  '0': ['01110', '11011', '11011', '11011', '11011', '11011', '01110'],
  '1': ['00110', '01110', '00110', '00110', '00110', '00110', '01111'],
  '2': ['11110', '00011', '00011', '01110', '11000', '11000', '11111'],
  '3': ['11110', '00011', '00011', '01110', '00011', '00011', '11110'],
  '4': ['11011', '11011', '11011', '11111', '00011', '00011', '00011'],
  '5': ['11111', '11000', '11000', '11110', '00011', '00011', '11110'],
  '6': ['01110', '11000', '11000', '11110', '11011', '11011', '01110'],
  '7': ['11111', '00011', '00110', '00110', '01100', '01100', '01100'],
  '8': ['01110', '11011', '11011', '01110', '11011', '11011', '01110'],
  '9': ['01110', '11011', '11011', '01111', '00011', '00011', '01110'],
  ':': ['0', '1', '1', '0', '1', '1', '0'],
  '.': ['0', '0', '0', '0', '0', '1', '1'],
  ',': ['0', '0', '0', '0', '0', '1', '1'],
};
const DotNumber = defineComponent({
  props: { value: { type: String, required: true } },
  setup(dotProps) {
    return () => {
      let offset = 0;
      const dots = [...dotProps.value].flatMap((character) => {
        const pattern = digitPatterns[character];
        if (!pattern) return [];
        const origin = offset;
        offset += pattern[0]!.length + 1.5;
        return pattern.flatMap((row, y) => [...row].map((bit, x) => h('rect', {
          x: (origin + x) * 4, y: y * 4, width: 2.8, height: 2.8,
          fill: 'currentColor', opacity: bit === '1' ? 1 : 0.045,
        })));
      });
      return h('svg', { viewBox: `0 0 ${Math.max(1, offset * 4 - 6)} 28`, role: 'img', 'aria-label': dotProps.value, class: 'dot-number' }, dots);
    };
  },
});
function timeInZone(date: Date, timeZone: string, seconds = false): string {
  return date.toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
}
const clock = computed(() => timeInZone(now.value, 'Asia/Shanghai'));
const dateLabel = computed(() => now.value.toLocaleDateString('en-US', { timeZone: 'Asia/Shanghai', weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase());
const dateNumeric = computed(() => now.value.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).replaceAll('/', '.'));
const exchanges = computed(() => [
  { code: 'SSE', city: '上海', zone: 'Asia/Shanghai', sessions: [[570, 690], [780, 900]] },
  { code: 'HKEX', city: '香港', zone: 'Asia/Hong_Kong', sessions: [[570, 720], [780, 960]] },
  { code: 'NYSE', city: '纽约', zone: 'America/New_York', sessions: [[570, 960]] },
].map((exchange) => {
  const localTime = timeInZone(now.value, exchange.zone);
  const [hours, minutes] = localTime.split(':').map(Number);
  const weekday = now.value.toLocaleDateString('en-US', { timeZone: exchange.zone, weekday: 'short' });
  const minute = hours! * 60 + minutes!;
  return { ...exchange, localTime, open: weekday !== 'Sat' && weekday !== 'Sun' && exchange.sessions.some(([start, end]) => minute >= start! && minute < end!) };
}));
interface Candle { open: number; high: number; low: number; close: number; volume: number; date: string }
function sampleSeries(seed: number, finalPrice: number): Candle[] {
  let randomState = seed;
  const random = () => {
    randomState = (randomState * 16807) % 2147483647;
    return randomState / 2147483647;
  };
  const dates: string[] = [];
  const date = new Date('2026-12-08T00:00:00Z');
  while (dates.length < 320) {
    if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) dates.unshift(date.toISOString().slice(0, 10));
    date.setUTCDate(date.getUTCDate() - 1);
  }
  let previousClose = finalPrice * 1.65;
  const candles = dates.map((day, index) => {
    const open = previousClose * (1 + (random() - 0.5) * 0.018);
    const close = finalPrice * (1.65 - index / 320 * .65 + Math.sin(index * .057 + seed) * .16 + Math.sin(index * .19) * .06 + (random() - .5) * .055);
    previousClose = close;
    return { open, close, high: Math.max(open, close) * (1 + random() * 0.018), low: Math.min(open, close) * (1 - random() * 0.018), volume: (0.18 + random() ** 3 * 1.8) * 100000000, date: day };
  });
  const scale = finalPrice / candles.at(-1)!.close;
  return candles.map((candle) => ({ ...candle, open: candle.open * scale, high: candle.high * scale, low: candle.low * scale, close: candle.close * scale }));
}
function projectChart(series: Candle[], count: number) {
  const visible = series.slice(-count);
  const high = Math.max(...visible.map((candle) => candle.high));
  const low = Math.min(...visible.map((candle) => candle.low));
  const range = high - low;
  const y = (price: number) => 16 + (high - price) / range * 282;
  const step = 560 / count;
  const maxVolume = Math.max(...visible.map((candle) => candle.volume));
  const candles = visible.map((candle, index) => ({ ...candle, x: 8 + (index + 0.5) * step, top: y(Math.max(candle.open, candle.close)), height: Math.max(1, Math.abs(y(candle.open) - y(candle.close))), highY: y(candle.high), lowY: y(candle.low), volumeHeight: candle.volume / maxVolume * 70, color: candle.close >= candle.open ? '#ed654b' : '#32bd78' }));
  const movingAverage = (period: number) => visible.map((_, index) => {
    const end = series.length - count + index + 1;
    const average = series.slice(Math.max(0, end - period), end).reduce((sum, candle) => sum + candle.close, 0) / Math.min(period, end);
    return `${8 + (index + 0.5) * step},${y(average)}`;
  }).join(' ');
  return { candles, width: Math.max(0.7, step * 0.65), ma5: movingAverage(5), ma20: movingAverage(20), levels: [high, high - range / 3, high - range * 2 / 3, low] };
}
const stockSeries = computed(() => sampleSeries(stock.value.seed, stock.value.price));
const indexSeries = computed(() => sampleSeries(selectedIndex.value.seed, selectedIndex.value.price));
const mainChart = computed(() => projectChart(stockSeries.value, timeframe.value));
const indexChart = computed(() => projectChart(indexSeries.value, 60));
const chartPanels = computed(() => [
  { id: 'stock', title: `K-STATION // ${stock.value.name} · DAILY`, chart: mainChart.value },
  { id: 'index', title: `INDEX TAPE // ${selectedIndex.value.title} · DAILY`, chart: indexChart.value },
]);
const currentCandle = computed(() => mainChart.value.candles[hovered.value ?? mainChart.value.candles.length - 1]!);
watch([stockIndex, timeframe], () => { hovered.value = null; });
function inspectCandle(event: PointerEvent): void {
  const rect = (event.currentTarget as SVGSVGElement).getBoundingClientRect();
  hovered.value = Math.max(0, Math.min(timeframe.value - 1, Math.floor(((event.clientX - rect.left) / rect.width * 600 - 8) / 560 * timeframe.value)));
}
function inspectWithKeyboard(event: KeyboardEvent): void {
  if (event.key === 'Escape') { hovered.value = null; return; }
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  hovered.value = Math.max(0, Math.min(timeframe.value - 1, (hovered.value ?? timeframe.value - 1) + (event.key === 'ArrowLeft' ? -1 : 1)));
}
const ticks = Array.from({ length: 30 }, (_, index) => {
  const angle = Math.PI + index / 29 * Math.PI;
  return { x1: 150 + Math.cos(angle) * 114, y1: 151 + Math.sin(angle) * 114, x2: 150 + Math.cos(angle) * 123, y2: 151 + Math.sin(angle) * 123, color: index < 12 ? '#32bd78' : index < 20 ? '#c8a85c' : '#df6350', active: index < 12 };
});
const sparkBars = Array.from({ length: 30 }, (_, index) => 4 + Math.sin(index * 0.43) ** 2 * 8 + Math.cos(index * 0.7) ** 2 * (index > 20 ? 15 : 5));
const heatStocks = [
  { name: '工商银行', change: -1.18, weight: 6 }, { name: '中国石油', change: -0.95, weight: 6 },
  { name: '贵州茅台', change: 0.82, weight: 4 }, { name: '宁德时代', change: -1.62, weight: 5 },
  { name: '招商银行', change: -0.46, weight: 3 }, { name: '中国平安', change: 0.35, weight: 4 },
  { name: '比亚迪', change: 1.24, weight: 5 }, { name: '中国移动', change: -0.28, weight: 3 },
];
const heatSelection = ref<string | null>(null);
</script>

<template>
  <div class="finance-board" :class="{ 'has-expanded': expanded }" aria-label="每日财经看板">
    <article v-show="!expanded" class="terminal market-pulse" aria-label="市场时钟">
      <header class="terminal-title">MARKET PULSE <i /></header>
      <div class="clock-line"><DotNumber :value="clock" /><div class="activity" aria-hidden="true"><span v-for="cell in 48" :key="cell" :class="{ lit: (cell * 7 + now.getSeconds()) % 13 < 4 }" /></div></div>
      <p class="date-line">{{ dateLabel }} · CST +8</p>
      <div class="exchange-list" title="按常规交易时段计算，未计节假日及临时休市">
        <div v-for="exchange in exchanges" :key="exchange.code" class="exchange-row"><span class="status-dot" :class="{ open: exchange.open }" /><b>{{ exchange.code }}</b><span class="city">{{ exchange.city }}</span><span :class="{ 'exchange-open': exchange.open }">{{ exchange.open ? 'OPEN' : 'CLOSED' }}</span><time>{{ exchange.localTime }}</time></div>
      </div>
      <span class="session-note">常规交易时段 · 未计节假日</span>
    </article>
    <article v-show="!expanded" class="terminal temperature" aria-label="A股市场温度">
      <header class="terminal-title">A股市场温度 // 三指数动量 <i /></header>
      <svg class="gauge" viewBox="0 0 300 170" role="img" aria-label="市场温度 40，谨慎">
        <line v-for="(tick, index) in ticks" :key="index" v-bind="{ x1: tick.x1, y1: tick.y1, x2: tick.x2, y2: tick.y2 }" :stroke="tick.color" :opacity="tick.active ? 1 : .16" stroke-width="4" />
        <line x1="150" y1="151" x2="115" y2="43" stroke="#e9e9e3" stroke-width="2" /><rect x="147" y="148" width="6" height="6" fill="#f0f0e9" />
        <text x="25" y="164">0 冷</text><text x="252" y="164">100 热</text>
      </svg>
      <div class="temperature-value"><DotNumber value="40" /><span>谨慎 · 沪深创</span><time>{{ dateNumeric }}</time></div>
      <svg class="temperature-bars" viewBox="0 0 300 38" preserveAspectRatio="none" aria-label="30日示例动量"><rect v-for="(height, index) in sparkBars" :key="index" :x="index * 10" :y="38 - height" width="8" :height="height" :fill="index === 29 ? '#32bd78' : '#525657'" /></svg>
    </article>
    <article v-for="panel in chartPanels" v-show="!expanded || expanded === panel.id" :key="panel.id" class="terminal chart-panel" :class="[panel.id === 'stock' ? 'k-station' : 'index-tape', { expanded: expanded === panel.id }]" :aria-label="panel.id === 'stock' ? '个股K线' : '指数行情'">
      <header class="terminal-title"><span><i /> {{ panel.title }}</span><div v-if="panel.id === 'stock'" class="panel-actions"><button type="button" :aria-label="expanded ? '收起K线' : '展开K线'" @click="expanded = expanded ? null : panel.id">⛶</button><button type="button" aria-label="行情数据说明" :aria-expanded="showSource" @click="showSource = !showSource">···</button></div></header>
      <div v-if="showSource && panel.id === 'stock'" class="source-popover" role="status">离线演示 · 行情为虚构样例，非实时数据。刷新不会获取新行情。</div>
      <template v-if="panel.id === 'stock'">
        <div class="price-heading"><DotNumber :value="stock.price.toFixed(2)" /></div>
        <div class="chart-controls"><div class="stock-switcher" aria-label="选择股票"><button v-for="(item, index) in stocks" :key="item.name" type="button" :aria-pressed="stockIndex === index" @click="stockIndex = index">{{ item.name }}</button></div><div class="timeframes" aria-label="K线周期"><button v-for="days in [60, 150, 300]" :key="days" type="button" :aria-pressed="timeframe === days" @click="timeframe = days">{{ days }}D</button></div></div>
        <div class="ohlc" aria-live="polite"><span>{{ currentCandle.date }}</span><span>开 {{ currentCandle.open.toFixed(2) }}</span><span>高 {{ currentCandle.high.toFixed(2) }}</span><span>低 {{ currentCandle.low.toFixed(2) }}</span><span>收 {{ currentCandle.close.toFixed(2) }}</span><span>量 {{ (currentCandle.volume / 10000).toFixed(0) }}万</span></div>
      </template>
      <div v-else class="index-controls"><div class="stock-switcher" aria-label="选择指数"><button v-for="(item, index) in indices" :key="item.name" type="button" :aria-pressed="indexSelection === index" @click="indexSelection = index">{{ item.name }}</button></div><DotNumber :value="selectedIndex.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })" /><span :class="selectedIndex.change.startsWith('-') ? 'falling' : 'rising'">{{ selectedIndex.change.startsWith('-') ? '▼' : '▲' }}{{ selectedIndex.change.slice(1) }}</span></div>
      <svg :key="panel.id === 'stock' ? `${stockIndex}-${timeframe}` : indexSelection" class="candle-chart" viewBox="0 0 600 400" preserveAspectRatio="none" :tabindex="panel.id === 'stock' ? 0 : undefined" role="img" :aria-label="`${panel.title}，${panel.chart.candles.length}日离线示例${panel.id === 'stock' ? '，左右方向键查看逐日行情' : ''}`" @pointermove="panel.id === 'stock' && inspectCandle($event)" @pointerleave="hovered = null" @keydown="panel.id === 'stock' && inspectWithKeyboard($event)">
        <g class="chart-axis"><g v-for="(level, index) in panel.chart.levels" :key="index"><line x1="4" x2="598" :y1="16 + index * 94" :y2="16 + index * 94" /><text x="597" :y="12 + index * 94" text-anchor="end">{{ level.toFixed(2) }}</text></g></g>
        <g v-for="(candle, index) in panel.chart.candles" :key="index" :fill="candle.color" :stroke="candle.color"><line :x1="candle.x" :x2="candle.x" :y1="candle.highY" :y2="candle.lowY" stroke-width=".8" /><rect :x="candle.x - panel.chart.width / 2" :y="candle.top" :width="panel.chart.width" :height="candle.height" stroke="none" /><rect :x="candle.x - panel.chart.width / 2" :y="388 - candle.volumeHeight" :width="panel.chart.width" :height="candle.volumeHeight" stroke="none" opacity=".48" /></g>
        <polyline :points="panel.chart.ma5" fill="none" stroke="#b5b8ae" stroke-width=".8" opacity=".72" /><polyline :points="panel.chart.ma20" fill="none" stroke="#929797" stroke-width=".8" stroke-dasharray="2 2" />
        <g v-if="panel.id === 'stock' && hovered !== null" class="crosshair"><line :x1="currentCandle.x" :x2="currentCandle.x" y1="0" y2="390" /><line x1="0" x2="600" :y1="currentCandle.top" :y2="currentCandle.top" /></g>
        <g class="chart-dates"><text x="8" y="316">{{ panel.chart.candles[0]?.date.slice(2) }}</text><text x="280" y="316">{{ panel.chart.candles[Math.floor(panel.chart.candles.length / 2)]?.date.slice(2) }}</text><text x="590" y="316" text-anchor="end">{{ panel.chart.candles.at(-1)?.date.slice(2) }}</text></g>
      </svg>
      <footer class="chart-footer"><span>— MA5 · · · MA20 · 下栏成交量</span><span>{{ panel.chart.candles[0]?.date.replaceAll('-', '.') }} — 2026.12.08 · {{ panel.chart.candles.length }}D</span></footer>
    </article>
    <article v-show="!expanded" class="terminal heat-wall" aria-label="A股权重热力图">
      <header class="terminal-title"><span><i /> HEAT WALL // A股权重</span><time>UPD {{ timeInZone(refreshedAt, 'Asia/Shanghai', true) }}</time></header>
      <div class="heat-grid"><button v-for="item in heatStocks" :key="item.name" type="button" :class="{ positive: item.change > 0, selected: heatSelection === item.name }" :style="{ gridColumn: `span ${item.weight}`, '--heat-opacity': .2 + Math.abs(item.change) * .17 }" :aria-label="`${item.name} ${item.change}% 离线示例`" :aria-pressed="heatSelection === item.name" @click="heatSelection = heatSelection === item.name ? null : item.name"><span>{{ item.name }}</span><b>{{ item.change > 0 ? '+' : '' }}{{ item.change.toFixed(2) }}%</b></button></div>
      <footer class="chart-footer"><span>{{ heatSelection ?? 'A-SHARE HEAVYWEIGHTS' }}</span><span>跌 <span class="heat-scale" /> 涨</span></footer>
    </article>
    <p class="demo-note">离线演示 · 行情为虚构样例，非实时数据 · 时钟实时更新</p>
  </div>
</template>

<style scoped>
.finance-board { container-type: inline-size; display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); grid-template-rows: repeat(2, max(260px, calc((100cqw - 32px) * 5 / 18))) max(360px, calc((100cqw - 16px) * 5 / 12)) auto; gap: 16px; color: #c9cdcb; font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', monospace; }
.terminal { position: relative; min-width: 0; overflow: hidden; border: 1px solid #292c2c; border-radius: 16px; padding: 24px 20px 16px; background-color: #0c0c0c; background-image: linear-gradient(#191c1f88 1px, transparent 1px), linear-gradient(90deg, #191c1f88 1px, transparent 1px); background-size: 28px 28px; }
.terminal-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 16px; color: #8c9191; font-size: 12px; font-weight: 400; letter-spacing: 1.5px; white-space: nowrap; }
.terminal-title > span { overflow: hidden; text-overflow: ellipsis; }
i { display: inline-block; width: 5px; height: 5px; margin-right: 4px; background: #ef674f; vertical-align: middle; flex-shrink: 0; }
.market-pulse { grid-column: 1 / 3; grid-row: 1; }
.clock-line { display: flex; align-items: end; gap: 16px; margin-top: 20px; }
.dot-number { display: block; overflow: visible; width: 100%; height: auto; }
.clock-line > .dot-number { flex: 1; min-width: 0; color: #d5d8d2; }
.activity { flex: 0 0 22%; display: grid; grid-template-columns: repeat(6, 1fr); gap: 2px; }
.activity span { aspect-ratio: 1; background: #242727; transition: background .2s; }
.activity span.lit { background: #7a7e79; }
.date-line { color: #999f9d; font-size: 12px; letter-spacing: 1.7px; margin: 16px 0; }
.exchange-list { display: grid; gap: 0; }
.exchange-row { display: grid; grid-template-columns: 8px 68px 1fr 72px 48px; gap: 10px; align-items: center; min-height: 50px; border-top: 1px solid #252525; font-size: 14px; letter-spacing: 1px; color: #777e7c; }
.exchange-row b { color: #c9cdcb; font-weight: 400; }
.exchange-row time { font-size: 12px; color: #656c6a; }
.exchange-open { color: #e3e7e2; }
.status-dot { width: 6px; height: 6px; background: #414747; }
.status-dot.open { background: #32bd78; box-shadow: 0 0 6px #32bd7833; }
.session-note { position: absolute; bottom: 6px; right: 12px; color: #676d6b; font-size: 7px; letter-spacing: .5px; }
.temperature { grid-column: 1 / 3; grid-row: 2; display: flex; flex-direction: column; }
.gauge { width: 100%; min-height: 0; flex: 1; margin-top: 10px; }
.gauge text { font-size: 7px; fill: #777f7a; }
.temperature-value { display: flex; align-items: center; gap: 10px; color: #32bd78; margin-top: -2px; }
.temperature-value .dot-number { width: 55px; }
.temperature-value span { font-size: 9px; letter-spacing: 1px; }
.temperature-value time { margin-left: auto; color: #787e7b; font-size: 8px; }
.temperature-bars { height: 32px; width: 100%; margin-top: 8px; flex-shrink: 0; }
.k-station { grid-column: 3 / 7; grid-row: 1 / 3; }
.chart-panel { display: flex; flex-direction: column; }
.panel-actions { display: flex; gap: 4px; position: absolute; right: 10px; top: 10px; opacity: 0; transition: opacity .15s; }
.chart-panel:hover .panel-actions, .panel-actions:focus-within { opacity: 1; }
.panel-actions button { width: 23px; height: 23px; border: 0; border-radius: 7px; color: #444; background: #fff; cursor: pointer; }
.price-heading { position: absolute; right: 16px; top: 19px; width: 100px; color: #c7cbc6; }
.k-station > .terminal-title { padding-right: 112px; }
.chart-controls { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: 16px; }
.stock-switcher, .timeframes { display: flex; gap: 3px; flex-wrap: wrap; }
.stock-switcher button, .timeframes button { font: inherit; font-size: 12px; color: #727a78; border: 1px solid #262b2c; border-radius: 7px; padding: 10px 8px; background: transparent; cursor: pointer; white-space: nowrap; transition: color .15s, background .15s; }
.stock-switcher button[aria-pressed=true] { background: #f1f3ef; color: #202623; border-color: #f1f3ef; }
.stock-switcher button:hover { color: #eee; border-color: #777; }
.stock-switcher button[aria-pressed=true]:hover { color: #202623; }
.timeframes { flex-shrink: 0; }
.timeframes button { border-color: transparent; font-size: 11px; letter-spacing: 1px; padding-inline: 8px; border-radius: 0; }
.timeframes button[aria-pressed=true] { color: #f0f0e9; border-bottom-color: #e4684b; }
.ohlc { display: flex; gap: 9px; flex-wrap: wrap; color: #b3bab6; font-size: 11px; letter-spacing: .5px; margin: 14px 0 4px; min-height: 10px; }
.candle-chart { animation: chart-appear .22s ease-out; flex: 1; width: 100%; min-height: 0; overflow: hidden; }
.candle-chart:focus-visible { outline-offset: -2px; }
.chart-axis line { stroke: #22292a; stroke-width: .5; }
.chart-axis text, .chart-dates text { fill: #747b77; font-size: 7px; }
.crosshair line { stroke: #b4b9af; stroke-width: .7; stroke-dasharray: 3 3; }
.chart-footer { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 4px; padding-top: 9px; color: #737b77; font-size: 10px; letter-spacing: 1px; border-top: 1px solid #252b29; }
.heat-wall { grid-column: 1 / 4; grid-row: 3; display: flex; flex-direction: column; }
.heat-wall time { font-size: 7px; letter-spacing: 1px; }
.heat-grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); grid-template-rows: 1.25fr 1fr 1fr; flex: 1; gap: 1px; margin: 15px 0 9px; }
.heat-grid button { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; padding: 8px 2px; border: 1px solid transparent; background: rgb(64 150 96 / var(--heat-opacity)); color: #ccdace; font: inherit; font-size: 9px; cursor: pointer; }
.heat-grid button.positive { background: rgb(190 76 61 / var(--heat-opacity)); color: #e7cdc6; }
.heat-grid button:hover, .heat-grid button.selected { border-color: #a9b8ad; filter: brightness(1.3); }
.heat-grid b { font-weight: 400; font-size: 8px; }
.heat-scale { display: inline-block; width: 45px; height: 5px; background: linear-gradient(90deg, #39714b, #26312a, #943e33); }
.index-tape { grid-column: 4 / 7; grid-row: 3; }
.index-controls { display: flex; align-items: center; gap: 8px; margin: 12px 0 10px; }
.index-controls .dot-number { width: 110px; margin-left: auto; }
.index-controls > span { white-space: nowrap; font-size: 8px; }
.rising { color: #ed654b; }.falling { color: #32bd78; }
.demo-note { grid-column: 1 / -1; margin: 0; color: #8d9290; font-size: 10px; text-align: right; }
.source-popover { position: absolute; top: 40px; right: 10px; z-index: 2; max-width: 250px; padding: 12px; border: 1px solid #424b46; border-radius: 8px; background: #161c19; font-size: 11px; line-height: 1.7; }
.finance-board.has-expanded { grid-template-rows: minmax(500px, 80vh) auto; }
.chart-panel.expanded { grid-column: 1 / -1; grid-row: 1; }
button:focus-visible, svg:focus-visible { outline: 2px solid #99c7ff; outline-offset: 3px; }
@container (max-width: 720px) { .chart-controls { align-items: start; flex-direction: column; }.exchange-row { grid-template-columns: 5px 36px 1fr 42px; gap: 5px; }.exchange-row .city { display: none; }.activity { display: none; }.temperature-value { flex-wrap: wrap; }.index-controls { flex-wrap: wrap; }.index-controls .dot-number { width: 90px; }.price-heading { width: 75px; }.terminal { padding-inline: 10px; } }
@media (max-width: 620px) { .finance-board { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: 230px 450px 280px 280px auto; }.market-pulse { grid-column: 1; grid-row: 1; }.temperature { grid-column: 2; grid-row: 1; }.k-station { grid-column: 1 / -1; grid-row: 2; }.heat-wall { grid-column: 1 / -1; grid-row: 3; }.index-tape { grid-column: 1 / -1; grid-row: 4; }.chart-controls { flex-direction: row; }.terminal-title { letter-spacing: .6px; }.temperature-value time { display: none; } }
@keyframes chart-appear { from { opacity: .25; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition: none !important; animation: none !important; } }
</style>
