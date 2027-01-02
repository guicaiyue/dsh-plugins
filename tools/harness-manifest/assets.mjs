/**
 * 模块资产清单：模块运行时/页面会读、但不进 TS 构建的文件。
 *
 * 单一真源：**这份表**（`modules/<id>/module.json` 不含资产字段，清单 schema 保持原样）。
 * 构建（`build.mjs`）按它把 `modules/<id>/<rel>` 拷到
 * `packages/dsh-harness/lib/modules/<id>/assets/<rel>`，发布包（`npm pack`）随 `files: ["lib", ...]`
 * 一起进 tarball。`tools/release/npm-layout-probe.mjs` 用同一份表核对 tarball 里一个不少。
 *
 * 盘点（2026-12，M2 之后的 6 个模块）：
 *   - `memory`：Horon 本地运行时与页面 —— `console_api.py` / `graph.py`（Python 侧入口与渲染）、
 *     `horon.lock.json` / `requirements.lock.txt`（运行时版本锁）、`env.example`（`.env` 模板）、
 *     `tag_plugins/`（随包装的标签插件种子）、`horon-project/`（`horon-project` skill 模板）、
 *     `horon-src/`（上游 Horon 运行时源码）与 `skills/`（三份手册的模块内兜底副本）。
 *     **`horon-src/` 与 `skills/` 是发布生成物**：由 `tools/harness-manifest/assemble-horon.mjs`
 *     从锁定 commit 组装（`.gitignore`），所以源码 checkout 里可能没有。构建（`build.mjs`）有就拷、
 *     没有就跳过并在产物里留缺口；`release:pack` / `release:probe` / `check-isolated` 用
 *     `{ requireReleaseOnly: true }` 强制要求它们存在（缺了就红）。
 *     旧静态控制台 `web/` 已删（`/dsh-horon/` 现在 404，页面在浏览器模块里）。
 *   - `archify`：`skills/archify/`（archify skill 与渲染器，7 个 preset 共用）。
 *   - `shell`：`skills/dsh-design/`（`dsh-design` skill）与 `design-library/`（DSG3 上游设计资料库：
 *     974 条只读索引 + 详情、设计规范、同义词表、MIT 许可与 PROVENANCE；不压缩，逐 ID 文件原样拷）。
 *   - **不收 `locale/{en,zh}.json`**：它们是旧包形态的包级元数据，DSH 按包的 `exports` 读，安装形态下
 *     模块 locale 不可达（`ERR_PACKAGE_PATH_NOT_EXPORTED`）；运行时文案是构建内联的字典
 *     （见 `modules/<id>/src/client/messages-*.ts`）。把它们打进包只会增加死资产。
 *   - `context-domains`：`worktree-dev/`（独立 worktree 开发容器管理器 `.mjs`，宿主 bridge 用 node 子进程调用）；
 *   - `credentials` / `distribution`：没有磁盘资产（页面在 `dist/` 的按需块，
 *     宿主只读 `$DSH_HOME`/DSH 安装目录），清单里不列。
 */
import fs from 'node:fs'
import path from 'node:path'

/**
 * 发布生成物资产：只有跑过 `assemble-horon.mjs` 才存在（`.gitignore`），源码 checkout 里没有。
 * 构建允许缺（CI 的 verify 不 checkout Horon），发布链路（pack / probe / check-isolated）强制要求。
 */
export const RELEASE_ONLY_ASSETS = {
  memory: ['horon-src', 'skills'],
}

/** 模块 id → 模块根下的相对路径（文件或目录），按原样拷进 `lib/modules/<id>/assets/`。 */
export const MODULE_ASSETS = {
  memory: [
    'console_api.py',
    'graph.py',
    'dsh_gateway.py',
    'horon.lock.json',
    'requirements.lock.txt',
    'env.example',
    'tag_plugins',
    'horon-project',
    ...RELEASE_ONLY_ASSETS.memory,
  ],
  archify: ['skills/archify'],
  'context-domains': ['worktree-dev'],
  shell: ['skills/dsh-design', 'design-library'],
}

