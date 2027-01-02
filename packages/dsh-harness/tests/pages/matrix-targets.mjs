/**
 * K13 · 设计、明暗与页面矩阵的期望值与代表元素探针（只读复用 `tools/design/system/lib/design-data.mjs`）。
 *
 * 四个原则：
 *   1. **页面清单不硬编码**：从 `modules/<id>/module.json` 的 `pages[]` 派生（`design-data.mjs` 的
 *      `loadPages()`），页面增加时矩阵组合数自动扩展；
 *   2. **期望 token 不手写第二份**：角色色 / 阶梯 / 宿主 `--dsw-*` 全部从 `libs/ui/design/**` 现算
 *      （`expectedDesign(designId, mode)`）。`color-mix(...)` 与 `transparent` 这类浏览器会规整的
 *      表达式不算「纯色」，矩阵里跳过并在证据里记数；
 *   3. **组件级期望值不手写第二份**：代表元素的期望值直接复用 stage 0 的
 *      `expectedComponent(designId, componentId, size)`（按 `ui-spec.json` 的 slots + `designs/*.json`
 *      的 recipes 解析成实际 px 值），K13 不维护第二套 12px/6px 数值表；
 *   4. **全部页面都是硬断言**：阶段 4 已把 12 页全部迁到 `@dsh-harness/ui-react` 共享组件
 *      （`PENDING_MIGRATION` 清空）；任何页命中代表元素就按 recipe 逐项硬断言（不再有「只记缺口」
 *      的待迁移分支）。`PAGE_ELEMENT_REQUIREMENTS` 另外钉住每页默认状态一定会渲染的代表元素下限，
 *      缺了即硬失败——防止某页悄悄一个 `.ds-*` 都没有还通过。设计系统页的示例是「按需展示」的
 *      （只渲染当前选中的契约），所以 card / list-item / switch 改登记在 `DESIGN_SYSTEM_ON_DEMAND`：
 *      矩阵在该页真的检索并选中契约后再按同一套探针/recipe 口径断言，而不是把它们从覆盖里删掉。
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { WORKTREE_ROOT } from './start-dsh.mjs'

// boundaries 禁止 packages 静态 import tools；动态 URL 复用 tools/design/system 的
// design-data 单一真源（不抄第二份数值表；browser.mjs 的 loadPlaywright 是同款先例）。
const { expectedComponent, expectedDesign, loadDesignSource, loadPages } = await import(
  pathToFileURL(path.join(WORKTREE_ROOT, 'tools/design/system/lib/design-data.mjs')).href
)

/** 矩阵的两个明暗维度：宿主默认偏好是 `system`，由 `prefers-color-scheme` 解析。 */
export const MATRIX_MODES = ['light', 'dark']

/** 页面根的稳定锚（模块页面自己提供；不依赖阶段 4 可能改动的内部类名）。 */
export const PAGE_MARKER_ATTR = 'data-harness-page'

/**
 * 探针只看「静态、非状态」的代表元素：gallery / 组件页会平铺 `.is-hover` / `.is-focus` /
 * `.is-disabled` 等状态类，`getComputedStyle` 会把状态类的样式算进去，期望值没法稳定推导。
 */
export const CLEAN_ELEMENT_FILTER =
  ':not(.is-hover):not(.is-focus):not(.is-disabled):not(.is-loading):not(.is-press):not(:disabled):not([aria-disabled="true"])'

/**
 * 代表元素探针（启发式，不按页硬编码）：阶段 4 迁移后的页面用 `@dsh-harness/ui-react` 或 kit 类，
 * 这些选择器都会命中；页面还没有 `.ds-*` 元素时记录为缺口。
 *
 * `component` 对应 `ui-spec.json` 的组件 id（`expectedComponent` 的第二个参数）；`smallClass`
 * 是尺寸修饰类（`--sm` → 期望按 sm recipe 算，否则按默认 md）。
 */
export const REPRESENTATIVE_PROBES = [
  { name: 'button', selector: '.ds-btn', component: 'button', smallClass: 'ds-btn--sm' },
  { name: 'button-primary', selector: '.ds-btn--primary', component: 'button', smallClass: 'ds-btn--sm' },
  { name: 'input', selector: '.ds-input', component: 'text-field', smallClass: 'ds-input--sm' },
  { name: 'select', selector: '.ds-select', component: 'select', smallClass: 'ds-select--sm' },
  { name: 'card', selector: '.ds-card', component: 'card' },
  { name: 'badge', selector: '.ds-badge', component: 'badge' },
  { name: 'chip', selector: '.ds-chip', component: 'chip', smallClass: 'ds-chip--sm' },
  { name: 'tabs-tab', selector: '.ds-tabs__tab', component: 'tabs' },
  { name: 'list-item', selector: '.ds-list__item', component: 'list' },
  { name: 'switch', selector: '.ds-switch', component: 'switch' },
  // 状态条在 designs/*.json 里没有 recipe（`expectedComponent` 会抛），只做存在性断言；探针名照样
  // 写进证据，方便按页核对「有没有 `.ds-alert`」。
  { name: 'alert', selector: '.ds-alert', component: 'alert' },
  // checkbox 的圆角在 `.ds-checkbox__box`（外层 `.ds-checkbox` 没有圆角），探针指到 box；
  // ui-spec 的 checkbox 只有 `radius` 槽（`--r-sm`），命中即按 recipe 硬断言。
  { name: 'checkbox', selector: '.ds-checkbox__box', component: 'checkbox' },
]

