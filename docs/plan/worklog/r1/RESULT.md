# R1 · RESULT（发版 · 打包与 GitHub Release 通道）

分支 `wp/r1`，基于 `refactor/harness`（已 ff 合入 `cccf60f`，主线含 CR2 返修与 ME4，基线 **9 包 1190**）。
提交：`aa0e74b`（实现+文档）→ `8bfd715`（工作记录）→ `d749580`（哈希补记）→ `21a1429`（检查退回项：12 页循环 / locale / 口径）→ `0d3db1d`（本轮工作记录与证据）→ 哈希补记（HEAD）。
一句话：`dsh-harness` 版本 `0.1.0`；构建把 memory/archify/shell 的 **125 个模块资产**拷进
`lib/modules/<id>/assets/`，`npm pack` 的 tarball **177 个文件**；宿主资产定位加「安装包内 assets」候选；
`release:pack` 产出 `dsh-harness-0.1.0.tgz` + 稳定别名 `dsh-harness.tgz`；npm 布局探针 **22 PASS/0 FAIL**；
tarball 真实装进全新隔离 DSH（13233 / `iso-r1`）**69 PASS/0 FAIL**，默认 `check-isolated`（13235 / `iso-r1-check`）
**60 PASS/0 FAIL**（两种模式都把驾驶舱 **12 页逐个打开**：标记 / 页面目录选择器 / 文本 / 按需块 / 0 未捕获异常）；
`release.yml` 只处理 `dsh-harness-v<version>` 的 GitHub Release（12 步，无 npm/市场步骤）；
K13 17 passed；九项 verify 全 exit 0；`agent:verify` 7/7 门禁、9 包 **1190** 测试（与基线逐包一致）。

## 1. 验收逐项（实际命令 + 输出）

### 1) 九项 verify 全 exit 0；其它门禁全 exit 0

```
$ pnpm -s nx run-many -t verify -p kernel ui dsh-harness mod-shell mod-context-domains mod-archify mod-distribution mod-memory mod-credentials --skip-nx-cache   # exit=0
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache   # exit=0
$ pnpm -s nx run dsh-harness:build --skip-nx-cache            # exit=0（"模块资产 125 个文件 → lib/modules/<id>/assets/"）
$ node libs/dsh-api/scripts/inventory.mjs --check             # exit=0
$ pnpm exec eslint modules libs packages/dsh-harness          # exit=0
$ pnpm exec eslint tools/release tools/harness-manifest       # exit=0
$ pnpm -s nx run workspace-tools:deps --skip-nx-cache         # exit=0
$ node tools/design/cli.mjs lint --all --fail                 # exit=0
$ node tools/design/cli.mjs baseline --check                  # exit=0
$ node tools/design/tokens.mjs audit                          # exit=0
$ pnpm -s nx run contract-guard:verify --skip-nx-cache        # exit=0（不可变 41 条 0 失败）
$ pnpm -s nx run tools:test --skip-nx-cache                   # exit=0
$ pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache   # exit=0

$ pnpm -s agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；9 个包 1190 个测试（fail=0, skipped=0）
  package  dsh-harness  — tests=35 · 基线 35          package  kernel              — 104 · 基线 104
  package  mod-archify  — 240 · 基线 240              package  mod-context-domains — 134 · 基线 134
  package  mod-credentials — 146 · 基线 146           package  mod-distribution    — 49 · 基线 49
  package  mod-memory   — 385 · 基线 385              package  mod-shell           — 84 · 基线 84
  package  ui           — 13 · 基线 13
  baseline  verify-baseline.json — 每个包的测试数都与基线一致（1186→1190 已由主线 CR2 重录，本轮未跑 record.mjs）
```

证据：`evidence/verify-batch.log`。（上一轮曾因「探针导出放文件顶部推了 inventory/contract-guard 行号」
红过一次；修法是把导出移到宿主入口文件末尾、`paths.ts` 注释压缩回原行号，未改 `identifiers.json` /
`api-inventory.json`；本轮基线已由主线重录，复跑全绿。）

### 2) tarball 资产 + npm 布局探针 22/22 + 反向红→绿

