# K11 · PROGRESS

工作树：`~/work/worktrees/dsh-plugins/k11`（分支 `wp/k11`，基于 `refactor/harness` `aa56e3d`）
任务书：`docs/plan/briefs/K11.md`（lead 工作树）
工作记录：本文件与同目录 `BLOCKED.md`、`RESULT.md`（按 M1-RULES 新规定放 `docs/plan/worklog/k11/`，工作树根不再放）

## 基线（2026-12-23 开工）

- `pnpm -s nx run dsh-horon:verify --skip-nx-cache`：退出码 0，**一个测试都不跑**（只查上游锁定提交、市场条目、包内容）；单跑 `node test/host-smoke.mjs` 通过（约 10 秒）。
- 其余七包基线合计 438 项（cockpit 4、leftpanel 49、design-system 6、context-domains 39、updater 14、vaultwarden 110、archify 216）。

## 第一轮（commit `514aabb`）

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

合计 348 项。`package.json` 增加 `test:behavior` 并把 `test` 扩成 smoke + 行为测试；`scripts/verify.mjs` 在 host-smoke 之后加一步 `node --test --test-reporter=spec tests` 并打印测试摘要。

## 第二轮（检查退回「要加限定条件」后的修复）

检查结论：四条验收都复现通过，但有两处必修、两处建议补。已全部处理：

1. **必修 · isolation 依赖宿主状态**：`tests/isolation.test.mjs` 不再断言真实 `~/.horon/horon.db` 是否存在，只断言解析出的 `dbFile`/`envFile` 落在临时 home 内且不在真实 HOME 下（纯路径断言，不读宿主状态）。用哨兵 HOME（预放 `.horon/horon.db`）单跑该文件：**4 pass / 0 fail**。
2. **必修 · verify 只看退出码**：`scripts/verify.mjs` 解析 `node --test --test-reporter=spec` 的汇总行（去掉 ANSI 颜色），要求 `tests > 0`、`fail == 0`、`skipped == 0`、`cancelled == 0`、`todo == 0`，任一不满足打印原因并非 0 退出；通过时打印 `behaviour tests ok: tests 360, fail 0, skipped 0`。
   - 反向验证（全 skip）：临时把 `tests/isolation.test.mjs` 的 4 个 `test(` 改成 `test.skip(`，`verify` **退出码 1**，输出 `ℹ skipped 4` 与 `verify: behaviour tests did not pass the summary gate: skipped must be 0 (got 4)`；从备份还原后 `verify` 退出码 0、360/0/0。
3. **建议 · 路由元数据 + 鉴权覆盖**：`tests/routes-auth.test.mjs` 新增 `routes[0]` 的 `kind: 'prefix'`、`path: '/dsh-horon'`、handler 存在性断言；鉴权路由表从 11 条扩到 21 条，补上 `POST /_dsh/config`、console 静态资源（app.css/favicon.svg）以及 console api 的全部 GET/POST 类别（sessions/graph/search/concepts/:id/neighborhood/:id/reviews/approve/rollback/audit）。
4. **建议 · managed-uv 分支**：`tests/runtime.test.mjs` 新增一条「uv 不可用」行为测试——在 `<dataDir>/runtime/local/bin/uv` 放一个本地假 uv（记录参数、输出 `STUB_UV_FAIL`、退出 2），配置不传 `python` 走 managed 分支。断言：`localStatus` 落 `failed` 且 error 带 uv 失败、未建 venv、未写 env；status 200 报 `state: failed`；maintenance/graph/console api 分别 503/503/503；工具返回「Horon 运行时初始化失败」消息。全程不联网（假 uv 命中 `findUv` 的 own 路径，不进入 `downloadUv`）。
5. **工作记录搬家**：根目录 `PROGRESS.md`、`BLOCKED.md` 移到 `docs/plan/worklog/k11/`，并新增 `RESULT.md`（外部进程替身说明）。

新增测试：348 → **360**（+12：uv 降级 1、路由元数据 1、鉴权路由子测试 10）。

## 验收记录（第二轮后）

### 1. `pnpm -s nx run dsh-horon:verify --skip-nx-cache`

```text
EXIT=0
ℹ tests 360
ℹ pass 360
ℹ fail 0
ℹ skipped 0
behaviour tests ok: tests 360, fail 0, skipped 0
verify ok
NX   Successfully ran target verify for project dsh-horon and 3 tasks it depends on
```

（完整日志：`/tmp/k11-fix-verify.txt`）

### 2. 反向验证 A（删路由字段，红 → 还原 → 绿，第一轮已做，第二轮后仍有效）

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

还原后：`EXIT=0`，348/348/0/0，`verify ok`。（日志 `/tmp/k11-verify-red.txt`、`/tmp/k11-verify-green2.txt`；第二轮改动未触碰这条路径，之后的全量 verify 也是 360 全过）

### 3. 反向验证 B（全 skip，红 → 还原 → 绿，第二轮新增）

```text
$ # 临时把 tests/isolation.test.mjs 的 test( 改成 test.skip(
$ pnpm -s nx run dsh-horon:verify --skip-nx-cache
RED_EXIT=1
ℹ tests 360
ℹ pass 356
ℹ fail 0
ℹ skipped 4
verify: behaviour tests did not pass the summary gate: skipped must be 0 (got 4)

$ # 从备份还原（cmp 确认一致）
$ pnpm -s nx run dsh-horon:verify --skip-nx-cache
GREEN_EXIT=0
ℹ tests 360
ℹ pass 360
ℹ fail 0
ℹ skipped 0
behaviour tests ok: tests 360, fail 0, skipped 0
verify ok
```

（日志 `/tmp/k11-skip-red.txt`、`/tmp/k11-skip-green.txt`）

### 4. 其余七包

```bash
pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static
```

退出码 0；测试数 4 + 49 + 6 + 14 + 39 + 110 + 216（vitest）= **438**，0 失败 0 跳过。（日志：`/tmp/k11-fix-others.txt`）

### 5. 不联网与数据目录

- 离线：`unshare -rn node --test --test-reporter=spec tests` → `EXIT=0`，`tests 360 / pass 360 / fail 0 / skipped 0`（`/tmp/k11-fix-nonet.txt`）。
- `~/.horon` 时间戳核对（`/tmp/k11-fix-horon-before.txt` / `-after.txt`）：顶层仍只有 `docker`、`tag_plugins`；`tag_plugins` 与 `记忆入库.py` 时间戳保持 `2026-12-09 18:24:29`；这一轮前后 diff 为空。
- 哨兵 HOME 验证：`HOME=/tmp/k11-sentinel-home DSH_HOME=... node --test tests/isolation.test.mjs`（哨兵里预放 `.horon/horon.db`）→ 4 pass / 0 fail。
- 测试临时目录全部在 `os.tmpdir()` 下并在 `after` 清理；没有常驻进程。

## 状态

- [x] 第一轮 348 项行为测试 + verify 接入（`514aabb`）
- [x] 第二轮：isolation 去宿主依赖、verify 汇总门禁、路由元数据 + 鉴权补齐、managed-uv 行为测试
- [x] 反向验证 A（字段删除）与 B（全 skip）红→绿
- [x] 七包回归 438、离线 360、数据目录核对
- [x] 工作记录移到 `docs/plan/worklog/k11/`（PROGRESS/BLOCKED/RESULT）
- [x] 提交到 `wp/k11`

提交：`wp/k11` 上的 `test(dsh-horon): harden behaviour baseline and verify gate`（哈希见 `git log -1`）；提交后 `git status --porcelain | wc -l` = 0。
