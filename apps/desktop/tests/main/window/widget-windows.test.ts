import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IPC } from '../../../src/main/ipc/ipc-channels';

const fixture = vi.hoisted(() => ({
  userData: '', quitting: false, failLoad: false,
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  listeners: new Map<string, (...args: unknown[]) => unknown>(),
  fetch: vi.fn<typeof fetch>(),
  main: { isDestroyed: () => false, isMinimized: () => false, show: vi.fn(), focus: vi.fn(), restore: vi.fn(), webContents: { id: 1, mainFrame: {}, getURL: () => 'app://renderer/index.html?kimi_embedded=1', send: vi.fn() } },
}));
class PinWindow extends EventEmitter {
  static windows: PinWindow[] = [];
  destroyed = false;
  webContents = Object.assign(new EventEmitter(), { id: PinWindow.windows.length + 2, mainFrame: {}, session: {}, send: vi.fn(), setWindowOpenHandler: vi.fn() });
  show = vi.fn();
  showInactive = vi.fn();
  focus = vi.fn();
  setAlwaysOnTop = vi.fn();
  setVisibleOnAllWorkspaces = vi.fn();
  loadURL = vi.fn(async () => { if (fixture.failLoad) throw new Error('Renderer failed to load'); });
  constructor(readonly options: { x: number; y: number; width: number; height: number; alwaysOnTop: boolean; webPreferences: Record<string, unknown> }) { super(); PinWindow.windows.push(this); }
  isDestroyed() { return this.destroyed; }
  getBounds() { const { x, y, width, height } = this.options; return { x, y, width, height }; }
  close() { this.emit('close'); this.destroyed = true; this.emit('closed'); }
}
vi.mock('electron', () => ({
  app: { getPath: () => fixture.userData, isPackaged: true },
  BrowserWindow: PinWindow,
  ipcMain: { handle: (channel: string, handler: (...args: unknown[]) => unknown) => fixture.handlers.set(channel, handler), on: (channel: string, listener: (...args: unknown[]) => unknown) => fixture.listeners.set(channel, listener) },
  net: { fetch: fixture.fetch },
  screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1201, height: 801 } }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1201, height: 801 } }), getCursorScreenPoint: () => ({ x: 10, y: 10 }) },
}));
vi.mock('../../../src/main/window/window-registry', () => ({ getMainWindow: () => fixture.main, isMarkedQuitting: () => fixture.quitting }));
vi.mock('../../../src/main/server/region', () => ({ serverRequestTarget: () => ({ baseUrl: 'http://127.0.0.1:7777', authorization: 'Bearer YOUR_API_KEY' }) }));
vi.mock('../../../src/main/server/server-auth', () => ({ installEmbeddedServerAuthInjection: vi.fn(), registerAppWebContents: vi.fn() }));
vi.mock('../../../src/main/diagnostics/log', () => ({ log: { warn: vi.fn() } }));
function event(sender = fixture.main.webContents) { return { sender, senderFrame: sender.mainFrame }; }
function invoke(channel: string, source: unknown, payload?: unknown) { return Promise.resolve().then(() => fixture.handlers.get(channel)!(source, payload)); }
function pinEvent(pin: PinWindow) { return { sender: pin.webContents, senderFrame: pin.webContents.mainFrame }; }
async function register() { const module = await import('../../../src/main/window/widget-windows'); module.registerWidgetIpc(); return module; }
beforeEach(async () => {
  vi.resetModules(); vi.clearAllMocks();
  fixture.quitting = false; fixture.failLoad = false;
  fixture.userData = mkdtempSync(join(tmpdir(), 'widget-window-test-'));
  fixture.handlers.clear(); fixture.listeners.clear(); PinWindow.windows = [];
  fixture.fetch.mockImplementation(async () => Response.json({ code: 0, data: { widgets: [{ id: 'counter', html: '<button>Count</button>' }], canvases: [{ id: 'board', placements: [{ widget_id: 'counter' }] }] } }));
  await register();
});
afterEach(() => { for (const win of PinWindow.windows) if (!win.destroyed) win.close(); rmSync(fixture.userData, { recursive: true, force: true }); vi.useRealTimers(); });

