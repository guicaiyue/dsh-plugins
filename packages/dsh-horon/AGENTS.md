# AGENTS.md — dsh-horon

把 Horon 记忆图谱接进 DeepSeek Harness（dsh）的插件，**只支持无服务本地运行时**：npm 包里带锁定的 Horon 源码，首次使用下载 uv + Python 3.12 + 依赖，`horon` 工具与生命周期钩子直接 spawn CLI / 网关；没有常驻服务、Docker、远端 URL 或预构建产物。

宿主侧：`horon` 工具、生命周期钩子、`/dsh-horon/_dsh/*` 配置接口、驾驶舱图谱接口与维护接口、skills provider。客户端侧：向 `dsh-cockpit` 的 `cockpit.page` 注册「Horon 记忆」（order 20）、「Horon 图谱」（order 22）、「Horon 配置」（order 25）与「Horon 维护」（order 30）；不注册自己的 `sidebar.panellist` / `main` / `settings.section`。npm 包名 `dsh-horon`，上游是 `Dataojitori/horon`。

## 怎么跑

```bash
node --check index.js && node --check harness.js && node --check kb.js && node --check local.js && node --check client.js
node test/host-smoke.mjs
npm pack --dry-run
node scripts/verify.mjs
```

本地模式需要的 `horon-src/` 是生成物（git 忽略），发布时由 release workflow 生成：

```bash
node scripts/assemble.mjs --repo ~/horon --out .build/ctx --skills --source
```

没有构建步骤：`index.js` / `harness.js` / `local.js` / `client.js` 就是发布物，`cordis.patch.yml` 被 dsh 当作 bundle patch 读。

`test/host-smoke.mjs` 覆盖本地运行时准备、`horon` 工具、hooks、credentials 注入、`/dsh-horon/_dsh/*` 状态/配置接口与本地模式不提供控制台。

## 技术栈

Node `^24.22.3 || >=26.13.1` ESM（与 DSH 0.3 的 `engines.node` 对齐；无打包器、无运行时依赖）；`client.js` 是 dsh 客户端插件的预打包脚本（`require` 由宿主注入）；运行时是 Horon 自带 Python 源码（上游 `frontend/cli.py` / `run_gateway.py`）。

## 目录与约定

