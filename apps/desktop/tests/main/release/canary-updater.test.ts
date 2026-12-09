import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  app: { isPackaged: true, getVersion: vi.fn(() => '1.0.5-canary.108.1.gaaaaaaaa') },
  open: vi.fn(async () => undefined),
  send: vi.fn(),
  feed: vi.fn(),
  check: vi.fn(async () => undefined),
  download: vi.fn(async () => undefined),
  install: vi.fn(),
  restart: {
    confirmRestart: vi.fn(async () => ({ proceed: true, continueSessionIds: [] })),
    prepareSessionContinue: vi.fn(),
  },
  fetch: vi.fn().mockResolvedValue({ ok: true, text: async () => 'Canary notes' }),
  configuredChannel: vi.fn(),
  regionSource: vi.fn(),
}));
vi.mock('electron', () => ({ app: mocks.app, net: { fetch: mocks.fetch }, shell: { openExternal: mocks.open } }));
vi.mock('../../../src/main/release/configuredChannel', () => ({ fetchConfiguredUpdateChannel: mocks.configuredChannel }));
vi.mock('../../../src/main/window/window-registry', () => ({ sendToRenderer: mocks.send, markQuitting: vi.fn() }));
vi.mock('../../../src/main/diagnostics/track', () => ({ trackDesktopEvent: vi.fn(), trySendDesktopEvent: vi.fn() }));
vi.mock('../../../src/main/app/ui-state', () => ({ isUpdateAutoDownloadEnabled: () => false, setUpdateAutoDownloadEnabled: vi.fn() }));
vi.mock('../../../src/main/server/region', () => ({ whenServerRegionSource: mocks.regionSource }));
vi.mock('electron-updater', async () => {
  const { EventEmitter } = await import('node:events');
  return { autoUpdater: Object.assign(new EventEmitter(), {
    autoDownload: true,
    autoInstallOnAppQuit: false,
    allowPrerelease: false,
    allowDowngrade: true,
    isUpdateSupported: vi.fn(async () => true),
    setFeedURL: mocks.feed,
    checkForUpdates: mocks.check,
    downloadUpdate: mocks.download,
    quitAndInstall: mocks.install,
  }) };
});

import { autoUpdater } from 'electron-updater';
import { initAutoUpdater, getUpdateStatus, requestUpdateCheck, requestUpdateDownload, requestUpdateInstall, manualUpdateDownloadUrl, getUpdateAutoDownload, setUpdateAutoDownload } from '../../../src/main/release/updater';

const updater = autoUpdater as typeof autoUpdater & EventEmitter;
const supported = updater.isUpdateSupported;
const realPlatform = process.platform;
const realArch = process.arch;

afterEach(() => {
  Object.defineProperty(process, 'arch', { value: realArch, configurable: true });
  Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true });
  updater.removeAllListeners();
  updater.isUpdateSupported = supported;
  updater.allowPrerelease = false;
  mocks.app.getVersion.mockReturnValue('1.0.5-canary.108.1.gaaaaaaaa');
  mocks.app.isPackaged = true;
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('built-in GitCode release source', () => {
  it('checks Canary updates and opens the domestic installer without depending on KAP', async () => {
    vi.useFakeTimers();
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
    initAutoUpdater(mocks.restart);
    expect(updater.allowPrerelease).toBe(true);
    expect(updater.allowDowngrade).toBe(false);
    expect(updater.autoDownload).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.feed).toHaveBeenCalledWith({ provider: 'generic', url: 'https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/desktop-updates/', channel: 'canary' });
    expect(mocks.configuredChannel).not.toHaveBeenCalled();
    expect(mocks.regionSource).not.toHaveBeenCalled();
    expect(mocks.check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    expect(mocks.check).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    expect(mocks.check).toHaveBeenCalledTimes(3);
    const checking = requestUpdateCheck();
    await vi.advanceTimersByTimeAsync(0);
    updater.emit('update-available', { version: '1.0.6-canary.109.1.gbbbbbbbb' });
    await expect(checking).resolves.toMatchObject({ outcome: 'available' });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.fetch).toHaveBeenCalledWith(expect.stringContaining('/releases/download/v1.0.6-canary.109.1.gbbbbbbbb/changelog.zh.md'));
    requestUpdateDownload();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.open).toHaveBeenCalledWith(manualUpdateDownloadUrl('1.0.6-canary.109.1.gbbbbbbbb'));
    expect(mocks.download).not.toHaveBeenCalled();
    updater.emit('update-downloaded', { version: '1.0.6-canary.109.1.gbbbbbbbb' });
    expect(getUpdateStatus()).toMatchObject({ state: 'available', manualInstall: true });
    await requestUpdateInstall();
    expect(mocks.install).not.toHaveBeenCalled();
  });
});

