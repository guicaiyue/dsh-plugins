#!/usr/bin/env node
// 页面搬运保真的静态对照（检查子代理自写）：
//   - 旧包 client.js（git 修订 2e08b36）的 zh/en 文案与 CSS，对照 modules/credentials 的新家：
//     文案 141 键值逐字节相同 + 6 个 CR2 新键；CSS 整段逐字节相同；
//   - 新 client 文件数 / 行数（单文件 ≤ 400）、8 条冻结路由、根元素标记与选择器；
//   - 构建产物只 require react / react/jsx-runtime（由 credentials.client-selfcheck 测试断言；这里不重复）。
//
// 用法：node compare-page.mjs [worktreeRoot]
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.argv[2] ?? path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../../..'))
const OLD_REV = process.env.CHK_OLD_REV ?? '2e08b36'
const OLD_PACKAGE = 'packages/dsh-credentials-vaultwarden'

function fail(message) {
  console.error(`FAIL ${message}`)
  process.exitCode = 1
  throw new Error(message)
}
function ok(label, condition, detail = '') {
  if (!condition) fail(`${label}${detail === '' ? '' : ` :: ${detail}`}`)
  console.log(`PASS ${label}${detail === '' ? '' : ` :: ${detail}`}`)
}
const gitShow = (file) => execFileSync('git', ['-C', ROOT, 'show', `${OLD_REV}:${file}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

function objectBlock(source, marker) {
  const start = source.indexOf(marker)
  if (start < 0) throw new Error(`找不到 ${marker}`)
  const open = source.indexOf('{', start)
  let depth = 0
  let index = open
  for (; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    else if (source[index] === '}') {
      depth -= 1
      if (depth === 0) break
    }
  }
  return source.slice(open + 1, index)
}
function entries(block) {
  const re = /^\s*([A-Za-z0-9_]+):\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/gm
  const out = {}
  let match
  while ((match = re.exec(block)) !== null) out[match[1]] = match[2] !== undefined ? match[2] : match[3]
  return out
}

const oldClient = gitShow(`${OLD_PACKAGE}/client/client.js`)
const messagesFile = path.join(ROOT, 'modules/credentials/src/shared/messages.ts')
const messagesSource = fs.readFileSync(messagesFile, 'utf8')
const oldZh = entries(objectBlock(oldClient, 'const zh = {'))
const oldEn = entries(objectBlock(oldClient, 'const en = {'))
const newZh = entries(objectBlock(messagesSource, 'const zh = {'))
const newEn = entries(objectBlock(messagesSource, 'const en: Record<MessageKey, string> = {'))

ok('旧 client.js 存在且 1764 行', oldClient.trimEnd().split('\n').length === 1764, String(oldClient.trimEnd().split('\n').length))
ok('老文案 zh 141 键全部在新表（键集 = 旧 141 + CR2 新增 6）', Object.keys(oldZh).length === 141 && Object.keys(newZh).length === 147 && Object.keys(oldZh).every((key) => key in newZh), `old=${Object.keys(oldZh).length} new=${Object.keys(newZh).length}`)
const addedKeys = Object.keys(newZh).filter((key) => !(key in oldZh)).sort()
ok('CR2 新增 6 个 backend* 键', JSON.stringify(addedKeys) === JSON.stringify(['backendLabel', 'backendLocal', 'backendOffHint', 'backendOffTitle', 'backendUnavailableTitle', 'backendVaultwarden']), JSON.stringify(addedKeys))
let zhDiffs = 0
for (const key of Object.keys(oldZh)) if (newZh[key] !== oldZh[key]) zhDiffs += 1
ok('zh 文案 141 条逐字节与旧表相同', zhDiffs === 0, `diffs=${zhDiffs}`)
let enDiffs = 0
for (const key of Object.keys(oldEn)) if (newEn[key] !== oldEn[key]) enDiffs += 1
ok('en 文案 141 条逐字节与旧表相同', enDiffs === 0, `diffs=${enDiffs}`)
ok('新表 zh/en 键集相等', JSON.stringify(Object.keys(newZh).sort()) === JSON.stringify(Object.keys(newEn).sort()))

const oldCss = /const CSS = `([\s\S]*?)`\n/.exec(oldClient)?.[1]
const stylesSource = fs.readFileSync(path.join(ROOT, 'modules/credentials/src/client/styles.ts'), 'utf8')
const newCss = /export const CREDENTIALS_CSS = `([\s\S]*?)`\n/.exec(stylesSource)?.[1]
ok('旧 CSS 整段与新 styles.ts 逐字节相同', oldCss !== undefined && oldCss.length === 11064 && oldCss === newCss, `old=${oldCss?.length} new=${newCss?.length}`)

const clientDir = path.join(ROOT, 'modules/credentials/src/client')
const files = fs.readdirSync(clientDir).filter((name) => /\.(ts|tsx)$/.test(name)).sort()
const withLines = files.map((name) => ({ name, lines: fs.readFileSync(path.join(clientDir, name), 'utf8').split('\n').length - 1 }))
const max = withLines.reduce((best, item) => (item.lines > best.lines ? item : best), { name: '', lines: 0 })
ok('client 文件均 ≤ 400 行', max.lines <= 400, `max=${max.name}:${max.lines}；files=${files.length}`)

const pageSource = fs.readFileSync(path.join(clientDir, 'CredentialsPage.tsx'), 'utf8')
ok('页面根元素 .dsh-cv-page.dsh-ds + data-harness-page', pageSource.includes('className="dsh-cv-page dsh-ds"') && pageSource.includes('data-harness-page="credentials:credentials-vaultwarden"'))
const apiSource = fs.readFileSync(path.join(clientDir, 'api.ts'), 'utf8')
const routes = [...apiSource.matchAll(/\/api\/credentials-vaultwarden\/[A-Za-z0-9/_-]+/g)].map((m) => m[0])
const uniqueRoutes = [...new Set(routes)].sort()
const expectedRoutes = [
  '/api/credentials-vaultwarden/credentials',
  '/api/credentials-vaultwarden/credentials/create',
  '/api/credentials-vaultwarden/credentials/delete',
  '/api/credentials-vaultwarden/credentials/reveal',
  '/api/credentials-vaultwarden/credentials/update',
  '/api/credentials-vaultwarden/private-records',
  '/api/credentials-vaultwarden/private-records/get',
  '/api/credentials-vaultwarden/state',
]
ok('api.ts 只有 8 条冻结路由', JSON.stringify(uniqueRoutes) === JSON.stringify(expectedRoutes), JSON.stringify(uniqueRoutes))

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'modules/credentials/module.json'), 'utf8'))
ok('module.json 页面 key/label/order/component/export', JSON.stringify(manifest.pages?.[0]) === JSON.stringify({ key: 'credentials-vaultwarden', label: '凭证库', order: 30, component: 'src/client/CredentialsPage.tsx', export: 'CredentialsPage' }), JSON.stringify(manifest.pages?.[0]))
ok('module.json disableRows 停用内置 credentials 行（通用字段，不是硬编码）', JSON.stringify(manifest.disableRows) === JSON.stringify([{ id: 'credentials', name: '@deepseek-ai/dsh-credentials-local' }]), JSON.stringify(manifest.disableRows))

// 旧页面在新源码里的可辨认行为标记（抽查，不代替行为测试）。
const allClient = files.map((name) => fs.readFileSync(path.join(clientDir, name), 'utf8')).join('\n')
for (const marker of ['valueMasked', 'POST', 'ArrowLeft', 'ArrowRight', 'Escape', 'role="dialog"', 'data-autofocus']) {
  ok(`新页面源码仍含行为标记 ${marker}`, allClient.includes(marker))
}

if (process.exitCode === 1) process.exit(1)
console.log('compare-page: all PASS')
