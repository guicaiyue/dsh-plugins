**总判断：结论站得住，但要加四条限定条件（见文末「限定条件」）。** P0-N1 的六项任务全部落地，每一条声称都有我自己跑出来的证据；没有发现虚报、断言被削、检查被绕过或越界改动。需要主会话/后续包处理的是四件它地界外或靠运气的残留，不是 N1 实现本身的问题。

检查者：`n1-check`，没写过被检查的代码。基准：集成分支 `refactor/harness` 现 HEAD `dfe7316`（含 T1+N1+M1+H1），N1 提交 `7510773`（代码）+ `426100c`（工作记录）。工作根 `/home/xirizhi/work/tmp/2026-12-23/chk-n1/`，干净克隆（目录名 `dsh-plugins`，`git checkout dfe7316`）只读被检代码，我自己另建 `run/`、`base/`、`iso/` 副本；**按 lead 要求未提交、未碰主工作区**。复跑：`bash out/check/run-check.sh`（自建克隆，跑完自动清理）。

**证据来源**：`run-check.sh`（含 P7）在 `/tmp` 恢复后完整跑通，`PASS=6/FAIL=0/COND=0`、`RUN_CHECK_EXIT=0`，全仓 `pnpm run verify` 第 1 次即绿（`check/evidence/run-check.log` 与 `run-check-summary.txt`，逐项日志 `p1-node.log`…`p6-residual.log`、`full-verify-attempt1.log`、`mobile-flake.log`）。此前第一次完整跑（P7 尚未加入脚本时）也一样全绿，汇总抄在 `run-check-summary-run1.txt`；中途有一次整跑被 `/tmp`（tmpfs）ENOSPC 打断，恢复后已重跑取代，`mobile-flake-manual.log` 是那段时间的手工对照，与 P7 结论一致。

## 探测结论一览

| # | 探测 | 结论 | 关键实测 |
|---|------|------|----------|
| P1 | Node 26.15.1 统一 / workflow / 未动项 | 通过 | `.nvmrc`=26.15.1、根与 harness `engines.node`=`>=26.15.1`、两个 workflow `node-version: '26.15.1'`；`node -v`/`pnpm exec node -v`=v26.15.1；`.nvmrc`+verify/release 里 grep "24" 无匹配；Nx 24.1.1、`apps/mobile/runtime/engine.json`、`dsh-mobile-plugin` engines 与四个只读 workflow 均未被本分支动过（`git diff` 空） |
| P2 | CI 装锁定 DSH + 自检 DSH_BIN 解析 | 通过 | 两个 workflow 都是 `npm i -g @deepseek-ai/dsh@0.3.0-rc.1` → `DSH_BIN="$(command -v dsh)"` → `$GITHUB_ENV`，且都在 `pnpm run verify` 之前；缺 DSH 时 `exit 1 / fail 1 / skipped 0` 并打印安装提示；PATH 上的 dsh 6/6、隔离 npm prefix 的 shim 6/6、显式 `DSH_BIN` 6/6 |
| P3 | 排序确定性 | 通过 | `comparePages`（`order` → ASCII `key`）被两处 `sort` 共用并导出；`LANG=C.UTF-8` 与 `zh_CN.UTF-8` 下 `mod-shell:verify` 各 85/85；我用真实 `modules/*/module.json` 复算 12 页顺序，两种 locale 都与 `baseline.json` 完全一致；旧 `label` 次键在 C.UTF-8 下把 `凭证库`/`Horon 维护` 互换（bug 复现），把比较器改回 label 时新增用例红 |
| P4 | Nx JSON 解析 | 通过 | `projectsWithVerifyTarget()`/`affectedProjects()` 都加了 `--json`，共用 `parseProjectList`（坏输出 null → 门禁硬红）；真实 Nx 输出单行 JSON 解析出 18 个项目（含 mod-shell）；`agent:test` 31/31；`agent:verify` 普通与 `CODEX_THREAD_ID=1` 都 7/7 |
| P5 | 门禁 | 通过（全仓 verify 有既有 flake，见限定 1） | 九项 verify exit 0；`dsh-compat` exit 0（6 包 / 728 文件 / 0 unguarded），两台 engines 反向各红；`tools:test` 22、`agent:test` 31；设计三件 `基线 0 条无变化`、`对比度 66/66`；契约守卫 `不可变 41 条 / 失败 0`；全仓 `LANG=C.UTF-8 pnpm run verify` 尝试 1 次即 exit 0（两次完整跑都第 1 次绿；手工另跑 2 次红在 mobile，见限定 1） |
| P6 | 残留与地界 | 通过 | 克隆 `git status --porcelain | wc -l`=0；13281–13283 无监听；N1 的改动 15 个文件全在地界内，唯一的界外改动 `packages/dsh-harness/test/entry.test.mjs` 已主动披露（1 行排序表达式 + 注释，断言强度不变）；收尾已确认干净（见 P6） |
| P7 | 既有 mobile flake 归因 | 既存，与 N1 无关 | `mirror-tick-budget.test.cjs` 共跑 10 次/侧：基线 `efbfd7e` 8 红 2 绿（23/1×8、24/0×2），HEAD `dfe7316` 6 红 4 绿（22/2×2、23/1×5、24/0×3）；`git diff efbfd7e..dfe7316 -- packages/dsh-mobile-plugin` 为空。日志：`mobile-flake.log`（脚本 P7）、`mobile-flake-manual.log`（手工） |

