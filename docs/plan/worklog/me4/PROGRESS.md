# ME4 · 记忆 · 收尾（删最后一个旧包 + 清现役引用）—— 进展

- 分支 `wp/me4`，起点 `c41dd25`（ME4 任务书，合并态 10 包 1539）；工作树 `~/work/worktrees/dsh-plugins/me4`。
- 2026-12-24 06:00 开工；`pnpm install --frozen-lockfile --offline` 通过（1.6s）。
- 原始命令输出在 `docs/plan/worklog/me4/evidence/`。

## 计划与状态

| 步骤 | 状态 | 证据 / 备注 |
| --- | --- | --- |
| 0 读 M2-RULES / ME4 / 旧包 AGENTS+README / 前包 BLOCKED | 完成 | 落点参考 `docs/plan/worklog/me1/BLOCKED.md`（契约守卫 source 落点清单） |
| 1 删 `packages/dsh-horon` + 清磁盘残留 | 完成 | `git rm -r packages/dsh-horon` + `rm -rf`；`ls packages/` 无它；无未跟踪构建残留（删前 `git status` 干净） |
| 2 `pnpm-lock.yaml` 去 importer + `pnpm install --frozen-lockfile` | 完成 | 只删 `  packages/dsh-horon: {}` 两行（与 OLD3 同口径）；`--frozen-lockfile --offline` exit 0。先跑普通 `pnpm install --offline` 会把 schemastery 3.20.1→3.20.0 等无关解析一起改掉，已 `git checkout` 回退改用手工去 importer |
| 3 契约守卫 13 条 source 迁 `modules/memory/**` + `report.mjs` 重生成 | 完成 | immutable 11 条（路由 console.ts:15、paths.ts:50、project.ts:11、web/theme.js:9、module.json:16/23/30/37、skills.ts:238/252、tool.ts:73）；mutable `package.dsh-horon`→`packages/dsh-harness/package.json:2`、`skill-provider.horon`→`skills.ts:14`；value/match 一字未改 |
| 4 全仓现役引用清理 | 完成 | release.yml（删 horon 专属 checkout+assemble、npm/market 标 TODO）、根 README/AGENTS/package.json、tools/design（install-targets、contracts、baseline、discover、extract.test 快照、visual targets）、tools/agent/README、tools/eslint.boundaries、tools/generators 注释、tools/harness-manifest/README、docs/dsh-0.3-compat、packages/dsh-harness/tests/pages/{README,page-catalog}、modules/memory/README（保留「搬自旧包」出处注释） |
| 5 基线改 9 项 1179 | 完成 | `tools/baseline/{record.mjs,README.md}`；`verify-baseline.json` 没动（留主会话重录） |
| 6 九项 verify | 完成 | `nx run-many -t verify -p <9> --skip-nx-cache` exit 0，逐项数字与基线一致（见 RESULT） |
| 7 其它门禁 | 完成 | manifest:check / build / eslint / deps / 设计三件 / dsh-compat / mobile-runtime / contract-guard / inventory:check / tools:test / agent:test 全 exit 0 |
| 8 反向验证（改坏 horon 契约 → 红 → 还原绿） | 完成 | 红：`FAIL route.horon.prefix`、不可变 41 失败 1；还原（byte-identical 备份）→ 41 条 0 失败 PASS |
| 9 K13（13229）/ check-isolated（13230） | 完成 | K13 `17 passed (2.1m)` exit 0；check-isolated `50 PASS / 0 FAIL` 连跑两遍 exit 0；端口 13229/13230 释放、无残留、`iso-me4` 已删（证据 k13.out / check-isolated*.out） |
| 10 `pnpm agent:verify` | 完成（如实报红） | exit 1，仅 `verify-target-missing: dsh-horon`（`verify-baseline.json` 仍记旧包，留主会话重录）；9 个现役包与基线逐个一致，10 包 1179 测试 fail=0/skip=0 |
| 11 提交 + worklog | 完成 | 4 个提交：`3ca7bfb`（release）/ `1f51bac`（删包 + 契约守卫 + 清单）/ `de5ce2e`（引用 + 基线 + 两处既有红）/ 最后一个 worklog 提交（`git log -1`，就是这份记录） |

