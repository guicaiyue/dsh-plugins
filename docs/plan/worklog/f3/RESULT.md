# F3 · 工作流杠杆（pstack build-the-lever + prove-it-works）

工作树：`/home/xirizhi/work/worktrees/dsh-plugins/f3`（分支 `wp/f3`，起点 `548d6f1`）
隔离样例：`/home/xirizhi/work/tmp/2026-12-23/iso-f3/dsh-plugins`（`git clone` 自本工作树，目录名以 `dsh-plugins` 结尾）
未碰真实 `~/.dsh` / `~/.horon` / 主工作区；未 push、未打标签；未重录 `tools/baseline/verify-baseline.json` 与 K13 `baseline.json`；未放宽任何断言；未改 `tools/baseline/**` 与 pages-contract 语义。

## 提交（`wp/f3`）

| 提交 | 内容 |
| --- | --- |
| `43dae58` | inventory `--check` 区分行号漂移与语义变化（`--strict-lines` 锁行号）；新增 `--root` 与 5 条测试；`dsh-api:verify` 接入 test |
| `9ed3f4c` | 新增静态 `pages:check`（`tools/harness-manifest/pages-check.mjs` + 7 条测试）；`tools:pages` target；`agent:verify` 7→11 道门禁（+pages + design 三件） |
| `f6be74a` | 生成器收尾现算基线 + 调 `pages:check` 点名待改文件；K13/check-isolated 的 `assemble-horon` 前置与白名单口径；`tools/generators/README` 去过期数字 |
| `30a159e` | `kernel:verify` 只留本包 tsc+测试；全仓 tracer 扫描移到 `workspace-tools:tracer`；根 `verify`/`agent:verify`（12 道门禁）都调它 |
| `2f892ed` | 修 `pages-check` 顶层 await（Nx 用 `require()` 加载生成器 ESM 图，TLA 会让 `add-page` 失败） |
| `14de134` | `pages-check` 待改文件只列本次差异涉及的模块（issue 带来源），固定清单不变 |
| `eff30e5` | 去掉 `tools/agent/README` 里过期的自测条数 |
| `aa9d737` | F3 工作日志（RESULT/BLOCKED/PROGRESS） |

## 1. inventory 行号 / 语义分离（F0 4.4 设计 A）

`libs/dsh-api/scripts/inventory.mjs`：

- `--check` 先比**语义投影**（JSON 去 `entries[].line`；md 把 `file:line` 的 `:line` 去掉）：
  - 仅行号漂移 → 打印一行并 **exit 0**：`inventory:check: line-drift: 2 处（api-inventory.json 1 处、dsh-api.md 1 处），--write 可刷新（--strict-lines 可把行号漂移判红）`
  - 语义变化（新增 / 删除 / 改名 / 换文件 / 计数 / 元数据）→ **exit 1** 并逐条点名：
    `新增: service "f3-probe"（packages/dsh-harness/src/kernel.ts:234）`、`改名: service "alpha" → "gamma"（file:line → file:line）`、`换文件: …`、`删除: …`、`计数: uses 71 → 72、names 37 → 38`
  - md 被手改（去掉行号后仍不同）→ exit 1 指出第几行。
- `--strict-lines`：行号漂移也 exit 1（发布 / 锁行号）。
- `--write` 仍刷新行号且幂等；`--json` 不变。
- 新增 `--root <dir>`（自测用临时根；`--write` 也写该根）。

实测（工作树，基线 71 uses / 37 names）：

