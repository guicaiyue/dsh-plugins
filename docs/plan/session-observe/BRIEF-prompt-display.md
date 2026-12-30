# 会话观测：系统提示词分区展示优化（BRIEF）

工作树：`/home/xirizhi/work/worktrees/dsh-plugins/session-observe`（分支 `feat/session-observe`，当前等于 `main` @ `ff22bda`）。
只在这棵工作树里改，不要动主检出 `/home/xirizhi/Projects/dsh-plugins`。不要动 3080 的 `dsh-dev` 容器和 13080 的 `dsh.service`。

## 用户原话

> 优化系统提示词页面展示，按顺序把所有正文全部展示，失效的正文上画一道删除线和字体是灰色的，碰到字体就有下划线提示框显示当前折叠框的标题

## 范围

只改「会话观测」页的**系统提示词分区**（`SystemPromptPane` / `SystemRow`，`modules/context-domains/src/client/observe/ObservePromptPanes.tsx` 与 `styles.ts`）。
其他四个分区（自动注入提示词、工具列表、MCP 列表、Skill 列表）保持现状（默认折叠）。不改折叠层、共享类型、路由、宿主代码。

动手前先加载 `dsh-design` skill，按它的约束写页面样式与组件。

## 要求

### 1. 按顺序展示全部正文

- 系统提示词分区里的每个段落（`ObserveSectionItem`）默认展开：打开页面、切到「系统提示词」分区后，全部段落的正文直接可见，不用逐段点击。
- 顺序沿用现有顺序（`order` 升序、同名按名称），从上到下与段落标题行一一对应。
- 段落标题行内容保持不变：段落名（code）、来源、顺序、字节数、状态徽标（生效 / 空文本 / 已退役 / 读取不完整）。
- 正文区现有内容都保留：`system:unsectioned` 说明、已退役说明、读取不完整说明、`TruncatedNote`、复制正文按钮。
- 折叠框保留（标题行仍可点击折叠、`aria-expanded` 正常），只是默认展开；用户手动折叠后不要求记住状态。

### 2. 失效（已退役）的正文样式

- `state === 'retired'` 的段落，其正文文字（`<pre>` 里的文字）加删除线，字体用灰色角色变量（例如 `--text-3`，与 leftpanel 隐藏行同款），不要写死颜色。
- 标题行与徽标保持现状（已有「已退役」徽标）。
- 空文本（`empty`）与读取不完整（`incomplete`）的段落不加删除线。

### 3. 悬停正文：下划线 + 提示框显示折叠框标题

- 鼠标悬停在正文文字上时（若用可聚焦元素，键盘聚焦时同样生效）：
  - 正文文字出现下划线（已退役段落：删除线 + 下划线同时显示）；
  - 出现提示框，显示当前折叠框的标题，即标题行的文字：`段落名 来源 · 顺序 N · 字节数 字节 · 状态`，例如 `tool:bash @deepseek-ai/dsh-tools · 顺序 1000 · 92 字节 · 生效`。
- 优先用共享组件 `Tooltip`（`@dsh-harness/ui-react` 根入口，状态 ready）包住正文块：
  - `.ds-tooltip-anchor` 是 `inline-flex`，给它一个页面自己的布局类让它撑满宽度，别破坏 `<pre>` 的 `max-width`、`max-height` 滚动和窄屏布局；
  - 只允许给 `.ds-*` 写布局属性，不得写外观覆盖（`no-shared-override`）。
- 如果实测共享 `Tooltip` 在长正文（`<pre>` 有 `max-height: 24rem` 内部滚动）下位置或体验不合适，可以改用 `<pre>` 的原生 `title` 属性，加上同样的 `:hover` 下划线；在回报里写明原因和截图。
- 提示框只作补充：标题行本身已经可见，不能把关键信息只放进提示框。

### 4. 测试

在 `modules/context-domains/test/` 的浏览器侧单测里补断言（沿用 `_client-harness.mjs` 跑真实构建块，可加在 `session-observe-client-more.test.mjs` 或新文件）：

- 系统提示词分区默认展开：渲染后各段正文都在 DOM 里可见（夹具至少含 `active`、`retired`、`empty` 或 `incomplete` 各一段），顺序与 `order` 一致；
- 已退役段的正文元素带删除线（断言类名或 `data-*` 属性，与样式定义一致）；
- 悬停或聚焦正文后出现提示框（`role="tooltip"` 或原生 `title`），文本含该段标题信息（段落名、来源、顺序、字节、状态）；
- 其他四个分区默认仍是折叠状态。

宿主折叠层不改，已有测试保持全绿。

### 5. 验证命令（全部跑完并记退出码）

```
node --test modules/context-domains/test/session-observe*.test.mjs
pnpm -s nx run mod-context-domains:verify --skip-nx-cache
pnpm -s run lint:design && node tools/design/cli.mjs baseline --check
pnpm -s run lint:boundaries
pnpm -s nx run dsh-harness:build
```

### 6. 真实页面验证

起隔离 DSH（端口 **13398**，先确认空闲；会话数据沿用 `/home/xirizhi/work/tmp/2026-12-29/session-observe/iso-dev`），打开「会话观测」→「系统提示词」分区，用 `read_image` 逐张看截图：

- 默认展开后全部正文可见（一张长图，或首屏 + 滚动后各一张）；
- 已退役段正文灰色带删除线（若夹具里有 retired 段；没有就用合成事件或说明）；
- 悬停正文后出现下划线与提示框（截图里要能看到提示框文本）；
- 390px 窄屏下布局不溢出。

截图存 `/home/xirizhi/work/tmp/2026-12-30/session-observe-prompt/shots/`。用完按 pid 停掉隔离 DSH，确认端口空闲。截图里有真实会话正文，只存本地。

## 交付

- 在工作树分支 `feat/session-observe` 上提交一个 commit（不合并、不推送；合并到 `main` 与部署 3080 由 lead 做）。
- 回报写到 `/home/xirizhi/work/tmp/2026-12-30/session-observe-prompt/FIX-REPORT.md`，随做随写，每完成一项立刻落盘（模型网关会中断）：
  1. 改了哪些文件、`文件:行号`、对应测试名；
  2. 每条验证命令的退出码与关键输出；
  3. 真实页面截图路径与你每张图里看到的内容；
  4. 共享 `Tooltip` 还是原生 `title`，为什么；
  5. 没做到或没验证的事项。
