# 宿主能力预检（T0，2026-12-20）

> 范围：只读核对 `dsh-dev` 容器、当前 DSH 安装（`/home/xirizhi/work/upstream/dsh`）与仓库依赖版本，逐项验证 `docs/feature-completion-plan.md`（rev.2）中 T1/T7 依赖的宿主能力。
> 结论先行：**T1/T7 没有宿主能力硬阻塞**；`jobs/start` 维持 501 是已确认的设计边界；目标历史可以从会话日志 `goal/change` 事件读取，不需要按计划列为阻塞；计划模式在 web profile 下**不能假设根插件 `ctx.get('planMode')` 可用**，应走 `commands/execute('/plan' | '/plan off')`。
> 本次未修改任何代码或配置；仅写入本文档。

---

## 1. 版本与运行环境

### 1.1 `dsh-dev` 容器实际运行态

| 项 | 实测值 | 证据 |
| --- | --- | --- |
| 容器 / 镜像 | `dsh-dev` / `dsh-dev:0.3.0-rc.4`，状态 `Up 11 hours` | `docker ps` |
| 端口映射 | `127.0.0.1:3080 -> 3080/tcp` | `docker ps` / `docker inspect` |
| DSH 版本 | `0.3.0-rc.4` | `docker exec dsh-dev dsh --version` |
| Node | `v24.24.0` | `docker exec dsh-dev node -v` |
| 入口 / profile | `node /usr/local/bin/dsh --profile web --patch /workspace/dev.patch.yml --host 172.19.0.2 --port 3080 --no-open --public-url http://localhost:3080 --trusted-host localhost:3080 --trusted-host 127.0.0.1:3080` | 容器 `/proc/*/cmdline` |
| `DSH_HOME` | `/data/dsh` | `/proc/1/environ` |
| 插件挂载 | `/home/xirizhi/Projects/dsh-mobile-plugin` → `/workspace/dsh-mobile-plugin`（rw bind） | `docker inspect .Mounts` |
| Profile 插件链接 | `/data/dsh/profiles/web/node_modules/dsh-mobile-plugin -> ../../../../../workspace/dsh-mobile-plugin`（realpath `/workspace/dsh-mobile-plugin`） | 容器内 `readlink -f` |
| 当前插件版本 | `dsh-mobile-plugin 0.5.197`（与仓库根 `package.json` 一致，容器从挂载源码加载 `lib/index.js` 稳定外壳） | 容器内 `node -p require(.../package.json).version` |
| 其他 profile 插件 | `dsh-archify-projects 0.2.3`、`dsh-cockpit 0.1.0`、`dsh-context-domains 0.4.6`、`dsh-horon 1.8.0`、`@xirizhi/dsh-leftpanel 0.1.5`、`@xirizhi/dsh-plugin-updater 0.1.2` | 容器内 profile `package.json` |
| 运行健康 | `GET /api/mobile/v1/health` → `200 {"ok":true,"service":"dsh-mobile-plugin","instanceId":"…","apiVersion":"1"}`；`GET /api/mobile/v1/status` → `401`（守卫正常） | 宿主机 `curl 127.0.0.1:3080` |
| 凭据文件 | `/data/dsh/.credentials.yaml` 存在，`-rw-------`（0600），未读取内容 | 容器内 `ls -la` |
| 启动日志 | 仅见 `hello-plugin` 存活日志，以及 `skipping profile bundle "dsh-archify-projects"/"dsh-context-domains"` 两条跳过告警；`dsh-mobile-plugin` 健康检查正常 | `docker logs dsh-dev` |

补充：容器内 profile 的 `dev.patch.yml` 只插入 `hello-plugin` / `greet-tool` 两个开发插件，不改动移动插件或宿主服务组合。容器内 `dsh-mobile-plugin` 自身 `node_modules` 是仓库挂载的那一份（见 1.2 的版本差异）。

### 1.2 三处依赖版本对比

仓库根 `package.json` 版本 `0.5.197`；peer/dev 声明了 0.1.1-rc.2 到 0.3.0-alpha.1 的多段范围，但 `pnpm-lock.yaml` 与当前 `node_modules` 实际锁在旧代（`0.1.1-rc.2` / `0.2.1-rc.3`），并且缺少若干 0.3.x 才引入的宿主包。

| 包 | 仓库 `package.json` 声明 / 实际解析 | 本机 upstream `/home/xirizhi/work/upstream/dsh` | `dsh-dev` 容器（DSH 0.3.0-rc.4） |
| --- | --- | --- | --- |
| `@deepseek-ai/dsh` | 未直接依赖；`engines.dsh: >=0.2.0-0 \|\| ^0.3.0-0` | `0.3.0-rc.1`（`package.json` 声明 `^0.3.0-rc.1`） | `0.3.0-rc.4` |
| `@deepseek-ai/cordis` | peer 范围；实际 `4.0.4` | `4.2.0` | `4.2.1` |
| `@deepseek-ai/schemastery` | peer 范围；实际 `3.18.5` | `3.20.0` | `3.20.1` |
| `@deepseek-ai/dsh-tools` | peer `^0.1.1-rc.2 \|\| … \|\| ^0.3.0-alpha.1`；实际 `0.2.1-rc.2` | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-llm` | 传递依赖；实际 `0.1.1-rc.2` | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-api-job-controller` | **缺失** | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-jobs` / `dsh-jobs-local` | `dsh-jobs 0.1.1-rc.2`；`dsh-jobs-local` **缺失** | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-goal` / `dsh-goal-round-driver` | `dsh-goal 0.1.1-rc.2`；`dsh-goal-round-driver` **缺失** | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-plan-mode` | **缺失** | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-commands` | `0.1.1-rc.2` | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-credentials` / `dsh-credentials-local` | `dsh-credentials 0.1.1-rc.2`；`dsh-credentials-local` **缺失** | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-agent-team` / `dsh-tool-agent-team` | **缺失** | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-subagent` | `0.1.1-rc.2` | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-session` / `dsh-session-projection` | `0.1.1-rc.2` / `0.2.1-rc.3` | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-host-webserver` | `0.1.1-rc.2` | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-api-remotes` / `dsh-api-gateway` | `0.1.1-rc.2` | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-api-session-controller` | **缺失** | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-api-settings-controller` | **缺失** | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-host-authentication-token` | **缺失** | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-settings` / `dsh-client-locale` | `0.1.1-rc.2` | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-tool-ask-user` / `dsh-tool-present` / `dsh-host-directory-picker-browse` | devDeps 声明 `^0.2.1-rc.3 \|\| … \|\| ^0.3.0-alpha.1`；实际 `0.2.1-rc.3` | `0.3.0-rc.1` | `0.3.0-rc.4` |
| `@deepseek-ai/dsh-app-boot` / `dsh-cmdline` | **缺失**（`host.js` 运行时会 import，需宿主运行时树提供） | `0.3.0-rc.1` | `0.3.0-rc.4` |

**源码差异核对**：对容器与本地 upstream 的 `dsh-api-job-controller`、`dsh-goal`、`dsh-plan-mode`、`dsh-commands`、`dsh-agent-team`、`dsh-credentials`、`dsh-host-webserver` 的 `src/index.ts` 做 `diff -q`，无差异；`dsh-api-job-controller/src/types.ts` 也无差异。因此 **0.3.0-rc.1 与 0.3.0-rc.4 在本次预检涉及的宿主能力上同形**，下文以容器 0.3.0-rc.4 为准。

**运行时模块解析实测**（容器内）：

```text
# 从 /workspace/dsh-mobile-plugin（插件自身依赖树）解析：
@deepseek-ai/dsh-tools 0.2.1-rc.2
@deepseek-ai/dsh-llm 0.1.1-rc.2
@deepseek-ai/schemastery 3.18.5
@deepseek-ai/cordis 4.0.4
@deepseek-ai/dsh-api-job-controller MISSING
@deepseek-ai/dsh-plan-mode MISSING
@deepseek-ai/dsh-credentials-local MISSING

