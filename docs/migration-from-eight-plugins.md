# 从八个旧插件迁移到 `dsh-harness`

**一句话：卸掉旧的八个，装上这一个（`dsh-harness`）。数据不搬——同路径同文件，新模块原样读。**

适用对象：profile 里装过下面八个旧插件的人。迁移后只剩一个装配包 `dsh-harness`（内含
`modules/{shell,context-domains,archify,distribution,memory,credentials}` 六个模块、8 条宿主行、12 个驾驶舱页面）。

| 旧包（npm 名） | 旧行 id | 新装配里对应的行 |
| --- | --- | --- |
| `dsh-cockpit` | `dsh-cockpit` | 根行 `dsh-harness`（唯一浏览器模块）+ `modules/shell` 驾驶舱 |
| `@xirizhi/dsh-leftpanel` | `left-panel` | `harness-leftpanel`（`dsh-harness/leftpanel`，`modules/shell`） |
| `dsh-design-system` | `dsh-design-system` | `harness-shell`（`dsh-harness/shell`，`modules/shell` + `libs/ui`） |
| `dsh-context-domains` | `context-domains` | `harness-context`（`dsh-harness/context-domains`） |
| `dsh-archify-projects` | `dsh-archify-projects` | `harness-archify`（`dsh-harness/archify`） |
| `@xirizhi/dsh-plugin-updater` | `dsh-plugin-updater` | `harness-distribution`（`dsh-harness/distribution`） |
| `dsh-horon` | `dsh-horon` | `harness-memory`（`dsh-harness/memory`） |
| `@xirizhi/dsh-credentials-vaultwarden` | `credentials-vaultwarden` | `harness-credentials`（`dsh-harness/credentials`，常开门面行） |

> 新装配一共 8 条 ACTIVE 行：根行 `dsh-harness` + `harness-shell` / `harness-leftpanel` /
> `harness-context` / `harness-archify` / `harness-distribution` / `harness-memory` / `harness-credentials`。

## 迁移步骤（照着做）

```bash
# 0) 先停掉正在跑的 DSH（下面改 profile 时别让它热加载半套装配）。
#    可选备份：cp -a "$DSH_HOME/profiles/web" "$DSH_HOME/profiles/web.bak-$(date +%Y%m%d)"

# 1) 卸掉旧的八个（顺序无所谓；一次 remove 多个也行）。
for pkg in \
  dsh-cockpit @xirizhi/dsh-leftpanel dsh-design-system dsh-context-domains \
  dsh-archify-projects @xirizhi/dsh-plugin-updater dsh-horon \
  @xirizhi/dsh-credentials-vaultwarden; do
  dsh plugin --profile web remove "$pkg"
done

# 2) 改 profile 用户层补丁 cordis.patch.yml（见下一节），把旧行配置改到新行：
#    $DSH_HOME/profiles/web/cordis.patch.yml

# 3) 装上这一个 dsh-harness（只走 GitHub Release；标签 dsh-harness-v<version> 下的稳定别名）。
dsh plugin --profile web add \
  https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-harness-v0.1.0/dsh-harness.tgz
# 或者本地 tarball：
#   pnpm -s release:pack
#   dsh plugin --profile web add "$PWD/build/release/dsh-harness-0.1.0.tgz"

# 4) 起 DSH（与平时一样），打开驾驶舱确认 12 页都在。
```

**顺序不能反**：旧包与新包会注册同前缀路由（`/dsh-horon`、`/context-domains/api`、
`/dsh-archify-projects`、`/api/left-panel/state`、`/api/plugin-updater`、`/api/credentials-vaultwarden` 等），
同时装着会 `duplicate prefix route`，DSH 直接起不来。先卸完八个，再装新的。

## 用户层补丁怎么改

profile 的用户层补丁（`$DSH_HOME/profiles/web/cordis.patch.yml`）按**行 id** 覆盖配置。旧行 id 与新行 id
不同，所以要改行 id 与 `name`：

### 凭证：旧 `credentials-vaultwarden` → 新 `harness-credentials`

旧（Vaultwarden 用旧包时通常配过这三项）：

