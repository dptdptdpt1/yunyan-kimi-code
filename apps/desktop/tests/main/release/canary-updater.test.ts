import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  app: { isPackaged: true, getVersion: vi.fn(() => '1.0.5-canary.108.1.gaaaaaaaa') },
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
vi.mock('electron', () => ({ app: mocks.app, net: { fetch: mocks.fetch } }));
vi.mock('../../../src/main/release/configuredChannel', () => ({ fetchConfiguredUpdateChannel: mocks.configuredChannel }));
vi.mock('../../../src/main/window/window-registry', () => ({ sendToRenderer: mocks.send, markQuitting: vi.fn() }));
vi.mock('../../../src/main/diagnostics/track', () => ({ trackDesktopEvent: vi.fn(), trySendDesktopEvent: vi.fn() }));
vi.mock('../../../src/main/app/ui-state', () => ({ isUpdateAutoDownloadEnabled: () => false, setUpdateAutoDownloadEnabled: vi.fn() }));
vi.mock('../../../src/main/server/region', () => ({ whenServerRegionSource: mocks.regionSource }));
vi.mock('../../../src/main/release/mac-ad-hoc-updater', async () => {
  const { autoUpdater } = await import('electron-updater');
  return { MacAdHocUpdater: vi.fn(function () { return autoUpdater; }) };
});
vi.mock('../../../src/main/release/mirror-nsis-updater', async () => {
  const { autoUpdater } = await import('electron-updater');
  return { MirrorNsisUpdater: vi.fn(function () { return autoUpdater; }) };
});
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
import { ElectronHttpExecutor } from 'electron-updater/out/electronHttpExecutor';
import { MultiSourceProvider } from '../../../src/main/release/multi-source-provider';
import { MirrorNsisUpdater } from '../../../src/main/release/mirror-nsis-updater';
import { GitCodeProvider } from '../../../src/main/release/gitcode-provider';
import { MacAdHocUpdater } from '../../../src/main/release/mac-ad-hoc-updater';
import { initAutoUpdater, getUpdateStatus, requestUpdateCheck, requestUpdateDownload, requestUpdateInstall } from '../../../src/main/release/updater';

const updater = autoUpdater as typeof autoUpdater & EventEmitter;
const supported = updater.isUpdateSupported;
const realPlatform = process.platform;

afterEach(() => {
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
  it('checks, downloads and installs from our repository without depending on KAP', async () => {
    vi.useFakeTimers();
    initAutoUpdater(mocks.restart);
    expect(updater.allowPrerelease).toBe(true);
    expect(updater.allowDowngrade).toBe(false);
    expect(updater.autoDownload).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.feed).toHaveBeenCalledWith({ provider: 'custom', updateProvider: GitCodeProvider, url: 'https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/desktop-updates/', channel: 'canary' });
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
    expect(mocks.fetch).toHaveBeenCalledWith(expect.stringContaining('/releases/download/v1.0.6-canary.109.1.gbbbbbbbb/changelog.zh.md'), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    requestUpdateDownload();
    expect(mocks.download).toHaveBeenCalledOnce();
    updater.emit('update-downloaded', { version: '1.0.6-canary.109.1.gbbbbbbbb' });
    expect(getUpdateStatus().state).toBe('downloaded');
    await requestUpdateInstall();
    expect(mocks.install).toHaveBeenCalled();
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


describe('built-in dual-source platform updates', () => {
  it.each(['darwin', 'win32'])('checks, downloads, and installs through the dual-source updater on %s', async (platform) => {
    vi.useFakeTimers();
    Object.defineProperty(process, 'platform', { value: platform, configurable: true });
    mocks.app.getVersion.mockReturnValue('1.6.0');
    initAutoUpdater(mocks.restart);
    expect(mocks.feed).toHaveBeenCalledWith({ provider: 'custom', updateProvider: MultiSourceProvider, url: 'https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/desktop-updates/', channel: 'latest' });
    expect(updater.allowPrerelease).toBe(false);
    expect(updater.allowDowngrade).toBe(false);
    const checking = requestUpdateCheck();
    await vi.advanceTimersByTimeAsync(0);
    updater.emit('update-available', { version: '1.6.1' });
    await expect(checking).resolves.toEqual({ outcome: 'available', version: '1.6.1' });
    const base = 'https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.1/';
    expect(mocks.fetch).toHaveBeenCalledWith(`${base}changelog.zh.md`, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(mocks.fetch).toHaveBeenCalledWith(`${base}changelog.en.md`, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    requestUpdateDownload();
    expect(mocks.download).toHaveBeenCalledOnce();
    updater.emit('download-progress', { percent: 42 });
    expect(getUpdateStatus()).toMatchObject({ state: 'downloading', percent: 42 });
    updater.emit('update-downloaded', { version: '1.6.1' });
    expect(getUpdateStatus()).toMatchObject({ state: 'downloaded', autoDownloadSupported: false });
    expect(updater.autoDownload).toBe(false);
    expect(updater.autoInstallOnAppQuit).toBe(false);
    expect(mocks.install).not.toHaveBeenCalled();
    expect(MacAdHocUpdater).toHaveBeenCalledTimes(platform === 'darwin' ? 1 : 0);
    expect(MirrorNsisUpdater).toHaveBeenCalledTimes(platform === 'win32' ? 1 : 0);
    await requestUpdateInstall();
    expect(mocks.install).toHaveBeenCalledOnce();
    expect(mocks.feed).toHaveBeenCalledOnce();
  });

  it.each(['darwin', 'win32'])('reports a final provider failure after all sources fail on %s', async (platform) => {
    vi.useFakeTimers();
    Object.defineProperty(process, 'platform', { value: platform, configurable: true });
    mocks.app.getVersion.mockReturnValue('1.6.0');
    initAutoUpdater(mocks.restart);
    const checking = requestUpdateCheck();
    await vi.advanceTimersByTimeAsync(0);
    updater.emit('error', Object.assign(new Error('All update sources failed: GitCode HTTP 404; GitHub HTTP 503'), { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' }));
    await expect(checking).resolves.toEqual({ outcome: 'error', message: 'All update sources failed: GitCode HTTP 404; GitHub HTTP 503' });
    expect(mocks.feed).toHaveBeenCalledOnce();
    expect(mocks.feed).toHaveBeenCalledWith(expect.objectContaining({ provider: 'custom', updateProvider: MultiSourceProvider }));
  });
});


describe('GitCode channel requests', () => {
  it.each([
    ['darwin', 'latest-mac.yml'],
    ['win32', 'latest.yml'],
  ] as const)('reads the channel without query parameters on %s', async (platform, filename) => {
    const executor = new ElectronHttpExecutor();
    const request = vi.spyOn(executor, 'request').mockImplementation(async (options) => {
      if (options.path?.includes('?')) throw new Error('HTTP 404');
      return 'version: 1.6.1\nfiles:\n  - url: https://example.test/update.zip\n    sha512: digest\n';
    });
    const provider = new GitCodeProvider({ url: 'https://example.test/releases/download/desktop-updates/', channel: 'latest' }, updater, {
      platform, executor, isUseMultipleRangeRequest: false,
    });
    await expect(provider.getLatestVersion()).resolves.toMatchObject({ version: '1.6.1' });
    expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      protocol: 'https:',
      hostname: 'example.test',
      path: `/releases/download/desktop-updates/${filename}`,
      headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
    }), undefined);
    request.mockRejectedValueOnce(new Error('HTTP 404'));
    await expect(provider.getLatestVersion()).rejects.toThrow('HTTP 404');
    request.mockRestore();
  });
});
