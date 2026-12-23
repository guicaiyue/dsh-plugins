# modules/shell（外壳 · 设计系统）

`dsh-harness` 的外壳模块：一行宿主（`harness-shell` / `dsh-harness/shell`）+ 一个页面
（`cockpit.page` key `design-system`，标签「设计系统」，order 5）+ `dsh-design` skill。
SH1 把它从 K6 的空壳改成了真正的设计系统陈列页；设计数据与 `.ds-*` kit 在共享件
`libs/ui`（`@dsh-harness/ui`）。

## 结构

- `module.json`：清单（单一真源；字段见 `tools/harness-manifest/module.schema.json`）。
  行 id `harness-shell` / 行名 `dsh-harness/shell` 保持旧值；页面 key 是旧包的值 `design-system`。
- `src/host/index.ts`：宿主行 —— 匿名信息路由 `/api/harness/shell/info`（M1 装配验证用，
  K6 的 kernel 测试按它断言补丁行装上了）+ 注册 `dsh-design` skill（`src/host/skill.ts`）。
- `src/client/DesignSystemPage.tsx`：驾驶舱「设计系统」页 —— 颜色角色 / 阶梯 / 组件 / 三套设计
  四段陈列（HTML 由 `@dsh-harness/ui` 生成）+ 页头的三张设计切换卡片。
- `skills/dsh-design/SKILL.md`：配套 skill（`name: dsh-design` 不变），教后续页面怎么接设计系统。
- `test/*.test.mjs`：`node --test`，不需要启动 DSH：
  - `shell.module.test.mjs` —— 清单 ↔ 文件 ↔ 装配产物 ↔ K13 页面基线 ↔ K10 契约守卫；
  - `shell.host.test.mjs` —— 宿主信息路由 + skill provider（`parseSkill` / 缺文件 / 没有 inject）；
  - `shell.page.test.mjs` —— 在 `node:vm` 里用 React/document 桩跑**真实浏览器块**
    （`packages/dsh-harness/dist/client.DesignSystemPage.js`，所以 `test` 目标 dependsOn
    `dsh-harness:build`）。
- Nx：`project.json`（项目名 `mod-shell`，`type:module`，只能依赖 `type:shared`）。

## 边界

- 只依赖 `@dsh-harness/ui`（`type:shared`）与 `react`（宿主模块表提供）；不 import 旧插件包
  （`packages/dsh-design-system` 等），不 import 别的模块。
- 页面不自己读写 `localStorage`：当前设计走 `@dsh-harness/ui` 的 `getDesignId` /
  `subscribeDesign` / `setDesignId`，唯一持久化键 `dsh-design-system:design`。
- 宿主行不落盘、不写数据目录；`ctx.effect` 里只注册信息路由。
- 浏览器块按组件文件名拆：`dist/client.DesignSystemPage.js`（改文件名要连清单一起改）。

## 没有搬过来的部分（SH1 范围外）

- 旧包的**宿主级换装** `ctx.theme.overrideTokens('dsh-design-system', tokens)` 与设置页
  「外观主题」三张卡片（`settings.general.item`）：合包后的浏览器入口（`packages/dsh-harness/src/client/entry.tsx`）
  只登记页面、不把 `theme` 服务透给模块。设计切换暂时放在页头（同一份存储键，用户已选主题不丢）。
  `HOST_TOKENS` 已在 `@dsh-harness/ui` 里备好，等浏览器入口支持后接上即可。
- `packages/dsh-harness` 的 `files` 还不含 `modules/*/skills`，所以发布包里暂时没有这份 skill
  （清单/构建工具 `tools/harness-manifest` 的口径，不在 SH1 地界）。

## 命令

```bash
pnpm -s nx run mod-shell:verify          # typecheck + node --test（会先 build dsh-harness 出浏览器块）
pnpm -s nx run dsh-harness:manifest:write # 改 module.json 后重生成装配产物
pnpm -s nx run dsh-harness:manifest:check
pnpm -s nx run dsh-harness:build
```
