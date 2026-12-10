import { artifactPresentation, type ArtifactPresentation } from '@moonshot-ai/app-core/client';
import type { ConversationFrame, ConversationTurn } from '@moonshot-ai/app-core/conversation';

export interface ArtifactPresentationEvent { sessionId: string; turnId: string; itemId: string; presentation: ArtifactPresentation }
const listeners = new Set<(event: ArtifactPresentationEvent) => void>();
export function onArtifactPresentation(listener: (event: ArtifactPresentationEvent) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function createArtifactPresentationObserver(deliver: (event: ArtifactPresentationEvent) => void = event => { for (const listener of listeners) listener(event); }) {
  const seen = new Set<string>();
  function observe(key: string): boolean {
    if (seen.has(key)) return false;
    seen.add(key);
    if (seen.size > 4096) seen.delete(seen.values().next().value!);
    return true;
  }
  return (sessionId: string, frame: ConversationFrame, turn: ConversationTurn | undefined, foreground: boolean): void => {
    if (frame.type === 'turns') {
      for (const snapshot of frame.turns) for (const item of snapshot.items) {
        if (item.type === 'tool_call' && item.status === 'ended') observe(`${sessionId}:${snapshot.turn_id}:${item.item_id}`);
      }
      return;
    }
    if (!turn || (frame.type !== 'item.updated' && frame.type !== 'item.ended')) return;
    const item = frame.type === 'item.updated' ? turn.items.find(candidate => candidate.item_id === frame.item_id) : frame.item;
    if (item?.type !== 'tool_call' || item.status !== 'ended' || item.outcome !== 'completed' || item.error) return;
    const presentation = artifactPresentation({ name: item.name, status: 'ok', resultText: item.output });
    if (!presentation || !observe(`${sessionId}:${turn.turn_id}:${item.item_id}`) || !foreground) return;
    deliver({ sessionId, turnId: turn.turn_id, itemId: item.item_id, presentation });
  };
}
