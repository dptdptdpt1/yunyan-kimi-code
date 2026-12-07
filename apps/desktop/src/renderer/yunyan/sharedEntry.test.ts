// @vitest-environment jsdom
import { computed, createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createKimiI18n } from '@moonshot-ai/app-i18n';
import type { ConversationStatus } from '@moonshot-ai/app-core/client/types';
import { ModelDisplayKey, noopProductTracker, setProductTracker, SubagentEffortKey } from '@moonshot-ai/app-client/contracts';
import { filesStore, sessionsStore, workspacesStore } from '@moonshot-ai/app-client/stores';
import ConversationPane from '../components/chat/ConversationPane.vue';
import { panelLauncherItems } from '../lib/panelLauncher';
import { FINANCE_P0_SCENARIOS } from './config/brand';
import { resetWorkModeForTest, useWorkMode } from './composables/useWorkMode';

const mocks = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@moonshot-ai/app-client/client', () => ({
  sessionObservationOptions: () => ({}),
  turnFileChangesFetcher: () => async () => [],
  useKimiWebClient: () => mocks.client,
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
  KimiMascotPeek: { render: () => null },
  OpenInMenu: { render: () => null },
  WorkspaceRecentSessions: { render: () => null },
  WorkspaceTrustDialog: { render: () => null },
}));
vi.mock('@moonshot-ai/app-client/composables', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@moonshot-ai/app-client/composables')>()),
  useComposerAutoFocus: vi.fn(),
  useEscInterrupt: () => ({ armed: ref(false), reset: vi.fn() }),
  useWorkspaceTrust: () => ({
    trustDenied: ref(false), trustReadPending: ref(false), trustRejected: ref(false),
    trustGateOpen: ref(false), busy: ref(false), trustWorkspace: vi.fn(), rejectTrust: vi.fn(),
    gateSubmitForTrust: () => true,
  }),
}));

let app: App | undefined;
let host: HTMLDivElement;
const pane = ref<InstanceType<typeof ConversationPane> | null>(null);
const submit = vi.fn();
const toggleArtifacts = vi.fn();

beforeEach(() => {
  localStorage.clear();
  resetWorkModeForTest();
  vi.clearAllMocks();
  vi.stubGlobal('WebSocket', undefined);
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  setProductTracker(noopProductTracker);
  sessionsStore().setActiveSessionId(undefined);
  sessionsStore().setSessions([]);
  workspacesStore().workspaces = [];
  workspacesStore().storedActiveWorkspaceId = null;
  filesStore().fileTreeRootByWorkspace = {};
  mocks.client = {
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
  resetWorkModeForTest();
  vi.unstubAllGlobals();
});

function mountPane(): void {
  app = createApp({
    render: () => h(ConversationPane, {
      ref: pane, status: { cwd: '' } as ConversationStatus, supportsReplyFeedback: false,
      artifactsCount: 2, artifactsOpen: true, onToggleArtifacts: toggleArtifacts, onSubmit: submit,
    }),
  });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.provide(ModelDisplayKey, (alias: string | undefined) => alias);
  app.provide(SubagentEffortKey, () => undefined);
  app.mount(host);
}

describe('shared research entry integration', () => {
  it('fills and focuses a research prompt for review without submitting, including exposed handoffs', async () => {
    mountPane();
    host.querySelector<HTMLButtonElement>('.scenario-card')!.click();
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

  it('connects quick navigation and the artifact header action, and restores the engineering header', async () => {
    mountPane();
    host.querySelector<HTMLButtonElement>('.quick-action')!.click();
    expect(useWorkMode().navTab.value).toBe('chat');
    const artifacts = host.querySelector<HTMLButtonElement>('.ch-artifacts')!;
    expect(artifacts.textContent).toContain('2');
    expect(artifacts.getAttribute('aria-expanded')).toBe('true');
    artifacts.click();
    expect(toggleArtifacts).toHaveBeenCalledOnce();
    host.querySelector<HTMLButtonElement>('.mode-toggle')!.click();
    await nextTick();
    expect(useWorkMode().engineeringMode.value).toBe(true);
    expect(host.querySelector('.finance-home')).toBeNull();
    expect(host.querySelector('.ch-artifacts')).toBeNull();
    expect(host.querySelector('.ch-terminal')).not.toBeNull();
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