## P1 Node 版本统一（核过的每一处）

```
$ cat .nvmrc            → 26.15.1
$ node -e engines       → package.json {"node":">=26.15.1","pnpm":">=12.0.0"}
                          packages/dsh-harness/package.json {"node":">=26.15.1","dsh":"^0.3.0-rc.1"}
                          packages/dsh-mobile-plugin/package.json {"node":"^24.22.3 || >=26.13.1", ...}（按要求未动，接受 26.15.1）
$ node -v / pnpm exec node -v → v26.15.1 / v26.15.1
$ grep -rn "24" .nvmrc .github/workflows/verify.yml .github/workflows/release.yml → 无匹配（exit 1）
$ grep -n node-version .github/workflows/*.yml
  release.yml:65 '26.15.1'   verify.yml:42 '26.15.1'
  release-app.yml:109 '24'   extension-registry-label.yml:32 '24'
  extension-registry-scan.yml:27 '24'   model-meta-sync.yml:32 '24'   ← 只读，如实列出
$ node -e devDependencies.nx → 24.1.1（未动）
$ git diff efbfd7e..dfe7316 -- apps/mobile/runtime/engine.json \
    .github/workflows/release-app.yml .github/workflows/extension-registry-*.yml \
    .github/workflows/model-meta-sync.yml  → 空
$ grep 'const REQUIRED_NODE_VERSIONS' tools/check-dsh-compat.mjs
  const REQUIRED_NODE_VERSIONS = ['26.15.1']
```

判据仍有效（我自己做红→绿）：把 `packages/dsh-harness` 的 `engines.node` 改成 `^24.22.3 <26` →

```
DSH compatibility check failed:
  - dsh-harness: engines.node "^24.22.3 <26" does not accept Node 26.15.1
（exit 1）
```

把 `engines.dsh` 改成 `^0.2.0` → 三条 `does not accept DSH 0.3.0-rc.1 / rc.3 / rc.4`（exit 1）；`git checkout` 还原后 exit 0。说明 N1 只收窄了 Node 判据，没有顺手把 `engines.dsh` 检查架空。

文档：`README.md:114` 改为「需要 Node 26.15.1+」；`docs/dsh-0.3-compat.md:11-16` 写明「本仓只支持 Node 26.15.1+，Node 24 不再作为验收目标」，并说明唯一保留上游区间的是 `dsh-mobile-plugin`。两处与代码一致。

