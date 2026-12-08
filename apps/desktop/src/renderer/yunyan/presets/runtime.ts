export interface PresetRuntimeConfig {
  token: string;
  storage: Record<string, string>;
  title: string;
  autoSubmit?: boolean;
}

export function presetRuntime(config: PresetRuntimeConfig): void {
  let sequence = 0;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const dataListeners = new Set<(data: Record<string, unknown>) => void>();
  const statusListeners = new Set<(status: string) => void>();
  const storage = { ...config.storage };
  function request(action: string, payload: unknown): Promise<unknown> {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      parent.postMessage({ type: 'kimi-preset-request', token: config.token, id, action, payload }, '*');
    });
  }
  function report(error: unknown): void {
    parent.postMessage({ type: 'kimi-preset-error', token: config.token, message: error instanceof Error ? error.message : String(error) }, '*');
  }
  const widget = {
    title: config.title,
    data: {} as Record<string, unknown>,
    status: 'idle',
    theme: 'light',
    locale: 'zh-CN',
    files: {
      readText: (path: string) => request('read', { key: path }),
      writeText: (path: string, text: string) => request('write', { key: path, value: text }),
    },
    onDataChange(callback: (data: Record<string, unknown>) => void) {
      dataListeners.add(callback);
      callback(widget.data);
      return () => dataListeners.delete(callback);
    },
    onStatusChange(callback: (status: string) => void) {
      statusListeners.add(callback);
      return () => statusListeners.delete(callback);
    },
    async emit(event: string) {
      if (event !== 'submit') { report(new Error('不支持的小组件事件')); return; }
      widget.status = 'running';
      statusListeners.forEach(callback => callback(widget.status));
      try {
        const data = await request('submit', {});
        widget.data = { main: data };
        widget.status = 'idle';
        dataListeners.forEach(callback => callback(widget.data));
        statusListeners.forEach(callback => callback(widget.status));
      } catch (error) {
        widget.status = 'error';
        statusListeners.forEach(callback => callback(widget.status));
        report(error);
      }
    },
  };
  Object.assign(window, {
    DaimonWidget: widget,
    DaimonCanvas: {
      expand: () => request('expand', {}),
      openCanvas: (payload: unknown) => request('open-board', payload),
      createCanvasWithPrompt: (payload: unknown) => request('create', payload),
      openLink: (url: string) => request('open-link', { url }),
    },
  });
  Object.defineProperty(window, 'localStorage', { value: {
    getItem: (key: string) => Object.hasOwn(storage, key) ? storage[key] : null,
    setItem(key: string, value: unknown) {
      storage[key] = String(value);
      void request('write', { key, value: String(value) }).catch(report);
    },
    removeItem(key: string) { delete storage[key]; void request('remove', { key }).catch(report); },
    key: (index: number) => Object.keys(storage)[index] ?? null,
    get length() { return Object.keys(storage).length; },
  } });
  window.addEventListener('message', event => {
    const data: unknown = event.data;
    if (event.source !== parent || !data || typeof data !== 'object') return;
    const response = data as Record<string, unknown>;
    if (response.type !== 'kimi-preset-response' || response.token !== config.token || typeof response.id !== 'number') return;
    const call = pending.get(response.id);
    if (!call) return;
    pending.delete(response.id);
    if (typeof response.error === 'string') call.reject(Object.assign(new Error(response.error), { code: response.code }));
    else call.resolve(response.value);
  });
  window.addEventListener('error', event => {
    if (event.target instanceof HTMLScriptElement && event.target.src) report(new Error(`数据源加载失败：${new URL(event.target.src).hostname}`));
    else if (event instanceof ErrorEvent) report(event.message);
  }, true);
  window.addEventListener('unhandledrejection', event => report(event.reason));
  if (config.autoSubmit) document.addEventListener('DOMContentLoaded', () => { void widget.emit('submit'); }, { once: true });
}

export function presetDocument(html: string, config: PresetRuntimeConfig): string {
  const serialized = JSON.stringify(config).replaceAll('<', '\\u003c');
  const policy = "default-src 'none'; script-src 'unsafe-inline' https://web.ifzq.gtimg.cn https://qt.gtimg.cn; style-src 'unsafe-inline'; img-src data: https://archive.org; media-src https://archive.org https://*.archive.org; connect-src https://60s.viki.moe https://api.yum6.cn; font-src data:; base-uri 'none'; form-action 'none'";
  const bridge = `<meta http-equiv="Content-Security-Policy" content="${policy}"><script>(${presetRuntime.toString()})(${serialized});</script>`;
  return html.replace(/<head[^>]*>/i, match => `${match}${bridge}`);
}
