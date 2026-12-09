import type { ToolCall } from '@moonshot-ai/app-core/client/types';
import { normalizeToolName } from '@moonshot-ai/app-core/lib';

export function workWidgetResult(tool: ToolCall): { widget_id: string; title: string } | undefined {
  if (normalizeToolName(tool.name) !== 'workassets' || tool.status !== 'ok' || !tool.resultText) return undefined;
  try {
    const result = JSON.parse(tool.resultText) as { widget_view?: { widget_id?: unknown; title?: unknown } };
    const view = result.widget_view;
    if (typeof view?.widget_id !== 'string' || !view.widget_id || typeof view.title !== 'string') return undefined;
    return { widget_id: view.widget_id, title: view.title };
  } catch { return undefined; }
}
