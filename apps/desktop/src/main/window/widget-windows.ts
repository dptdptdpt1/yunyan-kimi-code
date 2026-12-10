import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, net, screen, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { IPC } from '../ipc/ipc-channels';
import { getMainWindow, isMarkedQuitting } from './window-registry';
import { isMainRendererSender } from '../ipc/sender';
import { serverRequestTarget } from '../server/region';
import { installEmbeddedServerAuthInjection, registerAppWebContents } from '../server/server-auth';
import { log } from '../diagnostics/log';
import { isWidgetPinRequest, type WidgetPinRequest, type WidgetPinState } from '../../shared/widget-pin';

type Bounds = { x: number; y: number; width: number; height: number };
interface SavedPin extends WidgetPinState { server: string; bounds: Bounds; open: boolean }
interface Pin { window: BrowserWindow; saved: SavedPin; timer?: ReturnType<typeof setTimeout> }
const pins = new Map<string, Pin>();
let saved: SavedPin[] | undefined;

export function visibleWidgetBounds(bounds: Bounds | undefined, area: Bounds): Bounds {
  if (![area.x, area.y, area.width, area.height, ...(bounds ? Object.values(bounds) : [])].every(Number.isFinite) || area.width < 1 || area.height < 1) throw new Error('桌面小组件窗口位置无效');
  const width = Math.round(Math.min(area.width, Math.max(240, bounds?.width ?? 480)));
  const height = Math.round(Math.min(area.height, Math.max(180, bounds?.height ?? 440)));
  return {
    width, height,
    x: Math.round(Math.max(area.x, Math.min(bounds?.x ?? area.x + (area.width - width) / 2, area.x + area.width - width))),
    y: Math.round(Math.max(area.y, Math.min(bounds?.y ?? area.y + (area.height - height) / 2, area.y + area.height - height))),
  };
}

function isSavedPin(value: unknown): value is SavedPin {
  if (!isWidgetPinRequest(value)) return false;
  const item = value as unknown as Record<string, unknown>;
  const bounds = item['bounds'] as Bounds | undefined;
  return typeof item['server'] === 'string' && typeof item['alwaysOnTop'] === 'boolean' && typeof item['open'] === 'boolean'
    && !!bounds && [bounds.x, bounds.y, bounds.width, bounds.height].every(value => typeof value === 'number' && Number.isSafeInteger(value))
    && bounds.width >= 1 && bounds.height >= 1;
}

