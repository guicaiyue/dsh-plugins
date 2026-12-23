# SH3 · 外壳 · 左侧面板 —— 结果

分支 `wp/sh3`（工作树 `~/work/worktrees/dsh-plugins/sh3`），基于 `refactor/harness` `a0e1e2c`。

| 提交 | 内容 |
| ---- | ---- |
| `c206341` | **搬**：宿主行 + 浏览器半边按职责拆分 + 测试跟着搬（行为与旧包一致，含两条既有 bug 的旧行为） |
| `98b5bf5` | **改**：修 K12a 复现的两条 bug + 各自回归测试 + worklog（RESULT/BLOCKED/PROGRESS/证据脚本） |

## 做了什么

### 宿主半边（`modules/shell/src/host/`）

- `leftpanel-state.ts`（319 行）：`$DSH_HOME/left-panel.json` 的归一化
  （`normalizeHidden` / `normalizeCollection` / `normalizeDocument`）、按补丁合并的串行 store、
  `/api/left-panel/state` 的 node 路由 handler（GET/POST/405/400/`state-failed` 与旧包逐字同形）。
  共享件用 `@dsh-harness/kernel`：`resolveDshHome`、`readJsonFile` / `writeJsonFile`（原子写 + 0600）、
  `createGuardedRoutes`（鉴权闸，fail-closed）、`writeNodeJson`。
- `leftpanel.ts`（22 行）：Loader 行 `name = 'harness-leftpanel'`、`inject = ['webServer']`、`apply`。
- `modules/shell/module.json` 加第二行宿主（`subpath: leftpanel` / `id: harness-leftpanel` /
  `entry: src/host/leftpanel.ts`）；`pnpm -s nx run dsh-harness:manifest:write` 重生成
  `cordis.patch.yml`、`packages/dsh-harness/package.json` 的 exports、`src/generated/modules.ts`。

### 浏览器半边（`modules/shell/src/client/leftpanel/`，旧 `client/client.js` 1660 行单文件）

14 个文件，单个 ≤ 400 行：`constants`（对外契约）/ `messages`（kernel `MessageCatalog` +
`createTranslator` 兜底）/ `types` / `state`（投影、归一化、共享状态模型）/ `mirror`（首屏镜像）/
`dom`（行列表遍历与隐藏标记）/ `collection-row` + `collection-card` + `overflow` + `collection`
（集合行、浮层卡片、外壳「更多」菜单、挂载/拆卸/重画）/ `settings`（设置页 section）/
`host-bridge`（宿主往返）/ `services`（服务、localStorage、locale、React 的解析缝）/
`mount`（装配）+ 薄门面 `index`。

入口 `mountLeftpanel(ctx, options?)`：顶层零副作用，每次调用自建状态、自注样式、自订阅，
`dispose()` 全部摘掉（M0 V1 可重入；测试里「dispose 再 mount」只留一份样式/行/卡片/监听器）。

### 两条既有 bug 的根因与修法

- **bug ①（运行时关集合模式不清理 DOM）**：旧 `paint()` 只在 `enabled === true` 分支里动 DOM，
  关掉模式时既不 `unmountCollection()` 也不摘 `nav` 上的 `data-dsh-leftpanel-pinned`，注入的
  集合行、浮层卡片、折起的「更多」与文档级 `pointerdown` 监听器全留着。
  修法（`collection.ts` 的 `paint()`）：**只要没折起来就 `unmount()`** —— 集合模式关掉、行列表
  没渲染、挂载抛错三种情况都走同一条清理；再 `applyRowMarks(用户隐藏集)` 恢复行可见性。
- **bug ②（并发 POST `hidden` 与 `collection` 丢更新）**：旧 handler 先 `await store.read()` 拿快照，
  再把两个半区一起写回；两个请求交错时后写的那个拿旧快照覆盖掉前一个改的那一半。
  修法：读取与合并都放进同一条串行写链（`store.patch()`，省略的半区在**写的那一刻**取当前值），
  第二个请求读到的是第一个已经落地的结果。

### 与旧包的差异（都是内部实现，不改对外行为）

- 去掉旧表里没人用的三条文案键 `lang` / `collectionTitle` / `collectionEmpty`；
- 设置页开关的可访问名原来拼的是不存在的 key（`leftPanel.show` / `leftPanel.hide`），
  改用 `hiddenTag` / `shownTag`（`Plugins — 已隐藏`）；
- 图标的内联 `style:{display:'block'}` 改成 `.lp-ico` 类（设计门禁口径）；
- 旧包里定义了但从未调用的 `trackCardPosition()` 与未使用的 `SUB_ATTR` 不再搬；
- 宿主写失败不再「乐观更新内存」：写盘成功才更新缓存（响应形状不变）。

