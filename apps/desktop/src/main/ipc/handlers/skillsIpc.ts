import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { join } from 'node:path';
import { resolveKimiHome } from '@moonshot-ai/kimi-code-sdk';
import { createGithubSkillInstaller, readSkillDocument } from '../../system/github-skills';
import { IPC } from '../ipc-channels';
import { isMainRendererSender } from '../sender';

function assertMainWindow(event: IpcMainInvokeEvent): void {
  if (!isMainRendererSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('Skill installation is only available to the main window');
  }
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} must be a non-empty string`);
  return value;
}

export function registerSkillsIpc(): void {
  const skillsRoot = join(resolveKimiHome(), 'skills');
  const installer = createGithubSkillInstaller({ skillsRoot });
  ipcMain.handle(IPC.skillsRoot, (event) => {
    assertMainWindow(event);
    return skillsRoot;
  });
  ipcMain.handle(IPC.skillsInspect, (event, source: unknown) => {
    assertMainWindow(event);
    return installer.inspect(requireString(source, 'source'));
  });
  ipcMain.handle(IPC.skillsInstall, (event, inspectionId: unknown, dirs: unknown) => {
    assertMainWindow(event);
    if (!Array.isArray(dirs) || dirs.length === 0 || !dirs.every((dir) => typeof dir === 'string')) {
      throw new Error('dirs must be a non-empty string array');
    }
    return installer.install(requireString(inspectionId, 'inspectionId'), dirs);
  });
  ipcMain.handle(IPC.skillsReadDocument, (event, path: unknown) => {
    assertMainWindow(event);
    return readSkillDocument(requireString(path, 'path'));
  });
  ipcMain.handle(IPC.skillsRemove, (event, skillDir: unknown) => {
    assertMainWindow(event);
    return installer.remove(requireString(skillDir, 'skillDir'));
  });
}
