# K13 检查报告

**总判断：要加限定条件（页面测试本身是真测试、真绿、真能红；但 baseline 的 `key` 没有和运行时对照、白名单不比较请求方法、`page-catalog.mjs` 与 `baseline.json` 两份来源漂移不报警、每次跑完残留 `test-results/`，且脚本硬编码了本机路径）。**

限定条件（逐条见正文，F1–F7）：

1. `baseline.json` 的 `key` 是录制时的记账，**运行时根本不校验**：只把 cockpit 页面 key 改名（标签/选择器/插件不变），12 条测试仍然全绿（P4 实测）。测试名「驾驶舱标签与 baseline 一致（key / 顺序 / 标签）」对 key 有过度声称。
2. 白名单按 **路径（含 query）+ 状态码** 精确匹配，**请求方法不参与**（`pages.spec.mjs:179/185`）。两条白名单都是 GET，目前不会变成「所有 503/404 都放行」（P2 实测红），但同路径换方法返回同一状态码会被放行。
3. `page-catalog.mjs`（catalog + 默认白名单）与 `baseline.json`（实测基线 + 当前白名单）是两份来源，测试只读后者；改 catalog 的标签、清空 catalog 的默认白名单，测试不报警（Q 实测）。且 `allowedFailures` 实际取自 baseline，catalog 的 `DEFAULT_ALLOWED_FAILURES` 只在没有 baseline 时用。
4. `baseline.json` 的 `recordedAt` / `dshHome` 是机器相关字段，但**不参与任何对比**：改成 1970 年和不存在路径仍绿（Q 实测）——重跑不会因此变红，但也说明这两项是死元数据。
5. 每次跑完 `packages/dsh-harness/test-results/.last-run.json` 会留回来且**没被 gitignore**（K13 无权写 `.gitignore`，`BLOCKED.md` 已承认）；重跑后 `git status --porcelain` 不干净（当前工作树就有 `?? packages/dsh-harness/test-results/`）。
6. 脚本硬编码本机路径：`ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-k13`、`DSH_BIN=/home/xirizhi/work/upstream/dsh/...`、`/usr/bin/google-chrome-stable`、端口 13187、`baseline.dshHome`。这是 K13 任务书指定的隔离目录，不算违约，但换机器/ CI / K6 合并时是迁移负债。**没有**引用主工作区 `/home/xirizhi/Projects`。
7. `assertIsolatedHome()` 是「先无条件覆盖 `DSH_HOME` 再让子进程回报」，其「拒绝」分支基本不可达（子进程环境是它自己传的）；实际隔离有效：带敌意 `DSH_HOME=/tmp/chk-k13-not-isolated` 跑，DSH 进程 `/proc` 里仍是隔离目录、`~/.dsh` 无本次相关新增。

站得住的部分：12 条测试全是真断言（无 skip/todo/`|| true`）；`allowedFailures` 只放行两条精确路径+状态；P1/P2/P3 三种新破坏都红并点名页面；绿跑在我自己的隔离环境复现 12 passed / 0 error / 0 未捕获 / 0 失败请求（白名单命中 4）；mock 只替换外部 Vaultwarden 服务；「凭证库」页确实由 `dsh-credentials-vaultwarden` 渲染；`~/.dsh` 没被写。

检查方式：本报告所有「我跑的输出」都来自 `bash docs/plan/checks/k13/check/run-check.sh`（完整输出 `check/last-run.txt`，最后一次 **PASS=35 FAIL=0**）。我在 `/home/xirizhi/work/tmp/2026-12-23/chk-k13/sim/` 里搭了 K13 测试的仿真副本：其余七个包 symlink 回只读工作树、archify 复制一份、**只改副本 `start-dsh.mjs` 的 `ISO_ROOT`（→ chk-k13/iso）与 `PORT`（→ 13197）两行**（脚本开头贴了 diff），因为 K13 的 13187 与 `iso-k13` 归开发/主会话，我不能用。开发的文件一个字节没改：`git -C <k13> diff --name-only` 为空。

---

## 一、每个包都要做的三件事

### 1. 读脚本找假检查

