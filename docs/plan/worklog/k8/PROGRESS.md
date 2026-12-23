# K8 进度（生成器与规矩：加模块、加页面）

工作树 `~/work/worktrees/dsh-plugins/k8`，分支 `wp/k8`（第一轮基于 `refactor/harness` `32d1e44`；
第二轮已 `git merge refactor/harness` 到 `45ee13c`，基线 10 包 1021）。

## 第二轮（回应 K8 检查 `docs/plan/checks/k8/CHECK.md`）：合入集成分支后加模块不再红

| 提交 | 内容 |
| --- | --- |
| `5654cfd` | kernel 期望从生成表推导（+1 条覆盖用例）、生成器代跑 `inventory.mjs --write`、bundle React 断言放宽、SKILL/README/模板口径修正、drill 补 `dsh-harness:test`/`dsh-api:verify`/sha256 还原比对 |
| 本文件所在提交 | 第二轮工作记录与证据（PROGRESS / BLOCKED / RESULT + `evidence/round2-*`） |

| 检查意见 | 状态 | 证据 |
| --- | --- | --- |
| 1. `add-module` 后 `dsh-harness:test` 红（kernel.test.mjs:97/:142 写死夹具） | 修完 | 旧期望：`missingRowNames` 期望 `[]` 实际 `['dsh-harness/probe']`（2 条 fail）；修后 7/7 绿，`dsh-harness:test` 16 条（基线 15 → 「+1，基线可更新」）。`evidence/round2-red-green.txt` §1/§2 |
| 2. `add-module` 后 `dsh-api:inventory:check` 红（inject 36→37） | 修完 | 生成器 callback 跑 `--write`：加 probe 后 123 uses、`dsh-api:verify` 绿；删 probe 后 122 uses、两个清单文件与 HEAD 逐字节相同。§3/§4/§7 |
| 3. `bundle.test.mjs` 只认 `require("react")` | 修完 | 不用 hook 的页面块只 `require("react/jsx-runtime")`：旧断言 8/9（1 fail）、放宽后 9/9。§5/§6 |
| 4. SKILL 三处不准（基线 902→1021、页面基线口径、`tools:selftest`→`workspace-tools:selftest`） | 修完 | SKILL 第 17/90/107-135 行；另按 CHECK 建议统一 `data-harness-page` 注释、`add-page` 收尾基线口径 |
| 5. 集成分支上验证：加 probe 全绿、删 probe 后恢复 | 完成 | `agent:verify` 7/7、10 包 **1022**（1021 + 新增的 1 条 kernel 用例；`mod-probe` 的 4 条不在棘轮范围，所以不是 1025）；删后仍 1022、五个生成物 sha256 回到 HEAD |
| drill 补跑 | 完成 | `node tools/generators/drill.mjs` 60.6s 全绿（含 sha256 还原）；`--reverse` 1025 基线模拟：删测试红 → 还原绿 |

## 第一轮（基于 `32d1e44`）：六项验收全过（验收 5 的红→绿在副本里补基线后演示，见 BLOCKED §1）

| 提交 | 内容 |
| --- | --- |
| `aa91571` | `tools/generators/**`（三个 Nx 本地生成器 + 22 条自测 + 演练脚本）、`skills/harness/SKILL.md`、`pnpm-workspace.yaml` 加 `- tools/generators` |
| `a1ed8c2` | 工作记录（PROGRESS / BLOCKED / RESULT + evidence）与 drill 的红行打印 |

## 做了什么

| # | 事项 | 状态 | 证据 |
| --- | --- | --- | --- |
| 1 | `@nx/devkit` 在不在 | 在（`node_modules/@nx/devkit`，nx 的传递依赖，未在根 devDependencies 声明） | 生成器**没用**它：只依赖 Nx 传给生成器的 tree 对象 + Node 内置模块，不需要 K1 加依赖 |
| 2 | Nx 本地生成器集合 `tools` 怎么被解析 | 完成 | `nx g` 走「包名 → 本地插件」：需要 pnpm workspace 包 + `package.json` 的 `generators` 字段；因此 `pnpm-workspace.yaml` 加一行 `- tools/generators`（无依赖 → 锁文件零改动） |
| 3 | `add-module <id>` | 完成 | 9 个文件 + 清单重生成；dry-run 只列不写（`evidence/dry-run.txt`） |
| 4 | `add-page <module> <page-id>` | 完成 | 组件 `<PageId>Panel` + module.json 登记 + 页面测试；`evidence/drill.txt` |
| 5 | `remove-module <id>`（任务书没要求，验收 4/5 需要） | 完成 | 删目录 + 复原三份装配产物；`git status` 只剩生成器与文档 |
| 6 | 生成产物过闸 | 完成 | `manifest:check` / `mod-probe:verify`（4→6 条）/ `dsh-harness:build`（3 行 + 4 个页面块）/ `agent:verify` 全 exit 0 |
| 7 | `skills/harness/SKILL.md` | 完成 | 只写验证过的命令；含「棘轮只咬基线八包」这条口径 |
| 8 | 模块 AGENTS.md 模板 | 完成 | 边界 / 数据目录 / 对外标识 / 测试命令四段，数据目录指向 `resolveModuleDataDir('<id>')` |
| 9 | 演练脚本 | 完成 | `tools/generators/drill.mjs`（默认演练 + `--reverse`），`nx run tools:drill` 也能跑 |
| 10 | 生成器自测 | 完成 | `pnpm -s nx run tools:verify` → 22 条全绿（假 tree，不碰工作树） |

## 关键结论（写进 skill / README 的三条）

1. **`pnpm agent:verify` 的测试数棘轮只覆盖 `tools/baseline/verify-baseline.json` 里登记的八个旧包。**
   新模块 `mod-<id>` 不在其中：实测删掉 `modules/probe/test/probe.host.test.mjs` 后
   `mod-probe:verify` 仍 exit 0（2 条）、`pnpm agent:verify` 仍 exit 0。要进棘轮必须由基线主人
   改 `tools/baseline/record.mjs` 的 `PACKAGES` 并重录（K1 地界）→ BLOCKED §1。
2. **生成出来的模块会多一条 `inject: webServer` 使用记录**，`dsh-api:inventory:check` 因此在演练期间
   exit 1（inject 36→37），删掉演练模块后恢复 exit 0 → BLOCKED §2。
3. **`tools/*` 不进 pnpm-workspace 的约定现在有一个例外**（`tools/generators`），`tools/README.md`
   不在 K8 地界没改 → BLOCKED §3。
4. **`skills/harness/SKILL.md` 的位置按任务书，但仓库自带的 `agent:context` 扫不到它**
   （skill 发现只进「目标所属 Nx 项目根」，仓库根 `skills/` 不是项目根）→ BLOCKED §5。

## 验收对照

| 验收 | 状态 | 位置 |
| --- | --- | --- |
| 1. dry-run 列文件 / 真建 `modules/probe` | 通过 | RESULT §验收 1 |
| 2. 生成后 `agent:verify` 0 + `dsh-harness:build` 0 | 通过 | RESULT §验收 2 |
| 3. `add-page probe probe-page` 后 `agent:verify` 仍 0 | 通过 | RESULT §验收 3 |
| 4. 删掉 `modules/probe` 后 `agent:verify` 仍 0、`git status` 干净 | 通过 | RESULT §验收 4 |
| 5. 反向验证：删掉生成的测试 → `agent:verify` 必红 | 副本里通过（默认范围下**不会**红，原因见 BLOCKED §1） | RESULT §验收 5 |
| 6. 八个旧包 verify 0（≥ 902） | 通过（902） | RESULT §验收 6 |
