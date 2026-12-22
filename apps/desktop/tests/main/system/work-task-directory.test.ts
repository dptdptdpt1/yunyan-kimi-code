import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { ensureWorkTaskDirectory } from '../../../src/main/system/work-task-directory';

it('resolves the picker path without creating the task folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'work-task-directory-'));
  try {
    const directory = await ensureWorkTaskDirectory(root, 'pathOnly');
    expect(directory).toBe(join(root, 'work', 'tasks'));
    await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('creates the task folder in application data and preserves existing files across calls', async () => {
  const root = await mkdtemp(join(tmpdir(), 'work-task-directory-'));
  try {
    const directory = await ensureWorkTaskDirectory(root);
    expect(directory).toBe(join(root, 'work', 'tasks'));
    expect((await stat(directory)).isDirectory()).toBe(true);
    await writeFile(join(directory, 'notes.txt'), 'saved task');
    expect(await ensureWorkTaskDirectory(root)).toBe(directory);
    expect(await readFile(join(directory, 'notes.txt'), 'utf8')).toBe('saved task');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
it('reports filesystem failures instead of selecting another directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'work-task-directory-'));
  try {
    await writeFile(join(root, 'work'), 'occupied');
    await expect(ensureWorkTaskDirectory(root)).rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
