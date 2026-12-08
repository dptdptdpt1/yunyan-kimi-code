// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { useWorkTaskWorkspace } from './useWorkTaskWorkspace';

const mocks = vi.hoisted(() => ({
  directory: vi.fn(),
  client: {
    activeSessionId: { value: '' }, activeWorkspaceId: { value: null as string | null }, activeWorkspaceTrust: { value: undefined as boolean | undefined },
    workspacesView: { value: [] as Array<{ id: string; root: string; hostId?: string }> },
    openWorkspaceDraft: vi.fn(), createWorkspace: vi.fn(), ensureWorkspaceTrust: vi.fn(),
  },
}));
vi.mock('@moonshot-ai/app-client/client', () => ({ useKimiWebClient: () => mocks.client }));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.client.activeSessionId.value = '';
  mocks.client.workspacesView.value = [];
  mocks.client.openWorkspaceDraft.mockImplementation((id: string) => { mocks.client.activeWorkspaceId.value = id; return true; });
  mocks.client.activeWorkspaceId.value = null;
  mocks.client.activeWorkspaceTrust.value = undefined;
  mocks.directory.mockResolvedValue('/app-data/work/tasks');
  Object.defineProperty(window, 'kimiDesktop', { configurable: true, value: { ensureWorkTaskDirectory: mocks.directory } });
  mocks.client.createWorkspace.mockImplementation(async () => {
    mocks.client.activeWorkspaceId.value = 'default-tasks';
    return { id: 'default-tasks' };
  });
  mocks.client.ensureWorkspaceTrust.mockImplementation(async () => { mocks.client.activeWorkspaceTrust.value = true; });
});
it('prepares an application-managed folder without asking the user to select a project', async () => {
  expect(await useWorkTaskWorkspace().prepare(() => true)).toBe(true);
  expect(mocks.client.createWorkspace).toHaveBeenCalledExactlyOnceWith({ paths: ['/app-data/work/tasks'], name: '默认任务' });
  expect(mocks.client.ensureWorkspaceTrust).toHaveBeenCalledExactlyOnceWith('default-tasks', { background: false });
});
it.each(['session', 'workspace'])('preserves an existing %s without creating a default folder', async (scope) => {
  if (scope === 'session') mocks.client.activeSessionId.value = 'session';
  else mocks.client.activeWorkspaceId.value = 'project';
  expect(await useWorkTaskWorkspace().prepare(() => true)).toBe(true);
  expect(mocks.directory).not.toHaveBeenCalled();
  expect(mocks.client.createWorkspace).not.toHaveBeenCalled();
});
it('does not create a project after the user leaves the draft', async () => {
  expect(await useWorkTaskWorkspace().prepare(() => false)).toBe(false);
  expect(mocks.client.createWorkspace).not.toHaveBeenCalled();
});
it('stops when the folder cannot be created and exposes the error', async () => {
  mocks.directory.mockRejectedValue(new Error('permission denied'));
  await expect(useWorkTaskWorkspace().prepare(() => true)).rejects.toThrow('permission denied');
  expect(mocks.client.createWorkspace).not.toHaveBeenCalled();
});
it('does not send when project registration fails or folder trust is declined', async () => {
  mocks.client.createWorkspace.mockResolvedValueOnce(undefined);
  expect(await useWorkTaskWorkspace().prepare(() => true)).toBe(false);
  expect(mocks.client.ensureWorkspaceTrust).not.toHaveBeenCalled();
  mocks.client.ensureWorkspaceTrust.mockImplementationOnce(async () => { mocks.client.activeWorkspaceTrust.value = false; });
  expect(await useWorkTaskWorkspace().prepare(() => true)).toBe(false);
});

it('reuses the task folder on subsequent project-free conversations', async () => {
  mocks.client.workspacesView.value = [{ id: 'default-tasks', root: '/app-data/work/tasks' }];
  expect(await useWorkTaskWorkspace().prepare(() => true)).toBe(true);
  expect(mocks.client.openWorkspaceDraft).toHaveBeenCalledWith('default-tasks', { entry: 'newChat' });
  expect(mocks.client.createWorkspace).not.toHaveBeenCalled();
});


it('keeps a project selected while the default directory request is pending', async () => {
  mocks.directory.mockImplementation(async () => {
    mocks.client.activeWorkspaceId.value = 'user-selected-project';
    return '/app-data/work/tasks';
  });
  expect(await useWorkTaskWorkspace().prepare(() => true)).toBe(false);
  expect(mocks.client.activeWorkspaceId.value).toBe('user-selected-project');
  expect(mocks.client.openWorkspaceDraft).not.toHaveBeenCalled();
  expect(mocks.client.createWorkspace).not.toHaveBeenCalled();
});
