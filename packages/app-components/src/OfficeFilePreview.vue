<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch, type CSSProperties } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Cell, Row, Workbook } from 'exceljs';
import { FILE_PREVIEW_MAX_BYTES, type FileData } from '@moonshot-ai/app-core/client';
import { Icon, IconButton, Spinner, Tooltip } from '@moonshot-ai/app-ui';
import { createDocxPreviewHtml, docxPageWidth } from './lib/docxPreview';
import { formatSpreadsheetNumber } from './lib/spreadsheetFormat';
import OfficePreviewToolbar from './OfficePreviewToolbar.vue';

const props = defineProps<{ file: FileData; blob?: Blob }>();
const { t } = useI18n();
const loading = ref(false);
const error = ref('');
const documentHtml = ref('');
const documentWidth = ref(0);
const documentZoom = ref<number | 'fit'>('fit');
const documentViewport = ref<HTMLElement>();
const viewportSize = ref({ width: 0, height: 0 });
let viewportObserver: ResizeObserver | undefined;
const documentGutter = 32;
const fitScale = computed(() => viewportSize.value.width && documentWidth.value
  ? Math.min(1, viewportSize.value.width / (documentWidth.value + documentGutter)) : 1);
const documentScale = computed(() => documentZoom.value === 'fit' ? fitScale.value : documentZoom.value / 100);
const documentFrameStyle = computed<CSSProperties>(() => {
  const scale = documentScale.value;
  if (!viewportSize.value.width || scale === 1) return {};
  return {
    width: `${viewportSize.value.width / scale}px`, height: `${viewportSize.value.height / scale}px`,
    transform: `scale(${scale})`, transformOrigin: '0 0',
  };
});
const documentZoomLabel = computed(() => Math.round(documentScale.value * 100));

function zoomDocument(step: number) {
  documentZoom.value = Math.min(200, Math.max(25, Math.round((documentScale.value * 100 + step) / 25) * 25));
}

watch(documentViewport, (element) => {
  viewportObserver?.disconnect();
  viewportObserver = undefined;
  if (!element || typeof ResizeObserver !== 'function') return;
  viewportObserver = new ResizeObserver(([entry]) => {
    if (entry) viewportSize.value = { width: entry.contentRect.width, height: entry.contentRect.height };
  });
  viewportObserver.observe(element);
});
const workbook = shallowRef<Workbook>();
const sheetIndex = ref(0);
const page = ref(0);
const rowsPerPage = 100;
const columnLimit = 100;
let generation = 0;
let loadedPath = '';
let selectedSheetName: string | undefined;

const sheets = computed(() => workbook.value?.worksheets.filter((sheet) => sheet.state === 'visible') ?? []);
const sheet = computed(() => sheets.value[sheetIndex.value]);
const pageCount = computed(() => Math.max(1, Math.ceil((sheet.value?.rowCount ?? 0) / rowsPerPage)));
const columns = computed(() => Array.from({ length: Math.min(sheet.value?.columnCount ?? 0, columnLimit) }, (_, index) => sheet.value!.getColumn(index + 1)));
const columnWidths = computed(() => columns.value.map((column) => Math.max(24, Math.round((column.width ?? 8.43) * 7 + 5))));
const tableWidth = computed(() => 40 + columnWidths.value.reduce((total, width) => total + width, 0));
const mergedCells = computed(() => {
  const cells = new Map<string, { rowspan: number; colspan: number; hidden: boolean }>();
  if (!sheet.value) return cells;
  const firstRow = page.value * rowsPerPage + 1;
  const lastRow = firstRow + rowsPerPage - 1;
  for (const range of sheet.value.model.merges) {
    const [start, end] = range.split(':');
    if (!start || !end) continue;
    const from = sheet.value.getCell(start);
    const to = sheet.value.getCell(end);
    const top = Math.max(Number(from.row), firstRow);
    const bottom = Math.min(Number(to.row), lastRow);
    const left = Number(from.col);
    const right = Math.min(Number(to.col), columnLimit);
    for (let row = top; row <= bottom; row++) {
      for (let col = left; col <= right; col++) {
        cells.set(`${row}:${col}`, { rowspan: bottom - top + 1, colspan: right - left + 1, hidden: row !== top || col !== left });
      }
    }
  }
  return cells;
});
const rows = computed(() => {
  if (!sheet.value) return [];
  const first = page.value * rowsPerPage + 1;
  const last = Math.min(sheet.value.rowCount, first + rowsPerPage - 1);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => sheet.value!.getRow(first + index));
});

