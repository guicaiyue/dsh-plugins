# SH1 · 进度（最终）

工作包：SH1（外壳 · 设计系统）。分支 `wp/sh1`，工作树 `/home/xirizhi/work/worktrees/dsh-plugins/sh1`。
基线：`refactor/harness` 的 `f843ff6`（M1 + K8 检查合入；`pnpm agent:verify` 当时 7/7、10 包 1021）。

## 提交

| 提交 | 内容 |
| --- | --- |
| `149b125` | **搬** —— `libs/ui`（Nx `ui` / `@dsh-harness/ui` / `type:shared` / 零运行时依赖）：设计数据、kit、samples、schema、生成脚本、`src/store.ts`、`test/*.test.ts` |
| （本文件所在提交） | **改** —— `modules/shell` 换成真正的设计系统页（页面 key `design-system`、标签「设计系统」、order 5）、宿主行保留匿名信息路由 + 注册 `dsh-design` skill、`skills/dsh-design/` 搬进来、`project.json` 补 `verify`、新增 3 个测试文件；`libs/ui/spec/gallery.css`（.dsg-* 陈列页外壳样式，从旧包 client 模板抽出来）+ 生成物加 `PAGE_CSS`；worklog |

## 做过什么

1. **读懂现状**：M2-RULES / SH1 任务书 / 旧包 `packages/dsh-design-system`（`index.js`、
   `src/client.js`、`scripts/build.mjs`、`test/*`、`skills/dsh-design`）/ 装配链（`module.json` →
   `generate.mjs` → `cordis.patch.yml` + `exports/files` + `src/generated/modules.ts` → tsdown `lib/` + `dist/`）/
   设计门禁三件 / K6 与 K8 的 worklog 与检查结论。
2. **搬（`149b125`）**
   - `libs/ui/design`、`libs/ui/spec`：ui-spec、三套设计、active、dsh-map、kit.css、samples、schema **原样**搬入。
   - `libs/ui/scripts/build.mjs`：旧包 `scripts/build.mjs` 的 token / kit / gallery 生成逻辑；
     产物改成 `src/generated/design-data.ts`（`DESIGN_ACTIVE` / `DESIGN_META` / `HOST_TOKENS` /
     `DESIGN_CSS` / `GALLERY_HTML` / `PAGE_CSS`），带 `--check` 新鲜度门（`ui:styles:check`）。
   - **逐字节核对**：生成出来的 `DESIGN_CSS`（114103 B）、`GALLERY_HTML`（63393 B）、
     `DESIGN_META`、`HOST_TOKENS` 与旧包 `client/client.js` 里对应常量**完全一致**（脚本见下）。
   - `src/store.ts`：当前设计 id 的读写（唯一持久化键 `dsh-design-system:design`、非法值回退、
     沙箱存储仍可切、`html[data-ds-design]`、订阅/取消订阅、`resetDesignState`）。
   - `test/data.test.ts`（7 条）+ `test/store.test.ts`（6 条）：从旧包 `test/client.mjs`、
     `test/design-switch.test.mjs` 搬语义并**加严**（旧包 grep bundle；现在逐值比对 `design/*.json`、
     kit 全文、陈列页四段、新鲜度）。
3. **改（本提交）**
   - `modules/shell/module.json`：页面 key `harness-shell` → `design-system`、标签 `设计系统`、
     order `5`、组件 `src/client/DesignSystemPage.tsx`；**宿主行 id `harness-shell` / 行名
     `dsh-harness/shell` 不动**（K6 的 kernel 测试与契约守卫按它断言）。
   - `src/client/DesignSystemPage.tsx`：搬旧包 `DesignPage`（四段陈列 + 页头当前主题），
     加三张设计切换卡片（旧包在 `settings.general.item`，合包后页面拿不到设置槽位）；样式与
     订阅都在 effect 里、各自清理（M0 V1 可重入）；不自己碰 `localStorage`。
   - `src/host/index.ts` + `src/host/skill.ts`：信息路由不变；新增 `dsh-design` skill provider
     （动态 `ctx.inject(['skills'], …)`，候选路径兼容源码树与构建产物，缺文件静默不注册）。
   - `skills/dsh-design/SKILL.md`：`name: dsh-design` 不变，正文改写成合包后的位置与命令。
   - `project.json`：加 `test`（`node --test modules/shell/test`，dependsOn `dsh-harness:build`）与
     `verify`（noop → typecheck + test）；`tsconfig.json` 补 `types: ["node"]` +
     `allowImportingTsExtensions`（宿主半边读 SKILL.md 需要 node 类型，`.ts` 后缀导入与 kernel 同风格）。
   - 测试 3 个文件 15 条：
     - `shell.module.test.mjs`（5）：清单 ↔ 文件 ↔ 装配产物 ↔ **K13 页面基线** ↔ **K10 契约守卫**；
     - `shell.host.test.mjs`（4）：信息路由 + skill provider（list/get/缺文件/没有 inject/坏 frontmatter）；
     - `shell.page.test.mjs`（6）：在 `node:vm` 里用最小 document/localStorage/React/jsx-runtime 桩
       跑**真实浏览器块** `dist/client.DesignSystemPage.js` —— 根元素与 K13 选择器、四段陈列、
       三张卡片选中态、样式注入与卸载移除、切换写存储与通知、深浅色。
4. **装配**：`manifest:write` → `manifest:check` → `dsh-harness:build`（`dist 入口 client.js + 块
   client.DesignSystemPage.js, client.MemoryPage.js；页面 2 个，require.async 2 处`）。
5. **验收**：见 `RESULT.md`（含反向验证红→绿两段、证据在 `evidence/`）。
6. **旧包没动**：`packages/dsh-design-system` 在 SH5 之前保持原样（本轮不删）。

## 没做的事 / 卡在哪

全部记在 `BLOCKED.md`。两条影响验收的：

- `pnpm -s run lint:design` 与 `baseline --check` 在**基线提交 `f843ff6` 上就红**
  （`packages/dsh-harness/src/client/entry.tsx` 两处 `style={{ padding: 24 }}`，K6 的 `fc2d689` 引入）。
- `dsh-harness:verify` 14/15：`tools/harness-manifest/test/bundle.test.mjs:61` 硬编码
  `ShellPage` / `点击计数` / `data-harness-page="shell"`（K8 返修正在改这个文件，lead 说别动）。

## 小噪音（不阻塞）

- `node --test modules/shell/test` 里 import `src/host/*.ts` 会打一条 `MODULE_TYPELESS_PACKAGE_JSON`
  warning（模块按约定不写 `package.json`，Node 重解析成 ESM）。测试仍 15/15 通过。
