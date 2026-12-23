# SH1 · 阻塞 / 越界事项

本文件只记**地界外或需要主会话裁决**的事；每条都带实测证据和「最小修法」。SH1 自己的交付
（`libs/ui`、`modules/shell`）可用性不受这些阻塞影响，但验收 1 / 4 / 5 里有两项因为第 1、2 条
是红的。

## 1. 设计门禁 `lint:design` + `baseline --check` 在**基线提交上就红**（K6 遗留，修它在 SH1 地界外）

- 现象（工作树，SH1 改动之外）：
  ```
  $ pnpm -s run lint:design        # = node tools/design/cli.mjs lint --all --fail
  {"type":"violation","file":"packages/dsh-harness/src/client/entry.tsx","line":74,"rule":"no-inline-style-literal","message":"行内样式 padding: 24 写死尺寸",...}
  {"type":"violation","file":"packages/dsh-harness/src/client/entry.tsx","line":81,"rule":"no-inline-style-literal","message":"行内样式 padding: 24 写死尺寸",...}
  {"type":"baseline","status":"increased","baselineTotal":0,"currentTotal":2,...}
  ✖ lint 失败：较基线新增 2 条（1 处）   exit=1

  $ node tools/design/cli.mjs baseline --check
  基线检查：基线 0 条；当前 2 条；新增 2 条（1 处）   exit=1

  $ node tools/design/tokens.mjs audit
  Token 审计通过   exit=0
  ```
  原始日志：`evidence/design-gates.log`。
- 不是 SH1 造成的：那两行来自 `fc2d689 feat(K6): 装配包 dsh-harness 与模块清单生成器`，
  `git status --porcelain packages/dsh-harness/src/client` 在 SH1 前后都是空（这个文件一个字节没动）；
  `design/lint-baseline.json` 是 `{}`，而 K6 的页面里有两个 `style={{ padding: 24 }}`。
- 最小修法（两行，`packages/dsh-harness/src/client/entry.tsx` 的 `PageHost` 加载/失败占位）：
  ① 直接删掉这两处 `style={{ padding: 24 }}`（纯留白，不影响语义）；或
  ② 换成 `style={{ padding: 'var(--sp-4)' }}`（阶梯变量，规则不判行内 `var()` 为写死尺寸 —— 这条
  改法我**没有实测**，因为文件在 SH1 地界外）。改完跑 `pnpm -s run lint:design` 与
  `baseline --check` 必须都退 0（基线是 `{}`，不能靠 `--update` 放宽）。
- 为什么不顺手改：SH1 地界只允许动 `packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`。

## 2. `dsh-harness:verify` 14/15：`tools/harness-manifest/test/bundle.test.mjs` 硬编码旧占位页（K8 返修地界）

- 现象：
  ```
  $ pnpm -s nx run dsh-harness:verify --skip-nx-cache
  ✖ 每个页面各占一个按需块，入口用 require.async 引用且不含页面专有内容
  TypeError: Cannot read properties of undefined (reading 'includes')
      at tools/harness-manifest/test/bundle.test.mjs:61:19
  ℹ tests 15 / pass 14 / fail 1        exit=1
  ```
  `agent:verify` 因此 6/7（`nx-verify` 红，`package dsh-harness — tests=15 · 基线 15 · fail=1`），
  见 `evidence/agent-verify.log` 与 `evidence/verify-targets.log`。
- 根因：`bundle.test.mjs:60-63` 用
  `expectedChunks.find((name) => name.includes('ShellPage'))` 定位外壳页的块，再断言块里有
  `data-harness-page": "shell"` 与 `点击计数`。SH1 把 K6 的占位页换成真正的设计系统页（块名
  `client.DesignSystemPage.js`、标记 `data-harness-page="shell:design-system"`、页里没有「点击计数」
  这种占位按钮），所以它必红；这不是产物错，是断言写死了占位页的内容。
