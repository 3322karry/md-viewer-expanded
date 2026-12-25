import { mkdirSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { test, expect } from './fixtures/electron'

const screenshotDir = process.env.MD_VIEWER_SCREENSHOT_DIR
  ? resolve(process.env.MD_VIEWER_SCREENSHOT_DIR)
  : join(process.cwd(), 'docs', 'testing', 'url-markdown')
mkdirSync(screenshotDir, { recursive: true })

async function capture(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(screenshotDir, name), animations: 'disabled' })
}

test.describe('从 URL 查看 Markdown', () => {
  test('欢迎页打开、在线只读标签、相对链接与刷新', async ({ electronApp, page }) => {
    let guideVersion = 'v1'
    const requested: string[] = []
    const readme = [
      '# 远程文档标题',
      '',
      '> 通过 URL 读取的在线只读 Markdown 示例。',
      '',
      '- 已渲染 Markdown 列表',
      '- 支持相对链接',
      '',
      '| 能力 | 状态 |',
      '| --- | --- |',
      '| GitHub 文件页转换 | 已支持 |',
      '| 在线只读标签 | 已支持 |',
      '',
      '[打开指南](./guide.md)',
      '',
    ].join('\n')
    const guide = (version: string): string => [
      `# 指南 ${version}`,
      '',
      '来自相对链接的在线文档。',
      '',
      '```ts',
      "const source = 'https://example.com/README.md'",
      '```',
      '',
    ].join('\n')
    const server: Server = createServer((request, response) => {
      const url = new URL(request.url || '/', 'http://127.0.0.1')
      requested.push(url.pathname)
      if (url.pathname === '/README.md') {
        response.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8' })
        response.end(readme)
        return
      }
      if (url.pathname === '/guide.md') {
        response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
        response.end(guide(guideVersion))
        return
      }
      if (url.pathname === '/redirect/README.md') {
        // 延迟重定向，让“获取中…”状态可被稳定截图。
        setTimeout(() => {
          response.writeHead(302, { location: '/README.md' })
          response.end()
        }, 1500)
        return
      }
      if (url.pathname === '/html') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        response.end('<!doctype html><html><body><h1>网页</h1></body></html>')
        return
      }
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      response.end('missing')
    })

    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
    const port = (server.address() as AddressInfo).port
    const baseUrl = `http://127.0.0.1:${port}`

    try {
      await expect(page.locator('.welcome')).toBeVisible()
      await expect(page.locator('.welcome-url-btn')).toBeVisible()
      await page.waitForTimeout(250)
      await capture(page, '01-welcome.png')

      await page.locator('.welcome-url-btn').click()
      await expect(page.locator('#remote-md-url')).toBeFocused()
      await capture(page, '02-url-dialog.png')

      await page.locator('#remote-md-url').fill(`${baseUrl}/redirect/README.md`)
      await capture(page, '03-url-dialog-filled.png')
      await page.locator('.remote-md-dialog').getByRole('button', { name: '打开', exact: true }).click()

      await expect(page.locator('.remote-md-dialog')).toContainText('获取中…')
      await capture(page, '04-url-dialog-loading.png')

      await expect(page.getByRole('heading', { name: '远程文档标题' })).toBeVisible()
      await expect(page.locator('.tab-linked-readonly')).toHaveText('在线只读 · 临时')
      await expect(page.locator('.welcome')).toHaveCount(0)
      await expect(page.locator('.workspace .sidebar')).toHaveCount(0)
      await page.waitForTimeout(250)
      await capture(page, '05-remote-document-loaded.png')

      await page.getByRole('link', { name: '打开指南' }).click()
      await expect(page.getByRole('heading', { name: '指南 v1' })).toBeVisible()
      await expect(page.locator('.tab')).toHaveCount(2)
      await expect(page.locator('.tab.active')).toContainText('guide.md')
      await page.waitForTimeout(150)
      await capture(page, '06-relative-link-opened.png')

      guideVersion = 'v2'
      // Playwright 的 CDP 键盘事件不会触发 Electron 的 before-input-event；直接触发已注册的刷新快捷键事件。
      await electronApp.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.webContents.send('shortcut:refresh')
      })
      await expect(page.getByRole('heading', { name: '指南 v2' })).toBeVisible()
      await expect(page.getByText('已刷新在线文档')).toBeVisible()
      expect(requested.filter(path => path === '/guide.md').length).toBeGreaterThanOrEqual(2)
      await capture(page, '07-online-document-refreshed.png')
      await expect(page.getByText('已刷新在线文档')).toBeHidden({ timeout: 10000 })

      await page.getByRole('button', { name: '从 URL 查看 Markdown' }).click()
      await page.locator('#remote-md-url').fill(`${baseUrl}/html`)
      await page.locator('.remote-md-dialog').getByRole('button', { name: '打开', exact: true }).click()
      await expect(page.locator('#remote-md-error')).toContainText('HTML 网页')
      await expect(page.locator('.tab')).toHaveCount(2)
      await capture(page, '08-html-error.png')
      await page.locator('.remote-md-dialog').getByRole('button', { name: '取消' }).click()
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()))
    }
  })

  test('GitHub 文件页面自动转换为 Raw 并加载 HTTPS 相对图片', async ({ page }) => {
    test.skip(process.env.MD_VIEWER_E2E_GITHUB !== '1', '设置 MD_VIEWER_E2E_GITHUB=1 后运行需联网的 GitHub 验证')
    await expect(page.locator('.welcome')).toBeVisible()

    await page.locator('.welcome-url-btn').click()
    const sourceUrl = 'https://github.com/3322karry/md-viewer-expanded/blob/main/README.md'
    await page.locator('#remote-md-url').fill(sourceUrl)
    await capture(page, '09-github-dialog-filled.png')
    await page.locator('.remote-md-dialog').getByRole('button', { name: '打开', exact: true }).click()

    await expect(page.getByRole('heading', { name: 'MD Viewer', exact: true })).toBeVisible({ timeout: 30000 })
    await expect(page.locator('.tab-linked-readonly')).toHaveText('在线只读 · 临时')
    const welcomeImage = page.locator('img[src*="raw.githubusercontent.com/3322karry/md-viewer-expanded/main/docs/images/welcome.png"]').first()
    await expect(welcomeImage).toBeVisible({ timeout: 30000 })
    await expect.poll(() => welcomeImage.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0), { timeout: 30000 }).toBe(true)
    await page.waitForTimeout(300)
    await capture(page, '10-github-readme-loaded.png')
    await welcomeImage.scrollIntoViewIfNeeded()
    await page.waitForTimeout(200)
    await capture(page, '11-github-relative-image.png')
  })
})
