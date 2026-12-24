# F0-AUDIT · 只读审计与实测基线

日期：2026-12-25（Asia/Shanghai）
工作树：`/home/xirizhi/work/worktrees/dsh-plugins/f0`（分支 `wp/f0`，基线 `99e287f`）
样本副本：`/home/xirizhi/work/tmp/2026-12-23/f0-sample/dsh-plugins`（`git clone` 自 f0，`pnpm install --frozen-lockfile --offline`）
本审计只读：不改产品代码、不提交、不 push、不动主工作区、不碰真实 `~/.dsh`/`~/.horon`。

## 0. 结论摘要

- 加页面/加模块的机械部分已有生成器（`tools/generators`），但**漏改后的红分布在 6 处**：模块内 4 条 pin 测试、`modules/memory` 的跨模块页面顺序 pin、K13 页面目录/基线，以及 `check-isolated` 的目录选择器断言。`manifest:check`、`dsh-harness:test`、`dsh-api:verify` 在加页后仍绿，说明缺口不在清单生成，而在“清单变化 → 测试/基线/页面目录”的扩散链。
- 单模块 `verify` 复测：mod-shell 1.8s、mod-context-domains 1.9s、mod-archify 1.7s、mod-memory 2.8s、mod-distribution 1.0s、mod-credentials 24.6s、dsh-harness 16.5s、kernel 19.8s、dsh-api 15.4s（均 `--skip-nx-cache`）。`agent:verify` 冷 50.7s / 暖 7.6s；全仓 `pnpm run verify` 85.6s，18 个项目 / 29 个顶层目标，44/45 任务成功，唯一失败是已知的 `dsh-mobile-plugin` 计时 flake（2 条 mirror 测试，与合包无关）。
- `agent:impact` 每次约 0.7s，能按 import 图召回 `readActiveModules` 的**两份定义**（entry 与 shell）；但找不到 mixin 方法（`ensureReady`/`_syncOnce` 均为 0 文件）、找不到页面 key（`design-system`/`context-domains` 均为 0 文件），且 worktree 无 GitNexus 索引时永远退回 import 图。
- `inventory.mjs --check` 0.59s；在 `kernel.ts` 插一行注释即红（`api-inventory.json` 第 158 行 + `dsh-api.md` 第 53 行两条），`--write` 0.59s 只产生 2 个文件各 1 行 diff；再新增一个 service 使用后，`--write` 变成 72 uses / 38 names，json 10+/4-、md 4+/3-。当前 `--check` 不区分“行号漂移”与“语义漂移”。同类问题也存在于 contract-guard（插一个空行 → 2 条 MISSING）和 K13 `page-catalog.mjs` 的 `source.file:line`（12 条里 6 条已过期）。
- entry 与 shell 的注册表逻辑确实重复：`readActiveModules` 逐字相同（各 5 行），`readRootActive` 近同（10 行 vs 7 行），`selectPages` 与 `pagesFromModules` 语义已分叉（去重键 `slot:key` vs `key`、是否排序、是否容错 label/数组）；entry 与 shell 各发一次 `GET /api/harness/registry`（两处独立 fetch）。`labels.ts` 的 tsconfig 注释已过期（两处 tsconfig 都开了 `allowImportingTsExtensions`）。
- credentials：`session.ts` 280 行只留字段/构造/`state`/断言，50 个方法由 6 个 mixin 文件经 `Object.assign(VaultSession.prototype, …)`（`session.ts:278`）装回；`session.ts` 84/280 行含 `any`，`this: any` 共 101 处（session.ts 50 处）。状态跨文件扩散：`_userKey` 出现在 7 个 session 文件，`_snapshot` 6 个。163 条测试里**没有直接测原型拼装**的用例（只有 3 处 `Object.prototype.hasOwnProperty` 的无关用法），行为由 provider/facade/legacy/migration 等用例间接钉住。
- 按收益排序的改进建议与归属见第 8 节；不应做的项见第 9 节；pstack 映射见第 10 节。最高优先级仍是已派出的 **F1a 代理隐私**（off 模式子进程继承 `http_proxy` 的路径在代码上成立），其次是 **F1b 注册表收敛** 与 **F2 credentials 状态归属**。

---

## 1. 新增页面 / 模块的现状步骤与失败点

所有命令都在样本副本执行。基线 `99e287f`，`pnpm install` 1.3s。

### 1.1 给 `modules/context-domains` 加一个页面

命令：

```bash
cd /home/xirizhi/work/tmp/2026-12-23/f0-sample/dsh-plugins
pnpm -s nx g tools:add-page context-domains settings
```

生成器输出（节选）：

```
[生成器] 模块 context-domains 加了页面：
  页面 key   harness-settings        （cockpit.page 插槽 key）
  组件       modules/context-domains/src/client/SettingsPanel.tsx（导出 SettingsPanel）
  标签       Settings（order 41）
  测试       modules/context-domains/test/settings.page.test.mjs
harness-manifest: 已重写 1 个文件
  - packages/dsh-harness/src/generated/modules.ts
dsh-api inventory: 71 uses / 37 names (service 31, inject 19, event 13, slot 8, page 0)
```

实际落盘/改动：

| 文件 | 谁改 | 说明 |
|---|---|---|
| `modules/context-domains/module.json` | 生成器 | 追加 `pages[]` 条目（key/label/order/component/export） |
| `modules/context-domains/src/client/SettingsPanel.tsx` | 生成器 | 页面骨架 |
| `modules/context-domains/test/settings.page.test.mjs` | 生成器 | 新页面测试（+2 条） |
| `packages/dsh-harness/src/generated/modules.ts` | 生成器 callback | 重新生成模块清单运行时表 |
| `packages/dsh-harness/cordis.patch.yml`、`package.json` | 无需改 | 本次没有新行/新 subpath，生成器只重写了 1 个文件 |
| `libs/dsh-api/api-inventory.json`、`dsh-api.md` | 无需改 | 页面 key 不在 inventory 的 5 种 kind 里，仍 71/37 |

之后必须手改/同步的地方（实测会红）：

1. `mod-context-domains:verify`（1.4s 起）→ **4 条测试失败**（tests 164→166，fail=4）：
   - `context-domains.module.test.mjs:38`「module.json：一行宿主 harness-context（dsh-harness/context）+ 两个驾驶舱页面（CT2）」：期望 `[key,label,order,export]` 只有 2 条，实际 3 条（多出 `['harness-settings','Settings',41,'SettingsPanel']`）。
   - `context-domains.client.test.mjs:346`「清单里的两个页面各有自己的按需块，块里导出清单写的组件名」：`manifest.pages.length` 2→3。
   - `context-domains.entry.test.mjs:125`「入口安装：样式注入 + 两处会话插槽（id / order 冻结）+ 两个页面登记（key / 标签 / order）」：`[...byKey.keys()].sort()` 期望 2 个 key，实际多 `harness-settings`。
   - `context-domains.entry.test.mjs:161`「卸载清理：样式摘掉、两处插槽与两个页面登记都撤掉（入口可重入）」：页面登记数 2→3。
2. `mod-memory:test` → **1 条失败**：`modules/memory/test/pages-contract.test.mjs:93`「页面顺序：20 / 22 / 25 / 30 与其它模块页的相对顺序（K13 基线）」：期望 12 个 key，实际 13 个（`harness-settings` 追加在末尾）。这是跨模块 pin，出现在 memory 的测试里而不是 context-domains。
3. K13 页面测试：`packages/dsh-harness/tests/pages/page-catalog.mjs` 没加条目、`baseline.json` 仍是 12 页。实测（`K13_PORT=13343`、`K13_ISO_ROOT=.../f0-sample/iso-k13`）「驾驶舱标签与 baseline 一致」变红：

```
期望（顺序）：["设计系统","架构建模","Horon 记忆","Horon 图谱","Horon 配置","凭证库","Horon 维护","审核","解剖","技能","技能预设","插件更新"]
实际（顺序）：[...,"技能","技能预设","插件更新","Settings"]
缺失页面：无
多出标签：Settings
```

   注意：`page-catalog` 与 `baseline` 两者都没改，所以 K13 的「page-catalog 与 baseline 一致」自身仍绿；暴露问题的是运行期标签对比。
