import { ref, watch } from 'vue';
import { v4 as uuid } from 'uuid';
import { getClientApi, useKimiWebClient } from '@moonshot-ai/app-client/client';
import { persistComposerDraftSnapshot } from '@moonshot-ai/app-client/lib';
import { modelsStore, sessionsStore } from '@moonshot-ai/app-client/stores';
import { resolveLocalPath } from '@moonshot-ai/app-core/lib';
import type { AppSession } from '@moonshot-ai/app-core/api';
import { useDashboards, type DashboardTask } from './useDashboards';
import { useWorkTaskWorkspace } from './useWorkTaskWorkspace';

export interface DashboardTaskRequest {
  boardId: string;
  prompt: string;
}

export function useDashboardTasks() {
  const client = useKimiWebClient();
  const boards = useDashboards();
  const workspace = useWorkTaskWorkspace();
  const creating = ref(false);
  const checking = new Set<string>();
  const checked = new Map<string, string>();

  async function create(request: DashboardTaskRequest): Promise<{ sessionId: string; prompt: string } | undefined> {
    if (creating.value) return undefined;
    creating.value = true;
    try {
      const board = boards.boardTabs.value.find(item => item.id === request.boardId);
      if (!board) throw new Error('目标看板已被删除');
      const existing = boards.tasks.value.find(task => task.boardId === board.id && task.sessionId === client.activeSessionId.value)
        ?? boards.tasks.value.findLast(task => task.boardId === board.id);
      if (existing) {
        const prompt = `${request.prompt}\n\n继续完成「${board.name}」中的小组件，保留已有交互和已确认的数据来源，输出到同一文件：${existing.sourcePath}。文件尚不存在时直接创建父目录和独立 HTML，无需搜索会话记录或外部看板；文件已存在时更新原文件，不要重复创建组件。使用内联 CSS 和脚本，不引用外部脚本或 CDN；缺失数据明确标注。需要定时更新时使用应用提供的定时任务工具，仍更新此文件。`;
        persistComposerDraftSnapshot(existing.sessionId, prompt);
        await client.selectSession(existing.sessionId);
        if (client.activeSessionId.value !== existing.sessionId) throw new Error('看板会话未打开，请从看板继续任务');
        return { sessionId: existing.sessionId, prompt };
      }
      const currentSessionId = client.activeSessionId.value;
      const currentWorkspaceId = client.activeWorkspaceId.value;
      const target = await workspace.resolveWorkspace(() => client.activeSessionId.value === currentSessionId && client.activeWorkspaceId.value === currentWorkspaceId);
      if (!target) throw new Error('未能准备看板任务目录');
      if (client.activeSessionId.value && client.activeSessionId.value !== currentSessionId) throw new Error('已切换会话，看板任务未打开');
      if (currentWorkspaceId !== client.activeWorkspaceId.value && client.activeWorkspaceId.value !== target.id) throw new Error('已切换项目，看板任务未打开');
      if (!boards.boardTabs.value.some(item => item.id === board.id)) throw new Error('目标看板已被删除');
      const beforeCreate = client.activeSessionId.value;
      const session = await getClientApi().createSession({
        workspaceId: target.id,
        cwd: target.root,
        title: `看板 · ${board.name}`,
        model: modelsStore().draftModel ?? modelsStore().activeDefaultModel ?? undefined,
      });
      const sourcePath = resolveLocalPath(session.cwd, `widgets/${uuid()}/index.html`);
      const prompt = `${request.prompt}\n\n这是本应用内「${board.name}」看板的小组件任务。目标看板由应用绑定，无需搜索飞书、云盘或其他外部看板。\n先确认需求和数据来源；标明来源、单位与更新时间，缺失数据明确显示未获取。生成可离线打开的独立 HTML，使用内联 CSS、数字等宽排版、响应式布局和严格 CSP，不引用外部脚本或 CDN。\n输出文件必须保存到：${sourcePath}\n请先创建该文件的父目录；本任务的辅助脚本和数据也保存在该目录。应用会在任务完成后读取这个 HTML 并展示到目标看板，后续更新仍写同一路径。若需要定时更新，使用应用提供的定时任务工具，并说明需要本地服务运行；不要自行安装系统级定时任务。`;
      boards.tasks.value.push({ sessionId: session.id, boardId: board.id, sourcePath, title: request.prompt.trim().slice(0, 60) || '看板小组件' });
      if (boards.storageError.value) throw new Error(boards.storageError.value);
      persistComposerDraftSnapshot(session.id, prompt);
      if (client.activeSessionId.value !== beforeCreate) throw new Error('已切换会话，可从看板继续刚创建的任务');
      await client.selectSession(session.id);
      if (client.activeSessionId.value !== session.id) throw new Error('看板会话未打开，请从看板继续任务');
      return { sessionId: session.id, prompt };
    } finally {
      creating.value = false;
    }
  }

  async function check(task: DashboardTask, knownSession?: AppSession): Promise<void> {
    if (checking.has(task.sessionId)) return;
    checking.add(task.sessionId);
    try {
      const session = knownSession ?? await getClientApi().getSession(task.sessionId);
      if (session.busy || session.mainTurnActive) return;
      if (session.lastTurnReason === 'failed' || session.lastTurnReason === 'cancelled') {
        throw new Error(session.lastTurnReason === 'failed' ? '任务失败，请打开会话查看原因' : '任务已停止，可打开会话继续');
      }
      if (session.lastTurnReason !== 'completed') return;
      const file = await getClientApi().readFile(task.sessionId, { path: task.sourcePath, length: 10_485_760 });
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

  async function loadFileHtml(path: string, sessionId?: string): Promise<string | null> {
    const file = sessionId ? await getClientApi().readFile(sessionId, { path, length: 10_485_760 }) : await client.readFileContent(path);
    if (!file || file.isBinary || file.truncated || file.encoding !== 'utf-8') return null;
    return file.content;
  }

  return { create, check, creating, loadFileHtml };
}
