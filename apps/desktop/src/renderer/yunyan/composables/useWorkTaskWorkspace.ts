import { useKimiWebClient } from '@moonshot-ai/app-client/client';
import { useWorkspaceViews } from '@moonshot-ai/app-client/composables';
import type { WorkspaceView } from '@moonshot-ai/app-core/client/types';
import { workspaceRootKey } from '@moonshot-ai/app-core/lib';

export const taskWorkspaceName = '默认任务';

export function workTaskDirectory(mode?: 'pathOnly'): Promise<string> {
  const bridge = (window as Window & { kimiDesktop?: { ensureWorkTaskDirectory: (mode?: 'pathOnly') => Promise<string> } }).kimiDesktop;
  if (!bridge?.ensureWorkTaskDirectory) throw new Error('无需选择项目的 Work 对话需要新版桌面应用，请重启应用后重试。');
  return bridge.ensureWorkTaskDirectory(mode);
}

export function workTaskGroupKey(workspace: Pick<WorkspaceView, 'hostId' | 'name' | 'root' | 'additionalDirs'>): string | undefined {
  if (workspace.hostId !== undefined || workspace.name !== taskWorkspaceName || workspace.additionalDirs.length) return undefined;
  const key = workspaceRootKey(workspace.root);
  return key.endsWith('/work/tasks') ? key : undefined;
}

export function useWorkTaskWorkspace() {
  const client = useKimiWebClient();
  const { activeWorkspaceId, workspacesView } = useWorkspaceViews();
  async function resolveWorkspace(isCurrent: () => boolean) {
    const root = await workTaskDirectory();
    if (!isCurrent()) return undefined;
    const key = workspaceRootKey(root);
    const existing = workspacesView.value.find((workspace) => workspace.hostId === undefined && workspaceRootKey(workspace.root) === key);
    return existing ?? client.createWorkspace({ paths: [root], name: taskWorkspaceName });
  }
  async function prepare(isCurrent: () => boolean): Promise<boolean> {
    if (client.activeSessionId.value || activeWorkspaceId.value) return true;
    const workspace = await resolveWorkspace(() => isCurrent() && !client.activeSessionId.value && !activeWorkspaceId.value);
    if (workspace && isCurrent()) client.openWorkspaceDraft(workspace.id, { entry: 'newChat' });
    if (!workspace || !isCurrent() || client.activeSessionId.value || activeWorkspaceId.value !== workspace.id) return false;
    await client.ensureWorkspaceTrust(workspace.id, { background: false });
    return isCurrent() && !client.activeSessionId.value && activeWorkspaceId.value === workspace.id && client.activeWorkspaceTrust.value === true;
  }
  return { prepare, resolveWorkspace };
}
