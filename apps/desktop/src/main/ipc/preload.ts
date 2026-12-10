import { contextBridge } from 'electron';
import { widgetBridge } from './bridge/widgetBridge';
import type { WidgetPinBridge } from '../../shared/widget-pin';
import { browserBridge, type BrowserBridge } from './bridge/browserBridge';
import { releaseBridge, type ReleaseBridge } from './bridge/releaseBridge';
import { systemBridge, type SystemBridge } from './bridge/systemBridge';
import { windowBridge, type WindowBridge } from './bridge/windowBridge';

export type KimiDesktopApi = WindowBridge & ReleaseBridge & SystemBridge & BrowserBridge & WidgetPinBridge;

export const api: KimiDesktopApi = {
  ...windowBridge,
  ...widgetBridge,
  ...releaseBridge,
  ...systemBridge,
  ...browserBridge,
};

contextBridge.exposeInMainWorld('kimiDesktop', api);
