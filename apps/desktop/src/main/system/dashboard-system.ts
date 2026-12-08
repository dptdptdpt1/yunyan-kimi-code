import { statfs } from 'node:fs/promises';
import { cpus, freemem, homedir, loadavg, platform, totalmem } from 'node:os';
import type { DashboardSystemSnapshot } from '../../shared/dashboard-system';

export async function readDashboardSystemSnapshot(): Promise<DashboardSystemSnapshot> {
  const disk = await statfs(homedir());
  const totalBytes = disk.blocks * disk.bsize;
  const freeBytes = disk.bavail * disk.bsize;
  const usedBytes = (disk.blocks - disk.bfree) * disk.bsize;
  const memory = { totalBytes: totalmem(), freeBytes: freemem() };
  if (totalBytes <= 0 || memory.totalBytes <= 0) throw new Error('无法读取系统容量');
  const os = platform();
  return {
    collectedAt: new Date().toISOString(),
    platform: os,
    memory,
    disk: { totalBytes, freeBytes, usedBytes, usedPct: usedBytes / totalBytes * 100 },
    load: os === 'win32' ? null : { average: loadavg()[0]!, cores: cpus().length },
  };
}
