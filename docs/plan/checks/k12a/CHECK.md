# K12a · CHECK

**总判断：结论站得住**（附 4 条不影响验收的限定说明，见文末「限定说明」与「给主会话的建议」）。

- 工作树：`/home/xirizhi/work/worktrees/dsh-plugins/k12a`，分支 `wp/k12a`，被检查提交 `a89c03e`（父提交 `aa56e3d`）。
- 检查者：`k12a-check`（没有写过被检查的代码）。业务文件一个字节没改；只新建了 `check/` 与 `CHECK.md`，临时副本都在 `/home/xirizhi/work/tmp/2026-12-23/chk-k12a`（跑完已删）。
- 没有启动 DSH、浏览器、任何常驻进程，没有用端口；没有读 `~/.dsh` 的文件内容（只按任务书要求看 mtime/size 与新增文件名单）；没有 push、打标签、全局安装；没有碰 `dsh-dev` 或 `:13080`/`:3080`。
- 全部探测可用 `bash check/run-check.sh` 从零重跑（脚本先删自己的临时目录，结束时也删；最后一次运行的完整输出在 `check/logs/last-run.log`，该文件被 `check/logs/.gitignore` 忽略）。

---

## 1. 对照 K12a 任务书的每条验收

### 验收 1：三个包分别 `nx run <包>:verify` 退出码 0，测试数 ≥ 4 / 49 / 6，0 失败 0 跳过

**开发贴的证据**：`RESULT.md` 给了三条 `nx run <包>:verify` 的 tests/pass/fail/skipped 数字与 run-many 退出码 0；`/tmp/k12a-baseline.log`、`/tmp/k12a-final-runmany.log` 还在。

**我自己的重跑**（不靠 Nx 缓存，直接 `node --test`）：

```text
[A1] 开工基线（三个包原有的测试文件）
    cockpit          exit=0 : ℹ tests 4 ℹ pass 4 ℹ fail 0 ℹ skipped 0 ℹ todo 0
    leftpanel        exit=0 : ℹ tests 49 ℹ pass 49 ℹ fail 0 ℹ skipped 0 ℹ todo 0
    design-system    exit=0 : ℹ tests 6 ℹ pass 6 ℹ fail 0 ℹ skipped 0 ℹ todo 0

[A2] 现状（新增测试之后，node --test "test/*.mjs"）
    cockpit          exit=0 : ℹ tests 15 ℹ pass 15 ℹ fail 0 ℹ skipped 0 ℹ todo 0
    leftpanel        exit=0 : ℹ tests 69 ℹ pass 69 ℹ fail 0 ℹ skipped 0 ℹ todo 0
    design-system    exit=0 : ℹ tests 14 ℹ pass 14 ℹ fail 0 ℹ skipped 0 ℹ todo 0

[B] 官方 verify 入口（--skip-nx-cache）
    cockpit syntax-check exit=0
    leftpanel syntax-check exit=0
    design-system syntax-check + build --check + kit-types --check + spec validate exit=0
    nx run-many exit=0
     NX   Successfully ran target verify for 3 projects and 3 tasks they depend on
      Cache:             Skipped (--skip-nx-cache)
```

**发现的一个证据瑕疵（不影响结论）**：开发贴的"最终验收"日志 `/tmp/k12a-final-runmany.log` 尾部是 `Nx read the output from the cache instead of running the command for 6 out of 6 tasks`（100% 缓存命中），也就是说那一次 run-many 并没有真的跑测试。我加 `--skip-nx-cache` 重跑，退出码 0、15/69/14 一致，所以结论本身成立。

**判定：通过**（基线 4/49/6 与现状 15/69/14 都由我独立重跑确认；`design/active.json` 是 `stone`，`build --check` 通过）。

### 验收 2：反向验证（改坏被测纯函数 → 红 → 还原 → 绿）

开发在 `/tmp/k12a-{red,green}-*.log` 的日志与 `RESULT.md` 一致，我核对了失败清单和数字：

