# G2 · PROGRESS

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/g2`（`wp/g2`，起点 `292be55`）。只改 `packages/dsh-mobile-plugin/**` 与 `docs/plan/worklog/g2/**`；未碰真实 `~/.dsh`/`~/.horon`/主工作区；未 push、未打标签。

## 步骤记录（2026-12-25）

1. 读任务书 `docs/plan/briefs/G2.md`、`M2-RULES.md`；读复核证据 `harness-F-review.si0UqkYi/{mobile-1,mobile-2,mobile-3,verify}.log` 与全量日志 `terminalOutputs/14349429953271722454`（`device-list-signal.test.cjs:235` 的 `device/list-changed` 缺失）。`pnpm install --frozen-lockfile --offline`（1.4s）。
2. **复现**（`CI=true`，每文件独立进程，另起 12–14 个空转 node 压满 20 核）：
   - `device-list-signal`：32 次 1 红（`device/list-changed` 未在 `flush(64)` 内到达，line 235）；加压 8 次 0 红。
   - `mirror-tick-budget`：12 次 11 红（`冷轮转转完一圈…` 的 `pushed.length > settled.pushes`、`第一轮清单与基准不同，必须推一份镜像出去`）。
   - `mirror-push-recovery`：12 次 2 红（`高优先会话镜像构建并发全局限制为2`、`失败的会话只按退避到期重试`）。
   - `update-install`：单跑（shell `DSH_HOME=/home/xirizhi/.dsh`）实测真实 `~/.dsh/logs/mobile-plugin-update-2026-12-25.log` 从 `113988` 字节涨到 `128183`、mtime 由 `1798159188` 变 `1798164967`。
3. **根因**（同一条）：`flush()` / `waitFor()` 用「等 N 轮 setImmediate」代表异步链落地，但列表/工作区构建里 `attachGitMarkers → describeProjectGit` 走的是**真实 `node:fs/promises`**（libuv 线程池，完成时刻不受轮数控制；且测试把 `Date.now` 推快 60s/拍，`git-repos` 的 15s 缓存每拍都失效，于是每拍都真扫盘）。负载高时轮数先跑完、tick 异步链还挂着：下一拍 tick 被 `bgQueueBusy`/`bgBodyBusy` 吞掉，构建/推送/轮转计数整体漂移 → 断言红。`device-list-signal` 同一根因（启动 `pushMirror()` 的首帧晚于 `flush(64)` 落地）。
4. **修**：
   - `lib/mobile/git-repos.js`：加测试注入 `__setGitProbeForTests(fn)` + 导出 `emptyMarker`（真跑恒为 `null`，与既有 `file-stat.__setStatForTests` 同款；真实仓库识别仍由 `test/git-repos.test.cjs` 用真目录盯）。注入后列表/工作区构建的异步链只剩微任务，`flush()` 恢复确定性。
   - `test/{device-list-signal,mirror-tick-budget,mirror-push-recovery}.test.cjs`：文件顶部注入常量探测，写明「本文件不测仓库识别」。
   - `test/device-list-signal.test.cjs`：两处正向断言前加 `waitUntil(条件)`（等到 `device/list-changed` / `workspaces-changed` 真出现再断言），不再赌固定轮数。
   - `test/update-install.test.cjs`：`isolatedEnv()` 与三处裸 `{PATH,HOME}` env、`partialInstallProbe` 的 `...process.env` env 全部补 `DSH_HOME: <TMP>/dsh-home`；外壳 updater 那条用例对 `process.env.DSH_HOME`/`DSH_MOBILE_PROFILE_NODE_MODULES` 用 `t.after` 还原。
5. 加压复跑：`device-list-signal` 30/30、`mirror-tick-budget` 30/30、`mirror-push-recovery` 30/30、`update-install` 20/20、`feedback-watch` 20/20、`agy-cache-review` 20/20 全 0 红；`device-session-activity`/`mirror-creds`/`mirror-push-coalescing`/`history-blob`/`blob-upload`/`session-list-cache`/`session-list-incremental` 各 8/8 全 0 红。
6. `update-install` 红→绿：原文件跑一次真实日志 `113988→128183` 且 mtime 变；改后跑一次 `128183→128183`、mtime 不变、`~/.dsh/logs` 仍 107 项；日志确实落在 `$TMP/dsh-home/logs`（65 行）。
7. 提交 `cac9dcf`；克隆到隔离目录 `/home/xirizhi/work/tmp/2026-12-25/iso-g2/dsh-plugins`（`git clone --branch wp/g2`，目录名以 `dsh-plugins` 结尾），`CI=true pnpm -s nx run dsh-mobile-plugin:verify --skip-nx-cache` 连跑 2 次：**均 EXIT:0**，插件测试 `3893 / pass 3888 / fail 0 / skipped 5`，protocol 15/15、devtools 3/3、remote-engine 17/25（8 skipped）、app 与 quality 全过；两次跑完真实 `~/.dsh/logs/mobile-plugin-update-2026-12-25.log` 均 `1798164967:128183` 不变。工作树内直接跑同命令：插件自身 3893/3888/0/5 全绿，仅 `@dsh-mobile/devtools` 的「仓库根目录名以 dsh-plugins 结尾」一条因工作树目录名 `g2` 环境性红（克隆到 `dsh-plugins` 即 3/3 绿）。`workspace-tools:mobile-runtime` 绿；5 个改动文件 eslint exit 0。
8. 写 RESULT/BLOCKED/PROGRESS 并提交。
