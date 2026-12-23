// dsh-harness 模块清单：读取、校验与生成。
//
// 单一真源是 modules/<id>/module.json。生成器从这里产出三份可提交的产物：
//   1. packages/dsh-harness/cordis.patch.yml      —— 根行 + 各模块宿主行
//   2. packages/dsh-harness/package.json          —— 其中 exports / files 两表
//   3. packages/dsh-harness/src/generated/modules.ts —— 宿主与浏览器共用的模块元数据
//
// `--check` 逐字节比对现有文件；清单改了没重生成就会失败并指出是哪个文件。
import fs from 'node:fs'
import path from 'node:path'

export const HARNESS_DIR = 'packages/dsh-harness'
export const PACKAGE_NAME = 'dsh-harness'
export const MODULES_DIR = 'modules'
export const REGISTRY_PATH = '/api/harness/registry'
export const DEFAULT_HOST_ENTRY = 'src/host/index.ts'
export const DEFAULT_CLIENT_SLOT = 'cockpit.page'
export const DEFAULT_CLIENT_INJECT = ['slots']
export const PATCH_FILE = 'cordis.patch.yml'
export const GENERATED_MODULES_FILE = 'src/generated/modules.ts'
export const CLIENT_ENTRY_FILES = ['client.js', 'client.*.js']

const ID_RE = /^[a-z][a-z0-9-]*$/
const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const SLOT_RE = /^[a-z][a-z0-9.-]*$/

