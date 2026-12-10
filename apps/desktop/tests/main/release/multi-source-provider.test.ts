import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppUpdater, UpdateInfo } from 'electron-updater';
import { CancellationToken } from 'electron-updater/out/types';
import { ElectronHttpExecutor } from 'electron-updater/out/electronHttpExecutor';
import type { DownloadUpdateOptions } from 'electron-updater/out/AppUpdater';
import { MultiSourceProvider, RELEASE_SOURCES, isReleaseAsset } from '../../../src/main/release/multi-source-provider';
import { withMirrorDownload } from '../../../src/main/release/mirror-download';

const sha = Buffer.alloc(64, 1).toString('base64');
const realArch = process.arch;
afterEach(() => {
  Object.defineProperty(process, 'arch', { value: realArch, configurable: true });
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function manifest(version: string, platform = 'darwin', arch = process.arch as string, hash = sha): string {
  const name = platform === 'darwin' ? `YunyanWork-${version}-mac-${arch}.zip` : `YunyanWork-${version}-win-${arch}.exe`;
  return JSON.stringify({ version, releaseDate: '2026-12-10T04:00:00Z', files: [{ url: name, sha512: hash, size: 2048 }] });
}

function setup(gitcode: string | Error, github: string | Error, platform: 'darwin' | 'win32' = 'darwin') {
  const executor = new ElectronHttpExecutor();
  const request = vi.spyOn(executor, 'request').mockImplementation(async (options) => {
    const response = options.hostname === 'gitcode.com' ? gitcode : github;
    if (response instanceof Error) throw response;
    return response;
  });
  const warn = vi.fn();
  const provider = new MultiSourceProvider({ channel: 'latest' }, { logger: { warn } } as unknown as AppUpdater, {
    executor, platform, isUseMultipleRangeRequest: false,
  });
  return { provider, request, warn };
}

function downloadOptions(provider: MultiSourceProvider, info: UpdateInfo): DownloadUpdateOptions {
  return {
    updateInfoAndProvider: { provider, info }, cancellationToken: new CancellationToken(),
    requestHeaders: {}, disableWebInstaller: true, disableDifferentialDownload: true,
  };
}

describe('automatic release selection', () => {
  it.each([['darwin', 'arm64'], ['darwin', 'x64'], ['win32', 'x64']] as const)('prefers GitCode for identical %s %s releases and pins a verified alternate', async (platform, arch) => {
    Object.defineProperty(process, 'arch', { value: arch, configurable: true });
    const { provider, request } = setup(manifest('1.6.5', platform, arch), manifest('1.6.5', platform, arch), platform);
    const info = await provider.getLatestVersion();
    expect(provider.resolveFiles(info)[0]!.url.href).toContain(`${RELEASE_SOURCES[0].base}v1.6.5/`);
    expect(provider.alternativeFor(info)?.files[0]!.url).toContain(`${RELEASE_SOURCES[1].base}v1.6.5/`);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.every(([options]) => !options.path?.includes('?'))).toBe(true);
    expect(request.mock.calls.map(([options]) => options.path)).toContain(platform === 'darwin'
      ? '/dptdptdpt1/yunyan-kimi-code/releases/latest/download/latest-mac.yml'
      : '/dptdptdpt1/yunyan-kimi-code/releases/latest/download/latest.yml');
  });

  it.each([['1.6.4', '1.6.5', 'github.com'], ['1.6.6', '1.6.5', 'gitcode.com']])('selects the newer release: %s / %s', async (gitcode, github, host) => {
    const { provider } = setup(manifest(gitcode), manifest(github));
    const info = await provider.getLatestVersion();
    expect(provider.resolveFiles(info)[0]!.url.hostname).toBe(host);
    expect(provider.alternativeFor(info)).toBeUndefined();
  });

  it.each([0, 1])('uses the other source if source %s fails', async (failed) => {
    const error = new Error('HTTP 503');
    const { provider, warn } = setup(failed === 0 ? error : manifest('1.6.5'), failed === 1 ? error : manifest('1.6.5'));
    expect((await provider.getLatestVersion()).version).toBe('1.6.5');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('HTTP 503'));
  });

  it('reports both source failures', async () => {
    const { provider } = setup(new Error('HTTP 404'), new Error('network down'));
    await expect(provider.getLatestVersion()).rejects.toThrow(/GitCode.*404.*GitHub.*network down/);
  });

  it('bounds a stalled source and cancels its request', async () => {
    vi.useFakeTimers();
    const { provider, request } = setup('', manifest('1.6.5'));
    let cancelled = false;
    request.mockImplementation(async (options, token) => {
      if (options.hostname !== 'gitcode.com') return manifest('1.6.5');
      return token!.createPromise<string>((_resolve, _reject, onCancel) => { onCancel(() => { cancelled = true; }); });
    });
    const result = provider.getLatestVersion();
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await result).version).toBe('1.6.5');
    expect(cancelled).toBe(true);
  });

  it.each([
    manifest('1.6.6-canary.1'), manifest('1.6.5', 'darwin', 'invalid'), manifest('1.6.5', 'darwin', process.arch, 'bad-hash'),
    JSON.stringify({ version: '1.6.5', files: [] }),
    manifest('1.6.5').replace('"size":2048', '"size":-1'),
    manifest('1.6.5').replace('"url":"', '"url":"https://untrusted.example/'),
  ])('rejects invalid release metadata instead of offering it', async (invalid) => {
    const { provider } = setup(invalid, new Error('offline'));
    await expect(provider.getLatestVersion()).rejects.toThrow('All update sources failed');
  });

  it('accepts GitCode absolute version URLs but rejects other repositories and versions', async () => {
    const relative = JSON.parse(manifest('1.6.5')) as UpdateInfo;
    const name = relative.files[0]!.url;
    relative.files[0]!.url = `${RELEASE_SOURCES[0].base}v1.6.5/${name}`;
    const { provider } = setup(JSON.stringify(relative), manifest('1.6.5'));
    expect((await provider.getLatestVersion()).files[0]!.url).toBe(relative.files[0]!.url);
    expect(isReleaseAsset(new URL(`${RELEASE_SOURCES[1].base}v1.6.5/${name}`), '1.6.5', name)).toBe(true);
    expect(isReleaseAsset(new URL(`${RELEASE_SOURCES[1].base}v1.6.4/${name}`), '1.6.5', name)).toBe(false);
    expect(isReleaseAsset(new URL(`https://github.com/other/repo/releases/download/v1.6.5/${name}`), '1.6.5', name)).toBe(false);
  });

  it.each(['hash', 'size'])('never switches to a same-version package with a different %s', async (field) => {
    const other = JSON.parse(manifest('1.6.5')) as UpdateInfo;
    if (field === 'hash') other.files[0] = { ...other.files[0]!, sha512: Buffer.alloc(64, 2).toString('base64') };
    else other.files[0]!.size = 4096;
    const { provider } = setup(manifest('1.6.5'), JSON.stringify(other));
    expect(provider.alternativeFor(await provider.getLatestVersion())).toBeUndefined();
  });
});

