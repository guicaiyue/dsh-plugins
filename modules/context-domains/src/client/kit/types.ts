/**
 * 浏览器侧的类型面（纯类型，没有任何运行时代码）。
 *
 * 为什么单独一个文件：`api.ts` / `constants.ts` / 页面块都要用这些类型，而 `import type`
 * 在产物里被抹掉、不产生块间依赖 —— 所以类型可以共享，值不行（见 `kit/index.ts` 的说明）。
 */

/** 阅读弹层状态（`reader === null` 表示没在阅读）。 */
export interface ReaderState {
  readonly name: string
  readonly loading?: boolean | undefined
  readonly error: string | null
  readonly content: string
  readonly path: string
  readonly raw?: boolean | undefined
}

/** 级别筛选器的选项值（`all` 或某个级别）。 */
export type LevelFilter = 'all' | SkillLevel

/** 一级 skill 来源。 */
export type SkillLevel = 'user' | 'plugin' | 'preset' | 'project'

/** 目录里的一条 skill（只声明页面真正读到的字段，多余的字段容忍）。 */
export interface SkillEntry {
  readonly name: string
  readonly level: SkillLevel
  readonly root?: string | undefined
  readonly provider?: string | undefined
  readonly path?: string | undefined
  readonly scopes?: readonly string[] | undefined
  readonly chars?: number | undefined
  readonly hidden?: boolean | undefined
  readonly modelInvocable?: boolean | undefined
  readonly userInvocable?: boolean | undefined
}

/** 已关闭的用户级 skill（目录里搬进 disabled 的那些）。 */
export interface DisabledSkillRow {
  readonly root: string
  readonly name: string
  readonly orphan?: boolean | undefined
}

/** 插件级：同一 provider 的 skill 归成一组，整组开关。 */
export interface PluginGroup {
  readonly provider: string
  readonly entryId?: string | undefined
  readonly moduleName?: string | undefined
  readonly enabled?: boolean | undefined
  readonly pendingDisable?: boolean | undefined
  readonly readOnlyReason?: string | undefined
  readonly skills: readonly SkillEntry[]
}

/** 已关闭的插件行。 */
export interface DisabledPluginRow {
  readonly provider: string
  readonly entryId?: string | undefined
  readonly moduleName?: string | undefined
  readonly pending?: boolean | undefined
}

/** 旧八包开关迁移的提示（`/catalog` 的 `warnings` / `conflicts`；`code` 选文案，`reason` 兜底）。 */
export interface LegacyNote {
  readonly provider: string
  readonly code?: string | undefined
  readonly reason: string
  readonly target?: string | undefined
}

/** 预设级软隐藏名单里、已经不在目录里的一条（孤儿）。 */
export interface PresetSkillRow {
  readonly name: string
  readonly orphan?: boolean | undefined
}

/** 项目级：按会话 cwd 分组的项目 skill（只展示与阅读）。 */
export interface ProjectGroup {
  readonly root: string
  readonly cwd?: string | undefined
  readonly skills: readonly SkillEntry[]
}

/** 可被手工指定给某个 provider 的插件行。 */
export interface PluginInfo {
  readonly entryId: string
  readonly moduleName?: string | undefined
  readonly enabled?: boolean | undefined
}

/** 压缩阈值计数器状态（单位 token；页面按 ×10 万显示）。 */
export interface CompactionStatus {
  readonly tokens: number
  readonly budgetTokens: number
  readonly minTokens: number
  readonly maxTokens: number
  readonly stepTokens: number
}

/** 预设级遮罩的降级说明。 */
export interface PresetMaskStatus {
  readonly degraded?: readonly string[] | undefined
}

/** `GET /catalog` 的 `value`。 */
export interface Catalog {
  readonly skills?: readonly SkillEntry[] | undefined
  readonly skillsByLevel?: Readonly<Record<string, number>> | undefined
  readonly disabledSkills?: readonly DisabledSkillRow[] | undefined
  readonly disabledPlugins?: readonly DisabledPluginRow[] | undefined
  readonly hiddenPresetSkills?: readonly PresetSkillRow[] | undefined
  readonly skillPresets?: readonly PresetView[] | undefined
  readonly presetMask?: PresetMaskStatus | null | undefined
  readonly pluginGroups?: readonly PluginGroup[] | undefined
  readonly plugins?: readonly PluginInfo[] | undefined
  readonly pluginsAvailable?: boolean | undefined
  readonly pluginsError?: string | undefined
  readonly skillsAvailable?: boolean | undefined
  readonly discoverComplete?: boolean | undefined
  readonly projects?: readonly ProjectGroup[] | undefined
  readonly hiddenProject?: number | undefined
  readonly compaction?: CompactionStatus | null | undefined
  /** 旧八包开关/手工绑定的迁移提示（信息）。 */
  readonly warnings?: readonly LegacyNote[] | undefined
  /** 旧八包开关在新装配里没有独立行的语义冲突（页面必须明说）。 */
  readonly conflicts?: readonly LegacyNote[] | undefined
}

/** 一个技能预设（`GET /presets` 与 `/catalog` 里的同形）。 */
export interface PresetView {
  readonly id: string
  readonly name: string
  readonly description?: string | undefined
  readonly keep?: readonly string[] | undefined
  /** 旧字段名：老数据里保留名单叫 `hidden`（读的时候兼容）。 */
  readonly hidden?: readonly string[] | undefined
  /** 只由 `GET /presets` 带：保留名单里「标准会话可见」的条数。 */
  readonly standardKeep?: number | undefined
  readonly at?: number | undefined
}

/** `GET /presets` 的 `value`。 */
export interface PresetList {
  readonly presets?: readonly PresetView[] | undefined
  readonly selected?: string | undefined
}

/** `POST /skill/read` 的 `value`。 */
export interface SkillRead {
  readonly content?: string | undefined
  readonly path?: string | undefined
}