**结论：没有假检查；断言都触发真实浏览器行为；唯一宽松处是 key 未校验（F1）与汇总测试的合计是 per-page 已断言值的再求和。**

逐条判断（`packages/dsh-harness/tests/pages/`）：

| 位置 | 做了什么 | 判断 |
| --- | --- | --- |
| `pages.spec.mjs:387` 标签一致 | 带令牌真开浏览器，读 `.dwc-tab` 文本数组，`toEqual(expected)` 严格比较顺序与文案 | 真断言；缺页时打印期望/实际/缺失/多出 |
| `pages.spec.mjs:414` 每页一条（×10） | 真点标签 → `waitFor({state:'visible'})` 等页面根元素 → 断言宿主包装 `[data-plugin=…][data-slot="cockpit.page"]` 存在 → 断言 pageErrors / 非白名单 console error / 非白名单失败响应 / 网络层失败请求全空 | 真断言，不是只 grep 文本或只看退出码 |
| `pages.spec.mjs:517` 汇总 | 读落盘的逐页结果，断言 10 页都有结果、合计 error/异常/失败为 0、耗时为正 | 其中合计是 per-page 已断言 0 的求和（冗余）；「缺失页面」检查是真补齐（失败 worker 的结果不会落盘） |
| `expect` 共 11 处、测试声明 3 处（→ 12 条） | — | 无 `assert.ok(x)` 类宽松断言 |
| `pages.spec.mjs:139/105` 的 `.catch(() => {})` | 开屏弹窗点击、等 tab 的兜底 | 后续还有 `waitFor` 与标签断言，不会把失败吞成绿 |
| skip / only / todo / fixme / `|| true` | `grep -qE` 无命中 | 干净 |
| 反向验证门是否真会红 | 见 P1/P2/P3 | 三种都红且点名页面 |

**F1 的具体代码依据**：`TEST_PAGES`（`pages.spec.mjs:73-77`）与每页测试（`:415-416`）只用 baseline 里的 `key` 去查 baseline 条目；之后找标签用 `label`、等根元素用 `selector`、对插件用 `plugin`。cockpit 的 DOM 里没有页面 key（`packages/dsh-cockpit/client.js:207-227`：`key` 只是 React key，不是 attribute），所以运行时 key 与 baseline `key` 没有对照点。

### 2. 对照 K13 任务书验收

| 验收 | 开发贴的证据 | 我的复核 | 结论 |
| --- | --- | --- | --- |
| 1. `cd packages/dsh-harness && pnpm exec playwright test` 退出码 0，每页打开过、控制台 0 error | `RESULT.md` 贴了 12 passed；`evidence/green-run.log` 我抽查有 12 passed、逐页耗时、`白名单命中 4`；主会话重跑 12 passed（13187） | 我的仿真副本同套测试 **12 passed（1.6m / 1.7m）、控制台 0 error / 0 未捕获 / 0 失败请求、白名单命中 4**（绿跑 1 与还原后绿跑 2） | 成立（我未用 13187/iso-k13 跑原命令，符合本检查的地界） |
| 2. 反向验证：把页面入口改坏 → 红并点名，还原绿 | `RESULT.md` 贴了反向 A（plugin-updater 渲染 throw）/ 反向 B（删 context-domains-presets 登记）；`evidence/reverse-A-red.log`、`reverse-B-red.log` 抽查有对应 `检查失败` / `缺失页面` | 我另做三种：P1 console.error、P2 非白名单 404 + 同路径 POST/404、P3 改标签名；都 `exit=1` 且点名「设计系统（design-system）」；还原后 12 passed | 成立（且反向能力不止开发做的那两种） |
| 3. 结束 `ss -ltnp | grep 13187` 为空；`git status --porcelain` 只剩你的文件 | `RESULT.md` 贴了空端口、`git status` 只剩交付文件、已 `rm -rf test-results` | 端口：开发侧 13187 空（主会话确认）；我侧 13197 空、无 `--port 13197` 的 DSH、无 mock 进程、`iso/` 清空。`git status`：**提交时**只剩交付文件，但**重跑后**会多出 `?? packages/dsh-harness/test-results/`（当前工作树就有，F5） | 部分成立（加 F5 限定） |
| 4. 记录每页点开到渲染完成耗时（只记录，不设门槛） | `RESULT.md` 贴了 10 页耗时表；`evidence/green-run.log` 有逐页 ms | 每次跑日志都有逐页耗时与 `合计`；仅断言 `durationMs > 0` | 成立 |