```yaml
- id: credentials-vaultwarden
  name: '@xirizhi/dsh-credentials-vaultwarden'
  config:
    serverUrl: https://vault.example.com
    account: you@example.com
    password: <明文密码>
```

新（门面行，**`backend` 默认是 `local`**；要保留 Vaultwarden 数据必须显式写 `backend: vaultwarden`）：

```yaml
- id: harness-credentials
  name: dsh-harness/credentials
  config:
    backend: vaultwarden
    serverUrl: https://vault.example.com
    account: you@example.com
    password: <明文密码>
```

- **内置 `credentials` 行不用手动关**：`modules/credentials` 的 `disableRows` 已让装配包的 bundle 补丁
  （`dsh-harness/cordis.patch.yml` 顶层）停用 `@deepseek-ai/dsh-credentials-local`。用户层**不要**再写
  `- id: credentials ... disabled: true`。
- 不想要 Vaultwarden？把整段凭证配置删掉即可，门面行默认 `backend: local`（DSH 内置
  `LocalCredentialProvider`，读 `$DSH_HOME/.credentials.yaml`）。
- 回退到内置 provider 的正确姿势是：改 `backend: local`（或删字段）立即回内置 local；**卸载整个
  `dsh-harness`** 则 bundle 补丁失效、内置 `credentials` 行恢复启用。**只停用 `harness-credentials` 这一行**
  （bundle 补丁仍在停内置行）会没有任何凭证 provider。
- `password` 明文写在 profile 文件里，`dsh --dump-config` 可见（旧包同样）。

### 更新器：旧 `dsh-plugin-updater` → 新 `harness-distribution`

旧行的 `managed` 列表（八个兄弟插件）不再使用：新分发模块**只更新 `dsh-harness` 自己**，旧列表里的
非本包条目会被忽略并打 warning，认得出的本包条目归一化成固定值。用户层只需保留想覆盖的字段：

```yaml
- id: harness-distribution
  name: dsh-harness/distribution
  config:
    apiBase: https://api.github.com   # 默认就是真 GitHub，可不写；内网/演练时可指本地 mock
```

### 其它旧行

- 旧 `dsh-cockpit` / `left-panel` / `dsh-design-system` / `context-domains` / `dsh-archify-projects` /
  `dsh-horon` 的用户层条目（如果有）：**删掉**或把 `id`/`name` 换到上表的新行。旧 `dsh-horon` 的
  `config`（`dataDir`/`proxy`/`hooks`/`skills` 等）原样搬到 `harness-memory` 的 `config` 下。
- 旧行上的 `disabled: true` 不会自动跑到新行：想关哪个模块，就在**新行 id** 上写 `disabled: true`
  （根行 `dsh-harness` 关掉会让整个浏览器模块消失、页面全没）。
- 若你曾在中间版本里把 `harness-memory` 写成 `disabled: true`（当时它是可选行），**删掉那条**：
  现在 `harness-memory` 是记忆模块的宿主行，关掉就没有 Horon 六页与 `horon` 工具了。
- 旧 `credentials` / `dsh-cockpit` 等**旧行 `config` 里的默认值**（如旧 `dsh-horon` 的 `hooks: true`）
  没有自动搬运；按需在新行补。

## 旧开关与手工绑定（`state.json` 里的 `disabledPlugins` / `providerPlugins`）

旧插件的「技能」页把「我关掉过哪个插件」记在 `$DSH_HOME/context-domains/state.json` 里
（`disabledPlugins`，每条是 `{provider, entryId, moduleName, at, pending?}`），把「provider 名对不上
插件行时用户手工指的绑定」记在 `providerPlugins`（`provider → entryId`）。**这两个字段的格式冻结**，
所以换新装配后旧记录还能读；但**旧记录里的 provider 与 entryId 是旧行 id**，新装配的行 id 全换了，
读的时候要按别名解析（`modules/context-domains/src/host/legacy.ts`）。

### 别名表（旧 provider / 旧行 id → 新行 id）

