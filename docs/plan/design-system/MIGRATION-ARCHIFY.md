# DSG6 · 阶段 4：archify 模块页迁到 `@dsh-harness/ui-react`

- 代理：`migrate-archify`（2026-12-26）；范围：`modules/archify/**`、本文件与
  `docs/plan/design-system/evidence/migrate-archify/**`。
- 状态：**「架构建模」整页（图册 + 工作台 + 三个对话框）迁移完成、旧 `.dap-*` 自造皮肤删除、
  成品预览接入宿主主题、测试全绿、lint 0、3080 证据落盘**；遗留与观察见 §8。

## 0. 结论（TL;DR）

- `src/client/page.tsx` / `src/client/components.tsx` 里的按钮、输入、下拉、文本域、表单字段、
  徽标、状态点、按钮组、页签、卡片、空态、提示条、进度条、转圈、图标按钮、对话框全部换成
  `@dsh-harness/ui-react`。页面根仍是 `className="dap-page dsh-ds"` +
  `data-harness-page="archify:archify-projects"`（K13 稳定锚，`page.tsx` 里同时导出
  `PAGE_ROOT_SELECTOR`）。
- `src/client/styles.ts` **21 609 → 13 394 字节（−38.0%）**：`--dsw-alias-*` 引用 **136 → 0**，
  自造皮肤 `.dap-tab/.dap-input/.dap-textarea/.dap-select/.dap-dialog/.dap-empty/.dap-field/.dap-seg/
  .dap-notice--error/.dap-tag/.dap-chip/.dap-thumbcard/.dap-spinner/.dap-dot` 全删；只留布局类，
  字号/圆角/尺寸只走 `--fs-*` / `--r-*` / `--ctl-*` 与 `--sp-*`。
- 新增 `src/client/preview-theme.ts`：把宿主当前设计 + 明暗同步进**运行中的**成品 iframe
  （`Archify.theme.apply` 或 `data-theme`，再注入 `style[data-dsh-preview-theme]` 的宿主角色变量）；
  不写磁盘上的产物、不覆盖产物自带 `data-preset`、从不在 iframe `src` 上拼 `embed=1`；
  旧产物没有 `apply` 时只翻 `data-theme`，按钮照旧工作（见 §3）。
- 成品模板 `skills/archify/assets/template.html` 只加了一行：把内联的 `theme.apply(t)` 挂到
  `return { toggle: toggle, apply: apply };`（第 5598 行），其余字节未动；`?theme=` 参数与
  anti-flash 脚本原本就在。
- 行为、路由、台账、preset、skill、存储键、locale 键、文案一字未改；`src/host/**`、`src/shared/**`、
  `module.json`、`ArchifyPage.tsx`、`install.ts`、`api.ts`、`panel.tsx`、i18n 文件未动。
- 产物：页面块 `packages/dsh-harness/dist/client.ArchifyPage.js`（73 579 B，内含 ui-react），
  入口块侧共享 `client.src.js`（54 593 B）；**入口 `client.js` 仍只 require react**。
- 3080 证据：**840 项检查 / 50 张截图 / 0 失败 / 0 非预期控制台错误**
  （三套设计 × 明暗 × 13 个状态），见 §6。
- 测试：`tests/**` vitest **255 pass（21 文件）**（原 230 条 / 18 文件，新增 25 条：对话框 10、
  预览主题 7、样式守卫 8；`page.test.tsx` 14 条按共享 DOM 改写）；`test/*.test.mjs` node **18 pass**；
  `mod-archify:verify` 成功（覆盖率 77.91% stmts）；`design lint --project modules/archify` 0。

## 1. 范围与冻结面

**改了的**：

| 文件 | 变化 |
| --- | --- |
| `src/client/page.tsx` | 42 264 → 43 613 B：整页重写为共享组件 + `syncPreviewTheme` 接线；状态机/请求/文案键不变 |
| `src/client/components.tsx` | 17 994 → 16 903 B：三个对话框与 `Chip`/`Dot` 改成共享 `Dialog`/`Button`/`Field`/…；导出名不变 |
| `src/client/styles.ts` | 21 609 → 13 394 B：删自造组件皮肤，只留布局与三个模块特有块（见 §4） |
| `src/client/preview-theme.ts` | **新增** 5 769 B：`readHostAppearance` / `artifactThemeCss` / `syncPreviewTheme` |
| `skills/archify/assets/template.html` | 1 行：`theme` 出口补 `apply`（vendored skill 的**唯一**改动） |
| `vitest.config.ts` | 把 `@deepseek-ai/dsh-client-ui-primitives` 别名到测试桩；`NODE_ENV=test` |
| `tests/support/host-primitives.ts` | **新增**：宿主弹层原语的测试 shim（`useModalLayer` 等，供 ui-react 的 Dialog/Tooltip 用） |
| `tests/component/{page,dialogs,preview-theme,styles}.test.tsx` | 改写 / 新增（见 §5） |
| `test/archify.module.test.mjs` | K13 baseline 选择器改为 `[data-harness-page="archify:archify-projects"]` |
| `README.md` / `AGENTS.md` | 样式口径、测试数、新文件与证据入口（见 §9） |

