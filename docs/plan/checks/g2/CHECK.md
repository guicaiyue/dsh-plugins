# G2 最终验收 · CHECK

**总判断：要加限定条件（不阻塞合包）。判据 1/3/4/7/8 完全成立；判据 2「全仓 verify exit 0」非确定性（`dsh-mobile-plugin` 预存 flake，与合包无关）；判据 5「不连真 GitHub」只在门禁脚本写了 `apiBase=127.0.0.1:9` 时成立；判据 6 的三组反向都真红，但契约守卫只认 `match` 不认 `value`，存在一处假绿口子。**

- 被检查物：`/home/xirizhi/work/worktrees/dsh-plugins/lead` 分支 `refactor/harness`。
  我实跑的门禁在 `ee7af26`（`chore: 基线 9 包 1198`）；检查期间 lead 前进了 `9007ca6`，
  `git diff ee7af26..9007ca6 --stat` 只有 `docs/plan/LEDGER.md | 4 ++++`，代码面等价。
- 我的工作根：`/home/xirizhi/work/tmp/2026-12-23/chk-g2/`（克隆副本 `dsh-plugins/`、隔离 `iso/`、日志 `logs/`）。
  没有写过 lead 或任何子代理工作树里的文件。
- 隔离：所有 DSH 都用 `DSH_HOME`/`HOME` 指向 `chk-g2/iso/**`，端口只用 13240–13243。
- 复跑：`bash check/run-g2.sh`（本文件同目录；`iso-probe.mjs` 是第 7 节的独立抽检脚本）。

---

## 判据 1 · 仓库形态 —— PASS

```
$ ls packages/
devtools  dsh-harness  dsh-mobile-plugin  protocol  remote-engine  test-fixtures

$ for d in dsh-cockpit dsh-leftpanel dsh-design-system dsh-context-domains \
           dsh-archify-projects dsh-plugin-updater dsh-horon dsh-credentials-vaultwarden; do
    [ -e "packages/$d" ] && echo EXIST packages/$d; done          # ← 无输出
$ git ls-files | grep -E '^packages/(dsh-cockpit|dsh-leftpanel|…)/'  # ← 无输出
```

`packages/dsh-harness/src/generated/modules.ts` 实测 **6 个模块 / 12 个页面**，key 逐个对上：

```
archify-projects, context-domains, context-domains-presets, credentials-vaultwarden,
design-system, dsh-horon, horon-dissection, horon-graph, horon-maintenance,
horon-review, horon-settings, plugin-updater
```

12 个页面的 order/标签与 `packages/dsh-harness/tests/pages/baseline.json` 一致
（设计系统 5、架构建模 16、Horon 记忆 20/图谱 22/配置 25、凭证库 30、维护 30、审核 31、解剖 32、技能 35、技能预设 36、插件更新 40）。

## 判据 2 · 全新副本全量门禁 —— **PASS，但「exit 0」不是确定性的（限定）**

| 门禁 | 结果 | 证据 |
| --- | --- | --- |
| `pnpm install --frozen-lockfile --offline` | 绿（1.4s，`.npmrc` 未动） | `logs/install.log` |
| `pnpm run verify` 第 1 次 | **红：`dsh-mobile-plugin:verify`** | `logs/log-verify.log`（下文 flake） |
| `pnpm run verify` 第 2 次 | 绿：`Successfully ran targets verify, lint:design for 18 projects and 29 tasks` | `logs/log-verify2.log` |
| `pnpm agent:verify` | 绿：`摘要: 7/7 道门禁通过；9 个包 1198 个测试（fail=0, skipped=0）` | `logs/agent-verify.log` |
| 9 项基线数字 | 逐项一致：kernel 104 / dsh-harness 35 / ui 13 / mod-shell 84 / mod-context-domains 134 / mod-archify 240 / mod-distribution 49 / mod-memory 393 / mod-credentials 146（`verify-baseline.json` 同值） | 同上 |
| `contract-guard:verify` | 绿：`不可变 41 条（失败 0 条），允许变更 11 条，随 M4 搬走 8 条` | `logs/contract-guard.log` |
| 设计三件 | `基线检查：基线 0 条；当前 0 条；无变化`；`对比度 66/66 项达标` | `logs/design-baseline.log`、`logs/design-tokens.log` |
| `deps` | `no dependency violations found (1665 modules, 6660 dependencies cruised)` | `logs/deps.log` |
| `eslint modules libs packages/dsh-harness` | 退出码 0 | `logs/eslint-core.log` |
| `eslint tools/release tools/harness-manifest` | 退出码 0 | `logs/eslint-tools.log` |
| `manifest:check` / `dsh-harness:build` | 均退出码 0；`页面 12 个，require.async 12 处`、`模块资产 125 个文件` | `logs/manifest-check.log`、`logs/harness-build.log` |
| 其余包（非基线） | devtools 3、protocol 15、remote-engine 25、tools 22、test-fixtures/dsh-api 无测试目标、dsh-mobile-app 65 套件 692 条、dsh-mobile-plugin 3893 条（5 skipped） | `logs/other-pkgs.log` 等 |