/** 收集的一份错误列表，CLI 会逐条打印后退出 1。 */
export class ManifestError extends Error {
  constructor(issues) {
    super(`模块清单有 ${issues.length} 处问题`)
    this.name = 'ManifestError'
    this.issues = issues
  }
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isNonEmptyString = (value) => typeof value === 'string' && value.trim() !== ''

/** 只接受模块内的相对路径（正斜杠）；越界或绝对路径都报错。 */
function checkRelativePath(value, where, issues) {
  if (!isNonEmptyString(value)) {
    issues.push(`${where}: 必须是非空字符串`)
    return false
  }
  if (value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:/.test(value)) {
    issues.push(`${where}: 不能是绝对路径（${value}）`)
    return false
  }
  const segments = value.split(/[\\/]/)
  if (segments.includes('..') || segments.includes('.')) {
    issues.push(`${where}: 不能包含 . 或 .. 片段（${value}）`)
    return false
  }
  if (value.includes('\\')) {
    issues.push(`${where}: 统一用正斜杠（${value}）`)
    return false
  }
  return true
}

/** 列出 modules/<id>/module.json（按目录名排序）。 */
export function listModuleManifests(root) {
  const modulesRoot = path.join(root, MODULES_DIR)
  if (!fs.existsSync(modulesRoot)) return []
  return fs
    .readdirSync(modulesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => fs.existsSync(path.join(modulesRoot, name, 'module.json')))
    .sort()
    .map((dir) => ({ dir, file: path.join(modulesRoot, dir, 'module.json') }))
}

/**
 * 读取并校验所有模块清单。
 * @returns {{ modules: Array<object>, issues: string[] }}
 */
export function loadManifests(root) {
  const issues = []
  const modules = []
  const seenModuleIds = new Set()
  const seenSubpaths = new Map()
  const seenRowIds = new Map()
  const seenPageKeys = new Map()
  const seenComponentNames = new Map()
  const seenDisableIds = new Map()

  for (const { dir, file } of listModuleManifests(root)) {
    const relFile = path.relative(root, file).split(path.sep).join('/')
    let raw
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch (error) {
      issues.push(`${relFile}: 不是合法 JSON（${error instanceof Error ? error.message : String(error)}）`)
      continue
    }
    if (!isPlainObject(raw)) {
      issues.push(`${relFile}: 顶层必须是对象`)
      continue
    }

    const moduleDir = path.join(root, MODULES_DIR, dir)
    const where = relFile
    if (!isNonEmptyString(raw.id) || !ID_RE.test(raw.id)) {
      issues.push(`${where}: id 必须是 kebab-case（实际 ${JSON.stringify(raw.id)}）`)
      continue
    }
    if (raw.id !== dir) {
      issues.push(`${where}: id "${raw.id}" 必须与目录名 "${dir}" 一致`)
    }
    if (seenModuleIds.has(raw.id)) {
      issues.push(`${where}: id "${raw.id}" 重复`)
    }
    seenModuleIds.add(raw.id)

    for (const key of Object.keys(raw)) {
      if (!['$schema', 'id', 'name', 'description', 'hostRows', 'pages', 'client', 'disableRows'].includes(key)) {
        issues.push(`${where}: 未知识别字段 "${key}"（清单只认 $schema/id/name/description/hostRows/pages/client/disableRows）`)
      }
    }

    if (!isNonEmptyString(raw.name)) issues.push(`${where}: name 必须是非空字符串`)
    if (raw.description !== undefined && typeof raw.description !== 'string') {
      issues.push(`${where}: description 必须是字符串`)
    }

    // ── client（浏览器贡献） ────────────────────────────────────────────────
    const clientRaw = raw.client ?? {}
    let client = { slot: DEFAULT_CLIENT_SLOT, inject: [...DEFAULT_CLIENT_INJECT] }
    if (!isPlainObject(clientRaw)) {
      issues.push(`${where}: client 必须是对象`)
    } else {
      if (clientRaw.slot !== undefined) {
        if (typeof clientRaw.slot !== 'string' || !SLOT_RE.test(clientRaw.slot)) {
          issues.push(`${where}: client.slot 不合法（${JSON.stringify(clientRaw.slot)}）`)
        } else {
          client.slot = clientRaw.slot
        }
      }
      if (clientRaw.inject !== undefined) {
        if (!Array.isArray(clientRaw.inject) || clientRaw.inject.some((item) => !isNonEmptyString(item))) {
          issues.push(`${where}: client.inject 必须是字符串数组`)
        } else {
          client.inject = [...clientRaw.inject]
        }
      }
      for (const key of Object.keys(clientRaw)) {
        if (key !== 'slot' && key !== 'inject') issues.push(`${where}: client 有未知字段 "${key}"`)
      }
    }

    // ── hostRows（宿主行） ─────────────────────────────────────────────────
    if (!Array.isArray(raw.hostRows) || raw.hostRows.length === 0) {
      issues.push(`${where}: hostRows 必须是非空数组`)
    }
    const hostRows = []
    for (const [index, rowRaw] of (Array.isArray(raw.hostRows) ? raw.hostRows : []).entries()) {
      const rowWhere = `${where}.hostRows[${index}]`
      if (!isPlainObject(rowRaw)) {
        issues.push(`${rowWhere}: 必须是对象`)
        continue
      }
      for (const key of Object.keys(rowRaw)) {
        if (!['subpath', 'id', 'entry', 'config'].includes(key)) {
          issues.push(`${rowWhere}: 有未知字段 "${key}"`)
        }
      }
      if (typeof rowRaw.subpath !== 'string' || !ID_RE.test(rowRaw.subpath)) {
        issues.push(`${rowWhere}: subpath 必须是 kebab-case（实际 ${JSON.stringify(rowRaw.subpath)}）`)
        continue
      }
      if (seenSubpaths.has(rowRaw.subpath)) {
        issues.push(`${rowWhere}: subpath "${rowRaw.subpath}" 已在 ${seenSubpaths.get(rowRaw.subpath)} 使用`)
      }
      seenSubpaths.set(rowRaw.subpath, rowWhere)
      if (typeof rowRaw.id !== 'string' || !ID_RE.test(rowRaw.id)) {
        issues.push(`${rowWhere}: id 必须是 kebab-case（实际 ${JSON.stringify(rowRaw.id)}）`)
      } else {
        if (rowRaw.id === PACKAGE_NAME) issues.push(`${rowWhere}: id 不能占用根行 id "${PACKAGE_NAME}"`)
        if (seenRowIds.has(rowRaw.id)) {
          issues.push(`${rowWhere}: 行 id "${rowRaw.id}" 已在 ${seenRowIds.get(rowRaw.id)} 使用`)
        }
        seenRowIds.set(rowRaw.id, rowWhere)
      }
      const entry = rowRaw.entry ?? DEFAULT_HOST_ENTRY
      if (checkRelativePath(entry, `${rowWhere}.entry`, issues)) {
        const abs = path.join(moduleDir, entry)
        if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
          issues.push(`${rowWhere}.entry: 文件不存在（${entry}）`)
        }
      }
      const config = rowRaw.config ?? {}
      if (!isPlainObject(config)) issues.push(`${rowWhere}.config: 必须是对象`)

      hostRows.push({
        subpath: rowRaw.subpath,
        id: typeof rowRaw.id === 'string' ? rowRaw.id : '',
        entry,
        config: isPlainObject(config) ? config : {},
      })
    }

    // ── disableRows（停用内置/其它行；写进 cordis.patch.yml 的顶层条目） ──
    // 为什么要这个能力：模块行和 DSH 内置行可能抢同一个服务名（凭证门面 vs 内置
    // `@deepseek-ai/dsh-credentials-local` 都 provide `credentials`）。DSH 的 patch 按 id 覆盖
    // 整行，`disabled: true` 就能把内置行停掉；把它做成清单字段，模块就不用硬编码补丁。
    const disableRows = []
    if (raw.disableRows !== undefined) {
      if (!Array.isArray(raw.disableRows)) {
        issues.push(`${where}: disableRows 必须是数组（每项 {id, name}）`)
      }
      for (const [index, entryRaw] of (Array.isArray(raw.disableRows) ? raw.disableRows : []).entries()) {
        const rowWhere = `${where}.disableRows[${index}]`
        if (!isPlainObject(entryRaw)) {
          issues.push(`${rowWhere}: 必须是对象 {id, name}`)
          continue
        }
        for (const key of Object.keys(entryRaw)) {
          if (!['id', 'name'].includes(key)) issues.push(`${rowWhere}: 有未知字段 "${key}"`)
        }
        if (typeof entryRaw.id !== 'string' || !ID_RE.test(entryRaw.id)) {
          issues.push(`${rowWhere}: id 必须是 kebab-case（实际 ${JSON.stringify(entryRaw.id)}）`)
          continue
        }
        if (entryRaw.id === PACKAGE_NAME) {
          issues.push(`${rowWhere}: 不能停用根行 "${PACKAGE_NAME}"`)
        }
        if (entryRaw.name !== undefined && !isNonEmptyString(entryRaw.name)) {
          issues.push(`${rowWhere}: name 必须是非空字符串（可省略，省略时只按 id 覆盖）`)
        }
        if (seenDisableIds.has(entryRaw.id)) {
          issues.push(`${rowWhere}: 行 id "${entryRaw.id}" 已被 ${seenDisableIds.get(entryRaw.id)} 停用`)
        }
        seenDisableIds.set(entryRaw.id, rowWhere)
        disableRows.push({ id: entryRaw.id, name: typeof entryRaw.name === 'string' ? entryRaw.name : null })
      }
    }

    // ── pages（页面） ──────────────────────────────────────────────────────
    if (!Array.isArray(raw.pages)) {
      issues.push(`${where}: pages 必须是数组（可以为空）`)
    }
    const pages = []
    for (const [index, pageRaw] of (Array.isArray(raw.pages) ? raw.pages : []).entries()) {
      const pageWhere = `${where}.pages[${index}]`
      if (!isPlainObject(pageRaw)) {
        issues.push(`${pageWhere}: 必须是对象`)
        continue
      }
      for (const key of Object.keys(pageRaw)) {
        if (!['key', 'label', 'order', 'component', 'export'].includes(key)) {
          issues.push(`${pageWhere}: 有未知字段 "${key}"`)
        }
      }
      if (typeof pageRaw.key !== 'string' || !ID_RE.test(pageRaw.key)) {
        issues.push(`${pageWhere}: key 必须是 kebab-case（实际 ${JSON.stringify(pageRaw.key)}）`)
        continue
      }
      if (seenPageKeys.has(pageRaw.key)) {
        issues.push(`${pageWhere}: 页面 key "${pageRaw.key}" 已在 ${seenPageKeys.get(pageRaw.key)} 使用`)
      }
      seenPageKeys.set(pageRaw.key, pageWhere)
      if (!isNonEmptyString(pageRaw.label)) issues.push(`${pageWhere}: label 必须是非空字符串`)
      let order = 0
      if (pageRaw.order !== undefined) {
        if (typeof pageRaw.order !== 'number' || !Number.isFinite(pageRaw.order)) {
          issues.push(`${pageWhere}: order 必须是有限数字`)
        } else {
          order = pageRaw.order
        }
      }
      const component = pageRaw.component
      if (checkRelativePath(component, `${pageWhere}.component`, issues)) {
        const abs = path.join(moduleDir, component)
        if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
          issues.push(`${pageWhere}.component: 文件不存在（${component}）`)
        }
        const base = path.basename(component).replace(/\.[^.]+$/, '')
        if (seenComponentNames.has(base)) {
          issues.push(
            `${pageWhere}.component: 文件名 "${base}" 与 ${seenComponentNames.get(base)} 重名；` +
              '浏览器块按组件文件名命名（client.<名字>.js），全仓必须唯一',
          )
        }
        seenComponentNames.set(base, pageWhere)
      }
      const exportName = pageRaw.export ?? 'default'
      if (typeof exportName !== 'string' || !IDENT_RE.test(exportName)) {
        issues.push(`${pageWhere}: export 必须是合法标识符（实际 ${JSON.stringify(pageRaw.export)}）`)
      }
      pages.push({
        key: pageRaw.key,
        label: typeof pageRaw.label === 'string' ? pageRaw.label : '',
        order,
        component: typeof component === 'string' ? component : '',
        export: typeof exportName === 'string' ? exportName : 'default',
      })
    }

