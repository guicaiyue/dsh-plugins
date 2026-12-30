# 会话观测 v5：滚动条去圆点、提示改用「说明气泡」符号、三个列表换设计库卡片网

用户 2026-12-30 18:30 提的：

1. 滚动条保留（轨道 + 品牌填充），**圆球节点删除**；碰到圆点的提示也移除。
2. 提示改成设计库 `dmw6udp7ku4pt`（「问号说明气泡」）这个样式；**不要用问号**，换一个符号放在每段正文**最前面**；被移除的那些提示（段标题）放到这个符号上，碰到符号时显示。
3. 工具列表、MCP 列表、Skill 列表不要现在这种排法，去设计库找一个合适的替换（用 `lay3b-auto-card-grid`「自适应卡片网」）。

设计库要点（可用 `design_library get <id>` 读全文与 demo）：

- `dmw6udp7ku4pt`「问号说明气泡」：触发元素是 18px 带圈符号（用户不要问号，换成别的符号）；点/碰到后在其**下方 8px** 弹出小气泡：`surface` 底、1px 边框、圆角、阴影、顶部一个旋转 45° 的小箭头（9px）；气泡宽度固定约 212px（长文本换行不撑宽），里面只有一段说明文字；打开动画 `opacity 0 + translateY(-4px) scale(.97)` → 归位，0.18s ease-out；点外部 / Esc 关闭；触发元素 `aria-haspopup="dialog"` + `aria-expanded`，气泡 `role="dialog"`；`left` 夹在视口内、箭头指向触发元素中心；`prefers-reduced-motion` 时不要动画。
- `lay3b-auto-card-grid`「自适应卡片网」：`repeat(auto-fill, minmax(<最小宽>, 1fr))` 的等高等宽卡片网格，列数随容器宽自适应（宽 1–3+ 列、窄屏 1 列不出半截卡）；卡片 1px hairline、圆角、悬停抬起投影、可聚焦、`role=listitem`；容器 `role=list`。

工作树：`/home/xirizhi/work/worktrees/dsh-plugins/session-observe`（分支 `feat/session-observe`，当前等于 `main` @ `6c21ea1`；开工先确认，必要时 `git rebase main`）。
只改这棵工作树；不要动主检出 `/home/xirizhi/Projects/dsh-plugins`、3080 的 `dsh-dev` 容器、13080 的 `dsh.service`。不合并、不推送。

## 1. 滚动条：保留轨道，删掉圆球节点

- `.cdx-so-rail` 保留：4px 底轨 + 品牌色填充（`var(--accent)`），**填充高度改成按滚动进度**（`scrollTop / (scrollHeight - clientHeight)`，0 到 100%），保留 0.16s ease-out 过渡；`prefers-reduced-motion` 时不要过渡。
- **删除**：圆球节点（`.cdx-so-rail-node` / `.cdx-so-rail-dot`）、当前节点高亮与环、跨节点脉冲环与节点回弹动画、节点重排与自适应尺寸（`rail-state.ts` 里为节点服务的 `relaxNodePositions` / `computeNodeLayout` 等，若整个文件只为节点服务就删掉，测试同步删/改）、节点上的提示与点击跳转。
- 轨道仍不盖正文、每个分区仍只滚自己的内容区；上面标题/工具条/信息卡/导航固定不动（v4 的布局保持）。
- 可选保留：点轨道按比例滚动到对应位置（`scrollTop = ratio * (scrollHeight - clientHeight)`），不是必须。

## 2. 段标题提示：每段正文最前面一个符号 + `dmw6udp7ku4pt` 说明气泡

- 系统提示词、自动注入提示词两区的**每一段正文最前面**放一个小符号按钮（不是问号；建议用 `§`，18px 左右，`aria-label` 写该段标题），符号之后紧跟该段正文；正文其余部分不再有 hover 下划线、不再有 `data-tip`/`title`/旧提示。
- 碰到（悬停）/ 键盘聚焦这个符号：显示该段的标题，用 `dmw6udp7ku4pt` 的气泡样式（白底 `var(--bg-elev)`、1px `var(--border)`、圆角、`var(--shadow)` 阴影、9px 旋转箭头、宽约 212px、`11px` 左右文字、`var(--text-2)` 颜色），气泡在符号下方 8px、`left` 夹在视口内、箭头对准符号中心；上方放不下时可翻到上方（保持箭头方向对应）。
- 交互：悬停显示、移开收起；键盘聚焦也显示、失焦收起；点击符号可切换（保持设计的点按交互）；点气泡外部 / `Esc` 关闭；`aria-haspopup="dialog"` + `aria-expanded`，气泡 `role="dialog"`；打开动画 0.18s（reduce-motion 时不要）。
- 气泡文本：系统提示词段 = 现有 `${name} ${source} · 顺序 ${order ?? '—'} · ${bytes} 字节 · ${state.label}`；注入段 = 现有 `${label} ${kind}… · 来源插件：… · 时间 … · ${bytes} 字节`。
- 旧的 `ObserveTip.tsx`（`dmw7y89qghvh3` 深色气泡）如果不再被任何地方使用，就删掉它和它的样式/测试；新气泡建议单独一个文件（如 `ObserveExplainBubble.tsx`），不要塞进已很长的文件。
- 符号不要进入「复制全部」的文本（复制仍用各段原文拼接）。

## 3. 工具列表 / MCP 列表 / Skill 列表：换「自适应卡片网」

三个分区都不再用「一行一个名字」的长列表，改成 `lay3b-auto-card-grid` 的卡片网格：