const PROBE_BY_NAME = new Map(REPRESENTATIVE_PROBES.map((probe) => [probe.name, probe]))

/**
 * 阶段 4 未迁移页清单——**已清空**：archify / memory 六页 / context-domains 两页都在阶段 4 迁移完成
 * （见 `docs/plan/design-system/MIGRATION-{ARCHIFY,MEMORY,CONTEXT-DOMAINS}.md`），12 页全部走共享组件。
 *
 * 清单保留（结构 + `matrixPendingMigration` 导出）只为一件事：**以后新增页面若暂时还没迁移，把
 * `{ moduleId, key, reason }` 登记在这里**，那页的组件级差异就回到「只记缺口、不硬失败」，等迁完
 * 删掉即自动升级为硬断言。空数组 = 没有任何页享受这个豁免。
 */
export const PENDING_MIGRATION = []

/** 某页是否在「阶段 4 未迁移」清单里；不在清单返回 null。 */
export function matrixPendingMigration(page) {
  const moduleId = page?.moduleId ?? page?.module
  const key = page?.key
  return PENDING_MIGRATION.find((entry) => entry.moduleId === moduleId && entry.key === key) ?? null
}

/**
 * 每页必须出现的代表元素（硬断言，按 `page.key` 登记）。`required` 是探针名 → 最少命中数
 * （命中数 = 页面根作用域内、匹配该探针选择器的元素**总数**，含 disabled / `.is-*` 状态类元素：
 * 控件被禁用不等于页面没渲染该组件，例：iso-k13 空库下 `horon-dissection` 的「解剖」按钮因概念 ID
 * 为空而 `disabled`，但确实渲染了 `Button`；recipe 样式断言另只对 clean 元素生效）；
 * `ready` 是数据到达的等待选择器（**任一**命中就继续，等不到也继续——随后 required 会把缺失项逐条点名）。
 *
 * 口径：只钉 **K13 隔离实例默认渲染状态**一定会出现的元素。K13 的 Horon 库是空的
 * （`seedDatabase` 只建空库）、archify 没有项目、context-domains 没有预设，所以「有数据才出现」的
 * 元素——审核卡片（`.ds-card`/`.ds-badge`）、图谱详情（`.ds-card`/`.ds-badge`）、解剖邻居
 * （`.ds-badge`/`.ds-list__item`）、context-domains 预设行徽标——不写进 required；那些状态由迁移证据
 * `evidence/migrate-{memory,archify,context-domains}/result.json` 与模块测试覆盖（`ready` 会等数据回来
 * 再量，不会把加载态当缺口）。
 */
