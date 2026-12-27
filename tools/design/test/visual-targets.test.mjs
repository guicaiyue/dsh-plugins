/**
 * tools/design/visual 的目标清单（来自 modules/*\/module.json）与期望样式推导测试。
 *
 * Run with: node --test tools/design/test/visual-targets.test.mjs
 *
 * 不依赖 3080 / 浏览器：只测生成器、校验器、targets.json 一致性与 expect.mjs 的纯函数。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { spawnSync } from 'node:child_process'

import { REPO_ROOT, loadPages } from '../system/lib/design-data.mjs'
import {
  TARGETS_PATH,
  buildTargetManifest,
  buildTargetManifestFromPages,
  compareTargets,
  parseTargetsDocument,
  readTargetsFile,
} from '../visual/targets.mjs'
import {
  REPRESENTATIVE_KINDS,
  buildComponentExpectations,
  expectedElementStyle,
  expectedRootVars,
} from '../visual/lib/expect.mjs'

const TARGETS_CLI = path.join(REPO_ROOT, 'tools/design/visual/targets.mjs')

function runTargetsCli(args) {
  return spawnSync(process.execPath, [TARGETS_CLI, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
}

function writeTempTargets(document) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-visual-targets-'))
  const file = path.join(dir, 'targets.json')
  fs.writeFileSync(file, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
  return file
}

test('buildTargetManifest：13 页 / 6 模块，按 order 升序，字段齐全', () => {
  const manifest = buildTargetManifest()
  const pages = loadPages()
  assert.equal(pages.length, 13, 'modules/*/module.json 当前应有 13 页')
  assert.equal(manifest.version, 2)
  assert.equal(manifest.targets.length, pages.length)
  assert.equal(manifest.coverage.pages, pages.length)
  assert.equal(manifest.coverage.modules, 6)
  assert.deepEqual(Object.keys(manifest.coverage.byModule).sort(), [
    'archify',
    'context-domains',
    'credentials',
    'distribution',
    'memory',
    'shell',
  ])
  const total = Object.values(manifest.coverage.byModule).reduce((sum, count) => sum + count, 0)
  assert.equal(total, pages.length)

  for (const target of manifest.targets) {
    assert.equal(typeof target.key, 'string')
    assert.equal(typeof target.module, 'string')
    assert.equal(typeof target.label, 'string')
    assert.equal(typeof target.order, 'number')
    assert.equal(target.selector, `[data-harness-page="${target.module}:${target.key}"]`)
    assert.equal(target.marker, `${target.module}:${target.key}`)
    assert.equal(target.route, '/')
    assert.equal(target.package, 'dsh-harness')
  }
  const orders = manifest.targets.map((target) => target.order)
  assert.deepEqual(orders, [...orders].sort((a, b) => a - b), 'targets 按 order 升序')
  assert.equal(new Set(manifest.targets.map((target) => target.key)).size, pages.length, 'key 唯一')
  assert.deepEqual(
    manifest.targets.map((target) => target.key).sort(),
    pages.map((page) => page.key).sort(),
    'targets 覆盖 loadPages() 的全部页面',
  )
  const first = manifest.targets[0]
  assert.equal(first.key, 'design-system')
  assert.equal(first.module, 'shell')
  assert.equal(first.label, '设计系统')
  assert.equal(first.order, 5)
})

test('targets.json 与 module.json 现算结果完全一致（第三处入口一致性）', () => {
  const manifest = buildTargetManifest()
  const fromFile = readTargetsFile(TARGETS_PATH)
  assert.deepEqual(fromFile.targets, manifest.targets)
  const comparison = compareTargets(manifest, fromFile.targets)
  assert.equal(comparison.ok, true, JSON.stringify(comparison))
  assert.deepEqual(comparison.missing, [])
  assert.deepEqual(comparison.extra, [])
  assert.deepEqual(comparison.changed, [])
})

test('compareTargets：缺页 / 多页 / 字段变更都能报出来', () => {
  const manifest = buildTargetManifest()
  const full = manifest.targets.map((target) => ({ ...target }))

  const missing = full.filter((target) => target.key !== 'design-system')
  const missingResult = compareTargets(manifest, missing)
  assert.equal(missingResult.ok, false)
  assert.deepEqual(missingResult.missing, ['design-system'])
  assert.deepEqual(missingResult.extra, [])

  const extra = [
    ...full,
    {
      key: 'new-page',
      module: 'shell',
      label: '新页',
      order: 99,
      selector: '[data-harness-page="shell:new-page"]',
      marker: 'shell:new-page',
      route: '/',
      package: 'dsh-harness',
    },
  ]
  const extraResult = compareTargets(manifest, extra)
  assert.equal(extraResult.ok, false)
  assert.deepEqual(extraResult.extra, ['new-page'])
  assert.deepEqual(extraResult.missing, [])

  const changed = full.map((target) =>
    target.key === 'plugin-updater' ? { ...target, label: '插件更新（改名）', order: 41 } : target,
  )
  const changedResult = compareTargets(manifest, changed)
  assert.equal(changedResult.ok, false)
  assert.deepEqual(changedResult.changed.map((item) => item.key), ['plugin-updater'])
  assert.equal(changedResult.changed[0].diff.label.expected, '插件更新')
  assert.equal(changedResult.changed[0].diff.label.actual, '插件更新（改名）')
  assert.equal(changedResult.changed[0].diff.order.actual, 41)

  const same = compareTargets(manifest, full)
  assert.equal(same.ok, true)
  assert.equal(same.expectedCount, full.length)
  assert.equal(same.actualCount, full.length)
})