## P2 CI 步骤与凭证自检

两个 workflow 的 DSH 步骤逐字（`verify.yml:60-67`、`release.yml:87-94`）：

```
npm i -g @deepseek-ai/dsh@0.3.0-rc.1
DSH_BIN="$(command -v dsh)"
test -n "$DSH_BIN" || { echo "::error::装完 @deepseek-ai/dsh@0.3.0-rc.1 仍找不到 dsh"; exit 1; }
npm ls -g --depth=0 @deepseek-ai/dsh
echo "DSH_BIN=$DSH_BIN" >> "$GITHUB_ENV"
```

位置对：`verify.yml` 在 Install 之后、`nx affected -t verify` 之前；`release.yml` 在 Install 之后、`pnpm run verify` 之前（Verify 步骤在 Assemble Horon 之后）。`set -euo pipefail` 在场，装不上就整步红，不会带着空 `DSH_BIN` 往下跑。

自检解析（`credentials.self-check.test.mjs:94-107`）是「`DSH_BIN` → `K13_DSH_BIN` → PATH 上的 `dsh`」，把可执行文件解析成 `lib/bin.js`，认三种形态：符号链接（npm 全局布局）、`<prefix>/bin/dsh` 垫片、包装脚本（本机 `~/.local/bin/dsh`）。我实跑的四种情形：

| 情形 | 命令要点 | 结果 |
|---|---|---|
| PATH 空 | `env -u DSH_BIN -u K13_DSH_BIN PATH=/nonexistent node --test …` | exit 1，`ℹ tests 1 / fail 1 / skipped 0`，`Error: 找不到 DSH 运行时（PATH 上没有 dsh）：请先 npm i -g @deepseek-ai/dsh@0.3.0-rc.1…本用例是凭证门面的关键自检，缺依赖时明确失败、不许 skip。` |
| PATH 上有 dsh（本机包装脚本） | `env -u DSH_BIN -u K13_DSH_BIN node --test …` | exit 0，`tests 6 / pass 6 / fail 0 / skipped 0` |
| CI 形态（隔离 npm prefix） | `npm i -g --prefix …/iso/npm-global @deepseek-ai/dsh@0.3.0-rc.1` 后 `PATH=…/bin:$PATH` | `bin/dsh -> ../lib/node_modules/@deepseek-ai/dsh/lib/bin.js`，版本 0.3.0-rc.1，exit 0，6/6 |
| 显式 DSH_BIN | `DSH_BIN=…/bin/dsh node --test …` | exit 0，6/6 |

「缺依赖不许 skip」这条是真的：整份用例在模块顶层解析，解析不到就 throw，测试文件整体 fail（`skipped 0`），不会被 `{ skip: … }` 静默放过。CI 侧还有双保险——装不上 DSH 时 workflow 那一步先红。

## P3 排序确定性（产品 + 测试 + 基线三角核对）

产品：`pages.ts` 的 `comparePages` 为 `a.order - b.order || a.key.localeCompare(b.key)`，`pagesFromModules` 与 `mergePages` 两处 `sort` 都改用它，并导出给测试。注释与代码一致（注释说次键是 ASCII key，代码就是 key）。

我自己写的独立探测 `out/check/probe-pages.mjs`：读真实 `modules/*/module.json` → 实现导出的 `pagesFromModules` → 与 `packages/dsh-harness/tests/pages/baseline.json` 逐项比对，同时把「旧 label 次键」的结果打出来做对照：

```
LANG=C.UTF-8
pagesFromModules: ["design-system","archify-projects","dsh-horon","horon-graph","horon-settings",
                   "credentials-vaultwarden","horon-maintenance","horon-review","horon-dissection",
                   "context-domains","context-domains-presets","plugin-updater"]
baseline       :  （同上，12 项逐字一致）  OK
旧 label 次键  : ["…","horon-settings","horon-maintenance","credentials-vaultwarden","…"]  ← 就是 G3 报的 82/84
LANG=zh_CN.UTF-8 → pagesFromModules 与 baseline 同样一致；旧 label 次键此时恰好与 baseline 相同
```

