/**
 * 宿主侧用到的最小服务面（不 import 任何 DSH 包；测试桩结构上满足即可）。
 */
import type { NodeRequestLike, NodeResponseLike } from '@dsh-harness/kernel'

export interface LoggerLike {
  warn?(message: string): void
}

/** `tools.register` 用到的子集。 */
export interface ToolDefinitionLike {
  readonly name: string
  readonly description: string
  readonly parameters: Record<string, unknown>
  readonly output: {
    readonly schema: unknown
    readonly render: (args: unknown, value: unknown) => readonly unknown[]
  }
  execute(args: unknown): Promise<string>
}

export interface ToolsLike {
  register?(definition: ToolDefinitionLike): (() => void) | void
}

/** `ctx.inject(['tools'], scoped => ...)` 回调拿到的 scoped 上下文。 */
export interface DesignLibraryScope {
  readonly tools?: ToolsLike | undefined
  effect?(fn: () => (() => void) | void, label?: string): unknown
}

/** `ctx.inject` 回调的宽形状（shell 的 `skills` 与这里共享同一个 `ctx.inject`）。 */
export interface DesignLibraryScopeLike {
  readonly tools?: ToolsLike | undefined
  readonly skills?: unknown
  effect?(fn: () => (() => void) | void, label?: string): unknown
}

/** node 风格请求 + 读 body 用的 async 迭代。 */
export interface HttpRequest extends NodeRequestLike {
  [Symbol.asyncIterator]?(): AsyncIterator<unknown>
}

export type HttpResponse = NodeResponseLike

/** 宿主行 `apply` 收到的 ctx 的最小面（与 shell `CtxLike` 结构兼容）。 */
export interface DesignLibraryHostCtx {
  readonly webServer?: { register(route: unknown): () => void } | undefined
  effect?(fn: () => (() => void) | void, label?: string): unknown
  inject?(services: readonly string[], callback: (scoped: DesignLibraryScopeLike) => void): unknown
  /** 读根行 kernel 服务（`moduleTracer` 用）；测试桩可以没有。 */
  get?(name: string): unknown
  readonly logger?: LoggerLike | undefined
}
