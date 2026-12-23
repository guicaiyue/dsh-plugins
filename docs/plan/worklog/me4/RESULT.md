# ME4 · 验收证据（实际命令与输出）

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/me4`，分支 `wp/me4`，基于 `refactor/harness` 的 `c41dd25`
（合并态 10 包 1539）。原始日志在 `docs/plan/worklog/me4/evidence/`。

## 提交

```
3ca7bfb chore(release): 删掉 dsh-horon 专属发版步骤，npm/市场残留标 TODO（ME4）
1f51bac chore(memory): 删除最后一个旧包 packages/dsh-horon；契约守卫 horon 条目 source 迁 modules/memory（ME4）
de5ce2e docs(gates): 现役引用改到模块；基线改 9 项 1179；修两处既有红（ME4）
09a9a52 docs(plan): ME4 worklog（PROGRESS / BLOCKED / RESULT + evidence）（ME4）
```

## 1. 删包与安装

```console
$ git rm -r packages/dsh-horon && rm -rf packages/dsh-horon
$ ls packages/
devtools  dsh-harness  dsh-mobile-plugin  protocol  remote-engine  test-fixtures
$ grep -n "dsh-horon" pnpm-lock.yaml           # 无输出（只删了空的 importer 两行）
$ pnpm install --frozen-lockfile --offline
Lockfile is up to date, resolution step is skipped
Done in 48ms using pnpm v12.16.1               # exit=0
```

- 删前 `git status --porcelain packages/dsh-horon` 为空：旧包目录里没有 `lib/`、`dist/`、`.build/` 之类的
  未跟踪构建残留；删后磁盘上也没有 `packages/dsh-horon` 目录。
- 先跑过一次不带 `--frozen-lockfile` 的 `pnpm install --offline`，它把 schemastery `3.20.1→3.20.0` 等
  无关解析一起改了（锁文件 55 增 113 删）——已 `git checkout -- pnpm-lock.yaml` 回退，改成像 OLD3 那样
  只删空 importer 两行，再 `--frozen-lockfile` 复核。
- 旧包 56 个已跟踪文件删除（`git show --stat 1f51bac`）；`modules/memory` 已自带 `console_api.py` / `graph.py` / `web/` / `horon-project/` /
  `tag_plugins/` / `locale/` / `horon.lock.json` / `requirements.lock.txt`，不引用旧包路径
  （`grep -rn "packages/dsh-horon" modules/memory/test` 只命中自己的 `packages/dsh-harness/dist`）。

## 2. 九项 verify（一条命令，全部 `--skip-nx-cache`）

```console
$ NODE_ENV=test pnpm -s nx run-many -t verify \
    -p kernel,dsh-harness,ui,mod-shell,mod-context-domains,mod-archify,mod-distribution,mod-memory,mod-credentials \
    --skip-nx-cache --outputStyle=static
 NX   Successfully ran target verify for 9 projects and 29 tasks they depend on
