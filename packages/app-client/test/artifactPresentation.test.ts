import { describe, expect, it, vi } from 'vitest';
import type { ConversationTurn, ToolCallItem } from '@moonshot-ai/app-core/conversation';
import { createArtifactPresentationObserver } from '../src/client/artifactPresentation';

const output = JSON.stringify({ artifact_view: { version: 1, primary_path: '/work/report.xlsx', files: [{ path: '/work/report.xlsx', title: 'Report', type: 'xlsx', size: 100, updated_at: null, revision: '1:100' }] } });
function tool(id: string, result = output): ToolCallItem {
  return { type: 'tool_call', item_id: id, name: 'present_artifact', status: 'ended', outcome: 'completed', started_at: '2026-01-01', created_at: '2026-01-01', output: result };
}
function turn(item: ToolCallItem): ConversationTurn {
  return { turn_id: 'turn-a', ordinal: 1, kind: 'agent', status: 'running', started_at: '2026-01-01', steps: [], items: [item] };
}

describe('live artifact presentation', () => {
  it('ignores loaded history, duplicate completion and inactive sessions', () => {
    const emit = vi.fn();
    const observe = createArtifactPresentationObserver(emit);
    const history = tool('old');
    observe('session', { type: 'turns', turns: [turn(history)], has_more: false }, undefined, true);
    observe('session', { type: 'item.ended', turn_id: 'turn-a', item: history }, turn(history), true);
    const background = tool('background');
    observe('other', { type: 'item.ended', turn_id: 'turn-a', item: background }, turn(background), false);
    observe('other', { type: 'item.ended', turn_id: 'turn-a', item: background }, turn(background), true);
    expect(emit).not.toHaveBeenCalled();
    const live = tool('new');
    observe('session', { type: 'item.ended', turn_id: 'turn-a', item: live }, turn(live), true);
    observe('session', { type: 'item.updated', turn_id: 'turn-a', item_id: live.item_id, set: live }, turn(live), true);
    expect(emit).toHaveBeenCalledOnce();
    expect(emit.mock.calls[0]![0]).toMatchObject({ sessionId: 'session', turnId: 'turn-a', presentation: { kind: 'files', primaryPath: '/work/report.xlsx' } });
  });
  it('does not present pending or failed writes and recognizes completed canvas mounting', () => {
    const emit = vi.fn();
    const observe = createArtifactPresentationObserver(emit);
    const pending = { ...tool('pending'), status: 'running' as const };
    observe('session', { type: 'item.updated', turn_id: 'turn-a', item_id: pending.item_id, set: pending }, turn(pending), true);
    const failed = { ...tool('failed'), outcome: 'failed' as const };
    observe('session', { type: 'item.ended', turn_id: 'turn-a', item: failed }, turn(failed), true);
    const malformed = tool('invalid', '{"artifact_view":{"files":[{}]}}');
    observe('session', { type: 'item.ended', turn_id: 'turn-a', item: malformed }, turn(malformed), true);
    expect(emit).not.toHaveBeenCalled();
    const mounted = { ...tool('mount', '{"canvas_view":{"canvas_id":"board","title":"Board","widget_id":"widget"}}'), name: 'WorkAssets' };
    observe('session', { type: 'item.ended', turn_id: 'turn-a', item: mounted }, turn(mounted), true);
    expect(emit.mock.calls[0]![0].presentation).toEqual({ kind: 'canvas', canvasId: 'board', title: 'Board', widgetId: 'widget' });
  });
});
