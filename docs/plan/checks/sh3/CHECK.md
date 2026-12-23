# SH3 · CHECK

**总判断：要加限定条件** —— 被检查包的核心结论（搬代码、修 K12a 两条既有 bug、数据兼容、冻结面、66 条测试）都由我的独立重跑确认站得住；但有 4 条限定条件，其中第 1 条是**合入树的产品行为缺口**（左侧面板界面还没被浏览器入口挂载），第 2 条是**契约守卫声明行未迁且 BLOCKED 未记**，见 §10。

- 工作树：`/home/xirizhi/work/worktrees/dsh-plugins/sh3`，分支 `wp/sh3`，被检查 HEAD `e9da69b`（被检查的两个提交 `c206341` 搬 / `98b5bf5` 改）。主会话已合入 `refactor/harness`（`34a695a merge SH3`）。
- 检查者：`sh3-check`（没有写过被检查的代码）。开发文件一个字节没改；只新建了 `docs/plan/checks/sh3/check/**` 与 `docs/plan/checks/sh3/CHECK.md`，临时副本都在 `/home/xirizhi/work/tmp/2026-12-23/chk-sh3/`（每次跑完已删）。
- 没有读 `~/.dsh`、没有碰 `dsh-dev`、没有访问 `13080`/`:3080`、没有 push / 打标签 / 全局安装；隔离 DSH 用端口 **13198**、隔离目录 `chk-sh3/iso/home`；杀进程前都 `pgrep -af` 看过，只杀自己起的。
- 全部探测可从零重跑：`bash docs/plan/checks/sh3/check/run-check.sh`（先删自己的临时目录也能跑；最后一次完整输出在 `check/logs/last-run.log`，被 `check/logs/.gitignore` 忽略）。最后一次：**SELF-CHECK PASS=27 FAIL=0**。

---

## 1. 对照 SH3 任务书的每条验收（我自己的重跑）

| 验收 | 开发说法 | 我的重跑 | 判定 |
| --- | --- | --- | --- |
| 1 `mod-shell:verify --skip-nx-cache` | 66/0/0（原 15） | exit=0，`ℹ tests 66 / pass 66 / fail 0 / skipped 0 / todo 0` | 通过 |
| 2 八旧包 902/0/0 | 902 | 只重跑 `dsh-leftpanel`：69/0/0；且旧包相对 `a0e1e2c` 与工作树都是 **0 字节改动** | 通过（其余七包主会话已确认） |
| 2 `dsh-harness:verify` | 唯一红 `dsh-api:verify`（BLOCKED §1） | 本工作树 exit=1，`Failed tasks: - dsh-api:verify`，其余任务绿（manifest:check/build/typecheck/test、boundaries、deps、dsh-compat、mobile-runtime、selftest） | 与 BLOCKED 一致；**合入树已解决**（§10） |
| 3 manifest:check / build / eslint / deps | 全 0 | `workspace-tools:deps` 0 违规；`pnpm exec eslint modules` exit 0；`workspace-tools:boundaries` exit 0；manifest:check/build 在 harness verify 里绿 | 通过 |
| 4 `pnpm agent:verify` | 6/7，第 7 道挂在 dsh-api | 未整跑（合入后主会话已确认 7/7、12 包 1136） | 合入后通过 |
| 5 数据兼容 / 隔离 DSH / 端口释放 | PASS 16 / 端口空 | 我自己三份旧数据 + 旧/新 HTTP 对拍 + 自建隔离 DSH 15 PASS（13198）；端口空 | 通过，**但有条件**（§10 条件 1） |
| 6 反向验证红→绿 | 4 段 | 我另做 4 段（不同断点）+ 自己的并发探测：红→还原绿 | 通过 |

重跑命令与输出（`check/logs/last-run.log` 的 `[B]`）：

```text
$ pnpm -s nx run mod-shell:verify --skip-nx-cache
ℹ tests 66 / pass 66 / fail 0 / skipped 0 / todo 0
逐文件：shell.host 4 · shell.leftpanel-client 29 · shell.leftpanel-host 15 ·
        shell.leftpanel.module 7 · shell.module 5 · shell.page 6
旧包：ℹ tests 69 / pass 69 / fail 0 / skipped 0
$ pnpm -s nx run dsh-harness:verify --skip-nx-cache
  exit=1；失败任务：- dsh-api:verify（其余任务绿）
```

