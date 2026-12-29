---
paths:
  - .github/workflows/release.yml
  - tools/release
  - tools/harness-manifest/assemble-horon.mjs
  - packages/dsh-harness/package.json
  - docs/migration-from-eight-plugins.md
---

# 发布与安装验证

## 概要
- 仅发布 `dsh-harness` 到 GitHub Release。`pnpm -s release:tag-check dsh-harness-v<version>` 核对装配包版本。推送只用这个版本标签。手动触发时勾选 `dry_run`，生成校验和后跳过创建 Release 和下载验证（`.github/workflows/release.yml:24-36,156-190`）。
- 按 `modules/memory/horon.lock.json` 准备对应提交的干净源码，用 `node tools/harness-manifest/assemble-horon.mjs --repo <Horon目录>` 组装。工作流接着执行 `pnpm run verify`、`pnpm -s release:pack` 和 `pnpm -s release:probe`（`release.yml:108-143`）。
- 手装用 `releases/download/dsh-harness-v<version>/dsh-harness.tgz`。同一版本还要提供更新器优先使用的 `dsh-harness-<version>.tgz` 和 `SHA256SUMS.txt`。发坏后升版本，保留旧标签（根 `AGENTS.md` 规则 3–7）。

## 踩坑
- 构建通过仍可能缺发布资产。`tools/release/pack.mjs:54-70,118-139` 检查构建目录和压缩包内的实际条目。缺 Horon 运行时或手册时先查组装步骤，再查资产清单。
- `release:probe` 检查解包后的安装布局。实际隔离安装用 `release:tarball-check`，验证 Python 准备和工具调用用 `release:runtime-check`。旧八包升级看 `docs/migration-from-eight-plugins.md` 与 `release:migration-check`，模拟发布地址安装和自更新用 `release:drill`（根 `package.json:18-25`）。
- `engines.dsh` 是 `^0.3.0-rc.1 || 0.4.0-rc.1`（`packages/dsh-harness/package.json:35`）。范围不含运行版本时整包不装载（日志 `skipping profile bundle`）。接受新的 DSH 版本要同时改这里、`tools/check-dsh-compat.mjs:28` 的目标和 `modules/context-domains/src/host/agents/catalog.ts:24-25` 的已审核集合。

## 关键变更
首版 `dsh-harness-v0.1.0` 的标签、资产校验与隔离安装证据保存在 `docs/plan/checks/g3/CHECK.md`。
