**总判断：结论站得住**（核心语义、恢复/重启/回退、固定旧基线我都自己重跑并额外实测通过；另有 5 条限定条件写在文末，不推翻验收结论，但合并态运行方式与证据入库有缺口）。

# M1 检查报告 · 旧开关与手工绑定迁移、冲突、恢复/重启/回退、固定旧基线

- 被检查物：集成分支 `refactor/harness` 现 HEAD `dfe7316`（含 T1+N1+M1+H1），M1 提交 `eb3f3b5` / `e0d35c0` / `77f5407` / `101d082`
- 检查环境：干净克隆 `/home/xirizhi/work/tmp/2026-12-23/chk-m1/dsh-plugins`（`git checkout dfe7316`，`git status` 0），端口 13284–13287，隔离 home 全在 `chk-m1/iso/`；没写主工作区、没碰 `~/.dsh`、没连真 GitHub
- 复跑：`bash out/check/run-check.sh`（最后一次 `fail=0`，日志 `out/check/evidence/run-check.log`）

---

## 1. 别名映射：8 条旧 provider → 新行 id 与现役行一致（自己取权威源）

**做法**：不读开发者的测试常量，直接从 `modules/*/module.json` 的 `hostRows[].id` 与生成的 `packages/dsh-harness/cordis.patch.yml` 取权威行 id，再和 `modules/context-domains/src/host/legacy.ts` 的 `LEGACY_ROW_ALIASES` 逐条比（`out/check/probe-legacy.mjs`）。

```
AUTHORITATIVE row ids (module.json): harness-archify,harness-context,harness-credentials,harness-distribution,harness-leftpanel,harness-memory,harness-shell
AUTHORITATIVE row ids (cordis.patch.yml): dsh-harness,harness-archify,...,harness-shell
ALIAS count: 8
ALIAS dsh-cockpit -> harness-shell EXISTS
ALIAS dsh-design-system -> harness-shell EXISTS
ALIAS left-panel -> harness-leftpanel EXISTS
ALIAS context-domains -> harness-context EXISTS
ALIAS dsh-archify-projects -> harness-archify EXISTS
ALIAS dsh-plugin-updater -> harness-distribution EXISTS
ALIAS dsh-horon -> harness-memory EXISTS
ALIAS credentials-vaultwarden -> harness-credentials EXISTS
TARGETS covered: harness-archify,harness-context,harness-credentials,harness-distribution,harness-leftpanel,harness-memory,harness-shell
```

- 8 条与任务书 `M1.md` 的映射表逐条一致（脚本里做了 `deepEqual`）；除根行 `dsh-harness` 外，每个新行都有且只有一条旧来源。
- 现役 registry 侧也对上：演练 `M6` 输出 `rows=dsh-harness,harness-archify,harness-context,harness-credentials,harness-distribution,harness-memory,harness-shell,harness-leftpanel`。
- **读时解析 + 写回落盘**（纯函数与真实服务两层都验了）：
  - 纯函数：`CASE design-only / cockpit-only / both-off / unresolved / manager-unavailable / all-legacy / dedupe / bindings` 全部符合设计（见 §2）。
  - 真实新装配（`probe-live.mjs`，装 tarball、隔离 home、端口 13285）：
    ```
    A1 catalog status=200 catalogRows=["harness-memory","dsh-design-system"]
    A4 写回落盘 rows=["harness-memory|include:harness-memory|dsh-harness/memory", "dsh-design-system|include:dsh-design-system|dsh-design-system"] links={"harness-memory":"include:harness-memory"}
    ```
    一次 `GET /catalog` 就把旧记录换成新值并落盘（不用等重启）。
- **解析不到 → 原样保留 + warning（不是静默丢）**：把 `harness-memory` 从插件列表里摘掉后：
  ```
  CASE unresolved: {"rows":["dsh-horon"],"links":{"dsh-horon":"include:dsh-horon"},"changed":false,"warnings":[["dsh-horon","legacy-unresolved","harness-memory"]]}
  CASE manager-unavailable: {"rows":["dsh-horon"],...,"changed":false,"warnings":["legacy-manager-unavailable"]}
  ```
  记录、绑定都原样留着，`changed=false`（不写盘），响应里给 warning。

**结论：没问题。**

## 2. 冲突语义（只关设计系统 / 只关驾驶舱 / 两个都关）

