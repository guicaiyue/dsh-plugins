// agent:impact —— 改这里会影响什么。
//
// 口径：
//   - 影响面主源是 import 图（谁 import 我，反向扩散到 maxDepth 层）；GitNexus 可用时附上它的符号影响面。
//   - 受影响 Nx 项目 = 影响面里所有文件所属项目（含目标自己）。
//   - 受影响测试 = 影响面里的测试文件。
//   - 命中的模块边界 = 影响链上的跨项目依赖边，按 eslint.boundaries 的 depConstraints 判允许/越界。
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { ROOT, isTestPath } from './repo.mjs'
import { listSourceFiles } from './files.mjs'
import { buildImportGraph, impactClosure } from './imports.mjs'
import { findProjectForPath } from './projects.mjs'
import { loadBoundaryConstraints, evaluateDependency } from './boundaries.mjs'
import { exportedSymbolNames, gitnexusImpact, gitnexusStatus } from './gitnexus.mjs'
import { addError, createResult, finalize, item } from './result.mjs'
import { normalizeTarget } from './target.mjs'

const MAX_IMPACTED_ITEMS = 200

function readText(relativePath) {
  try {
    return readFileSync(path.join(ROOT, relativePath), 'utf8')
  } catch {
    return null
  }
}

/** 符号 → 定义它的文件（用 rg 找；找不到返回空） */
function filesDefiningSymbol(symbol) {
  const result = spawnSync(
    'rg',
    [
      '--files-with-matches',
      '--no-messages',
      '--color',
      'never',
      '-e',
      `(?:^|\\s)(?:export\\s+)?(?:async\\s+)?(?:function|class|const|let|var|type|interface|enum)\\s+${symbol}\\b`,
      '-g',
      '*.{js,mjs,cjs,jsx,ts,tsx}',
      'packages',
      'apps',
      'modules',
      'libs',
      'tools',
    ],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  )
  if (result.error || result.status === 2) return []
  return (result.stdout ?? '')
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => line.split(path.sep).join('/'))
}