```text
/tmp/k12a-red-cockpit.log   : tests 11 pass 2 fail 9   （排序改成降序）
/tmp/k12a-red-leftpanel.log : tests 69 pass 59 fail 10 （projectPanels 排序改成降序）
/tmp/k12a-red-design.log    : tests 8 pass 4 fail 4    （DESIGN_KEY 改名后重建）
```

**我自己用不同的断点重做了一次**（在临时副本上改，工作树不动；完整输出见 `check/logs/last-run.log` 的 `[C]`）：

```text
  C1 cockpit: 去掉 readPages 的「key 必须非空」过滤
    RED   exit=1 : ℹ tests 11 ℹ pass 10 ℹ fail 1 ℹ skipped 0 ℹ todo 0
      ✖ only entries with a non-empty string key become pages
    GREEN exit=0 : ℹ tests 11 ℹ pass 11 ℹ fail 0 ℹ skipped 0 ℹ todo 0

  C2 leftpanel: 去掉 projectPanels 的重复 id 跳过
    RED   exit=1 : ℹ tests 69 ℹ pass 68 ℹ fail 1 ℹ skipped 0 ℹ todo 0
      ✖ the panel projection sorts by order, keeps one row per id and resolves labels
    GREEN exit=0 : ℹ tests 69 ℹ pass 69 ℹ fail 0 ℹ skipped 0 ℹ todo 0

  C3 design-system: 去掉 readDesignId 的合法设计 id 白名单校验（改 src 后重建再跑）
    RED   exit=1 : ℹ tests 8 ℹ pass 7 ℹ fail 1 ℹ skipped 0 ℹ todo 0
      ✖ an unusable stored value falls back to the active design
    GREEN exit=0 : ℹ tests 8 ℹ pass 8 ℹ fail 0 ℹ skipped 0 ℹ todo 0
```

还原后副本里的 `src/client.js`、`client/client.js` 与工作树 `diff -q` 一致。**判定：通过**（红绿可复现，断点与开发不同，仍然能打红）。

### 验收 3：`nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system` 退出码 0

见上面的 `[B]`：`--skip-nx-cache` 重跑退出码 0。**判定：通过**。

---

## 2. 三件必做之一：读脚本找假检查（逐文件判断）

新增文件共 5 个测试/桩文件、+39 条测试（cockpit +11、leftpanel +20、design-system +8）。

| 文件 | 条数 | 判断 |
| --- | --- | --- |
| `packages/dsh-cockpit/test/pages.test.mjs` | 11 | 10 条真的驱动 `client.js`（`readPages` 的过滤/排序/label/store 通知/点击写 localStorage）；1 条（keyed 去重）主要是钉桩与 DSH 契约，见下 |
| `packages/dsh-leftpanel/test/host-state.test.mjs` | 8 | 真的调用 `index.js` 注册出来的 `fetch` handler（真实 `Request`/`Response`、真实临时文件），断言响应体、落盘字节、头、405/400、归一化、不可写 home 降级 |
| `packages/dsh-leftpanel/test/client-boundaries.test.mjs` | 12 | 真的在 `node:vm` 里跑 `client/client.js`：断言快照、DOM 属性、POST 的 body、首次点击不导航、host 覆盖镜像 |
| `packages/dsh-design-system/test/design-switch.test.mjs` | 8 | 6 条驱动 `apply()`/组件/`overrideTokens`/storage；2 条是「生成物常量 vs `design/*.json`、`dsh-map.json`」的数据对齐 |
| `test/helpers/browser.mjs` ×2 | 0 | 不是测试文件（`test/*.mjs` 不收子目录；测试数已核对为 15/69/14，没有把桩算进去） |

逐项检查结果：

- **`|| true` / 吞错**：新增测试里没有 `|| true`，没有空 `catch {}` 把失败吞掉（`grep` 无命中）。
- **只看存在/只 grep 文本**：
  - cockpit 的 11 条里有 10 条是对活对象断言；唯一"读文本"的是 design-system 的 `readConst()`（从生成 bundle 里 `JSON.parse` 出 `META`/`HOST_TOKENS` 常量）——它钉的是"生成物与 `design/` 一致"，和 `build.mjs --check` / 旧 `test/client.mjs` 第 4 条有部分重叠，但多了不经过 `build.mjs` 逻辑的独立交叉核对。属于数据对齐，不是假检查。