---

## 2. 数据兼容是不是真

**结论：是真的。** 三条独立证据：

### 2.1 开发脚本重跑（`node docs/plan/worklog/sh3/data-compat.mjs`）

```text
PASS 旧包写入旧格式文档 / PASS 新实现读旧文档一致 / PASS 新实现写回、旧包仍能读
PASS 更老的文件（无 collection 键）新旧读法一致
PASS 旧存储键的旧值，新读法一致 / PASS 新写回的存储键，旧读法仍能读
6 checks passed
```

### 2.2 我自己造的三份旧数据（`check/probes/data-compat-probe.mjs`，11 PASS / 0 FAIL）

旧包 `packages/dsh-leftpanel/index.js` 的 `createStateStore` 与新实现 `modules/shell/src/host/leftpanel-state.ts` 的 `createLeftpanelStore` 读同一份临时文件，逐字段比对；再让新实现写回，旧包读一次：

| 自造旧数据 | 旧读 | 新读 | 新写回 → 旧读 |
| --- | --- | --- | --- |
| A 无 `collection` 键 `{version:1,hidden:["b","a"]}` | `{hidden:["a","b"],collection:{enabled:true,selectedId:null}}` | 同左 | `hidden:["plugins"]` 写回后旧包读一致，字节=`2 空格 + 末尾换行` |
| B `collection` 缺 `selectedId` `{enabled:false}` | `{enabled:false,selectedId:null}` | 同左 | 一致 |
| C `hidden` 含空串/重复/超长(121)/空白/数字/null/{}、`collection.enabled:'yes'`、`selectedId:'  cockpit  '`、多余字段 | `hidden:["a","b"]`、`enabled:false`、`selectedId:"cockpit"` | 同左 | 一致 |

```text
PASS [doc] A 无 collection 键（更老的文件）：新旧读法一致，且等于预期
PASS [doc] B collection 缺 selectedId：新旧读法一致，且等于预期
PASS [doc] C hidden 含空串/重复/超长/空白/非字符串：新旧读法一致，且等于预期
（三份的「新实现写回后旧包仍能读」也各 PASS；新写回字节与旧包格式逐字节同形）
```

### 2.3 旧/新 HTTP 行为对拍（`check/probes/host-parity-probe.mjs`，27 PASS / 0 FAIL）

把同一串请求分别打给**旧包**（走它真的 `ctx.inject(['connection'])` → `connection.fetch.register` 的 fetch handler）与**新宿主行**（`apply()` 注册的 `webServer` 路由 + 真实 `node:http` 服务器），比较状态码/响应体/content-type/cache-control/落盘字节：

```text
GET 空文档 · POST 两半（含脏值）· GET 写后 · POST 空对象 · POST null ·
POST 只带 collection · POST 非数组 hidden · POST 坏 JSON · POST 空体 ·
PUT 405 · DELETE 405   → 11 个用例状态码与响应体逐字节相同
[headers] 所有用例 content-type（application/json; charset=utf-8）与 cache-control（no-store）一致
[file] 每步落盘字节相同
[route] 路径 /api/left-panel/state 三处同值；新路由 kind=exact、auth=required
[auth] 无 peer → 401 unauthorized；源码里没有 anonymous 白名单
旧包 data-dsh-leftpanel-subcard 只声明未使用（subcard 不必搬）
```

> 说明：新旧都从 `$DSH_HOME` 读文件；旧包在 `apply` 时自己 `resolveHome()`，新实现在 `apply` 时 `resolveDshHome()`——`DSH_HOME` 非空取它、`~` 展开、空则 `~/.dsh`，两边解析规则相同（相对路径的 `resolve`/`normalize` 差别在同一个 cwd 下落到同一文件）。

### 2.4 两个浏览器存储键

