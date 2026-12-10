import type { PinnedWidgetBridge, WidgetPinBridge, WidgetPinRequest } from '../../../shared/widget-pin';

export function widgetPinBridge(): WidgetPinBridge | undefined {
  return (window as Window & { kimiDesktop?: Partial<WidgetPinBridge> }).kimiDesktop?.pinWidget
    ? (window as Window & { kimiDesktop: WidgetPinBridge }).kimiDesktop : undefined;
}

export function widgetStateBridge(): Pick<WidgetPinBridge, 'notifyWorkAssetsChanged' | 'onWorkAssetsChanged'> | undefined {
  const host = window as Window & { kimiWidget?: PinnedWidgetBridge };
  return host.kimiWidget ?? widgetPinBridge();
}

export async function pinWidget(request: WidgetPinRequest): Promise<void> {
  const bridge = widgetPinBridge();
  if (!bridge) throw new Error('桌面小组件需要桌面应用');
  await bridge.pinWidget(request);
}
