# ME3 · RESULT

工作树 `~/work/worktrees/dsh-plugins/me3`，分支 `wp/me3`，基线 `5049749`（`refactor/harness` 已含 ME1 宿主 + ME2 四页）。
旧包 `packages/dsh-horon/**` **一行未改**；`tools/baseline/**` 未跑未改；未读写 `~/.dsh`、未碰 `dsh-dev`、未访问
`:13080` / `:3080`、未 push、未全局安装；会话默认目录没写任何东西。

## 做了什么

1. **数据通道（复用旧控制台路由，未补路由）**
   - `modules/memory/src/client/kit/console-api.ts`（55 行）：逐字搬旧 `packages/dsh-horon/web/api.js` 的九个方法
     （`sessions` / `graph` / `concept` / `neighborhood` / `search` / `reviews` / `approve` / `rollback` / `audit`），
     相对前缀 `api/` 改成绝对冻结前缀 `/dsh-horon/api/`；非 2xx 抛带 `status` 的 Error（message 取 `detail`，
     否则截断正文 300 字），行为与旧 `ApiError` 一致。
   - 套件 `__dshMemoryKit` 增加 `consoleApi`（`kit/index.ts` / `kit/types.ts`）；页面块照旧运行时从套件取。
   - 宿主 `/dsh-horon/api/*` 由 ME1 的 `src/host/console.ts`（`handleConsoleApi` → `console_api.py`）**已经全部暴露**，
     本轮没改宿主、没动 `console_api.py`、没动 `web/`。
2. **审核页** `src/client/ReviewPage.tsx`（306 行，key `horon-review`，标签「审核」，order 31）
   - 首屏 `GET /dsh-horon/api/reviews`；页头 h3「审核」+ `待审修改（N）` +「刷新」+「审计」；
   - 每条快照：概念名（`concept_name ?? #id`）、角色徽标（知识/传感器/逻辑门/守卫）、「新增节点」/「删除节点」、
     时间、字段差异（`正文` / `书腰（when_to_read）`、`修改前`/`修改后`、空值「（空）」）；
   - 「同意」/「回滚」：按钮禁用 + 备注「处理中…」→ 成功备注 `message ?? 已完成` 并重拉列表（旧 `onChanged`+`refresh`）、
     失败备注错误消息并恢复按钮（旧 `reviewCard.run` 的 catch）；
   - 空列表「没有待审修改。」、读取失败「读取失败：{message}」；根 `data-harness-page="memory:horon-review"`；
   - 旧 `web/api.js` 的 `audit()` 在旧视图没有 UI，按任务书括号要求做成页头「审计」按钮：`POST /dsh-horon/api/audit`，
     `report` 字符串（否则 JSON）进 `<pre>`，失败「审计失败：{message}」。
3. **解剖页** `src/client/DissectionPage.tsx`（337 行）+ `src/client/dissection/{model.ts,detail.tsx}`（60 / 276 行，
   key `horon-dissection`，标签「解剖」，order 32）
   - 会话下拉：`GET /dsh-horon/api/sessions`（失败提示「读取会话列表失败：{message}」并退回离线 `devonly`，同旧 app.js）；
   - 搜索框（旧顶栏搜索）：输入 250ms 防抖 `GET /dsh-horon/api/concepts/search?q=`，最多 12 条
     `concept_name ?? name ?? #id` + `matches[0].snippet`；没有匹配「没有匹配的概念」、失败「搜索失败：{message}」；
     Enter 打开第一条、Escape 清空（旧 `searchInput` 的 keydown）；
   - 按 ID 解剖：`概念 ID（按 ID 解剖）` 输入 +「解剖」按钮 → `GET /dsh-horon/api/neighborhood/{id}?session_id=`；
     加载中「正在读取概念…」、失败「读取失败：{message}」、成功渲染详情；切会话时已打开的概念用新 `session_id` 重载
     （旧 `applySession`）；
   - 详情（`dissection/detail.tsx`，旧 `dissection-view.js` 的 `render` 逐段搬）：`← 图谱` 返回、概念名、角色徽标、
     状态徽标（guard 放行/拦截，其余通电/熄灭）、Tag 徽标；`何时该读` 框、`别名：a、b`、正文 `<pre>`（空「（无正文）」）、
     元信息 dl（生命周期 / 激活类型 / 激活规则 / 点火 / 体积 `0 B` / `n B` / `x.x KB`）、组合成员、传感器钩子
     （事件 + 工具 + 匹配式 + Jev 问题）、工具守卫、抑制关系（`A ─⊣ B`）；侧栏「读完常接着读」「读完什么常来读它」
     「电路邻居」，都没有时「关系」+「这个节点还没有电路邻居或阅读路径。」；邻居条目带角色/状态/`权重 x.xx`，
     点击再解剖（旧 `openNode`）；根 `data-harness-page="memory:horon-dissection"`。
