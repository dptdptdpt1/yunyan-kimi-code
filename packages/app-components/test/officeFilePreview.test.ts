// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { Blob as NodeBlob } from 'node:buffer';
import { createApp, h, nextTick, shallowRef, type App } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import { createKimiI18n } from '@moonshot-ai/app-i18n';
import type { FileData } from '@moonshot-ai/app-core/client';
import { OpenWithDefaultAppKey } from '@moonshot-ai/app-client/contracts';
import FilePreview from '../src/FilePreview.vue';
import { createDocxPreviewHtml, docxPageWidth } from '../src/lib/docxPreview';
import { formatSpreadsheetNumber } from '../src/lib/spreadsheetFormat';

vi.mock('@moonshot-ai/app-markdown', () => ({ Markdown: { template: '<div />' } }));

vi.mock('@moonshot-ai/app-client/stores', () => ({
  useWarningsStore: () => ({ pushWarning: vi.fn() }),
  workspacesStore: () => ({ isLocalWorkspace: true }),
}));

let app: App;
let host: HTMLDivElement;
const nativeOpen = vi.fn();
const close = vi.fn();

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  nativeOpen.mockClear();
  close.mockClear();
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => { app?.unmount(); host.remove(); });

function mount(name: string, data: Uint8Array, blob = false, remote = true) {
  const file = shallowRef<FileData>({ path: name, content: Buffer.from(data).toString('base64'), size: data.byteLength, encoding: 'base64', mime: 'application/octet-stream', isBinary: true });
  app = createApp({ render: () => h(FilePreview, { file: blob ? { ...file.value, content: '' } : file.value, binaryBlob: blob ? new NodeBlob([data]) as unknown as Blob : undefined, loading: false, remote, closable: true, onClose: close, downloadUrl: 'blob:report', downloadName: name }) });
  app.use(createKimiI18n({ locale: 'en' }));
  app.provide(OpenWithDefaultAppKey, nativeOpen);
  app.mount(host);
  return file;
}