纯函数层（`probe-legacy.mjs`）：

```
CASE design-only:  {"rows":["dsh-design-system"],"changed":false,"conflicts":[["dsh-design-system","legacy-design-system-without-row","harness-shell"]],"warnings":[]}
CASE cockpit-only: {"rows":[["harness-shell","include:harness-shell","dsh-harness/shell"]],"warnings":[["legacy-cockpit-merged","harness-shell"]]}
CASE both-off:     {"rows":["harness-shell"],"warnings":["legacy-shell-merged"]}
```

真实新装配层（`probe-live.mjs` / `probe-live2.mjs`，各自独立隔离 home）：

| 旧状态 | catalog 行 | 提示 | 驾驶舱（harness-shell 行） |
| --- | --- | --- | --- |
| 只关设计系统 | `["harness-memory","dsh-design-system"]`（原记录保留） | `conflicts=["legacy-design-system-without-row"]` | **enabled=true（没被关）** |
| 只关驾驶舱 | `["harness-shell\|include:harness-shell\|pending=true"]`，落盘 `at=1710000000000` | `warnings=["legacy-cockpit-merged"]` | 行本身仍是启用态（pending 待重启） |
| 两个都关 | `["harness-shell\|include:harness-shell\|pending=true"]`，落盘 `at=1710000005000`（取较晚） | `warnings=["legacy-shell-merged"]` | 同上 |

**`409 legacy-shell-conflict` 会不会卡住真实用户？我的判断：不会。**

- 新装配里 skill provider 是 `harness-memory` / `harness-shell`（`modules/memory/src/host/skills.ts:14`、`modules/shell/src/host/skill.ts:19`），页面的插件开关发的是 `provider=group.provider`（新行名）+ `entryId=include:<新行>`（`SkillsPage.tsx:126-136`），**走不到** `provider='dsh-design-system' + enabled:false` 这条拒绝分支。
- 唯一会撞上的是「旧页面缓存/直接调 API」的客户端；此时给 409 + 中文原因（明说「要关请直接对 harness-shell 操作」），比静默关掉整个驾驶舱正确。
- 保留记录上的「恢复」按钮**能点通**（这是开发没在真实装配里验过的一条，我补了）：
  ```
  B 关设计系统 status=409 code=legacy-shell-conflict
  B2 拒绝后 state rows 不变
  C 恢复保留记录 status=200 application=applied migrated=true resolved={"provider":"harness-shell","entryId":"include:harness-shell"}
  C2 恢复后 state rows=["harness-memory|..."]        ← dsh-design-system 记录已清除
  C3 恢复后 harness-shell 行 enabled=true
  ```
  即「harness-shell 本来就开着时再启用它」DSH 插件管理器回 `applied`，不会 409 卡死（开发者的单测里 `setPluginEnabled` 是 mock 的，这条只有实测能证）。

**结论：没问题。**

## 3. 恢复（旧 provider / 新 provider 两种）、重启保持、回退（卸新装旧）

演练（我自己跑，`--keep-iso`，46 PASS / 0 FAIL，`exit=0`）：

```
PASS N4 重启保持：harness-memory 记录还在（旧 dsh-horon 不复活），设计系统冲突记录也还在 — rows=["harness-memory","dsh-design-system"]
PASS N5 恢复可用：对旧 provider（dsh-horon/旧 entryId）点恢复 → 200 且 harness-memory 与旧记录都清除 — toggle=200 {"provider":"harness-memory","entryId":"include:harness-memory"} rows=["dsh-design-system"]
PASS N6 回退输入：新装配再关一次 harness-memory，state 里留下 harness-* 记录 — toggle=200 rows=["dsh-design-system","harness-memory"]
PASS R1 回退装配：旧八包重新装上、dsh-harness 已卸掉 — bundles=10 deps=8
PASS R2 回退：旧开关仍是原记录（dsh-design-system 原样），新写入的 harness-memory 记录被忽略但保留 — api rows=["dsh-design-system","harness-memory"]
PASS R3 回退：旧数据可读 — left=200 presets=200 arch=200 horon=200
PASS R4 回退：旧装配能恢复旧开关（dsh-design-system 记录清除），新记录不被动 — toggle=200 rows=["harness-memory"]
PASS R6 回退实例已停、端口释放 — port 13284
结果：46 PASS / 0 FAIL
```

