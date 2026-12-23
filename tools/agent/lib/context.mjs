// agent:context —— 这段代码的上下文是什么。
//
// 输出（同一种形状）：所属 Nx 项目、相关测试文件、被谁 import、文本引用、命中的对外标识、
// 相关文档与 skill、GitNexus 里的符号与流程（查不到写 null）。
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ROOT, dirnameOf, isTestPath, stripExtension } from './repo.mjs'
import { listFiles, listSourceFiles } from './files.mjs'
import { buildImportGraph, directDependencies, directImporters } from './imports.mjs'
import { findTextReferences } from './search.mjs'
import { findProjectForPath } from './projects.mjs'
import { identifiersForFile } from './identifiers.mjs'
import { docsForFile } from './docs.mjs'
import { gitnexusFileContext, gitnexusStatus } from './gitnexus.mjs'
import { addError, createResult, finalize, item } from './result.mjs'
import { normalizeTargetPath } from './target.mjs'

const MAX_DEPENDENCIES = 20
const MAX_TESTS = 40
const MAX_REFERENCES = 40

function readText(relativePath) {
  try {
    return readFileSync(path.join(ROOT, relativePath), 'utf8')
  } catch {
    return null
  }
}

function relatedTestFiles(files, project, graph) {
  const testMap = new Map()
  const add = (file, via) => {
    if (!testMap.has(file)) testMap.set(file, new Set())
    testMap.get(file).add(via)
  }
  for (const file of files) {
    if (isTestPath(file)) add(file, 'self')
    for (const importer of directImporters(graph, file)) {
      if (isTestPath(importer.from)) add(importer.from, 'import')
    }
  }
  if (project) {
    const stems = new Set(files.map((file) => path.posix.basename(stripExtension(file))))
    const dirs = new Set(files.map((file) => dirnameOf(file)))
    for (const testFile of listFiles([project.root], (file) => isTestPath(file))) {
      const base = path.posix
        .basename(stripExtension(testFile))
        .replace(/\.(?:test|spec)$/, '')
      if (
        stems.has(base) ||
        [...stems].some((stem) => base.startsWith(`${stem}-`) || base.startsWith(`${stem}.`))
      ) {
        add(testFile, 'basename')
      }
      if (dirs.has(dirnameOf(testFile))) add(testFile, 'same-dir')
    }
  }
  return testMap
}

