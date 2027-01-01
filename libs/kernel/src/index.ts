/**
 * `@dsh-harness/kernel` 的总入口（宿主侧用；浏览器侧请用 `./browser`）。
 *
 * 九个共享件：
 * - 模块注册表 + 匿名路由（`registry.ts`）
 * - 数据目录解析（`data-dir.ts`）
 * - 原子 JSON 写（`atomic-json.ts`）
 * - HTTP 鉴权闸（`http-auth.ts` / `http-types.ts`）
 * - 共享文案（`locale.ts`）
 * - 包内文件定位（`package-files.ts`）
 * - span 落盘（`span-file.ts`：大小上限 + 轮转 + 纳秒时间戳）
 * - 埋点（`tracing.ts`：容器级单例 tracer provider + 路由/工具包装，不注册全局）
 * - 自检与诊断（`self-check.ts` / `diagnostics.ts`）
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
