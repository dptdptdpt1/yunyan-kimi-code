import { onScopeDispose, watch, type Ref } from 'vue';
import { onArtifactPresentation, type ArtifactPresentationEvent } from '@moonshot-ai/app-client/client';
import type { PresentedFile } from '@moonshot-ai/app-core/client';

export function useArtifactPresentation(options: {
  sessionId: Ref<string | null | undefined>;
  enabled: Ref<boolean>;
  visible: Ref<boolean>;
  openFiles: (files: PresentedFile[], primaryPath: string) => void;
  openCanvas: (canvasId: string, stillCurrent: () => boolean) => Promise<void>;
  refreshFiles: (files: PresentedFile[]) => void;
  reportError: (error: unknown) => void;
}) {
  let last: ArtifactPresentationEvent | undefined;
  const dismissed = new Map<string, string>();
  let generation = 0;
  watch(options.sessionId, () => { last = undefined; generation += 1; }, { flush: 'sync' });
  watch(options.visible, (visible, wasVisible) => {
    if (!visible && wasVisible && last && last.sessionId === options.sessionId.value) { dismissed.set(last.sessionId, last.turnId); generation += 1;
      if (dismissed.size > 100) dismissed.delete(dismissed.keys().next().value!); }
  }, { flush: 'post' });
  const stop = onArtifactPresentation(event => {
    if (!options.enabled.value || event.sessionId !== options.sessionId.value) return;
    const presentation = event.presentation;
    if (presentation.kind === 'files') options.refreshFiles(presentation.files);
    if (dismissed.get(event.sessionId) === event.turnId) return;
    last = event;
    const current = ++generation;
    if (presentation.kind === 'files') options.openFiles(presentation.files, presentation.primaryPath);
    else void options.openCanvas(presentation.canvasId, () => current === generation && options.enabled.value && options.sessionId.value === event.sessionId).catch(options.reportError);
  });
  onScopeDispose(() => { generation += 1; stop(); });
}
