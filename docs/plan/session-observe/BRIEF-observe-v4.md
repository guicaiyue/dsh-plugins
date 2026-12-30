# 会话观测 v4：滚动脉冲轨道滚动条 + 提示移到轨道圆球节点

用户 2026-12-30 17:05 提的两条：

1. 用设计库的 `anim3b-scroll-pulse` 来做右侧的滚动条；不要隐藏上面内容（标题、会话选择、会话信息卡要一直看得见）；滚动条只作用于菜单的内容页（右侧那个分区的内容区），不是整页。
2. 鼠标碰到正文不要再显示下划线了；悬浮提示改到滚动条上的圆球节点上（悬停节点时显示原来那段/那条的标题）。

设计库 `anim3b-scroll-pulse`（「滚动脉冲轨道」）要点（可用 `design_library get anim3b-scroll-pulse` 读全文与 demo）：

- 竖向轨道：4px 底轨 + 品牌色填充线（高度按当前节点位置/轨道高算，过渡 160ms ease-out）+ 一串圆球节点（默认 10px 圆、hairline 边、elev 底；越过节点后填充品牌色；当前节点 12px 并带一圈 2px 品牌环）。
- 当前节点 = 最后一个「中心点 ≤ 视口中心」的节点；每滚动一帧用 rAF 节流计算一次。
- 脉冲：当某个新节点的中心进入视口 45%–55% 区间时，对该节点做一次脉冲——18px 环从 scale(1)/opacity .6 扩到 scale(2.4)/opacity 0（420ms ease-out），节点本体 scale 1→1.18→1（260ms ease-out）；**每节只触发一次**（用 seen 标记），滚回去再滚下来会重新触发。
- `prefers-reduced-motion: reduce`：不脉冲、不缩放，只换颜色。
- 顶部计数「当前 / 总数」随当前节点更新（可选，见下）。
- 滚动区可键盘聚焦、上下键 / PageUp / PageDown 滚动。

工作树：`/home/xirizhi/work/worktrees/dsh-plugins/session-observe`（分支 `feat/session-observe`，当前等于 `main` @ `7a8f9d2`；开工先确认，必要时 `git rebase main`）。
只改这棵工作树；不要动主检出 `/home/xirizhi/Projects/dsh-plugins`、3080 的 `dsh-dev` 容器、13080 的 `dsh.service`。不合并、不推送。

## 1. 布局：滚动只在右侧内容区，上面内容不滚走

现在 `.cdx-so-root` 整个是滚动容器（`overflow-y: auto; height: 100%`），滚起来把标题、会话下拉、会话信息卡、左侧导航都滚走了。改成：

- 页面根 `.cdx-so-root` 固定为视口高度（`height: 100%; overflow: hidden`），里面从上到下：标题与说明、会话选择工具条、清单路径行、会话信息卡 → **固定不滚**；下面的「左侧分区导航 + 右侧内容」区填满剩余高度（`flex: 1; min-height: 0`）。
- 左侧导航不滚（5 项放得下；窄屏两行也放得下）。
- **只有右侧内容区（当前选中的那个分区，即 `section.cdx-so-pane` 的正文）滚动**：每个分区自己是一个滚动容器（`overflow-y: auto; min-height: 0; height: 100%`），切分区时各自保留滚动位置即可（不强制）。
- 滚动时上面标题/工具条/信息卡、左侧导航都保持可见；1440×900 与 390×844 都确认：页面本身不滚（`root.scrollHeight === root.clientHeight`），内容区能滚到底，无横向溢出。
- 390px 窄屏：内容区高度 = 剩余空间（标题区 + 两行导航之后）；如果内容区太矮（< 240px）可以适当压缩标题区（如隐藏说明行），但不要退回整页滚动。

## 2. 右侧滚动条 = 设计库 anim3b-scroll-pulse 的轨道

