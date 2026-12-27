/**
 * 内置资产校验（内容检查，不只是「文件在不在」）：
 *   - `data/index.json` 974 条、id 合法且唯一、字段在准入上限内；
 *   - 974 个 `data/designs/<id>.json` 与索引逐字段一致（缺省的可选字段归一为 []/[]/'' 后比）；
 *   - `related` 引用解析统计（id / 名字 / 解析不到）；
 *   - demo 隔离信号统计（含 `<script>`、外链、外链样本）；
 *   - 同义词表、设计规范、LICENSE（双方版权）、PROVENANCE（固定 commit + 文件数 + sha256）；
 *   - 固定提交 `3f86dcbacb64a381cac963ea01d7cd69b4ada8ad` 与固定条目数 974。
 *
 * 直接跑：`node modules/shell/src/host/design-library/validate.ts [assetsDir]`
 * （退出码 0 = 通过；输出一份 JSON 报告到 stdout）。
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { readJsonFile } from '@dsh-harness/kernel'

import {
  ASSET_DESIGNS_DIR,
  ASSET_GUIDE_FILE,
  ASSET_INDEX_FILE,
  ASSET_LICENSE_FILE,
  ASSET_PROVENANCE_FILE,
  ASSET_SYNONYMS_FILE,
  FIELD_LIMITS,
  UPSTREAM_COMMIT,
} from './constants.ts'
import { readBuiltinIndex, resolveLibraryAssetsDir } from './assets.ts'
import { analyzeDemoHtml, isRecord, messageOf, parseDesign } from './sanitize.ts'
import type { Design, DesignMeta } from './types.ts'

/** 固定来源的条目数（上游 commit `3f86dcb…` 的 974 条；升级资产时同步改这里并说明）。 */
export const EXPECTED_DESIGN_COUNT = 974

export interface LibraryValidationOptions {
  readonly expectedDesigns?: number | undefined
  readonly expectedIndexEntries?: number | undefined
  readonly expectedCommit?: string | undefined
  /** 默认 true：校验 PROVENANCE 里记录的 sha256。 */
  readonly verifyChecksums?: boolean | undefined
}

export interface LibraryValidationStats {
  assetsDir: string
  indexVersion: number
  indexUpdatedAt: number
  indexEntries: number
  detailFiles: number
  designsParsed: number
  tagCount: number
  synonymGroups: number
  guideBytes: number
  licenseOk: boolean
  provenanceCommit: string | null
  mismatched: number
  relatedRefs: number
  relatedResolvedById: number
  relatedResolvedByName: number
  relatedUnresolved: number
  demosWithScript: number
  demosWithExternalUrls: number
  demosWithInlineHandler: number
  maxPromptBytes: number
  maxDemoBytes: number
  maxNameLength: number
  maxSummaryLength: number
  checksumsVerified: boolean
}

export interface LibraryValidationResult {
  readonly ok: boolean
  readonly assetsDir: string
  readonly errors: readonly string[]
  readonly warnings: readonly string[]
  readonly stats: LibraryValidationStats
}

function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = fs.createReadStream(file)
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** 逐字段比对索引元数据与详情（缺省可选字段已归一的形状）。 */
function mismatchFields(meta: Record<string, unknown>, design: Record<string, unknown>): string[] {
  const fields = [
    'id', 'name', 'tags', 'aliases', 'summary', 'usage', 'caution', 'hint', 'inspiration', 'related', 'createdAt', 'updatedAt',
  ]
  return fields.filter((field) => !sameJson(meta[field], design[field]))
}

