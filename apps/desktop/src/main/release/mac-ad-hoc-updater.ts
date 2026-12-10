import { app, dialog } from 'electron';
import { AppUpdater } from 'electron-updater';
import type { DownloadUpdateOptions, DownloadExecutorResult } from 'electron-updater/out/AppUpdater';
import { ElectronHttpExecutor } from 'electron-updater/out/electronHttpExecutor';
import { dirname, join } from 'node:path';
import { isReleaseAsset } from './multi-source-provider';
import { withMirrorDownload } from './mirror-download';
import { launchMacUpdate, prepareMacUpdate, takeMacUpdateFailure, type MacUpdatePlan } from './mac-update-install';

export class MacAdHocUpdater extends AppUpdater {
  private prepared: MacUpdatePlan | null = null;
  private handedOff = false;
  private readonly downloadExecutor = new ElectronHttpExecutor((authInfo, callback) => this.emit('login', authInfo, callback));

  constructor() {
    super(undefined);
    this.autoDownload = false;
    this.autoInstallOnAppQuit = false;
    void takeMacUpdateFailure(join(app.getPath('userData'), 'update-install-result.txt')).then((message) => {
      if (message !== null) dialog.showErrorBox('Update installation failed', message);
    }).catch((error: unknown) => {
      dialog.showErrorBox('Cannot read update installation result', String(error));
    });
  }

  protected async doDownloadUpdate(options: DownloadUpdateOptions): Promise<DownloadExecutorResult> {
    return withMirrorDownload(options, (attempt) => this.downloadRelease(attempt), (message) => this.logger?.warn(message));
  }

  private async downloadRelease(options: DownloadUpdateOptions): Promise<DownloadExecutorResult> {
    const { provider, info } = options.updateInfoAndProvider;
    const expected = `YunyanWork-${info.version}-mac-${process.arch}.zip`;
    const files = provider.resolveFiles(info);
    const file = files.find((entry) => entry.url.pathname.endsWith(`/${expected}`));
    if (file === undefined || !isReleaseAsset(file.url, info.version, expected)) {
      throw new Error('No matching trusted update archive for this Mac');
    }
    return this.executeDownload({
      fileExtension: 'zip',
      fileInfo: file,
      downloadUpdateOptions: options,
      task: async (destination, downloadOptions) => {
        await this.downloadExecutor.download(file.url, destination, downloadOptions);
      },
      done: async (event) => {
        this.prepared = await prepareMacUpdate({
          archive: event.downloadedFile,
          sha512: file.info.sha512,
          version: info.version,
          arch: process.arch,
          target: dirname(dirname(dirname(app.getPath('exe')))),
          resultFile: join(app.getPath('userData'), 'update-install-result.txt'),
        });
        this.dispatchUpdateDownloaded(event);
      },
    });
  }

  async prepareInstall(): Promise<void> {
    if (this.prepared === null) throw new Error('Download and verify the update before installing');
    await launchMacUpdate(this.prepared);
    this.handedOff = true;
  }

  quitAndInstall(): void {
    if (!this.handedOff) throw new Error('Update installer is not ready');
    app.quit();
  }
}