# 从 /usr/local/lib/node_modules/@deepseek-ai/dsh（宿主自身依赖树）解析：
@deepseek-ai/dsh-tools 0.3.0-rc.4
@deepseek-ai/dsh-api-job-controller 0.3.0-rc.4
@deepseek-ai/dsh-plan-mode 0.3.0-rc.4
@deepseek-ai/dsh-agent-team 0.3.0-rc.4
```

**结论**：T1/T7 依赖的宿主能力必须在插件里通过 `ctx.get(...)` / `typertGateway` 使用，**不能在仓库里直接 import 缺失的宿主包**；仓库自带的 `node_modules` 只能作为旧代参考，不能作为 0.3.0-rc.4 的契约证据。仓库依赖漂移（尤其 `dsh-tools 0.2.1-rc.2` 与宿主 `0.3.0-rc.4` 混用）是后续需要对齐/验证的风险项，不影响本次 `ctx` 服务路径的结论。

---

## 2. 宿主组合与加载位置（关键前提）

`dsh-dev` 运行 `web` profile，组合层为 `dsh-base` → `dsh-web-app`（含 presets）→ profile patch。与本次能力相关的加载位置：

| 能力 / 服务 | 宿主组合位置 | 对插件的可见性 |
| --- | --- | --- |
| `ctx.jobs`（`dsh-jobs-local`） | `dsh-base/cordis.patch.yml` 的 `jobs` 行；`dsh-web-app` 不禁用 | 宿主平面，插件 `ctx.get('jobs')` 可取 |
| `ctx.jobController`（`dsh-api-job-controller`） | `dsh-web-app/cordis.patch.yml` 的 `job-controller` 行 | 宿主平面，`ctx.get('jobController')` 可取 |
| `ctx.credentials`（`dsh-credentials-local`） | `dsh-base` 的 `credentials` 行 | 宿主平面，可取 |
| `ctx.goals` / `goal-round-driver` | `dsh-base` 的 `goal`、`goal-round-driver` 行；`dsh-web-app` 只禁用预设里的 `command-goal` / `tool-goal`，**不禁用 goal 服务** | 宿主平面，可取 |
| `ctx.agentTeams` | `dsh-base` 的 `agent-team` 行；`dsh-web-app` 未禁用 | 宿主平面，可取 |
| `ctx.planMode` | `dsh-base` 的 `plan-mode` 行存在，但 **`dsh-web-app/cordis.patch.yml` 明确 `- id: plan-mode disabled: true`**；plan-mode 改为挂载在各 agent preset 的 `planning` 组的 `isolate: { planMode: true }` 内（`standard` / `ptc` / `cordis` 预设；`minimal` / `chat` 预设没有） | **根插件上下文不应假设 `ctx.get('planMode')` 可用**；按 agent 隔离，必须走 `/plan` 命令或 agent 自身作用域 |
| `ctx.commands` | `dsh-base` 的 `commands` 行；`dsh-web-app` 不禁用 | 宿主平面，`commands/execute`、`commands/list` 可用；`/plan` 命令由各 preset 的 plan-mode 注册为 agent-scoped 命令 |
| `ctx.subagents` | `dsh-base` 的 `subagent` 行 | 宿主平面，可取；无远程 `subagents/list` 方法 |
| `ctx.webServer` / `webserver/entry-url` 监听 | `dsh-web-app` 的 `webserver`、`authentication-token` 行 | 插件已 `inject: ['webServer']`；认证监听器同处 webServer 隔离域 |
| `ctx.apiProxy` | 0.3.0 无宿主真 `apiProxy`；插件 `lib/mobile/host-bridge.js` 用 `typertGateway` 兼容桥提供 | `ctx.apiProxy.<ns>.<method>` 仍可用（兼容层） |

**会直接影响 T1 实现的两个组合事实**：

1. `dsh-web-app` 禁用了宿主平面的 `tool-jobs`、`tool-goal`、`command-goal`、`plan-mode` 等行；它们改由 agent preset 挂载（`standard` 预设包含 `tool-jobs`、`command-goal`、`tool-goal`，以及 `planning` 组里的 `plan-mode`；`dsh-mobile-plugin` 的无头宿主也通过 `config/agent-presets/standard/agent.cordis.yml` 复制同一预设）。因此：
   - `ctx.get('jobController')` 与 `ctx.get('goals')` 在根上下文可用；
   - `ctx.get('planMode')` 不在根上下文可靠可用，`/session/plan-mode` 必须使用 `commands/execute`（见 3.4）；
   - `plan` 投影键只在挂载了 plan-mode 的 preset 会话中出现；`minimal`/`chat` 预设会话没有 `planMode`，接口需要返回明确的不可用/未启用状态，不能伪造。
2. `dsh-web-app` 另外禁用了 `command-goal` / `tool-goal`（移到 preset），但 `goals` 服务与 `goal-round-driver` 留在宿主平面，所以 `goals/create` 的远端调用和自动轮次驱动都可用。

---

## 3. 能力矩阵（可用性、形状与证据）

### 3.0 汇总矩阵

| 能力 | 状态 | 宿主接口 / 形状摘要 | 证据（容器内路径，版本 0.3.0-rc.4） |
| --- | --- | --- | --- |
| `jobController.follow/list/kill` | **可用** | `follow({sessionId?, jobId, from?}, signal): AsyncIterable<JobFollowFrame>`；`list({sessionId}, signal): AsyncIterable<JobListFrame>`；`kill({sessionId, jobId}): {outcome}` | `…/dsh-api-job-controller/src/index.ts`、`src/types.ts`、`src/observe.ts` |
| `ctx.jobs` | **可用** | `JobRegistry` 抽象服务；`list/get/readAt/kill/start/…`；`JobView` / `JobChunk` 形状 | `…/dsh-jobs/src/index.ts`、`types.ts`、`view.ts`、`error.ts`；`dsh-jobs-local/src/index.ts` |
| `ctx.jobs.start` 固定 producer | **不可作为通用能力** | `start(spec)` 必须由调用方提供具体 `JobSpec.run` producer；宿主内置 producer 都在各自工具内部 | `…/dsh-jobs-local/src/index.ts:start`；`dsh-tool-bash/lib/index.js:833`、`dsh-tool-terminal/lib/index.js:413`、`dsh-tool-workflow/lib/index.js:225` |
| `ctx.credentials` | **可用** | `describe(ref) -> {configured, source?, writable, masked?}`；`set(ref, value)`；`unset(ref)`；ref 名 `^[A-Za-z_][A-Za-z0-9_]*$` | `…/dsh-credentials/src/index.ts`、`types.ts`；`dsh-credentials-local/src/index.ts`；`dsh-api-settings-controller/src/credentials.ts` |
| `host-settings` 的 `credentialRef` 语义 | **可用（需按 schema 推导）** | `role('secret')` → `secrets[]` 只给 `path/set`；`role('credential-ref')` → 引用名字段；`web-deepseek-api` 多 ref、`web-search-deepseek` 单 ref | `…/dsh-settings/src/index.ts`、`redact.ts`；`dsh-web-deepseek-api/src/index.ts`；`dsh-web-search-deepseek/src/index.ts`；仓库 `lib/mobile/host-settings.js` |
| `goals.create` / `goals.get` / `goal/change` | **可用** | 远端 `goals/create(agentId, request)`、`goals/get(agentId)` 等；持久 `goal/change` 会话事件；`goal` 投影 | `…/dsh-goal/src/index.ts`、`domain.ts`、`types.ts`；`dsh-goal/lib/typert.remote-client.d.ts` |
| 目标历史（从 session 事件读取） | **可用** | `session/events`（或 `session/page`）页内含全部事件，过滤 `event.type === 'goal/change'` | `…/dsh-api-session-controller/src/history.ts:paginate`、`src/types.ts`；`…/dsh-session/src/known-event-types.ts` |
| `ctx.planMode` | **仅 agent preset 作用域可用，根上下文不可依赖** | `get(agent) -> {active, pending?: boolean}`（`pending` 是**目标状态**）；`set(agent, active) -> committed/queued/cancelled/noop` | `…/dsh-plan-mode/src/index.ts`；`dsh-web-app/cordis.patch.yml`（禁用宿主行）；`dsh-web-app/presets/standard.patch.yml`（planning 组） |
| `commands.execute` / `/plan` | **可用** | 远端 `commands/execute(agentId, line, submittedAttachments, signal?)`；`/plan`、`/plan off`；`plan` 投影 `{active, pending}`（`pending` 是布尔标记） | `…/dsh-commands/src/index.ts`、`lib/typert.remote-client.d.ts`；`dsh-plan-mode/src/index.ts`、`types.ts` |
| `agentTeams` 投影与开关 | **可用** | 远端 `agentTeams/setEnabled(agentId, enabled)`；投影 `agentTeam: {enabled, tasks, failure?}` | `…/dsh-agent-team/src/index.ts`、`types.ts`、`projection.ts`、`lib/typert.remote-client.d.ts` |
| `subagents` catalog | **可用（投影 + 列表 shim）** | 无远端 `subagents/list`；父会话 `subagentCatalog` 投影 + `SessionSummary` 的 `running/agentAvailable`；服务层 `ctx.subagents.listDescendants(rootSessionId, signal)` | `…/dsh-subagent/src/projection-types.ts`、`catalog.ts`、`control-types.ts`、`lib/typert.remote-client.d.ts`；仓库 `lib/mobile/host-bridge/shims.js` |
| `webserver/entry-url` 与 host-web launch token | **可用** | 事件 `webserver/entry-url(baseUrl, entries)`；`WebEntryUrl {label,url,open}`；认证监听器写入 `?token=<launchToken>`；旧 `connection.browserAuth` 已不存在 | `…/dsh-host-webserver/src/index.ts`；`dsh-web-app/src/index.ts:238`；`dsh-host-authentication-token/src/index.ts:200`、`browser-auth.ts:385`；仓库 `lib/mobile/host-web.js` |

### 3.1 Jobs：`ctx.jobs`、`jobController.follow/list/kill`、`jobs/start`

**服务形状（0.3.0-rc.4）**：

- `ctx.jobs`（`@deepseek-ai/dsh-jobs` 抽象 + `@deepseek-ai/dsh-jobs-local` 实现）
  - `list(caller?) -> JobView[]`、`get(id, caller?) -> JobView`、`readAt(id, from, caller?) -> JobOutputRead`、`kill(id, caller?, reason?) -> 'requested' | 'already-finished'`、`wait(...)`、`start(spec) -> JobId`。
  - `JobView`：`{id, kind, label, owner?, outputLimitBytes?, status: 'running'|'stopping'|'completed'|'killed'|'failed', progress?, detail?, exitCode?, startedAt, finishedAt?, output: {total, earliest, spillPaths?}}`。
  - `JobChunk`：`{at, text, channel?: 'stdout'|'stderr'|'log', gapBefore?: true}`。
  - 错误码：`JOB_CONTROLLER_UNAVAILABLE`、`JOB_NOT_FOUND`、`JOB_FOREIGN_SESSION`、`JOB_OWNER_NOT_LIVE`、`JOB_OWNER_REGISTRY_UNAVAILABLE`、`JOB_LIMIT_REACHED`。
  - 生命周期会话事件：`job/registered`、`job/settled`（均在 `KNOWN_SESSION_EVENT_TYPES` 中，持久化到会话日志）。
- `ctx.jobController`（`dsh-api-job-controller` 的 `JobController extends TypertRemoteService`，`super(ctx, 'jobController', {namespace:'job'})`）
  - `list(request: {sessionId}, signal): AsyncIterable<{type:'rows', jobs: JobView[]}>`（无限流，生命周期提交后按 `observeFlushMs` 合并重发整帧；不因输出追加刷新名册）。
  - `follow(request: {sessionId?, jobId, from?}, signal): AsyncIterable<JobFollowFrame>`；帧为：
    - `{type:'opened', job: JobView, from: number}`
    - `{type:'output', chunks: JobChunk[], next: number, lossy?: true}`（`from` 低于 `output.earliest` 时 `lossy:true`；按 `observeMaxFrameBytes` 默认 65536 切帧）
    - `{type:'status', job: JobView}`（终态已排空后给出，然后流正常结束；owner teardown 移除任务时也用最后投影结束）
  - `from` 必须是非负安全整数，否则 `observeJobOutput` 在首帧前抛错；`sessionId` 对 owned job 是 owner fence，省略时无法读有主任务（`JOB_NOT_FOUND` / `JOB_FOREIGN_SESSION`）。`follow` 不消费模型的 `JobRegistry.read` 游标。
  - `kill(request: {sessionId, jobId}) -> {outcome:'requested'|'already-finished'}`；只允许会话可见任务；捕获 `jobs.get` 失败后抛 `RemoteError('job/not-found', …)`；每一步会写 reason `'cancelled by the user'`，且不是模型自己的 kill，owner 的完成通知仍会送达。
  - **直接调用可行**：`@Remote` 装饰器只登记元数据（`bindTypertRemote` 只返回绑定信息，不替换方法），因此 `ctx.get('jobController').follow(request, signal)` / `.list(request, signal)` / `.kill(request)` 可在插件进程内直接调用；现有 `lib/mobile/jobs-control.js` 已按此方式调用 `service.kill({sessionId, jobId})`。直接调用 `follow` 的业务异常是 `JobError`（`JOB_NOT_FOUND` / `JOB_FOREIGN_SESSION`）；`kill` 则映射为 `RemoteError('job/not-found')`。
  - 现有 `lib/mobile/host-bridge/event-synthesis.js` 已经在用 gateway `job/list` 流合成 `session/jobs` 帧（`openStream(ctx, 'job', 'list', {request:{sessionId}})`），说明 0.3.0-rc.4 的 job 名册路径已通。

**`jobs/start` 结论**：

- `dsh-jobs-local` 的 `start(spec)` 需要调用者提供完整的 `JobSpec`，其中 `run(job: JobHandle)` 必须由具体 producer 实现同步启动逻辑并返回 `{cancel, done}`；运行时负责校验 owner 存活、容量、controller 存在，然后调用 `run`。它**不是**“登记一个 kind 就能安全启动”的通用工厂。
- 宿主自带的固定 producer 都在各自工具内部：`dsh-tool-bash/lib/index.js:833`（`kind:'bash'` 后台命令）、`dsh-tool-terminal/lib/index.js:413`（`kind:'pty-send'`）、`dsh-tool-workflow/lib/index.js:225`（`kind:'workflow'`），输入绑定在工具/会话执行上下文里，没有对移动端暴露“受限固定任务”API。
- 在 web profile 中 `tool-jobs` 虽被 `dsh-web-app` 从宿主平面禁用，但各 agent preset 会挂载 `tool-jobs` 并调用 `ctx.jobs.attachController('tool-jobs')`（`dsh-tool-jobs/lib/index.js:294`），形成 agent 作用域 controller；因此 `start()` 的 controller 检查对 live owner 能通过，但**依然没有宿主提供的可测试固定 producer**。
- **结论：`/jobs/start` 保持 501（`jobs-start-unsupported`）**，不要用插件自行实现的 producer 冒充宿主能力。`follow/list/cancel` 已足够交付任务过程视图。

### 3.2 `ctx.credentials` 与 `host-settings` 的 `credentialRef`

**`ctx.credentials`（`dsh-credentials-local`）**：

- `describe(ref: CredentialRef): Promise<CredentialInfo>` → `{configured: boolean, source?: string, writable: boolean, masked?: string}`；`source` 实际取值：`file`（托管文件）、`env`（继承进程环境）、`project-env`（项目 `.env`）、`user-env`（`$DSH_HOME/.env`）；未配置时无 `source`。
- `set(ref, value): Promise<void>`：拒绝空字符串；写入 `$DSH_HOME/.credentials.yaml`（version 1，`refs` 映射，文件 0600，目录 0700）；托管文件优先级最高，会盖过环境变量/`.env` 回退。写锁最多等 30s（`DOCUMENT_LOCK_WAIT_MS = 30_000`），失败原样抛出。
- `unset(ref): Promise<void>`：不存在为 no-op；移除托管文件中的条目，之后环境变量回退可重新生效。
- **`writable` 在 `credentials-local` 恒为 `true`**：即使当前 `source` 是 `env` / `project-env` / `user-env`，`describe` 仍返回 `writable: true`，因为 `set` 写托管文件并优先生效。也就是说“环境变量来源不覆盖”**不是宿主替插件做的限制**，如果产品要求不覆盖环境来源，必须由插件移动路由自行检查 `source` 并拒绝/提示（见第 4 节建议）。
- `ref` 语法在宿主侧为 `/^[A-Za-z_][A-Za-z0-9_]*$/`；非法 ref 在 `credentialRef()` 处抛 `TypeError`。插件不要为了格式化 import 仓库中不存在的包，本地用同一正则校验即可。
- `describe` 对托管文件中的值可能返回 `masked` 预览（`sk-xxxx…last4` 形式）；若契约要求“不回显值”，移动端响应应去掉 `masked`（宿主的 `credentials/describe` 远端也会原样透传 `masked`）。
- 额外的远端入口：0.3.0-rc.4 的 `dsh-api-settings-controller` 已注册 `credentials` Remote 命名空间：
  - `credentials/describe(refs: string[]) -> Record<string, CredentialInfo>`（最多 64 个；非法 ref 或超限 → `gateway/bad-request`；未挂载 provider → `gateway/internal` 并给出说明）
  - `credentials/set(ref, value)`（空值 → `gateway/bad-request`；provider 拒绝 → `credential/rejected`，details 只带 `{ref}`）
  - `credentials/unset(ref)`
  插件可以按计划直接调 `ctx.get('credentials')`（不增加 host-bridge 端点），也可以走这套网关远端；两者指向同一个 provider。直接服务的优点是形状最少、不依赖网关参数打包；缺点是插件需自己处理不存在 provider 的 503 与错误文案。

**`host-settings` 的 `credentialRef` 语义（0.3.0-rc.4 实测 schema）**：

- `settings.describe()` 在 `redactSecrets: true` 下返回每个命名空间的 `schema`（schemastery JSON `{uid, refs}`）、`value/base/user`（密钥字段已脱敏）、`secrets: [{path, set}]`、`applies`、`revision`。
- `role('secret')` 字段会从值中删除并只在 `secrets[]` 里留下 `path/set`；`role('credential-ref')` 字段是普通字符串字段，值就是凭据引用名（不脱敏），从 schema 的 `meta.role` 和值/默认值可推导实际 ref。
- 具体命名空间：
  - `web-search-deepseek`：schema 根有 `apiKey: z.string().role('secret')` 与 `apiKeyEnv: z.string().role('credential-ref').default('DEEPSEEK_API_KEY')` → 可推导单个 `credentialRef`（现有 `credentialRefOf` 逻辑匹配）。
  - `web-deepseek-api`：schema 根有 `searchApiKeyEnv` 与 `fetchApiKeyEnv` 两个 `role('credential-ref')` 字段，**没有 `role('secret')` 字段** → `secrets` 为空、`credentialRefOf` 返回 null；只能走现有 `credentialRefs: [{field:'searchApiKeyEnv', ref:… || 'DEEPSEEK_API_KEY'}, {field:'fetchApiKeyEnv', ref:… || 'DEEPSEEK_API_KEY'}]` 这条特殊分支。
  - `llm-pi-ai`：`apiKeyEnv` 的 `role('credential-ref')` 在 provider 行嵌套 schema 内，根层未发现 `role('secret')`；现有根层推导不会给出 `credentialRef`，不要为它伪造密钥槽。
  - 容器 `dev.patch.yml` 的 `llm-pi-ai` 配置使用 `apiKeyEnv: SELF_API_KEY` / `ZIFEI_API_KEY`，走 `credentials-local` 的 `env` 回退（凭据文件存在且为 0600，未读取内容）。
- 现有仓库 `lib/mobile/host-settings.js` 的 `normalizeNamespace` 已按上述逻辑输出 `credentialRef` / `credentialRefs`；T1 的 `/host-settings/secret` 必须复用同一份推导结果作为**允许写入的 ref 白名单**，不能接受客户端传任意 ref。

### 3.3 Goals：`goals.create`、`goal/change`、`goals.get` 与目标历史

**服务/远端形状（0.3.0-rc.4）**：

- `ctx.goals` 为 `GoalService extends TypertRemoteService`（`super(ctx, 'goals')`），注入 `agents`、`sessionProjections`；宿主组合中由 `dsh-base` 加载（web profile 保留 goal 服务，仅禁用预设里的 `command-goal`/`tool-goal`）。
- 远端（`dsh-goal/lib/typert.remote-client.d.ts`）：
  - `goals/create(agentId: SessionId, request: {objective: string, maxGoalRounds?: number}) -> {ref: {id, revision}}`
  - `goals/edit(agentId, ref, request: {objective?, maxGoalRounds?}) -> GoalView`
  - `goals/pause(agentId, ref) -> GoalView`、`goals/resume(agentId, ref) -> GoalView`、`goals/complete(agentId, ref) -> GoalView`、`goals/clear(agentId, ref) -> GoalRef`
  - `goals/get(agentId) -> GoalView | undefined`
- `agentId` 由 Typert 的 `agent` lookup 解析（`dsh-api-session-controller/src/agent.ts` 配置 `typert.lookups.configure('agent', … resolveAgent(sessionId))`）；`resolveAgent` 会恢复冷会话、拒绝 subagent-owned 会话（`session/agent-busy`），因此 `goals.create` 对冷普通会话可用，不需要先手动激活。
- 直接服务 `ctx.goals.create(agent, request)` 需要 exact live `Agent` 并返回完整 `GoalView`；远端 `goals/create` 返回的只有 `{ref}`。若 T1 响应要携带完整目标，需读 `goal` 投影或再调 `goals/get`。
- 语义要点：
  - `objective` 去空白后必须非空；`maxGoalRounds` 正安全整数，省略时用宿主配置 `defaultMaxGoalRounds`（默认 256；`dsh-base` 未覆盖该值）。
  - 当前存在非 `complete` 目标再 create → `GOAL_ALREADY_EXISTS`；`complete` 目标可直接替换；`clear` 写 tombstone。
  - `create` 会 arm 目标（`activation: 'armed'`）；宿主同时加载 `dsh-goal-round-driver`，会在 agent 空闲且 goal active+armed 且有剩余轮次时自动排队 goal 轮次（`maxGoalRounds` 到上限会写 `round-limit` blocker）。这是宿主主动行为，T1/T7 应知悉创建目标可能触发自动续跑，用 pause 或 clear 停止。
  - `GoalError` 错误码：`GOAL_AGENT_NOT_LIVE`、`GOAL_NOT_FOUND`、`GOAL_ALREADY_EXISTS`、`GOAL_STALE_REVISION`、`GOAL_INVALID_OBJECTIVE`、`GOAL_INVALID_MAX_ROUNDS`、`GOAL_INVALID_BLOCK_REASON`、`GOAL_INVALID_EDIT`、`GOAL_INVALID_TRANSITION`、`GOAL_STATE_CORRUPT`。
- **投影**：`goal` 投影值 `{goal: {id, revision, objective, phase, blockedReason?, maxGoalRounds}, roundsStarted, createdAt, updatedAt} | null`（`GoalProjection`；不含进程内 `activation`）。通过 `session/projections` 和 `/session/stats` 的 `projections.goal` 可读，现有仓库 `lib/mobile/session-stats.js` 原样透传 `goal`，无需新投影端点。
- **事件**：
  - 持久会话事件 `goal/change`：`SessionEventMap['goal/change']`，`KNOWN_SESSION_EVENT_TYPES` 成员（log-only，无 `surfaceOp`）。快照事件 data 为 `{kind:'goal/change', version:1, operation:'create'|'edit'|'pause'|'resume'|'complete'|'block', goal: GoalSnapshot, roundsStarted, createdAt, updatedAt}`；clear 为 `{kind:'goal/change', version:1, operation:'clear', cleared: {id, revision}, clearedAt}`。
  - 宿主实时事件 `goal/changed`：在 `agentEvents(ctx, agent)` 作用域 emitter 上发出 `{agent, change:{operation, ref, goal?}}`（不进入 `dsh-api-remotes` 的转发 allowlist）。
  - `goal/activation-changed`：进程内激活变化，进入 `API_REMOTE_FORWARDED_EVENTS`（`dsh-api-remotes/src/remote-events.ts:40`），负载 `{sessionId, goal?:{id, revision, activation}}`。
- **目标历史读取路径（已确认可行，非阻塞）**：
  - `session/events`（0.3.0-rc.4 新名，`@Remote events(request: SessionPageRequest, signal)`；`session/page` 是同一实现的 `@Remote('page')` 别名）返回 `{records: [{type:'event', event: {type, seq, time, data, …}}], hasMore, cursor}`。
  - `dsh-api-session-controller/src/history.ts` 的 `paginate()` 只按消息预算/Turn 切页，但返回的 `events.slice(cut, end)` **不过滤事件类型**，因此区间内的 `goal/change` 会随页返回。仓库已有 `historyViaPage`（`lib/mobile/host-bridge/shims.js`）演示了先用 `session/follow` 取 `snapshot.cursor` 作为 `throughSeq`，再带 `beforeSeq` 反向翻页的取数方式；建议目标历史沿用同一模式（或直接 `session/events`）。
  - 具体映射：遍历页内 `event.type === 'goal/change'` 的记录，保留 `seq`、`time` 与 `event.data`（快照事件取 `operation/goal/roundsStarted/createdAt/updatedAt`；clear 事件取 `operation/cleared/clearedAt`）。因为 `goal/change` 是稀疏事件且不计入消息预算，必须限制单次请求的翻页数/事件数并返回 `nextBeforeSeq` 与 `hasMore`。
  - 注意历史范围是当前会话日志：fork 会复制前缀、编译压缩只替换消息 surface（log-only 事件不被删除）；若日志被迁移/裁剪，只能按实际 `hasMore` 返回，不伪造。
  - 现有仓库 `session-goal.js` 与 `host-bridge/endpoints.js` 只有 `goals.edit/pause/resume/complete/clear`，**没有 `goals.create` / `goals.get` 的 host-bridge 映射**，T1 需要新增（至少 `goals.create`）。

### 3.4 Plan mode：`planMode` 服务与 `commands.execute('/plan')`

**Plan mode 服务**（`dsh-plan-mode`，0.3.0-rc.4）：

- `PlanModeController extends Service`（不是 `TypertRemoteService`，没有同名 Remote 方法），服务名 `planMode`：
  - `get(agent: Agent): {active: boolean, pending?: boolean}` —— 这里 `pending` 是**待生效的目标状态**（例如待退出时为 `false`，无待生效时为 `undefined`），不要与投影里的布尔标记混淆。
  - `set(agent: Agent, active: boolean): 'committed' | 'queued' | 'cancelled' | 'noop'`；`queued` 表示会话有开放 turn，切换要等下一个 accepted pre-step 才落盘。
  - 会话持久事件 `plan/mode`：`{active: boolean}`；`plan` 投影值 `PlanProjection = {active: boolean, pending: boolean}`，其中 **`pending` 是布尔标记**（存在与当前落盘状态不同的待生效选择时为 true）——见 `dsh-plan-mode/src/types.ts` 与 `src/index.ts` 投影 fold。
- 仓库现有 `lib/mobile/session-stats.js` 已把 `projections.plan` 归一成 `planMode: {active, pending?}`，与投影的 `pending` 布尔语义一致；T1 的 `/session/plan-mode` 应返回该投影的 `active`/`pending` 布尔值，而不是直接暴露 `planMode.get()` 的 `pending` 目标状态。
- **加载位置风险（重要）**：`dsh-web-app/cordis.patch.yml` 禁用了宿主平面的 `plan-mode`；plan-mode 实际挂载在各 agent preset 的 `planning` 组里并 `isolate: { planMode: true }`（`standard`/`ptc`/`cordis` 预设；`minimal`/`chat` 预设没有 plan-mode）。因此：
  - 根插件 `ctx.get('planMode')` 不可依赖（web profile 下根上下文没有该服务；无头宿主同样组合 web bundle 与 preset）；
  - 直接使用服务还需要 exact live `Agent`（`ctx.agents.get(sessionId)` 或 `sessionController.resolveAgent`），冷会话不适用。
- **推荐路径：`commands/execute`**（宿主平面 `ctx.commands`，`CommandRuntime extends TypertRemoteService`）：

```text
commands/execute(agentId, line, submittedAttachments) -> {commandId, result:{kind:'success'|'error', text?}} | undefined
```

  - `/plan` 与 `/plan off` 由 preset 内的 plan-mode 注册为 agent-scoped 全局可用命令（`dsh-plan-mode/src/index.ts` 的 `ctx.inject(['commands'], …)`）；裸 `/plan` 选 true，精确 `/plan off` 选 false，其他参数会进入 plan mode 并把文本通过 `agent.steer` 作为下一条 user 消息；`/plan off` 带附件会被拒绝（移动端发送 `submittedAttachments: []` 即可）。
  - 命令处理器调用 `planMode.set(agent, active)`，其结果写 `command/run`、`command/done` 与 `plan/mode` 事件；随后读取 `session/projections` 的 `plan`（或 `/session/stats` 的 `planMode`）即可拿到落盘后的 `{active, pending}`。会话有开放 turn 时会得到 `pending:true`（queued），空闲时立即 committed。
  - `commands/execute` 的 `agentId` 同样走 `resolveAgent`（冷会话自动恢复），因此比直接访问 `planMode` 更适合移动端。
  - 如果目标会话的 preset 没有 plan-mode（例如 `minimal`/`chat`），`commands/execute` 返回 `undefined`（未知命令）且 `plan` 投影不存在；T1 应返回明确的 `plan-unavailable` / `host-unsupported` 错误或 `available:false`，不能伪造成功。
  - 兼容兜底：若某宿主组合确实在根平面提供 `ctx.planMode`（例如自定义组合未禁用 base 行），可直接用 `planMode.set(agent, active)`，但不要把这一点当作 0.3.0-rc.4 web profile 的前提。

### 3.5 Agent Team 投影与 subagents catalog

**Agent Teams**：

- 服务名 `agentTeams`（`TeamService extends TypertRemoteService`，注入 `agents`、`sessions`、`sessionPersistence`、`sessionProjections`、`subagents`）；由 `dsh-base` 的 `agent-team` 行加载，`dsh-web-app` 未禁用（只有 UI `ui-agent-team` 行）。
- 远端：`agentTeams/setEnabled(agentId: SessionId, enabled: boolean, signal?) -> void`（生成的 wire 参数为 `{agentId, enabled}`）；内部只允许根会话调用，否则抛 `TeamError(..., 'TEAM_LEAD_REQUIRED')`；切换写入根会话日志事件 `team/mode {enabled: boolean}` 并等待持久化 flush。现有 `lib/mobile/session-team.js` 的调用与 `host-bridge/endpoints.js` 的 `{agentId, enabled}` 形状与 0.3.0-rc.4 一致。
- 投影 `agentTeam: {enabled: boolean, tasks: TeamTaskView[], failure?: string}`（`TeamProjection`），由 `TeamService` 注册；`TeamTaskView` 字段：`id, revision, subject, description, status('pending'|'in_progress'|'completed'|'deleted'), blockedBy[], writeScopes[], ownerId?, ownerName?, ready, writeScopeWarnings[]`。通过 `/session/stats` 的 `projections.agentTeam` 即可读，T7 不需要新增团队端点。
- 仓库 `/status` 的 `hasAgentTeams(ctx)` 用 `ctx.get('agentTeams')` 判断，0.3.0-rc.4 宿主平面可用；若未来某组合不加载 agent-team，会如实返回 false。

**Subagents catalog**：

- 0.3.0-rc.4 的 `subagents` Remote 命名空间只有 `prompt(request: SubagentPromptRequest, signal?)`、`interruptByUser(childSessionId)`、`selectModelByUser(request)`；**没有 `subagents/list`**（`dsh-subagent/lib/typert.remote-client.d.ts`）。
- 目录由父会话投影 `subagentCatalog: SubagentCatalogEntry[]` 提供（`dsh-subagent/src/projection-types.ts` / `catalog.ts`）：条目形状 `{id: SessionId, createdAt: number, mode: 'one-shot'|'continuable'|'unknown'|'external', label?, name?}`（没有 `kind` 字段；未知模式是 `mode:'unknown'`）。`session/control` 基线或 `session/list` 摘要的 `projections.values.subagentCatalog` 都能取到；`SessionSummary` 仍带 `agentAvailable`、`running`、`origin`、`projections` 等字段（`dsh-api-session-controller/src/types.ts`）。
- 服务层另有 `ctx.subagents.listDescendants(rootSessionId, signal)`（非 @Remote，返回递归 `SubagentDescendantListEntry[]`，含 `parentId`、`depth`、`path?`、`kind:'child'|'diagnostic'`、`activity`、`hasChildren`）；若后续需要递归目录可在插件进程内直接用，但现有 `/subagents` 端点走 `host-bridge/shims.js` 的 `subagentCatalog`（`session/control` 基线 + `session/list` 表）已与 0.3.0-rc.4 投影形状兼容，不需要新增端点。
- 现有 `subagents.js` 调用的 `apiProxy.subagents.list` 在 0.3.0-rc.4 由兼容桥 `ENDPOINTS['subagents.list']` 实现（不是宿主远端方法），继续可用。

### 3.6 `webserver/entry-url` 与 host-web launch token 路径

- `WebServer extends Service`（服务名 `webServer`）：有 `port` getter（listen 后为实际端口，未绑定为 `undefined`）、`host`、`protocol`、`getOrigin()` 等；事件声明 `webserver/entry-url(baseUrl: string, entries: WebEntryUrl[])`（`WebEntryUrl = {label: string, url: string, open: boolean}`）。
- `dsh-web-app` 在启动就绪后调用 `ctx.emit(ctx.webServer, 'webserver/entry-url', appRootUrl(), entries)`（`dsh-web-app/src/index.ts:238`），`appRootUrl()` 优先取 `publicUrl`，否则 `ctx.webServer.getOrigin()`。
- `dsh-host-authentication-token`（web-app 的 `authentication-token` 行）注册了监听器（`src/index.ts:200`），追加 `{label: 'dsh web', url: auth.authenticatedUrl(baseUrl), open: true}`；`BrowserAuth.authenticatedUrl()` 在 URL 上设置查询参数 `token=<processLaunchToken>`（`src/browser-auth.ts:385`），页面根路径的 GET 用它换取登录 cookie。`token` 是进程级单一 launch token。
- **旧路径已不存在**：0.3.0-rc.4 的 `dsh-client-connection` 和 `dsh-host-authentication-token` 实现中检索不到 `browserAuth`；`host-web.js` 的 `connection.browserAuth.launchToken` 分支在这代宿主上必然为空，因此**必须依赖 `webserver/entry-url` 兜底**。
- 仓库 `lib/mobile/host-web.js` 的 `launchTokenFromEntries(ctx)` 用 `ctx.webServer.port` 构造 `http://127.0.0.1:${port}`，向 `ctx.emit(webServer, 'webserver/entry-url', baseUrl, entries)` 收集条目，只接受 `http:`、`127.0.0.1`/`localhost`、同端口且带非空 `token` 查询参数的 URL。0.3.0-rc.4 的事件签名与监听器行为与此一致；插件同时 `inject: ['webServer']`，且只 `isolate('apiProxy')`，不影响 webServer 隔离域。`GET /api/mobile/v1/host-web` 返回 `{ok:true, available:true, port, token}`；无端口/无令牌时返回 `available:false` 及 `reason`。
- 残余验证项：本次只读预检未获取移动 token，无法直接调用受守卫的 `/host-web` 路由；源码与组合均支持该路径，建议 T1/T6 联调时在 `dsh-dev` 上用受守卫请求实测一次 launch token 可用性。

