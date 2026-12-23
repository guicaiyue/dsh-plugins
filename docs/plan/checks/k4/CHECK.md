# K4（libs/kernel 共享内核）· 检查报告

**总判断：要加限定条件。** K4 任务书的六条验收在我独立重跑下全部成立，**没有找到功能性缺陷**——鉴权闸确实 fail-closed、原子写在并发 50/100 与跨进程 24 写下不丢不损、数据目录回落与越界拒绝正确、注册表四种状态都对、零依赖与严格 tsconfig 都成立。但**开发写下的结论有 3 处事实不准、测试有 1 处安全相关的覆盖缺口、接线有 2 处压根覆盖不到 kernel**（详见 §7 的 F1–F7），必须记成条件；照现在的字面读「51 条全绿 = 鉴权闸守住了」是不成立的。

检查者：`k4-check`（未写过被检查的代码）。检查时间 2026-12-23。工作树 `/home/xirizhi/work/worktrees/dsh-plugins/k4`（`wp/k4`，HEAD `499b2dd`，代码提交 `4776e18`）。
可重跑入口：`bash docs/plan/checks/k4/check/run-check.sh`（最后一次运行：**通过 21 项、失败 0 项、记录 2 项，退出码 0**，工作树干净）。检查产物提交在 `wp/k4` 上，只含 `docs/plan/checks/k4/**`（`git log --oneline -1`）。

没有做的事（按地界）：没启动 DSH、没监听任何端口、没访问 127.0.0.1:13080 / :3080、没读 `~/.dsh`、没碰 `dsh-dev` 容器、没在主工作区 `/home/xirizhi/Projects/dsh-plugins` 写任何东西、没 `git push`、没全局安装。工作树里的开发文件**一个字节都没改**（`git status --porcelain` 全程只有我新增的 `docs/plan/checks/k4/`）。所有改坏试验都在 `/tmp/k4-check-work` 的副本里做。

---

## 1. 独立重跑：K4 验收逐条

### 验收 1 · `kernel:verify` 退出码 0，测试数 > 0、0 失败 0 跳过

```
$ pnpm -s nx run kernel:verify --skip-nx-cache --output-style=static
ℹ tests 51
ℹ pass 51
ℹ fail 0
ℹ skipped 0
ℹ todo 0
ℹ cancelled 0
 NX   Successfully ran target verify for project kernel and 5 tasks it depends on
exit=0
```

51 条分布与 RESULT 一致（我按文件数出来的）：registry 10、http-auth 10、atomic-json 9、locale 6、package-files 6、http-types 5、data-dir 5 = 51。`nx run kernel:typecheck --skip-nx-cache` 也 exit=0。
「5 tasks it depends on」来自 `nx.json` 的 `targetDefaults.verify.dependsOn`（boundaries / dsh-compat / deps / mobile-runtime / selftest），不是 kernel 自己声明的。

### 验收 2 · 鉴权闸真拦 → 见 §2（独立造用例，全部符合）

### 验收 3 · 原子写 → 见 §3（并发 50/100 + 跨进程 24 写，全部符合）

### 验收 4 · 数据目录 → 见 §4（DSH_HOME 设/空/空白/未设，全部符合）

### 验收 5 · 边界与八包 verify

```
$ pnpm -s nx run workspace-tools:boundaries --skip-nx-cache
workspace protocol check ok: 13 packages
✖ 11 problems (0 errors, 11 warnings)      # 与基线相同的既有 warning，无 kernel 新增
exit=0

$ pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache
DSH compatibility check ok: 13 packages accept 0.3.0-rc.1, 0.3.0-rc.3, 0.3.0-rc.4;
566 source files scanned by ast-grep, 0 unguarded removed-API calls
exit=0

$ pnpm -s nx run workspace-tools:deps --skip-nx-cache
✔ no dependency violations found (1463 modules, 5967 dependencies cruised)
exit=0
```

八包 verify 与 `agent:verify` 的 902/0/0 由主会话重跑确认过，我不重复；我只核了「kernel 有没有把别人的数字带坏」——`nx affected` 对 kernel 改动只影响 `kernel, dsh-api, workspace-tools`，不影响八包（见 §6）。

### 验收 6 · `dsh-api:typecheck` 与接口清单

