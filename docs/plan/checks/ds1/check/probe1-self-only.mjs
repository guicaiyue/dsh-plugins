// DS1 检查 · 探测 1：「只做自更新」是不是真
// 直接 import 被检查工作树的 TS 源码（只读），跑 normalizeConfig / createUpdater 的行为，
// 再对 modules/distribution 做文案与旧包名的 grep。输出 PASS/FAIL 行，失败退出 1。
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const REPO = process.env.DS1_REPO ?? '/home/xirizhi/work/worktrees/dsh-plugins/ds1'
const mod = (rel) => import(pathToFileURL(path.join(REPO, 'modules/distribution', rel)).href)
const { normalizeConfig, DEFAULT_MANAGED, SELF_ENTRY } = await mod('src/host/config.ts')
const { createUpdater } = await mod('src/host/updater.ts')

const lines = []
let failures = 0
const check = (name, fn) => {
  try {
    const detail = fn()
    lines.push(`PASS  ${name}${detail === undefined ? '' : ` — ${detail}`}`)
  } catch (error) {
    failures += 1
    lines.push(`FAIL  ${name} — ${error instanceof Error ? error.message : String(error)}`)
  }
}
const checkAsync = async (name, fn) => {
  try {
    const detail = await fn()
    lines.push(`PASS  ${name}${detail === undefined ? '' : ` — ${detail}`}`)
  } catch (error) {
    failures += 1
    lines.push(`FAIL  ${name} — ${error instanceof Error ? error.message : String(error)}`)
  }
}

