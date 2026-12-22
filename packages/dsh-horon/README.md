# dsh-horon

把 Horon 记忆图谱接进 DeepSeek Harness（dsh）的插件。**只提供无服务本地运行时**：npm 包里带锁定的 Horon 源码（`horon-src/`），首次使用时用 uv 建 Python 3.12 环境，`horon` 工具与生命周期钩子直接 spawn `frontend/cli.py` / `run_gateway.py`。不启动常驻服务，不需要 Docker、远端 URL 或预构建产物。

## 功能

- `horon` 工具：给正常对话模型只暴露记忆使用命令（`login` / `recent` / `search_*` / `read_concept` / `list_tags` / `create_concept` / `update` / `add` / `set` / `delete`；`add` 只 name|tag，`set` 只 name|when_to_read，`delete` 只整节点 / name|tag / when_to_read）；`project` 子命令在宿主侧执行项目知识查询。
- 生命周期 hooks：把 dsh 事件转成 Horon 网关事件，并支持工具门禁（fail-open）。
- 记忆策略提示词段落与两个正常模型 skill：`horon-cli`（记忆）与 `horon-project`（项目知识，随 `project` 开启）。电路、插件、审计、诊断等维护命令不暴露给正常模型。
- 项目知识一节由 `horon-cli` 渲染时追加，默认目录 `docs/horon/`；`login` 不再在会话开始时自动执行。
- 驾驶舱四个页面（通过 `dsh-cockpit` 的 `cockpit.page` 插槽）：
  - **Horon 记忆**（order 20）：本地运行时状态与准备/重试。
  - **Horon 图谱**（order 22）：本地 Horon 记忆图谱；DSH 主题 SVG 图谱，支持搜索、Tag/角色筛选、节点详情与读取正文。数据来自 `GET /dsh-horon/_dsh/graph`，由本地 `graph.py` 直接读 Horon DB 生成，不需要 Horon 服务。
  - **Horon 配置**（order 25）：数据目录、代理和 Horon 源码环境变量。
  - **Horon 维护**（order 30）：查看 `horon-cli` / `horon-circuit` / `horon-plugin` 说明书；执行只读维护命令（`audit` / `compile` / `suggest_name` / `read_hook` / `list_concepts`）；节点浏览（按 Tag 列出节点、按名称 / ID / 别名读取 `read_concept` 详情）；Tag 管理（`list_tags` / `create_tag` / `delete_tag`）；推荐边 `place` / `cut`；电路属性 `set`（`role` / `lifespan` / `active` / `on_fire` / `sensor_hook` / `tool_guard`）；节点内容编辑 `update`（仅 `content` 字段：`--append` 或 `--old` / `--new`）；节点 / 部分删除 `delete`（整节点，或 `name` / `activation-rule` / `tag` / `when_to_read` / `sensor_hook` / `tool_guard` / `inhibition` 局部删除）；页面内「最近维护操作」记录（仅当前页面状态，最多 10 条，可手动清空，刷新或切换标签页清空）。写操作在页面内显示将执行的完整命令并要求二次确认。

## 本地运行时

