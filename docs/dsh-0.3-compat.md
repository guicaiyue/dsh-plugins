# DSH 0.3 兼容说明（2026-12-18）

本文记录本仓库插件对 DSH 0.3 的适配范围、改动点与验证状态。SH5 删掉旧 `dsh-cockpit` / `dsh-leftpanel` /
`dsh-design-system`（并入 `dsh-harness` + `modules/shell` + `libs/ui`）；OLD3 又删掉已搬进模块的
`dsh-context-domains` / `dsh-archify-projects` / `dsh-plugin-updater`（并入 `dsh-harness` 的
`context-domains` / `archify` / `distribution` 模块）；CR2 删掉 `dsh-credentials-vaultwarden`
（宿主与「凭证库」页并入 `modules/credentials`）；ME4 删掉最后一个旧包 `dsh-horon`
（宿主与六页并入 `modules/memory`）。DSH 0.3 目前只有 RC：

- 验证目标：`0.3.0-rc.3`（npm `latest`）与 `0.3.0-rc.4`（npm `next`）
- Node 要求：**本仓只支持 Node 26.15.1+，Node 24 不再作为验收目标**（用户 2026-12-24 定：只用当前正式版，
  27 还是 alpha）。`.nvmrc` = `26.15.1`，根 `package.json` 与 `packages/dsh-harness/package.json` 的
  `engines.node` = `>=26.15.1`。上游 DSH 0.3 仍写 `^24.22.3 || >=26.13.1`，本仓不再为 Node 24 双跑：
  Node 24 下 `node --test <目录>` 直接报 `Cannot find module`，九个验证目标里七个红（G3 复核
  `evidence/ci24-all.log`）。移动端发布包 `dsh-mobile-plugin`（原保留上游区间
  `^24.22.3 || >=26.13.1`）已在 M4 从本仓移出（旧仓停在合并前快照 `870edc60`；M4 迁移分支 `m4/mobile-back` 未推 origin，2026-12-26 已删），不在本仓的 `engines.node` 验收范围里。
- 兼容策略：对 0.3 的移除/变更 API 做运行时特性检测，同时保留 0.2 路径；`engines.dsh` 写成有界联合范围

| 包                     | `engines.dsh`                              | 0.3 适配改动                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ~~`dsh-context-domains`~~ | 已并入 `dsh-harness` | 旧包 OLD3 删除；对应模块 `modules/context-domains`（同一引擎区间 `^0.2.2-rc.1 \|\| ^0.3.0-rc.1`）。0.3 适配随模块保留：前缀 HTTP 路由在 0.3 收 `peer`、0.2 走 `requestRejection`、都没有则 fail-closed 401；工具目录用 `tools.getAll(scope)`；客户端几何跳过 `display:contents` slot 包装层；compaction 接管加防御。 |
| ~~`dsh-archify-projects`~~ | 已并入 `dsh-harness` | 旧包 OLD3 删除；对应模块 `modules/archify`（同一引擎区间 `^0.2.2-rc.1 \|\| ^0.3.0-rc.1`）。0.3 适配随模块保留：两个 preset 的 `tool-fs` 显式 `applyPatch:false` / `readImage:false`；shared baseline externals 按 0.3 模块表核对；`hasSessionService` 惰性探测。 |
| ~~`dsh-horon`~~        | 已并入 `dsh-harness`                       | 旧包 ME4 删除；对应模块 `modules/memory`（同一引擎区间 `^0.2.1-rc.2 \|\| ^0.3.0-rc.1`）。0.3 适配随模块保留：宿主控制台路由在 0.3 接收 `peer`；没有 `peer` 且无 `requestRejection` 时 fail-closed 401（见 `modules/memory/src/host/index.ts`）；`host-smoke` 的 0.3 形状用例随测试搬进 `modules/memory/test/`；`scripts/verify.mjs` 的 `npm` 兼容随旧包删除。 |
| `dsh-harness`          | `^0.3.0-rc.1`                              | 装配包（SH5 起承接旧 `dsh-cockpit` / `dsh-leftpanel` / `dsh-design-system` 三个外壳包的能力）：一个 `dsh.bundle.patch` 把所有模块的宿主行插进去（`dsh-harness` 根行 + 各模块宿主行，见 `modules/*/module.json`），一个浏览器入口（`dsh-harness/client`）把页面登记进驾驶舱。驾驶舱（纯 Client、`cockpit.page` keyed 子插槽、无 Host 服务）、左侧面板（`sidebar.panellist` 投影 / 集合行）与「设计系统」陈列页在 `modules/shell`；设计数据、`.ds-*` kit 与 `dsh-design` skill 在 `libs/ui` 与 `modules/shell`。0.3 侧栏仍是 `nav > div.panelEntry > button` 结构，两代结构适配继续适用；已在隔离 DSH 0.3.0-rc.1 实测集成 Horon / Archify / 凭证库 / 插件更新页面切换与 12 页基线（ME3 加审核/解剖两页后）。 |
| ~~`dsh-plugin-updater`~~ | 已并入 `dsh-harness` | 旧包 OLD3 删除；对应模块 `modules/distribution`（`^0.3.0-rc.1`）。0.3 适配随模块保留：Host 经 `ctx.inject` 接 `pluginManager`、在认证栅栏内注册 `/api/plugin-updater/state`；**范围已收成只更新本合包**（受管清单只有 `dsh-harness`，更新走版本化 GitHub Release tarball）。 |
| ~~`dsh-credentials-vaultwarden`~~ | 已并入 `dsh-harness` | 旧包 CR2 删除；对应模块 `modules/credentials`（`^0.3.0-rc.1`）。宿主与「凭证库」页都搬进模块：常开门面行 `harness-credentials` 占住 `credentials` 服务名（`ctx.provide`），按行配置切后端——默认 `local`（DSH 内置 `LocalCredentialProvider`，`$DSH_HOME/.credentials.yaml`）；`backend` 默认 `local`，显式 `backend: vaultwarden` 且 `serverUrl`/`account`/`password` 三字段齐全才切 Vaultwarden（状态目录 `$DSH_HOME/state/credentials-vaultwarden/`，旧 `.credentials.yaml` 只读迁移）；页面 key `credentials-vaultwarden`（order 30，选择器 `.dsh-cv-page`），路由前缀 `/api/credentials-vaultwarden`；页面区分用户凭证（`Agent Credentials` + Secure Note + 文本 `value`/`description`，旧 ref 自动迁移）与只读插件私有状态。旧包阶段已在临时 DSH profile 用 HTTPS mock Vaultwarden 完成启动、迁移、路由与页面渲染实测。 |

