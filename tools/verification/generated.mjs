#!/usr/bin/env node
// 聚合现有生成器，不经 Nx 缓存。默认只检查；--write 只刷新可证明的机械差异。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { loadManifest, MANIFEST_PATH, ROOT } from '../contract-guard/lib.mjs'

const manifest = 'tools/harness-manifest/generate.mjs'
const design = 'tools/design/system/inventory.mjs'
const api = 'libs/dsh-api/scripts/inventory.mjs'
const guard = 'tools/contract-guard/check.mjs'
const report = 'tools/contract-guard/report.mjs'
const reviewApi = `人工复核接口增删、改名和迁移；确认兼容后才执行 node ${api} --write。`
const reviewContract = '人工复核声明和兼容性，必要时补迁移方案并修正 tools/contract-guard/identifiers.json；不要只为通过检查修改 value 或 match。'

function run(script, ...args) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: Infinity })
  return {
    ...result,
    check() {
      if (result.status === 0 && !result.error) return result.stdout
      const reason = result.error?.message ?? result.signal ?? `exit ${result.status}`
      throw new Error([`node ${[script, ...args].join(' ')} (${reason})`, result.stdout, result.stderr].filter(Boolean).join('\n'))
    },
  }
}

function syncDesign() {
  const check = run(design, '--check')
  if (check.status !== 1) return check.check()
  // 生成器带时间戳；即使指定 --write 也不重写另一份正文未变的库存。
  let stale
  try {
    stale = JSON.parse(check.stdout).results.filter(item => item.ok === false).map(item => item.kind)
  } catch {
    return check.check()
  }
  if (!stale.length || stale.some(kind => !['usage', 'catalog'].includes(kind))) return check.check()
  const args = stale.flatMap(kind => [`--write-${kind}`, `modules/shell/src/client/generated/${kind}.ts`])
  run(design, ...args).check()
}

function syncApi() {
  // 普通 --check 已对 JSON 和 Markdown 做语义比较。只在它成功且明确报告行号漂移时写。
  const output = run(api, '--check').check()
  if (output.includes('line-drift:')) run(api, '--write').check()
}

function matchesSource(entry, line) {
  if (line === undefined || !new RegExp(entry.match).test(line)) return false
  // 与 contract-guard/check.mjs 一致：这两种 value 是供人读的归一化路径。
  return ['data-dir', 'data-path'].includes(entry.kind) ||
    line.includes(entry.value) || line.includes(JSON.stringify(entry.value).slice(1, -1))
}