```
$ pnpm -s nx run dsh-api:inventory:check --skip-nx-cache
 NX   Successfully ran target inventory:check for project dsh-api
exit=0

$ node libs/dsh-api/scripts/inventory.mjs --json | …   # 自己数
dsh-api 清单条目数 | 其中来自 libs/kernel 的：102|0
```

**「内核没写 `ctx.get('loader')`」属实**：kernel 源码里 `ctx.get(` / `ctx.webServer` / `ctx.connection` 只出现在注释和文档串里（`grep -rn "ctx\." libs/kernel/src` 命中 15 处，逐行看过全在 `/** */` 或 `//` 注释里，代码行 0 命中），而 `libs/dsh-api/scripts/inventory.mjs` 用 TypeScript 编译器 API 解析（不是正则），注释不算条目 → 清单里 kernel 条目 0、清单没变、`inventory:check` 仍 0。BLOCKED §2 的说法成立。
BLOCKED §3 说 `libs/README.md` 仍写「M1/K2 只立目录与规则」——我读了，确实还是那两句，未改。

---

## 2. 探测 1：鉴权闸是否 fail-closed（`src/http-auth.ts`）

命令：`K4_ROOT=<worktree> node docs/plan/checks/k4/check/probe-auth.ts`（**57 条**断言，独立造用例，不复用开发的测试）

```
===== 汇总：fails=0 =====
```

**匿名白名单精确性（我独立各造一条）**

| 请求 | 规则 | 结果 |
|---|---|---|
| `/api/publicity` | `/api/public/*` | 401 ✅ 没误放 |
| `/api/publicity/x` | `/api/public/*` | 401 ✅ |
| `/api/PUBLIC/x` | `/api/public/*` | 401 ✅ 大小写敏感 |
| `/api/public%2F..%2Fsecret` | `/api/public/*` | 401 ✅ 编码斜杠不当子树 |
| `/api/public/../private` | `/api/public/*` | 401 ✅ URL 归一后越出前缀 |
| `/api/public`、`/api/public/a/b`、`/api/public/` | `/api/public/*` | 200 ✅ 前缀内放行 |
| `/api/public/a` | `/api/Public/*`（规则大小写不同） | 401 ✅ 规则侧也大小写敏感 |
| `/api/anon/x` | 精确规则 `/api/anon` | 401 ✅ 精确规则不覆盖子树 |

**三条鉴权路径的可伪造性**

- `Bearer`：`Bearer garbage` / `Bearer ` / `Bearer    ` / `Bearer s3cret-tokenX` / `Bearer s3cret-toke` / 无 scheme 的裸 token / `Basic <正确 token>` / `Bearer garbage\nAuthorization: Bearer <正确 token>`（换行注入）**全部 401**；正确 token 200；`createBearerVerifier('')` 与 `'   '` 直接抛 `TypeError`（不会「空 token 也过」）。**垃圾 Bearer 值绕过不了。**
- `requestRejection`：`undefined` 放行、`403`→403、`401`→401、`418`→归一成 401、抛错→503。
- `peer`：**任何非 `undefined` 的第三参都算已准入**——我实测 `peer={}` / `null` / `false` / `0` / `''` / `'i-am-not-a-peer'` 六种都得到 200；`peer=undefined` 得 401。**这条是约定而不是校验**（见 F2）。

**被拒请求是否真的不进 handler**：node 与 fetch 两条路径上 `called` 均为 0；放行时为 1；拒绝响应体 `unauthorized`、头 `cache-control: no-store`。

**wrapNode 与 wrapFetch 行为一致**：同一组输入（无凭据 / 垃圾 Bearer / 正确 Bearer / 匿名路径）两条包装状态码一致；拒绝体与拒绝头一致。唯一有意的差别：`wrapNode` 自动从第三参取 peer，`wrapFetch` 必须显式给 `admission`（不给就 fail-closed，我给 `{peer:…}` 才 200）——这个方向是安全的方向。

**和 DSH 实际的对照**（我读了 `/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh-host-webserver/lib/index.js`，不是只看开发的说法）：