- `horon.lock.json` 只锁定上游 Horon commit；`scripts/assemble.mjs --source` 用它生成的 `horon-src/` 是本地运行时源码。
- `skills/` 是生成物（`scripts/assemble.mjs --skills` 从锁定 commit 复制），不要手改，也不进 git。
- `requirements.lock.txt` 是本地运行时依赖锁；`env.example` 是本地 `.env` 示例。
- `local.js`：把内置 `horon-src/` 复制到 `<dataDir>/runtime/local/src`，用 uv 建 `<dataDir>/runtime/local/venv`（优先复用 uv 自带的 Python 3.12 安装目录，缺了才下载），按 `requirements.lock.txt` 装依赖、同步 `<dataDir>/tag_plugins`、播种内置 tag 插件。`harness.js` 通过 `config.env` / `ensureRuntime` 直接用准备好的 Python spawn CLI 与 `run_gateway.py`；没有 HTTP 服务、没有 `/dsh-horon/` 控制台（返回 404），配置接口 `/dsh-horon/_dsh/*` 保留。
- 驾驶舱维护接口（只给驾驶舱页面用，不注册为模型工具或 skill）：`POST /dsh-horon/_dsh/maintenance/run` 只允许只读命令 `audit` / `compile` / `suggest_name` / `read_hook` / `list_concepts` / `read_concept` / `list_tags` 与写操作 `create_tag` / `delete_tag` / `place` / `cut` / `set` / `update` / `delete`；`args` 必须是字符串数组（最多 64 个、每个最多 8192 字符）并按命令校验参数形态：`set` 仅限 `role` / `lifespan` / `active` / `on_fire` / `sensor_hook` / `tool_guard` 及其允许的选项；`update` 只允许 `<concept> content --append <text>` 或 `<concept> content --old <old> --new <new>`，拒绝 `--old-file` / `--new-file` / `--append-file` 等文件参数和其它 flag；`delete` 只允许 `<concept>` 或 `<concept> <kind> [value]`，`kind` 限定 `name` / `activation-rule` / `tag` / `when_to_read` / `sensor_hook` / `tool_guard` / `inhibition`（含下划线别名），`name` / `tag` / `inhibition` 必带 value、其余不带。所有参数经 `runLocalCli` 的 spawn 数组传参（不拼 shell），只读命令超时 120 秒、写操作超时 60 秒，返回 `{ ok, code, stdout, stderr, timedOut? }`；页面里的写操作会显示完整命令并要求二次确认，错误输出保留在页面上；写操作执行期间所有写按钮禁用；页面内「最近维护操作」只保存在当前页面状态（最多 10 条，可手动清空，刷新或切换标签页清空，不持久化）。`GET /dsh-horon/_dsh/maintenance/manual?name=horon-cli|horon-circuit|horon-plugin` 从当前运行时源码的 `.agents/skills/<name>/SKILL.md` 读取，名称白名单防路径穿越。正常模型的工具/skill 白名单不受影响。
- 图谱接口（只给驾驶舱页面用，不注册为模型工具或 skill）：`GET /dsh-horon/_dsh/graph?session=<optional>` 返回 `{nodes, links, stats}`；`graph.py` 读取 `HORON_DB`，按上游 `web_api.get_graph` 生成 compose/inhibition/reading association 边、tag 与激活状态；session 默认 `devonly`，非法 session 返回 400，运行时未就绪返回 503，脚本失败/超时/JSON 非法返回 500。`local.js` 的 `runLocalScript` 用 spawn 数组执行本地 Python 脚本，不经过 shell。正常模型工具/skill 白名单不受影响。
- `env.js` 只复制 `.env` 并固定 `HORON_DB`，不做变量改名；`model-env.js` 定义 Horon 源码的 `HORON_*` 环境变量，`HORON_*_API_KEY` 由 DSH 原生 credentials 解析。
- 配置页只显示 Horon 源码的非密钥环境变量；**不要在插件里自建 API key 表单、保存接口或凭证状态**，密钥由 DSH 原生 credentials（例如凭证库页面）管理，host 在启动时通过 `ctx.credentials.resolve()` 解析注入。
- `horon-src/` 是生成物（git 忽略，`assemble.mjs --source` 生成）：只带运行时需要的后端/CLI/网关/手册/requirements/LICENSE/NOTICE，排除 `backend/harness/dsh-plugin`、web 控制台、个人 tag 插件；发布 workflow 在 pack 前生成并断言包内有 `horon-src/frontend/cli.py`。不要手改，也不进 git。
- `horon-memory/SKILL.md` 是正常对话模型唯一的记忆使用说明；`horon-kb/SKILL.md` 是项目知识库模板（`{{HORON_INDEX}}` / `{{HORON_KB_DIR}}` 由 provider 在 `get(candidate, options)` 时按 `options.cwd` 的仓库根渲染）。正常 skill provider 只注册 `horon-memory` 与 `horon-kb`，不注册 `horon-circuit` / `horon-plugin`，也不扫描上游 `.agents/skills`。
- 正常 `horon` 工具只接受 `login` / `recent` / `search_keyword` / `search_semantic` / `read_concept` / `list_tags` / `create_concept` / `update` / `add name|tag` / `set name|when_to_read`；`compile` / `audit` / `suggest_name` / `read_hook` / `batch` / `place` / `cut` / `delete` 等维护命令不暴露。`login` 输出与 `read_concept` 输出会去掉规则元数据。模型收到运行时提醒/拦截时直接遵守，不查找规则来源、不换工具绕过。
- 项目知识库约定：用户项目仓库内 `docs/horon/index.md`（≤300 字）、`docs/horon/<domain>/index.md`（≤300 字）、`docs/horon/<domain>/<leaf>.md`（约 1500 字；frontmatter `paths:`、`## 概要` / `## 踩坑` / `## 关键变更`）。配置 `kb`（默认 true）与 `kbDir`（默认 `docs/horon`，仓库内相对路径，禁止绝对路径与 `..`）。

## 当前状态（2026-12-19 校订）

- 锁在上游 `99ae275`（0.1.6）；`package.json` 待发 `1.8.0`（含项目知识库与本次 local-only 收敛）。
- 只保留 `local`：已删除 `artifact` / `docker` / `url` / `spawn` 模式及其模块、镜像/构建物工作流、模型补丁与旧环境变量迁移。`horon.lock.json` 只保留上游 commit。
- 模型环境变量：配置字段直接使用 `HORON_{EMBEDDING,NAMER,JEV}_{BASE_URL,MODEL}` 与 `HORON_EMBEDDING_DIMENSIONS`；`HORON_*_API_KEY` 由 DSH 原生 credentials 提供，host 通过 `ctx.credentials.resolve()` 注入；配置页不管理密钥。
- 开发在 `dsh-dev` 容器里做（仓库 bind mount + `link:` 依赖）；宿主 `~/.dsh/profiles/web` 只装 npm 发布版，不要手改它的 `node_modules`。
