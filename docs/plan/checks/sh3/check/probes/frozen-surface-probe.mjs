#!/usr/bin/env node
// 冻结面 grep 对拍（转成断言，便于 run-check 计 PASS/FAIL）：
//   路由 / 数据文件 / 两个存储键 / DOM 属性 / slot / 设置页 section / locale 命名空间 /
//   CSS 类名 / <style data-plugin> / 文案 key 集。
// 旧实现只读：packages/dsh-leftpanel/{index.js,client/client.js}。
// 另打印一条 GAP：tools/contract-guard/identifiers.json 里 leftpanel 的 source.file:line
// 仍指向旧包（SH5 删旧包前要改，但 SH3 地界不许动 tools/contract-guard）。
//
//   node docs/plan/checks/sh3/check/probes/frozen-surface-probe.mjs
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const WORKTREE = process.env.SH3_WORKTREE ?? resolve(HERE, '../../../../../..')
const read = (rel) => readFileSync(join(WORKTREE, rel), 'utf8')

const oldHost = read('packages/dsh-leftpanel/index.js')
const oldClient = read('packages/dsh-leftpanel/client/client.js')
const newHost = read('modules/shell/src/host/leftpanel-state.ts')
const newRow = read('modules/shell/src/host/leftpanel.ts')
const newConstants = read('modules/shell/src/client/leftpanel/constants.ts')
const newClientDir = 'modules/shell/src/client/leftpanel'
const newClientFiles = readdirSync(join(WORKTREE, newClientDir)).filter((name) => /\.tsx?$/.test(name))
const newClient = newClientFiles.map((name) => read(`${newClientDir}/${name}`)).join('\n')
const newStyles = read(`${newClientDir}/styles.ts`)

let pass = 0
let fail = 0
const check = (name, fn) => {
  try {
    const detail = fn()
    pass += 1
    console.log(`PASS ${name}${detail === undefined ? '' : `\n     ${detail}`}`)
  } catch (error) {
    fail += 1
    console.log(`FAIL ${name}\n     ${error instanceof Error ? error.message : String(error)}`)
  }
}
const uniq = (list) => [...new Set(list)].sort()
const matches = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1])

// ── 1. 路由 ────────────────────────────────────────────────────────────────
check('路由 /api/left-panel/state：旧包声明与新宿主行/浏览器常量逐字一致', () => {
  const oldRoute = matches(oldHost, /STATE_PATH = '([^']+)'/g)[0]
  const newHostRoute = matches(newHost, /STATE_PATH = '([^']+)'/g)[0]
  const newClientRoute = matches(newConstants, /STATE_PATH = '([^']+)'/g)[0]
  assert.equal(oldRoute, '/api/left-panel/state')
  assert.equal(newHostRoute, oldRoute)
  assert.equal(newClientRoute, oldRoute)
  return `旧=${oldRoute} 新宿主=${newHostRoute} 新浏览器=${newClientRoute}`
})

// ── 2. 数据文件 ────────────────────────────────────────────────────────────
check('数据文件 left-panel.json：旧包 join(homeDir, ...) 与新 resolveStateFile 一致', () => {
  const oldFile = matches(oldHost, /join\(homeDir, '([^']+)'\)/g)[0]
  const newFile = matches(newHost, /join\(homeDir, '([^']+)'\)/g)[0]
  assert.equal(oldFile, 'left-panel.json')
  assert.equal(newFile, oldFile)
  return `旧=${oldFile} 新=${newFile}`
})

// ── 3. 两个浏览器存储键 ────────────────────────────────────────────────────
check('存储键 dsh-leftpanel:hidden / dsh-leftpanel:collection 逐字一致', () => {
  const oldHidden = matches(oldClient, /MIRROR_KEY = '([^']+)'/g)[0]
  const oldCollection = matches(oldClient, /COLLECTION_MIRROR_KEY = '([^']+)'/g)[0]
  const newHidden = matches(newConstants, /MIRROR_KEY = '([^']+)'/g)[0]
  const newCollection = matches(newConstants, /COLLECTION_MIRROR_KEY = '([^']+)'/g)[0]
  assert.equal(oldHidden, 'dsh-leftpanel:hidden')
  assert.equal(oldCollection, 'dsh-leftpanel:collection')
  assert.equal(newHidden, oldHidden)
  assert.equal(newCollection, oldCollection)
  return `hidden=${newHidden} collection=${newCollection}`
})

