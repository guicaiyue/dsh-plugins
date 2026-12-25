# MB3 · RESULT（本仓库移除移动端，只发 `dsh-harness` 单包）

分支 `wp/mb3`，基于 `1631463`。主提交 `1cbb36c`（本文件与 `BLOCKED/PROGRESS` 在同分支后续提交）。
移动端代码已在旧仓 `~/Projects/dsh-mobile-plugin` 的 `m4/mobile-back`（MB1/MB2）；**本包只做 monorepo 侧移除**，
未碰旧仓、主工作区、真实 `~/.dsh`/`~/.horon`。未 push、未打标签、未发布。

## 一、删了什么（git rm 1531 文件 + 10 个目录/脚本）

| 路径 | 文件数 | 说明 |
| --- | ---: | --- |
| `packages/dsh-mobile-plugin` | 823 | 移动端宿主插件（含 `extension-registry/`、`config/agent-presets/standard/`、`scripts/`） |
| `apps/mobile` | 468 | RN 客户端 |
| `apps/panel` | 82 | Vite 面板 |
| `tailcat-host` | 55 | Go 模块（Tailscale 助手） |
| `packages/protocol` | 44 | 移动端共享包 |
| `packages/remote-engine` | 26 | 移动端共享包 |
| `packages/test-fixtures` | 24 | 移动端共享包 |
| `packages/devtools` | 6 | 移动端共享包 |
| `tools/mobile` | 2 | `check-mobile-runtime.mjs` + 测试 |
| `tools/build-tailcat-helper.mjs` | 1 | tailcat 助手编译脚本 |
| `.github/workflows/release-app.yml` | 1 | 移动 App 发布（整个文件） |
| `.github/workflows/extension-registry-label.yml` | 1 | 只调用 mobile-plugin 脚本（整个文件） |
| `.github/workflows/extension-registry-scan.yml` | 1 | 只调用 mobile-plugin 脚本（整个文件） |
| `.github/workflows/model-meta-sync.yml` | 1 | 只调用 mobile-plugin 脚本（整个文件） |
| `docs/mobile/**` | 2 | `architecture-review.md`、`local-dsh-plan.md`（只被 `apps/mobile/README.md` 引用；随移动端移出，需要时从本仓历史 `a2a7f58` 取） |
| `docs/horon/mobile/**` | 3 | APK/runtime 知识页（只描述移动端） |
| `tools/selftest/fixtures/depcruise/circular/lib/shell/{device-ota,manager}.js` | 2 | 换成中性 `alpha.js`/`beta.js`（循环样例仍须报 `no-circular`） |

## 二、改了什么（移动端专属引用全清）

- **工作区 / RN 设置**：`pnpm-workspace.yaml` 删 `apps/*`；`autoInstallPeers` 回 `false`；
  `nodeLinker: hoisted` **保留但改了理由**（见下「决策与踩坑」）；根 `package.json` 删
  `build:tailcat-helper`、删 `eslint-plugin-react-hooks`（只被 mobile app 的 lint 注释用）、description 去掉 mobile。
  `pnpm-lock.yaml` 重新生成（-9024 / +339 行）。
- **Nx / 边界 / 自检**：`nx.json` 删 `workspace-tools:mobile-runtime` 依赖与 `apps/*/project.json` 输入；
  `tools/project.json` 删 `mobile-runtime` target、`apps` 扫描/输入、`packages/dsh-mobile-plugin/lib/shell` 输入；
  `packages/dsh-harness/project.json` 删 `workspace-tools:mobile-runtime` dependsOn；
  `tools/depcruise.config.mjs` 删 mobile-plugin 循环豁免与 `apps/mobile` 排除（**循环现在一律报错**）；
  `tools/eslint.boundaries.config.mjs` 删旧插件包名清单、devtools 兼容 allow、`react-hooks` 插件注册与 `apps/mobile` ignores；
  `tools/selftest/run.mjs` 删 `packages/dsh-mobile-plugin/lib/shell` 存量豁免断言与豁免目录调用；
  `tools/contract-guard/{identifiers.json,README.md,report.mjs}`（见下）。