以上除 `verify` 外都加了 `--skip-nx-cache` 重跑，避免「命中缓存假装通过」。

**限定（flake，与合包无关）**：`pnpm run verify` 第一次在全仓并发下红，失败的是
`dsh-mobile-plugin` 的 `test/mirror-push-recovery.test.cjs` 两条并发上限断言：

```
✖ 高优先会话镜像构建并发全局限制为2       AssertionError  0 !== 2
✖ 事件构建连续最多三项后让等待中的 batch 获得构建槽   4 !== 2
```

独立复现（连跑 5 次真跑）：

| # | 跑法 | 结果 |
| --- | --- | --- |
| 1 | 全仓 `pnpm run verify`（nx 并发 + 文件级并发 4） | 红（上面两条） |
| 2 | `cd packages/dsh-mobile-plugin && pnpm test` | 绿 3893/3888 pass 0 fail |
| 3 | 同上 | 绿 |
| 4 | `CI=1 pnpm test`（文件级并发 1） | **红**（另一条：`冷轮转转完一圈后…` `6 !== 5`） |
| 5 | 全仓 `pnpm run verify` | 绿（mobile 1m39s 重跑、非缓存） |

即 5 次里 2 次红、且红的用例不同 —— 是时序敏感，不是合包引入。
反证：`git log --oneline 63ba330..HEAD -- packages/dsh-mobile-plugin/lib/mirror/pusher.cjs packages/dsh-mobile-plugin/test/mirror-push-recovery.test.cjs packages/dsh-mobile-plugin/scripts/run-tests.mjs` **无输出**（合包分支没碰过这三个文件）。
5 条 skipped 也是 `dsh-mobile-plugin` 里带理由的条件跳过（`apps/mobile` 旧模块不存在等），9 个基线包 `skipped=0`。

## 判据 3 · 页面基线不变 —— PASS

```
$ cd packages/dsh-harness && K13_PORT=13240 K13_ISO_ROOT=…/iso/k13 pnpm exec playwright test
Running 17 tests using 1 worker
  ✓ 1 页面目录 page-catalog 与 baseline 一致（key / 顺序 / 标签 / 选择器 / 白名单）
  ✓ 2 驾驶舱标签与 baseline 一致（顺序 / key / 标签）
  ✓ 3..14 页面可打开：12 页逐个打开（设计系统、架构建模、Horon 记忆/图谱/配置/维护/审核/解剖、凭证库、技能、技能预设、插件更新）
  ✓ 15 默认装配自洽：只装 dsh-harness，凭证门面行 ACTIVE，日志无未激活/重复注册
  ✓ 16 凭证库页（默认装配 + 假 Vaultwarden）：状态已连接
  ✓ 17 汇总：控制台 0 error / 0 未捕获 / 0 失败请求（白名单除外）
  17 passed (2.1m)   EXIT=0
```

页数不多不少（12），顺序/标签与 `baseline.json` 一致；跑完 `13240` 端口已释放。
证据：`logs/k13.log`。

## 判据 4 · 打好的包能用 —— PASS

```
$ pnpm -s release:pack
release:pack ok: 0.1.0
  版本化资产：build/release/dsh-harness-0.1.0.tgz（177 个文件；模块资产 125 个）
  稳定别名  ：build/release/dsh-harness.tgz
$ pnpm -s release:probe                        → 结果：22 PASS / 0 FAIL
$ HARNESS_CHECK_PORT=13241 node tools/release/check-tarball-install.mjs
                                               → 汇总：69 PASS / 0 FAIL；13241 端口已释放，残留进程：无
$ HARNESS_CHECK_PORT=13242 node tools/harness-manifest/check-isolated.mjs
                                               → 结果：60 PASS / 0 FAIL；13242 端口已释放，残留进程：无
$ tar tzf build/release/dsh-harness-0.1.0.tgz | wc -l           → 177
$ tar tzf … | grep -cE 'lib/modules/'                           → 139
$ tar tzf … | grep -E 'horon-src|locale/(en|zh)\.json'          → 无输出（与 README/BLOCKED 口径一致）
```