也就是说：bug 真实存在（只有 C 类 locale 暴露），修法有效（两种 locale 都与基线一致），且没有把 zh 下的既有正确顺序改坏。

测试：`LANG=C.UTF-8` 与 `LANG=zh_CN.UTF-8` 下 `pnpm -s nx run mod-shell:verify --skip-nx-cache` 各 `tests 85 / pass 85 / fail 0 / skipped 0`（84→85 是新增那条跨语言用例）。新增用例真起子进程分别用 C/zh/en 三种 `LANG`+`LC_ALL` 跑同一比较器，断言字面量顺序 `design-system, credentials-vaultwarden, horon-maintenance`，不是「用实现算一遍再比实现」。

反向验证（我做的）：把 `comparePages` 改回 `a.label.localeCompare(b.label)`，只跑这条用例 →

```
✖ 排序确定性：order 30 的凭证库与 Horon 维护相对次序与语言环境无关
  AssertionError [ERR_ASSERTION]: order 30 同序号按 ASCII key：credentials-vaultwarden 在 horon-maintenance 前
ℹ tests 1 / pass 0 / fail 1
```

还原后 `git diff` 为空。

`packages/dsh-harness/test/entry.test.mjs` 那处被改的排序断言：合理。它原来把「双来源」期望顺序算成 `order → label → key`，`pages.ts` 换次键后与实现不一致（`legacy-plugin` 与 `plugin-updater` 同为 order 40）。改动就是把期望也换成 `order → key` 加一行注释，仍然是 `assert.deepEqual` 逐个 key 比对，断言条数没减（`git show 7510773 -- packages/dsh-harness/test/entry.test.mjs` 只有 1 行表达式 + 注释变动，断言增删各 0）。这属于「产品语义真的变了，期望跟着改」，不是把红改绿。

一处**判断记录**（不是问题）：`expectedKeys`/`expectedLabelsFor` 现在复用实现导出的 `comparePages`（任务书 N1 第 3 条明确要求「用同一比较器」），因此它们对「比较器本身写错」是盲的；真正的独立守卫是上面那条跨语言用例。两种断言并存，覆盖面没有下降，但主会话看测试时要明白哪条才是真哨兵。

## P4 Nx JSON 解析

两处查询都改了（`tools/agent/lib/verify.mjs:81`、`:89`）：

```
['-s','nx','show','projects','--with-target','verify','--json']
['-s','nx','show','projects','--affected','--json']
```

共用 `parseProjectList`：JSON 字符串数组优先（单行/排版过都认）、逐行项目名兜底、空数组合法返回 `[]`、坏 JSON / 非字符串数组 / JSON 片段混进逐行输出 / 空输出 → `null`。`null` 的语义没被放松：`runNxVerifyGate` 里 `allVerifyProjects === null` 直接 `addError('nx-projects-unavailable')` 并继续按红线走；`affected` 为 null 也 fail 并 `return`。原来「按行拆」的实现会把单行 JSON 当成一个项目名，从而把 9 个包全判「没有 verify target」——这条路径现在被 `--json` + 解析兜住了。

实测：

```
$ pnpm -s nx show projects --with-target verify --json                 → 1 行 JSON，18 个项目
$ CODEX_THREAD_ID=1 pnpm -s nx show projects --with-target verify --json → 1 行 JSON，18 个项目
$ parseProjectList(两种输出) → 18 个项目，含 mod-shell=true（旧实现下这里会得到 1 个元素）
$ CODEX_THREAD_ID=1 pnpm agent:verify → 摘要: 7/7 道门禁通过；9 个包 1224 个测试（fail=0, skipped=0）
```