4. **清单/产物**：`module.json` `pages` 加两条（`horon-review` 31、`horon-dissection` 32），description 改六页；
   `manifest:write` 只重写 `packages/dsh-harness/src/generated/modules.ts`；`dsh-harness:build` 出现
   `client.ReviewPage.js` / `client.DissectionPage.js`（11 页 11 处 `require.async`，两块都只 `require("react")`）。
5. **文案 / 样式**：`kit/messages-{zh,en}.ts` 新增 `review*`（24 键）与 `diss*`（40 键）——旧视图里写死的
   中文串（角色 / 状态 / 字段名 / 差异标签 / 各小节标题 / 按钮 / 空值与错误文案）原样进表并补英文；
   `styles.ts` 追加旧 `web/app.css` 的 review / dissection 两段（类名改 `.dshhw-review-*` / `.dshhw-diff-*` /
   `.dshhw-dissection-*` / `.dshhw-concept-*` / `.dshhw-panel-section` / `.dshhw-rule-item` / `.dshhw-when-*` /
   `.dshhw-meta-grid` / `.dshhw-placeholder*`），颜色只用 DSH 角色变量、尺寸走阶梯，设计门禁 0 违规。
6. **测试**：`modules/memory/test/pages-review-dissection.test.mjs`（9 条，node:vm 跑真实产物块）：审核挂载/差异/
   徽标、同意+重拉、回滚失败+按钮恢复、刷新、审计成功/失败、空列表/读取失败；解剖挂载/会话/搜索防抖/结果、
   详情全段（徽标/何时该读/别名/正文/元信息/成员/钩子/守卫/抑制/相关/权重）、邻居跳转/返回、加载中/读取失败/
   会话切换重载/空结果/搜索失败/会话失败退回离线/Enter/Escape；入口按需加载两新块 + 样式类族 + 卸载摘除套件 +
   en 文案。`pages-contract.test.mjs` 从四页改六页（key/label/order/组件/导出/标记、生成物、11 页相对顺序、
   新类族与标题键、模块边界）。
7. **文档**：`modules/memory/README.md` 改六页与两页数据通道；本目录 `PROGRESS.md` / `BLOCKED.md` / `RESULT.md` /
   `evidence/**` / `isolated-dsh.mjs`。

## 给主会话的 K13 信息（baseline / page-catalog 由主会话合并后更新）

| 项 | 审核页 | 解剖页 |
| --- | --- | --- |
| key | `horon-review` | `horon-dissection` |
| 标签 zh / en | 审核 / **Review** | 解剖 / **Dissection** |
| order | **31** | **32** |
| 模块 / 插件 | `memory` / `dsh-harness` | `memory` / `dsh-harness` |
| `module.json` source | `modules/memory/module.json:44` | `modules/memory/module.json:51` |
| 页面根元素选择器（建议） | `.dshhw-page:has(h3:text-is("审核"))`（根类 `dshhw-page dshhw-review-page dsh-ds`） | `.dshhw-page:has(h3:text-is("解剖"))`（根类 `dshhw-page dshhw-dissection-page dsh-ds`） |
| 页面标记 | `[data-harness-page="memory:horon-review"]` | `[data-harness-page="memory:horon-dissection"]` |
| 按需块 | `dist/client.ReviewPage.js` | `dist/client.DissectionPage.js` |
| 路由（全部已存在） | `GET /dsh-horon/api/reviews`、`POST /dsh-horon/api/reviews/{id}/approve`、`POST …/rollback`、`POST /dsh-horon/api/audit` | `GET /dsh-horon/api/sessions`、`GET /dsh-horon/api/concepts/search?q=`、`GET /dsh-horon/api/neighborhood/{id}?session_id=` |
| 中文标签来源 | `module.json` label；en 需主会话补 `libs/kernel/src/locale.ts` 的 `page.horon-review.title: text('审核','Review')` | 同上 `page.horon-dissection.title: text('解剖','Dissection')` |

