// @vitest-environment jsdom
import { createApp, h, nextTick, type App } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createKimiI18n } from '@moonshot-ai/app-i18n';
import type { AppMcpServer } from '@moonshot-ai/app-core/api';

const mocks = vi.hoisted(() => ({ api: {} as Record<string, ReturnType<typeof vi.fn>>, confirm: vi.fn() }));
vi.mock('@moonshot-ai/app-client/client', () => ({ getClientApi: () => mocks.api }));
vi.mock('@moonshot-ai/app-client/composables', () => ({ useConfirmDialog: () => ({ confirm: mocks.confirm }) }));
import WorkConnectorsView from './WorkConnectorsView.vue';

let app: App | undefined;
let host: HTMLDivElement;
const openPlugins = vi.fn();
const remote: AppMcpServer = { name: 'research-db', source: 'global', origin: 'user', mutable: true, config: { transport: 'http', url: 'https://data.example.test/mcp', headerKeys: ['Authorization'], oauth: true, enabled: true } };
const bundled: AppMcpServer = { name: 'quotes', source: 'plugin', origin: 'plugin', mutable: false, plugin: { id: 'market', name: '行情插件' }, config: { transport: 'stdio', command: 'uvx', args: ['quotes-mcp'], envKeys: [], enabled: true } };

async function settle(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await nextTick();
}
function button(text: string): HTMLButtonElement {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === text)!;
}
async function input(element: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}
async function openDiscover(): Promise<void> {
  button('发现').click();
  await settle();
}
async function mount(): Promise<void> {
  app = createApp({ render: () => h(WorkConnectorsView, { onOpenPlugins: openPlugins }) });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  await settle();
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  mocks.api = {
    listMcpServers: vi.fn(async () => [remote, bundled]),
    getMcpAuthStatuses: vi.fn(async () => [{ name: 'research-db', authStatus: 'oauth-required' }]),
    addMcpServer: vi.fn(async () => [remote, bundled]),
    removeMcpServer: vi.fn(async () => [bundled]),
    beginMcpAuth: vi.fn(async () => ({ status: 'authorization-required', flowId: 'flow-1', authorizationUrl: 'https://auth.example.test/authorize' })),
    completeMcpAuth: vi.fn(async () => null),
  };
  mocks.confirm.mockReset().mockResolvedValue(true);
  openPlugins.mockReset();
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => { app?.unmount(); host.remove(); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

it('lists connectors with their source and status and keeps plugin connectors read-only', async () => {
  await mount();
  const cards = [...host.querySelectorAll('.connector-card')];
  expect(cards).toHaveLength(2);
  expect(cards[0]?.textContent).toContain('远程服务 · data.example.test');
  expect(cards[0]?.textContent).toContain('自行添加');
  expect(cards[0]?.textContent).toContain('需要授权');
  expect(cards[1]?.textContent).toContain('本机程序 · uvx quotes-mcp');
  expect(cards[1]?.textContent).toContain('来自插件 行情插件');
  expect(cards[1]?.querySelector('[aria-label^="删除连接器"]')).toBeNull();
  button('在插件中管理').click();
  expect(openPlugins).toHaveBeenCalledOnce();
  button('来自插件').click();
  await settle();
  expect(host.querySelectorAll('.connector-card')).toHaveLength(1);
});

it('deletes a user connector only after confirmation', async () => {
  await mount();
  host.querySelector<HTMLButtonElement>('[aria-label="删除连接器 research-db"]')!.click();
  await settle();
  expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
  expect(mocks.api.removeMcpServer).toHaveBeenCalledWith('research-db');
  expect(host.querySelectorAll('.connector-card')).toHaveLength(1);
});

it('adds a remote connector after validating input and requiring the trust confirmation', async () => {
  await mount();
  await openDiscover();
  button('手动添加').click();
  await settle();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  button('远程服务').click();
  await settle();
  const fields = dialog.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])');
  const add = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === '添加')!;
  expect(add.disabled).toBe(true);
  await input(fields[0]!, 'research-db');
  await input(fields[1]!, 'https://data.example.test/other');
  dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
  await settle();
  dialog.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle();
  expect(dialog.textContent).toContain('已存在名为“research-db”的连接器');
  expect(mocks.api.addMcpServer).not.toHaveBeenCalled();

  await input(fields[0]!, 'filings');
  await input(dialog.querySelector('textarea')!, 'Authorization: Bearer YOUR_API_KEY');
  dialog.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle();
  expect(mocks.api.addMcpServer).toHaveBeenCalledWith({ name: 'filings', transport: 'http', url: 'https://data.example.test/other', headers: { Authorization: 'Bearer YOUR_API_KEY' } });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('imports several connectors from pasted mcpServers JSON and opens connector markets', async () => {
  const openExternal = vi.fn(async () => {});
  Object.assign(window, { kimiDesktop: { openExternal } });
  await mount();
  await openDiscover();
  button('魔搭 MCP 广场').click();
  expect(openExternal).toHaveBeenCalledWith('https://modelscope.cn/mcp');
  button('手动添加').click();
  await settle();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  await input(dialog.querySelector('textarea')!, JSON.stringify({ mcpServers: {
    filings: { type: 'sse', url: 'https://mcp.example.test/sse', headers: { Authorization: 'Bearer YOUR_API_KEY' } },
    ticks: { command: 'uvx', args: ['ticks-mcp'], env: { TOKEN: 'YOUR_API_KEY' } },
  } }));
  dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
  await settle();
  dialog.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle();
  expect(mocks.api.addMcpServer).toHaveBeenNthCalledWith(1, { name: 'filings', transport: 'sse', url: 'https://mcp.example.test/sse', headers: { Authorization: 'Bearer YOUR_API_KEY' } });
  expect(mocks.api.addMcpServer).toHaveBeenNthCalledWith(2, { name: 'ticks', transport: 'stdio', command: 'uvx', args: ['ticks-mcp'], env: { TOKEN: 'YOUR_API_KEY' } });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  Reflect.deleteProperty(window, 'kimiDesktop');
});

it('connects a recommended key connector with only the API key', async () => {
  await mount();
  expect(host.querySelector('.discover-card')).toBeNull();
  await openDiscover();
  [...host.querySelectorAll<HTMLButtonElement>('.discover-card')].find((item) => item.textContent?.includes('百炼联网搜索'))!.click();
  await settle();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog.textContent).toContain('连接方式：填写百炼 API Key');
  dialog.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle();
  expect(dialog.textContent).toContain('请填写百炼 API Key');
  await input(dialog.querySelector('input')!, 'YOUR_API_KEY');
  dialog.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle();
  expect(mocks.api.addMcpServer).toHaveBeenCalledWith({ name: 'bailian-websearch', transport: 'http', url: 'https://dashscope.aliyuncs.com/api/v1/mcps/WebSearch/mcp', headers: { Authorization: 'Bearer YOUR_API_KEY' } });
  expect(mocks.api.beginMcpAuth).not.toHaveBeenCalled();
});