**没改的**：`src/host/**`、`src/shared/**`、`module.json`、`src/client/{ArchifyPage.tsx,install.ts,
api.ts,panel.tsx,i18n.ts,locale.ts,messages-zh.ts,messages-en.ts}`、`locale/**`、
`skills/archify/**` 除 template 那一行外的全部内容；别的模块、`libs/**`、`tools/**`、
`packages/dsh-harness/**`、`design/**`、其它 `docs/plan/design-system/*.md`。

## 2. 页面与对话框：换成共享组件

| 原来（自造） | 现在（`@dsh-harness/ui-react`） | 保留的钩子 |
| --- | --- | --- |
| `.dap-dialog`（自绘遮罩/标题/底部） | `Dialog`（scrim `.ds-dialog__scrim`、x `.ds-dialog__x`、body `.ds-dialog__body`、foot `.ds-dialog__foot`，`aria-modal` + `aria-labelledby`） | 内容区 `.dap-dialog__stack`、底部备注 `.dap-foot`（角色化：`.dap-foot__note` + `.dap-foot__actions`） |
| 自造按钮 | `Button`（`size="sm"`、`variant="primary|ghost"`、`loading`→`is-loading`+`aria-busy`） | 类名 `.dap-strip__new`、`.dap-inset` 等布局钩子 |
| 自绘输入/文本域/下拉 | `Field` + `Input` / `Textarea` / `Select`（`modalAutofocus`） | `.dap-ask__field`、`.dap-hint` |
| 自造分段控件 | `SegmentedControl size="sm"`（`role="tab"`、`aria-selected`） | — |
| 自造页签条 | `Tabs`（两处：图条 `.dap-strip__tabs`、检查器 `状态 / 提问 N`） | `.dap-tabitem` / `--child` / `--group`、`.dap-tabitem__temp` |
| 自造 chip / 徽标 / 圆点 | `Chip`→`Badge tone="neutral|accent|warn|ok"` + 可选 `.ds-status-dot`；`Dot`→`.ds-status-dot--ok|--warn|--danger` / `.dap-dot--run`（保留脉冲，`prefers-reduced-motion` 关掉） | `.dap-chipdot`、`.dap-dot--run` |
| 自造卡片 / 空态 / 提示条 / 进度 / 转圈 / 图标按钮 | `Card` / `EmptyState` / `StatusAlert tone` / `Progress` / `Spinner` / `IconButton` | `.dap-tile`、`.dap-stat`、`.dap-runbar__*`、`.dap-todos`、`.dap-todo--done|--now`、`.dap-iconbtn` |
| 自造列表（对话框内） | `Button` / `Badge` / 文本 | `.dap-hint`、`.dap-typebar`、`.dap-type-detail`、`.dap-concepts` |

对话框行为按共享 `Dialog` 的语义走，并保留原来的业务口径：

- **新建图**（`size="lg"`）：图型 chip 多选一（`不限` 显示 `renderer.autoHint`，选时序图显示
  `renderer.sequence.fit`）；`概念范围` chip、`目录范围` chip、时效与归属 `SegmentedControl`；
  `出图要求` 字段空时提交按钮禁用；内容未变就点遮罩关（`onPointerDown` 落在遮罩）。
- **设置**：模型 `Select` 第一项是「跟随默认」；块级失败用 `StatusAlert tone="warn"`；
  `保存` 走 `PUT /settings`，保存中禁用底部按钮。
- **新增项目**：两个必填 `Field`；路径为空提交后 `span.ds-field__error[role=alert]` +
  输入框 `aria-invalid="true"` + `aria-describedby` 指到那条错误；提交中 `Dialog` 带
  `aria-busy="true"`、两个按钮禁用、主按钮 `aria-busy="true"` + `.is-loading`，**Esc 被拦**；
  服务端失败时对话框**留在原地**，页面顶部出 `.ds-alert--danger`（`出错了：…`）；
  关闭后焦点回到触发按钮（`Dialog` 的焦点归还）。

