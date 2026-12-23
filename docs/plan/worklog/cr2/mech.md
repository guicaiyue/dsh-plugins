# CR2 · 机械清理（子代理 mech）工作记录

- 工作树 `/home/xirizhi/work/worktrees/dsh-plugins/cr2`，分支 `wp/cr2`，起点 `2e08b36`。
- 地界：只改任务书列出的路径；**没碰** `modules/credentials/**`（`README.md` 除外）、`packages/dsh-harness/tests/pages/**`、
  `packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`、`libs/dsh-api/**`、
  `libs/kernel/src/**`、`tools/baseline/**`、`tools/agent/**`、`docs/plan/**`（本文件除外）。
- 没跑 `record.mjs`、没 push/tag、没碰 `~/.dsh`、没访问 13080/3080。

## 1. 契约守卫（`tools/contract-guard/`）

`identifiers.json` 只改 `source.file:line` 与 `verification` 文本；`value` / `match` **一字未改**：

| id | 旧 source | 新 source |
| --- | --- | --- |
| `route.credentials-vaultwarden.prefix` | `packages/dsh-credentials-vaultwarden/lib/http.js:24` | `modules/credentials/src/host/lib/http.ts:24` |
| `data.credentials-vaultwarden.state-dir` | `packages/dsh-credentials-vaultwarden/lib/config.js:104` | `modules/credentials/src/host/lib/config.ts:104` |
| `data.credentials-vaultwarden.legacy-yaml` | `packages/dsh-credentials-vaultwarden/lib/config.js:109` | `modules/credentials/src/host/lib/config.ts:109` |
| `cockpit.page.credentials-vaultwarden` | `packages/dsh-credentials-vaultwarden/client/client.js:22` | `modules/credentials/module.json:16`（pages[0].key 声明行，主代理已写好） |
| `package.dsh-credentials-vaultwarden`（mutable） | `packages/dsh-credentials-vaultwarden/package.json:2` | `packages/dsh-harness/package.json:2`（沿用 SH5 对已删 `package.*` 的做法；mutable 不参与失败判定，`value`/`match` 不动） |

`verification` 同步：测试路径改 `modules/credentials/test/config.test.mjs:182-184`、路径解析改
`modules/credentials/src/host/lib/config.ts:107-110`、页面验证改指 `modules/credentials/module.json` 的 pages +
`src/client/CredentialsPage.tsx`、运行证据行号改 `docs/dsh-0.3-compat.md:33`；两条注明「CR2 起旧包已删」。

顺手把 `tools/contract-guard/README.md` 里早已过时的规模数字改成与清单一致：允许变更 14 → **11**、合计 63 → **60**
（HEAD 上就是 41/11/8=60，报告也一直是 11/60）。

`docs/contracts/external-identifiers.md` 由 `report.mjs` 重生成（**没有手写**）。

命令与输出：

```
$ node tools/contract-guard/check.mjs
...
contract-guard: 不可变 41 条（失败 0 条），允许变更 11 条，随 M4 搬走 8 条（后两组不参与失败判定）。
contract-guard: PASS
exit=0

$ node tools/contract-guard/report.mjs
report.mjs: wrote docs/contracts/external-identifiers.md（不可变 41 + 允许变更 11 + 随 M4 搬走 8 = 60 条）

$ pnpm -s nx run contract-guard:verify
 NX   Successfully ran target verify for project contract-guard
  Cache: 0/1 hit (0%)
exit=0
```

反向验证（在自己文件上做，做完还原）：

```
# 把 route.credentials-vaultwarden.prefix 的 source.line 24 改成 23
$ node tools/contract-guard/check.mjs ; echo exit=$?
FAIL route.credentials-vaultwarden.prefix  [http-route-prefix]  /api/credentials-vaultwarden  @ modules/credentials/src/host/lib/http.ts:23
contract-guard: MISSING 1 条不可变标识：
- MISSING route.credentials-vaultwarden.prefix (/api/credentials-vaultwarden) @ modules/credentials/src/host/lib/http.ts:23: 声明行 ... 不含 ...
exit=1
# 还原
$ node tools/contract-guard/check.mjs ; echo exit=$?
contract-guard: 不可变 41 条（失败 0 条）...
contract-guard: PASS
exit=0
```

## 2. 删旧包 + 锁文件