---

## 4. 对 T1 API 冻结的具体建议

以下建议按 `docs/feature-completion-plan.md` T1 的 1–9 项给出，目标是让 T1 一次冻结契约、避免 0.3.0-rc.4 宿主行为差异导致静默 400/404。

### 4.1 `/status`

- 无宿主能力阻塞。冻结：`GET /api/mobile/v1/status` 增 `serverTime`（number，毫秒）与 `tailscaleUrls: string[]`（只来自 Tailscale 状态/用户配置）；`/connection-info` 保持既有 LAN/IPv6 字段不变，App 只消费 Tailscale 候选。

### 4.2 `/host-settings/secret`

宿主能力：`ctx.get('credentials')` 的 `describe/set/unset` 可用；`settings.describe` 的 `credentialRef` / `credentialRefs` 语义如上。建议冻结：

- 路由：`POST /api/mobile/v1/host-settings/secret`（token + CONFIG 权限；不要用 GET 携带值）。
- 请求：`{ ns: string, ref: string, action: 'describe' | 'set' | 'unset', value?: string }`（`set` 必须有非空 `value`；`describe`/`unset` 不带 `value`）。
- 成功响应：统一返回当前 ref 的**安全视图**：`{ ok: true, ns, ref, configured, source?, writable }`；`set`/`unset` 成功后返回同样视图（从宿主重新 `describe`）。建议响应**不包含** `masked`（若产品需要可另加 `masked` 字段并明确其不是完整值，但不能出现在日志/错误里）。
- 允许的 ref：只接受该 namespace 在 `normalizeNamespace` 中声明的引用：
  - 有 `credentialRef` 时只接受该 ref（`web-search-deepseek` 默认 `DEEPSEEK_API_KEY`）；
  - `web-deepseek-api` 接受 `credentialRefs` 中每一项的 `ref`（`searchApiKeyEnv` / `fetchApiKeyEnv` 当前值，未设置时默认 `DEEPSEEK_API_KEY`）；同一命名空间允许两个 field 指向相同或不同 ref，各自单独 set/unset；
  - 无名命名的 ref → `400 {code:'secret-ref-not-declared'}`，绝不透传任意 ref 给宿主。
