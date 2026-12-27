# DSG4 · 阶段 2 试点：插件更新页 + 凭证库页改用共享组件

你是 `pilot` 代理。先读：`docs/plan/dsh-design-system.md` 的「让业务代码直接复用组件」与
阶段 2 退出条件、`docs/plan/design-system/LEDGER.md`、`libs/ui-react/README.md`、
`libs/ui-react/CONTRACTS.md`、`docs/plan/design-system/UIKIT.md`、`docs/plan/design-system/THEME.md`。
阶段 1（全局主题）与组件库（`libs/ui-react`）主体已交付（主题正在 3080 做端到端收尾、组件测试与
boundaries 正在收尾）；你的任务是**只迁移两个试点页面**，
用它们验证共享组件在真实业务里够用，并把重复样式删掉，形成可复用的页面范例。

## 允许写的范围

- `modules/distribution/src/client/**`、`modules/distribution/test/**`、`modules/distribution/README.md`、
  `modules/distribution/AGENTS.md`
- `modules/credentials/src/client/**`、`modules/credentials/test/**`、`modules/credentials/README.md`、
  `modules/credentials/AGENTS.md`
- `docs/plan/design-system/PILOT.md`、`docs/plan/design-system/evidence/pilot/**`

不要改：`libs/ui/**`、`libs/ui-react/**`、`modules/shell/**`、其它模块、`tools/design/**`、
`tools/contract-guard/**`、`packages/dsh-harness/tsdown.client.config.mjs`（外部化清单由 lead 管）。
如果共享组件缺能力/样式：不要自己重造；在 `PILOT.md` 列「缺口清单」并发消息给 lead，
由 lead 转给 uikit/theme 补。

## 做什么

### A. 插件更新页（`modules/distribution`）

1. 用 `@dsh-harness/ui-react` 的组件替换自造控件与皮肤：按钮（更新/检查更新）、状态徽标/提示、
   卡片/列表行、空态、加载态、错误提示（含失败后重试）。
2. 保留全部行为与对外标识：页面 key `plugin-updater`、标签「插件更新」、order 40、根
   `[data-harness-page="distribution:plugin-updater"]` 与 `.dsh-ds`、`data-plugin` / `data-status` /
   `data-plugin-action` 属性、`src/shared/messages.ts` 的 50 个文案键（一个不多一个不少）、
   首次强制检查 + 5 分钟定时 + 可见性静默刷新 + `refresh` 防抖 + 安装中/重启中/失败/完成状态、
   自更新只走 `/api/plugin-updater/update`。
3. 删除重复皮肤：`styles.ts` 里与共享组件/kit 重复的按钮、徽标、卡片、提示皮肤删除或改用共享类；
   只保留页面特有布局（头部、列表间距、响应式）。页面不再需要注入整页样式时，`STYLE_ATTRIBUTE`
   注入/清理可删，但相应测试要同步（见下）。
4. 失败重试：状态检查失败时页面显示可重试的错误提示（共享 Alert + 重试按钮），
   不得只剩一行裸文字；安装失败保留原错误语义。

### B. 凭证库页（`modules/credentials`）

1. 用共享组件替换：输入/搜索、按钮、标签页/分段控件（凭证 / 插件私有状态）、列表行、
   空态、加载、错误提示、对话框（连接设置、新增/编辑记录、删除确认、记录查看）、危险操作确认。
   弹窗行为以 `libs/ui-react` 的 Dialog 为准：焦点进入与恢复、Tab 循环、Esc 关闭、点遮罩关闭规则、
   `aria-modal`/标题关联、错误关联（`aria-invalid`/`aria-describedby`）、提交中禁用、失败提示。
2. 保留全部行为与对外标识：页面 key `credentials-vaultwarden`、根
   `[data-harness-page="credentials:credentials-vaultwarden"]` 与 `.dsh-ds`、所有路由/API 调用、
   凭证脱敏与内存擦除语义、local/vaultwarden 后端切换、并发/冲突处理、删除确认流程、
   文案键与 locale。**不得把任何密钥写进 DOM 属性、日志或 localStorage**。
3. 删除重复皮肤：`styles.ts` 中与共享组件/kit 重复的输入、按钮、弹窗、标签页、列表皮肤删除或
   改用共享类；保留凭证库特有布局（工具条、两栏/列表区、滚动区、响应式）。
4. 弹窗内切换主题不关闭弹窗、不丢草稿：切主题只改全局主题；确认对话框/编辑对话框的本地状态
   不得因主题变化重挂载（组件 key 稳定）。

### C. 测试与验证

1. 两个模块的现有测试全部保持通过（`node --test modules/distribution/test`、
   `node --test modules/credentials/test`）。允许更新的只有：因 DOM 结构/类名/样式注入方式
   合法改变而失效的选择器与断言；**不得删除行为断言**，不得放宽错误/焦点/脱敏/并发断言。
   新增至少：更新页失败重试、凭证删除确认焦点恢复、Esc、错误关联、提交中禁用的测试。
2. `pnpm -s nx run mod-distribution:verify`、`pnpm -s nx run mod-credentials:verify`、
   `pnpm -s nx run mod-distribution:lint:design`、`pnpm -s nx run mod-credentials:lint:design`。
   design lint 若因你删了旧类名/基线条目报警，按 lint 规则处理（基线只许减，不许加新例外；
   需要改 `design/lint-baseline.json` 时先告诉 lead，不直接放宽）。
3. 构建与 3080 实测：`node tools/harness-manifest/build.mjs`（宿主 TMPDIR=~/.cache/tmp），
   在 3080 用浏览器工具（`tools/design/system/lib/browser.mjs` 或自写 Playwright 脚本）截图核对：
   插件更新页（有更新/无更新/检查失败三态可用 mock 或路由拦截）、凭证库页（空态、连接设置弹窗、
   新增记录弹窗、删除确认、提交中/错误态）；分别在三套设计 × 浅/深色下看代表元素计算样式与
   设计变量一致。证据存 `docs/plan/design-system/evidence/pilot/**`，截图文件名写清页面/状态/设计/明暗。
4. 首屏/页面块检查：`packages/dsh-harness/dist/client.PluginUpdaterPage.js` 与
   `client.CredentialsPage.js` 仍只从宿主表 `require` 外部依赖（react、react/jsx-runtime、
   `@deepseek-ai/dsh-client-ui-primitives` 等），不得内联第二份 React 实现。
   `@dsh-harness/ui-react` 会被打进页面块（不是 require）；一旦页面块开始 require
   `@deepseek-ai/dsh-client-ui-primitives`，`modules/distribution/test/client-selfcheck.test.mjs`
   与 `modules/credentials/test/credentials.client-selfcheck.test.mjs` 的 fake require 要补上该宿主模块的
   stub（只改假加载器/白名单，不改断言意图）。

## 交付与交接

- 代码：两页迁移完成、重复样式删除、测试通过、3080 截图与计算样式证据。
- `docs/plan/design-system/PILOT.md`：改了什么（文件清单）、用了哪些共享组件、删了哪些重复样式、
  测试命令与结果、3080 证据索引、共享组件缺口清单（若有）、遗留风险。
- 更新 `modules/distribution/{README,AGENTS}.md` 与 `modules/credentials/{README,AGENTS}.md`
  中关于「样式/组件」的过时描述（旧前缀皮肤已删的部分）。
- 走共享任务板：claim → complete，并给 lead 发消息（≤20 行）：改了什么/测试结果/证据路径/缺口。