// 正则本身不区分声明、调用、注释和模板字符串。只认能确定声明位置的语法；
// 拼接的路径、模板 HTML 等无法直接证明值相同的情况留给人工。
function declarationLines(entry, text) {
  const { file } = entry.source
  const lines = text.split(/\r?\n/)
  if (path.basename(file) === 'SKILL.md' && lines[0] === '---') {
    const end = lines.indexOf('---', 1)
    return lines.flatMap((line, i) => i < end && pattern.test(line) && /^name:\s*(\S+)\s*$/.exec(line)?.[1] === entry.value ? [i + 1] : [])
  }
  if (!/\.(?:[cm]?[jt]sx?|json)$/.test(file)) return []
  const ts = createRequire(import.meta.url)('typescript')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  if (source.parseDiagnostics.length) return []
  const matches = []
  function visit(node) {
    if (ts.isStringLiteral(node) && node.text === entry.value) {
      const parent = node.parent
      const constant = ts.isVariableDeclaration(parent) && parent.initializer === node &&
        ts.isVariableDeclarationList(parent.parent) && (parent.parent.flags & ts.NodeFlags.Const)
      const property = ts.isPropertyAssignment(parent) && (
        (entry.kind === 'http-route' && parent.name === node) ||
        (parent.initializer === node && (
          (entry.kind === 'cockpit-page-key' && parent.name.text === 'key') ||
          (['skill-name', 'tool-name'].includes(entry.kind) && parent.name.text === 'name')
        ))
      )
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line
      if ((constant || property) && matchesSource(entry, lines[line])) matches.push(line + 1)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return matches
}

function syncIdentifiers() {
  const data = loadManifest()
  const moves = []
  const problems = []
  const originals = new Map()
  for (const entry of data.immutable) {
    const { file, line } = entry.source
    const location = `${entry.id} @ ${file}:${line}`
    try {
      const text = fs.readFileSync(path.join(ROOT, file), 'utf8')
      const lines = text.split(/\r?\n/)
      if (matchesSource(entry, lines[line - 1])) continue
      const candidates = declarationLines(entry, text)
      if (candidates.length !== 1) {
        problems.push(`${location}：值 ${JSON.stringify(entry.value)} 的声明匹配 ${candidates.length} 处，无法唯一定位。`)
        continue
      }
      const [next] = candidates
      // 本地开发时若 HEAD 仍能定位旧声明，再核对声明本身。不能把改掉的常量
      // 自动换成另一个保留旧值的常量；已提交的漂移或无 Git 夹具仍按语法判定。
      if (!originals.has(file)) {
        const head = spawnSync('git', ['show', `HEAD:${file}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: Infinity })
        originals.set(file, head.status === 0 ? head.stdout.split(/\r?\n/) : [])
      }
      const old = originals.get(file)[line - 1]
      if (matchesSource(entry, old) && old.trim() !== lines[next - 1].trim()) {
        problems.push(`${location}：新位置 ${next} 与 HEAD 原声明不同，不能证明只有行号变化。`)
        continue
      }
      moves.push(`${location} → ${next}`)
      entry.source.line = next
    } catch (error) {
      problems.push(`${location}：${error.message}`)
    }
  }
  // 任一声明待确认时，整份标识清单都保持原样。
  if (problems.length) throw new Error(problems.join('\n'))
  if (moves.length) {
    fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(data, null, 2)}\n`)
    console.log(moves.join('\n'))
  }
  run(guard).check()
  const current = run(report, '--check')
  if (current.status === 1) run(report).check()
  else current.check()
}

function main(write) {
  const failures = []
  function step(label, operation, hint = '') {
    try {
      operation()
      console.log(`[generated] OK ${label}`)
    } catch (error) {
      failures.push(label)
      console.error(`[generated] FAIL ${label}\n${error.message}`)
      if (hint && !error.message.includes('inventory:check: line-drift:')) console.error(hint)
    }
  }
  if (write) {
    step('同步装配 manifest', () => run(manifest).check())
    step('同步设计库存', syncDesign)
    step('同步 dsh-api', syncApi, reviewApi)
    step('同步契约行号和报告', syncIdentifiers, reviewContract)
  }
  // 即使某个生成器失败，也检查其余各项；写入失败不得被随后通过的检查掩盖。
  step('装配 manifest', () => run(manifest, '--check').check())
  step('设计库存', () => run(design, '--check').check())
  step('dsh-api', () => {
    // 与 CI 保持一致：只漂移行号时提示，不额外阻塞发版；显式同步后才要求行号完全一致。
    const output = run(api, '--check', ...(write ? ['--strict-lines'] : [])).check()
    if (output.includes('line-drift:')) console.warn(output.trim())
  }, reviewApi)
  step('契约标识', () => run(guard).check(), reviewContract)
  step('契约报告', () => run(report, '--check').check())
  if (failures.length) {
    console.error(`[generated] 失败：${failures.join('、')}`)
    if (!write) console.error('运行 node tools/verification/generated.mjs --write 同步可安全修复的生成物，再复核剩余错误。')
    return 1
  }
  return 0
}

const args = process.argv.slice(2)
if (args.length === 0 || (args.length === 1 && ['--check', '--write'].includes(args[0]))) {
  process.exitCode = main(args[0] === '--write')
} else {
  console.log('用法：node tools/verification/generated.mjs [--check | --write]（默认只读检查）')
  process.exitCode = args.length === 1 && ['--help', '-h'].includes(args[0]) ? 0 : 2
}
