export interface KhaErrorDetails {
  kind: 'http' | 'session' | 'stream' | 'network';
  message: string;
  status?: number;
  errorType?: string;
  requestId?: string;
  retryAt?: number;
  retryAfter?: string;
}

export class KhaError extends Error {
  constructor(readonly details: KhaErrorDetails) {
    super(details.message);
    this.name = 'KhaError';
  }
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function string(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

export function khaEventError(data: Record<string, unknown>, kind: 'session' | 'stream'): KhaError {
  const error = object(data.error);
  return new KhaError({
    kind,
    message: string(error.message) ?? string(data.message) ?? string(data.error) ?? (kind === 'session' ? 'KHA 会话执行失败' : 'KHA 事件流错误'),
    errorType: string(data.error_type) ?? string(error.type) ?? string(error.code),
    requestId: string(data.request_id) ?? string(error.request_id),
  });
}

export function khaHttpError(response: Response, body: string): KhaError {
  let data: Record<string, unknown> = {};
  try { data = object(JSON.parse(body)); } catch { data = {}; }
  const error = object(data.error);
  const retryAfter = response.headers.get('retry-after');
  const seconds = retryAfter !== null && /^\d+(\.\d+)?$/.test(retryAfter.trim()) ? Number(retryAfter) : NaN;
  const retryAt = Number.isFinite(seconds) ? Date.now() + seconds * 1000 : retryAfter ? Date.parse(retryAfter) : NaN;
  return new KhaError({
    kind: 'http', status: response.status,
    message: `KHA ${response.status}${response.statusText ? ` ${response.statusText}` : ''}: ${string(error.message) ?? string(data.message) ?? body}`,
    errorType: string(error.type) ?? string(error.code) ?? string(data.error_type),
    requestId: response.headers.get('x-request-id') ?? response.headers.get('request-id') ?? string(data.request_id) ?? string(error.request_id),
    retryAfter: retryAfter ?? undefined,
    retryAt: Number.isFinite(retryAt) ? retryAt : undefined,
  });
}

export function isKhaQuotaError(details: KhaErrorDetails | undefined): boolean {
  return /quota|budget|insufficient_balance|billing/i.test(`${details?.errorType ?? ''} ${details?.message ?? ''}`);
}

export function isKhaRetryableRateLimit(reason: unknown): reason is KhaError {
  return reason instanceof KhaError && reason.details.status === 429 && !isKhaQuotaError(reason.details);
}

const RAW_REASON_LIMIT = 300;

function withRawReason(hint: string, message: string): string {
  const raw = message.length > RAW_REASON_LIMIT ? `${message.slice(0, RAW_REASON_LIMIT)}…` : message;
  return `${hint}。原始原因：${raw}`;
}

export function isKhaAuthFailureText(text: string): boolean {
  return /KHA 40[13]\b/.test(text);
}

export function khaErrorText(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : String(reason);
  const details = reason instanceof KhaError ? reason.details : undefined;
  if (isKhaQuotaError(details)) {
    return withRawReason('云端账户额度已用尽或已被暂停，自动重试无法恢复。请到 Kimi 开放平台充值或调整预算，或在设置中更换可用的 API Key 后重试', message);
  }
  const limited = details?.status === 429 || /rate.?limit/i.test(`${details?.errorType ?? ''} ${message}`);
  if (limited) {
    const hint = details?.status === 429 ? '云端请求过于频繁被限流，请求尚未被接受，请稍后重试'
      : details?.kind === 'session' ? '云端模型当前限流，请稍后点击「继续当前对话」'
      : '云端返回限流提示，请先确认会话状态';
    return withRawReason(hint, message);
  }
  const status = details?.status;
  if (status === 401 || status === 403) return withRawReason('云端服务认证失败，请在设置中检查 API Key 是否有效、是否有权限', message);
  if (status === 404) return withRawReason('云端资源不存在或已被删除，请刷新后重试', message);
  if (status !== undefined && status >= 500) return withRawReason('云端服务暂时不可用，请稍后重试', message);
  if (status !== undefined && status >= 400) return withRawReason('云端拒绝了这次请求', message);
  if (details?.kind === 'network') return withRawReason('无法连接云端服务，请检查网络或系统代理', message);
  return message;
}

export interface KhaRetryWait { kind: 'rate-limit' | 'reconnect'; attempt: number; retryAt: number }

export function waitForKhaRetry(delayMs: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason instanceof Error ? signal.reason : new DOMException('KHA 等待已取消', 'AbortError')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delayMs);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export async function retryKhaRateLimit<T>(operation: () => Promise<T>, signal: AbortSignal, onWait: (wait: KhaRetryWait | undefined) => void): Promise<T> {
  const delays = [5000, 15000, 30000];
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try { return await operation(); } catch (reason) {
      signal.throwIfAborted();
      if (!isKhaRetryableRateLimit(reason) || attempt >= delays.length) throw reason;
      const delay = Math.max(delays[attempt]!, (reason.details.retryAt ?? 0) - Date.now());
      if (delay > 300000) throw reason;
      onWait({ kind: 'rate-limit', attempt: attempt + 1, retryAt: Date.now() + delay });
      try { await waitForKhaRetry(delay, signal); } finally { onWait(undefined); }
    }
  }
}
