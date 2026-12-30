---
paths:
  - modules/shell/src/client/cockpit
  - modules/shell/test/shell.cockpit.test.mjs
  - packages/dsh-harness/src/client/entry
  - packages/dsh-harness/tests/pages
  - libs/kernel/src/registry-payload.ts
  - tools/harness-manifest/pages-check.mjs
---

# 驾驶舱缺页、重名与排序

## 概要
- `modules/shell/src/client/cockpit/constants.ts:14-20` 定义侧栏入口 `cockpit`、页面槽 `cockpit.page` 和当前页存储键 `dsh-cockpit:active`。`pages.ts` 的 `resolveActiveKey` 在原页面消失时选第一项，空列表返回 null。
- 缺页先对照 `GET /api/harness/registry` 的 `modules[].pages` 和 `activeModules`。浏览器入口先安装各模块的非页面贡献，再查根行、按活跃模块注册页面（`packages/dsh-harness/src/client/entry/apply.ts:147-190`）。标签栏复用 `libs/kernel/src/registry-payload.ts` 的 `activePagesOf`，但 `CockpitPanel.tsx:45-72` 的 `presentedPages` 再过滤一层：memory 页只留 `dsh-horon`；`context-domains-agents` 存在时，`context-domains` 与 `context-domains-presets`（`PRESET_MANAGEMENT_KEYS`，`CockpitPanel.tsx:46`）折叠进「Preset」子视图，旧存储 key 映射到父标签；同模块的 `session-observe`（会话观测，order 38）不在该集合里，是顶层标签（`modules/context-domains/module.json:37`）。
- `pages.ts` 的 `mergePageSources` 保留注册表页。兼容槽只可补充清单未声明的 key。活跃模块同名冲突记 `registry-wins-over-slot`，停用模块同名残留记 `inactive-module`，两种槽页都被过滤。

## 踩坑
- `comparePages` 先按 order 升序，再按 key 排序。凭证库与 Horon 维护同为 30，`credentials-vaultwarden` 排在 `horon-maintenance` 前（后者已被 `dsh-horon` 收纳，不出现在顶层标签栏）。标签翻译与顺序无关。
- 新增页面后运行 `pnpm -s nx run workspace-tools:pages`。`tools/harness-manifest/pages-check.mjs` 静态比对清单、`page-catalog.mjs` 与 `baseline.json`，生成清单时不会代写 K13 实测基线。
- K13 `page-catalog.mjs` 的 `isPresetSubpage` 必须与 `CockpitPanel.tsx` 的 `PRESET_MANAGEMENT_KEYS` 对齐，不能按「同模块且不等于 Preset 主 key」判断：否则同模块的顶层新页会被误判成 Preset 子视图、K13 不去点它的顶层标签。

## 关键变更
`7510773` 改用 key 作次排序字段，避免不同语言环境产生不同顺序。`cd7bfc9` 让注册表优先，防止停用模块后旧槽页重新出现。