- 宿主调用：直接 `const credentials = ctx.get('credentials')`；不存在/缺方法 → `503 {code:'credentials-unavailable'}`；调用前本地校验 ref 正则 `/^[A-Za-z_][A-Za-z0-9_]*$/`；`set` 空值 → `400 bad-request`。可使用网关 `credentials/describe` / `credentials/set` / `credentials/unset` 作为替代（wire 形状：`{refs:[...]}` / `{ref, value}` / `{ref}`；错误 `gateway/bad-request` / `credential/rejected` / `gateway/internal`），但不要同时走两套。
- **来源/覆盖策略（必须写进契约）**：
  - 宿主 `writable` 在 `credentials-local` 恒为 `true`，`source` 可能是 `file` / `env` / `project-env` / `user-env`；**环境来源不会让 `writable` 变 false**。
  - 若产品要求“环境变量来源不覆盖”，插件需拒绝 `set` 当 `configured && source !== 'file'`，返回 `409 {code:'credential-source-env', source}`（或要求显式确认字段）；`unset` 只清托管文件条目，`source` 为环境时是 no-op，随后重新 `describe` 仍会显示环境来源。
  - 不读托管文件内容、不写日志、不回显 `value`/`masked`；错误文案来自宿主可能是 30s 文件锁等待后的失败，移动端请求超时参数要覆盖或给专属超时说明。
