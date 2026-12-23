# ME3（记忆 · 审核与解剖两页）检查报告

**总判断：要加限定条件。** ME3 声称的验收结论全部独立复现：`mod-memory:verify` **383/0/0**（360 宿主 + 23 页面，其中 ME3 新增 9 条）、两页块真实按需加载、旧控制台 `/dsh-horon/api/*` 九条路由在宿主与 `console_api.py` 都真实存在且 ME3 未改宿主、旧 `review-view.js`/`dissection-view.js` 的功能与 zh 文案逐条对得上、en 文案 64 键补齐、4 处我另做的反向变异全部红→绿、隔离 DSH（13227，只装 `dsh-harness`）**49 PASS / 0 FAIL**、K13 15 条在 `refactor/harness` 副本里 **15 passed**（12 页、13227、白名单 8 次命中）、旧包 `packages/dsh-horon/**` 一行未改、工作树干净。**限定条件 4 条（都是文档/死代码/口径级，不需要返工 ME3 代码）**：①「只装 dsh-harness」实测是 **11 个标签**，K13 的 **12 页**还要装旧包 `dsh-credentials-vaultwarden`（凭证库页），这两个说法不能同时成立；②`console-api.ts` 的 `graph()`/`concept()` 是模块内零调用的死代码，且 RESULT 说「旧 web 视图也没调用」不准确（旧 `graph-view.js:412` 调了 `api.graph`）；③相对旧控制台有 4 处小行为差异，2 处已写进 RESULT、2 处（切标签丢解剖状态、无 60 秒会话刷新）没写；④K13 `README.md` 仍是旧数字（13 条测试 / 10 个页面 / 白名单两条），是主会话更新 K13 时漏改，不归 ME3。

检查坐标：工作树 `/home/xirizhi/work/worktrees/dsh-plugins/me3`（`wp/me3`，开发提交 `39112ef` + `3ddd7bd`，检查提交在 `3ddd7bd` 之后、只含 `docs/plan/checks/me3/**`）；K13/locale 读主会话合入后的 `refactor/harness` 工作树 `/home/xirizhi/work/worktrees/dsh-plugins/lead`（`77da8fb`）；端口 **13227**、隔离根 `/home/xirizhi/work/tmp/2026-12-23/chk-me3`（跑完已删）。我没有写过被检查的代码，只新增 `docs/plan/checks/me3/**`；被检查的 174 个文件（`modules/memory` + `packages/dsh-horon` + `worklog/me3`）检查前后 `git status --porcelain` 都没有被检查文件的改动（检查前为空；检查中只有 `?? docs/plan/checks/me3/`；检查提交后为空）。

复跑：`bash docs/plan/checks/me3/check/run-check.sh`（最后一次 **exit 0 / ALL PASS**；完整输出 `check/evidence/run-check.out`，原始证据 `check/evidence/*.txt`）。脚本开头无条件 `export DSH_HOME/HOME/TMPDIR` 到 `chk-me3` 下并拒绝非隔离；只在 `chk-me3` 的副本里改坏/还原；结束时清掉临时根与自己的进程。

```
$ bash docs/plan/checks/me3/check/run-check.sh      # 最后一次运行，exit=0
repo 副本 80M；k13 副本 83M
构建 exit=0：... 页面 11 个，require.async 11 处
ℹ tests 383 / pass 383 / fail 0 / cancelled 0 / skipped 0 / todo 0
typecheck exit=0（tsc -p modules/memory/tsconfig.json）
manifest:check exit=0
design lint（modules/memory）exit=0：{"type":"baseline","status":"ok","baselineTotal":0,"currentTotal":0,...}
static-probe: 60 PASS / 0 FAIL / 3 NOTE
reverse: 21 PASS / 0 FAIL
15 passed (1.9m)
iso-check: 49 PASS / 0 FAIL
端口 13227 已释放（ss -ltn 无 13227）
没有 --port 13227 的 DSH 进程（pgrep -af 'dsh/lib/bin.js web' | grep 13227 为空）
没有 chk-me3 子进程残留
工作树除检查目录外干净
run-check: ALL PASS
```

---

## 一、限定条件与说明（均不阻塞，无需返工 ME3 代码）

