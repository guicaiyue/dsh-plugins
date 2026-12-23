# K11 · PROGRESS

工作树：`~/work/worktrees/dsh-plugins/k11`（分支 `wp/k11`，基于 `refactor/harness` `aa56e3d`）
任务书：`docs/plan/briefs/K11.md`（lead 工作树）

## 基线（2026-12-23 开工）

- `pnpm -s nx run dsh-horon:verify --skip-nx-cache`：退出码 0，**一个测试都不跑**（只查上游锁定提交、市场条目、包内容）；单跑 `node test/host-smoke.mjs` 通过（约 10 秒）。
- 其余七包基线合计 438 项（cockpit 4、leftpanel 49、design-system 6、context-domains 39、updater 14、vaultwarden 110、archify 216）。

## 做了什么

在 `packages/dsh-horon/tests/` 下用 `node:test` 新增宿主侧行为测试，并把它们接进该包 `verify`：

| 文件 | 测试数 | 覆盖 |
| --- | --- | --- |
| `tests/support.mjs` | —（helper） | 临时目录、HOME/DSH_HOME 隔离、Python fixture 源码（CLI/网关/backend）、假 DSH ctx、路由调用器 |
| `tests/isolation.test.mjs` | 4 | HOME/DSH_HOME 指向 os.tmpdir；默认 dataDir/root 派生；不写 dataDir 时只落临时 home；临时目录位置 |
| `tests/runtime.test.mjs` | 5 | localSettings 路径派生；运行时准备（env/tag 插件）；源码缺失报错；源码缺失/解释器缺失时的路由、工具、hooks 降级 |
| `tests/routes-status-config.test.mjs` | 32 | `GET status` / `GET config` / `POST config` / `POST prepare`：方法、关键字段、无凭据、坏输入、413 上限、密钥不外泄 |
| `tests/routes-config-edit.test.mjs` | 9 | 有 configEditor 时的 config 写入：trim、删键、合并、忽略不可编辑键、400、503 |
| `tests/routes-maintenance.test.mjs` | 142 | `POST maintenance/run` 全部只读/写命令、参数形态校验逐条、CLI 非零退出；`GET maintenance/manual` 白名单/穿越/404 |
| `tests/routes-graph-console.test.mjs` | 52 | `GET graph` 正常返回/会话校验/数据库缺失降级；`/dsh-horon/` 静态页、重定向、穿越拒绝；`api/*` GET/POST 转发与坏参数 |
| `tests/routes-auth.test.mjs` | 15 | 无 peer 时 401 默认值、`connection.requestRejection` 返回值、peer 跳过检查、requestRejection 收到请求 |
| `tests/tool.test.mjs` | 68 | `horon` 工具 schema、login 脱敏/凭据/会话注入、正常命令白名单、维护面拒绝、CLI 失败、无 shell 解释、`project` 五个子命令与错误 |
| `tests/tool-project-config.test.mjs` | 8 | `project:false`、非法 `projectDir` 关闭 project、自定义 `projectDir` |
| `tests/hooks.test.mjs` | 13 | PreToolUse 放行/拒绝、网关失败 fail-open 且只提醒一次、UserPromptSubmit/开场提醒、子会话、压缩 reset/SessionStart、PostToolUse、Stop steer、Interrupt、disposed、`HORON_HOOKS=off`、`hooks:false` |

合计 **348** 项。`package.json` 增加 `test:behavior` 并把 `test` 扩成 smoke + 行为测试；`scripts/verify.mjs` 在 host-smoke 之后加一步 `node --test --test-reporter=spec tests` 并打印测试摘要。

## 验收记录

### 1. `pnpm -s nx run dsh-horon:verify`

```text
EXIT=0
ℹ tests 348
ℹ pass 348
ℹ fail 0
ℹ skipped 0
verify ok
NX   Successfully ran target verify for project dsh-horon and 3 tasks it depends on
```

（完整日志：`/tmp/k11-verify-green.txt`）

### 2. 反向验证（红 → 还原 → 绿）

临时删掉 `index.js` 的 `GET /dsh-horon/_dsh/status` 返回里的 `serving: false,`：

```text
EXIT=1
✖ GET status reports the local runtime and hook counters
ℹ tests 348
ℹ pass 347
ℹ fail 1
ℹ skipped 0
AssertionError [ERR_ASSERTION]: undefined == false
```

`git checkout -- packages/dsh-horon/index.js` 还原后：

```text
EXIT=0
ℹ tests 348
ℹ pass 348
ℹ fail 0
ℹ skipped 0
verify ok
```

（日志：`/tmp/k11-verify-red.txt`、`/tmp/k11-verify-green2.txt`；还原后 `git diff -- packages/dsh-horon/index.js` 为空）

### 3. 其余七包

```bash
pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static
```

退出码 0；测试数 4 + 49 + 6 + 14 + 39 + 110 + 216（vitest）= **438**，0 失败 0 跳过。（日志：`/tmp/k11-others.txt`）

### 4. 不联网与数据目录

- 测试全程不联网：`unshare -rn node --test --test-reporter=spec tests` 在无网络命名空间里退出码 0，348 通过（`/tmp/k11-tests-nonet.txt`）。所有外部进程都是本地 `python` fixture（配置 `python` 后不进入 uv 下载分支）。
- `~/.horon` 时间戳核对（`/tmp/k11-horon-ls-before.txt` / `-after.txt`）：顶层仍是 `docker`、`tag_plugins` 两项；`tag_plugins` 目录与 `记忆入库.py` 时间戳不变（2026-12-09 18:24:29）。`docker` 目录 mtime 在跑测试时被本会话的 Horon 记忆服务改写（`docker/horon.db` 11:12:44，测试 11:12:38 已结束），不是测试写的：测试里 HOME/DSH_HOME 都指向 `/tmp`，dataDir 也全在 `/tmp`。
- 测试创建的临时目录全部在 `os.tmpdir()` 下并在 `after` 清理；跑完 `/tmp` 无 `dsh-horon-*` 残留（既有的 `dsh-horon-client-*` 等是历史文件，不是本次产生）。没有常驻进程；`pgrep` 无匹配。

## 状态

- [x] 读 M1-RULES.md、K11.md、包内 AGENTS.md/README.md
- [x] 新增行为测试并接进 verify
- [x] 反向验证红→绿
- [x] 七包回归 438
- [x] 不联网 + 数据目录核对
- [x] PROGRESS.md / BLOCKED.md / 提交

提交：`wp/k11`（提交信息见 `git log -1`）；提交后 `git status --porcelain | wc -l` = 0。