用旧包 `client/client.js` 在 `node:vm` 里真跑（`packages/dsh-leftpanel/test/helpers/browser.mjs`）与新 `mountLeftpanel` 挂载，喂同一份 `rawHidden`/`rawCollection`（含脏值、坏 JSON、缺键），比快照：

```text
PASS [localStorage] D 正常旧值：旧 {"hidden":["cockpit","plugins"],"collection":{"enabled":false,"selectedId":"cockpit"}} = 新
PASS [localStorage] E 脏值（空串/重复/超长/空白/非字符串/非对象）：旧/新都读成 {"hidden":["a","b"],"collection":{"enabled":false,"selectedId":"cockpit"}}
PASS [localStorage] F 缺键 / 坏 JSON：旧/新都读成 {"hidden":[],"collection":{"enabled":true,"selectedId":null}}
PASS [pure] normalizeHidden 3 组、normalizeCollection 11 组逐值新旧一致
```

---

## 3. 两条既有 bug 修复的有效性

### 3.1 修法核对

- **bug ①（关集合模式不清理 DOM）**：根因在旧 `paint()`（`client.js:1263-1288`）只在 `collection.enabled === true` 分支里动 DOM。新 `collection.ts` 的 `paint()` 改成：没折起来（关模式 / 行列表没渲染 / 挂载抛错）就无条件 `unmount()`，再 `applyRowMarks` 恢复行可见。逐行读过，修法成立。
- **bug ②（并发 POST 丢更新）**：根因在旧 `handleState()` 先 `await store.read()` 拿快照再把两半一起写。新 handler 只把**带了的半区**放进 patch，`store.patch()` 把读取+合并放进同一条串行链（省略的半区取「写入那一刻」的值）。逐行读过，修法成立。

### 3.2 反向验证（我自己重做，`check/logs/last-run.log` 的 `[F]`）

| 断点（在临时副本里改，工作树不动） | 测试结果 | 还原 |
| --- | --- | --- |
| F1 把 `paint()` 还原成旧行为（只在 `enabled===true` 分支 unmount） | **fail 2**（`bug ① 回归` + `外壳「更多」…关模式放回来`），pass 42/44 | 绿 |
| F2 把 handler 还原成「先读快照再整份写回」 | **fail 1**（`bug ② 回归`），pass 43/44 | 绿 |
| F2′ 我自己的真实 HTTP 并发探测打同一份旧写法副本 | **fail 1**（`round 0 落盘 hidden=[]`，hidden 被盖掉） | — |
| F3 去掉 `normalizeHidden` 的 trim/去空/长度上限/空白检查/去重 | **fail 3**（归一化边界、旧格式文件、POST 落盘），pass 41/44 | 绿 |
| F4 把 `collection.enabled` 只认字面 `true` 放宽成 `Boolean(...)` | **fail 1**（客户端归一化边界），pass 43/44 | 绿 |
| 还原后 | `tests 44 / pass 44 / fail 0` | 绿 |

### 3.3 我自己写的并发 POST 测试（`check/probes/concurrent-post-probe.mjs`）

真实 `node:http` 服务器 + 真实 `IncomingMessage`/`ServerResponse`，走 `apply()` 注册出来的路由（handler 第三参给 peer）：

```text
PASS 并发 POST × 25 轮：每轮落盘都是 hidden + collection 齐全
     最后一轮落盘：{"version":1,"hidden":["p24"],"collection":{"enabled":false,"selectedId":"sel24"}}
PASS 三个并发 POST（hidden / collection / hidden）：hidden=["x2"] collection={"enabled":false,"selectedId":"c1"}
SUMMARY pass=3 fail=0
```

同一脚本对「bug② 已还原」的副本：`FAIL round 0 落盘 hidden=[]`（SUMMARY pass=0 fail=1）——命题测到了真行为，不是自证。

---

## 4. 冻结面逐项 grep（`check/probes/frozen-surface-probe.mjs`，10 PASS；另附原始 grep）

