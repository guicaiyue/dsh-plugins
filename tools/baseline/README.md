# tools/baseline —— 现役 verify 基线

M1/K1 录下的「尺子」：合包重构期间，现役 **9 个**带测试的 Nx 项目的验证必须保持
**1199 通过 / 0 失败 / 0 跳过** 的测试口径（ME4 起；八个旧插件包全部删完，`packages/` 下只剩
`dsh-harness` 与移动端相关包）：

| 项目 | 测试数 | 说明 |
| --- | --- | --- |
| `kernel` | 104 | 共享内核 `libs/kernel` |
| `dsh-harness` | 35 | 装配包 `packages/dsh-harness`（31：manifest 的 disableRows 用例；R1 加 `tools/harness-manifest/test/assets.test.mjs` +4） |
| `ui` | 13 | 设计系统共享件 `libs/ui` |
| `mod-shell` | 84 | 外壳模块 `modules/shell` |
| `mod-context-domains` | 134 | 环境调控模块 `modules/context-domains` |
| `mod-archify` | 240 | 架构建模模块 `modules/archify`（AR1 238；R1 加 `test/archify-skill.test.mjs` +2） |
| `mod-distribution` | 49 | 分发模块 `modules/distribution` |
| `mod-memory` | 393 | 记忆模块 `modules/memory`（ME1 搬入 360，ME2 四页 +14，ME3 审核/解剖两页 +9，R1 paths +2，ME4 补 `skills-provider.test.mjs` +8） |
| `mod-credentials` | 146 | 凭证模块 `modules/credentials`（CR1 124 → CR2 143：旧 `ui-selfcheck` 10 条行为搬入 + 页面新测试 + page-api 测试 + 门面自检 +1；CR2 返修 +3） |

104 + 35 + 13 + 84 + 134 + 240 + 49 + 393 + 146 = **1198**。

> 历史：原基线 438（archify 216）；K1 补 1 条回归 → 439；M1 收尾 → 八旧包 902；
> K4/K5 的 kernel 104、K6/K8/SH4 的 dsh-harness 30、SH1 的 ui 13、SH5 的 mod-shell 84
> 逐次纳入 → 1133。SH5 删掉旧 `dsh-cockpit` 15 / `dsh-leftpanel` 69 / `dsh-design-system` 14
> 三个外壳包 → 1035。CT1/CT2（mod-context-domains 134）、AR1（mod-archify 238）、
> DS1（mod-distribution 49）、ME1（mod-memory 360）合入 → 主会话重录 13 项 **1816**。
> **OLD3 删掉三个已搬进模块的旧包**：`dsh-context-domains` 83 / `dsh-archify-projects` 217 /
> `dsh-plugin-updater` 34，合计 334；其余各项数字不变，1816 − 334 = **1482**（主会话重录）。
> ME1 收尾把 `mod-memory` 记到 374、`mod-credentials` 记到 124（CR1）→ 11 项 **1620**。
> **CR2 删掉最后一个旧包 `dsh-credentials-vaultwarden`**（110 条），`mod-credentials` 124 → 143
> （+19）、`dsh-harness` 30 → 31（manifest 测试加 disableRows 用例）+1，其余不变：1620 − 110 − 124 + 143 + 1 = **1539**（`record.mjs` 已改；
> `verify-baseline.json` 由主会话重录）。ME3 加审核/解剖两页：`mod-memory` 374 → 383（`record.mjs` 已改）。
> **ME4 删掉最后一个旧包 `dsh-horon`**（360 条，行为测试 ME1 已搬进 `modules/memory/test/`、算在
> `mod-memory` 383 里）：1539 − 360 = **1179**，现役 9 项。其后主线 CR2 返修 + R1 给
> `dsh-harness` 31→35、`mod-archify` 238→240、`mod-memory` 383→385、`mod-credentials` 143→146
> （+11）→ **1190**（主会话重录）。ME4 第二轮补 `modules/memory/test/skills-provider.test.mjs`
> （旧包 `host-smoke` 的 skills 段，+8）：`mod-memory` 385→**393**、合计 1190→**1198**。已有测试只增不减。