- `handle()` 里 `const target = new URL(req.url ?? "/", "http://x")`，路由按 `target.pathname` 匹配——与 kernel 的 `requestPathname()` 用的是同一种 URL 解析，**没有「鉴权看一个路径、路由看另一个路径」的错位**。DSH 的前缀匹配规则（`pathname === prefix || pathname.startsWith(prefix + '/')`）也与 kernel 匿名前缀规则一致。
- `authorize()`：`policy === "required" && admission.peer === void 0` → 自己就 `deny 503`。所以对 `auth:'required'` 的路由，**走到 kernel handler 时 peer 一定存在**，kernel 的 `peer !== undefined → 放行` 与 DSH 的语义同向。
- `dsh-client-connection` 的 `webserver/authorize` 监听：`policy === "anonymous"` 时返回 `{kind:"allow"}`，**不带 peer**。所以匿名路由到 kernel 时 peer 是 `undefined`，必须靠 kernel 自己的匿名白名单/凭据判定——这也正是内核闸存在的意义。
- 结论：**从 HTTP 侧不可伪造 peer**；peer 只由运行时传入。

---

## 3. 探测 2：原子写（`src/atomic-json.ts`）

命令：`probe-atomic.ts`（**28 条**）+ `probe-atomic-xproc.ts`（跨进程 24 写）

```
===== 并发写（独立 50 / 100 写者）=====
PASS 并发 50：全部写入成功 / 最终可解析 / 内容完整 / 无 .tmp 残留
PASS 并发 100：全部写入成功 / 最终可解析 / 内容完整 / 无 .tmp 残留
===== 失败路径 =====
PASS 失败 1（beforeRename 抛错）：旧文件仍在（version=1） / 无 .tmp 残留
PASS 失败 2（rename 到目录，EISDIR）：抛错不静默 / 无 .tmp 残留
PASS 失败 3（BigInt 序列化）：旧文件仍在 / 无 .tmp 残留
PASS 失败 4（并发里混一个失败者）：最终仍是完整文档 / 无 .tmp 残留
===== 权限 0600 落盘（stat）=====
PASS 新文件权限 = 0o600 / 先把旧文件 chmod 0644 / 覆盖后收紧到 0o600 / writeTextAtomic 0o600
===== readJsonFile 三种错误区分 =====
PASS 缺失 → not-found + cause=yes
PASS 坏 JSON → invalid-json + cause=yes
PASS 空文件 → invalid-json + cause=yes
PASS 目录当文件 → unreadable + cause=yes
PASS 权限 000 的文件 → unreadable（非 root 跑）
PASS 超过 maxBytes → unreadable + cause=yes
PASS 标量 JSON 照常返回（不校验形状）
===== 汇总：fails=0 =====

$ node probe-atomic-xproc.ts
跨进程 24 写：非零退出 0 个；解析错误=null；最终 writer=22 items=200；.tmp 残留=[]
PASS 跨进程并发写不损坏、无残留
```

- 并发 100 写者时最终文档**等于某一次完整 payload**（不是拼接），说明 `rename` 原子性成立。
- 临时文件名 `.state.json.<pid>.<12位随机hex>.tmp`，同目录、`.tmp` 后缀；失败路径确实 `unlink`。
- 0600 是**真落盘**（`stat().mode & 0o777 === 384`），覆盖已存在的 0644 文件后会收紧。
- 三点记录（不算缺陷）：① 只 `fsync` 文件不 `fsync` 目录，掉电后 rename 可能丢（K4 没要求持久性）；② `readJsonFile` 的 `maxBytes` 在整文件读进内存后才判（16 MiB 默认，够用）；③ `readJsonFile` 不校验 JSON 形状，标量也返回。

---

## 4. 探测 3：数据目录（`src/data-dir.ts`，**32 条**断言）

```
===== DSH_HOME 空 / 空白 / 未设置 → ~/.dsh =====
PASS "" / "   " / "\t" / "\n" / " \t\n " / "\u00a0" → /home/tester/.dsh
PASS 未设置 / undefined → /home/tester/.dsh
PASS 不传 home 时用 os.homedir() → /home/xirizhi/.dsh
PASS 不传任何参数时读 process.env（本 shell DSH_HOME=/home/xirizhi/.dsh → 解析出 /home/xirizhi/.dsh）
===== 设了就用 / ~ 展开 =====
PASS 设了就用 / 前后空白被去掉 / ~ 展开 / ~/x 展开 / ~/x/../y 规范化 / .. 被规范化
PASS 尾斜杠被保留（node:path.normalize 既定行为），下游 join 消掉 → /tmp/h/dsh-harness
PASS 相对值原样保留（不拼 cwd）
===== 越界拒绝 =====
拒 "../evil"、"a/b"、".."、"."、""、"   "、"/abs"、"a\b"、"a..b"、"..."、".hidden"、"-dash"、"a b"、"a\u0000b"
PASS packageDir=../pkg / a/b 被拒；moduleId 非字符串被拒
===== 汇总：fails=0 =====
```

