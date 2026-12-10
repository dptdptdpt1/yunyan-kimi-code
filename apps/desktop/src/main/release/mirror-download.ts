import type { DownloadUpdateOptions, DownloadExecutorResult } from 'electron-updater/out/AppUpdater';
import { MultiSourceProvider } from './multi-source-provider';

function isSourceFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = 'code' in error ? String(error.code) : '';
  return /^(ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE|ERR_CHECKSUM_MISMATCH|ERR_HTTP_\d+)$/.test(code) ||
    ('statusCode' in error && typeof error.statusCode === 'number' && error.statusCode >= 400) ||
    /net::ERR_(CONNECTION_|NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|NETWORK_|TIMED_OUT|HTTP_RESPONSE_CODE_FAILURE)/.test(error.message) ||
    /^Cannot download "https:\/\/[^"]+", status [45]\d{2}:/.test(error.message) ||
    /^(Request timed out|Request has been aborted by the server)/.test(error.message);
}

export async function withMirrorDownload(
  options: DownloadUpdateOptions,
  download: (options: DownloadUpdateOptions) => Promise<DownloadExecutorResult>,
  warn: (message: string) => void,
): Promise<DownloadExecutorResult> {
  try {
    return await download(options);
  } catch (error) {
    const { provider, info } = options.updateInfoAndProvider;
    const alternate = provider instanceof MultiSourceProvider ? provider.alternativeFor(info) : undefined;
    if (options.cancellationToken.cancelled || !alternate || !isSourceFailure(error)) throw error;
    warn(`Update download failed: ${String(error)}; switching to verified mirror ${alternate.files[0]!.url}`);
    try {
      return await download({ ...options, updateInfoAndProvider: { provider, info: alternate } });
    } catch (secondError) {
      if (options.cancellationToken.cancelled) throw secondError;
      throw new AggregateError([error, secondError], `Both update downloads failed: ${String(error)}; ${String(secondError)}`, { cause: secondError });
    }
  }
}
