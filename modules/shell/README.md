# modules/shell（外壳 · 驾驶舱 + 设计系统）

`dsh-harness` 的外壳模块：一行宿主（`harness-shell` / `dsh-harness/shell`）+ 一个页面
（`cockpit.page` key `design-system`，标签「设计系统」，order 5）+ `dsh-design` skill +
**驾驶舱**（侧栏入口 `cockpit` + 标签页，页面清单来自各模块 `module.json` 的 `pages`）。
设计数据与 `.ds-*` kit 在共享件 `libs/ui`（`@dsh-harness/ui`）。

## 结构

- `module.json`：清单（单一真源；字段见 `tools/harness-manifest/module.schema.json`）。
  行 id `harness-shell` / 行名 `dsh-harness/shell` 保持旧值；页面 key 是旧包的值 `design-system`；
  `client.inject` 是 `slots` + `locale`（驾驶舱注册中英文案）。
- `src/host/index.ts`：宿主行 —— 匿名信息路由 `/api/harness/shell/info`（M1 装配验证用，
  K6 的 kernel 测试按它断言补丁行装上了）+ 注册 `dsh-design` skill（`src/host/skill.ts`）。
- `src/client/install.ts`：**模块的浏览器贡献入口**（约定 `modules/<id>/src/client/install.ts`
  导出 `install(ctx)`）。构建期由 `packages/dsh-harness/tsdown.client.config.mjs` 的虚拟模块
  `virtual:harness-client-modules` 静态收进唯一浏览器入口 `dist/client.js`，入口按生成的
  `MODULES` 顺序调用。为什么不走 `pages`：清单的每个页面会拆成一个按需块，而驾驶舱是
  页面容器（自己声明 `cockpit.page` 子插槽），必须随入口加载。
- `src/client/cockpit/`：驾驶舱（搬自旧包 `packages/dsh-cockpit/client.js`，按职责拆开）
  - `constants.ts`：对外标识（`cockpit` / `cockpit.page` / `dsh-cockpit:active`，K10 冻结）；
  - `pages.ts`：页面清单的纯逻辑 —— 模块清单 + 活跃模块 → 标签栏页面（order 升序、同 order 按 key 升序；排序跨语言环境稳定，不依赖 `localeCompare` 对中文标签的排序）；「活跃模块 → 页面」的遍历用共享内核的 `activePagesOf`；
  - `registry.ts`：驾驶舱侧的状态机（`createCockpitSources`）与页面标题查找；注册表载荷的解析（`readActiveModules` / `readRootActive` / `readModules`）与读取（`fetchRegistryPayload`）在共享内核 `@dsh-harness/kernel/browser`（`libs/kernel/src/registry-payload.ts`），入口与驾驶舱共用同一份实现；
  - `store.ts`：可订阅快照（`loading` / `ready` / `error`，内容去重）；
  - `CockpitPanel.tsx` / `PanelIcon.tsx`：面板与侧栏图标（DOM 与旧包一致：`.dwc-root` /
    `.dwc-tabs` / `.dwc-tab` / `.dwc-content` / `.dwc-empty`，K13 入口选择器描述的就是这套）；
  - `messages.ts` / `styles.ts`：中英文案与样式；`install.ts`：装进宿主客户端。
- `src/client/DesignSystemPage.tsx`：驾驶舱「设计系统」页 —— 颜色角色 / 阶梯 / 组件 / 三套设计
  四段陈列（HTML 由 `@dsh-harness/ui` 生成）+ 页头的三张设计切换卡片。
- `skills/dsh-design/SKILL.md`：配套 skill（`name: dsh-design` 不变）。
- `test/*.test.mjs`：`node --test`，不需要启动 DSH：
  - `shell.module.test.mjs` —— 清单 ↔ 文件 ↔ 装配产物 ↔ K13 页面基线 ↔ K10 契约守卫；
  - `shell.host.test.mjs` —— 宿主信息路由 + skill provider；
  - `shell.page.test.mjs` —— 设计系统页的真实浏览器块（`dist/client.DesignSystemPage.js`）；
  - `shell.cockpit.test.mjs` —— 驾驶舱：页面清单来自模块清单 / 关行后标签消失 / 当前页 /
    locale / 卸载清理（跑真实入口 `dist/client.js`）。
- Nx：`project.json`（项目名 `mod-shell`，`type:module`，只能依赖 `type:shared`）。

## 页面清单从哪里来（SH2 的改动）

旧包靠运行时字符串插槽 `cockpit.page` 收集页面：谁登记了带 `key` 的条目，谁出现在标签栏。
现在清单来自**模块清单**：根行的匿名路由 `/api/harness/registry` 带回生成的 `MODULES`
（各 `modules/<id>/module.json` 的 `pages`）与 `activeModules`，驾驶舱据此算标签栏：

- 只显示活跃模块的页面（行被 `disabled` 或 fiber 非 ACTIVE 就不在 `activeModules` 里）；
- 根行不活跃（`rootActive:false`，`libs/kernel` 的语义）时一页都不显示；
- 页面 key / 标签 / 顺序仍来自 `module.json`（对现役十二个页面保持不变：K10 / K13 冻结）；
- 组件仍由 `dsh-harness` 的浏览器入口登记进 `cockpit.page`（按需块），驾驶舱按当前页的
  `key` 让宿主 `renderSlot` 渲染；清单说页面在、组件还没到时显示一条可读占位。

## 边界

- 只依赖 `@dsh-harness/ui`、`@dsh-harness/kernel/browser`（`type:shared`）与 `react`
  （宿主模块表提供）；不 import 旧插件包，不 import 别的模块。
- 浏览器代码不读写 `left-panel.json`；驾驶舱唯一持久化键是 `dsh-cockpit:active`，
  设计系统的唯一持久化键是 `dsh-design-system:design`（都在契约守卫里冻结）。
- 宿主行不落盘、不写数据目录；`ctx.effect` 里只注册信息路由与 skill。

## 没有搬过来的部分（后续包）

- 旧包的**宿主级换装** `ctx.theme.overrideTokens(...)` 与设置页「外观主题」卡片：合包后的
  浏览器入口没有把 `theme` / `settings` 透给模块（SH1 的 BLOCKED §5）。
- 驾驶舱的页面标签是清单里的单个字符串（`module.json` 的 `label`），不再随 locale 变；
  驾驶舱自己的界面文案仍走 `ctx.locale`（zh / en）。多语言页面标签需要清单支持。
- 入口与驾驶舱读同一份注册表（`no-store` 的小 JSON）：F1b 起走共享内核的 `fetchRegistryPayload`，同一路径的并发读取只发一次请求；载荷解析与「活跃模块 → 页面」的遍历也在共享内核，两个消费者不再各抄一份。

## 命令

```bash
pnpm -s nx run mod-shell:verify           # typecheck + node --test（会先 build dsh-harness 出浏览器块）
pnpm -s nx run dsh-harness:manifest:write # 改 module.json 后重生成装配产物
pnpm -s nx run dsh-harness:manifest:check
pnpm -s nx run dsh-harness:build
```
