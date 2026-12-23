# R1 · RESULT（发版 · 打包与 GitHub Release 通道）

分支 `wp/r1`，基线 `7d4b3e1`（`refactor/harness`）。提交：`aa0e74b`（实现+文档）→ `8bfd715`（工作记录：PROGRESS/RESULT/BLOCKED + evidence）→ 本行哈希补记（HEAD）。
一句话：`dsh-harness` 版本 bump 到 `0.1.0`；构建把 memory/archify/shell 的 129 个模块资产拷进
`lib/modules/<id>/assets/`，`npm pack` 的 tarball 共 181 个文件；宿主资产定位加「安装包内 assets」候选；
`pnpm -s release:pack` 产出 `dsh-harness-0.1.0.tgz` + 稳定别名 `dsh-harness.tgz`；npm 布局探针 23 PASS；
tarball 用真实 `dsh plugin --profile web add <tgz>` 装进全新隔离 DSH（13233 / `iso-r1`）59 PASS
（8 行 ACTIVE、6 模块、12 页、`/health.version` 0.1.0、updater `installedVersion` 0.1.0、0 未预期 error）；
`release.yml` 收敛为只处理 `dsh-harness-v<version>` 的 GitHub Release（12 步，无 npm/市场步骤）；
K13 17 passed、默认 `check-isolated` 50 PASS、九项 verify 全 exit 0、agent:verify 9 包 1186 测试（+7 新增）。

## 1. 验收逐项（实际命令 + 输出）

### 1) 九项 verify 全 exit 0；其它门禁全 exit 0

```
$ pnpm -s nx run-many -t verify -p kernel ui dsh-harness mod-shell mod-context-domains mod-archify mod-distribution mod-memory mod-credentials --skip-nx-cache   # exit=0
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache   # exit=0（生成物与模块清单一致）
$ pnpm -s nx run dsh-harness:build --skip-nx-cache            # exit=0
  harness build ok: … 页面 12 个，require.async 12 处
  harness build ok: 模块资产 129 个文件 → lib/modules/<id>/assets/
$ node libs/dsh-api/scripts/inventory.mjs --check             # exit=0（inventory:check ok）
$ pnpm exec eslint modules libs packages/dsh-harness          # exit=0（0 problem）
$ pnpm exec eslint tools/release tools/harness-manifest       # exit=0（新改的 tools 文件 0 problem）
$ pnpm -s nx run workspace-tools:deps --skip-nx-cache         # exit=0
$ node tools/design/cli.mjs lint --all --fail                 # exit=0
$ node tools/design/cli.mjs baseline --check                  # exit=0
$ node tools/design/tokens.mjs audit                          # exit=0
$ pnpm -s nx run contract-guard:verify --skip-nx-cache        # exit=0（不可变 41 条 0 失败）
$ pnpm -s nx run tools:test --skip-nx-cache                   # exit=0（22/22）
$ pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache   # exit=0
```

证据：`evidence/verify-batch.log`。
**红→绿（我自己引入的两次门禁红）**：首跑 `verify-nine` / `inventory:check` / `contract-guard:verify` 都是
exit=1——(a) `modules/archify/src/host/index.ts` 顶部加探针导出把 inventory 记录的 `agents` 行号从 56 推到 53；
(b) `modules/memory/src/host/paths.ts` 加注释把不可变标识 `data.horon.dir` 的声明行从 50 推到 61。
修法：三个宿主入口的导出**移到文件末尾**（不动已有行号）；`paths.ts` 压缩注释让
`return path.join(os.homedir(), '.horon')` 回到第 50 行；未改 `tools/contract-guard/identifiers.json`、
未改 `libs/dsh-api/api-inventory.json`。复跑全绿（`verify-batch.log` 末尾的
`inventory-check exit=0` / `contract-guard exit=0` / `verify-nine exit=0`）。

```
$ node tools/agent/cli.mjs verify
agent:verify → OK
摘要: 7/7 道门禁通过；9 个包 1186 个测试（fail=0, skipped=0）
  package  dsh-harness  — tests=34 · 基线 31，+3（基线可更新）
  package  mod-archify  — tests=240 · 基线 238，+2（基线可更新）
  package  mod-memory   — tests=385 · 基线 383，+2（基线可更新）
  （其余 6 包与基线一致：kernel 104 / mod-context-domains 134 / mod-credentials 143 /
    mod-distribution 49 / mod-shell 84 / ui 13）
```