## 需要知道的取舍 / 顺手修的既有红

1. **`tools/generators/test/generators.test.mjs:109` 在合并态就是红的**（ME2 把 `modules/memory`
   占位页 `harness-memory` 换成六页真实 key 后，该测试「夹具模块页面 key 应是 `harness-*`」的前提
   不成立）。`tools:test` 是 ME4 验收项，所以在不降低断言强度的前提下改成走同一 fail 分支里仍可
   构造的「组件文件已存在」撞车：仍然 `assert.rejects(/撞车/)`，并新增「撞车时不改清单、不写任何
   文件」两条断言。选中原因与处置记录见 `BLOCKED.md` 第 1 条（`add-page` 的页面 key 撞名分支现在
   无法用真实清单触发，是设计余留问题，不在 ME4 地界内改页面 key 规则）。
2. **`tools/design/test/extract.test.mjs` 的 discover 快照在合并态也是红的**（快照里还列着
   `packages/dsh-horon/*` 与 `MemoryPage.tsx`，缺 credentials 与 memory 六页）。任务书把
   `tools/design/test/extract.test.mjs` 列进 ME4 清理面，所以按 `discoverProjects` 实际输出重写
   了整张快照（127 个文件；断言仍是精确 deepEqual，没有放宽）。`node --test tools/design/test`
   → 104/104。
3. **`modules/memory` 的「搬自旧包 `packages/dsh-horon/...`」出处注释和 `module.json` 描述没删**：
   它们是出处说明（历史），不是可执行引用；模块代码不依赖旧包路径。任务书对 `modules/memory`
   的要求是「只读优先」。`modules/shell/src/client/cockpit/pages.ts:8` 还有一句
   「现役只剩 `dsh-horon`」的注释已过期，但 `modules/shell` 不在 ME4 可写清单里，未改（见 BLOCKED 2）。
4. **旧包 `test/host-smoke.mjs`、`scripts/{assemble,verify,market-entry,sync-design-system}.mjs`、
   `market/dsh-horon.json`、`docs/deployment.md` 随包删除**：`modules/memory` 已自带
   `console_api.py` / `graph.py` / `web/` / `horon-project/` / `tag_plugins/` / `locale/` /
   `horon.lock.json` / `requirements.lock.txt`，不依赖旧包路径；`scripts/assemble.mjs` 的发布
   组装没有搬（见 BLOCKED 3）。
5. **发版**：`release.yml` 删掉 dsh-horon 专属的「Read pinned Horon source」与「Generate package
   inputs（skills + horon-src）」两步；npm 发布保留为可选但标 TODO（用户已定只走 GitHub Release）；
  market 相关注释/文档清掉。`dsh-harness` 的发版路径（verify → pack → 版本化 Release →
  `<dir>-latest` 稳定别名 → 自检 200）一字未动，仍是 16 个 step（YAML 可解析）。
6. 工作树 `.github` 改动只做注释/删旧包专属步骤，没有在本地执行 workflow。

## 遗留（详见 BLOCKED.md）

- `verify-baseline.json` 仍 10 包 1539（主会话重录）→ `pnpm agent:verify` 报 1 条
  `verify-target-missing: dsh-horon`。
- `add-page` 页面 key 撞名分支不可测（ME2 遗留，非 ME4 地界）。
- `modules/shell` 一句过期注释。
- `dsh-harness` 发布包仍不带 `horon-src/` / `skills/`（ME1 BLOCKED 2/3 的延续，已在 release.yml 标 TODO）。

---

# 第二轮（检查退回项，起点 `57c4fa3` = `refactor/harness` 合入后）