| 旧 provider（旧行 id） | 新行 id | 新行名（`entryId` = `include:<行 id>`） |
| --- | --- | --- |
| `dsh-cockpit` | `harness-shell` | `dsh-harness/shell` |
| `dsh-design-system` | `harness-shell` | `dsh-harness/shell` |
| `left-panel` | `harness-leftpanel` | `dsh-harness/leftpanel` |
| `context-domains` | `harness-context` | `dsh-harness/context` |
| `dsh-archify-projects` | `harness-archify` | `dsh-harness/archify` |
| `dsh-plugin-updater` | `harness-distribution` | `dsh-harness/distribution` |
| `dsh-horon` | `harness-memory` | `dsh-harness/memory` |
| `credentials-vaultwarden` | `harness-credentials` | `dsh-harness/credentials` |

规则（`GET /context-domains/api/catalog` 读到旧记录时执行，**有变化就按原格式原子写回**）：

1. **能解析且新行真的在插件列表里** → 视为新记录（`provider` / `entryId` / `moduleName` 都换成新值，
   `at` 保留）。例：`{provider:'dsh-horon', entryId:'include:dsh-horon'}` → `{provider:'harness-memory',
   entryId:'include:harness-memory', moduleName:'dsh-harness/memory'}`；`providerPlugins` 的键与值一起换。
2. **解析不到**（新行不在插件列表里，或插件管理器不可见）→ **原样保留**，并在 `/catalog` 的
   `warnings` 里给一条 `{provider, code, reason, target}`；不静默丢、不猜。
3. **已有新行记录**（例如上次迁移写回的）时，旧记录直接丢掉，不会留两条指向同一行的。

### 冲突：`dsh-cockpit` 与 `dsh-design-system` 都映射到 `harness-shell`

新装配里驾驶舱与设计系统是**同一条行**，旧装配里是两个独立插件，所以「只关了一个」的情况无法一一对应：

| 旧状态 | 迁移结果 | 页面提示 |
| --- | --- | --- |
| 两个都关 | 合并成**一条** `harness-shell` 记录（`at` 取较晚的） | `warnings` 里一条 `legacy-shell-merged` |
| 只关设计系统 | **保留原 `dsh-design-system` 记录不迁移**（可回退），**不写** `harness-shell` | `conflicts` 里一条 `legacy-design-system-without-row`：「该旧开关在新装配里没有独立行，驾驶舱不会被自动关闭」 |
| 只关驾驶舱 | 迁成一条 `harness-shell` 记录（整个驾驶舱连同设计系统页关掉） | `warnings` 里一条 `legacy-cockpit-merged`（关掉会一起关） |

**绝不因为单独关设计系统就禁用整个驾驶舱**：那种情况下页面上只留一条旧记录与冲突提示，
点开关就是恢复。反向地，`POST /context-domains/api/plugins/toggle` 直接对 `dsh-design-system` 发
`enabled: false` 会被拒（`409 legacy-shell-conflict`）——按旧语义关它不等于关掉整个驾驶舱，
这个决定不替用户做。

页面（驾驶舱「技能」页）把 `conflicts` 摆在列表上方（`.cdx-warn`，走设计系统的告警色 token；
文案 zh/en 按 `<html lang>` 选），`warnings` 用普通 `cdx-note` 显示。

### 恢复 / 重启 / 回退

- **恢复**（点开关 = `POST /plugins/toggle {enabled: true}`）：旧 provider 与新行**都能用**——
  入参里的旧 provider/旧 entryId 会解析到新行再交给插件管理器，成功后**清掉对应记录**
  （按旧 provider 与解析后的新 provider 一起找同一条记录，找不到才写）。
- **重启后保持**：迁移结果写在 `state.json` 里，重启不会把旧记录「回迁」；原来关着的新行在重启后
  真的停了（`listPlugins` 里 `enabled=false`），记录从「待重启」变成「已关闭」。
- **回退（卸新装旧）**：`state.json` 里新写入的 `harness-*` 记录**不主动删**——旧装配按旧 provider
  读记录，遇到不认识的 `harness-*` 行原样保留、不报错（旧代码的 `disabledPlugins` 只用于画「已关闭」
  列表）；旧开关（含保留不迁移的 `dsh-design-system`）仍是原记录，直接可操作。回退步骤见文末「回退办法」。

### `profile` 的 `disabled` 与 `state.json` 的优先级