```
# 在 packages/dsh-harness/src/kernel.ts 第 130 行前插一行注释
$ node libs/dsh-api/scripts/inventory.mjs --check
inventory:check: line-drift: 2 处（api-inventory.json 1 处、dsh-api.md 1 处），--write 可刷新（--strict-lines 可把行号漂移判红）
dsh-api inventory: 71 uses / 37 names ...
inventory:check ok
exit=0
$ node libs/dsh-api/scripts/inventory.mjs --check --strict-lines
inventory:check: line-drift: 2 处（...），--write 可刷新（...）
inventory:check FAILED（--strict-lines：行号漂移也算红）
exit=1

# 末尾追加一个 ctx.get?.('f3-probe')
$ node libs/dsh-api/scripts/inventory.mjs --check
inventory:check: libs/dsh-api/api-inventory.json: 语义变化（不是行号漂移）
    新增: service "f3-probe"（packages/dsh-harness/src/kernel.ts:234）
    计数: uses 71 → 72、names 37 → 38、service uses 31 → 32
    接口真的增删改了，就重跑 `node libs/dsh-api/scripts/inventory.mjs --write` 并提交清单。
inventory:check FAILED
exit=1
```

测试：`libs/dsh-api/test/inventory.test.mjs` 5 条（write 幂等、行号漂移绿+提示、`--strict-lines` 红、新增红、改名/换文件/删除红、md 手改红），全部通过；`dsh-api:verify` 已接入（`inventory:check` + test + tsc）。

## 2. 静态 `pages:check`（F0 8.4 设计 A）

新增 `tools/harness-manifest/pages-check.mjs`（纯 Node，0.05s CLI / 0.3s Nx，不启动 DSH）：

- 真源 `modules/*/module.json` 的 `pages[]`，按 `order` 升序、同 order 按 key（与 `modules/shell` 的 `comparePages` 同口径）；
- 对比 `packages/dsh-harness/tests/pages/page-catalog.mjs` 与 `baseline.json` 的 key / label / order（**不看 `source` 行号**）；
- 逐条点名缺页 / 多页 / 顺序（期望第 N 位 vs 实际第 M 位）/ 标签 / order；
- 红灯打印「要改的文件 + 命令」：本次差异涉及的模块 `module.json` 与 `test/*.test.mjs`、`modules/memory/test/pages-contract.test.mjs`、`page-catalog.mjs`、`baseline.json`、`libs/kernel/src/locale.ts`、`tools/contract-guard/identifiers.json`、`check-isolated.mjs`；命令含 `assemble-horon`、`K13_UPDATE_BASELINE=1` 录基线、重跑本检查。**不自动写 baseline**。
- Nx target：`workspace-tools:pages`（`tools/project.json`）；`dsh-harness:verify` 依赖它；`agent:verify` 第 6 道门禁。
- 测试：`tools/harness-manifest/test/pages-check.test.mjs` 7 条（缺页 / 多页 / 顺序 / 标签 / 行号过期不报 / 正常绿 / CLI 红绿），`dsh-harness:test` 会跑。

`agent:verify` 接入（`tools/agent/lib/verify.mjs`）：

- 7 → 11 道：`workspace-tools:pages` + `design:lint`（`nx run-many -t lint:design`）+ `design:baseline`（`baseline --check`）+ `design:tokens`（`tokens audit`）；
- 后续第 4 项再加 `workspace-tools:tracer` → 最终 **12 道**；
- `agent:selftest` 增补门禁计划断言（`tools/agent/test/verify.test.mjs`，32 条通过）；README 门禁表与「口径」更新（明确**不跑** mobile / devtools；全仓提交前以 `pnpm run verify` 为准）。

实测（工作树）：

```
$ node tools/harness-manifest/pages-check.mjs
pages:check ok: 12 页与 page-catalog.mjs / baseline.json 一致（key / label / order；不看 source 行号）
exit=0
$ pnpm agent:verify
agent:verify → OK
摘要: 12/12 道门禁通过；9 个包 1344 个测试（fail=0, skipped=0）
  gate agent:selftest  — exit=0 · tests=32 fail=0 skipped=0 · 0.2s
  gate workspace-tools:boundaries — exit=0 · 15.3s
  gate workspace-tools:dsh-compat — exit=0 · 0.3s
  gate workspace-tools:selftest — exit=0 · 3.3s
  gate workspace-tools:mobile-runtime — exit=0 · 0.3s
  gate workspace-tools:pages — exit=0 · 0.3s
  gate workspace-tools:tracer — exit=0 · 0.3s
  gate contract-guard:verify — exit=0 · 0.9s
  gate design:lint — exit=0 · 0.3s
  gate design:baseline — exit=0 · 0.3s
  gate design:tokens — exit=0 · 0.2s
  gate nx-verify — exit=0 · 9 个包 · 1344 tests / 0 fail / 0 skip / 0 todo / 0 cancelled · 7.7s
```