/** 跑分类校验；默认资产根按 `resolveLibraryAssetsDir()` 自动定位。 */
export async function validateLibraryAssets(
  assetsDir: string | null = resolveLibraryAssetsDir(),
  options: LibraryValidationOptions = {},
): Promise<LibraryValidationResult> {
  const expectedDesigns = options.expectedDesigns ?? EXPECTED_DESIGN_COUNT
  const expectedIndexEntries = options.expectedIndexEntries ?? expectedDesigns
  const expectedCommit = options.expectedCommit ?? UPSTREAM_COMMIT
  const verifyChecksums = options.verifyChecksums !== false
  const errors: string[] = []
  const warnings: string[] = []
  const stats: LibraryValidationStats = {
    assetsDir: assetsDir ?? '(not found)',
    indexVersion: 0,
    indexUpdatedAt: 0,
    indexEntries: 0,
    detailFiles: 0,
    designsParsed: 0,
    tagCount: 0,
    synonymGroups: 0,
    guideBytes: 0,
    licenseOk: false,
    provenanceCommit: null,
    mismatched: 0,
    relatedRefs: 0,
    relatedResolvedById: 0,
    relatedResolvedByName: 0,
    relatedUnresolved: 0,
    demosWithScript: 0,
    demosWithExternalUrls: 0,
    demosWithInlineHandler: 0,
    maxPromptBytes: 0,
    maxDemoBytes: 0,
    maxNameLength: 0,
    maxSummaryLength: 0,
    checksumsVerified: false,
  }

  const finish = (): LibraryValidationResult => ({
    ok: errors.length === 0,
    assetsDir: stats.assetsDir,
    errors,
    warnings,
    stats,
  })

  if (assetsDir === null || !fs.existsSync(assetsDir)) {
    errors.push(`找不到资产目录（或 ${ASSET_INDEX_FILE} 不存在）`)
    return finish()
  }

  // ── 1. 索引 ───────────────────────────────────────────────────────────────
  let index: { version: number; updatedAt: number; metas: DesignMeta[] }
  try {
    index = await readBuiltinIndex(assetsDir)
  } catch (error) {
    errors.push(`索引不可用：${messageOf(error)}`)
    return finish()
  }
  stats.indexVersion = index.version
  stats.indexUpdatedAt = index.updatedAt
  stats.indexEntries = index.metas.length
  if (index.metas.length !== expectedIndexEntries) {
    errors.push(`索引条目数 ${String(index.metas.length)} ≠ 期望 ${String(expectedIndexEntries)}`)
  }
  const indexById = new Map(index.metas.map((meta) => [meta.id, meta]))
  for (const meta of index.metas) {
    if (meta.name === '') errors.push(`索引条目 ${meta.id} 缺 name`)
    stats.maxNameLength = Math.max(stats.maxNameLength, meta.name.length)
    stats.maxSummaryLength = Math.max(stats.maxSummaryLength, meta.summary.length)
  }
  stats.tagCount = new Set(index.metas.flatMap((meta) => [...meta.tags])).size

  // ── 2. 详情文件与逐字段一致性 ──────────────────────────────────────────────
  const designsDir = path.join(assetsDir, ...ASSET_DESIGNS_DIR.split('/'))
  let fileNames: string[] = []
  try {
    fileNames = fs.readdirSync(designsDir).filter((name) => name.endsWith('.json')).sort()
  } catch (error) {
    errors.push(`读不了详情目录 ${ASSET_DESIGNS_DIR}：${messageOf(error)}`)
  }
  stats.detailFiles = fileNames.length
  if (fileNames.length !== expectedDesigns) {
    errors.push(`详情文件数 ${String(fileNames.length)} ≠ 期望 ${String(expectedDesigns)}`)
  }
  const fileIds = new Set<string>()
  for (const name of fileNames) {
    const id = name.slice(0, -'.json'.length)
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) || id.length > FIELD_LIMITS.idLength) {
      errors.push(`详情文件名不是合法 id：${name}`)
      continue
    }
    fileIds.add(id)
    if (!indexById.has(id)) errors.push(`孤儿详情文件（索引里没有）：${name}`)
  }
  for (const meta of index.metas) {
    if (!fileIds.has(meta.id)) errors.push(`索引条目缺详情文件：${ASSET_DESIGNS_DIR}/${meta.id}.json`)
  }

  for (const meta of index.metas) {
    const file = path.join(designsDir, `${meta.id}.json`)
    if (!fs.existsSync(file)) continue
    let raw: unknown
    try {
      raw = await readJsonFile<unknown>(file, { maxBytes: 1024 * 1024 })
    } catch (error) {
      errors.push(`读详情失败 ${meta.id}.json：${messageOf(error)}`)
      continue
    }
    let design: Design
    try {
      design = parseDesign(raw, `${ASSET_DESIGNS_DIR}/${meta.id}.json`)
    } catch (error) {
      errors.push(`详情不合法 ${meta.id}.json：${messageOf(error)}`)
      continue
    }
    stats.designsParsed += 1
    // 归一化后比较：缺省的可选字段按 []/[]/'' 处理（上游 index 与 detail 的差异仅此而已）。
    const strictMismatch = mismatchFields(
      meta as unknown as Record<string, unknown>,
      design as unknown as Record<string, unknown>,
    )
    if (strictMismatch.length > 0) {
      stats.mismatched += 1
      errors.push(`索引与详情不一致 ${meta.id}：${strictMismatch.join(', ')}`)
    }
    stats.maxPromptBytes = Math.max(stats.maxPromptBytes, Buffer.byteLength(design.prompt, 'utf8'))
    stats.maxDemoBytes = Math.max(stats.maxDemoBytes, Buffer.byteLength(design.demoHtml, 'utf8'))
    const signals = analyzeDemoHtml(design.demoHtml)
    if (signals.hasScript) stats.demosWithScript += 1
    if (signals.externalUrls.length > 0) stats.demosWithExternalUrls += 1
    if (signals.hasInlineHandler) stats.demosWithInlineHandler += 1
  }

  // ── 3. related 引用解析统计 ───────────────────────────────────────────────
  const nameToId = new Map(index.metas.map((meta) => [meta.name, meta.id]))
  const lowerNameToId = new Map(index.metas.map((meta) => [meta.name.toLowerCase(), meta.id]))
  const unresolved = new Set<string>()
  for (const meta of index.metas) {
    for (const ref of meta.related) {
      stats.relatedRefs += 1
      if (indexById.has(ref)) {
        stats.relatedResolvedById += 1
      } else if (nameToId.has(ref) || lowerNameToId.has(ref.toLowerCase())) {
        stats.relatedResolvedByName += 1
      } else {
        stats.relatedUnresolved += 1
        unresolved.add(ref)
      }
    }
  }
  if (stats.relatedUnresolved > 0) {
    warnings.push(
      `上游数据里有 ${String(stats.relatedUnresolved)} 条 related 引用解析不到（样本：${[...unresolved].slice(0, 8).join('、')}）`,
    )
  }

  // ── 4. 同义词 / 规范 / 许可 / 来源 ─────────────────────────────────────────
  const synonymsPath = path.join(assetsDir, ASSET_SYNONYMS_FILE)
  try {
    const raw = await readJsonFile<unknown>(synonymsPath, { maxBytes: 1024 * 1024 })
    if (!Array.isArray(raw)) {
      errors.push(`${ASSET_SYNONYMS_FILE} 不是数组`)
    } else {
      stats.synonymGroups = raw.length
      for (const [position, group] of raw.entries()) {
        if (!Array.isArray(group) || group.length < 2 || group.some((word) => typeof word !== 'string' || word.trim() === '')) {
          errors.push(`${ASSET_SYNONYMS_FILE}[${String(position)}] 必须是非空字符串数组且至少 2 项`)
        }
      }
    }
  } catch (error) {
    errors.push(`读不了 ${ASSET_SYNONYMS_FILE}：${messageOf(error)}`)
  }
  const guidePath = path.join(assetsDir, ASSET_GUIDE_FILE)
  try {
    const guide = fs.readFileSync(guidePath, 'utf8')
    stats.guideBytes = Buffer.byteLength(guide, 'utf8')
    if (guide.trim() === '') errors.push(`${ASSET_GUIDE_FILE} 是空文件`)
  } catch (error) {
    errors.push(`读不了 ${ASSET_GUIDE_FILE}：${messageOf(error)}`)
  }

  const licensePath = path.join(assetsDir, ASSET_LICENSE_FILE)
  try {
    const license = fs.readFileSync(licensePath, 'utf8')
    const ok =
      /MIT License/i.test(license) &&
      license.includes('philomelcc') &&
      license.includes('xuekele0717') &&
      /Permission is hereby granted/i.test(license)
    stats.licenseOk = ok
    if (!ok) errors.push(`${ASSET_LICENSE_FILE} 不是预期的 MIT 全文（缺双方版权或许可正文）`)
  } catch (error) {
    errors.push(`读不了 ${ASSET_LICENSE_FILE}：${messageOf(error)}`)
  }

  const provenancePath = path.join(assetsDir, ASSET_PROVENANCE_FILE)
  try {
    const raw = await readJsonFile<unknown>(provenancePath, { maxBytes: 256 * 1024 })
    if (!isRecord(raw)) {
      errors.push(`${ASSET_PROVENANCE_FILE} 不是对象`)
    } else {
      const upstream = isRecord(raw.upstream) ? raw.upstream : {}
      const commit = typeof upstream.commit === 'string' ? upstream.commit : null
      stats.provenanceCommit = commit
      if (commit !== expectedCommit) {
        errors.push(`PROVENANCE commit ${String(commit)} ≠ 固定来源 ${expectedCommit}`)
      }
      const counts = isRecord(raw.counts) ? raw.counts : {}
      if (counts.designs !== stats.detailFiles) {
        errors.push(`PROVENANCE.counts.designs ${String(counts.designs)} ≠ 实际详情文件 ${String(stats.detailFiles)}`)
      }
      if (counts.indexEntries !== stats.indexEntries) {
        errors.push(`PROVENANCE.counts.indexEntries ${String(counts.indexEntries)} ≠ 索引条目 ${String(stats.indexEntries)}`)
      }
      if (counts.synonymGroups !== stats.synonymGroups) {
        errors.push(`PROVENANCE.counts.synonymGroups ${String(counts.synonymGroups)} ≠ 同义词组 ${String(stats.synonymGroups)}`)
      }
      const checksums = isRecord(raw.checksums) ? raw.checksums : null
      if (checksums === null) {
        errors.push(`${ASSET_PROVENANCE_FILE} 缺 checksums`)
      } else if (verifyChecksums) {
        let allVerified = true
        const compare = async (label: string, expected: unknown, file: string): Promise<void> => {
          if (typeof expected !== 'string') {
            errors.push(`PROVENANCE.checksums.${label} 缺失`)
            allVerified = false
            return
          }
          const actual = await sha256File(file)
          if (actual !== expected) {
            errors.push(`PROVENANCE 校验和不匹配 ${label}（期望 ${expected.slice(0, 12)}…，实际 ${actual.slice(0, 12)}…）`)
            allVerified = false
          }
        }
        await compare('index', checksums.index, path.join(assetsDir, ASSET_INDEX_FILE))
        await compare('synonyms', checksums.synonyms, synonymsPath)
        await compare('designGuide', checksums.designGuide, guidePath)
        await compare('license', checksums.license, licensePath)
        // 聚合校验：按文件名排序，逐行 `<basename>\0<sha256(file)>\n`。
        const aggregate = createHash('sha256')
        for (const name of fileNames) {
          const file = path.join(designsDir, name)
          aggregate.update(name)
          aggregate.update(Buffer.from([0]))
          aggregate.update(await sha256File(file))
          aggregate.update(Buffer.from('\n'))
        }
        const expectedAggregate = checksums.designsAggregate
        if (typeof expectedAggregate !== 'string') {
          errors.push('PROVENANCE.checksums.designsAggregate 缺失')
          allVerified = false
        } else if (aggregate.digest('hex') !== expectedAggregate) {
          errors.push('PROVENANCE 聚合校验和不匹配 designsAggregate')
          allVerified = false
        }
        stats.checksumsVerified = allVerified
      }
    }
  } catch (error) {
    errors.push(`读不了 ${ASSET_PROVENANCE_FILE}：${messageOf(error)}`)
  }

  if (stats.demosWithScript > 0) {
    warnings.push(`${String(stats.demosWithScript)} 个 demo 含 <script>（已审内置内容，预览时由 UI 用 sandbox+CSP 隔离）`)
  }
  if (stats.demosWithExternalUrls > 0) {
    warnings.push(`${String(stats.demosWithExternalUrls)} 个 demo 含外链（预览 CSP 默认 connect/外联为 none，外链不会加载）`)
  }

  return finish()
}

/** CLI：`node validate.ts [assetsDir]`；stdout 输出 JSON 报告；不通过退出码 1。 */
const entry = process.argv[1]
if (entry !== undefined && path.resolve(entry) === fileURLToPath(import.meta.url)) {
  const requested = process.argv[2]
  const assetsDir = requested === undefined ? resolveLibraryAssetsDir() : path.resolve(requested)
  const result = await validateLibraryAssets(assetsDir)
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  if (!result.ok) process.exitCode = 1
}
