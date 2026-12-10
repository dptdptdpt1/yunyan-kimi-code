import { effectScope, nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactPresentationEvent } from '@moonshot-ai/app-client/client';
import { useArtifactPresentation } from './useArtifactPresentation';

const listeners = vi.hoisted(() => new Set<(event: ArtifactPresentationEvent) => void>());
vi.mock('@moonshot-ai/app-client/client', () => ({ onArtifactPresentation: (listener: (event: ArtifactPresentationEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); } }));
const files = [{ path: '/work/report.xlsx', title: 'Report', type: 'xlsx', size: 100, updated_at: null, revision: '1:100' }];
function deliver(turnId: string, sessionId = 'session') {
  for (const listener of listeners) listener({ sessionId, turnId, itemId: turnId, presentation: { kind: 'files', files, primaryPath: files[0]!.path } });
}

describe('artifact panel lifecycle', () => {
  it('suppresses the rest of a dismissed turn but allows the next turn and retains refreshes', async () => {
    const scope = effectScope();
    const visible = ref(false);
    const sessionId = ref('session');
    const openFiles = vi.fn(() => { visible.value = true; });
    const refreshFiles = vi.fn();
    scope.run(() => useArtifactPresentation({ sessionId, enabled: ref(true), visible, openFiles, refreshFiles, openCanvas: vi.fn(), reportError: vi.fn() }));
    deliver('first');
    await nextTick();
    visible.value = false;
    await nextTick();
    deliver('first');
    expect(openFiles).toHaveBeenCalledTimes(1);
    expect(refreshFiles).toHaveBeenCalledTimes(2);
    sessionId.value = 'other';
    deliver('inactive');
    expect(openFiles).toHaveBeenCalledTimes(1);
    sessionId.value = 'session';
    deliver('first');
    expect(openFiles).toHaveBeenCalledTimes(1);
    deliver('second');
    expect(openFiles).toHaveBeenCalledTimes(2);
    scope.stop();
    deliver('after-unmount');
    expect(openFiles).toHaveBeenCalledTimes(2);
  });
  it('invalidates delayed canvas opening after a session switch or another delivery', () => {
    const scope = effectScope();
    const sessionId = ref('session');
    let stillCurrent!: () => boolean;
    scope.run(() => useArtifactPresentation({ sessionId, enabled: ref(true), visible: ref(false), openFiles: vi.fn(), refreshFiles: vi.fn(), reportError: vi.fn(), openCanvas: async (_id, current) => { stillCurrent = current; } }));
    const canvas: ArtifactPresentationEvent = { sessionId: 'session', turnId: 'first', itemId: 'canvas', presentation: { kind: 'canvas', canvasId: 'board', title: 'Board', widgetId: 'widget' } };
    for (const listener of listeners) listener(canvas);
    expect(stillCurrent()).toBe(true);
    deliver('first');
    expect(stillCurrent()).toBe(false);
    for (const listener of listeners) listener(canvas);
    sessionId.value = 'other';
    expect(stillCurrent()).toBe(false);
    scope.stop();
  });
});