it('renders a real DOCX with text, a table and an embedded image in an isolated frame', async () => {
  await import('docx-preview');
  mount('report.docx', readFileSync(`${import.meta.dirname}/fixtures/office-preview.docx`));
  await vi.waitFor(() => expect(host.querySelector('iframe')).not.toBeNull());
  const frame = host.querySelector('iframe')!;
  expect(frame.getAttribute('sandbox')).toBe('');
  const parsed = new DOMParser().parseFromString(frame.srcdoc, 'text/html');
  expect(parsed.body.textContent).toContain('Quarterly report 季度报告');
  const paper = parsed.querySelector<HTMLElement>('section.docx')!;
  expect(Number.parseFloat(paper.style.width)).toBeCloseTo(595.3);
  expect(Number.parseFloat(paper.style.minHeight)).toBeCloseTo(841.9);
  expect(Number.parseFloat(paper.style.paddingLeft)).toBe(72);
  expect(parsed.querySelector('[data-docx-preview-canvas]')?.textContent).not.toContain('padding:24px!important');
  expect(host.querySelector('.office-toolbar-note')?.getAttribute('aria-label')).toBe('Document preview · Complex layouts may differ');
  expect(host.querySelector('.office-toolbar-note')?.getAttribute('tabindex')).toBe('0');
  expect(host.querySelector('.office-toolbar-zoom')?.textContent).toBe('100%');
  expect(host.querySelector('.office-notice')).toBeNull();
  expect(host.textContent).not.toContain('Document preview · Complex layouts may differ');
  expect(host.textContent).not.toContain('Formulas show saved results');
  expect(parsed.querySelector('table')?.textContent).toContain('Revenue');
  expect(parsed.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
  expect(parsed.querySelector('a')?.hasAttribute('href')).toBe(false);
  expect(parsed.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content')).toContain("default-src 'none'");
  expect(host.querySelector('a[download]')?.getAttribute('download')).toBe('report.docx');
  host.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
  expect(close).toHaveBeenCalledOnce();
});

it('measures the widest DOCX page and formats common spreadsheet number formats', () => {
  const container = document.createElement('div');
  container.innerHTML = '<section class="docx" style="width:595.3pt"></section><section class="docx" style="width:842pt"></section>';
  expect(docxPageWidth(container)).toBe(1123);
  expect(docxPageWidth(document.createElement('div'))).toBe(820);
  expect(formatSpreadsheetNumber(0.1234, '0.00%')).toBe('12.34%');
  expect(formatSpreadsheetNumber(-1234.5, '#,##0;(#,##0)')).toBe('-1,235');
  expect(formatSpreadsheetNumber(3.5, '0.0"x"')).toBe('3.5');
  expect(formatSpreadsheetNumber(45000, 'yyyy-mm-dd')).toBe('45000');
  expect(formatSpreadsheetNumber(1.25, undefined)).toBe('1.25');
});

it('infers table header, banding and first-column classes when a generated DOCX omits per-row markers', () => {
  const container = document.createElement('div');
  container.innerHTML = `<table id="generated" class="first-row first-col no-vband docx_grid"><tr><td>H1</td><td>H2</td></tr><tr><td>A</td><td>1</td></tr><tr><td>B</td><td>2</td></tr></table>
<table id="word"><tr class="first-row"><td class="first-col">H</td></tr><tr><td>A</td></tr></table>`;
  const parsed = new DOMParser().parseFromString(createDocxPreviewHtml(container), 'text/html');
  const rows = Array.from(parsed.querySelectorAll<HTMLTableRowElement>('#generated tr'));
  expect(rows.map((row) => row.className)).toEqual(['first-row', 'odd-row', 'even-row']);
  expect(Array.from(rows[1]!.cells, (cell) => cell.className)).toEqual(['first-col', 'odd-col']);
  expect(Array.from(parsed.querySelectorAll('#word tr'), (row) => row.className)).toEqual(['first-row', '']);
});

it('normalizes only known Symbol and Wingdings glyphs without changing other text or private-use fonts', () => {
  const container = document.createElement('div');
  container.innerHTML = `<span id="symbol" style="font-family: Symbol">\uf0b7<span style="font-family: Arial">\uf0b7</span></span><span id="wingdings" style="font-family: Wingdings">\uf0a7\uf076\uf0d8\uf0fc A\uf012\uf0b7</span><span id="custom" style="font-family: Custom Icons">\uf0a7\uf0fc</span><p id="normal">\uf0b7</p>`;
  const parsed = new DOMParser().parseFromString(createDocxPreviewHtml(container), 'text/html');
  expect(parsed.querySelector('#symbol')?.textContent).toBe('•\uf0b7');
  expect(parsed.querySelector('#wingdings')?.textContent).toBe('▪❖➢✓ A\uf012\uf0b7');
  expect(parsed.querySelector<HTMLElement>('#wingdings')?.style.fontFamily).toBe('Wingdings');
  expect(parsed.querySelector<HTMLElement>('#wingdings>span')?.style.fontFamily).toContain('Arial');
  expect(parsed.querySelector('#custom')?.textContent).toBe('\uf0a7\uf0fc');
  expect(parsed.querySelector('#normal')?.textContent).toBe('\uf0b7');
});

it('normalizes generated numbering content but preserves counters, unknown glyphs and author layout', () => {
  const container = document.createElement('div');
  container.innerHTML = `<style>
p.docx-num-1-0:before { content: "\uf0b7\\9"; font-family: Symbol; counter-increment: docx-num-1-0; }
p.docx-num-2-0:before { content: "\\f0a7\\a0"; font-family: "Wingdings"; }
p.docx-num-3-0:before { content: "\uf012"; font-family: Wingdings; }
p.docx-num-4-0:before { content: "\uf0b7"; font-family: "Custom Icons"; }
.docx td { padding:0 12px; }
table.docx_grid p { line-height: 1.00; }
</style><div class="docx-wrapper"><section class="docx" style="width:600pt;padding:20pt 30pt"><table style="width:300pt"><tr><td style="padding-left:0">Cell</td></tr></table></section></div>`;
  const parsed = new DOMParser().parseFromString(createDocxPreviewHtml(container), 'text/html');
  const numbering = parsed.body.querySelector('style')!.textContent!;
  expect(numbering).toMatch(/content:\s*"•\\9 "/);
  expect(numbering).toContain('counter-increment: docx-num-1-0');
  expect(numbering).toContain('"▪\u00a0"');
  expect(numbering).toContain('content: "\uf012"; font-family: Wingdings;');
  expect(numbering).toContain('content: "\uf0b7"; font-family: "Custom Icons";');
  expect(numbering).toContain('.docx td { padding:0 12px; }');
  expect(numbering).toContain('table.docx_grid p { line-height: 1.2; }');
  expect(parsed.querySelector<HTMLElement>('section')?.style.padding).toBe('20pt 30pt');
  expect(parsed.querySelector<HTMLElement>('table')?.style.width).toBe('300pt');
  expect(parsed.querySelector<HTMLElement>('td')?.style.paddingLeft).toBe('0px');
  expect(parsed.querySelector('[data-docx-preview-defaults]')?.textContent).toContain(':where(.docx td,.docx th){padding:6px 8px}');
});

it.each([false, true])('renders real XLSX sheets, styles, merged cells, formulas and pagination (cloud Blob: %s)', async (blob) => {
  const workbook = new ExcelJS.Workbook();
  const first = workbook.addWorksheet('Summary');
  first.getCell('A1').value = 'Revenue';
  first.getCell('A1').font = { bold: true };
  first.getCell('B1').value = { formula: 'SUM(100,200)', result: 300 };
  first.getCell('A2').value = 'Merged title';
  first.mergeCells('A2:B2');
  first.getCell('A101').value = 'Next page';
  const second = workbook.addWorksheet('Details');
  second.getCell('A1').value = '<script>unsafe()</script>';
  second.getCell('B1').value = { formula: 'SUM(1,2)' };
  const data = await workbook.xlsx.writeBuffer();
  mount('report.xlsx', new Uint8Array(data), blob);
  await vi.waitFor(() => expect(host.querySelector('.office-grid'), host.textContent ?? '').not.toBeNull());
  expect(host.textContent).toContain('Revenue');
  expect(host.querySelector('.office-notice')).toBeNull();
  expect(host.querySelector('.office-sheet-note')?.getAttribute('aria-label')).toContain('Formulas show saved results only');
  expect(host.textContent).toContain('300');
  expect(host.querySelector('td')?.style.fontWeight).toBe('bold');
  expect(host.querySelector('td[colspan="2"]')?.textContent).toBe('Merged title');
  expect(host.textContent).not.toContain('Next page');
  expect(host.textContent).toContain('Page 1 of 2');
  host.querySelector<HTMLButtonElement>('button[aria-label="Next"]')!.click();
  await nextTick();
  expect(host.textContent).toContain('Next page');
  expect(host.querySelector('select')).toBeNull();
  const tabs = host.querySelectorAll<HTMLButtonElement>('.office-sheet-tab');
  expect(Array.from(tabs, (tab) => tab.textContent)).toEqual(['Summary', 'Details']);
  tabs[1]!.click();
  await nextTick();
  expect(tabs[1]!.getAttribute('aria-selected')).toBe('true');
  expect(host.textContent).toContain('<script>unsafe()</script>');
  expect(host.textContent).toContain('[Formula result not saved]');
  expect(host.querySelector('script')).toBeNull();
  expect(host.querySelector('.office-sheet-pager')).toBeNull();
});

it('applies spreadsheet number formats, column widths and text spill like Excel', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Income');
  sheet.getColumn(1).width = 20;
  sheet.getRow(1).values = ['Revenue', 1094.6, 0.918, { formula: 'B1*2', result: 2189.2 }, 12];
  sheet.getCell('B1').numFmt = '#,##0.0';
  sheet.getCell('C1').numFmt = '0.0%';
  sheet.getCell('D1').numFmt = '#,##0.00';
  sheet.getCell('A3').value = 'Source: annual report, long note';
  mount('income.xlsx', new Uint8Array(await workbook.xlsx.writeBuffer()));
  await vi.waitFor(() => expect(host.querySelector('.office-grid')).not.toBeNull());
  const cells = Array.from(host.querySelectorAll('tbody tr:first-child td'));
  expect(cells.map((cell) => cell.textContent)).toEqual(['Revenue', '1,094.6', '91.8%', '2,189.20', '12']);
  expect((cells[1] as HTMLElement).style.textAlign).toBe('right');
  expect(host.querySelector<HTMLElement>('col:nth-child(2)')?.style.width).toBe('145px');
  expect(host.querySelector('tbody tr:nth-child(3) td')?.classList.contains('office-spill')).toBe(true);
  expect(host.querySelector('tbody tr:first-child td')?.classList.contains('office-spill')).toBe(false);
});

it('previews workbooks whose sheets contain charts instead of failing on the chart drawing', async () => {
  mount('chart.xlsx', readFileSync(`${import.meta.dirname}/fixtures/office-chart.xlsx`));
  await vi.waitFor(() => expect(host.querySelector('.office-grid'), host.textContent ?? '').not.toBeNull());
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain('营收');
  expect(host.textContent).toContain('1741.4');
});

it('reports damaged documents and keeps cloud files out of local native open actions', async () => {
  const file = mount('damaged.xlsx', new TextEncoder().encode('not a zip'));
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('Unable to preview'));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('encrypted or damaged');
  expect(host.querySelector('.office-status-detail')?.textContent).toMatch(/zip/i);
  expect(host.textContent).not.toContain('Open in default app');
  file.value = { ...file.value, path: 'legacy.doc' };
  await nextTick();
  expect(host.textContent).toContain("This file format can't be previewed yet");
  expect(nativeOpen).not.toHaveBeenCalled();
});

