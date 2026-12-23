// 有些宿主 shell 预设了 NODE_ENV=production，React 会因此走 production 构建，
// React Testing Library 的 act 不可用。各包自己的 verify 目标已经显式设了
// NODE_ENV=test；从根跑 vitest 时这里也固定成 test，保证两种入口一致。
process.env.NODE_ENV = 'test'

import { defineConfig } from 'vitest/config'

/**
 * 根 vitest 配置：只做「收集」，把各包自己的 vitest.config.ts 作为 project 汇总。
 *
 * 包内配置（测试范围、setupFiles、覆盖率阈值）仍然归各包所有，
 * 例如 modules/archify/vitest.config.ts 不在这里搬动或改写。
 *
 * 用法：
 *   pnpm exec vitest run                         # 跑全部已接入的包
 *   pnpm exec vitest run --project mod-archify
 */
export default defineConfig({
  test: {
    projects: ['packages/*/vitest.config.ts', 'modules/*/vitest.config.ts'],
  },
})
