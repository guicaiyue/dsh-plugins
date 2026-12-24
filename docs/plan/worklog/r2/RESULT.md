# R2 + R3 · RESULT（发版 · 文档迁移说明与发布演练）

分支 `wp/r2`（基于 `refactor/harness` `cfa588b`）。
一句话：写好 `docs/migration-from-eight-plugins.md`（卸旧八包 → 改用户层补丁 → 装 `dsh-harness` →
验证 → 回退）；文档收尾（根 README/AGENTS、skills/harness、dsh-0.3-compat、dsh-harness/distribution README）；
K13 加 `K13_PACKAGE_SOURCE`（tarball/URL，默认不变）；迁移演练 **32 PASS / 0 FAIL**（旧 8 包 → 新包，
数据都在 + 12 页全开；反向 `--reverse left-panel` D1 断言红）；发布演练 **46 PASS / 0 FAIL**
（A：按 Release 地址装 + K13 **17 passed**；B：mock GitHub API 从 0.1.0 升到 0.2.0，含 500 降级 /
资产版本坏 / 404 的反向验证）；顺手修了 `modules/distribution` 一个真 bug（`installBundle` 把拒绝折成
结果时误报 updated）+ 1 条回归测试；13 项门禁全 exit 0（`agent:verify` 7/7、9 包 **1199**、基线 1198，
mod-distribution 49→50）；`check-isolated` **60 PASS**；K13 默认 **17 passed**。

## 1. 交付物

| 文件 | 内容 |
| --- | --- |
| `docs/migration-from-eight-plugins.md`（新） | 旧八包 → `dsh-harness`：逐步命令、旧行/新行对照（`credentials-vaultwarden`→`harness-credentials` 等）、用户层补丁改法、冻结数据路径与 localStorage 键、行为变化、验证清单、回退办法 |
| `tools/release/check-migration.mjs`（新） | 迁移演练（默认 `iso-r2/migration`、端口 13245） |
| `tools/release/check-release-drill.mjs`（新） | 发布演练 A+B（默认 `iso-r2/release-drill`、13245–13247；桩只在 127.0.0.1） |
| `tools/release/lib/drill.mjs`（新） | 隔离/HTTP/起 DSH/Playwright 共用小工具 |
| `packages/dsh-harness/tests/pages/start-dsh.mjs` | 新增 `K13_PACKAGE_SOURCE=<tarball 绝对路径 \| http(s) URL>`（默认空行为不变）；K13 用户层补丁把 updater `apiBase` 钉到 `http://127.0.0.1:9` |
| `modules/distribution/src/host/updater.ts`（最小修） | `installFailureOf()`：`installBundle` 结果 `application: 'failed'`（或带 error）判失败；`application: 'applied'` 带 error 的旧透出保留 |
| `modules/distribution/test/update-actions.test.mjs` | 新增 1 条回归测试（mod-distribution 49→50） |
| 文档 | 根 `README.md`（迁移链接、演练命令、G3 待办）、`AGENTS.md`（迁移/演练/行 id 对照、更新器判失败）、`skills/harness/SKILL.md`（基线 10→9 包 + R2/R3 段）、`docs/dsh-0.3-compat.md`（R2/R3 段）、`packages/dsh-harness/README.md`（迁移链接 + `K13_PACKAGE_SOURCE` + 演练命令）、`modules/distribution/README.md`（失败结果判读） |
| `package.json` | `release:migration-check`、`release:drill` |
| `docs/plan/worklog/r2/**` | PROGRESS / BLOCKED / RESULT / evidence |

## 2. 验收逐项（实际命令 + 输出）

### 2.1 迁移演练（验收 1）