补充：`git show --stat b8a761b` 只动了 `docs/plan/worklog/k13/**`、`packages/dsh-harness/package.json`、`packages/dsh-harness/tests/pages/**`；没动根配置 / lockfile / 现有八个包 / nx.json；`~/.dsh`：最终绿跑前后文件名单 33067 → 33067 条，无 chk-k13/iso-k13/dsh-harness 相关新增（唯一新增是别的会话写的 session `.tmp`）。

---

## 二、重点探测逐条

### 1. 测试是不是真在测；baseline 10 key 与 K10 `identifiers.json` 是否真一致

- 12 条 = 1 条标签数组严格相等 + 10 条「页面根元素可见 + 宿主 `data-plugin` + 0 未捕获异常 + 0 非白名单 console error + 0 非白名单失败响应 + 0 网络失败」+ 1 条汇总。**没有**只测常量/存在性的凑数条目；但也**没有**验证页面内容（例如凭证列表、archify 列表项），只验「根元素 + 干净」——任务书要求的就是页面级冒烟，可以接受。
- 用 node 对比（见 `run-check.sh` 第 1 节）：

```
baseline pages=10  identifiers cockpit-page-key=10  同集合=true
baseline keys（运行期顺序）=["design-system","archify-projects","dsh-horon","horon-graph","horon-settings","credentials-vaultwarden","horon-maintenance","context-domains","context-domains-presets","plugin-updater"]
identifiers values（清单顺序）=["design-system","context-domains","context-domains-presets","dsh-horon","horon-graph","horon-settings","horon-maintenance","plugin-updater","credentials-vaultwarden","archify-projects"]
baseline labels=["设计系统","架构建模","Horon 记忆","Horon 图谱","Horon 配置","凭证库","Horon 维护","技能","技能预设","插件更新"]
identifiers 条目里是否有 label/order 字段=false
catalog 10 条 source 行都是 cockpit.page 登记行=true
catalog 顺序与 baseline 顺序一致=true
```

  结论：**10 个 key 作为集合与 `identifiers.json` 的 10 条 `cockpit.page.*` 完全一致**；但 `identifiers.json` 里没有 label / order 字段，**标签与顺序无从对照**（RESULT 也只声称了 key 一致）。baseline 顺序 = 运行时 `order` 升序（5/16/20/22/25/30/30/35/36/40）+ 同 order 按 `label.localeCompare`（`packages/dsh-cockpit/client.js:108`），catalog 的 `declaredOrder` 与我逐一核对的注册行 `order:` 完全一致（设计系统 5、archify 16、Horon 记忆 20、图谱 22、配置 25、凭证库 30、维护 30、技能 35、技能预设 36、插件更新 40）。
- 我另核了 `page-catalog.mjs` 的 10 条 `source.file:line`：**10/10 都是源码里 `ctx.slots.inject('cockpit.page', …)` 那一行**（不是碰巧出现）。它们与 K10 清单的 `source` 行号不同（K10 指 key 字面量/PANEL_ID 行，catalog 指 inject 行），两者各自都成立，不算矛盾。

### 2. 白名单有没有放水

- 两条白名单的根因**在工作树里可复现**：`packages/dsh-horon/horon-src` 不存在（`ls` 报没有那个文件或目录；README:19 说它由 `scripts/assemble.mjs --source` 从锁定的 Horon commit 生成，只在发布包里有）。因此 `GET /dsh-horon/_dsh/graph` → `runGraph` 等 `ensureLocalRuntime` 未就绪 → `error.status = 503`（`dsh-horon/index.js:640-645`）；`GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli` → `maintenanceManualFile` 找不到 `.agents/skills/horon-cli/SKILL.md` → `httpError(404, …)`（`:746-753`）。两页照常渲染降级提示。
- 匹配逻辑（`pages.spec.mjs:174-196`）：资源类 console error 需 `^Failed to load resource: … status of (\d+)` **且** URL 的 `pathname+search` 等于规则 `path` **且**状态码相等；失败响应需 `path` + `status` 相等。**method 不参与**（F2）。
- P2 实测（把设计系统副本的 `DesignPage` 里挂两条 `fetch`）：

