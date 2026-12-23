# SH5 · 结果（外壳 · 收尾）

分支 `wp/sh5`，工作树 `~/work/worktrees/dsh-plugins/sh5`。基线 `30565fd`（含 SH1–SH4）。
提交：`fcf424a`（A 页面测试）→ `1e992b0`（B 删三包）→ `40d2e4b`（C 门禁/基线/文档）→
`7c55a74`（D 设计工具链）→ `8e6174c`（E 文档）→ 本工作记录提交。

## 验收逐项（实际命令 + 输出）

### 1. 三个旧包目录不存在；`ls packages/` 只剩五个旧包 + dsh-harness + mobile 相关

```
$ ls packages/
devtools
dsh-archify-projects
dsh-context-domains
dsh-credentials-vaultwarden
dsh-harness
dsh-horon
dsh-mobile-plugin
dsh-plugin-updater
protocol
remote-engine
test-fixtures
```

五个旧包 = archify / context-domains / credentials-vaultwarden / horon / plugin-updater；mobile 相关 =
mobile-plugin / protocol / remote-engine / test-fixtures / devtools。`dsh-cockpit` / `dsh-leftpanel` /
`dsh-design-system` 不存在。
`pnpm install --frozen-lockfile --offline` → `Lockfile is up to date, resolution step is skipped`（锁文件不用改）。

### 2. K13 页面测试 ≥ 13 passed、exit 0，十个页面仍在（含设计系统页）

```
$ cd packages/dsh-harness && K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-sh5 K13_PORT=13201 \
    pnpm exec playwright test
[k13] DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-sh5/home（DSH 进程 /proc environ 已核对）
[k13] 已装现役装配：dsh-harness, dsh-context-domains, dsh-horon, @xirizhi/dsh-plugin-updater,
      @xirizhi/dsh-credentials-vaultwarden, dsh-archify-projects
  ✓ 1 页面目录 page-catalog 与 baseline 一致（key / 顺序 / 标签 / 选择器 / 白名单）
  ✓ 2 驾驶舱标签与 baseline 一致（顺序 / key / 标签）
  ✓ 3 页面可打开：设计系统（design-system）
  ✓ 4 页面可打开：架构建模（archify-projects）
  ✓ 5 页面可打开：Horon 记忆（dsh-horon）
  ✓ 6 页面可打开：Horon 图谱（horon-graph）
  ✓ 7 页面可打开：Horon 配置（horon-settings）
  ✓ 8 页面可打开：凭证库（credentials-vaultwarden）
  ✓ 9 页面可打开：Horon 维护（horon-maintenance）
  ✓ 10 页面可打开：技能（context-domains）
  ✓ 11 页面可打开：技能预设（context-domains-presets）
  ✓ 12 页面可打开：插件更新（plugin-updater）
  ✓ 13 汇总：所有页面均已打开，控制台 0 error / 0 未捕获异常 / 0 失败请求（白名单除外）
[k13] 清理：DSH 与假 Vaultwarden 已停止；端口 13201 空闲（ss -ltnp | grep 13201 为空）；临时目录已删除
  13 passed (1.7m)        # exit=0
```

完整输出：`evidence/k13-green.out`。
关键改动：`start-dsh.mjs` 的 `PACKAGES` 换成 `dsh-harness` + 五个旧包；`buildHarnessStage()` 在
`iso-sh5/stage/harness-root/` 里拷 `packages/dsh-harness + modules + libs + tools/harness-manifest +
tsconfig*.json`、`node_modules` 链回工作树后跑 `build.mjs`（**不写工作树**）；`baseline.json` /
`page-catalog.mjs` 只改 `design-system` 页的 `plugin`（`dsh-design-system`→`dsh-harness`）与
`source`（→`modules/shell/module.json:22`），其余 9 页 key/顺序/标签/选择器/白名单不变；10 页都来自
现役装配（设计系统页走 `dsh-harness` 模块清单，另外 9 页走旧 `cockpit.page` 槽、被 SH4 双来源接住）。
`writeProfileConfig()` 在隔离 profile 用户层补丁里关掉 `harness-memory` 空壳行（理由见 PROGRESS）。