三点记录：
1. **`DSH_HOME` 是相对路径时原样保留**（`'relative/dir'` → `'relative/dir'`），最终会按进程 cwd 解析——源码注释写「不引入 cwd 依赖」，实际上保留相对值就是把 cwd 依赖带进来了。默认值是绝对路径，实际不会触发。
2. `DSH_HOME=~nobody/x` 这种 `~user` 形式**不展开**，会变成字面量相对目录 `~nobody/x`。`~` 与 `~/` 两种形式是正确的。
3. `moduleId='a.'` 被接受（regex 允许尾点）。Linux 上无害。

`DSH_HOME` 为 `''`/`'   '`/未设置三种回落都对，`~` 展开正确——**验收 4 成立**。

---

## 5. 探测 4：注册表与匿名列表路由（`src/registry.ts`，**43 条**断言）

```
===== FiberState 枚举与上游一致 =====
PASS FIBER_STATE_NAMES = ["PENDING","LOADING","ACTIVE","FAILED","DISPOSED","UNLOADING"]，ACTIVE 在索引 2
（对照上游 cordis src/fiber.ts:177 `export const enum FiberState { PENDING, LOADING, ACTIVE, FAILED, DISPOSED, UNLOADING }`，逐项一致）
===== 各种行状态 =====
PASS disabled:true → 进 inactive（即使 fiber.state=2）
PASS fiber.state=0/1/3/4/5 → 全 inactive（五个值各测一遍）
PASS 缺 fiber → inactive 且标 NO_FIBER
PASS 行完全缺失 → inactive 且 present=false
PASS loader=undefined / null → loaderAvailable=false，全部 inactive
PASS entries() 抛错 → loaderAvailable=false（被吞，不抛）
PASS 生成器形状的 entries() 也认（真实 DSH 的 `*entries()` 是生成器）
PASS getter 形状的 disabled 被读到（真实 Entry 的 `get disabled()`）
===== rows[0] 根行语义 =====
PASS 根行关、子行开 → modules 仍含该模块，rootActive=false
PASS 子行关、根行开 → rootActive=true
PASS 两行都关 → inactive
PASS 父行 disabled 传播到子行（真实 getter 语义）→ 整模块 inactive
===== 列表路由 =====
PASS kind=exact / path=/api/harness/modules / auth=anonymous
PASS GET → 200 + application/json; charset=utf-8 + cache-control: no-store
PASS 信封形状 {ok, value}；value 字段：loaderAvailable, modules, inactive
PASS 单模块字段：id, name, pages, rows, activeRows, rootRow, rootActive, active
PASS POST/PUT/DELETE/PATCH/HEAD/OPTIONS → 405（node 与 fetch 两个入口都测）
PASS getLoader 抛错 → 500 {ok:false,error:{code:'modules-failed',message}}
PASS fetch 入口与 node 入口返回同一份快照
===== 汇总：fails=0 =====
```

对照上游 `cordis-plugin-loader/lib/index.js` 核过两件开发没写的事：
- `Entry.disabled` 是 getter，**会把父行的 disabled 传播下来**（`do { … entry = entry.parent… } while (entry)`）；kernel 读 `row.disabled` 而不是只读 `options.disabled`，正好吃到这个语义。
- `EntryTree.sep = ":"`，嵌套行的 `entry.id` 是 `父行:子行` 形式——M2 声明 `rows` 时嵌套行要用完整 id 或靠 `name` 匹配。

**`rows[0]` 与 M0 的 V1 结论**：V1 定稿是「根行是浏览器侧的总开关：关掉它，全部界面消失且不报错」。kernel 的 `active` 判定是「至少一行 ACTIVE」，**根行关掉时模块仍出现在 `modules` 列表里**，只额外给 `rootActive:false`。这与 V1 **一致，但一致是有前提的**：消费方必须用 `rootActive` 决定要不要展示该模块的页面，不能用 `modules` 列表本身（否则会把界面已整块消失的模块当成可用）。这条要写进 M2 的规矩（见 F5）。

