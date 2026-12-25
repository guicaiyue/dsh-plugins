# G3 检查（首版 `dsh-harness-v0.1.0` 发布）· 通过

对象：`refactor/harness` = `main` 推送候选 `43f1e67`（代码同干净副本 `a6baa90`），随后两笔 CI 修复 `fd0c005`、`a2a7f58`；标签 `dsh-harness-v0.1.0` 打在 `a2a7f58`。

## 推 main 与 GitHub Actions verify

- 推送：`git push origin HEAD:refs/heads/main` `4302eec..43f1e67`（fast-forward），并把远端 `refactor/harness` `efbfd7e..43f1e67` 同步（用户 ① ② 确认）。主工作区 `~/Projects/dsh-plugins` 未动（仍 `63ba330` + 21 项未提交改动）。
- 第 1 次 verify（run 51714741071，`43f1e67`）：`agent:verify` 11/12 红，`nx-verify` 解析到 `0 tests`。原因：CI 恢复 Nx 缓存后任务输出只有「read the output from the cache」，没有测试汇总。
- 第 2 次（`fd0c005` 加 `--skip-nx-cache`，run 51715860917）：仍 0 tests。原因：GitHub Actions 下 Nx 把任务头包成 `::group::✅ > nx run <proj>:<target>`，`parseVerifyOutput` 的 `^> nx run` 不匹配。
- 修复（`fd0c005` + `a2a7f58`）：`tools/agent/lib/verify.mjs` 的 nx-verify 强制 `--skip-nx-cache`；`tools/agent/lib/summary.mjs` 去掉 `::group::`/`::endgroup::` 前缀再认任务头；`tools/agent/test/summary.test.mjs` 补回归（agent:test 32→33）。本地 `agent:verify` 12/12、1367。
- 第 3 次 verify（run 51717607666，`a2a7f58`）：**success**。

## release.yml dry_run=true 演练（run 51718993614，`main`）

`gh workflow run release.yml --ref main -f tag=dsh-harness-v0.1.0 -f dry_run=true` → **success**（7m10s）：Resolve tag、Install、locked DSH、assemble-horon、**Verify**（`pnpm run verify` 全过）、**Pack**、**Probe**、Horon assets 检查、Checksums 全部 success；`Create versioned GitHub Release`/`Verify the download URLs`/`Summary` 按 dry_run 跳过；确认没有新建 Release。

## 首版发布（tag `dsh-harness-v0.1.0` → `a2a7f58`）

- `git tag dsh-harness-v0.1.0 a2a7f58 && git push origin dsh-harness-v0.1.0` → release run **51719938458 success**。
- Release：`https://github.com/guicaiyue/dsh-plugins/releases/tag/dsh-harness-v0.1.0`（非 draft、非 prerelease），资产 3 个：`dsh-harness-0.1.0.tgz`（3651843 B）、`dsh-harness.tgz`（3651843 B）、`SHA256SUMS.txt`（198 B）。
- 真实下载到 `/home/xirizhi/work/tmp/2026-12-25/release-download/`：三个资产均 200；两个 tgz 实测 sha256 均为 `1c349be7a06be3f22dec6df3b3a463b0de03bd7d1e1806214b5b99abf3c0c2b6`，与 `SHA256SUMS.txt` 列出的哈希一致（该文件里路径写作 `build/release/…`，为 job 内 `sha256sum` 原样输出；插件更新器不消费此文件，走 GitHub API 的 `browser_download_url`/size）。
- 真下载安装：`check-tarball-install.mjs --tgz <下载的 dsh-harness-0.1.0.tgz>`（隔离根 `release-download/iso-tb`、端口 13305）→ **90 PASS / 0 FAIL**（8 行 ACTIVE、6 模块、12 页、`/health.version`=0.1.0、`/api/plugin-updater/state` installedVersion=0.1.0、0 console error）。
- 更新路径（真实 GitHub API）：用 `modules/distribution/src/shared/releases.ts` 的 `collectLatestReleases` 跑真实 releases 列表（`gh api` 取，免匿名限流）→ 候选 `version 0.1.0`、`assetName dsh-harness-0.1.0.tgz`、`assetUrl` 为版本化下载地址、`assetSize 3651843`；`compareVersions`：0.0.9→可更新、0.1.0→已最新、0.1.1→不降级；8/8 PASS。升级/回滚/404 的完整路径由本地发布演练 57 PASS 覆盖（本轮 3 次复跑）。

## 未验 / 说明

- 真实 `dsh plugin add <https URL>` 从 GitHub 下载直装未跑（用下载后的 tgz 实装 + 真实 Release 元数据校验代替）；真实 Release 的 `dsh-harness.tgz` 稳定别名仅核对哈希与资产存在。
- `SHA256SUMS.txt` 内是 `build/release/...` 相对路径而非资产名，若外部工具按文件名匹配会不直观；哈希值本身正确。
- CI 日志里 `actions/cache@v4` 等 Node 20 弃用警告与 `go.sum` 缓存警告（无害）。
- 未强推、未删重建标签、未动市场条目/其它 Release。