function cellText(cell: Cell): string {
  const value = cell.value;
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'number') return formatSpreadsheetNumber(value, cell.numFmt);
  if (typeof value !== 'object') return String(value);
  if ('richText' in value) return value.richText.map((part) => part.text).join('');
  if ('hyperlink' in value) return value.text;
  if ('error' in value) return value.error;
  if (value.result === undefined || value.result === null) return t('filePreview.office.uncachedFormula');
  if (value.result instanceof Date) return value.result.toISOString().slice(0, 10);
  if (typeof value.result === 'object') return value.result.error;
  if (typeof value.result === 'number') return formatSpreadsheetNumber(value.result, cell.numFmt);
  return String(value.result);
}

function spillsIntoNext(row: Row, column: number): boolean {
  const cell = row.getCell(column);
  const horizontal = cell.alignment?.horizontal;
  if (cell.alignment?.wrapText || isNumericCell(cell) || (horizontal && horizontal !== 'left') || !cellText(cell)) return false;
  if (mergedCells.value.has(`${row.number}:${column}`) || column >= columns.value.length) return false;
  const next = row.getCell(column + 1);
  return !mergedCells.value.has(`${row.number}:${column + 1}`) && !cellText(next);
}

function isNumericCell(cell: Cell): boolean {
  const value = cell.value;
  return typeof value === 'number' || (typeof value === 'object' && value !== null && 'result' in value && typeof value.result === 'number');
}

function color(argb?: string): string | undefined {
  return argb && /^[a-f\d]{8}$/i.test(argb) ? `#${argb.slice(2)}` : undefined;
}

function cellStyle(cell: Cell): CSSProperties {
  const font = cell.font ?? {};
  const fill = cell.fill;
  return {
    color: color(font.color?.argb),
    backgroundColor: fill?.type === 'pattern' && fill.pattern === 'solid' ? color(fill.fgColor?.argb) : undefined,
    fontWeight: font.bold ? 'bold' : undefined,
    fontStyle: font.italic ? 'italic' : undefined,
    textDecoration: font.strike ? 'line-through' : font.underline ? 'underline' : undefined,
    fontSize: font.size ? `${Math.min(72, Math.max(8, font.size))}pt` : undefined,
    textAlign: cell.alignment?.horizontal === 'center' ? 'center' : cell.alignment?.horizontal === 'right' ? 'right'
      : cell.alignment?.horizontal === 'left' ? 'left' : isNumericCell(cell) ? 'right' : 'left',
    whiteSpace: cell.alignment?.wrapText ? 'pre-wrap' : 'pre',
  };
}