- 源码：发布包里的 `horon-src/` 由 `scripts/assemble.mjs --source` 从 `horon.lock.json` 锁定的 Horon commit 生成（release workflow 在 pack 前生成）。
- 运行时目录：`<dataDir>/runtime/local/{src,venv,bin,uv-cache}`；数据库 `<dataDir>/horon.db`，`.env` 是 `<dataDir>/.env`，tag 插件是 `<dataDir>/tag_plugins`。
- Python：没配 `python` 时用 uv 管理 Python 3.12（首次需要联网下载 uv / Python / 依赖）；配了 `python`（或 `HORON_PYTHON`）就用它。
- 没有常驻 Horon 服务：`/dsh-horon/` 直接由插件路由提供控制台页面（`web/` 自己维护的无构建源码 + `console_api.py`，页面 `api/*` 调用本地运行时数据库；样式按 `dsh-design-system` 规范，`web/design-system.css` 由 `scripts/sync-design-system.mjs` 从设计系统生成）；`/dsh-horon/_dsh/*` 提供配置、图谱与驾驶舱维护接口（`status` / `config` / `prepare` / `graph` / `maintenance/run` / `maintenance/manual`）。
- 图谱接口只在驾驶舱页面使用，不注册为模型工具或 skill：`GET /dsh-horon/_dsh/graph?session=<optional>` 返回 `{nodes, links, stats}`（nodes 含 role/is_active/degree/tags/byte_size，links 含 directed/undirected/or/inhibition/association），由 `graph.py` 读取 `HORON_DB` 生成；运行时未就绪返回 503，session 非法返回 400。
- 维护接口只在驾驶舱页面使用，不注册为模型工具或 skill：`POST /dsh-horon/_dsh/maintenance/run`（body `{ command, args }`，`command` 只允许只读命令 `audit` / `compile` / `suggest_name` / `read_hook` / `list_concepts` / `read_concept` / `list_tags` 与写操作 `create_tag` / `delete_tag` / `place` / `cut` / `set` / `update` / `delete`；`args` 必须是字符串数组并按命令校验参数形态，最多 64 个参数、每个参数最多 8192 字符，经 `spawn` 数组传给本地 `frontend/cli.py`，不经过 shell；只读命令超时 120 秒，写操作超时 60 秒）。`update` 只接受 `update <concept> content --append <text>` 或 `update <concept> content --old <old> --new <new>`，拒绝 `--old-file` / `--new-file` / `--append-file` 等文件参数和其它 flag；`delete` 只接受 `delete <concept>` 或 `delete <concept> <kind> [value]`，`kind` 限定 CLI 支持的 `name` / `activation-rule` / `tag` / `when_to_read` / `sensor_hook` / `tool_guard` / `inhibition`（含下划线别名），`name` / `tag` / `inhibition` 必须带 value，其余 kind 不接受 value。`GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli|horon-circuit|horon-plugin`（从当前运行时源码的 `.agents/skills/<name>/SKILL.md` 读取，名字白名单校验）。
- 首次失败可在驾驶舱「Horon 配置」页点「准备 / 重试运行时」，或 `POST /dsh-horon/_dsh/prepare`。

## 模型环境变量与凭证

Horon 源码读取的环境变量就是配置字段名，插件不做端点 URL 转换、兜底链或旧变量名映射：

| 用途 | 模型 | 地址（base） | 密钥（DSH credentials） |
| --- | --- | --- | --- |
| 起名 / 名字检查 | `HORON_NAMER_MODEL` | `HORON_NAMER_BASE_URL` | `HORON_NAMER_API_KEY` |
| Jev 复筛（返回概率） | `HORON_JEV_MODEL` | `HORON_JEV_BASE_URL` | `HORON_JEV_API_KEY` |
| 书腰 / 节点名向量 | `HORON_EMBEDDING_MODEL` | `HORON_EMBEDDING_BASE_URL` | `HORON_EMBEDDING_API_KEY` |

嵌入另有 `HORON_EMBEDDING_DIMENSIONS`。地址是 base URL，上游自己拼 `/embeddings`、`/chat/completions`、`/decisions`；**留空即用 Horon 默认值**。

`HORON_*_BASE_URL` / `MODEL` / `DIMENSIONS` 保存在 profile 配置里。三个 `HORON_*_API_KEY` 不在 Horon 配置页填写，由 DSH 原生 credentials（例如凭证库页面）维护；dsh-horon 启动 CLI、hooks、网关时通过 `ctx.credentials` 原生解析并注入进程环境变量。插件不保存、不显示、不写入密钥值。

**换嵌入模型必须重建全库向量。** 上游会按 `embedding_model`（以及设了 `HORON_EMBEDDING_DIMENSIONS` 时的长度）判断旧向量是否过期；非默认模型不设维度时用模型原生长度。指向非 `openrouter.ai` 的端点（例如局域网 Ollama）时不会附带 OpenRouter 的零留存 `provider` 块、也不强制要密钥；Ollama 的 `/v1/embeddings` 与 OpenRouter 同协议，把 base 换成 `http://host:11434/v1` 即可。

## 安装与配置

```bash
dsh plugin --profile web add https://github.com/guicaiyue/dsh-plugins/releases/download/dsh-horon-latest/dsh-horon.tgz
```

`cordis.patch.yml` 里只需启用插件：

```yaml
- insert:
    - id: dsh-horon
      name: 'dsh-horon'
      config:
        hooks: true
```

