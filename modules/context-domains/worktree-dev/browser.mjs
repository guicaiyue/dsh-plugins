import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { AuthError, checkAccess, HEALTH_PATH } from './auth.mjs'
import { resolveWorktree } from './container-lib.mjs'
import { dockerUp } from './ops.mjs'

async function pageHealth(page, origin) {
  if (new URL(page.url()).origin !== origin) throw new AuthError('浏览器已离开当前 worktree 实例，拒绝继续')
  return page.evaluate(async (route) => {
    const res = await fetch(route, { credentials: 'same-origin', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(8000) })
    const body = await res.json().catch(() => null)
    return { status: res.status, valid: body?.ok === true && body?.value?.plugin === 'context-domains' }
  }, HEALTH_PATH)
}

/** 每次使用独立的浏览器上下文。启动 URL 由同一上下文的 request 处理，不进入页面历史。 */
export async function openWorktreeBrowser({ worktree, headless = true, stateRoot, timeoutSec } = {}) {
  const wt = resolveWorktree(worktree)
  const opts = { reuse: true, stateRoot, timeoutSec }
  let browser, context, page, currentOrigin
  const close = async () => { await browser?.close() }
  const signIn = async ({ login, origin }) => {
    if (!browser) {
      const { chromium } = createRequire(path.join(wt, 'package.json'))('playwright')
      const systemChrome = ['/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find(file => fs.existsSync(file))
      browser = await chromium.launch({ headless, executablePath: process.env.K13_CHROME || systemChrome })
      context = await browser.newContext()
      page = await context.newPage()
    }
    try {
      // 不追随登录重定向，不手工读取 Cookie；Playwright 自动将正常登录状态用于同上下文页面。
      const response = await context.request.get(login, { maxRedirects: 0, timeout: 8000 })
      const status = response.status()
      await response.dispose()
      if (status !== 303) checkAccess(status, 0, false)
      const home = await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded', timeout: 30_000 })
      if (!home?.ok()) throw new AuthError(`打开开发首页失败（HTTP ${home?.status() ?? 0}）`, home?.status())
      const health = await pageHealth(page, origin)
      checkAccess(status, health.status, health.valid)
      currentOrigin = origin
    } catch (error) {
      // Playwright 的原始异常可能包含请求 URL，禁止写入日志或状态文件。
      if (error instanceof AuthError) throw error
      throw new AuthError('浏览器认证或页面检查未完成，请确认本次容器状态')
    }
  }
  const ensureAuthenticated = async () => {
    const result = await pageHealth(page, currentOrigin).catch(() => null)
    if (result && result.status !== 401) return checkAccess(303, result.status, result.valid)
    // 有限恢复：401 或容器暂不可达时重新获取本次启动入口；403 不重试，不重放业务请求。
    await dockerUp(wt, opts, signIn)
  }
  try {
    const info = await dockerUp(wt, opts, signIn)
    return { browser, context, page, info, close, ensureAuthenticated }
  } catch (error) {
    await close()
    throw error
  }
}
