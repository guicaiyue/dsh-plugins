# SH1 · 结果：外壳 · 设计系统

一句话：设计系统从旧包 `packages/dsh-design-system` 里拆出**非 DSH 依赖部分**搬成共享件
`libs/ui`（`@dsh-harness/ui`，`type:shared`，零运行时依赖，生成物与旧包逐字节一致），
`modules/shell` 从 K6 空壳换成真正的「设计系统」陈列页（页面 key `design-system`、标签「设计系统」、
order 5）+ `dsh-design` skill，并补齐 `mod-shell:verify`（15 条）。设计门禁 `tokens audit` 绿；
但 **`lint:design` / `baseline --check` 在基线提交上就已经是红的**（K6 的 `entry.tsx` 两处行内
`padding: 24`），`dsh-harness:verify` 14/15（K8 返修地界的 `bundle.test.mjs` 硬编码旧占位页）。
两条都记在 `BLOCKED.md` 第 1、2 条，不是 SH1 引入的新问题（第 1 条）或不是产物出错（第 2 条）。

- 工作树：`/home/xirizhi/work/worktrees/dsh-plugins/sh1`，分支 `wp/sh1`，基于 `refactor/harness` `f843ff6`。
- 提交：`149b125`（搬：`libs/ui`）+ `dbcfa02`（改：`modules/shell` 设计系统页 + skill + verify + worklog；本文件的哈希引用由随后的 `docs(SH1)` 提交补齐）。
- 只改了允许的路径：`libs/ui/**`、`modules/shell/**`、`packages/dsh-harness/src/generated/modules.ts`
  （`manifest:write` 生成）、`docs/plan/worklog/sh1/**`。旧包 `packages/dsh-design-system/**`
  一个字节没动（`git diff --stat` 里没有它）；没碰 `tools/generators/**`、`skills/harness/SKILL.md`、
  `packages/dsh-harness/test/kernel.test.mjs`、`tools/harness-manifest/test/bundle.test.mjs`、
  `tools/baseline/**`、`tools/agent/**`、`nx.json`、根 `eslint.config.mjs`、`pnpm-lock.yaml`（零改动）。
- 没起 DSH：端口 13191 全程没有监听（见文末），没有读写 `~/.dsh`。

---

## 交付物

| 路径 | 说明 |
| --- | --- |
| `libs/ui/`（Nx `ui`，`@dsh-harness/ui`） | 设计系统共享件：`design/`（ui-spec + stone/mist/paper + active + dsh-map）、`spec/`（kit.css、samples、gallery.css、schema）、`scripts/build.mjs`（token/kit/gallery → `src/generated/design-data.ts`，`--check` 新鲜度门）、`src/store.ts`（当前设计 id）、`src/types.ts`、`test/*.test.ts`（13 条） |
| `modules/shell/` | `module.json`（页面 `design-system` / 标签「设计系统」/ order 5）、`src/client/DesignSystemPage.tsx`、`src/host/{index,skill}.ts`、`skills/dsh-design/SKILL.md`、`test/*.test.mjs`（15 条）、`project.json`（`test` + `verify`） |
| `docs/plan/worklog/sh1/` | `PROGRESS.md` / `BLOCKED.md` / `RESULT.md` / `evidence/*.log` |

搬运保真度（旧包 `client/client.js` 里的常量 vs 新生成物，逐字节）：

```
old css bytes 114103  new css bytes 114103  identical: true
old gallery bytes 63393  new gallery bytes 63393  identical: true
meta identical: true
host tokens identical: true designs: [ 'mist', 'paper', 'stone' ]
```

---

## 验收逐项

### 1. 设计门禁三件 —— `tokens audit` 绿；`lint:design` / `baseline --check` **红（基线遗留）**

```
$ node tools/design/tokens.mjs audit
Token 审计：3 个设计，20 个角色，66 项对比
✔ 主题/模式值齐全，阶梯名一致
✔ 对比度 66/66 项达标
✔ Token 审计通过
exit=0

$ pnpm -s run lint:design
{"type":"violation","file":"packages/dsh-harness/src/client/entry.tsx","line":74,"rule":"no-inline-style-literal","message":"行内样式 padding: 24 写死尺寸",...}
{"type":"violation","file":"packages/dsh-harness/src/client/entry.tsx","line":81,"rule":"no-inline-style-literal","message":"行内样式 padding: 24 写死尺寸",...}
{"type":"baseline","status":"increased","baselineTotal":0,"currentTotal":2,...}
✖ lint 失败：较基线新增 2 条（1 处）
exit=1

$ node tools/design/cli.mjs baseline --check
基线检查：基线 0 条；当前 2 条；新增 2 条（1 处）
✖ 新增违规（基线未收紧）：
  packages/dsh-harness no-inline-style-literal: 0 → 2
exit=1
```