### 3. 契约守卫 41 条 OK + 接口清单

```
$ pnpm -s nx run contract-guard:verify --skip-nx-cache     # exit=0（41 行 `OK `）
$ node tools/contract-guard/check.mjs | tail -2
contract-guard: 不可变 41 条（失败 0 条），允许变更 14 条，随 M4 搬走 8 条（后两组不参与失败判定）。
contract-guard: PASS

$ node libs/dsh-api/scripts/inventory.mjs --write && node libs/dsh-api/scripts/inventory.mjs --check
inventory:write ok: libs/dsh-api/api-inventory.json, libs/dsh-api/dsh-api.md
dsh-api inventory: 106 uses / 50 names (…); roots=packages,modules,libs
inventory:check ok
```

`identifiers.json` 改了 17 条的 `source.file:line`（**`value` / `match` 一个字没变**）：
`route.left-panel.state`→`modules/shell/src/host/leftpanel-state.ts:34`、
`data.left-panel.file`→`…:78`、`storage.cockpit.active`→`modules/shell/src/client/cockpit/constants.ts:20`、
`sidebar.panel.cockpit`→`…constants.ts:14`、`storage.left-panel.hidden`→`…leftpanel/constants.ts:24`、
`storage.left-panel.collection`→`…:27`、`dom.left-panel.hide-attr`→`…:30`、
`settings.left-panel.section`→`…:20`、`storage.design-system.design`→`libs/ui/src/store.ts:17`、
`cockpit.page.design-system`→`modules/shell/module.json:22`、`skill.dsh-design`→
`modules/shell/skills/dsh-design/SKILL.md:2`、`dom.design-system.root-attr`→`modules/shell/src/client/DesignSystemPage.tsx:51`、
`settings.design-system.theme-item`→`DesignSystemPage.tsx:108`、`skill-provider.design-system`→
`modules/shell/src/host/skill.ts:21`，三条 mutable `package.*` 从已删 `package.json` 指到
`packages/dsh-harness/package.json:2`。`docs/contracts/external-identifiers.md` 由 `report.mjs` 重生成。
`scan.excludeFiles` 去掉已删的 `packages/dsh-design-system/client/client.js`。

### 4. 设计三件 + 相关 verify + lint/deps/dsh-compat

```
$ node tools/design/cli.mjs lint --all --fail
{"type":"baseline","status":"ok","baselineTotal":0,"currentTotal":0,"increased":[],"decreased":[]}   # exit 0

$ node tools/design/cli.mjs baseline --check
基线检查：基线 0 条；当前 0 条；无变化                                                               # exit 0

$ node tools/design/tokens.mjs audit
Token 审计：3 个设计，20 个角色，66 项对比
✔ 主题/模式值齐全，阶梯名一致
✔ 对比度 66/66 项达标
✔ Token 审计通过                                                                                     # exit 0

$ node tools/design/cli.mjs model --check
✔ libs/ui/design/model.json 与 ui-spec/designs/kit.css 一致。                                         # exit 0

$ pnpm -s nx run ui:verify --skip-nx-cache            → exit=0，tests 13 pass 13 fail 0
$ pnpm -s nx run mod-shell:verify --skip-nx-cache     → exit=0，tests 84 pass 84 fail 0
$ pnpm -s nx run dsh-harness:verify --skip-nx-cache   → exit=0，tests 30 pass 30 fail 0
$ pnpm -s nx run tools:test --skip-nx-cache           → exit=0，tests 22 pass 22 fail 0
$ node --test tools/design/test/*.mjs                 → tests 104 pass 104 fail 0
$ pnpm exec eslint modules libs packages/dsh-harness  → 0 problem（exit 0）
$ pnpm -s nx run workspace-tools:deps --skip-nx-cache    → exit=0
$ pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache → exit=0
$ pnpm -s nx run-many -t lint:design                  → exit=0，8 projects
$ node libs/ui/scripts/{syntax-check.mjs,kit-types.mjs --check,build.mjs --check,cli.mjs spec validate --root libs/ui} → 全 exit 0
```