统一门禁：`pnpm run check:dsh-compat`（Nx target `workspace-tools:dsh-compat`）检查所有插件包的 `engines.dsh` 覆盖 `0.3.0-rc.3` / `0.3.0-rc.4`、`engines.node` 接受本仓唯一验收版本 `26.15.1`、`engines.dsh` 不会无界匹配到 `0.4.0`，并静态扫描未做特性检测的已移除 API（`connection.requestRejection`、`tools.definitions`、`ReactDOM.render`、`findDOMNode`）。

## 已做的运行验证

- DSH `0.3.0-rc.3` 装到 `/tmp/dsh-rc3`，在独立 `DSH_HOME=/tmp/dsh-home-03` 建临时 web profile，用 `link:` 安装四个包；`dsh --profile web --dump-config` 成功组合（四个包无版本拒绝）。
- 启动临时 Web 服务并用认证 cookie 验证：
  - `GET /context-domains/api/health` 200；`GET /context-domains/api/catalog` 返回 37 个 tool、`toolsAvailable:true`；未认证请求 401；`snapshot` 的 compaction `engines=5`、`degraded=[]`。
  - `GET /dsh-horon/_dsh/status` 200（鉴权后），未认证 401。
  - `GET /dsh-archify-projects/health` 200，`hasSessionService:true`，预设 `applyPatch:false` / `readImage:false` 已进入组合配置。
  - `GET /api/left-panel/state` 200。
