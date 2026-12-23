/**
 * tsdown 构建插件（tsdown.client.config.mjs 的 `virtualModuleClients`）在内存里生成的虚拟模块：
 * 各模块的**非页面**浏览器贡献（约定 `modules/<id>/src/client/install.ts` 导出 `install(ctx)`，
 * 例如外壳模块的驾驶舱），按模块 id 索引，静态打进唯一的浏览器入口 `dist/client.js`。
 *
 * 为什么需要它：一个包只有一个浏览器入口，而 `type:app` 不许静态 import `type:module`；
 * 清单的 `pages` 只收页面（每页一个按需块，`tools/harness-manifest/test/bundle.test.mjs`
 * 按清单数入口里 `require.async` 的次数）。非页面贡献（页面容器 / 侧栏面板）只能走这条通道。
 *
 * 这里只有类型声明，供 tsc / ESLint 解析；真正实现由构建生成，不落盘。
 */
declare module 'virtual:harness-client-modules' {
  export interface HarnessClientModule {
    readonly install?: (ctx: unknown) => void
  }
  export const moduleClients: Readonly<Record<string, HarnessClientModule | undefined>>
}
