# SH5 检查报告

**总判断：要加限定条件（外壳收尾的核心结论都站得住——三个旧包目录/Nx 项目/现役依赖确实删干净，K13 在副本里独立复现 13 passed 且改坏 baseline selector 会红，契约守卫 41 条与 17 条 source 搬迁逐条核过（value/match 一字未变），`tokens audit` 改坏 `libs/ui` 对比度会红，设计三件与 104 条测试全过，接着主会话的重录后基线是 9 包 1035；但开发「锁文件不用改」不成立：`wp/sh5` 的 `pnpm-lock.yaml` 还留着三个已删包的 importer、缺 `libs/ui` importer，合入树里这处改动至今仍是未提交的 `M pnpm-lock.yaml`；另有主会话地界的 `model:design` 会重建已删目录、`nx.json` 的 `lint:design` inputs 会让设计改动命中旧缓存（实测 8/8 缓存命中）、`tools/harness-manifest/check-isolated.mjs` 已坏、`tools/baseline/README.md` 仍是 8 旧包/1133 口径；设计包旧 verify 里的 `kit-types --check` / `spec validate` / `syntax-check` 三条检查删除后没有接进任何门禁；K13 的 10 页基线是靠用户层补丁关掉 `harness-memory` 页取得的，不是默认装配）。**

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/sh5`（分支 `wp/sh5`，被检查代码 HEAD `54e1ef0`；代码提交 `fcf424a`→`1e992b0`→`40d2e4b`→`7c55a74`→`8e6174c`，父 `30565fd`）。我没有写过这些代码；开发的文件一个字节没改（我的提交只含 `docs/plan/checks/sh5/**`）。所有「我跑的输出」来自 `bash docs/plan/checks/sh5/check/run-check.sh`（完整输出 `check/last-run.txt`，最后一次 **49 PASS / 4 FAIL / 13 GAP**，4 个 FAIL 是同一根因：锁文件）。环境：端口 **13205**，隔离在 `/home/xirizhi/work/tmp/2026-12-23/chk-sh5/`（`iso/` + 副本 `repo/`），所有改坏/还原都在副本里做。主会话「合入树 7/7」「13203 跑 Playwright 13 passed」我没有在别人的工作树里重跑；我在副本独立复现了 13 passed 与 wp/sh5 的 `agent:verify` 失败原因，并只读核对了 lead 树的重录 JSON 与 `verify-run.log`。

---

## 一、限定条件（按重要度）

| # | 条件 | 证据 |
| --- | --- | --- |
| L1 | **「锁文件不用改」不成立（FAIL ×4）。** `wp/sh5` 的 `pnpm-lock.yaml` 仍有 `packages/dsh-cockpit: {}`（:487）、`packages/dsh-design-system: {}`（:513）、`packages/dsh-leftpanel: {}`（:519），且没有 `libs/ui` importer。副本里跑**任意一次 pnpm 命令**，pnpm 就把锁文件同步成「+`libs/ui: {}`、−3 个死 importer」。**合入树（`worktrees/dsh-plugins/lead`）里这处改动至今是未提交的 `M pnpm-lock.yaml`**，主会话必须提交它，否则随时被下一次 `pnpm install` 重写。 | `check/last-run.txt` §2；`git -C /home/xirizhi/work/worktrees/dsh-plugins/lead status --porcelain` → ` M pnpm-lock.yaml`；该 diff 与副本同步 diff 逐行相同 |
| L2 | **根 `model:design` 会复活已删目录，且 BLOCKED 的描述不对。** 实跑 `node tools/design/cli.mjs model --out packages/dsh-design-system/design/model.json` → **exit 0**，并新建出 `packages/dsh-design-system/design/model.json`（BLOCKED 写的是「会写进不存在的路径/报错」）。**必须现在修**（主会话地界）：改成 `--out libs/ui/design/model.json`（`model` 默认值已经是它）或直接去掉 `--out`。`package.json` 的 `description` 也还列着三个旧包。 | `check/last-run.txt` §7；`package.json:5,23` |
| L3 | **`nx.json` 的 `lint:design` inputs 指已删包 → 设计改动命中旧缓存（实测）。** 副本冷跑一次 `lint:design`，再把 `libs/ui/design/designs/stone.json` 的对比度改坏，重跑 `pnpm -s nx run-many -t lint:design` → **8/8 任务 `existing outputs match the cache`**（exit 0），即只改 `libs/ui/design/**` 时 `lint:design` 不重算。**必须现在修**（主会话）：inputs 换成 `{workspaceRoot}/libs/ui/design/**` 与 `{workspaceRoot}/libs/ui/spec/kit.css`。 | `check/last-run.txt` §7；`nx.json:81-82` |
| L4 | **两处开发没列进 BLOCKED 的遗留：** ① `tools/harness-manifest/check-isolated.mjs` 仍 `plugin add packages/dsh-cockpit`（已删），且预期 `--dump-config` 只有 3 行（`dsh-harness` / `dsh-harness/memory` / `dsh-harness/shell`；现在是 4 行，多 `harness-leftpanel`）——它被 `tools/harness-manifest/README.md` 和 `packages/dsh-harness/README.md:78,81` 当作隔离验证命令，现在跑到第 1 步就会失败；② `tools/baseline/README.md` 仍写「八个旧包」「1133」和含已删包的命令示例。 | `check/last-run.txt` §7；`tools/harness-manifest/check-isolated.mjs:23,227-228,246`；`tools/baseline/README.md:1,5,20,33,49,63` |
| L5 | **设计包旧 verify 的 3 条检查消失且没接进新门禁。** 旧 `packages/dsh-design-system/package.json` 的 `verify` = `syntax-check.mjs` + `build --check` + `kit-types --check` + `cli.mjs spec validate` + `node --test test/*.mjs`；现在 `ui:verify` = typecheck + 13 条 `libs/ui/test` + `build --check`。被搬来的 `scripts/spec.mjs`（1550 行）**没有任何测试、也没有任何门禁**；`kit-types --check`、`spec validate`、`syntax-check` 目前手动跑全 exit 0（我跑了），但 `libs/ui/README.md` 已写明「都不在 `ui:verify` 的门禁里」——这是如实记录，但不在 BLOCKED 里。 | `check/last-run.txt` §4；`git show 30565fd:packages/dsh-design-system/package.json`；`libs/ui/project.json`；`libs/ui/README.md` 命令段 |
| L6 | **K13 的 10 页基线 = 默认装配减去 memory 页。** 装上 `dsh-harness` 默认会多出 `harness-memory`（标签 Memory，order 91），所以 `start-dsh.mjs` 在隔离 profile 的用户层写 `- id: harness-memory / disabled: true`；页面测试因此不覆盖 memory 页，默认安装界面是 11 个标签。主会话重录页面基线时要决定：把 memory 页纳入基线并去掉补丁，或在基线文档里写明「基线=默认装配减 memory」。 | `check/last-run.txt` §6；`modules/memory/module.json`；`packages/dsh-harness/tests/pages/start-dsh.mjs` 的 `writeProfileConfig`；dev 的 PROGRESS 关键决定 1 |
| L7 | **契约守卫的 `value` 字段不参与判定；5 条 mutable 的声明行不含值。** 只改 `identifiers.json` 的 `value`（`match`/`source` 不动）→ `check.mjs` 仍 PASS（任务书建议的「改 value 应红」不成立；真正咬住的是 `match` 正则 + 声明行）。3 条 mutable `package.*` 现在指 `packages/dsh-harness/package.json:2`（那行是 `"name": "dsh-harness"`，不含旧包名），`settings.design-system.theme-item` 指 `DesignSystemPage.tsx:108`（无 `dsh-design-theme`），`skill-provider.design-system` 指 `skill.ts:21`（现在是 `harness-shell`）——`check.mjs` 只把 mutable 打印成「来源已移动」，**immutable 41 条全部真实声明，没有漏**。 | `check/last-run.txt` §3；`identifiers.json` mutable 组 |
| L8 | **开发列的 4 条遗留判定：** ①根 `model:design`→**必须现在修（主会话）**（见 L2）；②`nx.json` lint:design inputs→**必须现在修（主会话）**（见 L3）；③`dsh-plugin-updater/lib/config.js` 的 `DEFAULT_MANAGED` 仍列 3 个已删包→**交给 DS1**（新模块 `modules/distribution` 的受管清单按 DS1 只留本包；旧包 3 条死项随旧包删除，DS1 地界里旧包只读）；④`dsh-horon/scripts/sync-design-system.mjs` 的 `SOURCE` 仍指已删包→**交给 horon 模块包**（它被 `scripts/verify.mjs` 以 `--check` 调用，但源不存在时打印「skipping sync check」并 **exit 0**，所以 `dsh-horon:verify` 仍 360 过，`web/design-system.css` 从此不会随 `libs/ui` 更新——别把这当健康）。 | `check/last-run.txt` §7；`packages/dsh-horon/scripts/sync-design-system.mjs:20,36-39`；`packages/dsh-horon/scripts/verify.mjs:139` |

站得住的部分（详见第三节）：三个旧包目录、Nx 项目（22 个项目无旧包）、`pnpm-workspace.yaml`、现役 import/require 与 `package.json` 依赖都干净；K13 在副本里 13 passed / exit 0、装包正是 `dsh-harness` + 五个旧包、改坏 baseline selector 红（3 failed）；`tokens audit` 真审计 `libs/ui`（改坏 stone 对比度 → exit 1 + `contrast-failure`，还原 66/66）；搬来 `libs/ui` 的 9 个 + 7 个 spec 文件与旧包**逐字节相同**；契约守卫 41 条 OK / `report.mjs --check` OK / 17 条 source 搬迁且 value/match/kind 一字未变；`tools/design` 104 条、设计三件、`ui:verify` 13、`mod-shell:verify` 84、`dsh-harness:verify` 30、`tools:test` 22、eslint 0、deps/dsh-compat/mobile-runtime 0；`record.mjs` PACKAGES 9 项、EXPECTED 合计 1035；合入树 `verify-baseline.json` 已是 9 包 1035；五个旧包在 `30565fd..HEAD` 零改动。

---

## 二、每个包都要做的三件事

### 1. 读脚本找假检查

| 检查点 | 判断 |
| --- | --- |
| `packages/dsh-harness/tests/pages/start-dsh.mjs` | 真起隔离 DSH：`assertIsolatedHome()` 无条件 `DSH_HOME=iso/home` 并让子进程回报；起 DSH 后读 `/proc/<pid>/environ` 核对；`buildHarnessStage()` 从**当前工作树**的 `modules/libs/dsh-harness` 拷到隔离 stage 构建（不写工作树，我跑完副本后追踪文件只见测试/基线改动）；真 `plugin add` 六个包并核对 profile bundles/link 目标。无 `|| true` 吞错；失败路径会停掉已起的进程。**真检查。** |
| `packages/dsh-harness/tests/pages/pages.spec.mjs` | 每条页面测试真点标签、`waitFor` 根元素、读运行期 key（localStorage `dsh-cockpit:active`）、断言宿主 `data-plugin`、0 未捕获异常、0 非白名单 console error、0 非白名单失败响应/网络失败。`classify()` 按 method+path+status 白名单，白名单之外的 console error 有「每失败请求配发一份 console error」预算；没有 skip/todo/`\|\| true`。反向改 selector → 红且点名。**真检查。** |
| `tools/contract-guard/check.mjs` | 用 `match` 正则校验声明行 + 全仓 `packages/modules/libs` 扫描；只有 immutable 失败会 exit 1；mutable/m4 只打印「来源已移动」。`value` 字段只用于打印/报告，不参与判定（L7）——这是设计限制，不是假绿。 |
| `tools/design/tokens.mjs` | `DESIGN_SYSTEM_DIR = libs/ui`，`audit` 直接 `buildModel(libs/ui)`；改坏 `libs/ui/design/designs/stone.json` 的 `text` → exit 1、`contrast-failure`；还原 66/66。**反向验证证明不是写死 66。** |
| `tools/design/test/*.mjs`（104 条） | 改的是路径（model.json 从旧包→`libs/ui`）与发现清单/array-CSS 样例。发现清单是**精确列表**（现 60 项，含 `modules/shell` 与 `entry/*`、去掉旧三包），不是放宽成子集；`array` 样例换成 `modules/shell/src/client/leftpanel/styles.ts` 并要求 `>20` 块。测试数仍 104、全过。 |
| `tools/baseline/record.mjs` | `PACKAGES` 9 项、`EXPECTED` 合计 1035，与合入树重录的 `verify-baseline.json` 逐包一致；但 `tools/baseline/README.md` 还是 8 旧包/1133（L4）。 |
| 搬来的作者侧脚本（`libs/ui/scripts/{spec,cli,kit-types,syntax-check}.mjs`） | 与旧包逐字节相同；只有 `spec.mjs` 被 `cli.mjs` import。**`cli.mjs`/`kit-types`/`syntax-check` 没有被任何 package.json/Nx target/CI 引用**（唯一引用在 `libs/ui/README` 的手动命令），所以是「搬来了但没接门禁」（L5）；手动跑 4 条都 exit 0。 |
| `tools/harness-manifest/check-isolated.mjs` | K6 的手工验证脚本，真起 DSH 13189，不是假检查；**但 SH5 后已过时到跑不起来**（L4）。不在任何 Nx target 里，所以门禁不受影响。 |
| `tools/agent/cli.mjs verify` | 从 `verify-baseline.json` 取范围；范围里包无 verify target 直接红 `verify-target-missing`（不绕过）。在 `wp/sh5` 实测只红 3 条、6/7 门禁过；合入树重录后主会话报 7/7。 |
| `modules/shell/test/shell.leftpanel.module.test.mjs` | 旧「旧包仍在」断言改成「三旧包目录不在 + K10 声明行指新家 + harness exports `./leftpanel`」；是**加强**不是放宽（原测试只查文件存在）。 |

### 2. 对照 SH5 任务书验收（我复核的）

| SH5 验收 | 我的复核 | 结论 |
| --- | --- | --- |
| 1. 三旧包目录不存在；`ls packages/` 只剩五旧包 + harness + mobile | `ls packages/` 11 项；`nx show projects` 22 个项目无旧包；无现役 import/依赖。**残留：锁文件 3 个死 importer、node_modules 3 个悬空软链（本机、不入库）** | 成立（锁文件不成立，L1） |
| 2. Playwright ≥13 passed、exit 0、十页仍在 | 副本（13205）红→绿：改 selector 3 failed / 10 passed，还原 13 passed / exit 0；装包正是六项；10 页 key/顺序/标签/选择器/白名单与删包前一致（只 `design-system` 的 plugin/source 变） | 成立（memory 页未覆盖，L6） |
| 3. contract-guard 41 条 exit 0；inventory write/check | `check.mjs` PASS 41、`report --check` OK、`contract-guard:verify` exit 0；`inventory --check` 106 uses / 50 names OK | 成立（`value` 不判定、5 条 mutable 声明行不含值，L7） |
| 4. 设计三件；ui/mod-shell/dsh-harness verify；tools:test；tools/design/test；eslint 0；deps 0；dsh-compat 0 | 我实跑：tokens 66/66、lint 0、baseline 0、model --check ok、`node --test tools/design/test` 104/0/0、`ui:verify` 13、`mod-shell:verify` 84、`dsh-harness:verify` 30、`tools:test` 22、eslint exit 0、deps exit 0、dsh-compat exit 0、mobile-runtime exit 0 | 成立（作者侧 3 条检查不在门禁，L5） |
| 5. 五旧包 verify 仍过（83/360/34/110/217）；agent:verify | 五旧包在 `30565fd..HEAD` **零改动**（故未重跑）；wp/sh5 的 `agent:verify` 实测 exit 1 且只有 3 条 `verify-target-missing`、6/7 门禁、1035 测试；合入树 `verify-baseline.json` 已重录 9 包 1035、`verify-run.log` 有 9 projects | 成立（wp/sh5 未重录是约定的现状；合入树已重录） |
| 6. 反向验证红→绿；端口释放 | 我另做三种：`libs/ui` 对比度坏→tokens 红/还原绿；baseline selector 坏→K13 红/还原绿；契约守卫 match/源码/不存在的 source 三种红/还原绿。端口 13205/13201/13203/13187/13189 全空；无残留进程 | 成立 |

### 3. 地界与提交

`git diff --name-only --diff-filter=ACMR 30565fd..8e6174c` 排除任务书允许的路径后**无输出**（旧路径出现的是 rename 的源）。唯一越界：`libs/dsh-api/{scripts/inventory.mjs,api-inventory.json,dsh-api.md}`（删掉已删包的排除项并重生成清单）——这是验收 3 `inventory:check` 必须的，开发在 PROGRESS「关键决定 6」已如实披露；M2-RULES 要求「最小改动并单独提交」，它并进了 `40d2e4b`，属于轻微流程偏差，不是功能问题。`docs/plan/worklog/sh5/**` 齐备（PROGRESS/BLOCKED/RESULT + evidence）。工作树除我的 `docs/plan/checks/sh5/` 外干净。

---

## 三、重点探测逐条

### 1. 删干净了没

```
$ ls packages/
devtools dsh-archify-projects dsh-context-domains dsh-credentials-vaultwarden dsh-harness
dsh-horon dsh-mobile-plugin dsh-plugin-updater protocol remote-engine test-fixtures
$ pnpm -s nx show projects   # 22 projects, 无旧三包
$ grep -rnE "(from|require\()\s*['\"](@xirizhi/dsh-leftpanel|dsh-cockpit|dsh-design-system)['\"]" packages modules libs tools apps → 无
$ grep -rn ... --include=package.json packages modules libs apps → 无
```

- 全仓 `grep` 旧包名：**1419 行 / 108 个非 `docs/plan` 文件**；其中 `docs/plan` 977 行（worklog 304、checks 611，历史）。逐条分类：源码里的 `dsh-cockpit:active` / `dsh-leftpanel:hidden|collection` / `dsh-design-system:design` / `data-dsh-*` 是**对外标识值**；`modules/shell/test` 与 `packages/dsh-*` 的测试是断言/夹具；README/AGENTS/SKILL 多已改成「SH5 已删」；`packages/dsh-harness/lib|dist` 是被 `.gitignore` 的旧构建产物；`packages/dsh-*/test` 与 `tools/agent/test`、`tools/mobile/test` 里的旧包名是合成夹具字符串（不读真实包）。
- **真实残留**（见 L1/L2/L3/L4/L8 与 §7）：`pnpm-lock.yaml`、`package.json`（description、model:design）、`nx.json`、`.github/CODEOWNERS`、`tools/harness-manifest/check-isolated.mjs`、`tools/baseline/README.md`、`tools/design/install-targets.mjs`、`docs/dsh-0.3-compat.md`、`packages/dsh-plugin-updater/lib/config.js`、`packages/dsh-horon/scripts/sync-design-system.mjs`、`libs/ui/design/ui-spec.json` 的 `ignore`（旧路径）、`libs/ui/scripts/{build,cli}.mjs` 注释、`.github/workflows/release.yml` 示例文字、`tools/eslint.boundaries.config.mjs` 的旧包清单、`libs/kernel/README.md` 的旧例子。
- 本机 `node_modules` 还有 3 个**悬空软链**（`dsh-cockpit`、`dsh-design-system`、`@xirizhi/dsh-leftpanel`），不入库，`pnpm install` 会清。

### 2. K13 页面测试是不是真

- `start-dsh.mjs` 的 `PACKAGES = ['dsh-harness','dsh-context-domains','dsh-horon','dsh-plugin-updater','dsh-credentials-vaultwarden','dsh-archify-projects']`；绿跑日志 `[k13] 已装现役装配：dsh-harness, dsh-context-domains, dsh-horon, @xirizhi/dsh-plugin-updater, @xirizhi/dsh-credentials-vaultwarden, dsh-archify-projects`。
- `baseline.json` 与 `30565fd` 对比：**10 页，只有 `design-system` 的 `plugin`（`dsh-design-system`→`dsh-harness`）与 `source`（→`modules/shell/module.json:22`）变了**；key/顺序/标签/selector/declaredOrder 与 `allowedFailures` 逐条相同。`modules/shell/module.json:22` 确实是 `"key": "design-system"`。`page-catalog.mjs` 同步；测试 1 断言两处逐条相等。
- 白名单：**条目仍是 2 条**（`GET /dsh-horon/_dsh/graph 503`、`GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli 404`，与删包前逐字相同）；命中 **4 条 = 2 页 ×（1 失败响应 + 1 条资源 console error）**——`classify()` 的预算配对，不是新增放行。与 K13 上一轮检查记录的「白名单命中 4」一致。
- `writeProfileConfig()` 在隔离 profile 用户层写 `- id: harness-memory / disabled: true`；`modules/memory/module.json` 确实有页面 `harness-memory`（label Memory，order 91），默认安装会成第 11 个标签。理由成立，代价是 memory 页不被页面测试覆盖（L6）。
- 反向（我自己做）：把 baseline `design-system` 的 selector 改成 `.dsg-root[data-dsh-design-system-CHECK]` → `3 failed / 10 passed (2.0m)`，失败在「页面目录不一致」「页面可打开：设计系统（Timeout 15000ms）」「汇总缺页」；`git checkout` 还原 → `13 passed (1.7m)`、exit 0、端口 13205 空闲。

### 3. 契约守卫

- 新旧 `identifiers.json` 逐条：`value` / `match` / `kind` / `immutable` / `why` **全部未变**；`source` 变更 **17** 条（与开发说明一致）。immutable 41 条的声明文件都存在、声明行都匹配 `match`；抽查 12 条声明行原文，全是真声明（常量/JSON key/SKILL frontmatter/`setAttribute`），不是碰巧出现。
- 5 条 mutable 的声明行不含值（L7），`check.mjs` 把 mutable 打印成「允许变更/来源已移动」；**mutable/m4 不参与失败判定**，所以「指向不存在文件」只有 immutable 会被抓到——我实测：immutable 的 `source.file` 指到不存在文件 → exit 1（「声明源码文件不存在」）。
- 反向：改 `match` → 红并点名 `storage.cockpit.active`；改源码常量 `'dsh-cockpit:active'`→`'dsh-cockpit:active-CHECK'` → 红并点名声明行；改 `value` 一个字 → **仍 PASS**（L7）。
- `docs/contracts/external-identifiers.md` 与 JSON 一致：`node tools/contract-guard/report.mjs --check` → 已同步（41+14+8=63）。`pnpm -s nx run contract-guard:verify --skip-nx-cache` → exit 0。

### 4. 设计工具链

- `tokens.mjs` 的 `DESIGN_SYSTEM_DIR` = `libs/ui`；改坏 `libs/ui/design/designs/stone.json` 的 `palette.light.text`（`#1d1c1a`→`#8a8a8a`）→ `audit --json` exit 1、`ok:false`、3 条 `contrast-failure`（`stone light text/bg：#8a8a8a on #fcfcfb = 3.36 < 4.5`）；还原 → 3 设计 / 20 角色 / 66 项对比全达标 exit 0。（`model.json` 不受影响，`model --check` 仍绿。）
- `tools/design` 中旧包名命中均为注释/README/存储键/`visual/check.mjs` 的 localStorage 键，**没有指向已删包的现役路径**；`EXCLUDED_PROJECTS=[]`、`GENERATED_PATHS` 去掉旧包、`GENERATED_PATHS` 的 `/generated/` 覆盖 `libs/ui/src/generated/design-data.ts`（该文件是 `build.mjs` 产物、不含旧包名；`contract-guard` 的 `excludeFiles` 从旧 bundle 换成它，只影响生成物，不藏声明行）。
- `lint --all --fail` / `baseline --check` / `model --check` / `node --test tools/design/test/*.mjs`（104/0/0）全 exit 0。
- 搬来的 `libs/ui/{scripts/{cli,spec,kit-types,syntax-check}.mjs, design/{tokens.css,tokens.dtcg.json,model.json,kit.d.ts,ui-spec.md}, spec/{presets,starter}}` 与 `30565fd` 旧包**逐字节相同**。手动跑 `kit-types --check`（kit.d.ts 最新，183 类）、`syntax-check`（5 文件）、`cli.mjs spec validate --root libs/ui`（ok，3 designs）、`build --check`（design-data.ts 最新）全 exit 0。
- **但**：这 4 条都不在任何门禁里；旧 `dsh-design-system` verify 的 `syntax-check`/`kit-types --check`/`spec validate` 没有等价的 `ui:verify` 步骤；`spec.mjs` 1550 行没有测试（L5）。`tools/design/install-targets.mjs` 的 `PROJECTS` 仍只有 5 个旧包（不含 `libs/ui`/`modules/*`/`dsh-harness`），它不在门禁里。

