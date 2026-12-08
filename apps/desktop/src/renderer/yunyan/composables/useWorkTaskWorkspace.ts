import { useKimiWebClient } from '@moonshot-ai/app-client/client';

export function useWorkTaskWorkspace() {
  const client = useKimiWebClient();
  async function resolveWorkspace(isCurrent: () => boolean) {
    const bridge = (window as Window & { kimiDesktop?: { ensureWorkTaskDirectory: () => Promise<string> } }).kimiDesktop;
    if (!bridge?.ensureWorkTaskDirectory) throw new Error('无需选择项目的 Work 对话需要新版桌面应用，请重启应用后重试。');
    const root = await bridge.ensureWorkTaskDirectory();
    if (!isCurrent()) return undefined;
    const existing = client.workspacesView.value.find((workspace) => workspace.hostId === undefined && workspace.root === root);
    const workspace = existing ?? await client.createWorkspace({ paths: [root], name: '默认任务' });
    return workspace;
  }
  async function prepare(isCurrent: () => boolean): Promise<boolean> {
    if (client.activeSessionId.value || client.activeWorkspaceId.value) return true;
    const workspace = await resolveWorkspace(() => isCurrent() && !client.activeSessionId.value && !client.activeWorkspaceId.value);
    if (workspace && isCurrent()) client.openWorkspaceDraft(workspace.id, { entry: 'newChat' });
    if (!workspace || !isCurrent() || client.activeSessionId.value || client.activeWorkspaceId.value !== workspace.id) return false;
    await client.ensureWorkspaceTrust(workspace.id, { background: false });
    return isCurrent() && !client.activeSessionId.value && client.activeWorkspaceId.value === workspace.id && client.activeWorkspaceTrust.value === true;
  }
  return { prepare, resolveWorkspace };
}
