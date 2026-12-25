# G2 检查（开发自测 + 主会话干净副本复跑）· 通过

对象：`wp/g2`（`cac9dcf`、`3929b4b`，合并 `a0f0700`，候选 HEAD `a6baa90`）。

- 根因：三处 flake 是测试等待方式与被测异步链不匹配（`flush()` 等 N 轮 setImmediate，但列表/工作区构建走真实 `node:fs/promises`，完成时刻不受轮数控制；`mirror-tick-budget` 推快 `Date.now` 使 `git-repos` 缓存每拍失效 → 每拍真扫盘）。`update-install` 的 `isolatedEnv()` 缺 `DSH_HOME`，`appendUpdateLog` 兜底 `os.homedir()` 写真实 `~/.dsh/logs`。
- 修：`lib/mobile/git-repos.js` 增 `__setGitProbeForTests(fn)`（真跑恒 null，同 `file-stat.__setStatForTests`）；三个 flake 测试注入常量探测 + `waitUntil(条件)` 正向等待；`update-install` 各 env 补 `DSH_HOME=<TMP>/dsh-home`，外壳 updater 用 `t.after` 还原 `process.env`。未删用例、未 skip、未加重试、未改断言（`test(` 条数 3/24/10/60 不变）。
- 加压复现→修复：device-list-signal 32 次 1 红→30/30；mirror-tick-budget 12 次 11 红→30/30；mirror-push-recovery 12 次 2 红→30/30；update-install 真实日志不再变化；同类 feedback-watch/agy-cache-review 各 20/20。
- 全量 `dsh-mobile-plugin:verify` 两次全绿：`tests 3893 / pass 3888 / fail 0 / skipped 5`（5 skip 为基线既有），protocol 15、devtools 3、remote-engine 17/25（8 skip 独立包检出）、app 与 quality 全过；两次跑完真实 `~/.dsh/logs` mtime/大小不变。
- 主会话干净副本（目录名 `dsh-plugins`、`CI=true`、无缓存）全仓 `pnpm run verify` **exit 0**（18 projects / 31 tasks，56 项任务全过）。
- 环境说明：在名为 `g2` 的工作树直接跑时 `devtools:verify` 因目录名断言红（既有，非本包；克隆名 `dsh-plugins` 后绿）。
