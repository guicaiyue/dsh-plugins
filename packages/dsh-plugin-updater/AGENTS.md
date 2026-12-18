# AGENTS.md — dsh-plugin-updater

DSH 插件：在 Plugins 页加「插件升级」标签。Host 读 `pluginManager.listBundles` 和 GitHub Releases，算出每个受管插件的安装来源/版本/最新 Release；更新时把版本化 `.tgz` URL 交给 `pluginManager.installBundle`，不走 npm。

## 硬约束

1. **不自己写 profile**：安装/替换只经 `pluginManager.installBundle`；Host 不读改 `cordis.patch.yml` 或 profile 的 `package.json`。`plugin_updater` 工具与 UI 共用 `lib/updater.js` 的 `state` / `updatePackage`。
2. **更新用版本化 URL**：`<pack>-<version>.tgz` 与旧依赖 spec 不同，内置 manager 才不会被 `already-installed` 挡住（尤其开 HMR 时）。稳定别名 `<pack>.tgz` 不作为安装目标。
3. **本地安装不覆盖**：`sourceKind === 'local'`（`link:` / `file:`）只显示状态，不提供动作；`missing` 才允许重新安装。
4. **缓存与限流**：Host Releases 默认 30 秒 TTL，可在单次请求 `?refresh=1` 强制刷新；错误保留旧缓存并标 `stale`。GitHub token 不返回浏览器。
5. **UI 只用主题 token、类名前缀 `.dsh-pu-`**：不 require Harness Client 包（React 除外），不写 `document.body` 以外的全局；`plugins.tab` 是唯一 UI 落点。
6. **0.3 移除 API 门禁**：不调用 `tools.definitions`、未做特性检测的 `connection.requestRejection` 等；宿主服务通过 `ctx.inject` 可选接入。

## 文件

- `index.js`：Host 入口；注入 `pluginManager`、注册 Fetch 路由与工具。
- `lib/updater.js`：状态计算与安装编排。`lib/releases.js`：GitHub Releases 解析。`lib/versions.js`：SemVer 比较。`lib/config.js`：配置默认值。`lib/http.js`：`/api/plugin-updater/state`。`lib/tool.js`：`plugin_updater` 工具。
- `client/client.js`：`plugins.tab` 的「插件升级」标签页与样式。
- `test/*.mjs`：版本/Release 解析、状态、HTTP 路由、客户端注册与工具参数的离线测试。

## 验证

```bash
node scripts/syntax-check.mjs
node --test "test/*.mjs"
```

改 UI 后除了单测，用真实 DSH profile 打开 Plugins → 插件升级 检查：标签出现、四行状态、刷新按钮、无控制台错误；改动 `lib/tool.js` 后确认 `plugin_updater` 在工具列表里且 `check` 与 `update` 共用服务。