注：基线文件仍是 1316（本轮按规矩不重录）；实际 1344 = 基线 1316 + lead HEAD 上 F1b/F2 带来的增量 + 本包 pages-check 7 条 + dsh-harness 原有 1 条。数字只许长不许退，`agent:verify` 如实报「基线可更新」。

## 3. 生成器与文档口径（F0 8.7）

- 新增 `tools/generators/lib/next-steps.mjs`：
  - `baselineSummary` / `baselineNote`：从 `tools/baseline/verify-baseline.json` 现算包数 / 测试数 / 录制时间（当前 9 个包 / 1316 个测试），不再写死 10 包 / 902 / 等 M2；
  - `runPagesCheck` + `renderNextSteps`：`add-page` / `add-module` 的 callback 落盘后自动跑 `pages:check`，打印「接着跑」命令 + 待改文件 + 命令 + 基线口径（「生成器不代写基线」）。
- 测试：`tools/generators/test/generators.test.mjs` 增 1 条（`node --test tools/generators/test` → 23 条通过）。
- `tools/generators/README.md`：去过期数字；「落盘之后做什么」三件事（+pages:check）；「生成器不代写的东西」改指 `verify-baseline.json` 与 K13 录基线前置；演练说明 `agent:verify` 加页后会因 pages 门禁/顺序 pin 红是设计意图（`--skip-verify` 只验生成物）。
- K13 / check-isolated：
  - `packages/dsh-harness/tests/pages/README.md`：「怎么跑」补 `node tools/harness-manifest/assemble-horon.mjs --repo <Horon clone>`；白名单改为**空**（H1 起随包）；已知限制第 5 条更新；
  - `tools/harness-manifest/README.md`：`pages-check` 行、check-isolated 白名单为空、干净 checkout 前置 `assemble-horon`；
  - `packages/dsh-harness/tests/pages/start-dsh.mjs` 与 `tools/harness-manifest/check-isolated.mjs`：起 DSH 前预检 `modules/memory/horon-src/frontend/cli.py`，缺失时直接给出 `assemble-horon` 命令（K13 还给出 `K13_PACKAGE_SOURCE` 备选）。
- `skills/harness/SKILL.md`：门禁数、`pages:check`、加页待改文件、`assemble-horon`、基线改指文件/命令。

## 4. `kernel:verify` 输入瘦身（F0 8.6）

- `libs/kernel/project.json`：`verify` 只跑 `tsc -p libs/kernel/tsconfig.json && node --test libs/kernel/test/*.test.ts`；inputs 从全仓 TS 缩到 `default` + `tsconfig.harness.json` + `tsconfig.base.json`；删 `kernel:guard`。
- `tools/project.json` 新增 `tracer` target（`node libs/kernel/scripts/check-no-global-tracer.mjs`，全仓 inputs，cache）。
- 根 `verify` / `verify:all` / `verify:affected` 追加 `pnpm -s nx run workspace-tools:tracer`；`dsh-harness:verify` 依赖 `workspace-tools:tracer`；`agent:verify` 第 7 道门禁显式跑它。
- 全仓扫描**没删**：`agent:verify` 与 `workspace-tools:tracer` 都跑；反向验证（样例里在 `modules/archify/src/shared/model-key.ts` 加 `trace.setGlobalTracerProvider`）：
  `check-no-global-tracer: 失败——发现 1 处「注册全局」的调用 / modules/archify/src/shared/model-key.ts:17:33 trace.setGlobalTracerProvider` → exit 1；还原后 `OK（扫了 1840 个源文件，解析 242 个；0 处）` → exit 0。

实测：