it('connects an OAuth connector through the browser and authorizes listed connectors', async () => {
  const openExternal = vi.fn(async () => {});
  Object.assign(window, { kimiDesktop: { openExternal } });
  try {
    await mount();
    await openDiscover();
    [...host.querySelectorAll<HTMLButtonElement>('.discover-card')].find((item) => item.textContent?.includes('Notion'))!.click();
    await settle();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.querySelector('input')).toBeNull();
    dialog.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(mocks.api.addMcpServer).toHaveBeenCalledWith({ name: 'notion', transport: 'http', url: 'https://mcp.notion.com/mcp', headers: {}, oauth: true });
    expect(mocks.api.beginMcpAuth).toHaveBeenCalledWith({ source: 'global', name: 'notion' });
    expect(openExternal).toHaveBeenCalledWith('https://auth.example.test/authorize');
    expect(mocks.api.completeMcpAuth).toHaveBeenCalledWith({ flowId: 'flow-1', timeoutMs: 300000 });

    button('已添加').click();
    await settle();
    button('授权').click();
    await settle();
    expect(mocks.api.beginMcpAuth).toHaveBeenLastCalledWith({ source: 'global', name: 'research-db' });
  } finally {
    Reflect.deleteProperty(window, 'kimiDesktop');
  }
});