## 冻结的数据兼容（brief 要求写明确切名字与格式）

| 项 | 值（逐字） |
| -- | ---------- |
| 数据文件 | `$DSH_HOME/left-panel.json`（`join(homeDir, 'left-panel.json')`） |
| 文档 | `{ "version": 1, "hidden": string[], "collection": { "enabled": boolean, "selectedId": string \| null } }`，2 空格缩进 + 末尾换行，权限 0600 |
| 路由 | `/api/left-panel/state`（GET/POST，认证栅栏 `auth: 'required'`，无匿名白名单） |
| 隐藏集镜像 | `localStorage['dsh-leftpanel:hidden']` = 去重排序后的 id **JSON 数组**（如 `["cockpit","plugins"]`） |
| 集合镜像 | `localStorage['dsh-leftpanel:collection']` = `{"enabled":boolean,"selectedId":string\|null}` **JSON 对象** |
| 设置页 section | `settings.section` id `left-panel`、order 18、locale 命名空间 `leftPanel` |
| 内部 DOM 钩子（允许变，保持原值） | `data-dsh-leftpanel-hidden` / `-collection` / `-card` / `-more-hidden` / `-pinned` / `-harvest` |

数据兼容实测（`node docs/plan/worklog/sh3/data-compat.mjs`，直接 import 旧包 `index.js` 与
新模块源码对拍）：

```
PASS 旧包写入旧格式文档 — {\n  "version": 1,\n  "hidden": [\n    "cockpit",\n    "plugins"\n  ],\n  "collection": {\n    "enabled": false,\n    "selectedId": "cockpit"\n  }\n}\n
PASS 新实现读旧文档一致 — {"version":1,"hidden":["cockpit","plugins"],"collection":{"enabled":false,"selectedId":"cockpit"}}
PASS 新实现写回、旧包仍能读 — {\n  "version": 1,\n  "hidden": [\n    "plugins"\n  ],\n  "collection": {\n    "enabled": false,\n    "selectedId": "cockpit"\n  }\n}\n
PASS 更老的文件（无 collection 键）新旧读法一致
PASS 旧存储键的旧值，新读法一致 — ["plugins","cockpit"] / {"enabled":false,"selectedId":"cockpit"}
PASS 新写回的存储键，旧读法（JSON.parse + 同规则归一化）仍能读

6 checks passed
```

## 验收逐项（命令 + 实际输出）

### 1. `mod-shell:verify`

```
$ pnpm -s nx run mod-shell:verify --skip-nx-cache
ℹ tests 66
ℹ pass 66
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
 NX   Successfully ran target verify for project mod-shell and 4 tasks it depends on
```

> 15（SH1）→ 66；新增 51：宿主 14 + 浏览器 28 + 清单契约 7 + `shell.module.test.mjs` 里加严 1 条（两行宿主）。
> 测试拆在 `shell.leftpanel-host.test.mjs` / `shell.leftpanel-client.test.mjs` /
> `shell.leftpanel.module.test.mjs`，夹具在 `test/helpers/leftpanel-dom.mjs`。

### 2. 八包 verify 与 `dsh-harness:verify`

```
$ pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static --skip-nx-cache
 NX   Successfully ran target verify for 8 projects and 12 tasks they depend on
eight-packages exit=0
```

逐包数字（`pnpm agent:verify` 的汇总行，12 包里与旧包有关的八行）：

```
dsh-cockpit 15 · dsh-leftpanel 69 · dsh-design-system 14 · dsh-context-domains 83
dsh-horon 360 · dsh-plugin-updater 34 · dsh-credentials-vaultwarden 110 · dsh-archify-projects 217
= 902，全部 0 fail / 0 skipped（旧包 dsh-leftpanel 仍是 69）
```

```
$ pnpm -s nx run dsh-harness:verify --skip-nx-cache ; echo exit=$?
✔ dsh-harness:manifest:check / build / typecheck / test
✔ workspace-tools:boundaries / dsh-compat / deps / mobile-runtime / selftest
✘ dsh-api:verify   ← 唯一红：libs/dsh-api 的接口清单要重生成（见 BLOCKED §1）
exit=1
```

单独跑 `dsh-harness` 自己的四个目标都绿：

```
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache ; echo exit=$?   → exit=0
$ pnpm -s nx run dsh-harness:build --skip-nx-cache                             → harness build ok: lib/index.js + 3 个模块行入口；dist 入口 client.js + 块 client.DesignSystemPage.js, client.MemoryPage.js
$ pnpm -s nx run dsh-harness:typecheck --skip-nx-cache ; echo exit=$?        → exit=0（含 modules/shell/tsconfig.json）
$ pnpm -s nx run dsh-harness:test --skip-nx-cache ; echo exit=$?             → exit=0
```