### 5. 基线脚本与门禁

- `record.mjs`：PACKAGES = `[context-domains, horon, plugin-updater, credentials-vaultwarden, archify-projects, kernel, dsh-harness, ui, mod-shell]`（9 项）；EXPECTED = 83+360+34+110+217+104+30+13+84 = **1035**，与 `EXPECTED_TOTALS` 一致。
- `wp/sh5` 的 `verify-baseline.json` 仍是 12 包 1133（含旧三包）——这是 SH5 按规矩留给主会话的，BLOCKED 已写；`agent:verify --json` 实测 `ok:false`、`exit 1`、`summary = 6/7 道门禁通过；12 个包 1035 个测试；未通过：nx-verify`，errors **恰好**是 3 条 `verify-target-missing`（dsh-cockpit/leftpanel/design-system）。其余六道门禁全过。
- 合入树（lead）只读核对：`verify-baseline.json` 9 包、合计 1035、`commands.verify` 是 9 包命令、`recordedAt 2026-12-23T13:54:30Z`；`verify-run.log` 有 `Successfully ran target verify for 9 projects and 22 tasks they depend on`（13/30/84/83/34/360/104/110/217）。**主会话说 7/7 与这个一致**（我未在他的工作树重跑）。
- `tools/agent` 不写死旧包名（README 的例子已换成 `modules/shell`），`tools/agent/test/summary.test.mjs` 里的旧包名是解析器夹具；`tools:test` 22/0/0。
- **`tools/baseline/README.md` 没更新**（L4）；`tools/selftest/README.md` 还写「八个旧包」（措辞，无功能影响）。

