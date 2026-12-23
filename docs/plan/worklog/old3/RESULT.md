# OLD3 · 验收证据（实际命令与输出）

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/old3`，分支 `wp/old3`（基于 `refactor/harness` 的 `ef6bdab`）。
原始日志在 `docs/plan/worklog/old3/evidence/`。提交：

```
ff0b17c chore(deps,config): 锁文件去掉三包 importer；tools/project.json / selftest README / 根 vitest 配置对齐模块路径（OLD3）
e485e4b docs(plan): OLD3 删包轮 worklog（PROGRESS / BLOCKED / RESULT + evidence）（OLD3）
2eae129 chore(gates): 现役引用、门禁与文档改到「两个旧包 + 模块」（OLD3）
6958a48 fix(mod-context-domains): test target 补 dsh-harness:build 依赖（OLD3 验证）
d45806e chore(shell): 删除已搬进模块的 dsh-context-domains / dsh-archify-projects / dsh-plugin-updater 三包（OLD3）
```

锁文件：删包后 `pnpm-lock.yaml` 里三个 importer 随删（删 115 行 / 增 2 行），
`pnpm install --frozen-lockfile` 复核 `Lockfile is up to date`（exit 0）。

## 1. 删包与安装

```console
$ git rm -r packages/dsh-context-domains packages/dsh-archify-projects packages/dsh-plugin-updater
$ ls packages/
devtools  dsh-credentials-vaultwarden  dsh-harness  dsh-horon  dsh-mobile-plugin  protocol  remote-engine  test-fixtures
$ pnpm install --frozen-lockfile
Scope: all 16 workspace projects
Lockfile is up to date, resolution step is skipped
Done in 66ms using pnpm v12.16.1        # exit=0（删包后仍一致，锁文件不需要改）
```

## 2. 各包 verify（全部 `--skip-nx-cache`）

| 命令 | 结果 |
| --- | --- |
| `pnpm -s nx run dsh-horon:verify` | exit=0，`ℹ tests 360 / pass 360 / fail 0` |
| `pnpm -s nx run dsh-credentials-vaultwarden:verify` | exit=0，`ℹ tests 110 / pass 110 / fail 0` |
| `pnpm -s nx run mod-context-domains:verify` | 首跑 exit=1（27 failed / 107 passed，`ENOENT packages/dsh-harness/dist/client.js`）；补 `test.dependsOn` 后 exit=0，`ℹ tests 134 / pass 134 / fail 0` |
| `pnpm -s nx run mod-archify:verify` | exit=0，`ℹ tests 8 / pass 8` + `Tests 230 passed (230)` = 238 |
| `pnpm -s nx run mod-distribution:verify` | exit=0，`ℹ tests 49 / pass 49 / fail 0` |
| `pnpm -s nx run mod-memory:verify` | exit=0，`ℹ tests 360 / pass 360 / fail 0` |
| `pnpm -s nx run dsh-harness:verify` | exit=0，`ℹ tests 30 / pass 30 / fail 0`（顺带 workspace-tools:{boundaries,dsh-compat,deps,mobile-runtime,selftest} + dsh-api:verify 全绿） |
| `pnpm -s nx run tools:test` | exit=0，`ℹ tests 22 / pass 22 / fail 0` |
| `pnpm -s nx run-many -t lint:design` | exit=0，`Successfully ran target lint:design for 8 projects`（2 旧包 + modules×4 + libs/ui + mod-shell） |

## 3. 契约守卫与清单

```console
$ pnpm -s nx run contract-guard:verify        # exit=0
contract-guard: 不可变 41 条（失败 0 条），允许变更 11 条，随 M4 搬走 8 条（后两组不参与失败判定）。
contract-guard: PASS

$ node tools/contract-guard/report.mjs
report.mjs: docs/contracts/external-identifiers.md 已同步（不可变 41 + 允许变更 11 + 随 M4 搬走 8 = 60 条）