完整输出：`evidence/gates.out`、`evidence/nx-lint-design.out`。

### 5. 五个旧包 verify 仍过（83/360/34/110/217）；`pnpm agent:verify` 现状

```
$ pnpm -s nx run-many -t verify -p dsh-context-domains,dsh-horon,dsh-plugin-updater,\
dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static --skip-nx-cache     # exit=0
dsh-context-domains   ℹ tests 83  ℹ pass 83  ℹ fail 0
dsh-horon             ℹ tests 360 ℹ pass 360 ℹ fail 0
dsh-plugin-updater    ℹ tests 34  ℹ pass 34  ℹ fail 0
dsh-credentials-vaultwarden ℹ tests 110 ℹ pass 110 ℹ fail 0
dsh-archify-projects  Test Files 16 passed (16) · Tests 217 passed (217)
```

```
$ pnpm agent:verify --json        # exit=1（如实现状）
errors: 3 × verify-target-missing：dsh-cockpit / dsh-leftpanel / dsh-design-system
        （「在验证范围内，但 Nx 找不到它们的 verify target」）
gate agent:selftest ok · boundaries ok · dsh-compat ok · selftest ok · mobile-runtime ok ·
     contract-guard:verify ok · nx-verify ok（9 个包 · 1035 tests / 0 fail / 0 skip / 0 todo / 0 cancelled）
package dsh-archify-projects ok 217 / context-domains ok 83 / credentials-vaultwarden ok 110 /
        dsh-harness ok 30 / dsh-horon ok 360 / plugin-updater ok 34 / kernel ok 104 /
        mod-shell ok 84 / ui ok 13
package dsh-cockpit / dsh-leftpanel / dsh-design-system fail（无 verify target）
baseline ok：每个包的测试数都与基线一致
```

原因：`tools/baseline/verify-baseline.json` **没动**（仍是 1133，含已删的三个项目），按 SH5 规矩留主会话
重录；`tools/baseline/record.mjs` 已改成 9 个包、合计 **1035**。重录后 `agent:verify` 应回 exit 0。
完整 JSON：`evidence/agent-verify.json`。

### 6. 反向验证红→绿两段

**6a. 设计工具链（`tokens audit` 真读 `libs/ui`）**

```
$ python3 -c "…stone.json palette.light.text: '#1d1c1a' → '#8a8a8a'…"
$ node tools/design/tokens.mjs audit --json        # exit=1
ok false  errors 3
{"code":"contrast-failure","design":"stone","mode":"light","pair":"text/bg","fgValue":"#8a8a8a",
 "bgValue":"#fcfcfb","ratio":3.3628336171083935,"min":4.5,"pass":false,
 "message":"stone light text/bg：#8a8a8a on #fcfcfb = 3.36 < 4.5"}

$ cp /tmp/stone.json.bak libs/ui/design/designs/stone.json   # 还原
$ node tools/design/tokens.mjs audit               # exit=0
Token 审计：3 个设计，20 个角色，66 项对比
✔ 主题/模式值齐全，阶梯名一致
✔ 对比度 66/66 项达标
✔ Token 审计通过
```

（`tokens audit` 直接 `buildModel(libs/ui)`，不需要重生成；`model.json` 未受影响，`model --check` 仍绿；
`git diff libs/ui/design/designs/stone.json` 还原后为空。）

**6b. 页面测试（`baseline.json` 某页 key 改名 → 红）**