- **期望值写死**：测试里的字面量（页面 key、`['horon','vault']`、注册 `order`、`left-panel.json` 的 pretty 字节）都是契约值；反向验证证明它们会随被测代码变化而红，不是照着实现抄的"永真断言"。
- **宽松断言 `assert.ok(...)`**：新增测试共 22 处 `assert.ok`，全部是**前置条件**（`loaded`/`main`/`post`/`switch` 存在）或**成员断言**（`includes(id)`、`warnings.some(...)`）；没有一条单独靠 `assert.ok(true)` 过关。最松的三处是 `calls >= 1`（后面紧跟完整快照）、`effectLabels.length > 0`（后面逐条 match 命名空间）、`findAll(...).length > 0`（同一测试后面有精确的 1 条断言）。
- **skip / todo / only**：新增测试里没有（`grep` 无命中；`node --test` 自报 `skipped 0 / todo 0` 印证）。

### 一条弱测试：cockpit 的「keyed slot 每个 key 一条」

`pages.test.mjs:326` 这条测试之所以绿，是因为 `makeHarness` 的桩在 `entriesOfSlot` 里自己按 key 去重（`pages.test.mjs:155-168`），cockpit 客户端本身只做透传。我把桩的 `keyedProjection` 从 `true` 改成 `false` 再跑：

```text
[D] keyed 去重测试对桩的依赖（把桩的 keyedProjection 关掉再跑同一条测试）
    exit=1 : ℹ tests 11 ℹ pass 10 ℹ fail 1 ℹ skipped 0 ℹ todo 0
      ✖ a keyed slot hands over one entry per key, so the tab strip never repeats a key
      （实际是 ['horon','horon','vault']，期望 ['horon','vault']）
```

我核了上游 `node_modules/@deepseek-ai/dsh-client-ui-slots/lib/client.js`（0.3.0-rc.1）的 `entriesOfSlot`：keyed 分支确实按 `entry.options.key` 去重（`seenCells`），所以这条测试钉的假设**与真实 DSH 一致**，不是假契约。但它的价值是"钉 DSH 的 keyed 投影契约"，M2 拆组件时若 DSH 版本变了这条最可能先失效的是桩、不是客户端代码。

---

## 3. 三件必做之二：开发贴的证据够不够

- 验收 1、2、3 的文字结论都有对应日志或可复现命令支撑；我重跑后数字一致，**没有虚报**。
- 唯一不扎实的是"最终 run-many 退出码 0"来自 Nx 缓存（见 §1）；已用 `--skip-nx-cache` 补证。
- `PROGRESS.md` 记的基线 4/49/6、`RESULT.md` 记的 15/69/14、新测试文件、三个 bug 的位置（行号）与代码实际吻合。

---

## 4. 「行为测试」五条探测

### a. 开工 → 现在，新增测试里多少真在测行为

| 包 | 开工 | 现在 | 差 | 真驱动被测代码 | 常量/数据对齐 | 桩契约 |
| --- | --- | --- | --- | --- | --- | --- |
| dsh-cockpit | 4 | 15 | +11 | 10 | 0 | 1（keyed 去重） |
| dsh-leftpanel | 49 | 69 | +20 | 20（host-state 8 + client-boundaries 12） | 0 | 0 |
| dsh-design-system | 6 | 14 | +8 | 6（含 1 条注册契约 + 清理） | 2（三套设计数据、HOST_TOKENS 对齐） | 0 |
| 合计 | 59 | 98 | +39 | 36 | 2 | 1 |

说明：leftpanel 的 20 条全部经 `runLeftpanel` 跑真实 client bundle 或真实路由 handler；React 桩只把 `setState` 变成 no-op，但测试不依赖"重渲染后自动更新"——它们要么重新调组件（`renderSection()`），要么断言 localStorage/POST/DOM 这些真实副作用，所以没有变成自证。

