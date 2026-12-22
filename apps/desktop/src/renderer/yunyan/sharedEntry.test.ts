// @vitest-environment jsdom
import { compile, createApp, defineComponent, effectScope, h, nextTick, ref, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createKimiI18n } from '@moonshot-ai/app-i18n';
import type { ConversationStatus } from '@moonshot-ai/app-core/client/types';
import { ModelDisplayKey, noopProductTracker, setProductTracker, SubagentEffortKey } from '@moonshot-ai/app-client/contracts';
import { filesStore, sessionsStore, workspacesStore } from '@moonshot-ai/app-client/stores';
import { initClientApi } from '../../../../../packages/app-client/src/client/api';
import { createFakeKimiWebApi } from '../../../../../packages/app-client/src/testing/fakeKimiWebApi';
import ConversationPane from '../components/chat/ConversationPane.vue';
import Sidebar from '../components/Sidebar.vue';
import appSource from '../App.vue?raw';
import PluginsHubView from './components/PluginsHubView.vue';
import WorkPluginsView from './components/WorkPluginsView.vue';
import ExpertsHubView from './components/ExpertsHubView.vue';
import SkillsHubView from './components/SkillsHubView.vue';
import CatalogResourceDetails from './components/CatalogResourceDetails.vue';
import TaskCenterView from './components/TaskCenterView.vue';
import SessionTaskView from './components/SessionTaskView.vue';
import CloudTaskCenterView from './components/CloudTaskCenterView.vue';
import * as khaApi from '../api/khaClient';
import YunyanChatView from './components/YunyanChatView.vue';
import YunyanSettingsSection from './components/YunyanSettingsSection.vue';
import { resetCatalogForTest, useKhaCatalog } from './composables/useKhaCatalog';
import { panelLauncherItems } from '../lib/panelLauncher';
import { FINANCE_P0_SCENARIOS, KHA_FEATURED_FINANCE_AGENTS, YUNYAN_NAV_TABS, YUNYAN_WORK_SIDEBAR_TABS } from './config/brand';
import { resetKhaChatForTest, useKhaChat } from './composables/useKhaChat';
import { resetWorkModeForTest, useWorkMode, useWorkUiAppearance } from './composables/useWorkMode';
import { useConfirmDialog, useWorkspaceNavigation, useWorkspaceViews } from '@moonshot-ai/app-client/composables';

const mocks = vi.hoisted(() => ({ client: null as unknown, probePluginSupport: vi.fn(async () => {}), copyText: vi.fn(async () => true) }));
vi.mock('@moonshot-ai/app-client/client', () => ({
  sessionObservationOptions: () => ({}),
  turnFileChangesFetcher: () => async () => [],
  useKimiWebClient: () => mocks.client,
}));
vi.mock('../components/chat/ChatDock.vue', () => ({ default: { render: () => null } }));
vi.mock('../components/UpdateIndicator.vue', () => ({ default: { render: () => null } }));
vi.mock('../components/DebugMenu.vue', () => ({ default: { render: () => null } }));
vi.mock('../components/UserMenu.vue', () => ({ default: { render: () => null } }));
vi.mock('../api/devBackend', () => ({
  initialDevBackendState: () => null,
  fetchDevBackendState: async () => null,
}));
vi.mock('../lib/browserOverlayMenu', () => ({
  registerBrowserOverlayMenu: () => ({ available: false, open: ref(false), close() {}, refresh() {}, toggle() {} }),
}));
vi.mock('../composables/useNativeTerminal', () => ({
  useNativeTerminal: () => ({ available: true, open: ref(false), toggle: vi.fn() }),
}));
vi.mock('@moonshot-ai/app-core/lib', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@moonshot-ai/app-core/lib')>()),
  hasDesktopBridge: () => true,
  copyTextToClipboard: mocks.copyText,
}));
vi.mock('@moonshot-ai/app-client/trace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@moonshot-ai/app-client/trace')>()),
  isTraceEnabled: () => true,
}));
vi.mock('@moonshot-ai/app-components', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@moonshot-ai/app-components')>()),
  ChatPane: { render: () => null },
  PluginsPanel: { render: () => h('div', { 'data-testid': 'native-plugins-panel' }) },
  RcDeviceSwitcher: { render: () => h('div', { 'data-testid': 'device-switcher' }) },
  SessionListPanel: defineComponent({
    emits: ['select', 'createInWorkspace'],
    setup(_, { emit }) {
      return () => h('div', [
        h('button', { class: 'test-session', onClick: () => emit('select', 'session-1') }, '已有会话'),
        h('button', { class: 'test-workspace', onClick: () => emit('createInWorkspace', 'workspace-1') }, '工作区新建'),
      ]);
    },
  }),
  Composer: defineComponent({
    setup(_, { expose }) {
      const text = ref('');
      const input = ref<HTMLTextAreaElement>();
      expose({
        loadForEdit(value: string) { text.value = value; return true; },
        focus() { input.value?.focus(); },
      });
      return () => h('textarea', { ref: input, value: text.value, 'aria-label': '研究提示词' });
    },
  }),
  ConversationToc: { render: () => null },
  KimiMascotPeek: { render: () => h('div', { 'data-testid': 'mascot' }) },
  OpenInMenu: { render: () => null },
  WorkspaceRecentSessions: { render: () => null },
  WorkspaceTrustDialog: { render: () => null },
}));
vi.mock('@moonshot-ai/app-client/composables', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@moonshot-ai/app-client/composables')>();
  return {
    ...actual,
    usePlugins: (options?: Parameters<typeof actual.usePlugins>[0]) => ({
      ...actual.usePlugins(options), probeSupport: mocks.probePluginSupport,
    }),
    useComposerAutoFocus: vi.fn(),
    useEscInterrupt: () => ({ armed: ref(false), reset: vi.fn() }),
    useWorkspaceTrust: () => ({
      trustDenied: ref(false), trustReadPending: ref(false), trustRejected: ref(false),
      trustGateOpen: ref(false), busy: ref(false), trustWorkspace: vi.fn(), rejectTrust: vi.fn(),
      gateSubmitForTrust: () => true,
    }),
  };
});

let app: App | undefined;
let host: HTMLDivElement;
const pane = ref<InstanceType<typeof ConversationPane> | null>(null);
const submit = vi.fn();
const toggleArtifacts = vi.fn();
const launchKhaAgent = vi.fn();
const enabledPluginLabels = ref<readonly string[]>([]);
const khaConnected = ref(false);