describe('desktop widget windows', () => {
  it('pins a validated widget once and restores its position, dimensions and topmost choice after restart', async () => {
    await Promise.all([invoke(IPC.widgetPin, event(), { widgetId: 'counter', canvasId: 'board' }), invoke(IPC.widgetPin, event(), { widgetId: 'counter' })]);
    expect(PinWindow.windows).toHaveLength(1);
    const win = PinWindow.windows[0]!;
    expect(win.options.alwaysOnTop).toBe(false);
    expect(win.options.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false });
    expect(win.loadURL).toHaveBeenCalledWith('app://renderer/widget-pin/index.html?kimi_origin=http%3A%2F%2F127.0.0.1%3A7777&kimi_embedded=1');
    expect(win.showInactive).toHaveBeenCalledOnce();
    expect(win.focus).toHaveBeenCalledOnce();
    await invoke(IPC.widgetCommand, pinEvent(win), 'toggle-top');
    Object.assign(win.options, { x: 50, y: 60, width: 560, height: 390 });
    fixture.quitting = true; win.close();
    expect(JSON.parse(readFileSync(join(fixture.userData, 'widget-windows.json'), 'utf8'))).toMatchObject([{ open: true, alwaysOnTop: true, bounds: { x: 50, y: 60, width: 560, height: 390 } }]);
    fixture.quitting = false; vi.resetModules(); await register();
    await invoke(IPC.widgetRestore, event());
    const restored = PinWindow.windows[1]!;
    expect(restored.options).toMatchObject({ x: 50, y: 60, width: 560, height: 390, alwaysOnTop: true });
    await invoke(IPC.widgetCommand, pinEvent(restored), 'open-board');
    expect(fixture.main.webContents.send).toHaveBeenCalledWith(IPC.widgetOpenBoard, { widgetId: 'counter', canvasId: 'board', alwaysOnTop: true });
    await invoke(IPC.widgetCommand, pinEvent(restored), 'close');
    expect(JSON.parse(readFileSync(join(fixture.userData, 'widget-windows.json'), 'utf8'))).toMatchObject([{ open: false }]);
    expect(fixture.fetch.mock.calls.every(([, options]) => !options?.method || options.method === 'GET')).toBe(true);
  });

  it('clears the open record when renderer loading fails before the window is ready', async () => {
    fixture.failLoad = true;
    await expect(invoke(IPC.widgetPin, event(), { widgetId: 'counter' })).rejects.toThrow('Renderer failed to load');
    expect(PinWindow.windows[0]!.destroyed).toBe(true);
    expect(JSON.parse(readFileSync(join(fixture.userData, 'widget-windows.json'), 'utf8'))).toMatchObject([{ open: false }]);
    fixture.failLoad = false;
    await invoke(IPC.widgetRestore, event());
    expect(PinWindow.windows).toHaveLength(1);
  });

  it('rejects unknown windows, subframes, missing widgets and mismatched canvases', async () => {
    await expect(invoke(IPC.widgetPin, { sender: {}, senderFrame: {} }, { widgetId: 'counter' })).rejects.toThrow('只有主窗口');
    await expect(invoke(IPC.widgetPin, { sender: fixture.main.webContents, senderFrame: {} }, { widgetId: 'counter' })).rejects.toThrow('只有主窗口');
    await expect(invoke(IPC.widgetPin, event(), { widgetId: '../counter' })).rejects.toThrow('标识无效');
    await expect(invoke(IPC.widgetPin, event(), { widgetId: 'missing' })).rejects.toThrow('不存在');
    await expect(invoke(IPC.widgetPin, event(), { widgetId: 'counter', canvasId: 'wrong' })).rejects.toThrow('未挂载');
    expect(PinWindow.windows).toHaveLength(0);
    await invoke(IPC.widgetPin, event(), { widgetId: 'counter' });
    const win = PinWindow.windows[0]!;
    await expect(invoke(IPC.widgetPin, pinEvent(win), { widgetId: 'counter' })).rejects.toThrow('只有主窗口');
    await expect(invoke(IPC.widgetCommand, { sender: win.webContents, senderFrame: {} }, 'close')).rejects.toThrow('无权控制');
    await expect(invoke(IPC.widgetCommand, event(), 'close')).rejects.toThrow('无权控制');
    expect(win.destroyed).toBe(false);
  });

  it('broadcasts backend invalidations between trusted main and pin windows only', async () => {
    await invoke(IPC.widgetPin, event(), { widgetId: 'counter' });
    const win = PinWindow.windows[0]!;
    fixture.listeners.get(IPC.widgetAssetsChanged)!(event());
    expect(win.webContents.send).toHaveBeenCalledWith(IPC.widgetAssetsChanged);
    fixture.listeners.get(IPC.widgetAssetsChanged)!(pinEvent(win));
    expect(fixture.main.webContents.send).toHaveBeenCalledWith(IPC.widgetAssetsChanged);
    fixture.main.webContents.send.mockClear();
    fixture.listeners.get(IPC.widgetAssetsChanged)!({ sender: win.webContents, senderFrame: {} });
    expect(fixture.main.webContents.send).not.toHaveBeenCalled();
  });

  it('keeps remembered windows visible after a monitor is removed and rejects corrupt records', async () => {
    const { visibleWidgetBounds } = await import('../../../src/main/window/widget-windows');
    expect(visibleWidgetBounds({ x: -2000, y: 3000, width: 1600, height: 900 }, { x: 0, y: 0, width: 1201, height: 801 })).toEqual({ x: 0, y: 0, width: 1201, height: 801 });
    expect(Object.values(visibleWidgetBounds(undefined, { x: 0, y: 0, width: 1201, height: 801 })).every(Number.isInteger)).toBe(true);
    writeFileSync(join(fixture.userData, 'widget-windows.json'), JSON.stringify([{ widgetId: 'counter', bounds: {} }]));
    await expect(invoke(IPC.widgetRestore, event())).rejects.toThrow('窗口记录无效');
  });
});
