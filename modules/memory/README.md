# modules/memory（M1 空壳）

`dsh-harness` 的 memory 模块：一行宿主（`harness-memory` / `dsh-harness/memory`）+ 一个页面
（`cockpit.page` key `harness-memory`）。当前只用于验证装配链，真实内容在 M2 迁入。

- 清单：`module.json`（单一真源，字段见 `tools/harness-manifest/module.schema.json`）
- 宿主入口：`src/host/index.ts`（匿名信息路由 `/api/harness/memory/info`）
- 页面组件：`src/client/MemoryPage.tsx`（`data-harness-page="memory"` 标记，M1 验证用）
- Nx：`project.json`（`type:module`，只能依赖 `type:shared`）
