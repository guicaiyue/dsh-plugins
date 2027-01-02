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
- 3080 只作 main 联调，`pnpm integrate` 验证并快进后默认同步；单独 `pnpm dev:3080` 重建并探测，纯前端可加 `--no-restart`。不能用共享环境替代候选验证。

## 用户路径与验收
- 主检出干净 main、锁定 Horon 资产已组装、Linux `flock`、systemd 用户会话、Git/gh 可用 → `pnpm ship --dry-run` 预览本地计划；正式 `pnpm ship` 由独立 unit 执行。核对生成物和精确合入回执（无有效回执补跑全部项目），只提交 patch 版本变化，`release:preflight` 再检查生成物、标签、打包、布局、资产。单独预检加 `--verify` 与 CI 一样传 `--all-projects --head`。
- `tools/release/ship.mjs` 原子推送 main 和单个新标签，安装本地包，不等 CI。`pnpm ship:status [--json]` 查共用 Git 目录 `dsh-ship/latest.json`：宿主 `live` 与 GitHub `published` 分开，最终 `phase=published` 要求二者均成功，核对 tag、提交、CI 和三个资产（可用时比摘要）。同一提交 `pnpm ship:resume` 续办，已完成的推送/安装不重做；需要修代码的 CI 失败改完另发新版。任务日志 `journalctl --user -u dsh-harness-ship`。
- `pnpm ship:host --dry-run --tgz <包>` 查看原因。`lib/restart-policy.mjs` 比对已安装包与实际 tarball；宿主文件、资产、补丁或清单配置变化、比较不确定、服务不健康等才重启。仅标准浏览器入口/分块、根 README、版本变化免重启，检查安装版本、来源与注册表，分块单改时必要时更新入口文件时间标记，刷新页面。`--restart` 强制重启；`--no-restart` 需要重启则安装前拒绝。`pnpm ship --no-restart` 还会在推送前检查，确认后 `pnpm ship:resume --restart`。
- 不能打断会话但允许先发 GitHub：`pnpm ship --defer-restart`。无需重启照常安装；需要重启时不写 profile，CI 成功后 `phase=awaiting-restart`、`host=deferred`。保留 main 提交与原包，普通续办不授权，明确允许后 `pnpm ship:resume --restart` 核对远端标签和包摘要再装。不检测会话空闲，不自动恢复会话。
- `release.yml` 与主线并行打包、布局和实包冒烟。发布前 `tools/release/verify-main.mjs` 只复用本仓同 SHA 的 `verify.yml` main push 成功运行及其当次全量步骤；失败阻断，手动触发、取消、无匹配、接口异常或等待约四分钟仍未完成则自行全量验证。
- 隔离验收：`node --test tools/harness-manifest/test/{ship,restart-policy,release-fast,release-verification}.test.mjs`，使用临时 Git 远端、模拟 CI 和宿主，不代表真实发版。

## 踩坑（实测）
- **CI 旧 Horon 检查 `printf | grep -qx` 在 `pipefail` 下 SIGPIPE 误报**：`grep -q` 命中即退，`printf` 非零导致把「有文件」判成「缺文件」（0.1.4/0.1.5 因此废 tag，报缺 `.agents/skills/horon-cli/SKILL.md` 而包其实完整）。现 CI 与本地统一用 `tools/release/check-horon-assets.mjs`。
- **本地路径安装锁死自更新**：`dsh plugin add <本地 tgz>` 写 `file:` 依赖，Updater `classifySource` 判 `local` 并拒绝覆盖。`ship:host` 先用本地包安装（内容进 CAS store），再改 `package.json`/lockfile 为版本化 URL（`.tgz` 结尾才判 `release`），并用 `node:sqlite` 在 `<pnpm store path>/index.db` 的 `package_index` 复制一行 `<sha512 integrity>\t<url>`（同 integrity 同内容），跑 `pnpm install --offline --frozen-lockfile --ignore-scripts` 自洽验证。纯函数在 `tools/release/lib/profile-install.mjs`。
- **本机 pnpm 下不动 GitHub tarball**：`github.com` 直连 DNS 部分 IP 超时（时通时不通），pnpm 12 下载器直连与走 `127.0.0.1:7897` 代理都多次超时；`api.github.com` 直连通但 asset 下载慢（约 115KB/s）。所以宿主机优先本地包，别用 URL 硬下。
- **重启监督不能在 dsh 会话子进程里跑**：`restart dsh.service` 会连带杀掉同 cgroup 的 supervisor（只留半行日志）。`ship:host` 用 `systemd-run --user --unit=dsh-ship-<ts> --collect` 独立 unit 执行，核对 service active → 匿名 `GET /api/harness/registry` 200 → journal 抓本次 token 换 cookie → `/api/plugin-updater/state` 版本与 `sourceKind`；超时恢复 profile 的 `package.json`/`pnpm-lock.yaml` 备份、离线 `pnpm install` 并回滚重启。结果在 `/tmp/dsh-ship-<ts>.{json,log}`。
- **子进程 node/pnpm 环境**：`~/.local/bin/node` 是 mise 包装器，`HOME` 换到无信任目录会报 `mise ... not trusted`；脚本一律用 `process.execPath` 放 `PATH` 最前，并清掉代理环境变量。

## 重型验收与基线
- `release:tarball-check`（13233 隔离全页面）：本机固有 **11 项失败**（隔离环境 Horon `uv pip sync` 失败导致图谱/审核/解剖 503、设计系统与旧技能迁移页文案断言、session-observe 入口点击超时），官方 0.1.3 tarball 对照同样 11 项失败。日常发版不必本地跑。`release:pack` 会清空 `build/release/`（含 `tarball-evidence`）。
- 实测（2027-01-01）：`dev:3080` 重启 3.9s / 不重启 0.9s（容器 `StartedAt` 不变）；`ship:host` 在隔离 `dsh-ship-test.service`（13091）0.1.3→0.1.6 含重启核验 4.7s；跨版本失败回滚退回旧包与 URL 正确（退出码 1）。
