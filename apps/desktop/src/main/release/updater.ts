
import { app, net } from 'electron';
import { autoUpdater } from 'electron-updater';
import { gt, lte, prerelease, rcompare, valid } from 'semver';
import { MacAdHocUpdater } from './mac-ad-hoc-updater';
import { GitCodeProvider } from './gitcode-provider';
import { MultiSourceProvider, RELEASE_SOURCES } from './multi-source-provider';
import { MirrorNsisUpdater } from './mirror-nsis-updater';

import { IPC } from '../ipc/ipc-channels';
import { log } from '../diagnostics/log';
import { isPreviewVersion } from './release-channel';
import { isPrPreviewActive } from './pr-preview-runtime';
import { whenServerRegionSource } from '../server/region';
import { restoreRuntimeEnvironmentForRelaunch } from '../app/runtime-environment';
import { markQuitting, sendToRenderer } from '../window/window-registry';
import { trackDesktopEvent } from '../diagnostics/track';
import { isUpdateRolloutEligible, type UpdateRolloutInfo } from './update-rollout';

export type UpdateState = 'idle' | 'available' | 'downloading' | 'downloaded' | 'error';

export interface ReleaseNotes {
  zh?: string;
  en?: string;
}

export interface UpdateStatus {
  autoDownloadSupported?: boolean;
  state: UpdateState;
  version?: string;
  percent?: number;
  message?: string;
  releaseDate?: string;
  releaseNotes?: ReleaseNotes;
}

export type UpdateCheckResult =
  | { outcome: 'available'; version?: string }
  | { outcome: 'latest' }
  | { outcome: 'unsupported' }
  | { outcome: 'error'; message: string };

export const UPDATE_CHECK_TIMED_OUT = 'update check timed out';
export const UPDATE_CHANNEL_UNAVAILABLE = 'update channel unavailable';