```
$ pnpm -s nx run kernel:verify --skip-nx-cache   # 冷
Run duration: 17.4s  exit=0（F0 基线 19.8s；tsc+测试仍全跑）
$ pnpm -s nx run workspace-tools:tracer
check-no-global-tracer: OK（扫了 1838 个源文件，解析 242 个；0 处「注册全局」的调用）
Run duration: 0.6s  exit=0

# 改 modules/archify 的一个 TS（唯一注释）后：
$ pnpm -s nx run kernel:verify --outputStyle=static
> nx run kernel:verify  [existing outputs match the cache, left as is]   ← 本包任务命中缓存
> nx run workspace-tools:boundaries / deps ...                          ← targetDefaults 的工作区门禁仍按各自 inputs 重跑
Cache: 3/6 hit (50%)；kernel:verify 任务本身未重跑
```

结论：`kernel:verify` 的**任务输入**已回到本包+tsconfig，改模块 TS 不再重跑 kernel 的 tsc/测试；但 `nx run kernel:verify` 仍会带上 `targetDefaults.verify.dependsOn` 的 5 个 workspace 门禁（boundaries/deps 扫 modules/libs，这是全仓所有 `verify` target 的既有约定，不在本包 inputs 范围）。没有回退，也没有改 targetDefaults（避免影响全部 verify 目标）。

## 5. 验证与前后对照

### 5.1 命令实测（最终 HEAD）

| 命令 | 结果 |
| --- | --- |
| `pnpm agent:verify` | **12/12 道门禁通过；9 个包 1344 测试（fail=0, skipped=0）**；冷 29.7s / 首轮（新门禁未缓存）49.4s / 全缓存 4.4s |
| `pnpm -s nx run kernel:verify --skip-nx-cache` | exit 0，17.4s（tsc + 121 条测试；tracer 已移出） |
| `pnpm -s nx run workspace-tools:tracer` | exit 0，0.6s，全仓 1838 文件 |
| `pnpm -s nx run tools:test` | exit 0（`node --test tools/generators/test` 23 条） |
| `pnpm -s nx run agent:test` | exit 0（32 条） |
| `node --test tools/harness-manifest/test` | 21 条通过（含 pages-check 7 条） |
| `pnpm -s nx run dsh-harness:verify` | exit 0（13 tasks，12/13 缓存命中） |
| `node tools/harness-manifest/generate.mjs --check` | `harness-manifest:check ok` |
| `node libs/dsh-api/scripts/inventory.mjs --check` | `inventory:check ok`（71 uses / 37 names） |
| `pnpm -s nx run dsh-api:verify` | exit 0（inventory:check + 5 条测试 + tsc） |
| `pnpm exec eslint tools/agent tools/harness-manifest tools/generators libs/dsh-api/scripts` | exit 0 |
| `pnpm -s nx run workspace-tools:deps` | exit 0（缓存命中） |
| 设计三件 | `baseline --check`：基线 0 条、无变化；`tokens audit`：对比度 66/66、通过；`nx run-many -t lint:design`：7 项目成功 |
| `pnpm run verify`（全仓） | **exit 1，唯一失败 `dsh-mobile-plugin:verify`（1m23s）**：`test/feedback-watch.test.cjs`、`mirror-push-recovery.test.cjs`、`mirror-tick-budget.test.cjs` 计时 flake（F0 已记为已知，与合包无关）；其余 44 任务成功，34/54 缓存命中。全仓 `verify` 的 tracer 由 `dsh-harness:verify` 依赖与脚本末尾 `&&` 覆盖（本次因 mobile 失败未走到末尾 `&&`，但 `dsh-harness:verify` 已跑过 tracer）。 |

### 5.2 隔离样例（`/home/xirizhi/work/tmp/2026-12-23/iso-f3/dsh-plugins`）

加页：