| 冻结项 | 旧实现声明 | 新实现声明 | 是否一致 |
| --- | --- | --- | --- |
| 路由 | `index.js:36` `/api/left-panel/state` | `host/leftpanel-state.ts:34`、`client/leftpanel/constants.ts:13` | ✅ 逐字 |
| 数据文件 | `index.js:128` `join(homeDir,'left-panel.json')` | `host/leftpanel-state.ts:78` | ✅ |
| 隐藏集镜像键 | `client.js:55` `dsh-leftpanel:hidden` | `constants.ts:24` | ✅ |
| 集合镜像键 | `client.js:69` `dsh-leftpanel:collection` | `constants.ts:27` | ✅ |
| DOM 属性 | hidden/collection/card/more-hidden/pinned/harvest + 只声明未设置的 subcard | hidden/collection/card/more-hidden/pinned/harvest | ✅（subcard 旧包从未 `setAttribute`，不搬） |
| slot | `client.js:51` `sidebar.panellist` | `constants.ts:16` | ✅ |
| 设置页 section | `settings.section` / id `left-panel` / `order: 18` / locale `leftPanel` | `constants.ts:19-21` + `mount.ts` 注册处 | ✅ |
| locale 命名空间 | `client.js:47` `leftPanel` | `constants.ts:10` | ✅ |
| CSS 类名 | 38 个 `.lp-*` | 38 个全在 + 新增 `.lp-head-main`、`.lp-ico` | ✅（只增不减） |
| `<style>` 标记 | `data-plugin="dsh-leftpanel"` | `constants.ts:42-43`，`mount.ts` 设置 | ✅ |
| 文案 key | zh/en 各 35 条（键集相同） | 32 条 = 旧表去掉 `lang` / `collectionTitle` / `collectionEmpty` | ✅（3 条旧包调用 0 次，见下） |

逐条差异解释：

1. **去掉 3 条文案**：`lang` / `collectionTitle` / `collectionEmpty` 在旧 `client.js` 里除了表内声明，`t('…')` / `tFn('…')` 调用 0 次（我按名字扫过），不构成可见行为变化。
2. **设置页开关可访问名**：旧包用了不存在的 key `show`/`hide`（旧表里没有 → 渲染成 `leftPanel.show` 之类）；新包用 `hiddenTag`/`shownTag`（`Plugins — 已隐藏` / `Plugins — 显示中`）。旧 key 本来就不存在，不是改名破坏；属于修掉一个坏标签（RESULT 已写）。
3. **DOM 钩子 `data-dsh-leftpanel-subcard`**：旧包只在 `client.js:67` 声明 `SUB_ATTR`，全文件再无出现（从未设置）；不搬不改变任何 DOM。
4. **`data-dsh-leftpanel-harvest`**：新实现改走常量（`constants.ts` + `overflow.ts` 的 `setAttribute`/`removeAttribute` + `styles.ts` 的 CSS 规则），值不变。
5. **宿主鉴权方式**：旧包把路由注册进 `ctx.inject(['connection'])` 的 `connection.fetch` 栅栏（DSH 0.2 路线）；新包注册进 `ctx.webServer` 并标 `auth: 'required'`（DSH 0.3 路线），`createGuardedRoutes` 无 anonymous 白名单、无 peer 回 401。隔离 DSH 里实测 401/200 正确（§7）。
6. **落盘差异**（RESULT 已披露，非破坏）：文件权限旧 0644（默认 umask）→ 新 0600；请求体加 64KiB 上限（超限 400 `unreadable-body`）；写失败不再乐观更新内存（旧 `cache = next` 先改内存再写盘，新写成功才更新）。三者都在 `leftpanel-state.ts` 里能对上。
7. **契约守卫的声明来源未迁（GAP，见 §10 条件 2）**：`tools/contract-guard/identifiers.json` 的 leftpanel 条目 `source.file:line` 仍指旧包：

```text
GAP [contract-guard] leftpanel 的对外标识来源仍指向旧包（6 条）：
   immutable route.left-panel.state ← packages/dsh-leftpanel/index.js:36
   immutable data.left-panel.file ← packages/dsh-leftpanel/index.js:128
   immutable storage.left-panel.hidden ← packages/dsh-leftpanel/client/client.js:55
   immutable storage.left-panel.collection ← packages/dsh-leftpanel/client/client.js:69
   mutable dom.left-panel.hide-attr ← packages/dsh-leftpanel/client/client.js:57
   mutable settings.left-panel.section ← packages/dsh-leftpanel/client/client.js:53
```

