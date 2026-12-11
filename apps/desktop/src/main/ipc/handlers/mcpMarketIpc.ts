import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { createModelScopeMcpMarket } from '../../system/modelscope-mcp';
import { IPC } from '../ipc-channels';
import { isMainRendererSender } from '../sender';

function readQuery(value: unknown): { search: string; category: string; page: number } {
  const query = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  const { search, category, page } = query;
  if (typeof search !== 'string' || typeof category !== 'string' || typeof page !== 'number' || !Number.isInteger(page) || page < 1) {
    throw new Error('MCP market query must include search, category and a positive page');
  }
  return { search, category, page };
}

function assertMainWindow(event: IpcMainInvokeEvent): void {
  if (!isMainRendererSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('MCP market is only available to the main window');
  }
}

export function registerMcpMarketIpc(): void {
  const market = createModelScopeMcpMarket();
  ipcMain.handle(IPC.mcpMarketSearch, (event, query: unknown) => {
    assertMainWindow(event);
    return market.search(readQuery(query));
  });
  ipcMain.handle(IPC.mcpMarketDetail, (event, id: unknown) => {
    assertMainWindow(event);
    if (typeof id !== 'string' || !/^@?[\w.-]+\/[\w.-]+$/.test(id)) throw new Error('MCP market id must look like owner/name');
    return market.detail(id);
  });
}