我自己的实测补了两条演练没覆盖的形状：

```
D  恢复 dsh-horon（旧 provider）→ 200 application=applied resolved={"provider":"harness-memory","entryId":"include:harness-memory"}
D2 恢复后 state rows=[]
D3 用旧 provider 关 → 200 resolved={"provider":"harness-memory",...}（落的是新 provider 记录）
E1 重启后 catalogRows=["harness-memory|include:harness-memory"]
E2 重启后没有旧 provider 复活=true
E3 重启后 state rows=["harness-memory|include:harness-memory|dsh-harness/memory|pending=false"]
```

**结论：没问题。**

## 4. `check-migration.mjs`：固定旧基线、非法 ref、种子、断言真假、合并进 main 后能否跑

**默认 ref 固定为 63ba330，不再用 main**：

```
$ grep -n "MIGRATION_OLD_REF ?? " tools/release/check-migration.mjs
64:let OLD_REF = process.env.MIGRATION_OLD_REF ?? '63ba330'
$ grep -n "git archive" tools/release/check-migration.mjs
190:  ... git -C "${ROOT}" archive "${OLD_REF}:packages/${pkg.dir}" | tar -x ...
```
脚本里没有任何把 `main` 当 ref 的地方（`main` 只出现在注释里解释为什么固定 ref）。

**`--old-ref` 非法给干净报错**（不是栈）：

```
===== --old-ref deadbeef
check-migration failed: --old-ref deadbeef 不是一个可解析的提交（致命错误：Not a valid object name deadbeef^{commit}）
exit=1
===== --old-ref nosuchref
check-migration failed: --old-ref nosuchref 不是一个可解析的提交（...）
exit=1
===== --help
用法：node tools/release/check-migration.mjs [--old-ref 63ba330] [--reverse left-panel|context-domains|archify|memory|credentials|legacy] [--keep-iso] [--skip-pack]
```

**「ref 指向没有 `packages/dsh-horon` 的提交」**：我查的 5 个关键提交（`7fcfd14` / `84004e7` / `787e0ba` / `93657a9` / `562826a`）里，含 `packages/dsh-cockpit` 的都同时含 `dsh-horon`（八包是一起导入的），所以我造了一个合成提交（`63ba330` 的树去掉 `packages/dsh-horon`，只在检查克隆的对象库里，无分支/无工作区改动，跑完 `git prune` 清掉）：

```
check-migration failed: 取旧包源码失败（01604b371e077385673fa4eb9b994859354bb075:packages/dsh-horon）：致命错误：不是一个有效的对象名...
exit=1
```
干净报错、在装任何包之前就退出。**但**校验本身只查 `packages/dsh-cockpit`：`--old-ref 84004e7`（八包都在、但不是基线）会通过校验、一路跑到演练后段才炸 5 条（`N2/N4/R2/R3/R4`，`exit=1`）。见文末限定条件 3。

**种子真含旧 `disabledPlugins`/`providerPlugins`**：`seedData()` 里写了（`check-migration.mjs:236-246`），而且 `O13` 更狠——让**旧装配自己**按旧 API 落记录：
```
PASS O13 旧装配按旧 provider/旧 entryId 落开关与手工绑定（迁移的输入） — toggle=200/200 link=200 providers=["dsh-horon","dsh-design-system"] links={"dsh-horon":"include:dsh-horon"}
   迁移前 state.json：
     disabled: provider=dsh-horon entryId=include:dsh-horon moduleName=dsh-horon
     disabled: provider=dsh-design-system entryId=include:dsh-design-system moduleName=dsh-design-system
     link: dsh-horon → include:dsh-horon
```
这是真种子，不是空数组（复核报告 G3 指出的原缺陷已修）。

**N1–N5 / R1–R6 断言是否真**：逐条读了断言体，都是拿真实 HTTP 响应 + 磁盘 `state.json` 做判断（不是 grep 文本/看退出码/看文件存在）。反向验证我自己做了两种，都红：

