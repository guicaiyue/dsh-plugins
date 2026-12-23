/**
 * tsdown 构建插件（tsdown.client.config.ts）在内存里生成的虚拟模块：
 * 按 `模块 id:页面 key` 索引的按需加载器，每个页面组件各占一个 `client.<名字>.js` 块。
 *
 * 这里只有类型声明，供 tsc / ESLint 解析；真正实现由构建生成，不落盘。
 */
declare module 'virtual:harness-client-pages' {
  export type PageLoader = () => Promise<Record<string, unknown>>
  export const pageLoaders: Record<string, PageLoader>
}