```
$ git rm -r packages/dsh-credentials-vaultwarden     # 57 个跟踪文件（另 rm -rf 了工作区里未跟踪的 node_modules）
$ ls packages/
devtools  dsh-harness  dsh-horon  dsh-mobile-plugin  protocol  remote-engine  test-fixtures
```

`pnpm-lock.yaml`：**只删了 `packages/dsh-credentials-vaultwarden:` importer 块（22 行）**。
注意：先试过 `pnpm install --lockfile-only`，它顺手改了一堆无关解析（`@deepseek-ai/schemastery` 3.20.1→3.20.0、
`dsh-client-locale` 哈希变化等 188 行），**已 `git checkout` 回滚**，改为只删 importer 手改。
锁文件里 `packages:` 下若干只被旧包用到的条目（如 `@deepseek-ai/dsh-credentials@0.0.1-rc.1`、
`dsh-brand@0.0.1-rc.1`、`dsh-home-paths@0.0.1-rc.3` 等）保留为孤儿条目；pnpm 接受：

```
$ pnpm install --frozen-lockfile
Scope: all 15 workspace projects
Lockfile is up to date, resolution step is skipped
Packages: +1 -107
Done in 3.6s using pnpm v12.16.1
exit=0
```

### 随旧包删掉的内容（供主代理写 RESULT）

文档性 / 包装物（不迁）：
- `AGENTS.md`（硬约束已在 CR1 继承到 `modules/credentials/AGENTS.md`）、`README.md`、`LICENSE`、`icon.svg`、
  `assets/icon-180.png`
- `docs/market/guicaiyue__dsh-plugins--packages-dsh-credentials-vaultwarden.yml`（市场条目）
- `docs/requirements-change-2026-12-18.md`、`docs/requirements-change-page-2026-12-18.md`、
  `docs/requirements-change-page-lead-decisions-2026-12-18.md`
- `docs/screenshots/credentials-{vault,settings,private}.png`
- `locale/en.json`、`locale/zh.json`（页面文案已由主代理搬进模块）
- `cordis.patch.yml`（旧包补丁；新装配由 `modules/credentials/module.json` 生成）
- `scripts/syntax-check.mjs`

源码：`index.js`、`client/client.js`（1764 行，页面，CR2 搬进 `modules/credentials/src/client/`）、
`lib/{config,crypto/{enc-string,hkdf,kdf,keys},errors,fallbacks,http,item-codec,legacy,mask,policy,provider,records,session,vault-client}.js`
（宿主逻辑 CR1 已 1:1 搬进 `modules/credentials/src/host/lib/**`）。

测试（旧 `test/`，共 21 个文件；旧 verify = `scripts/syntax-check.mjs` + `node --test "test/**/*.test.mjs"`）：
- CR1 已搬走的 17 个：`codec/concurrency/concurrent-writer/config/conflict/crypto/enc-string/helpers/leak/legacy/mapping/migration/mock-vault/page-api/provider/session/vault-client`
- CR2 由主代理搬的：`ui-selfcheck.test.mjs`（10 条页面自检）→ `modules/credentials/test/`；`mock-vault.mjs` 已在
  `modules/credentials/test/mock-vault.mjs`（K13 从这里读）
- 随包删、不迁的：`pack.test.mjs`（1 条，旧 npm 包产物；旧 110 条基线里它随包消失）、
  `integration.dsh.mjs`、`integration.vaultwarden.mjs`（手工集成脚本，`test:integration`，不在 verify 里）
- 旧 `package.json` / `project.json`（`verify`/`pack-check`/`lint:design` 目标；`dsh-credentials-vaultwarden`
  Nx 项目随之消失）

## 3. 全仓现役引用清理（逐文件）

