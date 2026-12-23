# CT2 RESULT（环境调控 · 页面）

工作树 `~/work/worktrees/dsh-plugins/ct2`，分支 `wp/ct2`（基 `ea01921`）。两个提交：

| 提交 | 内容 |
| --- | --- |
| `a8a3ecb` | `feat(context-domains): CT2 浏览器侧拆件 + 两个驾驶舱页面 + 两处会话插槽` —— `src/client/**`、`module.json`、生成物、测试（+40） |
| 本文件所在提交 | 工作记录（`PROGRESS` / `BLOCKED` / `RESULT`）+ 实测脚本与输出 |

---

## 验收 1：`mod-context-domains:verify`（134/0/0；94 → 134，+40）

```
$ pnpm -s nx run mod-context-domains:verify --skip-nx-cache
ℹ tests 134   ℹ pass 134   ℹ fail 0   ℹ skipped 0
NX   Successfully ran target verify for project mod-context-domains and 2 tasks it depends on
  -> exit 0
```

134 = 94（CT1 的宿主测试，一条没改）+ **40 条新浏览器侧测试**：

| 文件 | 条数 | 覆盖 |
| --- | --- | --- |
| `test/context-domains.client.test.mjs` | 14 | 纯逻辑（级别文案 / 标准可见 / token 估算 / `keep` 兼容老字段 / frontmatter / markdown 解析 / 行内片段 / `deriveSkillsView` 三条 / 插件只读原因）+ 套件桥 + 请求形状 + 产物契约 |
| `test/context-domains.pages.test.mjs` | 18 | 两个页面的真实渲染与交互（见下） |
| `test/context-domains.entry.test.mjs` | 7 | 入口安装 / 卸载清理 / 按需块 / 技能弹窗 / hero 下拉 |
| `test/context-domains.module.test.mjs` | 4（原有） | 其中 `pages` 断言从 `[]` 升到两个页面（key / 标签 / order / export 冻结、`client.slot/inject`），其余不变 |

页面测试覆盖（改状态类的都断言请求体与重拉）：技能页渲染（根元素 / 页面标记 / 计数器 / 级别 chips 条数 /
四段 / 行 / 插件组 / 未匹配下拉 / 项目行无开关）、读取失败→重试、四条降级、阈值 ±（`POST /compaction {tokens:5}`
与上下限禁用）、`/skills/toggle`、`/preset-skills/toggle`（notice + 知道了）、`/plugins/toggle`（pending 提示）与
`/plugins/link`、搜索空态 + 清除筛选、阅读弹层（`/skill/read {name}`、frontmatter、标题大纲、目录、代码块、原文
切换、关闭）、阅读失败、改动失败错误条；预设页渲染（badges、`hidden` 兼容）、新建（勾选顺序、分组头、保存请求体与
重拉）、空名不发请求、编辑预填、删除 confirm 取消/确认、筛选与非标准组、保存失败留卡片。

类型检查（`tsc -p modules/context-domains/tsconfig.json`，`strict` + `noUncheckedIndexedAccess` +
`exactOptionalPropertyTypes`）在这个 target 里，exit 0。

## 验收 2：`dsh-harness:verify`（30/30）、产物只有「入口 + 每页一块」、`manifest:check`

```
$ pnpm -s nx run dsh-harness:verify --skip-nx-cache
ℹ tests 30   ℹ pass 30   ℹ fail 0
  -> exit 0

$ pnpm -s nx run dsh-harness:build --skip-nx-cache        -> exit 0
$ ls packages/dsh-harness/dist/*.js
client.js  client.ArchifyPage.js  client.DesignSystemPage.js  client.MemoryPage.js
client.PluginUpdaterPage.js  client.SkillPresetManagerPage.js  client.SkillsPage.js
（每个块 require 的只有 react / react/jsx-runtime；没有公共块，没有 chunk 间 deps）

$ pnpm -s nx run dsh-harness:manifest:check               -> exit 0
$ node --test tools/harness-manifest/test/               ℹ tests 9  pass 9  fail 0   -> exit 0
```

产物里**没有** `client.SkillReaderModal.js` 这类公共块了（第一版有，被冻结的
`entry.test.mjs` 的 `require('./client.SkillReaderModal.js')` 断言拒掉，见「取舍 1」）。
`test/context-domains.client.test.mjs` 里有一条测试把这件事钉住：产物文件集合必须恰好是
`client.js` + 模块清单里每个页面一块；入口的 `require` 集合必须恰好是 `['react', 'react/jsx-runtime']`。

## 验收 3：旧包 `dsh-context-domains:verify`（83/83）+ 旧包零改动

