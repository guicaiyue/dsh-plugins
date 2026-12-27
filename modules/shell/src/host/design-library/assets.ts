/**
 * 包内只读资料库的定位与读取。
 *
 * 资产在三个可能位置（与 `skill.ts` 同思路，先源码树、再仓库构建产物、最后 npm 安装包）：
 *   1. 源码树：`modules/shell/design-library/`（模块资产清单的条目是相对模块根的 `design-library`）
 *   2. 仓库构建产物：`packages/dsh-harness/lib/modules/shell/assets/design-library/`
 *   3. npm 安装包（宿主产物 `lib/modules/shell/shell.js` 旁边）：`assets/design-library/`
 *
 * 构建（`tools/harness-manifest/assets.mjs` 的 `MODULE_ASSETS.shell`）把 1 拷到 2；
 * 发布包 `files: ["lib"]` 把 2 带进 tarball，安装后就是 3。
 *
 * 内置库**只读**：这里只读文件，不写、不迁移、不建缓存；索引损坏/缺失时抛
 * `DesignLibraryError('library-unavailable')`，路由层折成 503，不影响宿主其它页面。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { readJsonFile } from '@dsh-harness/kernel'

import {
  ASSET_DESIGNS_DIR,
  ASSET_GUIDE_FILE,
  ASSET_INDEX_FILE,
  ASSET_SYNONYMS_FILE,
  LIBRARY_ASSETS_DIRNAME,
  LIBRARY_INDEX_VERSION,
} from './constants.ts'
import { DesignLibraryError, isRecord, messageOf, parseDesign, parseMeta } from './sanitize.ts'
import { parseSynonymGroups, type SynonymMap } from './search.ts'
import type { Design, DesignIndexFile, DesignMeta } from './types.ts'

const HERE = path.dirname(fileURLToPath(import.meta.url))

/** 资产目录候选（按优先顺序）。 */
export function libraryAssetCandidates(): string[] {
  return [
    // 源码树：modules/shell/src/host/design-library → modules/shell/design-library
    path.join(HERE, '..', '..', '..', LIBRARY_ASSETS_DIRNAME),
    // 仓库构建产物：modules/shell/src/host/design-library → packages/dsh-harness/lib/modules/shell/assets/design-library
    path.join(
      HERE,
      '..',
      '..',
      '..',
      '..',
      '..',
      'packages',
      'dsh-harness',
      'lib',
      'modules',
      'shell',
      'assets',
      LIBRARY_ASSETS_DIRNAME,
    ),
    // npm 安装包：lib/modules/shell/shell.js → lib/modules/shell/assets/design-library
    path.join(HERE, 'assets', LIBRARY_ASSETS_DIRNAME),
  ]
}

/** 第一个存在的资产目录；都没有返回 null。 */
export function resolveLibraryAssetsDir(candidates: readonly string[] = libraryAssetCandidates()): string | null {
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, ASSET_INDEX_FILE))) return candidate
  }
  return null
}

export interface BuiltinLibrary {
  readonly assetsDir: string
  readonly indexVersion: number
  readonly indexUpdatedAt: number
  /** 顺序与 `data/index.json` 一致（列表无 query 时按 createdAt 排序，走 search）。 */
  readonly metas: readonly DesignMeta[]
  readonly metasById: ReadonlyMap<string, DesignMeta>
  readonly synonyms: SynonymMap
  readonly synonymGroupCount: number
  /** 读某条内置设计的完整内容（prompt + demoHtml）；不存在返回 null。 */
  readDetail(id: string): Promise<Design | null>
}

function unavailable(message: string): DesignLibraryError {
  return new DesignLibraryError('library-unavailable', `内置资料库不可用：${message}`, 503)
}