beforeEach(() => {
  localStorage.clear();
  vi.stubEnv('VITE_KHA_API_KEY', '');
  vi.stubEnv('VITE_KHA_BASE_URL', 'https://example.test');
  resetKhaChatForTest();
  resetWorkModeForTest();
  resetCatalogForTest();
  enabledPluginLabels.value = [];
  khaConnected.value = false;
  vi.clearAllMocks();
  vi.stubGlobal('WebSocket', undefined);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null });
  setProductTracker(noopProductTracker);
  initClientApi(createFakeKimiWebApi());
  sessionsStore().setActiveSessionId(undefined);
  sessionsStore().setSessions([]);
  workspacesStore().clearWorkspaces();
  workspacesStore().storedActiveWorkspaceId = null;
  filesStore().fileTreeRootByWorkspace = {};
  const workspaceViews = useWorkspaceViews();
  mocks.client = {
    flatSessions: ref([]), doneSessions: ref([]), backend: ref('local'),
    onboarded: ref(true), dangerousBypassAuth: ref(false), turns: ref([]), pendingApprovals: ref([]),
    tasks: ref([]), todos: ref([]), goal: ref(null), questions: ref([]), turnActive: ref(false),
    isStartingFirstPrompt: ref(false), compaction: ref({ state: 'idle' }), sessionLoading: ref(false),
    hasMoreMessages: ref(false), loadingMoreMessages: ref(false),
    historyWindowState: ref({ startIndex: 0, totalCount: 0 }), sessionPlans: ref([]),
    workspacesView: workspaceViews.workspacesView,
    activeWorkspaceId: workspaceViews.activeWorkspaceId,
    draftEntry: ref('workspace'), draftEntryNonce: ref(0),
    visibleWorkspace: workspaceViews.visibleWorkspace,
    status: ref({ cwd: '' }), activeTurnError: ref(null), activeTurnRetry: ref(null), activeTurnEnd: ref(null),
    recentSessionsForWorkspace: () => [], activeSessionId: ref(''), activeSessionArchived: ref(false),
    activeSessionEnvironment: ref('local'), sessionById: () => undefined,
    loadOlderMessages: vi.fn(), reorderQueuedPrompts: vi.fn(), editQueuedPrompt: vi.fn(), forkFromTurn: vi.fn(),
    notify: vi.fn(),
  };
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(() => {
  app?.unmount();
  app = undefined;
  host.remove();
  Reflect.deleteProperty(document, 'elementFromPoint');
  resetKhaChatForTest();
  resetWorkModeForTest();
  resetCatalogForTest();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function workspaceNavigation() {
  return useWorkspaceNavigation({ selectSession: async () => {}, openDraft: () => {}, leaveToDraft: () => {} });
}

function mountPane(): void {
  app = createApp({
    render: () => h(ConversationPane, {
      ref: pane, status: { cwd: '' } as ConversationStatus, supportsReplyFeedback: false,
      enabledPluginLabels: enabledPluginLabels.value, khaConnected: khaConnected.value,
      onLaunchKhaAgent: launchKhaAgent,
      onSelectWorkspace: (id: string | null) => id === null ? workspaceNavigation().openUnscopedDraft() : workspaceNavigation().openWorkspaceDraft(id),
      artifactsCount: 2, artifactsOpen: true, onToggleArtifacts: toggleArtifacts, onSubmit: submit,
    }),
  });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.provide(ModelDisplayKey, (alias: string | undefined) => alias);
  app.provide(SubagentEffortKey, () => undefined);
  app.mount(host);
}

describe('shared research entry integration', () => {
  it('applies office appearance to portaled surfaces and restores engineering appearance', async () => {
    const scope = effectScope();
    const mode = useWorkMode();
    try {
      scope.run(() => useWorkUiAppearance(mode.engineeringMode));
      expect(document.body.classList.contains('work-ui')).toBe(true);
      mode.setEngineeringMode(true);
      await nextTick();
      expect(document.body.classList.contains('work-ui')).toBe(false);
      mode.setEngineeringMode(false);
      await nextTick();
      expect(document.body.classList.contains('work-ui')).toBe(true);
    } finally {
      scope.stop();
    }
    expect(document.body.classList.contains('work-ui')).toBe(false);
  });

  it('keeps overlay appearance in sync with stored mode without changing navigation', () => {
    const scope = effectScope();
    try {
      scope.run(() => useWorkUiAppearance());
      expect(document.body.classList.contains('work-ui')).toBe(true);
      const stored = JSON.stringify({ navTab: 'plugins', appMode: 'chat', engineeringMode: true });
      localStorage.setItem('yunyan.work-mode', stored);
      window.dispatchEvent(new StorageEvent('storage', { key: 'yunyan.work-mode', newValue: stored }));
      expect(document.body.classList.contains('work-ui')).toBe(false);
      expect(localStorage.getItem('yunyan.work-mode')).toBe(stored);
      localStorage.removeItem('yunyan.work-mode');
      window.dispatchEvent(new StorageEvent('storage', { key: 'yunyan.work-mode', newValue: null }));
      expect(document.body.classList.contains('work-ui')).toBe(true);
      expect(localStorage.getItem('yunyan.work-mode')).toBeNull();
    } finally {
      scope.stop();
    }
  });

  it('keeps cloud Chat clean and sends missing-key and unauthorized users to Settings', async () => {
    const openSettings = vi.fn();
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('unauthorized', { status: 401 }));
    vi.stubGlobal('fetch', fetchImpl);
    app = createApp(YunyanChatView, { onOpenSettings: openSettings });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(host.querySelectorAll('.expert-chip')).toHaveLength(0);
    expect(host.querySelector('.chat-toolbar')).toBeNull();
    expect(host.querySelector('.composer .agent-select')).toBeNull();
    expect(host.querySelector('.composer .expert-tag')).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>('.composer textarea')?.placeholder).toBe('有什么可以帮你？');
    expect(host.querySelector('.chat-wordmark')?.getAttribute('aria-label')).toBe('Kimi');
    expect(host.querySelector('.chat-wordmark svg')?.getAttribute('aria-label')).toBe('Kimi');
    expect(host.querySelector('.mode-pill')).toBeNull();
    expect(host.querySelector('.config-panel')).toBeNull();
    expect(host.textContent).not.toContain('转到本地');
    expect(host.textContent).not.toContain('就绪');
    host.querySelector<HTMLButtonElement>('.connection-notice button')!.click();
    expect(openSettings).toHaveBeenCalledOnce();
    expect(fetchImpl).not.toHaveBeenCalled();
    app.unmount();
    resetKhaChatForTest();
    vi.stubEnv('VITE_KHA_API_KEY', 'YOUR_API_KEY');
    app = createApp(YunyanChatView, { onOpenSettings: openSettings });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    await vi.waitFor(() => expect(host.querySelector('.connection-notice')?.textContent).toContain('认证失败'));
    expect(host.querySelectorAll('.connection-notice')).toHaveLength(1);
    expect(host.querySelector('.error-banner')).toBeNull();
    host.querySelector<HTMLButtonElement>('.connection-notice button')!.click();
    expect(openSettings).toHaveBeenCalledTimes(2);
  });

  it.each(['错误粘贴内容', '   '])('keeps saved credentials and reports invalid settings before testing the connection: %s', async (invalidKey) => {
    const saved = JSON.stringify({ baseUrl: 'https://example.test', apiKey: 'SAVED_API_KEY' });
    localStorage.setItem('yunyan.kha.config', saved);
    const fetchImpl = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchImpl);
    app = createApp(YunyanSettingsSection);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    const apiKey = host.querySelector<HTMLInputElement>('.connection-settings input[type="password"]')!;
    apiKey.value = invalidKey;
    apiKey.dispatchEvent(new Event('input', { bubbles: true }));
    host.querySelector<HTMLFormElement>('.connection-settings')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent)
      .toContain(invalidKey.trim() ? 'KIMI_API_KEY 包含非法字符' : '请填写 KIMI_API_KEY'));
    expect(localStorage.getItem('yunyan.kha.config')).toBe(saved);
    expect(useKhaChat().apiKey.value).toBe('SAVED_API_KEY');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(host.querySelector('.connection-result')).toBeNull();
  });

  it('keeps the saved connection when testing a new key fails', async () => {
    const saved = JSON.stringify({ baseUrl: 'https://example.test', apiKey: 'SAVED_API_KEY' });
    localStorage.setItem('yunyan.kha.config', saved);
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: { message: 'invalid key' } }, { status: 401 })));
    app = createApp(YunyanSettingsSection);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    const revision = useKhaChat().configRevision.value;
    const apiKey = host.querySelector<HTMLInputElement>('.connection-settings input[type="password"]')!;
    apiKey.value = 'WRONG_API_KEY';
    apiKey.dispatchEvent(new Event('input', { bubbles: true }));
    host.querySelector<HTMLFormElement>('.connection-settings')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('连接测试未通过，配置未保存：云端服务认证失败'));
    expect(localStorage.getItem('yunyan.kha.config')).toBe(saved);
    expect(useKhaChat().apiKey.value).toBe('SAVED_API_KEY');
    expect(useKhaChat().configRevision.value).toBe(revision);
  });

  it('updates the mounted Chat from General settings, reports real catalog counts and restores defaults', async () => {
    vi.stubEnv('VITE_KHA_API_KEY', 'ENV_API_KEY');
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).pathname;
      return Response.json({ items: path.endsWith('/agents') ? [{ id: 'finance', name: '金融分析' }]
        : path.endsWith('/plugins') ? [{ id: 'plugin', name: 'Plugin' }] : [] });
    });
    vi.stubGlobal('fetch', fetchImpl);
    app = createApp({ render: () => h('div', [h(YunyanChatView), h(YunyanSettingsSection)]) });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(host.textContent).toContain('已使用默认环境配置');
    host.querySelector<HTMLButtonElement>('[role="switch"]')!.click();
    expect(useWorkMode().engineeringMode.value).toBe(true);
    const baseUrl = host.querySelector<HTMLInputElement>('.connection-settings input[type="url"]')!;
    const apiKey = host.querySelector<HTMLInputElement>('.connection-settings input[type="password"]')!;
    baseUrl.value = 'https://saved.example.test';
    baseUrl.dispatchEvent(new Event('input', { bubbles: true }));
    apiKey.value = 'SAVED_API_KEY';
    apiKey.dispatchEvent(new Event('input', { bubbles: true }));
    host.querySelector<HTMLFormElement>('.connection-settings')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(host.querySelector('.connection-result')?.textContent).toContain('1 位专家 · 1 个插件'));
    expect(JSON.parse(localStorage.getItem('yunyan.kha.config')!)).toEqual({ baseUrl: 'https://saved.example.test', apiKey: 'SAVED_API_KEY' });
    expect(host.querySelector('.composer .expert-tag')).toBeNull();
    expect(host.querySelector('.connection-notice')).toBeNull();
    const savedCalls = fetchImpl.mock.calls.filter(([url]) => typeof url === 'string' && url.startsWith('https://saved.example.test/'));
    expect(savedCalls.length).toBeGreaterThanOrEqual(4);
    expect(savedCalls.every(([, init]) => new Headers(init?.headers).get('Authorization') === 'Bearer SAVED_API_KEY')).toBe(true);
    host.querySelectorAll<HTMLButtonElement>('.connection-actions button')[1]!.click();
    await vi.waitFor(() => expect(localStorage.getItem('yunyan.kha.config')).toBeNull());
    await vi.waitFor(() => expect(host.querySelector('.connection-result')?.textContent).toContain('连接成功'));
    expect(baseUrl.value).toBe('https://example.test');
    expect(apiKey.value).toBe('ENV_API_KEY');
    expect(host.textContent).toContain('已使用默认环境配置');
  });

  it('fills and focuses a research prompt for review without submitting, including exposed handoffs', async () => {
    mountPane();
    host.querySelector<HTMLButtonElement>('.scenario-chip')!.click();
    await nextTick();
    const input = host.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(input.value).toBe(FINANCE_P0_SCENARIOS[0]!.prompt);
    expect(document.activeElement).toBe(input);
    expect(submit).not.toHaveBeenCalled();
    expect(pane.value?.applyDraftPrompt('请分析本地财报')).toBe(true);
    await nextTick();
    expect(input.value).toBe('请分析本地财报');
    expect(document.activeElement).toBe(input);
    expect(submit).not.toHaveBeenCalled();
  });

  it('keeps the empty Work home minimal and restores engineering controls from Settings', async () => {
    mountPane();
    expect(host.querySelector('.work-wordmark')?.getAttribute('aria-label')).toBe('Kimi Work');
    expect(host.querySelector('.work-wordmark svg')?.getAttribute('aria-label')).toBe('Kimi');
    expect(host.querySelector('.work-wordmark')?.textContent).toContain('WORK');
    expect(host.querySelectorAll('.scenario-chip')).toHaveLength(6);
    expect(host.querySelector('[data-testid="mascot"]')).toBeNull();
    expect(host.querySelector('.ch-artifacts')).toBeNull();
    expect(host.querySelector('.home-footer')).toBeNull();
    host.querySelector<HTMLButtonElement>('.work-plugin-tray')!.click();
    expect(useWorkMode().navTab.value).toBe('plugins');
    host.querySelectorAll<HTMLButtonElement>('.scenario-chip')[5]!.click();
    expect(useWorkMode().navTab.value).toBe('dashboard');
    useWorkMode().setEngineeringMode(true);
    await nextTick();
    expect(host.querySelector('.finance-home')).toBeNull();
    expect(host.querySelector('[data-testid="mascot"]')).not.toBeNull();
  });

  it('offers the default task and add-project action even before the first task exists', async () => {
    const directory = vi.fn();
    vi.stubGlobal('kimiDesktop', { ensureWorkTaskDirectory: directory });
    mountPane();
    expect(host.querySelector('.ws-chip-name')?.textContent).toBe('默认任务');
    host.querySelector<HTMLButtonElement>('.ws-chip')!.click();
    await nextTick();
    expect(host.querySelectorAll('.ws-row')).toHaveLength(1);
    expect(host.querySelector('.ws-unscoped')?.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('.ws-panel')?.textContent).toContain('添加项目');
    expect(host.querySelector('.ws-empty')).toBeNull();
    expect(directory).not.toHaveBeenCalled();
    expect(workspacesStore().workspaces).toHaveLength(0);
  });

  it('shows one default option for the actual task directory and preserves other paths and engineering projects', async () => {
    const directory = vi.fn(async () => String.raw`C:\App\work\tasks`);
    vi.stubGlobal('kimiDesktop', { ensureWorkTaskDirectory: directory });
    const task = { name: '默认任务', root: 'c:/app/work/tasks', kind: 'managed' as const, additionalDirs: [], sessionCount: 0, lastOpenedAt: '2026-01-01T00:00:00Z' };
    workspacesStore().workspaces = [
      { ...task, id: 'first' },
      { ...task, id: 'second', root: 'C:/App/work/tasks/' },
      { ...task, id: 'other', root: 'D:/Other/work/tasks' },
      { ...task, id: 'project', name: 'yunyan', root: 'D:/yunyan' },
    ];
    workspacesStore().selectWorkspace('second');
    mountPane();
    host.querySelector<HTMLButtonElement>('.ws-chip')!.click();
    await vi.waitFor(() => expect(host.querySelectorAll('.ws-row')).toHaveLength(3));
    expect(directory).toHaveBeenCalledExactlyOnceWith('pathOnly');
    expect(host.querySelector('.ws-row')?.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelectorAll('.ws-row[aria-selected="true"]')).toHaveLength(1);
    const input = host.querySelector<HTMLInputElement>('.ws-search input')!;
    for (const [term, count] of [['C:/App', 1], ['Other', 1], ['yunyan', 1], ['missing', 0], ['', 3]] as const) {
      input.value = term;
      input.dispatchEvent(new Event('input'));
      await nextTick();
      expect(host.querySelectorAll('.ws-row')).toHaveLength(count);
      expect(!!host.querySelector('.ws-empty')).toBe(count === 0);
    }
    useWorkMode().setEngineeringMode(true);
    await nextTick();
    expect(host.querySelector('.ws-unscoped')).toBeNull();
    expect(host.querySelectorAll('.ws-row')).toHaveLength(4);
    expect(useWorkspaceViews().activeWorkspaceId.value).toBe('second');
  });

  it('lets Work return to default tasks while preserving project selection in engineering mode', async () => {
    workspacesStore().workspaces = [{ id: 'project', root: '/project', name: 'Project', kind: 'managed', additionalDirs: [], sessionCount: 0, lastOpenedAt: '2026-01-01T00:00:00Z' }];
    workspacesStore().selectWorkspace('project');
    mountPane();
    host.querySelector<HTMLButtonElement>('.ws-chip')!.click();
    await nextTick();
    expect(host.querySelector('.ws-unscoped')?.textContent).toContain('默认任务');
    expect(host.querySelector('.ws-unscoped')?.textContent).toContain('使用默认工作目录，无需关联其他项目');
    expect(host.querySelector('.ws-unscoped')?.getAttribute('aria-selected')).toBe('false');
    host.querySelector<HTMLButtonElement>('.ws-unscoped')!.click();
    await nextTick();
    expect(useWorkspaceViews().activeWorkspaceId.value).toBeNull();
    expect(host.querySelector('.ws-chip-name')?.textContent).toBe('默认任务');
    expect(submit).not.toHaveBeenCalled();
    useWorkMode().setEngineeringMode(true);
    host.querySelector<HTMLButtonElement>('.ws-chip')!.click();
    await nextTick();
    expect(host.querySelector('.ws-unscoped')).toBeNull();
  });

  it('keeps the artifact header action on conversations and hides it in engineering mode', async () => {
    (mocks.client as { sessionLoading: { value: boolean } }).sessionLoading.value = true;
    mountPane();
    const artifacts = host.querySelector<HTMLButtonElement>('.ch-artifacts')!;
    expect(artifacts.textContent).toContain('2');
    expect(artifacts.getAttribute('aria-expanded')).toBe('true');
    artifacts.click();
    expect(toggleArtifacts).toHaveBeenCalledOnce();
    useWorkMode().setEngineeringMode(true);
    await nextTick();
    expect(host.querySelector('.ch-artifacts')).toBeNull();
  });

  it('shows the enabled plugin count in the Work tray and fills the PPT prompt without submitting', async () => {
    enabledPluginLabels.value = ['Kimi Datasource', '自定义数据源'];
    mountPane();
    const tray = host.querySelector<HTMLButtonElement>('.work-plugin-tray')!;
    expect(tray.textContent).toContain('2 已启用');
    expect(tray.title).toBe('Kimi Datasource / 自定义数据源');
    host.querySelectorAll<HTMLButtonElement>('.scenario-chip')[4]!.click();
    await nextTick();
    expect(host.querySelector<HTMLTextAreaElement>('textarea')!.value).toContain('投研 PPT');
    expect(submit).not.toHaveBeenCalled();
    expect(host.querySelector('.specialists')).toBeNull();
    enabledPluginLabels.value = [];
    await nextTick();
    expect(tray.textContent).not.toContain('已启用');
  });

  it('renders Chat replies with collapsible reasoning and tools, and copies only the selected message', async () => {
    const chat = useKhaChat();
    chat.sessionId.value = 'chat-presentation';
    chat.sessionTitle.value = '研究方法';
    chat.messages.value = [
      { id: 'question', role: 'user', text: '如何核对来源？', thinking: '', toolCalls: [], artifacts: [] },
      { id: 'answer', role: 'assistant', text: '## 核对步骤\n\n先查原始来源，再核对日期。\n\n| 项目 | 要求 |\n| --- | --- |\n| 来源 | 原文链接 |', thinking: '需要核对来源与日期。', toolCalls: [{ name: 'search', status: 'done', summary: '找到公开来源。' }], artifacts: [], usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 } },
    ];
    app = createApp(YunyanChatView);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(host.querySelector('.conversation-title')?.textContent).toBe('研究方法');
    expect(host.querySelector('.chat-avatar')).not.toBeNull();
    expect(host.querySelector('.message-role')).toBeNull();
    expect(host.querySelector('.usage-footer')).toBeNull();
    expect(host.querySelector('.assistant-text h2')?.textContent).toBe('核对步骤');
    expect(host.querySelector('.assistant-text table')?.textContent).toContain('原文链接');
    const thinking = host.querySelector<HTMLDetailsElement>('.thinking')!;
    const tool = host.querySelector<HTMLDetailsElement>('.tool-details')!;
    expect(thinking.open).toBe(false);
    expect(thinking.querySelector('summary')?.textContent).toBe('思考已完成');
    thinking.querySelector('summary')!.click();
    expect(thinking.open).toBe(true);
    expect(thinking.querySelector('.thinking-content')?.textContent).toBe('需要核对来源与日期。');
    expect(tool.open).toBe(false);
    tool.querySelector('summary')!.click();
    expect(tool.open).toBe(true);
    expect(tool.querySelector('.tool-summary')?.textContent).toBe('找到公开来源。');
    host.querySelector<HTMLButtonElement>('[aria-label="复制回复"]')!.click();
    await vi.waitFor(() => expect(host.querySelector('.assistant [aria-label="已复制"]')).not.toBeNull());
    expect(mocks.copyText).toHaveBeenLastCalledWith(chat.messages.value[1]!.text);
    host.querySelector<HTMLButtonElement>('[aria-label="复制消息"]')!.click();
    await vi.waitFor(() => expect(host.querySelector('.user [aria-label="已复制"]')).not.toBeNull());
    expect(mocks.copyText).toHaveBeenLastCalledWith('如何核对来源？');
    mocks.copyText.mockResolvedValueOnce(false);
    host.querySelector<HTMLButtonElement>('.user .message-actions button')!.click();
    await vi.waitFor(() => expect(host.querySelector('.copy-error[role="alert"]')?.textContent).toContain('复制失败'));
    expect(host.querySelector('.user [aria-label="已复制"]')).toBeNull();
    useWorkMode().setEngineeringMode(true);
    await nextTick();
    expect(host.querySelector('.usage-footer')?.textContent).toContain('共 120 tokens');
    chat.startNewSession();
    await nextTick();
    expect(host.querySelector('.copy-error')).toBeNull();
  });

  it('keeps streaming reasoning and tool failures visible without presenting an unfinished reply as complete', async () => {
    const chat = useKhaChat();
    chat.messages.value = [{ id: 'answer', role: 'assistant', text: '', thinking: '正在核对', toolCalls: [], artifacts: [] }];
    chat.sending.value = true;
    app = createApp(YunyanChatView);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(host.querySelector('.thinking summary')?.textContent).toBe('思考中…');
    expect(host.querySelector('.turn-activity')?.textContent).toContain('思考中…');
    expect(host.querySelector('.composer .expert-tag')).toBeNull();
    expect(host.querySelector('.message-actions')).toBeNull();
    chat.messages.value[0]!.toolCalls.push({ name: 'search', status: 'running' });
    await nextTick();
    expect(host.querySelector('.thinking summary')?.textContent).toBe('思考已完成');
    expect(host.querySelector('.tool-status-row[role="status"]')?.textContent).toContain('执行中');
    expect(host.querySelector('.tool-status-row .ui-spinner')).not.toBeNull();
    expect(host.querySelector('.turn-activity')?.textContent).toContain('正在调用 search…');
    expect(host.querySelector('.tool-details')).toBeNull();
    chat.messages.value[0]!.toolCalls[0] = { name: 'search', status: 'error', summary: '数据源拒绝请求' };
    chat.messages.value[0]!.text = '未能取得来源';
    chat.apiKey.value = 'YOUR_API_KEY';
    chat.messages.value[0]!.error = '执行失败';
    chat.error.value = '执行失败';
    chat.messages.value[0]!.diagnostic = { kind: 'session', message: '执行失败', errorType: 'model_rate_limit', requestId: 'request-1' };
    chat.sending.value = false;
    await nextTick();
    expect(host.querySelector('.turn-activity')).toBeNull();
    expect(host.querySelector('.thinking summary')?.textContent).toBe('思考已结束');
    expect(host.querySelector('.tool-chip.failed summary')?.textContent).toContain('失败 / 中断');
    expect(host.querySelector('.tool-summary')?.textContent).toBe('数据源拒绝请求');
    expect(host.querySelector('.message-error[role="alert"]')?.textContent).toBe('执行失败');
    expect(host.querySelector('.error-banner')).toBeNull();
    expect(host.querySelector('.error-details')?.textContent).toContain('request-1');
    expect(host.querySelector('.error-details')?.textContent).toContain('model_rate_limit');
    expect(host.querySelector('[aria-label="复制回复"]')).not.toBeNull();
  });

  it('shows the retry countdown and lets the user cancel from the message tail', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ items: [] })));
    const chat = useKhaChat();
    chat.apiKey.value = 'YOUR_API_KEY';
    chat.messages.value = [{ id: 'answer', role: 'assistant', text: '', thinking: '', toolCalls: [], artifacts: [] }];
    chat.sending.value = true;
    chat.retryWait.value = { kind: 'rate-limit', attempt: 1, retryAt: Date.now() + 15000 };
    app = createApp(YunyanChatView);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(host.querySelector('.retry-status')?.textContent).toContain('15 秒后自动重试');
    expect(host.querySelector('.turn-activity')).toBeNull();
    host.querySelector<HTMLButtonElement>('.retry-status button')!.click();
    await nextTick();
    expect(chat.sending.value).toBe(false);
    expect(host.querySelector('.retry-status')).toBeNull();
    expect(host.querySelector('.message-error')?.textContent).toBe('已取消自动等待。');
    expect(host.querySelector('.error-banner')).toBeNull();
  });

  it('starts with the assistant, lets a chosen expert be cleared, and labels who answers', async () => {
    useWorkMode().setAppMode('chat');
    const chat = useKhaChat();
    chat.agents.value = KHA_FEATURED_FINANCE_AGENTS.map((agent) => ({ ...agent }));
    app = createApp(YunyanChatView);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    const input = host.querySelector<HTMLTextAreaElement>('.composer textarea')!;
    expect(input.placeholder).toBe('有什么可以帮你？');
    expect(host.querySelector('.expert-tag')).toBeNull();
    const expert = KHA_FEATURED_FINANCE_AGENTS[0]!;
    host.querySelector<HTMLButtonElement>('.expert-chip')!.click();
    await nextTick();
    expect(host.querySelector('.expert-tag')?.textContent).toContain(expert.name);
    expect(input.placeholder).toBe(`向${expert.name}描述你的任务…`);
    host.querySelector<HTMLButtonElement>('.expert-chip')!.click();
    await nextTick();
    expect(chat.selectedAgentId.value).toBe('');
    host.querySelectorAll<HTMLButtonElement>('.expert-chip')[1]!.click();
    await nextTick();
    host.querySelector<HTMLButtonElement>('.expert-tag-clear')!.click();
    await nextTick();
    expect(chat.selectedAgentId.value).toBe('');
    expect(host.querySelector('.expert-tag')).toBeNull();
    chat.sessionId.value = 'session-1';
    chat.sessionAgentId.value = 'agent-yunyan';
    chat.assistantAgentId.value = 'agent-yunyan';
    chat.messages.value = [{ id: 'user-1', role: 'user', text: '做 PPT', thinking: '', toolCalls: [], artifacts: [] }];
    await nextTick();
    expect(host.querySelector('.conversation-responder')?.textContent).toBe('云研助手');
    expect(host.querySelector('.composer .expert-tag')).toBeNull();
  });

  it('shows a handoff card that asks before moving to an expert and reports the outcome', async () => {
    useWorkMode().setAppMode('chat');
    const chat = useKhaChat();
    const respond = vi.spyOn(chat, 'respondHandoff').mockResolvedValue();
    chat.sessionId.value = 'session-1';
    chat.messages.value = [
      { id: 'user-1', role: 'user', text: '做 PPT', thinking: '', toolCalls: [], artifacts: [] },
      { id: 'reply-1', role: 'assistant', text: '', thinking: '', toolCalls: [{ name: 'handoff_to_agent', status: 'running' }], artifacts: [], handoff: { toolUseId: 'sevt-1', agentId: 'ppt', agentName: 'PPT助手', brief: '做 10 页季度复盘', reason: 'PPT助手更擅长排版', status: 'pending' } },
    ];
    app = createApp(YunyanChatView);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    const card = host.querySelector<HTMLElement>('.handoff-card')!;
    expect(card.textContent).toContain('建议交给「PPT助手」继续');
    expect(card.textContent).toContain('PPT助手更擅长排版');
    expect(card.querySelector('.handoff-brief div')?.textContent).toBe('做 10 页季度复盘');
    expect(host.querySelector('.tool-name')?.textContent).toBe('建议转交专家');
    const [accept, stay] = [...card.querySelectorAll<HTMLButtonElement>('.handoff-actions button')];
    expect(accept?.textContent).toContain('交给PPT助手');
    accept!.click();
    expect(respond).toHaveBeenLastCalledWith(chat.messages.value[1], true);
    stay!.click();
    expect(respond).toHaveBeenLastCalledWith(chat.messages.value[1], false);
    chat.messages.value[1]!.handoff!.status = 'accepted';
    await nextTick();
    expect(card.querySelector('.handoff-actions')).toBeNull();
    expect(card.querySelector('.handoff-status')?.textContent).toBe('已转交，在新对话中继续');
  });

  it('marks a conversation handed off by the assistant and links back to it', async () => {
    useWorkMode().setAppMode('chat');
    const chat = useKhaChat();
    const select = vi.spyOn(chat, 'selectSession').mockResolvedValue();
    chat.agents.value = [{ id: 'ppt', name: 'PPT助手' }];
    chat.selectedAgentId.value = 'ppt';
    chat.sessionId.value = 'session-2';
    chat.sessionAgentId.value = 'ppt';
    chat.handoffFrom.value = { sessionId: 'session-1', title: '做 PPT' };
    chat.messages.value = [{ id: 'user-1', role: 'user', text: '做 10 页季度复盘', thinking: '', toolCalls: [], artifacts: [] }];
    app = createApp(YunyanChatView);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(host.querySelector('.conversation-responder')?.textContent).toContain('PPT助手');
    expect(host.querySelector('.conversation-responder')?.textContent).toContain('由云研助手转交');
    host.querySelector<HTMLButtonElement>('.handoff-back')!.click();
    expect(select).toHaveBeenCalledWith('session-1');
  });

  it('selects each official finance expert and keeps Chat mode when opening plugins', async () => {
    useWorkMode().setAppMode('chat');
    useKhaChat().agents.value = KHA_FEATURED_FINANCE_AGENTS.map((agent) => ({ ...agent }));
    app = createApp(YunyanChatView, { expertPluginLabels: ['Wind', 'iFinD', '天眼查'] });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    const input = host.querySelector<HTMLTextAreaElement>('.composer textarea')!;
    input.value = '请分析行业前景';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const chips = host.querySelectorAll<HTMLButtonElement>('.expert-chip');
    expect([...chips].map((chip) => chip.textContent?.trim())).toEqual(['深度研究', '投研建模', '投资分析', '晨报监控', '组合复盘', 'PPT']);
    for (const [index, agent] of KHA_FEATURED_FINANCE_AGENTS.entries()) {
      chips[index]!.click();
      await nextTick();
      expect(useKhaChat().selectedAgentId.value).toBe(agent.id);
      expect(input.value).toBe('请分析行业前景');
      expect(chips[index]!.getAttribute('aria-pressed')).toBe('true');
      expect([...chips].filter((chip) => chip.getAttribute('aria-pressed') === 'true')).toHaveLength(1);
    }
    expect(host.querySelector('.plugin-entry')?.textContent).toBe('专家内置 3 个插件');
    expect(host.querySelector('.plugin-entry')?.getAttribute('title')).toBe('当前专家内置：Wind / iFinD / 天眼查');
    host.querySelector<HTMLButtonElement>('.plugin-entry')!.click();
    expect(useWorkMode().navTab.value).toBe('plugins');
    expect(useWorkMode().appMode.value).toBe('chat');
  });

  it('refreshes mounted experts after configuration and clears old load errors after another entry succeeds', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ items: [{ id: 'expert', name: '云端专家' }] }));
    vi.stubGlobal('fetch', fetchImpl);
    const chat = useKhaChat();
    app = createApp(ExpertsHubView);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    await nextTick();
    expect(host.textContent).toContain('配置云端连接后查看专家');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' })).toBe(true);
    await vi.waitFor(() => expect(host.querySelectorAll('.expert-card')).toHaveLength(1));
    expect(host.textContent).not.toContain('配置云端连接后查看专家');
    fetchImpl.mockRejectedValue(new Error('offline'));
    host.querySelector<HTMLButtonElement>('.hub-heading button')!.click();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('offline'));
    fetchImpl.mockImplementation(async () => Response.json({ items: [{ id: 'expert', name: '云端专家' }] }));
    await chat.refreshAgents();
    await nextTick();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelectorAll('.expert-card')).toHaveLength(1);
    chat.error.value = '会话发送失败';
    await nextTick();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    chat.resetConfigToDefault();
    await nextTick();
    expect(host.textContent).toContain('配置云端连接后查看专家');
    expect(host.querySelectorAll('.expert-card')).toHaveLength(0);
  });

  it.each(['plugins', 'skills'] as const)('keeps %s configuration, authentication and loading states in sync through the App route', async (kind) => {
    const label = kind === 'plugins' ? '插件' : '技能';
    const resource = kind === 'plugins' ? 'Plugins' : 'Skills';
    let failure = '';
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (failure === 'offline') throw new Error('offline');
      if (failure === 'unauthorized') return new Response('unauthorized', { status: 401 });
      if (failure === 'other' && path.endsWith('/environments')) return new Response('unavailable', { status: 503 });
      return Response.json({ items: [{ id: 'resource', name: '云端资源', categories: ['finance', 'business_finance'] }] });
    });
    vi.stubGlobal('fetch', fetchImpl);
    const chat = useKhaChat();
    const catalog = useKhaCatalog();
    const mode = useWorkMode();
    mode.setAppMode('chat');
    mode.setNavTab(kind);
    const templates = appSource.match(/<(?:PluginsHubView|SkillsHubView)\b[\s\S]*?\/>/g)!;
    app = createApp({
      components: { PluginsHubView, SkillsHubView },
      setup: () => ({ ...mode, catalog, khaChat: chat, showSettings: ref(false) }),
      render: compile(templates.join('\n')),
    });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    await catalog.loadCatalog();
    await nextTick();
    expect(host.querySelector('.hub-state')?.textContent).toContain('配置云端连接');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(chat.saveConfig({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' })).toBe(true);
    const card = kind === 'plugins' ? '.plugin-card' : '.skill-card';
    await vi.waitFor(() => expect(host.querySelectorAll(card)).toHaveLength(1));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector('.hub-state')).toBeNull();
    failure = 'other';
    await catalog.loadCatalog(true);
    await nextTick();
    expect(catalog.error.value).toContain('Environments');
    expect(host.querySelectorAll(card)).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    failure = 'offline';
    await catalog.loadCatalog(true);
    await nextTick();
    expect(host.querySelector('.hub-state')?.textContent).toContain(`${label}列表加载失败`);
    expect(host.querySelector('.hub-state')?.textContent).not.toContain('配置云端连接');
    expect(host.querySelector<HTMLButtonElement>('.heading-actions button')?.disabled).toBe(false);
    failure = 'unauthorized';
    await catalog.loadCatalog(true);
    await nextTick();
    expect(host.querySelector('.hub-state')?.textContent).toContain('云端服务认证失败');
    failure = '';
    host.querySelector<HTMLButtonElement>('.heading-actions button')!.click();
    await vi.waitFor(() => expect(host.querySelectorAll(card)).toHaveLength(1));
    expect(catalog.resourceErrors.value[resource]).toBe('');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector('.hub-state')).toBeNull();
  });

  it('shows every cloud expert, resolves details and starts a fresh conversation with the draft preserved', async () => {
    const chat = useKhaChat();
    chat.apiKey.value = 'YOUR_API_KEY';
    chat.agents.value = [
      { id: 'parent', name: '研究专家', description: '完整云端介绍', model: 'research-model', version: 'v2', system: '先核实资料，再交付报告。', tools: [{ type: 'custom', name: 'research_tool', description: '查找研究资料', input_schema: { type: 'object' } }],
        plugins: [{ plugin_id: 'plugin-1' }], skills: [{ skill_id: 'skill-1' }],
        multiagent: { agents: [{ id: 'child' }] } },
      { id: 'child', name: '研究子专家', description: '财报分析' },
      { id: 'custom', name: '新专家', description: '云端新增能力' },
    ];
    useKhaCatalog().plugins.value = [{ id: 'plugin-1', name: '数据插件' }];
    useKhaCatalog().skills.value = [{ id: 'skill-1', name: '分析技能' }];
    chat.selectedAgentId.value = 'custom';
    chat.sessionId.value = 'old-session';
    chat.draft.value = '尚未发送的问题';
    const launch = vi.fn();
    app = createApp(ExpertsHubView, { onStartConversation: launch });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(host.querySelectorAll('.expert-card')).toHaveLength(3);
    expect(host.querySelector('.child-badge')?.textContent).toBe('子专家');
    host.querySelector<HTMLButtonElement>('[aria-label="查看详情：研究专家"]')!.click();
    await nextTick();
    const detail = document.querySelector('.expert-detail')!;
    expect(detail.textContent).toContain('数据插件');
    expect(detail.textContent).toContain('分析技能');
    expect(detail.textContent).toContain('研究子专家');
    expect(detail.textContent).toContain('research-model');
    await vi.waitFor(() => expect(detail.textContent).toContain('先核实资料，再交付报告。'));
    expect(detail.textContent).toContain('查找研究资料');
    expect(detail.textContent).toContain('research_tool');
    expect(detail.textContent).toContain('v2');
    detail.querySelector<HTMLButtonElement>(':scope > button')!.click();
    await nextTick();
    expect(launch).toHaveBeenCalledWith('parent');
    expect(chat.selectedAgentId.value).toBe('parent');
    expect(chat.sessionId.value).toBeNull();
    expect(chat.draft.value).toBe('尚未发送的问题');
    const search = host.querySelector<HTMLInputElement>('[aria-label="搜索专家"]')!;
    search.value = '新增能力';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(host.querySelectorAll('.expert-card')).toHaveLength(1);
    expect(host.querySelector('.expert-card h2')?.textContent).toBe('新专家');
    chat.sending.value = true;
    await nextTick();
    const start = host.querySelector<HTMLButtonElement>('[aria-label="开始对话：新专家"]')!;
    expect(start.disabled).toBe(true);
    start.click();
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it.each(['plugins', 'skills'] as const)('opens an expert binding in the exact %s detail and keeps card details available', async (kind) => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => kind === 'plugins'
      ? Response.json({ id: 'target', name: '重名资源', version: '2.1.0', skills: [{ name: '插件内含研究技能', description: '从资料检索到报告交付' }], mcp_servers: [{ mcp_key: 'data', name: '研究数据服务', description: '查询实时数据', needs_oauth: true }] })
      : new Response('# 技能工作流\n\n核查来源，输出完整报告。', { headers: { 'Content-Type': 'text/markdown' } }));
    vi.stubGlobal('fetch', fetchImpl);
    const label = kind === 'plugins' ? '插件' : '技能';
    const chat = useKhaChat();
    chat.apiKey.value = 'YOUR_API_KEY';
    chat.agents.value = [{ id: 'expert', name: '测试专家', plugins: [{ plugin_id: 'target' }, { plugin_id: 'missing' }], skills: [{ skill_id: 'target', version: '1.0.0' }, { skill_id: 'missing' }] }];
    const catalog = useKhaCatalog();
    const items = [
      { id: 'same-name', name: '重名资源', description: '不应打开的资源', categories: [] },
      { id: 'target', name: '重名资源', description: '完整介绍\n第二段能力说明', categories: [], version: '2.1.0', latest_version: '3.0.0', keywords: ['分析'] },
    ];
    catalog.plugins.value = items;
    catalog.skills.value = items;
    const mode = useWorkMode();
    mode.setNavTab('experts');
    const useResource = vi.fn();
    app = createApp({ render: () => mode.navTab.value === 'experts'
      ? h(ExpertsHubView)
      : mode.navTab.value === 'plugins'
        ? h(PluginsHubView, { plugins: catalog.plugins.value, connected: true, configured: true, onUsePluginPrompt: useResource })
        : mode.navTab.value === 'skills'
          ? h(SkillsHubView, { skills: catalog.skills.value, connected: true, configured: true, onUseSkillPrompt: useResource })
          : null,
    });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    host.querySelector<HTMLButtonElement>('[aria-label="查看详情：测试专家"]')!.click();
    await nextTick();
    expect(document.querySelectorAll('.unavailable-binding')).toHaveLength(2);
    document.querySelector<HTMLButtonElement>(`[aria-label="查看${label}：重名资源"]`)!.click();
    await nextTick();
    expect(mode.navTab.value).toBe(kind);
    expect(mode.appMode.value).toBe('chat');
    const detail = document.querySelector('.catalog-resource-detail')!;
    expect(detail.textContent).toContain('完整介绍');
    expect(detail.textContent).toContain('第二段能力说明');
    expect(detail.textContent).toContain('target');
    expect(detail.textContent).not.toContain('不应打开的资源');
    expect(detail.textContent).toContain(kind === 'plugins' ? '2.1.0' : '3.0.0');
    await vi.waitFor(() => expect(detail.textContent).toContain(kind === 'plugins' ? '插件内含研究技能' : '核查来源，输出完整报告。'));
    expect(detail.textContent).toContain(kind === 'plugins' ? '研究数据服务' : '1.0.0');
    expect(detail.textContent).toContain(kind === 'plugins' ? 'OAuth' : '技能工作流');
    expect(fetchImpl.mock.calls[0]?.[0]).toContain(kind === 'plugins' ? '/plugins/target' : '/versions/1.0.0/content?format=markdown');
    expect(useResource).not.toHaveBeenCalled();
    detail.querySelector<HTMLButtonElement>('footer button:not([role="switch"])')!.click();
    expect(useResource).toHaveBeenCalledOnce();
    mode.setNavTab('chat');
    await nextTick();
    mode.setNavTab(kind);
    await nextTick();
    expect(mode.catalogResource.value).toBeUndefined();
    expect(document.querySelector('.catalog-resource-detail')).toBeNull();
    const all = [...host.querySelectorAll<HTMLButtonElement>('.category-tabs button')].find((button) => button.textContent === `全部${label}`)!;
    all.click();
    await nextTick();
    host.querySelectorAll<HTMLButtonElement>(`[aria-label="查看${label}详情：重名资源"]`)[1]!.click();
    await nextTick();
    expect(document.querySelector('.catalog-resource-detail')?.textContent).toContain('第二段能力说明');
    await vi.waitFor(() => expect(fetchImpl.mock.calls.at(-1)?.[0]).toContain(kind === 'plugins' ? '/plugins/target' : '/versions/3.0.0/content?format=markdown'));
  });

  it('keeps resource content isolated when switching, closing and changing credentials', async () => {
    useKhaChat().apiKey.value = 'YOUR_API_KEY';
    let resolveOld!: (response: Response) => void;
    const fetchImpl = vi.fn<typeof fetch>().mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveOld = resolve; }))
      .mockResolvedValueOnce(new Response('# 当前技能正文', { headers: { 'Content-Type': 'text/markdown' } }))
      .mockResolvedValueOnce(new Response('permission denied', { status: 403 }));
    vi.stubGlobal('fetch', fetchImpl);
    const selected = ref({ id: 'old', name: '旧技能', latest_version: '1' });
    const opened = ref(true);
    app = createApp({ render: () => h(CatalogResourceDetails, { open: opened.value, 'onUpdate:open': (value) => { opened.value = value; }, kind: 'skills', resource: selected.value, resourceId: selected.value.id, loading: false, error: '', categoryLabels: [] }) });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    selected.value = { id: 'new', name: '新技能', latest_version: '2' };
    await vi.waitFor(() => expect(document.querySelector('.skill-content')?.textContent).toContain('当前技能正文'));
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    resolveOld(new Response('# 旧技能正文', { headers: { 'Content-Type': 'text/markdown' } }));
    await nextTick();
    expect(document.querySelector('.catalog-resource-detail')?.textContent).not.toContain('旧技能正文');
    vi.stubEnv('VITE_KHA_API_KEY', 'UPDATED_API_KEY');
    useKhaChat().configRevision.value++;
    await vi.waitFor(() => expect(document.querySelector('.catalog-resource-detail [role="alert"]')?.textContent).toContain('KHA 403'));
    expect(document.querySelector('.skill-content')).toBeNull();
    opened.value = false;
    await nextTick();
    expect(document.querySelector('.catalog-resource-detail')).toBeNull();
    expect(fetchImpl.mock.calls.at(-1)?.[1]?.signal?.aborted).toBe(true);
  });

  it('only shows home shortcuts returned by the cloud and opens the full expert directory', async () => {
    const expert = KHA_FEATURED_FINANCE_AGENTS[0]!;
    useKhaChat().agents.value = [{ id: expert.id, name: '云端更新的名称' }];
    app = createApp(YunyanChatView);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(host.querySelectorAll('.expert-chip')).toHaveLength(1);
    expect(host.querySelector('.expert-chip')?.getAttribute('title')).toBe('云端更新的名称');
    host.querySelector<HTMLButtonElement>('.expert-more')!.click();
    expect(useWorkMode().navTab.value).toBe('experts');
    expect(useWorkMode().appMode.value).toBe('chat');
    useKhaChat().agents.value = [];
    await nextTick();
    expect(host.querySelectorAll('.expert-chip')).toHaveLength(0);
  });

  it('switches all destinations through the Work/Chat capsule and compact Work navigation', async () => {
    app = createApp(Sidebar);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(YUNYAN_NAV_TABS.map((tab) => tab.id)).toEqual(['work', 'chat', 'dashboard', 'experts', 'plugins', 'skills', 'tasks']);
    expect(YUNYAN_WORK_SIDEBAR_TABS.map((tab) => tab.id)).toEqual(['dashboard', 'plugins', 'tasks']);
    expect(host.querySelector('.btn-new-chat span')?.textContent).toBe('新建任务');
    expect(host.textContent).not.toContain('技能库');
    const modeButtons = host.querySelectorAll<HTMLButtonElement>('.yunyan-mode button');
    expect([...modeButtons].map((button) => button.textContent)).toEqual(['Work', 'Chat']);
    expect(modeButtons[0]!.getAttribute('aria-pressed')).toBe('true');
    const navButtons = host.querySelectorAll<HTMLButtonElement>('.yunyan-nav button');
    expect([...navButtons].map((button) => button.textContent?.trim())).toEqual(['看板', '插件', '任务中心']);
    for (const [index, tab] of ['dashboard', 'plugins', 'tasks'].entries()) {
      navButtons[index]!.click();
      await nextTick();
      expect(useWorkMode().navTab.value).toBe(tab);
      expect(navButtons[index]!.getAttribute('aria-current')).toBe('page');
      expect(modeButtons[0]!.getAttribute('aria-pressed')).toBe('true');
      navButtons[index]!.click();
      await nextTick();
      expect(useWorkMode().navTab.value).toBe('work');
      expect(navButtons[index]!.hasAttribute('aria-current')).toBe(false);
    }
    modeButtons[1]!.click();
    await nextTick();
    expect(useWorkMode().navTab.value).toBe('chat');
    expect(modeButtons[1]!.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('.btn-new-cloud-chat span')?.textContent).toBe('新建会话');
    expect([...host.querySelectorAll('.yunyan-nav button')].map((button) => button.textContent?.trim())).toEqual(['专家', '插件', '技能', '任务中心']);
    expect(host.querySelector('.test-session')).toBeNull();
    expect(host.querySelector('.test-workspace')).toBeNull();
    expect(host.querySelector('.search')).toBeNull();
    expect(host.querySelector('.cloud-sessions')).not.toBeNull();
    modeButtons[0]!.click();
    await nextTick();
    expect(useWorkMode().navTab.value).toBe('work');
    expect([...host.querySelectorAll('.yunyan-nav button')].map((button) => button.textContent?.trim())).toEqual(['看板', '插件', '任务中心']);
    expect(host.querySelector('[data-testid="device-switcher"]')).toBeNull();
    expect(host.querySelector('.engineering-toggle')).toBeNull();
    useWorkMode().setEngineeringMode(true);
    await nextTick();
    expect(useWorkMode().engineeringMode.value).toBe(true);
    expect(host.querySelector('[data-testid="device-switcher"]')).not.toBeNull();
  });

  it.each(['plugins', 'dashboard', 'tasks'] as const)(
    'returns from %s to Work when opening or creating a session', async (tab) => {
      const select = vi.fn();
      const create = vi.fn();
      const createInWorkspace = vi.fn();
      app = createApp(Sidebar, { onSelect: select, onCreate: create, onCreateInWorkspace: createInWorkspace });
      app.use(createKimiI18n({ locale: 'zh' }));
      app.mount(host);
      for (const selector of ['.test-session', '.btn-new-chat', '.test-workspace']) {
        useWorkMode().setNavTab(tab);
        await nextTick();
        host.querySelector<HTMLButtonElement>(selector)!.click();
        expect(useWorkMode().navTab.value).toBe('work');
      }
      expect(select).toHaveBeenCalledWith({ sessionId: 'session-1', source: 'sidebar' });
      expect(create).toHaveBeenCalledOnce();
      expect(createInWorkspace).toHaveBeenCalledWith('workspace-1');
    },
  );

  it.each(['chat', 'experts', 'plugins', 'skills', 'tasks'] as const)('keeps Chat active when starting a new conversation from %s', async (tab) => {
    const create = vi.fn();
    useWorkMode().setAppMode('chat');
    app = createApp(Sidebar, { onCreate: create });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    useWorkMode().setNavTab(tab);
    useKhaChat().draft.value = '尚未发送的研究问题';
    await nextTick();
    expect(host.querySelector('.cloud-sessions')).not.toBeNull();
    host.querySelector<HTMLButtonElement>('.btn-new-cloud-chat')!.click();
    await vi.waitFor(() => expect(useConfirmDialog().current.value?.title).toBe('放弃未发送的内容？'));
    useConfirmDialog().settle(true);
    await vi.waitFor(() => expect(useKhaChat().draft.value).toBe(''));
    expect(useWorkMode().navTab.value).toBe('chat');
    expect(useWorkMode().appMode.value).toBe('chat');
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ['专家', 'experts'], ['插件', 'plugins'], ['技能', 'skills'], ['任务中心', 'tasks'],
  ] as const)('keeps the cloud sidebar and Chat pill active when toggling %s', async (label, destination) => {
    useWorkMode().setAppMode('chat');
    app = createApp(Sidebar);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    const button = [...host.querySelectorAll<HTMLButtonElement>('.yunyan-nav button')]
      .find((item) => item.textContent?.trim() === label)!;
    for (const tab of [destination, 'chat']) {
      button.click();
      await nextTick();
      expect(useWorkMode().navTab.value).toBe(tab);
      expect(useWorkMode().appMode.value).toBe('chat');
      expect(button.getAttribute('aria-current')).toBe(tab === destination ? 'page' : null);
      expect(host.querySelectorAll('.yunyan-mode button')[1]!.getAttribute('aria-pressed')).toBe('true');
      expect(host.querySelectorAll('.yunyan-mode button')[0]!.getAttribute('aria-pressed')).toBe('false');
      expect(host.querySelector('.cloud-sessions')).not.toBeNull();
      expect(host.querySelector('.test-session')).toBeNull();
      expect(host.querySelector('.test-workspace')).toBeNull();
      expect(host.querySelector('.search')).toBeNull();
    }
  });

  it('warns on the Chat home when the account balance is used up and clears after a recheck', async () => {
    vi.stubEnv('VITE_KHA_API_KEY', 'YOUR_API_KEY');
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    vi.stubEnv('VITE_KHA_BASE_URL', 'https://api.moonshot.cn');
    let available = 0;
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input) => {
      const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).pathname;
      if (path.endsWith('/users/me/balance')) return Response.json({ code: 0, data: { available_balance: available, voucher_balance: 0, cash_balance: available } });
      return Response.json({ items: path.endsWith('/agents') ? KHA_FEATURED_FINANCE_AGENTS : [] });
    }));
    useWorkMode().setAppMode('chat');
    app = createApp(YunyanChatView);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    await vi.waitFor(() => expect(host.querySelector('.balance-banner span')?.textContent).toBe('账户可用余额为 ¥0.00，无法发起对话，请充值后再试。'));
    available = 20;
    [...host.querySelectorAll<HTMLButtonElement>('.balance-banner button')].find((button) => button.textContent?.trim() === '重新检查')!.click();
    await vi.waitFor(() => expect(host.querySelector('.balance-banner')).toBeNull());
  });

  it('deletes a cloud conversation from its menu only after confirmation and polls only while one is running', async () => {
    vi.stubEnv('VITE_KHA_API_KEY', 'YOUR_API_KEY');
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    let status = 'running';
    const pathOf = (input: Parameters<typeof fetch>[0]) => new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).pathname;
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const path = pathOf(input);
      if (init?.method === 'POST' || init?.method === 'DELETE') return new Response(null, { status: 204 });
      return Response.json({ items: path.endsWith('/sessions') ? [
        { id: 'old-session', title: '旧研究', agent_id: 'research', status: 'idle', updated_at: '2026-12-01T00:00:00Z' },
        { id: 'live-session', title: '进行中研究', agent_id: 'research', status, updated_at: '2026-12-02T00:00:00Z' },
      ] : [] });
    });
    vi.stubGlobal('fetch', fetchImpl);
    useWorkMode().setAppMode('chat');
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      app = createApp(Sidebar);
      app.use(createKimiI18n({ locale: 'zh' }));
      app.mount(host);
      await vi.waitFor(() => expect(host.querySelectorAll('.cloud-session')).toHaveLength(2));
      const listCalls = () => fetchImpl.mock.calls.filter(([input, init]) => (init?.method ?? 'GET') === 'GET' && pathOf(input).endsWith('/v1/sessions')).length;
      const before = listCalls();
      status = 'idle';
      await vi.advanceTimersByTimeAsync(15_000);
      await vi.waitFor(() => expect(host.querySelector('[aria-label="运行中"]')).toBeNull());
      expect(listCalls()).toBe(before + 1);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(listCalls()).toBe(before + 1);
    } finally {
      vi.useRealTimers();
    }

    host.querySelector<HTMLButtonElement>('[aria-label="旧研究更多操作"]')!.click();
    await nextTick();
    expect(document.querySelector('[role="menu"][aria-label="对话操作"]')!.classList.contains('ui-menu-floating')).toBe(true);
    [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] button')].find((button) => button.textContent?.trim() === '删除')!.click();
    await vi.waitFor(() => expect(useConfirmDialog().current.value?.title).toBe('删除对话「旧研究」？'));
    expect(useConfirmDialog().current.value?.message).toContain('删除后无法恢复');
    expect(fetchImpl.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
    useConfirmDialog().settle(true);
    await vi.waitFor(() => expect(host.querySelectorAll('.cloud-session')).toHaveLength(1));
    expect(fetchImpl.mock.calls.filter(([, init]) => init?.method === 'POST' || init?.method === 'DELETE').map(([input, init]) => `${init?.method} ${pathOf(input)}`))
      .toEqual(['POST /v1/sessions/old-session/archive', 'DELETE /v1/sessions/old-session']);
  });

  it('lists and selects only cloud sessions in Chat, and never emits local create on a new conversation', async () => {
    vi.stubEnv('VITE_KHA_API_KEY', 'YOUR_API_KEY');
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    let resolveHistory!: (response: Response) => void;
    const history = new Promise<Response>((resolve) => { resolveHistory = resolve; });
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).pathname;
      if (path.endsWith('/events')) return history;
      return Response.json({ items: path.endsWith('/sessions') ? [{
        id: 'cloud-session', title: '云端研究', agent_id: KHA_FEATURED_FINANCE_AGENTS[1].id,
        status: 'completed', updated_at: '2026-12-01T00:00:00Z',
      }] : path.endsWith('/agents') ? KHA_FEATURED_FINANCE_AGENTS : [] });
    });
    vi.stubGlobal('fetch', fetchImpl);
    const create = vi.fn();
    const select = vi.fn();
    useWorkMode().setAppMode('chat');
    app = createApp({ render: () => h('div', [h(Sidebar, { onCreate: create, onSelect: select }), h(YunyanChatView)]) });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    await vi.waitFor(() => expect(host.querySelector('.cloud-session')?.textContent).toBe('云端研究'));
    expect(host.querySelector('.test-session')).toBeNull();
    expect(host.querySelector('.test-workspace')).toBeNull();
    host.querySelector<HTMLButtonElement>('.ch-search')!.click();
    await nextTick();
    const search = host.querySelector<HTMLInputElement>('[aria-label="搜索云端对话"]')!;
    expect(document.activeElement).toBe(search);
    search.value = '不存在的标题';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(host.querySelector('.cloud-session')).toBeNull();
    expect(host.querySelector('.cloud-sessions-empty')?.textContent).toBe('没有匹配的对话');
    search.value = ' 云端 ';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(host.querySelector('.cloud-session')?.textContent).toBe('云端研究');
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();
    expect(host.querySelector('.cloud-search')).toBeNull();
    expect(useWorkMode().appMode.value).toBe('chat');
    host.querySelector<HTMLButtonElement>('.cloud-session')!.click();
    await vi.waitFor(() => expect(useKhaChat().sessionId.value).toBe('cloud-session'));
    await nextTick();
    expect(host.querySelector('.chat-toolbar')?.textContent).toContain('云端研究');
    expect(host.querySelector('.history-notice')?.textContent).toBe('正在加载云端会话历史…');
    useKhaChat().draft.value = '继续研究';
    await nextTick();
    expect(host.querySelector<HTMLButtonElement>('.send-button')?.disabled).toBe(true);
    expect(host.querySelector<HTMLTextAreaElement>('.composer textarea')?.placeholder).toBe('正在加载会话历史…');
    expect(host.querySelector('.composer .expert-tag')).toBeNull();
    resolveHistory(Response.json({ items: [
      { id: 'sevt-user', type: 'user.message', data: { content: [{ type: 'text', text: '历史研究问题' }] } },
      { id: 'sevt-thinking', type: 'agent.thinking', data: { thinking: '核对历史来源' } },
      { id: 'sevt-tool', type: 'agent.tool_use', data: { tool_use: { id: 'history-tool', name: 'search', input: {} } } },
      { id: 'sevt-result', type: 'agent.tool_result', data: { tool_result: { tool_use_id: 'history-tool', content: [{ type: 'text', text: '历史来源摘要' }], is_error: false } } },
      { id: 'sevt-answer', type: 'agent.message', data: { content: [{ type: 'text', text: '历史研究结论' }] } },
    ], stream_cursor: '1679' }));
    await vi.waitFor(() => expect(host.querySelector('.message.assistant')?.textContent).toContain('历史研究结论'));
    expect(host.querySelector('.message.user')?.textContent).toContain('历史研究问题');
    expect(host.querySelector('.thinking summary')?.textContent).toBe('思考已完成');
    expect(host.querySelector<HTMLDetailsElement>('.tool-details')?.open).toBe(false);
    expect(host.querySelector('.tool-summary')?.textContent).toBe('历史来源摘要');
    expect(host.querySelector('.tool-status')?.textContent).toBe('已完成');
    expect(host.querySelector('.history-notice')).toBeNull();
    expect(host.querySelector<HTMLButtonElement>('.send-button')?.disabled).toBe(false);
    host.querySelector<HTMLButtonElement>('.btn-new-cloud-chat')!.click();
    await vi.waitFor(() => expect(useConfirmDialog().current.value?.title).toBe('放弃未发送的内容？'));
    useConfirmDialog().settle(true);
    await vi.waitFor(() => expect(useKhaChat().sessionId.value).toBeNull());
    await nextTick();
    expect(useWorkMode().navTab.value).toBe('chat');
    expect(useWorkMode().appMode.value).toBe('chat');
    expect(host.querySelector('.chat-home')).not.toBeNull();
    expect(host.querySelector('.cloud-session')?.textContent).toBe('云端研究');
    expect(create).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    useWorkMode().setAppMode('work');
    await nextTick();
    expect(host.querySelector('.test-session')).not.toBeNull();
    expect(host.querySelector('.cloud-sessions')).toBeNull();
    host.querySelector<HTMLButtonElement>('.btn-new-chat')!.click();
    expect(create).toHaveBeenCalledOnce();
    expect(useWorkMode().appMode.value).toBe('work');
  });

  it.each(['work', 'chat'] as const)('renders only %s plugins through the App route', async (appMode) => {
    const mode = useWorkMode();
    mode.setAppMode(appMode);
    mode.setNavTab('plugins');
    const templates = appSource.match(/<(?:WorkPluginsView|PluginsHubView)\b[\s\S]*?\/>/g);
    expect(templates).toHaveLength(2);
    const handoff = vi.fn();
    app = createApp({
      components: { WorkPluginsView, PluginsHubView },
      setup: () => ({
        ...mode, catalog: useKhaCatalog(), khaChat: useKhaChat(), showSettings: ref(false),
        handleHandoffToWork: handoff, handleCreateAutomationPrompt: handoff,
        handleOpenDashboardSource: vi.fn(),
        handleSwitchToCloudPlugins: () => {
          mode.setAppMode('chat');
          mode.setNavTab('plugins');
        },
      }),
      render: compile(templates!.join('\n')),
    });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(host.querySelectorAll('.work-plugins')).toHaveLength(appMode === 'work' ? 1 : 0);
    expect(host.querySelectorAll('.plugins-hub')).toHaveLength(appMode === 'chat' ? 1 : 0);
    expect(host.querySelectorAll('[data-testid="native-plugins-panel"]')).toHaveLength(appMode === 'work' ? 1 : 0);
    expect(mocks.probePluginSupport).toHaveBeenCalledTimes(appMode === 'work' ? 1 : 0);
    mode.setAppMode('work');
    mode.setNavTab('plugins');
    await nextTick();
    expect(host.querySelector('.work-plugins')).not.toBeNull();
    expect(host.querySelector('.plugins-hub')).toBeNull();
    expect(host.querySelector('.work-plugins-heading > h1')?.textContent).toBe('插件');
    expect(host.querySelector('.work-plugins-heading > p')?.textContent).toBe('为云研装上你常用的工具，对话中输入 / 即可调用');
    expect(host.querySelector('.work-plugins-bar .current-tab')?.textContent).toBe('插件');
    host.querySelectorAll<HTMLButtonElement>('.catalog-tabs button')[1]!.click();
    await nextTick();
    expect(host.querySelector('.work-skills')).not.toBeNull();
    expect(mode.appMode.value).toBe('work');
    expect(mode.navTab.value).toBe('plugins');
    host.querySelectorAll<HTMLButtonElement>('.catalog-tabs button')[0]!.click();
    await nextTick();
    expect(host.textContent).not.toContain('Work · 本地底座');
    expect(host.textContent).not.toContain('来自 KCD 官方插件市场与自定义/企业受管源');
    expect(host.querySelector('.cloud-plugins-button')).toBeNull();
    host.querySelector<HTMLButtonElement>('[aria-label="关闭插件"]')!.click();
    await nextTick();
    expect(mode.navTab.value).toBe('work');
    expect(mode.appMode.value).toBe('work');
    expect(host.querySelector('.work-plugins')).toBeNull();
    mode.setAppMode('chat');
    mode.setNavTab('plugins');
    await nextTick();
    expect(mode.appMode.value).toBe('chat');
    expect(mode.navTab.value).toBe('plugins');
    expect(host.querySelector('.work-plugins')).toBeNull();
    expect(host.querySelector('[data-testid="native-plugins-panel"]')).toBeNull();
    expect(host.querySelector('.plugins-hub')).not.toBeNull();
    expect(handoff).not.toHaveBeenCalled();
  });

  it('hands skill prompts to Chat, task prompts to Work and shows cloud catalog errors in Chat', async () => {
    useKhaChat().apiKey.value = 'YOUR_API_KEY';
    const catalog = useKhaCatalog();
    catalog.plugins.value = [{ id: 'plugin-1', name: 'wind-allskill', display_name: 'Wind 数据', categories: ['finance'] }];
    catalog.skills.value = [{ id: 'skill-1', name: 'valuation', display_name: '估值分析', categories: ['business_finance'] }];
    const loadCatalog = vi.fn();
    const templates = appSource.match(/<(?:PluginsHubView|SkillsHubView|TaskCenterView)\b[\s\S]*?\/>/g);
    expect(templates).toHaveLength(3);
    const mode = useWorkMode();
    const connected = ref(true);
    const showSettings = ref(false);
    const handoff = vi.fn(async (prompt: string) => {
      mode.setNavTab('work');
      await nextTick();
      pane.value?.applyDraftPrompt(prompt);
    });
    const routes = defineComponent({
      components: { PluginsHubView, SkillsHubView, TaskCenterView },
      setup: () => ({
        ...mode, sessionsStore, showSettings, catalog: { ...catalog, connected, loadCatalog }, handleHandoffToWork: handoff, handleCreateAutomationPrompt: handoff,
        handleOpenDashboardSource: vi.fn(),
        khaChat: useKhaChat(), activeTasks: [], cancellingTaskIds: new Set(), handleCancelTask: vi.fn(), handleInspectTask: vi.fn(),
      }),
      render: compile(templates!.join('\n')),
    });
    app = createApp({
      render: () => h('div', [
        h(ConversationPane, { ref: pane, status: { cwd: '' } as ConversationStatus, supportsReplyFeedback: false, onSubmit: submit }),
        h(routes),
      ]),
    });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.provide(ModelDisplayKey, (alias: string | undefined) => alias);
    app.provide(SubagentEffortKey, () => undefined);
    app.mount(host);
    expect(host.querySelector('.plugins-hub')).toBeNull();
    expect(host.querySelector('.skills-hub')).toBeNull();
    for (const [tab, selector, prompt] of [
      ['skills', '[aria-label="使用此技能：估值分析"]', '请使用「估值分析」技能帮我完成：'],
    ] as const) {
      mode.setNavTab(tab);
      await nextTick();
      expect(host.querySelector(`.${tab}-hub`)).not.toBeNull();
      host.querySelector<HTMLButtonElement>(`.${tab}-hub .heading-actions button`)!.click();
      expect(loadCatalog).toHaveBeenLastCalledWith(true);
      host.querySelector<HTMLButtonElement>(selector)!.click();
      await vi.waitFor(() => expect(mode.navTab.value).toBe('chat'));
      await nextTick();
      expect(handoff).not.toHaveBeenCalled();
      expect(mode.appMode.value).toBe('chat');
      expect(useKhaChat().draft.value).toBe(prompt);
      expect(host.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('');
      expect(submit).not.toHaveBeenCalled();
    }
    mode.setAppMode('work');
    mode.setNavTab('tasks');
    await nextTick();
    host.querySelector<HTMLButtonElement>('.task-center .heading button')!.click();
    await handoff.mock.results.at(-1)!.value;
    await nextTick();
    expect(handoff).toHaveBeenLastCalledWith(expect.stringContaining('对话类'));
    expect(mode.navTab.value).toBe('work');
    expect(mode.appMode.value).toBe('work');
    expect(host.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe(handoff.mock.calls.at(-1)![0]);
    expect(submit).not.toHaveBeenCalled();
    mode.setAppMode('chat');
    mode.setNavTab('plugins');
    await nextTick();
    host.querySelector<HTMLButtonElement>('.plugins-hub .heading-actions button')!.click();
    expect(loadCatalog).toHaveBeenLastCalledWith(true);
    catalog.resourceErrors.value.Plugins = '目录请求失败';
    await nextTick();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('目录请求失败');
    catalog.loading.value = true;
    await nextTick();
    expect(host.querySelector('.plugins-hub')?.getAttribute('aria-busy')).toBe('true');
    catalog.loading.value = false;
    connected.value = false;
    useKhaChat().apiKey.value = '';
    for (const tab of ['plugins', 'skills'] as const) {
      mode.setAppMode('chat');
      mode.setNavTab(tab);
      await nextTick();
      host.querySelector<HTMLButtonElement>(`.${tab}-hub .hub-state button`)!.click();
      expect(showSettings.value).toBe(true);
      expect(mode.navTab.value).toBe(tab);
      expect(mode.appMode.value).toBe('chat');
      showSettings.value = false;
    }
  });

  it('shows plugins as read-only expert capabilities and launches with an expert that bundles them', async () => {
    const catalog = useKhaCatalog();
    const chat = useKhaChat();
    const plugins = [
      { id: 'plugin-wind', name: 'wind-allskill', display_name: 'Wind 数据', categories: ['finance'] },
      { id: 'plugin-free', name: 'free', display_name: '独立插件', categories: ['finance'] },
    ];
    catalog.agents.value = [
      { id: 'research', name: '深度研究', plugins: [{ plugin_id: 'plugin-wind' }] },
      { id: 'portfolio', name: '组合复盘', plugins: [{ plugin_id: 'plugin-wind' }] },
    ];
    chat.selectedAgentId.value = 'other';
    const usePrompt = vi.fn();
    app = createApp(PluginsHubView, { plugins, configured: true, connected: true, onUsePluginPrompt: usePrompt });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    await nextTick();
    expect(host.querySelector('[role="switch"]')).toBeNull();
    expect(host.textContent).not.toContain('已启用');
    const labels = [...host.querySelectorAll('.expert-label')].map((label) => label.textContent);
    expect(labels).toEqual(['2 位专家内置', '暂无专家内置']);
    host.querySelector<HTMLButtonElement>('[aria-label="立即调用 Wind 数据"]')!.click();
    expect(usePrompt).toHaveBeenLastCalledWith('请使用「Wind 数据」插件帮我查询并分析：', 'research');
    chat.selectedAgentId.value = 'portfolio';
    host.querySelector<HTMLButtonElement>('[aria-label="立即调用 Wind 数据"]')!.click();
    expect(usePrompt).toHaveBeenLastCalledWith('请使用「Wind 数据」插件帮我查询并分析：', 'portfolio');
    host.querySelector<HTMLButtonElement>('[aria-label="立即调用 独立插件"]')!.click();
    expect(usePrompt).toHaveBeenLastCalledWith('请使用「独立插件」插件帮我查询并分析：', undefined);
  });

  it.each([
    ['plugins', '插件', '[aria-label="立即调用 Wind 数据"]', 'Wind 数据'],
    ['skills', '技能', '[aria-label="使用此技能：估值分析"]', '请使用「估值分析」技能帮我完成：'],
  ] as const)('hands %s prompts to cloud Chat through the App route without entering Work', async (tab, label, selector, prompt) => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ items: [] })));
    useKhaChat().apiKey.value = 'YOUR_API_KEY';
    const mode = useWorkMode();
    mode.setAppMode('chat');
    const catalog = useKhaCatalog();
    catalog.plugins.value = [{ id: 'plugin-1', name: 'wind-allskill', display_name: 'Wind 数据', categories: ['finance'] }];
    catalog.skills.value = [{ id: 'skill-1', name: 'valuation', display_name: '估值分析', categories: ['business_finance'] }];
    const handoff = vi.fn();
    const templates = appSource.match(/<(?:PluginsHubView|SkillsHubView|TaskCenterView)\b[\s\S]*?\/>/g);
    const chatTemplate = appSource.match(/<KeepAlive>\s*<YunyanChatView\b[\s\S]*?<\/KeepAlive>/)![0];
    expect(templates).toHaveLength(3);
    const routes = defineComponent({
      components: { Sidebar, PluginsHubView, SkillsHubView, TaskCenterView, YunyanChatView },
      setup: () => ({
        ...mode, sessionsStore, catalog: { ...catalog, connected: ref(true) }, khaChat: useKhaChat(),
        handleHandoffToWork: handoff, handleCreateAutomationPrompt: handoff,
        handleOpenDashboardSource: vi.fn(), showSettings: ref(false), activeTasks: [], cancellingTaskIds: new Set(),
        handleCancelTask: vi.fn(), handleInspectTask: vi.fn(), khaPreview: { open: vi.fn() },
        expertPluginLabels: [], expertPluginIcons: [],
      }),
      render: compile(`<Sidebar />${templates!.join('\n')}${chatTemplate}`),
    });
    app = createApp(routes);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const chat = useKhaChat();
      chat.sessionId.value = `previous-${attempt}`;
      chat.sessionTitle.value = '旧会话标题';
      chat.messages.value = [{ id: 'previous-message', role: 'user', text: '旧会话内容', thinking: '', toolCalls: [], artifacts: [] }];
      chat.artifacts.value = [{ id: 'old-artifact', name: '旧报告.md' }];
      chat.draft.value = '旧草稿';
      [...host.querySelectorAll<HTMLButtonElement>('.yunyan-nav button')]
        .find((button) => button.textContent?.trim() === label)!.click();
      await nextTick();
      expect(mode.navTab.value).toBe(tab);
      expect(mode.appMode.value).toBe('chat');
      expect(host.querySelector('.cloud-sessions')).not.toBeNull();
      host.querySelector<HTMLButtonElement>(selector)!.click();
      await vi.waitFor(() => expect(useConfirmDialog().current.value?.title).toBe('放弃未发送的内容？'));
      useConfirmDialog().settle(true);
      await vi.waitFor(() => expect(mode.navTab.value).toBe('chat'));
      await nextTick();
      expect(mode.appMode.value).toBe('chat');
      expect(chat.sessionId.value).toBeNull();
      expect(chat.sessionTitle.value).toBe('');
      expect(chat.messages.value).toEqual([]);
      expect(chat.artifacts.value).toEqual([]);
      expect(host.querySelector('.chat-home')).not.toBeNull();
      expect(host.textContent).not.toContain('旧会话内容');
      expect(chat.draft.value).toContain(prompt);
      expect(host.querySelector<HTMLTextAreaElement>('.composer textarea')!.value).toBe(useKhaChat().draft.value);
      expect(host.querySelectorAll('.yunyan-mode button')[1]!.getAttribute('aria-pressed')).toBe('true');
      expect(host.querySelector('.cloud-sessions')).not.toBeNull();
      expect(host.querySelector('.test-session')).toBeNull();
      expect(handoff).not.toHaveBeenCalled();
    }
  });

  it('keeps Work task presets reachable from the compact creation menu with keyboard navigation', async () => {
    const createTaskPrompt = vi.fn();
    app = createApp(SessionTaskView, { tasks: [], onCreateTaskPrompt: createTaskPrompt });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(host.querySelector('.quick-start')).toBeNull();
    const trigger = host.querySelector<HTMLButtonElement>('[aria-label="常用研究任务"]')!;
    trigger.click();
    await nextTick();
    const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="常用研究任务"]')!;
    expect(menu.classList.contains('ui-menu-floating')).toBe(true);
    const choices = [...menu.querySelectorAll<HTMLButtonElement>('button')];
    await vi.waitFor(() => expect(document.activeElement).toBe(choices[0]));
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(choices[1]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();
    expect(document.querySelector('[role="menu"][aria-label="常用研究任务"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    trigger.click();
    await nextTick();
    document.querySelector<HTMLButtonElement>('[role="menu"][aria-label="常用研究任务"] button')!.click();
    await nextTick();
    expect(createTaskPrompt).toHaveBeenCalledWith(expect.stringContaining('每日盘前公告监控任务'));
    expect(document.querySelector('[role="menu"][aria-label="常用研究任务"]')).toBeNull();
  });

  it('creates, edits and opens cloud scheduled tasks in Chat', async () => {
    vi.stubEnv('VITE_KHA_API_KEY', 'YOUR_API_KEY');
    const task: khaApi.KhaTrigger = {
      id: 'trigger-1', name: '每日摘要', status: 'active', agent_id: 'research', environment_id: 'environment-1',
      session_mode: 'new_session', policy: { type: 'cron', expression: '0 8 * * *', timezone: 'Asia/Shanghai' },
      initial_events: [{ type: 'user.message', data: { content: [{ type: 'text', text: '汇总新闻' }] } }],
    };
    const realClient = khaApi.createKhaClient({ baseUrl: 'https://example.test', apiKey: 'YOUR_API_KEY' });
    let stored: khaApi.KhaTrigger[] = [];
    const saveTrigger = vi.fn(async (input: khaApi.KhaTriggerInput) => {
      const saved = { ...task, ...input };
      stored = [saved];
      return saved;
    });
    const setTriggerState = vi.fn(async (_id: string, state: 'pause' | 'unpause' | 'archive') => {
      const status = ({ pause: 'paused', unpause: 'active', archive: 'archived' } as const)[state];
      stored = stored.map((item) => ({ ...item, status }));
    });
    vi.spyOn(khaApi, 'createKhaClient').mockReturnValue({ ...realClient,
      listAgents: async () => [{ id: 'research', name: '研究专家' }],
      listEnvironments: async () => [{ id: 'environment-1', name: '云端环境' }],
      listPlugins: async () => [], listSkills: async () => [], listTriggers: async () => stored, saveTrigger, setTriggerState,
      listTriggerRuns: async () => [{ id: 'run-1', trigger_id: 'trigger-1', status: 'completed', session_id: 'cloud-session', created_at: '2026-01-01T00:00:00Z' }],
      listSessions: async () => [{ id: 'cloud-session', agent_id: 'research', status: 'idle' }],
      listSessionEvents: async () => ({ items: [{ type: 'agent.message', data: { content: [{ type: 'text', text: '任务结果' }] } }] }),
    });
    const mode = useWorkMode(); mode.setAppMode('chat'); mode.setNavTab('tasks');
    const chat = useKhaChat(); chat.selectedAgentId.value = 'research'; chat.selectedEnvironmentId.value = 'environment-1';
    const template = appSource.match(/<CloudTaskCenterView\b[\s\S]*?\/>/)![0];
    app = createApp({ components: { CloudTaskCenterView }, setup: () => ({ ...mode, openSettingsFromButton: vi.fn() }), render: compile(template) });
    app.use(createKimiI18n({ locale: 'zh' })); app.mount(host);
    await vi.waitFor(() => expect(host.textContent).toContain('暂无云端定时任务'));
    host.querySelector<HTMLButtonElement>('.heading button')!.click(); await nextTick();
    expect(document.querySelector('.task-form [aria-label="时区"]')).toBeNull();
    expect(document.querySelector('.task-form')?.textContent).toContain('按北京时间执行');
    expect(document.querySelector('.task-form [aria-label="执行环境"]')).toBeNull();
    document.querySelector<HTMLButtonElement>('.advanced-toggle')!.click(); await nextTick();
    expect(document.querySelector('.task-form [aria-label="执行环境"]')).not.toBeNull();
    document.querySelector<HTMLButtonElement>('.advanced-toggle')!.click(); await nextTick();
    const fill = (label: string, value: string) => {
      const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`.task-form [aria-label="${label}"]`)!;
      input.value = value; input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const submitForm = () => document.querySelector('.task-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    fill('任务名称', task.name); fill('任务内容', '汇总新闻'); submitForm();
    await vi.waitFor(() => expect(host.querySelector('.task-card h2')?.textContent).toBe(task.name));
    expect(saveTrigger).toHaveBeenCalledWith(expect.objectContaining({ policy: task.policy, initial_events: task.initial_events }), undefined);
    const action = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.task-actions button')].find((button) => button.textContent?.trim() === label)!;
    action('暂停').click();
    await vi.waitFor(() => expect(host.querySelector('.status')?.textContent).toBe('已暂停'));
    expect(setTriggerState).toHaveBeenCalledWith('trigger-1', 'pause');
    action('恢复').click();
    await vi.waitFor(() => expect(host.querySelector('.status')?.textContent).toBe('已启用'));
    action('编辑').click(); await nextTick(); fill('任务名称', '周报'); submitForm();
    await vi.waitFor(() => expect(host.querySelector('.task-card h2')?.textContent).toBe('周报'));
    expect(saveTrigger).toHaveBeenLastCalledWith(expect.objectContaining({ name: '周报' }), 'trigger-1');
    action('执行记录').click();
    await vi.waitFor(() => expect(host.querySelector('.run-history')?.textContent).toContain('查看会话'));
    [...host.querySelectorAll<HTMLButtonElement>('.run-history button')].find((button) => button.textContent === '查看会话')!.click();
    await vi.waitFor(() => expect(mode.navTab.value).toBe('chat'));
    expect(chat.sessionId.value).toBe('cloud-session');
    expect(chat.messages.value.at(-1)?.text).toBe('任务结果');
  });

  it('keeps local execution records in engineering mode and hides them from ordinary Work and Chat', async () => {
    const mode = useWorkMode();
    mode.setAppMode('chat');
    mode.navTab.value = 'tasks';
    const localTask = { id: 'local-task', name: '本地研究任务', kind: 'tool', state: 'run', timing: '' };
    const cancel = vi.fn();
    const inspect = vi.fn();
    const handoff = vi.fn();
    const template = appSource.match(/<TaskCenterView\b[\s\S]*?\/>/)![0];
    app = createApp({
      components: { TaskCenterView },
      setup: () => ({
        ...mode, sessionsStore, activeTasks: [localTask], cancellingTaskIds: new Set(),
        handleCancelTask: cancel, handleInspectTask: inspect,
        handleHandoffToWork: handoff, handleCreateAutomationPrompt: handoff, khaChat: useKhaChat(),
      }),
      render: compile(template),
    });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(host.textContent).not.toContain(localTask.name);
    expect(host.querySelector('.metrics')).toBeNull();
    expect(host.querySelector('.task-center')).toBeNull();
    mode.setAppMode('work');
    mode.setNavTab('tasks');
    await nextTick();
    expect(host.textContent).not.toContain(localTask.name);
    expect(host.querySelector('.categories')?.textContent).toContain('对话任务');
    expect(host.querySelector('.categories')?.textContent).toContain('小组件任务');
    expect(host.querySelector('.metrics')).toBeNull();
    expect(host.querySelector('.heading p')?.textContent).toContain('发到会话里');
    host.querySelector<HTMLButtonElement>('.heading button')!.click();
    host.querySelectorAll<HTMLButtonElement>('.categories button')[1]!.click();
    await nextTick();
    expect(host.querySelector('.heading p')?.textContent).toContain('更新到看板上');
    host.querySelector<HTMLButtonElement>('.heading button')!.click();
    expect(handoff).toHaveBeenCalledTimes(2);
    expect(handoff).toHaveBeenLastCalledWith(expect.stringContaining('小组件类'));
    expect(host.querySelector('.quick-start')).toBeNull();
    mode.setEngineeringMode(true);
    await nextTick();
    expect(host.querySelector('.session-tasks')).not.toBeNull();
    expect(host.querySelector('.task-title')?.textContent).toContain(localTask.name);
    const actions = host.querySelectorAll<HTMLButtonElement>('.task-actions button');
    actions[0]!.click();
    actions[1]!.click();
    expect(cancel).toHaveBeenCalledWith(localTask.id);
    expect(inspect).toHaveBeenCalledWith(localTask);
    mode.setEngineeringMode(false);
    await nextTick();
    expect(host.querySelector('.categories')?.textContent).toContain('对话任务');
    expect(host.querySelector('.metrics')).toBeNull();
    expect(host.querySelector('.task-list')).toBeNull();
    expect(host.querySelector('.session-tasks')).toBeNull();
    mode.setEngineeringMode(true);
    await nextTick();
    expect(host.querySelector('.task-title')?.textContent).toContain(localTask.name);
    mode.setAppMode('chat');
    mode.navTab.value = 'tasks';
    await nextTick();
    expect(host.querySelector('.task-list')).toBeNull();
    expect(host.querySelector('.metrics')).toBeNull();
  });

  it('wires catalog loading, plugin labels and the home-to-Chat launch in the shared App entry', () => {
    expect(appSource).toContain('if (catalog.connected.value) void catalog.loadCatalog()');
    expect(appSource).toContain('watch([navTab, appMode, khaChat.configRevision]');
    expect(appSource).toContain("if (mode === 'chat' || tab === 'skills')");
    expect(appSource).toContain('const pluginIds = new Set(agent?.plugins?.map((plugin) => plugin.plugin_id));');
    expect(appSource).toContain("if (dashboards.promptDraft.value.trim() === request.prompt) dashboards.promptDraft.value = '';");
    expect(appSource).toMatch(/await dispatchDashboardPrompt\(\);\s*await nextTick\(\);\s*if \(client\.activeSessionId\.value === result\.sessionId && conversationBoard\.value\?\.id === request\.boardId\) \{\s*dashboards\.setActiveBoard\(request\.boardId\);\s*panel\.hidePanel\(\);\s*conversationBoardOpen\.value = true;/);
    expect(appSource).toContain('plugin.display_name?.trim() || pluginShortNames[plugin.name] || plugin.name');
    expect(appSource).toMatch(/function handleSwitchToCloudPlugins\(\): void \{\s*setAppMode\('chat'\);\s*setNavTab\('plugins'\);/);
    expect(appSource).toMatch(/async function handleLaunchKhaAgent\(agentId: string, prompt\?: string\): Promise<void> \{\s*if \(await khaChat.launchCatalogConversation\(prompt \?\? khaChat.draft.value, agentId\)\) setNavTab\('chat'\);/);
    const conversation = appSource.match(/<ConversationPane\b[\s\S]*?\/>/)![0];
    expect(conversation).toContain(':enabled-plugin-labels="localPluginLabels"');
    expect(conversation).toContain(':kha-connected="catalog.connected.value"');
    expect(conversation).toContain('@launch-kha-agent="handleLaunchKhaAgent"');
    const chat = appSource.match(/<YunyanChatView\b[\s\S]*?\/>/)![0];
    expect(chat).not.toContain(':initial-agent-id=');
    expect(chat).not.toContain(':initial-prompt=');
    expect(chat).toContain(':expert-plugin-labels="expertPluginLabels"');
    expect(appSource).toContain("!engineeringMode.value && source === 'shortcut' && id === 'searchSessions'");
    expect(appSource).toContain("runShortcutAction('newSession', source)");
    expect(appSource).toMatch(/case 'newSession':\s*if \(appMode.value === 'chat'\) \{\s*khaChat.startNewSession\(\);\s*setNavTab\('chat'\);\s*break;/);
    expect(chat).toContain('@open-settings="showSettings = true"');
    expect(chat).not.toContain('handoff-to-local-work');
    for (const handler of ['handleCreateSession', 'handleCreateSessionInWorkspace', 'handleSelectSession']) {
      expect(appSource).toMatch(new RegExp(`function ${handler}\\([\\s\\S]*?\\): void \\{\\s*setNavTab\\('work'\\);`));
    }
  });

  it('hides engineering launchers in office mode and restores them when engineering mode is enabled', () => {
    const canOpen = { diff: true, files: true, browser: true, term: true, btw: true };
    const items = () => panelLauncherItems(canOpen, (key) => key).map((item) => item.type);
    expect(items()).toEqual(expect.arrayContaining(['files', 'browser', 'btw']));
    expect(items()).not.toEqual(expect.arrayContaining(['diff']));
    expect(items()).not.toEqual(expect.arrayContaining(['term']));
    expect(items()).not.toEqual(expect.arrayContaining(['inspector']));
    useWorkMode().setEngineeringMode(true);
    expect(items()).toEqual(expect.arrayContaining(['diff', 'term']));
  });
});
