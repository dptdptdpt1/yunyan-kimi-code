import { onScopeDispose, ref, watch } from 'vue';
import { getClientApi, useKimiWebClient } from '@moonshot-ai/app-client/client';
import { useWorkspaceViews, useFileDiffs } from '@moonshot-ai/app-client/composables';
import { persistComposerDraftSnapshot } from '@moonshot-ai/app-client/lib';
import { modelsStore, sessionsStore } from '@moonshot-ai/app-client/stores';
import type { AppSession } from '@moonshot-ai/app-core/api';
import { useDashboards, type DashboardTask } from './useDashboards';
import { useWorkAssets } from './useWorkAssets';
import { summarizeGenerationPrompt, useDashboardGenerations } from './useDashboardGenerations';
import { useWorkTaskWorkspace } from './useWorkTaskWorkspace';

export interface DashboardTaskRequest {
  boardId: string;
  prompt: string;
  displayText?: string;
  widgetId?: string;
}

export function useDashboardTasks() {
  const client = useKimiWebClient();
  const { activeWorkspaceId } = useWorkspaceViews();
  const { readFileContent } = useFileDiffs();
  const boards = useDashboards();
  const workspace = useWorkTaskWorkspace();
  const work = useWorkAssets();
  const generations = useDashboardGenerations();
  const creating = ref(false);
  const checking = new Set<string>();
  const checked = new Map<string, string>();

  async function create(request: DashboardTaskRequest): Promise<{ sessionId: string; prompt: string; displayText: string } | undefined> {
    if (creating.value) return undefined;
    creating.value = true;
    try {
      const board = boards.boardTabs.value.find(item => item.id === request.boardId);
      if (!board) throw new Error('目标看板已被删除');
      const currentSessionId = client.activeSessionId.value;
      const currentWorkspaceId = activeWorkspaceId.value;
      const target = await workspace.resolveWorkspace(() => client.activeSessionId.value === currentSessionId && activeWorkspaceId.value === currentWorkspaceId);
      if (!target) throw new Error('未能准备看板任务目录');
      if (client.activeSessionId.value && client.activeSessionId.value !== currentSessionId) throw new Error('已切换会话，看板任务未打开');
      if (currentWorkspaceId !== activeWorkspaceId.value && activeWorkspaceId.value !== target.id) throw new Error('已切换项目，看板任务未打开');
      if (!boards.boardTabs.value.some(item => item.id === board.id)) throw new Error('目标看板已被删除');
      const beforeCreate = client.activeSessionId.value;
      const session = await getClientApi().createSession({
        workspaceId: target.id,
        cwd: target.root,
        model: modelsStore().draftModel ?? modelsStore().activeDefaultModel ?? undefined,
      });
      await work.act({ operation: 'ensure_canvas', canvas_id: board.id, title: board.name });
      await work.act({ operation: 'attach_session', canvas_id: board.id, session_id: session.id });
      const displayText = request.displayText ?? request.prompt;
      generations.record({ sessionId: session.id, boardId: board.id, title: summarizeGenerationPrompt(displayText), ...(request.widgetId ? { widgetId: request.widgetId } : {}) });
      const mounted = work.assets.value.canvases.find(item => item.id === board.id)?.placements.map(item => ({ mountId: item.id, widgetId: item.widget_id, title: work.assets.value.widgets.find(widget => widget.id === item.widget_id)?.title })) ?? [];
      const prompt = `${request.prompt}\n\n当前本地看板「${board.name}」，canvas_id=${board.id}，已挂载 widget_id=${JSON.stringify(mounted)}。使用 WorkAssets 工具先 list，再按需求创建或编辑现有组件。新增组件调用 create_widget，按返回的 workspace_root 写入 index.html，然后 validate_widget、place_widget 到此 canvas_id，最后 show_widget 在对话中真实展示。编辑现有组件必须复用其 widget_id 并重新 validate_widget。看板名称、组件标题和会话标题分别管理；若当前看板标记 untitled，首个组件挂载时会用组件标题命名，也可按用户需求 rename_canvas，切勿改掉用户已命名的看板。组件交互使用工具描述中的 DaimonWidget 宿主 API；持久保存并订阅输入状态。需要任务时创建 Automation 并 bind；不要自行安装系统级定时任务。无需搜索飞书或其他外部看板。`;
      persistComposerDraftSnapshot(session.id, request.prompt);
      if (client.activeSessionId.value !== beforeCreate) throw new Error('已切换会话，可从看板继续刚创建的任务');
      await client.selectSession(session.id);
      if (client.activeSessionId.value !== session.id) throw new Error('看板会话未打开，请从看板继续任务');
      return { sessionId: session.id, prompt, displayText };
    } finally {
      creating.value = false;
    }
  }

  async function check(task: DashboardTask, knownSession?: AppSession, live = false): Promise<void> {
    if (checking.has(task.sessionId)) return;
    checking.add(task.sessionId);
    try {
      const session = knownSession ?? await getClientApi().getSession(task.sessionId);
      const busy = session.busy || session.mainTurnActive;
      if (busy && !live) return;
      if (!busy && (session.lastTurnReason === 'failed' || session.lastTurnReason === 'cancelled')) {
        throw new Error(session.lastTurnReason === 'failed' ? '任务失败，请打开会话查看原因' : '任务已停止，可打开会话继续');
      }
      if (!busy && session.lastTurnReason !== 'completed') return;
      const file = await getClientApi().readFile(task.sessionId, { path: task.sourcePath, length: 10_485_760 });
      if (busy && !/<\/html\s*>/i.test(file.content)) return;
      if (file.isBinary || file.truncated || file.encoding !== 'utf-8' || !/<html[\s>]/i.test(file.content)) {
        throw new Error('产物不是完整的 HTML 文件，请打开会话继续生成');
      }
      const board = boards.boardTabs.value.find(item => item.id === task.boardId);
      if (!board || !boards.tasks.value.includes(task)) return;
      const title = new DOMParser().parseFromString(file.content, 'text/html').title.trim();
      if (!task.published && title) task.title = title;
      boards.addDashboard({ title: task.title, sourcePath: task.sourcePath, sourceSessionId: task.sessionId, sourceVersion: file.etag, boardName: board.name, tags: ['会话产物'], select: false });
      task.published = true;
      task.error = undefined;
    } catch (error) {
      if (live && error instanceof Error && /ENOENT|not found|不存在/i.test(error.message)) return;
      task.error = `小组件尚未就绪：${error instanceof Error ? error.message : String(error)}`;
    } finally {
      checking.delete(task.sessionId);
    }
  }

  watch(() => ({
    initialized: client.initialized.value,
    tasks: boards.tasks.value.map(task => ({ task, session: sessionsStore().sessions.find(session => session.id === task.sessionId) })),
  }), ({ initialized, tasks }) => {
    if (!initialized) return;
    for (const { task, session } of tasks) {
      const version = session ? `${session.updatedAt}:${session.busy}:${session.mainTurnActive}:${session.lastTurnReason}` : 'unloaded';
      if (checked.get(task.sessionId) === version) continue;
      checked.set(task.sessionId, version);
      void check(task, session);
    }
  }, { immediate: true });

  const livePreview = setInterval(() => {
    if (!client.initialized.value) return;
    const task = boards.tasks.value.find(item => item.sessionId === client.activeSessionId.value);
    const session = task && sessionsStore().sessions.find(item => item.id === task.sessionId);
    if (task && session && (session.busy || session.mainTurnActive)) void check(task, session, true);
  }, 2000);
  onScopeDispose(() => clearInterval(livePreview));

  async function loadFileHtml(path: string, sessionId?: string): Promise<string | null> {
    const file = sessionId ? await getClientApi().readFile(sessionId, { path, length: 10_485_760 }) : await readFileContent(path);
    if (!file || file.isBinary || file.truncated || file.encoding !== 'utf-8') return null;
    return file.content;
  }

  return { create, check, creating, loadFileHtml };
}