```
$ pnpm -s release:pack
release:pack ok: 0.1.0
  版本化资产：…/build/release/dsh-harness-0.1.0.tgz（177 个文件；模块资产 125 个）
  稳定别名  ：…/build/release/dsh-harness.tgz
  SHA-256   ：99fc0e640e972adb644df443e9ffb3c9e307395d7a76836733645e761392a494

$ pnpm -s release:probe
  PASS 安装包里 125 个模块资产文件一个不少 / 没有仓库源码树（modules/ 不在 tarball）
  PASS memory console_api.py / graph.py / horon.lock.json / requirements.lock.txt / env.example /
       tag_plugins / horon-project / web（全部解析到 …/lib/modules/memory/assets/）
  PASS memory 安装包候选（第 3 个）
  PASS archify resolveBundledSkillRoot() → …/lib/modules/archify/assets/skills
  PASS archify resolveArchifySkillDir(null) → …/assets/skills/archify；SKILL.md 可读
  PASS shell resolveSkillFile() → …/lib/modules/shell/assets/skills/dsh-design/SKILL.md；可读
  PASS credentials 宿主入口加载（name/apply/Config/DEFAULT_BACKEND 不变）
  PASS context-domains / distribution / leftpanel 入口可加载
结果：22 PASS / 0 FAIL
```

资产清单（`lib/modules/<id>/assets/`，**125 文件**；本轮删掉 4 个死资产 locale，见 §2）：
memory **18**（`console_api.py`、`graph.py`、`horon.lock.json`、`requirements.lock.txt`、`env.example`
5 个根文件 + `tag_plugins/` 1 + `horon-project/SKILL.md` 1 + `web/` **11**）、
archify `skills/archify/**` **106**、shell `skills/dsh-design/SKILL.md` **1**。
`context-domains` / `credentials` / `distribution` 无磁盘资产（页面在 `dist/` 按需块）。

反向验证（`evidence/reverse-probe.log`）：

```
===== 反向 1：删掉 memory 的安装布局路径候选（第 3 个候选）
pack exit=0
结果：13 PASS / 9 FAIL（memory 8 项资产 + 「安装包候选（第 3 个）」）
probe(红色) exit=1
--- 还原后：结果：22 PASS / 0 FAIL；probe(绿色) exit=0

===== 反向 2：tarball 里没有模块资产（去掉资产拷贝的等价形态：build 后删 lib/modules/*/assets 再 npm pack）
结果：8 PASS / 14 FAIL
  - 安装包里 125 个模块资产文件一个不少
  - memory 8 项 / archify 3 项 / shell 2 项解析失败
probe(红色) exit=1
--- 还原（重新构建+打包）：结果：22 PASS / 0 FAIL；probe(绿色) exit=0
```

### 3) tarball 真实装进全新隔离 DSH（13233 / iso-r1）：69 PASS / 0 FAIL

```
$ node tools/release/check-tarball-install.mjs
  PASS plugin add <tarball> 退出码 0 —— exit=0
  PASS profile 依赖指向 tarball（不是仓库目录） —— file:…/build/release/dsh-harness-0.1.0.tgz
  PASS tarball 解进 profile 的 node_modules/dsh-harness；安装后的 dsh-harness 版本 = 0.1.0
  PASS 安装包里没有仓库源码树（modules/ 不在 tarball）；安装包内 125 个模块资产齐全
  PASS --dump-config 8 个行都在；内置 credentials 行 disabled: true
  PASS GET /context-domains/api/health 200；/health.version 报 0.1.0
  PASS updater state 报 installed: true 且 installedVersion = 0.1.0
  PASS updater 受管清单只有 dsh-harness 一条、repo 是 guicaiyue/dsh-plugins
  PASS 8 个行都 present 且 ACTIVE；activeModules = archify, context-domains, credentials, distribution, memory, shell
  PASS 引导图里 dsh-harness 只出现一个 client 模块
  PASS 驾驶舱出现 12 个页面且按 order 顺序
  PASS 「设计系统」页打开：标记 shell:design-system 唯一 / K13 选择器命中 / 文本含标签 / 按需块 client.DesignSystemPage.js 请求到 / 本页 0 未捕获异常
  PASS 「架构建模」「Horon 记忆」「Horon 图谱」「Horon 配置」「凭证库」「Horon 维护」「审核」「解剖」「技能」「技能预设」「插件更新」页打开（逐页同上五项断言）
       降级态与工作树一致：graph 503 / maintenance manual 404 / reviews 503 / sessions 503 四条白名单，页面显示「Horon runtime is not ready」等提示
  PASS 12 页的按需块都请求到了，没有别的页面块（12 个 client.*.js）
  PASS 浏览器无未捕获异常；console error 只有 K13 允许的 4 条
  PASS 关 harness-shell 行反向：设计系统页消失、六页 Horon 与其它页照常
结果：69 PASS / 0 FAIL
== 收尾：13233 端口已释放：true；残留进程（13233）：无；隔离目录已清理（已删除）
tarball 隔离安装验收通过
```

