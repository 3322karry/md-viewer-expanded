import { describe, expect, it, vi } from 'vitest'
import { fetchRemoteMarkdown, fetchRemoteMarkdownResult } from '../remoteMarkdown'

const textHeaders = { 'content-type': 'text/plain; charset=utf-8' }

function textResponse(body: string, init: ResponseInit = {}): Response {
  return new Response(body, {
    status: 200,
    ...init,
    headers: { ...textHeaders, ...(init.headers as Record<string, string> | undefined) },
  })
}

describe('fetchRemoteMarkdown', () => {
  it('以手动重定向和 no-store 读取文本，并返回最终地址与元数据', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: '/raw/README.md' } }))
      .mockResolvedValueOnce(textResponse('\uFEFF# 远程标题\n\n正文', { headers: { 'content-type': 'text/markdown; charset=utf-8' } }))

    const doc = await fetchRemoteMarkdown('https://example.com/docs/README.md#start', { fetchImpl })

    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(fetchImpl.mock.calls[0][0]).toBe('https://example.com/docs/README.md')
    expect(fetchImpl.mock.calls[1][0]).toBe('https://example.com/raw/README.md')
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
    })
    expect(doc).toMatchObject({
      requestedUrl: 'https://example.com/docs/README.md',
      url: 'https://example.com/raw/README.md',
      name: 'README.md',
      content: '# 远程标题\n\n正文',
      contentType: 'text/markdown',
    })
    expect(typeof doc.fetchedAt).toBe('number')
  })

  it('GitHub 文件页面链接实际请求 Raw 地址', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://raw.githubusercontent.com/owner/repo/main/README.md' } }))
      .mockResolvedValueOnce(textResponse('# hi'))
    const doc = await fetchRemoteMarkdown('https://github.com/owner/repo/blob/main/README.md', { fetchImpl })
    expect(fetchImpl.mock.calls[0][0]).toBe('https://github.com/owner/repo/raw/main/README.md')
    expect(fetchImpl.mock.calls[1][0]).toBe('https://raw.githubusercontent.com/owner/repo/main/README.md')
    expect(doc.url).toBe('https://raw.githubusercontent.com/owner/repo/main/README.md')
  })

  it.each([
    ['text/html; charset=utf-8', '<html></html>', 'HTML_RESPONSE'],
    ['application/xhtml+xml', '<html></html>', 'HTML_RESPONSE'],
    ['text/plain', '<!DOCTYPE html><html><body>not raw</body></html>', 'HTML_RESPONSE'],
    ['application/json', '{"a":1}', 'UNSUPPORTED_CONTENT_TYPE'],
    ['image/png', 'not really png', 'UNSUPPORTED_CONTENT_TYPE'],
    ['application/pdf', '%PDF-1.7', 'UNSUPPORTED_CONTENT_TYPE'],
  ])('拒绝非 Markdown 响应 %s', async (contentType, body, code) => {
    const fetchImpl = vi.fn().mockResolvedValue(textResponse(body, { headers: { 'content-type': contentType } }))
    await expect(fetchRemoteMarkdown('https://example.com/file', { fetchImpl })).rejects.toMatchObject({ code })
  })

  it('拒绝包含 NUL 的二进制响应', async () => {
    const bytes = new Uint8Array([0x23, 0x20, 0x00, 0x01])
    const fetchImpl = vi.fn().mockResolvedValue(new Response(bytes, { status: 200, headers: textHeaders }))
    await expect(fetchRemoteMarkdown('https://example.com/file.md', { fetchImpl })).rejects.toMatchObject({ code: 'BINARY_RESPONSE' })
  })

  it('拒绝空文件与仅空白文件', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(textResponse(' \n\t'))
    await expect(fetchRemoteMarkdown('https://example.com/empty.md', { fetchImpl })).rejects.toMatchObject({ code: 'EMPTY_RESPONSE' })
  })

  it('content-length 超限时在读取正文前拒绝', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(textResponse('small', { headers: { ...textHeaders, 'content-length': '999' } }))
    await expect(fetchRemoteMarkdown('https://example.com/big.md', { fetchImpl, maxBytes: 10 })).rejects.toMatchObject({ code: 'TOO_LARGE' })
  })

  it('流式正文超限时中止并拒绝', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('12345'))
        controller.enqueue(new TextEncoder().encode('67890'))
        controller.close()
      },
    })
    const fetchImpl = vi.fn().mockResolvedValue(new Response(stream, { status: 200, headers: textHeaders }))
    await expect(fetchRemoteMarkdown('https://example.com/big.md', { fetchImpl, maxBytes: 6 })).rejects.toMatchObject({ code: 'TOO_LARGE' })
  })

  it('拒绝重定向到非 http(s) 协议', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: 'file:///etc/passwd' } }))
    await expect(fetchRemoteMarkdown('https://example.com/a.md', { fetchImpl })).rejects.toMatchObject({ code: 'UNSUPPORTED_PROTOCOL' })
  })

  it('超过重定向上限时拒绝', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: '/next.md' } }))
    await expect(fetchRemoteMarkdown('https://example.com/a.md', { fetchImpl, maxRedirects: 2 })).rejects.toMatchObject({ code: 'TOO_MANY_REDIRECTS' })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('缺少 Location 的重定向报错', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 302 }))
    await expect(fetchRemoteMarkdown('https://example.com/a.md', { fetchImpl })).rejects.toMatchObject({ code: 'REDIRECT_WITHOUT_LOCATION' })
  })

  it.each([
    [404, '远程文件不存在'],
    [403, '无权访问'],
    [429, '请求过于频繁'],
    [500, '暂时不可用'],
  ])('HTTP %i 返回可读错误', async (status, message) => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('error', { status }))
    await expect(fetchRemoteMarkdown('https://example.com/a.md', { fetchImpl })).rejects.toMatchObject({
      code: 'HTTP_ERROR',
      message: expect.stringContaining(message),
    })
  })

  it('超时后以 TIMEOUT 错误结束', async () => {
    const fetchImpl = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')))
    }))
    await expect(fetchRemoteMarkdown('https://example.com/slow.md', { fetchImpl, timeoutMs: 5 })).rejects.toMatchObject({ code: 'TIMEOUT' })
  })

  it('网络异常转换为 FETCH_FAILED', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('socket hang up'))
    await expect(fetchRemoteMarkdown('https://example.com/a.md', { fetchImpl })).rejects.toMatchObject({
      code: 'FETCH_FAILED',
      message: expect.stringContaining('socket hang up'),
    })
  })

  it('结果封装保留领域错误', async () => {
    const result = await fetchRemoteMarkdownResult('file:///tmp/README.md')
    expect(result).toEqual({
      ok: false,
      error: { code: 'UNSUPPORTED_PROTOCOL', message: expect.stringContaining('只支持 http/https') },
    })
  })
})