| # | 事项 | 证据 |
| --- | --- | --- |
| L1 | **「只装 dsh-harness」与「12 页标签」不能同时成立。** 只装 `dsh-harness` 时驾驶舱是 **11 个标签**（设计系统 / 架构建模 / Horon 记忆 / Horon 图谱 / Horon 配置 / Horon 维护 / **审核** / **解剖** / 技能 / 技能预设 / 插件更新）——审核 31、解剖 32 的位置正确；K13 的 **12 页**多出的「凭证库」来自旧包 `packages/dsh-credentials-vaultwarden`（合入后的 `modules/credentials/module.json:14` 的 `pages` 仍是 `[]`，凭证页 CR2 才搬）。主会话合入后的 K13 `start-dsh.mjs:79-82` 装的是 `dsh-harness` + `dsh-credentials-vaultwarden` 两个包，所以 K13 12 页成立；**如果主会话按「只装 dsh-harness」去写 K13 断言，12 页会缺 1 页**。开发子代理的 `RESULT.md` 写的是 11 标签 + 给主会话的 12 页表，口径是对的。 | `check/evidence/iso.txt`（11 标签 PASS + 那条 `..` 说明）；`check/evidence/k13.txt`（12 页、15 passed）；`modules/credentials/module.json:14` `"pages": []` |
| L2 | **`graph()` / `concept()` 是死代码，且 RESULT 有一句不准确。** 模块六个页面都不调用它们（`GraphPage` 走 `kit/api.ts` 的 `/dsh-horon/_dsh/graph`，不是旧控制台的 `/dsh-horon/api/graph`）；旧 web 里 `concept()` 确实从未被调用，但 **`graph()` 被旧 `graph-view.js:412` 调用过**——`RESULT.md:144` 的「旧 web 视图也没调用」只对一半。保留它们不影响验收，但 2 个方法零测试覆盖、也是误导性注释。 | `check/evidence/static.txt`：`PASS 两页不调用 graph()`、`PASS 两页不调用 concept()`、`PASS 旧 graph-view.js 确实调用 api.graph（RESULT 说…不准确）`、`NOTE console-api.ts 保留 graph()/concept()… dead code`；`packages/dsh-horon/web/graph-view.js:412` |
| L3 | **与旧控制台的小行为差异 4 处（2 处已记录、2 处未记录）。** 已记录：审核卡片点概念名跳解剖改成只展示（驾驶舱无跨标签切换入口）、会话下拉标签从「宿主 — 多久前 (前缀)」简化为 `devonly`/`session_id`。未记录：①旧控制台切模式只 `hidden`，切回「解剖」仍保留当前概念；驾驶舱切标签会**卸载页面**（`modules/shell/src/client/cockpit/CockpitPanel.tsx:61-64` 只渲染 activePage），切回解剖回到选择态（搜索词也清空）；②旧 `app.js` 每 60 秒 `refreshSessions`，新页只在挂载时拉一次（切标签会重挂载，所以实际是「每次进页刷新」）；另旧搜索下拉 `pointerdown` 外点关闭，新页内联结果不关（非浮层，影响小）。都不触及冻结面/验收。 | `check/evidence/static.txt`：`NOTE 旧控制台切模式保留解剖状态 vs 驾驶舱切标签卸载页面 —— 未记录`；`packages/dsh-horon/web/app.js:174-180,322`；`modules/shell/src/client/cockpit/CockpitPanel.tsx:61-64` |
| L4 | **K13 文档仍是旧数字（主会话文件，非 ME3 地界）。** `packages/dsh-harness/tests/pages/README.md:43` 写「13 条测试」、`:47` 写「10 个页面」、`:91` 写「只有两条」白名单；`page-catalog.mjs:10` 还写「10 条 `cockpit.page.*`」。实测 15 条、12 页、4 条白名单。 | `check/evidence/static.txt`：`NOTE K13 README 仍写「13 条测试 / 10 个页面 / 白名单只有两条」`；`grep -n` 行号见左 |

**已核过、不算问题的点**