### b. 反向验证自己重做

见 §1 验收 2 的 `[C]`：三个包各用与开发不同的断点打红 → 还原 → 绿。cockpit `tests 11 pass 10 fail 1`、leftpanel `69/68/1`、design-system `8/7/1`。

### c. 有没有写用户的 `~/.dsh` / `~/.horon`

- **源码**：新测试里没有任何 `~/.dsh`、`~/.horon`、`homedir()` 路径。`host-state.test.mjs` 与 `client-selfcheck.mjs` 都先 `mkdtemp(tmpdir())` 再把 `process.env.DSH_HOME` 指过去、finally 还原；`index.js` 的 `resolveHome()` 只读 `DSH_HOME`。
- **哨兵探测**（写进 `run-check.sh` 的 `[G]`）：拿空目录当 `DSH_HOME` 跑 leftpanel 全量 69 条，跑完该目录里**零文件**——证明测试不写继承来的 `DSH_HOME`。

```text
    哨兵探测：给 leftpanel 全量测试一个空的 DSH_HOME，跑完它里面必须还是空的
      leftpanel tests with DSH_HOME=<sentinel> exit=0 : ℹ tests 69 ℹ pass 69 ...
      sentinel files: (none)
```

- **跑完核对 metadata**：`~/.dsh/left-panel.json` 在 `run-check` 前、后都是 `mtime 1797996174 (11:22:54) / 110 字节`，没变；排除 DSH 自身的会话存储/回执后，`~/.dsh`、`~/.horon` 没有新增文件。

```text
[G] 用户目录（~/.dsh、~/.horon）在测试期间有没有新增/改动插件数据
    ~/.dsh/left-panel.json (mtime size) after      : 1797996174 110
    新增/改动（排除 DSH 自身的会话存储与回执）：(无)
    测试临时目录残留（/tmp/left-panel-*、/tmp/chk-k12a-*）：(无)
```

- **一个要记下来的外部干扰**：`~/.dsh/left-panel.json` 在 11:22:54 从 107 字节变成 110 字节（我 11:19 左右看到时还是 08:45 的 107 字节）。那段时间我这边在写脚本/跑 `node -e` 核对 pattern，**没有**运行 leftpanel 的 host 测试；之后我重跑整套测试、哨兵探测，它的 mtime 再没变过。用户实机 DSH 的会话文件（`~/.dsh/sessions/...`、`storages/session_projcache/...`）在同一时段持续更新，说明机器上有活跃的 DSH 进程。结论：这不是本包测试写的（哨兵 + 源码双证），但**不能从 metadata 区分是用户 UI 还是别的 agent 的未隔离脚本写的**；记录在此，供主会话留意。

### d. skip / todo / 宽松断言

没有 `skip`/`todo`/`.only`；`assert.ok` 22 处全是前置条件或成员断言（见 §2）；没有 `|| true`。

### e. 有没有把旧测试改松、删掉、改期望值

没有。提交只新增文件，旧测试一个字节没动：

```text
[F] 提交范围（a89c03e 相对它的父提交）
    A	BLOCKED.md
    A	PROGRESS.md
    A	RESULT.md
    A	packages/dsh-cockpit/test/pages.test.mjs
    A	packages/dsh-design-system/test/design-switch.test.mjs
    A	packages/dsh-design-system/test/helpers/browser.mjs
    A	packages/dsh-leftpanel/test/client-boundaries.test.mjs
    A	packages/dsh-leftpanel/test/helpers/browser.mjs
    A	packages/dsh-leftpanel/test/host-state.test.mjs
    提交里 test/ 与三份 md 之外的文件：(无)
```

旧测试单独跑：cockpit 4、leftpanel 49、design-system 6，全部 pass。

---

## 5. BLOCKED.md 三条既有 bug 的独立核实

结论：**三条都真实存在；M2 搬代码时值得顺手修（#1 和 #2 建议必修，#3 建议补兜底并加失败测试）。**

### bug 1：leftpanel 运行时关掉「集合模式」不清理 DOM —— 复现