- 每个分区的滚动区**隐藏原生滚动条**（`scrollbar-width: none` + `::-webkit-scrollbar { display: none }`），在内容区右侧放一条 18px 宽的轨道（作为布局列，或在滚动区右侧的独立列，别盖住正文）。
- 轨道内容按设计：4px 底轨（`var(--border)` 系）、品牌填充线（`var(--accent)`，从顶到当前节点）、一串圆球节点；当前节点高亮（`--accent` 环，用 `color-mix(in srgb, var(--accent) 20%, transparent)` 之类做环，不用写死色）；越过节点填充品牌色。
- 节点位置：按条目在滚动内容里的实际位置换算到轨道高度（用 DOM 测量：条目中心相对滚动内容的偏移 / 滚动内容总高 × 轨道高，clamp 在轨道内）。节点数 = 该分区条目数：
  - 系统提示词：每个正文段（`cdx-so-seg`）一个节点；
  - 自动注入提示词：每个正文段一个节点；
  - 工具列表：每个工具名一个节点；
  - Skill 列表：每个 skill 名一个节点；
  - MCP 列表：每个服务器一个节点。
- 滚动行为按设计：rAF 节流；当前节点 = 最后一个中心点 ≤ 视口中心的节点；新节点中心进入视口 45%–55% 时对该节点脉冲一次（420ms 环 + 260ms 节点回弹，每节点一次，滚回再滚下重新触发）；`prefers-reduced-motion: reduce` 时不脉冲只换色；填充高度过渡 160ms ease-out。
- 轨道交互：**悬停节点**用现有悬停提示气泡（设计库 `dmw7y89qghvh3`，`ObserveTip.tsx` 已实现）显示该条目的标题；**点击节点**把对应条目滚到视口内（可选但推荐；不要求拖动轨道）。节点可键盘聚焦（`tabIndex=0`），focus 时也显示提示（复用 ObserveTip 的 focus 逻辑）。
- 提示框文本：
  - 系统提示词段：沿用现在的 `${name} ${source} · 顺序 ${order ?? '—'} · ${bytes} 字节 · ${state.label}`；
  - 自动注入段：沿用现在的 `${label} ${kind}… · 来源插件：… · 时间 … · ${bytes} 字节`；
  - 工具 / Skill / MCP：对应条目的名字（工具名 / skill 名 / 服务器名）。
- 轨道在内容不溢出时也要在（节点都落在轨道内）；MCP 这种一屏放完的分区也照常显示。

## 3. 正文不再有悬停下划线与提示

- `.cdx-so-seg:hover` 不再出现下划线（`text-decoration` 不再因 hover 变化）；退役段（`cdx-so-seg-retired`）仍是灰色 + 删除线，悬停也不再叠下划线。
- 正文段上不再挂悬停提示（去掉 `data-tip` / `ObserveTip` 包裹；提示改到轨道节点上）。`cdx-so-seg` 的 `tabIndex` 可以去掉（不再是提示触发点）；键盘用户靠轨道节点（可聚焦）拿到同样的标题提示。
- 正文段仍保留可选中复制文本的能力。

## 4. 不改的

- 悬停提示气泡本身的外观与行为（`ObserveTip.tsx`：固定定位、深色底、箭头、400ms 延迟、离开即收、Escape、resize/滚动收起、视口 clamp、`role="tooltip"`、`aria-describedby`）——只是把触发点从正文段换成轨道节点，并允许锚到节点上方（节点小，按设计原样即可）。
- 抽屉（工具 / Skill）、`/observe/skill` 路由、复制按钮、聚合提示、头部计数文案、注入时间前缀、系统提示词连续正文拼接、退役样式、其他四个分区的内容。
- 折叠层 / 类型 / 路由 / 宿主除上面要求外不动；`/skill/read` 行为不动。

## 通用约束