```
$ python3 -c "…baseline.json 第 0 页 key: design-system → design-system-renamed…"
$ cd packages/dsh-harness && K13_ISO_ROOT=…/iso-sh5 K13_PORT=13201 pnpm exec playwright test   # exit=1
  ✗ 页面目录 page-catalog 与 baseline 一致（key / 顺序 / 标签 / 选择器 / 白名单）
  ✗ 驾驶舱标签与 baseline 一致（顺序 / key / 标签）
    多出标签：无；缺失页面：设计系统（design-system-renamed）
  ✗ 页面可打开：设计系统（design-system-renamed）
    Received: "design-system" … 运行期 key 与 baseline 不一致
  ✗ 汇总：以下页面没有跑出结果：设计系统（design-system-renamed）
  4 failed / 9 passed (1.8m)

$ cp /tmp/baseline.json.bak packages/dsh-harness/tests/pages/baseline.json   # 还原
$ … pnpm exec playwright test              # exit=0
  13 passed (1.7m)；[k13] 端口 13201 空闲；临时目录已删除
```

完整输出：`evidence/k13-reverse.out`（红）、`evidence/k13-green.out`（绿）。

## 端口与进程

```
$ ss -ltnp | grep -E ":13201|:13187"   → 无输出（都空闲）
$ ps -eo pid,args | grep -E "iso-sh5|mock-vaultwarden|dsh web" | grep -v grep   → 无输出
```

我起的进程（每次 playwright 起的 DSH、假 Vaultwarden、Chrome worker）都随 `afterAll` 杀掉；
隔离目录 `iso-sh5/{home,home-user,stage,certs,artifacts}` 每次跑完已删。

## 工作树清洁度

```
$ git status --porcelain | wc -l   → 0（跑完所有门禁与两段反向验证之后）
```

## 改了什么（按文件）

| 文件/目录 | 内容 |
| --- | --- |
| `packages/dsh-harness/tests/pages/{start-dsh.mjs,pages.spec.mjs,page-catalog.mjs,baseline.json,README.md}` | 装配换成 `dsh-harness` + 五个旧包；新增 `buildHarnessStage()`；用户层补丁关 `harness-memory`；`design-system` 页 `plugin`/`source` 改新家；兜底侧栏选择器 `data-plugin=dsh-harness`；README 对齐 |
| `packages/dsh-cockpit/**`、`packages/dsh-leftpanel/**`、`packages/dsh-design-system/**` | 删除（98 条旧测试随包删；作者侧脚本/数据先搬进 `libs/ui` 再删） |
| `libs/ui/design/{tokens.css,tokens.dtcg.json,model.json,kit.d.ts,ui-spec.md}`、`libs/ui/spec/{presets,starter}/`、`libs/ui/scripts/{cli.mjs,spec.mjs,kit-types.mjs,syntax-check.mjs}` | 从旧包搬来的作者侧文件/数据/脚本（原样搬；`kit.d.ts` 进 `libs/ui/tsconfig.json` include 以便 eslint 类型感知） |
| `libs/ui/README.md` | 记录搬来的作者侧工具、命令与「没有搬过来的部分」 |
| `tools/design/{tokens.mjs,cli.mjs,install-targets.mjs,README.md}`、`lib/{contracts.mjs,model.mjs,discover.mjs}`、`docs/{CI.md,RULES.md}`、`visual/{README.md,targets.json}`、`second-opinion/README.md`、`test/{color,rules,tokens,extract}.test.mjs` | `DESIGN_SYSTEM_DIR` → `libs/ui`；`EXCLUDED_PROJECTS=[]`、`GENERATED_PATHS` 去旧包；默认 model 路径/文档/视觉目标对齐；`model --check` 解构 bug 修好；测试路径与发现清单对齐 |
| `tools/contract-guard/identifiers.json`、`docs/contracts/external-identifiers.md` | 17 条 source 改新家（值不变）+ report 重生成 |
| `tools/baseline/record.mjs` | `PACKAGES` 9 项、`EXPECTED` 合计 1035（`verify-baseline.json` 没动） |
| `modules/shell/test/shell.leftpanel.module.test.mjs` | 「旧包仍在」断言 → 「三旧包已删 + K10 声明行指新家」 |
| `libs/dsh-api/{scripts/inventory.mjs,api-inventory.json,dsh-api.md}` | 删掉已删包的排除项；清单重生成（106 uses / 50 names） |
| `tools/agent/README.md`、`tools/generators/README.md`、`skills/harness/SKILL.md` | 旧包/旧数字（八旧包 902 / 10 包 1021 等）改现口径（五旧包 804 + kernel 104 + dsh-harness 30 + ui 13 + mod-shell 84 = 1035） |
| `AGENTS.md`、`README.md`、`apps/mobile/runtime/README.md`、`docs/mobile/local-dsh-plan.md` | 「一个装配包 + 模块 + 共享库 + 五个旧插件包」现状；安装/生成器/可发布插件清单对齐 |