两条违规都在 `packages/dsh-harness/src/client/entry.tsx`（`fc2d689 feat(K6)` 引入，SH1 没改这个文件：
`git status --porcelain packages/dsh-harness/src/client` 为空）。修法与为什么不顺手改见 `BLOCKED.md` §1。
原始日志 `evidence/design-gates.log`。

### 2. `pnpm -s nx run ui:verify` —— exit 0，13 条测试，0 失败 0 跳过

```
$ pnpm -s nx run ui:verify --skip-nx-cache
✔ 三套设计：id / 名称 / 说明 / 色板都来自 design/designs/*.json
✔ 陈列页元数据：颜色角色 / 阶梯 / 组件目录都来自 ui-spec.json
✔ 宿主 token 映射：每套设计每个 token 都有 light/dark，取值来自色板与阶梯
✔ 作用域 CSS：宿主别名映射到角色变量、三套设计可切换、kit 全文都在
✔ 陈列页 HTML：颜色角色 / 阶梯 / 组件 / 三套设计四段齐全且没有残留占位符
✔ 陈列页外壳样式：.dsg-* 齐备，且与 kit.css 分开（页面样式不混进 .ds-* kit）
✔ 生成物是最新的：design/ 或 spec/ 改了没重跑 build 就红
✔ 唯一持久化键：dsh-design-system:design（对外契约，改名会让用户已选主题重置）
✔ 存了合法设计就用它；空的 / 未知的 / 大小写不对的 / 别的键都回退到默认设计
✔ 切换设计：html 属性 + 存储 + 订阅者都更新，非法 id 被忽略
✔ 沙箱存储：读不了也写不进，但本次挂载仍然能切
✔ 没有 document / localStorage 时也不炸（宿主侧 import 不会产生副作用）
✔ isKnownDesign / designIds 只认三套设计
ℹ tests 13 / pass 13 / fail 0 / skipped 0
 NX   Successfully ran target verify for project ui and 3 tasks it depends on
exit=0
```

### 3. `pnpm -s nx run mod-shell:verify` —— exit 0，15 条测试

```
$ pnpm -s nx run mod-shell:verify --skip-nx-cache
> nx run mod-shell:typecheck
> nx run mod-shell:test
✔ module.json 与目录名一致；宿主行仍是 harness-shell，页面是 design-system
✔ 页面组件：导出、根标记、只用共享件 @dsh-harness/ui，不 import 旧插件包
✔ 页面 key / 标签 / 顺序与 K13 页面基线和 K10 契约守卫一致
✔ 装配产物里有这个模块的行与页面（清单改了要重生成）
✔ dsh-design skill 跟着模块走：文件在 modules/shell/skills/，frontmatter 名称不变
✔ 宿主行：导出名与 inject 不变，匿名信息路由 /api/harness/shell/info 仍注册
✔ 宿主行：apply 时把 dsh-design 注册进 skills 服务（provider 供应同一份 SKILL.md）
✔ 缺 skill 文件 / 没有 inject 能力时静默不注册，不抛错
✔ parseSkill：frontmatter 解析与坏文件拒绝
✔ 浏览器块：只从宿主模块表取 react，导出 DesignSystemPage
✔ 页面渲染：根元素带 .dsh-ds 作用域、K13 选择器属性与页面标记
✔ 页面渲染：三张设计卡片，当前设计选中，标题显示当前设计名
✔ 样式注入：一个 <style> 同时带作用域 token、.ds-* kit 与陈列页外壳；卸载时移除
✔ 切换设计：点卡片改 html 属性、写唯一存储键、通知订阅者
✔ 深浅色跟随宿主：body[data-ds-dark-theme] 时显示深色，未存设计时用默认设计
ℹ tests 15 / pass 15 / fail 0 / skipped 0
 NX   Successfully ran target verify for project mod-shell and 4 tasks it depends on
exit=0
```

`test` 目标 `dependsOn: ["dsh-harness:build"]`：页面测试跑的是**真实浏览器块**
`packages/dsh-harness/dist/client.DesignSystemPage.js`（在 `node:vm` 里用最小
document/localStorage/React/jsx-runtime 桩加载，`require` 白名单只有 `react` 与 `react/jsx-runtime`）。