test('buildTargetManifestFromPages：重复 key / 缺 moduleId / 缺 key 直接报错', () => {
  assert.throws(
    () =>
      buildTargetManifestFromPages([
        { moduleId: 'shell', key: 'a', label: 'A', order: 1 },
        { moduleId: 'shell', key: 'a', label: 'A2', order: 2 },
      ]),
    /key 重复/,
  )
  assert.throws(
    () => buildTargetManifestFromPages([{ key: 'a', label: 'A', order: 1 }]),
    /缺少 moduleId/,
  )
  assert.throws(
    () => buildTargetManifestFromPages([{ moduleId: 'shell', label: 'A', order: 1 }]),
    /缺少 key/,
  )
})

test('parseTargetsDocument：页面目标缺 module/label/order 报错；旧路由目标兼容', () => {
  const missingModule = () => parseTargetsDocument({ targets: [{ key: 'a', label: 'A', order: 1 }] })
  assert.throws(missingModule, /缺少 module 字段/)
  const missingLabel = () => parseTargetsDocument({ targets: [{ key: 'a', module: 'shell', order: 1 }] })
  assert.throws(missingLabel, /缺少 label 字段/)
  const missingOrder = () => parseTargetsDocument({ targets: [{ key: 'a', module: 'shell', label: 'A' }] })
  assert.throws(missingOrder, /缺少数字 order 字段/)

  const legacy = parseTargetsDocument([
    { package: 'dsh-harness', route: '/', label: '驾驶舱', click: '.foo', waitFor: '.bar' },
  ])
  assert.equal(legacy.targets.length, 1)
  assert.equal(legacy.targets[0].key, null)
  assert.equal(legacy.targets[0].route, '/')
  assert.equal(legacy.targets[0].label, '驾驶舱')
  assert.equal(legacy.targets[0].click, '.foo')
  assert.equal(legacy.targets[0].waitFor, '.bar')

  const minimal = parseTargetsDocument({ targets: [{ key: 'a', module: 'shell', label: 'A', order: 1 }] })
  assert.equal(minimal.targets[0].selector, '[data-harness-page="shell:a"]')
  assert.equal(minimal.targets[0].route, '/')
})

test('targets.mjs CLI：--check 通过；缺页/多页文件 --check 退出 1；--stdout 输出 13 页', () => {
  const ok = runTargetsCli(['--check'])
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stdout, /一致：13 页/)

  const manifest = buildTargetManifest()
  const missingFile = writeTempTargets({
    ...manifest,
    targets: manifest.targets.filter((target) => target.key !== 'dsh-horon'),
  })
  const missing = runTargetsCli(['--check', '--file', missingFile])
  assert.equal(missing.status, 1)
  assert.match(missing.stdout, /缺页/)
  assert.match(missing.stdout, /dsh-horon/)

  const extraFile = writeTempTargets({
    ...manifest,
    targets: [
      ...manifest.targets,
      { key: 'ghost-page', module: 'shell', label: '幽灵页', order: 999, route: '/', package: 'dsh-harness' },
    ],
  })
  const extra = runTargetsCli(['--check', '--file', extraFile])
  assert.equal(extra.status, 1)
  assert.match(extra.stdout, /多页/)
  assert.match(extra.stdout, /ghost-page/)

  const stdout = runTargetsCli(['--stdout'])
  assert.equal(stdout.status, 0, stdout.stderr)
  const parsed = JSON.parse(stdout.stdout)
  assert.equal(parsed.targets.length, 13)
  assert.equal(parsed.coverage.pages, parsed.targets.length)
})

