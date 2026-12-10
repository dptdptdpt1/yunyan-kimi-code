import { NsisUpdater } from 'electron-updater/out/NsisUpdater';
import type { DownloadUpdateOptions, DownloadExecutorResult } from 'electron-updater/out/AppUpdater';
import { withMirrorDownload } from './mirror-download';

export class MirrorNsisUpdater extends NsisUpdater {
  protected override doDownloadUpdate(options: DownloadUpdateOptions): Promise<DownloadExecutorResult> {
    return withMirrorDownload(options, (attempt) => super.doDownloadUpdate(attempt), (message) => this.logger?.warn(message));
  }
}