```text
before: {"collection":{"enabled":true,"selectedId":null},"collectionRow":true,"card":true,"pinned":true,"navChildren":3,"navChildAttrs":[true,false,false],"bodyCards":1,"rows":[{"label":"Plugins","hidden":true},{"label":"Schedules","hidden":true}]}
after : {"collection":{"enabled":false,"selectedId":null},"collectionRow":true,"card":true,"pinned":true,"navChildren":3,"navChildAttrs":[true,false,false],"bodyCards":1,"rows":[{"label":"Plugins","hidden":false},{"label":"Schedules","hidden":false}]}
BUG REPRODUCED: collection.enabled=false but the injected row/card/pin mark are still mounted
```

- 代码原因：`client/client.js` 的 `paint()`（1263–1288）只在 `collection.enabled === true` 时 `mountCollection()`，`enabled` 变 false 时没有 `unmountCollection()`；`toggleCollection()`（1362–1367）与 `loadFromHost()` 都只走 `paint()`。
- 与文档冲突：`README.md:23` 写「关掉它，面板入口和「更多」立刻恢复成原来的一行一个，卡片移除」，`README.md:161` 写「关掉集合模式立刻摘掉、外壳恢复原状（`test/dom-pass.mjs` 钉着开/关两侧）」。
- 既有测试只覆盖"启动时就是关"（`dom-pass.mjs:550`、`:714-727` 用 `runCollection({ enabled: false })`），没有覆盖"从开切到关"。
- **判定：bug 存在；是 README 承诺的回归。**

### bug 2：并发的两次 POST 丢更新 —— 复现

```text
warm GET: 200 {"version":1,"hidden":[],"collection":{"enabled":true,"selectedId":null}}
r1 (hidden POST):     200 {"version":1,"hidden":["plugins"],"collection":{"enabled":true,"selectedId":null}}
r2 (collection POST): 200 {"version":1,"hidden":[],"collection":{"enabled":false,"selectedId":"horon"}}
final file: { "version": 1, "hidden": [], "collection": { "enabled": false, "selectedId": "horon" } }
BUG REPRODUCED: the hidden update was lost
```

- 代码原因：`index.js` 的 `handleState()`（104–109）先 `await store.read()` 再 `store.write(...)`；`write()`（157–176）里的串行 `chain` 只串行化"写"，不串行化"读-改-写"，两次请求都用旧快照算 `next`，后写者整体覆盖。
- 既有测试只覆盖顺序局部更新（`client-selfcheck.mjs:462-506`）与 `store.write` 并发（`:350-360`），覆盖不到这个交错，与 BLOCKED 描述一致。
- **判定：bug 存在；是并发下的数据丢失。**

### bug 3：cockpit `pageLabel()` 没 try/catch —— 复现（并修正一处描述）

```text
A. apply with a throwing label threw: label boom
B. pages before: ["horon"]
B. slot notify with a throwing label threw: label boom ; other listener calls = 0
B. pages after: ["horon"]
locale subscriber crashed: label boom
C. locale notify with a throwing label: other listener calls = 1 (isolated by LocaleRuntime)
C. pages after: ["horon"]
```

- 代码原因：`client.js` 的 `pageLabel()`（104–107）直接 `options.label()`，没 try/catch；`readPages`/`syncPages` 也没有兜底。BLOCKED 说"leftpanel 的 `resolveLabel()` 是包了的"——核对属实（`client/client.js:298-306` 有 try/catch，回退到 id）。
- **与 BLOCKED 描述的一点出入**：走 **locale** 通知时，DSH 的 `LocaleRuntime.publish` 对每个 listener 做了 `try/catch`（`@deepseek-ai/dsh-client-locale/lib/client.js` 的 `publish`），所以不会打断同链其它 listener，只是登录一条 `console.error`；但走 **slot** 通知时，DSH 的 `SlotCore.flush` 是 `for (const fn of [...rec.listeners]) fn()`，**没有隔离**，所以 cockpit 的 `syncPages` 抛错会跳过同一条 slot 通知链上后面的 listener（探针 B 里 `other listener calls = 0`），并且 microtask 里抛出未捕获错误。BLOCKED 写的"可能影响同一条通知链上的其它页面插件"在 slot 路径上成立、在 locale 路径上不成立（但都会让 `pagesStore` 停在旧快照）。
- 另有场景 A：坏 label thunk 若在 cockpit `apply()` 时已经登记，`apply()` 直接抛。**判定：bug 存在（slot 路径风险比原文略窄但仍真实）；建议 M2 补 try/catch + 回退 key，并加一条"thunk 抛错不打断别人"的测试。**