现在 `contract-guard:verify` 仍绿，是因为旧包还在；`check.mjs:75` 对「声明源码文件不存在」直接判失败。**旧包一删（SH5），4 条 immutable 会红**（mutable 组不参与失败判定）。

---

## 5. 测试真假 / 文件行数 / 入口挂载

### 5.1 测试数字（**开发 RESULT 写的拆分不准**）

实际逐文件（`node --test <file>` 计数）：

| 文件 | 条数 | 性质 |
| --- | --- | --- |
| `shell.leftpanel-host.test.mjs`（新） | **15** | 行为：真实 `apply()`/handler/文件/权限/并发 |
| `shell.leftpanel-client.test.mjs`（新） | **29** | 行为：真挂载最小 DOM、快照、POST body、DOM 属性、清理、可重入 |
| `shell.leftpanel.module.test.mjs`（新） | **7** | **静态契约**：清单/生成物/源码文本包含、行数、import 白名单 |
| `shell.host` / `shell.module` / `shell.page` | 4 / 5 / 6 | SH1 原有；`shell.module` 条数不变，只把「单行宿主」改「两行并断言新行」 |

开工 15 → 现在 66，新增 **51 = 15 + 29 + 7**。开发 RESULT/PROGRESS 写的「宿主 14 + 浏览器 28 + 清单契约 7 + shell.module 加严 1」把 15/29 各少算 1，并把 `shell.module` 那条已在 5 条里原地加严的算成了「+1 条」（实际 66−15=51，不是 50）。总数 66 没问题，只是拆分数字不对。

- 新增 51 条里 **44 条真驱动行为**（15 宿主 + 29 浏览器），**7 条是静态契约**（module 文件）。按 M1-CHECK 的「只 grep 文本」口径，这 7 条属于弱检查（`generated.includes('"rowId":"harness-leftpanel"')`、`readText(...).includes("'left-panel.json'")` 等）；它们能拦住清单/值漂移（和 `contract-guard`、`manifest:check` 有重叠），但证明不了运行期行为。正常行为由另外 44 条覆盖。
- **没有** `skip`/`todo`/`only`；**没有** `|| true`；没有用 `assert.ok(true)` 过关的用例。`assert.ok` 在新增三个文件里是 4（host）+ 22（client）+ 24（module）= 50 处；host/client 那 26 处逐条看过，都是前置条件（`assert.ok(run.collectionRow())` 后紧跟对该行属性的精确断言）或成员断言（`effects.includes(...)`）；module 的 24 处是「存在/包含」结构断言。
- 旧包 69 条没动（`git diff a0e1e2c HEAD -- packages/dsh-leftpanel` 0 行，旧包单独跑 69/0/0）。
- 既有 SH1 测试只改 `shell.module.test.mjs` 12 行（+10/−2）：`hostRows.length 1→2`、`find` 出 `harness-shell` 后原断言保留，另加 `harness-leftpanel` 行、subpath、entry、文件存在 4 条断言；不是放宽（BLOCKED §3 已披露）。`shell.host`、`shell.page` 零改动。
- **哨兵**：给 mod-shell 全量测试一个空 `DSH_HOME`，跑完该目录 **0 文件**；测试源码里没有 `homedir()` / `~/.dsh` / `~/.horon`。`withRoute` 把 `DSH_HOME` 指到 `mkdtemp` 并在 `finally` 还原。

### 5.2 单文件 ≤ 400 行

```text
$ find modules/shell/src -name '*.ts*' -exec wc -l {} + | sort -rn | head -3
  390 modules/shell/src/client/leftpanel/mount.ts
  384 modules/shell/src/client/leftpanel/collection.ts
  318 modules/shell/src/host/leftpanel-state.ts
over400: 0（最大 mount.ts 390 行）
```

浏览器半边实际是 **17 个 `.ts` 文件**（`find modules/shell/src/client/leftpanel -name '*.ts'`）；RESULT/任务书里写的「14 个文件」漏数了 `glyphs.ts`、`styles.ts` 等（清单里的 14 个名字本身也还漏了 index 薄门面）。**≤400 行真满足**。

