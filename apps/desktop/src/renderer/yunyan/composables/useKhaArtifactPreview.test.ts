import { effectScope } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useKhaArtifactPreview, type KhaArtifactPreview } from './useKhaArtifactPreview';

function payload(name: string, content: string): KhaArtifactPreview {
  return { name, blob: new Blob([content]), contentType: 'application/octet-stream', objectUrl: `blob:${name}` };
}

describe('cloud artifact preview', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('gives generic binary PDFs a typed preview URL and releases both URLs on close', async () => {
    const release = vi.fn();
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:typed-pdf');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const scope = effectScope();
    const preview = scope.run(() => useKhaArtifactPreview(release))!;
    await preview.open(payload('report.pdf', '%PDF-1.4'));
    expect(create.mock.calls[0]?.[0]).toBeInstanceOf(Blob);
    expect(create.mock.calls[0]?.[0]).toMatchObject({ type: 'application/pdf' });
    expect(preview.mediaUrl.value).toBe('blob:typed-pdf');
    expect(preview.artifact.value?.objectUrl).toBe('blob:report.pdf');
    preview.close();
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:typed-pdf');
    expect(release).toHaveBeenCalledExactlyOnceWith('blob:report.pdf');
    scope.stop();
  });
  it('resolves cloud Markdown by filename and releases URLs on replacement, close and disposal', async () => {
    const release = vi.fn();
    const scope = effectScope();
    const preview = scope.run(() => useKhaArtifactPreview(release))!;
    await preview.open(payload('report.md', '# Report'));
    expect(preview.file.value).toMatchObject({ path: 'report.md', mime: 'text/markdown', content: '# Report', isBinary: false });
    await preview.open(payload('report.xlsx', 'binary workbook'));
    expect(release).toHaveBeenCalledExactlyOnceWith('blob:report.md');
    expect(preview.file.value).toMatchObject({ content: '', isBinary: true });
    expect(preview.artifact.value?.blob.size).toBe(15);
    preview.close();
    expect(preview.visible.value).toBe(false);
    expect(release).toHaveBeenCalledWith('blob:report.xlsx');
    await preview.open(payload('report.pdf', 'pdf'));
    scope.stop();
    expect(release).toHaveBeenCalledWith('blob:report.pdf');
  });

  it('discards pending content after closing or selecting another file', async () => {
    const scope = effectScope();
    const preview = scope.run(() => useKhaArtifactPreview(vi.fn()))!;
    let resolve!: (content: string) => void;
    const old = payload('old.txt', 'old');
    vi.spyOn(old.blob, 'text').mockReturnValue(new Promise((done) => { resolve = done; }));
    const pending = preview.open(old);
    await preview.open(payload('new.txt', 'new'));
    resolve('old');
    await pending;
    expect(preview.file.value?.content).toBe('new');
    expect(preview.loading.value).toBe(false);
    scope.stop();
  });

  it('shows text read failures while keeping download available', async () => {
    const scope = effectScope();
    const preview = scope.run(() => useKhaArtifactPreview(vi.fn()))!;
    const broken = payload('broken.txt', 'text');
    vi.spyOn(broken.blob, 'text').mockRejectedValue(new Error('read failed'));
    await preview.open(broken);
    expect(preview.error.value).toContain('read failed');
    expect(preview.artifact.value?.objectUrl).toBe('blob:broken.txt');
    expect(preview.file.value).toBeNull();
    scope.stop();
  });
});