watch(sheetIndex, () => { page.value = 0; if (sheet.value) selectedSheetName = sheet.value.name; });
watch(() => [props.file, props.blob] as const, async () => {
  const current = ++generation;
  const samePath = loadedPath === props.file.path;
  const previousSheet = samePath ? selectedSheetName : undefined;
  loadedPath = props.file.path;
  if (!samePath) documentZoom.value = 'fit';
  loading.value = true;
  error.value = '';
  documentHtml.value = '';
  documentWidth.value = 0;
  workbook.value = undefined;
  sheetIndex.value = 0;
  page.value = 0;
  try {
    if (props.file.size > FILE_PREVIEW_MAX_BYTES || (props.blob?.size ?? 0) > FILE_PREVIEW_MAX_BYTES) throw new Error(t('filePreview.errors.tooLarge'));
    if (!props.blob && props.file.encoding !== 'base64') throw new Error(t('filePreview.office.invalidBinary'));
    const data = props.blob
      ? Uint8Array.from(new Uint8Array(await props.blob.arrayBuffer())).buffer
      : Uint8Array.from(atob(props.file.content), (character) => character.charCodeAt(0)).buffer;
    if (current !== generation) return;
    if (/\.docx$/i.test(props.file.path) || props.file.mime.endsWith('wordprocessingml.document')) {
      const { renderAsync } = await import('docx-preview');
      const inertDocument = document.implementation.createHTMLDocument('');
      const container = inertDocument.createElement('div');
      await renderAsync(data, container, undefined, {
        useBase64URL: true, renderAltChunks: false, ignoreFonts: true,
        ignoreWidth: false, ignoreHeight: false, renderComments: false,
      });
      if (current !== generation) return;
      documentWidth.value = docxPageWidth(container);
      documentHtml.value = createDocxPreviewHtml(container);
    } else {
      const { default: ExcelJS } = await import('exceljs');
      const loaded = new ExcelJS.Workbook();
      await loaded.xlsx.load(data);
      if (current !== generation) return;
      workbook.value = loaded;
      sheetIndex.value = Math.max(0, sheets.value.findIndex(sheet => sheet.name === previousSheet));
      selectedSheetName = sheets.value[sheetIndex.value]?.name;
    }
  } catch (reason) {
    if (current === generation) error.value = reason instanceof Error ? reason.message : String(reason);
  } finally {
    if (current === generation) loading.value = false;
  }
}, { immediate: true });
onScopeDispose(() => { generation += 1; viewportObserver?.disconnect(); });
</script>

<template>
  <div class="office-preview" data-panel-content>
    <div v-if="loading" class="office-status" role="status"><Spinner size="md" /><span>{{ t('filePreview.loading') }}</span></div>
    <div v-else-if="error" class="office-status office-status--error" role="alert">
      <Icon name="alert-triangle" size="lg" />
      <strong>{{ t('filePreview.office.failed') }}</strong>
      <span>{{ t('filePreview.office.failedHint') }}</span>
      <code class="office-status-detail">{{ error }}</code>
    </div>
    <template v-else>
      <div v-if="documentHtml" ref="documentViewport" class="office-document-viewport">
        <iframe class="office-document" sandbox="" :srcdoc="documentHtml" :title="file.path" :style="documentFrameStyle" />
        <OfficePreviewToolbar :notice="t('filePreview.office.documentPreview')" :zoom="documentZoomLabel" :min-zoom="25" @zoom-out="zoomDocument(-25)" @zoom-in="zoomDocument(25)" @fit="documentZoom = 'fit'" />
      </div>
      <template v-else-if="workbook">
        <div v-if="!sheet || !rows.length" class="office-status">{{ t('filePreview.office.emptySheet') }}</div>
        <div v-else class="office-grid">
          <table :style="{ width: `${tableWidth}px` }">
            <colgroup><col class="office-row-head" /><col v-for="(width, index) in columnWidths" :key="index" :style="{ width: `${width}px` }" /></colgroup>
            <thead><tr><th class="office-corner"></th><th v-for="column in columns" :key="column.number">{{ column.letter }}</th></tr></thead>
            <tbody><tr v-for="row in rows" :key="row.number">
              <th>{{ row.number }}</th>
              <template v-for="column in columns" :key="column.number">
                <td v-if="!mergedCells.get(`${row.number}:${column.number}`)?.hidden"
                  :rowspan="mergedCells.get(`${row.number}:${column.number}`)?.rowspan"
                  :colspan="mergedCells.get(`${row.number}:${column.number}`)?.colspan"
                  :class="{ 'office-spill': spillsIntoNext(row, column.number) }"
                  :style="cellStyle(row.getCell(column.number))">{{ cellText(row.getCell(column.number)) }}</td>
              </template>
            </tr></tbody>
          </table>
        </div>
        <div class="office-sheetbar">
          <div class="office-sheet-tabs" role="tablist" :aria-label="t('filePreview.office.worksheet')">
            <button v-for="(item, index) in sheets" :key="item.id" type="button" role="tab" class="office-sheet-tab" :aria-selected="index === sheetIndex" @click="sheetIndex = index">{{ item.name }}</button>
          </div>
          <span v-if="(sheet?.columnCount ?? 0) > columnLimit" class="office-sheet-meta">{{ t('filePreview.office.columnLimit', { count: columnLimit }) }}</span>
          <div v-if="pageCount > 1" class="office-sheet-pager">
            <IconButton size="sm" :label="t('filePreview.office.previous')" :tooltip="t('filePreview.office.previous')" :disabled="page === 0" @click="page--"><Icon name="chevron-left" size="sm" /></IconButton>
            <span aria-live="polite">{{ t('filePreview.office.page', { current: page + 1, total: pageCount }) }}</span>
            <IconButton size="sm" :label="t('filePreview.office.next')" :tooltip="t('filePreview.office.next')" :disabled="page + 1 >= pageCount" @click="page++"><Icon name="chevron-right" size="sm" /></IconButton>
          </div>
          <Tooltip :text="t('filePreview.office.basicPreview')" placement="top" :max-width="300">
            <span class="office-sheet-note" tabindex="0" :aria-label="t('filePreview.office.basicPreview')"><Icon name="info" size="sm" /></span>
          </Tooltip>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.office-preview { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0; overflow: hidden; font-family: var(--font-ui, var(--font-sans)); }
