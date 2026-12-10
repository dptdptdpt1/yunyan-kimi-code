import { ipcRenderer } from 'electron';
import { IPC } from '../ipc-channels';
import { isWidgetPinRequest, type WidgetPinBridge } from '../../../shared/widget-pin';

export const widgetBridge: WidgetPinBridge = {
  pinWidget: request => ipcRenderer.invoke(IPC.widgetPin, request),
  restoreWidgetPins: () => ipcRenderer.invoke(IPC.widgetRestore),
  notifyWorkAssetsChanged: () => ipcRenderer.send(IPC.widgetAssetsChanged),
  onWorkAssetsChanged: callback => {
    const listener = () => callback();
    ipcRenderer.on(IPC.widgetAssetsChanged, listener);
    return () => ipcRenderer.removeListener(IPC.widgetAssetsChanged, listener);
  },
  onOpenWidgetBoard: callback => {
    const listener = (_event: unknown, value: unknown) => { if (isWidgetPinRequest(value)) callback(value); };
    ipcRenderer.on(IPC.widgetOpenBoard, listener);
    return () => ipcRenderer.removeListener(IPC.widgetOpenBoard, listener);
  },
};