```
$ pnpm -s release:migration-check
== 1) 准备旧八包源码（main）并装进隔离 profile
   旧八包源码：git archive main（archify 现构建、credentials 提供 yaml 依赖）
PASS O1 旧八包全装齐（profile bundles 8 个 + dependencies 8 个、都是 link 本地源码） — bundles=10 deps=8
PASS O2 旧 /api/left-panel/state 200 且读到种子状态
PASS O3 旧 /context-domains/api/health 200
PASS O4 旧 archify 服务读到种子项目 — projects=1
PASS O5 旧 Horon 状态 200 且数据目录 = 隔离 HOME/.horon
PASS O6 旧凭证服务 ready：legacy ref 迁移进 Vaultwarden（credentialFormatVersion=1，credentials≥1） — counts={"refs":1,"credentials":1,"records":3}
PASS O7 旧 updater 状态 200（apiBase 钉在 127.0.0.1:9，不连真 GitHub）
PASS O8 旧 DSH 启动日志无 did not activate
PASS O9 旧驾驶舱 10 页（旧八包的页面都在） — tabs=10
PASS O10 旧「设计系统」页能打开
PASS O11 旧浏览器写入 localStorage horon:theme=dark（冻结键 storage.horon.theme）
PASS O12 旧 DSH 已停、端口释放
...
PASS M1 旧八包已全部卸掉（dependencies 为空、bundles 只剩 base + web-app）
PASS M2 用户层补丁改到新行（harness-credentials 三字段 + harness-distribution；不写 disabled: true）
PASS M3 新包装上（profile 依赖是 tarball、bundles 启用 dsh-harness、版本 0.1.0） — dep=file:<repo>/build/release/dsh-harness-0.1.0.tgz
PASS M4 新启动日志无 did not activate / has been registered
PASS M5 8 行 ACTIVE + 6 个模块 — rows=8 modules=6
PASS M6 旧行 id 不再出现在注册表（旧八行已清） — rows=dsh-harness,harness-archify,harness-context,harness-credentials,harness-distribution,harness-memory,harness-shell,harness-leftpanel
PASS M7 /context-domains/api/health 版本 0.1.0
PASS M8 /api/plugin-updater/state installedVersion 0.1.0
PASS D1 旧数据：left-panel.json 原样读（hidden + 集合 selectedId 保留）
PASS D2 旧数据：context-domains 技能预设仍生效（GET /presets 读得到） — presets=1
PASS D3 旧数据：archify 项目列表还在（projects.json 原样读） — projects=1
PASS D4 旧数据：Horon 数据目录/数据库原样在（~/.horon/horon.db） — db=true
PASS D5 旧数据：凭证读得到（新门面行 backend=vaultwarden ready、旧 ref 迁移的凭证还在、legacy yaml 未变） — counts={"refs":1,"credentials":1,"records":3}
PASS D6 旧文件都还在原路径（不搬数据）
PASS M9 驾驶舱 12 个标签与页面目录一致（顺序 / 标签；旧 10 页不额外出现）
PASS M10 12 页逐个打开，运行期 key 逐条对得上
PASS M11 12 页 0 未预期 console error / 4xx/5xx / 网络失败（只放行 4 条 horon 503/404）
PASS M12 浏览器 localStorage 保留（horon:theme=dark，旧浏览器 profile 原样）
PASS M13 新 DSH 已停、端口释放
PASS 收尾：假 Vaultwarden 已停、端口释放

结果：32 PASS / 0 FAIL
隔离目录已清理：/home/xirizhi/work/tmp/2026-12-23/iso-r2/migration（已删除）
migration drill 通过（旧八包 → dsh-harness，数据都在）
```

旧包从 `main` 源码装的两处已知缺口（写进文档与 BLOCKED）：archify 在 main 上无 `lib/`/`dist/`，演练里
现构建（`tsdown` + `tsc`，用工作树 `node_modules`）；旧 credentials 的 `yaml` 依赖由工作树
`node_modules/yaml` 提供。

**反向验证（红）**：

```
$ node tools/release/check-migration.mjs --reverse left-panel
FAIL D1 旧数据：left-panel.json 原样读（hidden + 集合 selectedId 保留） — {"version":1,"hidden":[],"collection":{"enabled":true,"selectedId":null}}
FAIL D6 旧文件都还在原路径（不搬数据）
PASS 反向验证（--reverse left-panel）：删掉旧数据后 D1 断言必须红 — 预期失败已命中（红）

结果：31 PASS / 2 FAIL
反向验证口径：只要求 D1 断言红（预期：已命中）
migration drill 反向验证通过（--reverse left-panel：D1 必须红）
```