.office-status { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 32px; color: var(--color-text-secondary); font-size: 13px; line-height: 20px; text-align: center; overflow-wrap: anywhere; }
.office-status > span { max-width: 360px; }
.office-status--error :deep(svg) { color: var(--color-text-faint, var(--color-text-secondary)); }
.office-status strong { color: var(--color-text); font-size: 14px; font-weight: 550; }
.office-status-detail { max-width: 420px; margin-top: 4px; padding: 8px 12px; border-radius: 8px; background: var(--color-hover); color: var(--color-text-secondary); font: 11px/16px var(--font-mono, monospace); text-align: left; overflow-wrap: anywhere; }
.office-document-viewport { position: relative; flex: 1; min-height: 0; overflow: hidden; background: #f6f7f9; }
.office-document { display: block; width: 100%; height: 100%; border: 0; background: #f6f7f9; }
.office-grid { flex: 1; min-height: 0; overflow: auto; background: #fff; color: #1f2328; }
table { table-layout: fixed; border-collapse: separate; border-spacing: 0; font-size: 12.5px; line-height: 18px; font-variant-numeric: tabular-nums; }
.office-row-head { width: 40px; }
td { padding: 4px 8px; border-right: 1px solid #e6e8eb; border-bottom: 1px solid #e6e8eb; overflow: hidden; text-overflow: ellipsis; vertical-align: middle; }
th { position: sticky; left: 0; z-index: 1; padding: 3px 4px; border-right: 1px solid #dfe2e6; border-bottom: 1px solid #dfe2e6; background: #f7f8fa; color: #6b7280; font-size: 11px; font-weight: 500; text-align: center; }
td.office-spill { overflow: visible; text-overflow: clip; }
thead th { top: 0; z-index: 2; }
thead th.office-corner { z-index: 3; }
.office-sheetbar { display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 8px; border-top: 1px solid var(--color-line); background: var(--color-surface, var(--color-bg)); font-size: 12px; color: var(--color-text-secondary); }
.office-sheet-tabs { display: flex; flex: 1; min-width: 0; gap: 2px; overflow-x: auto; scrollbar-width: none; }
.office-sheet-tab { flex: none; max-width: 160px; padding: 6px 12px; overflow: hidden; border: 0; border-radius: 6px; background: transparent; color: var(--color-text-secondary); font: inherit; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.office-sheet-tab:hover { background: var(--color-hover); color: var(--color-text); }
.office-sheet-tab[aria-selected='true'] { background: var(--color-hover); color: var(--color-text); font-weight: 550; box-shadow: inset 0 -2px 0 var(--color-accent); }
.office-sheet-meta { flex: none; max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.office-sheet-pager { display: inline-flex; flex: none; align-items: center; gap: 2px; font-variant-numeric: tabular-nums; }
.office-sheet-note { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 50%; cursor: help; }
.office-sheet-note:hover, .office-sheet-note:focus-visible { color: var(--color-text); background: var(--color-hover); }
</style>
