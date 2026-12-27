// 组件测试的 vitest 配置（纯行为函数/契约/样式测试走 node --test，见 project.json 的 test 目标）。
//
// 宿主 `@deepseek-ai/dsh-client-ui-primitives` 的运行时入口是 DSH 模块表里的 bundle
// （`lib/client.js` 走 `window.__ModuleLoader__.load`），Node/Vitest 里按包根解析到的是空的
// 宿主 `apply`（`lib/index.js`），拿不到导出的行为函数。因此这里把包根别名到测试专用
// shim：shim 从该包公开的 `./src/*` 子路径（exports 里明确允许）转出我们的源码真正用到的
// 那几个纯行为模块，让测试跑的是**真实宿主行为**（同一份 useModalLayer 等），而不是替身。
// 生产构建仍从包根 import，由 tsdown 外部化、运行时由 DSH 模块表提供。
process.env.NODE_ENV = 'test'

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  root: rootDir,
  resolve: {
    alias: [
      {
        find: /^@deepseek-ai\/dsh-client-ui-primitives$/,
        replacement: path.join(rootDir, 'test/support/host-primitives.ts'),
      },
    ],
  },
  test: {
    include: ['test/components/**/*.test.{ts,tsx}'],
    globals: false,
    restoreMocks: true,
    environment: 'node',
    setupFiles: ['test/support/setup.ts'],
  },
})
