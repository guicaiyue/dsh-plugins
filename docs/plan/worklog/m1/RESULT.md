# M1 · RESULT

M1（旧开关与手工绑定的迁移、冲突、恢复/重启/回退、固定旧基线）已完成。提交在 `wp/m1`：
`eb3f3b5`（正文里带命令与结果），工作记录 `docs/plan/worklog/m1/{PROGRESS,RESULT,BLOCKED}.md`。

## 做了什么

1. **`modules/context-domains/src/host/legacy.ts`（新）**：8 条旧 provider→新行 id 别名表
   （`dsh-cockpit`/`dsh-design-system` → `harness-shell`、`left-panel`→`harness-leftpanel`、
   `context-domains`→`harness-context`、`dsh-archify-projects`→`harness-archify`、
   `dsh-plugin-updater`→`harness-distribution`、`dsh-horon`→`harness-memory`、
   `credentials-vaultwarden`→`harness-credentials`）；纯函数 `resolveLegacyState`（解析/合并/冲突）、
   `migrateLegacyState`（读时解析 + 有变化就原子写回）、`resolveToggleTarget`（toggle 入参解析、
   拒绝直接关 `dsh-design-system`）。
   - 能解析且新行在插件列表里 → 新记录（`entryId`=`include:<行 id>`、`moduleName` 用新值）；
   - 解析不到 / 插件管理器不可见 → 原样保留 + `warnings`（不静默丢）；
   - 两个旧 shell 开关都关 → 合并一条 `harness-shell`；只关设计系统 → **保留原记录不迁移** +
     `conflicts`（驾驶舱不被自动关闭）；只关驾驶舱 → 迁一条 `harness-shell` + `warnings` 说明影响面。
2. **接线**：`http/catalog.ts` 读时解析并写回、响应加 `warnings`/`conflicts`、`pending` 先按记录里的
   `entryId` 认行；`http/skills.ts` 的 `POST /plugins/toggle` 与 `POST /plugins/link` 都解析旧
   provider/旧 entryId（toggle 响应多 `migrated`/`resolved`，link 响应形状不变）。
3. **页面**：`client/legacy-copy.ts`（原因码 → zh/en 文案，按 `<html lang>`）、`SkillsPage.tsx`
   列表上方 `.cdx-warn` 冲突条 + `cdx-note` 警告、`styles.ts` 加告警色 token 样式（无内联样式、
   无硬编码颜色）。`conflicts` 在页面上明说「该旧开关在新装配里没有独立行，驾驶舱不会被自动关闭」。
4. **迁移脚本** `tools/release/check-migration.mjs`：`--old-ref`（默认 `63ba330`，env
   `MIGRATION_OLD_REF` 覆盖）+ 提交校验（提交能解、且含 `packages/dsh-cockpit`），全部 `git archive`
   走固定 ref（不再用 `main`）；种子真写旧 `disabledPlugins`/`providerPlugins`；旧装配现场用旧 API
   落记录（O13）；迁移后 `N1`–`N3`（等价记录 / 冲突 / 写回）、重启 `N4`、恢复 `N5`、留旧记录 `N6`；
   回退 `R1`–`R6`（卸新装旧、旧数据可读、旧开关仍是原记录、旧开关可恢复、`harness-*` 记录被忽略）；
   `--reverse legacy` 反向用例；迁移前后打印 `state.json` 对比。
   旧基线的两道校验：`--old-ref deadbeef` → `exit=1` + 一行说明（`evidence/old-ref-validation.txt`）；
   `--help` 里列出 `--old-ref` 与 `--reverse …|legacy`。
5. **文档** `docs/migration-from-eight-plugins.md`：新增「旧开关与手工绑定」一节（映射表、冲突语义表、
   恢复/重启/回退、profile `disabled` 与 `state.json` 的优先级），并更正「演练证据」里旧基线口径。

## 验收（实际命令与输出）

证据在 `docs/plan/worklog/m1/evidence/`。

1. **`mod-context-domains:verify` 0 失败**（含 typecheck）：
   `evidence/mod-context-domains-verify.txt` → `tests 154 / pass 154 / fail 0`、`exit=0`；
   原 134 条全绿不变，新增 **20 条**：
   - `test/legacy-migration.test.mjs`（14）：别名解析（单条 + 8 条逐个）、解析不到不丢、只关设计系统冲突、
     只关驾驶舱、两个都关合并、已有新行记录时去重、手工绑定换算与「新绑定优先」、catalog 读时解析并
     落盘 + 重启后不反复回迁、toggle 旧 provider 恢复 / 新行关闭、旧记录恢复后清除、409 拒绝语义、
     回退（`harness-*` 记录被旧代码原样保留）、link 接口；
   - `test/legacy-copy.test.mjs`（4）：zh/en 文案、占位符、未知原因码退回 `reason`、`<html lang>` 判定；
   - `test/context-domains.pages.test.mjs`（+2）：冲突条渲染（`.cdx-warn` 标题 + 文案）、无提示不渲染。
