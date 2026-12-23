/**
 * `@dsh-harness/ui` 的公开类型。
 *
 * `src/generated/design-data.ts` 用它们标注生成的数据；页面与测试只依赖这里。
 */

/** 设计卡片的三个取色点（bg · bg-elev · accent）。 */
export type DesignSwatch = {
  readonly light: readonly [string, string, string]
  readonly dark: readonly [string, string, string]
}

/** 一套设计（stone / mist / paper）的元数据。 */
export interface DesignMeta {
  readonly id: string
  readonly name: string
  readonly desc: string
  readonly swatch: DesignSwatch
}

export interface ColorRole {
  readonly id: string
  readonly desc: string
}

export interface ScaleMeta {
  readonly id: string
  readonly var: string
  readonly steps: readonly string[]
}

export interface ComponentMeta {
  readonly id: string
  readonly class: string
  readonly desc: string
}

/** 陈列页与设计切换需要的全部元数据（来自 design/*.json）。 */
export interface DesignCatalog {
  readonly active: string
  readonly designs: readonly DesignMeta[]
  readonly roles: readonly ColorRole[]
  readonly scales: readonly ScaleMeta[]
  readonly components: readonly ComponentMeta[]
}

/** 一条宿主 token 的深浅两套取值。 */
export interface HostTokenPair {
  readonly light: string
  readonly dark: string
}

/** 宿主级换装映射：设计 id -> token 名 -> { light, dark }。 */
export type HostTokenMap = Readonly<Record<string, Readonly<Record<string, HostTokenPair>>>>