### 5.3 入口挂载（SH4 收口）

```text
PASS mountLeftpanel 由 modules/shell/src/client/leftpanel/index.ts 导出
INFO mountLeftpanel 的非测试调用者：（无 —— SH3 只提供挂载句柄，入口挂载归 SH4）
```

- 在 SH3 工作树与合入树里，`mountLeftpanel` 的非测试调用者都是 0；合入树的 `modules/shell/src/client/install.ts` 只调 `installCockpit(ctx)`，`entry.tsx` 只按 `MODULES` 调 `install`（`dist/` 是生成物，没有入库）。
- 隔离 DSH 的「只装 dsh-harness」真页面：`{"collection":0,"card":0,"pinned":0,"section":0}` —— **左栏界面不会自己出现**；挂上注入的 `mountLeftpanel` 之后，以下 4b–4f 才成立。这是 SH3 已知的 SH4 收口点（BLOCKED §2），我确认其说法无误，但它是一处**产品行为缺口**（见 §10 条件 1）。

---

## 6. 反向验证（自己重做一段）

见 §3.2 的 F3/F4：不复用开发那四段，改成

1. 去掉 `normalizeHidden` 的 trim / 去空 / 长度上限 / 空白检查 / 去重（`leftpanel-state.ts`）→ **fail 3**（归一化边界、旧格式文件、POST 落盘）→ 还原绿；
2. 把 `collection.enabled` 的「只认字面 true」放宽成 `Boolean(...)`（`client/leftpanel/state.ts`）→ **fail 1**（客户端归一化边界）→ 还原绿。

两段都在临时副本改，工作树未动；`diff` 回原样后 `tests 44 / pass 44 / fail 0`。

---

## 7. 隔离 DSH 实测（端口 13198，隔离目录 `chk-sh3/iso/home`）

`check/probes/isolated-13198.mjs` → **PASS 15 / FAIL 0**：

```text
PASS [0a] profile 里只装了 dsh-harness，没有旧 dsh-leftpanel
PASS [0b] DSH 进程自己的 DSH_HOME 是隔离目录（/proc/<pid>/environ）
PASS [1a] harness-leftpanel 行在注册表里 ACTIVE（dsh-harness/leftpanel fiber=ACTIVE）
PASS [1b] 无 cookie → 401
PASS [1c] 带 cookie 的 GET 回默认文档，且不建文件
PASS [2a] POST 写进隔离 $DSH_HOME/left-panel.json，响应=落盘
PASS [3a] 重启 DSH 后 GET 仍是刚才那份文档
PASS [4a] 真页面里有侧栏行列表 [["插件","自动化任务","更多"]]
INFO 只装 dsh-harness（不注入浏览器半边）时，左侧面板 DOM 钩子：{"collection":0,"card":0,"pinned":0,"section":0}
PASS [4b] 挂载后：集合行注入、面板行全折起、行列表钉住、卡片在 body 上
PASS [4c] 排序/投影：卡片阅读序与侧栏行序一致，逐行摊两列（左偶右奇）
PASS [4d] 隐藏一条 → 写宿主 + 写首屏镜像（键名与格式不变），落盘文件里有
PASS [4e] 刷新（清掉镜像）后：宿主状态是权威，隐藏项仍隐藏、其它显示
PASS [4f] 集合模式开关前后 DOM 干净（关：行/卡片/钉/更多 全清；开：只一份）
PASS [4g] 控制台 0 error
PASS [5a] 重启后 GET 带隐藏项（最后状态），文件在隔离目录
DSH 已停；端口 13198 占用：空
```

