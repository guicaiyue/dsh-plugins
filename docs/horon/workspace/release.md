---
paths:
  - .github/workflows/release.yml
  - tools/release
  - packages/dsh-harness/package.json
---

# 发版

## 概要
- 只发一个包：`release.yml` 的触发标签只有 `dsh-harness-v<version>`（`.github/workflows/release.yml:27`），其它标签都不触发；标签必须与 `packages/dsh-harness/package.json` 的 version 一致（`tools/release/check-tag.mjs`）。
- 资产挂在版本化 Release `dsh-harness-v<version>` 上：`dsh-harness-<version>.tgz`（分发模块的更新安装目标）、`dsh-harness.tgz`（稳定别名）、`SHA256SUMS.txt`（`release.yml:101-127`）。安装地址用 `releases/download/dsh-harness-v<version>/dsh-harness.tgz`，不要用 `releases/latest/download/...`。
- **不发 npm、不做市场条目**（`AGENTS.md` 规则 5/6，2026-12 决定）：`release.yml` 没有 `npm publish` 步骤，仓库里也没有 `scripts/market-submit.sh`。
- 本地自证（脚本在 `tools/release/`）：`release:pack`（构建 + `npm pack` + 资产校验）、`release:probe`、`release:tag-check`、`release:tarball-check`、`release:migration-check`（旧八插件 → 卸旧 → 装 `dsh-harness`，带 `--reverse`）、`release:drill`（按 Release 地址装 + K13 整包页面测试）。
- 移动端（宿主插件 / App / 面板）已在 M4 从本仓移出（旧仓停在 `870edc60` 合并前快照；M4 迁移分支 `m4/mobile-back` 未推 origin，2026-12-26 已删），本仓不再有 `release-app.yml` 等移动 workflow。
- 当前已发布状态：`dsh-harness-v0.1.0`（2026-12-25，标签 `a2a7f58`；release workflow run 51719938458；资产与校验记录在 `docs/plan/checks/g3/CHECK.md`）。

## 踩坑
- 不要删标签重建：旧 Release 会变成 untagged draft，稳定别名地址 404。发坏了 bump 下一个版本再发。
- 改分发模块（`modules/distribution`）或发版流程时，资产名必须保持 `dsh-harness-<version>.tgz` 与 `dsh-harness.tgz`、标签 `dsh-harness-v<version>`，否则自更新的 Release 检查与升级同时失效（`AGENTS.md` 规则 7）。
- 标签版本与包内 version 不一致会直接失败：先改 version 再打标签。

## 关键变更
- 合包后收敛成单包单标签：`release.yml` 只认 `dsh-harness-v*`，不再有 `<包目录>-v<version>` 多包发布、`<包目录>-latest` 别名 Release 与市场条目（`AGENTS.md` 规则 3/4/5）。