- 最小修法（`tools/harness-manifest/test/bundle.test.mjs`，lead 说 K8 返修正在改这个文件，SH1 没动）：
  1. 块从哪里找：改成从清单推 `const shell = files.get(expectedChunks.find((name) => name.includes('DesignSystemPage')))`，
     或者更稳：从 `loadManifestsStrict(root)` 里找 shell 模块的页面块名，别写死组件名；
  2. 断言改成「每个页面块都带自己的 `data-harness-page="<module>:<key>"` 标记」，可以用
     `for (const module of modules) for (const page of module.pages)` 遍历；
  3. 「入口不含页面专有内容」的两条（`data-harness-counter`、`点击计数`）换成
     `!entry.includes('data-harness-page=')` 这类与具体页面无关的断言（入口只有 label/order/component 元数据）。
- `kernel.test.mjs` **这次是绿的**（6/6）：SH1 没改行 id/行名/路由，也没加模块。

## 3. `libs/dsh-api` 接口清单的行号随源码漂移（重录要写 `libs/dsh-api/**`，地界外）

- 现象：SH1 的 `modules/shell/src/host/index.ts` 变长（注释 + skill 注册），
  `webServer` 的使用位置从第 10 行挪到第 21 行：
  ```
  $ node libs/dsh-api/scripts/inventory.mjs --check
  inventory:check: libs/dsh-api/api-inventory.json: 与源码生成结果不一致，第 406 行
      - 期望:       "line": 10
      + 实际:       "line": 21
  inventory:check: libs/dsh-api/dsh-api.md: 与源码生成结果不一致，第 78 行
      - 期望: ...`modules/shell/src/host/index.ts:10`...
      + 实际: ...`modules/shell/src/host/index.ts:21`...
  inventory:check FAILED   exit=1
  ```
  语义没变（还是 `inject = ['webServer']`，名字与条数都一样，只是行号），但 `dsh-api:verify` 红了，
  于是根 `pnpm verify` 与 `dsh-harness:verify`（`project.json` 的 dependsOn 里有 `dsh-api:verify`）都红。
  `agent:verify` 不含这道 check，所以摘要里只有第 2 条那一个红。
- 最小修法（主会话 / K3）：`node libs/dsh-api/scripts/inventory.mjs --write`，提交
  `libs/dsh-api/{api-inventory.json,dsh-api.md}` 两个文件的 diff（只有两行）。
- 口径建议（M2 收尾统一）：这类「行号漂移」每个模块工作包都会踩一次；接口清单建议只记
  `file` + 名字 + 条数，或者允许 `line` 漂移不判失败（K8 的 BLOCKED §2 是同一个问题的另一面）。

## 4. `module.json` 没有 `skills` 字段 —— 「在清单里登记 skill」做不到（工具地界外）

- 事实：`tools/harness-manifest/module.schema.json` 是 `additionalProperties: false`，`lib.mjs`
  只认 `$schema/id/name/description/hostRows/pages/client`；写 `skills: […]` 会被判「未知识别字段」并
  让 `manifest:check` 红。所以 SH1 的做法是：skill 文件放 `modules/shell/skills/dsh-design/SKILL.md`，
  由宿主行代码（`src/host/skill.ts`）动态 `ctx.inject(['skills'], …)` 注册，测试守住 frontmatter 与
  provider 行为。task brief 的「在 `module.json` 里登记 skill」这一条**没有按字面实现**。
- 要正式登记需要改 `tools/harness-manifest/{module.schema.json,lib.mjs,generate.mjs}`（K6/主会话地界）：
  加 `skills: [{ name, entry }]` → 生成到运行时元数据 + 打包 `files`。
- 连带问题：`packages/dsh-harness` 的 `files` 只有 `lib`、`dist`、`cordis.patch.yml`、`README.md`，
  **模块的 `skills/` 目录不在发布包里**。发布前的 DSH 里 `dsh-design` skill 会注册不出来
  （代码里 `resolveSkillFile()` 返回 null → 静默不注册，不会报错）。这条要在打包口径里补。

