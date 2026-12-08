import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function ensureWorkTaskDirectory(userData: string): Promise<string> {
  const directory = join(userData, 'work', 'tasks');
  await mkdir(directory, { recursive: true });
  return directory;
}