两者管的不是同一件事，别混：

| 位置 | 决定什么 | 谁写 |
| --- | --- | --- |
| profile 的 `cordis.patch.yml`（`- id: <行 id> … disabled: true`） | **这一行加载不加载**（进程级；改完要重启） | 用户手改，或「技能」页点开关时由插件管理器写入 |
| `state.json` 的 `disabledPlugins` | 本插件**记着「是我关的」**（页面据此画「已关闭」、给恢复入口） | `modules/context-domains` |

**profile 优先**：`state.json` 只说「这个开关被本插件关过」，真正让行不加载的是 profile 的 `disabled`。
所以「恢复」时若 profile 里有更高优先级（用户层 / bundle 层）的 `disabled: true`，插件管理器会回
`overridden`，接口如实回 `409 plugin-toggle-overridden`，页面上不会假装成功。

## 数据在哪、为什么不用搬

旧包到新模块的数据路径**逐条冻结**（`tools/contract-guard/identifiers.json`），新代码读写同一份文件：

| 数据 | 冻结路径 | 新归谁读 |
| --- | --- | --- |
| 左侧面板隐藏集 / 集合选中项 | `$DSH_HOME/left-panel.json` | `modules/shell`（`/api/left-panel/state`） |
| 技能 / 插件开关、预设、会话选择、压缩阈值、工作区默认 Preset | `$DSH_HOME/context-domains/state.json`（v8；旧 v7 文档照常读入） | `modules/context-domains`（`/context-domains/api/*`） |
| Archify 项目台账与工作区 | `$DSH_HOME/dsh-archify-projects/`（`projects.json` + `workspace/`） | `modules/archify`（`/dsh-archify-projects/*`） |
| Horon 记忆数据库与运行时 | `~/.horon/`（`config.dataDir` 可覆盖） | `modules/memory`（`/dsh-horon/_dsh/*`、`/dsh-horon/api/*`） |
| 凭证插件私有状态 | `$DSH_HOME/state/credentials-vaultwarden/state.json` | `modules/credentials`（vaultwarden 后端） |
| 旧 DSH 本地凭证文件（只读） | `$DSH_HOME/.credentials.yaml` | `local` 后端（DSH 内置 provider）/ vaultwarden 后端只读迁移 |

浏览器侧 localStorage 键也冻结（`tools/contract-guard/identifiers.json` 的 `storage.*` id 与值）：
`dsh-cockpit:active`（`storage.cockpit.active`，驾驶舱当前页 key）、`dsh-leftpanel:hidden` /
`dsh-leftpanel:collection`（`storage.left-panel.*`）、`dsh-design-system:design`
（`storage.design-system.design`）、`horon:theme`（`storage.horon.theme`）、`archify-theme` /
`archify-motion` / `archify-rail-collapsed` / `archify-rail-placement`（`storage.archify.*`）。
迁移不改键名，浏览器里已有的偏好继续生效。

**为什么不用搬**：新模块就是旧代码搬进来改写的，存储格式、路由、页面 key、skill 名、工具名全都保持
不变。所以**不需要导出/导入、不需要改数据文件**；迁移演练（见 `tools/release/check-migration.mjs`）
在隔离 DSH 里从旧八包起、按本文步骤迁移，断言 `left-panel.json` / `state.json` / `projects.json` /
`horon.db` / 凭证数据与 localStorage 全部原样可读。

## 迁移后会看到的变化

- **驾驶舱页面从 10 页变 12 页**：旧八包时期的 10 页（设计系统、架构建模、Horon 记忆/图谱/配置/维护、
  凭证库、技能、技能预设、插件更新）都在；新增 **审核**（key `horon-review`）与 **解剖**
  （key `horon-dissection`）两页（Horon 审核/解剖进驾驶舱）。页面 key / 标签 / 顺序沿用旧基线。
- **页面宿主变了**：12 页全部来自 `dsh-harness` 的模块清单（宿主包装 `data-plugin="dsh-harness"`）；
  旧插件包里那套「各包各自注册 `cockpit.page`」的页面没了（双来源机制仍在，给独立插件用）。
