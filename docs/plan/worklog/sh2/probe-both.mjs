import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { chromium } from 'playwright'
const PORT = 13193
const ISO_HOME = '/home/xirizhi/work/tmp/2026-12-23/iso-sh2/home-both'
process.env.DSH_HOME = ISO_HOME
if (process.env.DSH_HOME !== ISO_HOME) { console.error('REFUSE: not isolated'); process.exit(2) }
const DSH_BIN = '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const child = spawn(process.execPath, [DSH_BIN, 'web', '--no-open', '--host', '127.0.0.1', '--port', String(PORT), '--trusted-host', `127.0.0.1:${PORT}`], { env: { ...process.env, DSH_HOME: ISO_HOME }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
let log = ''
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const ready = new Promise((resolve, reject) => {
  const timer = setInterval(() => {
    const m = log.match(/dsh web: (http:\/\/\S+)/)
    if (m) { clearInterval(timer); resolve(m[1]) }
  }, 150)
  setTimeout(() => { clearInterval(timer); reject(new Error('timeout')) }, 60000)
})
child.stdout.on('data', (c) => { log += String(c) })
child.stderr.on('data', (c) => { log += String(c) })
try {
  const url = await ready
  const token = new URL(url).searchParams.get('token')
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  await page.goto(`http://127.0.0.1:${PORT}/?token=${token}`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  for (let i = 0; i < 6; i += 1) {
    const d = page.locator('[role="dialog"]').first()
    if ((await d.count()) === 0) break
    const b = d.getByRole('button', { name: '继续', exact: true })
    if ((await b.count()) > 0) await b.click().catch(() => {})
    else await page.keyboard.press('Escape').catch(() => {})
    await page.waitForTimeout(400)
  }
  await page.getByRole('button', { name: '驾驶舱', exact: true }).first().click()
  await page.waitForTimeout(1800)
  const probe = await page.evaluate(() => ({
    styles: [...document.querySelectorAll('style')].map((s) => [...s.attributes].map((a) => a.name).join(' ') || '(none)'),
    tabs: [...document.querySelectorAll('.dwc-tab')].map((t) => t.textContent),
    roots: document.querySelectorAll('.dwc-root').length,
    missing: document.querySelectorAll('[data-dsh-cockpit-missing]').length,
    bootIds: (window.__DSH_BOOT__?.entries ?? []).map((entry) => entry.id).filter((id) => /cockpit|harness/.test(String(id))),
    localeNamespaces: [...document.querySelectorAll('style')].filter((s) => s.hasAttribute('data-dsh-cockpit')).length,
  }))
  fs.writeFileSync('/home/xirizhi/work/worktrees/dsh-plugins/sh2/docs/plan/worklog/sh2/evidence/probe-both.json', JSON.stringify({ ...probe, errors }, null, 2))
  console.log(JSON.stringify({ ...probe, errors }, null, 2))
  await browser.close()
} finally {
  try { process.kill(-child.pid, 'SIGTERM') } catch {}
  await wait(1500)
  try { process.kill(-child.pid, 'SIGKILL') } catch {}
}