新增 7 条测试：`modules/memory/test/paths.test.mjs`（2：候选顺序 + 9 项资产实测）、
`modules/archify/test/archify-skill.test.mjs`（2：候选含 npm 布局 + 源码树解析）、
`tools/harness-manifest/test/assets.test.mjs`（2：清单/覆盖/负向）、`bundle.test.mjs`（+1：构建产物资产齐全）；
`modules/shell/test/shell.host.test.mjs` 把候选数断言 2→3 并钉住第三个候选（数量不变、未放宽）。
**未跑 `node tools/baseline/record.mjs`**，基线文件仍是 1179；主会话合入后重录（1186）。

### 2) tarball 资产 + npm 布局探针（全 PASS）+ 反向红→绿

```
$ pnpm -s release:pack
release:pack ok: 0.1.0
  版本化资产：…/build/release/dsh-harness-0.1.0.tgz（181 个文件；模块资产 129 个）
  稳定别名  ：…/build/release/dsh-harness.tgz
  SHA-256   ：d8ec707ea45f52f1f594caf903159a8ce9d58998628a0a6547734d3a1bf20602

$ pnpm -s release:probe
解包：build/release/dsh-harness-0.1.0.tgz → /tmp/dsh-harness-npm-layout-…/node_modules/dsh-harness
  PASS 安装包里 129 个模块资产文件一个不少 / 没有仓库源码树（modules/ 不在 tarball）
  PASS memory console_api.py / graph.py / horon.lock.json / requirements.lock.txt / env.example /
       tag_plugins / horon-project / web / locale（全部解析到 …/lib/modules/memory/assets/）
  PASS memory 安装包候选（第 3 个）
  PASS archify resolveBundledSkillRoot() → …/lib/modules/archify/assets/skills
  PASS archify resolveArchifySkillDir(null) → …/assets/skills/archify；SKILL.md 可读
  PASS shell resolveSkillFile() → …/lib/modules/shell/assets/skills/dsh-design/SKILL.md；可读
  PASS credentials 宿主入口加载（name/apply/Config/DEFAULT_BACKEND 不变）
  PASS context-domains / distribution / leftpanel 入口可加载
结果：23 PASS / 0 FAIL
```

资产清单（`lib/modules/<id>/assets/`，129 文件）：memory `console_api.py`、`graph.py`、
`horon.lock.json`、`requirements.lock.txt`、`env.example`、`tag_plugins/`（1）、`horon-project/SKILL.md`、
`web/`（13）、`locale/`（2）；archify `skills/archify/**`（101）、`locale/`（2）；shell `skills/dsh-design/`（1）。
`context-domains` / `credentials` / `distribution` 无磁盘资产（页面在 `dist/` 按需块）。

反向验证（`evidence/reverse-probe.log`）：

```
===== 反向 1：删掉 memory 的安装布局路径候选（第 3 个候选）
pack exit=0
结果：13 PASS / 10 FAIL
  - memory console_api.py … - memory web … - memory locale（9 条）
  - memory 安装包候选（第 3 个）
probe(红色) exit=1
--- 还原后：结果：23 PASS / 0 FAIL；probe(绿色) exit=0

===== 反向 2：tarball 里没有模块资产（去掉资产拷贝的等价形态：build 后删 lib/modules/*/assets 再 npm pack）
结果：8 PASS / 15 FAIL
  - 安装包里 129 个模块资产文件一个不少
  - memory 9 项 / archify 3 项 / shell 2 项解析失败
probe(红色) exit=1
--- 还原（重新构建+打包）：结果：23 PASS / 0 FAIL；probe(绿色) exit=0
```

### 3) tarball 真实装进全新隔离 DSH（13233 / iso-r1）