4. `check-isolated.mjs` 的静态断言 `每个模块页面在 K13 页面目录里都有根选择器`（`tools/harness-manifest/check-isolated.mjs:348`）：新页面没有 catalog 选择器，必红。该检查需要起隔离 DSH，本轮未重复跑（代码事实）。
5. 若新页要中英双语标签：`libs/kernel/src/locale.ts` 的 `page.<key>.title`（现 12 个页面标题）要加 `page.harness-settings.title`；不加则 zh/en 都退回 manifest 的 `Settings`。
6. `agent:verify` 复跑：6/7 门禁、9 包 1318 条（+2）、fail=5；`mod-context-domains` 166（基线 164，+2）/fail=4，`mod-memory` 418/fail=1；耗时 39.1s。`dsh-harness:test`、`manifest:check`、`dsh-api:verify` 全部仍绿。
7. 若页面要纳入对外契约：`tools/contract-guard/identifiers.json` 目前冻结 10 个 `cockpit.page.*`（12 页中 `horon-review`/`horon-dissection` 未列入），新页默认不入契约；要冻结需手加。

K13 前置条件（实测踩到）：干净 checkout **没有** `modules/memory/horon-src/`（发布生成物），K13 的 `beforeAll` 会报：

```
[k13] Horon 本地运行时准备失败（0s）：Horon runtime source not found: .../packages/dsh-harness/lib/horon-src
Error: Horon 本地运行时没有准备好（白名单 0 条，页面需要真数据）
```

先执行 `node tools/harness-manifest/assemble-horon.mjs --repo <锁定 99ae275e 的 clone>`（本次用 `/home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo`，输出 `assemble-horon ok: 99ae275e37b1`）后 K13 才能跑到页面断言。K13 README / `tools/harness-manifest/README.md` 仍写「工作树没有 horon-src（四条白名单）」，与现状不符（`DEFAULT_ALLOWED_FAILURES = []`）。

### 1.2 新增一个模块的最小步骤

```bash
pnpm -s nx g tools:add-module probe
```

生成 9 个文件：`modules/probe/{module.json,project.json,tsconfig.json,README.md,AGENTS.md}`、`src/host/index.ts`、`src/client/ProbePage.tsx`、`test/probe.module.test.mjs`、`test/probe.host.test.mjs`。
落盘后生成器改写 3 份装配产物 + 接口清单：

```
harness-manifest: 已重写 3 个文件
  - packages/dsh-harness/cordis.patch.yml
  - packages/dsh-harness/package.json
  - packages/dsh-harness/src/generated/modules.ts
dsh-api inventory: 72 uses / 37 names (inject 19→20)
```

实测：`mod-probe:verify --skip-nx-cache` 436ms 通过；`agent:verify` **6/7，fail=1**——唯一失败仍是 `mod-memory` 的页面顺序 pin（新页面 `harness-probe` 被追加进 12 页列表）；`dsh-harness:test`/`mod-shell` 等通过，测试总数仍是 1316（新模块不在 `tools/baseline` 的包清单里）。另外 K13 多出一个 `Probe` 标签、`check-isolated` 缺 catalog 选择器（与加页面同链）。

### 1.3 现状步骤清单与可自动化部分

必须手改的链路（按依赖顺序）：

1. `modules/<id>/module.json` 的 `pages[]`、组件、`test/*.page.test.mjs`（生成器可做）。
2. `packages/dsh-harness/src/generated/modules.ts`（生成器 callback 已做）；有新增行时还会改 `cordis.patch.yml`、`package.json`（`add-module` 已做）。
3. 模块内 pin 测试中写死的页面数/页面元组（生成器不碰；本次 4 条）。
4. `modules/memory/test/pages-contract.test.mjs` 的跨模块页面顺序全量列表（本次 1 条）。
5. K13 `packages/dsh-harness/tests/pages/page-catalog.mjs` 的选择器/标签/order、`baseline.json`（必须真起隔离 DSH 录制；`K13_UPDATE_BASELINE=1`）。
6. `tools/harness-manifest/check-isolated.mjs` 通过 `PAGE_CATALOG` 的静态选择器断言（第 348 行）。
7. 可选：`libs/kernel/src/locale.ts` 的页面标题；`tools/contract-guard/identifiers.json` 的页面 key；K13 README 页面表/数字。
8. 若新增模块/测试数变化：`tools/baseline/verify-baseline.json` 归主会话重录（`node tools/baseline/record.mjs`），生成器不得代写。

**失败点（本次实测）**：`manifest:check` 84ms 绿、`dsh-harness:test` 绿、`dsh-api:verify` 绿，唯独上述 1–4 条 + K13 红；加模块时 `mod-probe:verify` 绿但 memory pin 红。**可自动化部分**：3 可由生成器生成“待更新文件清单”或由静态 check 点名；4 可改为只断言相对顺序（见 8.5 设计 B）；5 的 `page-catalog` 是手写选择器，不应自动猜；6 可在不启动 DSH 的静态检查里提前报；7 的 locale 与契约可选；8 永远人工重录。

---

## 2. 单模块最小验证与全仓验证耗时

命令与结果（f0 工作树，Node 26.15.1 / pnpm 12.16.1）：

```bash
pnpm -s nx run <project>:verify --skip-nx-cache
```

| 目标 | 冷（`--skip-nx-cache`） | 说明 |
|---|---:|---|
| `mod-shell:verify` | **1.8s**（3 tasks） | 第 3 次缓存命中后 0.31s |
| `mod-context-domains:verify` | **1.9s**（2 tasks） | 缓存后 0.35s |
| `mod-archify:verify` | **1.7s** | |
| `mod-memory:verify` | **2.8s**（4 tasks） | |
| `mod-distribution:verify` | **1.0s** | |
| `mod-credentials:verify` | **24.6s**（4 tasks） | 凭证/crypto/vault 用例重；缓存后第 3 次 0.30s |
| `dsh-harness:verify` | **16.5s**（3 tasks） | 含 `manifest:check`/build/typecheck/test 及依赖的 workspace gates；缓存命中后仍 17.1s（verify 本身 noop，子任务输入/缓存命中有限） |
| `kernel:verify` | **19.8s**（2 tasks） | 一条命令 = tsc + 全局 tracer 扫描 + 114 条测试；缓存后 3.5s |
| `mod-probe:verify`（新模块） | 0.44s | 仅 2 个测试文件 |
| `dsh-api:verify` | **15.4s** | inventory --check + tsc |
| `contract-guard:verify` | 0.65s | |
| `ui:verify` | 0.55s | |

`agent:verify`：

```bash
time pnpm agent:verify
# agent:verify → OK
# 7/7 道门禁通过；9 个包 1316 个测试（fail=0, skipped=0）
# agent:selftest 0.2s · boundaries 16.2s · dsh-compat 0.4s · selftest 3.1s
# mobile-runtime 0.3s · contract-guard 0.8s · nx-verify 29.3s
# 冷：50.744s；同一副本再跑（暖）：7.638s（nx-verify 5.0s）
```

全仓：

```bash
time pnpm run verify
# 85.558s
# NX Running targets verify, lint:design for 18 projects and 29 tasks
# Cache: 30/53 hit (57%)
# Failed tasks: dsh-mobile-plugin:verify（1m24s，2 条 mirror 计时测试）
# 44 successful tasks
```

`dsh-mobile-plugin` 的两条失败：`mirror-push-recovery.test.cjs`「失败的会话只按退避到期重试（冷轮转不许绕过）」、`mirror-tick-budget.test.cjs`「冷轮转转完一圈后，内容没变的会话不再整份重读」；只重跑两个文件时仍 1 红（另 1 条转绿），与 `LEDGER` 记录的 mobile 计时 flake 一致，不是本次重构引入。**全仓 verify 无法在本样本上给出 45/45 全绿**，但合包相关 44 个任务全绿。

**改一个模块时要跑什么 / 重复在哪**：

- 单模块 `verify` = `typecheck` + `test`；`test` 依赖 `dsh-harness:build`，`build` 依赖 `manifest:check`。所以只改 `mod-shell` 也会重建整个 harness 浏览器包（`modules/*/src/**` 是 build 输入），并让所有读 `packages/dsh-harness/dist/**` 的模块测试重新失效。
- `mod-shell:test` 的 inputs 含 `modules/*/module.json`、`packages/dsh-harness/{package.json,cordis.patch.yml,src/generated/modules.ts}`、`dist/client.js`、`dist/client.DesignSystemPage.js`、`tests/pages/baseline.json`、`tools/contract-guard/identifiers.json`、`libs/ui/src/**`；因此改任一模块清单都可能重跑 mod-shell（本次加页面后 mod-shell 仍绿，但被重跑）。
- `agent:verify` 先直接跑 `workspace-tools:{boundaries,dsh-compat,selftest,mobile-runtime}`，随后 `nx run-many -t verify -p <9 包>` 里的 `dsh-harness:verify` 又依赖同一批 workspace gates（Nx 缓存通常吸收第二次）；它**不跑** `lint:design`、`design baseline --check`、`tokens audit`，这三项只在 `pnpm run verify` 里。
- 全仓 verify 另包含 mobile/tools/dsh-api/contract-guard/ui/kernel/七个模块等 18 个项目；`dsh-harness:verify` 内部的 `workspace-tools:*` 在本次是全仓任务图的一部分（未重复）；`kernel:verify` 的 inputs 扫全仓 `libs/modules/packages/apps/tools` 的 TS，**任何 TS 改动都会让它重跑 19.8s**（其中真正需要全仓输入的是 `check-no-global-tracer.mjs`，测试和 tsc 只需要本包）。
- K13、`check-isolated`、`check-runtime`、迁移/发布演练都不在 `pnpm run verify` 或 `agent:verify` 里，是独立门禁；加页后必须另外跑 K13。