- 旧控制台审核卡片概念名不可点、旧顶栏「图谱/解剖/审核」模式切换、旧顶栏主题按钮、审核计数徽标（`app.js:157-166`）都是控制台外壳，没搬进两页是对的；两页各自有 `h3` 标题与 `data-harness-page`，K13 靠它区分。
- `ReviewPage` 成功后备注保留（React key 稳定）而旧视图刷新会清掉备注——是「更好」的差异，测试也按新行为断言，不算丢功能。
- 审核失败时新页仍显示 `待审修改（0）` 标题（旧页整页替换为错误）——不丢信息。
- 旧 `review-view.js` 的 `onChanged`（重画图谱）在驾驶舱里没有对应物；新页 `onChanged` 只重拉待审列表，图谱页自己挂载时取数，合理。

---

## 二、逐项探测

### 1. 视图搬运保真（旧 `review-view.js`/`dissection-view.js` ↔ 新两页）

**结论：审核（待审列表/差异/同意/回滚/审计/刷新/空态/错误）与解剖（会话下拉/搜索防抖/按 ID/neighborhood 详情/邻居跳转/返回/降级）逐条对得上；zh 文案零丢失、en 64 键齐全、旧类名逐个有 `.dshhw-*` 对应、29 项交互点都有代码对应。**

- **zh 文案**：把旧 `review-view.js` / `dissection-view.js` 里所有中文字面量（含模板片段）抽出来，逐条在新 `messages-zh.ts` 或两页源码里找到，**0 条缺失**（脚本 `static-probe.mjs` B1；旧 `app.js` 外壳的「刚刚 / 未知宿主 / 切换亮暗主题」3 条预期不搬，已单列）。
- **en 文案**：两页 `t()` 用到的 **64 个键**（含动态 `ROLE_KEYS`/`FIELD_KEYS`）在 zh 与 en 表里都存在；en 的 64 条 `review*`/`diss*` 无一夹中文。
- **类名**：旧 `app.css` 的 26 个 review/dissection 类（`review-page`、`diff-field`、`concept-head`、`when-box`、`meta-grid`、`panel-section`、`rule-item`、`view-placeholder`、`muted` …）逐个映射到 `.dshhw-*` 并在 `styles.ts` 有定义；两页源码里 69 个静态 class token 全部有样式（DS 类除外）。
- **交互清单 29 项**：同意→approve、回滚→rollback、刷新、审计（新增页头按钮，POST audit）、处理中/成功/失败三态、空列表、读取失败、字段差异（正文/书腰、修改前/后、空值（空））、新增/删除徽标、会话下拉、会话失败退回 devonly、250ms 防抖、最多 12 条、Enter 打开第一条、Escape 清空、按 ID 解剖、neighborhood 带 `session_id`、切会话重载、加载中、读取失败、← 图谱、guard 放行/拦截、通电/熄灭、元信息五项、组合成员/钩子/守卫/抑制、侧栏三类相关 + 关系占位、邻居条目角色/状态/权重、体积 0 B/B/KB、邻居点击再解剖——全部有代码对应，且多数有产物测试行为断言。
- **取舍**：见 L3。`RESULT.md` 的「取舍说明」确实写明了 `openNode` 与 `session_id` 两处。

### 2. 路由与数据

**结论：两页实际用到的 7 条 `/dsh-horon/api/*` 在宿主 `console.ts` 与 `console_api.py` 都真实存在、方法/参数与旧 `api.js` 一致；ME3 没改宿主、没补路由；空库降级与旧控制台逐字一致；`graph`/`concept` 未调用（见 L2）。**

- 四层逐条对拍（旧 `web/api.js` ↔ 新 `kit/console-api.ts` ↔ `modules/memory/src/host/console.ts` ↔ `console_api.py`）：`sessions`、`graph`、`concept`、`neighborhood`、`search`、`reviews`、`approve`、`rollback`、`audit` **9 条全在位**；两页用到的 7 条：`GET reviews`、`POST reviews/{id}/approve`、`POST reviews/{id}/rollback`、`POST audit`、`GET sessions`、`GET concepts/search?q=`、`GET neighborhood/{id}?session_id=`。
- 前缀从相对 `api/` 改成冻结绝对前缀 `/dsh-horon/api/`；非 2xx 取 `detail`、否则截断 300 字、带 `status`，与旧 `ApiError` 一致；`session_id` 与 `q` 都 `encodeURIComponent`。
- 宿主/控制台自基线未改：`git diff e8c1a7b..HEAD -- modules/memory/src/host modules/memory/console_api.py modules/memory/web` 为空。
- 空库（无 `horon.db`）实测：`GET /api/reviews` → `404 {"detail":"记忆库文件不存在。"}`、`GET /api/sessions` 同；页面显示 `读取失败：记忆库文件不存在。` / `读取会话列表失败：记忆库文件不存在。`（会话退回「离线（devonly）」）/ `搜索失败：记忆库文件不存在。` / 按 ID 后 `读取失败：记忆库文件不存在。`——与旧控制台同一套文案。未知接口 `GET /api/nope` → 404 `not found`。
- 运行时未就绪（K13 无 `horon-src`）→ 宿主 `503 {detail:"Horon runtime is not ready"}`，两页走同样的三条/四条错误文案；K13 白名单按 method+path+status 精确放行 `GET /dsh-horon/api/reviews` 与 `GET /dsh-horon/api/sessions` 两条 503（各命中 2 次 = 1 请求 + 1 资源错误）。

