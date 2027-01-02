/**
 * `design_library` 的只读 `contracts` 查询：把 `@dsh-harness/ui-react` 的组件契约
 * （状态 / 导出名 / kit 类 / 备注）与 `CONTRACTS.md` 的 props/用法摘录一次给 agent。
 *
 * 为什么走工具而不是让 agent 自己 `read libs/ui-react/src/contracts.json`：
 * `libs/ui-react` 是 private 包，发布 tarball 只带 `dsh-harness/lib`；子会话 cwd 又继承主会话目录，
 * 离开 monorepo 源码树后相对路径必扑空。这里运行时按「源码树 → 仓库构建产物 → npm 安装包资产」
 * 解析文件位置（`contracts.json` 与 `CONTRACTS.md` 由 `assets.mjs` 的 EXTRA_MODULE_ASSETS 拷进资产目录），
 * 永远只读、不写盘，返回的文本是项目自有组件文档（可信真源）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { DesignLibraryError, isRecord } from './sanitize.ts'

export const UI_REACT_IMPORT_FROM = '@dsh-harness/ui-react'
const MAX_NAMES_PER_CALL = 30
const MAX_PROPS_DOC_CHARS = 3600

const HERE = path.dirname(fileURLToPath(import.meta.url))

export interface ContractFilePair {
  readonly contractsFile: string
  readonly docFile: string
}

export function contractFileCandidates(): readonly ContractFilePair[] {
  // HERE 源码树 = modules/shell/src/host/design-library → 向上 5 级到仓库根
  const root5 = path.join(HERE, '..', '..', '..', '..', '..')
  return [
    {
      contractsFile: path.join(root5, 'libs', 'ui-react', 'src', 'contracts.json'),
      docFile: path.join(root5, 'libs', 'ui-react', 'CONTRACTS.md'),
    },
    {
      contractsFile: path.join(root5, 'packages', 'dsh-harness', 'lib', 'modules', 'shell', 'assets', 'ui-react', 'contracts.json'),
      docFile: path.join(root5, 'packages', 'dsh-harness', 'lib', 'modules', 'shell', 'assets', 'ui-react', 'CONTRACTS.md'),
    },
    // npm 安装包：宿主 bundle 在 lib/modules/shell/shell.js（源码单测里此目录不存在，自动跳过）
    {
      contractsFile: path.join(HERE, 'assets', 'ui-react', 'contracts.json'),
      docFile: path.join(HERE, 'assets', 'ui-react', 'CONTRACTS.md'),
    },
  ]
}

export function resolveContractFiles(candidates: readonly ContractFilePair[] = contractFileCandidates()): ContractFilePair | null {
  for (const pair of candidates) {
    if (fs.existsSync(pair.contractsFile) && fs.existsSync(pair.docFile)) return pair
  }
  return null
}

interface ContractRow {
  readonly name: string
  readonly class: string
  readonly tier: string
  readonly status: string
  readonly notes: string
  readonly export: string
}

function sectionSlice(text: string, startHeading: string): string {
  const start = text.indexOf(startHeading)
  if (start < 0) return ''
  const rest = text.slice(start + startHeading.length)
  const next = /\n##\s+/u.exec(rest)
  return (next ? rest.slice(0, next.index) : rest).trim()
}

/** 把 CONTRACTS.md 的 props 段按组件导出标识拆成条目（支持 `**`List` / `ListRow`**`、`Table<Row>` 等写法）。 */
function parsePropsBullets(docText: string): Map<string, string> {
  const section = sectionSlice(docText, '## ready 组件：props / 用法 / 行为')
  const byExport = new Map<string, string>()
  const bullets = section.split(/\n(?=- \*\*)/u)
  for (const raw of bullets) {
    const bullet = raw.trim()
    if (!bullet.startsWith('- **')) continue
    const title = bullet.split('—')[0] ?? bullet.split('-')[0] ?? ''
    const names: string[] = []
    for (const m of title.matchAll(/`([^`]+)`/g)) {
      const base = (m[1] ?? '').split('<')[0]?.trim() ?? ''
      if (/^[A-Z][A-Za-z0-9]*$/.test(base)) names.push(base)
    }
    const cleaned = bullet.replace(/\s+/g, ' ').trim()
    if (cleaned.length < 8) continue
    for (const name of names) {
      const prev = byExport.get(name)
      if (!prev || cleaned.length > prev.length) byExport.set(name, cleaned)
    }
  }
  return byExport
}

function parsePlannedNotes(docText: string): Map<string, string> {
  const section = sectionSlice(docText, '## 未实现的 8 项（planned）')
  const map = new Map<string, string>()
  for (const line of section.split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim()).filter((_, i, arr) => i > 0 && i < arr.length - 1)
    const key = cells[0] ?? ''
    const note = cells[2] ?? ''
    if (cells.length < 3 || key.startsWith('---') || key === '契约' || note === '') continue
    map.set(key, note)
  }
  return map
}

function exportTokens(exportText: string): string[] {
  return exportText.split(/[,/、\s]+/u).map((s) => s.trim()).filter((s) => /^[A-Z][A-Za-z0-9]*$/.test(s))
}

function loadContracts(file: string): ContractRow[] {
  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new DesignLibraryError('contracts-unavailable', `读 contracts.json 失败：${error instanceof Error ? error.message : String(error)}`, 503)
  }
  const rows = isRecord(raw) && Array.isArray(raw.contracts) ? raw.contracts : []
  const out: ContractRow[] = []
  for (const row of rows) {
    if (!isRecord(row) || typeof row.name !== 'string' || typeof row.status !== 'string') continue
    out.push({
      name: row.name,
      class: typeof row.class === 'string' ? row.class : '',
      tier: typeof row.tier === 'string' ? row.tier : '',
      status: row.status,
      notes: typeof row.notes === 'string' ? row.notes : '',
      // planned 项没有导出，contracts.json 里 export 为 null；保留契约行、导出置空。
      export: typeof row.export === 'string' ? row.export : '',
    })
  }
  return out
}

function compactRow(row: ContractRow): Record<string, unknown> {
  return {
    name: row.name, class: row.class, tier: row.tier, status: row.status, export: row.export, notes: row.notes,
  }
}

function lookupRow(rows: readonly ContractRow[], query: string): ContractRow | undefined {
  const q = query.trim()
  if (!q) return undefined
  const lower = q.toLowerCase()
  return rows.find((row) => row.name.toLowerCase() === lower)
    ?? rows.find((row) => exportTokens(row.export).some((token) => token.toLowerCase() === lower))
    ?? rows.find((row) => row.class.toLowerCase() === lower || row.class.replace(/^ds-/i, '').toLowerCase() === lower)
}

export function queryContracts(
  input: { readonly names?: unknown; readonly id?: unknown; readonly q?: unknown },
  candidates: readonly ContractFilePair[] = contractFileCandidates(),
): Record<string, unknown> {
  let requestedNames: string[] = []
  if (input.names !== undefined) {
    if (!Array.isArray(input.names)) throw new DesignLibraryError('invalid-field', 'names 必须是字符串数组', 400)
    if (input.names.length > MAX_NAMES_PER_CALL) {
      throw new DesignLibraryError('invalid-field', `names 一次最多 ${MAX_NAMES_PER_CALL} 项`, 400)
    }
    for (const item of input.names) {
      if (typeof item !== 'string' || item.trim() === '') {
        throw new DesignLibraryError('invalid-field', 'names 元素必须是非空字符串', 400)
      }
      requestedNames.push(item.trim())
    }
  }
  const single = typeof input.id === 'string' ? input.id.trim() : ''
  if (requestedNames.length === 0 && single !== '') requestedNames = [single]
  requestedNames = [...new Set(requestedNames)]

  const pair = resolveContractFiles(candidates)
  if (!pair) throw new DesignLibraryError('contracts-unavailable', '找不到随包分发的 ui-react 契约文件（contracts.json / CONTRACTS.md）', 503)
  const rows = loadContracts(pair.contractsFile)
  const docText = fs.readFileSync(pair.docFile, 'utf8')
  const readyCount = rows.filter((row) => row.status === 'ready').length

  if (requestedNames.length === 0) {
    const q = typeof input.q === 'string' ? input.q.trim().toLowerCase() : ''
    const filtered = q
      ? rows.filter((row) => `${row.name} ${row.export} ${row.class} ${row.notes}`.toLowerCase().includes(q))
      : rows
    return {
      ok: true,
      action: 'contracts',
      mode: 'list',
      total: rows.length,
      readyCount,
      plannedCount: rows.length - readyCount,
      hint: `只列契约元数据；查具体组件的 props/用法时传 names: ["${rows.find((r) => r.status === 'ready')?.name ?? 'button'}", ...]。planned 组件未实现，不可 import。`,
      contracts: filtered.map(compactRow),
    }
  }

  const propsByExport = parsePropsBullets(docText)
  const plannedNotes = parsePlannedNotes(docText)
  const results: Record<string, unknown>[] = []
  const missing: string[] = []
  for (const query of requestedNames) {
    const row = lookupRow(rows, query)
    if (!row) {
      missing.push(query)
      continue
    }
    const base = compactRow(row)
    if (row.status !== 'ready') {
      results.push({
        ...base,
        query,
        found: true,
        importable: false,
        reason: plannedNotes.get(row.name) || row.notes || '组件尚未实现',
        guidance: '这是 planned（未实现）契约，禁止 import；请改用 status 为 ready 的相近组件或布局组合。',
      })
      continue
    }
    const docs = exportTokens(row.export)
      .map((token) => propsByExport.get(token))
      .filter((doc): doc is string => typeof doc === 'string')
      .filter((doc, index, all) => all.indexOf(doc) === index)
    let propsDoc = docs.join('\n\n')
    if (propsDoc.length > MAX_PROPS_DOC_CHARS) propsDoc = `${propsDoc.slice(0, MAX_PROPS_DOC_CHARS)}…`
    results.push({
      ...base,
      query,
      found: true,
      importable: true,
      importFrom: UI_REACT_IMPORT_FROM,
      propsDoc,
      ...(propsDoc === '' ? { propsDocMissing: true } : {}),
    })
  }

  return {
    ok: true,
    action: 'contracts',
    mode: 'detail',
    total: rows.length,
    readyCount,
    plannedCount: rows.length - readyCount,
    results,
    missing,
  }
}