    modules.push({
      id: raw.id,
      name: typeof raw.name === 'string' ? raw.name : '',
      description: typeof raw.description === 'string' ? raw.description : '',
      dir,
      dirRel: `${MODULES_DIR}/${dir}`,
      hostRows,
      pages,
      client,
      disableRows,
    })
  }

  // 停用不了自己/别的模块声明的行：那会把自己的宿主行关掉（配置错误，不是能力）。
  for (const module of modules) {
    for (const row of module.disableRows) {
      const owner = seenRowIds.get(row.id)
      if (owner !== undefined) {
        issues.push(`modules/${module.id}/module.json: disableRows 里的 "${row.id}" 是 ${owner} 声明的宿主行（不能停用模块行）`)
      }
    }
  }

  return { modules, issues }
}

/** 校验失败时抛出 ManifestError；否则返回清单。 */
export function loadManifestsStrict(root) {
  const { modules, issues } = loadManifests(root)
  if (issues.length > 0) throw new ManifestError(issues)
  return modules
}

/** 把对象序列化成与仓库一致的 2 空格 JSON。 */
export function stringifyJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`
}

/** 由清单推导 package.json 的 exports 表。 */
export function buildExports(modules) {
  const exports = { '.': './lib/index.js', './client': `./dist/client.js` }
  for (const module of modules) {
    for (const row of module.hostRows) {
      exports[`./${row.subpath}`] = `./lib/modules/${module.id}/${row.subpath}.js`
    }
  }
  exports['./package.json'] = './package.json'
  return exports
}

/** 由清单推导 package.json 的 files 表。 */
export function buildFiles() {
  return [
    'lib',
    'dist',
    PATCH_FILE,
    'README.md',
  ]
}

/**
 * YAML 标量：安全字符原样输出，其余加单引号。
 * 为什么必须：被停用行的 `name` 是 npm 包名（`@deepseek-ai/dsh-credentials-local`），`@` 开头的
 * 裸标量在 YAML 1.2 里是保留指示符 —— 不引号会解析失败（旧 bundle 补丁也是带引号的写法）。
 */
export function yamlScalar(value) {
  return /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(value) ? value : `'${String(value).replaceAll("'", "''")}'`
}