## 没改但还指旧包的（见 BLOCKED.md）

根 `package.json`（`description`、`model:design` 输出路径）、`nx.json` 的 `lint:design` inputs、
`.github/workflows/release.yml` 示例、`packages/dsh-plugin-updater/lib/config.js` 的 `DEFAULT_MANAGED`、
`packages/dsh-horon/scripts/sync-design-system.mjs` 的 `SOURCE`、`libs/ui/design/ui-spec.json` 的 `ignore`。
都不在 SH5 地界，未改。

---

# 第二轮（检查退回后，2026-12-23 晚）

先 `git merge lead/refactor/harness` 拿到主会话的 9 包 1035 基线重录（`30ed8c5`）与锁文件同步
（`fb293da`，`pnpm-lock.yaml` 现含 `libs/ui: {}`、三个已删包 importer 已无）。本轮 6 条要求逐条实测：

## 1. `model:design` 不再重建已删目录

```
$ sed -n '4,6p;23p' package.json
  "description": "Monorepo for guicaiyue's DeepSeek Harness plugins: the dsh-harness assembly package (modules/shell, modules/memory), shared libs (libs/ui, libs/kernel, libs/dsh-api), and the standalone plugins dsh-context-domains, dsh-archify-projects, dsh-horon, dsh-plugin-updater, dsh-credentials-vaultwarden, dsh-mobile-plugin",
    "model:design": "node tools/design/cli.mjs model --out libs/ui/design/model.json",

$ pnpm -s model:design
  "scales": 4,
  "components": 51,
  "kitClasses": 183
}                                     # exit=0
$ ls packages/ | grep -c dsh-design-system
0                                     # packages/dsh-design-system 不存在
$ git status --porcelain libs/ui/design/model.json
                                      # 空：model.json 与重生成一致
```

第一轮 BLOCKED 写「会写进不存在的路径/报错」是判错——检查实测旧值 exit 0 且新建
`packages/dsh-design-system/design/model.json`（`model --out` 会 mkdir -p）。已改并在 PROGRESS 更正。

## 2. `lint:design` 缓存输入改到 `libs/ui`，改设计源会重跑

```
$ sed -n '77,84p' nx.json
    "lint:design": {
      "cache": true,
      "inputs": [
        "{projectRoot}/**/*.{js,ts,tsx,css}",
        "{workspaceRoot}/libs/ui/design/**",
        "{workspaceRoot}/libs/ui/spec/kit.css",
        ...
```

实测（冷 → 命中 → 改坏 `libs/ui/design/designs/stone.json` 的 `palette.light.text` → 重跑 → 还原）：

```
$ pnpm -s nx run mod-shell:lint:design            # run1 冷
> nx run mod-shell:"lint:design"
> node ../../tools/design/cli.mjs lint --project . --fail
  Cache:             0/1 hit (0%)

$ pnpm -s nx run mod-shell:lint:design            # run2
> nx run mod-shell:"lint:design"  [existing outputs match the cache, left as is]
  Cache:             1/1 hit (100%)

$ python3 … stone.json palette.light.text = '#8a8a8a'
$ pnpm -s nx run mod-shell:lint:design            # run3：设计源变了 → 不命中，真重跑
> nx run mod-shell:"lint:design"
> node ../../tools/design/cli.mjs lint --project . --fail
{"type":"baseline","status":"ok","baselineTotal":0,"currentTotal":0,"increased":[],"decreased":[]}
  Cache:             0/1 hit (0%)

$ cp /tmp/stone.json.bak2 libs/ui/design/designs/stone.json   # 还原；git diff 为空
$ pnpm -s nx run mod-shell:lint:design            # run4
> nx run mod-shell:"lint:design"  [existing outputs match the cache, left as is]
  Cache:             1/1 hit (100%)
```