export function runContext(input, options = {}) {
  const result = createResult('context', { target: input ?? null })
  const target = normalizeTargetPath(input)
  if (!target.ok) {
    addError(result, 'target-not-found', target.message)
    return finalize(result, '找不到目标路径，未做任何查询')
  }
  result.target = target.path
  const isDirectory = target.isDirectory
  const files = isDirectory ? listSourceFiles({ roots: [target.path] }) : [target.path]
  const graph = buildImportGraph()
  const project = findProjectForPath(target.path)

  // 1. 所属 Nx 项目
  if (project) {
    item(result, 'project', project.name, {
      detail: `${project.root} · tags: ${project.tags.join(', ') || '(无)'}`,
      data: {
        root: project.root,
        tags: project.tags,
        packageName: project.packageName,
        targets: project.targets,
      },
    })
  } else {
    item(result, 'project', '(无)', { status: 'info', detail: '不在任何 Nx 项目根下' })
  }

  // 2. 被谁 import（解析后的 import / require 边）——先算，测试与引用都要用
  const importers = new Map()
  for (const file of files) {
    for (const edge of directImporters(graph, file)) {
      if (isDirectory && edge.from.startsWith(`${target.path}/`)) continue
      if (!importers.has(edge.from)) importers.set(edge.from, [])
      importers.get(edge.from).push({ target: file, specifier: edge.specifier, type: edge.type })
    }
  }

  // 3. 文本引用（rg 口径：正文里出现路径或文件名，含没有 import 边的 path.join 读源码）
  const references = []
  let droppedReferences = []
  if (!isDirectory) {
    const found = findTextReferences(graph, target.path)
    droppedReferences = found.droppedBasenameMentions
    for (const reference of found.references) {
      if (importers.has(reference.file)) continue
      references.push(reference)
    }
  }

  // 4. 相关测试文件：import 了它的 + 文本引用到它的 + 同包同名/同目录的
  const tests = relatedTestFiles(files, project, graph)
  for (const reference of references) {
    if (!isTestPath(reference.file)) continue
    if (!tests.has(reference.file)) tests.set(reference.file, new Set())
    tests.get(reference.file).add('reference')
  }
  for (const file of [...tests.keys()].sort().slice(0, MAX_TESTS)) {
    const via = [...tests.get(file)].sort()
    item(result, 'test', file, { detail: `via ${via.join(', ')}`, data: { via } })
  }

  for (const file of [...importers.keys()].sort()) {
    const edges = importers.get(file)
    item(result, 'importer', file, {
      detail: edges.map((edge) => `'${edge.specifier}' (${edge.type}) → ${edge.target}`).join('; '),
      data: { edges },
    })
  }

  for (const reference of references.slice(0, MAX_REFERENCES)) {
    item(result, 'reference', reference.file, {
      detail: `matchedOn=${reference.matchedOn}`,
      data: reference,
    })
  }
  if (droppedReferences.length > 0) {
    item(result, 'note', `跨项目同名提及 ${droppedReferences.length} 个未计入`, {
      status: 'info',
      detail: droppedReferences.slice(0, 8).join(', '),
      data: { droppedBasenameMentions: droppedReferences },
    })
  }

  // 5. 命中的对外标识（tools/contract-guard/identifiers.json）
  const identifierHits = new Map()
  for (const file of files) {
    const content = readText(file)
    if (content === null) continue
    for (const hit of identifiersForFile(file, content)) {
      const key = `${hit.id}\u0000${hit.role}`
      if (!identifierHits.has(key)) identifierHits.set(key, { ...hit, file })
    }
  }
  for (const hit of identifierHits.values()) {
    item(result, 'identifier', hit.id, {
      detail: `${hit.role} · ${hit.kind} · ${hit.value}${hit.file === target.path ? '' : ` @ ${hit.file}`}`,
      data: hit,
    })
  }

  // 6. 它 import 了谁（上下文的一半）
  if (!isDirectory) {
    const dependencies = directDependencies(graph, target.path)
    for (const edge of dependencies.slice(0, MAX_DEPENDENCIES)) {
      item(result, 'dependency', edge.to, { detail: `'${edge.specifier}' (${edge.type})` })
    }
    if (dependencies.length > MAX_DEPENDENCIES) {
      item(result, 'dependency', `…还有 ${dependencies.length - MAX_DEPENDENCIES} 个`, { status: 'info' })
    }
  }

  // 7. 相关文档与 skill
  const { docs, skills } = docsForFile(target.path, project)
  for (const doc of docs.slice(0, 10)) item(result, 'doc', doc.file, { detail: doc.reason })
  for (const skill of skills.slice(0, 10)) item(result, 'skill', skill.file, { detail: skill.reason })
  if (docs.length > 10) {
    item(result, 'note', `…还有 ${docs.length - 10} 篇文档未列出（共 ${docs.length} 篇）`, {
      status: 'info',
      detail: docs
        .slice(10)
        .map((doc) => doc.file)
        .join(', '),
      data: { total: docs.length, listed: 10 },
    })
  }
  if (skills.length > 10) {
    item(result, 'note', `…还有 ${skills.length - 10} 个 skill 未列出（共 ${skills.length} 个）`, {
      status: 'info',
      detail: skills
        .slice(10)
        .map((skill) => skill.file)
        .join(', '),
      data: { total: skills.length, listed: 10 },
    })
  }

  // 8. GitNexus 符号与流程（查不到写 null）
  if (!options.noGitnexus && !isDirectory) {
    const content = readText(target.path) ?? ''
    const gitnexus = gitnexusFileContext(target.path, content)
    if (gitnexus === null) {
      const status = gitnexusStatus()
      item(result, 'gitnexus', 'null', {
        status: 'unavailable',
        detail: `GitNexus 查不到（${status.reason ?? 'no-result'}）：符号与流程写 null`,
        data: null,
      })
    } else {
      for (const symbol of gitnexus.symbols) {
        item(result, 'gitnexus', `symbol:${symbol.symbol}`, {
          detail: 'context（调用者/被调用者/流程）',
          data: symbol.data,
        })
      }
      for (const process of gitnexus.processes) {
        const name = process?.heuristicLabel ?? process?.name ?? '(unnamed process)'
        item(result, 'gitnexus', `process:${name}`, { data: process })
      }
      if (gitnexus.symbols.length === 0 && gitnexus.processes.length === 0) {
        item(result, 'gitnexus', 'null', { status: 'unavailable', detail: 'GitNexus 无命中，写 null', data: null })
      }
    }
  } else {
    item(result, 'gitnexus', 'null', {
      status: 'unavailable',
      detail: isDirectory ? '目录不做 GitNexus 查询，写 null' : '--no-gitnexus：跳过，写 null',
      data: null,
    })
  }

  const summary = [
    `${target.path}${isDirectory ? '（目录）' : ''}`,
    project ? `属于 Nx 项目 ${project.name}` : '不在 Nx 项目里',
    `${tests.size} 个相关测试`,
    `${importers.size} 个 import 方`,
    isDirectory ? '目录不查文本引用' : `${references.length} 处文本引用`,
    `${identifierHits.size} 条对外标识`,
    `${docs.length} 篇文档 / ${skills.length} 个 skill`,
    options.noGitnexus
      ? 'GitNexus 跳过（--no-gitnexus）'
      : gitnexusStatus().available
        ? 'GitNexus 已索引，符号/流程见 items'
        : `GitNexus ${gitnexusStatus().reason}（符号/流程写 null）`,
  ].join('；')

  return finalize(result, summary)
}
