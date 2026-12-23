# modules/shell（M1 空壳）

`dsh-harness` 的 shell 模块：一行宿主（`harness-shell` / `dsh-harness/shell`）+ 一个页面
（`cockpit.page` key `harness-shell`）。当前只用于验证装配链，真实内容在 M2 迁入。

- 清单：`module.json`（单一真源，字段见 `tools/harness-manifest/module.schema.json`）
- 宿主入口：`src/host/index.ts`（匿名信息路由 `/api/harness/shell/info`）
- 页面组件：`src/client/ShellPage.tsx`（`data-harness-page="shell"` 标记，M1 验证用）
- Nx：`project.json`（`type:module`，只能依赖 `type:shared`）
