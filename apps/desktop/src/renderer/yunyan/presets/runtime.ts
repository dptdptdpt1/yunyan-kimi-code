export interface PresetRuntimeConfig {
  token: string;
  storage: Record<string, string>;
  title: string;
  autoSubmit?: boolean;
  widgetId?: string;
  theme?: 'light' | 'dark';
  persistent?: boolean;
  asset?: boolean;
  input?: Record<string, unknown>;
  data?: Record<string, unknown>;
  status?: string;
  canvas?: { mountId: string; viewState: Record<string, unknown> };
}

export function presetRuntime(config: PresetRuntimeConfig): void {
  let sequence = 0;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const dataListeners = new Set<(data: Record<string, unknown>) => void>();
  const statusListeners = new Set<(status: string) => void>();
  const inputListeners = new Set<() => void>();
  const storage = { ...config.storage };
  const viewListeners = new Set<() => void>();
  const themeListeners = new Set<(theme: string) => void>();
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
  const applyTheme = (theme: string) => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme === 'dark' ? 'dark' : 'light';
  };
  applyTheme(config.theme ?? 'light');
  const widget = {
    widgetId: config.widgetId,
    title: config.title,
    data: (config.data === undefined ? {} : { main: config.data }) as Record<string, unknown>,
    status: config.status ?? 'idle',
    theme: config.theme ?? 'light',
    inputState: { currentInput: config.input ?? (config.storage['__widget_input__'] ? JSON.parse(config.storage['__widget_input__']) as Record<string, unknown> : undefined) },
    saveInput(input: Record<string, unknown>) { void request('save-input', { input }).catch(report); },
    onInputStateChange(callback: () => void) { inputListeners.add(callback); return () => inputListeners.delete(callback); },
    locale: 'zh-CN',
    onThemeChange(callback: (theme: string) => void) { themeListeners.add(callback); return () => themeListeners.delete(callback); },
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
    async emit(event: string, payload?: Record<string, unknown>) {
      if (event !== 'submit') { report(new Error('不支持的小组件事件')); return; }
      if (config.asset) {
        try { await request('submit', payload === undefined ? {} : { input: payload }); } catch (error) { report(error); }
        return;
      }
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
  const canvas = {
    mountId: config.canvas?.mountId,
    viewState: config.canvas?.viewState ?? {},
    setViewState: (viewState: Record<string, unknown>) => { void request('set-view-state', { viewState }).catch(report); },
    onViewStateChange: (callback: () => void) => { viewListeners.add(callback); return () => viewListeners.delete(callback); },
  };
  Object.assign(window, {
    DaimonWidget: widget,
    ...(!config.asset || config.canvas ? { DaimonCanvas: {
      ...canvas,
      expand: () => request('expand', {}),
      openCanvas: (payload: unknown) => request('open-board', payload),
      createCanvasWithPrompt: (payload: unknown) => request('create', payload),
      openLink: (url: string) => request('open-link', { url }),
    } } : {}),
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
    if (response.token === config.token && response.type === 'kimi-preset-state' && response.storage && typeof response.storage === 'object') {
      const updated = response.storage as Record<string, string>;
      const previous = { ...storage };
      for (const key of Object.keys(storage)) delete storage[key];
      Object.assign(storage, updated);
      if ((response.theme === 'light' || response.theme === 'dark') && widget.theme !== response.theme) { widget.theme = response.theme; applyTheme(widget.theme); themeListeners.forEach(callback => callback(widget.theme)); }
      const input = config.asset ? response.input as Record<string, unknown> | undefined : storage['__widget_input__'] ? JSON.parse(storage['__widget_input__']) as Record<string, unknown> : undefined;
      if (JSON.stringify(widget.inputState.currentInput) !== JSON.stringify(input)) {
        widget.inputState.currentInput = input;
        inputListeners.forEach(callback => callback());
      }
      if (config.asset) {
        if (typeof response.title === 'string') widget.title = response.title;
        const data = response.data === undefined ? {} : { main: response.data };
        if (JSON.stringify(widget.data) !== JSON.stringify(data)) { widget.data = data; dataListeners.forEach(callback => callback(widget.data)); }
        if (typeof response.status === 'string' && widget.status !== response.status) { widget.status = response.status; statusListeners.forEach(callback => callback(widget.status)); }
        if (config.canvas && response.viewState && JSON.stringify(canvas.viewState) !== JSON.stringify(response.viewState)) {
          canvas.viewState = response.viewState as Record<string, unknown>;
          const exposed = (window as unknown as { DaimonCanvas: typeof canvas }).DaimonCanvas;
          exposed.viewState = canvas.viewState;
          viewListeners.forEach(callback => callback());
        }
      }
      for (const key of new Set([...Object.keys(previous), ...Object.keys(storage)])) {
        if (previous[key] !== storage[key]) window.dispatchEvent(new StorageEvent('storage', { key, oldValue: previous[key] ?? null, newValue: storage[key] ?? null }));
      }
      return;
    }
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
  const updateSizeTier = () => { document.documentElement.dataset.daimonSizeTier = innerWidth < 300 || innerHeight < 220 ? 'compact' : innerWidth >= 760 && innerHeight >= 500 ? 'expanded' : 'regular'; };
  window.addEventListener('resize', updateSizeTier);
  updateSizeTier();
  if (config.autoSubmit) document.addEventListener('DOMContentLoaded', () => { void widget.emit('submit'); }, { once: true });
  if (config.persistent) document.addEventListener('DOMContentLoaded', () => {
    const measure = () => parent.postMessage({ type: 'kimi-preset-size', token: config.token, height: Math.ceil(document.body.scrollHeight) }, '*');
    new ResizeObserver(measure).observe(document.body);
    measure();
  }, { once: true });
}

export function presetDocument(html: string, config: PresetRuntimeConfig): string {
  const serialized = JSON.stringify(config).replaceAll('<', '\\u003c');
  const policy = config.persistent
    ? "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'"
    : "default-src 'none'; script-src 'unsafe-inline' https://web.ifzq.gtimg.cn https://qt.gtimg.cn; style-src 'unsafe-inline'; img-src data: https://archive.org; media-src https://archive.org https://*.archive.org; connect-src https://60s.viki.moe https://api.yum6.cn; font-src data:; base-uri 'none'; form-action 'none'";
  const bridge = `<meta http-equiv="Content-Security-Policy" content="${policy}"><script>(${presetRuntime.toString()})(${serialized});</script>`;
  return /<head[\s>]/i.test(html)
    ? html.replace(/<head[^>]*>/i, match => `${match}${bridge}`)
    : html.replace(/<html[^>]*>/i, match => `${match}<head>${bridge}</head>`);
}
