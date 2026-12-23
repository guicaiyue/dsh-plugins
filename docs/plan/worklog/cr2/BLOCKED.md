# CR2 · BLOCKED（没有硬阻塞；以下是交给主会话裁决/收尾的清单与偏差说明）

> **第二轮（检查退回 5 条 + 1 条顺带）**：已合并 `refactor/harness`（主线含 ME4 删 `dsh-horon`、基线 9 包 1179、
> K13 17 条/12 页）后逐条修完，详见 `RESULT.md`「CR2 返修」段。本轮没有新增阻塞；仍然留给主会话的只有下面几条。

## 本轮（返修）交给主会话的

1. **`tools/baseline/**` 未动**（按指示主会话重录）。合并主线后 `record.mjs` 是 ME4 的 **9 包 1179** 口径；
   本轮返修后实际数：`mod-credentials` **143 → 146**（+3：`page-core` 4→5、`module` 2→3、`client-selfcheck` 14→15）、
   `dsh-harness` **31 → 32**（+1：`tools/harness-manifest/test` 加一条 disableRows 快门禁用例，它随 `dsh-harness:test` 跑），
   其余 7 包不变 → 新合计应为 **1183**（1179 + 4）。请主会话重录 `verify-baseline.json`（并同步 `record.mjs` 的
   `EXPECTED`/`EXPECTED_TOTALS` 与注释）。
2. **`libs/kernel/src/**` 未改**（归主会话）。**en 标签不需要改**：`libs/kernel/src/locale.ts:48` 已有
   `'page.credentials-vaultwarden.title': text('凭证库', 'Credential vault')`，驾驶舱
   `modules/shell/src/client/cockpit/registry.ts` 的 `createPageTitleLookup` 把 `page.*.title` 注册进
   `dsh-harness:pages`，入口 `packages/dsh-harness/src/client/entry/labels.ts:24` 的 `createPageLabeler` 绑定同一命名空间。
   真实隔离 DSH 实测（`docs/plan/worklog/cr2/en-probe.mjs`）：en-US 下 tab 是 `Credential vault`、凭证库页全英文、
   0 console error。**检查报告 L5/§一 的「en 下标签不再本地化」这一句不成立**（它按 `module.json` 的单语 `label` 静态
   推断）。仍存在的一般限制：新加页面若忘了往 `KERNEL_MESSAGES`（`locale.ts` 第 28–52 行的表）加
   `page.<key>.title`，en 下会退回清单里的中文 label（不崩，只是不本地化）——已写进 `modules/credentials/README.md`
   「已知限制」。
3. **`tools/agent/README.md:209`** 的示例路径仍指已删旧包（`tools/agent/**` 归主会话）——上一轮已提，未改。
4. **`docs/plan/checks/cr2/**` 未改**（检查报告与探针属于检查，不改写它；我的修复与反驳都写在 `RESULT.md`）。


按 M2-RULES 的口径，这里只列「我按任务书不能改 / 留给主会话」的条目与如实记录的偏差；工作包本身没有卡住的验收项。

## 1. `pnpm agent:verify` 的 `verify-target-missing: dsh-credentials-vaultwarden`（等主会话重录）

- 事实：`pnpm agent:verify` → **FAIL**，7 道门禁 6 道通过；唯一错误是
  `[verify-target-missing] (nx-verify) dsh-credentials-vaultwarden: 在验证范围内，但 Nx 找不到它的 verify target`。
- 原因：`tools/baseline/verify-baseline.json` 仍是主会话录的旧口径（`packageOrder` 含 CR2 已删的旧包、10 包 1620），
  agent 的 `nx-verify` 按这份 `packageOrder` 定验证范围。CR2 任务书明确「不要跑 `record.mjs` 重录
  `verify-baseline.json`（主会话重录）」，所以这里**没动**它。
- 已改：`tools/baseline/record.mjs` 的 `PACKAGES`（删 `dsh-credentials-vaultwarden`、EXPECTED 删 110、
  `mod-credentials` 124→143、`dsh-harness` 30→31、`EXPECTED_TOTALS` 1620→**1530**）与 `tools/baseline/README.md` 同步。
- 实际跑数（`nx-verify` 那一跑，不是基线文件）：
  `dsh-horon 360 / kernel 104 / dsh-harness 31 / ui 13 / mod-shell 84 / mod-context-domains 134 /
  mod-archify 238 / mod-distribution 49 / mod-memory 374 / mod-credentials 143` = **1530**（0 fail / 0 skip）。
- 请主会话：`node tools/baseline/record.mjs` 重录 `verify-baseline.json` 后复跑 `pnpm agent:verify`。

## 2. `tools/agent/README.md:209` 的示例命令仍指已删旧包（`tools/agent/**` 归主会话，未改）

- `node -e "const f='packages/dsh-credentials-vaultwarden/package.json';…"` 是演示「删掉某包 scripts.verify
  会触发 verify-target-missing」的示例；旧包已删，示例路径已不存在。建议改成 `packages/dsh-horon/package.json`
  （或 `modules/memory/package.json` 之类的现役包）。

## 3. 任务书与实现的措辞偏差：「默认关」的落地口径（已按实现写进文档/页面，未改门面语义）

- CR2 任务书/CR1 说明里有一句「配了 `serverUrl`/`account`/`password` 才切过去」。
- CR1 实现（`facade.ts` 的 `ready()`/`switchBackend()`）实际只看 `backend` 字段（默认 `local`）：
  **只配三个连接字段不写 `backend: vaultwarden` 不会切后端**。
