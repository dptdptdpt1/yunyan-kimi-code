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
import { createDocxPreviewHtml } from '../src/lib/docxPreview';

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
  expect(host.querySelector('.office-document-note')?.getAttribute('aria-label')).toBe('Document preview · Complex layouts may differ');
  expect(host.querySelector('.office-document-note')?.getAttribute('tabindex')).toBe('0');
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
</style><div class="docx-wrapper"><section class="docx" style="width:600pt;padding:20pt 30pt"><table style="width:300pt"><tr><td style="padding-left:0">Cell</td></tr></table></section></div>`;
  const parsed = new DOMParser().parseFromString(createDocxPreviewHtml(container), 'text/html');
  const numbering = parsed.body.querySelector('style')!.textContent!;
  expect(numbering).toMatch(/content:\s*"•\\9 "/);
  expect(numbering).toContain('counter-increment: docx-num-1-0');
  expect(numbering).toContain('"▪\u00a0"');
  expect(numbering).toContain('content: "\uf012"; font-family: Wingdings;');
  expect(numbering).toContain('content: "\uf0b7"; font-family: "Custom Icons";');
  expect(numbering).toContain('.docx td { padding:0 12px; }');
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
  expect(host.querySelector('.office-notice')?.textContent).toContain('Formulas show saved results only');
  expect(host.textContent).toContain('300');
  expect(host.querySelector('td')?.style.fontWeight).toBe('bold');
  expect(host.querySelector('td[colspan="2"]')?.textContent).toBe('Merged title');
  expect(host.textContent).not.toContain('Next page');
  const next = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Next')!;
  next.click();
  await nextTick();
  expect(host.textContent).toContain('Next page');
  const select = host.querySelector('select')!;
  select.value = '1';
  select.dispatchEvent(new Event('change'));
  await nextTick();
  expect(host.textContent).toContain('<script>unsafe()</script>');
  expect(host.textContent).toContain('[Formula result not saved]');
  expect(host.querySelector('script')).toBeNull();
  expect(host.textContent).toContain('Page 1 of 1');
});

it('reports damaged documents and keeps cloud files out of local native open actions', async () => {
  const file = mount('damaged.xlsx', new TextEncoder().encode('not a zip'));
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('Unable to preview'));
  expect(host.textContent).not.toContain('Open in default app');
  file.value = { ...file.value, path: 'legacy.doc' };
  await nextTick();
  expect(host.textContent).toContain("Can't preview this file");
  expect(nativeOpen).not.toHaveBeenCalled();
});

it('keeps the selected worksheet by name when a delivered workbook is updated', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Summary').getCell('A1').value = 'Summary';
  workbook.addWorksheet('Details').getCell('A1').value = 'Old detail';
  const file = mount('report.xlsx', new Uint8Array(await workbook.xlsx.writeBuffer()));
  await vi.waitFor(() => expect(host.querySelector('select')).not.toBeNull());
  const select = host.querySelector('select')!;
  select.value = '1';
  select.dispatchEvent(new Event('change'));
  await nextTick();
  expect(host.textContent).toContain('Old detail');
  workbook.getWorksheet('Details')!.getCell('A1').value = 'Updated detail';
  const updated = new Uint8Array(await workbook.xlsx.writeBuffer());
  file.value = { ...file.value, content: Buffer.from(updated).toString('base64'), size: updated.length };
  await vi.waitFor(() => expect(host.textContent).toContain('Updated detail'));
  expect(host.querySelector('select')?.value).toBe('1');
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