| 文件 | 改动 |
| --- | --- |
| `tools/design/install-targets.mjs` | `PROJECTS` 删 `packages/dsh-credentials-vaultwarden`，加 `modules/credentials`（其 `project.json` 已有 `lint:design` 目标） |
| `tools/eslint.boundaries.config.mjs` | `OLD_PLUGIN_PACKAGES` 删 `@xirizhi/dsh-credentials-vaultwarden`；注释改「剩下的独立插件包（dsh-horon）+ 手机宿主插件」 |
| `tools/design/visual/targets.json` | 「凭证库」条目的 `package` 改 `dsh-harness`（其余 6 条不变，仍 7 条） |
| `tools/design/visual/README.md` | 表里凭证库行 `dsh-credentials-vaultwarden` → `dsh-harness`（模块 `credentials`） |
| `tools/design/docs/RULES.md` | 手写源举例 `dsh-credentials-vaultwarden` 的 `client/client.js` → `modules/credentials/src/client/**` |
| `tools/design/README.md` | 同上（手写源列表） |
| `tools/design/lib/discover.mjs` | 头部注释里手写源包清单去掉 `dsh-credentials-vaultwarden` |
| `tools/design/test/extract.test.mjs` | 期望前端文件清单删 `packages/dsh-credentials-vaultwarden/client/client.js` |
| `tools/harness-manifest/check-isolated.mjs` | 只改注释与期望口径：八个行（根行 + archify/context/credentials/distribution/memory/shell/leftpanel）、驾驶舱十页（含凭证库）；删包历史注释补 CR2。脚本本体没有旧包硬编码（行/页/标签/块都从 `modules/*/module.json` + K13 页面目录推导），**无需改期望表** |
| `tools/design/install-targets.mjs --check` | 输出 8 个 project 全 ok，exit=0 |
| `README.md`（根） | 现状改「一个仍独立可装的旧插件包（dsh-horon）+ 手机宿主插件」；模块表加 `modules/credentials` 行；旧包表删凭证包；安装命令删 `@xirizhi/dsh-credentials-vaultwarden`、已删包清单加它；`dsh-credentials-vaultwarden` 注意框改成「凭证（modules/credentials）默认关」口径并链到模块 README |
| `AGENTS.md`（根） | 现状/删包历史加 CR2；模块清单加 `modules/credentials` 条目；旧包清单删凭证包 |
| `package.json`（根） | `description` 的模块表加 `modules/credentials`，standalone 列表删 `dsh-credentials-vaultwarden` |
| `docs/dsh-0.3-compat.md` | 开头补 CR2 删包；`dsh-harness` 行行列表改「根行 + 各模块宿主行」；旧凭证包行改 `~~dsh-credentials-vaultwarden~~ 已并入 dsh-harness`（新模块口径）；运行验证/风险两条标注「旧包，CR2 已删」 |
| `packages/dsh-harness/README.md` | 页面 9 → 10 页（补「凭证库 30」）；隔离验证 `--dump-config` 7 → 8 行、驾驶舱 9 → 10 页 |
| `modules/credentials/README.md` | 重写为「旧包已删、模块含宿主 + 页面」：后端表、Vaultwarden 默认关口径（不配 serverUrl/account/password 就是 local）、行配置、页面 key/order/标签/选择器、测试与验证命令；硬约束条目没动（在 `AGENTS.md`，本 README 只指向它） |
| `.github/workflows/**` | 全仓 grep 无旧包引用，**未改** |
| `libs/kernel/README.md`、`CODEOWNERS`、`nx.json` | grep 无旧包引用，**未改** |

## 4. 跑过的命令与结果

```
$ node tools/design/install-targets.mjs --check
ok packages/dsh-horon / modules/archify / modules/credentials / modules/context-domains /
   modules/distribution / modules/memory / modules/shell / libs/ui
all 8 projects carry the lint:design target
exit=0

$ pnpm -s nx run workspace-tools:boundaries
✖ 11 problems (0 errors, 11 warnings)   # 既有 warning，0 error
NX Successfully ran target boundaries for project workspace-tools
exit=0

$ node tools/design/cli.mjs lint --all --fail
{"type":"baseline","status":"ok","baselineTotal":0,"currentTotal":0,"increased":[],"decreased":[]}
exit=0
$ node tools/design/cli.mjs baseline --check
基线检查：基线 0 条；当前 0 条；无变化   exit=0
$ node tools/design/tokens.mjs audit
Token 审计：3 个设计，20 个角色，66 项对比 … Token 审计通过   exit=0

$ pnpm -s nx run workspace-tools:deps
✔ no dependency violations found (1670 modules, 6680 dependencies cruised)
NX Successfully ran target deps for project workspace-tools
exit=0
```

### 没跑 / 失败但要主代理处理

