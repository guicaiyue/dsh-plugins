---
paths:
  - modules
  - libs
  - packages/dsh-harness
  - packages/dsh-mobile-plugin
---

# 插件清单（合包现状）

## 概要
装配包 `dsh-harness`（`packages/dsh-harness`，`dsh.bundle.patch` = `cordis.patch.yml`）把六个模块的宿主行插进 DSH 并登记页面；Nx 项目名均为 `mod-<id>`；清单是 `modules/*/module.json`，页面/行状态读根行 `GET /api/harness/registry`（`packages/dsh-harness/src/index.ts:6`）。

| 模块 | 宿主行 | 驾驶舱页 |
| --- | --- | --- |
| `modules/shell` | `harness-shell`、`harness-leftpanel` | `design-system` |
| `modules/archify` | `harness-archify` | `archify-projects` |
| `modules/memory` | `harness-memory` | 六页（见 `horon.md`） |
| `modules/credentials` | `harness-credentials` | `credentials-vaultwarden` |
| `modules/distribution` | `harness-distribution` | `plugin-updater` |
| `modules/context-domains` | `harness-context` | `context-domains`、`context-domains-presets` |

- 页面 order 与排序见 `cockpit-pages.md`，各模块详情见同目录叶子。
- archify 的台账 / preset / skill 隔离见 `archify.md`。
- 共享库（`type:shared`）：`libs/kernel`、`libs/dsh-api`、`libs/ui`。
- 独立可装的只有手机宿主插件 `packages/dsh-mobile-plugin`（页面走 `cockpit.page` 槽），配套 `apps/*`、`tailcat-host/` 与 `protocol` 等共享包。
- 对外标识契约冻结在 `tools/contract-guard/identifiers.json`（改完跑 `contract-guard:verify`）。

## 踩坑
- 模块之间、模块与独立插件包之间不能互相 import；共享逻辑放 `libs/`。
- `dsh-mobile-plugin` 是宿主插件，不是手机 App；App 是 `apps/mobile` 的 APK（`mobile/apk.md`）。
- 改 `module.json` 后要重生成装配产物（`nx run dsh-harness:manifest:write`），否则补丁行与页面清单还是旧的。

## 关键变更
- 八个独立插件合并成一个装配包 + 六个模块；旧包在 SH5 / OLD3 / CR2 / ME4 逐个删除（行 id 对照见 `AGENTS.md`）。
