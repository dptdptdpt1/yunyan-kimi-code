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

function mount(name: string, data: Uint8Array, blob = false) {
  const file = shallowRef<FileData>({ path: name, content: Buffer.from(data).toString('base64'), size: data.byteLength, encoding: 'base64', mime: 'application/octet-stream', isBinary: true });
  app = createApp({ render: () => h(FilePreview, { file: blob ? { ...file.value, content: '' } : file.value, binaryBlob: blob ? new NodeBlob([data]) as unknown as Blob : undefined, loading: false, remote: true, closable: true, onClose: close, downloadUrl: 'blob:report', downloadName: name }) });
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
  expect(parsed.querySelector('table')?.textContent).toContain('Revenue');
  expect(parsed.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
  expect(parsed.querySelector('a')?.hasAttribute('href')).toBe(false);
  expect(parsed.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content')).toContain("default-src 'none'");
  expect(host.querySelector('a[download]')?.getAttribute('download')).toBe('report.docx');
  host.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
  expect(close).toHaveBeenCalledOnce();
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
