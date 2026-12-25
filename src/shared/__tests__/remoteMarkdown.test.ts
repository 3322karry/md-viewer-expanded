import { describe, expect, it } from 'vitest'
import {
  normalizeRemoteMarkdownUrl,
  remoteMarkdownErrorInfo,
  resolveRemoteMarkdownReference,
  RemoteMarkdownError,
} from '../remoteMarkdown'

describe('normalizeRemoteMarkdownUrl', () => {
  it('规范化 Raw URL，去掉片段并保留查询参数', () => {
    const result = normalizeRemoteMarkdownUrl('  https://example.com/docs/README.md?token=abc#install  ')
    expect(result).toEqual({
      requestedUrl: 'https://example.com/docs/README.md?token=abc',
      fetchUrl: 'https://example.com/docs/README.md?token=abc',
      name: 'README.md',
    })
  })

  it('省略协议时补全 https', () => {
    expect(normalizeRemoteMarkdownUrl('example.com/docs/Guide.md').fetchUrl).toBe('https://example.com/docs/Guide.md')
    expect(normalizeRemoteMarkdownUrl('//example.com/a.md').fetchUrl).toBe('https://example.com/a.md')
  })

  it('把 GitHub 文件页面链接转换为 Raw 地址', () => {
    const result = normalizeRemoteMarkdownUrl('https://github.com/owner/repo/blob/main/docs/%E6%8C%87%E5%8D%97.md?plain=1#L2')
    expect(result.fetchUrl).toBe('https://github.com/owner/repo/raw/main/docs/%E6%8C%87%E5%8D%97.md')
    expect(result.requestedUrl).toBe('https://github.com/owner/repo/blob/main/docs/%E6%8C%87%E5%8D%97.md?plain=1')
    expect(result.name).toBe('指南.md')
  })

  it('支持 github.com/raw 形式并保留其他查询参数', () => {
    const result = normalizeRemoteMarkdownUrl('https://www.github.com/owner/repo/raw/v1/README.md?token=x&plain=1')
    expect(result.fetchUrl).toBe('https://github.com/owner/repo/raw/v1/README.md?token=x')
  })

  it('GitHub 分支名包含斜杠时保留完整路径，交给 GitHub 解析 ref', () => {
    const result = normalizeRemoteMarkdownUrl('https://github.com/owner/repo/blob/feature/remote-md/docs/README.md')
    expect(result.fetchUrl).toBe('https://github.com/owner/repo/raw/feature/remote-md/docs/README.md')
  })

  it('无文件名路径时回退到主机名', () => {
    expect(normalizeRemoteMarkdownUrl('https://example.com/').name).toBe('example.com')
  })

  it.each([
    ['', 'EMPTY_URL'],
    ['ftp://example.com/README.md', 'UNSUPPORTED_PROTOCOL'],
    ['file:///tmp/README.md', 'UNSUPPORTED_PROTOCOL'],
    ['javascript:alert(1)', 'UNSUPPORTED_PROTOCOL'],
    ['https://user:pass@example.com/README.md', 'URL_HAS_CREDENTIALS'],
    ['https://example.com/README.md\nX-Test: 1', 'INVALID_URL'],
  ])('拒绝无效或不安全地址 %j', (input, code) => {
    try {
      normalizeRemoteMarkdownUrl(input)
      throw new Error('expected failure')
    } catch (error) {
      expect(error).toBeInstanceOf(RemoteMarkdownError)
      expect((error as RemoteMarkdownError).code).toBe(code)
    }
  })
})

describe('resolveRemoteMarkdownReference', () => {
  const base = 'https://example.com/docs/guide/README.md?token=1'

  it('解析相对路径、根路径与绝对 http(s) 链接', () => {
    expect(resolveRemoteMarkdownReference(base, './next.md')).toBe('https://example.com/docs/guide/next.md')
    expect(resolveRemoteMarkdownReference(base, '../index.md#top')).toBe('https://example.com/docs/index.md')
    expect(resolveRemoteMarkdownReference(base, '/root/file.md')).toBe('https://example.com/root/file.md')
    expect(resolveRemoteMarkdownReference(base, 'https://cdn.example.com/a.md#x')).toBe('https://cdn.example.com/a.md')
  })

  it('忽略或拒绝非网络引用', () => {
    expect(resolveRemoteMarkdownReference(base, '#heading')).toBeNull()
    expect(resolveRemoteMarkdownReference(base, 'wiki:Note')).toBeNull()
    expect(resolveRemoteMarkdownReference(base, 'mailto:a@example.com')).toBeNull()
    expect(resolveRemoteMarkdownReference(base, 'file:///etc/passwd')).toBeNull()
    expect(resolveRemoteMarkdownReference(base, 'javascript:alert(1)')).toBeNull()
    expect(resolveRemoteMarkdownReference(base, 'data:image/png;base64,AA==')).toBeNull()
    expect(resolveRemoteMarkdownReference('ftp://example.com/a.md', 'b.md')).toBeNull()
  })
})

describe('remoteMarkdownErrorInfo', () => {
  it('保留领域错误 code 与消息', () => {
    expect(remoteMarkdownErrorInfo(new RemoteMarkdownError('TIMEOUT', '超时'))).toEqual({ code: 'TIMEOUT', message: '超时' })
    expect(remoteMarkdownErrorInfo(new Error('boom'))).toEqual({ code: 'FETCH_FAILED', message: '读取失败：boom' })
    expect(remoteMarkdownErrorInfo('x')).toEqual({ code: 'FETCH_FAILED', message: '读取失败：未知错误' })
  })
})
