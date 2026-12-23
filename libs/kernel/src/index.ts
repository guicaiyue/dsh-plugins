/**
 * `@dsh-harness/kernel` 的总入口（宿主侧用；浏览器侧请用 `./browser`）。
 *
 * 六个共享件：
 * - 模块注册表 + 匿名路由（`registry.ts`）
 * - 数据目录解析（`data-dir.ts`）
 * - 原子 JSON 写（`atomic-json.ts`）
 * - HTTP 鉴权闸（`http-auth.ts` / `http-types.ts`）
 * - 共享文案（`locale.ts`）
 * - 包内文件定位（`package-files.ts`）
 */
export * from './registry.ts'
export * from './locale.ts'
export * from './data-dir.ts'
export * from './atomic-json.ts'
export * from './http-types.ts'
export * from './http-auth.ts'
export * from './package-files.ts'