it('marks recommended connectors that are already added and does not connect them twice', async () => {
  const amap = { ...remote, name: 'amap', config: { ...remote.config, url: 'https://mcp.amap.com/mcp' } };
  mocks.api.listMcpServers = vi.fn(async () => [amap, bundled]);
  await mount();
  await openDiscover();
  const card = [...host.querySelectorAll<HTMLButtonElement>('.discover-card')].find((item) => item.textContent?.includes('高德地图'))!;
  expect(card.querySelector('.connector-badge')?.textContent).toBe('已添加');
  card.click();
  await settle();
  const connect = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((item) => item.textContent?.trim() === '已添加')!;
  expect(connect.disabled).toBe(true);
  document.querySelector<HTMLFormElement>('[role="dialog"] form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle();
  expect(mocks.api.addMcpServer).not.toHaveBeenCalled();
});

it('browses the ModelScope MCP square, reads one detail on demand and connects it with the required key', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const remotePlan = { kind: 'remote', serverName: 'tyc-mcp', transport: 'http', url: 'https://mcp.example.test/v1', headers: { Authorization: '${YOUR_API_KEY}' }, params: [{ name: 'YOUR_API_KEY', location: 'env', description: '去官网获取 API Key', required: true }] };
  const localPlan = { kind: 'local', serverName: 'quotes-local', command: 'uvx', args: ['quotes-mcp'], env: {}, runtime: 'uv', params: [] };
  const desktop = {
    openExternal: vi.fn(async () => {}),
    searchMcpMarket: vi.fn(async () => ({ total: 2, page: 1, hasMore: false, items: [
      { id: 'TianYanCha/tyc-mcp', name: '天眼查MCP', description: '企业信息', publisher: 'TianYanCha', tags: [], pageUrl: '' },
      { id: 'acme/quotes', name: '行情', description: '股票行情', publisher: 'acme', tags: [], pageUrl: '' },
    ] })),
    getMcpMarketServer: vi.fn(async (id: string) => ({ id, name: id, description: '', publisher: 'p', tags: [], pageUrl: '', readme: '# 使用说明', plan: id === 'acme/quotes' ? localPlan : remotePlan })),
  };
  Object.assign(window, { kimiDesktop: desktop });
  try {
    await mount();
    expect(desktop.searchMcpMarket).not.toHaveBeenCalled();
    await openDiscover();
    expect(host.querySelector('.discover-toolbar [role="combobox"]')?.textContent).toContain('魔搭 MCP 广场');
    expect(desktop.searchMcpMarket).toHaveBeenCalledWith({ search: '', category: 'finance', page: 1 });
    expect(desktop.getMcpMarketServer).not.toHaveBeenCalled();
    const cards = [...host.querySelectorAll<HTMLButtonElement>('.discover-card')];
    expect(cards.map((card) => card.querySelector('strong')?.textContent)).toEqual(['天眼查MCP', '行情']);

    cards[0]!.click();
    await settle();
    expect(desktop.getMcpMarketServer).toHaveBeenCalledWith('TianYanCha/tyc-mcp');
    const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
    await vi.waitFor(() => expect(dialog().querySelector('.market-readme')?.textContent).toContain('使用说明'));
    expect(dialog().textContent).toContain('远程服务 · mcp.example.test');
    dialog().querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(dialog().textContent).toContain('请填写 YOUR_API_KEY');
    await input(dialog().querySelector<HTMLInputElement>('input[type="password"]')!, 'YOUR_KEY_VALUE');
    dialog().querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(mocks.api.addMcpServer).toHaveBeenCalledWith({ name: 'tyc-mcp', transport: 'http', url: 'https://mcp.example.test/v1', headers: { Authorization: 'YOUR_KEY_VALUE' } });
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    host.querySelectorAll<HTMLButtonElement>('.discover-card')[1]!.click();
    await settle();
    expect(dialog().textContent).toContain('需要本机安装 uv。连接后云研会在你的电脑上运行：uvx quotes-mcp');
    const connect = [...dialog().querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === '连接')!;
    expect(connect.disabled).toBe(true);
    dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    await settle();
    expect(connect.disabled).toBe(false);
  } finally {
    Reflect.deleteProperty(window, 'kimiDesktop');
  }
});