### 6. 遗留项真的只是遗留吗（逐条判定）

| 遗留 | 实测 | 判定 |
| --- | --- | --- |
| 根 `package.json` 的 `model:design` 指旧包 | 实跑 exit 0 并**重建** `packages/dsh-design-system/design/model.json` | **必须现在修**（主会话，1 行+description） |
| `nx.json` `lint:design` inputs 指旧包 | 改 `libs/ui/design/designs/stone.json` 后 `lint:design` 8/8 命中旧缓存 | **必须现在修**（主会话，两行 inputs） |
| `dsh-plugin-updater/lib/config.js` DEFAULT_MANAGED 列 3 死包 | 旧包 `verify` 34 不校验存在性；页面会列出 3 个没有 Release 的条目 | **交给 DS1**（新模块受管清单只留本包；旧包死项随旧包删除；DS1 只读旧包） |
| `dsh-horon/scripts/sync-design-system.mjs` SOURCE 指旧包 | `--check` 打印 `skipping sync check` 且 exit 0；`verify` 仍过；`web/design-system.css` 冻结在旧设计 | **交给 horon 模块包**（源改 `libs/ui` 产物；`--check` 应失败或删掉静默跳过） |
| （未列）`tools/harness-manifest/check-isolated.mjs` | 调 `plugin add packages/dsh-cockpit`；还预期 3 行而实际 4 行 | **主会话/K6 删或改指 K13** |
| （未列）`tools/baseline/README.md`、`.github/CODEOWNERS`、`docs/dsh-0.3-compat.md` | 仍写 8 旧包/1133、旧 `/packages/dsh-design-system/design/` 归属、旧三包兼容表 | **主会话**收尾（文档/配置；`docs/mobile/architecture-review.md` 是 2026-12-20 的带日期快照，建议只标历史） |
| （未列）`libs/dsh-api/**` 越界改动 | 删 2 处已删包排除项+重生成 | 已披露且必要；流程上应按 M2-RULES 单独提交/BLOCKED |

