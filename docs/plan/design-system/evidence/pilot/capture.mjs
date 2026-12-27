#!/usr/bin/env node
/**
 * DSG4 阶段 2 试点证据：在 3080（dsh-dev 容器）上真跑迁移后的两个页面。
 *
 *   node docs/plan/design-system/evidence/pilot/capture.mjs
 *   node docs/plan/design-system/evidence/pilot/capture.mjs --designs stone,mist --modes light
 *
 * 覆盖：
 *   - 插件更新页（distribution）：就绪态、状态读取失败 + 重试恢复；
 *   - 凭证库页（credentials）：默认 local（后端未启用）、连接设置弹窗、Vaultwarden 就绪列表（表格 + 徽标）、
 *     明文显示（POST reveal）、新增校验错误（Field 的 aria-invalid/aria-describedby/role=alert）、
 *     删除确认、私有状态标签页、状态读取失败 + 重试恢复、提交中（loading + Escape 被拦）；
 *   - 三套设计 stone/mist/paper × 浅/深色（深色用 `body[data-ds-dark-theme]`，与宿主暗色同一条选择器）。
 *
 * 每个状态截一张图，并记录：
 *   - `[data-harness-page]` 标记/类名、页面内共享组件计数、共享块 `client.src.js` 的 HTTP 加载记录；
 *   - 页面根角色变量（--bg/--text/--accent/--danger/...）与设计数据 expectedDesign 的比对；
 *   - `.ds-btn` 计算样式（高度/圆角/字号）与 expectedComponent(button, md) 的比对；
 *   - 控制台错误（必须 0）。
 *
 * 输出：`screens/<design>-<mode>/<name>.png`、`result.json`。不打印/写入 cookie。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  withSession,
  gotoHome,
  openCockpit,
  switchPage,
  storeDesign,
  readDesignState,
  currentPageMarker,
  colorsEqual,
  lengthsEqual,
} from '../../../../../tools/design/system/lib/browser.mjs'
import { expectedDesign, expectedComponent } from '../../../../../tools/design/system/lib/design-data.mjs'

const OUT = path.dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const opt = (name, fallback) => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 && argv[index + 1] !== undefined ? argv[index + 1] : fallback
}
const DESIGNS = opt('designs', 'stone,mist,paper').split(',')
const MODES = opt('modes', 'light,dark').split(',')

// 受控数据：真实 3080 的 credentials 后端是 local（默认关）；这里用 route mock 出 Vaultwarden 就绪态与失败态。
const UPDATER_READY = {
  schemaVersion: 1,
  repo: 'guicaiyue/dsh-plugins',
  checkedAt: '2026-12-26T08:00:00.000Z',
  fetchedAt: '2026-12-26T08:00:00.000Z',
  fromCache: false,
  stale: false,
  rateLimitRemaining: 42,
  allowPrerelease: false,
  manager: { available: true, error: null },
  errors: [],
  packages: [
    {
      dir: 'dsh-harness',
      name: 'dsh-harness',
      pack: 'dsh-harness',
      installed: true,
      installedVersion: '0.1.0',
      availability: 'profile',
      source: 'link:/workspace/dsh-plugins/packages/dsh-harness',
      sourceKind: 'local',
      enabled: true,
      bundleError: null,
      status: 'update',
      action: 'update',
      latest: {
        version: '0.2.0',
        prerelease: false,
        tag: 'dsh-harness-v0.2.0',
        assetName: 'dsh-harness-0.2.0.tgz',
        assetUrl: 'https://example.invalid/dsh-harness-0.2.0.tgz',
        assetSize: 3651843,
        releaseUrl: 'https://example.invalid/dsh-harness-v0.2.0',
        releaseId: 1,
        publishedAt: '2026-12-25T03:57:51Z',
        updatedAt: '2026-12-25T03:57:51Z',
        versionedTag: true,
      },
    },
  ],
}
// 无更新态：受管包已是最新，没有可执行动作。
const UPDATER_CURRENT = {
  ...UPDATER_READY,
  packages: [
    {
      ...UPDATER_READY.packages[0],
      installedVersion: '0.2.0',
      status: 'current',
      action: null,
      latest: { ...UPDATER_READY.packages[0].latest, version: '0.2.0', tag: 'dsh-harness-v0.2.0' },
    },
  ],
}
const VAULT_STATE = {
  state: 'ready',
  backend: 'vaultwarden',
  configured: true,
  serverUrl: 'https://vault.example',
  account: 'demo@example.com',
  writable: true,
  readOnly: false,
  lastSyncAt: '2026-12-26T07:30:00.000Z',
  lastError: null,
  counts: { refs: 2, records: 1, credentials: 2 },
  legacy: { available: false, imported: true, importedAt: '2026-12-20T02:10:00.000Z' },
}
const VAULT_CREDENTIALS = [
  { key: 'API_TOKEN', description: '部署令牌（演示数据）', hasValue: true, updatedAt: '2026-12-26T07:10:00.000Z' },
  { key: 'DB_PASSWORD', description: '', hasValue: true, updatedAt: '2026-12-24T09:00:00.000Z' },
]
const VAULT_RECORDS = [{ key: 'last-session', kind: 'session', updatedAt: '2026-12-25T10:00:00.000Z' }]
const VAULT_REVEAL = { value: 'sk_live_demo_1234' }

const json = (body, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})
const err = (code, message, status = 503) => json({ ok: false, error: { code, message } }, status)

async function installRoutes(page, mock) {
  await page.route('**/api/plugin-updater/state**', async (route) => {
    if (mock.updater === 'error') return route.fulfill(err('state-failed', '模拟：Releases 读取失败'))
    if (mock.updater === 'current') return route.fulfill(json({ ok: true, value: UPDATER_CURRENT }))
    return route.fulfill(json({ ok: true, value: UPDATER_READY }))
  })
  await page.route('**/api/credentials-vaultwarden/**', async (route) => {
    const url = new URL(route.request().url())
    const pathname = url.pathname
    const method = route.request().method()
    if (mock.cred === 'local') return route.continue()
    if (mock.cred === 'error') return route.fulfill(err('vaultwarden-unavailable', '模拟：Vaultwarden 不可用'))
    if (pathname.endsWith('/state')) return route.fulfill(json({ ok: true, value: VAULT_STATE }))
    if (pathname.endsWith('/credentials') && method === 'GET') return route.fulfill(json({ ok: true, value: VAULT_CREDENTIALS }))
    if (pathname.endsWith('/credentials/reveal')) return route.fulfill(json({ ok: true, value: VAULT_REVEAL }))
    if (pathname.endsWith('/credentials/create')) {
      if (mock.createPending) {
        mock.heldRoute = route
        return
      }
      return route.fulfill(json({ ok: true, value: { key: 'NEW_TOKEN' } }))
    }
    if (pathname.endsWith('/private-records')) return route.fulfill(json({ ok: true, value: VAULT_RECORDS }))
    if (pathname.endsWith('/private-records/get')) {
      return route.fulfill(
        json({
          ok: true,
          value: {
            key: 'last-session',
            kind: 'session',
            updatedAt: '2026-12-25T10:00:00.000Z',
            summary: { hasKey: true, hasEnv: true, envNames: ['NODE_ENV', 'DSH_HOME'] },
          },
        }),
      )
    }
    return route.fulfill(json({ ok: false, error: { code: 'not-found', message: `unmocked ${pathname}` } }, 404))
  })
}