- 不要复用 `lib/shared/credentials-entry.js` / `dsh-mobile-credentials`（那是插件设备凭据账本，不是宿主凭据服务）。

### 4.3 `/session/goal`、`/session/goal/history`、`/session/plan-mode`

**`/session/goal`**：

- 冻结动作集：`create | edit | pause | resume | complete | clear`。
- `create`：无 `ref`，请求 `{sessionId, action:'create', objective, maxGoalRounds?}`；host-bridge 增加：

```text
'goals.create': invoke(ctx, 'goals', 'create', {
  agentId: payload.sessionId,
  request: pick(payload, ['objective', 'maxGoalRounds']),
})
```

  只发送存在的字段（不要发 `ref`，wire 形状不匹配会 `gateway/arguments-invalid`）。宿主返回 `{ref:{id, revision}}`；响应可为 `{ok:true, ref}`，若 App 需要完整目标则同请求后重读 `/session/stats` 的 `projections.goal`（或增加 `goals.get` 映射 `{agentId}`）。
- `edit/pause/resume/complete/clear`：保持带 `ref:{id,revision}` 的 CAS；沿用 `goals.edit`（`{agentId, ref, request}`）与 `goalAction`（`{agentId, ref}`）。`edit` 的 `objective` 可空时不能传空串（宿主 `GOAL_INVALID_OBJECTIVE`）。
- 错误映射：保留宿主 `GOAL_*` 码（至少 `GOAL_ALREADY_EXISTS` → 409/400、`GOAL_STALE_REVISION` → 409、`GOAL_NOT_FOUND` → 404、`GOAL_INVALID_TRANSITION` / `GOAL_INVALID_EDIT` / `GOAL_INVALID_OBJECTIVE` / `GOAL_INVALID_MAX_ROUNDS` → 400；`GOAL_AGENT_NOT_LIVE`/`GOAL_STATE_CORRUPT` → 502/409），不要吞成 `ok:true`。
- 提示：创建后宿主 goal-round-driver 可能自动续跑（默认轮次上限 256）；契约/UI 应如实展示 phase 与轮次进度，暂停/清除会停止续跑。

