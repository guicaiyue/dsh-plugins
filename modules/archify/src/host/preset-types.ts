/** 与本机 `@deepseek-ai/dsh-agent-preset` 同形的声明（只列本模块用到的字段）。 */
export interface PresetPluginRow {
  readonly id: string
  readonly name: string
  readonly config?: Record<string, unknown>
  readonly disabled?: boolean
  readonly isolate?: Readonly<Record<string, string>>
}

export interface PresetDefinition {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly order: number
  readonly plugins: readonly PresetPluginRow[]
}