## 3. 成品预览（iframe）的主题联动

原来页面只在 `iframe` 的 `src` 上拼 `?theme=<宿主明暗>`，设计切换对预览无效。现在：

1. **`?theme=` 保留**：`ArtifactFrame` 的 `src` 仍是
   `${ROUTES.artifact(htmlPath)}?theme=<readHostAppearance().mode>`——首帧前就定下明暗（模板的
   anti-flash 脚本读参数），永远不拼 `?embed=1`。
2. **`syncPreviewTheme(frame, hostRoot)`**（`load` 后、宿主 `html[data-ds-design]` /
   `body[data-ds-dark-theme]` 变化时、`MutationObserver` 触发）：
   - `readHostAppearance(doc)`：`body[data-ds-dark-theme]` → `dark`，否则 `light`；
     `html[data-ds-design]` 缺省 `stone`。
   - **明暗**：iframe 窗口有 `Archify.theme.apply`（新模板）→ 调它（顺带刷新主题按钮文案与
     `aria-pressed`）；旧产物没有这个出口 → 只 `setAttribute('data-theme', mode)`。
   - **设计**：从宿主页面根读角色变量（`getComputedStyle(hostRoot)`），按
     `ROLE_TO_ARTIFACT` 映射（`--bg→--bg/--mask`、`--bg-elev→--panel`、`--border→--panel-border/--grid`、
     `--border-strong→--canvas-dot/--lane-stroke`、`--text→--text`、`--text-2→--text-muted/--text-faint`、
     `--text-3→--text-dim/--arrow`、`--accent→--arrow-emphasis`、`--bg-menu→--toolbar-*`、
     `--border→--toolbar-border`、`--text→--toolbar-text`、`--bg-hover→--toolbar-hover`），
     写成两条 `html[data-theme="<mode>"]` / `html[data-theme="<mode>"][data-preset]` 规则，注入
     `head > style[data-dsh-preview-theme]`（带 `data-dsh-host-design=<design>`）。
   - 选择器以 `html` 开头：模板的 SVG 导出只收 `svg` / `:root` / `[data-theme` 等开头规则，
     导出文件不会夹带注入样式；导出取当前计算值，所见即所得。
   - 值里出现 `;` `{` `}` 直接丢；跨域/沙箱拿不到 `contentDocument` 时静默跳过（同
     `hideArtifactHeader` 的策略）。
3. **不覆盖 `data-preset`**：图形语言与语义节点色由产物自己决定，宿主只改面色/文字/强调/工具条。
4. 页面组件状态不变：`MutationObserver` 观察 `html` 的 `data-ds-design` 与 `body` 的
   `data-ds-dark-theme`，变化后重新 `syncPreviewTheme`。

## 4. 样式：删皮肤、留布局

- 删：所有组件皮肤（页签、输入、文本域、下拉、对话框、空态、表单字段、分段、错误提示、
  标签、chip、卡片、转圈、圆点）与 `--dsw-alias-*` 变量；字体/圆角/间距不再写死像素。
- 留（布局与模块特有）：
  - 页面骨架 `.dap-page/.dap-head/.dap-scroll/.dap-stats/.dap-grid/.dap-tile*/.dap-chips/.dap-thumbs*`；
  - 工作台 `.dap-wb/.dap-panel/.dap-viewer*/.dap-stage/.dap-frame*/.dap-strip*/.dap-insets/.dap-inset`；
  - 检查器 `.dap-insp/.dap-group*/.dap-todos/.dap-todo*/.dap-runbar*/.dap-qa*/.dap-msg*/.dap-ask*`；
  - 对话框内部布局 `.dap-dialog__stack/.dap-foot*/.dap-type*/.dap-concepts/.dap-hint/.dap-chipdot`；
  - `--ds-card-pad`/`--dot-bg` 两个组件入参变量；`.dap-dot--run` 脉冲动画与
    `@media (prefers-reduced-motion: reduce)` 关闭；
  - `installStyles()` 与 `<style data-plugin="dsh-archify-projects">` 不变。