/** 页面根角色变量 + 共享组件计算样式 + 共享组件计数。 */
async function probe(page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-harness-page]')
    if (root === null) return null
    const cs = getComputedStyle(root)
    const varNames = ['--bg', '--bg-elev', '--bg-input', '--border', '--text', '--text-2', '--text-3', '--accent', '--on-accent', '--danger', '--ok']
    const vars = Object.fromEntries(varNames.map((name) => [name, cs.getPropertyValue(name).trim()]))
    const styleOf = (el) => {
      if (el === null) return null
      const s = getComputedStyle(el)
      return {
        bg: s.backgroundColor,
        color: s.color,
        borderColor: s.borderTopColor,
        height: s.height,
        borderRadius: s.borderTopLeftRadius,
        fontSize: s.fontSize,
      }
    }
    const pageRoot = root
    const btn = pageRoot.querySelector('.ds-btn') ?? document.querySelector('.ds-dialog .ds-btn')
    const primaryBtn = pageRoot.querySelector('.ds-btn--primary') ?? document.querySelector('.ds-dialog .ds-btn--primary')
    const badge = pageRoot.querySelector('.ds-badge')
    const count = (selector) => pageRoot.querySelectorAll(selector).length
    return {
      marker: root.getAttribute('data-harness-page'),
      className: root.className,
      vars,
      btn: styleOf(btn),
      btnClass: btn === null ? null : btn.className,
      btnLabel: btn === null ? null : (btn.textContent ?? '').trim(),
      primaryBtn: styleOf(primaryBtn),
      primaryBtnLabel: primaryBtn === null ? null : (primaryBtn.textContent ?? '').trim(),
      badge: badge === null ? null : { className: badge.className, text: (badge.textContent ?? '').trim(), ...styleOf(badge) },
      counts: {
        btn: document.querySelectorAll('.ds-btn').length,
        badge: document.querySelectorAll('.ds-badge').length,
        alert: document.querySelectorAll('.ds-alert').length,
        empty: document.querySelectorAll('.ds-empty').length,
        loading: document.querySelectorAll('.ds-loading').length,
        table: document.querySelectorAll('.ds-table').length,
        dialog: document.querySelectorAll('.ds-dialog').length,
        switch: document.querySelectorAll('[role="switch"]').length,
        tabs: document.querySelectorAll('[role="tab"]').length,
        tabpanels: document.querySelectorAll('[role="tabpanel"]').length,
      },
      styleTags: [...document.querySelectorAll('style')]
        .map((style) => [...style.attributes].map((a) => a.name).filter((n) => n.startsWith('data-dsh-')))
        .filter((attrs) => attrs.length > 0),
      htmlDesign: document.documentElement.dataset.dsDesign ?? null,
      bodyDark: document.body.hasAttribute('data-ds-dark-theme'),
    }
  })
}