**`/session/goal/history`**：

- 已确认可从会话日志读取，**不列阻塞**。建议冻结：`GET /api/mobile/v1/session/goal/history?sessionId=&beforeSeq=&limit=`（token，VIEW 权限；`beforeSeq` 可选非负整数，`limit` 默认/上限固定）。
- 内部：沿用 `historyViaPage` 的 `session/follow` 取 `throughSeq` + `session/events`（或兼容 `session/page`）反向翻页；每页 `{address:{kind:'session', sessionId}, throughSeq, beforeSeq, maxMessages}`；只筛选 `event.type === 'goal/change'`。限制单请求最多扫描页数/事件数，避免稀疏事件把一次请求拖成全日志扫描。
- 响应 item 冻结为：

```text
{ seq, time, operation,
  // operation !== 'clear' 时：
  goal: {id, revision, objective, phase, blockedReason?, maxGoalRounds},
  roundsStarted, createdAt, updatedAt,
  // operation === 'clear' 时：
  cleared: {id, revision}, clearedAt }
```

  另返 `hasMore` 与 `nextBeforeSeq`（下一页传给 `beforeSeq` 的值；无更多时为 null）。顺序（升序或降序）在契约里写死；建议最新在前便于移动端分页展示。

**`/session/plan-mode`**：

- 建议冻结：`POST /api/mobile/v1/session/plan-mode` body `{sessionId, active: boolean}`；响应 `{ok:true, active: boolean, pending: boolean}`，其中 `pending` 取 `plan` 投影的布尔标记（**不是** `planMode.get().pending` 的目标状态）。
- 实现走 `commands/execute`（复用 `session-send.js` 的 `executeCommand` 形状）：`line = active ? '/plan' : '/plan off'`，`submittedAttachments = []`；`agentId = sessionId`。执行后读取 `session/projections`（或 `/session/stats`）的 `plan` 投影，返回 `{active, pending}`。宿主返回 `undefined`（未知命令/预设无 plan-mode）→ `host-unsupported`/`plan-unavailable`（或 `available:false`），投影缺失也按不可用处理，不伪造 pending。
- 若命令执行失败返回 `result.kind === 'error'`，把宿主 `text` 透传为可读错误，但不要当作状态变更成功；`pending:true` 时 UI 应明确显示“将在下一步生效”。
- 不要依赖根上下文 `ctx.get('planMode')`（web profile 下宿主平面该服务被禁用，按 preset 隔离）；如果未来需要直接调用服务，必须先经 `sessionController.resolveAgent` 取 live agent，再在其作用域使用，且仍要处理 preset 缺失。