`tools/agent/test/verify.test.mjs` 的 5 条用例（单行 JSON、多行 JSON、逐行兜底、空数组、坏输出 null）覆盖了真实形态：我核过真实输出**就是单行 JSON**，所以「单行 JSON」用例不是纸上补充，是主路径。`agent:test` 31/31（原 26，+5）。

**注意**：在本机环境里 `CODEX_THREAD_ID=1` 与普通环境输出都是单行 JSON（新代码强制 `--json`），G3 那种「Codex 下才是单行」的差异我无法复现；但修复不依赖复现——两种形态都能解析，且 `agent:verify` 在 `CODEX_THREAD_ID=1` 下 7/7 已实测。

## P5 门禁（全部我自己跑）

| 门禁 | 命令 | 结果 |
|---|---|---|
| 九项 verify | `LANG=C.UTF-8 pnpm -s nx run-many -t verify -p kernel,dsh-harness,ui,mod-shell,mod-context-domains,mod-archify,mod-distribution,mod-memory,mod-credentials --skip-nx-cache` | exit 0，`Successfully ran target verify for 9 projects and 29 tasks` |
| 测试数 | `pnpm agent:verify` | `7/7 道门禁通过；9 个包 1224 个测试（fail=0, skipped=0）`：kernel 104、dsh-harness 35、ui 13、mod-shell 85、mod-context-domains 154、mod-archify 240、mod-distribution 50、mod-memory 397、mod-credentials 146 |
| dsh-compat | `pnpm -s nx run workspace-tools:dsh-compat` | exit 0，`6 packages accept 0.3.0-rc.1, 0.3.0-rc.3, 0.3.0-rc.4; 728 files scanned by ast-grep, 0 unguarded` |
| tools:test | `pnpm -s nx run tools:test` | exit 0，22/22 |
| agent:test | `pnpm -s nx run agent:test` | exit 0，31/31 |
| 设计三件 | `node tools/design/cli.mjs baseline --check` / `node tools/design/tokens.mjs audit` / `lint:design`（含在 verify） | `基线 0 条；当前 0 条；无变化`；`对比度 66/66 项达标`；`lint:design` 全绿 |
| 契约守卫 | `pnpm -s nx run contract-guard:verify` + `report.mjs --check` | `不可变 41 条（失败 0 条），允许变更 11 条，随 M4 搬走 8 条`；`contract-guard: PASS` |
| 全仓 verify | `LANG=C.UTF-8 pnpm run verify`（干净副本，最多 2 次） | 本次 exit 0：`Successfully ran targets verify, lint:design for 18 projects and 29 tasks` |

全仓 verify 的稳定性要单独说：同一份 `dfe7316` 干净副本，我手工跑 2 次都红在 `dsh-mobile-plugin:verify`（`test/feedback-watch.test.cjs`、`test/mirror-push-recovery.test.cjs`、`test/mirror-tick-budget.test.cjs` 间歇）；`run-check.sh` 两次完整跑都第 1 次就绿（`全仓 pnpm run verify exit=0（尝试 1 次，上限 2）`）。失败只在 `dsh-mobile-plugin`，N1 没改这个包（见 P7）。按任务书的「既有 mobile flake，红就单跑确认」处理：把失败文件单独跑，6/6、10/10、24/24 全绿。

## P6 残留与地界