## 5. 宿主级换装（`ctx.theme.overrideTokens` + 设置页卡片）在合包模型下接不上（需要设计决定）

- 旧包的「整站换装」走宿主主题服务 `ctx.theme.overrideTokens('dsh-design-system', tokens)`，
  切换卡片注册在 `settings.general.item`；合包后的浏览器入口
  `packages/dsh-harness/src/client/entry.tsx` 只做两件事：读注册表、把页面登记到 `cockpit.page`，
  没有把 `theme` / `settings` 服务透给模块，`module.json` 也没有对应字段。
- SH1 的处理：作用域部分（`.dsh-ds` 的 token + `.ds-*` kit + 三套设计预览）照搬，设计切换卡片
  放到「设计系统」页页头，读写同一个存储键 `dsh-design-system:design`（用户已选主题不丢）；
  宿主 token 映射已经生成好（`@dsh-harness/ui` 的 `HOST_TOKENS`，与旧包逐字节一致），
  等浏览器入口支持「模块声明的宿主服务注入」时直接接上。
- 需要主会话决定：是否给清单加 `client.hostServices`（或类似）并把 `theme` / `settings` 透给页面。
  在此之前 `.dsh-ds` 子树的视觉与旧包一致，但 DSH 自身侧栏/聊天区不再跟着换装（旧包那部分仍在
  `packages/dsh-design-system`，SH5 删除前用户装旧包就还有）。

## 6. 设计检查目前**不覆盖** `libs/ui` 与 `modules/*/src/client/**`

- 事实：`tools/design/lib/contracts.mjs` 的 `FRONTEND_GLOBS` 只匹配 `client.js`、`web/**`、`client/**`、
  `src/client/**`，而 `discoverProjects()` 只遍历 `packages/*`。所以新增的
  `libs/ui/**` 与 `modules/shell/src/client/DesignSystemPage.tsx` **不在** `pnpm lint:design` 的范围里
  （旧包的 `packages/dsh-design-system` 还是 `EXCLUDED_PROJECTS`）。这不是「放松」，是既有的发现范围问题，
  但 M2 后浏览器代码会全搬到 `modules/`，门禁会大面积失效。
- 要扩需要同时：① 改 `tools/design/lib/discover.mjs`（SH1 地界内）；② 改 `design/lint-baseline.json`
  或先清掉存量（`design/lint-baseline.json` 与 `modules/memory` 的骨架页都不在 SH1 地界，后者还有
  `style={{ fontSize: 18 }}` 这类存量违规）。SH1 没动，建议 M2 收尾时统一做并重录基线。

## 7. 旧包与 `libs/ui` 暂时是两份设计数据（SH5 之前）

- `libs/ui/design`、`libs/ui/spec` 是 `packages/dsh-design-system/{design,spec}` 的**逐字节副本**
  （旧包本轮不删，它的 `verify` 与 `tools/design/tokens.mjs` 仍读自己那份，后者硬编码
  `DESIGN_SYSTEM_DIR = packages/dsh-design-system`）。作者侧脚本（`spec validate / gen / lint / baseline`，
  1500 行）也还在旧包。
- 影响：现在改设计（例如加一个组件）要**改两处**才不会漂移；SH5 删旧包时要把 `scripts/spec.mjs`
  搬进 `libs/ui/scripts/` 并把 `tools/design/tokens.mjs` 的 `DESIGN_SYSTEM_DIR` 指到 `libs/ui`。
- SH1 的处理：先不复制 `spec.mjs`（它带 `gen` 会写 `design/tokens.css`、`ui-spec.md`、`model.json`，
  半搬会把生成链拆成两截），只把「运行时要用的产物」搬齐，并在 `libs/ui/README.md` 写明分工。
