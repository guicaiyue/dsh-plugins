#!/usr/bin/env node
// E2EE/bytes 单一真源同步：把 packages/protocol/src/{runtime,bytes,e2ee}.js 打成一个
// 自包含的 CJS 文件，写入宿主 lib/shared/e2ee.js 与 packages/remote-engine/shared/e2ee.cjs。
// 这两份生成物只服务 remote computer 与 mirror 的加密原语，移动端配对/E2EE 信封已删除。
//
// 为什么不直接 require 协议包：根插件 npm 包的 files 白名单只带 lib/**，发布包里没有
// packages/；remote-engine 也独立发布。两份生成物必须完全自包含，同时保持宿主/remote-engine
// 现有 require 路径与“逐字节一致”的契约测试不变。
//
// 用法：
//   node scripts/sync-protocol-e2ee.mjs           写入生成物
//   node scripts/sync-protocol-e2ee.mjs --check [--strict]
//   --strict 缺源时非零退出并写明查找路径（CI 用）
import fs from 'node:fs'
import path from 'node:path'
import { repoPaths } from '@dsh-mobile/devtools/repo-root'

const PATHS = repoPaths()
/** 仓库根：拼 packages/ 这类跨包路径。 */
const root = PATHS.root
/** 插件包根：拼 lib/ 这类包内路径（仓库根与插件根不一定是同一层）。 */
const pluginRoot = PATHS.pluginRoot
const check = process.argv.includes('--check')
const strict = process.argv.includes('--strict')
const read = (file) => fs.readFileSync(file, 'utf8')

const sourceDir = path.join(root, 'packages', 'protocol', 'src')
const SOURCE_FILES = ['runtime.js', 'bytes.js', 'e2ee.js']
const targets = [
  path.join(pluginRoot, 'lib', 'shared', 'e2ee.js'),
  path.join(root, 'packages', 'remote-engine', 'shared', 'e2ee.cjs'),
]

const sources = SOURCE_FILES.map((name) => path.join(sourceDir, name))
const missing = sources.filter((file) => !fs.existsSync(file))

function failMissing() {
  const message = `E2EE 真源缺失（packages/protocol/src/）；查找过：\n${SOURCE_FILES.map((name) => `    - ${path.join(sourceDir, name)}`).join('\n')}`
  if (strict) {
    console.error(`✘ ${message}`)
    process.exitCode = 1
    return true
  }
  console.warn(`⚠ 跳过：${message}`)
  return true
}

if (missing.length > 0) {
  failMissing()
} else {
  const [runtimeSource, bytesSource, e2eeSource] = SOURCE_FILES.map((name) => read(path.join(sourceDir, name)))
  // 生成物是自包含的：把内嵌模块的相对 require 直接改写成外层模块引用，
  // 避免 lib/ 依赖图里出现指向不存在文件（lib/shared/runtime.js / bytes.js）的边。
  const inlineRelativeRequires = (text) =>
    text
      .replace(/require\((['"])\.\/runtime\.js\1\)/g, '__runtimeModule')
      .replace(/require\((['"])\.\/bytes\.js\1\)/g, '__bytesModule')
  const runtimeInlined = inlineRelativeRequires(runtimeSource)
  const bytesInlined = inlineRelativeRequires(bytesSource)
  const e2eeInlined = inlineRelativeRequires(e2eeSource)
  const generated = `'use strict';
// 生成物：由 scripts/sync-protocol-e2ee.mjs 从 packages/protocol/src/{runtime,bytes,e2ee}.js 生成。
// 不要直接编辑本文件；修改协议实现请改 packages/protocol/src/ 并重新运行同步脚本。
// 用途：remote computer 绑定与 mirror 历史加密的共享原语；移动端配对 / E2EE 信封已删除。

const __originalRequire = require;

// ── packages/protocol/src/runtime.js ────────────────────────────────
const __runtimeModule = (() => {
  const module = { exports: {} };
  const exports = module.exports;
  const require = (id) => __originalRequire(id);
${runtimeInlined}
  return module.exports;
})();

// ── packages/protocol/src/bytes.js ──────────────────────────────────
const __bytesModule = (() => {
  const module = { exports: {} };
  const exports = module.exports;
  const require = (id) => {
    if (id === './runtime.js') return __runtimeModule;
    return __originalRequire(id);
  };
${bytesInlined}
  return module.exports;
})();

// ── packages/protocol/src/e2ee.js ───────────────────────────────────
const __e2eeModule = (() => {
  const module = { exports: {} };
  const exports = module.exports;
  const require = (id) => {
    if (id === './runtime.js') return __runtimeModule;
    if (id === './bytes.js') return __bytesModule;
    return __originalRequire(id);
  };
${e2eeInlined}
  return module.exports;
})();

module.exports = __e2eeModule;
`

  if (check) {
    let consistent = true
    for (const target of targets) {
      if (!fs.existsSync(target) || read(target) !== generated) {
        console.error(`E2EE 生成物与协议真源不一致（${path.relative(root, target)}），请运行 node scripts/sync-protocol-e2ee.mjs`)
        consistent = false
        process.exitCode = 1
      }
    }
    if (consistent) {
      console.log(`E2EE 生成物与协议真源一致（源：${path.relative(root, sourceDir)}/{${SOURCE_FILES.join(',')}}；目标：${targets.map((target) => path.relative(root, target)).join('、')}）`)
    }
  } else {
    for (const target of targets) {
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, generated)
      console.log(`E2EE 已同步：${path.relative(root, target)}（源：${path.relative(root, sourceDir)}/{${SOURCE_FILES.join(',')}}）`)
    }
  }
}
