import { useEffect, useRef, useState } from 'react'
import './MoveToDialog.css'
import './RemoteMarkdownDialog.css'

interface RemoteMarkdownDialogProps {
  onOpen: (url: string) => Promise<void>
  onClose: () => void
}

/**
 * 从 URL 查看 Markdown 的输入弹窗。
 * 网络读取由父级通过主进程 IPC 完成；弹窗只负责输入、忙碌态与错误展示。
 */
export function RemoteMarkdownDialog({ onOpen, onClose }: RemoteMarkdownDialogProps): JSX.Element {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const submittingRef = useRef(false)

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    inputRef.current?.focus()
    return () => {
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  const close = (): void => {
    if (submittingRef.current) return
    onClose()
  }

  const submit = (): void => {
    const value = url.trim()
    if (submittingRef.current) return
    if (!value) {
      setError('请输入 Markdown 文件的 URL。')
      inputRef.current?.focus()
      return
    }
    submittingRef.current = true
    setBusy(true)
    setError('')
    void onOpen(value).then(() => {
      submittingRef.current = false
      onClose()
    }).catch((cause: unknown) => {
      submittingRef.current = false
      setBusy(false)
      setError(cause instanceof Error ? cause.message : '无法打开该 URL，请检查地址后重试。')
    })
  }

  return (
    <div
      className="move-to-overlay remote-md-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape' && !submittingRef.current) {
          event.preventDefault()
          onClose()
        }
        if (event.key === 'Tab') {
          const elements = [...event.currentTarget.querySelectorAll<HTMLElement>('input:not([disabled]), button:not([disabled])')]
          if (event.shiftKey && document.activeElement === elements[0]) {
            event.preventDefault()
            elements.at(-1)?.focus()
          } else if (!event.shiftKey && document.activeElement === elements.at(-1)) {
            event.preventDefault()
            elements[0]?.focus()
          }
        }
      }}
    >
      <form
        className="move-to-dialog remote-md-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="remote-md-title"
        aria-describedby="remote-md-description"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <div className="move-to-header">
          <h2 id="remote-md-title">从 URL 查看 Markdown</h2>
          <button type="button" className="move-to-close" onClick={close} disabled={busy} aria-label="关闭 URL 查看弹窗">×</button>
        </div>
        <div className="remote-md-body">
          <p id="remote-md-description" className="remote-md-description">
            输入 Markdown 文件的 HTTP(S) 地址。GitHub 文件页面链接会自动转换为 Raw 地址；内容仅作只读临时预览，不会写入本地文件。
          </p>
          <label className="remote-md-label" htmlFor="remote-md-url">Markdown URL</label>
          <input
            id="remote-md-url"
            ref={inputRef}
            className="remote-md-input"
            type="url"
            inputMode="url"
            value={url}
            onChange={(event) => {
              setUrl(event.target.value)
              if (error) setError('')
            }}
            placeholder="https://raw.githubusercontent.com/user/repo/main/README.md"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            disabled={busy}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'remote-md-error remote-md-hint' : 'remote-md-hint'}
          />
          <p id="remote-md-hint" className="remote-md-hint">
            支持直接 Raw 链接；上限 10 MiB，20 秒超时。需要 http/https，不能包含用户名或密码。
          </p>
          {error && <div id="remote-md-error" role="alert" className="browser-action-error remote-md-error">{error}</div>}
        </div>
        <div className="move-to-footer">
          <span className="move-to-target">在线只读 · 临时标签</span>
          <div className="move-to-actions">
            <button className="move-to-btn" type="button" disabled={busy} onClick={close}>取消</button>
            <button className="move-to-btn primary" type="submit" disabled={busy || !url.trim()}>{busy ? '获取中…' : '打开'}</button>
          </div>
        </div>
      </form>
    </div>
  )
}
