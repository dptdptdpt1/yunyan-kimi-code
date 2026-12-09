import { expect, it } from 'vitest';
import { firstCanvasSpace, tidyCanvas } from '#/features/workAssets/workCanvasLayout';

it('packs mixed sizes without overlaps while retaining placement state and grid dimensions', () => {
  const placements = [
    { id: 'first', view_state: { tab: 'details' }, layout: { mode: 'grid' as const, x: 4, y: 9, w: 6, h: 9 } },
    { id: 'second', view_state: {}, layout: { mode: 'grid' as const, x: 4, y: 9, w: 6, h: 3 } },
    { id: 'third', view_state: {}, layout: { mode: 'free' as const, x: 400, y: 500, w: 420, h: 320 } },
  ];
  tidyCanvas(placements);
  expect(placements).toEqual([
    { id: 'first', view_state: { tab: 'details' }, layout: { mode: 'grid', x: 0, y: 0, w: 6, h: 9 } },
    { id: 'second', view_state: {}, layout: { mode: 'grid', x: 6, y: 0, w: 6, h: 3 } },
    { id: 'third', view_state: {}, layout: { mode: 'grid', x: 6, y: 3, w: 5, h: 8 } },
  ]);
});

it('refuses to allocate a placement beyond the readable canvas coordinate limit', () => {
  const occupied = Array.from({ length: 304 }, (_, index) => ({ mode: 'grid' as const, x: 0, y: index * 33, w: 12, h: 33 }));
  expect(() => firstCanvasSpace(occupied, 12, 33)).toThrow('看板没有可用位置');
});
