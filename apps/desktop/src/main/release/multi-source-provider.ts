import type { AppUpdater, UpdateInfo } from 'electron-updater';
import { CancellationToken } from 'electron-updater/out/types';
import { GenericProvider } from 'electron-updater/out/providers/GenericProvider';
import { parseUpdateInfo, type ProviderRuntimeOptions } from 'electron-updater/out/providers/Provider';
import { compare, prerelease, valid } from 'semver';

export const RELEASE_SOURCES = [
  { name: 'GitCode', base: 'https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/', channel: 'https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/desktop-updates/' },
  { name: 'GitHub', base: 'https://github.com/dptdptdpt1/yunyan-kimi-code/releases/download/', channel: 'https://github.com/dptdptdpt1/yunyan-kimi-code/releases/latest/download/' },
] as const;

export function isReleaseAsset(url: URL, version: string, filename: string): boolean {
  return RELEASE_SOURCES.some((source) => url.href === `${source.base}v${version}/${filename}`);
}

export class MultiSourceProvider extends GenericProvider {
  private readonly alternatives = new WeakMap<UpdateInfo, UpdateInfo>();
  private readonly platform: ProviderRuntimeOptions['platform'];

  constructor(options: Record<string, unknown>, private readonly appUpdater: AppUpdater, runtime: ProviderRuntimeOptions) {
    super({ provider: 'generic', url: RELEASE_SOURCES[0].channel, channel: 'latest' }, appUpdater, runtime);
    this.platform = runtime.platform;
    if (options['channel'] !== 'latest' || !['darwin', 'win32'].includes(this.platform)) {
      throw new Error('Dual-source updates require the macOS or Windows stable channel');
    }
  }

  override async getLatestVersion(): Promise<UpdateInfo> {
    const filename = `${this.getCustomChannelName('latest')}.yml`;
    const results = await Promise.allSettled(RELEASE_SOURCES.map(async (source) => {
      const url = new URL(filename, source.channel);
      const token = new CancellationToken();
      const timeout = setTimeout(() => token.cancel(), 10_000);
      try {
        const raw = await this.httpRequest(url, { 'Cache-Control': 'no-cache', Pragma: 'no-cache' }, token);
        return this.normalize(parseUpdateInfo(raw, filename, url), source.base);
      } catch (error) {
        throw new Error(`${source.name}: ${token.cancelled ? 'update metadata timed out after 10 seconds' : String(error)}`, { cause: error });
      } finally {
        clearTimeout(timeout);
      }
    }));
    const candidates: UpdateInfo[] = [];
    const failures: unknown[] = [];
    for (const result of results) {
      if (result.status === 'fulfilled') candidates.push(result.value);
      else {
        failures.push(result.reason);
        this.appUpdater.logger?.warn(String(result.reason));
      }
    }
    candidates.sort((a, b) => compare(b.version, a.version));
    const selected = candidates[0];
    if (!selected) throw new AggregateError(failures, `All update sources failed: ${failures.map(String).join('; ')}`);
    const alternate = candidates[1];
    if (alternate && selected.version === alternate.version &&
      selected.files[0]!.sha512 === alternate.files[0]!.sha512 && selected.files[0]!.size === alternate.files[0]!.size) {
      this.alternatives.set(selected, alternate);
    }
    return selected;
  }

  alternativeFor(info: UpdateInfo): UpdateInfo | undefined {
    return this.alternatives.get(info);
  }

  private normalize(info: UpdateInfo, base: string): UpdateInfo {
    if (typeof info.version !== 'string' || valid(info.version) !== info.version || prerelease(info.version) !== null) {
      throw new Error('Invalid stable release version');
    }
    const filename = this.platform === 'darwin'
      ? `YunyanWork-${info.version}-mac-${process.arch}.zip`
      : `YunyanWork-${info.version}-win-${process.arch}.exe`;
    const url = `${base}v${info.version}/${filename}`;
    if (!Array.isArray(info.files)) throw new Error('Missing release files');
    const matches = info.files.filter((file) => file.url === filename || file.url === url);
    const file = matches[0];
    if (matches.length !== 1 || !file || typeof file.sha512 !== 'string' ||
      !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512) || !Number.isSafeInteger(file.size) || file.size! <= 0) {
      throw new Error(`Missing or invalid ${filename} size/SHA512 metadata`);
    }
    if ('packages' in info && info.packages !== null && info.packages !== undefined) throw new Error('Web installer packages are not supported');
    return { ...info, files: [{ ...file, url }] };
  }
}