/**
 * 跨目录共享件资产（源文件不在 `modules/<id>/` 下，但由该模块宿主在运行时读取）。
 * 目标 rel 落在 `lib/modules/<id>/assets/<rel>`，随 `files: ["lib"]` 进 tarball。
 */
export const EXTRA_MODULE_ASSETS = [
  { moduleId: 'shell', rel: 'ui-react/contracts.json', sourceRel: 'libs/ui-react/src/contracts.json' },
  { moduleId: 'shell', rel: 'ui-react/CONTRACTS.md', sourceRel: 'libs/ui-react/CONTRACTS.md' },
]

/** 展开跨目录共享件资产为 `{ moduleId, rel, source, target }`；源缺失时抛错。 */
export function listExtraAssetFiles(root, extra = EXTRA_MODULE_ASSETS) {
  return extra.map((entry) => {
    const source = path.join(root, ...entry.sourceRel.split('/'))
    if (!fs.existsSync(source)) {
      throw new Error(`extra module assets: ${entry.sourceRel} 不存在（目标模块 ${entry.moduleId}/${entry.rel}）`)
    }
    return {
      moduleId: entry.moduleId,
      rel: entry.rel,
      source,
      target: path.join(builtAssetsDir(root, entry.moduleId), ...entry.rel.split('/')),
    }
  })
}

/** 资产在构建产物里的挂载目录名（`<pkg>/lib/modules/<id>/assets/...`）。 */
export const ASSETS_DIRNAME = 'assets'

/**
 * 发布包（tarball）里必须有的 Horon 运行时关键文件（相对 `lib/modules/memory/assets/`）。
 * `release:pack` / `release:probe` / `check-tarball-install` 都按这份表逐条断言：
 * 少了任何一条就等于「装完不能跑 Horon」。
 */
export const HORON_REQUIRED_ASSETS = [
  'dsh_gateway.py',
  'horon-src/frontend/cli.py',
  'horon-src/run_gateway.py',
  'horon-src/backend/llm.py',
  'horon-src/requirements.lock.txt',
  'horon-src/.agents/skills/horon-cli/SKILL.md',
  'skills/horon-cli/SKILL.md',
]

/** 构建产物里的模块根：`<root>/packages/dsh-harness/lib/modules/<id>`。 */
export function builtModuleDir(root, id) {
  return path.join(root, 'packages', 'dsh-harness', 'lib', 'modules', id)
}

/** 构建产物里的模块资产根：`<root>/packages/dsh-harness/lib/modules/<id>/assets`。 */
export function builtAssetsDir(root, id) {
  return path.join(builtModuleDir(root, id), ASSETS_DIRNAME)
}

/** 源码树里的模块资产源：`<root>/modules/<id>/<rel>`。 */
export function sourceAssetPath(root, id, rel) {
  return path.join(root, 'modules', id, ...rel.split('/'))
}

/** 这个相对路径是不是发布生成物（`RELEASE_ONLY_ASSETS` 里列的文件/目录及其子文件）。 */
export function isReleaseOnlyAsset(id, rel) {
  return (RELEASE_ONLY_ASSETS[id] ?? []).some((entry) => rel === entry || rel.startsWith(`${entry}/`))
}

/**
 * 展开清单成具体文件：目录递归展开（保持相对路径，POSIX 分隔），文件原样。
 * 目录内的 .gitignore 是开发元数据，不是运行时资产；npm pack 不会保留同名文件。
 * @param options.requireReleaseOnly `false`（默认）= 源码 checkout 里缺发布生成物就跳过（构建/测试用）；
 *   `true` = 发布生成物缺了就抛（`release:pack` / `release:probe` / `check-isolated` 用）。
 *   其余条目缺失两种情况都抛。
 * @returns {Array<{ moduleId: string, rel: string, source: string, target: string }>}
 */