证据：`evidence/tarball-install.log`（+ `build/release/tarball-evidence/`）。
updater 的 `/api/plugin-updater/state` 在隔离 profile 补丁里把 `apiBase` 钉到 `http://127.0.0.1:9`
（本地关闭端口），**没有连真 GitHub**（12 页含「插件更新」页，打开即查 Releases，两种安装模式都写这份
最小用户层补丁）；`installedVersion` 仍从 pluginManager 的 bundle 行读出 `0.1.0`。
`horon-src/` 不在 tarball（与工作树一致），Horon 图谱页显示「Horon 运行时源码不存在（…node_modules…）」。

### 4) 默认 check-isolated（13235 / iso-r1-check）：60 PASS / 0 FAIL，12 页逐个打开

```
$ HARNESS_CHECK_PORT=13235 HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-r1-check \
    node tools/harness-manifest/check-isolated.mjs
  PASS 「设计系统」页打开：标记 shell:design-system 唯一 / K13 选择器命中 / 文本含标签 / 按需块 …/ 本页 0 未捕获异常
  PASS 「架构建模」页打开：标记 archify:archify-projects …（同上五项）
  PASS 「Horon 记忆」…「Horon 图谱」…「Horon 配置」…「凭证库」…「Horon 维护」…「审核」…「解剖」…
  PASS 「技能」「技能预设」「插件更新」页打开（共 12 页，逐页五项断言）
  PASS 12 页的按需块都请求到了，没有别的页面块
  PASS 配置页点「还原」不报错；凭证页 /state = backend local / unconfigured / writable false + no-store；匿名 401
  PASS 浏览器无未捕获异常；console error 只有 K13 允许的 4 条
结果：60 PASS / 0 FAIL
  13235 端口已释放：true；残留进程（13235）：无
```

上一轮默认模式只点 8/12 页（54 PASS），tarball 模式 7/12（59 PASS）；本轮把 12 页逐个打开并成
`ALL_PAGES` 循环后：默认 **60**、tarball **69**（tarball 多 9 条安装形态断言：版本/资产/health/updater/受管清单等）。
证据：`evidence/check-isolated-default.log`、`evidence/tarball-install.log`。

K13（未受本轮改动影响，重跑确认）：`K13_PORT=13234 … pnpm exec playwright test` → **17 passed**，
端口 13234 空闲、临时目录已删；证据 `evidence/k13.log`。

### 5) 发版通道自检（标签红→绿、YAML、无 npm/市场）

```
--- green: check-tag dsh-harness-v0.1.0   exit=0
--- red:   check-tag dsh-harness-v0.2.0   exit=1（标签 0.2.0 与 package.json 0.1.0 不一致）
--- red:   dsh-horizon-v0.1.0 / dsh-harness-latest   exit=1（不是 dsh-harness-v<version>）
--- green again: exit=0
```

YAML 解析：`on = push(tags: ['dsh-harness-v*']) + workflow_dispatch(tag, dry_run)`；`jobs.release.steps`
**12 步**（checkout / pnpm / setup-node / 标签校验 / install / verify / pack / probe / checksums /
版本化 Release / 下载地址 200 / summary）；无 npm publish、无市场、无 `-latest` Release。证据：`evidence/tag-check.log`。

## 2. 本轮收尾（R1 检查退回的三条尾巴）

1. **12 页逐个打开并进 `check-isolated.mjs`（含 tarball 模式）**：第 3 节改成 `ALL_PAGES` 循环，每页断言
   `data-harness-page` 标记唯一 / K13 页面目录选择器命中 / 文本含标签 / 该页按需块请求到 / **本页新增的**
   未捕获异常与意外 ≥400 为 0（K13 白名单放行 graph/reviews/sessions 503、maintenance manual 404）。
   标签点击用锚定正则（`技能` 不会误点 `技能预设`）。两种模式都写最小用户层补丁把 updater `apiBase`
   钉到 `http://127.0.0.1:9`（打开「插件更新」页不连真 GitHub）。PASS：默认 54→**60**、tarball 59→**69**。
