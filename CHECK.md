# K12b 检查报告（wp/k12b @ 98396c2）

**结论站得住。** 两个包的验收数字、反向验证、旧测试完整性、用户目录隔离都能独立复现；未发现假检查或阻断问题。3 条非阻断观察见第 5 节。

- 工作树：`/home/xirizhi/work/worktrees/dsh-plugins/k12b`，分支 `wp/k12b`，被检查提交 `98396c2`
- 检查产物：本文件 + `check/run-check.sh`（只写这两处；未改开发产物一个字节，`git diff --diff-filter=MD 98396c2^ 98396c2 -- packages/*/test` 为空）
- 所有反向验证在副本里做：`/home/xirizhi/work/tmp/2026-12-23/chk-k12b/copy/`，工作树源码未动
- 未启动 DSH、未访问 `127.0.0.1:13080` / `:3080`、未 push、未全局安装；对 `~/.dsh`、`~/.horon` 只做元数据与 strace 路径检查，未读其内容
- 复现命令：`bash check/run-check.sh`（从零重跑全部探测，临时产物退出时清理）

## 1. 三件事之一：读脚本找假检查（逐文件）

先做静态扫描（`check/run-check.sh` 第 3 节）：

```text
===== 3. skip/todo/only/宽松断言（新测试文件中应无命中） =====
none
package scripts:
dsh-context-domains {"lint":"node scripts/syntax-check.mjs","test":"node --test \"test/**/*.test.*\"","verify":"npm run lint && npm run test","prepublishOnly":"npm run verify"}
dsh-plugin-updater {"test":"node --test \"test/*.mjs\"","check":"node --check index.js && node --check client/client.js","verify":"node scripts/syntax-check.mjs && node --test \"test/*.mjs\""}
```

逐文件判断（读源码 + 读测试 + 实际运行）：

| 文件 | 实际触发的东西 | 判断 |
| --- | --- | --- |
| `test/_http-harness.js` | 夹具：`mkdtempSync` 临时 `DSH_HOME`、假 req/res、用真实 `registerHttp` 装配路由 | 不匹配测试 glob，不是测试；无断言、无吞错 |
| `test/http-catalog.test.js`（4） | 真 `registerHttp` → 真 handler → 真 `catalog()`/`listPluginInfos`/`groupSkillsByPlugin`，读响应 JSON 与磁盘 disabled 目录 | 行为测试；非 grep/存在性 |
| `test/http-endpoints.test.js`（14） | 真 handler + 真 `createStore` 落盘到临时目录；断言 status、返回结构、`readFileSync(store.file)`、`existsSync` 搬运结果 | 行为测试；文件存在性只是调用后的副作用断言 |
| `test/http-skill-read.test.js`（2） | 真 handler 读临时磁盘 `SKILL.md`、项目级 cwd、disabled 目录、provider `get()` | 行为测试 |
| `test/plugin-match.test.js`（8） | 直接调 `normalizePluginName` / `matchPlugin` / `groupSkillsByPlugin` 并断言返回值 | 行为测试（纯函数） |
| `test/skill-group-toggle.test.js`（7） | 直接调 `planHiddenTargets` / `planPresetTargets` / `sessionPresetOf` / `shadowSkill` / 真 `createPresetMasker`（假 agent 与假 skills 服务） | 行为测试 |
| `test/store-version.test.js`（9） | 真 `createStore` 读/写/迁移/坏文件备份/并发/0600 原子写，读回磁盘 JSON | 行为测试；第 1 条只调路径函数（见第 5 节） |
| `test/release-parse.test.mjs`（6） | 直接调 `latestFromRelease` / `collectLatestReleases`，输入假 Release 清单 | 行为测试 |
| `test/state-http.test.mjs`（8） | 真 `createUpdater` + 真 `handleStateRequest` / `registerHttp`；假 fetch、假 pluginManager | 行为测试；假的是外部网络与宿主服务 |
| `test/update-actions.test.mjs`（6） | 真 `createUpdater` / `updatePackage` / 真 `registerTool`；假 fetch、假 manager、假 Release 清单 | 行为测试；第 1 条含默认清单常量断言（见第 5 节） |

