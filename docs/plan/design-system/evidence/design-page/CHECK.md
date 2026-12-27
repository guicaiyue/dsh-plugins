# DSG5 核对摘要（设计系统页四视图 + 资料库 + 沙箱）

时间：2026-12-26 18:30–18:55 CST；3080 测试台 `main @ 5df8818` 工作树（未提交）。
报告：`verify/report.json`（197/197 通过；`fingerprintStable: true`）。
脚本：`node docs/plan/design-system/evidence/design-page/verify.mjs`。

## 命令与结果

| 命令 | 结果 |
| --- | --- |
| `node tools/harness-manifest/build.mjs`（`TMPDIR=~/.cache/tmp`） | OK；`client.js` 479,011 B、`client.DesignSystemPage.js` 283,690 B、`client.src.js` 54,593 B |
| `node --test modules/shell/test` | **161 / 161** 通过 |
| `pnpm -s nx run mod-shell:verify` | 退出 0（typecheck + 测试） |
| `node tools/design/cli.mjs lint --project modules/shell --fail` | 退出 0；`{"type":"baseline","status":"ok","baselineTotal":0,"currentTotal":0}` |
| `node tools/design/system/run-cases.mjs --out /tmp/dsg5-cases` | **3 / 3**（stage0 回归：业务页直达、设计页、设置行） |
| `node tools/design/system/inventory.mjs --check` | 退出 0（usage `4447765b…`、catalog `903e4dfe…`） |
| `node docs/plan/design-system/evidence/design-page/verify.mjs` | **197 / 197**；24 张截图 |

## 覆盖点（对应 `report.json` 的 checks）

- 首屏：根标记 / 四标签 / 默认主题视图 / `[data-dsh-theme-row="page"]` / 页样式与基础样式存在；
  **首屏 0 个资料库请求**（`firstScreen.noLibraryRequests: []`）。
- 四视图 1440×900 与 390×844 截图；组件视图契约行 51、规范 15 规则 / 20 角色 / 6 模式 / 8 契约缺口；
  资料库首载只 1 个 `/list?offset=0&limit=24`，不预取 `/get`、`/preview`。
- 三设计 × 浅/深色：`data-current-*`、`data-preview-*`、计算 `--bg/--text/--accent`、
  `[data-token-name="--bg"]`、`html[data-ds-design]`、localStorage 与 `expectedDesign().roles` 比对。
- 局部试色：只改预览；应用后才写全局与存储，出现「已应用」，按钮禁用；恢复 stone/浅色。
- 资料库：标签筛选 `/list?tag=…`、搜索 `/list?q=…`、选中 `/get?id=…`（不自动预览）、
  「加载预览」`/preview?id=…`；切走再切回保留列表。
- 沙箱：`sandbox="allow-scripts"`（无 `allow-same-origin`）、srcdoc 含 CSP 与 `html:root{--ui-*}`；
  探针 `origin:'null'`、`localStorage` 抛 `SecurityError`、`fetch` 被 CSP 拦、`window.open` 为 `null`、
  `window.top.location` 读抛 `SecurityError`；外部请求/响应/失败、弹窗均为 0；主框架导航数不变。
- 503 降级：伪造 `/preview` 503 → 旧 iframe 移除、显示「预览读取失败」+ `authentication unavailable`、
  重试按钮恢复 iframe。
- 未授权：真实无凭据 `POST /create` → 401 `unauthorized`；页面内伪造 401 → 表单保留、
  草稿保留、提示含「未授权」「登录凭据」、无新条目；再次提交成功。
- 个人条目：新建 rev1 / 未审只展示源码且脚本未执行 / 编辑 rev+1 /
  更新 409 → 冲突文案 + 草稿保留 +「刷新版本并重试」成功 /「放弃」关表单且不改库 /
  删除需勾选确认 → 撤销横幅 → 撤销同 id 重建（rev 删除前+2） / 删除 409 → 「未删除…」并重读详情；
  临时条目已从 UI 删除，记录文件用 `docker exec dsh-dev rm -f` 清理；`userRecords: 0`、`visibleTotal: 974`。
- 控制台：`unexpectedConsole: []`（只允许伪造 401/409/503、沙箱 CSP/allow-popups 拦截、
  以及 Chromium 对 `navigate-to` 的无害告警）。

## 截图（`verify/`，24 张）

`view-theme-1440.png`、`view-components-1440.png`、`view-library-1440.png`、`view-spec-1440.png`、
`view-theme-390.png`、`view-components-390.png`、`view-library-390.png`、`view-spec-390.png`、
`design-stone-light.png`、`design-stone-dark.png`、`design-paper-light.png`、`design-paper-dark.png`、
`design-mist-light.png`、`design-mist-dark.png`、`theme-local-preview-paper.png`、
`library-tag-filter.png`、`library-search.png`、`library-detail.png`、`library-sandbox-preview.png`、
`library-preview-503.png`、`library-create-401.png`、`library-unreviewed-source.png`、
`library-edit-conflict.png`、`library-undo-banner.png`。

## 未做 / 限制

- `/import` 旧库没有页面入口（宿主与 `design_library` 工具可用）。
- 401/409/503 的页面行为用 Playwright `context.route` 在 HTTP 边界伪造；真实 401 另用无凭据探针，
  真实 409/503 宿主分支在 `design-library.*.test.mjs`。
- 宿主 CSP 含 Chromium 不支持的 `navigate-to`，控制台一条无害告警（改它需动 `src/host/**`，不在范围）。
- jsdom 夹具提供 `@deepseek-ai/dsh-client-ui-primitives` 桩；真实行为以 3080 证据为准。
- e2e 需 3080 测试台与 `docker exec dsh-dev` 可用；不进 `node --test`。
- 390px 未写横向溢出自动断言（截图目检）。
- usage 过期态由 jsdom 注入 `Date.now` 验证；3080 只验证正常态。
