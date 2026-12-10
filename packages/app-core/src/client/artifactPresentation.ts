import type { ToolCall } from './types';
import { normalizeToolName } from '../lib/normalizeToolName';

export interface PresentedFile {
  path: string;
  title: string;
  type: string;
  size: number;
  updated_at: string | null;
  revision: string;
}
export type ArtifactPresentation =
  | { kind: 'files'; files: PresentedFile[]; primaryPath: string }
  | { kind: 'canvas'; canvasId: string; title: string; widgetId: string };

export function artifactPresentation(tool: Pick<ToolCall, 'name' | 'status' | 'resultText'>): ArtifactPresentation | undefined {
  if (tool.status !== 'ok' || !tool.resultText) return undefined;
  const name = normalizeToolName(tool.name);
  if (name !== 'present_artifact' && name !== 'workassets') return undefined;
  try {
    const result = JSON.parse(tool.resultText) as { canvas_view?: { canvas_id?: unknown; title?: unknown; widget_id?: unknown }; artifact_view?: { version?: unknown; files?: unknown; primary_path?: unknown } };
    if (name === 'workassets') {
      const view = result.canvas_view;
      if (view && typeof view.canvas_id === 'string' && view.canvas_id && typeof view.title === 'string' && typeof view.widget_id === 'string') return { kind: 'canvas', canvasId: view.canvas_id, title: view.title, widgetId: view.widget_id };
      return undefined;
    }
    const view = result.artifact_view;
    if (view?.version !== 1 || !Array.isArray(view.files) || !view.files.length || typeof view.primary_path !== 'string') return undefined;
    const files: unknown[] = view.files;
    if (!files.every(isPresentedFile) || !files.some(file => file.path === view.primary_path)) return undefined;
    return { kind: 'files', files, primaryPath: view.primary_path };
  } catch { return undefined; }
}

function isPresentedFile(value: unknown): value is PresentedFile {
  if (!value || typeof value !== 'object') return false;
  const file = value as Record<string, unknown>;
  return typeof file.path === 'string' && file.path.length > 0
    && typeof file.title === 'string' && typeof file.type === 'string'
    && typeof file.size === 'number' && Number.isFinite(file.size) && file.size >= 0
    && (file.updated_at === null || typeof file.updated_at === 'string')
    && typeof file.revision === 'string';
}