```
$ node tools/release/check-tarball-install.mjs
== 1. 装进隔离 profile
   PASS plugin add <tarball> 退出码 0 —— exit=0
   PASS profile 依赖指向 tarball（不是仓库目录） —— file:…/build/release/dsh-harness-0.1.0.tgz
   PASS tarball 解进 profile 的 node_modules/dsh-harness
   PASS 安装后的 dsh-harness 版本 = 0.1.0 —— installed=0.1.0
   PASS 安装包里没有仓库源码树（modules/ 不在 tarball）
   PASS 安装包内 129 个模块资产齐全
   PASS --dump-config 8 个行都在（dsh-harness + archify/context/credentials/distribution/memory/shell/leftpanel）
   PASS 内置 credentials 行 disabled: true
   PASS GET /context-domains/api/health 200；/health.version 报 0.1.0
   PASS updater state 报 installed: true 且 installedVersion = 0.1.0
   PASS updater 受管清单只有 dsh-harness 一条、repo 是 guicaiyue/dsh-plugins
   PASS 8 个行都 present 且 ACTIVE
   PASS activeModules = archify, context-domains, credentials, distribution, memory, shell
   PASS 引导图里 dsh-harness 只出现一个 client 模块
   PASS 驾驶舱出现 12 个页面且按 order 顺序（设计系统 / 架构建模 / Horon 记忆 / Horon 图谱 /
        Horon 配置 / 凭证库 / Horon 维护 / 审核 / 解剖 / 技能 / 技能预设 / 插件更新）
   PASS 设计系统页渲染；六页 Horon（含审核 / 解剖）渲染，降级态与工作树一致（503/404 四条白名单）
   PASS 每个页面块按需加载（DesignSystemPage + Console/Graph/Settings/Maintenance/Review/Dissection）
   PASS 浏览器无未捕获异常；console error 只有 K13 允许的 4 条（graph/reviews/sessions 503、manual 404）
   PASS 关 harness-shell 行反向：设计系统页消失、六页 Horon 与其它页照常
结果：59 PASS / 0 FAIL
== 收尾：13233 端口已释放：true；残留进程（13233）：无；隔离目录已清理（已删除）
tarball 隔离安装验收通过
```

证据：`evidence/tarball-install.log`（+ `build/release/tarball-evidence/{health,updater-state,registry-all-on,page-all-on,dump-config}.json`）。
updater 的 `/api/plugin-updater/state` 在隔离 profile 补丁里把 `apiBase` 钉到 `http://127.0.0.1:9`
（本地关闭端口），**没有连真 GitHub**；`state.errors` 只记 releases 查询失败，`installedVersion` 仍从
pluginManager 的 bundle 行读出 `0.1.0`。`horon-src/` 不在 tarball（与工作树一致），
Horon 图谱页显示「Horon 运行时源码不存在（…node_modules…）」的降级态。

### 4) K13 17 passed、check-isolated 50 PASS

```
$ (cd packages/dsh-harness && K13_PORT=13234 K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-r1-k13 pnpm exec playwright test)
  17 passed (2.1m)
  [k13] 清理：DSH 与假 Vaultwarden 已停止；端口 13234 空闲；临时目录已删除

$ HARNESS_CHECK_PORT=13235 HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-r1-check \
    node tools/harness-manifest/check-isolated.mjs
  结果：50 PASS / 0 FAIL
  13235 端口已释放：true；残留进程（13235）：无
```

证据：`evidence/k13.log`、`evidence/check-isolated-default.log`（+ `evidence/check-isolated-default/`）。
默认（源码目录安装）模式计数与行为与基线一致（50 PASS）；tarball 模式额外 9 条断言只在
`HARNESS_CHECK_TARBALL` 设置时生效。

### 5) 发版通道自检（标签红→绿、YAML、无 npm/市场）

```
--- green: check-tag dsh-harness-v0.1.0
dir=dsh-harness / version=0.1.0 / name=dsh-harness / pack=dsh-harness / tag=dsh-harness-v0.1.0   exit=0
--- red: check-tag dsh-harness-v0.2.0
check-tag: 标签版本 0.2.0 与 packages/dsh-harness/package.json 的 0.1.0 不一致            exit=1
--- red: dsh-horizon-v0.1.0 / dsh-harness-latest
check-tag: 标签 … 不是 dsh-harness-v<version> 形式                                       exit=1
--- green again: exit=0
```

