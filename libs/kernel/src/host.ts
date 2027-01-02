/**
 * 宿主端入口：`@dsh-harness/kernel/host`。
 *
 * 含 node 内置模块（数据目录、原子写、包内文件定位、鉴权闸的 Bearer 校验），
 * 只在宿主侧（DSH 插件行的 `apply`）引用。
 */
export * from './registry.ts'
export * from './locale.ts'
export * from './data-dir.ts'
export * from './atomic-json.ts'
export * from './http-types.ts'
export * from './http-auth.ts'
export * from './package-files.ts'
export * from './self-check.ts'
export * from './span-file.ts'
export * from './tracing.ts'
export * from './diagnostics.ts'
export * from './context-limits.ts'
export * from './preset-owners.ts'
export * from './child-presets.ts'
