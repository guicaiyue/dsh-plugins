---
paths:
  - package.json
  - pnpm-workspace.yaml
  - nx.json
  - modules
  - libs
  - tools
---

# monorepo 与验证

## 概要
- 工作区（`pnpm-workspace.yaml:1-6`）收 `packages/*`（装配包 `dsh-harness`、手机宿主插件 `dsh-mobile-plugin` 与 `protocol` / `remote-engine` / `test-fixtures` / `devtools`）、`libs/*`、`modules/*`（六个业务模块）、`apps/*` 与 `tools/generators`；`nodeLinker: hoisted`（`pnpm-workspace.yaml:12`，RN/Gradle/Metro 需要扁平 `node_modules`），根 `pnpm install` 维护唯一锁文件。
- Nx 项目名 = 目录名，各目录 `project.json` 必须保留（CI、缓存、affected 依赖它）。验证入口：`pnpm run verify`（`nx run-many -t verify lint:design` + `tools/design/cli.mjs baseline --check` + `tokens.mjs audit`）、`pnpm run verify:affected`、`pnpm nx run <目录>:verify`（单包）；`verify:all` 再跑 `pack-check`。
- 边界：`modules/README.md` 与 `tools/eslint.boundaries.config.mjs` 规定模块只许依赖 `type:shared`（`libs/*`、`@dsh-harness/*`），模块之间、模块与独立插件包之间不许互相 import；入口 `pnpm run lint:boundaries`。
- 运行时依赖禁用 `workspace:*`：`tools/check-workspace-protocol.mjs`；共享代码要发布成独立包或构建时内联。
- `pnpm run check:dsh-compat` → `tools/check-dsh-compat.mjs`；全仓门禁 `pnpm agent:verify`。
- `libs/` 是共享件：`kernel`（数据目录、原子写、鉴权闸、文案）、`dsh-api`（DSH 接口类型）、`ui`（设计系统）；`tools/` 只放共享脚本与配置。

## 踩坑
- 删 `project.json` 不只是丢一个文件：Nx 不再认识该目录，根 CI 与缓存一起失效。
- `workspace:*` 在仓库内能跑，装进用户 profile 时才炸；`tools/check-workspace-protocol.mjs` 是唯一拦点。
- 别按合包前的路径找插件：业务模块在 `modules/`、共享件在 `libs/`（`AGENTS.md`）。

## 关键变更
- 合包后 12 个驾驶舱页与宿主行由 `modules/*/module.json` 生成装配产物（`pnpm -s nx run dsh-harness:manifest:write`），不再手写补丁行与 exports。
