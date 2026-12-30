# 会话观测 v3：悬停提示、竖向滚动、自动注入连续正文、工具与 Skill 抽屉

用户 2026-12-30 14:43 提的 5 条（编号沿用用户原话）：

- 0、提示太丑了，设计库里有 `dmw7y89qghvh3` 悬停提示，用进去；
- 1、修复没有竖向滚动条导致系统提示词无法向后看，工具列表等其它菜单也有这个问题；
- 2、自动注入提示词也调整成系统提示词一样，提示内容最前面再增加时间；
- 3、工具列表只要工具名，点击工具名，用设计库的侧滑抽屉：顶部描述，下面展示 JSON Schema；
- 4、skill 列表只展示 skill 名字，点击 skill 用侧滑抽屉：顶部展示触发内容，下面展示完整 skill 内容。

工作树：`/home/xirizhi/work/worktrees/dsh-plugins/session-observe`（分支 `feat/session-observe`，当前等于 `main` @ `82eb8ac`；开工先 `git fetch` 不需要，直接确认 `git log --oneline -1` 是 `82eb8ac` 或 `main` 的更新提交，必要时 `git rebase main`）。
只改这棵工作树；不要动主检出 `/home/xirizhi/Projects/dsh-plugins`、3080 的 `dsh-dev` 容器、13080 的 `dsh.service`。不合并、不推送。

## 0. 悬停提示改成设计库 dmw7y89qghvh3（「悬停提示」）

设计要点（完整 prompt 可用 design_library 工具 `get dmw7y89qghvh3` 读，要点已摘录）：

- 深色小气泡 + 小箭头，`position: fixed`，不能放在可能 `overflow: hidden` 的容器里（用 portal 到 `document.body`，或固定定位层）。
- 悬停延迟 **400ms** 才显示；`mouseleave` 立即隐藏；`focus` / `blur` 也要触发（键盘用户）；`resize` 时收起；页面滚动时也收起（避免气泡悬在原处）。
- 动画：opacity 0 → 1（约 0.12s）+ `translateY(4px)` 归位（约 0.16s，`cubic-bezier(.2,.8,.25,1)`）。
- 深色底用 `color-mix(in srgb, var(--text) 92%, transparent)`，文字 `var(--bg)`；箭头同底色；阴影用 `var(--shadow)`；圆角/字号/间距用阶梯变量（`--r-*` / `--fs-*` / `--sp-*`）。不写死颜色。
- 气泡 `role="tooltip"`；触发元素**不写原生 `title`**（原生 tooltip 会和自定义的打架）；显示时给触发元素挂 `aria-describedby`，收起时摘掉；`Escape` 收起。
- 左右贴边时 `left` clamp 到视口内，箭头跟着偏移保持指向；上方放不下时翻到下方。
- **定位锚点**：提示的正文段可能是多行长文本，不能按「整个元素顶部居中」定位（会离鼠标很远）。按**指针位置**定位：气泡底边在指针上方约 8px，箭头指向指针；键盘 focus 时没有指针，就锚到该段第一行的顶部居中。气泡最大宽度约 24rem，长文本可换行（`white-space: normal`）。
- 复用范围：系统提示词分区与自动注入提示词分区的每个正文段（`cdx-so-seg`）。`ObservePromptPanes.tsx` 里的原生 `title` 全部去掉。

## 1. 竖向滚动条

根因（已实测 3080）：`.dwc-content` 是 `overflow: hidden`；观测页根 `.cdx-so-root` 没设高度/溢出，内容把根撑到 2032px，被裁在 862px 里，整页滚不动（`scrollTop` 恒 0）。同类页面 `.cdx-agents` 的写法是 `flex: 1 1 0; block-size: 100%; min-block-size: 0; overflow: auto;`。

要求：

- `.cdx-so-root` 变成滚动容器（`flex: 1 1 0; min-height: 0; height: 100%; overflow-y: auto;` 或等效写法），五个分区的长内容都能向下滚到底（系统提示词 26 段 58KB、工具列表 100 项、注入、Skill、MCP 都要能滚）。
- 左侧五个分区导航在滚动时保持可见（`.cdx-so-nav` 用 `position: sticky; top: 0; align-self: start` 之类；窄屏布局下不遮挡、不横向溢出）。
- 在 1440×900 与 390×844 上验证：`scrollHeight > clientHeight` 且能滚到底；页面不出现横向滚动条。

## 2. 自动注入提示词：和系统提示词一样的一整篇连续正文，每条正文最前面加时间