- 守卫测试 `tests/component/styles.test.tsx`（8 条）：`PAGE_CSS` 无 hex/rgb/hsl、无 `.ds-*`
  外观规则、自定义属性只允许 `--ds-card-pad` / `--dot-bg`、字号圆角只用 `var(--fs-*)` /
  `var(--r-*)`、没有单值 ≥200px 的 `width/min-width/flex-basis`、reduced-motion 块存在、
  `installStyles` 只注入一个 `<style>` 且卸载可摘、`Dot`/`Chip` 输出共享类名。

## 5. 测试

- `tests/component/page.test.tsx`（14）：图册（tile/stat/空态/错误/标签角色）→ 工作台（图条/
  检查器页签按角色取、iframe `src` 解析后 `theme=light`、`?embed` 不出现）→ 预览同步 →
  运行中 RunBar/TodoList → 提问线程。jsdom 里 http(s) iframe 的 `contentDocument.documentElement`
  为 `null`，测试自建 `contentDocument`/`contentWindow` 桩（`document.implementation.createHTMLDocument`）。
- `tests/component/dialogs.test.tsx`（10）：三个对话框的共享 DOM、焦点与 `aria-*`、校验错误
  （`aria-invalid`/`aria-describedby`/`role=alert`）、提交中 `aria-busy` 且 Esc 不关、失败后
  对话框保留、Esc/遮罩关闭与焦点归还。
- `tests/component/preview-theme.test.tsx`（7，**新增**）：`readHostAppearance`；
  `artifactThemeCss` 映射与 `;{}` 注入丢弃、空值返回 `''`；`syncPreviewTheme` 走 `apply` 路径
  （宿主 `--bg/--bg-elev/--text/--accent` → iframe `--bg/--panel/--text/--arrow-emphasis`，
  `data-preset` 不动、`styleCount` 恒 1）；旧产物无 `apply` 的兜底；宿主根为空；页面集成
  （load 后 iframe `data-theme=light` + 注入变量；宿主切暗色 / 换设计后 iframe 跟随且 `src` 不变）。
- `tests/component/styles.test.tsx`（8，**新增**）：见 §4。
- 测试桩：`tests/support/host-primitives.ts` 把 `@deepseek-ai/dsh-client-ui-primitives` 的包根
  转到宿主 `./src/*` 子路径的**真实行为模块**（`useModalLayer` / `focusWithoutRing` /
  `useDismissOnOutsidePointer`），`vitest.config.ts` 别名过去——`@dsh-harness/ui-react` 的
  Dialog/Tooltip 从宿主包根导入，Node 里包根解析到空 `apply`，与 `libs/ui-react` 同一做法。
- 结果：`NODE_ENV=test pnpm exec vitest run modules/archify/tests` → **21 文件 / 255 条全过**；
  `node --test modules/archify/test` → **18 条全过**；`mod-archify:verify`（typecheck + node + vitest
  --coverage）成功，覆盖率 77.91% statements。

## 6. 3080 证据（真实页面 + 真实产物模板）

脚本 `evidence/migrate-archify/capture.mjs`（`--designs stone,mist,paper --modes light,dark` 可裁剪）。
每次会话：新 context → `storeDesign(design)` → 进驾驶舱 `archify-projects` → 全部数据走 route mock：

- `GET /projects` 返回 fixture（`createProject` 构造）：就绪项目（两张默认图 + 3 张自定义图，含
  临时子图与挂在结构图下的子图 + 一条问答）、运行中项目、干净但领域图失败的项目；
  另一轮返回空列表、另一轮返回 503。
- `GET /settings` 返回模型目录（`provider::model` 键）。
- `POST /projects` 按开关挂住（验证 `aria-busy`/Esc 被拦）或放行，再放行成 503 验证失败保留。
- `GET /artifact/<…>` 返回**真实模板**：`localizeTemplate` 用 skill 渲染器同一份英文文案表替掉
  `{{i18n:key}}`、注入 `#archify-i18n-data`，再填 `[VISUAL PRESET]`→`signal-flow`、
  `[PROJECT NAME]`→`演示仓库`；`Archify.theme.apply` 是真的。
- 不读写 `$DSH_HOME/dsh-archify-projects/` 的真实用户数据。

每个 design × mode 断言（`stone` 额外拍对话框；其余设计 6 张）：