（红是在迁移前删掉 `$DSH_HOME/left-panel.json`，新模块读不到种子 → D1/D6 红；脚本把「预期红命中」记通过，
exit 0。正常跑（上一条）还原为 32/0 绿。）

### 2.2 发布演练 A + B（验收 2）

```
$ pnpm -s release:drill
PASS 0 桩：Release 路径形状的版本化资产 + 稳定别名都可下载（内容同样是 0.1.0 tarball） — alias status=200 bytes=3022099/3022099
PASS 0b 桩：0.2.0 稳定别名可下载
== 演练 A：按 Release 地址装 dsh-harness 0.1.0 → 起 DSH → 整包页面测试
PASS A1 按 Release 地址装 0.1.0：dsh plugin add 退出码 0 — http://127.0.0.1:<stub>/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.1.0/dsh-harness-0.1.0.tgz
PASS A2 profile 依赖是 Release 地址（不是 link/本地路径）
PASS A3 profile bundles 启用 dsh-harness — ["@deepseek-ai/dsh-base","@deepseek-ai/dsh-web-app","dsh-harness"]
PASS A4 安装版本 0.1.0
PASS A5 起隔离 DSH：/context-domains/api/health 200
PASS A6 /health.version = 0.1.0
PASS A7 启动日志无 did not activate / has been registered
PASS A8 预检 DSH 已停、端口释放
== 演练 A：K13 整包页面测试（K13_PACKAGE_SOURCE=<release-url>，端口 13246）
PASS A9 K13 整包页面测试退出码 0 — exit=0
PASS A10 K13 17 passed（12 页逐个打开 + 装配自洽 + 凭证页等） — passed=17
PASS A11 K13 输出没有 failed
PASS A12 K13 后端口释放 — port 13246（K13 afterAll 收尾）
== 演练 B：更新器走本地 mock GitHub API（0.1.0 → 0.2.0），含降级态与失败态
PASS B1 初始安装 0.1.0（Release 地址）
PASS B2 mock GitHub API 返回 500：状态仍 200（stale，不崩） — status=200 stale=true
PASS B3 降级态带 github-releases 错误（错误被收进状态，不抛 500）
PASS B4 降级态：没有可安装候选（latest=null、status=unavailable）、已装版本仍 0.1.0
PASS B5 降级态更新请求干净失败（200 + ok:false + failed） — no GitHub Release tarball available for dsh-harness
PASS B6 降级态更新不改变安装版本（仍 0.1.0）
PASS B7 降级态下「插件更新」页照常渲染（0 未捕获异常 / 0 console error / 0 失败请求）
PASS B8 mock API 正常：看到 0.2.0 可更新（latest=0.2.0、status=update）
PASS B9 资产版本号改坏：更新失败（ok:false + failed，报 expected/unexpected-package） — {"status":200,"body":{"ok":false,"value":{"results":[{"status":"failed","name":"dsh-harness","error":"install failed (unexpected-package)"}]}}}
PASS B10 反向验证：版本号改坏后仍是 0.1.0、profile 依赖仍是 0.1.0 地址（失败被还原）
PASS B11 mock API 仍报 0.2.0（资产地址在，文件 404）
PASS B12 资产 404：更新失败（ok:false + failed） — {"status":200,"body":{"ok":false,"value":{"results":[{"status":"failed","name":"dsh-harness","error":"install failed (operation-error): Error: ERR_PNPM_TARBALL_HTTP_STATUS… HTTP 404…"}]}}}
PASS B13 资产 404 后仍是 0.1.0
PASS B14 还原资产：状态看到 0.2.0 可更新
PASS B15 POST /api/plugin-updater/update 真下载桩 tarball 并装成 0.2.0 — status=200 result=updated to=0.2.0
PASS B16 安装目录版本 0.2.0
PASS B17 profile 依赖换成 0.2.0 资产地址
PASS B18 演练 B 第一段 DSH 已停、端口释放
PASS B19 重启后 installedVersion = 0.2.0
PASS B20 重启后状态 current（已是最新 0.2.0）
PASS B21 重启后 stale=false
PASS B22 版本路由 /context-domains/api/health 报 0.2.0
PASS B23 8 行 ACTIVE + 6 个模块（升级后装配完整） — rows=8 modules=6
PASS B24 升级后启动日志无 did not activate / has been registered
PASS B25 驾驶舱 12 个标签与页面目录一致（顺序 / 标签）
PASS B26 12 页逐个打开，运行期 key 逐条对得上
PASS B27 12 页 0 未预期 console error / 4xx/5xx / 网络失败（只放行 4 条 horon 503/404）
PASS B28 演练 B 重启后的 DSH 已停、端口释放
PASS B29 更新链路走本地 mock GitHub API：请求里有 /repos/guicaiyue/dsh-plugins/releases — requests=35
PASS B30 下载走桩的 0.2.0 资产地址
PASS 收尾：演练端口全部释放（13245–13247）
PASS 收尾：本地桩已关闭

结果：46 PASS / 0 FAIL
隔离目录已清理：/home/xirizhi/work/tmp/2026-12-23/iso-r2/release-drill（已删除）
release drill 通过（演练 A + 演练 B）
```

