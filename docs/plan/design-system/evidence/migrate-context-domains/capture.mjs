#!/usr/bin/env node
/**
 * DSG6 阶段 4 · context-domains 模块迁移证据：在 3080（dsh-dev 容器）上真跑迁移后的两个页面。
 *
 *   node docs/plan/design-system/evidence/migrate-context-domains/capture.mjs
 *   node docs/plan/design-system/evidence/migrate-context-domains/capture.mjs --designs stone,mist --modes light
 *
 * 覆盖（三套设计 stone/mist/paper × 浅/深色，深色用 `body[data-ds-dark-theme]`，与 pilot / memory 同款）：
 *   - 技能页（SkillsPage）：就绪列表（共享 Switch / Chip / Select / IconButton / StatusAlert warn）、
 *     搜索空态（EmptyState + 清除筛选）、目录读取失败（EmptyState + 重试 → 恢复）、
 *     阅读弹层（原生元素 + `.ds-*` 的入口块：aria-modal / aria-labelledby / 焦点进入与恢复 / Escape）、
 *     预设级软隐藏的 role=status 提示条、级别 chip 过滤；
 *   - 技能预设页（SkillPresetManagerPage）：列表（共享 Badge / Button）、编辑卡片（共享 Card / Field /
 *     Input / Checkbox）、空名校验（StatusAlert danger role=alert + name 输入框 aria-invalid /
 *     aria-describedby 指向 #cdx-preset-error）、提交中（保存中… disabled + aria-busy）、保存成功提示。
 *
 * 数据全部用 `page.route` mock 成受控 fixtures（不读/不写 3080 容器的真实 `~/.dsh/context-domains`）。
 * 每个状态记录：`[data-harness-page]` 标记/类名、页面根角色变量与 expectedDesign 比对、
 * `.ds-btn` 计算样式（高度/圆角/字号）与 expectedComponent(button, md) 比对、共享组件计数、
 * 模块样式标签、按需块 / 共享块 `client.src.js` 的加载记录、控制台错误（必须 0）。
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

/* ───────────────────────────── 受控数据（route mock） ───────────────────────────── */

const SKILL_MD = [
  '---',
  'name: alpha',
  'when: 需要时',
  '---',
  '# alpha 使用说明',
  '',
  '正文第一段',
  '',
  '- 要点一',
  '- 要点二',
  '',
  '## 小节',
  '',
  '```js',
  'const a = 1',
  '```',
].join('\n')

function catalog(overrides = {}) {
  return {
    skills: [
      {
        name: 'alpha',
        level: 'user',
        root: 'dsh',
        provider: 'filesystem',
        chars: 400,
        modelInvocable: true,
        userInvocable: true,
        path: '/home/u/.dsh/skills/alpha/SKILL.md',
      },
      {
        name: 'plug-skill',
        level: 'plugin',
        provider: 'plugin-a',
        chars: 80,
        modelInvocable: true,
        userInvocable: false,
        path: '/p/plug/SKILL.md',
      },
      {
        name: 'beta',
        level: 'preset',
        provider: 'filesystem',
        hidden: false,
        modelInvocable: true,
        userInvocable: true,
        chars: 12,
        path: '/p/beta/SKILL.md',
      },
      { name: 'p-skill', level: 'project', provider: 'filesystem', path: '/repo-a/SKILL.md' },
    ],
    skillsByLevel: { user: 2, plugin: 1, preset: 1, project: 1 },
    disabledSkills: [{ root: 'dsh', name: 'off-skill' }],
    disabledPlugins: [{ provider: 'plugin-off', entryId: 'e-off', moduleName: 'mod-off' }],
    hiddenPresetSkills: [],
    pluginGroups: [
      {
        provider: 'plugin-a',
        entryId: 'e-a',
        moduleName: 'mod-a',
        enabled: true,
        skills: [
          { name: 'plug-skill', level: 'plugin', modelInvocable: true, userInvocable: false, path: '/p/plug/SKILL.md' },
        ],
      },
      { provider: 'plugin-unlinked', skills: [{ name: 'free-skill', level: 'plugin' }] },
    ],
    plugins: [
      { entryId: 'e-a', moduleName: 'mod-a', enabled: true },
      { entryId: 'e-unlinked', moduleName: 'plugin-unlinked', enabled: false },
    ],
    projects: [
      {
        root: '/repo-a',
        cwd: '/repo-a',
        skills: [{ name: 'p-skill', level: 'project', provider: 'filesystem', path: '/repo-a/SKILL.md' }],
      },
    ],
    conflicts: [
      {
        provider: 'dsh-design-system',
        code: 'legacy-design-system-without-row',
        reason: '旧「设计系统」开关在新装配里没有独立行',
        target: 'harness-shell',
      },
    ],
    warnings: [
      { provider: 'dsh-horon', code: 'legacy-unresolved', reason: '找不到对应的新行', target: 'harness-memory' },
    ],
    compaction: { tokens: 4, budgetTokens: 400000, minTokens: 200000, maxTokens: 1000000, stepTokens: 100000 },
    ...overrides,
  }
}