证据：`logs/pack.log`、`logs/probe.log`、`logs/tarball.log`、`logs/check-isolated.log`。

## 判据 5 · 隔离 DSH 真实行为 —— **部分成立（限定：GitHub 口径）**

自己的抽检脚本 `check/iso-probe.mjs`（不复用 check-isolated / K13 的断言，只装 tarball、起隔离 DSH、打 HTTP）：

```
PASS plugin add <tarball> 退出码 0
PASS DSH web 打印带令牌的地址（端口 13243）
PASS 启动日志无「did not activate」
PASS 启动日志无「has been registered」
PASS /context-domains/api/health 的 version = 0.1.0
OBSERVE DSH 自身 GET /health → status=404 body=""        ← 判据里说的「/health.version」其实是模块健康路由
PASS --dump-config 里有内置 credentials 行
PASS 内置 credentials 行 disabled: true  —— name: '@deepseek-ai/dsh-credentials-local' / disabled: true
PASS 凭证门面行 dsh-harness/credentials 在补丁里
PASS 匿名 GET /api/plugin-updater/state 是 401
PASS 带 cookie GET /api/plugin-updater/state 200
PASS updater installed 版本 = 0.1.0
PASS 凭证库页产物含「Vaultwarden 后端未启用」（默认 local 口径）
PASS 默认装配 /api/credentials-vaultwarden/state 的 backend 是 local
结果：19 PASS / 0 FAIL；13243 端口已释放；无残留进程
```

**限定：`/api/plugin-updater/state` 默认装配下会真连 GitHub。**
按判据原话（「不连真 GitHub」）先按默认装配跑，`GET /api/plugin-updater/state` 的响应里出现：

```json
{"errors":[{"scope":"github-releases",
  "message":"GitHub API 403: API rate limit exceeded for 5.180.77.102. …","stale":true}],
 "checkedAt":"2026-12-24T01:49:14.510Z","fromCache":false}
```

即：**打开「插件更新」页/查这条路由就会打一次 `api.github.com`**（本次被限流 403，降级为 `stale`，HTTP 仍 200、
`installedVersion` 仍 0.1.0）。它不连真 GitHub 的前提是门禁脚本自己写的那份用户层补丁
`apiBase: http://127.0.0.1:9`（`check-isolated.mjs:446`）；补丁打上后再测，错误只指向 `127.0.0.1:9`（`fetch failed`），
判据成立。源码侧：`modules/distribution/src/host/config.ts:19` `DEFAULT_API_BASE = 'https://api.github.com'`，
`updater.ts:190-267` 是带 ETag/TTL 缓存的真实检查。
（诚实记录：这次外连是产品的默认行为，由我第一次探针触发，一次 403 限流请求；之后我改成先写黑洞补丁再测。
`check-isolated`/`check-tarball-install`/K13 都自带该补丁，所以它们没连外网。）

## 判据 6 · 反向/防造绿 —— **PASS（三组红→绿都真红），但契约守卫有一个 value 漏洞（限定）**

自己改坏三处，全部红；`git checkout -- .` 还原后全部绿：

| 变异 | 红 | 绿 |
| --- | --- | --- |
| M1 把 archify 页 `data-harness-page` 改成 `archify:archify-broken` | `mod-archify:test` exit=1：`AssertionError: 页面根元素缺少 data-harness-page 标记` | exit=0，`Tests 230 passed` |
| M2 删 `modules/credentials/module.json` 的 `disableRows`（不重生成） | `manifest:check` exit=1：`packages/dsh-harness/cordis.patch.yml: 内容与模块清单不一致（未重新生成）` | exit=0 |
| M3 删 `route.left-panel.state` 的 `match` | `contract-guard:verify` exit=1：`identifiers.json 校验失败: - immutable[0].match 必须是非空字符串` | exit=0，41 条 0 失败 |

**漏洞（要补）**：契约守卫只按 `match`（正则）判断「源码里有没有」，**从不校验 `value` 与源码是否一致**。
把 `route.left-panel.state` 的 `value` 改成 `/api/left-panel/state-BROKEN`、重跑 `report.mjs` 同步文档后：