- **CI / 发版**：`verify.yml` 删「移动侧」四步（Extension market manifest guard、setup-go、Go vet/test、Panel artifact matches sources），
  更新 `Isolate DSH_HOME` 与门禁口径注释；`release.yml` 注释去掉 `mobile-app-v*` 与 `release-app.yml`；
  `tools/release/check-tag.mjs` 注释同步。`release.yml` 其余无 mobile 引用。
- **`tools/agent`**：删 `workspace-tools:mobile-runtime` 门禁（12→**11 道**）；`files.mjs` 去 `apps` 扫描根、
  mobile `SKIP_PREFIXES` 与 `android/ios`；`docs.mjs` 去 `android/ios`；README 重写门禁表/口径/`--all-projects` 节并更新基线现状；
  `verify.test.mjs` 门禁集合/断言提示同步（33 条不变）；`summary.test.mjs` 的 jest 夹具 `dsh-mobile-app` → `legacy-jest-app`
  （只证明 jest 汇总格式可解析，仓库已无 jest 项目）；`imports.test.mjs` 的仓库冒烟「workspace 包名 > 5」→ `>= 5`
  （M4 后只剩 5 个 workspace 包；文件数 623、import 边 1363 的断言不变，见下「期望数调整」）。
- **契约守卫**：`identifiers.json` 的 `m4Relocate` 8 条 `mobile.*` **清空**（`/api/mobile/v1`、`/api/relay`、`relay.json`、
  `remote-computers.json`、`dsh-mobile-plugin.feedback.deviceId`、`dsh-mobile-kb`、`skill-authoring`、preset `standard`）；
  **41 条不可变契约一条未动、值未改**；`mutable` 11 条未动；README 计数与说明更新；`report.mjs` 措辞更新；
  `docs/contracts/external-identifiers.md` 由 `report.mjs` 重生成（60→52 条）。
- **`libs/dsh-api`**：`scripts/inventory.mjs` 与 `project.json` 去掉 `packages/dsh-mobile-plugin` 排除；
  重录后 **71 uses / 37 names 不变**（移动端原本就不在扫描内），`dsh-api.md` 重生成；README 两处 mobile 说明改为历史。
- **`modules`**：`credentials` 的两处 hoist 版本注释改为「M4 前曾被 mobile 旧线占着」；`distribution` 三个测试的
  mobile 兄弟包名夹具换成/删成其它旧包名（`dsh-horon` 等），断言语义不变（仍断言受管清单只有 `dsh-harness`、
  产物不带兄弟包名、旧 managed 条目被忽略并 warn）。
- **文档**：`README.md`（intro 改为单包说明并指向旧仓、删手机插件表/安装片段/mobile flake 节、门禁口径去掉
  devtools/mobile 两段）、`AGENTS.md`（删 `apps/ 与 tailcat-host/`、`移动 runtime` 两节，换成「移动端（M4 已移出）」指向旧仓；
  规则 3 去掉 `mobile-app-v*`）、`skills/harness/SKILL.md`（12→11 道门禁、pages 第 6→5 道）、
  `docs/horon/{index,plugins/index,plugins/plugin-map,workspace/monorepo,workspace/release}.md`、
  `docs/dsh-0.3-compat.md`（Node 区间那句改为移动端已移出）、`packages/dsh-harness/README.md`（删 devtools 目录名口径）。
- **端口白名单**：`tools/release/check-runtime.mjs` 的 `ALLOWED_PORTS` 加 **13374、13375**（注释与报错文案同步）。
- **未动**：`docs/plan/**`（历史检查/工作日志/任务书；`merge-mobile-plugin*.md` 按要求保留）、契约不可变 41 条、
  `tools/baseline/**` 与基线 9 包测试、`modules/memory/horon-src` 生成物、9 包既有 1367 条测试（逐包数一致，见下）。

## 三、决策与踩坑（如实记录）