```
$ pnpm -s nx g tools:add-page context-domains settings   # 2.7s（含回调重生成 + pages:check）
[生成器] 页面 harness-settings 就绪。接着跑：
  pnpm -s nx run dsh-harness:manifest:check
  pnpm -s nx run mod-context-domains:verify
  pnpm -s nx run dsh-harness:build
  pnpm -s nx run dsh-harness:test
  pnpm -s nx run dsh-api:verify
  pnpm -s nx run workspace-tools:pages
  pnpm agent:verify

[生成器] pages:check 未通过 —— 还要手改/确认这些文件（由 pages-check 现算）：
pages:check FAILED: 2 处不一致
  - page-catalog.mjs 缺页: harness-settings（Settings，order 41；来源 modules/context-domains/module.json）→ 补进 packages/dsh-harness/tests/pages/page-catalog.mjs
  - baseline.json 缺页: harness-settings（Settings，order 41；来源 modules/context-domains/module.json）→ 补进 packages/dsh-harness/tests/pages/baseline.json
要改的文件：
  - modules/context-domains/module.json（页面清单真源）
  - modules/context-domains/test/*.test.mjs（模块内页面 pin 测试）
  - modules/memory/test/pages-contract.test.mjs（跨模块页面顺序 pin）
  - packages/dsh-harness/tests/pages/page-catalog.mjs
  - packages/dsh-harness/tests/pages/baseline.json
  - libs/kernel/src/locale.ts（可选）
  - tools/contract-guard/identifiers.json（可选）
  - tools/harness-manifest/check-isolated.mjs
命令：
  node tools/harness-manifest/assemble-horon.mjs --repo <Horon clone>
  cd packages/dsh-harness && K13_PORT=13187 K13_UPDATE_BASELINE=1 pnpm exec playwright test
  pnpm -s nx run workspace-tools:pages
[生成器] 测试数基线（tools/baseline/verify-baseline.json，录制于 2026-12-24T14:31:02.471Z）：9 个包 / 1316 个测试（…）。新模块 mod-<id> 不在棘轮里；重录归主会话（node tools/baseline/record.mjs），生成器不代写。
```

反向/绿灯（同一副本）：

```
$ node tools/harness-manifest/pages-check.mjs        # 加页后 → exit 1（2 处缺页）
$ pnpm -s nx run workspace-tools:pages               # exit 1（同上，Nx 输出 Failed tasks）
$ node --test modules/context-domains/test           # tests 166 / pass 162 / fail 4（F0 预测的 4 条 pin）
$ node --test modules/memory/test/pages-contract.test.mjs  # tests 5 / pass 4 / fail 1（跨模块顺序 pin）
# 按清单补 page-catalog + baseline 后：
$ node tools/harness-manifest/pages-check.mjs
pages:check ok: 13 页与 page-catalog.mjs / baseline.json 一致（key / label / order；不看 source 行号）
exit=0
```

inventory 行号漂移（同一副本，插一行注释）：

```
$ node libs/dsh-api/scripts/inventory.mjs --check
inventory:check: line-drift: 2 处（api-inventory.json 1 处、dsh-api.md 1 处），--write 可刷新（--strict-lines 可把行号漂移判红）
inventory:check ok
exit=0
$ node libs/dsh-api/scripts/inventory.mjs --check --strict-lines
inventory:check FAILED（--strict-lines：行号漂移也算红）
exit=1
$ node libs/dsh-api/scripts/inventory.mjs --write && node libs/dsh-api/scripts/inventory.mjs --check
inventory:check ok
exit=0
# --write 只改两份清单各 1 行（git diff --numstat：api-inventory.json 1/1、dsh-api.md 1/1）
```

### 5.3 前后对照

