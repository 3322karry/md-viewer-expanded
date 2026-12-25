import {
  REMOTE_MARKDOWN_MAX_BYTES,
  REMOTE_MARKDOWN_MAX_REDIRECTS,
  REMOTE_MARKDOWN_TIMEOUT_MS,
  RemoteMarkdownError,
  normalizeRemoteMarkdownUrl,
  remoteMarkdownErrorInfo,
  type RemoteMarkdownDocument,
  type RemoteMarkdownErrorCode,
  type RemoteMarkdownFetchResult,
} from '../shared/remoteMarkdown'

type RemoteFetch = (input: string, init: RequestInit) => Promise<Response>

export interface FetchRemoteMarkdownOptions {
  fetchImpl?: RemoteFetch
  timeoutMs?: number
  maxBytes?: number
  maxRedirects?: number
}

const ACCEPTED_MIME_TYPES = new Set([
  'text/markdown',
  'text/x-markdown',
  'text/plain',
  'application/x-markdown',
  'application/markdown',
  'application/x-md',
  'application/octet-stream',
])

function defaultRemoteFetch(input: string, init: RequestInit): Promise<Response> {
  // 使用主进程 Node 的 fetch：其 manual 重定向模式会返回 3xx 响应，便于逐跳校验协议。
  // Electron net.fetch 在 manual 模式下会直接取消重定向请求，无法检查 Location。
  return fetch(input, init)
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

function httpErrorMessage(status: number): string {
  if (status === 401 || status === 403) return `无权访问该远程文件（HTTP ${status}）。`
  if (status === 404) return '远程文件不存在（HTTP 404）。'
  if (status === 429) return '远程服务器请求过于频繁（HTTP 429），请稍后重试。'
  if (status >= 500) return `远程服务器暂时不可用（HTTP ${status}）。`
  return `请求失败（HTTP ${status}）。`
}

function decodeContent(bytes: Uint8Array, contentType: string): string {
  const charset = /charset\s*=\s*"?([^";\s]+)/i.exec(contentType)?.[1]?.toLowerCase()
  let decoder: TextDecoder
  try {
    decoder = new TextDecoder(charset || 'utf-8')
  } catch {
    decoder = new TextDecoder('utf-8')
  }
  return decoder.decode(bytes).replace(/^\uFEFF/, '')
}

async function readResponseBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declaredLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw new RemoteMarkdownError('TOO_LARGE', `远程文件超过 ${Math.round(maxBytes / 1024 / 1024)} MiB 的在线查看上限。`)
  }

  const reader = response.body?.getReader()
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > maxBytes) {
      throw new RemoteMarkdownError('TOO_LARGE', `远程文件超过 ${Math.round(maxBytes / 1024 / 1024)} MiB 的在线查看上限。`)
    }
    return bytes
  }

  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      throw new RemoteMarkdownError('TOO_LARGE', `远程文件超过 ${Math.round(maxBytes / 1024 / 1024)} MiB 的在线查看上限。`)
    }
    chunks.push(value)
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/**
 * 在主进程读取远程 Markdown。仅允许 http/https；逐跳校验重定向；限制超时与响应大小。
 * 渲染层不直接访问网络，也不把远程内容写入本地文件或工作区授权。
 */