- 没有 `|| true`、没有 skip/todo/only、没有 `assert.ok(...)` 这类什么都放过的断言。
- 没有只 grep 源码文本或只看退出码的断言；所有测试都调用真实函数/路由并读返回值或落盘结果。
- 假对象只出现在外部边界：`fetch`（网络）、`pluginManager`（宿主服务）、`skills`/`agentPresets`（宿主服务）、`budget`/`presetMasker`（同插件注入的服务）。符合 M1-RULES「外部进程可以换假的」。
- 期望值写死的地方：错误消息字符串、schema `version: 7`、`defaults.managed.length === 8`、压缩阈值上下界。前几项是接口契约基线，合理；`managed.length === 8` 偏脆（见第 5 节）。

## 2. 三件事之二：对照 K12b 验收

### 验收 1：两个包 `verify` 退出 0，测试数 ≥ 39/14，0 失败 0 跳过

开工基线（只跑旧测试文件，独立重跑）：

```text
===== 1. 基线（只跑开工时已有的旧测试文件） =====
context-domains old-only: ℹ tests 39 ℹ pass 39 ℹ fail 0 ℹ skipped 0 ℹ todo 0 
plugin-updater old-only: ℹ tests 14 ℹ pass 14 ℹ fail 0 ℹ skipped 0 ℹ todo 0 
```

现在（`pnpm -s nx run <包>:verify --skip-nx-cache`，独立重跑）：

```text
===== 5. 验收 1：两个包 verify（--skip-nx-cache，0 失败 0 跳过） =====
context-domains verify exit=0
语法检查通过：29 个文件 ℹ tests 83 ℹ pass 83 ℹ fail 0 ℹ skipped 0 ℹ todo 0 
plugin-updater verify exit=0
语法检查通过：17 个文件 ℹ tests 34 ℹ pass 34 ℹ fail 0 ℹ skipped 0 ℹ todo 0 
```

新增测试数对得上：

```text
===== 2. 新测试文件里的 top-level test 数（应 = 83-39 / 34-14） =====
test/http-catalog.test.js:4
test/http-endpoints.test.js:14
test/http-skill-read.test.js:2
test/plugin-match.test.js:8
test/skill-group-toggle.test.js:7
test/store-version.test.js:9
test/release-parse.test.mjs:6
test/state-http.test.mjs:8
test/update-actions.test.mjs:6
新增合计: context-domains=44 plugin-updater=20
```

### 验收 2：反向验证（开发贴了红绿；我独立重做 4 次，均在副本里）

| 改坏的逻辑 | 改法 | 红（exit / pass / fail） | 失败测试 |
| --- | --- | --- | --- |
| context-domains `GET /catalog` 待重启判定（`lib/http.js`） | `pending: true` → `false` | exit=1，83 / 82 / 1 | `GET /catalog：按级别列出非项目级 skill…` |
| context-domains 技能预设保留名单（`lib/preset-hide.js` `planPresetTargets`） | 删掉 `if (keep.has(name)) continue` | exit=1，83 / 79 / 4 | `planPresetTargets`×2、masker 相关×2 |
| plugin-updater「不更新自己」（`lib/config.js` `DEFAULT_MANAGED`） | 把本插件塞进默认清单 | exit=1，34 / 32 / 2 | `不更新自己：默认托管清单与状态都不含本插件…`、旧 `config: defaults…` |
| plugin-updater 版本化 tag 平局优先（`lib/releases.js` `betterCandidate`） | 去掉 versionedTag 平局规则 | exit=1，34 / 33 / 1 | `collectLatestReleases：…同版本优先版本化 tag…` |

原始输出节选：