---

## 6. 探测 7：和 K3/K7 的接线

```
$ pnpm -s nx show projects --with-target verify | grep -x kernel
kernel                                  ✅ 在 verify 范围里

$ pnpm -s nx show projects --affected --files=libs/kernel/src/atomic-json.ts
kernel
dsh-api
workspace-tools                         ✅ 改 kernel 文件会带出 kernel（也带出 dsh-api：它的 inventory 扫 libs/**）

$ pnpm -s nx show projects --affected --files=docs/plan/worklog/k4/RESULT.md
（空）                                   ✅ 纯文档改动不触发

$ pnpm agent:verify --affected --base=afa8c1e --head=HEAD     # 整个 K4 提交范围
agent:verify → OK
摘要: 6/6 道门禁通过
  gate  agent:selftest — exit=0 · tests=16 fail=0 skipped=0
  gate  workspace-tools:boundaries — exit=0
  gate  workspace-tools:dsh-compat — exit=0
  gate  workspace-tools:selftest — exit=0
  gate  workspace-tools:mobile-runtime — exit=0
  gate  contract-guard:verify — exit=0
  gate  [info] nx-verify — affected 模式：3 个受影响项目，其中 0/8 个在验证范围内
  gate  [skip] nx-verify — 受影响范围为空，跳过 nx 验证（其余门禁照常跑）
```

**这是本次最重要的一条**：`agent:verify` 的 nx 范围来自 `tools/baseline/verify-baseline.json` 的 8 个包（`tools/agent/lib/verify.mjs`：`scope = baseline.packageOrder`，affected 模式再 `scope.filter(affected)`），**kernel 不在里面**。所以：

- `pnpm agent:verify` 与 `pnpm agent:verify --affected` **永远不会跑 `kernel:verify`**；K4 的 51 条测试对它而言不存在。
- 我实测整个 K4 提交范围跑 `--affected`：6/6 门禁通过、nx-verify 被 skip，**51 条测试一条没跑也全绿**。
- 兜底在 CI 里：`.github/workflows/verify.yml:189-195`（PR 与 main/手动两条） 的「Verify remaining projects and pack-check」跑 `pnpm nx affected -t verify pack-check`（main/手动跑 `nx run-many -t verify`），那一步会跑 kernel。根 `package.json` 的 `verify` 是 `nx run-many -t verify lint:design`（无 `-p` 过滤），也会跑 kernel。
- 结论：**kernel 不是「没被验证」，但「`agent:verify` 通过」这句话在 K4 上不代表 kernel 被验过**。基线重录（G1，K7 已注明要用 `record.mjs` 重录到 902）时应把 kernel 加进 `packages`。

另外一条覆盖缺口（影响 M2，不是 K4 的错）：`tools/check-dsh-compat.mjs` 的扫描根是 `const PACKAGES = path.join(ROOT, 'packages')`，`walkSourceFiles(PACKAGES, files)`，**`engines.dsh` 校验和 ast-grep 的「已移除 API」扫描都只扫 `packages/`**。所以 `libs/kernel`（现在无 DSH import，无影响）和**将来 `modules/*` 的六个模块都不在引擎版本检查与已移除 API 检查范围内**。这跟 M1「后面每个模块都有同一把尺子」的目标相冲突，建议在 M2 开工前让 K1/K9 把根扩到 `packages,modules,libs`（`libs/dsh-api` 的 inventory 已经这么做了，可照抄）。

---

## 7. 发现的问题（F1–F7）

### F1（测试覆盖缺口，安全相关）匿名白名单的**大小写敏感性没有任何测试保护**

在副本里把 `normalizePathname` 的返回值 `toLowerCase()`（等价于把白名单匹配变成大小写不敏感）：

```
改坏后 isAnonymous("/API/PUBLIC/x") = true
原版     isAnonymous("/API/PUBLIC/x") = false
$ node --test test/*.test.ts   →   ℹ tests 51  ℹ pass 51  ℹ fail 0   exit=0
```