test('expect.mjs：期望值由设计数据/recipes 现算（不抄颜色表）', () => {
  const paperDark = expectedRootVars('paper', 'dark')
  assert.equal(paperDark.roles['--bg'], '#1e1c19')
  assert.equal(paperDark.roles['--accent'], '#e0a96d')
  assert.equal(paperDark.scales['--ctl-md'], '34px')
  assert.equal(paperDark.host['--dsw-alias-bg-base'], '#1e1c19')
  assert.equal(paperDark.host['--dsw-alias-brand-primary'], '#e0a96d')

  const stoneLight = expectedRootVars('stone', 'light')
  assert.equal(stoneLight.roles['--bg'], '#fcfcfb')
  assert.notEqual(stoneLight.roles['--bg'], paperDark.roles['--bg'])
  assert.equal(stoneLight.scales['--ctl-md'], '28px')

  // paper 的 button md recipe：radius=pill(999px)、fs=xs(12.5px)、height=md(34px)
  const paperButton = expectedElementStyle('paper', 'dark', 'button', 'ds-btn ds-btn--primary')
  assert.equal(paperButton.style.height.value, '34px')
  assert.equal(paperButton.style.borderRadius.value, '999px')
  assert.equal(paperButton.style.fontSize.value, '12.5px')
  assert.equal(paperButton.style.backgroundColor.value, '#e0a96d')
  assert.equal(paperButton.style.color.value, '#1e1c19')
  assert.equal(paperButton.style.fontWeight.value, '600')

  // paper 的 button sm recipe：height=sm(28px)、fs=2xs(11.5px)、radius=pill
  const paperSm = expectedElementStyle('paper', 'dark', 'button', 'ds-btn ds-btn--sm ds-btn--primary')
  assert.equal(paperSm.style.height.value, '28px')
  assert.equal(paperSm.style.fontSize.value, '11.5px')
  assert.equal(paperSm.style.borderRadius.value, '999px')

  // stone 的 button md recipe：radius=pill、fs=2xs(11px)、height=md(28px)；sm：height=xl(36px)、radius=xs(4px)
  const stoneButton = expectedElementStyle('stone', 'light', 'button', 'ds-btn')
  assert.equal(stoneButton.style.height.value, '28px')
  assert.equal(stoneButton.style.borderRadius.value, '999px')
  assert.equal(stoneButton.style.fontSize.value, '11px')
  assert.equal(stoneButton.style.color.value, '#1d1c1a')
  const stoneSm = expectedElementStyle('stone', 'light', 'button', 'ds-btn ds-btn--sm')
  assert.equal(stoneSm.style.height.value, '36px')
  assert.equal(stoneSm.style.borderRadius.value, '4px')

  // 输入框：paper text-field md → radius=md(14px)、height=md(34px)、bg=bg-input、border=border-strong
  const input = expectedElementStyle('paper', 'dark', 'input', 'ds-input')
  assert.equal(input.style.height.value, '34px')
  assert.equal(input.style.borderRadius.value, '14px')
  assert.equal(input.style.backgroundColor.value, '#2b2824')
  assert.equal(input.style.borderTopColor.value, '#514b44')

  // 卡片：paper card recipe radius=lg(20px)、pad=4；颜色只用 text；raised 才断言背景
  const card = expectedElementStyle('paper', 'dark', 'card', 'ds-card')
  assert.equal(card.style.borderRadius.value, '20px')
  assert.equal(card.style.color.value, '#f1ece4')
  assert.equal(card.style.backgroundColor, undefined)
  const raised = expectedElementStyle('paper', 'dark', 'card', 'ds-card ds-card--raised')
  assert.equal(raised.style.backgroundColor.value, '#292622')

  // 徽标：paper badge recipe radius=pill、fs=xs；默认 color=text-2、bg=bg-menu；色调只断言 color
  const badge = expectedElementStyle('paper', 'dark', 'badge', 'ds-badge')
  assert.equal(badge.style.borderRadius.value, '999px')
  assert.equal(badge.style.fontSize.value, '12.5px')
  assert.equal(badge.style.color.value, '#c7c0b5')
  assert.equal(badge.style.backgroundColor.value, '#2f2b26')
  const accentBadge = expectedElementStyle('paper', 'dark', 'badge', 'ds-badge ds-badge--accent')
  assert.equal(accentBadge.style.color.value, '#e0a96d')
  assert.equal(accentBadge.style.backgroundColor, undefined)

  // 代表元素清单固定，且每个 kind 都有可断言的样式
  assert.deepEqual(REPRESENTATIVE_KINDS, ['button', 'button-primary', 'input', 'select', 'card', 'badge'])
  for (const kind of REPRESENTATIVE_KINDS) {
    const style = expectedElementStyle('mist', 'light', kind, '').style
    assert.ok(Object.keys(style).length > 0, `${kind} 应至少有一个期望属性`)
  }

  // 组件期望表覆盖三套设计 × 两明暗
  for (const design of ['stone', 'mist', 'paper']) {
    for (const mode of ['light', 'dark']) {
      const components = buildComponentExpectations(design, mode).components
      assert.ok(components.button.md.height.value, `${design}/${mode} button md height`)
      assert.ok(components.input.md.radius.value, `${design}/${mode} input radius`)
      assert.ok(components.card.md.radius.value, `${design}/${mode} card radius`)
      assert.ok(components.badge.md.fs.value, `${design}/${mode} badge fs`)
    }
  }
})
