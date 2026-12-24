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
 *     `web/`（控制台静态页面）。
 *     `horon-src/` 是发布 TODO（本轮不打进包，见 docs/plan/worklog/r1/BLOCKED.md）。
 *   - `archify`：`skills/archify/`（archify skill 与渲染器，7 个 preset 共用）。
 *   - `shell`：`skills/dsh-design/`（`dsh-design` skill）。
 *   - **不收 `locale/{en,zh}.json`**：它们是旧包形态的包级元数据，DSH 按包的 `exports` 读，安装形态下
 *     模块 locale 不可达（`ERR_PACKAGE_PATH_NOT_EXPORTED`）；运行时文案是构建内联的字典
 *     （见 `modules/<id>/src/client/messages-*.ts`）。把它们打进包只会增加死资产。
 *   - `context-domains` / `credentials` / `distribution`：没有磁盘资产（页面在 `dist/` 的按需块，
 *     宿主只读 `$DSH_HOME`/DSH 安装目录），清单里不列。
 */
import fs from 'node:fs'
import path from 'node:path'

/** 模块 id → 模块根下的相对路径（文件或目录），按原样拷进 `lib/modules/<id>/assets/`。 */
export const MODULE_ASSETS = {
  memory: [
    'console_api.py',
    'graph.py',
    'horon.lock.json',
    'requirements.lock.txt',
    'env.example',
    'tag_plugins',
    'horon-project',
    'web',
  ],
  archify: ['skills/archify'],
  shell: ['skills/dsh-design'],
}

/** 资产在构建产物里的挂载目录名（`<pkg>/lib/modules/<id>/assets/...`）。 */
export const ASSETS_DIRNAME = 'assets'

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

/**
 * 展开清单成具体文件：目录递归展开（保持相对路径，POSIX 分隔），文件原样。
 * @returns {Array<{ moduleId: string, rel: string, source: string, target: string }>}
 */
export function listAssetFiles(root, manifest = MODULE_ASSETS) {
  const out = []
  for (const [id, entries] of Object.entries(manifest)) {
    for (const entry of entries) {
      const source = sourceAssetPath(root, id, entry)
      if (!fs.existsSync(source)) {
        throw new Error(
          `module assets: modules/${id}/${entry} 不存在（清单见 tools/harness-manifest/assets.mjs）`,
        )
      }
      if (fs.statSync(source).isDirectory()) {
        const walk = (dir, relBase) => {
          const names = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
          for (const name of names) {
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
  return out
}

/**
 * 校验资产清单与模块清单一致（列了不存在的模块 / 模块漏了必须的资产都报错）。
 * @param modules `loadManifestsStrict(root)` 的结果
 * @returns {string[]} 问题列表（空 = 一致）
 */
export function validateAssetManifest(root, modules) {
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
      listAssetFiles(root, { [id]: entries })
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error))
    }
  }
  return problems
}

/** 把资产拷进 `packages/dsh-harness/lib/modules/<id>/assets/`（目标目录先清掉旧的）。 */
export function copyModuleAssets(root, manifest = MODULE_ASSETS) {
  for (const id of Object.keys(manifest)) {
    fs.rmSync(builtAssetsDir(root, id), { recursive: true, force: true })
  }
  const files = listAssetFiles(root, manifest)
  for (const file of files) {
    fs.mkdirSync(path.dirname(file.target), { recursive: true })
    fs.copyFileSync(file.source, file.target)
  }
  return files
}

/** 构建产物里的资产是否齐全（缺哪个列哪个）。 */
export function missingBuiltAssets(root, manifest = MODULE_ASSETS) {
  const missing = []
  let files = []
  try {
    files = listAssetFiles(root, manifest)
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)]
  }
  for (const file of files) {
    if (!fs.existsSync(file.target)) missing.push(path.relative(root, file.target).split(path.sep).join('/'))
  }
  return missing
}