2. **`pnpm -s release:migration-check`（`MIGRATION_OLD_REF=63ba330`）全绿**：
   `MIGRATION_DRILL_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-m1/migration
   MIGRATION_DRILL_PORT=13269 node tools/release/check-migration.mjs`
   → `证据 evidence/migration.log`：**46 PASS / 0 FAIL**、`exit=0`（原 32 条断言全部保留并通过）。
   新增断言实际输出：
   - `PASS O13 … providers=["dsh-horon","dsh-design-system"] links={"dsh-horon":"include:dsh-horon"}`
   - `PASS N1 … rows=[["harness-memory","include:harness-memory","dsh-harness/memory"],["dsh-design-system","include:dsh-design-system","dsh-design-system"]]`
   - `PASS N2 … conflicts=[{"provider":"dsh-design-system","code":"legacy-design-system-without-row","reason":"…驾驶舱不会被自动关闭…","target":"harness-shell"}]`
   - `PASS N3 … disabled=["harness-memory","dsh-design-system"] links={"harness-memory":"include:harness-memory"}`
   - `PASS N4 重启保持：harness-memory 记录还在（旧 dsh-horon 不复活）… rows=["harness-memory","dsh-design-system"]`
   - `PASS N5 恢复可用：对旧 provider（dsh-horon/旧 entryId）点恢复 → 200 且记录都清除 — toggle=200 {"provider":"harness-memory","entryId":"include:harness-memory"} rows=["dsh-design-system"]`
   - `PASS R1–R6 回退：… api rows=["dsh-design-system","harness-memory"] / 旧数据 200/200/200/200 / 旧开关可恢复`
   迁移前后 state 对比（同一日志）：
   ```
     迁移前 state.json：
       disabled: provider=dsh-horon entryId=include:dsh-horon moduleName=dsh-horon
       disabled: provider=dsh-design-system entryId=include:dsh-design-system moduleName=dsh-design-system
       link: dsh-horon → include:dsh-horon
     迁移后 state.json：
       disabled: provider=harness-memory entryId=include:harness-memory moduleName=dsh-harness/memory
       disabled: provider=dsh-design-system entryId=include:dsh-design-system moduleName=dsh-design-system
       link: harness-memory → include:harness-memory
   ```
3. **反向（红→绿）**：
   - 把 `LEGACY_ROW_ALIASES` 清空 → 模块测试 `18 tests / 8 pass / 10 fail`（别名、合并、写回、
     `恢复：toggle 对旧 provider …`、`恢复：只关设计系统…`、409 拒绝语义、link 全红），
     还原后 154/0（`evidence/reverse-no-mapping.txt`）；
   - 带着「映射删掉」跑整轮迁移演练 → **41 PASS / 5 FAIL、exit=1**，红的正是
     `N1/N2/N3/N4/N5`，其中 `N5` 复现复核报告里的原 bug：`toggle=409`（旧记录仍指向
     `include:dsh-horon`）；证据 `evidence/migration-reverse-no-mapping.log`，跑完已还原源码
     （`git status --porcelain` 0）。
   - `--reverse legacy`（迁移前清空旧开关/绑定 → `N1` 必须红）：见
     `evidence/migration-reverse-legacy.log`。
4. **隔离 DSH 实测**（就在上面的演练里，端口 13269/13270/13271 独立、`DSH_HOME`/`HOME` 钉在
   `/home/xirizhi/work/tmp/2026-12-23/iso-m1/…`）：旧状态迁移后 `GET /context-domains/api/catalog`
   有 `harness-memory` 记录与 `dsh-design-system` 冲突提示；点恢复 200；重启后保持；回退后旧装配
   读到旧记录。没有碰 `~/.dsh`、没有起在 13080/3080、没有碰主工作区。
5. **门禁**（`bash docs/plan/worklog/m1/run-acceptance.sh` → `ALL_EXIT=0`，证据在
   `evidence/*.txt` 各带 `exit=0`）：`mod-context-domains:verify`、`dsh-harness:manifest:check`、
   `dsh-api:inventory:check`、`contract-guard:verify`、`eslint modules`、`workspace-tools:deps`、
   设计三件（`design lint --all --fail` / `baseline --check` / `tokens audit`，
   `baselineTotal 0 / currentTotal 0`、对比度 66/66、Token 审计通过）。
   另跑 `pnpm agent:verify` → `OK`，7/7 道门禁、9 个包 1219 tests / 0 fail / 0 skip；
   `mod-context-domains` 154 vs 基线 134（+20，基线只增不减退，`tools/baseline/**` 归主会话重录）。
   额外：`modules/context-domains/src/host/http/skills.ts` 的 import 增加一行让 `skills` 服务引用
   行号 60→59，`libs/dsh-api/{api-inventory.json,dsh-api.md}`（生成物）按
   `node libs/dsh-api/scripts/inventory.mjs --write` 重生成，单独一个提交（68 uses / 35 names 不变）。
6. 工作树状态：`git status --porcelain | wc -l` → 0；`ss -ltnp` 里 13268–13271 没有监听；
   本轮起的 DSH / 假 Vaultwarden 进程都已停（演练每段都断言端口释放，收尾再断言一次）。

## 需要注意的口径

- **profile 优先**：迁移只搬 `state.json` 里的开关记录；旧 profile 里 `dsh-horon` 行上的
  `disabled: true` 按文档要**手工搬到 `harness-memory`**（演练的用户层补丁本就不写 `disabled: true`，
  所以迁移后记忆模块是启用态、记录显示「待重启」）。文档已写明这一点。
- 反向验证里「只关设计系统」的冲突判定不依赖别名表（它按字面 provider 名走分支），所以删映射时
  N2 是红在「同一份 state 里能解析的那半没迁移」，不是红在冲突文案本身。