---

## 3. 公共接口变更定位：`agent:impact` / `agent:context`

在 f0 工作树（无 GitNexus 索引；`gitnexus status` 显示「仓库尚未索引」）。每次耗时约 0.7s（含 `pnpm` 启动）：

| 符号/输入 | 结果 | 耗时 |
|---|---|---:|
| `readActiveModules` | 定义在 2 个文件（`entry/pages.ts`、`shell/cockpit/registry.ts`）；影响 7 文件 / 2 Nx 项目 / 2 测试；条目 depth=1 含 `entry/apply.ts`、`shell/install.ts` 与两个测试 | 0.736s |
| `isRowActive` | 定义 1 文件（`libs/kernel/src/loader-state.ts`）；37 文件 / 8 项目 / 10 测试 / 7 条跨项目边界 | 0.751s |
| `resolveDshHome` | 67 文件 / 8 项目 / 30 测试 | 0.707s |
| `resolveDshInstall` | 10 文件 / 1 项目 / 5 测试 | 0.720s |
| `getActiveModules` | 65 文件 / 8 项目 / 29 测试 | 0.706s |
| `resolveDshShell` | **0 文件**（仓库没有该符号；`rg 没找到定义`） | 0.72s |
| `design-system` / `context-domains`（页面 key） | **0 文件**，`target unavailable` | ~0.7s |
| `ensureReady` / `_syncOnce`（session mixin 方法） | **0 文件**（对象字面量方法不匹配声明正则） | 0.72s |

`agent:impact` 的符号定位是 `rg` 正则匹配 `function|class|const|let|var|type|interface|enum` 声明（`tools/agent/lib/impact.mjs:33` 附近），再走 import 图反向扩散。结论：

- **能召回**：`readActiveModules` 的两份定义都会被列出；entry/shell 的 importers 和测试都在（因为它是 `export function`）。这对 F1b 迁移调用方有用。
- **不能召回/误判**：对象字面量里的方法（F2 的 50 个 mixin 方法）、页面 key、路由字符串、动态/字符串调用；`readActiveModules` 的“两份定义”只是两个 target 文件合并后一起算，工具不会标记“这是重复实现”。`agent:context` 对 `entry/pages.ts` 只把 7 个跨项目同名提及放进 `note`，对 `registry.ts` 把 6 个 kernel 提及放进 `note`，同样不指出重复关系。
- **过宽**：`isRowActive` 37 文件/8 项目、`resolveDshHome` 67 文件/8 项目，主要因为 `libs/kernel/src/index.ts` 这个 barrel 被所有模块 import；回答“改它影响谁”会淹没真正调用符号的文件，需要在条目里再看 via。
- **间接测试覆盖看不到**：`agent:context modules/credentials/src/host/lib/session.ts` 只列出 `session.test.mjs`（via basename）与 `provider.ts` 一个 importer，没算 `provider.test`/`legacy.test`/`migration.test` 等通过 provider 间接覆盖它的测试。
- **GitNexus**：f0 工作树没有 `.gitnexus` 索引，`agent:impact` 写 `GitNexus null（退回 import 图）`；只有主工作区仓库曾建索引才有符号/流程。跨 worktree 的改动不会进入当前树的图。
- `agent:context` 单次 0.28–0.36s，输出稳定；`agent:context page-catalog.mjs` 能列出 4 个 importer、14 条对外标识与 7 个相关测试（`via import`/`same-dir`），适合动手前看关联面；同样不覆盖“加页要同步哪些基线”。

---

## 4. 行号漂移 vs 语义漂移：`inventory.mjs --check`

基线：`node libs/dsh-api/scripts/inventory.mjs --check` → `71 uses / 37 names (service 31 · inject 19 · event 13 · slot 8 · page 0)`，退出 0，**0.592s**。

### 4.1 仅行号漂移

在 `packages/dsh-harness/src/kernel.ts` 第 130 行前插入注释：

```bash
sed -i "129a\\    // f0-audit: 只为制造行号漂移的一行注释" packages/dsh-harness/src/kernel.ts
node libs/dsh-api/scripts/inventory.mjs --check
```

报错原文（两条）：

```
inventory:check: libs/dsh-api/api-inventory.json: 与源码生成结果不一致，第 158 行
    - 期望:       "line": 131
    + 实际:       "line": 130
inventory:check: libs/dsh-api/dsh-api.md: 与源码生成结果不一致，第 53 行
    - 期望: | `loader` | `packages/dsh-harness/src/kernel.ts:131` |
    + 实际: | `loader` | `packages/dsh-harness/src/kernel.ts:130` |
inventory:check FAILED
```

`--write`：**0.586s**，`git diff --numstat`：

```
1    1    libs/dsh-api/api-inventory.json
1    1    libs/dsh-api/dsh-api.md
```

即 1 行注释造成 2 个清单文件各 1 行的红与改写。

### 4.2 真实接口变化

还原后，在 `kernel.ts` 末尾追加一个 `ctx.get('f0-probe')` 使用（不改变任何已有行）：

```bash
node libs/dsh-api/scripts/inventory.mjs --check   # exit=1
# api-inventory.json 第 32 行：total 期望 72 实际 71
# dsh-api.md 第 12 行：使用处总数 72 vs 71
node libs/dsh-api/scripts/inventory.mjs --write
# 72 uses / 38 names (service 32, inject 19, event 13, slot 8, page 0)
# json 10+/4-，md 4+/3-
```

两者在 `--check` 里**只表现为“文件字节不一致 + 第一处差异行”**，没有“语义变化/仅行号”的分类。

### 4.3 同类行号成本（旁证）

- `contract-guard`：给 `modules/context-domains/module.json` 顶部插一个空行 → 不改任何 value，但 `check.mjs` 报 2 条 MISSING（`cockpit.page.context-domains` @ `:16`、`cockpit.page.context-domains-presets` @ `:23`，实际行变成 `{`）。41 条 immutable 里 0 条允许漂移；11 条 mutable 里已有 8 条“来源已移动”（其中 3 条在 `modules/` 内：`settings.design-system.theme-item`、`skill-provider.horon`、`skill-provider.design-system`）。
- `page-catalog.mjs` 的 12 条 `source: 'modules/<id>/module.json:<line>'` 没有任何校验；实测 **6/12 已过期**（memory 六页声明 16/23/30/37/44/51，实际 key 在 18/25/32/39/46/53；其余 6 条正确）。`K13` 的目录一致性测试只比 key/label/plugin/selector，不比 source 行号。
- `inventory.mjs` 的 `dsh-api.md` 的人读定位与 JSON 行号同源，所以行号漂移同时污染两份产物。

### 4.4 建议区分方案（F3）

- **方案 A（推荐，保留行号）**：`--check` 先把实际生成结果与磁盘清单按“语义投影”比较：忽略 `line` 字段（以及由 line 渲染出的 `dsh-api.md` 位置）后，`kind/name/file/via` 完全一致 → 只报“line-drift”并以 exit 0 放行（或额外提供 `--strict-lines` 供发布/锁行号用）；语义投影不同 → exit 1 并指出新增/删除/改名的条目。`--write` 继续同时刷新行号。`dsh-api:verify` 默认用非严格，`release:check` 可选严格。
- **方案 B（删掉行号）**：`api-inventory.json` 只存 `file`，`dsh-api.md` 不再渲染 `:line`，行号只由 `--json --locations` 动态输出或写入 gitignored 文件。彻底消除漂移，但丢失静态跳转便利；若采用，`dsh-api.md` 是生成物需重新生成并改文档。
- 行为契约：语义变化（新增/删除/改名/换文件）必须仍红；`--write` 对同一输入稳定；`--json` 的现有字段可保留（可加 `semanticOnly` 元信息，不破坏消费者）。

---

## 5. 重复与边界：entry 与 shell

