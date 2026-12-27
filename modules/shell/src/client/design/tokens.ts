/**
 * 设计 token 的页面侧取值：`components` / `theme` / `规范与检查` 三个视图共用。
 *
 * 三套设计 × 浅/深的完整自定义属性集合来自生成物 `generated/catalog.ts`（由
 * `tools/design/system/inventory.mjs` 解析 `libs/ui/src/generated/design-theme.ts` 的
 * `DESIGN_CSS` 得到，与入口常驻基础样式是同一份 token）。页面把当前值的读取分成两条：
 *   - `readTokenValues(element, …)`：先 `getComputedStyle(element)`（浏览器里是真实生效值），
 *     取不到（jsdom / 样式尚未挂载）时回落到生成物里的同设计值；
 *   - `designTokenVars(designId, mode)`：局部试色容器与沙箱预览用，直接把**候选设计**的
 *     token 作为内联自定义属性挂到 `.dsh-ds` 子树上（`DESIGN_CSS` 的选择器依赖
 *     `html[data-ds-design]`，所以候选设计不能靠全局属性切换，只能局部注入）。
 */
import type { CSSProperties } from 'react'
import { CATALOG } from '../generated/catalog.ts'

export type DesignMode = 'light' | 'dark'

export interface DesignSummary {
  readonly id: string
  readonly name: string
  readonly desc: string
}

export interface RoleToken {
  readonly name: string
  readonly desc: string
}

export interface ScaleGroup {
  readonly key: string
  readonly var: string
  readonly desc: string
  readonly steps: readonly { readonly step: string; readonly token: string; readonly fallback: string }[]
}

export interface RuleItem {
  readonly id: string
  readonly check: string
  readonly text: string
}

export interface PatternItem {
  readonly id: string
  readonly desc: string
  readonly uses: readonly string[]
}

export interface ContractItem {
  readonly name: string
  readonly class: string
  readonly tier: string
  readonly status: string
  readonly export: string
  readonly notes: string
  readonly desc: string
  readonly a11y: string
  readonly variants: readonly string[]
  readonly sizes: readonly string[]
  readonly states: readonly string[]
  readonly refs: readonly string[]
  readonly alternatives: readonly string[]
}

export interface CatalogShape {
  readonly activeDesign: string
  readonly designs: readonly DesignSummary[]
  readonly tokens: Record<string, { readonly light: Record<string, string>; readonly dark: Record<string, string> }>
  readonly roles: readonly RoleToken[]
  readonly scales: readonly ScaleGroup[]
  readonly rules: readonly RuleItem[]
  readonly patterns: readonly PatternItem[]
  readonly contracts: readonly ContractItem[]
  readonly contractTotals: { readonly total: number; readonly ready: number; readonly planned: number }
  readonly kitGaps: readonly { readonly contract: string; readonly class: string }[]
  readonly maintainFlow: readonly { readonly step: number; readonly text: string }[]
}

/** 生成物里带 `as const` 的只读字面量类型 → 页面侧接口（结构相同，索引访问不受字面量类型阻碍）。 */
export const CATALOG_DATA: CatalogShape = CATALOG as unknown as CatalogShape

export const DESIGNS: readonly DesignSummary[] = CATALOG_DATA.designs
export const ACTIVE_DESIGN: string = CATALOG_DATA.activeDesign
export const ROLE_TOKENS: readonly RoleToken[] = CATALOG_DATA.roles
export const SCALE_GROUPS: readonly ScaleGroup[] = CATALOG_DATA.scales
export const SPEC_RULES: readonly RuleItem[] = CATALOG_DATA.rules
export const SPEC_PATTERNS: readonly PatternItem[] = CATALOG_DATA.patterns
export const CONTRACTS: readonly ContractItem[] = CATALOG_DATA.contracts
export const CONTRACT_TOTALS = CATALOG_DATA.contractTotals
export const KIT_GAPS = CATALOG_DATA.kitGaps
export const MAINTAIN_FLOW = CATALOG_DATA.maintainFlow

export function designName(designId: string): string {
  return DESIGNS.find((design) => design.id === designId)?.name ?? designId
}

export function designById(designId: string): DesignSummary | undefined {
  return DESIGNS.find((design) => design.id === designId)
}

/** 一套设计在某明暗下的全部自定义属性（含 `--ds-*-recipe` 与角色/刻度）；未知设计退回当前生效设计。 */
export function designTokenVars(designId: string, mode: DesignMode): Record<string, string> {
  const entry = CATALOG_DATA.tokens[designId] ?? CATALOG_DATA.tokens[CATALOG_DATA.activeDesign]
  if (entry === undefined) return {}
  return { ...entry[mode] }
}

/** 作为 React `style` 传：自定义属性对象（动态值 → lint 的 inline-style 规则按动态值跳过）。 */
export function tokenStyle(designId: string, mode: DesignMode): CSSProperties {
  return designTokenVars(designId, mode) as unknown as CSSProperties
}

/** 一套设计在某明暗下的角色 token（`--bg` / `--text` …）。 */
export function designRoleVars(designId: string, mode: DesignMode): Record<string, string> {
  const tokens = designTokenVars(designId, mode)
  const out: Record<string, string> = {}
  for (const role of ROLE_TOKENS) out[`--${role.name}`] = tokens[`--${role.name}`] ?? ''
  return out
}

/** 一个视图里要展示的全部 token 名（角色 + 刻度步骤）。 */
export function displayTokenNames(): string[] {
  const names: string[] = ROLE_TOKENS.map((role) => `--${role.name}`)
  for (const group of SCALE_GROUPS) for (const step of group.steps) names.push(step.token)
  return names
}

export interface TokenReadResult {
  readonly values: Record<string, string>
  /** `computed` = 从元素计算样式取到；`generated` = 生成物回落值。 */
  readonly sources: Record<string, 'computed' | 'generated'>
}

function computedValue(element: Element | null, name: string): string {
  if (element === null) return ''
  try {
    const style = getComputedStyle(element)
    return style.getPropertyValue(name).trim()
  } catch {
    return ''
  }
}

/**
 * 读元素上的一组 token：计算样式优先（真实生效值），空值回落到生成物里同设计同明暗的值。
 * 局部试色容器上带的是候选设计的内联 token，所以传预览容器即可读到候选值。
 */
export function readTokenValues(
  element: Element | null,
  designId: string,
  mode: DesignMode,
  names: readonly string[],
): TokenReadResult {
  const fallback = designTokenVars(designId, mode)
  const values: Record<string, string> = {}
  const sources: Record<string, 'computed' | 'generated'> = {}
  for (const name of names) {
    const computed = computedValue(element, name)
    if (computed !== '') {
      values[name] = computed
      sources[name] = 'computed'
    } else {
      values[name] = fallback[name] ?? ''
      sources[name] = 'generated'
    }
  }
  return { values, sources }
}