- 4d 实测 `host.hidden=["插件"] mirror=["插件"] file={"version":1,"hidden":["插件"],"collection":{"enabled":true,"selectedId":null}}`。
- 4e 专门把两个镜像键 `removeItem` 之后 `reload()` 再挂：隐藏仍来自宿主文件（`行=["插件:hidden","自动化任务:shown","更多:shown"]`）。
- 4f：关=`{"collectionRow":0,"card":0,"pinned":0,"moreHidden":0}`、开=`{1,1,1,1}`、再关=`{0,0,0,0}`。
- 只监听 `127.0.0.1:13198`；结束 SIGTERM 整组并核对端口；`DSH_HOME`/`HOME` 对子进程都隔离；`left-panel.json` 落在 `chk-sh3/iso/home/left-panel.json`。
- 注：4c 的「排序」是「卡片阅读序 = 侧栏行序」，与旧包一致 —— 两侧的 `readRowModel` 都读 DOM 顺序，插件本身不重排侧栏（旧包也不重排）；slot `order` 用于投影与按位匹配。

---

## 8. 地界与残留

```text
PASS 旧包 packages/dsh-leftpanel 相对 a0e1e2c 与工作树都是 0 字节改动
PASS 除 docs/plan/checks/sh3/ 外工作树无改动（开发文件一个字节没动）
PASS 临时目录已删：/home/xirizhi/work/tmp/2026-12-23/chk-sh3
PASS 没有我起的残留进程（pgrep -af 过）
PASS 13198 / 13194 空（13080/3080 是用户的，没碰）
```

- 我的临时副本只落在 `chk-sh3/{red,red2,iso}`，每次运行开头删、结尾删。
- 没有往 `~/.dsh` 写：探针/测试用 `mkdtemp`；隔离探针把 `DSH_HOME` 与子进程 `HOME` 钉在隔离目录并被 `/proc/<pid>/environ` 反证；哨兵探测为空。
- 没有 push、没有改别的分支/工作树；对 `refactor/harness` 只做 `git show` / `git diff`（只读）。

---

## 9. 我试过但没查出问题的地方（避免夸大）

- 新旧宿主的 11 个 HTTP 用例**响应体逐字节相同**，落盘字节相同；`405`/`400`/`state-failed` 的错误体一致。
- 三份自造旧数据 + 开发那份 + 旧 bundle 的 `localStorage` 快照 + 两个纯函数 14 组逐值：全部一致。
- 两条 bug 的修复点在真实 HTTP 并发（25 轮 + 3 并发）与真页面里都成立；还原成旧写法会红（测试与我的独立探针都红）。
- 全模块 `.ts/.tsx` 无 >400 行；没有 skip/todo/only/`|| true`；既有测试只有 `shell.module` 一处清单驱动的加严。
- 隔离 DSH 里控制台 0 error、集合开关前后 DOM 干净、刷新（清镜像）后宿主仍权威、重启后状态在、端口释放。
- `mod-shell:verify` 的 `--skip-nx-cache` 重跑是 66/66，不靠缓存；`eslint modules` 在我顺序单跑时 exit 0（并行跑三个 pnpm 命令时出现过一次 `No files matching the pattern "modules"` 的竞态，重跑即 0，不是代码问题）。
- 合入树 `api-inventory.json` 里含 `leftpanel` 的行 11 处（4 处新使用）→ BLOCKED §1 已由合入解决；合入树 `module.json` 的 `client.inject` 是 `["slots","locale"]`。
- 旧包的 `locale/*.json`（marketplace meta）没有搬进模块；不属于 `identifiers.json` / 运行时契约，未发现依赖方（主会话可以确认市场条目是否要保留 meta 文案）。

---

## 10. 限定条件（4 条）