/** 生成 cordis.patch.yml 的内容。 */
export function renderPatch(modules) {
  const lines = [
    '# 本文件由 tools/harness-manifest/generate.mjs 生成，不要手改。',
    '# 改 modules/<id>/module.json 后运行 `pnpm -s nx run dsh-harness:manifest:write`。',
    '# 根行（dsh-harness）带唯一的浏览器模块；模块行只有宿主入口（宿主、页面都挂在根行的浏览器模块里）。',
  ]
  // 模块清单 disableRows 声明的「停用行」：DSH patch 按 id 覆盖整行（disabled: true），放在 insert 之前。
  const disabled = []
  for (const module of modules) {
    for (const row of module.disableRows ?? []) disabled.push(row)
  }
  if (disabled.length > 0) {
    lines.push('# 停用内置/其它行（模块清单 disableRows）：同名的内置行会和模块行抢服务名，先关掉。')
    for (const row of disabled) {
      lines.push(`- id: ${row.id}`)
      if (row.name !== null && row.name !== undefined) lines.push(`  name: ${yamlScalar(row.name)}`)
      lines.push('  disabled: true')
      lines.push('')
    }
  }
  lines.push('- insert:')
  lines.push(`    - id: ${PACKAGE_NAME}`)
  lines.push(`      name: ${PACKAGE_NAME}`)
  for (const module of modules) {
    for (const row of module.hostRows) {
      lines.push(`    - id: ${row.id}`)
      lines.push(`      name: ${PACKAGE_NAME}/${row.subpath}`)
      lines.push(`      config: ${JSON.stringify(row.config)}`)
    }
  }
  lines.push('')
  return lines.join('\n')
}