1. `node libs/dsh-api/scripts/inventory.mjs --check` **失败（exit=1）**：`api-inventory.json` 与 `dsh-api.md` 仍指旧包
   路径/数字（期望 98 vs 实际 104）。`libs/dsh-api` 生成物归主代理：跑
   `node libs/dsh-api/scripts/inventory.mjs --write && node libs/dsh-api/scripts/inventory.mjs --check`。
2. `pnpm -s nx run dsh-harness:manifest:check` **exit=1**：`packages/dsh-harness/src/generated/modules.ts`
   （`pages: []`、描述仍写「页面（凭证库）留 CR2」）与 `cordis.patch.yml`/`package.json` 还是旧生成物，等主代理
   `manifest:write`。因此**没有实跑** `tools/harness-manifest/check-isolated.mjs`（`HARNESS_CHECK_PORT=13224`）：
   它会因生成物没含凭证页而红，属页面/装配未完成，按任务书留给主代理统一实跑；我只改了上面列的注释/口径行。
3. `tools/design/test/extract.test.mjs` 的「discover: the workspace frontend set」在 **HEAD 上就已经红**
   （期望清单早于 CR1/ME2，缺 `modules/credentials/src/client/CredentialsPage.tsx`、`modules/memory/src/client/**` 等；
   该测试不在 CI / 根脚本里）。我只删了已删除旧包的那一行，**没有顺手重录整份清单**（会牵进主代理新加的页面文件）。
4. `mod-credentials:verify` / K13 / `record.mjs` / `verify-baseline.json` 归主代理，没跑没改。

## 5. 残留 grep 清单（`dsh-credentials-vaultwarden`，排除 node_modules/.git/.nx）

允许保留的：
- `docs/plan/**`（历史任务书/检查/工作记录，含 `docs/plan/worklog/cr2/PROGRESS.md`）、`docs/mobile/*`（历史文档）、
  `docs/plan/merge-mobile-plugin.md`
- 冻结标识值与契约清单：`tools/contract-guard/identifiers.json`（`value`/`match`/mutable 条目）、
  `docs/contracts/external-identifiers.md`（由 report 生成，随清单）
- 注释/文档里说明「旧包已删」的叙述：`README.md`、`AGENTS.md`、`docs/dsh-0.3-compat.md`（旧包历史实测记录）、
  `modules/credentials/README.md`、`tools/harness-manifest/check-isolated.mjs`
- 主代理地界（未动）：`modules/credentials/{AGENTS.md,module.json,src/host/**,test/**}`（标识值/描述/测试断言）、
  `packages/dsh-harness/tests/pages/**`、`packages/dsh-harness/src/generated/modules.ts`（待重生成）、
  `libs/dsh-api/{api-inventory.json,dsh-api.md}`（待重生成）
- 不归我改：`tools/agent/README.md`、`tools/baseline/{README.md,record.mjs,verify-baseline.json}`

仍可顺手清理但不是现役引用的：
- `modules/shell/src/client/cockpit/pages.ts:8` 注释「旧插件（`dsh-horon`、`dsh-credentials-vaultwarden` 等）」——
  在 `modules/shell`（不在我地界），是注释；请主代理决定是否改成只提 `dsh-horon`。
- `tools/mobile/test/check-mobile-runtime.test.mjs:171-172,453`：测试夹具里的**假包** `dsh-credentials-vaultwarden`
  （synthetic state，不读仓库真包），改名只会给无关测试添 diff，故保留。

## 6. 没做 / 留给主代理

- `modules/credentials/AGENTS.md` 已过时（仍写页面 key `harness-credentials`、「只装八个旧插件包」的 K13 说明、
  「页面与客户端的一半在 CR2」）——不在我地界，请主代理同步。
- `modules/credentials/module.json` 的 `description` 仍写「旧包…的宿主半边」「页面（凭证库）留 CR2」；
  主代理改清单后跑 `manifest:write`。
- `packages/dsh-harness/tests/pages/{start-dsh,page-catalog,baseline,mock-vaultwarden,README}.mjs`、`libs/dsh-api` 生成物。
- `tools/baseline/record.mjs` 删 `dsh-credentials-vaultwarden`（110）+ `verify-baseline.json` 重录（主会话）。
- `pnpm -s nx run dsh-harness:manifest:check`、`dsh-harness:build`、`check-isolated.mjs`（13224）、K13（13223）、
  `mod-credentials:verify`、`pnpm agent:verify` 统一验收。