- 形态与系统提示词 v2 相同：一个 `.cdx-so-flow` 容器，所有注入消息**按时间升序**（同一时间按事件顺序）拼成一整篇连续正文，消息之间只用一个 `\n`，没有折叠框、没有段标题行、没有边框/卡片、没有段级按钮。
- **每条消息的正文最前面加时间**：该条消息的可见正文 = `时间` + 换行 + 原文。时间用现有 `formatDate`（形如 `2026/12/30 11:36:30`）；没有时间的事件写 `时间未记录`。
- 每条消息是一个行内 `cdx-so-seg`（可 hover/focus），悬停出现下划线并用第 0 条的悬浮提示显示该条的标题，例如：`时间上下文 time-context · 来源插件：@deepseek-ai/dsh-time-context · 时间 2026/12/30 11:36:30 · 1,024 字节`（`label`、`kind`、`sourcePlugin`、`time`、`bytes`；有 `sectionName` 且与 `kind` 不同时带上）。
- 上方保留：标题行 `自动注入提示词` + 计数（`共 N 条注入消息 · 上下文注入 a 条 · 运行通知 b 条 · 未分类 c 条`）+ `复制全部`（复制整篇连续正文，含时间前缀）；说明行（说明按时间顺序排列、每条正文前是注入时间、悬停可看来源）；分区级 `IncompleteNote`。
- 数据：现在 `ObserveInjectionItem` 按 `kind + sectionName` 分组，`earlier` 只留最近 20 条版本，且分组顺序按 category/label，不满足「全部按时间顺序」。改成能拿到**全部注入消息**（不截到 20 条）的扁平列表（例如在 `ObserveInjectionsSection` 增加 `messages: ObserveInjectionMessage[]`，每条含 `time?`、`kind`、`label`、`category`、`sourcePlugin`、`sectionName?`、`text`、`bytes`、`truncated?`，按时间升序；需要的话同时调整/删除旧的分组字段与对应测试）。`groupMessageCounts`、`unrecognizedCount` 继续用于计数与提示。
- 注意响应体积：真实用户的大会话里有 598 条注入消息、正文约 2.2 MB。请保持每段 `clipText`（256 KiB 截断 + `truncated`），并实测一个大会话（只读扫 `~/.dsh/sessions` 里最大的那个）折叠后的详情响应大小与耗时，写进回报；如果明显过大（比如 > 8 MB 或 > 3 秒），在回报里说明并给出建议（这一轮先按「全部返回」实现，不要偷偷截断）。
- 原来的分组折叠框（上下文注入 / 运行通知 / 未分类三组列表、「更早的记录」折叠）全部删掉；分类信息只在计数里出现。

## 3. 工具列表：只要工具名，点击打开侧滑抽屉（顶部描述，下面 JSON Schema）

- 列表每项只显示**工具名**（可点击；不再显示描述列、不再有折叠框、不再有 MCP 徽标）。保留过滤输入框（按名称/描述过滤照旧）、顶部计数与请求头信息、`IncompleteNote`、空态。
- 点击工具名打开**右侧侧滑抽屉**（用共享 `Drawer` 组件 `@dsh-harness/ui-react`，右侧、宽度 `lg`（560px）——它就是这个设计系统里的侧滑抽屉；不要自己手写抽屉、不要覆盖 `.ds-drawer` 外观，需要时只加 `cdx-so-*` 布局类）。抽屉标题 = 工具名；抽屉内容：
  1. 顶部：完整描述（标签「描述」，`PreBlock`，带复制）；
  2. 下面：参数 JSON Schema（标签「参数 JSON Schema」，`PreBlock`，带复制）；
  3. `TruncatedNote` 与 MCP 服务器信息（`mcpServer`、`mcpServerInferred` 提示）也放进来。
- 抽屉关闭：Esc、点遮罩、关闭按钮（共享 `Drawer` 自带）；关闭后焦点回到触发元素。
- 列表可点击的工具名用共享 `Button`（`variant="ghost"` / 合适尺寸）或设计系统里合适的可点击控件，不要用裸 `<button>`（设计 lint 会拦）。

## 4. Skill 列表：只显示 skill 名字，点击打开侧滑抽屉（顶部触发内容，下面完整 skill 内容）

- 列表每项只显示 **skill 名字**（可点击；不再显示描述列、不再有折叠框；「已调用 n 次」移到抽屉顶部信息里）。保留过滤框、空态、`IncompleteNote`、以及「被显式调用、但不在最近目录条目里的技能」一节（保持原样）。
- 点击 skill 名打开同一个共享 `Drawer`：标题 = skill 名；抽屉内容：
  1. 顶部：**触发内容** —— 会话 `skill-catalog` 条目里的 `description`（模型看到的触发说明）；若宿主返回的 skill 定义有非空 `whenToUse` 且与 `description` 不同，也附在同一块；同时显示「已调用 n 次」（>0 时）；
  2. 下面：**完整 skill 内容**（宿主 `skills.get(name)` 的 `content`），`PreBlock` 展示，可复制。
- 完整内容需要新增宿主只读路由（沿用 `GET /observe/sessions` 的 `ownerOnly` 与 `{ ok, value }` 信封，在 `modules/context-domains/src/host/http/observe.ts`）：
  - `GET /context-domains/api/observe/skill?name=<skill>&cwd=<会话 cwd>`
  - 用 `serviceOf<...>(ctx, 'skills')`（参考 `host/catalog.ts` 的 `readSkills`）调用 `skills.get(name, { cwd })`，取 `description`、`whenToUse`、`content`、`provider`、`source`、`path`；`content` 用 `clipText` 截断（256 KiB）并带 `truncated`。
  - 校验：`name` 必须匹配 `^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$`（否则 400）；`cwd` 可选字符串（长度上限 4096，否则 400）。
  - 降级要如实：`skills` 服务不可用 → `{ available: false, reason: '宿主 skills 服务不可用' }`；找不到 → `{ available: false, reason: '宿主当前技能目录里找不到该技能（可能来自该会话的 Preset 作用域，或已被移除）' }`；抛错 → `available: false` + 错误信息（不要 500 吞掉）。
  - 客户端：抽屉打开时按需请求（带 loading 骨架/`busy`），失败或 `available:false` 时在抽屉里显示 `StatusAlert` 与原因，并给「重试」；`cwd` 用详情里的 `meta?.cwd ?? summary?.cwd`。