it('keeps the selected worksheet by name when a delivered workbook is updated', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Summary').getCell('A1').value = 'Summary';
  workbook.addWorksheet('Details').getCell('A1').value = 'Old detail';
  const file = mount('report.xlsx', new Uint8Array(await workbook.xlsx.writeBuffer()));
  await vi.waitFor(() => expect(host.querySelectorAll('.office-sheet-tab')).toHaveLength(2));
  host.querySelectorAll<HTMLButtonElement>('.office-sheet-tab')[1]!.click();
  await nextTick();
  expect(host.textContent).toContain('Old detail');
  workbook.getWorksheet('Details')!.getCell('A1').value = 'Updated detail';
  const updated = new Uint8Array(await workbook.xlsx.writeBuffer());
  file.value = { ...file.value, content: Buffer.from(updated).toString('base64'), size: updated.length };
  await vi.waitFor(() => expect(host.textContent).toContain('Updated detail'));
  expect(host.querySelectorAll('.office-sheet-tab')[1]?.getAttribute('aria-selected')).toBe('true');
});

it('routes PPTX files with generic PowerPoint MIME to an isolated preview and keeps old PPT explicit', async () => {
  const file = mount('report.pptx', readFileSync(`${import.meta.dirname}/fixtures/presentation-preview.pptx`));
  file.value = { ...file.value, mime: 'application/vnd.ms-powerpoint' };
  await nextTick();
  await vi.dynamicImportSettled();
  await nextTick();
  expect(host.querySelector('iframe')?.srcdoc).toContain('strict-dynamic');
  expect(host.querySelector('iframe')!.getAttribute('sandbox')).toBe('allow-scripts');
  expect(host.querySelector('iframe')!.getAttribute('sandbox')).not.toContain('allow-same-origin');
  file.value = { ...file.value, path: 'legacy.ppt' };
  await nextTick();
  expect(host.querySelector('iframe')).toBeNull();
  expect(host.textContent).toContain('Legacy .ppt');
});