### 7. 反向验证我自己重做的（全在副本里，红→绿）

1. **设计审计**：`stone.json` `text` 改 `#8a8a8a` → `tokens audit --json` exit 1（`contrast-failure` ×3）；还原 → 66/66 exit 0。
2. **契约守卫**：① `match` 改不存在串 → exit 1 点名 `storage.cockpit.active`；② immutable source 指不存在文件 → exit 1；③ 源码常量改一个字 → exit 1 点名声明行；还原 → PASS 41。另外反向证明**改 `value` 不会红**（L7）。
3. **K13**：baseline `design-system` selector 改坏 → exit 1（3 failed / 10 passed）；还原 → 13 passed / exit 0。

### 8. 地界与残留

- 工作树 `git status --porcelain` 除本检查目录外**空**；`git diff` 不含开发文件改动。
- 端口 13205 / 13201 / 13203 / 13187 / 13189 全空；`pgrep -af 'iso-sh5|chk-sh5|mock-vaultwarden'` 无输出；`/home/xirizhi/work/tmp/2026-12-23/chk-sh5` 已删除。
- 说明：`run-check.sh` 第一版在副本里跑 Nx 时撞到「Nx Daemon for sh5 received a message from a different workspace (chk-sh5/repo)」，导致 3 条 Nx 门禁误报；已改成脚本开头 `export NX_DAEMON=false` 并先预热同步副本锁文件，最终运行无此问题。