/**
 * 清单声明了 `disableRows` 时，`cordis.patch.yml` 里**必须**含每条停用行：
 * 在 `- insert:` 之前有 `- id: <id>`，且它那块里紧跟 `disabled: true`。
 * 返回缺失的 row id 列表（空数组 = 齐全）。
 *
 * 为什么要这条：DSH 只认 patch 里的 `disabled: true`；如果生成器/手工改补丁把这段丢了，
 * 内置行会和模块行抢同一个服务名（启动日志 `has been registered` + `did not activate`），
 * 而「只比对生成物内容」的 `--check` 在「清单声明也被一起删掉」时看不出来 —— 所以：
 *   1. 生成器自己用本函数做自检（`buildOutputs` 里，渲染结果缺了就直接报错）；
 *   2. `--check` 比对存量补丁时用本函数给出明确原因（而不是含糊的「内容不一致」）；
 *   3. 模块自己的测试断言「清单声明的 disableRows 与补丁里的停用行」（删声明或删条目都会红）。
 */
export function missingDisableRows(content, modules) {
  const missing = []
  for (const module of modules) {
    for (const row of module.disableRows ?? []) {
      const insertAt = content.indexOf('\n- insert:')
      const head = insertAt === -1 ? content : content.slice(0, insertAt)
      const idLine = `\n- id: ${row.id}`
      const idx = head.indexOf(idLine)
      if (idx === -1 && !head.startsWith(`- id: ${row.id}`)) {
        missing.push(row.id)
        continue
      }
      // 取这条停用项的块（`- id:` 起最多 4 行），必须有 `disabled: true`。
      const start = idx === -1 ? 0 : idx + 1
      const block = head.slice(start).split('\n').slice(0, 4)
      if (!block.some((line) => line.trim() === 'disabled: true')) missing.push(row.id)
    }
  }
  return missing
}

/** 生成 src/generated/modules.ts 的内容（宿主与浏览器共用的元数据）。 */
export function renderGeneratedModules(modules) {
  const hostRows = []
  for (const module of modules) {
    for (const row of module.hostRows) {
      hostRows.push({
        moduleId: module.id,
        rowId: row.id,
        subpath: row.subpath,
        rowName: `${PACKAGE_NAME}/${row.subpath}`,
        entry: row.entry,
        config: row.config,
      })
    }
  }
  const moduleData = modules.map((module) => ({
    id: module.id,
    name: module.name,
    description: module.description,
    dir: module.dirRel,
    rows: module.hostRows.map((row) => row.id),
    rowNames: module.hostRows.map((row) => `${PACKAGE_NAME}/${row.subpath}`),
    pages: module.pages.map((page) => ({
      slot: module.client.slot,
      key: page.key,
      label: page.label,
      order: page.order,
      component: page.component,
      export: page.export,
    })),
  }))
  const inject = [...new Set(modules.flatMap((module) => module.client.inject))]

  return [
    '// 本文件由 tools/harness-manifest/generate.mjs 生成，不要手改。',
    '// 单一真源：modules/<id>/module.json。改完运行 `pnpm -s nx run dsh-harness:manifest:write`。',
    '',
    `export const PACKAGE_NAME = ${JSON.stringify(PACKAGE_NAME)}`,
    `export const REGISTRY_PATH = ${JSON.stringify(REGISTRY_PATH)}`,
    `export const ROOT_ROW = ${JSON.stringify({ id: PACKAGE_NAME, name: PACKAGE_NAME })} as const`,
    '',
    'export interface HarnessHostRow {',
    '  readonly moduleId: string',
    '  readonly rowId: string',
    '  readonly subpath: string',
    '  readonly rowName: string',
    '  readonly entry: string',
    '  readonly config: Readonly<Record<string, unknown>>',
    '}',
    '',
    'export const HOST_ROWS: readonly HarnessHostRow[] = [',
    ...hostRows.map((row) => `  ${JSON.stringify(row)},`),
    ']',
    '',
    'export interface HarnessPage {',
    '  readonly slot: string',
    '  readonly key: string',
    '  readonly label: string',
    '  readonly order: number',
    '  readonly component: string',
    '  readonly export: string',
    '}',
    '',
    'export interface HarnessModule {',
    '  readonly id: string',
    '  readonly name: string',
    '  readonly description: string',
    '  readonly dir: string',
    '  readonly rows: readonly string[]',
    '  readonly rowNames: readonly string[]',
    '  readonly pages: readonly HarnessPage[]',
    '}',
    '',
    'export const MODULES: readonly HarnessModule[] = [',
    ...moduleData.map((module) => `  ${JSON.stringify(module)},`),
    ']',
    '',
    `export const CLIENT_INJECT: readonly string[] = ${JSON.stringify(inject)}`,
    '',
  ].join('\n')
}