K6 的 `kernel.test.mjs` / K13 的 `bundle.test.mjs` **没有改、也没有红**（新增宿主行不影响它们的
清单推导断言），所以这两处没有 BLOCKED 项。

### 3. 清单 / 构建 / lint / 边界

```
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache   → exit=0
$ pnpm -s nx run dsh-harness:build --skip-nx-cache            → exit=0
$ pnpm exec eslint modules                                    → exit=0（0 error，0 warning）
$ pnpm -s nx run workspace-tools:deps                         → exit=0，0 违规
$ pnpm -s nx run workspace-tools:boundaries                   → exit=0
$ pnpm -s nx run workspace-tools:dsh-compat                   → exit=0
$ pnpm -s nx run contract-guard:verify                        → exit=0（两条 left-panel 不可变标识照旧）
$ pnpm exec tsc -p modules/shell/tsconfig.json                → exit=0
```

### 4. `pnpm agent:verify`

```
$ pnpm agent:verify ; echo exit=$?
agent:verify → FAIL
摘要: 6/7 道门禁通过；12 个包 1101 个测试（fail=0, skipped=0）；未通过：nx-verify

  gate         agent:selftest  — exit=0 · tests=26 fail=0 skipped=0 · 0.3s
  gate         workspace-tools:boundaries  — exit=0 · 12.1s
  gate         workspace-tools:dsh-compat  — exit=0 · 0.5s
  gate         workspace-tools:selftest  — exit=0 · 0.3s
  gate         workspace-tools:mobile-runtime  — exit=0 · 0.4s
  gate         contract-guard:verify  — exit=0 · 0.9s
  gate         [fail] nx-verify  — exit=1 · 12 个包 · 1101 tests / 0 fail / 0 skip / 0 todo / 0 cancelled · 5.6s
  package      dsh-archify-projects  — tests=217 · 基线 217
  package      dsh-cockpit  — tests=15 · 基线 15
  package      dsh-context-domains  — tests=83 · 基线 83
  package      dsh-credentials-vaultwarden  — tests=110 · 基线 110
  package      dsh-design-system  — tests=14 · 基线 14
  package      dsh-harness  — tests=16 · 基线 16
  package      dsh-horon  — tests=360 · 基线 360
  package      dsh-leftpanel  — tests=69 · 基线 69
  package      dsh-plugin-updater  — tests=34 · 基线 34
  package      kernel  — tests=104 · 基线 104
  package      mod-shell  — tests=66 · 基线 15，+51（基线可更新）
  package      ui  — tests=13 · 基线 13
  baseline     [info] tools/baseline/verify-baseline.json  — 当前实际合计 1101 · 基线文件记的是 1050 · 1 个包实际数大于基线（mod-shell 15→66）

错误:
  - [nx-exit] (nx-verify) nx run-many 退出码 1（没有解析到具体测试计数问题，见 outputTail）
[ELIFECYCLE] Command failed with exit code 1.
```

12 个包 1101 个测试、0 失败 0 跳过；`mod-shell` 15 → 66（基线可更新，见 BLOCKED §4）。
`nx-verify` 的 exit=1 只有一个来源：`dsh-harness:verify` 依赖的 `dsh-api:verify`
（`libs/dsh-api` 的接口清单 122 → 126 未重生成，见 BLOCKED §1）。

### 5. 隔离 DSH 实测（端口 13194，隔离目录 `~/work/tmp/2026-12-23/iso-sh3/home`）

`node docs/plan/worklog/sh3/isolated-dsh.mjs` → **PASS 16，FAIL 0**（完整输出见
`docs/plan/worklog/sh3/isolated-dsh.out`）：