describe('channel isolation', () => {
  it('rejects Canary and Preview candidates on latest', async () => {
    vi.useFakeTimers();
    mocks.app.getVersion.mockReturnValue('1.0.5');
    initAutoUpdater(mocks.restart);
    const info = (version: string) => ({ version, files: [], path: '', sha512: '', releaseDate: '' });
    await expect(Promise.resolve(updater.isUpdateSupported(info('2.0.0-canary.1')))).resolves.toBe(false);
    await expect(Promise.resolve(updater.isUpdateSupported(info('2.0.0-preview.1')))).resolves.toBe(false);
    await expect(Promise.resolve(updater.isUpdateSupported(info('1.0.6')))).resolves.toBe(true);
    expect(updater.allowDowngrade).toBe(false);
  });
  it('does not opt stable builds into prereleases', () => {
    vi.useFakeTimers();
    mocks.app.getVersion.mockReturnValue('1.0.5-alpha.1');
    updater.allowPrerelease = true;
    initAutoUpdater(mocks.restart);
    expect(updater.allowPrerelease).toBe(false);
  });
  it('rejects latest and Preview updates on Canary, preserving platform requirements', async () => {
    vi.useFakeTimers();
    initAutoUpdater(mocks.restart);
    const info = (version: string) => ({ version, files: [], path: '', sha512: '', releaseDate: '' });
    await expect(Promise.resolve(updater.isUpdateSupported(info('1.0.6')))).resolves.toBe(false);
    await expect(Promise.resolve(updater.isUpdateSupported(info('1.0.6-preview.1')))).resolves.toBe(false);
    await expect(Promise.resolve(updater.isUpdateSupported(info('1.0.6-canary.1')))).resolves.toBe(true);
    expect(supported).toHaveBeenCalledOnce();
  });

  it('keeps latest builds on latest and disables Preview updates', async () => {
    vi.useFakeTimers();
    mocks.app.getVersion.mockReturnValue('1.0.5');
    initAutoUpdater(mocks.restart);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(updater.allowPrerelease).toBe(false);
    expect(mocks.feed).toHaveBeenCalledWith(expect.objectContaining({ channel: 'latest' }));
    expect(mocks.check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    expect(mocks.check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3.5 * 60 * 60 * 1000);
    expect(mocks.check).toHaveBeenCalledTimes(2);
    vi.clearAllMocks();
    mocks.app.getVersion.mockReturnValue('1.0.5-preview.1');
    initAutoUpdater(mocks.restart);
    expect(mocks.feed).not.toHaveBeenCalled();
  });

  it('does not configure or check updates in development', async () => {
    vi.useFakeTimers();
    mocks.app.isPackaged = false;
    initAutoUpdater(mocks.restart);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.feed).not.toHaveBeenCalled();
    expect(mocks.check).not.toHaveBeenCalled();
  });
});


describe('built-in GitCode platform updates', () => {
  it.each([['darwin', 'arm64', 'mac-arm64.dmg'], ['darwin', 'x64', 'mac-x64.dmg'], ['win32', 'x64', 'win-x64.exe']])('checks and opens the correct domestic installer on %s/%s', async (platform, arch, target) => {
    vi.useFakeTimers();
    Object.defineProperty(process, 'platform', { value: platform, configurable: true });
    Object.defineProperty(process, 'arch', { value: arch, configurable: true });
    mocks.app.getVersion.mockReturnValue('1.6.0');
    initAutoUpdater(mocks.restart);
    expect(mocks.feed).toHaveBeenCalledWith({ provider: 'generic', url: 'https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/desktop-updates/', channel: 'latest' });
    expect(updater.allowPrerelease).toBe(false);
    expect(updater.allowDowngrade).toBe(false);
    const checking = requestUpdateCheck();
    await vi.advanceTimersByTimeAsync(0);
    updater.emit('update-available', { version: '1.6.1' });
    await expect(checking).resolves.toEqual({ outcome: 'available', version: '1.6.1' });
    const base = 'https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.1/';
    expect(mocks.fetch).toHaveBeenCalledWith(`${base}changelog.zh.md`);
    expect(mocks.fetch).toHaveBeenCalledWith(`${base}changelog.en.md`);
    requestUpdateDownload();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.open).toHaveBeenCalledWith(`${base}YunyanWork-1.6.1-${target}`);
    expect(mocks.download).not.toHaveBeenCalled();
    expect(updater.autoInstallOnAppQuit).toBe(false);
    expect(getUpdateAutoDownload()).toBe(false);
    expect(() => setUpdateAutoDownload(true)).toThrow('manual installation');
    expect(updater.autoDownload).toBe(false);
    updater.emit('update-downloaded', { version: '1.6.1' });
    await requestUpdateInstall();
    expect(mocks.install).not.toHaveBeenCalled();
    expect(getUpdateStatus()).toMatchObject({ state: 'available', manualInstall: true });
    expect(mocks.feed).toHaveBeenCalledOnce();
  });

  it('reports a missing mirror channel as an error without switching to GitHub', async () => {
    vi.useFakeTimers();
    mocks.app.getVersion.mockReturnValue('1.6.0');
    initAutoUpdater(mocks.restart);
    const checking = requestUpdateCheck();
    await vi.advanceTimersByTimeAsync(0);
    updater.emit('error', Object.assign(new Error('HTTP 404: latest-mac.yml'), { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' }));
    await expect(checking).resolves.toEqual({ outcome: 'error', message: 'HTTP 404: latest-mac.yml' });
    expect(mocks.feed).toHaveBeenCalledOnce();
    expect(mocks.feed).toHaveBeenCalledWith(expect.objectContaining({ provider: 'generic' }));
  });
});


describe('manual update download failures', () => {
  it('rejects invalid versions and unavailable platform packages', () => {
    expect(() => manualUpdateDownloadUrl('../other', 'darwin', 'arm64')).toThrow('Invalid update version');
    expect(() => manualUpdateDownloadUrl('1.6.1', 'win32', 'arm64')).toThrow('No installer');
    expect(() => manualUpdateDownloadUrl('1.6.1', 'linux', 'x64')).toThrow('No installer');
  });

  it('reports browser launch failure without installing or claiming a completed download', async () => {
    vi.useFakeTimers();
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
    mocks.app.getVersion.mockReturnValue('1.6.0');
    mocks.open.mockRejectedValueOnce(new Error('Browser launch failed'));
    initAutoUpdater(mocks.restart);
    updater.emit('update-available', { version: '1.6.1' });
    requestUpdateDownload();
    await vi.advanceTimersByTimeAsync(0);
    expect(getUpdateStatus()).toMatchObject({ state: 'error', manualInstall: true, message: 'Browser launch failed' });
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.install).not.toHaveBeenCalled();
  });
});
