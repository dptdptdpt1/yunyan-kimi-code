export interface WidgetPinRequest { widgetId: string; canvasId?: string }
export interface WidgetPinState extends WidgetPinRequest { alwaysOnTop: boolean }
export type WidgetPinCommand = 'close' | 'toggle-top' | 'open-board';
export interface WidgetPinBridge {
  pinWidget(request: WidgetPinRequest): Promise<void>;
  restoreWidgetPins(): Promise<void>;
  notifyWorkAssetsChanged(): void;
  onWorkAssetsChanged(callback: () => void): () => void;
  onOpenWidgetBoard(callback: (request: WidgetPinRequest) => void): () => void;
}
export interface PinnedWidgetBridge {
  state(): Promise<WidgetPinState>;
  command(command: WidgetPinCommand): Promise<WidgetPinState>;
  notifyWorkAssetsChanged(): void;
  onWorkAssetsChanged(callback: () => void): () => void;
  onError(callback: (message: string) => void): () => void;
}
export function isWidgetPinRequest(value: unknown): value is WidgetPinRequest {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return typeof item['widgetId'] === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(item['widgetId'])
    && (item['canvasId'] === undefined || (typeof item['canvasId'] === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(item['canvasId'])));
}