- 12 页顺序：`design-system`(5) → `archify-projects`(16) → `dsh-horon`(20) → `horon-graph`(22) →
  `horon-settings`(25) → `credentials-vaultwarden`(30) → `horon-maintenance`(30) → **`horon-review`(31)** →
  **`horon-dissection`(32)** → `context-domains`(35) → `context-domains-presets`(36) → `plugin-updater`(40)。
- 空库 / 运行时就绪的降级文案（与旧控制台一致，可直接做 K13 断言）：
  - 库文件缺失（`console_api.py` 404 `{detail:"记忆库文件不存在。"}`）：审核页 `读取失败：记忆库文件不存在。`；
    解剖页 `读取会话列表失败：记忆库文件不存在。`（会话退回「离线（devonly）」）、`搜索失败：记忆库文件不存在。`、
    `读取失败：记忆库文件不存在。`；
  - 运行时未就绪（宿主 503 `{detail:"Horon runtime is not ready"}`）：同样进上述三条/四条错误文案。
- `tools/baseline/verify-baseline.json`：`mod-memory` 374 → **383**，合计 1496 → **1505**（`agent:verify` 提示基线可更新）。

## 验收命令与输出（本会话实跑，日志见 `evidence/`）

- `pnpm -s nx run mod-memory:verify --skip-nx-cache` → **exit 0**：`tests 383 / pass 383 / fail 0 / skipped 0`
  （360 宿主 + 14 ME2 页面 + 9 ME3 页面；`evidence/mod-memory-verify.txt`）
- `pnpm -s nx run dsh-horon:verify --skip-nx-cache` → **exit 0**：`tests 360 / pass 360 / fail 0 / skipped 0`
  （`evidence/dsh-horon-verify.txt`）
- `pnpm -s nx run dsh-harness:verify --skip-nx-cache` → **exit 0**（dsh-harness 30 + harness-manifest 9；构建出 11 页块）
- `pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache` → **exit 0**
- `pnpm -s nx run dsh-api:inventory:check --skip-nx-cache` → **exit 0**
- `pnpm exec eslint --no-error-on-unmatched-pattern modules` → **exit 0**（无输出）
- `pnpm -s nx run workspace-tools:deps --skip-nx-cache` → **exit 0**；`workspace-tools:boundaries` → **exit 0**
- 设计三件：`node tools/design/cli.mjs lint --all --fail` **exit 0**（`baselineTotal:0,currentTotal:0`）、
  `node tools/design/cli.mjs baseline --check`（`基线 0 条；当前 0 条；无变化`）、`node tools/design/tokens.mjs audit`
  （`✔ 对比度 66/66 项达标` / `✔ Token 审计通过`）
- `pnpm -s nx run contract-guard:verify --skip-nx-cache` → **exit 0**
- `pnpm agent:verify` → **OK 7/7**；`10 个包 1505 个测试（fail=0, skipped=0）`；
  `mod-memory 383（基线 374，+9，基线可更新）`，其余包不降：
  `dsh-credentials-vaultwarden 110`、`dsh-harness 30`、`dsh-horon 360`、`kernel 104`、`mod-archify 238`、
  `mod-context-domains 134`、`mod-distribution 49`、`mod-shell 84`、`ui 13`（`evidence/agent-verify.txt`）

## 隔离 DSH 实测（`evidence/isolated-dsh.txt`，脚本 `isolated-dsh.mjs`）

- 端口 **13220**、`DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-me3/home`（脚本开头无条件 export + 子进程复核，
  非隔离 REFUSE exit 2；DSH 进程自己的 `/proc/<pid>/environ` 核对）；只装 `dsh-harness`（profile 依赖
  `["dsh-harness"]`，无旧 `dsh-horon`）；数据目录/运行时都在 `iso-me3` 下（Python 桩运行时）。