可选配置：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `dataDir` | `~/.horon` | 数据库、`.env`、运行时源码/venv、tag 插件都由它派生 |
| `proxy` | `https://gh-proxy.com` | 下载 uv / Python / 依赖时的代理；留空直连 |
| `root` | 内置 `horon-src` | 指向本地 Horon 仓库，开发时用 |
| `python` | uv 管理的 Python 3.12 | 指定已有解释器 |
| `hooks` | `true` | `false` 只留 `horon` 工具，不挂钩子（也可用 `HORON_HOOKS=off`） |
| `skills` | `true` | 注册 Horon skills |
| `project` | `true` | 启用 `horon project` 子命令与 `horon-project` skill |
| `projectDir` | `docs/horon` | 项目知识目录（仓库内相对路径） |
| `HORON_*` | 留空 | 模型环境变量，见上表 |

改 profile 配置 dsh 会热重载；改本仓库宿主侧代码（`index.js` / `harness.js` / `local.js` / `client.js`）需要重启 dsh。

正常对话模型只会看到 `horon-cli` 与 `horon-project` 两个 skill，`horon` 工具也只接受上面的记忆读写命令（含只删 plain 节点的 `delete`）与 `project` 子命令；`horon-circuit` / `horon-plugin`、`compile` / `audit` / `suggest_name` / `read_hook` / `list_concepts` / `place` / `cut` 等维护面不在正常模型的 CLI 和 skill 里。模型收到 Horon 注入的提醒或拦截时直接遵守，不查找规则来源，也不换工具或参数绕过。

## 拦截（guard）随安装生效吗

**不。装上的是通道，不是策略。**

- 插件这一侧（`harness.js` 的 `tools/pre-execute`）只做一件事：把每次工具调用的名字和参数交给 Horon 的 `PreToolUse`，Horon 回 `deny` 才拦。
- 拦不拦由数据库决定：`tool_guards` 表里的规则指向 `guard` 概念，guard 的输入电路通电才放行，未通电或被抑制就拦。这些行是使用者在自己的库里建出来的，不在代码里，也不随包发布。
- 任何 `*.db` 都不进 git、不进镜像、不进构建物。包自带的 tag 插件（`tag_plugins/记忆入库.py`）由 `seed.js` 在首启复制并注册；用户自己写的放在 `tagPluginsDir`。
- 别人装完的默认状态是：hooks 开着，每次工具调用都问一次 Horon，库里没有规则 → `guard()` 直接放行，**零拦截**。工具名是 dsh 原样（`pwsh`、`edit`、`read`、`horon`）。

想让规则跟着走，把库里的东西显式带过去：

```bash
horon list_concepts | grep -E '\((guard|logic|sensor)'   # 看这个库里到底有几条电路
horon read_hook <guard 名或 ID>                            # 看它的 tool_guard 规则、on_fire 文本
horon set <guard 名> tool_guard 'pwsh' --args-pattern 'git\s+push'
```

电路之间的依赖（`AND` / `OR` / `CHAIN` / 抑制边）不会被一条 `tool_guard` 带过来，得按 `compile --target <guard>` 的依赖树逐个补；tag 插件放在 `<dataDir>/tag_plugins`。

## 目录结构

```
index.js          宿主侧入口：本地运行时状态/配置接口与 skill provider
harness.js        horon 工具、记忆策略提示词段落、dsh 生命周期钩子
project.js        项目知识宿主模块（horon project）
local.js          无服务本地运行时：复制源码、uv Python、venv、tag 插件播种
env.js            把共享 .env 复制到运行树并固定 HORON_DB
model-env.js      Horon 源码 HORON_* 环境变量模型
paths.js          dataDir 派生路径
seed.js           内置 tag 插件复制/注册
client.js         驾驶舱「Horon 记忆」「Horon 配置」与「Horon 维护」页面
horon.lock.json   锁定的上游 Horon commit
requirements.lock.txt  本地运行时依赖锁
env.example       本地 .env 示例
scripts/assemble.mjs   从 Horon 检出生成 horon-src / skills
scripts/market-entry.mjs  插件市场条目生成器
horon-project/SKILL.md 项目知识 skill 模板（{{HORON_INDEX}} / {{HORON_PROJECT_DIR}} 由 project.js 渲染）
tag_plugins/      内置写时门禁插件
locale/           zh/en 元数据
docs/             发布与对比说明
```

## 许可证

插件本身 MIT。它下载/使用的 Horon 源码是 Apache-2.0 **加一条附加条件**：向组织以外的人提供产品或服务时必须显眼展示
[Horon 的归属说明](https://github.com/Dataojitori/horon)。上游 `LICENSE` / `NOTICE` 随 `horon-src/` 一起分发。