$ node libs/dsh-api/scripts/inventory.mjs --write
dsh-api inventory: 102 uses / 43 names (…); roots=packages,modules,libs
inventory:write ok: libs/dsh-api/api-inventory.json, libs/dsh-api/dsh-api.md
$ node libs/dsh-api/scripts/inventory.mjs --check
inventory:check ok
```

**反向验证（改坏一条 `match` 再还原）**：

```console
# 把 route.archify.prefix 的 match 改成 ['"]/dsh-archify-projects-v2['"]
$ pnpm -s nx run contract-guard:verify          # exit=1
FAIL route.archify.prefix  [http-route-prefix]  /dsh-archify-projects  @ modules/archify/src/shared/protocol.ts:19
contract-guard: 不可变 41 条（失败 1 条），…
contract-guard: MISSING 1 条不可变标识：
- MISSING route.archify.prefix (/dsh-archify-projects) @ modules/archify/src/shared/protocol.ts:19: 声明行 modules/archify/src/shared/protocol.ts:19 不含 /['"]/dsh-archify-projects-v2['"]/（实际: export const ROUTE_PREFIX = '/dsh-archify-projects'）；全仓源码扫描 0 处匹配 /['"]/dsh-archify-projects-v2['"]/

# 用备份还原（byte-identical）
$ cp /tmp/old3-identifiers.json.bak tools/contract-guard/identifiers.json
$ pnpm -s nx run contract-guard:verify && node tools/contract-guard/check.mjs   # exit=0
contract-guard: 不可变 41 条（失败 0 条），… PASS
```

## 4. 其它门禁

```console
$ pnpm exec eslint modules libs packages/dsh-harness        # exit=0（无输出）
$ node tools/design/cli.mjs lint --all --fail               # {"type":"baseline","status":"ok",…} exit=0
$ node tools/design/cli.mjs baseline --check                # 基线检查：基线 0 条；当前 0 条；无变化
$ node tools/design/tokens.mjs audit                        # 对比度 66/66 项达标；Token 审计通过
$ node --test tools/design/test/*.mjs                       # 104 tests / 104 pass / 0 fail
$ pnpm -s nx run workspace-tools:dsh-compat                 # exit=0（见 agent:verify 的 gate 行）
$ pnpm -s nx run workspace-tools:deps                       # exit=0
$ pnpm -s nx run workspace-tools:mobile-runtime             # exit=0
mobile-runtime ok: engine=0.3.0-rc.1 (status=built) targets=[android-x86_64-dev:built, android-arm64:built]
publishable=3 tiers=full:1,partial:1,desktop-only:1 managed=1 compatTargets=3 errors=0 warnings=0
```

`pnpm agent:verify`（现状，**exit=1**，原因见 `BLOCKED.md` 1）：

```console
$ pnpm agent:verify --json        # exit=1，errors=3
ERR verify-target-missing | dsh-context-domains: 在验证范围内，但 Nx 找不到它的 verify target…
ERR verify-target-missing | dsh-plugin-updater: 在验证范围内，但 Nx 找不到它的 verify target…
ERR verify-target-missing | dsh-archify-projects: 在验证范围内，但 Nx 找不到它的 verify target…
gate agent:selftest ok · workspace-tools:boundaries ok · workspace-tools:dsh-compat ok ·
workspace-tools:selftest ok · workspace-tools:mobile-runtime ok · contract-guard:verify ok ·
nx-verify ok · 10 个包 · 1482 tests / 0 fail / 0 skip / 0 todo / 0 cancelled
package dsh-horon 360 · dsh-credentials-vaultwarden 110 · kernel 104 · dsh-harness 30 · ui 13 ·
mod-shell 84 · mod-context-domains 134 · mod-archify 238 · mod-distribution 49 · mod-memory 360（逐项与基线一致）
baseline tools/baseline/verify-baseline.json ok · 每个包的测试数都与基线一致（录制于 2026-12-23T17:00:24.089Z）
```

三条 `verify-target-missing` 是 `verify-baseline.json`（13 项 / 1816，主会话录的）还列着已删三包；
`record.mjs` / baseline README 已改到 10 项 / 1482，JSON 留主会话重录。

## 5. K13（整包页面测试）

```console
$ ss -ltnp | grep 13215 || echo 空闲          # 开工前 13215 空闲
$ cd packages/dsh-harness
$ K13_PORT=13215 K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-24/iso-old3 pnpm exec playwright test
  ✓  13 tests/pages/pages.spec.mjs:610:1 › 汇总：所有页面均已打开，控制台 0 error / 0 未捕获异常 / 0 失败请求（白名单除外）
  13 passed (1.7m)                              # exit=0
[k13] 清理：DSH 与假 Vaultwarden 已停止；端口 13215 空闲（ss -ltnp | grep 13215 为空）；临时目录已删除（home / home-user / stage / certs / artifacts）
$ ss -ltnp | grep 13215 || echo 空闲          # 跑完 13215 空闲；iso-old3 目录已删
```

装配口径：`dsh-harness`（驾驶舱、左侧面板、设计系统页、架构建模、技能 / 技能预设、插件更新、Memory 页）
+ `dsh-horon` + `dsh-credentials-vaultwarden`；10 页基线全过（archify / context-domains / plugin-updater 三页
现在来自 harness 的模块）。

## 6. 工作树状态

```console
$ git status --porcelain | wc -l
0
$ pnpm agent:verify --json        # 终态：exit=1，仅 3 条 verify-target-missing（见 BLOCKED.md 1）
gates: agent:selftest:ok workspace-tools:boundaries:ok workspace-tools:dsh-compat:ok
workspace-tools:selftest:ok workspace-tools:mobile-runtime:ok contract-guard:verify:ok
nx-verify:ok（10 个包 · 1482 tests / 0 fail / 0 skip）
$ ss -ltnp | grep 13215 || echo 空闲          # 13215 空闲
$ ps -eo pid,args | grep -E "iso-old3|mock-vaultwarden"   # 无残留（只剩用户自己的 DSH 13080）
```