function entries(): SavedPin[] {
  if (saved) return saved;
  let raw: string;
  try { raw = readFileSync(join(app.getPath('userData'), 'widget-windows.json'), 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return saved = [];
    throw error;
  }
  const value: unknown = JSON.parse(raw);
  if (!Array.isArray(value) || !value.every(isSavedPin)) throw new Error('桌面小组件窗口记录无效');
  return saved = value;
}

function persist(): void {
  mkdirSync(app.getPath('userData'), { recursive: true });
  writeFileSync(join(app.getPath('userData'), 'widget-windows.json'), JSON.stringify(entries()), { mode: 0o600 });
}

function connection(): { server: string; baseUrl: string; authorization?: string; embedded: boolean } {
  const target = serverRequestTarget();
  const main = getMainWindow();
  if (!target || !main || main.isDestroyed()) throw new Error('主窗口尚未连接服务');
  const embedded = new URL(main.webContents.getURL()).searchParams.get('kimi_embedded') === '1';
  return { ...target, embedded, server: embedded ? 'embedded' : target.baseUrl };
}

function key(server: string, widgetId: string): string { return JSON.stringify([server, widgetId]); }

async function validateWidget(request: WidgetPinRequest, target: ReturnType<typeof connection>): Promise<WidgetPinRequest> {
  const response = await net.fetch(`${target.baseUrl}/api/v1/work-assets`, {
    headers: target.authorization ? { Authorization: target.authorization } : {},
    signal: AbortSignal.timeout(15000), redirect: 'error',
  });
  if (!response.ok) throw new Error(`读取小组件失败（${response.status}）`);
  const body: unknown = await response.json();
  if (!body || typeof body !== 'object') throw new Error('小组件服务返回了无效数据');
  const envelope = body as { code?: unknown; msg?: unknown; data?: { widgets?: unknown[]; canvases?: unknown[] } };
  if (envelope.code !== 0) throw new Error(typeof envelope.msg === 'string' ? envelope.msg : '读取小组件失败');
  const widget = envelope.data?.widgets?.find(value => value && typeof value === 'object' && (value as { id?: unknown }).id === request.widgetId) as { html?: unknown } | undefined;
  if (!widget) throw new Error('小组件不存在或已被删除');
  if (typeof widget.html !== 'string' || !widget.html.trim()) throw new Error('小组件尚未生成完成');
  const canvas = envelope.data?.canvases?.find(value => {
    if (!value || typeof value !== 'object') return false;
    const item = value as { id?: unknown; placements?: unknown };
    return (!request.canvasId || request.canvasId === item.id) && Array.isArray(item.placements)
      && item.placements.some(value => value && typeof value === 'object' && (value as { widget_id?: unknown }).widget_id === request.widgetId);
  }) as { id?: unknown } | undefined;
  if (request.canvasId && !canvas) throw new Error('小组件未挂载到指定看板');
  return { widgetId: request.widgetId, ...(typeof canvas?.id === 'string' ? { canvasId: canvas.id } : {}) };
}

function rendererUrl(target: ReturnType<typeof connection>): string {
  const dev = process.env['KIMI_RENDERER_DEV_URL'];
  const url = new URL('widget-pin/index.html', !app.isPackaged && dev ? dev : 'app://renderer/');
  url.searchParams.set('kimi_origin', target.baseUrl);
  if (target.embedded) url.searchParams.set('kimi_embedded', '1');
  return url.href;
}

function state(pin: Pin): WidgetPinState {
  return { widgetId: pin.saved.widgetId, canvasId: pin.saved.canvasId, alwaysOnTop: pin.saved.alwaysOnTop };
}

function report(pin: Pin, error: unknown): void {
  const message = `无法保存桌面小组件窗口：${error instanceof Error ? error.message : String(error)}`;
  log.warn(message);
  if (!pin.window.isDestroyed()) pin.window.webContents.send(IPC.widgetError, message);
}

async function open(request: WidgetPinRequest): Promise<void> {
  const target = connection();
  const validated = await validateWidget(request, target);
  if (connection().server !== target.server || connection().baseUrl !== target.baseUrl) throw new Error('服务连接已改变，请重新固定小组件');
  const id = key(target.server, request.widgetId);
  const existing = pins.get(id);
  if (existing && !existing.window.isDestroyed()) { existing.window.show(); existing.window.focus(); return; }
  const previous = entries().find(item => key(item.server, item.widgetId) === id);
  const area = previous ? screen.getDisplayMatching(previous.bounds).workArea : screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const entry: SavedPin = { ...validated, server: target.server, alwaysOnTop: previous?.alwaysOnTop ?? false, bounds: visibleWidgetBounds(previous?.bounds, area), open: true };
  const win = new BrowserWindow({
    ...entry.bounds, minWidth: 240, minHeight: 180, frame: false, transparent: true, resizable: true,
    show: false, alwaysOnTop: entry.alwaysOnTop, skipTaskbar: true,
    webPreferences: { preload: join(__dirname, 'widgetPreload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const pin: Pin = { window: win, saved: entry };
  pins.set(id, pin);
  if (previous) entries().splice(entries().indexOf(previous), 1, entry); else entries().push(entry);
  const saveBounds = (): void => {
    if (win.isDestroyed()) return;
    entry.bounds = win.getBounds();
    try { persist(); } catch (error) { report(pin, error); }
  };
  const scheduleBounds = (): void => { clearTimeout(pin.timer); pin.timer = setTimeout(saveBounds, 200); };
  win.on('move', scheduleBounds);
  win.on('resize', scheduleBounds);
  win.on('close', () => {
    clearTimeout(pin.timer);
    entry.open = isMarkedQuitting();
    saveBounds();
  });
  win.on('closed', () => { clearTimeout(pin.timer); pins.delete(id); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  installEmbeddedServerAuthInjection(win.webContents.session);
  registerAppWebContents(win.webContents);
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  try {
    persist();
    await win.loadURL(rendererUrl(target));
    if (!win.isDestroyed()) win.showInactive();
  } catch (error) {
    if (!win.isDestroyed()) win.close();
    entry.open = false;
    persist();
    throw error;
  }
}

function trustedMain(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return isMainRendererSender(event.sender) && event.senderFrame === event.sender.mainFrame;
}

function pinFor(event: IpcMainEvent | IpcMainInvokeEvent): Pin {
  const pin = [...pins.values()].find(pin => !pin.window.isDestroyed() && pin.window.webContents === event.sender);
  if (!pin || event.senderFrame !== event.sender.mainFrame) throw new Error('无权控制桌面小组件窗口');
  return pin;
}

export function registerWidgetIpc(): void {
  ipcMain.handle(IPC.widgetPin, async (event, request: unknown) => {
    if (!trustedMain(event)) throw new Error('只有主窗口可以固定小组件');
    if (!isWidgetPinRequest(request)) throw new Error('小组件标识无效');
    await open(request);
  });
  ipcMain.handle(IPC.widgetRestore, async event => {
    if (!trustedMain(event)) throw new Error('只有主窗口可以恢复小组件');
    const target = connection();
    const failures: string[] = [];
    for (const item of [...entries()].filter(item => item.open && item.server === target.server)) {
      try { await open(item); } catch (error) { failures.push(`${item.widgetId}: ${error instanceof Error ? error.message : String(error)}`); }
    }
    if (failures.length) throw new Error(`桌面小组件恢复失败：${failures.join('；')}`);
  });
  ipcMain.handle(IPC.widgetState, event => state(pinFor(event)));
  ipcMain.handle(IPC.widgetCommand, (event, command: unknown) => {
    const pin = pinFor(event);
    if (command === 'close') pin.window.close();
    else if (command === 'toggle-top') {
      pin.saved.alwaysOnTop = !pin.saved.alwaysOnTop;
      pin.window.setAlwaysOnTop(pin.saved.alwaysOnTop);
      persist();
    } else if (command === 'open-board') {
      const main = getMainWindow();
      if (!main || main.isDestroyed()) throw new Error('主窗口不可用');
      if (connection().server !== pin.saved.server) throw new Error('主窗口已切换服务，请先返回原服务');
      if (main.isMinimized()) main.restore();
      main.show(); main.focus();
      main.webContents.send(IPC.widgetOpenBoard, state(pin));
    } else throw new Error('不支持的桌面小组件操作');
    return state(pin);
  });
  ipcMain.on(IPC.widgetAssetsChanged, event => {
    let server: string;
    if (trustedMain(event)) server = connection().server;
    else {
      try { server = pinFor(event).saved.server; } catch { return; }
    }
    for (const pin of pins.values()) {
      if (pin.saved.server === server && !pin.window.isDestroyed() && pin.window.webContents !== event.sender) pin.window.webContents.send(IPC.widgetAssetsChanged);
    }
    const main = getMainWindow();
    if (main && !main.isDestroyed() && main.webContents !== event.sender && connection().server === server) main.webContents.send(IPC.widgetAssetsChanged);
  });
}