export async function fetchRemoteMarkdown(
  rawUrl: string,
  options: FetchRemoteMarkdownOptions = {},
): Promise<RemoteMarkdownDocument> {
  const normalized = normalizeRemoteMarkdownUrl(rawUrl)
  const fetchImpl = options.fetchImpl ?? defaultRemoteFetch
  const timeoutMs = options.timeoutMs ?? REMOTE_MARKDOWN_TIMEOUT_MS
  const maxBytes = options.maxBytes ?? REMOTE_MARKDOWN_MAX_BYTES
  const maxRedirects = options.maxRedirects ?? REMOTE_MARKDOWN_MAX_REDIRECTS

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  const networkFailure = (error: unknown): RemoteMarkdownError => {
    if (error instanceof RemoteMarkdownError) return error
    if (timedOut) {
      return new RemoteMarkdownError('TIMEOUT', `请求超时（${Math.round(timeoutMs / 1000)} 秒），请检查网络或稍后重试。`)
    }
    const detail = error instanceof Error && error.message ? `：${error.message}` : ''
    return new RemoteMarkdownError('FETCH_FAILED', `无法获取远程文件${detail}`)
  }

  try {
    let currentUrl = normalized.fetchUrl
    let response: Response | undefined

    for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
      try {
        response = await fetchImpl(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          cache: 'no-store',
          signal: controller.signal,
          headers: {
            Accept: 'text/markdown, text/plain;q=0.9, */*;q=0.1',
            'User-Agent': 'MD-Viewer/2.9.0',
          },
        })
      } catch (error) {
        throw networkFailure(error)
      }

      if (!isRedirectStatus(response.status)) break
      const location = response.headers.get('location')
      await response.body?.cancel().catch(() => undefined)
      if (!location) {
        throw new RemoteMarkdownError('REDIRECT_WITHOUT_LOCATION', '远程服务器返回了无效的重定向（缺少 Location）。')
      }
      if (redirects === maxRedirects) {
        throw new RemoteMarkdownError('TOO_MANY_REDIRECTS', `重定向次数超过上限（${maxRedirects} 次）。`)
      }
      let next: URL
      try {
        next = new URL(location, currentUrl)
      } catch {
        throw new RemoteMarkdownError('INVALID_URL', '远程服务器返回了无效的重定向地址。')
      }
      if (next.protocol !== 'http:' && next.protocol !== 'https:') {
        throw new RemoteMarkdownError('UNSUPPORTED_PROTOCOL', '远程服务器尝试重定向到不支持的协议，已拒绝。')
      }
      if (next.username || next.password) {
        throw new RemoteMarkdownError('URL_HAS_CREDENTIALS', '远程重定向地址包含凭据，已拒绝。')
      }
      next.hash = ''
      currentUrl = next.href
      response = undefined
    }

    if (!response) {
      throw new RemoteMarkdownError('TOO_MANY_REDIRECTS', '远程服务器没有返回可读取的内容。')
    }

    if (response.status < 200 || response.status >= 300) {
      await response.body?.cancel().catch(() => undefined)
      throw new RemoteMarkdownError('HTTP_ERROR', httpErrorMessage(response.status))
    }

    const rawContentType = response.headers.get('content-type') || ''
    const mimeType = rawContentType.split(';')[0].trim().toLowerCase()
    if (mimeType === 'text/html' || mimeType === 'application/xhtml+xml') {
      await response.body?.cancel().catch(() => undefined)
      throw new RemoteMarkdownError(
        'HTML_RESPONSE',
        '该 URL 返回的是 HTML 网页，而不是 Markdown 原文。请使用 Raw 链接；GitHub 文件页面链接会自动转换。',
      )
    }
    if (mimeType && !ACCEPTED_MIME_TYPES.has(mimeType) && !mimeType.startsWith('text/')) {
      await response.body?.cancel().catch(() => undefined)
      throw new RemoteMarkdownError('UNSUPPORTED_CONTENT_TYPE', `该 URL 返回的不是文本内容（${mimeType}），无法作为 Markdown 查看。`)
    }

    let bytes: Uint8Array
    try {
      bytes = await readResponseBytes(response, maxBytes)
    } catch (error) {
      throw networkFailure(error)
    }

    if (bytes.includes(0)) {
      throw new RemoteMarkdownError('BINARY_RESPONSE', '远程内容看起来是二进制文件，无法作为 Markdown 查看。')
    }

    const content = decodeContent(bytes, rawContentType)
    if (!content.trim()) {
      throw new RemoteMarkdownError('EMPTY_RESPONSE', '远程文件为空。')
    }
    if (/^\s*(?:<!doctype\s+html|<html\b|<head\b|<body\b)/i.test(content.slice(0, 2048))) {
      throw new RemoteMarkdownError(
        'HTML_RESPONSE',
        '该 URL 返回的是 HTML 网页，而不是 Markdown 原文。请使用 Raw 链接；GitHub 文件页面链接会自动转换。',
      )
    }

    return {
      requestedUrl: normalized.requestedUrl,
      url: currentUrl,
      name: normalized.name,
      content,
      contentType: mimeType || 'text/plain',
      fetchedAt: Date.now(),
    }
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchRemoteMarkdownResult(rawUrl: string): Promise<RemoteMarkdownFetchResult> {
  try {
    return { ok: true, document: await fetchRemoteMarkdown(rawUrl) }
  } catch (error) {
    return { ok: false, error: remoteMarkdownErrorInfo(error) }
  }
}

export type { RemoteMarkdownErrorCode }
