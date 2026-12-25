# G2 · 根治移动端计时 flake + 子进程 HOME/DSH_HOME 隔离

工作树：`/home/xirizhi/work/worktrees/dsh-plugins/g2`（分支 `wp/g2`，起点 `292be55`）
提交：`cac9dcf`（代码 + 测试 + 本工作日志）
隔离验证克隆：`/home/xirizhi/work/tmp/2026-12-25/iso-g2/dsh-plugins`（`git clone --branch wp/g2`，目录名以 `dsh-plugins` 结尾，与 F 复核同一做法）
未碰真实 `~/.dsh`/`~/.horon`/主工作区；未 push、未打标签；未删用例、未 skip、未加重试、未放宽断言；只改 `packages/dsh-mobile-plugin/**` 与 `docs/plan/worklog/g2/**`。

## 1. 根因（一条共同的，不是被测实现坏）

三处 flake 都是**测试等待方式与被测异步链不匹配**：

- 这些用例用假 ctx 把宿主调用全换成即时 resolve 的函数，再用 `flush()`（等 N 轮 `setImmediate`）/`waitFor(400 轮)` 代表「异步链已经跑完」。微任务链确实会被每一轮 setImmediate 排空，所以平时够用。
- 但列表 / 工作区构建里 `attachGitMarkers → describeProjectGit` 走的是**真实 `node:fs/promises`**（`stat`/`readFile`/`readdir`，libuv 线程池）：完成时刻取决于磁盘与负载，**不**受「等 N 轮」控制。`mirror-tick-budget` 又把 `Date.now` 每拍推快 60s，`git-repos` 的 15s 缓存每拍都失效，于是**每一拍 tick 都真去扫盘**。
- 负载高时那 N 轮先跑完、tick 的异步链还挂起：
  - `device-list-signal:235`：启动 `pushMirror()` 的首帧还没写到 SSE 连接上，`flush(64)` 已结束 → 找不到 `device/list-changed`（`actual: undefined`）。
  - `mirror-tick-budget:306` / `…`：下一拍 tick 撞上 `bgQueueBusy` / `bgBodyBusy` 被**吞掉**，冷会话轮转与推送次数整体漂移（`rebuilds` 6≠5、`pushed.length` 不增）。
  - `mirror-push-recovery`：`高优先会话镜像构建并发全局限制为2`、`失败的会话只按退避到期重试` 同样在推送链落地前就断言（`flush(30)` 不够）。
- 所以是**测试时序竞态**，不是 `lib/mirror/pusher.cjs` 的语义 bug：实现的行为断言（轮转窗口、判重、重试账、广播顺序）一条没改。

`update-install` 是另一条独立根因：`isolatedEnv()` 只给了 `HOME: TMP`，没给 `DSH_HOME`。`appendUpdateLog` 的目录兜底是 `env.DSH_HOME || path.join(os.homedir(), '.dsh')` —— `os.homedir()` 读的是**测试进程**的 `HOME`（shell 继承 `/home/xirizhi`），不是传进去的 `env.HOME`。于是单跑该文件会往真实 `~/.dsh/logs/mobile-plugin-update-*.log` 追加。

## 2. 改了什么

| 文件 | 改动 |
| --- | --- |
| `packages/dsh-mobile-plugin/lib/mobile/git-repos.js` | 加测试注入 `__setGitProbeForTests(fn)`，并导出 `emptyMarker`。真跑恒为 `null`（与既有 `file-stat.__setStatForTests` 同款）；真实仓库识别仍由 `test/git-repos.test.cjs` 用真目录盯。 |
| `packages/dsh-mobile-plugin/test/device-list-signal.test.cjs` | 顶部注入常量探测（本文件不测仓库识别）；两处正向断言前加 `waitUntil(条件)`（等 `device/list-changed` / `device/workspaces-changed` 真出现再断言）。 |
| `packages/dsh-mobile-plugin/test/mirror-tick-budget.test.cjs` | 顶部注入常量探测，写明不测仓库识别。 |
| `packages/dsh-mobile-plugin/test/mirror-push-recovery.test.cjs` | 同上。 |
| `packages/dsh-mobile-plugin/test/update-install.test.cjs` | `isolatedEnv()` 补 `DSH_HOME: <TMP>/dsh-home`；三处裸 `{PATH,HOME}` env 与 `partialInstallProbe` 的 `...process.env` env 一并补 `DSH_HOME`；外壳 updater 那条用例对 `process.env.DSH_HOME` / `DSH_MOBILE_PROFILE_NODE_MODULES` 用 `t.after` 还原。 |

没有改任何断言、期望值、skip、重试；`test(` 条数前后一致：device-list-signal 3→3、mirror-tick-budget 24→24、mirror-push-recovery 10→10、update-install 60→60（`git diff` 只增不删测试；唯一被替换的行是外壳用例签名 `async () =>` → `async (t) =>`，为挂 `t.after`）。

## 3. 复现与前后对照（`CI=true`，独立进程；另起 12–14 个空转 node 压满 20 核）