```
fetch("/dsh-horon/_dsh/chk-unknown-endpoint").catch(() => {})
fetch("/dsh-horon/_dsh/graph", { method: "POST" }).catch(() => {})
...
  ✘  页面可打开：设计系统（design-system） (4.4s)
    Error: 页面「设计系统」（design-system）检查失败：页面「设计系统」（design-system） 有不在白名单里的控制台 error：[{"text":"Failed to load resource: the server responded with a status of 404 (Not Found)","url":"http://127.0.0.1:13197/dsh-horon/_dsh/chk-unknown-endpoint"},{
      failed responses=[{"url":"http://127.0.0.1:13197/dsh-horon/_dsh/chk-unknown-endpoint","status":404,"method":"GET"},{"url":"http://127.0.0.1:13197/dsh-horon/_dsh/chk-unknown-endpoint","status":404,"method":"GET"},{"url":"http://127.0.0.1:13197/dsh-horon/_dsh/graph","status":404,"method":"POST"},…
  1 failed
```

  → 未知端点 404 不放行；**白名单同路径但 POST/404（状态码不同）也不放行**。即：不是「所有 503/404 都放行」，是路径+状态码精确放行，只有 method 这一维没比（F2，当前两条规则都是 GET）。
- P1（非资源类 console.error）：
```
  ✘  页面可打开：设计系统（design-system） (4.0s)
    Error: 页面「设计系统」（design-system）检查失败：页面「设计系统」（design-system） 有不在白名单里的控制台 error：[{"text":"K13-CHK 注入：设计系统页面挂载时的控制台错误", …}]
```
  任意其它 console.error 都红（不会被 `Failed to load resource` 正则误放）。

### 3. mock Vaultwarden 换掉了太多吗

- `mock-vaultwarden.mjs` 只替换**外部 Vaultwarden 服务**：复用 `packages/dsh-credentials-vaultwarden/test/mock-vault.mjs`（实现 Vaultwarden 1.37.5 的 prelogin/token/accounts/profile/sync/ciphers 等端点，随机 loopback 端口、假账号），前面套 `node:https` 反向代理（`openssl` 现场生成带 `subjectAltName=IP:127.0.0.1` 的自签证书，放隔离 `certs/`）。被替换的只有这个外部服务。
- 没被替换的：八个插件的 Host/Client 代码、DSH 0.3.0-rc.1、真 Chrome（`/usr/bin/google-chrome-stable`）、真 HTTP、`dsh plugin add` 安装路径、驾驶舱/leftpanel 交互。`NODE_EXTRA_CA_CERTS` 只加在 DSH 子进程 env（`start-dsh.mjs:266`），没开 `NODE_TLS_REJECT_UNAUTHORIZED`；证书一天有效、只在 `iso-k13/certs`、随隔离目录删除——**只用于本地测试，合理**。
- 为什么需要：`credentials-vaultwarden` bundle 会停用内置 credentials 行；`serverUrl/account/password` 三项缺一，DSH 的 authentication-token 行拿不到凭证、不打印 `?token=`（开发在 PROGRESS 记了实测；隔离 profile 的 `cordis.patch.yml` 里确实写了三项指向 mock）。
- 「凭证库」页确实由 `dsh-credentials-vaultwarden` 插件渲染：该页面注册在 `packages/dsh-credentials-vaultwarden/client/client.js:1747`（key `credentials-vaultwarden`，order 30），根元素 `.dsh-cv-page` 只在该插件 client（`:1685` 的 `{ className: 'dsh-cv-page dsh-ds' }`）出现；测试每页都断言宿主包装 `[data-plugin="@xirizhi/dsh-credentials-vaultwarden"][data-slot="cockpit.page"]` 存在（`pages.spec.mjs:447-453`），并在 `installPackages()` 里核对 profile `dsh.profile.bundles` 含该包、`link:` 目标存在。限制：只证明页面能挂载、无失败请求，不验凭证数据内容。

