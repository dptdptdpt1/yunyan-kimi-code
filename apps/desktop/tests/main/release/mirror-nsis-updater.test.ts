import { createServer, request as httpRequest } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import { ElectronHttpExecutor } from 'electron-updater/out/electronHttpExecutor';
import { MirrorNsisUpdater } from '../../../src/main/release/mirror-nsis-updater';
import { MultiSourceProvider, RELEASE_SOURCES } from '../../../src/main/release/multi-source-provider';

const platform = process.platform;
const arch = process.arch;
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  Object.defineProperty(process, 'arch', { value: arch, configurable: true });
  vi.restoreAllMocks();
});

async function runDownload(mirror: 'valid' | 'corrupted', verify: (result: { downloads: Promise<string[][]>; errors: Mock; downloaded: Mock; bytes: Buffer }) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'yunyan-update-'));
  const bytes = Buffer.from('update archive fixture');
  const sha512 = createHash('sha512').update(bytes).digest('base64');
  const server = createServer((request, response) => {
    if (request.url === '/gitcode.com') {
      response.writeHead(404);
      response.end();
    } else {
      const body = mirror === 'valid' ? bytes : Buffer.from('tampered archive');
      response.writeHead(200, { 'content-length': body.length });
      response.end(body);
    }
  });
  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test listener');
    const executor = new ElectronHttpExecutor();
    const metadata = JSON.stringify({ version: '1.6.6', releaseDate: '2026-12-10T04:00:00Z', files: [
      { url: 'YunyanWork-1.6.6-win-x64.exe', size: bytes.length, sha512 },
    ] });
    vi.spyOn(executor, 'request').mockResolvedValue(metadata);
    const transport = vi.spyOn(executor, 'createRequest').mockImplementation((options, callback) =>
      httpRequest({ hostname: '127.0.0.1', port: address.port, path: `/${options.hostname}` }, callback) as unknown as ReturnType<ElectronHttpExecutor['createRequest']>,
    );
    const configPath = join(directory, 'app-update.yml');
    await writeFile(configPath, 'updaterCacheDirName: test-updater\n');
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    Object.defineProperty(process, 'arch', { value: 'x64', configurable: true });
    const updater = new MirrorNsisUpdater(null, {
      version: '1.6.5', name: 'update-test', isPackaged: true,
      appUpdateConfigPath: configPath, userDataPath: directory, baseCachePath: directory,
      whenReady: async () => {}, relaunch: vi.fn(), quit: vi.fn(), onQuit: vi.fn(),
    });
    Object.defineProperty(updater, 'httpExecutor', { value: executor });
    updater.logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.disableDifferentialDownload = true;
    updater.disableWebInstaller = true;
    updater.setFeedURL({ provider: 'custom', updateProvider: MultiSourceProvider, url: RELEASE_SOURCES[0].channel, channel: 'latest' });
    const errors = vi.fn();
    const downloaded = vi.fn();
    updater.on('error', errors);
    updater.on('update-downloaded', downloaded);
    const check = await updater.checkForUpdates();
    expect(check?.isUpdateAvailable).toBe(true);
    const download = updater.downloadUpdate();
    const repeatedDownload = updater.downloadUpdate();
    const downloads = Promise.all([download, repeatedDownload]);
    await verify({ downloads, errors, downloaded, bytes });
    expect(transport.mock.calls.map(([options]) => options.hostname)).toEqual(['gitcode.com', 'github.com']);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await rm(directory, { recursive: true, force: true });
  }
}

it('switches after real HTTP 404 without an intermediate error or duplicate download', async () => {
  await runDownload('valid', async ({ downloads, errors, downloaded, bytes }) => {
    const [files, repeatedFiles] = await downloads;
    expect(repeatedFiles).toEqual(files);
    expect(await readFile(files![0]!)).toEqual(bytes);
    expect(errors).not.toHaveBeenCalled();
    expect(downloaded).toHaveBeenCalledOnce();
    expect(downloaded).toHaveBeenCalledWith(expect.objectContaining({ version: '1.6.6' }));
  });
});

it('rejects corrupted mirror bytes with both source failures and no completion event', async () => {
  await runDownload('corrupted', async ({ downloads, errors, downloaded }) => {
    await expect(downloads).rejects.toThrow(/status 404.*checksum mismatch/);
    expect(errors).toHaveBeenCalledOnce();
    expect(downloaded).not.toHaveBeenCalled();
  });
});