### 3. 测试真假

**结论：383 条没有 skip/todo/only，没有 `|| true`，页面测试跑真实构建产物块并断言真实请求路径/方法/重拉；我另做 4 处变异全部红→绿，没有被写死或放水的断言。**

- `modules/memory/test` 全目录：`.skip/.todo/.only/xit/xdescribe` **0 命中**；`|| true` **0 命中**；运行输出 `tests 383 / pass 383 / fail 0 / cancelled 0 / skipped 0 / todo 0`（360 宿主 + `pages.test.mjs` 9 + `pages-contract.test.mjs` 5 + `pages-review-dissection.test.mjs` 9）。
- 新增测试质量：9 条跑 `packages/dsh-harness/dist/client.ReviewPage.js` / `client.DissectionPage.js`（node:vm + 自带 hooks 运行时），断言请求次数/路径/方法/query、备注三态、按钮禁用恢复、重拉计数、详情各段标题与文本、权重、Enter/Escape、卸载后套件不可用；契约测试 5 条断言六页 key/label/order/组件/导出、生成物、11 页相对顺序、`data-harness-page`、样式类族与标题键、模块边界。`pages-contract.test.mjs` 从四页改六页只**增加**断言（4→6、加两页冻结行/类/标题），没有删或放宽旧断言。
- **反向验证（我自己重做，没复用开发的 3 段：order / data-harness-page / approve）**——在副本里改坏、重建、跑测试、还原、重建、复绿：

```
== M1 解剖搜索参数 q → query（console-api.ts）
  PASS … 必须红 —— exit=1 tests 9 fail 1 pass 8
      红证据：✖ 解剖页：挂载渲染… | AssertionError [ERR_ASSERTION]: The input did not match the regular expression /q=alpha/. Input:
  PASS … 还原后 pages-review-dissection 绿 —— exit=0 tests 9 fail 0 pass 9
== M2 审核回滚路由 /rollback → /rollbacks（console-api.ts）
  PASS … 必须红 —— exit=1 tests 9 fail 1 pass 8
      红证据：✖ 审核页：同意 / 回滚… | AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
  PASS … 还原后 pages-review-dissection 绿 —— exit=0 tests 9 fail 0 pass 9
== M3 页面标签「审核」→「审核改」（module.json，不重生成）
  PASS … 改坏后重建必须红（清单与生成物不一致） —— exit=1
      红证据：- packages/dsh-harness/src/generated/modules.ts: 内容与模块清单不一致（未重新生成）
  PASS … pages-contract 必须红 —— exit=1 tests 5 fail 1 pass 4
      红证据：✖ module.json：六页 key / 标签 / order / 组件 / 导出名与冻结面一致 | AssertionError…页面 key / 标签 / order 必须与冻结面一致
  PASS … manifest:check 必须红 —— exit=1
  PASS … 还原后 pages-contract 绿 / manifest:check 绿
== M4 解剖权重文案改了（messages-zh.ts）
  PASS … 必须红 —— exit=1 tests 9 fail 1 pass 8
      红证据：✖ 解剖页：详情展示… | AssertionError [ERR_ASSERTION]: neighbors plain + 激活 + 权重
  PASS … 还原后 pages-review-dissection 绿 —— exit=0 tests 9 fail 0 pass 9
reverse: 21 PASS / 0 FAIL
```