- 文件 ≤400 行（轨道/滚动逻辑拆新文件，如 `ObserveRail.tsx`）；只用角色变量与阶梯变量，不写死颜色/字号/圆角；不给 `.ds-*` 写外观覆盖；`pnpm -s run lint:design` 必须 0 违规；动效要尊重 `prefers-reduced-motion`（`@keyframes` 或 `el.animate` 都要在 reduce 时跳过；kit 的全局 reduce 块只管 CSS 动画，JS 动画要自己判断 `matchMedia`）。
- 同步文档：`modules/context-domains/README.md`、`docs/horon/plugins/context-domains.md`（改完重算 `file:line`）；重生成设计系统生成物（`node tools/design/system/inventory.mjs --write-usage modules/shell/src/client/generated/usage.ts --write-catalog modules/shell/src/client/generated/catalog.ts`），并确认 `--check-usage/--check-catalog` 退出 0。

## 测试

更新并补充：

- 系统提示词 / 注入分区：`cdx-so-seg` 上不再有 `data-tip` / `title`；CSS 里不再有 `.cdx-so-seg:hover` 的 `underline`；`cdx-so-seg-retired` 的删除线保留。
- 轨道：每个分区渲染轨道与节点，节点数 = 条目数；节点带提示文本（悬停/聚焦后出现 `role="tooltip"` 且文本等于条目标题）；点击节点会滚动对应条目（可用假 DOM 或断言 `scrollIntoView` 调用/`scrollTop` 变化，按测试环境能力来）。
- 滚动容器：滚动的是分区内容区，不是页面根（断言结构：根 `overflow: hidden` 或等价，分区有滚动区；假 DOM 只能断言类名/结构，实际滚动行为靠截图与 Playwright 验证）。
- 轨道的脉冲/当前节点逻辑：抽成纯函数（如「给定节点位置数组与 scrollTop/clientHeight，返回当前节点索引与本次新进入的节点」）并单测；reduce-motion 时不脉冲的开关也要能测。
- 旧测试里针对「悬停下划线 / 段上提示 / 根滚动」的断言改写，不要删除。

## 验证

```
node --test modules/context-domains/test/session-observe*.test.mjs
pnpm -s nx run mod-context-domains:verify --skip-nx-cache
pnpm -s run lint:design && node tools/design/cli.mjs baseline --check
pnpm -s run lint:boundaries
pnpm -s nx run dsh-harness:build
node tools/design/system/inventory.mjs --check-usage modules/shell/src/client/generated/usage.ts --check-catalog modules/shell/src/client/generated/catalog.ts
```

真实页面：隔离 DSH（端口 **13398**，先确认空闲；会话数据用 `/home/xirizhi/work/tmp/2026-12-29/session-observe/iso-dev`）打开「会话观测」，截图存 `/home/xirizhi/work/tmp/2026-12-30/session-observe-prompt/shots-v4/`，逐张 `read_image`：

- 系统提示词：初始（轨道 + 节点可见；标题、工具条、信息卡、导航都在）；滚动到中段（上面内容仍可见；轨道填充与当前节点高亮；滚动时能看到脉冲——截图尽量在刚跨过节点的时刻拍）；
- 悬停轨道节点：出现深色气泡提示（文本=该段标题）；点击节点后该段滚到视口内；
- 正文悬停：不再出现下划线、不再有提示；
- 工具列表 / Skill 列表：轨道节点与悬停提示；内容区滚动时上面内容不动；
- 390px 窄屏：内容区滚动、无横向溢出、轨道可用。

用完按 pid 停掉隔离 DSH，确认端口空闲。截图含真实会话正文，只存本地。

## 交付

- 工作树分支上提交 commit（可拆 1–2 个，不 amend 旧提交），不合并、不推送。
- 回报追加到 `/home/xirizhi/work/tmp/2026-12-30/session-observe-prompt/FIX-REPORT.md` 末尾「v4」一节（**先读出原文再写回，别截断旧内容**），随做随写：改了什么（`文件:行号`、测试名）、验证退出码与条数、截图路径与每张看到的内容、未做到的事项。
- 完成后把任务板上对应任务置为 complete，最后一条消息写回报路径和四句结果。