```
$ pnpm -s nx run contract-guard:verify            → exit 0
OK   route.left-panel.state  [http-route]  /api/left-panel/state-BROKEN  @ …:34  (扫描命中 3 处)
contract-guard: 不可变 41 条（失败 0 条）
```

也就是说「值写错了但 match 没动」这件事门禁看不出来（`check.mjs` 只 `new RegExp(entry.match)`，
`entry.value` 只用于打印与报告）。要补：要么允许从 `value` 派生 `match` 并断言两者一致，要么加一条
「扫描命中的字面量 == value」的断言。

测试纪律：`(it|test|describe|context|suite)\.(skip|todo|only)` 在 `packages/dsh-harness`、`modules`、`libs`、`tools`
（排除 `packages/dsh-harness/lib` 构建产物与 `tools/selftest/fixtures` 故意坏夹具）里 **0 处**。
`|| true` 只有 2 处，都在「列出残留进程」的诊断行里（`tools/harness-manifest/check-isolated.mjs:791`、
`tools/release/check-tarball-install.mjs:84`），不吞任何判定；`.github/workflows/verify.yml` 的 `continue-on-error`
只挂在「生成/上传/评论设计报告」三步上，不影响门禁。

## 判据 7 · 遗留清单核对 —— PASS（1 处文档与现状矛盾，方向是「现状更好」）

| 说法 | 核对 | 结论 |
| --- | --- | --- |
| `horon-src/` 不进包（发布 TODO） | `tar tzf` 无 `horon-src`；`modules/memory/` 下也没有该目录；`r1/BLOCKED.md:13` 有记录 | 属实 |
| `release.yml` 不发移动端 | `on.push.tags: ['dsh-harness-v*']`，12 步里只有 pack/probe/checksum/gh release，无 `npm publish`、无 mobile 步骤（`r1/BLOCKED.md:5`） | 属实 |
| `tools/agent/README.md:209` 示例路径仍指已删旧包 | 现在第 209 行是 `modules/shell/project.json`（存在）；`grep -rn 'packages/dsh-(leftpanel|cockpit|…)' tools/agent/` 0 处 | **文档过时**：`cr2/BLOCKED.md:22`、`me4/BLOCKED.md` 仍写「未改」，实际已不指旧包 |
| `modules/memory/test` 的 skills 覆盖已补 | `test/skills-provider.test.mjs` 在，含 `skills:true 注册一个 provider` 等断言；`mod-memory` 393 与基线一致（ME4 第二轮 +8） | 属实 |
| 页面数 / 旧包名 / npm·市场 | 12 页的说法在 `packages/dsh-harness/README.md`、`tests/pages/README.md`、`docs/dsh-0.3-compat.md` 等处一致；根 `README.md`/`AGENTS.md`/`release.yml` 统一「不发 npm、不做市场条目」；旧包名只剩「搬自旧包 X」的溯源注释与必须保留的路由/数据目录/localStorage 键 | 属实 |

## 判据 8 · 残留 —— PASS

```
$ git -C chk-g2/dsh-plugins status --porcelain | wc -l      → 0
$ git -C lead status --porcelain | wc -l                    → 0        （lead 工作树没被碰）
$ ss -ltn | awk '…:13240$|:13241$|:13242$|:13243$'           → 无输出
$ pgrep -af "dsh/lib/bin.js web" | grep -v 13080             → 无输出（只有用户自己在 13080 的那一个）
$ ls chk-g2/iso                                             → 不存在（已删）
```

`iso/k13`、`iso/tarball`、`iso/isolated`、`iso/probe` 都由脚本自己 `rm -rf`；
我另外手工删过一次残留的 `iso/{isolated,k13}`。lead 工作树在我开工与收尾都是
`git status --porcelain | wc -l = 0`。

---

## 给主会话的建议

1. **别把「全仓 `pnpm run verify` exit 0」当成确定性事实**：`dsh-mobile-plugin` 的
   `test/mirror-push-recovery.test.cjs` 会偶发红（5 次真跑 2 次红、红的用例还不同）。要么在 G2/R2 记录里写成
   「允许一次重跑」，要么给这条测试加 `DSH_TEST_CONCURRENCY=1` 或修掉时序假设（合包分支没改过它，不属本次返工）。