```text
===== 7. 反向验证（在副本里改坏被测逻辑；红 → 还原绿） =====
patched: catalog pending true -> false
cd-break1: exit=1 ℹ tests 83 ℹ pass 82 ℹ fail 1 ℹ skipped 0 ℹ todo 0 
    ✖ GET /catalog：按级别列出非项目级 skill，带出插件组、预设、关闭记录与项目根
patched: removed keep guard in planPresetTargets
cd-break2: exit=1 ℹ tests 83 ℹ pass 79 ℹ fail 4 ℹ skipped 0 ℹ todo 0 
    ✖ masker：技能预设只保留名单内的 skill，其余（含项目级）全遮；改名单后重算
    ✖ masker：全局隐藏名单与技能预设同时生效时目标去重，只投一份 stub
    ✖ planPresetTargets：不在保留名单里的可见 skill 全挑出来（含项目级）
    ✖ planPresetTargets：只保留名单内的，其余（含项目级）全挑出来
patched: added self entry to DEFAULT_MANAGED
pu-break3: exit=1 ℹ tests 34 ℹ pass 32 ℹ fail 2 ℹ skipped 0 ℹ todo 0 
    ✖ 不更新自己：默认托管清单与状态都不含本插件；显式加入才可更新
    ✖ config: defaults, invalid values fallback, custom managed
patched: removed versioned-tag tie-break
pu-break4: exit=1 ℹ tests 34 ℹ pass 33 ℹ fail 1 ℹ skipped 0 ℹ todo 0 
    ✖ collectLatestReleases：多插件各取最新，同版本优先版本化 tag，忽略草稿与未知项
--- 还原（副本原始状态）应全绿 ---
context-domains pristine: ℹ tests 83 ℹ pass 83 ℹ fail 0 ℹ skipped 0 ℹ todo 0 
plugin-updater pristine: ℹ tests 34 ℹ pass 34 ℹ fail 0 ℹ skipped 0 ℹ todo 0 
```

### 验收 3：`run-many` 退出 0

```text
===== 6. 验收 3：run-many verify =====
run-many exit=0
  Run duration:      11.2s
  Cache:             Skipped (--skip-nx-cache)
  Critical path:     11.2s (2 tasks)
```

### 任务书「做什么」逐项

- context-domains 每条接口：`lib/http.js` 的 handler 共 12 条，新测试 URL 中 12/12 出现（脚本第 4 节）：
  `GET /health`、`GET /catalog`、`POST /compaction`、`POST /skills/toggle`、`POST /preset-skills/toggle`、`GET /presets`、`POST /presets/save`、`POST /presets/delete`、`POST /session-preset`、`POST /plugins/toggle`、`POST /plugins/link`、`POST /skill/read`。
  另外覆盖了 404/坏 JSON/413/500/503/409 等错误边界。
- state.json 读写与迁移：v1 旧结构（domains/sessions 丢弃）、v3–v6 旧字段（hidden/mode→keep、坏行丢弃、去重）、未来版本只读、坏 JSON 备份留证、mutate 失败不落盘、并发串行、0600 原子写。
- skill 组开关判定：`planHiddenTargets`、`planPresetTargets`、`sessionPresetOf`、`shadowSkill`、masker 去重/降级/补挂/撤销。
- provider 模糊匹配边界：归一规则、精确>后缀>包含、同分取先、entryId 兜底、filesystem/runtime 跳过、别名、手工绑定优先与失效回落。
- plugin-updater：`/api/plugin-updater/state` 结构（顶层与 package/latest 键集合）、缓存/TTL/304、错误降级、假 Release 清单解析、不更新自己（默认清单/state/updatePackage 拒绝 + 显式加入逃生口）、下载/校验失败原样报错、already-installed 归 up-to-date、工具逐项汇报。
- 一律临时 `DSH_HOME`：新测试用 `mkdtempSync` 并 `after` 恢复/删除；见第 4 节。

## 3. 分包探测五条

1. **测试数变化**：context-domains 39 → 83（+44），plugin-updater 14 → 34（+20）；新增 top-level test 数正好 44 / 20（见第 2 节）。
   **行为测试占比**：新增 64 条里，63 条以行为为主（调路由/函数/落盘并读返回值）；1 条（`store-version.test.js` 第 1 条）只调 `dshHome/dataDir/stateFile` 路径函数、无 I/O，属纯路径/常量级；**0 条**是只测存在性或只 grep 文本。`update-actions` 第 1 条混有默认 `managed` 清单常量断言，但同时调了 `state`/`updatePackage`，不算纯常量。
2. **反向验证**：自己重做 4 次，全部红→绿（见验收 2）；不是照抄开发的改法（开发改的是 `normalizePluginName` 与 `installBundle` already-installed 分支，我改的是 catalog pending、planPresetTargets keep、DEFAULT_MANAGED、versionedTag 平局）。
3. **用户目录**：测试源码只写 `mkdtempSync(tmpdir())` / 临时 `DSH_HOME`；`store-version` 第 1 条只计算 `os.homedir()` 路径，不落盘。用 `strace -f -e trace=%file` 跑两个包全部测试（`DSH_HOME=/home/xirizhi/.dsh` 继承自 shell），指向 `$HOME/.dsh|.horon|.agents` 的调用数为 **0**；元数据快照里 `~/.dsh/context-domains`（含 `state.json` mtime/size）、`~/.dsh/skills`、`~/.agents` 均未变，`~/.horon` 文件数不变（仅 `horon.db` 的 newest 时间变化，来自 Horon 服务自身）。原始输出：