文件：`packages/dsh-harness/src/client/entry/pages.ts`（78 行）、`modules/shell/src/client/cockpit/registry.ts`（266 行）、`modules/shell/src/client/cockpit/pages.ts`（284 行）、`packages/dsh-harness/src/client/entry/apply.ts`（206 行）、`entry/labels.ts`（50 行）、`libs/kernel/src/loader-state.ts`（133 行）。

### 5.1 逐函数对照

| 函数 | entry | shell | 差异 |
|---|---|---|---|
| `readActiveModules(payload)` | `pages.ts:13-17` | `registry.ts:41-45` | **逐字节相同**（5 行）：取 `activeModules` 数组，过滤非空字符串 |
| `readRootActive(payload)` | `pages.ts:23-32`（10 行） | `registry.ts:51-57`（7 行） | 语义相同：无 `rows`/无根行按活跃；有根行看 `active === true`；仅 type guard 写法不同（entry 多处理 `undefined` 的断言） |
| `readModules(payload)` | 无 | `registry.ts:60-63` | shell 独有 |
| `selectPages(modules, active)` | `pages.ts:44-73`（30 行） | `pagesFromModules(modules, active)` `pages.ts:94-120`（27 行） | **已分叉**：entry 去重键 `slot:key`、不排序、不校验 `module.pages` 是否数组、`order/label/export` 原样透传；shell 去重键 `key`（全局）、按 `order`+`key` 排序、`order` 非有限数按 0、`slot` 缺省回填、`label` 经 `pageLabel` try/catch 取值、用 `Array.isArray(modules.pages)` 容错 |
| `fetchRegistry` / entry 的 fetch | `apply.ts:173-198` 直接 `fetch(REGISTRY_PATH, …)` | `registry.ts:73-84` + `install.ts:92` | **两次独立 fetch**：入口 effect 一次、shell `installCockpit` effect 一次；都 `cache: no-store`，都各自 catch；entry 失败只 warn 不登记页面，shell 失败把页面状态置 `error`，两次结果没有共享/协调 |
| 页面优先级/合并 | `apply.ts:47` `PAGE_REPLACES_SLOT_PRIORITY = -1`；`registerPages` 同 key 时以更低 priority 覆盖并 warn | `pages.ts:206-237` `mergePageSources` 注册表页胜出、槽页同 key 忽略、停用残留 `inactive-module` 屏蔽 | 两个实现都在执行“注册表优先”；entry 依赖 keyed 槽 priority 语义，shell 依赖 `declaredPageKeys`/`registryPages` 集合；`pagesFromSlotEntries` 没有测试直接钉住它对 `<0` priority 的依赖（`entry.test.mjs:574-594` 钉了 entry 侧 `<0`） |
| 页面标题/翻译 | `labels.ts:24-49` `createPageLabeler`：bind `dsh-harness:pages`，没译到退回 manifest label | `registry.ts:130-172` `createPageTitleLookup`：注册内核 `page.*.title` 到同命名空间，bind 失败退回内核 `createTranslator`；shell 还订阅 locale 变化 | 两套 fallback 不一致；命名空间常量在两处各写一份（`labels.ts:16`、`constants.ts`） |
| 活跃判定 | 客户端仅消费 `payload.activeModules`/`rows[].active` | 同左；`libs/kernel/src/loader-state.ts` 是宿主侧唯一判定（`isRowActive` 等），但 **`libs/kernel/src/browser.ts` 未导出 loader-state** | 客户端没有重复实现 `fiber.state` 判定；宿主侧由 kernel 统一。但 `modules/credentials/src/host/harness-self-check.ts:52-56,124-135` 仍自写 `fiberStateLabel`/`probeRow`（`disabled === true`、`fiber.state === 2`），与 loader-state 的 getter/options.disabled/字符串 ACTIVE 口径不一致；F1b 说 shell 已在用 `@dsh-harness/kernel/browser`，但该入口目前只导出 registry/locale/self-check |

### 5.2 事实与判断

- **两次 fetch 成立**：`packages/dsh-harness/src/client/entry/apply.ts:173` 与 `modules/shell/src/client/cockpit/install.ts:92` 各调一次 `GET /api/harness/registry`。由于两者独立失败/解析，一次瞬时失败会出现“驾驶舱有标签但入口没登记页面”（或反向）的不一致；共享一次结果能同时删调用与消歧。
- **注册表解析重复**：entry 与 shell 都从同一 payload 算 `activeModules` + `rootActive` + 页面集合；`readActiveModules` 逐字相同，`readRootActive` 近同，`selectPages`/`pagesFromModules` 已语义分叉（`slot:key` vs `key` 去重是最明显的潜在行为差）。`readModules` 仅 shell 有。
- **`labels.ts` 注释过期**：第 10–11 行称「`packages/dsh-harness` 的 tsconfig 不允许 `.ts` 后缀 import，直接引会把内核源码拉进 tsc 报 TS5097」；实际 `packages/dsh-harness/tsconfig.json:6` 与 `modules/shell/tsconfig.json:6` 都是 `"allowImportingTsExtensions": true`（所有 modules/libs 也如此）。这条注释会误导后续以为不能从 kernel/browser 引共享件。
- **apply.ts 与 shell/pages.ts 职责相邻**：entry 决定“登记哪些页面 + 同 key 用 priority 遮蔽槽页”，shell 决定“标签栏展示哪些页面 + 槽页残留屏蔽”。两处都重新实现了“注册表优先”，且 `apply.ts` 的 `PAGE_REPLACES_SLOT_PRIORITY` 数值与 shell 合并逻辑之间只靠约定/注释耦合；若 priority 改成 0，`entry.test.mjs:576` 会红，但 shell 侧没有跨包断言证明两者仍一致。
- **客户端不存在 fibre 状态判定重复**：`modules/shell/src/client` 只读 `activeModules`/`rows[].active`，没有 `fiber.state === 2` 或 `disabled` 重写；唯一残留宿主重复在 credentials 自检（上文）。`context-domains/src/host/compaction.ts:32` 的 `FIBER_ACTIVE = 2` 是检查 `impl.ctx.fiber.state` 的局部判据，语义不同，E3 已记录为共享件事实。
- **`browser.ts` 可承载共享项**：`libs/kernel/src/loader-state.ts` 不引 Node 内置（文件注释），可进 `browser` 或由 F1b 新增 `registry-payload.ts` 再导出；当前 `browser.ts` 只有 registry/locale/self-check 三行 re-export。

---

## 6. credentials 的 `session.ts` 现状与测试钉住

### 6.1 结构与数字

- `modules/credentials/src/host/lib/session.ts`：280 行；类体只保留 32 个 `declare …: any` 字段、构造函数、`state` getter、`_warn`/`_assert*`，以及约 220–278 行的 `VaultSession` 接口与原型装配；**`session.ts:278`**：
  ```ts
  Object.assign(VaultSession.prototype, lifecycleMethods, authMethods, syncMethods, writeMethods, stateMethods, legacyMethods)
  ```
- 6 个 mixin 文件（方法体原样搬运，`this: any` 接收者）：
  - `session-lifecycle.ts` 189 行，12 个方法（start/ensureReady/.../dispose）
  - `session-auth.ts` 111 行，3 个（_login/_refreshOrRelogin/_withAuth 等）
  - `session-sync.ts` 209 行，约 11 个
  - `session-write.ts` 349 行，约 10 个
  - `session-state.ts` 175 行，8 个
  - `session-legacy.ts` 283 行，6 个
  - `VaultSession` 接口列了 **50 个方法**（`session.ts:226-275`），每个都是 `(this: any, ...args: any[]) => any`。
- `any` 分布（`grep -cE '\bany\b'` 按行计数，与 E2 的 432 口径一致）：
  - `modules/credentials/src` 合计 **432 行**含 `any`；`host/` 顶层（不含 lib）**16 行**。
  - `session.ts`：**84/280 行**含 `any`（按出现次数为 134 个 `any` token）；`this: any` 共 **101 处**（scope 全 credentials），其中 session.ts 50 处；`declare …: any` 32 个。
  - 其他大项：`http.ts` 53、`session-write.ts` 42、`provider-internals.ts` 39、`vault-client.ts` 31、`item-codec.ts` 31、`records.ts` 25、`session-sync.ts` 24、`policy.ts` 24、`session-lifecycle.ts` 21、`session-state.ts` 19、`provider-seam.ts` 17。
- 状态归属是扩散的（实例字段被哪些 `session*.ts` 引用）：
  - `_userKey`：7 个文件（all session-* + session）
  - `_snapshot`：6 个（legacy/lifecycle/state/sync/write/session）
  - `_state`：4 个（legacy/lifecycle/sync/session）
  - `_accessToken`：4 个（auth/lifecycle/state/session）
  - `_lastError`：3 个；`_disposed`：3 个；`_syncInflight`：3 个；`_folderIds`：3 个；`_inflight` 2 个；`_pollTimer` 2 个。
  - token/刷新、快照/同步/写入/迁移互相读写同一批字段，构造函数只做初始化，方法体通过 `this` 自由访问；没有“唯一 owner”。