## 怎么用

重录基线（会先清 Nx 缓存再真跑，约 1–2 分钟）：

```bash
node tools/baseline/record.mjs
```

- 脚本先跑 `pnpm -s nx reset`，再跑
  `pnpm -s nx run-many -t verify -p kernel,dsh-harness,ui,mod-shell,mod-context-domains,mod-archify,mod-distribution,mod-memory,mod-credentials --outputStyle=static`
  （`PACKAGES` 的真源是 `record.mjs` 的同名常量）。
- **`nx reset` 的退出码会被检查**：非 0 就写日志并以退出码 1 中止，不运行 verify、不更新基线 JSON
  （避免「缓存没清干净却假装重录」）。
- 原始输出写入 `tools/baseline/verify-run.log`（`.gitignore` 忽略，不入库）。
- 解析后的结果写入 `tools/baseline/verify-baseline.json`（入库）。
- 如果 verify 退出码非 0、输出里出现缓存回放（`existing outputs match the cache`）、
  `Cache: N/M hit` 的 N 不是 0、或任一包 / 总计的测试数与预期基线不一致，脚本仍会写出 JSON
  方便排查，但退出码为 1。

只跑验证、不重录（等价于脚本里的第二条命令）：

```bash
pnpm -s nx reset
pnpm -s nx run-many -t verify -p kernel,dsh-harness,ui,mod-shell,mod-context-domains,mod-archify,mod-distribution,mod-memory,mod-credentials --outputStyle=static
```

## verify-baseline.json 字段

| 字段 | 含义 |
| --- | --- |
| `recordedAt` | 录制时间（UTC ISO） |
| `worktree` | 录制时所在工作树绝对路径 |
| `node` | Node 版本 |
| `commands.reset` / `commands.verify` | 实际执行的命令 |
| `resetExitCode` | `nx reset` 退出码（基线要求 0） |
| `verifyExitCode` | verify 命令退出码（基线要求 0） |
| `logFile` | 原始日志路径（`tools/baseline/verify-run.log`，不入库） |
| `packages[]` | 每包 `{ name, tests, passed, failed, skipped }` |
| `totals` | 九项合计 |
| `expectedBaseline` | 期望总计 `{ tests: 1199, passed: 1199, failed: 0, skipped: 0 }` |
| `expectedPerPackage` | 期望每包测试数（上表 9 项） |
| `matchesBaseline` | 是否与期望基线一致（含退出码） |
| `mismatches` | 不一致明细；一致时为空数组 |

## 计数口径

- `node --test` 的 `ℹ tests / pass / fail / skipped` 摘要直接累加。
- `vitest` 的 `Tests  N passed (N)` 摘要按 passed / failed / skipped / todo 解析，总数取括号里的总计。
- `dsh-horon` 的 360 个测试（M1 的 K11 之后恢复）已随 ME4 删包移出基线；它们的行为测试都在
  `modules/memory/test/` 里，计入 `mod-memory` 的 393。旧包 `test/host-smoke.mjs` 的 skills 段
  没有随 360 条搬进来（它不在旧包 `tests/` 目录，旧 `scripts/verify.mjs` 才跑它），ME4 第二轮补在
  `modules/memory/test/skills-provider.test.mjs`（8 条）。

## 规矩

已有测试数只许 ≥ 1199（原 438 + K1 的 1 条回归 + M1 的 K11/K12a/K12b/K13 行为测试 + K4/K5 的
kernel 104 + K6/SH4 的 dsh-harness 30 + SH1 的 ui 13 + SH5 的 mod-shell 84 + CT/AR/DS/ME 模块的
781，减去 SH5 删包的 98、OLD3 删包的 334 与 ME4 删包的 360）；要改测试口径先改 `record.mjs` 的
`EXPECTED` 并在这里说清原因。不要为了让基线好看去删测试、skip/todo 或减少断言。

`tools/baseline/` 归主会话维护；新模块合入或旧包删除后由主会话把它加进/移出 `record.mjs` 的
`PACKAGES` 并重录 `verify-baseline.json`（OLD3 只改 `record.mjs` 与 README，没动 JSON）。
