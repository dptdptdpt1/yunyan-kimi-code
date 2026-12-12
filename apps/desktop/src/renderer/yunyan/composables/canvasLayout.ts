import type { AppWorkLayout } from '@moonshot-ai/app-core/api';

export interface PlacedLayout {
  id: string;
  layout: AppWorkLayout;
}

function overlaps(a: AppWorkLayout, b: AppWorkLayout): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function pushDownOverlaps(items: PlacedLayout[], movedId: string): PlacedLayout[] {
  const moved = items.find((item) => item.id === movedId);
  if (moved?.layout.mode !== 'grid') return [];
  const placed: AppWorkLayout[] = [moved.layout];
  const changes: PlacedLayout[] = [];
  const others = items
    .filter((item) => item.id !== movedId && item.layout.mode === 'grid')
    .toSorted((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x);
  for (const item of others) {
    const layout = { ...item.layout };
    for (let blocker = placed.find((other) => overlaps(other, layout)); blocker; blocker = placed.find((other) => overlaps(other, layout))) {
      layout.y = blocker.y + blocker.h;
    }
    placed.push(layout);
    if (layout.y !== item.layout.y) changes.push({ id: item.id, layout });
  }
  return changes;
}