describe('verified mirror downloads', () => {
  it('switches once inside the active download and keeps the original version after another check', async () => {
    const { provider, request, warn } = setup(manifest('1.6.5'), manifest('1.6.5'));
    const options = downloadOptions(provider, await provider.getLatestVersion());
    request.mockResolvedValue(manifest('1.6.6'));
    await provider.getLatestVersion();
    const download = vi.fn(async (attempt: DownloadUpdateOptions) => {
      const url = provider.resolveFiles(attempt.updateInfoAndProvider.info)[0]!.url;
      if (url.hostname === 'gitcode.com') throw Object.assign(new Error('connection lost'), { code: 'ECONNRESET' });
      expect(url.href).toContain('/v1.6.5/');
      expect(attempt.updateInfoAndProvider.info.files[0]!.sha512).toBe(sha);
      return { updateFile: 'verified.zip' };
    });
    await expect(withMirrorDownload(options, download, warn)).resolves.toEqual({ updateFile: 'verified.zip' });
    expect(download).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('connection lost'));
  });

  it.each(['ENOSPC', 'EACCES', 'ERR_UPDATER_INVALID_SIGNATURE', 'ERR_CANCELLED'])('does not switch for %s', async (code) => {
    const { provider, warn } = setup(manifest('1.6.5'), manifest('1.6.5'));
    const options = downloadOptions(provider, await provider.getLatestVersion());
    const error = Object.assign(new Error(code), { code });
    const download = vi.fn().mockRejectedValue(error);
    await expect(withMirrorDownload(options, download, warn)).rejects.toBe(error);
    expect(download).toHaveBeenCalledOnce();
  });

  it('does not switch after cancellation even when the transport reports a network error', async () => {
    const { provider, warn } = setup(manifest('1.6.5'), manifest('1.6.5'));
    const options = downloadOptions(provider, await provider.getLatestVersion());
    const error = Object.assign(new Error('closed'), { code: 'ECONNRESET' });
    const download = vi.fn(async () => { options.cancellationToken.cancel(); throw error; });
    await expect(withMirrorDownload(options, download, warn)).rejects.toBe(error);
    expect(download).toHaveBeenCalledOnce();
  });

  it('reports both failures without looping or accepting an unverified download', async () => {
    const { provider, warn } = setup(manifest('1.6.5'), manifest('1.6.5'));
    const options = downloadOptions(provider, await provider.getLatestVersion());
    const download = vi.fn().mockRejectedValueOnce(Object.assign(new Error('bad checksum'), { code: 'ERR_CHECKSUM_MISMATCH' }))
      .mockRejectedValueOnce(new Error('GitHub offline'));
    await expect(withMirrorDownload(options, download, warn)).rejects.toThrow('Both update downloads failed: Error: bad checksum; Error: GitHub offline');
    expect(download).toHaveBeenCalledTimes(2);
  });
});