- 结果：**PASS 48 / FAIL 0**。要点：
  - 驾驶舱 11 标签顺序 `["设计系统","架构建模","Horon 记忆","Horon 图谱","Horon 配置","Horon 维护","审核","解剖","技能","技能预设","插件更新"]`；
  - 首屏只加载设计系统块；点「审核」才请求 `client.ReviewPage.js`（此时还没请求解剖块），点「解剖」才请求
    `client.DissectionPage.js`；
  - 空库（`horon.db` 不存在）：审核页 `读取失败：记忆库文件不存在。`；解剖页会话失败退回「离线（devonly）」+
    `搜索失败：记忆库文件不存在。` + `读取失败：记忆库文件不存在。`；4 条 404 全是 `/dsh-horon/api/*` 的预期响应，
    其余 console error / 未捕获异常 **0**；
  - 补上 `horon.db`（桩文件）后：审核页列出 `#1` +「待审修改（1）」，点「同意」→ `POST /dsh-horon/api/reviews/1/approve`
    200 + 备注「已完成」并重拉；点「审计」→ `POST /dsh-horon/api/audit` 200，report `ok` 显示在页面上；
    解剖页会话选中 `session-stub`，搜索 `alpha` → `GET /dsh-horon/api/concepts/search` 200，点结果 →
    `GET /dsh-horon/api/neighborhood/1?session_id=session-stub` 200 并渲染详情；按 ID `2` → `neighborhood/2` 200；
    `← 图谱` 回到选择态；
  - 端口 13220 已释放（`ss -ltn` 无 13220），DSH 进程退出 `exit=0`（脚本尾部核对）。

## 反向验证（红 → 绿，原样输出见 `evidence/reverse.txt`）

1) `module.json` 的 `horon-review` order 31→33（不重生成）：
   - `dsh-harness:manifest:check` → **exit 1**：`packages/dsh-harness/src/generated/modules.ts: 内容与模块清单不一致（未重新生成）`；
   - `node --test modules/memory/test/pages-contract.test.mjs` → `✖ module.json：六页 key / 标签 / order…`
     （`AssertionError: 页面 key / 标签 / order 必须与冻结面一致…`）+ `✖ 页面顺序…`（pass 3 / fail 2）；
   - 还原：`manifest:check` exit 0，契约 `pass 5 / fail 0`。
2) `ReviewPage.tsx` 的 `data-harness-page` 改成 `memory:horon-review-broken`：
   - 契约测试 → `AssertionError: src/client/ReviewPage.tsx 根元素缺 data-harness-page="memory:horon-review"`（pass 4 / fail 1）；
   - 重构建后产物测试 → `AssertionError: 页面标记是「模块 id:页面 key」`（pass 8 / fail 1）；
   - 还原 + 重构建：两文件 `pass 14 / fail 0`。
3) `kit/console-api.ts` 的 approve 路由改成 `…/approved`：
   - 重构建后产物测试 → `✖ 审核页：同意 / 回滚…`（假 fetch 按旧路径登记，`unexpected POST /reviews/1/approved`，pass 8 / fail 1）；
   - 还原 + 重构建：`pass 14 / fail 0`；`git status --porcelain | wc -l` → 0（源码全还原）。

## 交接 / 取舍说明

- 旧审核卡片「点概念名 → 跳到同页解剖视图」在驾驶舱里没有跨标签页跳转 API（`CockpitPanel` 的当前页是自己的
  `useState` + `localStorage`，页面拿不到切换入口），所以概念名改为**只展示**；去「解剖」页按名称搜索或按 ID 解剖。
  这是两页拆开后的必然差异，行为面其余逐条保留。
- 解剖页的会话下拉标签简化为「`离线（devonly）` / `session_id`」；旧 app.js 顶栏的「宿主 — 多久前」文案属于
  console 外壳，不在 `dissection-view.js` 里，未搬。`session_id` 语义（默认 `devonly`、切会话重载）保持不变。
- `console-api.ts` 保留了旧 `api.js` 的 `graph` / `concept` 两个方法（旧 web 视图也没调用），便于以后页面复用；
  两页实际只调用 reviews / approve / rollback / audit / sessions / search / neighborhood。
  **勘误（ME4 第二轮，2026-12-24）**：上面「旧 web 视图也没调用」说错了 —— 旧 `web/graph-view.js:412`
  调过 `api.graph`（`const graph = await api.graph(session ?? getSession())`）；只有 `concept` 是从未
  调用过的。驾驶舱「图谱」页改用宿主 `/dsh-horon/_dsh/graph`（`src/host/graph.ts`），旧控制台
  `/dsh-horon/api/*` 的这两个方法在新页面里没有调用方，已从 `console-api.ts` / `ConsoleApi` 删掉
  （见 `docs/plan/worklog/me4/RESULT.md` 第二轮第 4 条）。
- 提交：**`39112ef`** `feat(memory): 驾驶舱新增「审核」「解剖」两页（ME3，旧控制台 review/dissection 视图搬进 modules/memory）`；
  工作记录与本目录证据另有一次文档提交。
- 结束时 `ss -ltnp | grep 13220` 无输出；没有留下 DSH / 浏览器进程；工作树 `git status --porcelain` 只剩本目录未跟踪文件。
