import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCatalogForTest, useKhaCatalog } from './useKhaCatalog';

const agents = [
  { id: 'private-finance', name: '基金分析', scope: 'private' },
  { id: 'general', name: '通用助手', scope: 'official' },
  { id: 'official-finance', name: '研究', description: '港股基本面分析', scope: 'official' },
  { id: 'slides', name: 'PPT', scope: 'official' },
];
const plugins = [
  { id: 'finance', name: 'Finance', categories: ['finance'] },
  { id: 'productivity', name: 'Productivity', categories: ['productivity'] },
  { id: 'both', name: 'Both', categories: ['finance', 'productivity'] },
  { id: 'other', name: 'Other' },
];
const skills = [{ id: 'skill', name: 'Skill', latest_version: '1' }];
const environments = [{ id: 'env', name: 'agent_toolset_20261101', build_status: 'ready' }];
const responses: Record<string, unknown[]> = { agents, plugins, skills, environments };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolveValue) => { resolve = resolveValue; });
  return { promise, resolve };
}

function resourceName(input: Parameters<typeof fetch>[0]) {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return new URL(url).pathname.split('/').at(-1)!;
}

function successfulFetch() {
  return vi.fn<typeof fetch>(async (input) => Response.json({ items: responses[resourceName(input)] }));
}

beforeEach(() => {
  resetCatalogForTest();
  vi.stubEnv('VITE_KHA_API_KEY', 'YOUR_API_KEY');
  vi.stubEnv('VITE_KHA_BASE_URL', 'https://example.test');
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  });
});