```
$ pnpm -s nx run dsh-context-domains:verify --skip-nx-cache
语法检查通过：29 个文件
ℹ tests 83   ℹ pass 83   ℹ fail 0
  -> exit 0
```

`git diff ea01921 -- packages/dsh-context-domains` 为空：旧包一个字节没改（旧代码保留到 CT3 删）。
旧包页面在「装 harness + 旧包」的隔离实测里仍由旧包渲染（`data-plugin=dsh-context-domains`，见「验收 5」第 7 节）。

## 验收 4：`pnpm agent:verify`

```
$ pnpm agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；12 个包 1449 个测试（fail=0, skipped=0）
  gate   agent:selftest / workspace-tools:boundaries / dsh-compat / selftest / mobile-runtime /
         contract-guard:verify / nx-verify   —— 全部 exit=0
  package  mod-context-domains — tests=134 · 基线 94，+40（基线可更新）
  其余 11 包 — 与基线逐项相等：kernel 104 / dsh-harness 30 / ui 13 / mod-shell 84 / mod-archify 233 /
              mod-distribution 47 / dsh-context-domains 83 / dsh-horon 360 /
              dsh-archify-projects 217 / dsh-credentials-vaultwarden 110 / dsh-plugin-updater 34
  baseline 当前合计 1449（基线文件 1409；1 个包高于基线；数字只许长不许退→通过）
  -> exit 0
```

同时单独跑过的门禁（见 `gates.out`，全部 exit 0）：`eslint modules`、`workspace-tools:deps`、
`contract-guard:verify`；设计三件 `node tools/design/cli.mjs lint --all --fail`（baseline 0 / current 0）、
`baseline --check`（无变化）、`node tools/design/tokens.mjs audit`（3 设计 / 20 角色 / 66 项对比达标）；
`dsh-api:inventory:check`（145 uses / 50 names，slot 26→30）。

### K13 页面测试（这条**没有**通过，且基线上也不通过）

```
$ cd packages/dsh-harness && pnpm exec playwright test
dsh: fatal load failure: Error: webserver: duplicate prefix route "/context-domains/api"
1 failed / 12 did not run        （CT2 工作树：k13-red-worktree.out）
1 failed / 12 did not run        （基线 ea01921：k13-red-base.out）
```

原因与归属见 `BLOCKED.md` 第 1 条：K13 同时装 `dsh-harness` 与旧包，两边都注册 `/context-domains/api` 前缀，
DSH 启动期 fatal。CT2 没动路由/宿主行/K13 装配（都在我允许改的范围之外），所以在基线 worktree 上重现同一结果。

## 验收 5：隔离 DSH 实测（端口 13211）—— 55 PASS / 0 FAIL

脚本 `isolated-dsh.mjs`（输出 `isolated-dsh.out`，证据在 `/home/xirizhi/work/tmp/2026-12-23/iso-ct2/evidence/`）。
开头无条件 `export DSH_HOME`；每一轮起子进程前复核 `DSH_HOME` 与 `/proc` 无关的子进程 `HOME`，非隔离直接 `REFUSE`。
两轮都跑完、进程组 `SIGTERM`、`ss -ltnp | grep 13211` 空（脚本自己断言，收尾再手工复核）。

**第一轮：只装 `packages/dsh-harness`（不装旧包 `dsh-context-domains`）**

- 注册表：模块 `context-domains` 在 `activeModules`；清单两页 `[context-domains 技能 35]`、`[context-domains-presets 技能预设 36]`。
- 驾驶舱标签（实测）：`["设计系统","架构建模","技能","技能预设","插件更新","Memory"]` —— 「技能」在「技能预设」前。
- 技能页：宿主包装 `data-plugin=dsh-harness`（= 模块自己的按需块）；副标题「用户 N · 插件 N · 预设 N」；
  用户级（隔离 `~/.agents/skills`）有 `demo-skill`；阈值计数器在页头。
  - `上调压缩阈值` → `/health` 与 state.json 都是 **500000**（旧 state 400000 → 4 → 5），页面显示 `5×10万`；`下调` → 回 400000。
  - 用户级开关：关 → `state.disabledSkills` 记录、目录搬进
    `$DSH_HOME/context-domains/disabled/agents/demo-skill`（原位置不在了）、页面显示「已关闭」；
    再开 → state 清掉、目录搬回。**只动隔离 home 里的文件**。
  - 阅读：点「阅读」→ 弹层打开，渲染 SKILL.md 正文（`reader-modal.txt` 有全文）；有「原文 / 关闭」；关掉后节点消失。