export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(event: 'update-available', listener: (info: { version: string; releaseDate?: string }) => void): void;
  on(event: 'update-not-available', listener: () => void): void;
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): void;
  on(event: 'update-downloaded', listener: (info: { version: string; releaseDate?: string }) => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
  off(event: 'update-available', listener: (info: { version: string; releaseDate?: string }) => void): void;
  off(event: 'update-not-available', listener: () => void): void;
  off(event: 'update-downloaded', listener: (info: { version: string; releaseDate?: string }) => void): void;
  off(event: 'error', listener: (error: Error) => void): void;
  setFeedURL?(options: unknown): void;
  allowPrerelease?: boolean;
  isUserWithinRollout?(info: UpdateRolloutInfo): boolean | Promise<boolean>;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  prepareInstall?(): Promise<void>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export interface UpdateController {
  getStatus(): UpdateStatus;
  check(): Promise<UpdateCheckResult>;
  download(): void;
  install(): Promise<void>;
  setAutoDownload(enabled: boolean): void;
  stop(): void;
}

export interface RestartDecision {
  readonly proceed: boolean;
  readonly continueSessionIds: readonly string[];
}

export interface UpdateRestartDeps {
  confirmRestart: () => Promise<RestartDecision>;
  prepareSessionContinue: (sessionIds: readonly string[]) => void;
  beforeRestart?: () => Promise<void>;
}

export interface StartAutoUpdaterDeps extends UpdateRestartDeps {
  userInitiated?: boolean;
  updater: UpdaterLike;
  send: (status: UpdateStatus) => void;
  isPackaged: boolean;
  initialDelayMs?: number;
  intervalMs?: number;
  intervalMsForChannel?: (channel: string) => number;
  autoDownload?: boolean;
  fetchNotes?: (version: string) => Promise<ReleaseNotes>;
  resolveFeedUrl?: () => Promise<string>;
  resolveDeviceId?: () => string;
  updateChannel?: string;
  resolveUpdateChannel?: () => Promise<string | null>;
}

const INITIAL_DELAY_MS = 10_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
const CANARY_CHECK_INTERVAL_MS = 30 * 60 * 1000;
const MANUAL_CHECK_TIMEOUT_MS = 30_000;
const CHECK_CHAIN_TIMEOUT_MS = 60_000;
const BEFORE_RESTART_TIMEOUT_MS = 2_000;
const CHANNEL_FILE_NOT_FOUND_CODE = 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND';

async function runBeforeRestart(beforeRestart: (() => Promise<void>) | undefined): Promise<void> {
  if (beforeRestart === undefined) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const cleanup = Promise.resolve()
    .then(beforeRestart)
    .then(
      () => 'done' as const,
      (error: unknown) => {
        if (!timedOut) {
          log.warn(
            `[kimi-desktop] update pre-restart cleanup failed (${error instanceof Error ? error.message : String(error)})`,
          );
        }
        return 'failed' as const;
      },
    );
  try {
    const outcome = await Promise.race([
      cleanup,
      new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          resolve('timeout');
        }, BEFORE_RESTART_TIMEOUT_MS);
        timer.unref?.();
      }),
    ]);
    if (outcome === 'timeout') {
      log.warn(
        `[kimi-desktop] update pre-restart cleanup timed out after ${BEFORE_RESTART_TIMEOUT_MS} ms`,
      );
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function updateChannelFromVersion(version: string): string {
  const tag = version.split('-')[1]?.split('.')[0];
  if (tag === 'canary' || tag === 'preview') return tag;
  return 'latest';
}

function isMissingStableChannelPointer(channel: string, error: Error): boolean {
  return channel === 'stable' && (error as NodeJS.ErrnoException).code === CHANNEL_FILE_NOT_FOUND_CODE;
}

export function startAutoUpdater(deps: StartAutoUpdaterDeps): UpdateController | null {
  if (!deps.isPackaged) {
    return null;
  }
  const { updater, send } = deps;
  let activeChannel = deps.updateChannel ?? 'latest';

  const capabilities = deps.userInitiated === true ? { autoDownloadSupported: false } : {};
  let current: UpdateStatus = { state: 'idle', ...capabilities };
  const setStatus = (next: UpdateStatus, errorClass?: string): void => {
    const previousState = current.state;
    const keepNotes =
      next.version !== undefined && next.version === current.version ? current.releaseNotes : undefined;
    current = { ...next, ...capabilities, releaseNotes: next.releaseNotes ?? keepNotes };
    send(current);
    if (current.state !== previousState) {
      trackDesktopEvent('update_status_changed', {
        state: current.state,
        from_version: app.getVersion(),
        to_version: current.version,
        prev_state: previousState,
        ...(current.state === 'error' && errorClass !== undefined ? { error_class: errorClass } : {}),
      });
    }
  };

  updater.autoDownload = deps.userInitiated !== true && (deps.autoDownload ?? false);
  updater.autoInstallOnAppQuit = false;

  let bypassRollout = false;
  let manuallyApprovedVersion: string | null = null;
  const resolveDeviceId = (): string | Promise<string> => {
    if (deps.resolveDeviceId !== undefined) return deps.resolveDeviceId();
    return Promise.all([
      import('@moonshot-ai/kimi-code-sdk'),
      import('../app/identity'),
    ]).then(([{ resolveKimiHome }, { resolveDesktopHostIdentity }]) => resolveDesktopHostIdentity(resolveKimiHome()).deviceId);
  };
  updater.isUserWithinRollout = (info) => {
    if (bypassRollout || info.version === manuallyApprovedVersion) return true;
    const deviceId = resolveDeviceId();
    if (typeof deviceId === 'string') {
      const eligible = isUpdateRolloutEligible(info, deviceId, new Date());
      if (!eligible) log.info(`[kimi-desktop] update held by rollout: ${info.version}`);
      return eligible;
    }
    return deviceId.then((value) => {
      const eligible = isUpdateRolloutEligible(info, value, new Date());
      if (!eligible) log.info(`[kimi-desktop] update held by rollout: ${info.version}`);
      return eligible;
    });
  };

  let notesRequestedFor: string | null = null;
  const requestNotes = (version: string): void => {
    if (deps.fetchNotes === undefined || notesRequestedFor === version) {
      return;
    }
    notesRequestedFor = version;
    void deps
      .fetchNotes(version)
      .then((notes) => {
        if (notes.zh === undefined && notes.en === undefined) {
          notesRequestedFor = null;
          return;
        }
        if (current.version === version) {
          setStatus({ ...current, releaseNotes: notes });
        }
      })
      .catch(() => {
        notesRequestedFor = null;
      });
  };

  updater.on('update-available', (info) => {
    if (
      (current.state === 'downloading' || current.state === 'downloaded') &&
      current.version === info.version
    ) {
      return;
    }
    if (manuallyApprovedVersion !== null && manuallyApprovedVersion !== info.version) {
      manuallyApprovedVersion = null;
    }
    automaticDownloadInFlight = updater.autoDownload;
    if (bypassRollout) manuallyApprovedVersion = info.version;
    setStatus({ state: 'available', version: info.version, releaseDate: info.releaseDate });
    log.info(`[kimi-desktop] update available: ${info.version}`);
    requestNotes(info.version);
  });
  updater.on('update-not-available', () => {
    automaticDownloadInFlight = false;
    if (current.state === 'available' || current.state === 'error') {
      setStatus({ state: 'idle' });
    }
  });
  updater.on('download-progress', (progress) => {
    setStatus({
      state: 'downloading',
      version: current.version,
      releaseDate: current.releaseDate,
      percent: Math.max(0, Math.min(100, Math.round(progress.percent))),
    });
  });
  updater.on('update-downloaded', (info) => {
    automaticDownloadInFlight = false;
    if (manuallyApprovedVersion === info.version) manuallyApprovedVersion = null;
    setStatus({ state: 'downloaded', version: info.version, releaseDate: info.releaseDate });
    log.info(`[kimi-desktop] update downloaded: ${info.version}`);
    requestNotes(info.version);
  });
  updater.on('error', (error) => {
    automaticDownloadInFlight = false;
    if (isMissingStableChannelPointer(activeChannel, error) && current.state !== 'downloading') {
      if (current.state === 'available' || current.state === 'error') {
        setStatus({ state: 'idle' });
      }
      return;
    }
    if (current.state === 'downloading') {
      setStatus(
        { state: 'error', version: current.version, releaseDate: current.releaseDate, message: error.message },
        error.name,
      );
      log.error('[kimi-desktop] update download failed', error);
    } else {
      log.warn(`[kimi-desktop] background update check failed: ${error.message}`);
    }
  });

  const resolveFeed = deps.resolveFeedUrl;
  const setFeed = updater.setFeedURL?.bind(updater);
  const canSwitchFeed = resolveFeed !== undefined && setFeed !== undefined;
  let appliedFeedKey: string | undefined;
  let rescheduleInterval = (): void => {};
  const applyFeedUrl = async (): Promise<boolean> => {
    if (!canSwitchFeed) {
      return true;
    }
    try {
      const [url, resolvedChannel] = await Promise.all([
        resolveFeed(),
        deps.resolveUpdateChannel?.() ?? Promise.resolve(activeChannel),
      ]);
      if (deps.resolveUpdateChannel !== undefined && resolvedChannel === null) {
        return false;
      }
      const channelChanged = resolvedChannel !== null && activeChannel !== resolvedChannel;
      if (resolvedChannel !== null) {
        activeChannel = resolvedChannel;
      }
      const feedKey = `${activeChannel}\n${url}`;
      if (feedKey !== appliedFeedKey) {
        setFeed({ provider: 'generic', url, channel: activeChannel });
        appliedFeedKey = feedKey;
      }
      if (channelChanged) rescheduleInterval();
      return true;
    } catch {
      return deps.resolveUpdateChannel === undefined;
    }
  };

  let stopped = false;
  let lateRecheckArmed = false;
  const armLateRecheck = (): void => {
    if (lateRecheckArmed) {
      return;
    }
    lateRecheckArmed = true;
    void whenServerRegionSource(Infinity).then(() => {
      if (stopped) {
        return;
      }
      void applyFeedUrl().then((feedReady) => {
        if (stopped || !feedReady) {
          return;
        }
        void runCheckSerialized().catch(() => {});
      });
    });
  };
  const whenFeedReady = async (): Promise<boolean> => {
    const regionReady = await whenServerRegionSource();
    if (!regionReady) {
      armLateRecheck();
    }
    return applyFeedUrl();
  };

  let checkChain: Promise<unknown> = Promise.resolve();
  let pendingAttempt: Promise<unknown> | null = null;
  let automaticDownloadInFlight = false;
  const runCheckSerialized = (bypass = false, onStart?: () => boolean): Promise<unknown> => {
    const result = checkChain.then(async () => {
      if (pendingAttempt !== null) {
        const settled = await Promise.race([
          pendingAttempt.then(
            () => true,
            () => true,
          ),
          new Promise<false>((resolve) => {
            setTimeout(() => resolve(false), CHECK_CHAIN_TIMEOUT_MS);
          }),
        ]);
        if (!settled) {
          log.warn('[kimi-desktop] previous update check still hung — skipping this round');
          return undefined;
        }
        await new Promise((resolve) => {
          setTimeout(resolve, 0);
        });
      }
      if (onStart?.() === false) return undefined;
      bypassRollout = bypass;
      const attempt = updater.checkForUpdates().then((result) => {
        const downloadPromise = (result as { downloadPromise?: Promise<unknown> } | null)?.downloadPromise;
        void downloadPromise?.catch(() => {});
        return result;
      });
      pendingAttempt = attempt;
      const release = (): void => {
        if (pendingAttempt === attempt) {
          pendingAttempt = null;
          bypassRollout = false;
        }
      };
      void attempt.then(release, release);
      return Promise.race([
        attempt,
        new Promise<undefined>((resolve) => {
          setTimeout(() => resolve(undefined), CHECK_CHAIN_TIMEOUT_MS);
        }),
      ]);
    });
    checkChain = result.catch(() => {});
    return result;
  };

  const check = (): void => {
    if (stopped) {
      return;
    }
    if (!canSwitchFeed) {
      void runCheckSerialized().catch(() => {});
      return;
    }
    void whenFeedReady().then((feedReady) => {
      if (stopped || !feedReady) {
        return;
      }
      void runCheckSerialized().catch(() => {});
    });
  };
  const initialTimer = setTimeout(check, deps.initialDelayMs ?? INITIAL_DELAY_MS);
  let intervalTimer: ReturnType<typeof setInterval> | undefined;
  let scheduledIntervalMs: number | undefined;
  rescheduleInterval = () => {
    if (stopped) return;
    const delay = deps.intervalMsForChannel?.(activeChannel) ?? deps.intervalMs ?? CHECK_INTERVAL_MS;
    if (intervalTimer !== undefined && scheduledIntervalMs === delay) return;
    if (intervalTimer !== undefined) clearInterval(intervalTimer);
    scheduledIntervalMs = delay;
    intervalTimer = setInterval(check, delay);
    intervalTimer.unref();
  };
  rescheduleInterval();
  initialTimer.unref();

  const checkNow = (): Promise<UpdateCheckResult> =>
    new Promise((resolve) => {
      let settled = false;
      const finish = (result: UpdateCheckResult): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        updater.off('update-available', onAvailable);
        updater.off('update-not-available', onNotAvailable);
        updater.off('update-downloaded', onDownloaded);
        updater.off('error', onError);
        resolve(result);
      };
      const onAvailable = (info: { version: string }): void => finish({ outcome: 'available', version: info.version });
      const onNotAvailable = (): void => finish({ outcome: 'latest' });
      const onDownloaded = (info: { version: string }): void => finish({ outcome: 'available', version: info.version });
      const onError = (error: Error): void => {
        if (isMissingStableChannelPointer(activeChannel, error)) {
          finish({ outcome: 'latest' });
          return;
        }
        finish({ outcome: 'error', message: error.message });
      };
      const attachAndRun = (): void => {
        updater.on('update-available', onAvailable);
        updater.on('update-not-available', onNotAvailable);
        updater.on('update-downloaded', onDownloaded);
        updater.on('error', onError);
      };
      const onCheckRejected = (error: unknown): void => {
        finish({ outcome: 'error', message: error instanceof Error ? error.message : String(error) });
      };
      const timer = setTimeout(() => finish({ outcome: 'error', message: UPDATE_CHECK_TIMED_OUT }), MANUAL_CHECK_TIMEOUT_MS);
      timer.unref();
      if (!canSwitchFeed) {
        void runCheckSerialized(true, () => {
          if (settled) return false;
          attachAndRun();
          return true;
        }).catch(onCheckRejected);
      } else {
        void whenFeedReady().then((feedReady) => {
          if (settled) return;
          if (!feedReady) {
            finish({ outcome: 'error', message: UPDATE_CHANNEL_UNAVAILABLE });
            return;
          }
          void runCheckSerialized(true, () => {
            if (settled) return false;
            attachAndRun();
            return true;
          }).catch(onCheckRejected);
        });
      }
    });

  const download = (): void => {
    if (current.state !== 'available' && current.state !== 'error') {
      return;
    }
    const automatic = automaticDownloadInFlight && current.state === 'available';
    setStatus({ state: 'downloading', version: current.version, releaseDate: current.releaseDate, percent: 0 });
    if (automatic) return;
    log.info(`[kimi-desktop] update download started: ${current.version ?? 'unknown'}`);
    void updater.downloadUpdate().catch(() => {});
  };

  let installPending = false;
  return {
    getStatus: () => current,
    check: checkNow,
    download,
    install: async () => {
      if (current.state !== 'downloaded' || installPending) {
        return;
      }
      installPending = true;
      try {
        const decision = await deps.confirmRestart().catch((error: unknown): RestartDecision => {
          log.warn(`[kimi-desktop] update quit confirmation skipped: check failed (${error instanceof Error ? error.message : String(error)})`);
          return { proceed: true, continueSessionIds: [] };
        });
        if (!decision.proceed) return;
        await updater.prepareInstall?.();
        try {
          deps.prepareSessionContinue(decision.continueSessionIds);
        } catch (error) {
          log.warn(`[kimi-desktop] sessions will not continue after the update restart (${error instanceof Error ? error.message : String(error)})`);
        }
        await runBeforeRestart(deps.beforeRestart);
        log.info(`[kimi-desktop] installing update ${current.version ?? 'unknown'} (quitAndInstall)`);
        markQuitting();
        restoreRuntimeEnvironmentForRelaunch();
        updater.quitAndInstall(true, true);
      } catch (error) {
        setStatus({ ...current, state: 'error', message: error instanceof Error ? error.message : String(error) });
        throw error;
      } finally {
        installPending = false;
      }
    },
    setAutoDownload: (enabled) => {
      updater.autoDownload = deps.userInitiated !== true && enabled;
    },
    stop: () => {
      stopped = true;
      clearTimeout(initialTimer);
      if (intervalTimer !== undefined) clearInterval(intervalTimer);
    },
  };
}

