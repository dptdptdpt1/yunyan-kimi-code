export interface DashboardSystemSnapshot {
  collectedAt: string;
  platform: string;
  memory: { totalBytes: number; freeBytes: number };
  disk: { totalBytes: number; freeBytes: number; usedBytes: number; usedPct: number };
  load: { average: number; cores: number } | null;
}