- 预设页：认出老 state 里的「老预设」（`hidden` 读作 `keep`）→ 新建 `e2e 预设`（勾 1 条，标签「已选 1 条」）→
  列表出现且写进 state.json → 编辑预填 + 取消 → 删除（confirm 确定）后列表与 state 都没了、老预设还在。
- 控制台与网络：pageErrors 0 / console errors 0 / ≥400 响应 0 / requestfailed 0（`browser-harness-only.json`）。
- 截图：`skills-page.png`（六标签页 + 技能页）、`presets-page.png`（预设页 + 老预设）。

**第二轮：`dsh-harness` + 旧包 `packages/dsh-context-domains`**（在隔离 profile 用户层关掉 `harness-context` 行，见 BLOCKED §1）

- 标签仍只有一份「技能」「技能预设」；技能页宿主包装 `data-plugin=dsh-context-domains`（**旧包页面仍正常**）；
  预设页「新建预设」在（`presets-page-with-old.png`）。
- 未捕获异常只允许那两条槽 id 撞车（两套都装导致，见 `BLOCKED.md` §2），其它 0；console error 0；≥400 响应 0。

## 验收 6：反向验证（红 → 绿）

`node docs/plan/worklog/ct2/reverse-verify.mjs` → **exit 0**（输出 `reverse-verify.out`）：

| 检查 | 改坏什么 | 变红 | 还原后 |
| --- | --- | --- | --- |
| R1 | `SkillsPage.tsx` 的 `data-harness-page` → `context-domains:broken`（重构建） | `client.test.mjs` 红、`pages.test.mjs` 红 | 两文件全绿（9/9、18/18） |
| R2 | `module.json` 页 key → `context-domains-typo`（**不**重生成） | `dsh-harness:manifest:check` exit 1、`module.test.mjs` 红（「页面 key / 标签 / order 必须与旧包一致」） | 都绿（4/4） |
| R3 | `styles.ts` 的 `STYLE_TAG` → `context-domains/other.css`（重构建） | `entry.test.mjs` 红（5 pass / 2 fail：样式标签与卸载清理） | 全绿（7/7） |

收尾复核：`node --test modules/context-domains/test` 134/0/0、`dsh-harness:verify` exit 0、
`git status --porcelain` 除 `docs/plan/worklog/ct2/`（本次工作日志）外干净。

---

## 改动清单

`modules/context-domains/src/client/`（22 个文件，2714 行；单文件最大 368 行，`styles.ts` 236 行含 180 行逐字搬来的旧 CSS）：

| 文件 | 行 | 作用 |
| --- | --- | --- |
| `install.ts` | 85 | 入口：`ctx.effect` 注入样式 / 发布套件 / 两处插槽，全部可清理 |
| `styles.ts` | 236 | 旧 CSS 逐字搬入（`CONTEXT_DOMAINS_CSS`）+ 幂等注入/摘除 |
| `SkillDock.tsx` | 185 | 会话头「项目技能」弹窗（列表 / token 估算 / 阅读） |
| `SkillPresetHeroOption.tsx` | 102 | hero 行的「技能预设」下拉（写 session→preset） |
| `kit/types.ts` | 141 | 纯类型（响应 / 目录 / 级别筛选 / 阅读状态） |
| `kit/request.ts` | 52 | `call` / `describeCause`（前缀 `/context-domains/api` 冻结） |
| `kit/constants.ts` | 74 | 级别文案 / 筛选器 / 空骨架 / 标准可见 / token 估算 / `keep` |
| `kit/markdown.ts` | 169 | frontmatter + 行内片段 + 块解析（标题大纲 / 代码 / 列表 / 引用） |
| `kit/SkillReaderModal.tsx` | 184 | 阅读弹层（正文渲染 / 目录 / 原文切换 / 关闭） |
| `kit/index.ts` | 79 | 套件对象 + `globalThis.__dshContextDomainsKit` 发布/读取 |
| `SkillsPage.tsx` | 297 | 「技能」页（状态 / 请求 / 骨架 / 空态 / 搜索 / 降级行 / 弹层） |
| `skills-view.ts` | 166 | 纯派生（行、过滤、chip 条数、`pluginReadOnlyReason`） |
| `skills-controls.tsx` | 72 | 压缩阈值计数器 + 级别 chips |
| `skills-sections.tsx` | 368 | 用户 / 插件 / 预设 / 项目四段渲染与开关 |
| `Switch.tsx` | 40 | `role=switch` 的小开关 |
| `skills-kit.ts` | 20 | 技能页块读套件的桥 |
| `SkillPresetManagerPage.tsx` | 245 | 「技能预设」页（列表 / 新建 / 编辑 / 删除 / notice） |
| `PresetEditor.tsx` | 179 | 预设编辑卡片（名称 / 说明 / 勾选清单 / 筛选） |
| `preset-kit.ts` | 20 | 预设页块读套件的桥 |