### 6.2 现有测试钉住了什么

`mod-credentials` 共 **163** 条。与原型/切换/冷启动/迁移相关的主要文件与用例名（全部来自 `modules/credentials/test`）：

- `session.test.mjs`（6 条，全部相关）：
  - `ensureReady is single-flight and a caller timeout does not cancel the shared init`（冷启动/单飞）
  - `transient init failure degrades, backs off, then retries on demand`（冷启动失败恢复）
  - `a 401 refreshes the token and retries the request; bad refresh falls back to password login`（token 刷新）
  - `an expired access token refreshes before the next request`
  - `sync is single-flight and only external value changes emit events`
  - `dispose clears key material, snapshot, tokens, and the poll timer`
- `credentials.facade.test.mjs`（12 条，切换/冷启动/串行化）：
  - `9 个接口方法都转发给当前后端，事件由门面扇出`
  - `未知后端：冷启动不抛、服务仍在，调用拿到 CREDENTIALS_NO_BACKEND 明确错误`
  - `切换后端：换指针后拆旧后端，代数递增；失败时保留旧后端且继续可用`
  - `凭据字段变化也触发重建（serverUrl 等与 backend 一起走 volatile 更新）`
  - `写请求串行化：后一个写等前一个写完，读不排队`
  - `切换后端排在在途写之后：旧后端在写完成后才被 dispose`
  - `dispose 排空在途写并拆掉当前后端；之后调用给明确错误`
  - `行入口 apply：provide credentials、注册 volatile 监听、冷启动失败降级、卸载反注册`
- `migration.test.mjs`（6 条，全部相关）：
  - `migrates 6 old refs to Agent Credentials, preserves 3 private records, and is idempotent`
  - `migration target wins: an existing new credential is not overwritten and old Login is removed`
  - `readOnly skips migration; turning readOnly off runs it later`
  - `a failed migration keeps the old Login, writes no marker, and retries on refresh`
  - `duplicate keys in Agent Credentials fail sync with a duplicate error`
  - `old Login refs remain readable before migration and after a failed attempt`
- `legacy.test.mjs`（9 条，迁移/冷启动读取）：
  - `auto-import fills the snapshot before ready, so startup reads see browser-session immediately`
  - `a failed auto-import leaves no marker, keeps legacy readable, and retries on next ready`
  - `after migration the legacy file is never read again, even on empty vault or offline restart`
  - `readOnly skips auto-import; legacy stays readable until readOnly is turned off`
  - `auto-import only fills missing identities and never overwrites vault values`
  - `a legacy file that appears after ready is not read while the vault is reachable`
  - `KDF and authentication failures propagate instead of falling back to legacy`
  - `unmigrated degraded fallback is read-only and refuses writes`
  - （另 1 条 parser 校验）
- `provider.test.mjs`（8 条）里与状态/切换相邻：`unconfigured provider resolves env only and rejects writes`、`readOnly rejects every write before any network access and can be toggled`、`readOnly wins before network even when Vaultwarden is unreachable`、`writes reconcile an external item added after the last sync (no duplicate, real delete)`、`status and state route expose only safe state and drive refresh/readOnly`、`state route registers inside the connection owner fence`。
- `conflict.test.mjs`（8 条）/`concurrency.test.mjs`（4 条）/`mapping.test.mjs`（2 条）钉住：并发写串行化、PID/锁回收、stale revision 冲突重试有界、迟到 sync 不回滚写/不复活删除、重复 dsh-id 失败。
- `vault-client.test.mjs`（10 条）钉住 token grant/refresh、2FA、429 重试、超时/重定向、删除语义等，F2 迁移调用方时不应改这些期望。

直接测原型的用例：**没有**。`grep -rn "prototype\|Object.assign\|mixin" modules/credentials/test` 只命中 3 处无关的 `Object.prototype.hasOwnProperty`。因此 F2 的“显式类/组合”只要保持这些行为，现有 163 条可作为主要 pin；但建议先补一条 characterization（例如入口 `createProvider` 仍能构造/调用全部 50 个公开方法、事件与状态形状不变，不直接断言 `Object.assign`），再搬结构。

---

## 7. 工作流杠杆的边界（tools/agent、tools/harness-manifest、inventory）

#### 现有边界

- `tools/agent/*`：不在 pnpm workspace，只依赖 Node 内置（可选 rg/gitnexus/nx/pnpm 子命令）；三条命令只读，`agent:verify` 是唯一会跑外部命令的入口。K7 明确把它作为只读助手，`tools/baseline` 与 `tools/agent` 归主会话维护（M2 规则）。
- `tools/harness-manifest/*`：模块清单的唯一真源读取/校验/生成（三份装配产物）、构建、资产拷贝、隔离 DSH 验证；`build` 依赖 `manifest:check`；`manifest:check` 不覆盖 K13 页面目录/基线。
- `tools/generators/*`：唯一进 workspace 的 tools 包（Nx 本地生成器需要）；`add-page`/`add-module` 落盘后回调 `generate.mjs` + `inventory.mjs --write`；不写 baseline、不写 K13 基线。
- `libs/dsh-api/scripts/inventory.mjs`：只扫 `service/inject/event/slot/page` 五类字面量使用（TS AST），不扫路由字符串、不扫 `module.json` 的页面 key；`--check` 是字节级比较。
- K13 `page-catalog.mjs` / `baseline.json`：手写目录 + 实测基线；`check-isolated` 反过来依赖 `PAGE_CATALOG` 的选择器。

#### 该改（F3，均为小杠杆）

1. `tools/harness-manifest` 或独立 `pages:check`：静态比对 `modules/*/module.json` 的 pages 与 `page-catalog.mjs`/`baseline.json` 的 key/order/label（并提示模块测试/该项缺失），在 `dsh-harness:verify` 前或 `agent:verify` 里跑；这样加页时不必等 1–2 分钟的 K13 才发现 `Settings` 多出来。生成器 `add-page`/`add-module` 落盘后也应输出同一份待办清单（当前打印的“10 个包/八旧包 902/等 M2”已过期）。
2. K13/check-isolated 前置检查：`horon-src` 缺失时在启动 DSH 前给出明确命令（`node tools/harness-manifest/assemble-horon.mjs --repo <pinned>`），并把 `tools/harness-manifest/README.md`、`packages/dsh-harness/tests/pages/README.md` 里的“工作树没有 horon-src / 四条白名单”更新为现状（0 条白名单 + 需要 assemble）。
3. `inventory.mjs`：按 4.4 区分行号/语义漂移；可加 `--check --strict-lines` 给发布链路。
4. `tools/agent`：`impact` 增加“同名定义列表”（直接标出 entry/shell 两份 `readActiveModules`）与页面 key/清单入口（读 `module.json` 映射），或明确把它限定为 import 图；`context` 输出相关测试时补“间接 import 测试”（例如按 import 传递闭包），避免 session.ts 只看到 1 个测试。**不要**让它变成门禁。
5. `kernel:verify`：把“全仓 `check-no-global-tracer.mjs` 扫描”与“kernel 自身 tsc+测试”拆开（或把全仓扫描移到 workspace-tools 的独立 target），否则改任何模块都会让 kernel verify 重跑 19.8s；目标只是让 `kernel:verify` 的 inputs 回到本包，全球扫描仍可单独跑。
6. `agent:verify`：明确它不包括 `lint:design` / `design baseline --check` / `tokens audit`；要么加一个 `--full`（或直接调用 root verify），要么在 README/输出里写明“提交前以 `pnpm run verify` 为准”。同时去掉与 `dsh-harness:verify` 重复的 4 个 workspace gates（或说明依赖 Nx 缓存）。

#### 不该改

- `tools/baseline/**`（棘轮）与 K13 `baseline.json` 不是生成物，不得由生成器/工具自动改写；只能由主会话在实测后重录。
- 不要把 `tools/agent` 改成有第三方依赖或进 workspace；不要把它接进 CI 作为硬门禁（`impact` 在无 GitNexus 的 worktree 只能退回 import 图）。
- `tools/harness-manifest` 不要接管契约守卫（`tools/contract-guard`）或 K13 选择器录制；它只做清单/构建/隔离验证。`inventory` 不要扩成路由/页面契约扫描——那归 K10 contract-guard。
- 不要为了“少改文件”让生成器自动改模块 pin 测试的期望；测试是行为 pin，应由人确认或按 8.5 设计 B 明确改语义。
- 不要把 `page-catalog` 的选择器改成自动猜到 manifest 里没有的 DOM 选择器；它必须来自真实页面。

