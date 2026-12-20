#!/usr/bin/env node
// 手机侧的选路规则与通道性格是规则真源，生成桌面可直接加载、按设备隔离状态的运行时代码。
// 2026-11-19：同时转译选路规则与通道性格表，分别生成 route-order.cjs 与 route-channels.cjs，--check 一并覆盖。
// 2026-12-19：真源迁至 packages/protocol/src/policy/*.ts；旧 App viewmodels 路径仅保留兼容回退。
//              生成物同时写入宿主 lib/shared 与 packages/remote-engine/shared，保证两份逐字节一致。
//
// 路径统一走 repo-root：单仓布局下 App 在仓库根的 `apps/mobile/`（未来 `apps/mobile/`）。
// 源文件缺失时不再静默当「一致」：
//   --strict  缺源非零退出并写明查找过的路径（CI 契约 job 用）
//   非 strict 缺源打印明确告警并跳过对应项（本地开发提示）
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { repoPaths } from '@dsh-mobile/devtools/repo-root'

const PATHS = repoPaths()
const root = PATHS.root
const pluginRoot = PATHS.pluginRoot
const appRoot = PATHS.appRoot
const check = process.argv.includes('--check')
const strict = process.argv.includes('--strict')
const require = createRequire(path.join(root, 'package.json'))

/** 协议真源候选路径（按优先级）。首选 packages/protocol；旧 App 布局保留兼容回退。 */
function candidatesFor(fileName) {
  return [
    path.join(root, 'packages', 'protocol', 'src', 'policy', fileName),
    path.join(appRoot, 'src', 'services', 'viewmodels', fileName),
    path.join(appRoot, 'src', 'services', fileName),
    path.join(appRoot, 'src', 'core', fileName),
    path.join(appRoot, 'src', 'routing', fileName),
    path.join(appRoot, 'src', fileName),
  ]
}

function locateSource(candidates) {
  return candidates.find((file) => fs.existsSync(file)) ?? null
}

// 两份真源：自动选路规则（route-order）与通道性格表（route-channels）。
const sources = [
  {
    name: '自动选路规则',
    fileName: 'route-order.ts',
    candidates: candidatesFor('route-order.ts'),
    missingNote: '选路规则源缺失（packages/protocol 与旧 App 路径均未找到）',
    targets: [
      path.join(pluginRoot, 'lib/shared/route-order.cjs'),
      path.join(root, 'packages/remote-engine/shared/route-order.cjs'),
    ],
    factory: 'createRoutePolicy',
    banner: '由 App 自动选路规则同步',
  },
  {
    name: '通道性格表',
    fileName: 'route-channels.ts',
    candidates: candidatesFor('route-channels.ts'),
    missingNote: '通道性格表源缺失（packages/protocol 与旧 App 路径均未找到）',
    targets: [
      path.join(pluginRoot, 'lib/shared/route-channels.cjs'),
      path.join(root, 'packages/remote-engine/shared/route-channels.cjs'),
    ],
    factory: 'createRouteChannels',
    banner: '由 App 通道表同步',
  },
]

let failed = false

function missingSource(item) {
  const searched = item.candidates.map((file) => `    - ${file}`).join('\n')
  const message = `${item.missingNote}（${item.fileName}）；查找过：\n${searched}`
  if (strict) {
    console.error(`✘ ${message}`)
    failed = true
    return
  }
  // 非 strict：明确告警，不输出「一致」，不伪造源文件。
  console.warn(`⚠ 跳过：${message}`)
}

for (const item of sources) {
  const source = locateSource(item.candidates)
  item.source = source
  if (!source) {
    missingSource(item)
    continue
  }
  const ts = require('typescript')
  const result = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, removeComments: true },
    reportDiagnostics: true,
  })
  const errors = (result.diagnostics || []).filter((d) => d.category === ts.DiagnosticCategory.Error)
  if (errors.length) throw new Error(ts.formatDiagnosticsWithColorAndContext(errors, {
    getCanonicalFileName: (file) => file, getCurrentDirectory: () => root, getNewLine: () => '\n',
  }))
  const content = `'use strict';\n// ${item.banner}；运行 scripts/sync-route-policy.mjs 更新。\nfunction ${item.factory}() {\n  const exports = {};\n`
    + result.outputText.split('\n').map((line) => line ? `  ${line}` : '').join('\n')
    + `\n  return exports;\n}\nmodule.exports = { ${item.factory}, ...${item.factory}() };\n`
  if (check) {
    let consistent = true
    for (const target of item.targets) {
      if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== content) {
        console.error(`${item.name}生成物与源不一致（${path.relative(root, target)}），请运行 scripts/sync-route-policy.mjs`)
        consistent = false
        failed = true
      }
    }
    if (consistent) {
      console.log(`生成物与${item.name}源一致（源：${path.relative(root, source)}；目标：${item.targets.map((target) => path.relative(root, target)).join('、')}）`)
    }
  } else {
    for (const target of item.targets) {
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, content)
      console.log(`${item.name}已同步：${path.relative(root, target)}（源：${path.relative(root, source)}）`)
    }
  }
}
if (failed) process.exitCode = 1
