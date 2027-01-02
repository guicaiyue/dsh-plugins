---
paths:
  - package.json
  - pnpm-workspace.yaml
  - modules/archify/package.json
  - nx.json
  - tools/eslint.boundaries.config.mjs
  - tools/check-workspace-protocol.mjs
  - tools/agent
  - tools/baseline
  - tools/verification
  - .github/workflows/verify.yml
  - .github/workflows/release.yml
  - tools/contract-guard
  - libs/dsh-api
---

# 工作区与验证范围

## 概要
根 `package.json` 的 `engines` 和 `packageManager` 指定 Node 下限和 pnpm 版本；根 `pnpm install` 共用 `pnpm-lock.yaml`。`pnpm-workspace.yaml:9-14` 保留扁平依赖树；除 `modules/archify`（仅 devDependencies）外，`modules/*` 没有独立包清单。

按改动选检查，具体组合见根 `package.json:8-24`。

- 单模块用 `pnpm -s nx run mod-memory:verify` 等。项目名查各自 `project.json` 的 `name`，业务模块统一用 `mod-<id>`。装配验证用 `dsh-harness:verify`。
- `pnpm run verify` 跑工作区 verify、设计 lint、设计基线、token 审计与 tracer；`verify:affected` 只缩小 Nx 项目范围。它们和 `agent:verify` 都直跑 `verify:inventory`，比较重新生成的 `usage.ts`、`catalog.ts` 正文，不借用 Nx 缓存；设计盘点文档不是运行时产物。
- 对外标识查 `tools/contract-guard/identifiers.json`。`pnpm -s nx run contract-guard:verify` 同时校验源码与报告。宿主兼容性另有 `pnpm run check:dsh-compat`。
- `pnpm agent:verify` 默认选择基线登记项目；`--all-projects` 扩到所有带 verify 的项目，契约守卫单独执行。项目基线用 `node tools/baseline/record.mjs` 查看，须显式 `--write` 才能在验证通过后更新，不执行 `nx reset`。
- `pnpm verify:candidate` 给已经基于目标分支最新提交的干净候选生成回执，`--check` 复核目标和候选未变化，不会自动推进分支。PR 的 CI `verify candidate` 检查合并结果，纯项目文档变动可免浏览器冒烟。
- `pnpm verify:smoke` 固定真实浏览器的会话观测交互，单轮隔离；发布装本次 tarball 后重跑。它不代替全量 K13。

## 用户路径与验收
- 自动化不依赖常驻 Nx daemon：`tools/dev/sync-3080.mjs`、`tools/release/ship.mjs` 给子进程设 `NX_DAEMON=false`；独立容器由 `modules/context-domains/worktree-dev/ops.mjs` 在 `docker exec` 内显式指定。开发者手动 Nx 命令和共享磁盘缓存不变。验收见 `tools/harness-manifest/test/release-verification.test.mjs`。
- 提交前 `pnpm check:generated` 汇总装配、设计库存、DSH API、契约声明与报告；`pnpm sync:generated` 显式修复机械漂移后重新检查。API 行号漂移只提示，接口语义变化或不能唯一定位的契约声明需要人工审核，不能自动接受新基线。入口 `tools/verification/generated.mjs`。
- 干净链接工作树基于最新 main → `pnpm integrate --dry-run` 预览，`pnpm integrate` 检查生成物、隔离验证候选并复查后仅快进主检出，保存回执并同步 3080（`--skip-dev` 跳过同步）。工作树脏、分叉、验证失败或目标变化拒绝合入；3080 同步失败已合入，主检出重试 `pnpm dev:3080`。实现 `tools/verification/integrate.mjs`，隔离验收 `node --test tools/harness-manifest/test/{integrate,generated-sync}.test.mjs`。

## 踩坑
- `pnpm run verify:all` 是开发自检入口，不表示安装验证；发布产物由 `release:pack` 打包并对同一包跑浏览器冒烟。
- `pnpm run lint:boundaries` 检查依赖方向。装配包、业务模块与共享库的工作区源码依赖只允许指向 `type:shared`，跨模块共用代码放 `libs/`（`tools/eslint.boundaries.config.mjs:53-75`）。
- `tools/check-workspace-protocol.mjs:8-25` 扫描 `packages/*` 的 dependencies、peerDependencies、optionalDependencies，拒绝 `workspace:`。开发依赖可用。

## 关键变更
移动端移出后仍保留 `nodeLinker: hoisted`，原因是模块需要解析根依赖。见 `6282afb` 与 `docs/plan/checks/m4/CHECK.md` 的 MB3 验证。
