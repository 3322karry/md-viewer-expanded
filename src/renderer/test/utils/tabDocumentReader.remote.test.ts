import { afterEach, describe, expect, it, vi } from 'vitest'
import { readTabPreviewContent } from '../../src/utils/tabDocumentReader'
import type { Tab } from '../../src/components/TabBar'

const remoteTab = (overrides: Partial<Tab> = {}): Tab => ({
  id: 'remote-1',
  file: { name: 'README.md', path: 'https://example.com/README.md', isDirectory: false },
  content: null,
  linkedReadOnly: true,
  remoteUrl: 'https://example.com/README.md',
  remoteRequestedUrl: 'https://github.com/owner/repo/blob/main/README.md',
  ...overrides,
})

describe('readTabPreviewContent - 在线 Markdown', () => {
  afterEach(() => {
    delete (window as any).api
  })

  it('在线标签通过主进程桥接重新读取，不依赖本地链接许可', async () => {
    const fetchRemoteMarkdown = vi.fn().mockResolvedValue({
      ok: true,
      document: {
        requestedUrl: 'https://github.com/owner/repo/blob/main/README.md',
        url: 'https://raw.githubusercontent.com/owner/repo/main/README.md',
        name: 'README.md',
        content: '# 在线正文',
        contentType: 'text/markdown',
        fetchedAt: 1,
      },
    })
    ;(window as any).api = { fetchRemoteMarkdown }

    await expect(readTabPreviewContent(remoteTab(), true)).resolves.toBe('# 在线正文')
    expect(fetchRemoteMarkdown).toHaveBeenCalledWith('https://example.com/README.md')
  })

  it('把主进程的结构化错误转换为可见异常', async () => {
    ;(window as any).api = {
      fetchRemoteMarkdown: vi.fn().mockResolvedValue({
        ok: false,
        error: { code: 'HTTP_ERROR', message: '远程文件不存在（HTTP 404）。' },
      }),
    }
    await expect(readTabPreviewContent(remoteTab())).rejects.toThrow('远程文件不存在（HTTP 404）。')
  })

  it('旧版 preload 缺少桥接时给出重启提示', async () => {
    ;(window as any).api = {}
    await expect(readTabPreviewContent(remoteTab())).rejects.toThrow('当前版本不支持 URL 读取')
  })
})
