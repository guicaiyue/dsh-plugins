# DS1 · CHECK（分发模块：只做自更新）

**总判断：要加限定条件**——核心行为（只做自更新、假 Release 检查+更新、冻结面、隔离 DSH）站得住，测试 47/0/0 与旧包 34/0/0 实测为真；但有 4 条限定/待裁决（locale 注册的机制说明与实际不符、client 生命周期断言从运行时降为源码 grep、契约清单 4 条仍指向旧包、新路由需主会话确认），均不需要 DS1 返工，见文末「给主会话的建议」。

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/ds1`（分支 `wp/ds1`，HEAD `a1eed24`，基于 `858f5a2`）；检查产物只写 `docs/plan/checks/ds1/**`，临时目录 `/home/xirizhi/work/tmp/2026-12-23/chk-ds1/`（已清）。开发文件一个字节未改；全部探测可用 `bash docs/plan/checks/ds1/check/run-check.sh` 从零重跑（最后一次输出在 `check/last-run.txt`，证据在 `check/evidence/`）。

---

## 探测 1 · 「只做自更新」是不是真 —— **是**

命令：`node docs/plan/checks/ds1/check/probe1-self-only.mjs`（直接 import 工作树 TS，只读）

- 缺省受管清单只有一条：`managed=[{"dir":"dsh-harness","name":"dsh-harness","pack":"dsh-harness"}] warnings=[]`。
- **造了一份旧 8 包 `managed` 配置实测**：8 条全部被忽略并逐条 warn，过滤完为空退回内置自条目再 warn：
  ```
  PASS  旧 8 包 managed 配置：全部忽略并逐条 warn，受管清单仍只有本包 — warnings=["managed entry @xirizhi/dsh-leftpanel ignored: distribution only updates dsh-harness", … 共 8 条 … ,"managed list has no dsh-harness entry, using the built-in self entry"]
  PASS  旧 8 包 managed 配置下：state 只有 dsh-harness 一行，listBundles 只问本包 — warns=9 条（其中 ignored=8）
  PASS  别包选择器一律 unknown managed plugin（无逃生口） — 5 个别包选择器全部拒绝，installBundle 0 次
  PASS  本包可检查可更新（旧配置下也能把 dsh-harness 升上去） — spec=https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.2.0/dsh-harness-0.2.0.tgz
  ```
  混合配置（本包条目写成 `@xirizhi/dsh-harness` + 一个 `dsh-leftpanel`）：归一化本包并 warn、忽略别包；空/非法/重复 `managed` 也退回本包一条并 warn。
- **「不更新自己」规则/文案/分支**：`modules/distribution` 全量扫描，用户可见文案 50 条 × 中英（`UPDATER_MESSAGES`）、`PACKAGE_COPY`、两个页面组件非注释部分、宿主/页面**构建产物的字符串字面量**里都没有「不更新自己 / 其它插件 / 其他插件 / other plugins / 兄弟插件」；宿主与共享层没有排除自身的规则分支；`src/` 非注释部分 0 处旧八包名（旧包名只在 7/9 个测试文件里当「必须被忽略」的夹具）。旧包仍保留旧八包清单与旧规则（对照，说明旧包确实没改）。
- 注释/README 里出现的「不更新自己」「兄弟插件」是在描述「删掉了什么」，不是残留文案（probe1 已把注释与运行时文案分开核）。

## 探测 2 · 假 Release 真走通 —— **是（我独立重跑，且比开发多走了一步真 DSH）**

命令：`node docs/plan/checks/ds1/check/probe2-fake-release.mjs`（自己起本地 HTTP 假服务 + 假 `pluginManager`，经**真实** `handleStateRequest` / `handleUpdateRequest` 驱动，不连网）

```
PASS  假 Release：GET /state 解析最新版（跳过草稿/预发布/别包），POST /update 走 installBundle 并落盘 — 检查→0.2.0（asset dsh-harness-0.2.0.tgz）；更新→updated 0.1.2→0.2.0；落盘 …/dsh-harness/0.2.0
PASS  假 Release：只有 dsh-harness-latest 别名标签时仍能解析并安装（版本化资产名） — 别名标签解析 → assetUrl=http://127.0.0.1:…/releases/download/dsh-harness-latest/dsh-harness-0.2.0.tgz，安装成功
PASS  假 Release：没有本包 Release 时 state 报 unavailable，POST /update 返回 failed 且不落文件 — update → failed: no GitHub Release tarball available for dsh-harness
PASS  假 Release 负向：资产 404 与内容被篡改都原样报错、不落文件；还原后同一调用变绿 — 404 → download failed: HTTP 404；篡改 → checksum mismatch: expected sha256:…, got sha256:…；还原 → updated
PASS  POST /api/plugin-updater/update：方法/JSON/参数校验与错误码 — GET→405；坏 JSON→400 invalid-body；8 种缺参 body→400 invalid-request；别包→200 ok=false failed；all=true→只更本包
PASS  registerHttp：state（GET/POST）+ update（POST）都注册到 connection.fetch；缺 connection 不抛错
PASS  真 DSH 的 installBundle 契约：URL 当 tarball spec、pnpm add、expected 校验 name@version、enabled、already-installed — 5 条契约都在；真 DSH 源码里没有 sha256/checksum 校验
```

**关键限定（sha256 校验在假 manager 里，不在产品里）**：e2e 里的「sha256 校验 + 解压 + 写回」是测试里假 `pluginManager.installBundle` 做的；真 DSH 的 `installBundle` 是 `pnpm add <tarball URL>`，再按 `options.expected` 校验安装出的 `name@version`（源码：`node_modules/@deepseek-ai/dsh-plugin-manager/lib/index.js` 的 `parseInstallSpec`/`TARBALL_SPEC`、`runPnpm([...,"add",installSpec])`、`expected.name`/`expected.version`、`options?.enabled !== false`、`ManagementFailure("already-installed")`）。DS1 产品代码本身不做 sha256，也没有引入新的校验。

**我额外做的真 DSH 实测**（开发没做：它的隔离 DSH 是 `link:` 本地安装，更新动作只走到「拒绝覆盖本地安装」）：`node docs/plan/checks/ds1/check/probe7-real-update.mjs` 把 `dsh-harness` 从本地假 Release 的 tarball URL 装进隔离 profile（0.1.0），再走新增路由让**真** `pluginManager.installBundle` 升级：

```
profile dependencies={"dsh-harness":"http://127.0.0.1:…/releases/download/dsh-harness-v0.1.0/dsh-harness-0.1.0.tgz"}
更新前 state：HTTP 200 installed=0.1.0 latest=0.2.0 status=update action=update sourceKind=release
POST /api/plugin-updater/update → HTTP 200 ok=true results=[{"status":"updated","name":"dsh-harness","from":"0.1.0","to":"0.2.0","sourceUrl":"…dsh-harness-v0.2.0/dsh-harness-0.2.0.tgz","result":{"application":"applied","enabled":true,"stage":"enable","changed":true,"warnings":[]}}]
更新后 state：HTTP 200 installed=0.2.0 latest=0.2.0 status=current action=null
更新后 profile dependencies={"dsh-harness":"http://127.0.0.1:…/dsh-harness-v0.2.0/dsh-harness-0.2.0.tgz"}
真 DSH 更新动作：PASS
```

结论：「检查 + 更新」在**真 DSH** 里也确实走通（不是只有假 manager）。真 DSH 里 `installBundle` 被假替换只发生在测试；隔离 DSH 里用的是真实现。

## 探测 3 · 新接口 `POST /api/plugin-updater/update` —— **未破坏冻结面；鉴权与 state 同级**

- 注册方式与 state 相同：`ctx.inject(['connection'])` → `connection.fetch.register({ path, methods, requestBody: 'buffered', fetch })`（`modules/distribution/src/host/http.ts:125-173`），即 DSH 的**已认证 Fetch 路由**。隔离 DSH 实测（见探测 5）：未认证 `GET /state` 401、未认证 `POST /update` 401；认证后 `GET /state` 200、`POST /update` 200。
- 请求体校验/错误码：非 POST → 405 `method-not-allowed`；非 JSON → 400 `invalid-body`；`{}`/`{all:false}`/空 `name`/数组/null/字符串/数字/布尔 → 400 `invalid-request`；`name` 指向别包 → HTTP 200 `ok:false`、`results[0].status=failed`、`unknown managed plugin`；`all:true` 只遍历受管清单（只有本包）；`refresh:true` 透传强制刷新。
- 与旧 `/state` 关系：`/state` 行为未变（GET/POST、`refresh`、响应 `{ok,value}`、401/405/400/500 语义都有测试）；`/update` 内部调用同一个 `updater.updatePackage`，后者复用 `state()` 的缓存与解析。页面「更新到 x.y.z」按钮从旧包 `remote.pluginManager` 改为 POST 这条路由。
- 冻结面：`tools/contract-guard/check.mjs` exit 0、OK **41** 条；`tools/contract-guard/identifiers.json` 未改（旧包仍在，4 条 plugin-updater 标识的 `source.file:line` 继续有效）；新路由不在不可变组（新增对外面，不是冻结面）；`libs/dsh-api` 清单只统计 `ctx.inject/service/event/slot/page`，不含 HTTP 路由，所以新路由不出现在那里（预期）。
- **待主会话确认**：这是一条新增对外路由（旧包没有）。鉴权级别与 `/state` 一致、不泄露 token（`/state` 测试断言响应里不含 token），但它是新增面，需主会话确认接受（DS1 已在 `BLOCKED.md` 第 4 节报备）。

## 探测 4 · 测试真假与覆盖 —— **47/0/0 真；我重做的反向验证红→绿成立；有 1 处断言强度降级**

命令：`bash docs/plan/checks/ds1/check/probe3-reverse.sh`（在 `git archive HEAD` 的干净副本里改，只读工作树）

- 基线：`ℹ tests 47 ℹ pass 47 ℹ fail 0 ℹ skipped 0 ℹ todo 0`；旧包 `34/0/0`；没有 `skip/todo/only`。
- **我自己重做的 4 组反向验证（不复用开发的 A/B/C）**：
  | 改坏什么 | 红 | 还原 |
  | --- | --- | --- |
  | 删 `latestFromRelease` 的草稿过滤 | 46/1（release-parse） | 47/47 |
  | 两道草稿过滤一起失效（`latestFromRelease` + `collectLatestReleases`） | 42/5（含 `release-e2e` 两条、`update-actions` 的检查解析） | 47/47 |
  | 删 `updatePackage` 的「本地 link 安装不覆盖」保护 | 45/2（updater 与 update-actions 各一条） | 47/47 |
  | 删旧 `managed` 非本包条目的忽略分支 | 45/2（`只做自更新` 与 `config` 两条） | 47/47 |
  附带观察：草稿过滤有两道（冗余），只删一道时 e2e 仍绿、只有 release-parse 那条红；两道一起删才让 e2e 红——这不是缺陷，是纵深防御。
- **旧包 34 → 新模块 47 的映射**（逐条核对测试名）：
  - 31 条旧行为逐条重测：release-parse 6、state-http 8、update-actions 6、updater 11（其中 update-actions 的「不更新自己」被同位置的「只做自更新」替换）。
  - 3 条被新设计取代：`pack`（npm pack 入口 → 构建产物/清单断言，2 条，更强）、`client-selfcheck` 2 条（旧 client bundle vm 自检 → 5 条客户端约束/文案/视图/API/刷新测试）、`update-actions` 的「不更新自己」（→「只做自更新」，断言更严：默认清单、旧配置忽略 warn、别包选择器拒绝、自身可更新）。
  - 新增 13 条：`release-e2e` 3、`distribution.host` 3、`distribution.module` 3、`pack` 多 1、`client-selfcheck` 多 3。
- **断言强度不降的核对**：`state-http`/`updater`/`update-actions`/`release-parse` 的旧断言只加不减（例如 state 的 `packages.length` 从「两包」变「只有本包 + 别包被忽略」；`registerHttp` 从 1 条路由变 2 条）。
- **1 处降级（限定）**：旧 `client-selfcheck` 第 1 条在 `node:vm` 里**运行**真实浏览器 bundle，断言「apply 后注入 `<style data-dsh-plugin-updater>`、清理时 `style.remove()`、`face.install` 返回值、`off()` 可调用」；新 `client-selfcheck` 第 5 条只对 `PluginUpdaterPage.tsx` 做**源码正则**（`style.setAttribute(STYLE_ATTRIBUTE, '')`、`style.remove()`、`window.clearInterval(timer)`、`removeEventListener('visibilitychange'`）。也就是「样式注入/清理、定时器清理」的**运行时**断言变成了静态 grep；`face.install` 那条由 Host 路由测试 + 真 DSH 实测（probe7）覆盖。K13 页面测试只覆盖「页面能开、0 console error」，不覆盖卸载清理。`BLOCKED.md` 第 2 节写了「2 条被取代 → 5 条替代断言」，但没点出这一条运行时→静态的降级。建议主会话在基线/交接里写明（不要求返工）。
- 另：新 `client-selfcheck` 的 locale 键测试断言了 48 个旧键 + 2 个新键 + 9 个被删键（6 个 `pkg*` + 3 个 `desc*`），但 12 个被删键里还有 `descContextDomains`/`descArchify`/`descCredentialsVaultwarden` 没被断言不存在，也没断言键集合「恰好」是 48+2；现在实际集合是干净的（probe1 核过 `PACKAGE_COPY` 只有 dsh-harness、50 条键 = 48+2），但测试本身留了个小口子（多一个键不会红）。

## 探测 5 · 隔离 DSH（端口 13210，隔离目录 `chk-ds1/iso/home`）—— **通过**

命令：`node docs/plan/checks/ds1/check/probe5-dsh.mjs`（脚本开头无条件 `export DSH_HOME=…/chk-ds1/iso/home` 并子进程校验；不读 `~/.dsh`；假 Release 本地 HTTP 服务当 `apiBase`；`--dump-config` 先确认 `apiBase` 生效才启动；只装 `dsh-harness` + 一个只读探针行）

```
profile bundles=["@deepseek-ai/dsh-base","@deepseek-ai/dsh-web-app","dsh-harness","ds1-probe"]
dump-config 里 apiBase=http://127.0.0.1:…：有
探针 tools.names=["plugin_updater","team_task_create","team_task_get","team_task_list","team_task_update"]
未认证 GET /api/plugin-updater/state → HTTP 401
未认证 POST /api/plugin-updater/update → HTTP 401
注册表 distribution.pages=[{"slot":"cockpit.page","key":"plugin-updater","label":"插件更新","order":40,"component":"src/client/PluginUpdaterPage.tsx","export":"PluginUpdaterPage"}] activeModules=["distribution","memory","shell"]
[zh] 驾驶舱标签=["设计系统","插件更新","Memory"]
[zh] 页面标题="插件更新"
[zh] 受管行 data-status="local" 文本="DSH Harness 合包 本地安装 dsh-harness … 已安装 0.0.0 Release 0.2.0 来源：本地路径 …"
[zh] 点「检查更新」后假服务 releases 请求数 1 → 2；受管行仍显示="… Release 0.2.0 …"
认证 GET /api/plugin-updater/state → HTTP 200 ok=true packages=1 latest=0.2.0
认证 POST /api/plugin-updater/update → HTTP 200 ok=false results=[{"status":"failed","name":"dsh-harness","error":"dsh-harness is installed from a local path; refusing to overwrite it"}]
[zh] console error 数=0
隔离 DSH 实测：PASS
清理后端口 13210 监听：空
```

- 标签含「插件更新」；页面渲染；`plugin_updater` 工具在 DSH tools 服务里；`/state` 401→200；**新 `/update` 401→200**（link 安装被如实拒绝，不覆盖本地）；**点一次「检查更新」后假 Release 服务请求数 1→2，页面仍显示 0.2.0**；控制台 0 error。
- 隔离里是 `dsh plugin add <目录>`（`link:`）所以状态是 `local`、没有更新按钮；真更新动作另由 probe7（tarball URL 安装）实测走通。

## 探测 6 · locale 缺口：理由对不对、en 界面是什么 —— **理由大体成立但机制写错；en 界面并非中文**

命令：`bash docs/plan/checks/ds1/check/probe6-locale.sh`（副本里真加一份 `src/client/install.ts` 注册 `pluginUpdater`，重建产物跑 harness 测试；再把共享块版本塞进隔离 DSH）

- **基线与对照**：没加 `install.ts` → harness 测试 30/30 绿。加 `install.ts` 引 `shared/messages.ts` + `client.inject=['locale']` → 产物多出 `client.messages.js`，harness 测试 **18/12** 红：
  - `tools/harness-manifest/test`（K6 产物）8/1 红：`产物没有打进第二份 React，React 从宿主模块表 require` —— 真实原因是该测试要求**每个 dist 产物**都 `require("react")` 或 `require("react/jsx-runtime")`，而共享块 `client.messages.js` 两个都不 require。
  - `packages/dsh-harness/test`（入口行为）10/11 红：`Error: unexpected require('./client.messages.js')` —— `entry.test.mjs` 的 `requireFn` 只放行 `react` / `react/jsx-runtime`。
- **「DSH 模块表只认入口块+页面块」不成立**：共享块版本的入口壳带 `deps:["./client.messages.js"]`；把它装进隔离 DSH（probe5 同流程）**页面照常打开、控制台 0 error、检查更新照常出结果**（`evidence/iso-evidence-sharedchunk.txt`，与基线 `iso-evidence.txt` 除端口外逐行一致）。DSH 的 `dsh-client-modules` 本来就支持块依赖（`deps` / `requireChunk`）。
- **替代方案 B**：`install.ts` 用**内联一份同样字典**（不引 `shared/messages.ts`）→ 不产生共享块 → harness 测试 30/30 绿。也就是说：保留 `ctx.locale.register` 的代价是「改只读的 harness 测试」或「文案表两份真源」，而不是 DSH 不支持。开发选「删 install.ts + 页面自带译者」是在只读地界内的合理取舍，但 `BLOCKED.md` 第 3 节与 README/translate 注释里的机制描述要更正。
- **en 界面实测**（同一隔离 DSH，`locale: 'en-US'` 的浏览器上下文）：
  ```
  [en-US] html lang="en"
  [en-US] 驾驶舱标签=["Design system","Plugin updates","Memory"]
  [en-US] 页面标题="Plugin updates"
  [en-US] 受管行文本="DSH Harness bundle Local install dsh-harness One patch inserts every module host row; one browser module registers their pages in the cockpit. Installed 0.0.0 Release 0.2.0 Source: local path Published 12/23/2026 Installed from a local link"
  [en-US] console error 数=0
  ```
  页面正文全部英文：`translate.ts` 从 `<html lang>` 读语言，DSH 的语言切换会把 `lang` 设成 `en`；标签「Plugin updates」来自 `libs/kernel/src/locale.ts:54` 的 `page.plugin-updater.title`（驾驶舱 `dsh-harness:pages` 命名空间），不依赖模块的 `ctx.locale.register`。**所以「en 界面下仍中文」不成立**；真正缺的只是 `pluginUpdater` 命名空间不再注册进 DSH locale 服务（仓库里没有第二个消费者：`pluginUpdater` 只出现在旧包与 `constants.ts` 的未使用常量 `LOCALE_NAMESPACE` / `messages.ts` 的注释里）。这算可接受的限定，前提是主会话认可「模块文案不再经 DSH locale 服务暴露」。

## 探测 7 · 地界与残留 —— **干净**

命令：`bash docs/plan/checks/ds1/check/probe4-territory.sh`

- 旧包 `packages/dsh-plugin-updater`：`git diff 858f5a2..HEAD` 为空；树对象 `e6c775b` 与基线相同。
- 相对 `858f5a2` 改动 68 个文件，全部在 DS1 任务书列出的路径内（`modules/distribution/**`、`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts,test/entry.test.mjs}`、`libs/dsh-api/**`、`docs/plan/worklog/ds1/**`）；只读区 `tools/contract-guard`、`tools/baseline`、`tools/harness-manifest`、`libs/kernel`、`libs/ui`、`modules/shell`、`modules/memory`、旧包均未改。
- `packages/dsh-harness/test/entry.test.mjs` 只有 BLOCKED 报备的 2 处同步（`ALL_PAGES.filter` 与 `order→label→key` 排序）；合并态（`00fc823`）三处都在（含 CT1 的 `withPages`）。
- 门禁（本工作树实跑）：`manifest:check` exit 0；`dsh-harness:build` exit 0（4 个行入口 + 3 页面块）；typecheck exit 0；`mod-distribution:test` 47/0/0；`dsh-plugin-updater:test` 34/0/0；eslint modules exit 0；设计 lint/baseline/tokens 0 违规；`deps`/`boundaries`（`--skip-nx-cache`）exit 0；`contract-guard:verify` 41 条 + 报告已同步。
- **合并态复跑**（`bash docs/plan/checks/ds1/check/probe8-merged.sh`，`git archive 00fc823` 到副本）：构建 OK；`dsh-harness:test` 30/30；`mod-distribution:test` 47/47；旧包 34/34；基线 `mod-distribution=47 包数=12 总数=1409`。主会话的合入结果可复现。
- 工作树在检查前 `git status --porcelain | wc -l` = 0；检查只新增 `docs/plan/checks/ds1/**`。结束时端口 13210 空、无残留进程、临时目录已删。

## 发现的问题（都不要求 DS1 返工，按轻重）

1. **文档/注释与代码不一致（4 处）**：
   - `modules/distribution/src/shared/messages.ts:5-12`：同一段注释既说「键名与旧包完全一致（locale key 是冻结面）」又说删了 6 个 `pkg*`/`desc*` 键；并说 `src/client/install.ts` 把它注册到 DSH locale 服务——该文件不存在（BLOCKED 第 3 节已删）。
   - `modules/distribution/src/client/translate.ts:4-8` 与 `modules/distribution/README.md:22-23`：说共享块会让 `client.browser.js`/`client.messages.js` 抽出且「DSH 模块表与 K6 产物测试只认入口块+页面块」。实测 DSH 能加载共享块（`deps`）；真正红的是 harness 测试（bundle.test 要求每个产物都 require react；entry.test 的 requireFn 只放行 react）。
   - `modules/distribution/README.md:35` 把 `pluginUpdater` 命名空间列为冻结面，但新实现不再注册它；`AGENTS.md:40` 已承认这点，两处口径不一致。
   - `modules/distribution/AGENTS.md:26` 说页面用「kernel `createTranslator`」，实际 `translate.ts` 是自己实现的同口径译者（注释里写了为什么不用 kernel）。
2. **死代码**：`src/shared/constants.ts:24` 的 `LOCALE_NAMESPACE` 无人使用；`src/shared/messages.ts:120` 的 `flatDictionaries` 现在只有测试用。
3. **测试小口子**：`client-selfcheck` 只断言 9 个被删文案键不存在（12 个里漏了 `descContextDomains`/`descArchify`/`descCredentialsVaultwarden`），也没钉死「键集合恰好 48+2」；当前实际集合干净，但多一个键不会红。
4. **断言降级**：旧 `client-selfcheck` 的运行时样式注入/清理断言 → 新测试的源码正则（见探测 4）。
5. **契约清单指向旧包**：`tools/contract-guard/identifiers.json` 里 `route.plugin-updater.state`、`cockpit.page.plugin-updater`、`tool.plugin_updater`、`package.dsh-plugin-updater` 的 `source.file:line` 仍指向 `packages/dsh-plugin-updater/**`。旧包本轮不删所以通过；**删旧包的那一轮必须把它们改指向 `modules/distribution/**`（constants.ts / module.json / tool.ts）**，否则 contract-guard 会红。DS1 的 AGENTS/RESULT 提了，但没进 BLOCKED 的裁决项清单，容易漏。

## 给主会话的建议

- 接受 `ctx.locale.register('pluginUpdater', …)` 不保留：页面在 en 下已正确显示英文（标签由 kernel 页面标题表提供），仓库里也没有第二个消费者；若以后要保留，别改只读测试，用「内联字典副本」或主会话授权改 `entry.test.mjs` 的 requireFn/bundle.test 的 React 断言（DSH 侧能加载共享块）。
- 把「e2e 的 sha256/解压校验是假 manager 行为、真 DSH 走 `pnpm add` + `expected` 校验」写进交接；真 DSH 更新已由 probe7 实测走通。
- 在基线/交接里注明 `client-selfcheck` 的「样式注入/清理、定时器清理」从运行时断言降为源码 grep（K13 只覆盖页面能开）。
- 下一轮删旧包时，同步把 `tools/contract-guard/identifiers.json` 的 4 条 plugin-updater `source.file:line` 改到 `modules/distribution/**`。
- 确认接受新增 `POST /api/plugin-updater/update`（与 `/state` 同鉴权级别、无 token 泄露），并把该路由写进对外标识文档（它目前不在冻结组，也没有进 `dsh-api` 清单）。
- 顺手修 `messages.ts`/`translate.ts`/`README.md`/`AGENTS.md` 的 4 处口径不一致与 `LOCALE_NAMESPACE` 死常量（可留给 neat-freak 或下一工作包）。
