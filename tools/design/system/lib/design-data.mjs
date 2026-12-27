/**
 * 设计系统测试台的数据读取（只读，不写产品文件）。
 *
 * 两个单一真源：
 *   - 页面清单：`modules/<id>/module.json` 的 `pages[]`（驾驶舱标签栏的唯一真源）；
 *   - 设计取值：`libs/ui/design/{active.json,designs/*.json,dsh-map.json,ui-spec.json}`。
 *
 * 期望值直接由这两处算出来，不在测试里抄一份颜色表：设计数据改了，用例的期望跟着变。
 * 宿主 token 的算法与 `libs/ui/scripts/build.mjs` 的 `hostValue` 同口径（角色 → 色板、
 * literal、mix），但这里只用于「断言期望值」，不参与构建。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')

/** 读所有 `modules/<id>/module.json`（按目录名排序，结果稳定）。 */
export function loadModuleManifests() {
  const modulesDir = path.join(REPO_ROOT, 'modules')
  const dirs = fs
    .readdirSync(modulesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  const manifests = []
  for (const dir of dirs) {
    const file = path.join(modulesDir, dir, 'module.json')
    if (!fs.existsSync(file)) continue
    const json = JSON.parse(fs.readFileSync(file, 'utf8'))
    manifests.push({ dir, manifestPath: `modules/${dir}/module.json`, ...json })
  }
  return manifests
}

/** 页面清单：每个 `pages[]` 一项，按驾驶舱的排序口径（order 升序、同 order 按 key）。 */
export function loadPages() {
  const pages = []
  for (const manifest of loadModuleManifests()) {
    const moduleId = typeof manifest.id === 'string' ? manifest.id : manifest.dir
    for (const page of Array.isArray(manifest.pages) ? manifest.pages : []) {
      pages.push({
        moduleId,
        moduleName: manifest.name ?? moduleId,
        key: page.key,
        label: page.label,
        order: typeof page.order === 'number' && Number.isFinite(page.order) ? page.order : 0,
        component: page.component,
        exportName: page.export,
        slot: typeof manifest.client?.slot === 'string' ? manifest.client.slot : 'cockpit.page',
        marker: `${moduleId}:${page.key}`,
        manifestPath: manifest.manifestPath,
      })
    }
  }
  pages.sort((a, b) => a.order - b.order || a.key.localeCompare(b.key))
  return pages
}

/** 按页面 key 取清单项（测试台切页用）。 */
export function pageByKey(key) {
  const page = loadPages().find((candidate) => candidate.key === key)
  if (page === undefined) {
    throw new Error(`module.json 页面清单里没有 key=${key}（现有：${loadPages().map((p) => p.key).join(', ')}）`)
  }
  return page
}

/** 读 `libs/ui/design` 下的规范、三套设计与宿主映射（只读）。 */
export function loadDesignSource() {
  const uiRoot = path.join(REPO_ROOT, 'libs/ui')
  const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(uiRoot, rel), 'utf8'))
  const spec = readJson('design/ui-spec.json')
  const dshMap = readJson('design/dsh-map.json')
  const active = readJson('design/active.json').id
  const designs = {}
  for (const file of fs.readdirSync(path.join(uiRoot, 'design/designs')).filter((name) => name.endsWith('.json')).sort()) {
    const design = JSON.parse(fs.readFileSync(path.join(uiRoot, 'design/designs', file), 'utf8'))
    designs[design.id] = design
  }
  return { spec, dshMap, active, designs }
}

function pickSpec(entry, mode) {
  return entry.pick ? entry.pick[mode] : entry
}

/** 宿主 overrideTokens 的取值（与 libs/ui/scripts/build.mjs 的 hostValue 同口径）。 */
function hostValue(entry, design, mode) {
  const value = pickSpec(entry, mode)
  if (value.role) return design.palette[mode][value.role]
  if (value.literal) return value.literal[mode] ?? value.literal.light
  if (value.mix) {
    const base = value.mix.base === 'transparent' ? 'transparent' : design.palette[mode][value.mix.base]
    return `color-mix(in srgb, ${design.palette[mode][value.mix.role]} ${value.mix.pct}%, ${base})`
  }
  throw new Error(`dsh-map: unsupported spec ${JSON.stringify(entry)}`)
}

/**
 * 一套设计在某个明暗下的期望值：
 *   - roles：`--<role>` → 色值（作用域 token）
 *   - scales：`--<var>-<step>` → 长度（字号/圆角/间距/控件高度）
 *   - host：`--dsw-*` → 宿主 overrideTokens 应给出的值
 *   - palette：原始色板（证据用）
 */
