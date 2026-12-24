---
paths:
  - modules/distribution
  - modules/credentials
---

# 更新器与凭证（模块 `distribution` / `credentials`）

## 概要
**`modules/distribution`**（`mod-distribution`，宿主行 `harness-distribution`）
- 只做**自更新**：受管条目只有合包 `dsh-harness`（`src/host/config.ts:5-27`），其它条目被忽略并 warn。
- 路由 `/api/plugin-updater/state`、`/update`（`src/shared/constants.ts:16,19`）、工具 `plugin_updater`（`constants.ts:22`）、页面 `plugin-updater`。
- 安装目标只认版本化资产 `dsh-harness-<version>.tgz`（标签前缀 `dsh-harness-v`），稳定别名 `dsh-harness.tgz` 不是安装目标。`installBundle` 把可预期拒绝折成结果（`application: 'failed'` + `error`），更新链路按结果判失败。

**`modules/credentials`**（`mod-credentials`，宿主行 `harness-credentials`）
- 常开门面行占住 `credentials` 服务名，按行配置 `backend` 切后端：默认 `local`（`src/host/index.ts:31`）用 DSH 内置 `LocalCredentialProvider`（`$DSH_HOME/.credentials.yaml`）；显式 `backend: vaultwarden` 且 `serverUrl` / `account` / `password` 齐全才切——「Vaultwarden 默认关」的口径。
- 行配置四个字段全 `.volatile()`，改配置不重启这一行（`src/host/index.ts:41,80`）；Vaultwarden 数据目录 `$DSH_HOME/state/credentials-vaultwarden/`（`src/host/lib/config.ts:104`），旧 `.credentials.yaml` 只读迁移。
- bundle 补丁用 `disableRows` 停用内置 `credentials` 行，用户层不写 `disabled: true`。

## 踩坑
- 回退 Vaultwarden：把 `backend` 改回 `local`（或删掉那三个字段）即可，行本身常开；旧「停用/卸载整个 bundle」的说法属于旧包形态。
- 更新器按稳定别名装会被判 `already-installed`：始终用版本化 URL。
- 凭证只支持 PBKDF2-HMAC-SHA256（KDF type 0），不支持 Argon2id（`src/host/lib/crypto/kdf.ts:4`）。
- 密码明文在 profile 的 `cordis.patch.yml`，`--dump-config` 可见。

## 关键变更
- 更新器从「管理八个插件」收敛成「只更新本合包」；凭证从「替换 provider 的独立插件」变成「常开门面行 + 可切后端」，回退语义唯一。