**代码现在是对的**（§2 的 A6/A10 两条实测 401），但把这条安全属性弄坏之后 51 条测试**全绿**——开发的 R1–R8 和我这 11 组破坏里只有这一组抓不到。原因：`http-auth.test.ts` 只测了 `/api/publicity`（前缀字符），没测大小写不同的路径。建议加两条断言：`/api/PUBLIC/x` 对 `/api/public/*` 应 401；`/api/public/a` 对 `/api/Public/*` 应 401。

### F2（约定，不是校验）`peer` 路径把任何非 `undefined` 的第三参当成已准入

`http-auth.ts:229` `if (admission.peer !== undefined) return { allowed: true, reason: 'peer' }`。我实测 `peer=null/false/0/''` 都放行。**从 HTTP 侧不可达**（§2 已核 DSH 0.3 的 webserver：`required` 且 peer 为 undefined 时自己 503；`anonymous` 策略给的是不带 peer 的 allow），所以不是漏洞；但它意味着「任何 in-process 调用方传了第三个参数」就等于放行，而且 `peer=null` 这种 falsy 值也没有测试（F 组破坏保持绿）。若想收紧：判 `peer !== undefined && peer !== null`，或要求 peer 是对象。至少该在注释里写明「第三个参数只要不是 undefined 就是已准入」。

### F3（顺序陷阱）`requestRejection` 恒放行会短路 `verify`（Bearer 要求被静默跳过）

`authorize()` 里 `requestRejection` 排在 `verify` 之前且命中即止。实测：

```
PASS B6 requestRejection 恒放行时 Bearer 要求被短路（无凭据也 200）
```

在 DSH 0.3 上这个分支是死代码——`connection.requestRejection` 已在 v0.2.2-rc.2 移除（`dsh/docs/upgrade-guide/v0.2.2-rc.2/connection-page-peer/guide.md`：移除 `requestRejection`、`ConnectionRequestRejection`、`admitConnection` 等），我在装着的 `0.3.0-rc.1` 包里 `grep -rn requestRejection` 也是 0 命中。所以现在不会误伤。但一旦有人传自定义的宽松 `requestRejection`，Bearer 就静默失效。建议 README 的放行顺序里加一句警告，或让 `verify` 与 `requestRejection` 同时存在时要求两者都过。

### F4（不吞的边界）`loader.entries()` 抛错被吞成 `loaderAvailable:false`

```
entries() 抛错时：状态码 200，body={"ok":true,"value":{"loaderAvailable":false,"modules":[],…}}
```

`readEntries()` 的 `catch {}` 把 `entries()` 的异常吞掉，匿名路由返回 200 + 「没有模块活跃」。RESULT 写「getLoader 抛错 → 500 明确错误，不吞」——**只对 `getLoader` 成立**，对 `loader.entries()` 不成立（README 第 44 行倒是写清楚了「`loader.entries()` 抛错 → `loaderAvailable:false`，不抛错」，所以是 RESULT 的措辞宽了，不是代码与文档打架）。E 组破坏证明这条行为**有测试**。可以接受（浏览器侧拿到的是「没模块」而不是白屏报错），但排障时看不出是 loader 坏了；建议加一个 `loaderError` 字段或打一条日志。

### F5（消费约定）根行关掉时模块仍在 `modules` 里

见 §5。与 V1 一致的前提是消费方用 `rootActive`。M2 写浏览器端时必须写清这条，否则会出现「界面整块消失但列表里还显示模块可用」。

### F6（接线）`agent:verify` 覆盖不到 kernel

见 §6。证据是实测的 `agent:verify → OK` + `nx-verify [skip]`。CI 有兜底，但「agent:verify 通过」这句话在 K4 上不等于 kernel 被验过。G1 重录基线时把 kernel 加进 `packages` 即可根治。

### F7（文档漂移，3 处）

| 处 | 写的 | 实际 |
|---|---|---|
| `libs/kernel/README.md:8` | 测试「`node --test`，**46 条**」 | 51 条（RESULT 已改 51，README 没跟着改） |
| `docs/plan/worklog/k4/RESULT.md` 其他说明 | 「加 **15 条** `common.*`」 | 16 条（`common.ok`…`common.count`），page 10 + common 16 = 26 |
| `RESULT.md` / `README.md` 文案节 | 「中英与各包现有 locale / 页面 label **对齐**」 | 10 条里 9 条对齐；`page.archify-projects.title` 的 en 内核写 `Archify Projects`，包内实际是 `Archify`；`context-domains` / `context-domains-presets` 两个页面在包内是硬编码中文、根本没有 en，内核的 `Skills` / `Skill presets` 是新编的（新编本身没错，但别写成「对齐」） |