### 4.4 `/jobs/follow`（SSE）与 `/jobs/start`

**`/jobs/follow`**：

- 路由：`GET /api/mobile/v1/jobs/follow?sessionId=<optional>&jobId=<required>&from=<optional>`（token；建议权限分类 `V.VIEW`，与只读观察一致；`/jobs/cancel` 维持 `V.DISPATCH`）。
- 参数校验：`jobId` 非空 ≤200；`sessionId` 可为空（无主任务不传；有主任务省略会按 owner fence 失败）；`from` 仅接受非负安全整数，非法 → `400 bad-request`。
- 先做能力/错误预检：`ctx.get('jobController')` 缺失 → `503 {code:'jobs-unavailable'}`；建议在写 SSE 响应头前先取 `follow` 迭代器的第一帧（或先校验任务是否存在）：`JobError` `JOB_NOT_FOUND` / `JOB_FOREIGN_SESSION` → `404 {code:'job-not-found'}`（不泄漏任务存在性）；其他 → `502 {code:'jobs_failed'}`。若首帧正常再写 `200 text/event-stream; charset=utf-8`。流中途错误则发一帧 `{type:'error', jobId, error:{code,message}}` 后关闭。
- SSE 帧沿用现有仓库 `lib/shared/sse-write.js` 的 `data: <json>\n\n` 格式（App `apps/mobile/src/api/sse.ts` 只消费 `data:` 行；不依赖 `event:` 名）。建议冻结 JSON 形状（保持 host frame 字段，附加 `sessionId`/`jobId` 便于客户端匹配）：
  - `{"type":"opened","sessionId":"…","jobId":"…","job":JobView,"from":<int>}`
  - `{"type":"output","sessionId":"…","jobId":"…","chunks":[{"at":0,"text":"…","channel":"stdout","gapBefore":true?}],"next":<int>,"lossy":true?}`
  - `{"type":"status","sessionId":"…","jobId":"…","job":JobView}`（写入后结束响应）
  - 心跳：沿用 15s `: keepalive` 注释（或带 `type:'job/heartbeat'` 的数据帧；建议注释以免污染帧类型集），保证代理/客户端不超时。
- `from` 续传：原样传给 `follow({sessionId, jobId, from})`；客户端保存上一帧 `output.next` 作为重连 `from`。`lossy:true` 表示请求偏移到 `chunks` 之间已有字节被 ring 淘汰，客户端应提示缺口并从 `next` 继续；`opened.job.output.earliest/total` 可用于计算。终态以 `status` 帧为准并关闭流；主动清理：`req.on('close')` 时 abort `AbortController` 并 `return()` 迭代器。
- 说明：`jobs`/ring 是进程内内存态，宿主重启后旧 job 消失；名册已有 `/session/stream` 的 `session/jobs` 帧（从 `job/list` 合成），T1 只需补单任务输出流，不新增列表端点。
- `/jobs/start`：保持 `501 {code:'jobs-start-unsupported'}`（见 3.1 结论）；App `jobsStart` 类型改为明确的 unsupported 返回（保留方法以便 UI 识别），新增 `jobsFollow`。

### 4.5 `/feedback` 与 `/announcements`

本次预检未发现宿主能力阻塞：二者均可由插件本地/文件状态实现（`feedback.js` / `feedback-read.cjs` 与 `announcements.json`），不依赖 0.3.0-rc.4 新增宿主服务。T1 只需按计划冻结 DTO/权限/错误码，并复用现有反馈模块。

### 4.6 `host-web` / `preview` 客户端方法

- 宿主能力已确认（3.6）；`GET /api/mobile/v1/host-web` 返回 `{ok:true, available:true, port, token}` 不变。T1 只需补客户端 `hostWeb()` 类型/方法及预览连接参数构造，不新增路由。注意 `no-launch-token` 降级路径要保留（老宿主或认证插件未加载时）；不要缓存 token（`host-web.js` 每次现取）。
- `preview` 隧道宿主侧已有能力沿用现有路由/字段；不依赖本次新增宿主 API。

### 4.7 协议、权限、路由表与测试

- 新增路由（`/host-settings/secret`、`/session/plan-mode`、`/session/goal/history`、`/jobs/follow`）需要同时更新 `lib/mobile/permissions.js` 分类、`packages/protocol` DTO、`packages/protocol/src/routes.js`（由 `node scripts/sync-route-table.mjs` 生成，不手改）、`docs/mobile-api-contract.md`、mock 夹具和 Host/App 测试。
- `/session/plan-mode` 的 `pending`、`/session/goal/history` 的 `nextBeforeSeq`、`/jobs/follow` 的 `next`/`lossy` 语义应在契约中明确写出，避免 App 与宿主各自猜测。
- 本预检确认的宿主错误码应进入 App 错误映射：`jobs-unavailable`、`jobs_failed`、`job-not-found`、`credentials-unavailable`、`credential-rejected`、`credential-source-env`（插件自定义）、`GOAL_*`、`plan-unavailable` / `host-unsupported`。

---

## 5. 阻塞项与降级项结论

| 计划项 | 结论 | 说明 / 动作 |
| --- | --- | --- |
| 宿主能力本身（T1/T7 依赖） | **无硬阻塞** | 0.3.0-rc.4 具备全部所需服务/事件/投影；本地 0.3.0-rc.1 源码同形 |
| `/jobs/start` | **设计上不开放，保持 501** | `ctx.jobs.start` 需具体 producer；无宿主提供的受限固定 producer；现有 `jobs-control` 注释与实现一致；parity/契约明确写“不支持启动，仅查看/取消” |
| `/jobs/follow` | **可交付** | `jobController.follow` 直接可用；`session/jobs` 名册已由现有 event-synthesis 从 `job/list` 合成；实现 SSE 续传/终态/错误映射 |
| 目标创建 / 编辑 / 清空 | **可交付** | 补 `goals.create` host-bridge 映射；`goals.get` 可选；注意 create 会 arm 并可能触发 goal-round-driver 自动轮次 |
| 目标历史 | **可交付，不阻塞** | `goal/change` 在已知事件表中，`session/events`/`page` 返回区间全部事件；分页过滤即可，不需要伪造当前投影 |
| 计划模式 | **可交付；注意实现路径** | web profile 宿主平面 `plan-mode` 被禁用、按 preset 隔离；走 `commands/execute('/plan'|'/plan off')` 并读 `plan` 投影；`minimal`/`chat` 预设需降级提示 |
| 密钥写入/清除 | **可交付；需冻结覆盖策略** | `ctx.credentials` 可用；`writable` 恒 true、`set` 会覆盖环境回退；若“环境来源不覆盖”是产品要求，插件需显式拒绝/提示；去掉 `masked`；注意 30s 文件锁等待与超时 |
| 团队面板/成员视图 | **可交付，不新增团队端点** | `agentTeam` 投影 + 现有 `/subagents`（投影 shim）+ `/session/team-mode` 足够；`subagents/list` 非宿主远端方法，继续走 shim |
| `host-web` token | **可交付** | 旧 `browserAuth` 在 0.3.0-rc.4 不存在，必须走 `webserver/entry-url` 兜底；源码/组合匹配；联调时用受守卫 `/host-web` 实测一次 |
| 仓库依赖版本 | **非阻塞风险** | 仓库 `node_modules`/lockfile 严重落后（0.1.1-rc.2 / 0.2.1-rc.3，缺 0.3.x 包）；T1/T7 不要 import 缺失宿主包；后续建议单独对齐依赖并验证旧 `defineTool`/`dsh-llm` 与 0.3.0-rc.4 的兼容性 |
| `feedback` / `announcements` / OTA | **非宿主能力项** | 插件本地文件/配置实现，本次预检无额外宿主依赖；按计划降级/验收口径执行 |

---

## 6. 本次使用的真实命令与关键输出

