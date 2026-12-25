import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BrowserWindow, ipcMain } from 'electron'
import { registerRemoteMarkdownHandlers } from '../ipc/remoteMarkdownHandlers'
import { fetchRemoteMarkdownResult } from '../remoteMarkdown'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { fromWebContents: vi.fn() },
}))
vi.mock('../remoteMarkdown', () => ({ fetchRemoteMarkdownResult: vi.fn() }))

function fetchHandler(): (event: any, input: string) => Promise<any> {
  const handler = vi.mocked(ipcMain.handle).mock.calls.find(([name]) => name === 'remoteMarkdown:fetch')?.[1]
  if (!handler) throw new Error('Missing remoteMarkdown:fetch handler')
  return handler as (event: any, input: string) => Promise<any>
}

describe('registerRemoteMarkdownHandlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    registerRemoteMarkdownHandlers({} as any)
  })

  it('通过发起请求的存活窗口读取 URL 并返回结果', async () => {
    vi.mocked(BrowserWindow.fromWebContents).mockReturnValue({ isDestroyed: () => false } as any)
    vi.mocked(fetchRemoteMarkdownResult).mockResolvedValue({
      ok: true,
      document: {
        requestedUrl: 'https://example.com/README.md',
        url: 'https://example.com/README.md',
        name: 'README.md',
        content: '# Remote',
        contentType: 'text/markdown',
        fetchedAt: 1,
      },
    })
    const event = { sender: {} }
    const result = await fetchHandler()(event, 'https://example.com/README.md')
    expect(fetchRemoteMarkdownResult).toHaveBeenCalledWith('https://example.com/README.md')
    expect(result).toMatchObject({ ok: true, document: { content: '# Remote' } })
  })

  it('无效或已销毁的窗口不发起网络请求', async () => {
    const event = { sender: {} }
    vi.mocked(BrowserWindow.fromWebContents).mockReturnValue(null)
    await expect(fetchHandler()(event, 'https://example.com/a.md')).rejects.toThrow('无法识别当前窗口')

    vi.mocked(BrowserWindow.fromWebContents).mockReturnValue({ isDestroyed: () => true } as any)
    await expect(fetchHandler()(event, 'https://example.com/a.md')).rejects.toThrow('无法识别当前窗口')
    expect(fetchRemoteMarkdownResult).not.toHaveBeenCalled()
  })
})