- **凭证默认 `backend: local`**：不写 `backend: vaultwarden` 就不会连 Vaultwarden；旧
  `credentials-vaultwarden` 行配置必须迁到 `harness-credentials` 才继续用 Vaultwarden。
- **更新器只更新自己**：旧 `dsh-plugin-updater` 管理八个兄弟插件；新 `harness-distribution` 受管清单
  只有 `dsh-harness` 一个条目，`apiBase` 默认仍是真 GitHub（`https://api.github.com`）。
- **Horon 运行时随包**：数据目录 `~/.horon` 不动。上游 Horon 的 Python 源码与手册**随 `dsh-harness`
  的 tarball 一起发**（`lib/modules/memory/assets/horon-src/` 与 `assets/skills/`，发布流水线按
  `modules/memory/horon.lock.json` 的锁定 commit 组装），所以**不需要另装 `dsh-horon`，也不需要克隆
  Horon**。首次使用只需一次网络准备：`uv` 拉 Python 3.12 + 按 `requirements.lock.txt` 装依赖（之后直
  spawn 本地 `frontend/cli.py`，没有常驻服务）。本机已有 uv / Python 时可以用 `HORON_UV=<uv 路径>`
  或 `HORON_PYTHON=<解释器>` 指定，跳过下载（见 `modules/memory/README.md`）。
- **旧静态控制台已删**：`/dsh-horon/` 现在返回 **404**；控制台里的审核/解剖/图谱/维护都进了驾驶舱
  （六个 Horon 页面），它们走 `/dsh-horon/_dsh/*` 与 `/dsh-horon/api/*`，接口语义不变。
- **三个模型服务外发默认关闭（E1 → F1a → G1）**：旧行为是写 `when_to_read` 时嵌入钩子、维护页
  `suggest_name` / `audit --concept`、网关带 `--jev` 题的旧传感器都会往 OpenRouter 发请求（**没配 key
  也发**，失败只被吞成 warning 或按正则单独点火）。现在 profile 行默认
  `embeddingMode: off` / `namerMode: off` / `jevMode: off`：插件把子进程对应服务的地址钉到非网络
  scheme（`off://embedding.invalid` / `off://namer.invalid` / `off://jev.invalid`，不建 socket、
  不经宿主代理）、清空各自 `HORON_*_API_KEY` 与 `OPENROUTER_API_KEY`，并合并回环 `no_proxy`；本地读写
  照常。要真的用某个服务就显式配 `<svc>Mode: remote`（key 走 DSH credentials 的
  `HORON_<SVC>_API_KEY` 或配置里的 `*ApiKey`；本地服务可把 `HORON_<SVC>_BASE_URL` 指到
  `http://127.0.0.1:<port>`，key 可空）。`GET /dsh-horon/_dsh/status` 的
  `outbound: { embedding, namer, jev }`（保留旧 `embedding` 字段）如实显示
  `{ mode, configured, degraded, lastError, suppressed }`。对应服务关闭时维护页直接给出「已关闭（默认）：
  未发送」而不 spawn；带 `--jev` 题的传感器在 Jev 关闭时不做语义判定、**也不会被按正则单独放行**
  （显式提示，不静默扩大触发范围）。详见 `modules/memory/README.md` 的「三模型服务外发策略（G1）」。
- **发行方式**：只走 GitHub Release（标签 `dsh-harness-v<version>`；资产
  `dsh-harness-<version>.tgz` + 稳定别名 `dsh-harness.tgz` + `SHA256SUMS.txt`）；旧包的市场条目停更、
  不发 npm，`dsh plugin … add npm:...` 的旧安装方式不再适用。

## 验证迁移结果

迁移后起 DSH，逐条核对（演练里的断言就是这些）：

```bash
# 8 条行 ACTIVE、6 个模块（带会话 cookie 打匿名注册表路由；或直接看 dsh --dump-config）
#   GET http://127.0.0.1:<port>/api/harness/registry
# 版本路由与更新器版本：
#   GET /context-domains/api/health        → value.version = 0.1.0
#   GET /api/plugin-updater/state          → packages[0].installedVersion = 0.1.0
# 旧数据（带会话 cookie）：
#   GET /api/left-panel/state              → hidden / collection 还是你的
#   GET /context-domains/api/presets       → 技能预设还在
#   GET /dsh-archify-projects/projects     → 项目还在
#   GET /dsh-horon/_dsh/status             → dataDir 还是 ~/.horon
#   GET /api/credentials-vaultwarden/state → backend=vaultwarden 时 state=ready、凭证计数还在
```

