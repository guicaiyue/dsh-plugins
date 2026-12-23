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