interface ReleaseHistoryEntry {
  version: string;
  zh: string;
  en: string;
}

async function fetchReleaseAsset(version: string, filename: string): Promise<string> {
  const failures: string[] = [];
  for (const source of RELEASE_SOURCES) {
    try {
      const response = await net.fetch(`${source.base}v${encodeURIComponent(version)}/${filename}`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } catch (error) {
      failures.push(`${source.name}: ${String(error)}`);
    }
  }
  throw new Error(failures.join('; '));
}

function parseReleaseHistory(raw: string): ReleaseHistoryEntry[] {
  const body: unknown = JSON.parse(raw);
  const versions = typeof body === 'object' && body !== null ? (body as { versions?: unknown }).versions : undefined;
  if (!Array.isArray(versions)) throw new Error('versions must be an array');
  return versions.map((entry: unknown) => {
    const item = typeof entry === 'object' && entry !== null ? entry as Record<string, unknown> : {};
    const { version, zh, en } = item;
    if (typeof version !== 'string' || valid(version) === null || prerelease(version) !== null
      || typeof zh !== 'string' || typeof en !== 'string') {
      throw new Error('invalid release entry');
    }
    return { version, zh, en };
  });
}

function joinReleaseNotes(entries: ReleaseHistoryEntry[], lang: 'zh' | 'en'): string {
  if (entries.length === 1) return entries[0]![lang];
  return entries.map((entry) => `## v${entry.version}\n\n${entry[lang].trim()}`).join('\n\n');
}

async function fetchReleaseHistoryNotes(version: string, installedVersion: string): Promise<ReleaseNotes | undefined> {
  if (prerelease(version) !== null || valid(installedVersion) === null) return undefined;
  let raw: string;
  try {
    raw = await fetchReleaseAsset(version, 'release-history.json');
  } catch (error) {
    log.info(`Release history for ${version} is unavailable, showing single release notes: ${String(error)}`);
    return undefined;
  }
  try {
    const entries = parseReleaseHistory(raw)
      .filter((entry) => gt(entry.version, installedVersion) && lte(entry.version, version))
      .toSorted((left, right) => rcompare(left.version, right.version));
    if (entries[0]?.version !== version) throw new Error(`target ${version} is missing`);
    return { zh: joinReleaseNotes(entries, 'zh'), en: joinReleaseNotes(entries, 'en') };
  } catch (error) {
    log.warn(`Invalid release history for ${version}, showing single release notes: ${String(error)}`);
    return undefined;
  }
}

export async function fetchReleaseNotes(version: string, installedVersion: string): Promise<ReleaseNotes> {
  const history = await fetchReleaseHistoryNotes(version, installedVersion);
  if (history) return history;
  const notes: ReleaseNotes = {};
  await Promise.all(
    (['zh', 'en'] as const).map(async (lang) => {
      try {
        notes[lang] = await fetchReleaseAsset(version, `changelog.${lang}.md`);
      } catch (error) {
        log.warn(`Cannot load ${lang} release notes: ${String(error)}`);
      }
    }),
  );
  return notes;
}

let controller: UpdateController | null = null;

export function initAutoUpdater(restart: UpdateRestartDeps): void {
  if (!app.isPackaged || isPreviewVersion(app.getVersion()) || isPrPreviewActive()) {
    return;
  }
  const updater = process.platform === 'darwin' ? new MacAdHocUpdater() : process.platform === 'win32' ? new MirrorNsisUpdater() : autoUpdater;
  const channel = updateChannelFromVersion(app.getVersion());
  updater.allowPrerelease = channel === 'canary';
  updater.allowDowngrade = false;
  const dualSource = channel === 'latest' && (process.platform === 'darwin' || process.platform === 'win32');
  updater.setFeedURL({ provider: 'custom', updateProvider: dualSource ? MultiSourceProvider : GitCodeProvider, url: RELEASE_SOURCES[0].channel, channel });
  const isSupported = updater.isUpdateSupported.bind(updater);
  updater.isUpdateSupported = (info) =>
    updateChannelFromVersion(info.version) === channel && isSupported(info);
  controller = startAutoUpdater({
    updater,
    send: (status) => sendToRenderer(IPC.updateStatus, status),
    ...restart,
    isPackaged: app.isPackaged,
    intervalMsForChannel: (resolvedChannel) =>
      resolvedChannel === 'canary' ? CANARY_CHECK_INTERVAL_MS : CHECK_INTERVAL_MS,
    userInitiated: true,
    fetchNotes: (version) => fetchReleaseNotes(version, app.getVersion()),
    updateChannel: channel,
  });
}

export function getUpdateStatus(): UpdateStatus {
  return controller?.getStatus() ?? { state: 'idle', autoDownloadSupported: false };
}

export function requestUpdateCheck(): Promise<UpdateCheckResult> {
  return controller?.check() ?? Promise.resolve({ outcome: 'unsupported' });
}

export function requestUpdateDownload(): void {
  controller?.download();
}

export function requestUpdateInstall(): Promise<void> {
  return controller?.install() ?? Promise.resolve();
}

export function getUpdateAutoDownload(): boolean {
  return false;
}

export function setUpdateAutoDownload(enabled: boolean): void {
  if (enabled) throw new Error('Updates download only after user confirmation');
  controller?.setAutoDownload(false);
}