| 组 | 断言要点 |
| --- | --- |
| `atlas`（31） | 标记/根类/`data-ds-design`/暗色属性；14 个角色变量逐一等于 `expectedDesign(...).roles`；3 张 tile、4 张 stat 卡；共享组件计数（`.ds-btn/.ds-badge/.ds-card/.ds-icon-btn`）；旧皮肤 15 个选择器全为 0；`.ds-btn--sm` 高度/圆角/字号 = `expectedComponent('…','button','sm')` |
| `wb`（25） | `iframe[src]` 解析出 `theme=<mode>`、无 `embed`；iframe 内 `data-theme=<mode>`、`data-preset=signal-flow` 未被覆盖、`Archify.theme.apply` 是 `function`、`styleCount=1`、`style[data-dsh-host-design]=<design>`、两条 `html[data-theme…]` 规则存在、注入 `--bg` 与宿主一致；iframe 计算值 `--bg/--panel/--text/--arrow-emphasis/--mask` = 设计角色；`.dap-strip [role=tab]`=4、检查器 `[role=tab]`=2（注意 `.dap-viewer` 也带 `.dap-panel`）、`.dap-insets .dap-inset`=1、两条 `a.ds-btn` 外链；旧皮肤 0 |
| `toggle`（7） | 页面 body 切明暗（不重载走同一 iframe）：`data-theme` 翻转、`src` 不变、`data-preset` 不变、暗/浅两套变量各自等于对应模式的设计角色、注入样式切到另一条 `html[data-theme]` |
| `qa`（7） | 提问页签：2 条消息（1 条 `--me`）、2 个气泡、2 个操作按钮、1 个 `.ds-textarea`、空输入时 `发送` 禁用、`aria-selected=true` 在提问页签 |
| `newdiagram`（17） | 标题/`aria-modal`/遮罩/字段/文本域/2 个分段/≥9 chip/4 个 `[role=tab]`/焦点落在文本域；`renderer.autoHint` → 点「时序图」变 `renderer.sequence.fit`；圆角按 kit `--r-lg`；遮罩关闭 |
| `settings`（11） | 标题/字段/1 个 `Select`/无 input·textarea/焦点在下拉/3 个选项（跟随默认 + 2 个模型）/字段 hint 与选中项描述/关闭按钮 |
| `project`（18） | 两个字段与输入焦点；空路径提交 → `role=alert` 文案 `请填写代码库路径`、`aria-invalid=true`、`aria-describedby` 指到 alert；Esc 关闭后焦点回到 `+ 新增项目`；提交中 `aria-busy=true` + 两按钮禁用 + 主按钮 loading + Esc 仍不关；503 后对话框保留、`aria-busy` 清掉、页面 `.ds-alert--danger` 含 `模拟：创建失败` |
| `empty`（5） | 空列表：`.ds-empty` 文案 `还没有项目`、主按钮、旧皮肤 0、角色色仍是设计值 |
| `error`（4） | 503：`.ds-alert--danger` 含 `模拟：台账读取失败`、全局危险提示 1 条、角色色 |
| `running`（13） | 运行中项目：`.dap-runbar` 有 1 个 `Progress` + 1 个 `Spinner`、步骤文案、`33%`、3 条 todo（1 done / 1 now）、未出图时 `.dap-frame .ds-empty`、全局 `Progress`=1 `Spinner`=2 |
| 控制台 | 除两次故意的 503 资源提示（各 1 条）外，`session.consoleErrors` 为空 |

结果：**840 检查全过 / 50 张截图 / 0 失败**（全程 160 s），`result.json` 里记了 `gitHead`（`5df8818`）
与 `designData`、构建产物 sha16：`client.ArchifyPage.js` `46ee4cccbf8ab051`（73 579 B）、
`client.src.js` `75352eb295381b94`（54 593 B）、`client.js` `33d97dbb864b9cd7`（478 702 B）。

截图（`screens/<design>-<mode>/`）：`01-atlas`、`02-workbench`、`03-workbench-qa`、`11-empty`、
`12-error`、`13-running`；`stone` 另有 `04-dialog-new-diagram`、`05-dialog-new-diagram-sequence`、
`06-dialog-settings`、`07-dialog-project`、`08-dialog-project-error`、`09-dialog-project-busy`、
`10-dialog-project-error-server`。

肉眼复核（stone-light 全量 + paper-dark、mist-light 抽查）：图册三 tile + 四 stat 卡、工作台三段式、
预览工具条（Flow / Export / 明暗）与图形在宿主主题下正常；暗色 + paper 时预览随宿主翻转；运行中
RunBar 进度 33% 与 todo 三态；对话框（新建图 / 设置 / 新增项目 / 校验错 / 提交中 / 服务端错）
均为共享组件外观。

