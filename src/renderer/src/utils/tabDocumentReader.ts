import type { Tab } from '../components/TabBar'
import type { RendererFileDiagnosticOperation } from './diagnostics'
import { readPreviewContentWithCache } from './fileCache'

type LinkedDocumentReader = (tab: Tab) => Promise<string>
let linkedDocumentReader: LinkedDocumentReader | undefined

export function registerLinkedDocumentReader(reader: LinkedDocumentReader): () => void {
  linkedDocumentReader = reader
  return () => { if (linkedDocumentReader === reader) linkedDocumentReader = undefined }
}

async function readRemoteTabPreviewContent(tab: Tab): Promise<string> {
  if (!tab.remoteUrl) throw new Error('在线文档地址不可用，请重新从 URL 打开。')
  if (typeof window.api?.fetchRemoteMarkdown !== 'function') {
    throw new Error('当前版本不支持 URL 读取，请完全退出并重新启动 MD Viewer。')
  }
  const result = await window.api.fetchRemoteMarkdown(tab.remoteUrl)
  if (!result.ok) throw new Error(result.error.message)
  return result.document.content
}

export function readTabPreviewContent(
  tab: Tab,
  forceRefresh = false,
  diagnosticOperation?: RendererFileDiagnosticOperation,
): Promise<string> {
  if (tab.remoteUrl) return readRemoteTabPreviewContent(tab)
  if (!tab.linkedReadOnly) return readPreviewContentWithCache(tab.file.path, forceRefresh, diagnosticOperation)
  if (!linkedDocumentReader) return Promise.reject(new Error('临时文件读取许可不可用，请从来源链接重新打开。'))
  return linkedDocumentReader(tab)
}