export async function runImpact(input, options = {}) {
  const result = createResult('impact', { target: input ?? null })
  const target = normalizeTarget(input)
  if (!target.ok) {
    addError(result, 'target-not-found', target.message)
    return finalize(result, '找不到目标，未做任何查询')
  }
  const maxDepth = Number.isFinite(options.depth) ? options.depth : 3
  const graph = buildImportGraph()
  const constraintsInfo = await loadBoundaryConstraints()
  const constraints = constraintsInfo.constraints

  let seeds = []
  let targetLabel = target.path ?? target.symbol
  if (target.kind === 'path') {
    seeds = target.isDirectory ? listSourceFiles({ roots: [target.path] }) : [target.path]
    item(result, 'target', target.path, {
      status: 'info',
      detail: `${target.isDirectory ? `目录（${seeds.length} 个源文件）` : '文件'}；影响面按 import 图反向扩散，maxDepth=${maxDepth}`,
    })
  } else {
    seeds = filesDefiningSymbol(target.symbol)
    item(result, 'target', target.symbol, {
      status: seeds.length > 0 ? 'info' : 'unavailable',
      detail:
        seeds.length > 0
          ? `符号；定义在 ${seeds.length} 个文件（${seeds.slice(0, 3).join(', ')}），影响面按这些文件算`
          : '符号；rg 没找到定义，也没有 GitNexus 可用',
    })
  }

  // GitNexus 影响面（不可用时写 null，不报错）
  let gitnexus = null
  if (!options.noGitnexus) {
    if (target.kind === 'symbol') {
      gitnexus = gitnexusImpact(target.symbol, { direction: options.direction ?? 'upstream' })
    } else if (!target.isDirectory) {
      const content = readText(target.path) ?? ''
      for (const symbol of exportedSymbolNames(content, 2)) {
        const hit = gitnexusImpact(symbol, { direction: options.direction ?? 'upstream', file: target.path })
        if (hit && (!gitnexus || hit.status === 'ok')) gitnexus = hit
        if (hit?.status === 'ok') break
      }
    }
  }
  if (gitnexus === null) {
    item(result, 'gitnexus', 'null', {
      status: 'unavailable',
      detail: `GitNexus 不可用（${options.noGitnexus ? '--no-gitnexus' : gitnexusStatus().reason ?? 'no-result'}）：影响面退回 import 图，GitNexus 字段写 null`,
      data: null,
    })
  } else {
    item(result, 'gitnexus', `impact:${gitnexus.target}`, {
      status: gitnexus.status === 'ok' ? 'ok' : 'unavailable',
      detail: `GitNexus impact（${options.direction ?? 'upstream'}）status=${gitnexus.status}`,
      data: gitnexus.data,
    })
  }

  // import 图影响面
  const reached = impactClosure(graph, seeds, { maxDepth })
  const impacted = [...reached.entries()].filter(([file]) => !seeds.includes(file))
  impacted.sort((a, b) => a[1].depth - b[1].depth || a[0].localeCompare(b[0]))
  for (const [file, info] of impacted.slice(0, MAX_IMPACTED_ITEMS)) {
    item(result, 'impacted', file, {
      detail: `depth=${info.depth}${info.via ? ` · import 了 ${info.via.imported}（'${info.via.specifier}'）` : ''}`,
      data: { depth: info.depth, via: info.via },
    })
  }
  if (impacted.length > MAX_IMPACTED_ITEMS) {
    item(result, 'impacted', `…还有 ${impacted.length - MAX_IMPACTED_ITEMS} 个`, { status: 'info' })
  }

  // 受影响 Nx 项目
  const projects = new Map()
  for (const seed of seeds) {
    const project = findProjectForPath(seed)
    if (project && !projects.has(project.name)) projects.set(project.name, { project, files: 0 })
  }
  for (const [file] of impacted) {
    const project = findProjectForPath(file)
    if (!project) continue
    if (!projects.has(project.name)) projects.set(project.name, { project, files: 0 })
    projects.get(project.name).files += 1
  }
  for (const [name, info] of projects) {
    item(result, 'project', name, {
      detail: `${info.project.root} · tags: ${info.project.tags.join(', ') || '(无)'} · 影响面内 ${info.files} 个文件`,
      data: { root: info.project.root, tags: info.project.tags, files: info.files },
    })
  }

  // 受影响测试
  const tests = impacted.filter(([file]) => isTestPath(file))
  for (const [file, info] of tests) {
    item(result, 'test', file, {
      detail: `depth=${info.depth}${info.via ? ` · import 了 ${info.via.imported}` : ''}`,
      data: { depth: info.depth },
    })
  }

  // 命中的模块边界（影响链上的跨项目依赖边）
  const boundaryPairs = new Map()
  const considerEdge = (fromFile, toFile) => {
    const fromProject = findProjectForPath(fromFile)
    const toProject = findProjectForPath(toFile)
    if (!fromProject || !toProject || fromProject.name === toProject.name) return
    const key = `${fromProject.name} → ${toProject.name}`
    if (boundaryPairs.has(key)) return
    boundaryPairs.set(key, evaluateDependency(fromProject.tags, toProject.tags, constraints))
  }
  for (const seed of seeds) {
    for (const edge of graph.reverse.get(seed) ?? []) considerEdge(edge.from, seed)
  }
  for (const [file, info] of impacted) {
    if (info.via) considerEdge(file, info.via.imported)
    for (const edge of graph.reverse.get(file) ?? []) considerEdge(edge.from, file)
  }
  for (const [pair, evaluation] of boundaryPairs) {
    const rule = evaluation.rule
    // 越界只作提示（warn），不算 impact 失败：真正的拦截在 workspace-tools:boundaries（eslint），
    // 仓库里存在按设计豁免的行（例如兼容层守卫测试用 eslint-disable 打开的那两条 import）。
    const detail =
      evaluation.status === 'allowed'
        ? `允许：${rule.sourceTag} 只允许依赖 ${rule.allowedTargetTags.join(', ')}`
        : evaluation.status === 'violation'
          ? `越界：${rule.sourceTag} 只允许依赖 ${rule.allowedTargetTags.join(', ')}（规则见 ${constraintsInfo.file}；由 workspace-tools:boundaries 判定是否豁免）`
          : `无规则：${constraintsInfo.file} 没有约束这两个标签`
    item(result, 'boundary', pair, {
      status: evaluation.status === 'violation' ? 'warn' : evaluation.status === 'no-rule' ? 'info' : 'ok',
      detail,
      data: { ...evaluation, constraintsSource: constraintsInfo.source },
    })
  }

  const summary = [
    `${targetLabel}`,
    `影响面 ${impacted.length} 个文件（maxDepth=${maxDepth}）`,
    `${projects.size} 个 Nx 项目`,
    `${tests.length} 个测试文件`,
    `${boundaryPairs.size} 条跨项目边界`,
    gitnexus === null ? 'GitNexus 写 null（退回 import 图）' : `GitNexus status=${gitnexus.status}`,
  ].join('；')

  return finalize(result, summary)
}