// ── 4. DOM 属性 ────────────────────────────────────────────────────────────
const ATTRS = ['hidden', 'collection', 'card', 'more-hidden', 'pinned', 'harvest']
check(`DOM 属性 data-dsh-leftpanel-*：旧=${ATTRS.join('/')}（subcard 旧包只声明未设置）与新的设置处一致`, () => {
  const oldAttrs = uniq(matches(oldClient, /(data-dsh-leftpanel-[a-z-]+)/g))
  const newAttrs = uniq(matches(newClient, /(data-dsh-leftpanel-[a-z-]+)/g))
  const expected = ATTRS.map((name) => `data-dsh-leftpanel-${name}`).sort()
  // 旧包多一个只声明、从未 setAttribute 的 subcard。
  assert.deepEqual(oldAttrs, [...expected, 'data-dsh-leftpanel-subcard'].sort())
  assert.deepEqual(newAttrs, expected)
  const setInOld = uniq(matches(oldClient, /setAttribute\('(data-dsh-leftpanel-[a-z-]+)'/g))
  assert.ok(!setInOld.includes('data-dsh-leftpanel-subcard'), '旧包从未设置 subcard')
  return `旧=${oldAttrs.join(',')} 新=${newAttrs.join(',')}`
})
check('「更多」折起属性 data-dsh-leftpanel-more-hidden 与 harvest 仍被设置/摘掉', () => {
  // 新实现用常量名（HARVEST_ATTR / MORE_HIDE_ATTR），这里确认常量值与设置处都在。
  assert.ok(newConstants.includes("HARVEST_ATTR = 'data-dsh-leftpanel-harvest'"))
  assert.ok(newConstants.includes("MORE_HIDE_ATTR = 'data-dsh-leftpanel-more-hidden'"))
  const usesHarvest = newClientFiles.filter((name) => read(`${newClientDir}/${name}`).includes('HARVEST_ATTR'))
  const usesMore = newClientFiles.filter((name) => read(`${newClientDir}/${name}`).includes('MORE_HIDE_ATTR'))
  assert.ok(usesHarvest.includes('overflow.ts'), `HARVEST_ATTR 在 ${usesHarvest.join(',')}`)
  assert.ok(usesMore.includes('collection.ts') && usesMore.includes('styles.ts'), `MORE_HIDE_ATTR 在 ${usesMore.join(',')}`)
  const overflow = read(`${newClientDir}/overflow.ts`)
  assert.ok(overflow.includes('setAttribute(HARVEST_ATTR') && overflow.includes('removeAttribute(HARVEST_ATTR'), 'overflow 设置并摘掉 harvest')
  return `HARVEST_ATTR 用到：${usesHarvest.join(',')}；MORE_HIDE_ATTR 用到：${usesMore.join(',')}`
})

// ── 5. slot ────────────────────────────────────────────────────────────────
check('slot sidebar.panellist 逐字一致', () => {
  const oldSlot = matches(oldClient, /SLOT = '([^']+)'/g)[0]
  const newSlot = matches(newConstants, /SLOT = '([^']+)'/g)[0]
  assert.equal(oldSlot, 'sidebar.panellist')
  assert.equal(newSlot, oldSlot)
  return `旧=${oldSlot} 新=${newSlot}`
})

// ── 6. 设置页 section ──────────────────────────────────────────────────────
check('设置页 section：settings.section / id left-panel / order 18 / locale leftPanel 一致', () => {
  const oldId = matches(oldClient, /SECTION_ID = '([^']+)'/g)[0]
  const newId = matches(newConstants, /SECTION_ID = '([^']+)'/g)[0]
  const oldSlot = matches(oldClient, /inject\('(settings\.section)'/g)[0]
  const newSlot = matches(newConstants, /SECTION_SLOT = '([^']+)'/g)[0]
  const oldOrder = /order:\s*18/.test(oldClient)
  const newOrder = matches(newConstants, /SECTION_ORDER = (\d+)/g)[0]
  const newNs = matches(newConstants, /NS = '([^']+)'/g)[0]
  const oldNs = matches(oldClient, /NS = '([^']+)'/g)[0]
  assert.equal(oldId, 'left-panel')
  assert.equal(newId, oldId)
  assert.equal(oldSlot, 'settings.section')
  assert.equal(newSlot, oldSlot)
  assert.equal(oldOrder, true)
  assert.equal(newOrder, '18')
  assert.equal(oldNs, 'leftPanel')
  assert.equal(newNs, oldNs)
  return `id=${newId} slot=${newSlot} order=${newOrder} NS=${newNs}`
})