---

## 8. 按收益排序的改进清单

排序原则：用户可见风险 > 结构缺陷 > 日常迭代摩擦 > 文档。每项都给两个可选设计；工作量按本机实测（不含审查/合并）。

### 8.1 F1a · off 模式代理隐私（已派，最高风险）

- **证据**：`modules/memory/src/host/local-exec.ts:30` 的子进程环境是 `{ ...process.env, ...UTF8_ENV, ...localEnv(s, models), ...env }`，**继承全部 `http_proxy`/`HTTP_PROXY` 等**；`modules/memory/src/host/embedding.ts:34` `OFF_BASE_URL = 'http://127.0.0.1:1'`，:149 只写 `HORON_EMBEDDING_BASE_URL` 与空 key，未处理代理；上游 `_post_json` 的 urllib 会把请求发给代理。F1a 任务书记载用户实测：无代理 0 条、代理且无 no_proxy → 1 条（带完整 when_to_read）。本审计只做代码路径核对，未重复跑用户代理实验。
- **设计 A（推荐，F1a 任务书）**：off 的 base URL 改为非网络 scheme（如 `off://embedding.invalid`），让上游 `urlopen` 在 `unknown url type` 处立刻抛错、不建 socket 不经代理；同时在 `localEnv`/`embeddingEnvOf` 对 off 强化 `no_proxy`/`NO_PROXY` 只排除回环（remote 本地回环端点同样受益）。不改用户外部代理用法与上游源码。
- **设计 B（备选，较弱）**：保留 `http://127.0.0.1:1`，在子进程环境里把 off 模式的代理变量清掉并强制 `no_proxy=127.0.0.1,localhost,::1`；仍会产生一次本机连接尝试，且依赖代理变量清理完整，风险更高。
- **行为契约**：off 模式下任何代理端点收到 0 条、日志无 `127.0.0.1:1` 连接尝试、用户环境/配置不被改写；remote 仍可显式走配置端点并落库；off 的 `unknown url type` 被归入 suppressed 而不是 degraded；`/status` 的 embedding 形状不变。
- **风险**：上游错误文本/退出码变化、`takeEmbeddingFailures` 分类要同步；remote 本地回环端点可能被代理劫持的历史行为要一并按 no_proxy 处理。
- **工作量**：0.5d（含真实代理监听测试）。**归属：F1a**。

### 8.2 F1b · 注册表解析/活跃判断/页面合并收敛

- **证据**：见第 5 节。`readActiveModules` 逐字重复；`readRootActive` 近同；`selectPages` 与 `pagesFromModules` 去重键/排序/容错已分叉；entry 与 shell 各 fetch 一次（`entry/apply.ts:173`、`cockpit/install.ts:92`）；`labels.ts` 注释过期；`createPageLabeler` 与 `createPageTitleLookup` 两套 locale fallback；`apply.ts` 与 `pages.ts` 都实现注册表优先；`browser.ts` 未导出 `loader-state`；entry 的 `PAGE_REPLACES_SLOT_PRIORITY < 0` 只在 entry 测试有断言。
- **设计 A（推荐，最小）**：在 `libs/kernel/src` 新增 `registry-payload.ts`（或直接 `browser.ts` 导出）提供 `readActiveModules`/`readRootActive`/`readModules`/`activePagesOf`，以及 `mergePageSources`/`declaredPageKeys` 这类纯策略；entry 与 shell 都 import，entry 只保留“把 activePages 登记成 keyed 槽/按需块”，shell 只保留“标签栏 store/渲染”。调用方迁移完即删两份旧实现，不留兼容壳。
- **设计 B（在 A 上再进一步）**：`libs/kernel/src/browser.ts` 提供单飞 `loadRegistry()`（模块级 promise，`no-store`，每次页面加载/重载重新取；可注入 fetch 供测试），entry 与 shell 共用一次 fetch，fetch 2→1；需要证明“关行再开/根行恢复/重载”不会读到陈旧行状态（V1 结论：页面缓存不会自己更新，必须重新取）。
- **行为契约**：12 页 key/顺序/标签不变（K13 17 passed、check-isolated 81/90）；同 key 注册表页胜出、槽页被忽略并 warn；停用模块残留屏蔽；根行 inactive 不显示；单页登记失败不中断；入口可重入且只 require react；`dsh-harness` 构建产物/导出契约（contract-guard 41）不变；e2e 隔离实测通过。**不要**引入 `globalThis.__dsh*` 新共享键。
- **风险**：`libs/kernel` 是共享件，导出变更会影响打包；entry 是 `packages/dsh-harness` 产物的一部分，tsdown 虚拟模块/块命名/依赖表要保持；把两次 fetch 合并要处理缓存失效；`selectPages` 与 `pagesFromModules` 的语义差（slot:key vs key）必须在合并前用测试钉住，不能顺手改变页面行为。
- **工作量**：1–2d（含跨包测试与隔离 DSH）。**归属：F1b**。

### 8.3 F2 · credentials 状态归属与原型拼装

- **证据**：见第 6 节。50 个方法跨 6 个 mixin 文件，`Object.assign` 在 `session.ts:278`；`session.ts` 84/280 行含 `any`、50 个 `this: any`；`_userKey` 7 文件、`_snapshot` 6 文件；无直接原型测试；163 条行为测试可作 pin；`agent:impact ensureReady`/`_syncOnce` 均 0 文件（F2 不能依赖它找调用方）。
- **设计 A（显式类）**：保留 `VaultSession` 类名，把 6 组 mixin 方法收进类体（或使用 `declare module` 的 partial 类只在编译期合并，运行时不 `Object.assign`）；字段改为真实类型（`SessionStatus`、`TokenPair | null`、`Map<string, Entry>` 等），`this` 不再 `any`；外部输入（vault 响应、状态 JSON、legacy 文件）在边界 parse 成领域类型。删除 `VaultSession` 的手写接口与原型装配。
- **设计 B（组合）**：拆成有明确 owner 的协作者：`TokenStore`（access/refresh/expiry/inflight）、`SnapshotSync`（snapshot/epoch/revision、`_syncOrigin*`）、`VaultWriter`（写串行化、conflict retry、folder）、`LegacyMigration`（auto-import/old refs）；`VaultSession` 只持有这些协作者并编排生命周期；provider/facade 的调用点保持不变。状态不再跨 6 个文件自由读写。
- **行为契约**：`ensureReady` 单飞与超时、失败退避/按需重试、401 刷新与回退、sync 单飞与 revision/epoch 守卫、并发写串行化/冲突重试有界、legacy 自动导入与迁移幂等、readOnly 不写、dispose 清密钥/计时器/快照、事件顺序与 `status` 形状、切换后端时旧后端排空（facade 层）；`mod-credentials:verify` 163 条不降、K13/check-isolated 凭证页仍可用；外部 HTTP 路由/服务名/配置/数据文件格式不变。
- **风险**：method 装配顺序与 `this` 绑定、事件发射顺序、`ensureReady` 的共享 promise、锁/队列在切换时的行为最容易回归；必须先在 F2 里补 characterization（包括间接测试名单，见 6.2），再按小提交搬；不得碰真实凭证/`~/.dsh`。
- **工作量**：2–3d。**归属：F2**（任务书已列 characterization 优先）。

### 8.4 F3 · 页面/模块接线与 K13 前置（最早见效的流程杠杆）

- **证据**：见第 1 节。加页：`mod-context-domains` 4 条、`mod-memory` 1 条、K13 多 `Settings`；加模块：`mod-memory` 1 条；`manifest:check`/`dsh-harness:test`/`dsh-api:verify` 都绿；K13 在干净 clone 先因缺 `horon-src` 失败；`page-catalog` 6/12 行号过期。
- **设计 A（推荐，先做）**：新增静态 `pages:check`（纯 Node，可放 `tools/harness-manifest/pages-check.mjs`，由单独 Nx target 或 `dsh-harness:verify` 调用）：比较 `modules/*/module.json` 的 pages 与 `page-catalog.mjs`/`baseline.json` 的 key/order/label，逐条点名缺失/多余（不做选择器推断）；同时让 `add-page`/`add-module` 的 callback 调用它并打印待更新文件清单；`check-isolated` 的 K13 选择器断言保留。再给 K13/check-isolated 加 `horon-src` 预检（给精确命令）。
- **设计 B（降低 pin 维护量）**：把 `modules/memory/test/pages-contract.test.mjs` 的全量 12 页列表改成“Horon 页之间、与相邻模块页的相对顺序”断言（仍保留 20/22/25/30 及同 order 按 key 的相对关系），把全量页面列表的唯一真源留给 K13 `baseline.json`（真实浏览器录制）。加页不再需要手改 memory 测试；代价是全量列表只在 K13 守护，`pnpm verify` 单独不再拦页面增删。
- **行为契约**：现有 12 页 key/顺序/标签不变；同 key 注册表优先、停用不残留；K13 的 17 条在全量测试后仍绿；`check-isolated` 81 PASS；不自动写 `baseline.json`。加新页时允许红，但错误信息必须直接点名要改的 5–6 个文件与命令。
- **风险**：`page-catalog` 的选择器/基线需真跑浏览器，不能自动化；静态 check 可能与 K13 重复，但它是 0.5s 级、K13 是分钟级；设计 B 会放宽一个跨模块 pin（需主会话同意，属于对已冻结测试语义的调整，不能由生成器偷偷做）。
- **工作量**：A 1–2h（脚本 + 测试 + 接入 + 文档）；B 0.5–1h（需 M2 授权改测试）。**归属：F3**。