### 4. `pnpm -s nx run dsh-harness:verify --skip-nx-cache` —— **exit 1，14/15**（1 条红，K8 返修地界）

```
harness build ok: lib/index.js + 2 个模块行入口；dist 入口 client.js + 块 client.DesignSystemPage.js, client.MemoryPage.js；页面 2 个，require.async 2 处
harness typecheck ok: packages/dsh-harness/tsconfig.json
harness typecheck ok: modules/memory/tsconfig.json
harness typecheck ok: modules/shell/tsconfig.json
✔ 根行导出与注册 / 行状态 / 关掉 shell 行 / 关掉根行 / 行缺失 / 模块宿主行信息路由      （kernel 6/6 全绿）
✔ 浏览器端只有一个入口模块 / 产物没有打进第二份 React
✖ 每个页面各占一个按需块，入口用 require.async 引用且不含页面专有内容
  TypeError: Cannot read properties of undefined (reading 'includes')
      at tools/harness-manifest/test/bundle.test.mjs:61:19
✔ 清单生成器 6 条（合法清单 / 校验 / 生成 / --check 红绿 / 手改 exports）
ℹ tests 15 / pass 14 / fail 1
```

红的是 `tools/harness-manifest/test/bundle.test.mjs:60-63` 硬编码 `ShellPage` / `点击计数` /
`data-harness-page="shell"`（K6 占位页的字符串）。SH1 把占位页换成真页面，这条断言必然红；
lead 明确说该文件归 K8 返修、别动，故未改。具体修法（3 步）见 `BLOCKED.md` §2。
另外 `dsh-harness:verify` 的 dependsOn 里还有 `dsh-api:verify`，它因为**接口清单行号漂移**也红
（`BLOCKED.md` §3，一条 `inventory.mjs --write` 就修）。原始日志 `evidence/verify-targets.log`。

### 5. 八包 verify 仍 902/0/0；`pnpm agent:verify` —— **6/7**（`nx-verify` 红，原因 = 第 4 条）

```
$ pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static
ℹ tests 15  (cockpit)        ℹ tests 69   (leftpanel)     ℹ tests 14   (design-system)  ℹ tests 83  (context-domains)
ℹ tests 360 (horon)          ℹ tests 34   (updater)       ℹ tests 110  (vaultwarden)    Tests 217 passed (archify)
 NX   Successfully ran target verify for 8 projects and 12 tasks they depend on
exit=0        # 15+69+14+83+360+34+110+217 = 902，全部 fail 0 / skipped 0

$ pnpm -s agent:verify
agent:verify → FAIL
摘要: 6/7 道门禁通过；10 个包 1021 个测试（fail=1, skipped=0）；未通过：nx-verify
  gate  agent:selftest — exit=0 · tests=26
  gate  workspace-tools:boundaries — exit=0
  gate  workspace-tools:dsh-compat — exit=0
  gate  workspace-tools:selftest — exit=0
  gate  workspace-tools:mobile-runtime — exit=0
  gate  contract-guard:verify — exit=0
  gate  [fail] nx-verify — exit=1 · 10 个包 · 1021 tests / 1 fail
  package dsh-archify-projects 217/217 · dsh-cockpit 15/15 · dsh-context-domains 83/83 · dsh-credentials-vaultwarden 110/110
  package dsh-design-system 14/14 · dsh-horon 360/360 · dsh-leftpanel 69/69 · dsh-plugin-updater 34/34 · kernel 104/104
  package [fail] dsh-harness — tests=15 · 基线 15 · fail=1
  baseline    每个包的测试数都与基线一致（录制于 2026-12-23T08:51:45.937Z）
exit=1
```

即：其余 6 道门禁全绿、10 包 1021 条测试数一个没掉，唯一的红是第 4 条那条 `bundle.test.mjs`。
原始日志 `evidence/agent-verify.log`、`evidence/eight-packages-verify.log`。

### 6. 清单与装配、ESLint、依赖边界