- 克隆内 `git status --porcelain | wc -l` = 0（我临时改过的 `package.json`、`pages.ts` 都已 `git checkout`/备份还原）。
- `ss -ltnp | grep -E ':1328[123]\b'` → 无监听；本次检查全程没起 DSH，没访问 13080/3080。
- N1 的 diff 15 个文件全部在任务书地界内 + 已披露的 `packages/dsh-harness/test/entry.test.mjs`；没有「顺手改的」无关改动，没有 `|| true` / `set +e` / 注释断言 / skip 化（我对新增行做过一遍 grep：唯一命中是工作记录里的 `- [ ]` 文案）。
- 删除的 3 行断言全部有对应新断言（同数量、按新语义重排期望），不是在削断言。
- `~/.dsh`：本脚本只读，不写；运行中列出的最近改动是当前 DSH 会话自己的 `session_projcache`，不是检查产生的。
- **收尾已确认**：`pgrep -af chk-n1` 无匹配（之前那个 nx daemon 随 `chk-n1/dsh-plugins` 删除而消失）；`ls chk-n1` 只剩 `out`（`dsh-plugins`/`base`/`run`/`iso` 都已删）；`ss -ltnp | grep -E ':1328[123]\b'` 无监听。`pgrep -af nx/dist/src/daemon` 还能看到 `t1`/`h1`/`m1`/`k5b`/`lead` 五个工作树的 daemon——不是我的，没动。

## P7 既有 flake 归因（为什么不算 N1 的问题）

```
同一文件 test/mirror-tick-budget.test.cjs 独跑，两组对照（原样抄录见 mobile-flake.log 与 mobile-flake-manual.log）：
run-check.sh P7（各 5 次）：
  HEAD(dfe7316)  run1: 22/2   run2: 23/1   run3: 23/1   run4: 23/1   run5: 23/1
  基线(efbfd7e)  run1: 23/1   run2: 23/1   run3: 23/1   run4: 23/1   run5: 23/1
手工（各 5 次，/tmp ENOSPC 那段时间）：
  HEAD(dfe7316)  run1: 23/1   run2: 24/0   run3: 22/2   run4: 24/0   run5: 24/0
  基线(efbfd7e)  run1: 23/1   run2: 23/1   run3: 23/1   run4: 24/0   run5: 24/0
合计 10 次/侧：基线 8 红 2 绿；HEAD 6 红 4 绿
git diff efbfd7e..dfe7316 -- packages/dsh-mobile-plugin → 空
```

基线同样间歇红，且 N1/整条分支都没碰过这个包。这是本仓自带的时序敏感用例（根 `README.md:106` 有记录），不是这次改动引入的。但它会让 `pnpm run verify` 这个发布前门禁间歇红，见限定 1。

## 被检查者的声称 vs 我的实测

| N1 RESULT 声称 | 我的实测 | 判断 |
|---|---|---|
| `.nvmrc`/engines/workflows 全 26.15.1；其它 workflow 未动 | 一致；另确认 Nx 24.1.1、mobile engines、engine.json 未动 | 属实 |
| dsh-compat `6 packages … 739 files` | 现在 `6 packages … 728 files`（H1/M1 合并后源码数变了） | 数字随分支前进变化，非虚报 |
| mod-shell `85/0/0`（C 与 zh 各一次） | 两次都 85/85 | 属实 |
| 九项 verify `1200/0/0`、agent:verify `1200` | 现在 `1224`（M1 +20、H1 +4、N1 +1） | 分支前进，非虚报 |
| `tools:test 22`、`agent:test 31` | 22/22、31/31 | 属实 |
| `agent:verify 7/7`（普通 + CODEX） | 两次都 7/7 | 属实 |
| 缺 DSH 时 `fail 1`、有 DSH 时 `6/6` | 完全复现（另加 CI shim 形态 6/6） | 属实 |
| 反向：engines.node / engines.dsh 各自红 | 复现两条 | 属实 |
| 干净副本 `pnpm run verify` exit 0（前两次 flake） | 我这边 2 红 2 绿（手工 2 红、run-check 完整跑 2 次第 1 次绿），红只在 mobile | 属实但**不稳**，见限定 1 |
| 「基线同 flake」 | 基线独跑同文件 10 次：8 次红 2 次绿 | 证实 |

## 限定条件（主会话要处理的事）