### 8.5 F3 · inventory 的行号/语义分离（以及 contract-guard/page-catalog 锚点）

- **证据**：见第 4 节。0.59s 的 `--write`、2 行 diff 换一次红；新增 service 会真实改变 72/38；contract-guard 插空行 → 2 条 MISSING；page-catalog 6/12 行号过期且不检查；mutable 8 条“来源已移动”。
- **设计 A（推荐）**：`inventory.mjs --check` 先比语义投影（去 `line`）→ 仅行号漂移放行并输出一行提示（或 `--strict-lines` 才红）；语义变化仍红并给出新增/删除/改名清单；`--write` 保持刷新行号。contract-guard 的 `source.line` 可改为“按 value 在该文件内搜索，找不到才红；行号只作展示”，或允许 `source.line` 缺失时只校验值存在；page-catalog 的 `source` 行号同样改为按 key 搜索或删掉。
- **设计 B**：清单只存 `file`（不存 `line`），`dsh-api.md` 不渲染行号；contract-guard 只校验值与文件名；page-catalog 删除 `source` 行号。彻底消除行号维护，但定位需编辑器搜索。
- **行为契约**：新增/删除/改名/换文件的接口使用必定红；仅插入注释/空行不红（允许 `--strict-lines` 表达“锁行号”的发布模式）；`--write` 幂等；现有 `dsh-api.md` 的语义信息（kind/name/file）不丢。
- **风险**：行号过期影响人工定位；contract-guard 的“值在声明行”断言曾被用来堵假绿（G2 检查发现并修过），改成文件内搜索后需保留 value 存在性检查；page-catalog 的 `source` 目前仅文档用途，改掉安全。
- **工作量**：A 1–2h；B 1h。**归属：F3**。

### 8.6 F3 · 验证命令的口径与成本（kernel 输入 / agent:verify 缺设计门）

- **证据**：`kernel:verify` 冷 19.8s，inputs 含全仓 `libs/modules/packages/apps/tools` 的 TS（`libs/kernel/project.json`），任何 TS 改动都重跑；`agent:verify` 只有 7 道门禁，没有 `lint:design`/design baseline/`tokens audit`；`agent:verify` 先跑 4 个 workspace gates，`dsh-harness:verify` 又依赖同一批（冷 50.7s / 暖 7.6s）；全仓 85.6s 的 critical path 是 mobile 1m24s。
- **设计 A**：拆 `kernel` 的全局扫描：`kernel:verify` 只保留 tsc + 本包测试（inputs = 本包 + 依赖），把 `check-no-global-tracer.mjs` 移到 `workspace-tools:tracer`（或 `tools` 的独立 target）并用全仓 inputs；`agent:verify` 增加 `--full` 或直接调用 `pnpm run verify` 的前置设计门（至少 `lint:design`/baseline/tokens）。
- **设计 B**：不拆 Nx，只改 `agent:verify` 的摘要/README：明确“agent:verify≠全仓 verify（缺 design 三件）”，并在 CI 用 `pnpm run verify`；把 `kernel:verify` 的全仓输入保留为“副作用检查”并接受 20s，改用 `verify:affected` 减少日常调用。
- **行为契约**：`agent:verify` 至少保持 7 门禁、9 包 1316 与基线；`kernel` 114 条与 tracer 扫描仍全跑（可拆 target 但不能删）；设计三件仍被某个门禁覆盖；不增加 `|| true`/skip。
- **风险**：拆 target 可能漏掉某处调用；`agent:verify` 加设计门会变慢（但设计三件本身 <1s，见 `pnpm run verify`）；CI 需要同步。
- **工作量**：A 0.5–1d；B 0.5h。**归属：F3**。

### 8.7 F3 · 文档与生成器文案对齐

- **证据**：`tools/generators/README.md` 仍写 10 个包/八旧包 902/等 M2 页面基线；`add-page` 运行结束打印「tools/baseline 登记的是 10 个包（八旧包 902 + kernel 104 + dsh-harness 15）」「K13 只装八个旧包、page-catalog 要手写条目…等 M2」；实际 9 包 1316、只装 dsh-harness、K13 17/12 页。`tools/harness-manifest/README.md` 仍写「工作树没有 horon-src」「四条 allowedFailures」，实际 H1 后需要 assemble 且白名单 0。`packages/dsh-harness/tests/pages/README.md` 白名单表仍是四条旧 503/404。`page-catalog` 6 条 source 行号过期。
- **设计 A（推荐，少维护）**：删掉文档里的硬编码数字/“等 M2”句子，改成运行时输出或指向 `tools/baseline/verify-baseline.json`/`K13` 命令；生成器打印的包数/测试数从 `verify-baseline.json`/当前 manifests 计算，或在每次重录后由脚本更新。
- **设计 B**：保留文字但加一条 `docs:check` 断言（解析文档数字与基线一致）；成本高且容易误报，不推荐作为首选。
- **行为契约**：不改变任何门禁/代码，只消除误导；`agent:verify`/`pnpm run verify` 输出仍正确。
- **风险**：极低；但需要主会话确认哪些数字是“冻结/必须手写”的。
- **工作量**：0.5h（A）。**归属：F3**。

---

## 9. 不建议做的项

1. **不要自动写 `tools/baseline/verify-baseline.json` 或 K13 `baseline.json`**：这两个是实测/棘轮，必须由主会话在行为验收后重录；生成器自动写会把“新增测试/页面导致的差异”变成假绿。
2. **不要让 `add-page`/`add-module` 自动改模块 pin 测试的期望列表**（`mod-context-domains` 4 条、`mod-memory` 页面顺序）；除非主会话先批准 8.4 的设计 B（把全量顺序 pin 降为相对顺序，K13 接管全量列表）。否则测试被生成器自动放宽，属于假绿。
3. **不要删掉 inventory 的行号**（8.5 设计 B 仅作备选）：行号有定位价值，且现在 `--write` 只 0.59s；优先做“仅行号漂移”的区分，不要把定位信息一起删。
4. **不要把 `agent:impact`/`agent:context` 当门禁，或为它引入 GitNexus 强依赖**：worktree 未索引时只能退回 import 图（本次全部 `not-indexed`）；它是读提示，不是完备符号图。也不要给 `tools/agent` 加第三方依赖或迁进 workspace（K7 约定）。
5. **不要拆分 `entry`/`shell` 的重复实现时顺手新建 `globalThis.__dsh*` 共享键**：M3 已把 3 个全局键列为统一问题；F1b 应走 `libs/kernel/browser` 或受控 PageHost 上下文，不放新全局。
6. **不要为了减少 fetch 次数，把注册表做成长缓存**：V1 结论是页面缓存不会自己更新；每次页面加载/重载都要重新取（`no-store`）。若做单飞，必须限定在同一次 apply/挂载生命周期内，并让关行再开/重载重新取。
7. **不要把 K13 / check-isolated / check-runtime / 迁移 / 发布演练塞进默认 `pnpm run verify` 或 `agent:verify`**：它们需要隔离 DSH/浏览器/真实 Python，分钟级且环境耦合；保持独立门禁，但要把前置条件（`assemble-horon`、隔离 HOME、端口）与“手动必跑”写清。
8. **不要在 F2 里先搬结构再补测试，或把 `any` 收敛当成纯数量目标**：163 条现有测试可作主 pin，但原型拼装的直接断言为 0；先用 characterization 钉住 50 个方法与事件/冷启动/切换行为，再动 `Object.assign`。不要用 `grep -c '\bany\b'` 作为唯一门槛（E2 的 432 是行数，含注释；session.ts 84 行 / 134 个 token / 50 个 `this: any`）。
9. **不要删除 contract-guard 的行校验来换绿**：它确实拦住了“value 不在声明行”的假绿（G2 发现）；应改为按 value 搜索/锚点，而不是取消对 value 存在性的校验。
10. **不要让生成器自动生成 K13 的页面选择器或基线标签**：选择器必须来自真实 DOM（`.dsg-root[data-dsh-design-system]` 等），自动猜会造出假绿或不可靠的 K13。
11. **不要为了让 `agent:verify` 变绿而改 `tools/agent` 的默认范围/跳过失败包**；新模块不在基线是已知事实，由主会话纳入基线，不要自动忽略。