- 只读：不要写文件、不要改技能注册表。

## 通用约束

- 文件 ≤400 行：新增逻辑拆文件（如 `ObserveTip.tsx`、`ObserveDetailDrawer.tsx`），不要把手写 tooltip 塞进已经 300 行的 `SessionObservePage.tsx`。
- 只用角色变量与阶梯变量；不写死颜色/字号/圆角/控件高度；不给 `.ds-*` 写外观覆盖（`pnpm -s run lint:design` 必须 0 违规）。
- 可点击名字、抽屉用共享组件；不 import 共享组件以外的自造控件。
- 折叠层/类型/路由/宿主除上面要求的改动外不动；MCP 列表分区保持现状（只受滚动修复影响）；其他四个分区不再有折叠框（工具、Skill 变成名字列表；自动注入变成连续正文）。
- 同步文档：`modules/context-domains/README.md`、`docs/horon/plugins/context-domains.md`（改完重算该文档里全部 `file:line`）。
- 保留 v2 已有的：系统提示词连续正文（段间单个 `\n`）、退役段灰色删除线、悬停/聚焦下划线、三条聚合提示、`复制全部` 只复制生效段。

## 测试

更新并补充：

- `session-observe-system-display.test.mjs`：去掉原生 `title` 断言，改为断言 `data-tip`（或等价属性）含标题文本、悬停后出现 `role="tooltip"` 的提示元素且文本正确、`mouseleave` 后消失、`focus` 也出现；断言 `OBSERVE_CSS` 里提示气泡规则（`position: fixed`、`color-mix(... var(--text)`、无硬编码色）；系统提示词连续拼接断言保留。
- `session-observe-fold.test.mjs`：注入扁平消息列表（顺序、时间、计数、`unrecognizedCount`）；skill 内容路由（`skills` 服务缺失、找不到、成功、`name` 非法 400、`cwd` 超长 400、`clipText` 截断）。
- `session-observe-client*.test.mjs`：工具/ Skill 列表只渲染名字；点击名字出现 `Drawer`（`role="dialog"`）且内容含描述/JSON Schema 或触发内容/完整内容；注入分区是连续正文、每条以时间开头、无折叠框；其他分区行为不变。
- 测试的 `fetch` 假实现要覆盖新路由（`/observe/skill`）。

## 验证命令

```
node --test modules/context-domains/test/session-observe*.test.mjs
pnpm -s nx run mod-context-domains:verify --skip-nx-cache
pnpm -s run lint:design && node tools/design/cli.mjs baseline --check
pnpm -s run lint:boundaries
pnpm -s nx run dsh-harness:build
```

真实页面：隔离 DSH（端口 **13398**，先确认空闲；会话数据用 `/home/xirizhi/work/tmp/2026-12-29/session-observe/iso-dev`）打开「会话观测」，截图存 `/home/xirizhi/work/tmp/2026-12-30/session-observe-prompt/shots-v3/`，逐张 `read_image`：

- 系统提示词：悬停某段后 0.5 秒截图，能看到深色气泡 + 箭头 + 下划线；再截一张气泡在视口边缘时被 clamp 的；
- 系统提示词向下滚到底（有滚动条、能滚到末尾）；工具列表 100 项也能滚；
- 自动注入提示词：一整篇连续正文，每条正文第一行是时间；
- 工具列表：只有工具名；点开抽屉：顶部描述、下面 JSON Schema；
- Skill 列表：只有名字；点开抽屉：顶部触发内容、下面完整 skill 内容（隔离环境里 skill 内容能否读到要实测；若隔离环境的技能目录里找不到，用 `curl` 直接验证 `/observe/skill` 路由成功与降级两种返回，并在回报里写明）；
- 390px 窄屏：无横向溢出，抽屉可用。

用完按 pid 停掉隔离 DSH，确认端口空闲。截图含真实会话正文，只存本地。

## 交付

- 工作树分支上提交 commit（可以按 5 条拆 2–3 个提交，不要 amend 旧提交），不合并、不推送。
- 回报追加到 `/home/xirizhi/work/tmp/2026-12-30/session-observe-prompt/FIX-REPORT.md` 末尾「v3」一节，随做随写：改了什么（`文件:行号`、测试名）、验证退出码与条数、大会话详情响应体积与耗时、截图路径与每张看到的内容、未做到的事项。
- 完成后把任务板上对应任务置为 complete，最后一条消息写回报路径和四句结果。