### 4. 隔离

- `assertIsolatedHome()`（`start-dsh.mjs:66-80`）：**无条件** `process.env.DSH_HOME = ISO_DSH_HOME`，再 spawn 子进程回报它读到的值；不等于就抛「拒绝运行」。它不「拒绝继承来的 ~/.dsh」，而是直接覆盖（F7 的措辞问题），但每次 `run()`/`spawn` 都显式带 `DSH_HOME` 与 `HOME=iso/home-user`。
- 真生效的证明：`startDsh()` 读 `/proc/<pid>/environ` 核对 `DSH_HOME=iso/home` 并打印（`start-dsh.mjs:292-302`）；我还把 ambient 设成敌意值再跑：
```
================ final-green (exit=0) ================
[k13] 隔离 DSH 已启动：http://127.0.0.1:13197/?token=O3MlEl_…
[k13] DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/chk-k13/iso/home（DSH 进程 /proc environ 已核对）
…
  12 passed (1.7m)
```
- `~/.dsh`：最终绿跑前后全量文件名单 33067 → 33067 条，**无新增、无 chk-k13/iso-k13/dsh-harness 相关路径**（`~/.dsh` 是别的会话并发写的，只有一个 session `.tmp` 新文件）。
- 工作树残留：`packages/dsh-harness/test-results/.last-run.json`（45 字节）——afterAll 清不掉，runner 在 hook 之后写；`.gitignore` 没有 `test-results/`；当前 k13 工作树 `git status --porcelain` 就是 `?? packages/dsh-harness/test-results/`。**每次重跑都会回来**（F5）。
- 绝对路径引用（`tests/pages` 内）：`baseline.json:5`（`dshHome`）、`pages.spec.mjs:8/43`（注释、Chrome）、`start-dsh.mjs:5/34/41`（`ISO_ROOT`、`DSH_BIN`）、`README.md` 若干；`/usr/bin/env` 是 shebang。**没有** `/home/xirizhi/Projects/...`（主工作区）引用。

### 5. 反向验证自己重做（P1/P2/P3，红→绿；另附 P4 缺口）

- **P1 注入 console.error**（设计系统副本 `client/client.js` 的 `DesignPage` 开头加 `console.error("K13-CHK 注入：设计系统页面挂载时的控制台错误")`）：红，exit 1，点名「设计系统（design-system）」，判因「有不在白名单里的控制台 error」；`failed responses=[]`。恢复（不带覆盖）后绿。
- **P2 两条非白名单请求**（见上）：红，exit 1；失败响应 404 两条（未知端点 GET、白名单同路径 POST 不同状态）都没被放行。
- **P3 改驾驶舱标签名**（设计系统副本 zh 字典 `nav: '设计系统'` → `'设计系统（CHK 改名）'`）：红，exit 1，两条测试：
```
  ✘  驾驶舱标签与 baseline 一致（key / 顺序 / 标签） (2.6s)
      缺失页面：设计系统（design-system）
      多出标签：设计系统（CHK 改名）
  ✘  页面可打开：设计系统（design-system） (2.9s)
    Error: 页面「设计系统」（design-system）检查失败：页面「设计系统」（design-system）不在驾驶舱标签里。实际标签：["设计系统（CHK 改名）","架构建模",…
  2 failed
```
- **还原绿**（`git diff` 无改动、不带 override、敌意 `DSH_HOME`）：`12 passed (1.7m)`，exit 0，日志干净（见上）。
- 三种破坏都不同于开发做的两种（插件更新渲染 throw / 删 context-domains-presets 登记）；开发的两种我也从 `evidence/*.log` 抽到同名原文，未发现编造。

### 6. 可维护性

- `recordedAt` / `dshHome` 重跑**不会**变红：它们不参与断言（`pages.spec.mjs` 里没有读这两个字段）。Q 实测把 `recordedAt` 改 1970、`dshHome` 改 `/nonexistent/chk-k13-machine` 后：
```
================ q-drift (exit=0) ================
  ✓  1 驾驶舱标签与 baseline 一致（key / 顺序 / 标签）
  ✓  2 页面可打开：设计系统（design-system）
  ✓  3 页面可打开：Horon 图谱（horon-graph）
  3 passed (27.0s)
```
  也就是说它们既不会让重跑变红，也没被用来校验环境（F4）。