const PRESETS = [
  { id: 'p1', name: '精简模式', description: '只留两个', keep: ['alpha', 'scoped-only'], standardKeep: 1 },
  { id: 'p2', name: '全隐藏', keep: ['scoped-only'], standardKeep: 0 },
  { id: 'p3', name: '老数据', hidden: ['alpha'], standardKeep: 1, description: '' },
]

function presetCatalog() {
  return catalog({
    skills: [
      { name: 'alpha', level: 'user', root: 'dsh', chars: 400, path: '/u/alpha/SKILL.md' },
      { name: 'beta', level: 'preset', provider: 'filesystem', chars: 120, path: '/p/beta/SKILL.md' },
      { name: 'scoped-only', level: 'preset', provider: 'filesystem', chars: 60, path: '/p/scoped/SKILL.md' },
    ],
    skillsByLevel: { user: 1, preset: 2 },
    pluginGroups: [],
    plugins: [],
    projects: [],
    conflicts: [],
    warnings: [],
  })
}

const json = (body, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})
const okEnvelope = (value) => json({ ok: true, value })

/** route mock 的可变状态（目录失败 / 保存延迟）。 */
const state = { catalogFail: false, saveDelayMs: 0 }

async function installRoutes(page) {
  await page.route('**/context-domains/api/**', async (route) => {
    const url = new URL(route.request().url())
    const p = url.pathname.replace('/context-domains/api', '')
    const method = route.request().method()
    if (p === '/catalog') {
      if (state.catalogFail) return route.fulfill(json({ ok: false, error: { code: 'internal', message: '目录读不出来' } }, 500))
      return route.fulfill(okEnvelope(catalog()))
    }
    if (p === '/presets' && method === 'GET') return route.fulfill(okEnvelope({ presets: PRESETS, selected: '' }))
    if (p === '/presets/save' || p === '/presets/delete') {
      if (state.saveDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, state.saveDelayMs))
      return route.fulfill(okEnvelope({ id: 'p4' }))
    }
    if (p === '/skill/read') {
      return route.fulfill(okEnvelope({ content: SKILL_MD, path: '/home/u/.dsh/skills/alpha/SKILL.md' }))
    }
    if (p === '/skills/toggle' || p === '/preset-skills/toggle' || p === '/plugins/toggle' || p === '/plugins/link') {
      return route.fulfill(okEnvelope(undefined))
    }
    if (p === '/compaction') {
      const body = JSON.parse(route.request().postData() ?? '{}')
      return route.fulfill(
        okEnvelope({ tokens: body.tokens, status: { ...catalog().compaction, tokens: body.tokens, budgetTokens: body.tokens * 100000 } }),
      )
    }
    return route.fulfill(json({ ok: false, error: { code: 'not-found', message: `unmocked ${method} ${p}` } }, 404))
  })
  // 预设页要读 /catalog（presetCatalog）；技能页要读完整 catalog。用两套：预设页在 route 里按 referer 区分太脆，
  // 这里简单点：presets 页只关心 /presets 与 /catalog 里的 skills —— 统一给完整 catalog（预设页也会把
  // 标准可见 / 非标准分对，组头计数与 PRESETS 里的 standardKeep 无关，页面自己按 skills 算）。
}

