---
paths:
  - package.json
  - pnpm-workspace.yaml
  - modules/archify/package.json
  - nx.json
  - tools/eslint.boundaries.config.mjs
  - tools/check-workspace-protocol.mjs
  - tools/agent
  - tools/contract-guard
  - libs/dsh-api
---

# 工作区与验证范围

## 概要
根 `package.json` 的 `engines` 和 `packageManager` 指定 Node 下限和 pnpm 版本；根 `pnpm install` 共用 `pnpm-lock.yaml`。`pnpm-workspace.yaml:9-14` 保留扁平依赖树；除 `modules/archify`（仅 devDependencies）外，`modules/*` 没有独立包清单。

按改动选检查，具体组合见根 `package.json:8-24`。

- 单模块用 `pnpm -s nx run mod-memory:verify` 等。项目名查各自 `project.json` 的 `name`，业务模块统一用 `mod-<id>`。装配验证用 `dsh-harness:verify`。
- `pnpm run verify` 跑工作区 verify、设计 lint、设计基线、token 审计与 tracer。`verify:affected` 对受影响项目加 pack-check，后面的基线、审计与 tracer 仍会执行。
- 对外标识查 `tools/contract-guard/identifiers.json`。`pnpm -s nx run contract-guard:verify` 同时校验源码与报告。宿主兼容性另有 `pnpm run check:dsh-compat`。
- `pnpm agent:verify` 的 nx-verify 步骤默认优先采用测试基线里的项目名单。传 `--all-projects` 扩到所有带 verify 的项目，契约守卫单独执行（`tools/agent/lib/verify.mjs:182-193`）。

## 踩坑
- `pnpm run verify:all` 的任务是 verify、pack-check 与 tracer。需要设计检查时仍要核对 `verify` 覆盖的步骤。
- `pnpm run lint:boundaries` 检查依赖方向。装配包、业务模块与共享库的工作区源码依赖只允许指向 `type:shared`，跨模块共用代码放 `libs/`（`tools/eslint.boundaries.config.mjs:53-75`）。
- `tools/check-workspace-protocol.mjs:8-25` 扫描 `packages/*` 的 dependencies、peerDependencies、optionalDependencies，拒绝 `workspace:`。开发依赖可用。

## 关键变更
`nx.json` 不设 `cacheDirectory`，让同一仓库的 worktree 共享 `~/.nx` 缓存；CI 在 `.github/workflows/verify.yml` 用 `NX_CACHE_DIRECTORY=.nx/cache` 保持缓存步骤有效。
移动端移出后仍保留 `nodeLinker: hoisted`，原因是模块需要解析根依赖。见 `6282afb` 与 `docs/plan/checks/m4/CHECK.md` 的 MB3 验证。