```
===== 反向 1：清空 LEGACY_ROW_ALIASES
ℹ tests 14 / pass 4 / fail 10（别名、解析不到、合并、绑定、写回、恢复、409、link 接口全红）
===== 反向 2：只关设计系统时改成迁 harness-shell（顺手关驾驶舱）
✖ 冲突：只关设计系统 → 保留原记录 + conflicts，绝不关掉整个驾驶舱
✖ 写回：catalog 读取时解析并落盘（重启后不反复回迁）
✖ 回退：卸新装旧后旧代码原样读...
ℹ tests 14 / pass 11 / fail 3
还原后 git status: 0
```
反向 2 是我加的：它证明「绝不因为单独关设计系统就关掉整个驾驶舱」这条**有真断言守着**，不是靠注释。开发者自己那条整轮反向（`--reverse` 清空旧记录 + 删映射 → 41 PASS / 5 FAIL，`N5` 复现复核报告里的 `toggle=409`）我也核了它的日志在 m1 工作树里，数字与 RESULT 一致。

**合并进 main 后是否仍能跑**：`main` 现在还是 63ba330（旧八包在），合并后 `main` 上没有 `packages/dsh-*`，脚本已完全不吃 `main`（见上）。我在合并态 HEAD `dfe7316` 上跑通 46 PASS；用「旧基线缺一个包」的合成提交验证了失败路径有说明。

**结论：没问题**（两条限定见文末）。

## 5. 文档 `docs/migration-from-eight-plugins.md`「旧开关与手工绑定」与实现一致

逐项对：

| 文档说法 | 实现 | 一致 |
| --- | --- | --- |
| 别名表 8 行、`entryId=include:<行 id>` | `legacy.ts` `LEGACY_ROW_ALIASES` + 生成物行 id | ✅（§1 实测） |
| 能解析 → 换 provider/entryId/moduleName，`at` 保留 | `migratedRow()` | ✅ |
| 解析不到 → 原样保留 + `/catalog` 的 `warnings`（`{provider, code, reason, target}`） | `resolveOne()` / `legacy-unresolved` | ✅（§1 实测） |
| 已有新记录 → 旧记录丢掉，不留两条 | `seen`/`existing` 去重 | ✅（`CASE dedupe`） |
| 两个都关 → 一条 `harness-shell`，`at` 取较晚，warning `legacy-shell-merged` | `resolveShellPair()` `Math.max` | ✅（§2 实测，`at=1710000005000`） |
| 只关设计系统 → 保留原记录 + `conflicts`「驾驶舱不会被自动关闭」 | `keepDesignSystemOnly()` | ✅（§2 实测） |
| 只关驾驶舱 → 迁 `harness-shell` + `legacy-cockpit-merged` | `migrateCockpitOnly()` | ✅（§2 实测） |
| 直接关 `dsh-design-system` → `409 legacy-shell-conflict` | `resolveToggleTarget()` + `skills.ts` | ✅（§2 实测） |
| 恢复：旧 provider 与新行都能用，成功后按两种 provider 一起清记录 | `skills.ts` `same = new Set([provider, target.provider])` | ✅（§3 实测） |
| 重启保持、旧记录不「回迁」 | 写回持久化 + `changed=false` 幂等 | ✅（§3 实测） |
| 回退：`harness-*` 记录不主动删，旧装配原样保留、忽略未知 provider | 旧代码 `resolveOne` 对未知 provider 原样保留 | ✅（R2 实测） |
| profile `disabled` 决定行加不加载（优先），`state.json` 只记「是我关的」；被 profile 覆盖 → `409 plugin-toggle-overridden` | `skills.ts` 对 `application==='overridden'` 回 409 | ✅（代码一致） |

**结论：一致。**

## 6. 门禁（合并态 `dfe7316`，我自己跑）

| 门禁 | 结果 |
| --- | --- |
| `nx run mod-context-domains:verify --skip-nx-cache` | `tests 154 / pass 154 / fail 0 / skipped 0`，`exit=0` |
| `nx run dsh-harness:manifest:check` | `exit=0` |
| `nx run dsh-api:inventory:check` | `exit=0` |
| `nx run contract-guard:verify` | `exit=0` |
| `nx run workspace-tools:deps` | `exit=0` |
| `eslint modules` | `exit=0`；**并做了假检查探针**：塞一个 `import '@xirizhi/dsh-mobile-plugin'` 到 `modules/context-domains/src/host/__probe-lint.ts` → 报 2 个 error（`@nx/enforce-module-boundaries` + `no-restricted-imports`），删掉后恢复 0 输出。**这条门禁不是空转** |
| 设计三件（`lint --all --fail` / `baseline --check` / `tokens audit`） | `baselineTotal 0 / currentTotal 0`；`对比度 66/66`；`Token 审计通过`；`exit=0` |
| `pnpm -s agent:verify` | `OK`，`7/7 门禁`，`9 个包 1224 tests / 0 fail / 0 skip`；`mod-context-domains 154 · 基线 134，+20` |

