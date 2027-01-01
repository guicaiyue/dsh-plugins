---
paths:
  - .github/workflows/release.yml
  - tools/release
  - tools/dev/sync-3080.mjs
  - tools/harness-manifest/assemble-horon.mjs
  - packages/dsh-harness/package.json
  - docs/migration-from-eight-plugins.md
---

# 发布与上线（3080 联调 / GitHub Release / 13080 宿主机）

## 概要（2027-01 确认「本地包先上、CI 异步发」）
- 只发 `dsh-harness` 到 GitHub Release；标签 `dsh-harness-v<version>` 必须等于 `packages/dsh-harness/package.json` version（`release.yml` 只认它）。发坏 bump 新版，**不删/不复用旧 tag**。
- 同一 commit 本地 `release:pack` 与 CI Release tarball 字节一致（npm pack 可重现，sha256 相同）。
- 快速链路：
  1. `pnpm dev:3080`：主检出构建 + 重启 3080 容器 + `/health`、首页、client.js 冒烟（实测约 4s）。纯前端加 `-- --no-restart`（约 1s 不重启容器，刷新页面即可）。3080 link 主检出，worktree 改动须先合 main；3080 只作联调，不当候选验收证据（用 `verify:candidate` / CI）。
  2. `pnpm release:preflight`（bump 并提交后）：check-tag + Git 干净/旧 tag 守卫 + `release:pack` + `release:probe` + `check-horon-assets.mjs`（与 CI 同脚本），实测约 4.6 秒。全量 `agent:verify` 和浏览器冒烟交给 CI 异步跑；本地加 `--verify` 才重跑。
  3. `pnpm ship:host`：本地 tarball 离线装进宿主 `web` profile、保留 Release URL 身份，经 `systemd-run` 独立 unit 重启 `dsh.service` 并核验 Updater `installedVersion`/`sourceKind: release`（实测含重启约 5s，失败自动回滚）。纯前端加 `-- --no-restart`。
  4. `git tag dsh-harness-vX.Y.Z && git push origin main && git push origin dsh-harness-vX.Y.Z`：CI 后台建 Release，不阻塞宿主机。

## 踩坑（实测）
- **CI 旧 Horon 检查 `printf | grep -qx` 在 `pipefail` 下 SIGPIPE 误报**：`grep -q` 命中即退，`printf` 非零导致把「有文件」判成「缺文件」（0.1.4/0.1.5 因此废 tag，报缺 `.agents/skills/horon-cli/SKILL.md` 而包其实完整）。现 CI 与本地统一用 `tools/release/check-horon-assets.mjs`。
- **本地路径安装锁死自更新**：`dsh plugin add <本地 tgz>` 写 `file:` 依赖，Updater `classifySource` 判 `local` 并拒绝覆盖。`ship:host` 先用本地包安装（内容进 CAS store），再改 `package.json`/lockfile 为版本化 URL（`.tgz` 结尾才判 `release`），并用 `node:sqlite` 在 `<pnpm store path>/index.db` 的 `package_index` 复制一行 `<sha512 integrity>\t<url>`（同 integrity 同内容），跑 `pnpm install --offline --frozen-lockfile --ignore-scripts` 自洽验证。纯函数在 `tools/release/lib/profile-install.mjs`。
- **本机 pnpm 下不动 GitHub tarball**：`github.com` 直连 DNS 部分 IP 超时（时通时不通），pnpm 12 下载器直连与走 `127.0.0.1:7897` 代理都多次超时；`api.github.com` 直连通但 asset 下载慢（约 115KB/s）。所以宿主机优先本地包，别用 URL 硬下。
- **重启监督不能在 dsh 会话子进程里跑**：`restart dsh.service` 会连带杀掉同 cgroup 的 supervisor（只留半行日志）。`ship:host` 用 `systemd-run --user --unit=dsh-ship-<ts> --collect` 独立 unit 执行，核对 service active → 匿名 `GET /api/harness/registry` 200 → journal 抓本次 token 换 cookie → `/api/plugin-updater/state` 版本与 `sourceKind`；超时恢复 profile 的 `package.json`/`pnpm-lock.yaml` 备份、离线 `pnpm install` 并回滚重启。结果在 `/tmp/dsh-ship-<ts>.{json,log}`。
- **子进程 node/pnpm 环境**：`~/.local/bin/node` 是 mise 包装器，`HOME` 换到无信任目录会报 `mise ... not trusted`；脚本一律用 `process.execPath` 放 `PATH` 最前，并清掉代理环境变量。

## 重型验收与基线
- `release:tarball-check`（13233 隔离全页面）：本机固有 **11 项失败**（隔离环境 Horon `uv pip sync` 失败导致图谱/审核/解剖 503、设计系统与旧技能迁移页文案断言、session-observe 入口点击超时），官方 0.1.3 tarball 对照同样 11 项失败。日常发版不必本地跑。`release:pack` 会清空 `build/release/`（含 `tarball-evidence`）。
- 实测（2027-01-01）：`dev:3080` 重启 3.9s / 不重启 0.9s（容器 `StartedAt` 不变）；`ship:host` 在隔离 `dsh-ship-test.service`（13091）0.1.3→0.1.6 含重启核验 4.7s；跨版本失败回滚退回旧包与 URL 正确（退出码 1）。