// ── 7. CSS 类名 ────────────────────────────────────────────────────────────
check('CSS 类名：旧包 38 个 .lp-* 全部还在；只在新的多 2 个（图标类、标题行）', () => {
  const oldClasses = uniq(matches(oldClient, /(\.lp-[a-z-]+)/g))
  const newClasses = uniq(matches(newStyles, /(\.lp-[a-z-]+)/g))
  const missing = oldClasses.filter((name) => !newClasses.includes(name))
  const added = newClasses.filter((name) => !oldClasses.includes(name))
  assert.deepEqual(missing, [], `新实现缺旧类：${missing.join(',')}`)
  assert.deepEqual(added, ['.lp-head-main', '.lp-ico'], `新实现多出的类：${added.join(',')}`)
  return `旧 ${oldClasses.length} 个全在；新多 ${added.join('、')}`
})
check('样式标签 data-plugin="dsh-leftpanel" 一致', () => {
  assert.ok(oldClient.includes("style.setAttribute('data-plugin', 'dsh-leftpanel')"))
  assert.ok(newConstants.includes("STYLE_PLUGIN_ATTR = 'data-plugin'") && newConstants.includes("STYLE_PLUGIN_VALUE = 'dsh-leftpanel'"))
  const mount = read(`${newClientDir}/mount.ts`)
  assert.ok(mount.includes('style.setAttribute(STYLE_PLUGIN_ATTR, STYLE_PLUGIN_VALUE)'))
  return "data-plugin='dsh-leftpanel'（新实现走常量）"
})

// ── 8. 文案 key 集 ─────────────────────────────────────────────────────────
const { LEFTPANEL_MESSAGES } = await import(
  pathToFileURL(join(WORKTREE, 'modules/shell/src/client/leftpanel/messages.ts')).href
)
check('locale leftPanel 文案：新表 = 旧 zh 表去掉 3 条从未使用的 key（lang/collectionTitle/collectionEmpty）', () => {
  const zhBlock = oldClient.slice(oldClient.indexOf('const zh = {'), oldClient.indexOf('const en = {'))
  const enBlock = oldClient.slice(oldClient.indexOf('const en = {'), oldClient.indexOf('const en = {') + 6000)
  const oldKeys = matches(zhBlock, /^\t\t\t([a-zA-Z]+):/gm)
  const oldEnKeys = matches(enBlock, /^\t\t\t([a-zA-Z]+):/gm)
  const newKeys = Object.keys(LEFTPANEL_MESSAGES)
  assert.deepEqual([...oldEnKeys].sort(), [...oldKeys].sort(), '旧 zh/en 键集一致')
  assert.deepEqual(oldKeys.filter((key) => !newKeys.includes(key)).sort(), ['collectionEmpty', 'collectionTitle', 'lang'])
  assert.deepEqual(newKeys.filter((key) => !oldKeys.includes(key)), [])
  // 去掉的 3 条在旧 bundle 里除了声明没有被任何 t()/tFn() 使用。
  for (const key of ['lang', 'collectionTitle', 'collectionEmpty']) {
    const uses = [...oldClient.matchAll(new RegExp(`(?<!\\w)t(?:Fn)?\\('${key}'\\)`, 'g'))].length
    assert.equal(uses, 0, `旧包还在用 ${key}`)
  }
  return `旧 zh/en 各 ${oldKeys.length} 条 → 新 ${newKeys.length} 条（去掉 ${['lang', 'collectionTitle', 'collectionEmpty'].join('/')}，旧包里调用 0 处）`
})

// ── 9. 契约守卫的声明来源（GAP，不是失败）────────────────────────────────
const identifiers = JSON.parse(read('tools/contract-guard/identifiers.json'))
const stale = []
for (const group of ['immutable', 'mutable']) {
  for (const entry of identifiers[group]) {
    const text = JSON.stringify(entry)
    if (!text.includes('left-panel')) continue
    if (String(entry.source?.file ?? '').startsWith('packages/dsh-leftpanel/')) {
      stale.push(`${group} ${entry.id} ← ${entry.source.file}:${entry.source.line}`)
    }
  }
}
console.log(
  `GAP [contract-guard] leftpanel 的对外标识来源仍指向旧包（${stale.length} 条）：\n     ${stale.join('\n     ')}\n` +
    '     → 现在 contract-guard:verify 仍绿，是因为旧包还在（SH5 才删）；旧包一删，check.mjs 的\n' +
    '       「声明源码文件不存在」会让 immutable 4 条变红。SH3 地界不许改 tools/contract-guard，\n' +
    '       但 SH3 的 BLOCKED.md 没有记这一条，SH5 前要补记并更新 source.file:line（或把声明\n' +
    '       改指 modules/shell/...）。',
)

console.log(`\nSUMMARY pass=${String(pass)} fail=${String(fail)}`)
process.exitCode = fail === 0 ? 0 : 1
