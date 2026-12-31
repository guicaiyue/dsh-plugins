---
paths:
  - modules
  - libs
  - packages/dsh-harness
  - tools/contract-guard/identifiers.json
---

# 模块、宿主行与页面对照

## 概要
装配包 `packages/dsh-harness` 提供根行 `dsh-harness` 和浏览器入口 `dsh-harness/client`。按下表的模块名进入 `modules/<id>/module.json` 查 `hostRows[].entry` 与 `pages[].component`，验证项目名为 `mod-<id>`。

| 模块 | 宿主行 | 页面 key |
| --- | --- | --- |
| shell | harness-shell、harness-leftpanel | design-system、gitnexus-watch |
| archify | harness-archify | archify-projects |
| memory | harness-memory | dsh-horon、horon-graph、horon-settings、horon-maintenance、horon-review、horon-dissection |
| credentials | harness-credentials | credentials-vaultwarden |
| distribution | harness-distribution | plugin-updater |
| context-domains | harness-context | context-domains、context-domains-presets、context-domains-agents、session-observe |

共享能力按目录找。`libs/kernel/src` 提供行状态、数据目录、原子写、路由鉴权和追踪，`libs/dsh-api` 放宿主接口清单，`libs/ui` 生成主题与陈列数据，`libs/ui-react` 提供生产组件。

## 踩坑
- 区分模块 id、宿主行 id 与页面 key。比如「环境管理」页（key `context-domains`）对应 `harness-context`，在注册表的 `activeModules` 里要查 `context-domains`。行状态判断见 [装配](../workspace/assembly.md)。
- 旧插件名仍出现在路由、存储键和页面 key 中。迁移对照见 `docs/migration-from-eight-plugins.md`，改名之前先查 `tools/contract-guard/identifiers.json`。

## 关键变更
八个旧插件的代码已并入六个模块。旧包与新目录对照见根 `README.md:3-16`。