---

## 6. 我试过但没查出问题的地方（避免夸大）

- 逐条读了三包新测试、两个 helper 桩；桩没有把被测逻辑短路掉（React `useState` 是 no-op，但断言都落在真实 view/store/POST/DOM 上）。
- `host-state.test.mjs` 的 8 条真的发 HTTP 语义的 `Request`、落真实临时文件、核对了 pretty JSON 字节与无 `.tmp-*` 残留（`readdir`）；不是只断言 200。
- design-system 的 `readClientData()` 虽然从生成文本里读常量，但 `verify` 前置的 `build.mjs --check` 保证 bundle 是最新生成物，两者一起成立。
- 新测试没有让旧测试变松或改期望值；`git diff --name-status` 只有 `A`（新增）。
- 没有发现写用户目录；哨兵探测 + 前后 metadata 双证。
- 没有发现编造的输出：开发 `RESULT.md` 的红绿数字与我复跑的红绿（不同断点）方向一致，`/tmp/k12a-*.log` 文件确实存在且内容自洽。

---

## 7. 给主会话的建议（每条一句）

1. M2 搬 leftpanel 时，在 `paint()` 的 `collection.enabled !== true` 分支无条件调 `unmountCollection()`（或 `paint()` 开头先判断再挂），并补一条"运行时从开切到关"的回归测试。
2. M2 搬 `index.js` 的 `/api/left-panel/state` 时，把「读-改-写」放进同一条 promise 链（或让 `write` 接收 patch 在链内合并），并补一条并发 POST `hidden` + `collection` 都保留的测试。
3. M2 搬 cockpit `pageLabel()` 时补 `try/catch` 回退到 `key`，并补一条"label thunk 抛错不打断同 slot 其它订阅者"的测试。
4. 引用测试数/退出码时用 `--skip-nx-cache` 或直接 `node --test` 的结果，不要把 Nx 缓存命中当成跑过（本次最终 run-many 日志就是 6/6 缓存命中）。
5. 后续检查核对 `~/.dsh` 写入时，要排除 DSH 自身的 `sessions/`、`storages/session_projcache/`、`file-activity.json`、`read-receipts.json`，以及活跃 DSH 进程/其它 agent 的并发写入；本包测试本身已证明不写继承的 `DSH_HOME`。
6. `leftpanel` 新测试里有一条 sub-case（design-system `stored: 'stone '`）因为 `design/active.json` 是 `stone` 而**无法区分**"trim 后接受"与"拒绝后回退"——这不影响本次结论，但以后补边界时值一换就会失效，可顺手换成非 active 设计（如 `'mist '`）。

---

## 限定说明（不影响验收，但主会话应知道）

1. cockpit +11 里有 1 条（keyed 去重）钉的是 DSH `SlotCore.entriesOfSlot` 的 keyed 去重行为（由桩模拟），不是 cockpit 自身逻辑；断言假设已与 DSH 0.3.0-rc.1 源码核对一致。
2. design-system +8 里有 2 条是生成物常量与 `design/*.json`/`dsh-map.json` 的数据对齐，和旧 `build --check`/`test/client.mjs` 部分重叠。
3. 开发 `BLOCKED.md` 的 bug 3 描述对 locale 路径略宽（locale 有隔离、slot 没有）；bug 本身与 slot 路径风险属实。
4. `~/.dsh/left-panel.json` 在 11:22:54 被外部写过一次（107→110 字节）；不是本包任一测试/探针写的（哨兵 + 源码 + 前后 mtime 证明），但来源无法从 metadata 判定。