- CR2 没有改门面语义（改它超出「页面与收尾」、会动 CR1 冻结的 124 条测试口径）。落地口径写成可验收形式：
  **`backend` 默认 `local`；切到 `vaultwarden` 要 `backend: vaultwarden` 且 `serverUrl`/`account`/`password` 三字段齐全**；
  已写进 `modules/credentials/{README,AGENTS}.md`、根 `README.md`、`module.json` description、页面文案
  （`backendOffTitle`/`backendOffHint` + 连接设置的「后端」行）。
- 因此 K13 用户层补丁比 CR2 第 4 条的字面多写了一个 `backend: vaultwarden`（否则假 Vaultwarden 不会被使用）。
  两条新 K13 测试与 `check-isolated` 都按这个口径断言。

## 4. 切线

- **`modules/memory/test/pages-contract.test.mjs`**：一条把驾驶舱页面清单写死成 9 页的断言（注释里就写着「K13 基线」），
  CR2 把凭证库页（order 30）加进模块清单后必须同步成 10 页 —— 这是同步不是放宽：K13 的 `baseline.json`
  本来就有 `credentials-vaultwarden` 那一页，新清单顺序与它逐项一致。改法：期望数组插入
  `credentials-vaultwarden`（在 `horon-maintenance` 前，同 order 按 key 排序）+ 文案改「十个驾驶舱页」。
  除此之外没动任何旧断言。
- **`modules/shell/src/client/cockpit/pages.ts:8`**：注释里举的旧插件例子含 `dsh-credentials-vaultwarden`，改成
  「现役只剩 `dsh-horon`；凭证库页 CR2 起改由模块清单提供」（纯注释，无逻辑改动）。
- **`modules/credentials/project.json`**：`test` 目标加了 `dependsOn: ["dsh-harness:build"]` 与 `dist/{client.js,
  client.CredentialsPage.js}` 输入 —— 页面测试要读构建产物（否则干净 checkout 跑 `mod-credentials:verify` 会红，
  Nx 缓存也会漏掉 dist 变化）。对照 `modules/distribution/project.json` 的写法。
- **`modules/credentials/module.json` 的 `disableRows`**：给生成器加了清单能力（新字段），
  同步改了 `tools/harness-manifest/{lib.mjs,module.schema.json,README.md,test/manifest.test.mjs}`；
  `tools/harness-manifest/test` 加 1 条用例（所以 `dsh-harness` 基线 30 → 31，已在 record.mjs/README 写明）。
- **`modules/credentials/src/host/index.ts`**：CR1 只搬了 `registerStateRoute`/`page-api` 的函数但没接线；
  CR2 补了接线（`if (typeof ctx.inject === 'function') registerStateRoute(ctx, createPageCore({ facade }), logger)`）
  —— 不接线的话删掉旧包后 `/api/credentials-vaultwarden/*` 没人注册，页面与 K13 都会红。假 ctx（无 `inject`）跳过，
  保持 `credentials.facade.test.mjs` 的 `disposers.length === 2` 断言不变。
- **`modules/credentials/src/host/{dsh-modules.ts,self-check.ts}` + `test/credentials.self-check.test.mjs`**：
  门面自检改为读 DSH 运行时自带那份 `@deepseek-ai/dsh-credentials` 声明（`resolveDshCredentialsDeclaration()`），
  不用工作树 `node_modules` 顶层 hoist 的 `0.1.1-rc.2`；`resolveRoots()` 让显式环境变量（`DSH_MODULE_ROOT` /
  `DSH_ENTRY` / `DSH_BIN`）排在 `process.argv[1]` 前面；测试用 `DSH_BIN`（或 `K13_DSH_BIN`，默认
  `/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js`）指定本机 DSH 安装，并钉住
  「与 DSH 同版本、不是 hoist 那份」。

## 5. 如实记录的行为/边界（不是缺陷，不需要改）

- 页面「只有 `/state` 读取失败、列表读取成功且为空」时仍显示空态（`emptyTitle`）+ 顶部状态错误横幅 —— **与旧包行为一致**；
  页面错误态测试覆盖了「state 失败但列表有数据」与「state+列表都失败」两种（都不显示空态）。
- `test/mock-vault.mjs` 在 CR1 已搬进 `modules/credentials/test/`（import 指向 `src/host/lib/*.ts`），K13 的
  `start-dsh.mjs` 现在从这里读它；旧包那份随包删除。
- 旧包随删的文档性内容（`docs/market/*.yml`、`docs/requirements-change*.md`、`docs/screenshots/*.png`、`assets/icon-180.png`、
  `icon.svg`、`locale/{en,zh}.json`、`LICENSE`、`scripts/syntax-check.mjs`、`test/pack.test.mjs`、
  `test/integration.*.mjs`）见 `docs/plan/worklog/cr2/mech.md`；旧包内容在 git 历史（`HEAD~2` 之前）可查。
- `tools/design/test/extract.test.mjs` 的 discover 期望清单在 HEAD 上本就有缺（CR1/ME2 新文件未录，非 CI 门禁），
  mech 只删了旧包那一行、未重录整份。
- 页面/样式保留旧 `.dsh-cv-*` 类名与宿主 `--dsw-alias-*` token（设计 lint `--all --fail` 与 `baseline --check` 均 0 条）。
