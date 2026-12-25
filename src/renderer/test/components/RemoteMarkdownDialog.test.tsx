import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RemoteMarkdownDialog } from '../../src/components/RemoteMarkdownDialog'

describe('RemoteMarkdownDialog', () => {
  it('提交去掉首尾空格的 URL，并在成功后关闭', async () => {
    let resolveOpen: (() => void) | undefined
    const onOpen = vi.fn(() => new Promise<void>((resolve) => { resolveOpen = resolve }))
    const onClose = vi.fn()
    render(<RemoteMarkdownDialog onOpen={onOpen} onClose={onClose} />)

    const input = screen.getByLabelText('Markdown URL')
    expect(input).toHaveFocus()
    const submit = screen.getByRole('button', { name: '打开' })
    expect(submit).toBeDisabled()

    fireEvent.change(input, { target: { value: '  https://example.com/README.md  ' } })
    fireEvent.click(submit)

    expect(onOpen).toHaveBeenCalledWith('https://example.com/README.md')
    expect(screen.getByRole('button', { name: '获取中…' })).toBeDisabled()
    expect(screen.getByLabelText('Markdown URL')).toBeDisabled()

    resolveOpen?.()
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('读取失败时在弹窗内显示错误并允许重试', async () => {
    const onOpen = vi.fn().mockRejectedValueOnce(new Error('远程文件不存在（HTTP 404）。')).mockResolvedValueOnce(undefined)
    const onClose = vi.fn()
    render(<RemoteMarkdownDialog onOpen={onOpen} onClose={onClose} />)

    const input = screen.getByLabelText('Markdown URL')
    fireEvent.change(input, { target: { value: 'https://example.com/missing.md' } })
    fireEvent.click(screen.getByRole('button', { name: '打开' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('远程文件不存在（HTTP 404）。')
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '打开' })).toBeEnabled()
    expect(screen.getByLabelText('Markdown URL')).toHaveAttribute('aria-invalid', 'true')

    fireEvent.click(screen.getByRole('button', { name: '打开' }))
    await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('Escape 关闭，但读取中不允许关闭', async () => {
    let resolveOpen: (() => void) | undefined
    const onOpen = vi.fn(() => new Promise<void>((resolve) => { resolveOpen = resolve }))
    const onClose = vi.fn()
    render(<RemoteMarkdownDialog onOpen={onOpen} onClose={onClose} />)

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)

    fireEvent.change(screen.getByLabelText('Markdown URL'), { target: { value: 'https://example.com/a.md' } })
    fireEvent.click(screen.getByRole('button', { name: '打开' }))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    resolveOpen?.()
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2))
  })
})
