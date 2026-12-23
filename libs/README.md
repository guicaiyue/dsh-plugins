# libs/ —— dsh-harness 的共享库

合包后多个模块共用的代码放这里，一个库一个目录（一个 Nx 项目）。

## 约定

- 每个库目录放自己的 `package.json` 或 `project.json`，Nx 标签写 `type:shared`。
- `type:shared` **只能依赖 `type:shared`**：不许依赖 `type:module` 或 `type:plugin`，
  这样共享件不会反过来把业务模块拖进来。
- 共享件要能被多个模块同时引用，所以不能有模块级状态；模块特有的逻辑留在 `modules/`。
- 边界由 `tools/eslint.boundaries.config.mjs` 检查，入口 `pnpm -s nx run workspace-tools:boundaries`。

## 现状

M1/K2 只立目录与规则；共享库在后续工作包（M2+）按需从 `packages/dsh-*` 抽出来。