- 网格：`display: grid; grid-template-columns: repeat(auto-fill, minmax(<最小宽>, 1fr)); gap: var(--sp-2)`；卡片等高等宽（`align-items: stretch`），1px `var(--border)`、圆角 `var(--r-md)`、`var(--bg-elev)` 底、内边距用阶梯变量；悬停抬升（`var(--shadow)`）；可聚焦（`<button>` 或 `role=button` + `tabIndex=0`，Enter/Space 触发）；窄屏自动落成 1–2 列，不出现半截卡。
- **工具列表**：每张卡片 = 工具名（`cdx-so-code` 等宽字体，长名字 `overflow-wrap: anywhere` 可换行，最小宽按名字长度取合适值，例如 `minmax(12rem, 1fr)`），点击打开现有工具抽屉（描述 + JSON Schema）。保留过滤输入框、顶部计数（工具总数、MCP 工具数、请求头信息）、`IncompleteNote`、空态。
- **Skill 列表**：每张卡片 = skill 名，点击打开现有 Skill 抽屉（触发内容 + 完整内容）。保留过滤框、`IncompleteNote`、空态，以及「被显式调用、但不在最近目录条目里的技能」一节（可以保持列表或同样卡片化）。
- **MCP 列表**：每张卡片 = 服务器名（`code`）+ 徽标（声明工具数、名称依据、宿主当前状态），点击打开抽屉（用共享 `Drawer`）展示原有细节：名称依据说明、此会话声明的工具名列表、`mcp:{server}` 系统提示词段落（`PreBlock` + 截断提示）、资源服务器归属。保留宿主降级提示、`IncompleteNote`、资源服务器那一节（`mcp-resource-servers` 段落原文的折叠可保留）与空态。
- 三个分区原来的折叠框（`Fold`）在列表区全部去掉（MCP 的细节搬进抽屉；`mcp-resource-servers` 原文那处折叠可留）。
- 网格/卡片只用布局类与角色变量，不写死颜色/圆角/控件高度；不覆盖 `.ds-*` 外观。

## 4. 不改的

- v4 的布局：页面根固定不滚、标题/工具条/信息卡/左侧导航固定、每个分区自己的内容区滚动、轨道列不盖正文。
- 连续正文（系统提示词、注入）拼接方式、注入时间前缀、退役段灰色删除线、复制按钮、聚合提示、头部计数文案。
- 工具抽屉、Skill 抽屉、`/observe/skill` 路由、`/skill/read` 行为。

## 通用约束

- 文件 ≤400 行；只用角色变量与阶梯变量；`pnpm -s run lint:design` 必须 0 违规；JS 动画尊重 `prefers-reduced-motion`。
- 同步文档：`modules/context-domains/README.md`、`docs/horon/plugins/context-domains.md`（重算全部 `file:line`）；重生成设计系统生成物（`node tools/design/system/inventory.mjs --write-usage modules/shell/src/client/generated/usage.ts --write-catalog modules/shell/src/client/generated/catalog.ts`），确认 `--check-usage/--check-catalog` 退出 0。

## 测试

- 滚动条：`OBSERVE_CSS` 里不再有圆球节点/脉冲样式；轨道仍在（底轨 + 填充）；分区内容区仍是滚动容器。
- 符号与气泡：系统提示词、注入两区每段最前面有一个符号按钮（不是 `?`，`aria-label` 含该段标题）；悬停/聚焦/点击后出现 `role="dialog"` 的气泡且文本 = 该段标题；`Esc` 与点外部关闭；符号不进「复制全部」文本；正文其余部分无 `data-tip`/`title`/hover 下划线。
- 三个列表：渲染为卡片网格（`role=list`/`listitem` 或等价结构），卡片数 = 条目数；工具/Skill 卡片点击打开抽屉（原有断言保留/改写）；MCP 卡片点击打开抽屉并含工具名与段落。
- 删除的旧测试（节点重排、节点提示、`ObserveTip`）同步处理，不要留死断言。

## 验证

```
node --test modules/context-domains/test/session-observe*.test.mjs
pnpm -s nx run mod-context-domains:verify --skip-nx-cache
pnpm -s run lint:design && node tools/design/cli.mjs baseline --check
pnpm -s run lint:boundaries
pnpm -s nx run dsh-harness:build
node tools/design/system/inventory.mjs --check-usage modules/shell/src/client/generated/usage.ts --check-catalog modules/shell/src/client/generated/catalog.ts
```

真实页面：隔离 DSH（端口 **13398**，先确认空闲；会话数据用 `/home/xirizhi/work/tmp/2026-12-29/session-observe/iso-dev`）打开「会话观测」，截图存 `/home/xirizhi/work/tmp/2026-12-30/session-observe-prompt/shots-v5/`，逐张 `read_image`：

- 系统提示词：每段前面有符号；悬停符号出现说明气泡（文本=该段标题）；气泡靠右缘时不越界；Esc 关闭；
- 滚动条：只有轨道与填充（无圆点），滚动时填充跟着变；
- 工具列表 / Skill 列表 / MCP 列表：卡片网格（不同窗口宽度下列数变化）；点卡片开抽屉；
- 390px 窄屏：卡片落成 1 列、无横向溢出；
- 正文悬停：无下划线、无提示。

用完按 pid 停掉隔离 DSH，确认端口空闲。截图含真实会话正文，只存本地。

## 交付

- 工作树分支上提交 commit（可拆 2 个，不 amend 旧提交），不合并、不推送。
- 回报追加到 `/home/xirizhi/work/tmp/2026-12-30/session-observe-prompt/FIX-REPORT.md` 末尾「v5」一节（**先读原文再写回，别截断旧节**），随做随写：改了什么（`文件:行号`、测试名）、验证退出码与条数、截图路径与每张看到的内容、未做到的事项。
- 完成后把任务板上对应任务置为 complete，最后一条消息写回报路径和四句结果。
