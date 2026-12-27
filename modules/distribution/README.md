# modules/distribution（分发）

旧包 `packages/dsh-plugin-updater` 的合包版：驾驶舱「插件更新」页 + 宿主行 `harness-distribution`。
**只做自更新**——受管清单只有本合包 `dsh-harness` 一个条目；「不更新自己」的旧规则已删除。

- 清单：`module.json`（单一真源）
  - 宿主行：id `harness-distribution`，行名 `dsh-harness/distribution`，入口 `src/host/index.ts`
  - 页面：`cockpit.page` key `plugin-updater`，标签「插件更新」，order 40，组件 `src/client/PluginUpdaterPage.tsx`
- 宿主行（`src/host/`）
  - `index.ts`：`name = 'harness-distribution'`、`inject = []`；可选接入 `pluginManager` / `connection` / `tools`
  - `config.ts`：`DEFAULT_MANAGED = [SELF_ENTRY]`（`{ dir: 'dsh-harness', name: 'dsh-harness', pack: 'dsh-harness' }`）；
    profile 里旧的 `managed` 列表按迁移规则**忽略非本包条目并 warn**，认得出的本包条目归一化成固定值
  - `updater.ts`：状态计算（缓存 30s TTL、304 续期、失败保留旧缓存标 `stale`）与安装编排；
    更新只经 `pluginManager.installBundle(assetUrl, { enabled, expected })`，装版本化 Release tarball
  - `http.ts`：认证 Fetch 路由
    - `GET/POST /api/plugin-updater/state`（**冻结**）：状态读写；`?refresh=1` / `{refresh:true}` 强制刷新
    - `POST /api/plugin-updater/update`（本轮新增）：body `{ name?, all?, refresh? }`，供新架构页面触发安装
  - `tool.ts`：agent 工具 `plugin_updater`（**冻结**名与参数 `action`/`name`/`all`/`refresh`）
- 浏览器（`src/client/`）
  - `PluginUpdaterPage.tsx`：页面组件（读状态 + 触发更新 + 安装状态提示；无 props，文案走 `translate.ts`）
  - `UpdaterItem.tsx`：单行卡片（共享 `Card` + `Badge` + `Button`）；`view.ts`：纯展示逻辑；
    `api.ts`：Host 路由调用；`styles.ts`：页面布局样式（`.dsh-pu-*` 只剩布局与响应式；按钮/卡片/徽标/
    空态/加载/错误条的皮肤来自 `@dsh-harness/ui-react`）
  - 没有 `install.ts`（模块不贡献非页面浏览器代码）：页面组件用 `@dsh-harness/ui-react` 的共享组件，
    **不引 kernel**。tsdown 把两页（插件更新 + 凭证库）共用的 ui-react 拆成同目录共享块
    `client.src.js`：页面块 `client.PluginUpdaterPage.js` 只 require 宿主模块表（`react` /
    `react/jsx-runtime`）与这个兄弟块（`deps: ['./client.src.js']`），共享块自己去 require
    宿主表里的 `react-dom` / `@deepseek-ai/dsh-client-ui-primitives`；两处都不内联第二份 React。
    DSH 浏览器模块表按 `deps` 加载共享块（3080 实测见 `docs/plan/design-system/PILOT.md`）；
    `tools/harness-manifest` 的产物检查与 `packages/dsh-harness/test/entry.test.mjs` 的假加载器
    对共享块放行（页面块由 `require.async` 替换、共享块自己也 require react）。
- 共享（`src/shared/`）：`constants.ts`（冻结常量）、`versions.ts`、`releases.ts`、`sources.ts`、
  `messages.ts`（中英文案，50 键 = 旧 48 + 新 2；不再注册 locale）、`types.ts`

## 冻结面

| 标识 | 值 |
| --- | --- |
| 状态路由 | `/api/plugin-updater/state`（GET/POST，响应 `{ ok, value: state }`） |
| 工具 | `plugin_updater`（`check` / `update`，`name` / `all` / `refresh`） |
| 页面 | `cockpit.page` key `plugin-updater`、标签「插件更新」、order 40 |
| Release 资产 | `dsh-harness-<version>.tgz`（安装目标）与 `dsh-harness.tgz`（稳定别名）；发版标签只发 `dsh-harness-v<version>`（`releases.ts` 仍兼容 `dsh-harness-latest` 标签解析，但 R1 起 workflow 不再创建它） |

`pluginUpdater` **不再是 locale 命名空间**：旧包在 client `apply` 里注册过，新页面不注册（模块页面拿不到 ctx，
见 `BLOCKED.md`）；`src/shared/messages.ts` 的键只是页面内部文案键（50 键，测试钉死，改动要同步测试与本文）。

## 假 Release 实测

`test/release-e2e.test.mjs` 起本地 `http` 服务同时充当 GitHub Releases API 与下载源（不连真网）：

1. **检查**：`GET /repos/guicaiyue/dsh-plugins/releases` → 解析最新 `dsh-harness-0.2.0.tgz`
   （跳过草稿 0.3.0、预发布 0.2.1-rc.1 与 `dsh-leftpanel` 的 Release）；
2. **安装**：假 `pluginManager.installBundle` 真下载资产 URL、校验 sha256 与解压后的 name/version、
   写回临时安装目录；断言版本化 URL 与资产命名；
3. **反向**：资产 404 → `download failed: HTTP 404`；资产内容被换 → `checksum mismatch`；安装目录不落文件；
   还原成正常资产后同一调用变绿。

## 配置口径

- 受管清单只有 `dsh-harness`（`SELF_ENTRY`），`apiBase` 默认指向真 GitHub（`https://api.github.com`）；
  在没网的检查环境里，门禁脚本（K13 / `check-isolated` / `check-tarball-install`）用用户层补丁把 `apiBase`
  钉到 `http://127.0.0.1:9`，这是**测试装配**，不是产品默认。默认装配下打开「插件更新」页会真发一次
  Releases 查询（无网/限流时降级 `stale`，仍 200）。
- 更新只在显式动作（`POST /api/plugin-updater/update`）时安装新版本；检查/状态是只读的。
- **`installBundle` 的结果要判失败**（R3 演练 B 修）：DSH 的 `pluginManager.installBundle` 不 reject，
  而是把可预期拒绝折成 `{ application: 'failed', error: { code, diagnostic } }`。`updatePackage` 用
  `installFailureOf(result)` 把它转成 `install failed (<code>): …`，否则「资产版本对不上 / 下载 404」会被
  报成 `updated`。`application: 'applied'` 的结果（即使带旧 `error` 字段）照旧原样透出。
  R3 演练（`pnpm -s release:drill`）用 mock GitHub API 覆盖：500 降级（stale 不崩）、资产版本坏 →
  `install failed (unexpected-package)`、资产 404 → `install failed (operation-error)`、还原后装成 0.2.0。

## 怎么改

```bash
pnpm -s nx run dsh-harness:manifest:write   # 改 module.json 后重生成装配产物
pnpm -s nx run mod-distribution:verify      # 类型检查 + 本模块测试（node --test，不起 DSH）
pnpm -s nx run dsh-harness:build            # 构建宿主行入口与页面按需块
pnpm -s nx run mod-distribution:lint:design # 设计门禁
```