## 7. 冻结面逐条核对

| 面 | 现状 |
| --- | --- |
| 页面 key / 标签 / order | `archify-projects` / 「架构建模」 / 16（`module.json` 未动；`test/archify.module.test.mjs` 核对） |
| K13 选择器 | `[data-harness-page="archify:archify-projects"]`（根类仍 `dap-page dsh-ds`；baseline 与 node 测试同步） |
| 路由前缀与前缀路由表 | `/dsh-archify-projects`（`ROUTES` / 分发表未动） |
| 数据目录与台账格式 | `$DSH_HOME/dsh-archify-projects/`（`src/host/**` 未动） |
| preset / skill | `archify-projects`、`archify-projects-ask` / `archify`（未动） |
| 浏览器存储键 | 模板里 4 个 `archify-*` 键未动；模板只加 `theme.apply` 出口 |
| locale / 文案键 | `dsh-archify-projects` 命名空间与全部键未动（`client/*.ts` 未动） |
| 样式注入 | `<style data-plugin="dsh-archify-projects">`（`installStyles()` 未改） |
| 模块钩子类 | `.dap-page/.dap-tile/.dap-wb/.dap-viewer/.dap-strip/.dap-insp/.dap-runbar/.dap-todos/.dap-qa` 等保留（见 §4） |

## 8. 未改 / 遗留与观察

1. **共享层既有不一致（未改）**：kit 的 `.ds-dialog` 圆角取 `--r-lg`，`libs/ui/design/ui-spec.json`
   的 dialog 配方写 `--r-md`（`expectedComponent('…','dialog',…)` 返回 10px，kit 实际 14px）。
   证据里按 kit 实际值断言并写进 `result.json` 的 `notes`；`libs/ui` 不在本代理范围。
2. **预览只改面色/文字/强调/工具条**：`data-preset` 与画布 preset 底色、节点语义色保持产物原样
   （`--canvas` 等未映射）。这是 §3 的刻意选择；若后续要预览整幅画布随宿主底色，扩展
   `ROLE_TO_ARTIFACT` 即可，但先与维护者确认是否要动产物自带图形语言。
3. **`ArtifactFrame` 仍只在 load + 宿主属性变化时同步**：iframe 内用户自己点主题按钮翻转后
   `data-theme` 由模板控制；宿主再切暗色时会被拉回宿主值（预期）。
4. **`.dap-tile` 的 thumb 标签沿用旧逻辑**（临时 / 已就绪两态，不看失败态）：原样保留，未顺手改行为。
5. **`<style>` 注入顺序**：`style[data-dsh-preview-theme]` 追加在 `<head>` 末尾，旧产物若把主题
   规则写在行内 `<style>` 之后也无妨——选择器带 `html[data-theme][data-preset]` 抬了优先级。
6. **测试桩**：`tests/support/host-primitives.ts` 只转出 Dialog/Tooltip 用到的宿主原语
   （清单保持最小，加一个宿主 import 就加一行并跑组件测试）；运行时仍由
   `@deepseek-ai/dsh-client-ui-primitives` 提供。
7. **`client.src.js` 由多个页面共享**：本页迁到 ui-react 后构建拆出该块（54 593 B），
   `dsh-harness:build` 的产物检查与 bundle 测试已通过；构建命令仍需 `TMPDIR=$HOME/.cache/tmp`。

## 9. 证据与文档索引

- `docs/plan/design-system/evidence/migrate-archify/capture.mjs`：3080 采集脚本（规格见 §6）。
- `docs/plan/design-system/evidence/migrate-archify/result.json`：840 项检查、50 张截图索引、
  指纹与 `notes`（失败列表为空）。
- `docs/plan/design-system/evidence/migrate-archify/screens/{stone,mist,paper}-{light,dark}/*.png`：50 张截图。
- 口径参考：`docs/plan/design-system/PILOT.md`、`docs/plan/design-system/MIGRATION-MEMORY.md`
  （同阶段另一模块的迁移记录）、`docs/plan/design-system/CONSTRAINTS.md`（阶段 4/5 现状；20:4x 起 K13
  `PENDING_MIGRATION` 已清空，`archify-projects` 页代表元素是组件级硬断言，K13 72/72 全绿）。
- 模块文档：`modules/archify/README.md`（文件职责与测试数）、`modules/archify/AGENTS.md`
  （样式口径、预览主题、测试与证据入口）。
