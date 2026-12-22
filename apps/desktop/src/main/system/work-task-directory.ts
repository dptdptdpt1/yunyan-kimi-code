import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function ensureWorkTaskDirectory(userData: string, mode?: 'pathOnly'): Promise<string> {
  const directory = join(userData, 'work', 'tasks');
  if (mode !== 'pathOnly') await mkdir(directory, { recursive: true });
  return directory;
}
