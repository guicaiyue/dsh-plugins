---
paths:
  - modules/shell
  - packages/dsh-harness/tests/pages/baseline.json
  - tools/contract-guard/identifiers.json
---

# 驾驶舱页面协议

## 概要
- 驾驶舱在 `modules/shell`：侧栏入口 id `cockpit`（`modules/shell/src/client/cockpit/constants.ts:14`），槽名 `cockpit.page`（`constants.ts:17`），当前标签存 `localStorage['dsh-cockpit:active']`（`constants.ts:20`），三者都冻结在 `tools/contract-guard/identifiers.json`。
- 页面清单**注册表唯一真源**（`modules/shell/src/client/cockpit/pages.ts`）：模块清单 —— 根行 `GET /api/harness/registry` 带回生成的 `MODULES`（各 `modules/*/module.json` 的 `pages`）与 `activeModules`；②运行期 `cockpit.page` 槽 —— 独立插件 `ctx.slots.register({ name: 'cockpit.page', key, order, label }, Component)`。两来源按 key 去重，同 key **插槽/旧插件优先**，再按 `order` → `label` → `key` 排序（`pages.ts:147`）。
- 现役 12 页（`packages/dsh-harness/tests/pages/baseline.json`）：设计系统 5、架构建模 16、Horon 记忆 20、Horon 图谱 22、Horon 配置 25、凭证库 30、Horon 维护 30、审核 31、解剖 32、技能 35、技能预设 36、插件更新 40。
- 旧包删完后 12 页全部来自模块清单；`cockpit.page` 槽只给独立插件作**兼容扩展**：同 key 时注册表页优先（槽页忽略并 warn），模块停用后其声明的 key 的槽页被屏蔽，其它扩展 key 照常显示。
- 未装某个模块时它的页面不出现；功能（工具/路由/设置）仍在，别误判为坏了。

## 踩坑
- 页面插件不要再注册 `sidebar.panellist` / `main`：驾驶舱是唯一入口，重复注册会出现两个入口。
- 页面组件若 portal 到 `document.body`，会掉出 `.dsh-ds` 作用域：portal 根节点要补 `.dsh-ds`（例：`modules/context-domains/src/client/SkillDock.tsx:159` 的 `cdx-dock-pop dsh-ds`）。
- 改页面 key / order 会打破 K13 基线（`baseline.json` 冻结 12 页的 key / 顺序 / 标签）；`order` 相同的两页按 `label` 再按 `key` 兜底排序，新增页要挑空号。

## 关键变更
- 页面登记从「各插件自己注册」改成「模块清单生成 + 插槽双来源」，是为了只保留一个左侧入口并让页面清单可被生成器校验（SH4 双来源）。