---

## 10. pstack 方法映射

pstack 的 refactoring playbook 是 8 步（任务书说 7 步；第 8 步是提交组织，实际第 1–7 步是下面 1–7，映射按内容）：

| pstack 方法/步骤 | F1a | F1b | F2 | F3（及 F0 本审计） |
|---|---|---|---|---|
| refactoring 1 · 先钉行为契约 | 代理泄漏回归（off 0 条、无连接尝试） | entry/shell 的 12 页基线、K13 17、check-isolated、entry/shell 单测；先补跨包合并语义 pin | 先列 163 条中的 init/switch/migration 用例并补 characterization（见 6.2） | F0 已给 inventory 0.59s/行号基准与页面/模块接线基准；F3 把 `pages:check`、`--strict-lines` 作为 pin |
| 2 · model-the-domain | embedding mode 的数据模型（off 不发网络请求而非“钉错地址”） | 注册表 payload/页面清单作为 kernel 的 pure model；页面合并策略不再散在 entry/shell | session 状态唯一 owner（token/snapshot/epoch/migration） | 清单/页面接线、inventory 的语义投影都是显式数据模型 |
| 3 · architect 目标形状 | 两个设计：非网络 scheme vs 清代理+no_proxy | 设计 A 共享纯解析（保留两次 fetch）/ 设计 B 再共享一次 fetch | 设计 A 显式类 / 设计 B 组合协作者 | 设计 A 静态 pages:check + 文档派生；设计 B 放宽 memory 全量 pin 或去行号 |
| 4 · subtract before add | 删除 off 的无效地址/代理外发可能 | 删 entry/shell 重复 `readActiveModules`/`readRootActive`/`readModules`、`selectPages` 或 `pagesFromModules` 其一、两套 labeler 合并、过时注释 | 删 mixin/原型装配层与 `this: any`、手写 `VaultSession` 接口；不保留兼容壳 | 删生成器/README 的过期数字、page-catalog 的过期 source 行、agent:verify 不缺省重复门禁 |
| 5 · migrate-callers-then-delete-legacy | 更新 `embedding.test`/`tool.test` 的旧期望（允许改 OFF_BASE_URL value 并注明理由） | 迁移 entry/apply、shell/install、测试到新共享实现后删旧函数；**不保留兼容导出** | 迁移 provider/facade/test 调用到新 session；删旧 mixin 路径（保留旧数据读取） | 迁移 `dsh-api:verify` 到新 check 语义、生成器/文档到新输出；不留双实现 |
| 6 · prove-it-works（真实产物） | 真实代理监听 + `check-runtime`（off 0 请求、remote 落库） | K13 17 + `check-isolated` 81/90 + entry/shell 单测 + 反向（改回旧实现应红） | `mod-credentials:verify` 163、契约 41、隔离 DSH 凭证页/路由、反向破坏不变量红→绿 | add-page/add-module drill、K13 页面红→绿、inventory `--check` 红→绿、`pnpm run verify` |
| 7 · 读者负担最小化 | 去掉误以为会外发的实现/测试噪声 | 删除重复文件/行、单一 payload 解析与单一页面策略；target 让“页面从哪来”一眼可答 | 状态从 7 个文件扩散收回到 owner；`this`/`any` 回到显式类型 | 少手改文件、少等 K13、少被行号漂移打断；文档不再重复硬编码数字 |
| 8 · 小提交/可验证单元 | 回归测试 → 修复 → 清理 | 先 shared parser/测试 → 迁移 entry → 迁移 shell → 删旧 →（可选）单飞 fetch → 隔离复验 | characterization → A 类显式化 → 逐个 mixin 迁移 → 删原型 → isolation | 先 pages:check/inventory 分类 → 接入门禁 → 文档/生成器文案；每步独立可回滚 |

单独方法：

- **architect** → F1b（注册表/页面模型的两个设计）、F2（session 类/组合）为主；F1a（off scheme/no_proxy 的两个设计）、F3（inventory 语义/行号模型、pages:check 形状）为辅。F0 本身不建新架构，只给出候选形状。
- **model-the-domain** → F2 最重（把散在 6 个 mixin 的状态变成有 owner 的模型），F1b 次之（payload/页面清单/合并策略），F3 用于“清单→页面目录/基线”的接线模型与 inventory 投影。
- **subtract** → F1b 删重复注册表解析与合并分支；F2 删 mixin/原型装配与 `this:any`；F3 删过期文档/行号耦合/重复门禁；F1a 删 off 的代理外发路径。F0 的建议总原则：先删旧路径，再谈抽象。
- **migrate-callers** → F1b（entry/shell 全部调用方）、F2（provider/tests 调用方）、F1a（测试/期望调用方）、F3（`dsh-api:verify`/生成器/文档消费者）。均要求同一波迁移后删除旧 API，不留兼容壳（对外数据格式除外：F2 的旧数据读取必须保留）。
- **type-system** → F2（外部 JSON/vault/legacy 在边界 parse；内部 `this`/返回类型显式化；`any` 只留在真正无法建模的外部边界）、F1b（payload/module/page 类型）、F3（inventory 的 diff 结果类型化：line-drift vs semantic-drift）、F1a（env 解析/代理排除的类型化）。F0 提醒：`grep` 行数不是类型指标，F2 以“非法状态不可表示”为准。
- **build-the-lever** → F3 最直接：`pages:check`（0.5s 静态检查替代等 K13）、inventory 语义/行号分类、K13/horon 预检、生成器 post-run 清单、verify 范围拆分；F2 的 characterization/批量迁移脚本、F1b 的共享 parser、F1a 的代理监听 harness 也都是 lever。原则是“先手工做一次，再写可重跑小工具”，不要建框架。
- **prove-it-works** → 每个包的验收都必须落到真实产物：F1b 用 K13/check-isolated/单测正反；F2 用 163 条 + 隔离 DSH + 反向破坏；F1a 用真实代理监听与 `check-runtime`；F3 用真实 add-page/add-module/inventory 往返与 `pnpm run verify`。F0 的方法就是先把当前事实（耗时/红绿/重复行）实测下来，作为后续反向验证的基线。

---

## 11. 复现环境与交付

- f0 工作树原本不存在，本审计用 `git worktree add .../worktrees/dsh-plugins/f0 -b wp/f0 99e287f` 创建；**未提交**，`git status --porcelain | wc -l` 在写入本文件后为 **1**（仅本 `F0-AUDIT.md` untracked；交付消息里贴实测输出）。
- 样本副本 `/home/xirizhi/work/tmp/2026-12-23/f0-sample/dsh-plugins` 是 `git clone` 自 f0（同名 `dsh-plugins` 结尾），`pnpm install --frozen-lockfile --offline` 1.3s；加页/加模块/`inventory`/`contract-guard` 实验后已通过 `git checkout -- .` 与生成器 `remove-module` 还原，`git status` 干净（`horon-src`/`skills` 为 gitignore 生成物，留在副本供 K13）。
- K13 使用 `K13_PORT=13343`、`K13_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/f0-sample/iso-k13`；`start-dsh.mjs` 自己把 `DSH_HOME`/`HOME` 钉到隔离目录。为跑 K13 先用 `/home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo`（`99ae275e`）执行 `assemble-horon`。K13 失败时在 `iso-k13/artifacts` 保留了截图/trace 作为证据（允许的临时目录）。
- 未改动主工作区 `/home/xirizhi/Projects/dsh-plugins`，未读写真实 `~/.dsh`/`~/.horon`，未启动除隔离 K13 外的 DSH；结束后 `ss -ltnp` 无 `1334x`/`13189`/`13187` 监听（本次起的 13343 已停）。环境里另有既有的 DSH（3080 / 13080 / 9225 等）不是本次启动，未触碰。
- 本机版本：Node `v26.15.1`、pnpm `12.16.1`。所有数字来自 2026-12-25 02:2x–03:0x 的 f0/样本实测；与主会话既有基线数字的差异（mod-shell 1.8 vs 1.75s、mod-credentials 24.6 vs 22s、kernel 19.8 vs 17.7s）在正常波动范围。