- 浏览器加载真实 0.3 rc.3 Web UI：无控制台错误；左侧注入「集合」行并采集到所有面板条目；`.cdx-bar` 坐标为 `top:40, height:34, left:280, width:1346`，与 0.3 的 display:contents slot 包装层兼容（旧代码会测得 0 而退化为内联）。
- `dsh-plugin-updater`（现模块 `modules/distribution`）：临时 DSH 0.3.0-rc.1 profile 中，驾驶舱「插件更新」页面渲染正常，6 个受管插件的状态与刷新可用；`/api/plugin-updater/state` 鉴权后 200、未认证 401。更新动作直接调用 `pluginManager.installBundle` 安装版本化 Release tarball，尚未在真实 Release 更新上实测。**现范围只做自更新（受管清单只有 `dsh-harness`），上面是旧包实测记录。**
- `dsh-credentials-vaultwarden` 0.1.0（旧包，CR2 已删；现宿主与页面在 `modules/credentials`）：包级 `verify` / `pack-check` 通过；在临时 DSH profile 中做过组合验证（禁用内置 `credentials` 行并挂载新 provider），未安装进真实 profile。另在 `dsh-dev` 容器升级到 DSH 0.3.0-rc.4 后，用临时 `DSH_HOME` + 打包 tgz + HTTPS mock Vaultwarden 复测：无激活警告，状态路由 GET/POST 200、未认证 401，client 模块注册，真实 Vaultwarden 只读登录/同步通过。
- 2026-12-19 页面功能复测：本机 web profile 已通过 `link:` 安装（旧加载版本，未重启）；另起临时 DSH profile（0.3.0-rc.1）+ HTTPS mock Vaultwarden 验证：无激活警告；旧 2 refs + 2 records 启动时迁移（`credentialFormatVersion:1`，旧 ref 软删除，私有 records 保持）；凭证 CRUD/reveal/只读/私有状态只读路由均 200，未认证 401；headless Chrome 实测左侧「凭证库」独立页面与「凭证」「插件私有状态」标签页渲染正常。

## 打包形态（R1，2026-12）

`dsh-harness` 版本 `0.1.0`，只走 GitHub Release（标签 `dsh-harness-v<version>`；资产
`dsh-harness-<version>.tgz`（更新安装目标）+ `dsh-harness.tgz`（稳定别名）+ `SHA256SUMS.txt`），
不做市场条目、不发 npm（`release.yml` 无 npm publish / 市场步骤）。

构建产物：`lib/index.js` + `lib/modules/<id>/<subpath>.js`（7 个宿主行入口）+ `lib/chunks/*` +
`lib/modules/<id>/assets/**`（187 个模块资产：仓库内 115 = memory 8（`console_api.py`/`graph.py`/`dsh_gateway.py`/
`horon.lock.json`/`requirements.lock.txt`/`env.example`/`tag_plugins`/`horon-project`）+ archify `skills/archify` 106 +
shell `skills/dsh-design` 1，另 72 为发布生成物 `horon-src/` 与 `skills/`）+ `dist/client.js` + 12 个页面块；
`npm pack` 的 tarball 共 255 个文件。
不收 `locale/{en,zh}.json`（安装形态按包 `exports` 读不到，运行文案走构建内联字典，是死资产）。宿主资产定位候选以「源码树 → 仓库内构建产物 → 安装包内
`lib/modules/<id>/assets/`」顺序查找（`import.meta.url` 向上）。

验证（本地可复跑，命令见 `tools/release/` 与 `packages/dsh-harness/README.md`）：
`release:pack` 的资产清单比对；npm 布局探针（tarball 解到临时 `node_modules/dsh-harness/`）32 PASS；
tarball 用 `dsh plugin --profile web add <tgz>` 真实装进全新隔离 DSH（端口 13233、`iso-r1`）90 PASS：
8 行 ACTIVE、`activeModules` 6 个模块、驾驶舱 12 页、`/context-domains/api/health` 的
`/health.version` = `0.1.0`、`/api/plugin-updater/state` 的 `installedVersion` = `0.1.0`、0 条未预期 console
错误（K13 白名单 `allowedFailures` 为空）。`horon-src/` 与 `skills/` 自 H1 起随包（由 `assemble-horon` 从锁定
commit 生成，见根 README「记忆模块的发布状态」）。

## 迁移与发布演练（R2/R3，2026-12）

面向用户的迁移步骤（卸旧八包 → 改用户层补丁 → 装 `dsh-harness` → 验证 → 回退）在
[`docs/migration-from-eight-plugins.md`](migration-from-eight-plugins.md)。本地演练（不连真 GitHub、
不碰 `~/.dsh`，隔离目录 `iso-r2/`、端口 13245–13247）：