（检查 L3 的旧行为是 8/8 命中旧缓存；现在改 `libs/ui/design/**` 会让 `lint:design` 重新执行。）

## 3. `tools/harness-manifest/check-isolated.mjs` 改到现役装配并跑通

坐标按 SH5 规矩用 13201 + iso-sh5（脚本新支持 `HARNESS_CHECK_PORT` / `HARNESS_CHECK_ISO_ROOT`，
默认仍 13189 / iso-k6，隔离根必须在 `/home/xirizhi/work/tmp/` 下）：

```
$ HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-sh5 HARNESS_CHECK_PORT=13201 \
    node tools/harness-manifest/check-isolated.mjs
== 0. 预检
   PASS 构建 dsh-harness（tools/harness-manifest/build.mjs）退出码 0
   PASS 构建产物存在：packages/dsh-harness/lib/index.js
   PASS 构建产物存在：packages/dsh-harness/dist/client.js
== 1. 装进隔离 profile（只装 dsh-harness；外壳三旧包 SH5 已删）
   PASS profile bundles 含 dsh-harness —— ["@deepseek-ai/dsh-base","@deepseek-ai/dsh-web-app","dsh-harness"]
    --dump-config 里的 dsh-harness 行：["dsh-harness","dsh-harness/memory","dsh-harness/shell","dsh-harness/leftpanel"]
   PASS 四个行都在，行名统一为 包名 / 包名+子路径
== 2. 启动隔离 DSH（全开）
   PASS GET /api/harness/registry 200 · PASS 注册表响应带 no-store
   PASS 四个行都 present 且 ACTIVE —— ["dsh-harness:ACTIVE","dsh-harness/memory:ACTIVE","dsh-harness/shell:ACTIVE","dsh-harness/leftpanel:ACTIVE"]
   PASS activeModules = memory, shell
   PASS shell 行匿名信息路由 200 · PASS memory 行匿名信息路由 200
   PASS leftpanel 行的状态路由在认证栅栏后面（匿名 401） —— status=401
== 3. 浏览器端（全开）：引导图里只有一个 dsh-harness 模块，驾驶舱两个页面能打开
   PASS 引导图里 dsh-harness 只出现一个 client 模块 —— [{"id":"dsh-harness","url":"plugins/??dsh-harness/client.js&rev=62eb2e46a7a8",…}]
   PASS 该模块 URL 是 plugins/??dsh-harness/client.js
    驾驶舱标签页：["设计系统","Memory"]
   PASS 驾驶舱出现 设计系统 / Memory 两个页面
   PASS 设计系统页渲染（根带 .dsh-ds 作用域 + K13 选择器属性） —— count=1
   PASS 设计系统页内容来自 libs/ui（含标题与颜色角色）
   PASS Memory 页面渲染（内容含 dsh-harness/memory） · PASS Memory 页面 useState 计数 0→1
   PASS 每个页面块按需加载 —— ["/plugins/dsh-harness/client.DesignSystemPage.js","/plugins/dsh-harness/client.MemoryPage.js"]
   PASS 浏览器无 console error / 未捕获异常 —— []
== 4. 反向验证：关掉 harness-shell 行 → 设计系统页消失，根行与 Memory 照常
   PASS 关行后 activeModules 只剩 memory（不用重启，Loader 自己重合成） —— ["memory"]
   PASS 根行与 memory 行仍活跃；shell 行 present 但 disabled/non-active（左面板行仍 ACTIVE，但模块级开关是第一行） —— ["dsh-harness","dsh-harness/memory","dsh-harness/leftpanel"]
   PASS 关行后 shell 信息路由不再是 200 —— status=401
   PASS 关行后 memory 信息路由仍 200 —— status=200
    关 shell 行后：标签页 ["Memory"]；块请求 ["/plugins/dsh-harness/client.MemoryPage.js"]
   PASS 设计系统页消失（标签页只剩 Memory） · PASS 设计系统页的按需块没有被请求
   PASS Memory 页面照常渲染 · PASS 根行浏览器模块照常 · PASS 关行后浏览器仍无报错
== 收尾
   13201 端口已释放：true
   残留进程（13201）：无
结果：36 PASS / 0 FAIL
隔离 DSH 验证通过                                       # exit=0
```

