# 会话观测：系统提示词改成一整篇连续正文（BRIEF v2）

用户纠正：上一版只是把每个折叠框默认展开，每段仍然是独立的框、框与框之间有间隔。
用户要的是**所有正文按顺序拼在一起，正文之间没有间隔，就像正常一篇长文**；鼠标碰到哪一段，哪一段就出现下划线和提示框（显示那一段对应的折叠框标题）。

工作树：`/home/xirizhi/work/worktrees/dsh-plugins/session-observe`（分支 `feat/session-observe`，当前等于 `main` @ `dac438d`）。
只改这棵工作树；不要动主检出 `/home/xirizhi/Projects/dsh-plugins`、3080 的 `dsh-dev` 容器、13080 的 `dsh.service`。不合并、不推送。

## 目标形态

系统提示词分区变成**一整篇连续正文**：

- 一个容器里，把该会话所有段落（`ObserveSystemPromptSection.items`，按现有 `order` 升序）的正文按顺序连起来，段与段之间只用**一个换行**（`\n`），不要空行、不要边框、不要卡片、不要段标题行、不要每段的「复制正文」按钮，不留任何段间距。
- 容器内 `white-space: pre-wrap`、`overflow-wrap: anywhere`，保持正文自带的换行；一屏看到的就是一篇长文。
- 每段正文是一个行内元素（如 `<span>`），只承载该段文字：
  - 鼠标悬停该段文字：出现下划线（`text-decoration: underline`）；
  - 同时出现提示框，内容是那一段的折叠框标题，格式沿用现有：`段落名 来源 · 顺序 N · 字节数 字节 · 状态`，例如 `tool:bash @deepseek-ai/dsh-tools · 顺序 1000 · 92 字节 · 生效`。用原生 `title`（沿用上一版定稿，不用共享 `Tooltip`）。
  - 已退役（`state === 'retired'`）的段：字体灰色（`var(--text-3)`）+ 删除线，悬停时删除线与下划线同时出现。
- 段落之间的分隔不显示任何文字；标题只在悬停提示里出现。
- 键盘聚焦该段文字（保留 `tabIndex={0}`）时同样出现下划线（原生 `title` 不在 focus 弹出，这是已知取舍）。

## 保留在正文上方的内容

- 标题行：`系统提示词` + `共 N 段 · 生效 N 段 · 生效总字节 …` + `复制全部`。
- 说明行：`按段落顺序排列；…`（可微调措辞，说明「以下是一整篇连续正文」）。
- 分区级 `IncompleteNote`（未读全原因）。
- 聚合提示（只要存在对应情况就显示一条，放在正文上方，不打断正文）：
  - 有 `system:unsectioned` 段：显示现有说明「该消息未带 sections 分段…」，说明它已并入正文。
  - 有已退役段：显示一条 info「有 N 段已退役，不在后续请求中，正文中以灰色删除线显示」。
  - 有被截断的段（任一 `truncated`）：显示一条 info「有 N 段正文超过 256 KiB，正文中只显示每段前 256 KiB；模型收到的原文更长」。
- 空文本（`empty`）与读取不完整（`incomplete`）的段没有正文可并入，跳过不渲染，由上面的聚合提示与分区级提示说明。

## 不改的

- 折叠层（`fold-prompts.ts`）、共享类型、路由、宿主代码一律不动。
- 其他四个分区（自动注入提示词、工具列表、MCP 列表、Skill 列表）保持现状：默认折叠、折叠框保留。
- 复制全部：沿用现有语义（复制生效段正文），段间用换行。

## 样式约束

- 只用角色变量与阶梯变量（`--text-3`、`--sp-*`、`--fs-*`、`--font-mono` 等），不写硬编码颜色/字号/圆角。
- 不给 `.ds-*` 写外观覆盖（只允许布局属性）；`pnpm -s run lint:design` 必须 0 违规。
- 改用可以包住整篇正文的容器后，删掉已经用不到的每段 `<pre>`/`Fold` 相关代码与样式（例如 `cdx-so-pre-system` 这类只为上一版服务的规则），不要留死代码。

## 测试

更新 `modules/context-domains/test/session-observe-system-display.test.mjs`（以及受影响的相邻单测），断言新形态而不是旧形态：

- 系统提示词分区渲染后是一个连续正文容器：段落正文按 `order` 顺序拼接，段间只有单个换行，没有 `aria-expanded` 折叠框、没有段级「复制正文」按钮、没有段级标题行；
- 每段是独立元素，带原生 `title`，`title` 文本等于该段折叠框标题（段落名、来源、顺序、字节、状态）；
- 已退役段元素带退役样式类（灰色 + 删除线），`active` 段不带；CSS 里悬停规则含 `underline`，退役段悬停为 `line-through underline`，且没有硬编码颜色；
- 其他四个分区仍默认折叠（`aria-expanded === false`）；
- `system:unsectioned`、已退役段、截断三种聚合提示在对应数据下出现；`empty`/`incomplete` 段不产生正文。

## 验证

```
node --test modules/context-domains/test/session-observe*.test.mjs
pnpm -s nx run mod-context-domains:verify --skip-nx-cache
pnpm -s run lint:design && node tools/design/cli.mjs baseline --check
pnpm -s run lint:boundaries
pnpm -s nx run dsh-harness:build
```

真实页面：隔离 DSH（端口 **13398**，先确认空闲；会话数据用 `/home/xirizhi/work/tmp/2026-12-29/session-observe/iso-dev`）打开「会话观测」→「系统提示词」，截图存 `/home/xirizhi/work/tmp/2026-12-30/session-observe-prompt/shots-v2/`，逐张 `read_image`：

- 首屏：一整篇连续正文，段与段之间无间隔、无框；
- 滚动后中段：仍是连续正文；
- 悬停某一段：该段出现下划线（截图里要能看到；提示框是原生 `title`，无头截图抓不到，可用 `title` 属性值佐证）；
- 已退役段：灰色删除线（真实数据可能没有退役段，用内存路由拦截把两段改成 `retired` 拍一张，不要改磁盘文件）；
- 390px 窄屏：无横向溢出。

用完按 pid 停掉隔离 DSH，确认端口空闲。截图里有真实会话正文，只存本地。

## 交付

- 工作树分支上提交一个 commit（不要 amend 旧提交），不合并、不推送。
- 回报追加到 `/home/xirizhi/work/tmp/2026-12-30/session-observe-prompt/FIX-REPORT.md` 末尾「v2」一节，随做随写：改了什么（`文件:行号`、测试名）、验证退出码与条数、截图路径与每张看到的内容、未做到的事项。