- **迁移演练** `pnpm -s release:migration-check`（`tools/release/check-migration.mjs`）：从 `main` 只读
  `git archive` 出旧八包（archify 现构建 `tsdown`+`tsc`；旧 credentials 的 `yaml` 依赖由工作树
  `node_modules` 提供），装进全新隔离 profile，造 `left-panel.json` / `context-domains/state.json`
  （技能预设）/ `dsh-archify-projects/projects.json` + 工作区 / `~/.horon/horon.db`（真 SQLite）/
  `.credentials.yaml`（旧 ref）+ `state/credentials-vaultwarden/state.json`；起旧 DSH（本地假
  Vaultwarden + 旧 credentials 行配置 + 旧 updater `apiBase: http://127.0.0.1:9`）断言旧服务与
  **旧 10 页**起来；按文档卸八包、改补丁到 `harness-credentials`/`harness-distribution`、装
  `dsh-harness-0.1.0.tgz`；断言 **8 行 ACTIVE / 6 模块 / 12 页逐个打开**、旧数据原样被新模块读到
  （left-panel hidden+selectedId、技能预设、archify 项目、`~/.horon` + `horon.db`、Vaultwarden 里
  旧 ref 迁移的凭证与 legacy yaml 哈希不变）、同一浏览器 profile 的 `storage.horon.theme` 保留、
  旧行 id 不再出现。**32 PASS / 0 FAIL**；反向验证 `--reverse left-panel` 删掉旧数据 → D1 断言红
  （脚本把「预期红命中」记通过）。
- **发布演练** `pnpm -s release:drill`（`tools/release/check-release-drill.mjs`）：本地桩只在
  127.0.0.1，按 GitHub Release 路径形状提供 `dsh-harness-0.1.0.tgz`/`dsh-harness.tgz` 与 0.2.0 tarball
  （临时把 `package.json` 版本改 0.2.0 重打再还原），另给 mock GitHub Releases API。
  - 演练 A：全新隔离 DSH `dsh plugin --profile web add <release-url>` 装 0.1.0，起 DSH 核
    `/health.version`；再以 `K13_PACKAGE_SOURCE=<release-url>` 跑 K13 整包页面测试（**17 passed**、
    12 页全开）。`start-dsh.mjs` 新增 `K13_PACKAGE_SOURCE`（tarball 绝对路径或 http(s) URL）：
    设了就不现构建、改成 `plugin add <来源>`；**默认（空）行为不变**。
  - 演练 B：`harness-distribution` 的 `apiBase` 指向 mock API。mock 500 → 状态 200 + `stale` +
    `github-releases` 错误、更新请求干净失败、页面不崩；资产版本号改坏（Release 说 0.2.0、内容是
    0.1.0）→ 更新失败、仍是 0.1.0；资产 404 → 更新失败；还原成真 0.2.0 → `POST /api/plugin-updater/update`
    装成 0.2.0；重启后 `installedVersion`/`/health.version` 都是 0.2.0、8 行 6 模块、12 页全开。
  - **修了一个真 bug**：DSH 的 `pluginManager.installBundle` 不 reject，而是把可预期拒绝折成结果
    （`{ application: 'failed', error: { code, diagnostic } }`）。`modules/distribution` 之前只看
    resolve，会把「资产版本对不上 / 下载 404」也报成 `updated`；现在 `installFailureOf()` 按结果判
    失败（`application: 'applied'` 带 `error` 的旧透出行为保留），补了 1 条回归测试（mod-distribution
    49 → 50）。
  - K13 的用户层补丁现在把 updater `apiBase` 钉到 `http://127.0.0.1:9`（测试装配；产品默认仍是
    `https://api.github.com`），页面打开时不查真 GitHub。

## 尚未验证 / 风险

- DSH 0.3.0 尚无正式版；RC.4 只做了版本范围与 API 静态核对，未另起完整 Web 运行。
- archify 的完整出图流程需要可用 LLM 凭据与模型路由，本次只验证了插件加载、HTTP 健康与工具配置，未在临时 profile 里实际生成图。
- DSH 0.2 路径由单测与特性检测保留，但本次未再启动 0.2 真机回归；发布前若需承诺旧版兼容，应再用 0.2.x 跑一次。
- 0.3 的 PTC 预设下 `tools.getAll` 只返回程序入口（`run_code`）；这是宿主语义，context-domains 的成员级 tool 治理在该模式下只覆盖根入口，实际 PTC 调用应由 preset/guard 层兜底。
- `modules/credentials`（旧 `dsh-credentials-vaultwarden`，CR2 起旧包已删）新页面/新映射：真实 Vaultwarden 写入与私有状态旧 `DSH record:` 命名迁移未在本轮执行；页面仅做了 headless Chrome 浅色桌面宽度实测，深色/窄屏/键盘未做真实浏览器实测（客户端自检覆盖）；64 KiB value 上限仅在 mock 上验证。
