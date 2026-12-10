import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../ipc/ipc-channels';
import type { PinnedWidgetBridge } from '../../shared/widget-pin';

const bridge: PinnedWidgetBridge = {
  state: () => ipcRenderer.invoke(IPC.widgetState),
  command: command => ipcRenderer.invoke(IPC.widgetCommand, command),
  notifyWorkAssetsChanged: () => ipcRenderer.send(IPC.widgetAssetsChanged),
  onWorkAssetsChanged: callback => {
    const listener = () => callback();
    ipcRenderer.on(IPC.widgetAssetsChanged, listener);
    return () => ipcRenderer.removeListener(IPC.widgetAssetsChanged, listener);
  },
  onError: callback => {
    const listener = (_event: unknown, message: unknown) => { if (typeof message === 'string') callback(message); };
    ipcRenderer.on(IPC.widgetError, listener);
    return () => ipcRenderer.removeListener(IPC.widgetError, listener);
  },
};
contextBridge.exposeInMainWorld('kimiWidget', bridge);