export const PAGE_ELEMENT_REQUIREMENTS = {
  'design-system': {
    // 示例区是「按需展示」的：页面默认停在「主题」标签，组件示例只渲染当前选中的契约（默认
    // `button`）。所以默认态 DOM 里只有 button/input/select/badge/chip/tabs 这类外壳控件；
    // `card` / `list-item` / `switch` 这些示例元素默认不存在，改由 `DESIGN_SYSTEM_ON_DEMAND`
    // 驱动矩阵真的去点（检索并选中契约）后再按同一套探针/recipe 口径硬断言。
    ready: ['.ds-btn'],
    required: {
      button: 1,
      'button-primary': 1,
      input: 1,
      select: 1,
      badge: 1,
      chip: 1,
      'tabs-tab': 1,
    },
  },
  'archify-projects': {
    // 空项目时是 EmptyState（`.ds-empty`）+ 页头两个按钮（含主按钮）；有项目时是图册 tile。
    ready: ['.dap-tile', '.ds-empty'],
    required: { button: 2, 'button-primary': 1 },
  },
  'dsh-horon': {
    ready: ['.dshhw-overview'],
    required: { button: 1, badge: 1 },
  },
  'horon-graph': {
    ready: ['.ds-input'],
    required: { input: 1, select: 2, checkbox: 1, button: 1 },
  },
  // 两页复用工作台页头的运行时徽章。默认就绪时，各页等待自己的交互控件。
  'horon-settings': {
    ready: ['.ds-settings-row .ds-input'],
    required: { input: 2, button: 3, 'button-primary': 1 },
  },
  'horon-maintenance': {
    ready: ['.dshhw-maint-node .ds-input'],
    required: { input: 2, card: 2, button: 2, 'button-primary': 1, 'tabs-tab': 7 },
  },
  'horon-review': {
    // 空库展示空态，有审核项时队列先显示可选行，随后可打开详情。
    ready: ['.dshhw-review-queue .ds-empty', '.dshhw-review-queue .ds-list__item'],
    required: { button: 2 },
  },
  'horon-dissection': {
    // 空库：搜索 Input + 会话 Select（无会话时选项回退 `devonly`）+ 概念 ID Input；「解剖」按钮
    // 在概念 ID 为空时 disabled——required 按匹配总数算 1 个 button，但没有 clean 按钮可比 recipe。
    ready: ['.ds-input'],
    required: { input: 2, select: 1, button: 1 },
  },
  'context-domains': {
    // 级别筛选 chips 固定 5 片（全部 / 用户 / 插件 / 预设 / 项目）；行（`.cdx-row`）带 2 个徽标 + Switch。
    ready: ['.ds-switch', '.cdx-row'],
    required: { input: 1, chip: 5, switch: 1, button: 1, badge: 2 },
  },
  'context-domains-presets': {
    ready: ['.ds-empty'],
    required: { button: 1, 'button-primary': 1 },
  },
  'context-domains-agents': {
    ready: ['[data-testid="agents-list"]', '.ds-empty'],
    required: { button: 1, 'button-primary': 1 },
  },
  'session-observe': {
    // 进入页面先弹共享 Dialog「选择会话」（portal 到 body，不在页面根作用域内），根里是工具栏
    // 「选择会话」Button + 五个分区 Button；弹窗里的 Select / Input / 按钮由 K13 `openCatalogPage`
    // 在每次打开页面时核对（见 pages.spec.mjs 的 dismissSessionPicker）。
    ready: ['.cdx-so-toolbar', '.cdx-so-pane'],
    required: { button: 6 },
  },
  'gitnexus-watch': {
    // 隔离配置没有注册仓库，仓库开关走独立的带数据行为用例。
    ready: ['.ds-btn'],
    required: { button: 1 },
  },
  'credentials-vaultwarden': {
    ready: ['.ds-badge'],
    required: { button: 1, 'button-primary': 1, input: 1, badge: 1, 'tabs-tab': 1 },
  },
  'plugin-updater': {
    ready: ['.ds-card'],
    required: { button: 1, card: 1, badge: 1 },
  },
  'notification-center': {
    ready: ['.ds-btn'],
    required: { button: 1, 'button-primary': 1, 'tabs-tab': 3 },
  },
}

/** 某页的代表元素硬断言要求；没登记的页返回空要求（新增页时请补登记）。 */
export function pageElementRequirements(page) {
  const key = page?.key
  return PAGE_ELEMENT_REQUIREMENTS[key] ?? { ready: [], required: {} }
}

/**
 * 「按需示例」探针（只登记在示例区按需渲染的页面上）：矩阵会在该页真的交互一次 ——
 * 切到「组件与规范」→ 在组件目录里检索 `contract` → 点中该行 → 等详情换成它 → 再按
 * `REPRESENTATIVE_PROBES` 的同一套选择器与 `elementExpectations` 的 recipe 口径量真实元素。
 *
 * `min` 与静态 `required` 同口径：按页面根作用域内匹配元素总数（`matching`，含状态类）算；
 * 命中后 recipe 样式断言与静态探针完全一样（`clean` 元素才比对）。
 * 不在这里硬编码任何期望值：recipe 仍由 `ui-spec.json` + `designs/*.json` 现算。
 */
export const DESIGN_SYSTEM_ON_DEMAND = [
  { contract: 'card', probe: 'card', min: 1 },
  { contract: 'list', probe: 'list-item', min: 1 },
  { contract: 'switch', probe: 'switch', min: 1 },
]

/** 设计 id 列表（stone / mist / paper；来自 `libs/ui/design/designs/*.json`）。 */
export function matrixDesigns() {
  const source = loadDesignSource()
  const ids = Object.keys(source.designs).sort()
  if (ids.length === 0) throw new Error('libs/ui/design/designs 下没有设计文件')
  return ids
}

/** 页面清单（`module.json` 的 `pages[]`，按驾驶舱排序口径）。 */
export function matrixPages() {
  const pages = loadPages()
  if (pages.length === 0) throw new Error('modules/*/module.json 里没有任何页面')
  return pages
}