```
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache
harness-manifest:check ok（cordis.patch.yml / package.json exports+files / src/generated/modules.ts 均与模块清单一致）
exit=0

$ pnpm -s nx run dsh-harness:build --skip-nx-cache
harness build ok: lib/index.js + 2 个模块行入口；dist 入口 client.js + 块 client.DesignSystemPage.js, client.MemoryPage.js；页面 2 个，require.async 2 处
exit=0

$ pnpm exec eslint modules libs/ui
（无输出）exit=0

$ pnpm -s nx run workspace-tools:boundaries --skip-nx-cache
 NX   Successfully ran target boundaries for project workspace-tools   exit=0

$ pnpm -s nx run workspace-tools:deps --skip-nx-cache
✔ no dependency violations found (1514 modules, 6105 dependencies cruised)   exit=0
```

### 7. 反向验证红→绿（两段，原始日志在 `evidence/`）

**A. 改坏一个设计令牌**（`libs/ui/design/designs/stone.json` 的 `palette.light.bg`
`#fcfcfb` → `#fcfcfc`，不重新生成）→ `evidence/reverse-token.log`

```
$ node libs/ui/scripts/build.mjs --check
libs/ui/src/generated/design-data.ts 已过期：运行 node libs/ui/scripts/build.mjs 重新生成
exit=1
$ node --test libs/ui/test/data.test.ts
✖ 三套设计：id / 名称 / 说明 / 色板都来自 design/designs/*.json
✖ 宿主 token 映射：每套设计每个 token 都有 light/dark，取值来自色板与阶梯
✖ 作用域 CSS：宿主别名映射到角色变量、三套设计可切换、kit 全文都在
✖ 生成物是最新的：design/ 或 spec/ 改了没重跑 build 就红
ℹ tests 7 / pass 3 / fail 4        exit=1
$ pnpm -s nx run ui:styles:check --skip-nx-cache
libs/ui/src/generated/design-data.ts 已过期 → Failed tasks: - ui:styles:check
--- 还原（cp 回原文件）+ node libs/ui/scripts/build.mjs ---
$ node libs/ui/scripts/build.mjs --check
libs/ui/src/generated/design-data.ts 是最新的（218.6 KB）      exit=0
$ pnpm -s nx run ui:verify --skip-nx-cache
 NX   Successfully ran target verify for project ui and 3 tasks it depends on   exit=0
```

**B. 改坏页面登记**（`modules/shell/module.json` 的 `pages[0].key`
`design-system` → `design-system-broken`，不重新生成）→ `evidence/reverse-page-registration.log`

```
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache
harness-manifest:check failed —— 以下生成物与模块清单不一致：
  - packages/dsh-harness/src/generated/modules.ts: 内容与模块清单不一致（未重新生成）
exit=1
$ node --test modules/shell/test
✖ module.json 与目录名一致；宿主行仍是 harness-shell，页面是 design-system
  AssertionError: 页面 key 保持旧包的值（cockpit.page 契约） actual: 'design-system-broken' expected: 'design-system'
✖ 页面 key / 标签 / 顺序与 K13 页面基线和 K10 契约守卫一致
ℹ tests 15 / pass 13 / fail 2      exit=1
$ pnpm -s nx run dsh-harness:build --skip-nx-cache
harness-manifest:check failed … → Failed tasks   exit=1
--- 还原 + pnpm -s nx run dsh-harness:manifest:write ---
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache
harness-manifest:check ok     exit=0
$ pnpm -s nx run mod-shell:verify --skip-nx-cache
 NX   Successfully ran target verify for project mod-shell and 4 tasks it depends on   exit=0
```

### 8. 端口与现场

```
$ ss -ltnp | grep 13191
（空，全程没起 DSH）        # 没有 13191 / 13080 / 3080 的监听由本包而起
```

---

## 提交与现场

```
$ git log --oneline -2
dbcfa02 feat(SH1): 外壳模块换成设计系统页（页面 key design-system）+ dsh-design skill + verify
149b125 feat(SH1): 设计系统共享件搬进 libs/ui（Nx ui / @dsh-harness/ui）
```

- 两次实质提交按 M2-RULES：`149b125` = 搬（旧代码原样进 `libs/ui`，测试跟着搬并全绿），
  `dbcfa02` = 改（`modules/shell` 换成真页面 + skill + verify + 测试 + worklog）；
  之后一个 `docs(SH1)` 提交只把本文里的提交号从 amend 前的短哈希改成最终值（代码零改动）。
- `git status --porcelain | wc -l` → 0（见最后一条消息的现场）。
- 没有 push、没有打标签、没有全局安装；`pnpm-lock.yaml` 零改动（`libs/ui` 无依赖，pnpm
  没有新增 importer 条目）。