1. **全仓 `pnpm run verify` 不稳（既有 mobile flake）**：同一 `dfe7316` 干净副本，手工 2 次红、run-check 完整跑 2 次绿；失败任务恒为 `dsh-mobile-plugin:verify`，失败文件单跑全绿，基线 `efbfd7e` 独跑同一文件 10 次里 8 次红。`release.yml` 的发布前门禁就是这条，现在是「看运气」状态。N1 验收 4「干净副本 exit 0」只能靠重试达成——**验收结论成立但不可复现**，建议单独立项修这个时序用例（不是 N1 的返工）。
2. **排序确定性没传播到 K13 检查器**：`tools/harness-manifest/check-isolated.mjs:93` 仍按 `a.order - b.order || a.label.localeCompare(b.label)` 算 `EXPECTED_TABS`，并用它在第 597 行与 DOM 标签顺序做 `JSON.stringify` 全等比较。实测在 `LANG=C.UTF-8` 下它算出 `… Horon 维护, 凭证库 …`，而产品与 `baseline.json` 是 `… 凭证库, Horon 维护 …` → 该检查在 C 类 locale 下会红（zh 下恰好一致，所以以前没暴露）。这文件不在 N1 地界（`tools/harness-manifest/**` 归 H1/主会话），N1 也没在 BLOCKED 里提；**lead 已转给 K5 包修**（改成与 `comparePages` 同口径）。
3. **真 GitHub Actions 没验证**（N1 自己也没声称验证过）：本地用隔离 npm prefix 等价复现了 `npm i -g` + `command -v dsh` + 自检 6/6，但 `actions/setup-node@v4` 能否解析 `26.15.1`、runner 上 `npm i -g` 的权限/布局、以及 `npm ls -g --depth=0` 的退出码，都只能在真 runner 上确认。上线前建议手动 `workflow_dispatch` 跑一次 verify.yml。
4. **两处文档注释已过期（非功能性）**：`modules/shell/README.md:22` 仍写「order 升序、同 order 按标签」（N1 已在 BLOCKED 披露，地界外）；`packages/dsh-harness/tests/pages/page-catalog.mjs:36` 仍写「同 order 时按标签 localeCompare」。建议随手改掉，别让下一个人按旧口径写测试。

## 未验证 / 被阻塞（如实记）

- **真实 GitHub Actions**：本地无法验证（见限定 3），其余探测均已实跑。
- 此前被 `/tmp` ENOSPC 打断的那次整跑已由恢复后的完整跑取代：`PASS=6/FAIL=0/COND=0`、`RUN_CHECK_EXIT=0`，P1–P7 全部跑到（`run-check.log`）。

## 给主会话的建议

1. 把「`pnpm run verify` 绿」当作**概率事件**：验收/发布时先看失败任务是不是 `dsh-mobile-plugin:verify`，是就先单跑失败文件确认，再决定重试还是记 flake。
2. 由 K5（lead 已转）把 `tools/harness-manifest/check-isolated.mjs:93`（以及 `:770` 的 `EXPECTED_OFF_TABS`）改成 `order → key` 口径，否则 C 类 locale 下 K13 检查会假红。
3. `expectedKeys`/`expectedLabelsFor` 复用实现比较器是任务书要求，但别把「它绿了」当成排序正确的证据——真哨兵是新增的跨语言子进程用例。
4. `.github/workflows` 的 Node 版本现在是「本仓 26.15.1，四个移动/元数据 workflow 仍 24」的双轨状态，属于任务书明确保留；下一个人要动 Node 版本时，先用 `tools/check-dsh-compat.mjs` 反向验证两条判据都还有效。
5. N1 的 diff 里唯一界外改动（`entry.test.mjs` 1 行）判断正确，可以留；但同类「期望顺序」在仓库里还有别处（见限定 2，已转 K5），别只修驾驶舱这一处就以为排序问题清了。
6. 残留已清（`pgrep -af chk-n1` 无、`chk-n1` 下只剩 `out`）；要复跑就 `bash chk-n1/out/check/run-check.sh`（自建克隆、跑完自清），证据全在 `chk-n1/out/check/evidence/`。