/**
 * 页面按需块的文件名：`module.json` 的 `component` 基名 → `client.<Component>.js`。
 * 构建产物在 `packages/dsh-harness/dist/`（K13 是隔离目录里的构建副本）。
 */
export function matrixPageChunk(page) {
  const base = path.basename(String(page.component ?? '')).replace(/\.(tsx|ts|jsx|js)$/, '')
  return base === '' ? null : `client.${base}.js`
}

/** 设计 × 明暗的期望值清单（页面根 token + 宿主 token），供浏览器批量读取与 Node 逐项比较。 */
export function matrixTokenCheck(designId, mode) {
  const expected = expectedDesign(designId, mode)
  const root = []
  for (const [role, value] of Object.entries(expected.roles)) {
    root.push({ name: `--${role}`, expected: value, kind: 'color' })
  }
  for (const [name, value] of Object.entries(expected.scales)) {
    root.push({ name, expected: value, kind: 'length' })
  }
  const host = []
  for (const [name, value] of Object.entries(expected.host)) {
    // 半径是长度；transparent 按字面比；color-mix 浏览器会规整成 rgb(...)，无法与设计表达式直接比。
    const kind = name.startsWith('--dsw-radius-')
      ? 'length'
      : value === 'transparent'
        ? 'string'
        : value.startsWith('color-mix(')
          ? 'skip'
          : 'color'
    host.push({ name, expected: value, kind })
  }
  return { designId, mode, expected, root, host }
}

/**
 * 代表元素的组件级期望（复用 `expectedComponent`，不手写数值）。
 *
 * 只比 recipe 槽位能直接对上的计算属性：height / borderRadius / fontSize / paddingLeft /
 * paddingRight（`paddingX`）。颜色不在这里比（变体/选中态颜色由 kit 决定，根 token 已由
 * `matrixTokenCheck` 逐项硬断言）。
 *
 * 返回 `{ expectation, checks, skipped }`：
 *   - `expectation`：`{ component, size, slots, contractClass }`，写进证据方便排查；
 *   - `checks`：`[{ prop, expected, kind:'length', slot, step, token, source }]`；
 *   - `skipped`：`[{ prop, reason }]`（`list` 的圆角是 calc(radius-2px)；`switch` 契约没有 slots）。
 */
export function elementExpectations(designId, probeName, classes = []) {
  const probe = PROBE_BY_NAME.get(probeName)
  if (probe === undefined) {
    return {
      expectation: null,
      checks: [],
      skipped: [{ prop: '*', reason: `未知探针 ${probeName}` }],
    }
  }
  const skipped = []
  // ui-spec.json 的 switch 组件没有 slots；alert 在 designs/*.json 里没有 recipe（`expectedComponent`
  // 会抛）。这两个组件没有可复用的期望值来源，只做存在性断言（命中与否已在 required / 证据里体现）。
  const noRecipeReason =
    probe.component === 'switch'
      ? 'ui-spec.json 的 switch 组件没有 slots（designs 无 switch recipe），无可复用期望值'
      : probe.component === 'alert'
        ? 'designs/*.json 没有 alert 的 recipe（expectedComponent 会抛），只做存在性断言'
        : undefined
  if (noRecipeReason !== undefined) {
    return {
      expectation: {
        component: probe.component,
        size: null,
        slots: {},
        contractClass: probe.component === 'alert' ? 'ds-alert' : 'ds-switch',
      },
      checks: [],
      skipped: [{ prop: '*', reason: noRecipeReason }],
    }
  }
  const size = probe.smallClass !== undefined && classes.includes(probe.smallClass) ? 'sm' : undefined
  const expected = expectedComponent(designId, probe.component, size)
  const sizeLabel = size === undefined ? 'undefined' : `'${size}'`
  const checks = []
  const push = (prop, slot) => {
    const entry = expected.slots[slot]
    if (entry === undefined) return
    checks.push({
      prop,
      expected: entry.value,
      kind: 'length',
      slot,
      step: entry.step,
      token: entry.token,
      source: `expectedComponent('${designId}','${probe.component}',${sizeLabel}).slots.${slot} (${entry.token})`,
    })
  }
  push('height', 'height')
  if (probe.component === 'list') {
    skipped.push({
      prop: 'borderRadius',
      reason: 'kit .ds-list__item 用 calc(var(--ds-list-radius) - 2px)，与 recipe 的 radius 槽不是同值',
    })
  } else {
    push('borderRadius', 'radius')
  }
  push('fontSize', 'fs')
  push('paddingLeft', 'padx')
  push('paddingRight', 'padx')
  return {
    expectation: {
      component: probe.component,
      size: size ?? expected.size,
      slots: expected.slots,
      contractClass: expected.className,
    },
    checks,
    skipped,
  }
}