export function expectedDesign(designId, mode = 'light') {
  const source = loadDesignSource()
  const design = source.designs[designId] ?? source.designs[source.active]
  if (design === undefined) throw new Error(`libs/ui/design/designs 里没有设计 ${designId}`)
  if (mode !== 'light' && mode !== 'dark') throw new Error(`mode 只能是 light / dark，收到 ${mode}`)
  if (design.palette?.[mode] === undefined) throw new Error(`设计 ${design.id} 没有 ${mode} 色板`)

  const roles = {}
  for (const role of Object.keys(source.spec.roles.color)) {
    const value = design.palette[mode][role]
    if (value !== undefined) roles[role] = value
  }
  const scales = {}
  for (const [key, scale] of Object.entries(source.spec.scales)) {
    for (const step of scale.steps) {
      const value = design.scales?.[key]?.[step]
      if (value !== undefined) scales[`--${scale.var}-${step}`] = value
    }
  }
  const host = {}
  for (const [name, entry] of Object.entries(source.dshMap.aliases)) {
    host[`--dsw-alias-${name}`] = hostValue(entry, design, mode)
  }
  for (const [name, step] of Object.entries(source.dshMap.radii)) {
    host[`--dsw-radius-${name}`] = design.scales.radius[step]
  }
  for (const [name, entry] of Object.entries(source.dshMap.focus || {})) {
    host[name] = hostValue(entry, design, mode)
  }
  return { designId: design.id, mode, roles, scales, host, palette: design.palette[mode] }
}

/**
 * 组件 recipe 的期望值（按 `designs/*.json` 的 `recipes` 与 `ui-spec.json` 的 `slots` 映射）。
 *
 * 生成器（`libs/ui/scripts/build.mjs`）对 `components[id].slots` 的每个槽位输出
 * `--<class>-<size>-<slot>: var(--<scale.var>-<recipe step>)`；这里把 recipe step 解析成
 * `design.scales[scaleKey][step]` 的实际值（如 button md：radius=pill→999px、fs=2xs→11px、
 * height=ctl.md→28px、padx=space.6→24px），供用例按组件契约断言，不再拿通用阶梯硬编码。
 *
 * 返回：
 *   { designId, component, size, className,
 *     slots: { [slot]: { step, value, token } },
 *     height, borderRadius, fontSize, paddingX }   // 有对应槽位时才有
 * `slots[slot].token` 是 kit 读取的变量名（`--ctl-md` / `--r-pill` / `--fs-2xs` / `--sp-6`），
 * 便于证据/排查；`height`/`borderRadius`/`fontSize`/`paddingX` 直接对应 computed style 属性名。
 */
export function expectedComponent(designId, componentId, size = undefined) {
  const source = loadDesignSource()
  const design = source.designs[designId] ?? source.designs[source.active]
  if (design === undefined) throw new Error(`libs/ui/design/designs 里没有设计 ${designId}`)
  const contract = source.spec.components?.[componentId]
  if (contract === undefined) throw new Error(`ui-spec.json 里没有组件 ${componentId}`)
  const sizes = Array.isArray(contract.sizes) && contract.sizes.length > 0 ? contract.sizes : [null]
  const chosen = size === undefined ? (sizes.includes('md') ? 'md' : sizes[0]) : size
  if (!sizes.includes(chosen)) {
    throw new Error(`组件 ${componentId} 没有尺寸 ${chosen}（可选：${sizes.map((s) => s ?? 'default').join(', ')}）`)
  }
  const recipe = chosen === null ? design.recipes?.[componentId] : design.recipes?.[componentId]?.[chosen]
  if (recipe === undefined || recipe === null) {
    throw new Error(`设计 ${design.id} 没有 ${componentId}${chosen === null ? '' : `/${chosen}`} 的 recipe`)
  }
  const slots = {}
  for (const [slot, scaleKey] of Object.entries(contract.slots ?? {})) {
    const step = recipe[slot]
    if (step === undefined) continue
    const scale = source.spec.scales?.[scaleKey]
    if (scale === undefined) throw new Error(`ui-spec.json 里没有刻度 ${scaleKey}（${componentId}.${slot}）`)
    if (!scale.steps.includes(step)) {
      throw new Error(`设计 ${design.id} 的 ${componentId}.${slot} 用了 ${scaleKey} 以外的 step：${step}`)
    }
    const value = design.scales?.[scaleKey]?.[step]
    if (value === undefined) throw new Error(`设计 ${design.id} 没有 ${scaleKey}.${step} 的取值`)
    slots[slot] = { step, value, token: `--${scale.var}-${step}` }
  }
  const slotValue = (slot) => slots[slot]?.value
  return {
    designId: design.id,
    component: componentId,
    size: chosen,
    className: contract.class,
    slots,
    height: slotValue('height'),
    borderRadius: slotValue('radius'),
    fontSize: slotValue('fs'),
    paddingX: slotValue('padx'),
  }
}