| 场景 | 之前（F0 审计，99e287f） | 现在（wp/f3） |
| --- | --- | --- |
| 加页后「还要改哪些文件」 | 分别跑 `mod-context-domains:verify`（4 条红）、`mod-memory:test`（1 条红）、K13（分钟级，多 `Settings`）、check-isolated 静态断言才凑齐 | `add-page` 2.7s 收尾 / `pages:check` 0.05s（Nx 0.3s）一次性点名 2 条缺页 + 8 个文件 + 3 条命令（含 `assemble-horon` 与 K13 录基线） |
| 加页发现时间 | K13 分钟级 + 多个包测试 | 0.05s（静态，不启动 DSH） |
| 要跑的命令 | manifest/verify/build/test/dsh-api + K13（需先 assemble-horon） | 上面 + `workspace-tools:pages`（已并入 `agent:verify`）；K13 仍需手动录 baseline |
| inventory 插一行注释 | `--check` exit 1，两份清单各 1 条字节差异；`--write` 才绿 | `--check` exit 0 + `line-drift: 2 处…`；`--strict-lines` exit 1；语义变化仍 exit 1 并点名新增/删除/改名/换文件 |
| `agent:verify` 覆盖 | 7 道门禁：selftest / boundaries / dsh-compat / selftest / mobile-runtime / contract-guard / nx-verify；**不含**设计三件、页面接线、tracer 显式门禁 | 12 道：+ pages、tracer、design:lint、design:baseline、design:tokens；明确不跑 mobile/devtools |
| `kernel:verify` 输入 | 全仓 `libs/modules/packages/apps/tools` TS，任何 TS 改动重跑 19.8s | 本包 + tsconfig；冷 17.4s；改模块 TS 后 kernel 任务命中缓存（workspace 门禁按各自 inputs 仍跑） |
| 生成器文案 | 写死「10 个包（八旧包 902 + kernel 104 + dsh-harness 15）」「等 M2」 | 从 `verify-baseline.json` 现算（当前 9 包 / 1316 测试）+ 指 `record.mjs`；`pages:check` 现算待改文件 |
| K13 / check-isolated 前置 | README 写「工作树没有 horon-src / 四条白名单」；干净 checkout 直接失败 | README 写明先 `assemble-horon`、白名单空；脚本起 DSH 前预检并给精确命令 |

## 6. 未做 / 遗留（不阻塞）

1. 未改 `tools/generators/drill.mjs`：其默认模式期望 `add-module`/`add-page` 后 `agent:verify` 绿；F0 已指出加页会让 `mod-memory` 顺序 pin 红，本包新增 `workspace-tools:pages` 门禁后也会红（这是设计意图：点名要改的文件）。只验生成物用 `drill.mjs --skip-verify`。
2. `page-catalog.mjs` 的 `source` 行号仍有 6 条过期（F0 记录）；`pages-check` 按设计**不看**行号，K13 `baseline.json` 按规矩未改。
3. 基线未重录（按任务书归主会话）：`tools/baseline/verify-baseline.json` 仍 1316，`agent:verify` 如实报 1344 并提示「基线可更新」。
4. `pnpm run verify` 全仓仍被 `dsh-mobile-plugin` 的计时 flake 拦住（本次 3 个文件：feedback-watch / mirror-push-recovery / mirror-tick-budget；F0 记录 2 条，属既有 flake，与合包无关）。
5. `kernel:verify` 仍通过 `targetDefaults.verify.dependsOn` 带上 5 个 workspace 门禁（boundaries/deps 扫 modules/libs）；这是全仓所有 verify target 的既有约定，未改（改它会波及全部包）。
6. 未跑 K13 / check-isolated（需要隔离 DSH + 真 uv/Python，分钟级且环境耦合；F0 已把两者列为独立门禁）；只做了静态 `pages:check` 与样例副本演示。
7. 真实 `pnpm run verify` 的末尾 `&& pnpm -s nx run workspace-tools:tracer` 在 mobile 失败时不会走到；tracer 由 `dsh-harness:verify` 依赖与 `agent:verify` 门禁覆盖（均已实测）。

## 7. 环境与清理

- 未启动任何 DSH / K13 / check-isolated；`ss -ltnp` 无 `1334[6-9]` / `13187` / `13189` 监听（f3 相关端口为空）。
- 样例在 `/home/xirizhi/work/tmp/2026-12-23/iso-f3/dsh-plugins`（临时目录；加页/改 catalog 后保留为证据）。
- 工作树最终 `git status --porcelain | wc -l` 为 0（本文件提交后）。
