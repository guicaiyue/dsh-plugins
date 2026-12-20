# @xirizhi/dsh-plugin-updater

DeepSeek Harness（DSH）插件：在 **驾驶舱** 新增「插件更新」页面，用来检查和更新本仓库的其它插件。

升级不走 npm 注册表：它读取 [`guicaiyue/dsh-plugins`](https://github.com/guicaiyue/dsh-plugins) 的 GitHub Releases，
把目标版本对应的版本化 `.tgz`（`<asset>-<version>.tgz`）交给宿主已有的 `pluginManager.installBundle`。
安装完成后，profile 的依赖会指向该 Release 资源 URL，后续更新继续走 GitHub Releases。

## 默认管理的插件

| 目录                          | 包名                                   |
| ----------------------------- | -------------------------------------- |
| `dsh-leftpanel`               | `@xirizhi/dsh-leftpanel`               |
| `dsh-context-domains`         | `dsh-context-domains`                  |
| `dsh-archify-projects`        | `dsh-archify-projects`                 |
| `dsh-horon`                   | `dsh-horon`                            |
| `dsh-cockpit`                 | `dsh-cockpit`                          |
| `dsh-credentials-vaultwarden` | `@xirizhi/dsh-credentials-vaultwarden` |

本插件自身不在默认列表里，避免在更新自己的请求中途被 HMR 重载；可以先用 GitHub Release 手动装一次，或在配置里把它加进 `managed`。

## 装法

从 GitHub Release 稳定别名安装（推荐，不经过 npm）：

```bash
dsh plugin --profile web add https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-plugin-updater-latest/dsh-plugin-updater.tgz
```

仓库刚发版、npm 还没同步时也可以用版本化地址：

```bash
dsh plugin --profile web add https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-plugin-updater-v0.1.2/dsh-plugin-updater-0.1.2.tgz
```

本地开发装源码目录：

```bash
dsh plugin --profile web add link:/absolute/path/to/dsh-plugins/packages/dsh-plugin-updater
```

## 使用

打开 DSH 的 **驾驶舱**，选择 **插件更新** 页面：

- 每行显示插件名、当前已安装版本、最新 Release 版本、当前依赖来源（npm / GitHub Release / 本地路径等）；
- 有更新时出现 **更新到 x.y.z**，点击后直接调用 `pluginManager.installBundle` 安装版本化 Release tarball，页面内显示安装状态；
- 未安装的插件显示 **安装 x.y.z**；本地 `link:` / `file:` 路径安装不会被覆盖，只显示状态和详情入口；
- 页面打开时检查一次，之后每 5 分钟自动检查；切回标签页或主机发出 `plugin-manager/changed` 时也会刷新；
- 右上角 **检查更新** 强制重新查询 GitHub API（短 TTL 缓存默认 30 秒）。

另外注册一个 agent 工具 `plugin_updater`，与界面共用同一套状态和安装逻辑：

```json
{"action": "check"}
{"action": "update", "name": "dsh-leftpanel"}
{"action": "update", "all": true}
```

## 更新源与数据流

1. **Host** 调用 `pluginManager.listBundles({ names })` 读取已安装版本与依赖来源；
2. Host 请求 `GET https://api.github.com/repos/guicaiyue/dsh-plugins/releases?per_page=100`，解析：
   - 版本化标签 `<dir>-v<version>` 的 `<asset>-<version>.tgz`；
   - 稳定别名标签 `<dir>-latest` 里的版本化资源名；
   - 默认跳过 prerelease（配置 `allowPrerelease: true` 可打开）；
3. **Client** 通过认证后的 Host Fetch 路由 `GET/POST /api/plugin-updater/state` 读取状态（`?refresh=1` 或 `{"refresh":true}` 强制刷新）；
4. 点击更新时 Client 调 `pluginManager.installBundle(assetUrl, { enabled: true })`，成功后 `plugin-manager/changed` 会触发列表刷新；页面内显示安装中/完成/失败状态。

Host 路由注册在 Connection 的 Fetch 路由表里，只有当前 Host 的已认证页面/请求能访问；没有 `connection` 或 `pluginManager` 时插件不抛错，只是在页面上报告不可用。

## 配置

默认不需要配置；需要在 profile 的 `cordis.patch.yml` 覆盖这一行时可用：

```yaml
- id: dsh-plugin-updater
  name: '@xirizhi/dsh-plugin-updater'
  config:
    repo: guicaiyue/dsh-plugins
    apiBase: https://api.github.com
    cacheTtlMs: 30000
    timeoutMs: 15000
    allowPrerelease: false
    # GitHub 未认证 API 每小时 60 次；需要更高额度时从环境变量 GITHUB_TOKEN / GH_TOKEN 读取，
    # 也可在这里显式配置（不要提交到仓库）。本插件不把 token 返回给浏览器。
    # githubToken: github_pat_...
    # managed:
    #   - { dir: dsh-leftpanel, name: '@xirizhi/dsh-leftpanel', pack: dsh-leftpanel }
```

配置项：

- `repo`：GitHub `owner/name`，默认 `guicaiyue/dsh-plugins`；
- `apiBase`：GitHub API 根地址，默认 `https://api.github.com`（测试可指向本地 mock）；
- `cacheTtlMs`：Host Releases 缓存毫秒数，默认 30000；
- `timeoutMs`：GitHub API 超时，默认 15000；
- `allowPrerelease`：是否接受带 `-rc` 等后缀的版本，默认 `false`；
- `githubToken`：可选，默认读 `GITHUB_TOKEN` / `GH_TOKEN`；
- `managed`：可覆盖默认的六个目录/包名/资源前缀，每项 `{ dir, name, pack }`。

## 前提与限制

- **需要已经发布的 GitHub Release**：每个插件要有一条 `<dir>-v<version>` 版本化 Release，或 `<dir>-latest` 稳定别名 Release 且带 `<pack>-<version>.tgz` 资产；没有 Release 的插件在页面上显示「尚未发布」。
- 走 DSH 自带插件管理服务，所以需要 `0.3.0-rc.1` 及以上的 profile 运行环境；无 `pluginManager` 的宿主只显示状态，不提供安装。
- 更新已有插件时使用新版本的版本化 URL，因此不会触发 `already-installed`；如果已安装来源是 npm，更新成功后 profile 依赖会切换成 GitHub Release URL。
- 未认证 GitHub API 有 60 次/小时限制；超过后页面保留上次结果并显示错误提示，配置 `GITHUB_TOKEN` 可提高额度。
- 本地 `link:` / `file:` 安装不会被覆盖；需要改回 Release 版本时，先在 Plugins 的已安装页卸载或改依赖来源。

## 开发

```bash
node --check index.js && node --check client/client.js
node --test "test/*.mjs"
node scripts/syntax-check.mjs
```

Host 纯逻辑在 `lib/versions.js`、`lib/config.js`、`lib/releases.js`、`lib/updater.js`，不依赖 DSH 包即可单测；`index.js` 只做服务注入和路由装配。