- 先 `git merge refactor/harness`（含 CR2 返修与 R1）：基线变 9 项 1190、R1 重写 `release.yml`（只发
  `dsh-harness`、无 npm/市场）；合入后 `tools/baseline/{record.mjs,README.md}` 数字有半边不一致（HEAD 侧
  改过注释/总量，README 表仍是旧数），已按实际对齐成 9 项 **1198**。
- 证据在 `docs/plan/worklog/me4/evidence/r2/`。

| 步骤 | 状态 | 证据 / 备注 |
| --- | --- | --- |
| R1 合入（`git merge refactor/harness`） | 完成 | 无冲突；起点 `57c4fa3` |
| R2-1 skills provider 覆盖（检查第 1 条） | 完成 | 新增 `modules/memory/test/skills-provider.test.mjs`（8 条）；`mod-memory` 385 → **393**；`mod-memory:verify` 393/0/0 exit 0 |
| R2-2 旧页面数/口径文字（检查第 4、7 条） | 完成 | pages README/page-catalog/pages.spec、docs/dsh-0.3-compat、modules/memory README、modules/shell（pages.ts/registry.ts/README/test 注释）、modules/distribution/AGENTS、skills/harness/SKILL.md、tools/generators/README、tools/design/docs/CI.md、check-isolated 注释；`libs/dsh-api` 口径句改模板 + 重生成（只重生成改不掉硬编码） |
| R2-3 npm/市场（检查第 5 条） | 完成（合入 R1 后已满足） | `release.yml` YAML ok、**12 steps**、无 `npm publish`/`HAS_NPM_TOKEN`/市场 step；根 README/AGENTS 已由 R1 改成只走 GitHub Release；移动端市场条目 → BLOCKED R2-2；「latest 别名 Release」R1 已改成版本化 Release 里的 `dsh-harness.tgz` 资产（记录不改） |
| R2-4 `consoleApi.graph()/concept()` 死代码（检查第 8 条） | 完成 | 删两个方法 + `ConsoleApi` 两条签名；`me3/RESULT.md` 加勘误（旧 `graph-view.js:412` 调过 `api.graph`，`concept` 从未调用） |
| R2-5 worklog 哈希勘误（检查第 9 条） | 完成 | `RESULT.md` 里 `09a9a52` → `c6cebd9` |
| R2-6 page-key 撞名分支覆盖（检查第 2 条） | 完成 | `add-page` 加 `options.usage` 测试口 + `generators.test.mjs` 注入 usage 覆盖页面 key 撞车；变异证明：删分支 → `ℹ fail 1`（expected `/页面 key harness-zzprobe 已被占用/`）、还原 → 22/22 |
| R2-7 本轮验收 | 完成 | `mod-memory:verify` 393、`tools:test` 22、`dsh-harness:test`（harness-manifest:test）35、`manifest:check` ok、九项 verify 1198、`agent:verify` **7/7 exit 0**（mod-memory 报「基线可更新」）、K13 17 passed、check-isolated **54 PASS / 0 FAIL** |
| R2-8 提交 + worklog | 完成 | 见 RESULT 第二轮提交段 |

## 第二轮取舍

- `libs/dsh-api/dsh-api.md:27` 的旧口径句在 `inventory.mjs` 模板里是硬编码，重生成不会变；本轮改了
  模板一处与 `libs/dsh-api/README.md` 同一句，再重生成（`--check` ok）。这是 `libs/dsh-api` 的最小改动，
  原因写进 RESULT R2-2。
- `release.yml` 在 R1 合入后已经没有 npm/市场步骤，本轮**没有改它**；按主线实际形态记录（12 steps、
  版本化 Release 内带稳定别名资产，没有单独的 `-latest` Release）。
- 移动端市场条目 / `verify.yml` 市场 guard 没动（M4 地界），写进 BLOCKED R2-2。
- `modules/memory/module.json` 的 description 仍写「旧包 dsh-horon 的宿主半边…」—— 出处说明，不动
  （改了会连带重生成 harness 清单与多个断言，收益只是措辞）。