- 0.2.0 tarball 的造法：`tools/release/pack.mjs --out <iso>/tgz/0.1.0` 后用临时把
  `packages/dsh-harness/package.json` 版本改成 `0.2.0` 再打一份、`finally` 还原（脚本逐字节核对还原）。
- **修了一个真 bug（演练 B 逼出来的）**：DSH 的 `pluginManager.installBundle` 不 reject，`change()` 把
  可预期拒绝折成结果 `{ application: 'failed', error: { code, diagnostic } }`。`modules/distribution`
  之前只看 resolve → 会把「资产版本对不上 / 下载 404」报成 `updated`（R3 首跑 B9/B12 红）。现在
  `installFailureOf()` 判失败：`install failed (unexpected-package)` / `install failed (operation-error): …`；
  `application: 'applied'` 带 `error` 的旧透出回归用例保留。`mod-distribution` 49→50。
- 不连真 GitHub：本地桩只绑 `127.0.0.1` 随机端口；演练 B 的 `apiBase` 指桩；迁移演练 / K13 的 updater
  `apiBase` 都钉 `http://127.0.0.1:9`。

**K13 默认行为不变（验收 5）**：

```
$ cd packages/dsh-harness && K13_PORT=13248 K13_ISO_ROOT=.../iso-r2/k13-default pnpm exec playwright test
...
  ✓  17 tests/pages/pages.spec.mjs:703:1 › 汇总：所有页面均已打开，控制台 0 error / 0 未捕获异常 / 0 失败请求（白名单除外）
  17 passed (2.1m)
[k13] 合计：控制台 error 0；未捕获异常 0；失败请求 0（白名单命中 8 条）
[k13] 清理：... 端口 13248 空闲；临时目录已删除
```

### 2.3 文档（验收 3）

- `ls packages` 仍只有六个：`devtools dsh-harness dsh-mobile-plugin protocol remote-engine test-fixtures`。
- 新增 `docs/migration-from-eight-plugins.md`，根 README 与 `packages/dsh-harness/README.md` 链到它；
  根 `README.md` / `AGENTS.md` / `skills/harness/SKILL.md` / `docs/dsh-0.3-compat.md` /
  `packages/dsh-harness/README.md` / `modules/distribution/README.md` 已更新（页面数 12、旧行→新行、
  只走 GitHub Release、不发 npm/不做市场、R2/R3 演练、G3 待办）。未改任何冻结标识值
  （`contract-guard: 不可变 41 条（失败 0 条）`）。

### 2.4 门禁（验收 4）

