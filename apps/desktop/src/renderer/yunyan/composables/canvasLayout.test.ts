import { expect, it } from 'vitest';
import { pushDownOverlaps } from './canvasLayout';

const grid = (x: number, y: number, w: number, h: number) => ({ mode: 'grid' as const, x, y, w, h });

it('pushes overlapped widgets below the moved one and keeps the rest in place', () => {
  const changes = pushDownOverlaps([
    { id: 'moved', layout: grid(0, 0, 6, 8) },
    { id: 'under', layout: grid(3, 2, 6, 8) },
    { id: 'chain', layout: grid(3, 10, 6, 4) },
    { id: 'beside', layout: grid(6, 0, 6, 8) },
    { id: 'free', layout: { mode: 'free' as const, x: 0, y: 0, w: 300, h: 200 } },
  ], 'moved');
  expect(changes).toEqual([
    { id: 'under', layout: grid(3, 8, 6, 8) },
    { id: 'chain', layout: grid(3, 16, 6, 4) },
  ]);
});

it('changes nothing when the moved widget lands on free space', () => {
  expect(pushDownOverlaps([{ id: 'moved', layout: grid(0, 10, 6, 4) }, { id: 'other', layout: grid(0, 0, 6, 8) }], 'moved')).toEqual([]);
});