（`check/evidence/reverse.txt`；开发自己的三段红日志 `worklog/me3/evidence/reverse.txt` 我也核过，有 `AssertionError`/`fail` 细节，不是只贴退出码。）

### 4. 隔离 DSH（13227，只装 `dsh-harness`）

**结论：49 PASS / 0 FAIL。11 标签顺序正确、两页块真按需、空库 4 条 404 降级文案与旧控制台一致、补库后审核/解剖交互全通、未捕获异常 0、console error 只有 4 条 404 资源日志、数据只落隔离 dataDir、端口/进程清干净。**

- 装配：profile 依赖只有 `dsh-harness`（无 `dsh-horon`）；`harness-memory` 行 `ACTIVE`、`activeModules` 含 `memory`；`/dsh-horon/_dsh/prepare` 200。
- 标签：`["设计系统","架构建模","Horon 记忆","Horon 图谱","Horon 配置","Horon 维护","审核","解剖","技能","技能预设","插件更新"]`（只装 harness → 11 个；12 页见 L1）。
- 按需块：首屏只有 `client.DesignSystemPage.js`；点「审核」→ 请求 `client.ReviewPage.js` 且此时**还没**请求 `client.DissectionPage.js`；点「解剖」→ 请求 `client.DissectionPage.js`。
- 空库：`horon.db` 不存在时 4 条 404 依次是 `reviews`、`sessions`、`concepts/search?q=alpha`、`neighborhood/1?session_id=devonly`；未捕获异常 0；console error 恰 4 条 `Failed to load resource: ... 404`。
- 补库（写非空桩 `horon.db`）：审核页 `待审修改（1）` + `#1`；点「同意」→ `POST /reviews/1/approve` 200 + 备注「已完成」；点「审计」→ `POST /audit` 200 + `<pre>ok</pre>`；解剖页会话选中 `session-stub`、搜索 `alpha` 出结果、点结果 → `neighborhood/1?session_id=session-stub` 200、详情 `#1` + 关系占位 + 体积 `0 B`、按 ID `2` → `#2`、`← 图谱` 回选择态；补库后没有新增 ≥400 响应。
- 数据落点：`horon.db` 在隔离 `dataDir`（`chk-me3/iso/horon-data`）；`DSH_HOME`/`HOME` 都在 `chk-me3/iso` 下（DSH 进程 `/proc/<pid>/environ` 核对过）；隔离 HOME 下没有 `.horon`，隔离 DSH_HOME 下没有 `.horon`。**没有读/写真实 `~/.dsh`、`~/.horon`**（脚本开头拒绝非隔离目录）。
- 收尾：`端口 13227 已释放`、`DSH 进程已退出 exit=0`。

### 5. K13 与 locale

**结论：`baseline.json`/`page-catalog.mjs` 两页条目（key/label/order/selector/source）与 `module.json`、源码逐项对得上；`locale.ts` 的 en 标题 `Review`/`Dissection` 正确；K13 15 条在我的副本里复现（13227，15 passed）。**

- baseline 12 页；`horon-review` position 7 / order 31 / label 审核 / plugin dsh-harness / selector `.dshhw-page:has(h3:text-is("审核"))` / source `modules/memory/module.json:44`；`horon-dissection` position 8 / order 32 / label 解剖 / selector `.dshhw-page:has(h3:text-is("解剖"))` / source `modules/memory/module.json:51`；两处 `source` 指的那一行确实是 `"key": "..."` 声明（不是碰巧出现）。
- page-catalog 两页条目与 baseline 逐字段相等；`DEFAULT_ALLOWED_FAILURES` 与 baseline 的 `allowedFailures` 逐条相等（4 条，含 `why`），新增两条是 `GET /dsh-horon/api/reviews` 503 与 `GET /dsh-horon/api/sessions` 503。
- `libs/kernel/src/locale.ts:54-55`：`page.horon-review.title: text('审核','Review')`、`page.horon-dissection.title: text('解剖','Dissection')`；页面标签链路（`packages/dsh-harness/src/client/entry/labels.ts` → `dsh-harness:pages` 命名空间）确认会取这两个键，缺了才退回 `module.json` 的中文 label。
- K13 复现：在 `refactor/harness` 副本（`lead` 工作树拷贝）里 `K13_ISO_ROOT=chk-me3/iso-k13 K13_PORT=13227 playwright test` → **`15 passed (1.9m)`**；12 页全部打开；审核/解剖各 `控制台 error 0；未捕获异常 0；失败请求 0（白名单命中 2 条）`；合计 `控制台 error 0；未捕获异常 0；失败请求 0（白名单命中 8 条）`；清理后端口空闲。
- `module.json` 两页（审核 31 / ReviewPage；解剖 32 / DissectionPage）与生成的 `modules.ts` 两行都在；构建产物 11 个页面块，`client.js` 对两块都是 `require.async`，两块各自只 `require("react")`。