脚本改动要点：只装 `dsh-harness`；预检先 `node tools/harness-manifest/build.mjs` 现构建（`lib/`、`dist/`
是 `.gitignore` 产物，checkout 里没有）；4 行/4 行 ACTIVE/2 页；驾驶舱改现役选择器（K13 的集合行浮层
`[data-dsh-leftpanel-collection]` → `.lp-fly-item[data-id="cockpit"]`，打不开退回
`[data-plugin="dsh-harness"][data-slot-item]`）；开屏弹窗按 K13 `dismissStartupDialogs` 同法（非 exact 名）
关掉——第一遍用 exact 名关不掉，遮罩挡住 hover（实测 `hover: Timeout 10000ms … mask intercepts pointer events`）。
完整输出：`evidence/check-isolated.out` 与 `evidence/{dump-config.txt,registry-all-on.json,page-all-on.json,registry-shell-off.json,page-shell-off.json}`。
`packages/dsh-harness/README.md`、`tools/harness-manifest/README.md` 的描述同步（旧「装 dsh-harness + dsh-cockpit」「Shell / Memory 页」已改）。

## 4. `tools/baseline/README.md` 改成 9 项 1035

标题/首段改为「现役 verify 基线」+ 9 项表（五旧包 804 + kernel 104 + dsh-harness 30 + ui 13 + mod-shell 84 = 1035），
历史注记保留（438 → 439 → 902 → 1133 → SH5 减 98 = 1035）；`record.mjs`/手跑命令示例、字段说明
（`expectedBaseline` 1035、九项合计）、计数口径（horon 现在计 360）、规矩（≥1035 并说明原因）一并对齐。

## 5. `.github/CODEOWNERS` 与 `docs/dsh-0.3-compat.md`

```
$ tail -3 .github/CODEOWNERS
/tools/design/ @guicaiyue
/libs/ui/design/ @guicaiyue
/libs/ui/spec/ @guicaiyue
```

`docs/dsh-0.3-compat.md`：三旧包行合并为一行 `dsh-harness`（`^0.3.0-rc.1`；承接三旧包能力；一个 patch
插四个宿主行、一个浏览器入口登记页面；驾驶舱/左侧面板/设计系统页在 `modules/shell`，设计数据/kit/
`dsh-design` skill 在 `libs/ui`/`modules/shell`）；开头「七个插件」改现口径；凭证行里的 `dsh-cockpit`
改成「驾驶舱（现 `modules/shell`）」。

## 6. 三条作者侧检查挂进 `ui:verify`

`libs/ui/project.json` 新增 4 个 target 并进 `verify.dependsOn`：`spec:validate`、`kit-types:check`、
`syntax:check`（检查点名的三条）+ `model:check`（`tools/design/cli.mjs model --check`——kit-types 的输入
新鲜度，旧包 verify 也没查；顺带把 SH5 修的 `model --check` 解构 bug 变成有意义的门禁）。

```
$ pnpm -s nx run ui:verify --skip-nx-cache --outputStyle=static
> nx run ui:"model:check"     ✔ libs/ui/design/model.json 与 ui-spec/designs/kit.css 一致。
> nx run ui:"syntax:check"    语法检查通过：5 个文件
> nx run ui:"styles:check"    libs/ui/src/generated/design-data.ts 是最新的（218.6 KB）
> nx run ui:test              ℹ tests 13  ℹ pass 13  ℹ fail 0
> nx run ui:"spec:validate"   {"ok":true,…,"errors":[],"designs":[{"id":"mist",…},{"id":"paper",…},{"id":"stone",…}]}
> nx run ui:"kit-types:check" design/kit.d.ts 是最新的（183 个类）
> nx run ui:typecheck
 NX   Successfully ran target verify for project ui and 7 tasks it depends on      # exit=0
```