- 两份来源会不会漂移：**会，而且不报警**。Q 同时把 catalog 的「设计系统」标签改成「设计系统（catalog 漂移）」、把 `DEFAULT_ALLOWED_FAILURES` 清空；baseline 不动 → 3 passed，且 Horon 图谱日志仍 `白名单命中 2 条`（证明白名单实际来自 `baseline.allowedFailures`，catalog 默认值没被读）。`page-catalog.mjs` 只在「没有 baseline 或 `K13_UPDATE_BASELINE=1`」时用（`pages.spec.mjs:352-359`），之后基线漂移只能靠人重录发现（F3）。反过来改 baseline 的 label 会红（P3 证明 label 是活的）。
- `key` 与 identifiers 的漂移：P4 把设计系统的 `key: 'design-system'` 改 `'design-system-CHK'`（标签/选择器/插件不变）→ **2 passed**，即 K13 测试对 key 改名无感（F1）。这类改名目前只有 K10 的 `contract-guard` 兜（不可变 key 清单），K13 层没有；如果以后新加页面或 K10 清单没覆盖，K13 的 baseline key 会静默过期。
- 源码行号 `source` 不建议当长期断言（catalog 只有 10 条且都是 inject 行；K10 自己有 48 条声明行守卫）；`page-catalog` 的 `label` 与 `baseline` 的 `label` 是重复数据，建议删掉 catalog 的 label 或让测试核对二者一致。
- `summary` 的 `合计` 断言是 per-page 已断言值的再求和，单独不增加保障；真正闸门是 per-page 与「缺失页面」检查。不是缺陷，但别把它当第二道独立门。

### 7. K6 冲突预判（合并 `wp/k6` 的装配包时）

我看到的状态：`wp/k6` 分支上还没提交 `packages/dsh-harness`；K6 工作树（`/home/xirizhi/work/worktrees/dsh-plugins/k6`）里 `packages/dsh-harness/` 是未提交的真实装配包（`package.json`、`project.json`、`src/`、`cordis.patch.yml`、`.gitignore`、`tsdown.*.config.mjs`）；`package.json` 已经有自己的 `exports/files/scripts/dsh/engines`，**没有** `test:pages`；`.gitignore` 是 `node_modules/ lib/ dist/ coverage/`，**没有** `test-results/`。集成分支当前是 K13 的最小 `package.json`（`lead` 工作树另有未提交的 `engines` 追加）。

合并要点（一句一条）：

