---
paths:
  - modules/shell/src/client/cockpit
  - modules/shell/src/client/NotificationCenterPage.tsx
  - modules/shell/src/client/notifications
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

## 用户路径与验收
- 驾驶舱 → 通知中心（`notification-center`，order 41）：支持测试通知和 Archify 出图通知。连续发送时 `shell.overlay` 右下角逐条倒计时 3 秒，切页不重置。点击仅该条已读并立即收起，超时仍未读。非空会话头「项目技能」旁铃铛（`conversation.session.header.utilities`，order -19）打开右上角无遮罩通知列表，支持单条/全部已读和跳转通知中心。按 Esc 或点击外部收起，外部控件首次点击即生效。`notifications/install.tsx` 挂载并清理常驻贡献。
- 首次收到图摘要不补历史，按项目、图和生成时间去重。短提醒、铃铛、通知记录点正文只标已读；出图通知的「跳转」同时标已读并打开对应图，已读后仍可跳转。见 `notifications/store.ts`、`modules/shell/test/notification-dock.test.mjs`。
- 「通知记录」按日分组，可筛未读。「定制规则」关闭短提醒后新消息仅记录并更新角标。「报表表盘」显示总数、未读、短提醒、7/14 天趋势和已读率。`notifications/store.ts` 在当前浏览器同源 `dsh-harness:notification-center:v1` 保存规则和最近 500 条，不跨设备同步。验收见 `pages.spec.mjs`「通知中心」和 `notifications.test.mjs`。
- 驾驶舱 → 设计系统：首次页面脚本请求中断后，无需刷新即可看到设计系统（`packages/dsh-harness/tests/pages/pages.spec.mjs`「设计系统脚本首次请求中断后自动恢复」）。`page-host.tsx` 仅对脚本传输错误自动重试四次，持续失败时显示原错误和刷新提示；卸载时取消待执行的重试。

## 踩坑
- `comparePages` 先按 order 升序，再按 key 排序。凭证库与 Horon 维护同为 30，`credentials-vaultwarden` 排在 `horon-maintenance` 前（后者已被 `dsh-horon` 收纳，不出现在顶层标签栏）。标签翻译与顺序无关。
- 新增页面后运行 `pnpm -s nx run workspace-tools:pages`。`tools/harness-manifest/pages-check.mjs` 静态比对清单、`page-catalog.mjs` 与 `baseline.json`，生成清单时不会代写 K13 实测基线。
- K13 `page-catalog.mjs` 的 `isPresetSubpage` 必须与 `CockpitPanel.tsx` 的 `PRESET_MANAGEMENT_KEYS` 对齐，不能按「同模块且不等于 Preset 主 key」判断：否则同模块的顶层新页会被误判成 Preset 子视图、K13 不去点它的顶层标签。

## 关键变更
`7510773` 改用 key 作次排序字段，避免不同语言环境产生不同顺序。`cd7bfc9` 让注册表优先，防止停用模块后旧槽页重新出现。
