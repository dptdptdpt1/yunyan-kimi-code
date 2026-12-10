<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch, type CSSProperties } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Cell, Workbook } from 'exceljs';
import { FILE_PREVIEW_MAX_BYTES, type FileData } from '@moonshot-ai/app-core/client';
import { Button, Icon, Spinner, Tooltip } from '@moonshot-ai/app-ui';
import { createDocxPreviewHtml } from './lib/docxPreview';

const props = defineProps<{ file: FileData; blob?: Blob }>();
const { t } = useI18n();
const loading = ref(false);
const error = ref('');
const documentHtml = ref('');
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
  if (typeof value !== 'object') return String(value);
  if ('richText' in value) return value.richText.map((part) => part.text).join('');
  if ('hyperlink' in value) return value.text;
  if ('error' in value) return value.error;
  if (value.result === undefined || value.result === null) return t('filePreview.office.uncachedFormula');
  if (value.result instanceof Date) return value.result.toISOString().slice(0, 10);
  if (typeof value.result === 'object') return value.result.error;
  return String(value.result);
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
    textAlign: cell.alignment?.horizontal === 'center' ? 'center' : cell.alignment?.horizontal === 'right' ? 'right' : 'left',
    whiteSpace: cell.alignment?.wrapText ? 'pre-wrap' : 'pre',
  };
}

watch(sheetIndex, () => { page.value = 0; if (sheet.value) selectedSheetName = sheet.value.name; });
watch(() => [props.file, props.blob] as const, async () => {
  const current = ++generation;
  const previousSheet = loadedPath === props.file.path ? selectedSheetName : undefined;
  loadedPath = props.file.path;
  loading.value = true;
  error.value = '';
  documentHtml.value = '';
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
    if (current === generation) error.value = t('filePreview.office.failed', { reason: reason instanceof Error ? reason.message : String(reason) });
  } finally {
    if (current === generation) loading.value = false;
  }
}, { immediate: true });
onScopeDispose(() => { generation += 1; });
</script>

<template>
  <div class="office-preview" data-panel-content>
    <div v-if="loading" class="office-status"><Spinner size="sm" />{{ t('filePreview.loading') }}</div>
    <div v-else-if="error" class="office-status" role="alert">{{ error }}</div>
    <template v-else>
      <template v-if="documentHtml">
        <iframe class="office-document" sandbox="" :srcdoc="documentHtml" :title="file.path" />
        <Tooltip :text="t('filePreview.office.documentPreview')" placement="left">
          <span class="office-document-note" tabindex="0" :aria-label="t('filePreview.office.documentPreview')">
            <Icon name="info" size="sm" />
          </span>
        </Tooltip>
      </template>
      <template v-else-if="workbook">
        <p class="office-notice">{{ t('filePreview.office.basicPreview') }}</p>
        <div class="office-toolbar">
          <select v-model="sheetIndex" :aria-label="t('filePreview.office.worksheet')">
            <option v-for="(item, index) in sheets" :key="item.id" :value="index">{{ item.name }}</option>
          </select>
          <span>{{ t('filePreview.office.page', { current: page + 1, total: pageCount }) }}</span>
          <Button size="xs" variant="secondary" :disabled="page === 0" @click="page--">{{ t('filePreview.office.previous') }}</Button>
          <Button size="xs" variant="secondary" :disabled="page + 1 >= pageCount" @click="page++">{{ t('filePreview.office.next') }}</Button>
        </div>
        <p v-if="(sheet?.columnCount ?? 0) > columnLimit" class="office-notice">{{ t('filePreview.office.columnLimit', { count: columnLimit }) }}</p>
        <div v-if="!sheet || !rows.length" class="office-status">{{ t('filePreview.office.emptySheet') }}</div>
        <div v-else class="office-grid">
          <table>
            <thead><tr><th></th><th v-for="column in columns" :key="column.number">{{ column.letter }}</th></tr></thead>
            <tbody><tr v-for="row in rows" :key="row.number">
              <th>{{ row.number }}</th>
              <template v-for="column in columns" :key="column.number">
                <td v-if="!mergedCells.get(`${row.number}:${column.number}`)?.hidden"
                  :rowspan="mergedCells.get(`${row.number}:${column.number}`)?.rowspan"
                  :colspan="mergedCells.get(`${row.number}:${column.number}`)?.colspan"
                  :style="cellStyle(row.getCell(column.number))">{{ cellText(row.getCell(column.number)) }}</td>
              </template>
            </tr></tbody>
          </table>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.office-preview { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0; overflow: hidden; font-family: var(--font-sans); }
.office-status { display: flex; gap: 8px; padding: 24px; overflow-wrap: anywhere; }
.office-notice { margin: 0; padding: 8px 12px; font-size: 12px; color: var(--color-text-secondary); border-bottom: 1px solid var(--color-line); }
.office-document { flex: 1; min-height: 0; width: 100%; border: 0; background: white; }
.office-document-note { position: absolute; top: 8px; right: 20px; display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 50%; color: var(--color-text-secondary); background: var(--color-bg); cursor: help; }
.office-document-note:hover, .office-document-note:focus-visible { color: var(--color-text); }
.office-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px; }
.office-toolbar select { max-width: 220px; min-width: 0; padding: 4px; color: inherit; background: var(--color-bg); }
.office-grid { overflow: auto; flex: 1; min-height: 0; background: white; color: #222; }
table { border-collapse: separate; border-spacing: 0; font: 13px sans-serif; }
td, th { min-width: 80px; max-width: 480px; padding: 6px 10px; border-right: 1px solid #ddd; border-bottom: 1px solid #ddd; overflow: hidden; text-overflow: ellipsis; }
th { position: sticky; left: 0; background: #f4f4f4; font-weight: normal; min-width: 38px; }
thead th { top: 0; z-index: 1; }
</style>