```
$ bash /tmp/r2-gates.sh   （日志：docs/plan/worklog/r2/evidence/gates.log）
EXIT[verify-all]=0      # 9 projects / 29 tasks
EXIT[manifest-check]=0  # harness-manifest:check ok（三份装配产物与模块清单一致）
EXIT[build]=0           # harness build ok: 页面 12 个，require.async 12 处；模块资产 125 个文件
EXIT[inventory]=0       # dsh-api inventory: 68 uses / 35 names；inventory:check ok
EXIT[eslint-modules]=0  # eslint modules libs packages/dsh-harness
EXIT[eslint-tools]=0    # eslint tools/release tools/harness-manifest
EXIT[deps]=0
EXIT[design-lint]=0     # baseline: {"status":"ok","baselineTotal":0,"currentTotal":0}
EXIT[design-baseline]=0
EXIT[design-tokens]=0   # Token 审计：3 个设计，20 个角色，66 项对比；✔ Token 审计通过
EXIT[contract-guard]=0  # contract-guard: 不可变 41 条（失败 0 条），允许变更 11 条，随 M4 搬走 8 条
EXIT[tools-test]=0      # ℹ tests 22 / pass 22 / fail 0
EXIT[agent-verify]=0
  摘要: 7/7 道门禁通过；9 个包 1199 个测试（fail=0, skipped=0）
  package dsh-harness — tests=35 · 基线 35      package kernel — 104 · 基线 104
  package mod-archify — 240 · 基线 240           package mod-context-domains — 134 · 基线 134
  package mod-credentials — 146 · 基线 146       package mod-distribution — 50 · 基线 49，+1（基线可更新）
  package mod-memory — 393 · 基线 393            package mod-shell — 84 · 基线 84
  package ui — 13 · 基线 13
  baseline: 当前实际合计 1199 · 基线文件记的是 1198 · 1 个包实际数大于基线（mod-distribution 49→50）
```

**测试数变化如实报关**：`mod-distribution` 49 → 50（新增 `installBundle` 失败结果回归测试 1 条），
合计 1198 → **1199**。本轮**未跑** `record.mjs`（`tools/baseline/**` 未动），基线待主会话重录。

**`check-isolated` 默认（验收 4）**：

```
$ HARNESS_CHECK_PORT=13249 HARNESS_CHECK_ISO_ROOT=.../iso-r2/iso-check node tools/harness-manifest/check-isolated.mjs
结果：60 PASS / 0 FAIL
隔离 DSH 验证通过
   13249 端口已释放：true；残留进程（13249）：无
```

### 2.5 端口 / 进程 / 临时目录（验收 5）

- 端口 13245–13249 全部空闲（`ss -ltnp | grep -E '1324[5-9]'` 无输出）；演练脚本每个阶段收尾都断言过。
- 无残留演练进程：`pgrep -af "dsh/lib/bin.js web|mock-vaultwarden|check-release-drill|check-migration"` 只剩
  与本任务无关的既有 13080 主 GUI 进程（未触碰）。
- 隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-r2` 已整体清理（演练日志已复制到
  `docs/plan/worklog/r2/evidence/`）；K13 / check-isolated 各自的隔离目录也在收尾里删掉。
- 未 push、未打标签、未发版、未改 main、未动 `~/Projects/dsh-plugins` 与 `~/.dsh`、未访问
  `127.0.0.1:13080`/:3080、未连真 GitHub、未全局安装。

## 3. 证据（`docs/plan/worklog/r2/evidence/`）

- `migration.log`（32 PASS / 0 FAIL）
- `migration-reverse.log`（D1 红命中）
- `release-drill.log`（46 PASS / 0 FAIL）
- `k13-default.log`（17 passed）
- `check-isolated.log`（60 PASS / 0 FAIL）
- `gates.log`（13 项门禁 exit 0 + `agent:verify` 摘要）

## 4. 提交

- 实现 + 文档 + 演练脚本 + 工作记录：`9d790ad`（`feat(release): R2/R3 迁移文档 + 迁移演练 + 发布演练…`）
- 本文件哈希补记：下一条提交（`docs(plan): R2/R3 哈希补记`）

`git status --porcelain | wc -l`：`0`（`9d790ad` 之后；补记提交之后同样为 0）。
