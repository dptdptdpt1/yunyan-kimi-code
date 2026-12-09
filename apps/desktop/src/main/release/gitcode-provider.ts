import type { AppUpdater } from 'electron-updater';
import { GenericProvider } from 'electron-updater/out/providers/GenericProvider';
import { parseUpdateInfo, type ProviderRuntimeOptions } from 'electron-updater/out/providers/Provider';

export class GitCodeProvider extends GenericProvider {
  private readonly feedUrl: string;
  private readonly updateChannel: string;

  constructor(
    options: Record<string, unknown>,
    private readonly appUpdater: AppUpdater,
    runtimeOptions: ProviderRuntimeOptions,
  ) {
    const { url, channel } = options;
    if (typeof url !== 'string' || typeof channel !== 'string') {
      throw new Error('GitCode updates require a feed URL and channel');
    }
    super({ url, channel, provider: 'generic' }, appUpdater, runtimeOptions);
    this.feedUrl = url;
    this.updateChannel = channel;
  }

  override async getLatestVersion(): ReturnType<GenericProvider['getLatestVersion']> {
    const channel = this.getCustomChannelName(this.appUpdater.channel ?? this.updateChannel);
    const filename = `${channel}.yml`;
    const url = new URL(filename, this.feedUrl);
    const data = await this.httpRequest(url, { 'Cache-Control': 'no-cache', Pragma: 'no-cache' });
    return parseUpdateInfo(data, filename, url);
  }
}