其它：`modules/context-domains/module.json`（两页 + `client.inject` + description）、
`packages/dsh-harness/src/generated/modules.ts`（`manifest:write` 生成）、
`libs/dsh-api/{api-inventory.json,dsh-api.md}`（`inventory.mjs --write` 生成）、
`modules/context-domains/test/{_client-harness.mjs,context-domains.client.test.mjs,
context-domains.pages.test.mjs,context-domains.entry.test.mjs,context-domains.module.test.mjs}`。

## 取舍与理由

**1. 共享实现走全局键（`__dshContextDomainsKit`），不是页面 `import` 入口。** 两条冻结检查把路堵死：
- `packages/dsh-harness/test/entry.test.mjs` 的 `requireFn` 只给 `react` / `react/jsx-runtime`，且断言
  `run.required.sort() === ['react','react/jsx-runtime']` —— 入口静态 `require('./client.X.js')`（rolldown 会
  给被多块共用的模块拆公共块并写进 `deps`）直接红：实测报 `unexpected require('./client.SkillReaderModal.js')`；
- `tools/harness-manifest/test/bundle.test.mjs` 要求**每个**产物块都从宿主模块表取 React —— 两个页面共用一个
  纯函数模块会拆出不含 React 的块 → 红；入口一旦 `require("react-dom")`（弹层 portal）也会撞第一条。

所以：请求 / 口径常量 / markdown 解析 / 阅读弹层只存在于**入口块**（入口本来就要用：技能弹窗要读正文、hero
要读预设），入口 `install(ctx)` 里发布、卸载时摘除；两个页面块在运行时从全局键取（同 `modules/archify` 的
`__dshArchifyTranslate` 先例）。每页各带 20 行桥（`skills-kit.ts` / `preset-kit.ts`）——两页共用一个桥模块又会
拆出不含 React 的公共块。类型面在 `kit/types.ts`，`import type` 不进产物，所以类型仍共享。
顺序保证：harness 先按模块顺序 `apply`（发布套件）再登记页面，页面块只在页面真被渲染时按需加载。
`gates.out` 里另有一条测试把这件事钉死（产物文件集合 / 入口 require 集合）。

**2. 阅读弹层不再 portal 到 `document.body`。** 那要 `require('react-dom')`（入口不许取，见上）。改成普通节点；
遮罩本来就是 `position:fixed;inset:0`。同时删掉 `.cdx-page` 那条 `container-type:inline-size`：整份 CSS 从来没有
`@container` 规则，它只剩「布局包含」的副作用（会把 fixed 遮罩框进页面盒子）。DOM 差异：弹层从 `body` 的子节点
变成页面根 / 弹窗节点的子节点（K13 没查弹层；隔离实测页面里弹层正常打开/关闭/渲染正文）。

**3. 样式标签写 `setAttribute('data-plugin-css', …)`。** 旧包写的是 `style.dataset.plugin/pluginCss`，但宿主和冻结
测试给的最小 `<style>` 桩没有 `dataset`；`mod-shell` 的 document 桩还没有 `querySelector`（`installStyles` 幂等判定
按 `typeof document.querySelector === 'function'` 兜一下）。属性名与旧包等价（`data-plugin="context-domains"`、
`data-plugin-css="context-domains/plugin.css"`）。

**4. 两个页面各带一份极小桥而不是共享一个模块**，原因同 1（纯模块被两块共用 → 公共块不含 React）。
`skills-view.ts` 的纯派生改为运行时取 `skillsKit()`（单测里把同一份口径塞进全局键，见
`context-domains.client.test.mjs` 的 `seedKit`）。

**5. 偏离任务书的「先搬再改」：搬与拆合并成一次提交。** 旧包浏览器侧没有任何测试文件（旧 `client.js` 是
1839 行单文件、测试只在 `lib/*.js` 上），旧包本身保持只读、它自己的 83 条测试继续绿；拆件后的行为用
新增的 40 条浏览器侧测试钉住，另加隔离 DSH 两轮实测与反向验证。CT3 删旧包时旧行为与旧代码都能对照。

## 隔离实测 / 反向验证的复跑方式

```bash
cd ~/work/worktrees/dsh-plugins/ct2
node docs/plan/worklog/ct2/reverse-verify.mjs     # 反向验证（约 1.5 分钟；会重构建 dist）
node docs/plan/worklog/ct2/isolated-dsh.mjs       # 隔离 DSH 两轮（约 3 分钟；端口 13211，跑完杀干净）
```