2. **资产与 locale 收尾**：memory/archify 的 `locale/{en,zh}.json`（4 个文件）从 `assets.mjs` 清单删掉
   —— 它们是旧包形态的包级元数据，安装形态按包 `exports` 读不到（`ERR_PACKAGE_PATH_NOT_EXPORTED`），
   运行文案是构建内联字典（`src/client/messages-*.ts`），打进包只是死资产。tarball 资产 **129→125**
   （memory 18 / archify skills 106 / shell 1）、tarball 文件 **181→177**、探针 **23→22** 条断言（locale 那 1 条没了）。
   同步更新 `packages/dsh-harness/README.md`（资产表去掉 locale 并写保留理由）、`tools/harness-manifest/README.md`、
   `docs/dsh-0.3-compat.md`、根 `README.md`、`modules/{memory,archify}/README.md`、`assets.test.mjs`、
   `modules/memory/test/paths.test.mjs`。上一版 RESULT 的分目录计数（web 13 / archify skills 101）已改正为
   **web 11 / archify skills 106**（总数 125 = 18+106+1）。
3. **口径写进文档**：根 `README.md` 的「开发」与 `packages/dsh-harness/README.md` 的「验证」都写明
   ①整仓 `pnpm run verify` 需要检出目录名以 `dsh-plugins` 结尾（`packages/devtools/test/devtools.test.mjs`
   的 pre-existing 断言；CI clone 就是 `dsh-plugins`），worktree 里在 `devtools` 包红属环境口径；
   ②整仓 `eslint … tools` 会命中 `tools/selftest/fixtures/eslint/floating.ts` 这个故意造错的 selftest
   夹具，验收口径是 `eslint modules libs packages/dsh-harness` + `eslint tools/release tools/harness-manifest`。
   `assets.test.mjs` 的 ghost 负向确认不是空转（`validateAssetManifest(root, [{id:'ghost'}])` 真返回
   「资产清单列了不存在的模块 memory/archify/shell」3 条），已把断言改成 `deepEqual` 精确三条，并补一条
   「模块清单里多一个没有资产的模块合法」的反向，钉住该用例的语义。

## 3. 改了什么（本轮增量）

- `tools/harness-manifest/check-isolated.mjs`：第 3 节 12 页循环（默认 + tarball 共用）；两种模式都写
  updater apiBase 最小用户层补丁；注释/口径同步。
- `tools/harness-manifest/assets.mjs`：删 locale 两条资产 + 说明。
- 测试：`tools/harness-manifest/test/assets.test.mjs`（locale 不收、ghost 精确断言、模块无资产合法）、
  `modules/memory/test/paths.test.mjs`（8 项资产）。
- 文档：根 `README.md`（门禁口径 + 资产数 + release 状态）、`packages/dsh-harness/README.md`（门禁口径 +
  资产表/125/177 + 12 页逐个打开）、`tools/harness-manifest/README.md`、`docs/dsh-0.3-compat.md`、
  `modules/memory/README.md`、`modules/archify/README.md`。
- 未改：`libs/kernel/**`、`packages/dsh-harness/test/*`、`tools/baseline/**`、`tools/contract-guard/**`、
  `libs/dsh-api/api-inventory.json`、`modules/*/module.json`、`release.yml`（上一轮已收敛）。

## 4. 收尾状态

- 分支 `wp/r1`（已 ff 合入 `refactor/harness` `cccf60f`）；`git status --porcelain | wc -l` = 0（提交后）。
- 端口：`ss -ltn` 无 13233/13234/13235；`pgrep -af "dsh/lib/bin.js"` 只剩宿主自己的 13080（未碰）；
  隔离目录 `iso-r1*` 已删；证据留 `docs/plan/worklog/r1/evidence/` 与 `build/release/tarball-evidence/`。
- 未 push、未打标签、未发版、未连真 GitHub、未访问 13080/3080、未读写 `~/.dsh` / `~/.horon`、未全局安装，
  未在主工作区写文件。
- 剩余待主会话裁决：`BLOCKED.md`（dsh-mobile-plugin 不再由 release.yml 发布、`horon-src/` 发布 TODO）。