1. **`nodeLinker: hoisted` 不能删**（首轮尝试删除后 `pnpm run verify` **exit 1**）：`modules/*` 没有自己的
   `package.json`，`@dsh-harness/kernel` 等靠根 `node_modules` 扁平树解析；切回默认隔离布局后 typecheck 报
   `error TS2688: Cannot find type definition file for 'node'`、`Cannot find module '@dsh-harness/kernel/host'`
   （红→绿证据：`evidence/isolated-linker-red.md`，修复后 `evidence/verify.log`）。
   最终：`apps/*` 与 RN 专属理由删掉，`hoisted` 保留并改写注释说明结构性原因；`autoInstallPeers: false`
   恢复并验证通过。**结论：RN 设置里真正能删的是 `apps/*`、`eslint-plugin-react-hooks`、`autoInstallPeers` 的 mobile 动机与相关 workflow；`hoisted` 属结构依赖。**
2. **horon 组装**：`release:pack` 需要 `modules/memory/horon-src`（gitignore 生成物）。本机
   `~/work/upstream/horon` HEAD 是 `b098914` ≠ 锁定 `99ae275`；为不改上游工作树，临时
   `git worktree add /home/xirizhi/work/tmp/2026-12-25/iso-mb3/horon-locked 99ae275` →
   `node tools/harness-manifest/assemble-horon.mjs --repo <该目录>` → `worktree remove`；
   上游 `git worktree list` 已恢复只剩 `master`。
3. **期望数调整（不放宽断言）**：`tools/agent/test/imports.test.mjs` 的冒烟阈值 `packagesByName.size > 5`
   是「应能读到 workspace 包名」；M4 后实际 5 个（`dsh-harness` / `@dsh-harness/mod-archify` / `dsh-api` / `kernel` / `ui`），
   改为 `>= 5` 并注明实际数；文件数（623）与边数（1363）断言仍为 `> 500` 未动。agent 自测仍 33/33。
   其余 9 包 1367 条测试**零删改**（逐包与 `tools/baseline/verify-baseline.json` 完全一致）。
4. **`--all-projects` 已被验证转绿**：`pnpm agent:verify --all-projects` → exit 0，11/11、**11 个包 1395 测试**
   （9 基线 1367 + `dsh-api` 5 + `tools` 23）；此前恒红的 remote-engine/devtools/mobile 已不在。README 已如实改写。
5. **迁移演练不依赖移动端**：`MIGRATION_OLD_REF=63ba330` 只 `git archive` 旧八包；删 mobile 后 **46 PASS / 0 FAIL**，无需 BLOCKED。