### 6. 地界与残留

**结论：旧包一行未改、ME3 提交只碰地界内文件、工作树干净、共享测试/K13 基线未改、端口与进程清干净。**

```
$ git -C me3 diff --stat e8c1a7b..HEAD -- packages/dsh-horon     # 空
$ git -C me3 diff --name-only e8c1a7b..HEAD -- packages/dsh-harness/test packages/dsh-harness/tests tools libs/kernel libs/dsh-api tools/harness-manifest   # 空
$ git -C me3 show --name-only --format= 39112ef   # 17 个文件：modules/memory/** + packages/dsh-harness/src/generated/modules.ts + docs/plan/worklog/me3/PROGRESS.md
$ git -C me3 show --name-only --format= 3ddd7bd   # 13 个文件：全在 docs/plan/worklog/me3/**
$ git -C me3 status --porcelain     # 检查中（提交前）
?? docs/plan/checks/me3/
$ git -C me3 status --porcelain     # 检查提交后
(空)
```

- 旧包 `packages/dsh-horon/**` 自基线 `e8c1a7b` 起 **0 行变更**；`modules/memory/src/host`、`console_api.py`、`modules/memory/web` 0 行变更（ME3 没补路由、没动控制台）。
- `tools/baseline/**`、`tools/agent/**`、`packages/dsh-harness/tests/**`、`packages/dsh-harness/test/*`、`libs/kernel/**`、`tools/harness-manifest/**` 均未改（K13 基线与 locale 是主会话在 `refactor/harness` 上改的）。
- 收尾命令输出：`ss -ltn` 无 13227；`pgrep -af 'dsh/lib/bin.js web'` 只剩主 GUI 的 13080（不是我起的）；`pgrep -af 'chk-me3/...'` 无；`chk-me3` 临时根已删除；`~/.dsh`/`~/.horon` 未读写（HOME/DSH_HOME 隔离并在子进程复核）。

---

## 三、给主会话的建议

1. **K13 的 12 页与「只装 dsh-harness」二选一**：按现在合入态 K13 装两个包（`dsh-harness` + `dsh-credentials-vaultwarden`）才是 12 页；CR2 把凭证库页搬进 `modules/credentials` 之后，K13 才能只装 `dsh-harness` 保持 12 页。
2. **删旧包（ME4）前**：把 `console-api.ts` 的 `graph()`/`concept()` 要么删掉、要么改成注释写明「旧控制台遗留、模块六页不用」；同时修正 `worklog/me3/RESULT.md:144` 那句「旧 web 视图也没调用」。
3. **K13 文档**：更新 `packages/dsh-harness/tests/pages/README.md` 的「13 条测试 / 10 个页面 / 白名单只有两条」与 `page-catalog.mjs:10` 的「10 条 `cockpit.page.*`」到 15 / 12 / 4 / 12。
4. **如果在意与旧控制台的细节等价**：在 `RESULT.md` 补一句「驾驶舱切标签会卸载页面，解剖状态/搜索词不跨标签保留；旧控制台 60 秒会话刷新改成了每次进页拉取」，免得后面有人当回归报。
5. **保留现在两页的测试姿势**：新页改任何请求参数/路由/文案/清单，`mod-memory:verify` 的 9 条产物测试 + 5 条契约测试会红（我 4 处变异都验证过）；别把它们挪进需要真实 DSH 才能跑的用例。
6. **验证隔离 DSH 时别复用开发脚本**：用 `docs/plan/checks/me3/check/iso-check.mjs`（13227、只装 harness、桩运行时、11 标签 + 空库 404 + 补库交互）能独立复跑；K13 用 `K13_ISO_ROOT`/`K13_PORT` 指到自己的临时根，别撞 13214/13215/13216。