/**
 * 计算三份生成物。root 指向仓库根；module 清单从 root/modules 读。
 * @returns {{ files: Array<{ path: string, content: string, kind: string }>, modules: object[] }}
 */
export function buildOutputs(root) {
  const modules = loadManifestsStrict(root)
  const pkgPath = path.join(root, HARNESS_DIR, 'package.json')
  const pkgRaw = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
  const pkgNext = { ...pkgRaw, exports: buildExports(modules), files: buildFiles() }
  // 字段顺序稳定：把 exports / files 放到 dsh 之前（若原来没有则追加到末尾）。
  const ordered = {}
  for (const key of Object.keys(pkgRaw)) {
    if (key === 'exports' || key === 'files') continue
    if (key === 'dsh' || key === 'engines') {
      if (!('exports' in ordered)) ordered.exports = pkgNext.exports
      if (!('files' in ordered)) ordered.files = pkgNext.files
    }
    ordered[key] = pkgRaw[key]
  }
  if (!('exports' in ordered)) ordered.exports = pkgNext.exports
  if (!('files' in ordered)) ordered.files = pkgNext.files

  const patchContent = renderPatch(modules)
  const missingPatch = missingDisableRows(patchContent, modules)
  if (missingPatch.length > 0) {
    throw new ManifestError([
      `生成器没有把 disableRows 写进 cordis.patch.yml（缺：${missingPatch.join(', ')}）；` +
        '要求 `- id: <row>` + `disabled: true` 且在 `- insert:` 之前',
    ])
  }

  return {
    modules,
    files: [
      {
        kind: 'cordis.patch.yml',
        path: path.join(root, HARNESS_DIR, PATCH_FILE),
        content: patchContent,
      },
      {
        kind: 'package.json (exports/files)',
        path: pkgPath,
        content: stringifyJson(ordered),
      },
      {
        kind: 'src/generated/modules.ts',
        path: path.join(root, HARNESS_DIR, GENERATED_MODULES_FILE),
        content: renderGeneratedModules(modules),
      },
    ],
  }
}

/**
 * 写入或比对生成物。
 * @returns {{ written: string[], differing: Array<{ path: string, reason: string }> }}
 */
export function syncOutputs(root, { check }) {
  const { files, modules } = buildOutputs(root)
  const written = []
  const differing = []
  for (const file of files) {
    const rel = path.relative(root, file.path).split(path.sep).join('/')
    const current = fs.existsSync(file.path) ? fs.readFileSync(file.path, 'utf8') : null
    if (current === file.content) continue
    if (check) {
      let reason = current === null ? '缺失' : '内容与模块清单不一致（未重新生成）'
      if (file.kind === 'cordis.patch.yml' && current !== null) {
        const missing = missingDisableRows(current, modules)
        if (missing.length > 0) {
          reason = `缺少 disableRows 声明的停用行（${missing.join(', ')}）：需要在 \`- insert:\` 之前有 \`- id: <row>\` 且带 \`disabled: true\``
        }
      }
      differing.push({ path: rel, reason })
      continue
    }
    fs.mkdirSync(path.dirname(file.path), { recursive: true })
    fs.writeFileSync(file.path, file.content, 'utf8')
    written.push(rel)
  }
  return { written, differing }
}
