import { registerWidgetIpc } from '../window/widget-windows';
import { registerBrowserIpc } from './handlers/browserIpc';
import { registerReleaseIpc } from './handlers/releaseIpc';
import { registerSystemTerminalIpc } from './handlers/systemTerminalIpc';
import { registerWindowShellIpc } from './handlers/windowShellIpc';
import { registerSkillsIpc } from './handlers/skillsIpc';
import { registerMcpMarketIpc } from './handlers/mcpMarketIpc';

export function registerIpcHandlers(): void {
  registerWindowShellIpc();
  registerWidgetIpc();
  registerReleaseIpc();
  registerSystemTerminalIpc();
  registerBrowserIpc();
  registerSkillsIpc();
  registerMcpMarketIpc();
}
