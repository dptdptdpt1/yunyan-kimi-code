import { afterEach, expect, it, vi } from 'vitest';
import { statfs } from 'node:fs/promises';
import { readDashboardSystemSnapshot } from '../../../src/main/system/dashboard-system';

vi.mock('node:fs/promises', () => ({ statfs: vi.fn(async () => ({ blocks: 100, bsize: 1024, bfree: 40, bavail: 35 })) }));
vi.mock('node:os', () => ({
  homedir: () => '/example/user', platform: () => 'darwin',
  totalmem: () => 16000, freemem: () => 4000, loadavg: () => [2, 1, 1], cpus: () => [1, 2, 3, 4],
}));
afterEach(() => vi.clearAllMocks());
it('reports volume capacity separately from available space and keeps CPU load semantics', async () => {
  const snapshot = await readDashboardSystemSnapshot();
  expect(statfs).toHaveBeenCalledExactlyOnceWith('/example/user');
  expect(snapshot.disk).toEqual({ totalBytes: 102400, freeBytes: 35840, usedBytes: 61440, usedPct: 60 });
  expect(snapshot.memory).toEqual({ totalBytes: 16000, freeBytes: 4000 });
  expect(snapshot.load).toEqual({ average: 2, cores: 4 });
  expect(Number.isFinite(Date.parse(snapshot.collectedAt))).toBe(true);
});
it('propagates disk read failures instead of supplying example statistics', async () => {
  vi.mocked(statfs).mockRejectedValueOnce(new Error('disk unavailable'));
  await expect(readDashboardSystemSnapshot()).rejects.toThrow('disk unavailable');
});
