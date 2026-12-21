# DSH 0.3 兼容说明（2026-12-18）

本文记录七个插件对 DSH 0.3 的适配范围、改动点与验证状态。DSH 0.3 目前只有 RC：

- 验证目标：`0.3.0-rc.3`（npm `latest`）与 `0.3.0-rc.4`（npm `next`）
- Node 要求：`^24.22.3 || >=26.13.1`（DSH 0.3 与七个包的 `engines.node` 一致）
- 兼容策略：对 0.3 的移除/变更 API 做运行时特性检测，同时保留 0.2 路径；`engines.dsh` 写成有界联合范围

| 包                     | `engines.dsh`                              | 0.3 适配改动                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dsh-context-domains`  | `^0.2.2-rc.1 \|\| ^0.3.0-rc.1`             | 前缀 HTTP 路由鉴权：0.3 handler 收 `peer`（WebServer 已准入），0.2 继续调 `connection.requestRejection`，两者都不存在时 fail-closed 401；工具目录改用 `tools.getAll(scope)`（0.2 回退 `tools.definitions`，捕获 `TOOL_REGISTRY_UNAVAILABLE` 并如实标 `toolsAvailable:false`）；客户端几何测量跳过 `display:contents` 的 slot 工厂包装层；compaction 接管加防御（engine 无 config 时跳过）。 |
| `dsh-archify-projects` | `^0.2.2-rc.1 \|\| ^0.3.0-rc.1`             | 两个 preset 的 `tool-fs` 显式 `applyPatch:false`、`readImage:false`（0.3 起 `applyPatch` 默认继承 `edit`，会多暴露 apply_patch）；shared baseline externals 按 0.3 模块表核对（static 3 + ui-react 5 + slots/primitives/dockkit 3，列表不变）；`hasSessionService` 改为健康检查时惰性探测，避免插件早于 `sessionController`/`agents` 激活时误报。                                           |
| `dsh-horon`            | `^0.2.1-rc.2 \|\| ^0.3.0-rc.1`             | 宿主控制台路由在 0.3 接收 `peer`；没有 `peer` 且无 `requestRejection` 时 fail-closed 401；`host-smoke` 增加 0.3 形状用例；`scripts/verify.mjs` 的 `npm` 调用兼容 Windows（`.cmd` + shell）。                                                                                                                                                                                                |
| `dsh-cockpit`          | `^0.2.2-rc.1 \|\| ^0.3.0-rc.1`             | 新包：纯 Client 统一驾驶舱，声明 `cockpit.page` keyed 子插槽；无 Host 服务、无构建步骤；在 DSH 0.3.0-rc.1 临时 profile 实测集成 Horon / Archify / 凭证库 / 插件更新页面切换。                                                                                                                                                                                                     |
| `dsh-leftpanel`        | `^0.1.0 \|\| ^0.2.2-rc.1 \|\| ^0.3.0-rc.1` | 补 `engines.dsh` 与 Node 范围；0.3 侧栏仍是 `nav > div.panelEntry > button` 结构，现有两代结构适配继续适用；已在真实 0.3 rc.3 Web UI 验证注入的「集合」行与面板投影。                                                                                                                                                                                                                       |
| `dsh-design-system` | `^0.3.0-rc.1` | 新包：把 cosyee 的设计系统搬进插件页面（`.dsh-ds` 作用域 + 三套设计 + `.ds-*` 组件），Client 注册 `cockpit.page` 陈列页、Host 注册 `dsh-design` skill；无构建步骤，`client/client.js` 由 `scripts/build.mjs` 生成。 |
| `dsh-plugin-updater`   | `^0.3.0-rc.1`                              | 新包（仅支持 0.3）：Host 通过 `ctx.inject` 接入 `pluginManager`，在 Connection 认证栅栏内注册 `/api/plugin-updater/state`；Client 注册 `cockpit.page` 的「插件更新」页面，更新按钮直接调用 `pluginManager.installBundle` 安装版本化 GitHub Release tarball；支持手动/自动刷新与 `plugin-manager/changed` 事件。                                             |
| `dsh-credentials-vaultwarden` | `^0.3.0-rc.1`                       | 新包（仅支持 0.3）：Vaultwarden 凭证 provider。bundle patch 禁用内置 `credentials` 行并插入本插件行；Host 注册 `ctx.credentials`（`@deepseek-ai/*` 仅写 `peerDependencies` 供 DSH linked 解析）；Client 向 `dsh-cockpit` 的 `cockpit.page` 注册「凭证库」页面（不再注册 `sidebar.panellist` / `main` / `settings.section`；连接设置集中在页内弹窗）；页面区分用户凭证（`Agent Credentials` + Secure Note + 文本 `value`/`description`，旧 ref 自动迁移）与只读插件私有状态；提供 owner 栅栏下的凭证列表/reveal/CRUD 与私有状态摘要路由。已在临时 DSH profile 用 HTTPS mock Vaultwarden 完成启动、迁移、路由与页面渲染实测。 |

统一门禁：`pnpm run check:dsh-compat`（Nx target `workspace-tools:dsh-compat`）检查所有插件包的 `engines.dsh` 覆盖 `0.3.0-rc.3` / `0.3.0-rc.4`、`engines.node` 覆盖 `24.22.3` / `26.13.1`、`engines.dsh` 不会无界匹配到 `0.4.0`，并静态扫描未做特性检测的已移除 API（`connection.requestRejection`、`tools.definitions`、`ReactDOM.render`、`findDOMNode`）。

## 已做的运行验证

- DSH `0.3.0-rc.3` 装到 `/tmp/dsh-rc3`，在独立 `DSH_HOME=/tmp/dsh-home-03` 建临时 web profile，用 `link:` 安装四个包；`dsh --profile web --dump-config` 成功组合（四个包无版本拒绝）。
- 启动临时 Web 服务并用认证 cookie 验证：
  - `GET /context-domains/api/health` 200；`GET /context-domains/api/catalog` 返回 37 个 tool、`toolsAvailable:true`；未认证请求 401；`snapshot` 的 compaction `engines=5`、`degraded=[]`。
  - `GET /dsh-horon/_dsh/status` 200（鉴权后），未认证 401。
  - `GET /dsh-archify-projects/health` 200，`hasSessionService:true`，预设 `applyPatch:false` / `readImage:false` 已进入组合配置。
  - `GET /api/left-panel/state` 200。
- 浏览器加载真实 0.3 rc.3 Web UI：无控制台错误；左侧注入「集合」行并采集到所有面板条目；`.cdx-bar` 坐标为 `top:40, height:34, left:280, width:1346`，与 0.3 的 display:contents slot 包装层兼容（旧代码会测得 0 而退化为内联）。
- `dsh-plugin-updater`：临时 DSH 0.3.0-rc.1 profile 中，驾驶舱「插件更新」页面渲染正常，6 个受管插件的状态与刷新可用；`/api/plugin-updater/state` 鉴权后 200、未认证 401。更新动作现在直接调用 `pluginManager.installBundle` 安装版本化 Release tarball，尚未在真实 Release 更新上实测。
- `dsh-credentials-vaultwarden` 0.1.0：包级 `verify` / `pack-check` 通过；在临时 DSH profile 中做过组合验证（禁用内置 `credentials` 行并挂载新 provider），未安装进真实 profile。另在 `dsh-dev` 容器升级到 DSH 0.3.0-rc.4 后，用临时 `DSH_HOME` + 打包 tgz + HTTPS mock Vaultwarden 复测：无激活警告，状态路由 GET/POST 200、未认证 401，client 模块注册，真实 Vaultwarden 只读登录/同步通过。
- 2026-12-19 页面功能复测：本机 web profile 已通过 `link:` 安装（旧加载版本，未重启）；另起临时 DSH profile（0.3.0-rc.1）+ HTTPS mock Vaultwarden 验证：无激活警告；旧 2 refs + 2 records 启动时迁移（`credentialFormatVersion:1`，旧 ref 软删除，私有 records 保持）；凭证 CRUD/reveal/只读/私有状态只读路由均 200，未认证 401；headless Chrome 实测左侧「凭证库」独立页面与「凭证」「插件私有状态」标签页渲染正常。

## 尚未验证 / 风险

- DSH 0.3.0 尚无正式版；RC.4 只做了版本范围与 API 静态核对，未另起完整 Web 运行。
- archify 的完整出图流程需要可用 LLM 凭据与模型路由，本次只验证了插件加载、HTTP 健康与工具配置，未在临时 profile 里实际生成图。
- DSH 0.2 路径由单测与特性检测保留，但本次未再启动 0.2 真机回归；发布前若需承诺旧版兼容，应再用 0.2.x 跑一次。
- 0.3 的 PTC 预设下 `tools.getAll` 只返回程序入口（`run_code`）；这是宿主语义，context-domains 的成员级 tool 治理在该模式下只覆盖根入口，实际 PTC 调用应由 preset/guard 层兜底。
- `dsh-credentials-vaultwarden` 新页面/新映射：真实 Vaultwarden 写入与私有状态旧 `DSH record:` 命名迁移未在本轮执行；页面仅做了 headless Chrome 浅色桌面宽度实测，深色/窄屏/键盘未做真实浏览器实测（客户端自检覆盖）；64 KiB value 上限仅在 mock 上验证。