1. **文件归属**：K13 的是 `packages/dsh-harness/tests/pages/**`（`pages.spec.mjs`、`start-dsh.mjs`、`mock-vaultwarden.mjs`、`page-catalog.mjs`、`baseline.json`、`README.md`）+ `docs/plan/worklog/k13/**`；K6 的是 `packages/dsh-harness/{package.json,project.json,.gitignore,src,cordis.patch.yml,tsdown*.mjs,lib,dist}`、`modules/**`、`tools/harness-manifest/**`。两边唯一重叠文件是 `package.json`，测试目录别动。
2. **`package.json` 取 K6 的超集**，别用 K13 的最小版覆盖；把 `"test:pages": "playwright test"` 加回 K6 的 `scripts`（K6 可能还想加 `"test:pages:update": "K13_UPDATE_BASELINE=1 playwright test"`），保留 K6 的 `engines`（`dsh: ^0.3.0-rc.1`、`node`）。
3. **别把 `tests/` 放进 K6 的 `files`**（K13 测试依赖仓库内相对路径：`../../tools/...`、`packages/dsh-credentials-vaultwarden/test/mock-vault.mjs`、工作树 `node_modules`），测试只在仓库内跑；`playwright` 继续用根 devDependency，不要加进包依赖。
4. **治 F5**：在 K6 的 `packages/dsh-harness/.gitignore` 加 `test-results/`（或加 `playwright.config.mjs` 把 `outputDir` 指到包内被忽略目录/临时目录）——两者都在 K13 写权限之外，只有 K6 能做。
5. **`test:pages` 不要进 `nx run dsh-harness:verify`**：它要起 DSH、要 Chrome、要 13187 端口、要隔离目录，且约 1.7 分钟；K6 现在的 `verify`（manifest:check/build/typecheck/test/workspace-tools:*/selftest）不带它是对的，留成手动/CI 独立目标。
6. **horon 白名单要重录**：如果 K6/K7 让 `horon-src/` 进包（或发布形态测试），原来的 503/404 会消失或变成别的状态，`allowedFailures` 会静默留着旧规则；到那时用 `K13_UPDATE_BASELINE=1` 重录 baseline，并按实际把 `allowedFailures` 收紧到 0 条。
7. **`PACKAGES` 切换时点**：现在测试装的是 `packages/` 下的八个旧包；K6 合入后 `packages/dsh-harness` 也可以装了，但 K13 的 `start-dsh.mjs` 只列了八个旧包。等 M2 把八个包搬进 `modules/` 后，`PACKAGES`/`buildArchifyStage`/`mock-vaultwarden.mjs` 的跨包 import 会一起断——那时要么改成装 `packages/dsh-harness` 一个包、要么把 mock 搬进 `tests/pages/fixtures/`、要么保留旧包目录，三选一，别默认它还能跑。
8. **机器路径**：`DSH_BIN`、`ISO_ROOT`、端口、`K13_CHROME` 都是本机硬编码；合包/进 CI 时至少把 `ISO_ROOT` 与 `DSH_BIN` 改成可覆盖的环境变量（`K13_DSH_BIN` 等），把 `baseline.dshHome` 从 baseline 删掉或改成 `"<isolated>"`（它没被比对）。
9. **workers**：Playwright 在失败后会重启 worker 并重跑 `beforeAll`（P3 日志出现两次 `使用包覆盖` + 第二次 `隔离 DSH 已启动`，`beforeAll` 每次重起 DSH 约 15–20 秒）；如果 K6 给 Playwright 加配置，别改成多 worker，当前 `failure`/`results` 跨 worker 的机制是给单 worker + 重启设计的。
10. **`lead` 工作树现状**：集成分支还有未提交的 `packages/dsh-harness/package.json` `engines` 改动（以及 `tools/baseline/*` 改动），合并前先看清是谁的、别把 K13 的 `test:pages` 或 K6 的 `scripts` 覆盖掉。

---

## 三、发现清单（按严重度）

| # | 发现 | 证据 | 影响 |
| --- | --- | --- | --- |
| F1 | baseline 的 `key` 不与运行时对照；测试名声称比对 key | P4：只改 `key` 为 `design-system-CHK`，标签/选择器/插件不变 → 2 passed；`pages.spec.mjs:73-77/415-416` | 中：key 改名（K10 不可变标识）K13 层不报；靠 K10 guard 兜 |
| F2 | 白名单不比较请求方法 | `pages.spec.mjs:179/185` 只比 `path` + `status`；P2 里 POST 同路径返回 404 才被拦 | 低：当前两条都是 GET；同路径同状态换方法会被放行 |
| F3 | `page-catalog.mjs` 与 `baseline.json` 双源漂移不报警；白名单实际以 baseline 为准 | Q：改 catalog 标签 + 清空默认白名单仍 3 passed；`:352-359` | 低中：以后改 catalog 不重录基线会静默失效/过期 |
| F4 | `baseline.recordedAt` / `dshHome` 是死字段 | Q：改 1970 / 不存在路径仍绿；全文件无读取 | 低：重跑不会因此红，但字段有误导性，且 `dshHome` 带本机路径 |
| F5 | 每次跑完残留 `packages/dsh-harness/test-results/.last-run.json`，未 gitignore | 当前工作树 `?? packages/dsh-harness/test-results/`；仿真目录每次跑完都在；K6 的 `.gitignore` 也没它 | 低：重跑后 `git status` 不干净；需要 K6 加 `.gitignore` 或 playwright config |
| F6 | 本机硬编码路径（ISO_ROOT / DSH_BIN / Chrome / 13187 / baseline.dshHome） | `start-dsh.mjs:34,41`、`pages.spec.mjs:43`、`baseline.json:5` | 低中：换机器/CI 直接断；K13 任务书指定了 iso，不算违约 |
| F7 | `assertIsolatedHome` 的「拒绝非隔离」分支基本不可达；它覆盖而非拒绝 | `start-dsh.mjs:66-80` 先覆盖 env 再传同值给子进程 | 低：措辞/防御性；实际隔离已被 `/proc` 与敌意 DSH_HOME 证明 |
| — | 只覆盖驾驶舱 10 页；horon 两页只测无 `horon-src` 的降级形态；不验页面内容 | README 已声明；`allowedFailures` 两条 | 范围限制，不是缺陷（M1 只要「打开不崩」） |