```
PASS [0a] profile 里只装了 dsh-harness，没有旧 dsh-leftpanel
PASS [0b] DSH 进程自己的 DSH_HOME 是隔离目录（/proc/<pid>/environ）
PASS [1a] harness-leftpanel 行装上了且在注册表里 ACTIVE（dsh-harness/leftpanel fiber=ACTIVE）
PASS [1b] 路由在认证栅栏里：无 cookie → 401
PASS [1c] 带 cookie 的 GET 回默认文档，且不建文件
PASS [2a] POST 写进 $DSH_HOME/left-panel.json（= {"version":1,"hidden":["cockpit"],"collection":{"enabled":true,"selectedId":"插件"}}）
PASS [3a] 重启 DSH 后 GET 仍是刚才那份文档
PASS [4a] 真页面里有侧栏行列表 [["插件","自动化任务","更多"]]
PASS [4b] 集合行注入、面板行全折起、行列表钉住、卡片在 body 上（含「更多」折进卡片：面板 2 + 溢出 2）
PASS [4c] 排序：卡片按投影顺序逐行摊两列（阅读序 ["插件","自动化任务","浏览更多插件","创建你的插件"]）
PASS [4d] 悬浮集合行展开卡片（高亮第一项），Esc 关掉
PASS [4e] 隐藏：设置页开关改状态 → 写宿主 + 写首屏镜像（键名与格式不变）
PASS [4f] 收纳：关集合模式 → 行/卡片/钉标记清掉、行按隐藏集显示（bug ① 在真页面不复现）
PASS [4i] 有选中项时点集合行直达该面板（没有 layout 服务 → 退回点真实行）
PASS [4g] 控制台 0 error
PASS [4h] 重启后再挂：宿主状态是权威（清掉镜像仍按宿主文件隐藏）

DSH 已停；端口 13194 占用：空
```

浏览器半边的挂载方式见 BLOCKED §2：`packages/dsh-harness/src/client/entry.tsx` 属 SH4，
SH3 用 tsdown 把 `mountLeftpanel` 打成普通脚本注入真页面，用**真侧栏 DOM + 真 Chrome**验证。

### 6. 反向验证（红 → 绿）

**(a) bug ①（把 `paint()` 还原成旧行为：只在 `enabled === true` 分支里 unmount）**

```
$ node --test modules/shell/test/shell.leftpanel-host.test.mjs modules/shell/test/shell.leftpanel-client.test.mjs
✖ bug ① 回归：运行时关掉集合模式，注入的行/卡片/钉标记/折起的「更多」都清掉，行恢复可见
✖ 外壳「更多」的条目进卡片第二层（接在面板后面），启动器折起；关模式放回来
✖ bug ② 回归：并发 POST hidden 与 collection 都落地，不丢更新
ℹ tests 44 / pass 41 / fail 3
```

还原后：`ℹ tests 66 / pass 66 / fail 0 / skipped 0`。

**(b) bug ②（把 handler 还原成「先读快照再整份写回」）**

同上一次红里第三条 `✖ bug ② 回归`（并发 POST 后 `hidden` 被 `collection` 的旧快照盖掉）；
还原后 66/66 绿。

**(c) 数据文件读写（把写盘文档的 `hidden` 字段丢掉）**

```
$ node --test modules/shell/test/shell.leftpanel-host.test.mjs
✖ POST 落盘：文档形状、字段顺序、2 空格 + 末尾换行、0600、无残留临时文件
✖ POST 可以只带一半：另一外一半保持原样；非数组 hidden 归零但不碰 collection
✖ 旧格式文件（没有 collection 键、带多余字段）读得回来，下一次写把它归一化
✖ 数据兼容：旧包写的那一份文档读进来原样一致，再写回去旧读法照样读得出
✖ bug ② 回归：并发 POST hidden 与 collection 都落地，不丢更新
✖ store 直接并发 patch 也不丢：两个半区各改各的
✖ 请求体从流里读（真实 node 请求的形状），超过上限 400
ℹ tests 15 / pass 8 / fail 7
```

还原后：`ℹ tests 15 / pass 15 / fail 0`。

**(d) 清单（把 `module.json` 的页面 order 从 5 改成 99，不重生成）**

```
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache ; echo exit=$?
→ exit=1（"生成物与模块清单不一致"）
$ node --test modules/shell/test/shell.module.test.mjs modules/shell/test/shell.leftpanel.module.test.mjs
✖ module.json 与目录名一致；宿主行仍是 harness-shell，页面是 design-system
✖ 页面 key / 标签 / 顺序与 K13 页面基线和 K10 契约守卫一致
ℹ tests 12 / pass 10 / fail 2
```

还原后：`manifest:check exit=0`，`ℹ tests 12 / pass 12 / fail 0`。

## 清理与现场

- 提交：`c206341`（搬）+ 本提交（改 / worklog）。
- `git status --porcelain | wc -l` → 见最后一条消息里的实测值。
- 端口 13194：`ss -ltnpH | grep ':13194 '` → 空（隔离 DSH 脚本结束时会 SIGTERM 整组并核对端口）。
- 起的进程：只有隔离 DSH（脚本内 spawn，`detached` 进程组，结束时 SIGTERM → SIGKILL 兜底）；
  没有常驻进程、没有系统服务改动、没有 `~/.dsh` 写入（脚本开头无条件 `export DSH_HOME=<隔离>`
  并让子进程回报 `/proc/<pid>/environ`）。