启动日志不应有 `did not activate` / `has been registered`；驾驶舱 12 个标签（顺序/标签/运行期 key
与 `packages/dsh-harness/tests/pages/baseline.json` 一致），逐页打开无未预期 console error / 4xx/5xx。

本地演练（不连真 GitHub、不碰 `~/.dsh`，隔离目录在 `/home/xirizhi/work/tmp/...`）：

```bash
pnpm -s release:migration-check     # 旧八包 → 新包迁移演练（13245 / iso-r2/migration）
pnpm -s release:drill               # 发布演练 A（按 Release 地址装 + K13 全过）+ B（mock GitHub API 升 0.2.0）
```

## 回退办法

数据同路径，回退**不丢数据**：

```bash
# 1) 卸掉装配包（会同时卸掉它插入的所有 harness-* 行）
dsh plugin --profile web remove dsh-harness

# 2) 装回旧八包（你原来的安装来源：本地源码 link / 旧 Release tarball）
dsh plugin --profile web add <旧 dsh-cockpit 来源>
dsh plugin --profile web add <旧 @xirizhi/dsh-leftpanel 来源>
# …其余六个同理

# 3) 用户层补丁改回旧行 id（harness-credentials → credentials-vaultwarden 等），
#    并恢复旧 `dsh-horon` 的 config；删掉 `harness-*` 行条目。
```

注意：
- 新旧包不能同时装（同前缀路由冲突）。
- 回退后 `credentials-vaultwarden` 行又需要 `serverUrl`/`account`/`password` 三项（旧包首次启动也要求
  Vaultwarden 可达）；不想再连 Vaultwarden 就停在 `dsh-harness` + `backend: local`，或只装回不需要凭证的后端。
- 回退后 `$DSH_HOME` 下旧文件与 localStorage 键都在原处；数据格式没被新模块改写（新模块只按原格式
  读写/追加，Vaultwarden 后端迁移标记仍在 `state/credentials-vaultwarden/state.json`）。
- 若旧包时用的是 `dsh-horon`（4 页），回退后审核/解剖两页会消失——它们的页面数据仍是 Horon 数据库本身，
  不影响。

## 演练证据与已知口径

- 迁移演练脚本：`tools/release/check-migration.mjs`（从**固定旧基线** `--old-ref`（默认 `63ba330`，
  可用 `MIGRATION_OLD_REF` 覆盖）用 `git archive` 只读解出旧八包源码——`refactor/harness` 合进
  `main` 之后 `main` 上已经没有 `packages/dsh-*`，不能再拿 `main` 当旧基线；
  archify 在旧基线上没提交 `lib/`/`dist/`，演练里现构建；旧 credentials 需要 `yaml`，由工作树
  `node_modules/yaml` 提供——这两处是旧包从源码装的已知缺口，正常用户装旧包的发布产物不需要）。
- 演练覆盖的开关迁移断言：旧 `disabledPlugins`（关掉 `dsh-horon`）→ `harness-memory` 记录、
  旧 `providerPlugins` 绑定换成新行、只关设计系统的旧记录保留 + `conflicts`、点恢复成功、重启后保持；
  以及**回退**（卸新装旧后旧数据可读、旧开关仍是原记录、`harness-*` 记录被忽略但仍保留）。
- 反向验证：`node tools/release/check-migration.mjs --reverse left-panel`（迁移前删掉一份旧数据 →
  对应数据断言必须红）；`--reverse legacy`（迁移前清空旧开关/手工绑定 → `N1` 迁移断言必须红）。
- 发布演练脚本：`tools/release/check-release-drill.mjs`（本地桩服务器 + mock GitHub API，只在 127.0.0.1；
  K13 页面套件用 `K13_PACKAGE_SOURCE=<tarball 或 Release URL>` 装发布态，默认行为不变）。