```text
$ docker ps --filter name=dsh-dev --format '{{.Names}} {{.Image}} {{.Status}} {{.Ports}}'
dsh-dev dsh-dev:0.3.0-rc.4 Up 11 hours 127.0.0.1:3080->3080/tcp

$ docker inspect dsh-dev --format '{{.Config.Image}} {{.Config.WorkingDir}} {{json .Mounts}} {{json .NetworkSettings.Ports}}'
dsh-dev:0.3.0-rc.4 "/workspace" [... 挂载含 /home/xirizhi/Projects/dsh-mobile-plugin -> /workspace/dsh-mobile-plugin, /home/xirizhi/Projects/dsh-docker/data/dsh -> /data/dsh ...] {"3080/tcp":[{"HostIp":"127.0.0.1","HostPort":"3080"}]}

$ docker exec dsh-dev dsh --version
0.3.0-rc.4
$ docker exec dsh-dev node -v
v24.24.0
$ docker exec dsh-dev sh -c 'cat /proc/*/cmdline | tr "\0" " "'
... node /usr/local/bin/dsh --profile web --patch /workspace/dev.patch.yml --host 172.19.0.2 --port 3080 --no-open --public-url http://localhost:3080 --trusted-host localhost:3080 --trusted-host 127.0.0.1:3080 ...

$ docker exec dsh-dev sh -c 'node -p "require(\"/data/dsh/profiles/web/node_modules/dsh-mobile-plugin/package.json\").version"; readlink -f /data/dsh/profiles/web/node_modules/dsh-mobile-plugin'
0.5.197
/workspace/dsh-mobile-plugin

$ curl -sS -i http://127.0.0.1:3080/api/mobile/v1/health
HTTP/1.1 200 OK
{"ok":true,"service":"dsh-mobile-plugin","instanceId":"d8f29353d05a2f254ff69d80ddb914c5","apiVersion":"1"}
$ curl -sS -i http://127.0.0.1:3080/api/mobile/v1/status
HTTP/1.1 401 Unauthorized
{"ok":false,"error":{"code":"unauthorized","message":"缺少或无效的移动 token"}}

# 版本对比脚本（节选）：
$ cd /home/xirizhi/Projects/dsh-mobile-plugin && node -e '... require("./node_modules/@deepseek-ai/<pkg>/package.json").version ...'
@deepseek-ai/dsh 0.3.0-rc.1  # 本机 upstream /home/xirizhi/work/upstream/dsh
cordis 4.2.0                  # upstream
schemastery 3.20.0            # upstream
@deepseek-ai/dsh-tools 0.2.1-rc.2   # 仓库实际解析
@deepseek-ai/dsh-llm 0.1.1-rc.2     # 仓库实际解析
@deepseek-ai/dsh-api-job-controller MISSING  # 仓库
@deepseek-ai/dsh-plan-mode MISSING            # 仓库
@deepseek-ai/dsh-credentials-local MISSING    # 仓库
@deepseek-ai/dsh-app-boot MISSING             # 仓库
@deepseek-ai/dsh-cmdline MISSING              # 仓库

# 容器内版本：
$ docker exec dsh-dev sh -c 'cd /usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai && for p in ...; do echo "$p $(node -p "require(\"./$p/package.json\").version")"; done'
cordis 4.2.1
dsh-api-job-controller 0.3.0-rc.4
dsh-jobs 0.3.0-rc.4
dsh-jobs-local 0.3.0-rc.4
dsh-credentials 0.3.0-rc.4
dsh-credentials-local 0.3.0-rc.4
dsh-goal 0.3.0-rc.4
dsh-goal-round-driver 0.3.0-rc.4
dsh-plan-mode 0.3.0-rc.4
dsh-commands 0.3.0-rc.4
dsh-agent-team 0.3.0-rc.4
dsh-subagent 0.3.0-rc.4
dsh-host-webserver 0.3.0-rc.4
dsh-host-authentication-token 0.3.0-rc.4
dsh-api-session-controller 0.3.0-rc.4
dsh-api-remotes 0.3.0-rc.4
dsh-api-gateway 0.3.0-rc.4
dsh-session 0.3.0-rc.4
dsh-session-projection 0.3.0-rc.4
dsh-settings 0.3.0-rc.4
dsh-api-settings-controller 0.3.0-rc.4
schemastery 3.20.1
dsh-tool-jobs 0.3.0-rc.4
dsh-web-app 0.3.0-rc.4
dsh-base 0.3.0-rc.4

# 容器插件运行时解析 vs 宿主运行时解析：
@deepseek-ai/dsh-tools 0.2.1-rc.2 /workspace/dsh-mobile-plugin/node_modules/@deepseek-ai/dsh-tools/package.json
@deepseek-ai/dsh-llm 0.1.1-rc.2 /workspace/dsh-mobile-plugin/node_modules/@deepseek-ai/dsh-llm/package.json
@deepseek-ai/schemastery 3.18.5 /workspace/dsh-mobile-plugin/node_modules/@deepseek-ai/schemastery/package.json
@deepseek-ai/cordis 4.0.4 /workspace/dsh-mobile-plugin/node_modules/@deepseek-ai/cordis/package.json
host: @deepseek-ai/dsh-tools 0.3.0-rc.4
host: @deepseek-ai/dsh-api-job-controller 0.3.0-rc.4
host: @deepseek-ai/dsh-plan-mode 0.3.0-rc.4
host: @deepseek-ai/dsh-agent-team 0.3.0-rc.4

# 关键组合/源码检查：
- dsh-web-app/cordis.patch.yml: 141 job-controller；274 authentication-token；628 tool-jobs disabled；655 command-goal disabled；661 plan-mode disabled
- dsh-web-app/presets/standard.patch.yml: 33 tool-jobs；48 planning (isolate planMode)；54 plan-mode
- dsh-base/cordis.patch.yml: 97 jobs-local；129 credentials-local；342 commands；349 goal；352 goal-round-driver；357 plan-mode；387 agent-team；513/518/523 web / web-search-deepseek / web-deepseek-api
- dsh-api-job-controller/src/index.ts: JobController 的 list/follow/kill；src/types.ts: JobFollowFrame/JobFollowRequest
- dsh-host-webserver/src/index.ts:53 webserver/entry-url；dsh-web-app/src/index.ts:238 emit；dsh-host-authentication-token/src/index.ts:200 listener；browser-auth.ts:385 token query
- dsh-goal/src/index.ts: create/remoteExportCreate；domain.ts: goal/change 与 goal/changed；dsh-api-session-controller/src/history.ts: paginate 返回区间全部事件
- dsh-credentials-local/src/index.ts: describe 恒 writable:true，source 为 file/env/project-env/user-env；DOCUMENT_LOCK_WAIT_MS=30000
- diff -q 检查 rc.1 与 rc.4 的 dsh-api-job-controller/dsh-goal/dsh-plan-mode/dsh-commands/dsh-agent-team/dsh-credentials/dsh-host-webserver 的 src/index.ts：无差异
```

---

## 7. 关键文件索引

- 宿主包（容器内 0.3.0-rc.4，路径前缀 `/usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/`）：
  - `dsh-api-job-controller/src/index.ts`、`src/types.ts`、`src/observe.ts`
  - `dsh-jobs/src/types.ts`、`src/view.ts`、`src/error.ts`；`dsh-jobs-local/src/index.ts`
  - `dsh-goal/src/index.ts`、`src/domain.ts`、`src/types.ts`、`lib/typert.remote-client.d.ts`
  - `dsh-plan-mode/src/index.ts`、`src/types.ts`、`src/error.ts`
  - `dsh-commands/src/index.ts`、`lib/typert.remote-client.d.ts`
  - `dsh-credentials/src/index.ts`、`src/types.ts`；`dsh-credentials-local/src/index.ts`
  - `dsh-api-settings-controller/src/credentials.ts`、`src/index.ts`、`lib/typert.remote-client.d.ts`
  - `dsh-agent-team/src/index.ts`、`src/types.ts`、`src/projection.ts`
  - `dsh-subagent/src/projection-types.ts`、`src/catalog.ts`、`src/control-types.ts`
  - `dsh-host-webserver/src/index.ts`；`dsh-host-authentication-token/src/index.ts`、`src/browser-auth.ts`
  - `dsh-api-session-controller/src/agent.ts`、`src/history.ts`、`src/types.ts`
  - `dsh-web-app/cordis.patch.yml`、`presets/standard.patch.yml`、`src/index.ts`；`dsh-base/cordis.patch.yml`
  - `dsh-session/src/known-event-types.ts`；`dsh-api-remotes/src/remote-events.ts`
- 仓库侧（只读核对）：
  - `lib/mobile/jobs-control.js`、`lib/mobile/jobs.js`、`lib/mobile/host-bridge/event-synthesis.js`、`lib/mobile/host-bridge/endpoints.js`
  - `lib/mobile/session-goal.js`、`lib/mobile/session-stats.js`、`lib/mobile/session-team.js`、`lib/mobile/host-settings.js`、`lib/mobile/host-web.js`、`lib/mobile/host-bridge/shims.js`
  - `lib/mobile/subagents.js`、`lib/host-preset-patches.cjs`、`config/agent-presets/standard/agent.cordis.yml`
  - `test/credentials.test.cjs`、`package.json`、`pnpm-lock.yaml`
