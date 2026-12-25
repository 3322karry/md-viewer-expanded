import { ipcMain } from 'electron'
import type { IPCContext } from './context'
import { getSenderWindow } from './senderSecurity'
import { fetchRemoteMarkdownResult } from '../remoteMarkdown'
import type { RemoteMarkdownFetchResult } from '../../shared/remoteMarkdown'

export function registerRemoteMarkdownHandlers(ctx: IPCContext): void {
  ipcMain.handle('remoteMarkdown:fetch', async (event, input: string): Promise<RemoteMarkdownFetchResult> => {
    getSenderWindow(ctx, event)
    return fetchRemoteMarkdownResult(input)
  })
}
