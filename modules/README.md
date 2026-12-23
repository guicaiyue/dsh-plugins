# modules/ —— dsh-harness 的业务模块

合包后 `dsh-harness` 的业务模块放这里，一个模块一个目录（一个 Nx 项目）。

## 约定

- 每个模块目录放自己的 `package.json` 或 `project.json`，Nx 标签写 `type:module`。
- 模块**只能依赖 `type:shared`**（`libs/` 里的共享件和 `packages/` 里标了 `type:shared` 的包）；
  模块之间不许互相 `import`，模块也不许 import 插件包或应用。
- `packages/dsh-harness`（`type:app`）不 import 任何模块：模块的装配靠补丁行（`cordis.patch.yml`），
  不在代码里静态引用。
- 边界由 `tools/eslint.boundaries.config.mjs` 检查，入口 `pnpm -s nx run workspace-tools:boundaries`。

## 现状

M1/K2 只立目录与规则；业务模块在后续工作包（M2+）从 `packages/dsh-*` 搬进来。