（`spec validate` 的 3 条 `dot-running / bg-elev` 警告是既有的 <4.5 提示，ok:true，不影响退出码；
`tokens audit` 的 66 项不含这一对。）`libs/ui/README.md` 同步：作者侧工具不再写「都不在 ui:verify 门禁里」，
硬约束 1 补「改设计源要重跑 build + model + kit-types」，并列出旧 `dsh-design-system` verify 四条的现归处。

## 本轮复核（合并后全跑）

```
$ pnpm -s agent:verify --json                                 # exit=0, ok true, errors 0
gate agent:selftest ok · boundaries ok · dsh-compat ok · selftest ok · mobile-runtime ok · contract-guard:verify ok
gate nx-verify ok · 9 个包 · 1035 tests / 0 fail / 0 skip / 0 todo / 0 cancelled
package dsh-archify-projects 217 / dsh-context-domains 83 / dsh-credentials-vaultwarden 110 / dsh-harness 30 /
        dsh-horon 360 / dsh-plugin-updater 34 / kernel 104 / mod-shell 84 / ui 13      # 全部与基线一致
baseline tools/baseline/verify-baseline.json ok 每个包的测试数都与基线一致（录制于 2026-12-23T13:54:30.021Z）

$ pnpm -s nx run dsh-harness:verify --skip-nx-cache           # exit=0，tests 30 pass 30
$ pnpm -s nx run mod-shell:verify --skip-nx-cache             # exit=0，tests 84 pass 84
$ pnpm -s nx run tools:test --skip-nx-cache                   # exit=0，tests 22 pass 22
$ node --test tools/design/test/*.mjs                         # tests 104 pass 104 fail 0
$ pnpm -s nx run contract-guard:verify                        # exit=0；不可变 41 条失败 0 条，PASS
$ pnpm exec eslint modules libs packages/dsh-harness          # 0 problem
$ cd packages/dsh-harness && K13_ISO_ROOT=…/iso-sh5 K13_PORT=13201 pnpm exec playwright test
  13 passed (1.7m)                                            # exit=0；端口 13201 空闲；临时目录已删除
```

收尾：`ss -ltnp | grep 13201` 空；`ps` 只剩用户自己的 DSH（port 13080，不是本次起的）；
`iso-sh5` 已删；`git status --porcelain` 只剩本轮改动（提交后为 0）。

## 本轮改的文件

| 文件 | 内容 |
| --- | --- |
| `package.json` | `model:design` → `--out libs/ui/design/model.json`；`description` 改现口径 |
| `nx.json` | `lint:design.inputs` 的旧包两条 → `libs/ui/design/**`、`libs/ui/spec/kit.css` |
| `tools/harness-manifest/check-isolated.mjs` | 重写为现役装配（只装 dsh-harness、4 行、2 页、新选择器、新块名、K13 弹窗关法、现构建、env 可覆盖坐标） |
| `tools/harness-manifest/README.md`、`packages/dsh-harness/README.md` | 同步 check-isolated 的描述与命令（隔离/端口/构建前置） |
| `tools/baseline/README.md` | 9 项 1035 口径、命令、字段、计数、规矩 |
| `.github/CODEOWNERS` | `/packages/dsh-design-system/design/` → `/libs/ui/design/` + `/libs/ui/spec/` |
| `docs/dsh-0.3-compat.md` | 三旧包行 → 一行 `dsh-harness`；口径与引用 |
| `libs/ui/project.json`、`libs/ui/README.md` | 新增 `spec:validate` / `kit-types:check` / `syntax:check` / `model:check` 进 `ui:verify`；README 同步 |
| `docs/plan/worklog/sh5/{PROGRESS,BLOCKED,RESULT}.md` + `evidence/**` | 第二轮记录与证据 |