/** 读 `data/index.json` 并校验/归一化每一条元数据。 */
export async function readBuiltinIndex(assetsDir: string): Promise<{
  version: number
  updatedAt: number
  metas: DesignMeta[]
}> {
  const file = path.join(assetsDir, ASSET_INDEX_FILE)
  if (!fs.existsSync(file)) throw unavailable(`缺 ${ASSET_INDEX_FILE}（${assetsDir}）`)
  let raw: unknown
  try {
    raw = await readJsonFile<unknown>(file, { maxBytes: 16 * 1024 * 1024 })
  } catch (error) {
    throw unavailable(`读 ${ASSET_INDEX_FILE} 失败：${messageOf(error)}`)
  }
  if (!isRecord(raw) || !Array.isArray(raw.designs)) {
    throw unavailable(`${ASSET_INDEX_FILE} 形状不对（缺 designs 数组）`)
  }
  const index = raw as unknown as DesignIndexFile
  const metas: DesignMeta[] = []
  const seen = new Set<string>()
  for (const [position, entry] of index.designs.entries()) {
    const meta = parseMeta(entry, `${ASSET_INDEX_FILE}#designs[${String(position)}]`)
    if (meta.name === '') throw unavailable(`${ASSET_INDEX_FILE} 第 ${String(position)} 条缺 name`)
    if (seen.has(meta.id)) throw unavailable(`${ASSET_INDEX_FILE} 出现重复 id：${meta.id}`)
    seen.add(meta.id)
    metas.push(meta)
  }
  const version = typeof index.version === 'number' ? index.version : LIBRARY_INDEX_VERSION
  const updatedAt = typeof index.updatedAt === 'number' ? index.updatedAt : 0
  return { version, updatedAt, metas }
}

/** 读同义词表；文件缺失/损坏时退化成空表（检索仍可用，只是不展开同义词）。 */
export async function readBuiltinSynonyms(assetsDir: string): Promise<{
  synonyms: Map<string, Set<string>>
  groupCount: number
}> {
  const file = path.join(assetsDir, ASSET_SYNONYMS_FILE)
  try {
    const raw = await readJsonFile<unknown>(file, { maxBytes: 1024 * 1024 })
    const synonyms = parseSynonymGroups(raw)
    return { synonyms, groupCount: Array.isArray(raw) ? raw.length : 0 }
  } catch {
    return { synonyms: new Map<string, Set<string>>(), groupCount: 0 }
  }
}

/** 读包内《设计规范》（`design-guide.zh.md`，源自上游 `设计规范.md`）；读不到返回 null。 */
export async function readBuiltinGuide(assetsDir: string): Promise<string | null> {
  try {
    return await fs.promises.readFile(path.join(assetsDir, ASSET_GUIDE_FILE), 'utf8')
  } catch {
    return null
  }
}

/** 读某条内置设计的完整内容（`data/designs/<id>.json`），不存在返回 null。 */
export async function readBuiltinDetail(assetsDir: string, id: string): Promise<Design | null> {
  const file = path.join(assetsDir, ...ASSET_DESIGNS_DIR.split('/'), `${id}.json`)
  if (!fs.existsSync(file)) return null
  let raw: unknown
  try {
    raw = await readJsonFile<unknown>(file, { maxBytes: 1024 * 1024 })
  } catch (error) {
    throw unavailable(`读内置设计 ${id} 失败：${messageOf(error)}`)
  }
  const design = parseDesign(raw, `${ASSET_DESIGNS_DIR}/${id}.json`)
  if (design.id !== id) throw unavailable(`内置设计 ${id} 的 id 与文件名不一致（${design.id}）`)
  return design
}

/** 装载整个内置库（索引 + 同义词 + 详情按需读）。 */
export async function loadBuiltinLibrary(assetsDir: string): Promise<BuiltinLibrary> {
  const [index, synonyms] = await Promise.all([readBuiltinIndex(assetsDir), readBuiltinSynonyms(assetsDir)])
  const metasById = new Map(index.metas.map((meta) => [meta.id, meta]))
  return {
    assetsDir,
    indexVersion: index.version,
    indexUpdatedAt: index.updatedAt,
    metas: index.metas,
    metasById,
    synonyms: synonyms.synonyms,
    synonymGroupCount: synonyms.groupCount,
    readDetail: (id: string) => readBuiltinDetail(assetsDir, id),
  }
}