**没发现的问题（写清楚试过什么）**：没有 `|| true`、没有 skip/only/todo、没有把期望值写死在断言外、没有只看文件存在；端口/进程/隔离目录收尾干净；`~/.dsh` 没写；mock 没替换插件或 DSH；`evidence/` 日志与 RESULT 引文对得上（抽查 green/first-run/reverse A/B）；开发只提交了允许路径。

---

## 四、给主会话的建议（必须遵守，每条一句）

1. K13 可以合入，但别把「baseline 的 key 已校验」写进 M1 结论：key 目前只由 K10 `contract-guard` 守，K13 层不校验。
2. 白名单固定只放行 `GET` 两条（路径+状态码精确）；若以后出现第二类预期失败，先加规则再重录 baseline，不要放宽 `classify`。
3. K6 合入时 `package.json` 取 K6 超集并加回 `scripts["test:pages"]`，`tests/pages/**` 整目录保留，别动。
4. 由 K6 在 `packages/dsh-harness/.gitignore` 加 `test-results/`（或加 `playwright.config.mjs` 设 `outputDir`），否则每次重跑工作树都留脏文件。
5. `test:pages` 不进 `nx run dsh-harness:verify`；它要 Chrome、DSH、固定端口和隔离目录，留作手动/CI 独立门。
6. `page-catalog` 的标签/默认白名单要么删掉、要么让测试核对与 baseline 一致，别留两份会被改动的来源。
7. 到 K6/K7 把 `horon-src` 打进包时，用 `K13_UPDATE_BASELINE=1` 重录 baseline 并把 `allowedFailures` 收紧。
8. 进 CI/换机器前把 `ISO_ROOT`、`DSH_BIN`、`K13_CHROME` 做成环境变量，`baseline.dshHome` 删掉或固定成占位符。
9. 等 M2 把八个包搬进 `modules/` 时，同步改 `start-dsh.mjs` 的 `PACKAGES`/archify 构建副本/`mock-vaultwarden.mjs` 的跨包 import（三处一起改，别只改一处）。
10. 本报告之后，任何人重跑验收后请 `rm -rf packages/dsh-harness/test-results` 或等 K6 的 `.gitignore` 到位再提交/查询 `git status`。

---

## 五、证据与复跑

- 复现脚本：`docs/plan/checks/k13/check/run-check.sh`（从零重建 `chk-k13/`，约 6 分钟；最后一次运行输出 `docs/plan/checks/k13/check/last-run.txt`，**PASS=35 FAIL=0，exit 0**）。
- 分项日志在 `/home/xirizhi/work/tmp/2026-12-23/chk-k13/logs/`（脚本运行时会重建；报告里引用的 `green1`/`p1-red`/`p2-red`/`p3-red`/`p4-key`/`q-drift`/`final-green` 都在其中）。
- 仿真副本相对原件只改两行：`ISO_ROOT` → `chk-k13/iso`、`PORT` → `13197`（`run-check.sh` 开头有 diff）；其余同步测试文件逐字节复制自 `wp/k13` 的 `b8a761b`。
- 我的临时目录 `/home/xirizhi/work/tmp/2026-12-23/chk-k13/` 在 `run-check.sh` 里每个探测后自行清理 `iso/`；脚本最后一次运行后 `iso/` 为空、端口 13197 空闲、无遗留进程。