it('rejects truncated PPTX before starting a renderer', async () => {
  const file = mount('report.pptx', new Uint8Array());
  file.value = { ...file.value, truncated: true };
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('Unable to preview'));
  expect(host.querySelector('iframe')?.srcdoc).toBe('');
});

it('ignores renderer messages from other windows and an older file generation', async () => {
  const file = mount('first.pptx', readFileSync(`${import.meta.dirname}/fixtures/presentation-preview.pptx`));
  await nextTick();
  await vi.dynamicImportSettled();
  await nextTick();
  expect(host.querySelector('iframe')?.srcdoc).toContain('strict-dynamic');
  const frame = host.querySelector('iframe')!;
  const source = frame.contentWindow!;
  const channel = new DOMParser().parseFromString(frame.srcdoc, 'text/html').querySelector('script')!.textContent!.match(/,"([\da-f-]{36})"\)$/)![1];
  window.dispatchEvent(new MessageEvent('message', { source: window, data: { channel, type: 'complete', count: 88, index: 0 } }));
  await nextTick();
  expect(host.textContent).not.toContain('Slide 1 of 88');
  file.value = { ...file.value, path: 'second.pptx' };
  await nextTick();
  window.dispatchEvent(new MessageEvent('message', { source, data: { channel, type: 'complete', count: 99, index: 0 } }));
  await nextTick();
  expect(host.textContent).not.toContain('Slide 1 of 99');
});


it('shows only the document filename and opens a local original with the existing system opener', async () => {
  nativeOpen.mockResolvedValue(true);
  const path = '/Users/example/Reports/Quarterly report.docx';
  mount(path, readFileSync(`${import.meta.dirname}/fixtures/office-preview.docx`), false, false);
  expect(host.querySelector('.ui-panel-header__title')?.textContent).toBe('Quarterly report.docx');
  host.querySelector<HTMLButtonElement>('.ui-panel-header button[aria-label="Open in default app"]')!.click();
  await nextTick();
  expect(nativeOpen).toHaveBeenCalledWith(path);
});
