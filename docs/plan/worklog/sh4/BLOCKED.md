# SH4 · BLOCKED（需要任务书之外的人处理）

## 1. 基线要重录（`tools/baseline/**` 属主会话）

`dsh-harness` 测试数 16 → 27（新增 `packages/dsh-harness/test/entry.test.mjs` 13 条）；`mod-shell` 仍 101。
`pnpm agent:verify` 通过并提示：

```
package      dsh-harness  — tests=27 · 基线 16，+11（基线可更新）
baseline     [info] tools/baseline/verify-baseline.json — 当前实际合计 1147 · 基线文件记的是 1136
```

按 M2-RULES，`tools/baseline/**` 归主会话，SH4 没跑 `record.mjs`。

## 2. `dsh-api` 接口清单：源码行号对齐了，但改动 SH4 的两处文件会再漂（`libs/dsh-api/**` 只读）

`libs/dsh-api/api-inventory.json` 记录 `file:line`。SH4 把新逻辑放到新文件/文件尾部，
**刻意保持**了 `modules/shell/src/client/cockpit/install.ts` 里 `slots.inject('main'/'sidebar.panellist')`
的原有行号（115/118、132/135）与 `modules/shell/src/client/leftpanel/mount.ts` 的 `layout` 行号（78），
所以 `node libs/dsh-api/scripts/inventory.mjs --check` 现在绿（130 uses / 54 names）。
**后续任何人在这些行之前增删代码都要重跑**：

```bash
node libs/dsh-api/scripts/inventory.mjs --write
```

若主会话合并时 rebase 改了行号，请以 --write 重生成，不要手改清单。

## 3. `tools/depcruise.config.mjs` 的 host 规则把任意 `lib/` 目录都当宿主层（tools/** 只读，未改）

`client-not-to-host` / `host-not-to-client` 的路径正则含 `(^|/)(src/host|lib)/`。任务书建议入口拆分放
`src/client/lib/`，但那个目录会命中 `/lib/` 规则，被误判成宿主层（12 条 dependency violations）。
SH4 没动 `tools/**`，把入口拆分目录改名成 `packages/dsh-harness/src/client/entry/` 绕开，`workspace-tools:deps`
已绿。建议把规则收窄为 `(^|/)(src/host|src/lib)/` 之类（不改也不影响 SH4）。

## 4. 隔离实测里的两处环境事实（不是 bug，写清以免误读）

- **新隔离 home 的 onboarding 弹窗**：DSH web 新 profile 会弹「开始使用」（登录 / 添加 API Key）。
  SH4 沿用 SH2/SH3 的做法，在用户层补丁里写 `ui-settings-general.welcomeNoticeVersion` 把它压掉，
  否则侧栏面板区域不渲染。补丁在 `isolated-dsh.mjs` 的 `WELCOME_PATCH`。
- **根行关掉时 `dsh-harness/client.js` 仍在 DSH 的合批预载 URL 里**（客户端模块图按**包**算，不按行）：
  它只是被下载，**不生效**（无驾驶舱 style / 面板 / 左侧面板注入 / 侧栏入口），页面块一个都不请求。
  验收按「界面全消失、块不请求、0 error」验，不按「不下载入口」验。

无其它阻塞。