/* ───────────────────────────── 探针 / 断言 ───────────────────────────── */

async function probe(page, wantDark) {
  return page.evaluate((dark) => {
    // 深色标记在同一个 evaluate 里写、同帧读计算样式，避免宿主主题服务异步改回去的竞态。
    if (dark) document.body.setAttribute('data-ds-dark-theme', '')
    else document.body.removeAttribute('data-ds-dark-theme')
    const root = document.querySelector('[data-harness-page]')
    if (root === null) return null
    const cs = getComputedStyle(root)
    const varNames = ['--bg', '--bg-elev', '--bg-input', '--border', '--text', '--text-2', '--text-3', '--accent', '--on-accent', '--danger', '--ok']
    const vars = Object.fromEntries(varNames.map((name) => [name, cs.getPropertyValue(name).trim()]))
    const styleOf = (el) => {
      if (el === null) return null
      const s = getComputedStyle(el)
      return { bg: s.backgroundColor, color: s.color, height: s.height, borderRadius: s.borderTopLeftRadius, fontSize: s.fontSize }
    }
    const count = (selector) => root.querySelectorAll(selector).length
    const btn = root.querySelector('.ds-btn')
    const primaryBtn = root.querySelector('.ds-btn--primary')
    const modal = document.querySelector('.cdx-modal.cdx-modal-read')
    return {
      marker: root.getAttribute('data-harness-page'),
      className: root.className,
      vars,
      btn: styleOf(btn),
      primaryBtn: styleOf(primaryBtn),
      counts: {
        btn: count('.ds-btn'),
        btnPrimary: count('.ds-btn--primary'),
        iconBtn: count('.ds-icon-btn'),
        chip: count('.ds-chip'),
        switch: count('.ds-switch'),
        input: count('.ds-input'),
        select: count('.ds-select'),
        checkbox: count('.ds-checkbox'),
        badge: count('.ds-badge'),
        alert: count('.ds-alert'),
        alertWarn: count('.ds-alert--warn'),
        alertDanger: count('.ds-alert--danger'),
        alertInfo: count('.ds-alert--info'),
        card: count('.ds-card'),
        empty: count('.ds-empty'),
        listItem: count('.ds-list__item'),
        row: count('.cdx-row'),
        presetItem: count('.cdx-preset-item'),
        field: count('.ds-field'),
        skeleton: count('.ds-skeleton'),
        dialog: count('.cdx-modal.cdx-modal-read'),
        dialogRole: document.querySelectorAll('[role="dialog"]').length,
      },
      reader: modal === null
        ? null
        : {
            ariaModal: modal.getAttribute('aria-modal'),
            labelledBy: modal.getAttribute('aria-labelledby'),
            titleId: modal.querySelector('.cdx-modal-title')?.id ?? null,
            titleText: (modal.querySelector('.cdx-modal-title')?.textContent ?? '').trim(),
            focusInside: modal.contains(document.activeElement),
          },
      styleTags: [...document.querySelectorAll('style')]
        .map((style) => [...style.attributes].map((a) => a.name).filter((n) => n.startsWith('data-dsh-') || n.startsWith('data-plugin')))
        .filter((attrs) => attrs.length > 0),
      htmlDesign: document.documentElement.dataset.dsDesign ?? null,
      bodyDark: document.body.hasAttribute('data-ds-dark-theme'),
    }
  }, wantDark)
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
    const button = expectedComponent(designId, 'button', 'sm')
    const prefix = `${designId}-${mode}`
    console.error(`\n=== ${prefix} ===`)
    await withSession({}, async ({ page, consoleErrors }) => {
      const chunks = new Set()
      page.on('response', (response) => {
        const match = /client\.[A-Za-z0-9._-]+\.js/.exec(response.url())
        if (match !== null) chunks.add(match[0])
      })
      await installRoutes(page)
      const shot = async (name) => {
        // 截图前也确保一次深色标记（宿主可能在重绘时按 profile 的 light 偏好把它摘掉）。
        await page.evaluate((dark) => {
          const has = document.body.hasAttribute('data-ds-dark-theme')
          if (dark && !has) document.body.setAttribute('data-ds-dark-theme', '')
          if (!dark && has) document.body.removeAttribute('data-ds-dark-theme')
        }, mode === 'dark')
        await page.waitForTimeout(150)
        const rel = path.join('screens', prefix, `${name}.png`)
        fs.mkdirSync(path.dirname(path.join(OUT, rel)), { recursive: true })
        await page.screenshot({ path: path.join(OUT, rel) })
        results.shots.push({ id: `${prefix}/${name}`, file: rel })
      }
      const toPage = async (key, selector) => {
        await gotoHome(page)
        await storeDesign(page, designId)
        await gotoHome(page)
        if (mode === 'dark') await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''))
        await openCockpit(page, { activeKey: key })
        await page.waitForSelector('[data-harness-page]', { timeout: 15000 })
        if (selector !== undefined) await page.waitForSelector(selector, { timeout: 15000 })
        await page.waitForTimeout(900)
        // 宿主的主题服务在页面加载后会按 profile 的 preference（light）重设一次 body 属性；
        // 等它落定后再写深色标记，避免「刚设置就被宿主摘掉」的竞态。
        await page.evaluate((dark) => {
          if (dark) document.body.setAttribute('data-ds-dark-theme', '')
          else document.body.removeAttribute('data-ds-dark-theme')
        }, mode === 'dark')
        await page.waitForTimeout(200)
      }
      const probeAndCheck = async (name, expectMarker, required) => {
        // 同样再确保一次深色标记：切换页面 / 宿主重绘后它可能被宿主改回去。
        await page.evaluate((dark) => {
          const has = document.body.hasAttribute('data-ds-dark-theme')
          if (dark && !has) document.body.setAttribute('data-ds-dark-theme', '')
          if (!dark && has) document.body.removeAttribute('data-ds-dark-theme')
        }, mode === 'dark')
        await page.waitForTimeout(120)
        const p = await probe(page, mode === 'dark')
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
        if (p.primaryBtn !== null) {
          eqColor(`${prefix}/${name}:primary-btn-bg`, design.roles.accent, p.primaryBtn.bg)
          eqColor(`${prefix}/${name}:primary-btn-fg`, design.roles['on-accent'], p.primaryBtn.color)
        }
        for (const [key, min] of Object.entries(required ?? {})) {
          eq(`${prefix}/${name}:count-${key}`, true, (p.counts[key] ?? 0) >= min)
        }
        return p
      }
      const step = async (name, fn) => {
        try {
          return await fn()
        } catch (error) {
          results.failures.push({ id: `${prefix}/${name}`, error: String(error?.message ?? error).slice(0, 300) })
          console.error(`  FAIL ${name}: ${String(error?.message ?? error).slice(0, 220)}`)
          return null
        }
      }
      const root = '[data-harness-page="context-domains:context-domains"]'
      const presetsRoot = '[data-harness-page="context-domains:context-domains-presets"]'

      // ── 技能页 ────────────────────────────────────────────────
      await step('skills-base', async () => {
        state.catalogFail = false
        await toPage('context-domains', `${root} .cdx-row`)
        await shot('skills-01-base')
        await probeAndCheck('skills-01-base', 'context-domains:context-domains', {
          row: 4,
          chip: 5,
          switch: 4,
          select: 1,
          input: 1,
          alert: 1,
          alertWarn: 1,
          iconBtn: 2,
        })
        const text = await page.locator(root).innerText()
        eq(`${prefix}/skills:counts`, true, text.includes('用户 2 · 插件 1 · 预设 1'))
        eq(`${prefix}/skills:warn-role`, 'status', await page.locator(`${root} .ds-alert--warn`).first().getAttribute('role'))
        eq(`${prefix}/skills:chips`, 5, await page.locator(`${root} .ds-chip`).count())
        eq(`${prefix}/skills:chip-selected`, 1, await page.locator(`${root} .ds-chip[aria-pressed="true"]`).count())
        eq(`${prefix}/skills:search`, '搜索 skill', await page.locator(`${root} input[type="search"]`).getAttribute('aria-label'))
        eq(`${prefix}/skills:no-legacy-skin`, 0, await page.locator(`${root} .cdx-warn, ${root} .cdx-empty, ${root} .cdx-skel, ${root} .cdx-error`).count())
      })

      await step('skills-filter-empty', async () => {
        await page.locator(`${root} input[type="search"]`).fill('zzz')
        await page.waitForSelector(`${root} .ds-empty`, { timeout: 10000 })
        await page.waitForTimeout(500)
        await shot('skills-02-filter-empty')
        await probeAndCheck('skills-02-filter-empty', 'context-domains:context-domains', { empty: 1 })
        const text = await page.locator(`${root} .ds-empty`).innerText()
        eq(`${prefix}/skills:empty-text`, true, text.includes('没有匹配「zzz」的 skill'))
        eq(`${prefix}/skills:empty-clear`, 1, await page.locator(`${root} .ds-empty`).getByRole('button', { name: '清除筛选', exact: true }).count())
        await page.locator(`${root} .ds-empty`).getByRole('button', { name: '清除筛选', exact: true }).click()
        await page.waitForSelector(`${root} .cdx-row`, { timeout: 10000 })
        await page.waitForTimeout(400)
      })

      await step('skills-reader', async () => {
        const readButton = page.locator(`${root} .cdx-row[title="alpha"] button`).filter({ hasText: '阅读' }).first()
        await readButton.click()
        await page.waitForSelector('.cdx-modal.cdx-modal-read', { timeout: 15000 })
        await page.waitForSelector('.cdx-modal.cdx-modal-read .cdx-md', { timeout: 15000 })
        await page.waitForTimeout(600)
        await shot('skills-03-reader')
        const p = await probeAndCheck('skills-03-reader', 'context-domains:context-domains', { dialog: 1, dialogRole: 1 })
        eq(`${prefix}/reader:aria-modal`, 'true', p?.reader?.ariaModal ?? null)
        eq(`${prefix}/reader:labelledby`, true, p?.reader?.labelledBy !== null && p?.reader?.labelledBy === p?.reader?.titleId)
        eq(`${prefix}/reader:title`, 'alpha', p?.reader?.titleText ?? null)
        eq(`${prefix}/reader:focus-inside`, true, p?.reader?.focusInside === true)
        const text = await page.locator('.cdx-modal.cdx-modal-read').innerText()
        eq(`${prefix}/reader:body`, true, text.includes('正文第一段') && text.includes('alpha 使用说明'))
        await page.keyboard.press('Escape')
        await page.waitForTimeout(600)
        eq(`${prefix}/reader:closed-by-escape`, 0, await page.locator('.cdx-modal.cdx-modal-read').count())
        eq(`${prefix}/reader:focus-restored`, true, await page.evaluate(() => {
          const active = document.activeElement
          return active !== null && active.tagName === 'BUTTON' && (active.textContent ?? '').trim() === '阅读'
        }))
      })

      await step('skills-soft-hide', async () => {
        await page.locator(`${root} [role="switch"][aria-label="对 agent 隐藏 beta"]`).click()
        await page.waitForSelector(`${root} .ds-alert--info`, { timeout: 10000 })
        await page.waitForTimeout(500)
        await shot('skills-04-soft-hide')
        await probeAndCheck('skills-04-soft-hide', 'context-domains:context-domains', { alertInfo: 1 })
        eq(`${prefix}/skills:info-role`, 'status', await page.locator(`${root} .ds-alert--info`).first().getAttribute('role'))
        const text = await page.locator(`${root} .ds-alert--info`).innerText()
        eq(`${prefix}/skills:soft-hide-text`, true, text.includes('已对 agent 隐藏（文件没动，扫描仍能扫到）'))
      })

      await step('skills-level-filter', async () => {
        await page.locator(`${root} .ds-chip`).filter({ hasText: '预设1' }).first().click()
        await page.waitForTimeout(600)
        await shot('skills-05-level-filter')
        await probeAndCheck('skills-05-level-filter', 'context-domains:context-domains', { chip: 5 })
        const groups = await page
          .locator(`${root} [role="group"][aria-label$="级"]`)
          .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label')))
        eq(`${prefix}/skills:filtered-groups`, '["预设级"]', JSON.stringify(groups))
        eq(`${prefix}/skills:chip-pressed`, 1, await page.locator(`${root} .ds-chip[aria-pressed="true"]`).count())
      })

      await step('skills-error-retry', async () => {
        state.catalogFail = true
        await toPage('context-domains', `${root} .ds-empty`)
        await page.waitForTimeout(600)
        await shot('skills-06-error')
        await probeAndCheck('skills-06-error', 'context-domains:context-domains', { empty: 1 })
        const text = await page.locator(`${root} .ds-empty`).innerText()
        eq(`${prefix}/skills:error-text`, true, text.includes('目录读取失败：目录读不出来'))
        state.catalogFail = false
        await page.locator(`${root} .ds-empty`).getByRole('button', { name: '重试', exact: true }).click()
        await page.waitForSelector(`${root} .cdx-row`, { timeout: 15000 })
        await page.waitForTimeout(500)
        await shot('skills-07-recovered')
        await probeAndCheck('skills-07-recovered', 'context-domains:context-domains', { row: 4 })
      })

      // ── 技能预设页 ────────────────────────────────────────────
      await step('presets-base', async () => {
        await switchPage(page, 'context-domains-presets')
        await page.waitForSelector(`${presetsRoot} .cdx-preset-item`, { timeout: 15000 })
        await page.waitForTimeout(700)
        await shot('presets-01-base')
        await probeAndCheck('presets-01-base', 'context-domains:context-domains-presets', {
          presetItem: 3,
          badge: 4,
          btn: 3,
          btnPrimary: 1,
        })
        const text = await page.locator(presetsRoot).innerText()
        eq(`${prefix}/presets:items`, true, text.includes('精简模式') && text.includes('全隐藏') && text.includes('保留 2'))
        eq(`${prefix}/presets:new-button`, 1, await page.locator(presetsRoot).getByRole('button', { name: '新建预设', exact: true }).count())
      })

      await step('presets-editor', async () => {
        await page.locator(presetsRoot).getByRole('button', { name: '新建预设', exact: true }).click()
        await page.waitForSelector(`${presetsRoot} .ds-card.cdx-panel`, { timeout: 10000 })
        await page.waitForSelector(`${presetsRoot} .ds-checkbox`, { timeout: 10000 })
        await page.waitForTimeout(600)
        await shot('presets-02-editor')
        await probeAndCheck('presets-02-editor', 'context-domains:context-domains-presets', {
          card: 1,
          checkbox: 3,
          input: 3,
          field: 3,
          btn: 3,
          btnPrimary: 1,
        })
        eq(`${prefix}/presets:editor-fields`, 3, await page.locator(`${presetsRoot} .ds-field`).count())
        eq(`${prefix}/presets:editor-no-new`, 0, await page.locator(presetsRoot).getByRole('button', { name: '新建预设', exact: true }).count())
        eq(`${prefix}/presets:check-label`, true, await page.locator(`${presetsRoot} .ds-field__label`).nth(2).innerText().then((t) => t.includes('已选 0 条 · 标准会话可见')))
      })

      await step('presets-invalid', async () => {
        await page.locator(presetsRoot).getByRole('button', { name: '保存', exact: true }).click()
        await page.waitForSelector(`${presetsRoot} .ds-alert--danger`, { timeout: 10000 })
        await page.waitForTimeout(500)
        await shot('presets-03-invalid')
        await probeAndCheck('presets-03-invalid', 'context-domains:context-domains-presets', { alertDanger: 1, card: 1 })
        eq(`${prefix}/presets:invalid-role`, 'alert', await page.locator(`${presetsRoot} .ds-alert--danger`).first().getAttribute('role'))
        const nameInput = page.locator(`${presetsRoot} .ds-field`).filter({ hasText: '名称' }).locator('input').first()
        eq(`${prefix}/presets:name-invalid`, 'true', await nameInput.getAttribute('aria-invalid'))
        eq(`${prefix}/presets:name-describedby`, 'cdx-preset-error', await nameInput.getAttribute('aria-describedby'))
        eq(`${prefix}/presets:error-id`, 1, await page.locator('#cdx-preset-error').count())
        const text = await page.locator(`${presetsRoot} .ds-alert--danger`).first().innerText()
        eq(`${prefix}/presets:invalid-text`, true, text.includes('预设名称不能为空'))
      })

      await step('presets-busy', async () => {
        state.saveDelayMs = 1500
        await page.locator(`${presetsRoot} .ds-field`).filter({ hasText: '名称' }).locator('input').first().fill('研究模式')
        await page.locator(`${presetsRoot}`).getByRole('button', { name: '保存', exact: true }).click()
        await page.waitForSelector(`${presetsRoot} button[aria-busy="true"]`, { timeout: 5000 })
        await page.waitForTimeout(250)
        await shot('presets-04-busy')
        const saving = page.locator(`${presetsRoot} button[aria-busy="true"]`).first()
        eq(`${prefix}/presets:busy-text`, '保存中…', (await saving.innerText()).trim())
        eq(`${prefix}/presets:busy-disabled`, true, await saving.isDisabled())
        eq(`${prefix}/presets:cancel-disabled`, true, await page.locator(presetsRoot).getByRole('button', { name: '取消', exact: true }).isDisabled())
        await page.waitForSelector(`${presetsRoot} .ds-alert--info`, { timeout: 10000 })
        await page.waitForTimeout(500)
        await shot('presets-05-saved')
        await probeAndCheck('presets-05-saved', 'context-domains:context-domains-presets', { alertInfo: 1, btn: 3 })
        const text = await page.locator(`${presetsRoot} .ds-alert--info`).first().innerText()
        eq(`${prefix}/presets:saved-text`, true, text.includes('已保存技能预设「研究模式」'))
        eq(`${prefix}/presets:info-role`, 'status', await page.locator(`${presetsRoot} .ds-alert--info`).first().getAttribute('role'))
        state.saveDelayMs = 0
      })

      // 块按需加载：入口 + 两页块 + ui-react 共享块（client.src.js）
      eq(`${prefix}/chunks:skills`, true, chunks.has('client.SkillsPage.js'))
      eq(`${prefix}/chunks:presets`, true, chunks.has('client.SkillPresetManagerPage.js'))
      eq(`${prefix}/chunks:shared`, true, chunks.has('client.src.js'))
      // 目录失败那一步是我们自己 mock 的 500，浏览器会给一条 "Failed to load resource" 控制台错误；
      // 除它之外不许有别的控制台错误（脚本错误 / React 报错 / 未捕获异常都算）。
      const unexpectedConsole = consoleErrors.filter((text) => !text.includes('Failed to load resource'))
      eq(`${prefix}/console-errors`, 0, unexpectedConsole.length)
      eq(`${prefix}/console-expected-500`, 1, consoleErrors.length - unexpectedConsole.length)
      for (const error of unexpectedConsole) results.failures.push({ id: `${prefix}/console`, error: error.slice(0, 300) })
    })
  }
}

results.finishedAt = new Date().toISOString()
results.passed = results.checks.filter((c) => c.pass).length
results.failed = results.checks.filter((c) => !c.pass).length
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(results, null, 2))
console.log(`shots=${results.shots.length} checks=${results.checks.length} passed=${results.passed} failed=${results.failed} failures=${results.failures.length}`)
if (results.failed > 0 || results.failures.length > 0) {
  console.error('first failures:', JSON.stringify([...results.checks.filter((c) => !c.pass), ...results.failures].slice(0, 10), null, 2))
  process.exitCode = 1
}