afterEach(() => {
  resetCatalogForTest();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('KHA catalog', () => {
  it('loads runtime catalogs through the same-origin development proxy with cancellation', async () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_KHA_BASE_URL', 'https://api.moonshot.cn');
    vi.stubGlobal('window', { location: { origin: 'http://localhost:5174' } });
    const fetchImpl = successfulFetch();
    vi.stubGlobal('fetch', fetchImpl);
    await useKhaCatalog().loadCatalog(true);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      'http://localhost:5174/__kha/v1/agents',
      'http://localhost:5174/__kha/v1/plugins',
      'http://localhost:5174/__kha/v1/skills',
      'http://localhost:5174/__kha/v1/environments',
    ]);
    expect(fetchImpl.mock.calls.every(([, init]) => init?.signal instanceof AbortSignal)).toBe(true);
  });

  it('shares state and pending loads, starts all four requests in parallel, and caches until forced', async () => {
    const gate = deferred<void>();
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      await gate.promise;
      return Response.json({ items: responses[resourceName(input)] });
    });
    vi.stubGlobal('fetch', fetchImpl);
    const catalog = useKhaCatalog();
    const other = useKhaCatalog();
    expect(other.agents).toBe(catalog.agents);
    const firstLoad = catalog.loadCatalog();
    const secondLoad = other.loadCatalog();
    expect(secondLoad).toBe(firstLoad);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(catalog.loading.value).toBe(true);
    expect(catalog.connected.value).toBe(false);
    gate.resolve();
    await firstLoad;
    expect(catalog.agents.value).toEqual(agents);
    expect(catalog.plugins.value).toEqual(plugins);
    expect(catalog.skills.value).toEqual(skills);
    expect(catalog.environments.value).toEqual(environments);
    expect(catalog.loading.value).toBe(false);
    expect(catalog.connected.value).toBe(true);
    expect(catalog.error.value).toBe('');
    await catalog.loadCatalog();
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    await catalog.loadCatalog(true);
    expect(fetchImpl).toHaveBeenCalledTimes(8);
  });

  it('prioritizes official finance agents and categorizes plugins without changing source ordering', async () => {
    vi.stubGlobal('fetch', successfulFetch());
    const catalog = useKhaCatalog();
    await catalog.loadCatalog();
    expect(catalog.financeAgents.value.map((agent) => agent.id)).toEqual(['official-finance', 'slides', 'private-finance']);
    expect(catalog.agents.value).toEqual(agents);
    expect(catalog.financePlugins.value.map((plugin) => plugin.id)).toEqual(['finance', 'both']);
    expect(catalog.productivityPlugins.value.map((plugin) => plugin.id)).toEqual(['productivity', 'both']);
  });

  it('makes successful resources available while another request is pending and preserves them after partial failure', async () => {
    const pluginResponse = deferred<Response>();
    const fetchImpl = vi.fn<typeof fetch>(async (input) => resourceName(input) === 'plugins'
      ? pluginResponse.promise : Response.json({ items: responses[resourceName(input)] }));
    vi.stubGlobal('fetch', fetchImpl);
    const catalog = useKhaCatalog();
    const loaded = catalog.loadCatalog();
    await vi.waitFor(() => expect(catalog.agents.value).toEqual(agents));
    expect(catalog.loading.value).toBe(true);
    expect(catalog.connected.value).toBe(true);
    pluginResponse.resolve(new Response('plugins unavailable', { status: 503 }));
    await loaded;
    expect(catalog.plugins.value).toEqual([]);
    expect(catalog.skills.value).toEqual(skills);
    expect(catalog.environments.value).toEqual(environments);
    expect(catalog.error.value).toContain('Plugins：KHA 503');
    expect(catalog.loading.value).toBe(false);
    vi.stubGlobal('fetch', successfulFetch());
    await catalog.loadCatalog(true);
    expect(catalog.plugins.value).toEqual(plugins);
    expect(catalog.error.value).toBe('');
  });

  it('reports all failures and clears stale data when a forced refresh fails', async () => {
    vi.stubGlobal('fetch', successfulFetch());
    const catalog = useKhaCatalog();
    await catalog.loadCatalog();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new Error('offline')));
    await catalog.loadCatalog(true);
    expect(catalog.connected.value).toBe(false);
    expect(catalog.loading.value).toBe(false);
    expect(catalog.agents.value).toEqual([]);
    expect(catalog.plugins.value).toEqual([]);
    expect(catalog.skills.value).toEqual([]);
    expect(catalog.environments.value).toEqual([]);
    expect(catalog.error.value.split('\n')).toHaveLength(4);
    expect(catalog.error.value).toContain('offline');
  });

  it('prefers saved config, invalidates the cache on config changes, and reports invalid or missing credentials', async () => {
    const fetchImpl = successfulFetch();
    vi.stubGlobal('fetch', fetchImpl);
    const catalog = useKhaCatalog();
    await catalog.loadCatalog();
    localStorage.setItem('yunyan.kha.config', JSON.stringify({ baseUrl: 'https://saved.example.test', apiKey: 'SAVED_API_KEY' }));
    await catalog.loadCatalog();
    expect(fetchImpl).toHaveBeenCalledTimes(8);
    expect(fetchImpl.mock.calls[4]?.[0]).toBe('https://saved.example.test/v1/agents');
    expect(new Headers(fetchImpl.mock.calls[4]?.[1]?.headers).get('Authorization')).toBe('Bearer SAVED_API_KEY');
    localStorage.setItem('yunyan.kha.config', '{broken');
    await catalog.loadCatalog();
    expect(catalog.error.value).not.toBe('');
    expect(catalog.connected.value).toBe(false);
    expect(catalog.agents.value).toEqual([]);
    localStorage.setItem('yunyan.kha.config', JSON.stringify({ apiKey: '' }));
    await catalog.loadCatalog();
    expect(catalog.error.value).toContain('KIMI_API_KEY');
    expect(fetchImpl).toHaveBeenCalledTimes(8);
  });

  it('prevents late responses from overwriting a new configuration or a reset', async () => {
    const gate = deferred<void>();
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      await gate.promise;
      return Response.json({ items: responses[resourceName(input)] });
    });
    vi.stubGlobal('fetch', fetchImpl);
    const catalog = useKhaCatalog();
    const oldLoad = catalog.loadCatalog();
    localStorage.setItem('yunyan.kha.config', JSON.stringify({ apiKey: 'NEW_API_KEY' }));
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json({ items: [] })));
    await catalog.loadCatalog();
    expect(fetchImpl.mock.calls.every(([, init]) => init?.signal?.aborted)).toBe(true);
    gate.resolve();
    await oldLoad;
    expect(catalog.agents.value).toEqual([]);
    expect(catalog.connected.value).toBe(true);
    const resetGate = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockReturnValue(resetGate.promise));
    const resetLoad = catalog.loadCatalog(true);
    resetCatalogForTest();
    resetGate.resolve(Response.json({ items: [] }));
    await resetLoad;
    expect(catalog.connected.value).toBe(false);
    expect(catalog.loading.value).toBe(false);
    expect(catalog.error.value).toBe('');
  });
});
