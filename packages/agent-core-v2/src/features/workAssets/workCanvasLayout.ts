export interface WorkLayout { mode: 'grid' | 'free'; x: number; y: number; w: number; h: number }

export function firstCanvasSpace(occupied: WorkLayout[], w: number, h: number): WorkLayout {
  const rows = occupied.filter(item => item.mode === 'grid');
  const bottom = Math.max(0, ...rows.map(item => item.y + item.h));
  for (let y = 0; y <= Math.min(bottom, 10000); y += 1) {
    for (let x = 0; x <= 12 - w; x += 1) {
      if (rows.every(item => x + w <= item.x || x >= item.x + item.w || y + h <= item.y || y >= item.y + item.h)) return { mode: 'grid', x, y, w, h };
    }
  }
  throw new Error('看板没有可用位置');
}

export function tidyCanvas(placements: { layout: WorkLayout }[]): void {
  const occupied: WorkLayout[] = [];
  for (const placement of placements) {
    const old = placement.layout;
    const w = old.mode === 'grid' ? old.w : Math.max(2, Math.min(12, Math.round((old.w + 12) / 92)));
    const h = old.mode === 'grid' ? old.h : Math.max(2, Math.min(33, Math.round((old.h + 12) / 44)));
    placement.layout = firstCanvasSpace(occupied, w, h);
    occupied.push(placement.layout);
  }
}