1. **合入树里左侧面板界面还没被挂载。** `modules/shell/src/client/install.ts` 只调 `installCockpit(ctx)`，`entry.tsx` 只按 `MODULES` 调 `install`；合入树源码里没有 `mountLeftpanel` 调用。装 `dsh-harness` 后真页面里 `[data-dsh-leftpanel-*]` / 设置页 section 都是 0（§7 的 INFO）。SH3 的隔离实测是「注入 `mountLeftpanel` 的挂载」，不是「装包即挂载」——BLOCKED §2 写清了归 SH4，但这个缺口得有人做；且 SH3b 任务书第 6 条也写「在 `entry.tsx` 里加一行调用 `mountLeftPanel`」，与 SH4 的「唯一浏览器入口收口」重叠，主会话要定归属（我建议收在 `install.ts` 的 `install(ctx)` 里，用 `ctx.effect` + `handle.dispose()`，`module.json` 的 `client.inject` 已含 `locale`）。
2. **契约守卫 leftpanel 的 `source.file:line` 没迁，SH3 的 BLOCKED 也没记。** 4 条 immutable 仍指 `packages/dsh-leftpanel/{index.js,client/client.js}`（§4 的 GAP）；SH3 地界不许改 `tools/contract-guard`，所以应当在 BLOCKED 里写清「SH5 删旧包前必须更新」。另外 `modules/shell/test/shell.leftpanel.module.test.mjs:71-72` 的注释/断言钉着「旧包仍在」，SH5 时那条测试也会红。合入树同样是指旧包。
3. **文档数字有几处不准**（不影响 66 这个总数）：RESULT/PROGRESS（以及主会话转述）写「新增 51：宿主 14 + 浏览器 28 + 清单契约 7 + shell.module 加严 1」——实际 **15 / 29 / 7**，`shell.module` 仍是 5 条（原地加严）；RESULT 里说「两条 left-panel 不可变标识」，实际 immutable 4 条（route / 数据文件 / 两个存储键）+ 允许变更 2 条（hide-attr / section id）+ 包名 1 条；RESULT 说浏览器半边「14 个文件」，实际 17 个 `.ts`（漏数 `glyphs.ts`、`styles.ts` 等）。
4. **合入树 mod-shell 101 条里混了两套宿主测试**：SH3a 的 `shell.leftpanel.host.test.mjs`（17 条）与 SH3 的 `shell.leftpanel-host.test.mjs`（15 条）测同一份宿主实现（合入树的宿主实现取的是 SH3 的，SH3a 的 17 条也过）；文件名只差一个 `.`/`-`，容易在后续改动里只跑/只改其中一套。SH3a 那套有少量独有覆盖（写失败不毒化串行链、`createStateHandler` 直驱等），删之前要先搬；主会话合并时该决定留哪套或改名。

---

## 11. 给主会话的建议（每条一句）

1. SH4 落地时把 `mountLeftpanel(ctx)` 接在 `modules/shell/src/client/install.ts` 的 `install()` 里，用 `ctx.effect` 登记并调用 `handle.dispose()`；`module.json` 的 `client.inject` 已含 `locale`，无需再改注入。另外把 SH3b 任务书第 6 条与 SH4 的重叠划清（别再让两个包都去改 `entry.tsx`）。
2. SH5 删旧包之前，把 `tools/contract-guard/identifiers.json` 的 4 条 immutable leftpanel 来源改到 `modules/shell/`（route→`host/leftpanel-state.ts:34`、file→`host/leftpanel-state.ts:78`、两个存储键→`client/leftpanel/constants.ts:24/27`），并改 `shell.leftpanel.module.test.mjs` 的「旧包仍在」断言；这一条先补进 SH3 的 BLOCKED 或直接由主会话修。
3. 测试数拆分按 **宿主 15 / 浏览器 29 / 契约 7（+ shell.module 5 条原地加严）** 重述；`agent:verify` 汇总里的 101 也应注明含 SH3a 的 17 条与 cockpit 的 18 条。
4. 决定 SH3a 的 17 条宿主测试去留：留下就改一个不易混的名字（如 `shell.leftpanel-host-sh3a.test.mjs` 或并进一套），删就先把「写失败不毒化链」「`createStateHandler` 直驱」搬过去。
5. 引用测试数/退出码一律带 `--skip-nx-cache` 或直接 `node --test`（本次 `mod-shell:verify` 重跑 66/66 与缓存无关）。
6. 检查这类「只装 dsh-harness 的隔离实测」时，继续要求贴出「只装包（不注入）时 DOM 钩子为 0」这条，避免把注入验证误读成「装包即生效」。
7. 以后做数据兼容检查，除了文件读写对拍，再用旧 bundle 的 `localStorage` 快照与新挂载对拍（本次 D/E/F 三组就是这样发现「跨 realm 数组用 `deepEqual` 会假失败」的，记得用 JSON 比）。
