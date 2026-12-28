---
paths:
  - nx.json
  - .github/workflows/verify.yml
---

# worktree 依赖与构建缓存

## 概要
- 依赖：每个 worktree 各自安装，由 pnpm store 去重。`git worktree add` 后直接 `pnpm run verify`，pnpm 会先装依赖。不要软链 `node_modules` 到别的检出，否则 `@dsh-harness/*` 会解析到那个检出的源码（`AGENTS.md` 规则 2）。
- 缓存：`nx.json` 不设 `cacheDirectory`，同一仓库的 worktree 共用 `~/.nx` 缓存；加回该项会关掉共享。`pnpm nx reset` 会清掉大家共用的缓存。
- CI：`.github/workflows/verify.yml:30` 用 `NX_CACHE_DIRECTORY=.nx/cache`，与第 50 行缓存步骤保存的目录一致。
- 任务读了项目目录外的文件要写进 `inputs`，漏写会让别的 worktree 命中错误缓存。

## 踩坑
- 用旧配置（本地 `.nx/cache`）跑过 Nx 的检出，切到共享缓存后第一次运行可能任务全过但退出码 1，报 `DB transaction error: FOREIGN KEY constraint failed`；重跑即正常（`d90fa03` 切换时复现）。

## 关键变更
`d90fa03` 改用共享缓存，没有另写 worktree 管理脚本：慢在新 worktree 的冷缓存，热 store 下装依赖很快。
