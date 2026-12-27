import { chromium } from '/home/xirizhi/Projects/dsh-plugins/node_modules/playwright/index.mjs'
import fs from 'node:fs'
const jar = fs.readFileSync(process.env.HOME + '/.local/state/dsh-dev/cookies.txt', 'utf8')
const line = jar.split('\n').find(l => l.includes('dsh-auth-'))
const parts = line.split('\t')
const name = parts[5], value = parts[6]
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable', headless: true, args: ['--no-sandbox'] })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await ctx.addCookies([{ name, value, domain: '127.0.0.1', path: '/' }])
const page = await ctx.newPage()
const errors = []
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message))
const resp = await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded', timeout: 30000 })
await page.waitForTimeout(4000)
await page.screenshot({ path: '/tmp/shot-home.png', fullPage: false })
console.log('status', resp.status(), 'title', await page.title(), 'url', page.url())
console.log('body text head:', (await page.locator('body').innerText()).slice(0, 600))
console.log('errors:', errors.slice(0, 10))
await browser.close()
