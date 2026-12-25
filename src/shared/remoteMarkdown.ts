export const REMOTE_MARKDOWN_MAX_BYTES = 10 * 1024 * 1024
export const REMOTE_MARKDOWN_TIMEOUT_MS = 20_000
export const REMOTE_MARKDOWN_MAX_REDIRECTS = 5

export type RemoteMarkdownErrorCode =
  | 'EMPTY_URL'
  | 'INVALID_URL'
  | 'UNSUPPORTED_PROTOCOL'
  | 'URL_HAS_CREDENTIALS'
  | 'FETCH_FAILED'
  | 'TIMEOUT'
  | 'TOO_MANY_REDIRECTS'
  | 'REDIRECT_WITHOUT_LOCATION'
  | 'HTTP_ERROR'
  | 'UNSUPPORTED_CONTENT_TYPE'
  | 'HTML_RESPONSE'
  | 'BINARY_RESPONSE'
  | 'TOO_LARGE'
  | 'EMPTY_RESPONSE'

export class RemoteMarkdownError extends Error {
  readonly code: RemoteMarkdownErrorCode

  constructor(code: RemoteMarkdownErrorCode, message: string) {
    super(message)
    this.name = 'RemoteMarkdownError'
    this.code = code
  }
}

export interface RemoteMarkdownDocument {
  /** 用户输入并规范化后的地址（保留在标签说明中）。 */
  requestedUrl: string
  /** 实际请求并跟随重定向后的 http(s) 地址，用于刷新与解析相对链接。 */
  url: string
  name: string
  content: string
  contentType: string
  fetchedAt: number
}

export type RemoteMarkdownFetchResult =
  | { ok: true; document: RemoteMarkdownDocument }
  | { ok: false; error: { code: RemoteMarkdownErrorCode; message: string } }

export interface NormalizedRemoteMarkdownUrl {
  requestedUrl: string
  fetchUrl: string
  name: string
}

function githubBlobToRaw(url: URL): URL {
  const host = url.hostname.toLowerCase()
  if (host !== 'github.com' && host !== 'www.github.com') return url
  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length < 5 || (segments[2] !== 'blob' && segments[2] !== 'raw')) return url
  // 保留 github.com 的 /raw/ 路由，让 GitHub 自行解析 ref；
  // 这样分支名包含 "/" 时也不会被错误拆分。随后 302 到 raw.githubusercontent.com。
  const raw = new URL(url.href)
  raw.hostname = 'github.com'
  raw.pathname = `/${segments[0]}/${segments[1]}/raw/${segments.slice(3).join('/')}`
  raw.search = url.search
  raw.searchParams.delete('plain')
  return raw
}

function decodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function safeTabName(value: string): string {
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (!cleaned) return ''
  return cleaned.length > 120 ? `${cleaned.slice(0, 117)}…` : cleaned
}

function deriveRemoteMarkdownName(urls: URL[]): string {
  for (const url of urls) {
    const segments = url.pathname.split('/').filter(Boolean)
    const last = segments[segments.length - 1]
    if (!last) continue
    const name = safeTabName(decodePathSegment(last))
    if (name) return name
  }
  for (const url of urls) {
    const name = safeTabName(url.hostname)
    if (name) return name
  }
  return '远程文档'
}

/**
 * 规范化用户输入的 URL。省略协议时补 https；GitHub 文件页面链接自动转换为 Raw 地址。
 * 仅允许无内嵌凭据的 http/https 地址。
 */
export function normalizeRemoteMarkdownUrl(input: string): NormalizedRemoteMarkdownUrl {
  if (typeof input !== 'string' || !input.trim()) {
    throw new RemoteMarkdownError('EMPTY_URL', '请输入 Markdown 文件的 URL。')
  }
  const trimmed = input.trim()
  if (trimmed.length > 8192) {
    throw new RemoteMarkdownError('INVALID_URL', 'URL 过长，请检查后重试。')
  }
  if (/[\r\n]/.test(trimmed)) {
    throw new RemoteMarkdownError('INVALID_URL', 'URL 不能包含换行符。')
  }

  let candidate = trimmed
  if (candidate.startsWith('//')) candidate = `https:${candidate}`
  else if (!/^[a-z][a-z0-9+.-]*:/i.test(candidate)) candidate = `https://${candidate}`

  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    throw new RemoteMarkdownError('INVALID_URL', 'URL 格式无效，请输入完整的 http(s) 地址。')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new RemoteMarkdownError('UNSUPPORTED_PROTOCOL', '只支持 http/https 地址，无法读取本地路径或其他协议。')
  }
  if (parsed.username || parsed.password) {
    throw new RemoteMarkdownError('URL_HAS_CREDENTIALS', 'URL 不能包含用户名或密码，请使用不含凭据的地址。')
  }
  if (!parsed.hostname) {
    throw new RemoteMarkdownError('INVALID_URL', 'URL 缺少主机名。')
  }
  parsed.hash = ''

  const fetchUrl = githubBlobToRaw(parsed)
  fetchUrl.hash = ''
  const requestedUrl = parsed.href
  return {
    requestedUrl,
    fetchUrl: fetchUrl.href,
    name: deriveRemoteMarkdownName([fetchUrl, parsed]),
  }
}

/**
 * 将文档内的相对引用解析为可请求的 http(s) 地址。
 * 锚点、Wiki 链接、mailto 等非网络引用返回 null。
 */
export function resolveRemoteMarkdownReference(baseUrl: string, reference: string): string | null {
  if (typeof reference !== 'string') return null
  const trimmed = reference.trim()
  if (!trimmed || trimmed.startsWith('#')) return null
  if (/^(?:wiki|mailto|tel|javascript|data|file|local-image):/i.test(trimmed)) return null
  let base: URL
  try {
    base = new URL(baseUrl)
  } catch {
    return null
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') return null
  try {
    const resolved = new URL(trimmed, base)
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null
    resolved.hash = ''
    return resolved.href
  } catch {
    return null
  }
}

export function isRemoteMarkdownUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value)
}

export function remoteMarkdownErrorInfo(error: unknown): { code: RemoteMarkdownErrorCode; message: string } {
  if (error instanceof RemoteMarkdownError) return { code: error.code, message: error.message }
  if (error instanceof Error) return { code: 'FETCH_FAILED', message: `读取失败：${error.message}` }
  return { code: 'FETCH_FAILED', message: '读取失败：未知错误' }
}