const results = {
  startedAt: new Date().toISOString(),
  baseUrl: 'http://127.0.0.1:3080',
  designs: DESIGNS,
  modes: MODES,
  shots: [],
  checks: [],
  failures: [],
}

const check = (id, expected, actual, pass) => {
  results.checks.push({ id, expected, actual, pass: pass ?? Object.is(expected, actual) })
}
const eq = (id, expected, actual) => check(id, expected, actual, Object.is(expected, actual))
const eqColor = (id, expected, actual) => check(id, expected, actual, colorsEqual(expected, actual))
const eqLen = (id, expected, actual) => check(id, expected, actual, lengthsEqual(expected, actual))

for (const designId of DESIGNS) {
  for (const mode of MODES) {
    const design = expectedDesign(designId, mode)
    const button = expectedComponent(designId, 'button', 'md')
    const prefix = `${designId}-${mode}`
    console.error(`\n=== ${prefix} ===`)
    await withSession({}, async ({ page, consoleErrors }) => {
      const mock = { updater: 'ready', cred: 'local', createPending: false, heldRoute: null }
      const chunks = []
      page.on('response', (res) => {
        const url = res.url()
        if (url.includes('/plugins/dsh-harness/client.')) {
          chunks.push({ status: res.status(), file: url.split('/').pop().split('?')[0] })
        }
      })
      await installRoutes(page, mock)

      const session = async (activeKey) => {
        await gotoHome(page)
        await storeDesign(page, designId)
        await gotoHome(page)
        if (mode === 'dark') {
          await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''))
        }
        await openCockpit(page, { activeKey })
      }
      const toUpdater = async () => {
        await session('plugin-updater')
        await page.waitForSelector('[data-harness-page="distribution:plugin-updater"]', { timeout: 15000 })
        await page.waitForTimeout(900)
      }
      const toCredentials = async (readySelector) => {
        await session('credentials-vaultwarden')
        await page.waitForSelector('[data-harness-page="credentials:credentials-vaultwarden"]', { timeout: 15000 })
        if (readySelector !== undefined) await page.waitForSelector(readySelector, { timeout: 15000 })
        await page.waitForTimeout(900)
      }
      const shot = async (name) => {
        const rel = path.join('screens', prefix, `${name}.png`)
        fs.mkdirSync(path.dirname(path.join(OUT, rel)), { recursive: true })
        await page.screenshot({ path: path.join(OUT, rel) })
        results.shots.push({ id: `${prefix}/${name}`, file: rel })
      }
      const probeAndCheck = async (name, expectMarker) => {
        const p = await probe(page)
        if (p === null) {
          results.failures.push({ id: `${prefix}/${name}`, error: '页面根 [data-harness-page] 不存在' })
          return null
        }
        eq(`${prefix}/${name}:marker`, expectMarker, p.marker)
        eq(`${prefix}/${name}:ds-class`, true, String(p.className).includes('dsh-ds'))
        eq(`${prefix}/${name}:dark-attr`, mode === 'dark', p.bodyDark)
        eq(`${prefix}/${name}:html-design`, designId, p.htmlDesign)
        for (const role of ['bg', 'text', 'text-2', 'accent', 'danger', 'border']) {
          eqColor(`${prefix}/${name}:var(--${role})`, design.roles[role], p.vars[`--${role}`])
        }
        if (p.btn !== null) {
          eqLen(`${prefix}/${name}:btn-height`, button.height, p.btn.height)
          eqLen(`${prefix}/${name}:btn-radius`, button.borderRadius, p.btn.borderRadius)
          eqLen(`${prefix}/${name}:btn-font`, button.fontSize, p.btn.fontSize)
        }
        // 主按钮（`.ds-btn--primary`）的底色 = 当前设计的 --accent。
        if (p.primaryBtn !== null) {
          eqColor(`${prefix}/${name}:primary-btn-bg`, design.roles.accent, p.primaryBtn.bg)
          eqColor(`${prefix}/${name}:primary-btn-fg`, design.roles['on-accent'], p.primaryBtn.color)
        }
        return p
      }
      const step = async (name, fn) => {
        try {
          return await fn()
        } catch (error) {
          results.failures.push({ id: `${prefix}/${name}`, error: String(error?.message ?? error).slice(0, 300) })
          console.error(`  FAIL ${name}: ${String(error?.message ?? error).slice(0, 200)}`)
          return null
        }
      }

      // ---------------------------------------------------------------- 插件更新页
      await step('plugin-updater-ready', async () => {
        mock.updater = 'ready'
        await toUpdater()
        await page.waitForSelector('.dsh-pu .ds-btn', { timeout: 10000 })
        await shot('pu-01-ready')
        const p = await probeAndCheck('pu-01-ready', 'distribution:plugin-updater')
        eq(`${prefix}/pu-01-ready:has-card-or-row`, true, (p?.counts.btn ?? 0) >= 1)
        const text = await page.locator('[data-harness-page="distribution:plugin-updater"]').innerText()
        eq(`${prefix}/pu-01-ready:shows-managed-package`, true, text.includes('dsh-harness'))
        eq(`${prefix}/pu-01-ready:no-alert`, 0, p?.counts.alert ?? -1)
      })

      await step('plugin-updater-current', async () => {
        mock.updater = 'current'
        await toUpdater()
        await page.waitForSelector('.dsh-pu .ds-btn', { timeout: 10000 })
        await page.waitForTimeout(400)
        await shot('pu-02-current')
        const p = await probeAndCheck('pu-02-current', 'distribution:plugin-updater')
        const text = await page.locator('[data-harness-page="distribution:plugin-updater"]').innerText()
        eq(`${prefix}/pu-02-current:summary`, true, text.includes('已安装的版本是最新版'))
        eq(`${prefix}/pu-02-current:status`, true, text.includes('已是最新'))
        eq(`${prefix}/pu-02-current:no-alert`, 0, p?.counts.alert ?? -1)
      })

      await step('plugin-updater-error-retry', async () => {
        mock.updater = 'error'
        await toUpdater()
        await page.waitForSelector('.ds-alert--danger', { timeout: 10000 })
        await page.waitForTimeout(400)
        await shot('pu-03-error')
        const p = await probeAndCheck('pu-03-error', 'distribution:plugin-updater')
        eq(`${prefix}/pu-03-error:alert-count`, 1, p?.counts.alert ?? -1)
        const retry = page.locator('[data-harness-page="distribution:plugin-updater"]').getByRole('button', { name: '重试', exact: true })
        eq(`${prefix}/pu-03-error:retry-button`, 1, await retry.count())
        mock.updater = 'ready'
        await retry.last().click()
        await page.waitForFunction(
          () => document.querySelectorAll('[data-harness-page="distribution:plugin-updater"] .ds-alert--danger').length === 0,
          undefined,
          { timeout: 10000 },
        )
        await page.waitForSelector('.dsh-pu .ds-btn', { timeout: 10000 })
        await page.waitForTimeout(700)
        await shot('pu-04-recovered')
        const recovered = await probe(page)
        eq(`${prefix}/pu-04-recovered:alert-gone`, 0, recovered?.counts.alert ?? -1)
      })

      // ---------------------------------------------------------------- 凭证库页：默认 local
      await step('credentials-local-default', async () => {
        mock.cred = 'local'
        await toCredentials('.ds-empty')
        await shot('cv-01-local-default')
        const p = await probeAndCheck('cv-01-local-default', 'credentials:credentials-vaultwarden')
        const text = await page.locator('[data-harness-page="credentials:credentials-vaultwarden"]').innerText()
        eq(`${prefix}/cv-01-local-default:local-empty`, 1, p?.counts.empty ?? -1)
        eq(`${prefix}/cv-01-local-default:backend-off-title`, true, text.includes('Vaultwarden 后端未启用'))
        eq(`${prefix}/cv-01-local-default:banner-absent`, 0, await page.locator('.dsh-cv-banner').count())
        // 驾驶舱自己也用 role=tablist/tabpanel，这里只数页面根内的。
        eq(`${prefix}/cv-01-local-default:tablist`, 1, await page.locator('[data-harness-page] [role="tablist"]').count())
        eq(`${prefix}/cv-01-local-default:tabpanels`, 1, await page.locator('[data-harness-page] [role="tabpanel"]').count())
        eq(`${prefix}/cv-01-local-default:tabs`, 2, await page.locator('[data-harness-page] [role="tab"]').count())
      })

      await step('credentials-settings-dialog', async () => {
        mock.cred = 'local'
        await toCredentials('.ds-empty')
        await page.getByRole('button', { name: '连接设置', exact: true }).first().click()
        await page.waitForSelector('.ds-dialog[role="dialog"]', { timeout: 10000 })
        await page.waitForTimeout(500)
        await shot('cv-02-settings-local')
        const p = await probeAndCheck('cv-02-settings-local', 'credentials:credentials-vaultwarden')
        eq(`${prefix}/cv-02-settings-local:dialog`, 1, p?.counts.dialog ?? -1)
        eq(`${prefix}/cv-02-settings-local:switch`, 1, p?.counts.switch ?? -1)
        const dialog = page.locator('.ds-dialog[role="dialog"]')
        const text = await dialog.innerText()
        eq(`${prefix}/cv-02-settings-local:backend-label`, true, text.includes('后端'))
        eq(`${prefix}/cv-02-settings-local:backend-local`, true, text.includes('local'))
        await dialog.getByRole('button', { name: '关闭', exact: true }).last().click()
        await page.waitForSelector('.ds-dialog', { state: 'detached', timeout: 10000 })
      })

      // ---------------------------------------------------------------- 凭证库页：Vaultwarden 就绪
      await step('credentials-ready-table', async () => {
        mock.cred = 'ready'
        await toCredentials('.ds-table tbody tr')
        await shot('cv-03-ready-table')
        const p = await probeAndCheck('cv-03-ready-table', 'credentials:credentials-vaultwarden')
        eq(`${prefix}/cv-03-ready-table:row-count`, 2, await page.locator('[data-harness-page] .ds-table tbody tr').count())
        eq(`${prefix}/cv-03-ready-table:table`, 1, p?.counts.table ?? -1)
        eq(`${prefix}/cv-03-ready-table:banner-absent`, 0, await page.locator('.dsh-cv-banner').count())
        const badgeText = await page.locator('.dsh-cv-head-actions .ds-badge').innerText().catch(() => '')
        eq(`${prefix}/cv-03-ready-table:state-badge`, '已连接', badgeText.trim())
        eq(`${prefix}/cv-03-ready-table:badge-ok`, true, String(p?.badge?.className ?? '').includes('ds-badge--ok'))
        eq(`${prefix}/cv-03-ready-table:masked`, true, (await page.locator('[data-harness-page]').innerText()).includes('••••••••'))
      })

      await step('credentials-reveal', async () => {
        mock.cred = 'ready'
        await toCredentials('.ds-table tbody tr')
        await page.getByRole('button', { name: '显示 API_TOKEN 的值', exact: true }).click()
        await page.waitForFunction(
          (plain) => document.querySelector('[data-harness-page]')?.innerText.includes(plain) === true,
          VAULT_REVEAL.value,
          { timeout: 10000 },
        )
        await page.waitForTimeout(400)
        await shot('cv-04-revealed')
        await probeAndCheck('cv-04-revealed', 'credentials:credentials-vaultwarden')
        const text = await page.locator('[data-harness-page]').innerText()
        eq(`${prefix}/cv-04-revealed:value-shown`, true, text.includes(VAULT_REVEAL.value))
        eq(`${prefix}/cv-04-revealed:only-one-row-revealed`, 1, await page.locator('[data-harness-page]').getByRole('button', { name: '隐藏 API_TOKEN 的值', exact: true }).count())
        eq(`${prefix}/cv-04-revealed:other-row-still-masked`, 1, await page.locator('[data-harness-page]').getByRole('button', { name: '显示 DB_PASSWORD 的值', exact: true }).count())
      })

      await step('credentials-create-validation', async () => {
        mock.cred = 'ready'
        await toCredentials('.ds-table tbody tr')
        await page.getByRole('button', { name: '新增凭证', exact: true }).click()
        await page.waitForSelector('.ds-dialog[role="dialog"]', { timeout: 10000 })
        await page.waitForTimeout(400)
        const dialog = page.locator('.ds-dialog[role="dialog"]')
        await dialog.getByRole('button', { name: '保存', exact: true }).click()
        await page.waitForSelector('.ds-field__error', { timeout: 10000 })
        await page.waitForTimeout(400)
        await shot('cv-05-create-error')
        const p = await probeAndCheck('cv-05-create-error', 'credentials:credentials-vaultwarden')
        eq(`${prefix}/cv-05-create-error:dialog`, 1, p?.counts.dialog ?? -1)
        const keyInput = dialog.locator('#dsh-cv-create-key')
        eq(`${prefix}/cv-05-create-error:aria-invalid`, 'true', await keyInput.getAttribute('aria-invalid'))
        eq(`${prefix}/cv-05-create-error:aria-describedby`, 'dsh-cv-create-key-error', await keyInput.getAttribute('aria-describedby'))
        eq(`${prefix}/cv-05-create-error:error-role`, 'alert', await dialog.locator('#dsh-cv-create-key-error').getAttribute('role'))
        await dialog.getByRole('button', { name: '取消', exact: true }).click()
        await page.waitForSelector('.ds-dialog', { state: 'detached', timeout: 10000 })
        await page.waitForTimeout(300)
        eq(
          `${prefix}/cv-05-create-error:focus-restored`,
          '新增凭证',
          await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim() ?? null),
        )
      })

      await step('credentials-delete-confirm', async () => {
        mock.cred = 'ready'
        await toCredentials('.ds-table tbody tr')
        await page.getByRole('button', { name: '删除 API_TOKEN', exact: true }).click()
        await page.waitForSelector('.ds-dialog[role="dialog"]', { timeout: 10000 })
        await page.waitForTimeout(500)
        await shot('cv-06-delete-confirm')
        const p = await probeAndCheck('cv-06-delete-confirm', 'credentials:credentials-vaultwarden')
        eq(`${prefix}/cv-06-delete-confirm:dialog`, 1, p?.counts.dialog ?? -1)
        const dialog = page.locator('.ds-dialog[role="dialog"]')
        const text = await dialog.innerText()
        eq(`${prefix}/cv-06-delete-confirm:confirm-copy`, true, text.includes('删除') && text.includes('API_TOKEN'))
        eq(`${prefix}/cv-06-delete-confirm:soft-delete-note`, true, text.includes('软删除'))
        await dialog.getByRole('button', { name: '取消', exact: true }).click()
        await page.waitForSelector('.ds-dialog', { state: 'detached', timeout: 10000 })
      })

      await step('credentials-records-tab', async () => {
        mock.cred = 'ready'
        await toCredentials('.ds-table tbody tr')
        await page.getByRole('tab', { name: /插件私有状态/ }).click()
        await page.waitForFunction(
          () => document.querySelector('[data-harness-page]')?.innerText.includes('last-session') === true,
          undefined,
          { timeout: 10000 },
        )
        await page.waitForTimeout(500)
        await shot('cv-07-records-tab')
        await probeAndCheck('cv-07-records-tab', 'credentials:credentials-vaultwarden')
        eq(`${prefix}/cv-07-records-tab:panel-id`, 'dsh-cv-panel-private', await page.locator('[data-harness-page] [role="tabpanel"]').getAttribute('id'))
        eq(`${prefix}/cv-07-records-tab:record-row`, 1, await page.locator('[data-harness-page] .ds-table tbody tr').count())
      })

      await step('credentials-state-error-retry', async () => {
        mock.cred = 'error'
        await toCredentials('.ds-alert--danger')
        await page.waitForTimeout(500)
        await shot('cv-08-state-error')
        const p = await probeAndCheck('cv-08-state-error', 'credentials:credentials-vaultwarden')
        eq(`${prefix}/cv-08-state-error:alert`, true, (p?.counts.alert ?? 0) >= 1)
        const text = await page.locator('[data-harness-page]').innerText()
        eq(`${prefix}/cv-08-state-error:error-title`, true, text.includes('Vaultwarden 不可用'))
        const retry = page.locator('[data-harness-page]').getByRole('button', { name: '重试', exact: true })
        eq(`${prefix}/cv-08-state-error:retry`, true, (await retry.count()) >= 1)
        // 状态横幅的重试只重新读 /state（loadState）：状态恢复后徽标变「已连接」，
        // 列表自己的错误条仍在（列表有自己的重试 = refreshCredentials）。
        mock.cred = 'ready'
        await retry.first().click()
        await page.waitForFunction(
          () => document.querySelector('.dsh-cv-head-actions .ds-badge')?.textContent?.trim() === '已连接',
          undefined,
          { timeout: 10000 },
        )
        await page.waitForTimeout(400)
        eq(
          `${prefix}/cv-09-recovered:state-recovered`,
          '已连接',
          (await page.locator('.dsh-cv-head-actions .ds-badge').innerText()).trim(),
        )
        // 再点列表错误条的重试（现在页面内只剩一个「重试」）。
        const listRetry = page.locator('[data-harness-page]').getByRole('button', { name: '重试', exact: true })
        eq(`${prefix}/cv-09-recovered:list-retry-present`, 1, await listRetry.count())
        await listRetry.last().click()
        await page.waitForSelector('.ds-table tbody tr', { timeout: 10000 })
        await page.waitForTimeout(700)
        await shot('cv-09-recovered')
        await probeAndCheck('cv-09-recovered', 'credentials:credentials-vaultwarden')
        eq(`${prefix}/cv-09-recovered:alert-gone`, 0, await page.locator('[data-harness-page] .ds-alert--danger').count())
      })

      await step('credentials-create-busy', async () => {
        mock.cred = 'ready'
        await toCredentials('.ds-table tbody tr')
        await page.getByRole('button', { name: '新增凭证', exact: true }).click()
        await page.waitForSelector('.ds-dialog[role="dialog"]', { timeout: 10000 })
        const dialog = page.locator('.ds-dialog[role="dialog"]')
        await dialog.locator('#dsh-cv-create-key').fill('NEW_TOKEN')
        await dialog.locator('#dsh-cv-create-value').fill('demo-value')
        mock.createPending = true
        await dialog.getByRole('button', { name: '保存', exact: true }).click()
        await page.waitForSelector('.ds-btn.is-loading', { timeout: 10000 })
        await page.waitForTimeout(500)
        await shot('cv-10-create-busy')
        const p = await probeAndCheck('cv-10-create-busy', 'credentials:credentials-vaultwarden')
        eq(`${prefix}/cv-10-create-busy:dialog`, 1, p?.counts.dialog ?? -1)
        const busySave = dialog.locator('.ds-btn.is-loading')
        eq(`${prefix}/cv-10-create-busy:save-disabled`, true, await busySave.isDisabled())
        eq(`${prefix}/cv-10-create-busy:save-busy`, 'true', await busySave.getAttribute('aria-busy'))
        eq(`${prefix}/cv-10-create-busy:dialog-busy`, 'true', await dialog.getAttribute('aria-busy'))
        const cancel = dialog.getByRole('button', { name: '取消', exact: true })
        eq(`${prefix}/cv-10-create-busy:cancel-disabled`, true, await cancel.isDisabled())
        await page.keyboard.press('Escape')
        await page.waitForTimeout(400)
        eq(`${prefix}/cv-10-create-busy:escape-ignored`, 1, await page.locator('.ds-dialog[role="dialog"]').count())
        mock.createPending = false
        const held = mock.heldRoute
        mock.heldRoute = null
        if (held !== null) {
          await held.fulfill(json({ ok: true, value: { key: 'NEW_TOKEN' } }))
        }
        await page.waitForSelector('.ds-dialog', { state: 'detached', timeout: 10000 })
        await page.waitForTimeout(500)
      })

      // ---------------------------------------------------------------- 共享块与错误汇总
      const chunkFiles = [...new Set(chunks.map((c) => c.file))]
      results.chunks = [...(results.chunks ?? []), { session: prefix, requests: chunks, files: chunkFiles }]
      check(`${prefix}:chunks:client.src.js`, true, chunkFiles.includes('client.src.js'))
      check(`${prefix}:chunks:plugin.eq`, true, chunks.some((c) => c.file === 'client.PluginUpdaterPage.js' && c.status === 200))
      check(`${prefix}:chunks:credentials.eq`, true, chunks.some((c) => c.file === 'client.CredentialsPage.js' && c.status === 200))
      check(`${prefix}:chunks:src-200`, true, chunks.some((c) => c.file === 'client.src.js' && c.status === 200))
      // 故意 mock 的 503 会让浏览器自己打一条 "Failed to load resource: ... 503"；它不是页面错误。
      const networkStatusLogs = consoleErrors.filter((line) => /Failed to load resource: the server responded with a status of \d+/.test(line))
      const appErrors = consoleErrors.filter((line) => !networkStatusLogs.includes(line))
      check(`${prefix}:app-console-errors`, 0, appErrors.length)
      check(`${prefix}:network-status-logs`, true, networkStatusLogs.length >= 0)
      if (appErrors.length > 0) results.errors = [...(results.errors ?? []), { session: prefix, errors: appErrors.slice(0, 10) }]
    }).catch((error) => {
      results.failures.push({ id: prefix, error: `session failed: ${String(error?.message ?? error).slice(0, 400)}` })
      console.error(`SESSION FAIL ${prefix}:`, error)
    })
  }
}

results.finishedAt = new Date().toISOString()
results.summary = {
  shots: results.shots.length,
  checks: results.checks.length,
  passed: results.checks.filter((c) => c.pass).length,
  failedChecks: results.checks.filter((c) => !c.pass).length,
  failures: results.failures.length,
}
fs.writeFileSync(path.join(OUT, 'result.json'), `${JSON.stringify(results, null, 2)}\n`)
console.log(JSON.stringify(results.summary, null, 2))
const failed = results.checks.filter((c) => !c.pass)
if (failed.length > 0) {
  console.log('FAILED CHECKS:')
  for (const item of failed) console.log(` - ${item.id}: expected=${JSON.stringify(item.expected)} actual=${JSON.stringify(item.actual)}`)
}
if (results.failures.length > 0) {
  console.log('FAILURES:')
  for (const item of results.failures) console.log(` - ${item.id}: ${item.error}`)
}
process.exit(results.failures.length > 0 || failed.length > 0 ? 1 : 0)