EXIT=0
```

| 项目 | 实际 | 基线 |
| --- | --- | --- |
| `kernel` | `ℹ tests 104 / pass 104 / fail 0` | 104 |
| `dsh-harness` | `ℹ tests 31 / pass 31 / fail 0` | 31 |
| `ui` | `ℹ tests 13 / pass 13 / fail 0` | 13 |
| `mod-shell` | `ℹ tests 84 / pass 84 / fail 0` | 84 |
| `mod-context-domains` | `ℹ tests 134 / pass 134 / fail 0` | 134 |
| `mod-archify` | `ℹ tests 8 / pass 8` + `Tests 230 passed (230)` = 238 | 238 |
| `mod-distribution` | `ℹ tests 49 / pass 49 / fail 0` | 49 |
| `mod-memory` | `ℹ tests 383 / pass 383 / fail 0` | 383 |
| `mod-credentials` | `ℹ tests 143 / pass 143 / fail 0` | 143 |

合计 **1179**（1539 − 360），没有一项下降。原始输出：`evidence/verify-9.out`。

## 3. 契约守卫（horon 条目迁 `modules/memory/**`）

```console
$ pnpm -s nx run contract-guard:verify --skip-nx-cache       # exit=0
contract-guard: 不可变 41 条（失败 0 条），允许变更 11 条，随 M4 搬走 8 条（后两组不参与失败判定）。
contract-guard: PASS
report.mjs: docs/contracts/external-identifiers.md 已同步（不可变 41 + 允许变更 11 + 随 M4 搬走 8 = 60 条）
```

搬了 13 条 `source`（`value` / `match` / `kind` 一字未改）：

| 标识 | 新 source |
| --- | --- |
| `route.horon.prefix` `/dsh-horon` | `modules/memory/src/host/console.ts:15`（`const ROUTE`） |
| `data.horon.dir` `~/.horon/` | `modules/memory/src/host/paths.ts:50` |
| `data.horon.project-dir` `docs/horon` | `modules/memory/src/host/project.ts:11` |
| `storage.horon.theme` `horon:theme` | `modules/memory/web/theme.js:9` |
| `cockpit.page.horon` / `-graph` / `-settings` / `-maintenance` | `modules/memory/module.json:16 / 23 / 30 / 37` |
| `skill.horon-cli` / `skill.horon-project` | `modules/memory/src/host/skills.ts:238 / 252` |
| `tool.horon` `horon` | `modules/memory/src/host/tool.ts:73` |
| mutable `package.dsh-horon` | `packages/dsh-harness/package.json:2`（同 SH5/OLD3/CR2 删包口径） |
| mutable `skill-provider.horon` | `modules/memory/src/host/skills.ts:14`（provider 名现为 `harness-memory`） |

**反向验证（改坏一条 horon `match` → 红 → 还原绿）**：

```console
# 把 route.horon.prefix 的 match 改成 ['"]/dsh-horon-v2['"]
$ pnpm -s nx run contract-guard:verify --skip-nx-cache       # exit=1
FAIL route.horon.prefix  [http-route-prefix]  /dsh-horon  @ modules/memory/src/host/console.ts:15
contract-guard: 不可变 41 条（失败 1 条），…
- MISSING route.horon.prefix (/dsh-horon) @ modules/memory/src/host/console.ts:15:
  声明行 modules/memory/src/host/console.ts:15 不含 /['"]/dsh-horon-v2['"]/（实际: const ROUTE = '/dsh-horon'）；
  全仓源码扫描 0 处匹配 /['"]/dsh-horon-v2['"]/

# 用 byte-identical 备份还原（cp /tmp/me4-identifiers.json.bak tools/contract-guard/identifiers.json）
$ pnpm -s nx run contract-guard:verify --skip-nx-cache       # exit=0
contract-guard: 不可变 41 条（失败 0 条），… PASS
report.mjs: docs/contracts/external-identifiers.md 已同步（41 + 11 + 8 = 60 条）
```

证据：`evidence/reverse-red.out`、`evidence/reverse-green.out`。

## 4. 其它门禁（全部 `--skip-nx-cache`，一次跑完记录在 `evidence/gates.out`）

| 命令 | 结果 |
| --- | --- |
| `pnpm -s nx run dsh-harness:manifest:check` | exit=0（清单与三份生成物一致） |
| `pnpm -s nx run dsh-harness:build` | exit=0，`harness build ok: lib/index.js + 7 个模块行入口；dist 入口 client.js + 块 …；页面 12 个，require.async 12 处` |
| `pnpm exec eslint --no-error-on-unmatched-pattern modules` | exit=0（无输出）；另跑 `… modules libs packages/dsh-harness tools/design tools/harness-manifest tools/generators` 也 exit=0 |
| `pnpm -s nx run tools:test` | exit=0，`ℹ tests 22 / pass 22 / fail 0`（见第 6 条：修了既有红） |
| `pnpm -s nx run workspace-tools:deps` | exit=0 |
| `node tools/design/cli.mjs lint --all --fail` | exit=0，`{"type":"baseline","status":"ok","baselineTotal":0,"currentTotal":0}` |
| `node tools/design/cli.mjs baseline --check` | exit=0，`基线 0 条；当前 0 条；无变化` |
| `node tools/design/tokens.mjs audit` | exit=0，`3 个设计，20 个角色，66 项对比 ✔ 通过` |
| `pnpm -s nx run workspace-tools:dsh-compat` | exit=0，`6 packages accept 0.3.0-rc.1/.3/.4; 732 files scanned, 0 unguarded removed-API` |
| `pnpm -s nx run workspace-tools:mobile-runtime` | exit=0，`errors=0 warnings=0 publishable=1` |
| `pnpm -s nx run contract-guard:verify` | exit=0（见第 3 条） |
| `node libs/dsh-api/scripts/inventory.mjs --check` | exit=0，`inventory:check ok`（先跑 `--write`：68 uses / 35 names） |
| `pnpm -s nx run agent:test` | exit=0，`ℹ fail 0` |
| `node tools/design/install-targets.mjs --check` | exit=0，`all 7 projects carry the lint:design target` |
| `node --test tools/design/test` | exit=0，`ℹ tests 104 / pass 104 / fail 0` |

## 5. K13（`K13_PORT=13229`、`K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-me4`）

```console
$ cd packages/dsh-harness && K13_PORT=13229 K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-me4 \
    K13_DSH_BIN=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js pnpm exec playwright test
[k13] 隔离 DSH 已启动：http://127.0.0.1:13229/?token=…
[k13] DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-me4/home（DSH 进程 /proc environ 已核对）
[k13] 已装现役装配：dsh-harness
  ✓  1 页面目录 page-catalog 与 baseline 一致（key / 顺序 / 标签 / 选择器 / 白名单）
  ✓  2 驾驶舱标签与 baseline 一致（顺序 / key / 标签）
  ✓  3–16 页面可打开（设计系统 / 架构建模 / Horon 记忆 / 图谱 / 配置 / 凭证库 / 维护 / 审核 / 解剖 / 技能 / 技能预设 / 插件更新 + 默认装配自洽 + 凭证库页）
[k13] 合计：控制台 error 0；未捕获异常 0；失败请求 0（白名单命中 8 条）
[k13] 清理：DSH 与假 Vaultwarden 已停止；端口 13229 空闲；临时目录已删除（home / home-user / stage / certs / artifacts）
  ✓ 17 汇总：所有页面均已打开，控制台 0 error / 0 未捕获异常 / 0 失败请求（白名单除外）

  17 passed (2.1m)                     # EXIT=0
```

证据：`evidence/k13.out`。只装 `dsh-harness`（12 页，六页 Horon 在内），未用 `K13_UPDATE_BASELINE=1`，
没改 `baseline.json` / `page-catalog.mjs` 的期望值（只改了两处注释/文档）。

## 6. `check-isolated.mjs`（`HARNESS_CHECK_PORT=13230`、`HARNESS_CHECK_ISO_ROOT=.../iso-me4`）

```console
$ HARNESS_CHECK_PORT=13230 HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-me4 \
  node tools/harness-manifest/check-isolated.mjs
   隔离 DSH_HOME：/home/xirizhi/work/tmp/2026-12-23/iso-me4/home
   13230 端口已释放：true
   残留进程（13230）：无
结果：50 PASS / 0 FAIL
隔离 DSH 验证通过                        # EXIT=0
```

跑了两遍（改完 `packages/dsh-harness/README.md` 与 `check-isolated.mjs` 的注释后复跑一遍），都是
**50 PASS / 0 FAIL**；期望的行 / 页面从模块清单推导（根行 + 6 模块行 = 7 个宿主行 + 根行；12 页），
删旧包后仍全过。证据：`evidence/check-isolated.out`、`evidence/check-isolated-rerun.out`。

## 7. 两处既有红（合并态 `c41dd25` 就红，ME4 验收项要求绿；都没放宽断言）

1. `tools:test` 22 条里 1 条红：`generators.test.mjs:109` 的夹具断言「`modules/memory` 页面 key 以
   `harness-` 开头」——ME2 把占位页 `harness-memory` 换成六个冻结 key 后不成立。改成走同一个 `/撞车/`
   fail 分支里仍可构造的「组件文件已存在」（`FakeTree` 里预置 `modules/memory/src/client/ZzprobePanel.tsx`，
   `pageId: zzprobe`），仍断言非法 page-id 被拒、撞车被拒，并**新增**「撞车时不改清单、不写任何文件」。
   失掉的「页面 key 撞名」覆盖见 `BLOCKED.md` 2。改后 `tools:test` 22/22。
2. `node --test tools/design/test` 104 条里 1 条红：`extract.test.mjs` 的 discover 快照还列着
   `packages/dsh-horon/*` 与已不存在的 `MemoryPage.tsx`，缺 credentials 与 memory 六页。任务书把
   `tools/design/test/extract.test.mjs` 列进 ME4 清理面，按 `discoverProjects` 实际输出重写整张快照
   （127 个文件），断言仍是精确 `assert.deepEqual`。改后 104/104。

## 8. `pnpm agent:verify`（如实报红，原因见 BLOCKED 1）

```console
$ pnpm agent:verify --json        # exit=1
摘要: 6/7 道门禁通过；10 个包 1179 个测试（fail=0, skipped=0）；未通过：nx-verify
gate agent:selftest ok · workspace-tools:boundaries ok · workspace-tools:dsh-compat ok ·
workspace-tools:selftest ok · workspace-tools:mobile-runtime ok · contract-guard:verify ok
pkg [ok] dsh-harness 31 · kernel 104 · mod-archify 238 · mod-context-domains 134 · mod-credentials 143 ·
  mod-distribution 49 · mod-memory 383 · mod-shell 84 · ui 13（逐个与基线一致）
pkg [fail] dsh-horon — 没有 verify target
错误: [verify-target-missing] (nx-verify) dsh-horon: 在验证范围内，但 Nx 找不到它的 verify target
```

`tools/baseline/record.mjs`（`PACKAGES` 9 项、`EXPECTED` 合计 **1179**）与 `tools/baseline/README.md`
已改；`verify-baseline.json` 未动（任务书要求主会话重录）。证据：`evidence/agent-verify.json`。

## 9. 现役引用清理范围（残余只剩历史/出处/冻结值）

- `.github/workflows/release.yml`：删「Read pinned Horon source (dsh-horon)」（checkout `.horon-src`）与
  「Generate package inputs (dsh-horon skills + source)」；头注释/`workflow_dispatch` 例子改 `dsh-harness`；
  市场条目说法删掉，npm 发布保留为可选并标 `TODO(ME4)`；`dsh-harness` 发版路径（verify → pack → 版本化
  Release → `<dir>-latest` 别名 → 自检 200）未改；YAML 可解析、16 个 step。本地未执行 workflow。
- 根 `README.md` / `AGENTS.md` / `package.json`：删旧包条目与安装命令，记忆模块写成宿主 + 六页；
  发版章节改「只走 GitHub Release、市场条目停更」，并新增「记忆模块（原 dsh-horon）的发布 TODO」。
- `tools/design/{install-targets.mjs,lib/{baseline,contracts,discover}.mjs,test/extract.test.mjs,visual/{targets.json,README.md}}`。
- `tools/eslint.boundaries.config.mjs`（旧插件包清单去掉 `dsh-horon`）、`tools/agent/README.md`（例子 +
  现状注记）、`tools/generators/drill.mjs`（注释）、`tools/harness-manifest/{README.md,check-isolated.mjs}`。
- `docs/dsh-0.3-compat.md`（horon 行改成 `~~dsh-horon~~ 已并入 dsh-harness` 同款）、
  `packages/dsh-harness/{README.md,tests/pages/README.md,tests/pages/page-catalog.mjs}`（页数 12 / 六页 /
  四条白名单；未动期望值）。
- 生成物重生成：`docs/contracts/external-identifiers.md`（report.mjs）、`libs/dsh-api/{api-inventory.json,dsh-api.md}`
  （inventory --write；旧包的 100+ 处使用消失）。
- 残留的 `dsh-horon` 字面量只剩：冻结标识值（`/dsh-horon` 路由、`dsh-horon` 页面 key、`docs/horon`、
  `horon-cli` 等）、`docs/plan/**` 与 `docs/mobile/architecture-review.md` 等历史文档、`modules/memory/**` 的
  「搬自旧包」出处注释、以及 `tools/agent/test/summary.test.mjs` / `tools/mobile/test/check-mobile-runtime.test.mjs`
  / `libs/kernel/test/*.test.ts` / `modules/context-domains/test/*` 里当夹具用的旧包名。

## 10. 工作树与清理

```console
$ git status --porcelain | wc -l
0
$ ss -ltnp | grep -E "1322[89]|13230" || echo 空闲          # 13228 / 13229 / 13230 全空闲
$ ls /home/xirizhi/work/tmp/2026-12-23/ | grep iso-me4      # 无（跑完已删）
$ ps -eo pid,args | grep -E "iso-me4|playwright|check-isolated" | grep -v grep
 2829495 node tools/harness-manifest/check-isolated.mjs    # 不是本包的：cwd=…/chk-cr2/merged、port 13231、HOME=…/chk-cr2/…
```

本包起的 DSH / Playwright / 假 Vaultwarden 进程都随脚本收尾杀干净（K13 自己核对 13229 空闲并删临时目录；
check-isolated 输出「13230 端口已释放：true / 残留进程（13230）：无」），隔离目录 `iso-me4` 已删。
唯一还活着的那条 `check-isolated` 是别的检查会话（`chk-cr2/merged`，端口 13231）的，没动它。
