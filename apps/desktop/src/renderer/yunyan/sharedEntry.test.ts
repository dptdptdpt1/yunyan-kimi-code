// @vitest-environment jsdom
import { compile, computed, createApp, defineComponent, effectScope, h, nextTick, ref, type App } from 'vue';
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
import SkillsHubView from './components/SkillsHubView.vue';
import TaskCenterView from './components/TaskCenterView.vue';
import YunyanChatView from './components/YunyanChatView.vue';
import YunyanSettingsSection from './components/YunyanSettingsSection.vue';
import { resetEnabledPluginsForTest } from './composables/useEnabledPlugins';
import { resetCatalogForTest, useKhaCatalog } from './composables/useKhaCatalog';
import { panelLauncherItems } from '../lib/panelLauncher';
import { FINANCE_P0_SCENARIOS, KHA_FEATURED_FINANCE_AGENTS, YUNYAN_NAV_TABS, YUNYAN_WORK_SIDEBAR_TABS } from './config/brand';
import { resetKhaChatForTest, useKhaChat } from './composables/useKhaChat';
import { resetWorkModeForTest, useWorkMode, useWorkUiAppearance } from './composables/useWorkMode';

const mocks = vi.hoisted(() => ({ client: null as unknown, probePluginSupport: vi.fn(async () => {}) }));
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
}));
vi.mock('@moonshot-ai/app-client/trace', () => ({ isTraceEnabled: () => true }));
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
  resetEnabledPluginsForTest();
  resetCatalogForTest();
  enabledPluginLabels.value = [];
  khaConnected.value = false;
  vi.clearAllMocks();
  vi.stubGlobal('WebSocket', undefined);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  setProductTracker(noopProductTracker);
  initClientApi(createFakeKimiWebApi());
  sessionsStore().setActiveSessionId(undefined);
  sessionsStore().setSessions([]);
  workspacesStore().clearWorkspaces();
  workspacesStore().storedActiveWorkspaceId = null;
  filesStore().fileTreeRootByWorkspace = {};
  mocks.client = {
    flatSessions: ref([]), doneSessions: ref([]), backend: ref('local'),
    onboarded: ref(true), dangerousBypassAuth: ref(false), turns: ref([]), pendingApprovals: ref([]),
    tasks: ref([]), todos: ref([]), goal: ref(null), questions: ref([]), turnActive: ref(false),
    isStartingFirstPrompt: ref(false), compaction: ref({ state: 'idle' }), sessionLoading: ref(false),
    hasMoreMessages: ref(false), loadingMoreMessages: ref(false),
    historyWindowState: ref({ startIndex: 0, totalCount: 0 }), sessionPlans: ref([]),
    workspacesView: computed(() => workspacesStore().workspacesView),
    activeWorkspaceId: computed(() => workspacesStore().activeWorkspaceId),
    draftEntry: ref('workspace'), draftEntryNonce: ref(0),
    visibleWorkspace: computed(() => workspacesStore().visibleWorkspace),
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
  resetKhaChatForTest();
  resetWorkModeForTest();
  resetEnabledPluginsForTest();
  resetCatalogForTest();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function mountPane(): void {
  app = createApp({
    render: () => h(ConversationPane, {
      ref: pane, status: { cwd: '' } as ConversationStatus, supportsReplyFeedback: false,
      enabledPluginLabels: enabledPluginLabels.value, khaConnected: khaConnected.value,
      onLaunchKhaAgent: launchKhaAgent,
      onSelectWorkspace: (id: string | null) => id === null ? workspacesStore().openUnscopedDraft() : workspacesStore().openWorkspaceDraft(id),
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
    expect(host.querySelectorAll('.expert-chip')).toHaveLength(6);
    expect(host.querySelector('.chat-toolbar')).toBeNull();
    expect(host.querySelector('.composer .agent-select')).not.toBeNull();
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
    await vi.waitFor(() => expect(host.querySelector('.connection-result')?.textContent).toContain('1 个 Agent · 1 个插件'));
    expect(JSON.parse(localStorage.getItem('yunyan.kha.config')!)).toEqual({ baseUrl: 'https://saved.example.test', apiKey: 'SAVED_API_KEY' });
    expect(host.querySelector('.agent-select')?.textContent).toContain('金融分析');
    expect(host.querySelector('.connection-notice')).toBeNull();
    const savedCalls = fetchImpl.mock.calls.filter(([url]) => typeof url === 'string' && url.startsWith('https://saved.example.test/'));
    expect(savedCalls.length).toBeGreaterThanOrEqual(4);
    expect(savedCalls.every(([, init]) => new Headers(init?.headers).get('Authorization') === 'Bearer SAVED_API_KEY')).toBe(true);
    host.querySelectorAll<HTMLButtonElement>('.connection-actions button')[1]!.click();
    await vi.waitFor(() => expect(host.querySelector('.connection-result')?.textContent).toContain('连接成功'));
    expect(localStorage.getItem('yunyan.kha.config')).toBeNull();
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

  it('lets Work explicitly clear the selected project while preserving project selection in engineering mode', async () => {
    workspacesStore().workspaces = [{ id: 'project', root: '/project', name: 'Project', kind: 'managed', additionalDirs: [], sessionCount: 0, lastOpenedAt: '2026-01-01T00:00:00Z' }];
    workspacesStore().selectWorkspace('project');
    mountPane();
    host.querySelector<HTMLButtonElement>('.ws-chip')!.click();
    await nextTick();
    expect(host.querySelector('.ws-unscoped')?.textContent).toContain('不使用项目');
    host.querySelector<HTMLButtonElement>('.ws-unscoped')!.click();
    await nextTick();
    expect(workspacesStore().activeWorkspaceId).toBeNull();
    expect(host.querySelector('.ws-chip-name')?.textContent).toBe('选择项目');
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

  it('selects each official finance expert and keeps Chat mode when opening plugins', async () => {
    useWorkMode().setAppMode('chat');
    app = createApp(YunyanChatView, { enabledPluginLabels: ['Wind', 'iFinD', '天眼查'] });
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
    expect(host.querySelector('.plugin-tray')?.textContent).toContain('WindiFinD天眼查');
    host.querySelector<HTMLButtonElement>('.plugin-tray')!.click();
    expect(useWorkMode().navTab.value).toBe('plugins');
    expect(useWorkMode().appMode.value).toBe('chat');
  });

  it('switches all six destinations through the Work/Chat capsule and compact Work navigation', async () => {
    app = createApp(Sidebar);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(YUNYAN_NAV_TABS.map((tab) => tab.id)).toEqual(['work', 'chat', 'dashboard', 'plugins', 'skills', 'tasks']);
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
    expect([...host.querySelectorAll('.yunyan-nav button')].map((button) => button.textContent?.trim())).toEqual(['插件', '技能', '任务中心']);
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

  it.each(['chat', 'plugins', 'skills', 'tasks'] as const)('keeps Chat active when starting a new conversation from %s', async (tab) => {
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
    await nextTick();
    expect(useWorkMode().navTab.value).toBe('chat');
    expect(useWorkMode().appMode.value).toBe('chat');
    expect(create).not.toHaveBeenCalled();
    expect(useKhaChat().draft.value).toBe('');
  });

  it.each([
    ['插件', 'plugins'], ['技能', 'skills'], ['任务中心', 'tasks'],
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
    await nextTick();
    expect(useKhaChat().sessionId.value).toBe('cloud-session');
    expect(host.querySelector('.chat-toolbar')?.textContent).toContain('金融投研建模助手');
    expect(host.querySelector('.history-notice')?.textContent).toBe('正在加载云端会话历史…');
    useKhaChat().draft.value = '继续研究';
    await nextTick();
    expect(host.querySelector<HTMLButtonElement>('.send-button')?.disabled).toBe(true);
    resolveHistory(Response.json({ items: [
      { id: 'sevt-user', type: 'user.message', data: { content: [{ type: 'text', text: '历史研究问题' }] } },
      { id: 'sevt-answer', type: 'agent.message', data: { content: [{ type: 'text', text: '历史研究结论' }] } },
    ], stream_cursor: '1679' }));
    await vi.waitFor(() => expect(host.querySelector('.message.assistant')?.textContent).toContain('历史研究结论'));
    expect(host.querySelector('.message.user')?.textContent).toContain('历史研究问题');
    expect(host.querySelector('.history-notice')).toBeNull();
    expect(host.querySelector<HTMLButtonElement>('.send-button')?.disabled).toBe(false);
    host.querySelector<HTMLButtonElement>('.btn-new-cloud-chat')!.click();
    await nextTick();
    expect(useWorkMode().navTab.value).toBe('chat');
    expect(useWorkMode().appMode.value).toBe('chat');
    expect(useKhaChat().sessionId.value).toBeNull();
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
        handleHandoffToWork: handoff,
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
    expect(host.querySelector('.work-plugins-heading > p')?.textContent).toBe('为 Kimi 装上你常用的工具，对话中输入 / 即可调用');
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
        ...mode, sessionsStore, showSettings, catalog: { ...catalog, connected, loadCatalog }, handleHandoffToWork: handoff,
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
      await nextTick();
      expect(handoff).not.toHaveBeenCalled();
      expect(mode.navTab.value).toBe('chat');
      expect(mode.appMode.value).toBe('chat');
      expect(useKhaChat().draft.value).toBe(prompt);
      expect(host.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('');
      expect(submit).not.toHaveBeenCalled();
    }
    mode.setAppMode('work');
    mode.setNavTab('tasks');
    await nextTick();
    host.querySelector<HTMLButtonElement>('[aria-label="常用研究任务"]')!.click();
    await nextTick();
    document.querySelector<HTMLButtonElement>('[role="menu"][aria-label="常用研究任务"] button')!.click();
    await handoff.mock.results.at(-1)!.value;
    await nextTick();
    expect(handoff).toHaveBeenLastCalledWith(expect.stringContaining('每日盘前公告监控任务'));
    expect(mode.navTab.value).toBe('work');
    expect(mode.appMode.value).toBe('work');
    expect(host.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe(handoff.mock.calls.at(-1)![0]);
    expect(submit).not.toHaveBeenCalled();
    mode.setAppMode('chat');
    mode.setNavTab('plugins');
    await nextTick();
    host.querySelector<HTMLButtonElement>('.plugins-hub .heading-actions button')!.click();
    expect(loadCatalog).toHaveBeenLastCalledWith(true);
    catalog.error.value = '目录请求失败';
    await nextTick();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('目录请求失败');
    catalog.loading.value = true;
    await nextTick();
    expect(host.querySelector('.plugins-hub')?.getAttribute('aria-busy')).toBe('true');
    catalog.loading.value = false;
    connected.value = false;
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

  it.each([
    ['plugins', '插件', '[aria-label="立即调用 Wind 数据"]', 'Wind 数据'],
    ['skills', '技能', '[aria-label="使用此技能：估值分析"]', '请使用「估值分析」技能帮我完成：'],
    ['tasks', '任务中心', '.quick-actions button', '每日盘前公告监控任务'],
    ['tasks', '任务中心', '.heading button', '请帮我创建一个任务。'],
    ['tasks', '任务中心', '.empty-state button', '请帮我创建一个任务。'],
  ] as const)('hands %s prompts to cloud Chat through the App route without entering Work', async (tab, label, selector, prompt) => {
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
        handleHandoffToWork: handoff,
        handleOpenDashboardSource: vi.fn(), showSettings: ref(false), activeTasks: [], cancellingTaskIds: new Set(),
        handleCancelTask: vi.fn(), handleInspectTask: vi.fn(), handlePreviewKhaArtifact: vi.fn(),
        pendingKhaAgentId: undefined, pendingKhaPrompt: undefined, enabledPluginLabels: [],
      }),
      render: compile(`<Sidebar />${templates!.join('\n')}${chatTemplate}`),
    });
    app = createApp(routes);
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      useKhaChat().draft.value = '';
      [...host.querySelectorAll<HTMLButtonElement>('.yunyan-nav button')]
        .find((button) => button.textContent?.trim() === label)!.click();
      await nextTick();
      expect(mode.navTab.value).toBe(tab);
      expect(mode.appMode.value).toBe('chat');
      expect(host.querySelector('.cloud-sessions')).not.toBeNull();
      host.querySelector<HTMLButtonElement>(selector)!.click();
      await nextTick();
      expect(mode.navTab.value).toBe('chat');
      expect(mode.appMode.value).toBe('chat');
      expect(useKhaChat().draft.value).toContain(prompt);
      expect(host.querySelector<HTMLTextAreaElement>('.composer textarea')!.value).toBe(useKhaChat().draft.value);
      expect(host.querySelectorAll('.yunyan-mode button')[1]!.getAttribute('aria-pressed')).toBe('true');
      expect(host.querySelector('.cloud-sessions')).not.toBeNull();
      expect(host.querySelector('.test-session')).toBeNull();
      expect(handoff).not.toHaveBeenCalled();
    }
  });

  it('keeps Work task presets reachable from the compact creation menu with keyboard navigation', async () => {
    const createTaskPrompt = vi.fn();
    app = createApp(TaskCenterView, { tasks: [], onCreateTaskPrompt: createTaskPrompt });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(host.querySelector('.quick-start')).toBeNull();
    const trigger = host.querySelector<HTMLButtonElement>('[aria-label="常用研究任务"]')!;
    trigger.click();
    await nextTick();
    const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="常用研究任务"]')!;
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

  it('isolates local tasks from Chat and restores their actions in Work', async () => {
    const mode = useWorkMode();
    mode.setAppMode('chat');
    mode.setNavTab('tasks');
    const localTask = { id: 'local-task', name: '本地研究任务', kind: 'tool', state: 'run', timing: '' };
    const cancel = vi.fn();
    const inspect = vi.fn();
    const template = appSource.match(/<TaskCenterView\b[\s\S]*?\/>/)![0];
    app = createApp({
      components: { TaskCenterView },
      setup: () => ({
        ...mode, sessionsStore, activeTasks: [localTask], cancellingTaskIds: new Set(),
        handleCancelTask: cancel, handleInspectTask: inspect,
        handleHandoffToWork: vi.fn(), khaChat: useKhaChat(),
      }),
      render: compile(template),
    });
    app.use(createKimiI18n({ locale: 'zh' }));
    app.mount(host);
    expect(host.textContent).not.toContain(localTask.name);
    expect(host.querySelector('.metrics')).toBeNull();
    expect(host.querySelector('.empty-state h2')?.textContent).toBe('在对话中查看云端任务');
    mode.setAppMode('work');
    mode.setNavTab('tasks');
    await nextTick();
    host.querySelectorAll<HTMLButtonElement>('.categories button')[1]!.click();
    await nextTick();
    expect(host.querySelector('.task-title')?.textContent).toContain(localTask.name);
    const actions = host.querySelectorAll<HTMLButtonElement>('.task-actions button');
    actions[0]!.click();
    actions[1]!.click();
    expect(cancel).toHaveBeenCalledWith(localTask.id);
    expect(inspect).toHaveBeenCalledWith(localTask);
  });

  it('wires catalog loading, plugin labels and the home-to-Chat launch in the shared App entry', () => {
    expect(appSource).toContain('if (catalog.connected.value) void catalog.loadCatalog()');
    expect(appSource).toContain("tab === 'plugins' && catalog.plugins.value.length === 0");
    expect(appSource).toContain("tab === 'skills' && catalog.skills.value.length === 0");
    expect(appSource).toContain('enabledPluginNames.value.map');
    expect(appSource).toContain('plugin?.display_name?.trim() || pluginShortNames[name]');
    expect(appSource).toMatch(/function handleSwitchToCloudPlugins\(\): void \{\s*setAppMode\('chat'\);\s*setNavTab\('plugins'\);/);
    expect(appSource).toContain("mode === 'chat' && tab === 'plugins'");
    expect(appSource).toMatch(/function handleLaunchKhaAgent\(agentId: string, prompt\?: string\): void \{\s*pendingKhaAgentId.value = agentId;\s*pendingKhaPrompt.value = prompt;\s*setNavTab\('chat'\);/);
    const conversation = appSource.match(/<ConversationPane\b[\s\S]*?\/>/)![0];
    expect(conversation).toContain(':enabled-plugin-labels="localPluginLabels"');
    expect(conversation).toContain(':kha-connected="catalog.connected.value"');
    expect(conversation).toContain('@launch-kha-agent="handleLaunchKhaAgent"');
    const chat = appSource.match(/<YunyanChatView\b[\s\S]*?\/>/)![0];
    expect(chat).toContain(':initial-agent-id="pendingKhaAgentId"');
    expect(chat).toContain(':initial-prompt="pendingKhaPrompt"');
    expect(chat).toContain(':enabled-plugin-labels="enabledPluginLabels"');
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
    expect(items()).toEqual(expect.arrayContaining(['diff', 'term', 'inspector']));
  });
});