```text
===== 8. 用户目录隔离（strace 文件系统调用 + 元数据；不读内容） =====
DSH_HOME=/home/xirizhi/.dsh HOME=/home/xirizhi
traced context-domains exit=0
traced plugin-updater exit=0
strace 中指向 $HOME/.dsh|.horon|.agents 的调用数: 0
--- 元数据 before/after diff ---
4c4
< /home/xirizhi/.horon files=3205 newest=1797996228.2559865940
---
> /home/xirizhi/.horon files=3205 newest=1797996228.9529895730
```

4. **skip/todo/宽松断言**：新测试文件无 `.skip`/`.todo`/`.only`/`assert.ok(`；断言以 `equal/deepEqual/match/rejects` 为主。个别 `typeof … === 'number'` 是弱断言，但同一条测试里都有更强的结构断言兜底。
5. **旧测试是否被改松/删除/改期望**：提交 `98396c2` 只新增 10 个测试文件 + `PROGRESS.md` + `BLOCKED.md`；`git diff --diff-filter=MD 98396c2^ 98396c2 -- packages/*/test` 为空，`package.json` 也未改；只跑旧测试文件仍是 39/14 全绿（见第 2 节）。

## 4. 环境与隔离

- 检查期间未启动 DSH；未访问 `127.0.0.1:13080`、`:3080`；未 `git push`、未打标签、未全局安装。
- 检查脚本只写 `check/`、`CHECK.md` 与 `/home/xirizhi/work/tmp/2026-12-23/chk-k12b/`；临时目录退出时清理。
- 未读 `~/.dsh` 内容；只做文件元数据与 strace 路径计数。
- 残留进程：`pgrep -af '[n]ode --test'` 无输出。k12b 的 nx daemon（pid 148561）启动于 11:09:41，早于本检查会话（11:10:48），不是本检查起的；本检查的 `pnpm nx` 复用了它。
- 提交后 `git status --porcelain` 为 0 行。

## 5. 非阻断观察（不影响「站得住」）

1. `update-actions.test.mjs` 第 1 条把 `defaults.managed.length === 8` 写死：以后正常新增一个 sibling 插件时，「不更新自己」规则仍成立但这条会误红；建议改成「不含本插件 + 包含当前已知项」或随清单同步更新。顺带：`packages/dsh-plugin-updater/README.md:100` 写「默认的六个」、`lib/config.js:141` 警告写 `default five plugins`，与实际 8 项不一致（既有文档陈旧，非本包引入）。
2. 「下载失败、校验失败」测试是让假 `pluginManager.installBundle` 抛错：本包只负责把错误透传/归类，真实下载与校验在宿主 `pluginManager`。符合 M1-RULES 的外部进程可假，但这条验收钉的是本包错误处理，不是下载/校验实现；合包后若下载/校验迁入新模块，需补真测试。
3. `store-version` 的迁移样本是 v1 与 v6（含 hidden/mode），另有未来 v99；v2/v4/v5 未单独列。`normalizeDocument` 只对 `> 7` 分支，低版本没有独立行为，因此不构成行为缺口；第 1 条仅验证路径函数（无 I/O），强度低于其余 8 条。
4. `http-catalog` 等测试在模块顶层建临时 `DSH_HOME`，`after` 恢复；若在 import 阶段就抛错，可能留下临时目录。正常路径未发现残留（strace/元数据）。

## 6. 给主会话的建议

- 合包后保留本包的 `check/run-check.sh`，每次改这两个模块先跑一遍，红绿与隔离会一起复验。
- 「不更新自己」测试不要依赖 `managed.length === 8` 这种数字；规则（默认清单不含本插件）才是要守的契约。
- 下载/校验迁入合包新模块时，为真实下载与校验补行为测试；现有 updater 测试只覆盖错误透传与 already-installed 归类。
- 继续要求测试用 `mkdtemp` + 显式临时 `DSH_HOME`，不写用户目录；CI 可用 `strace -e trace=%file` 或 HOME 隔离做同类复核。
- 旧测试原样保留（不删、不放宽）的做法应作为后续工作包的基线要求。