## 四、验收（全部实跑，证据在 `docs/plan/worklog/mb3/evidence/`）

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 安装/锁 | `pnpm install --frozen-lockfile --offline` | exit 0（Lockfile is up to date） |
| 全仓 verify | `pnpm run verify`（`CI=true NODE_ENV=test`，DSH_HOME 钉 `iso-mb3/dsh-home`） | **exit 0**；12 projects / 30 tasks（+ tracer）；`verify.log` |
| 全仓测试总数 | `pnpm -s nx run-many -t verify --outputStyle=static --skip-nx-cache` | **12 个 verify 项目、1395 tests**（9 基线 1367 + dsh-api 5 + tools 23）；逐包：memory 445、archify 18+230=248、harness 51、shell 95、context-domains 164、distribution 59、credentials 171、kernel 121、ui 13、dsh-api 5、tools 23；`verify-static.log` |
| agent 门禁 | `pnpm agent:verify` | **exit 0，11/11 道门禁**；9 包 **1367** tests（fail=0/skip=0，逐包=基线）；`agent-verify.log` |
| agent 全项目 | `pnpm agent:verify --all-projects` | exit 0；11/11；11 包 1395（5 个基线外只报计数）；`agent-verify-all-projects.log` |
| 打包 | `pnpm run release:pack`（先按锁定 commit 组装 horon） | **255 个文件 / 187 模块资产**；`dsh-harness-0.1.0.tgz` + `dsh-harness.tgz` + sha256；`release-pack.log` |
| 布局探针 | `pnpm run release:probe` | **32 PASS / 0 FAIL**；`release-probe.log` |
| 发布态运行时 | `RUNTIME_DRILL_ISO_ROOT=…/iso-mb3/runtime RUNTIME_DRILL_K13_ISO_ROOT=…/iso-mb3/k13 node tools/release/check-runtime.mjs --port 13374 --k13-port 13375` | **80 PASS / 0 FAIL**；K13 **17 passed**；`check-runtime.log` |
| 隔离装配 | `HARNESS_CHECK_PORT=13376 HARNESS_CHECK_ISO_ROOT=…/iso-mb3/isolated node tools/harness-manifest/check-isolated.mjs` | **82 PASS / 0 FAIL**；12 页逐个打开；`check-isolated.log` |
| tarball 实装 | `HARNESS_CHECK_PORT=13377 HARNESS_CHECK_ISO_ROOT=…/iso-mb3/tarball node tools/release/check-tarball-install.mjs --skip-pack` | **90 PASS / 0 FAIL**；`check-tarball-install.log` |
| 迁移演练 | `MIGRATION_DRILL_ISO_ROOT=…/iso-mb3/migration MIGRATION_DRILL_PORT=13378 MIGRATION_OLD_REF=63ba330 node tools/release/check-migration.mjs` | **46 PASS / 0 FAIL**（旧八包 → dsh-harness，数据都在）；`check-migration.log` |
| 契约守卫 | `pnpm -s nx run contract-guard:verify`（`check.mjs` + `report.mjs --check`） | 不可变 **41/41 OK**、允许变更 11、`m4Relocate` **0**、合计 52；`report --check` 已同步 |
| dsh-api | `node libs/dsh-api/scripts/inventory.mjs --check` | **71 uses / 37 names**（与 M3 基线一致） |
| 体积 | `du -sh node_modules` | 前 **790M** → 后 **414M**（安装后即时 412M；前/后证据 `before-node_modules.txt`/`after-node_modules.txt`） |
| 项目数 | `nx show projects` / `--with-target verify` | 前 **21 / 18** → 后 **14 / 12**（删 7 个项目；verify target 删 6 个） |
| 收尾 | `ss -ltn` / `pgrep` | 13374–13378 端口全空、无残留 DSH 进程；隔离目录 `.../iso-mb3/{isolated,k13,dsh-home}`（isolated 留作证据，其余为空） |

### 逐条验收对照（任务书 §5）
- 移动端 3893 项（`dsh-mobile-plugin:verify` 3893/3888/0/5）随包移出；**9 包 1367 一条未少/未改**（逐包与基线一致）。
- `agent:verify`：原 12 道 → **11 道**（移除 `workspace-tools:mobile-runtime`），其余 11 道顺序/内容不变，未放宽。
- 契约：任务书提到的「8 条移出后应为 33 不可变」与清单实情不符——**8 条在 `m4Relocate`（仅记录）组，41 条不可变全部是非移动端标识**，故为 **41 不可变 + 0 m4Relocate**（不是 33）。按 `contract-guard` README 规则（不要为了过检删 immutable）处理。
- K13：发布态 17 passed（含在 check-runtime）。
- `docs/mobile/**`：判为「只被移动端引用」，随移动端移出（旧仓可从本仓 `a2a7f58` 取）。

## 五、未验 / 已知
- 未在 GitHub Actions 真跑（`verify.yml` 改动只做 YAML/本地等价实跑）；未跑 `release:drill`、`pnpm run verify:all`（pack-check 全量）——不在 MB3 验收项。
- `docs/plan/**` 历史检查/工作日志里仍保留 mobile 字样（历史证据，不改写）；`docs/plan/merge-mobile-plugin*.md` 按要求保留。
- `tools/contract-guard` 的 `mutable` 组里有既有过期来源（`package.dsh-*`、`skill-provider.*` 等），`check.mjs` 只报告不判定，属既存状态，未在本包扩围修。
- 旧仓 `~/Projects/dsh-mobile-plugin` 的搬回结果由 MB1/MB2 负责，本包未验证；本包未触碰它。