2. **契约守卫补一条「value 与扫描命中一致」的断言**：现在改 value 不改 match 会假绿（已复现 exit 0）。
3. **把「`/api/plugin-updater/state` 会连 api.github.com」写进 README/AGENTS 的已知限制**：
   默认 `apiBase` 就是真 GitHub，只有门禁脚本写了 `127.0.0.1:9`；离线/限流环境下它降级为 `stale` 仍 200，
   所以页面不会挂，但「不连真 GitHub」这句话现在只对门禁装配成立。
4. **判据里「`/health.version`」这种叫法要对齐实现**：DSH 自身 `GET /health` 是 404，实际口径是
   `/context-domains/api/health` 的 `version`（K13/check-isolated 用的也是它），写清楚免得下一个人找错。
5. **`cr2`/`me4` 的 `tools/agent/README.md:209` 那条 BLOCKED 可以划掉**（现状已不指旧包），免得后面反复核。
6. 交付物只留在 `chk-g2/chk-g2-out/`，没有 patch 要往 `refactor/harness` 上打；要打进仓库就只提交
   `docs/plan/checks/g2/{CHECK.md,check/*}`。

## 附 A · `check/run-g2.sh` 最后一次运行

```
$ bash chk-g2-out/check/run-g2.sh          # FRESH=1：删掉旧 clone 重新 clone（HEAD 9007ca6）
== 0. 环境 … == 1. 克隆 … == 2. 安装（Done in 889ms）… == 3. 仓库形态 … == 4. 静态门禁 …
PASS pnpm run verify（18 projects / 29 tasks）
PASS agent:verify 7/7 + 9 包 1198 —— 摘要: 7/7 道门禁通过；9 个包 1198 个测试（fail=0, skipped=0）
PASS 基线与实测一致：kernel=104 / dsh-harness=35 / ui=13 / mod-shell=84 / mod-context-domains=134 /
     mod-archify=240 / mod-distribution=49 / mod-memory=393 / mod-credentials=146
PASS 契约守卫：不可变 41 条 0 失败 ｜ 设计基线 0 变化 ｜ 设计 token 审计 66/66 ｜ deps 1665 modules 0 违规
PASS eslint（核心路径 + 发行工具）退出码 0 ｜ manifest:check ｜ build 12 页 / 125 资产
PASS K13 17 passed（2.1m，逐个打开 12 个页面）
PASS release:pack（177 文件 / 125 资产 / 0.1.0）｜ release:probe 22 PASS
PASS tarball 真装进隔离 DSH：69 PASS ｜ check-isolated 默认装配：60 PASS
PASS iso-probe 全部通过（19 PASS）
PASS mut1/mut2/mut3 改坏后红（exit=1）+ 还原后绿
PASS 合包自有代码里没有 skip/todo/only
PASS 副本 git status 干净 ｜ lead 工作树 0 改动 ｜ 13240..13243 端口全部释放 ｜ 没有残留 DSH 进程 ｜ 隔离目录已删
结果：54 PASS / 0 FAIL
```

（完整输出：`logs/run-g2.log`；`SKIP_HEAVY=1` 的静态子集也在 `logs/run-g2-dry.log`，37 PASS / 0 FAIL。）

注意：`run-g2.sh` 的第 7 节走的是**门禁口径**（先写 `apiBase: http://127.0.0.1:9` 再起 DSH），
所以它不会连外网；「默认装配会连 api.github.com」这条证据来自我第一版探针的原始响应
`logs/updater-state-default-no-patch.json`，不重跑（避免再打外网）。

## 附 B：证据文件

- `logs/log-verify.log`（红）、`logs/log-verify2.log`（绿）、`logs/verify3.log`
- `logs/agent-verify.log`、`logs/contract-guard.log`、`logs/deps.log`、`logs/design-*.log`、
  `logs/manifest-check.log`、`logs/harness-build.log`、`logs/eslint-*.log`
- `logs/k13.log`、`logs/pack.log`、`logs/probe.log`、`logs/tarball.log`、`logs/check-isolated.log`
- `logs/iso-probe.log`、`logs/updater-state-default-no-patch.json`（默认装配那次真连 GitHub 的原始响应）
- `logs/m1-*.log`、`m2-*.log`、`m3-*.log`、`m3b-value-only.log`、`m3c-no-match.log`
- `logs/run-g2.log`（`run-g2.sh` 的完整重跑输出）