`eslint` 说明：探针第一次用 `import 'dsh-horon'` 没报错——不是门禁假，而是 `tools/eslint.boundaries.config.mjs:13-15` 的旧包禁列在 ME4 之后只剩 `@xirizhi/dsh-mobile-plugin`（`dsh-horon` 已删）。换在列的包名后立刻报错。

## 7. 测试与脚本的「假检查」审查

- `check-migration.mjs`：`check()` 的断言全部基于真实 HTTP 响应 / 磁盘 JSON / 浏览器结果；`fatal` 会让 `passed=false`；失败会保留隔离目录并 `exit=1`。唯一的 `|| true`/`.catch(() => {})` 是写 `migration-summary.txt` 的兜底（`:929`），与判定无关。
- 新测试（`test/legacy-migration.test.mjs` 14 条、`legacy-copy.test.mjs` 4 条、页面 +2 条）：无 `skip`/`todo`，无 `assert.ok(x)` 这类宽断言（grep 结果为空）；断言都是 `deepEqual`/`equal`/`match` 对具体值。`setPluginEnabled` 在单测里是 mock——真实插件管理器那一层由演练 + 我的实测补上（§2 的 C 条）。
- 测试隔离：`_http-harness.mjs:10-18` 用 `mkdtempSync(tmpdir())` 并恢复 `DSH_HOME`；新测试里没有碰 `~/.dsh` / `~/.horon` 的路径（grep 命中的 `.horon` 全是 `OLD_ROWS.horon` 变量名）。
- 测试数：134 → 154（+20），与基线文件（`tools/baseline/record.mjs:77` 记 134）和 `agent:verify` 的「+20」对得上；基线 JSON 未重录（归主会话/K1，开发者已在 BLOCKED 写明）。

## 8. 残留核对

```
git status: 0
ss 13284-13287：没有监听（13080 是用户自己的 GUI，pid 3401426，与本次检查无关）
我的 dsh 进程：无（pgrep -af "check-migration|probe-live|probe-legacy|dsh web" 为空）
iso 目录：已清空（演练用 --keep-iso 后由脚本删除）
合成提交对象：git prune --expire=now 已清
```
我启动的所有 DSH 都经 `tools/release/lib/drill.mjs` 的 `childEnv()`（`assertIsolated` 拒绝非 `/home/xirizhi/work/tmp/` 的 `DSH_HOME`/`HOME`），没有用默认 `DSH_HOME` 起过任何进程。

---

## 给主会话的建议（每条一句，必须遵守）

1. **合并态要跑 `release:migration-check` 前先备好 `modules/memory/horon-src`**（`node tools/harness-manifest/assemble-horon.mjs`，或流水线里 checkout 锁定 commit）：H1 之后 pack 缺它会直接失败，M1 的 worklog 没写这条。
2. **把演练与 `agent:verify` 的原始日志入库**（`evidence/migration.log`、`migration-reverse-*.log`、`agent-verify.log`）：RESULT 引用了这些路径，但 `dfe7316` 的树里没有（只在 `wp/m1` 工作树里）。
3. **`--old-ref` 的校验再收紧一点**：除了 `packages/dsh-cockpit`，把八个 `packages/dsh-*` 目录都查一遍（或直接要求是 `63ba330`），否则任意含 cockpit 的提交会通过校验、跑到一半才炸（我实测 `84004e7` → 5 FAIL）。
4. **文档/结论沿用「profile 优先」口径**：`state.json` 只记「是我关的」，旧 profile 行上的 `disabled: true` 要手工搬到 `harness-*` 行——这条不是迁移脚本能代劳的，别在后续包误写成「自动搬」。
5. **两处小瑕疵可留待后续包顺手处理**（不影响本包验收）：① `dedupeNotes` 按 `code:provider` 去重，同一 provider 的「开关解析不到」与「绑定解析不到」两条 warning 会被合成一条（数据都保留，只是提示少一条）；② `migrateLegacyState` 的解析在 `store.mutate` 之外算，写回整表覆盖，理论上会盖掉并发 toggle 写入的记录（窗口很窄）。