| 文件 | 修复前（加压） | 修复后（加压） |
| --- | --- | --- |
| `device-list-signal` | 32 次 1 红（`device/list-changed` 未到，line 235） | **30/30 0 红** |
| `mirror-tick-budget` | 12 次 **11 红**（`冷轮转转完一圈…` 的 `pushedAt 不能冻结`、`第一轮…必须推一份镜像出去`） | **30/30 0 红** |
| `mirror-push-recovery` | 12 次 2 红（并发限制 2 / 退避定向重试） | **30/30 0 红** |
| `update-install` | 真实 `~/.dsh/logs/mobile-plugin-update-2026-12-25.log`：`113988` 字节 → `128183`，mtime `1798159188` → `1798164967` | 跑前跑后 `1798164967:128183` 不变、`~/.dsh/logs` 仍 107 项；日志确实落在 `$TMP/dsh-home/logs`（65 行） |
| `feedback-watch`（复核提到的同类） | — | 20/20 0 红 |
| `agy-cache-review`（`cache-review-live` 所在文件） | — | 20/20 0 红 |
| `device-session-activity` / `mirror-creds` / `mirror-push-coalescing` / `history-blob` / `blob-upload` / `session-list-cache` / `session-list-incremental` | — | 各 8/8 0 红 |

`update-install` 红→绿是「先把测试文件还原成 HEAD 版跑一次，再换回修好的版本跑一次」得到的（只读检查，未清任何旧记录）。

## 4. 验收命令与输出

### 4.1 全量 verify（两次，全绿）

命令（隔离克隆，目录名 `dsh-plugins`；沿用 shell 继承的 `DSH_HOME=/home/xirizhi/.dsh`，以证明跑测试不写真实目录）：

```
CI=true pnpm -s nx run dsh-mobile-plugin:verify --skip-nx-cache
```

| 次 | 结果 | 关键数字 |
| --- | --- | --- |
| 1 | `EXIT:0`，`NX Successfully ran target verify for project dsh-mobile-plugin and 5 tasks it depends on`，4m 35s | 插件测试 `ℹ tests 3893 / pass 3888 / fail 0 / skipped 5`；protocol 15/15；devtools 3/3；dsh-remote-engine 25（17 pass / 8 skipped，均为「独立 npm 包检出」的跨包契约跳过）；`dsh-mobile-app` typecheck+jest+eslint+parity 全过；quality（含 `test:scripts` 25/25、`check:tailcat`）全过；`~/.dsh` 日志 `1798164967:128183` 不变 |
| 2 | `EXIT:0`，同上，4m 30s | 插件 3893 / 3888 / 0 / 5；protocol 15/15；devtools 3/3；remote-engine 17/25（8 skipped）；app/quality 全过；`~/.dsh` 日志 `1798164967:128183` 不变 |

5 项 skip 是基线里既有的（F 复核 `ℹ skipped 5` 同样 5 项）；通过数从复核的 3887（+1 fail）变为 3888（+0 fail），总数 3893 不变、不丢项。

### 4.2 工作树内直接跑 verify 的环境性红（与本次改动无关）

在工作树 `/home/xirizhi/work/worktrees/dsh-plugins/g2` 内直接跑同一条命令：插件自身测试 `ℹ tests 3893 / pass 3888 / fail 0 / skipped 5` 全绿，但 `pnpm run test:packages` 里的 `@dsh-mobile/devtools` 一条红：

```
✖ 从 packages/devtools/src 仍能向上找到仓库根与关键目录（双根）
  AssertionError: root=/home/xirizhi/work/worktrees/dsh-plugins/g2
```

`packages/devtools/test/devtools.test.mjs:28` 断言 `paths.root.endsWith('dsh-plugins')`，而任务书规定的工作树目录名是 `g2`（其父目录才叫 `dsh-plugins`）。这条测试只看 `findRepoRoot()` 的返回值，与本次改动无关：在工作树内单跑 `node --test packages/devtools/test/*.test.mjs` 同样 2/3（红）；同一提交克隆到 `…/dsh-plugins` 后 3/3 绿（见 4.1）。`packages/devtools/**` 不在本包地界，未改。

### 4.3 其它

- `npx eslint packages/dsh-mobile-plugin/lib/mobile/git-repos.js packages/dsh-mobile-plugin/test/{device-list-signal,mirror-tick-budget,mirror-push-recovery,update-install}.test.cjs` → exit 0，无输出。
- `CI=true pnpm -s nx run workspace-tools:mobile-runtime` → `mobile-runtime ok: engine=0.3.0-rc.1 (status=built) targets=[android-x86_64-dev:built, android-arm64:built] … errors=0 warnings=0`，`NX Successfully ran target mobile-runtime`。
- 端口 13364–13367：`ss -ltnp` 空；未起 DSH 进程；无残留 `node --test` / `run-tests.mjs` 进程。

## 5. 如何证明（自查清单）

- **没有靠重试/跳测/删断言**：`git diff HEAD~1` 只新增注释、测试注入、`waitUntil` 与 `DSH_HOME` 字段；`grep -E "^\+.*(\.skip|todo:|retry|--failed)"` 为空；四个文件的 `test(` 条数前后一致。
- **确定性**：注入常量仓库探测后，推送/列表异步链只剩微任务；`flush()` 每轮 setImmediate 会排空全部微任务，因此等待恢复确定。`device-list-signal` 正向断言另外改成条件等待。
- **行为断言未变**：`lib/mirror/pusher.cjs`、`lib/mobile/events.js`、`lib/update-install.cjs` 等实现一行未改；只有 `git-repos.js` 增加了一个真跑恒 `null` 的测试注入点。
- **隔离**：`update-install` 跑前跑后真实 `~/.dsh/logs` 的 mtime/size/项数不变；两次全量 verify 期间该日志同样不变。