证据：`evidence/tag-check.log`。YAML（`yaml` 包解析）：
`on = push(tags: ['dsh-harness-v*']) + workflow_dispatch(tag, dry_run)`；`jobs.release.steps` 12 步：
checkout / pnpm action / setup-node / Resolve and validate release tag / Install / Verify /
Pack / Probe npm layout / Checksums / Create versioned GitHub Release / Verify the download URLs / Summary。
grep `npm publish|NPM_TOKEN|market|市场` 只剩说明性文字，**没有 npm publish 步骤、没有市场提交步骤、
没有 `-latest` Release 步骤**。`distribution` 的 updater 对齐：`DEFAULT_REPO=guicaiyue/dsh-plugins`、
标签前缀 `dsh-harness-v`、资产名 `dsh-harness-<version>.tgz`（版本化 Release 内也有稳定别名兜底），
`installedVersion` 由 pluginManager 的 bundle 行给出 → 隔离 DSH 实测 `0.1.0`。

## 2. 改了什么（文件清单）

- 构建/打包：`tools/harness-manifest/assets.mjs`（新，资产单一真源）；`build.mjs`（清单校验 → 拷贝 →
  产物检查）；根 `package.json` 加 `release:pack` / `release:probe` / `release:tag-check` /
  `release:tarball-check`。
- 路径候选：`modules/memory/src/host/paths.ts`、`modules/archify/src/host/archify-skill.ts`、
  `modules/shell/src/host/skill.ts`；三个宿主入口末尾导出解析函数（供安装布局探针）。
- 版本：`packages/dsh-harness/package.json` `0.0.0` → `0.1.0`（`files` 仍为 `lib/dist/cordis.patch.yml/README.md`，
  `lib` 里已有 `lib/modules/<id>/assets/**`；`manifest:check` 一致，未改生成物）。
- 发布工具（新 `tools/release/`）：`pack.mjs`、`npm-layout-probe.mjs`、`check-tag.mjs`、
  `check-tarball-install.mjs`。
- `tools/harness-manifest/check-isolated.mjs`：新增 `HARNESS_CHECK_TARBALL` 模式（tarball 安装 +
  版本/资产/health/updater 断言 + updater apiBase 钉本地关闭端口）；默认模式不变。
- `.github/workflows/release.yml`：只 `dsh-harness-v*`、校验标签/版本、verify + pack + probe、
  版本化 Release 挂两个 tgz + SHA256SUMS；删除 npm publish / 市场残留 / `-latest` Release / Go+tailcat 步骤。
- 测试：`modules/memory/test/paths.test.mjs`（新）、`modules/archify/test/archify-skill.test.mjs`（新）、
  `tools/harness-manifest/test/assets.test.mjs`（新）、`bundle.test.mjs`（+1）、`shell.host.test.mjs`（候选数）。
- 文档：`packages/dsh-harness/README.md`（版本/安装/资产表/files/验收命令）、`tools/harness-manifest/README.md`
  （assets.mjs / build 资产拷贝 / tarball 模式 / 产物描述）、根 `README.md` 与 `AGENTS.md`（发版规则收敛到
  `dsh-harness-v<version>`、两个资产、只走 GitHub Release、不发 npm）、`docs/dsh-0.3-compat.md`（打包形态）、
  `tools/README.md`（release 工具）、`modules/distribution/README.md`（标签口径）。
- 未改：`libs/kernel/**`、`packages/dsh-harness/test/*`、`tools/baseline/**`、`tools/contract-guard/**`、
  `libs/dsh-api/api-inventory.json`、`modules/*/module.json`（清单 schema 不含资产字段，资产表放 tools 侧）。

## 3. 收尾状态

- 提交：`aa0e74b`（实现+文档）→ `8bfd715`（工作记录）→ 哈希补记（HEAD）；`git status --porcelain | wc -l` = 0。
- 端口：`ss -ltnp | grep -E '13233|13234|13235'` 空；`pgrep -af "dsh/lib/bin.js web"` 无 13233/13234/13235 残留；
  隔离目录 `iso-r1` / `iso-r1-k13` / `iso-r1-check` 已删除；`build/release/tarball-evidence` 留档证据。
- 未 push、未打标签、未发版、未连真 GitHub、未访问 13080/3080、未读写 `~/.dsh` / `~/.horon`、未全局安装，
  未在主工作区写入任何文件。
- 已知不在本包地界的问题见 `BLOCKED.md`（worktree 里 `packages/devtools` 路径断言、`eslint tools` 命中故意坏样例、
  dsh-mobile-plugin 不再由 release.yml 发布、`horon-src/` 发布 TODO、evidence `*.log` 需 force-add）。