// ── 1. 缺省受管清单 ───────────────────────────────────────────────────────────
check('缺省受管清单只有 dsh-harness 一条', () => {
  assert.deepEqual(DEFAULT_MANAGED.map((e) => ({ ...e })), [
    { dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' },
  ])
  const cfg = normalizeConfig(undefined)
  assert.deepEqual(cfg.managed.map((e) => ({ ...e })), [{ dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' }])
  assert.deepEqual(cfg.managed[0], { ...SELF_ENTRY })
  assert.equal(cfg.managed.length, 1)
  return `managed=${JSON.stringify(cfg.managed)} warnings=${JSON.stringify(cfg.warnings)}`
})

// ── 2. 旧多包配置：忽略并 warn ────────────────────────────────────────────────
const LEGACY_8 = [
  { dir: 'dsh-leftpanel', name: '@xirizhi/dsh-leftpanel', pack: 'dsh-leftpanel' },
  { dir: 'dsh-context-domains', name: 'dsh-context-domains', pack: 'dsh-context-domains' },
  { dir: 'dsh-archify-projects', name: 'dsh-archify-projects', pack: 'dsh-archify-projects' },
  { dir: 'dsh-horon', name: 'dsh-horon', pack: 'dsh-horon' },
  { dir: 'dsh-cockpit', name: 'dsh-cockpit', pack: 'dsh-cockpit' },
  { dir: 'dsh-design-system', name: 'dsh-design-system', pack: 'dsh-design-system' },
  { dir: 'dsh-credentials-vaultwarden', name: '@xirizhi/dsh-credentials-vaultwarden', pack: 'dsh-credentials-vaultwarden' },
  { dir: 'dsh-mobile-plugin', name: '@xirizhi/dsh-mobile-plugin', pack: 'dsh-mobile-plugin' },
]

check('旧 8 包 managed 配置：全部忽略并逐条 warn，受管清单仍只有本包', () => {
  const cfg = normalizeConfig({ managed: LEGACY_8 })
  assert.deepEqual(cfg.managed.map((e) => e.name), ['dsh-harness'])
  const ignored = cfg.warnings.filter((w) => /ignored: distribution only updates dsh-harness/.test(w))
  assert.equal(ignored.length, 8)
  for (const entry of LEGACY_8) {
    assert.ok(ignored.some((w) => w.includes(entry.name)), `缺 ${entry.name} 的忽略 warn`)
  }
  assert.ok(cfg.warnings.some((w) => /using the built-in self entry/.test(w)))
  return `warnings=${JSON.stringify(cfg.warnings)}`
})

check('旧配置混入本包条目：只留归一化后的本包一条', () => {
  const cfg = normalizeConfig({
    managed: [
      { dir: 'dsh-harness', name: '@xirizhi/dsh-harness', pack: 'dsh-harness' },
      { dir: 'dsh-leftpanel', name: '@xirizhi/dsh-leftpanel', pack: 'dsh-leftpanel' },
    ],
  })
  assert.deepEqual(cfg.managed.map((e) => ({ ...e })), [
    { dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' },
  ])
  assert.ok(cfg.warnings.some((w) => /normalized to dsh-harness/.test(w)))
  assert.ok(cfg.warnings.some((w) => /dsh-leftpanel.*ignored/.test(w)))
  return `warnings=${JSON.stringify(cfg.warnings)}`
})

check('managed 为空/非法/重复：退回内置自条目并 warn', () => {
  const empty = normalizeConfig({ managed: [] })
  assert.deepEqual(empty.managed.map((e) => e.name), ['dsh-harness'])
  assert.ok(empty.warnings.some((w) => /managed list is empty or invalid/.test(w)))
  const invalid = normalizeConfig({ managed: [null, 7, { dir: 'bad dir', name: 'x' }] })
  assert.deepEqual(invalid.managed.map((e) => e.name), ['dsh-harness'])
  assert.equal(invalid.warnings.filter((w) => /managed entry must be an object/.test(w)).length, 2)
  assert.ok(invalid.warnings.some((w) => /invalid managed entry/.test(w)))
  const dup = normalizeConfig({
    managed: [
      { dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' },
      { dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' },
    ],
  })
  assert.deepEqual(dup.managed.map((e) => e.name), ['dsh-harness'])
  assert.ok(dup.warnings.some((w) => /duplicate managed entry/.test(w)))
  return 'empty/invalid/duplicate 都退回本包一条'
})

// ── 3. 运行时：旧配置下 state 只有一行，别包选择器不可更新 ───────────────────
const bundle = {
  name: 'dsh-harness',
  installed: true,
  version: '0.1.2',
  availability: 'profile',
  source: 'dsh-harness@0.1.2',
  enabled: true,
}
function releaseList() {
  const rel = (tag, name) => ({
    id: tag.length,
    tag_name: tag,
    draft: false,
    prerelease: false,
    html_url: `https://github.com/guicaiyue/dsh-plugins/releases/tag/${tag}`,
    published_at: '2026-12-23T00:00:00Z',
    assets: [
      {
        name,
        browser_download_url: `https://github.com/guicaiyue/dsh-plugins/releases/download/${tag}/${name}`,
        size: 1,
        updated_at: '2026-12-23T00:00:00Z',
      },
    ],
  })
  return [
    rel('dsh-harness-v0.2.0', 'dsh-harness-0.2.0.tgz'),
    rel('dsh-leftpanel-v9.9.9', 'dsh-leftpanel-9.9.9.tgz'),
    rel('dsh-horon-v1.6.6', 'dsh-horon-1.6.6.tgz'),
  ]
}
const jsonResponse = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

await checkAsync('旧 8 包 managed 配置下：state 只有 dsh-harness 一行，listBundles 只问本包', async () => {
  const listCalls = []
  const warns = []
  const updater = createUpdater({
    config: { managed: LEGACY_8 },
    getManager: () => ({
      async listBundles({ names } = {}) {
        listCalls.push(names)
        return [bundle]
      },
      async installBundle() {
        return { application: 'applied' }
      },
    }),
    fetchImpl: async () => jsonResponse(releaseList()),
    logger: { warn: (m) => warns.push(m) },
  })
  const state = await updater.state({ force: true })
  assert.equal(state.packages.length, 1)
  assert.equal(state.packages[0].name, 'dsh-harness')
  assert.equal(state.packages[0].latest.version, '0.2.0')
  assert.deepEqual(listCalls, [['dsh-harness']])
  const ignored = warns.filter((w) => /ignored: distribution only updates dsh-harness/.test(w))
  assert.equal(ignored.length, 8)
  assert.ok(warns.every((w) => !w.includes('[distribution]')))
  return `warns=${warns.length} 条（其中 ignored=${ignored.length}）`
})

await checkAsync('别包选择器一律 unknown managed plugin（无逃生口）', async () => {
  const installs = []
  const updater = createUpdater({
    config: { managed: LEGACY_8 },
    getManager: () => ({
      async listBundles() {
        return [bundle]
      },
      async installBundle(spec, options) {
        installs.push({ spec, options })
        return { application: 'applied' }
      },
    }),
    fetchImpl: async () => jsonResponse(releaseList()),
  })
  for (const selector of ['dsh-leftpanel', '@xirizhi/dsh-leftpanel', 'dsh-horon', 'dsh-mobile-plugin', 'dsh-plugin-updater']) {
    await assert.rejects(() => updater.updatePackage(selector), /unknown managed plugin/)
  }
  assert.equal(installs.length, 0)
  return '5 个别包选择器全部拒绝，installBundle 0 次'
})

await checkAsync('本包可检查可更新（旧配置下也能把 dsh-harness 升上去）', async () => {
  const installs = []
  const updater = createUpdater({
    config: { managed: LEGACY_8 },
    getManager: () => ({
      async listBundles() {
        return [bundle]
      },
      async installBundle(spec, options) {
        installs.push({ spec, options })
        return { application: 'applied', enabled: true }
      },
    }),
    fetchImpl: async () => jsonResponse(releaseList()),
  })
  const result = await updater.updatePackage('dsh-harness')
  assert.equal(result.status, 'updated')
  assert.equal(result.to, '0.2.0')
  assert.equal(installs.length, 1)
  assert.equal(
    installs[0].spec,
    'https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.2.0/dsh-harness-0.2.0.tgz',
  )
  return `spec=${installs[0].spec}`
})

// ── 4. 源码/文案残留 grep ────────────────────────────────────────────────────
async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) await walk(full, out)
    else out.push(full)
  }
  return out
}
const files = await walk(path.join(REPO, 'modules/distribution'))
const rel = (file) => path.relative(REPO, file)
const texts = new Map()
for (const file of files) texts.set(file, await readFile(file, 'utf8'))

const forbiddenCopy = ['不更新自己', '其它插件', '其他插件', 'other plugins', 'other sibling', 'sibling plugins', '八个插件', '八个旧插件', '兄弟插件']
const { UPDATER_MESSAGES, PACKAGE_COPY } = await mod('src/shared/messages.ts')
const stripComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

check('用户可见文案（UPDATER_MESSAGES 全部 zh/en、PACKAGE_COPY、页面 JSX 文本）没有「不更新自己 / 其它插件」残留', () => {
  const hits = []
  for (const [key, entry] of Object.entries(UPDATER_MESSAGES)) {
    for (const [locale, value] of Object.entries(entry)) {
      for (const phrase of forbiddenCopy) {
        if (value.includes(phrase)) hits.push(`messages.${key}.${locale} 含「${phrase}」`)
      }
    }
  }
  for (const [key, value] of Object.entries(PACKAGE_COPY)) {
    if (key !== 'dsh-harness') hits.push(`PACKAGE_COPY 多了 ${key}`)
  }
  const page = stripComments(texts.get(path.join(REPO, 'modules/distribution/src/client/PluginUpdaterPage.tsx')))
  const item = stripComments(texts.get(path.join(REPO, 'modules/distribution/src/client/UpdaterItem.tsx')))
  for (const phrase of forbiddenCopy) {
    if (page.includes(phrase)) hits.push(`PluginUpdaterPage.tsx 非注释部分含「${phrase}」`)
    if (item.includes(phrase)) hits.push(`UpdaterItem.tsx 非注释部分含「${phrase}」`)
  }
  assert.deepEqual(hits, [])
  return `检查 ${Object.keys(UPDATER_MESSAGES).length} 条文案 × 2 语 + 两个组件`
})

check('宿主源码（去注释）没有旧八包名；测试用旧包名只作「被忽略」的夹具', () => {
  const oldNames = [
    'dsh-leftpanel',
    'dsh-context-domains',
    'dsh-archify-projects',
    'dsh-horon',
    'dsh-cockpit',
    'dsh-design-system',
    'dsh-credentials-vaultwarden',
    'dsh-mobile-plugin',
  ]
  const hits = []
  for (const [file, text] of texts) {
    if (!/\/src\//.test(file)) continue
    const code = stripComments(text)
    for (const name of oldNames) {
      if (code.includes(name)) hits.push(`${rel(file)} 非注释部分出现 ${name}`)
    }
  }
  assert.deepEqual(hits, [])
  const testFiles = [...texts.keys()].filter((file) => /\/test\//.test(file))
  const testHits = testFiles.filter((file) =>
    oldNames.some((name) => texts.get(file).includes(name)) || texts.get(file).includes('dsh-leftpanel'),
  ).length
  return `源码 0 处旧包名；${testHits}/${testFiles.length} 个测试文件把旧包名当「必须被忽略」的夹具`
})

check('构建产物（宿主 distribution.js、页面块）的字符串字面量里没有「其它插件 / 不更新自己 / 旧八包名」', () => {
  const built = [
    path.join(REPO, 'packages/dsh-harness/lib/modules/distribution/distribution.js'),
    path.join(REPO, 'packages/dsh-harness/dist/client.PluginUpdaterPage.js'),
  ]
  const hits = []
  for (const file of built) {
    const text = readFileSync(file, 'utf8')
    const literals = [...text.matchAll(/["'`]([^"'`\n]*)["'`]/g)].map((match) => match[1])
    for (const literal of literals) {
      for (const phrase of [...forbiddenCopy, 'dsh-leftpanel', 'dsh-horon', 'dsh-mobile-plugin']) {
        if (literal.includes(phrase)) hits.push(`${path.relative(REPO, file)} 字面量含「${phrase}」: ${literal.slice(0, 80)}`)
      }
    }
  }
  assert.deepEqual(hits, [])
  return `检查 ${built.length} 个构建产物的全部字符串字面量`
})

// ── 5. 旧包仍是旧规则（对照：旧包未改，34 条继续测旧行为） ──────────────────
await checkAsync('旧包 dsh-plugin-updater 仍保留旧八包清单与「不更新自己」规则（对照，说明 DS1 未动旧包）', async () => {
  const oldConfig = await import(pathToFileURL(path.join(REPO, 'packages/dsh-plugin-updater/lib/config.js')).href)
  const cfg = oldConfig.normalizeConfig(undefined)
  assert.equal(cfg.managed.length, 8)
  assert.equal(cfg.managed.some((e) => e.dir === 'dsh-plugin-updater'), false)
  return `旧包 DEFAULT_MANAGED=${cfg.managed.length} 条，且不含自己`
})

console.log(lines.join('\n'))
console.log(`\nprobe1: ${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}`)
process.exit(failures === 0 ? 0 : 1)