F7 不影响功能，但「中英对齐」这句话是 K10（对外标识契约）与 M2 文案合并的依据，字面不准会被后人当事实引用。

---

## 8. 读脚本找假检查（每个测试文件的判断）

- **没有 `|| true`、没有只看退出码、没有只看文件存在**：`kernel:verify` 是真 `tsc && node --test`；`project.json` 三个 target 都是真命令，`verify` 没有 `|| true`。
- **断言强度**（`grep -ohE "assert\.[a-zA-Z]+" libs/kernel/test/*.test.ts | sort | uniq -c`）：`assert.equal` 202、`deepEqual` 42、`throws` 23、`rejects` 13、`ok` 15。**15 条 `assert.ok` 逐条看过**：全是 `instanceof` / `includes` / 数值区间 / `Object.isFrozen` / 非 undefined 解构守卫，**没有一条是 `assert.ok(x)` 什么都放过**。
- **真正「常量 vs 常量」的只有 1 条**：`locale.test.ts` 的「共享表覆盖现有 10 个 cockpit.page 页面的中英标题」——20 条 `assert.equal` 把内核自己的值再抄一遍，能抓表被改，**抓不到「与包内实际 label 不一致」**（F7 第 3 条就是它漏掉的）。其余 50 条都在调真函数：`getActiveModules` 用假 loader、路由用假 res 走完 `handler`、原子写真落盘 + `stat`、`packageRootOf` 真读文件系统并 `process.chdir(tmpdir())` 验不依赖 cwd。
- **反向验证我自己重做了一次**（不用开发的 R1–R8，11 组，在 `/tmp/k4-check-work` 的副本里改坏）：

| # | 改坏什么 | 结果 |
|---|---|---|
| A | 匿名白名单改成大小写不敏感 | **GREEN（没抓到）← F1** |
| B | `resolveDshHome` 空白串不 trim | RED（1 条失败） |
| C | `isRowDisabled` 去掉 `options.disabled` 回退 | RED（1 条失败） |
| D | 原子写默认权限 0600 → 0644 | RED（3 条失败） |
| E | `loader.entries()` 抛错不再吞 | RED（1 条失败） |
| F | peer 准入只看真值 | **GREEN（没抓到）← F2** |
| G | 模块列表路由不拦非 GET | RED（1 条失败） |
| H | Bearer 校验只看 scheme 不看 token | RED（1 条失败） |
| I | `requestRejection` 语义反转 | RED（1 条失败） |
| J | `wrapFetch` 缺省 admission 变成已准入 | RED（1 条失败） |
| K | 被拒请求仍然调用 handler | RED（2 条失败） |

  11 组里 9 组红——**测试是真在测行为的**，唯一的实质性缺口是 A。
- **有没有 skip/todo、有没有把旧测试改松**：51 条 `void test(`，`node --test` 汇总 `skipped 0 / todo 0 / cancelled 0`；本次是新建包，没有旧测试可改松。
- **有没有写用户目录**：所有落盘测试用 `mkdtemp(join(tmpdir(), …))` 并在 `finally` 里 `rm`；`data-dir.test.ts` 只比字符串、显式传 `env`/`home`（`resolveDshHome({ env: {}, home })` 与 `os.homedir()` 对比，不写盘）。没有测试会创建 `~/.dsh` 下的任何东西。

---

## 9. 我核过但**不是**问题的地方（免得后人重复怀疑）

