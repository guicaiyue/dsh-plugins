---
paths:
  - modules/distribution
  - modules/credentials
---

# 自更新判错与凭证回退

## 概要
**自更新**（`modules/distribution`）
- `src/host/config.ts` 仅管理 `dsh-harness`。用 `/api/plugin-updater/state?refresh=1` 强制检查，`POST /api/plugin-updater/update` 触发安装，工具名 `plugin_updater`（`src/shared/constants.ts:15-22`）。
- 版本标签下优先选 `dsh-harness-<version>.tgz`，缺失时解析器仍接受稳定别名（`src/shared/releases.ts:100-114`）。发布时必须提供两份资产，见[发布规则](../workspace/release.md)。
- `src/host/updater.ts:389-447` 拒绝覆盖本地路径安装，更新已装包时保留启停状态。`installFailureOf` 检查结果中的 failed、cancelled 或缺 application 却带错误对象的情况（同文件 183-203 行）。

**凭证**（`modules/credentials`）
- `module.json` 用 `disableRows` 停用内置行，由 `harness-credentials` 提供 `credentials` 服务。默认 local 读写 `$DSH_HOME/.credentials.yaml`。选择 vaultwarden 还需 serverUrl、account、password（`src/host/backends.ts:121-132`）。
- `src/host/index.ts:41-46,77-82` 将四项配置声明为 volatile，监听变更并让门面切换后端。两端记录空间独立。

## 踩坑
- 用 `dsh plugin add <本地 tgz>` 或 `link:` 安装会把 profile 依赖写成 `file:`/`link:`，Updater 判 `status: local` 并拒绝覆盖（`updater.ts` 的 local 分支）。宿主机要保留自更新能力时改用 `pnpm ship:host`（装本地包但把依赖恢复为 Release URL，见 [发布](../workspace/release.md)）。
- 安装调用正常返回也可能失败。HTTP 响应看 `ok` 和 `value.results` 的逐项状态（`modules/distribution/src/host/http.ts:109-111`）。
- 回退请设置 `backend: local`。只删连接字段会使 Vaultwarden 初始化失败。热切换失败保留原后端并记录 `backendError`，冷启动无后端时报告 `CREDENTIALS_NO_BACKEND`。仅停用门面行会让补丁仍禁用内置行。
- profile 的 password 会出现在 `dsh --dump-config` 输出中，排障分享前先脱敏（`modules/credentials/README.md:75-76`）。

## 关键变更
`7033be6` 引入常开门面。`modules/credentials/src/host/facade.ts:4-17,178-215` 将写入和切换串行化，先换委托再释放旧后端，避免处理中途失去 provider。