---

## 四、给主会话的建议（每条一句）

1. 先把合入树里已经改好的 `pnpm-lock.yaml` 提交（+`libs/ui: {}`、−3 个死 importer），再顺手把 `package.json` 的 `model:design`/description 与 `nx.json` 的 `lint:design` inputs 修掉——三处都在主会话地界，都是分钟级，不修就是「下次跑 pnpm/改设计源会复现」的活雷。
2. `tools/harness-manifest/check-isolated.mjs` 删掉或改指 K13，并同步 `tools/harness-manifest/README.md` 与 `packages/dsh-harness/README.md:78,81` 的命令。
3. `tools/baseline/README.md` 更新到 9 包 1035，别让下一个人照着旧命令去跑已删包。
4. 把 `kit-types --check` 与 `spec validate` 至少一条接进 `ui:verify` 或根 `verify`（或明确在 BLOCKED 里写「`spec.mjs` 无门禁」），别在 M3 假设旧设计包的 4 条 verify 还在。
5. 重录 K13 页面基线时处理 memory 页：要么把 `harness-memory` 纳入基线并删掉 `start-dsh.mjs` 的用户层 `disabled` 补丁，要么在 baseline/README 写明「10 页 = 默认装配减 memory」。
6. 遗留分工按 §6：`DEFAULT_MANAGED` 交给 DS1；`sync-design-system.mjs` 交给 horon 模块包；其余文档/配置残留由主会话收尾。
7. 别把 `identifiers.json` 的 `value` 当检查依据；要让它有效就在 `check.mjs` 里加「value 必须匹配 match」，否则明确它只是文档。
8. `docs/contracts/external-identifiers.md` 的 mutable 行（3 条 `package.*` 指 `packages/dsh-harness/package.json:2` 但那里没有旧包名）建议在下一个契约相关包里改指真实位置或删掉，免得看起来像声明。

---

## 五、怎么重跑 / 证据

```bash
bash docs/plan/checks/sh5/check/run-check.sh      # 约 9–10 分钟（含 K13 红/绿两次 Playwright）
```

- 脚本会先删掉 `/home/xirizhi/work/tmp/2026-12-23/chk-sh5` 再建副本；改坏全在副本 `repo/` 里，工作树只读；最后删副本与隔离目录、确认端口/进程/工作树状态。完整输出：`check/last-run.txt`（本次 49 PASS / 4 FAIL / 13 GAP；4 FAIL 全是锁文件）。
- 我的探测输出都以 `check/last-run.txt` 为准；另外几次只读核对（`deps`/`dsh-compat`/`mobile-runtime` 各 exit 0、`eslint` exit 0、`inventory --check`、合入树 `verify-baseline.json`/`verify-run.log`）的命令在正文里逐条给出。