export function listAssetFiles(root, manifest = MODULE_ASSETS, { requireReleaseOnly = false } = {}) {
  const out = []
  for (const [id, entries] of Object.entries(manifest)) {
    for (const entry of entries) {
      const source = sourceAssetPath(root, id, entry)
      if (!fs.existsSync(source)) {
        if (!requireReleaseOnly && isReleaseOnlyAsset(id, entry)) continue
        throw new Error(
          `module assets: modules/${id}/${entry} 不存在（清单见 tools/harness-manifest/assets.mjs）`,
        )
      }
      if (fs.statSync(source).isDirectory()) {
        const walk = (dir, relBase) => {
          const names = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
          for (const name of names) {
            if (name.isFile() && name.name === '.gitignore') continue
            const abs = path.join(dir, name.name)
            const rel = `${relBase}/${name.name}`
            if (name.isDirectory()) walk(abs, rel)
            else out.push({ moduleId: id, rel, source: abs, target: path.join(builtAssetsDir(root, id), ...rel.split('/')) })
          }
        }
        walk(source, entry)
      } else {
        out.push({
          moduleId: id,
          rel: entry,
          source,
          target: path.join(builtAssetsDir(root, id), ...entry.split('/')),
        })
      }
    }
  }
  // 只在默认全量清单时并入跨目录共享件资产；单模块/自定义子清单调用保持严格只含传入项。
  if (manifest === MODULE_ASSETS) out.push(...listExtraAssetFiles(root))
  return out
}

/**
 * 校验资产清单与模块清单一致（列了不存在的模块 / 模块漏了必须的资产都报错）。
 * @param modules `loadManifestsStrict(root)` 的结果
 * @returns {string[]} 问题列表（空 = 一致）
 */
export function validateAssetManifest(root, modules, { requireReleaseOnly = false } = {}) {
  const problems = []
  const known = new Set(modules.map((module) => module.id))
  for (const id of Object.keys(MODULE_ASSETS)) {
    if (!known.has(id)) problems.push(`资产清单列了不存在的模块 ${id}`)
    if (!fs.existsSync(path.join(root, 'modules', id))) problems.push(`模块目录 modules/${id} 不存在`)
  }
  for (const id of known) {
    const entries = MODULE_ASSETS[id] ?? []
    if (entries.length === 0) continue
    try {
      listAssetFiles(root, { [id]: entries }, { requireReleaseOnly })
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error))
    }
  }
  for (const moduleId of new Set(EXTRA_MODULE_ASSETS.map((entry) => entry.moduleId))) {
    if (!known.has(moduleId)) {
      // 若该模块不在 MODULE_ASSETS 主表里，上面循环没报过模块缺失，这里补报一次（不重复报 shell）。
      if (!Object.hasOwn(MODULE_ASSETS, moduleId)) problems.push(`资产清单列了不存在的模块 ${moduleId}`)
      continue
    }
    try {
      listExtraAssetFiles(root, EXTRA_MODULE_ASSETS.filter((entry) => entry.moduleId === moduleId))
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error))
    }
  }
  return problems
}

/** 把资产拷进 `packages/dsh-harness/lib/modules/<id>/assets/`（目标目录先清掉旧的）。 */
export function copyModuleAssets(root, manifest = MODULE_ASSETS, { requireReleaseOnly = false } = {}) {
  for (const id of Object.keys(manifest)) {
    fs.rmSync(builtAssetsDir(root, id), { recursive: true, force: true })
  }
  const files = listAssetFiles(root, manifest, { requireReleaseOnly })
  for (const file of files) {
    fs.mkdirSync(path.dirname(file.target), { recursive: true })
    fs.copyFileSync(file.source, file.target)
  }
  return files
}

/** 构建产物里的资产是否齐全（缺哪个列哪个）。 */
export function missingBuiltAssets(root, manifest = MODULE_ASSETS, { requireReleaseOnly = false } = {}) {
  const missing = []
  let files = []
  try {
    files = listAssetFiles(root, manifest, { requireReleaseOnly })
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)]
  }
  for (const file of files) {
    if (!fs.existsSync(file.target)) missing.push(path.relative(root, file.target).split(path.sep).join('/'))
  }
  return missing
}