- `libs/kernel` **零运行时依赖**：`dependencies`/`devDependencies`/`peerDependencies`/`optionalDependencies` 四个字段全部 undefined；源码与测试的所有 `from '…'` 都是 `node:` 内置或相对路径，**没有任何第三方 specifier**。depcruise 单跑 `libs/kernel` 也只看得到 `crypto/fs/fs/promises/os/path/url/assert/node:test`。
- `pnpm install --frozen-lockfile --offline` **exit 0**，锁文件无改动（`Scope: all 18 workspace projects`；kernel 无依赖所以不需要 importer 条目）。BLOCKED §1 说的「加 workspace devDependency 就会红」与这个结论一致，我没去试（会改锁文件）。
- `eslint libs` **不是空跑**：`--format json` 数出来实际 lint 了 22 个文件，其中 `libs/kernel` 17 个（10 src + 7 test），errors=0 warnings=0。
- `tsconfig` **没放宽**：继承链 `tsconfig.base.json`（`strict`）+ `tsconfig.harness.json`（`noUncheckedIndexedAccess` / `exactOptionalPropertyTypes` / `verbatimModuleSyntax` / `isolatedModules` / `noEmit`）六项全 true；kernel 只额外设 `rootDir` / `types` / `allowImportingTsExtensions`（后者要求 `noEmit`，已继承）。
- **提交范围干净**：`git diff --name-only afa8c1e..HEAD` 只有 `libs/kernel/**` 与 `docs/plan/worklog/k4/**`；根 `package.json` / `pnpm-lock.yaml` / `nx.json` / `tsconfig.base.json` / `eslint.config.mjs` 未动。
- **`browser.ts` 只导出 `registry` + `locale`**，两者依赖链上只有 `http-types.ts`（纯 Web 标准），不引 node 内置模块——与注释一致。
- **`index.ts` 与 `host.ts` 的导出列表完全相同**（都 `export *` 全部七个文件，只有文件头注释不同）。冗余但无害；`index` 标了「宿主侧用」，`browser` 才是浏览器入口。

## 10. 探测过程中我自己犯的错（说明探测是真跑的）

1. 第一版原子写探测用 `writeFile(file, 'old', {mode: 0o644})` 去「把旧文件设成 0644」——已存在的文件 `mode` 不生效，于是误报「覆盖后收紧」那条 FAIL；改成 `chmod` 后 PASS。是探测脚本的错，不是代码的错。
2. 第一版文案对齐探测的内联字典正则不认带引号的键（`"panel.title": "…"`）、JSON 扁平化只展开一层，误报 archify 与 updater「包内值 undefined」；修好提取后真实结果是 10/10 zh 对齐、9/10 en 对齐。
3. 第一版跨进程探测用 `node -e` 传参，子进程参数错位、一个文件都没写出来（「file does not exist」）；改成落临时子脚本后通过。
4. `probe-datadir` 打印 NUL 字节的报错信息会让 `grep` 把日志当二进制；已把控制字符替换成 `?`。

---

## 11. 给主会话的建议（必须遵守的规矩，每条一句）

1. **K4 可以合入**，但合入说明里要带上 F7 三处文档漂移的更正，别让「中英对齐」「46 条」「15 条 common」跟着进主干。
2. **M2 的浏览器端必须用 `rootActive` 判断模块要不要展示**，不能用 `modules` 列表（根行关掉时模块仍在 `modules` 里）。
3. **G1 重录 `tools/baseline/verify-baseline.json` 时把 `kernel` 加进 `packages`**，否则 `pnpm agent:verify` 永远不跑这 51 条，`--affected` 还会报「0/8 在验证范围内」然后全绿。
4. **M2 开工前让 K1/K9 把 `tools/check-dsh-compat.mjs` 的扫描根从 `packages/` 扩到 `packages,modules,libs`**，不然六个模块既不做引擎版本校验也不做已移除 API 检查。
5. **给 `http-auth.test.ts` 补两条大小写断言**（`/api/PUBLIC/x` 对 `/api/public/*` 应 401、`/api/public/a` 对 `/api/Public/*` 应 401）——现在这条安全属性没有任何测试保护。
6. **在 `createHttpGate` 的文档/注释里写明「第三参只要不是 undefined 就算已准入」**（含 null/false/0），或把判定收紧到非空对象；同时提醒：`requestRejection` 恒放行会短路 `verify`，两者不要同时配。
7. **别把「`loader.entries()` 抛错」当 500**：RESULT 的「不吞」只对 `getLoader` 成立，排障时看到 200 + 空模块列表要想到是 loader 自己坏了。
8. **M2 声明嵌套行的 `rows` token 用完整 id（`父行:子行`）或靠 `name` 匹配**，DSH 的 `EntryTree.sep` 是 `:`，`entry.id` 带父行前缀。
