# 移动端接口契约（Tailscale 直连）

> **范围说明（2026-12-19）**：App 的目标产品范围已收敛为通过 DSH 插件内置 Tailscale 节点接入，详见 [docs/app-scope.md](app-scope.md)。宿主已删除旧的移动端配对与协议 v2 E2EE 信封兼容面：`/api/mobile/v1/pair`、`/__lan_pair`、移动端设备凭据鉴权、请求/响应信封与分块信封全部不再受理。App 以 `authMode: 'tailscale'` 明文直连；Tailscale 信任入口（`x-dsh-via: tailscale` + 进程内 `x-dsh-tailscale-token`，见 `lib/tailscale/trust.cjs` 与 `lib/mobile/auth.js`）是唯一移动认证。tailnet 成员身份即宿主全权客户端，仅适合个人 tailnet。

本文面向要对接本插件宿主的所有移动客户端开发者。目标是让一条独立的实现只依据这份契约，
就能通过 Tailscale 通道接入并调用移动 API。

范围：

- Tailscale 信任入口与全权客户端语义。
- 明文 JSON / 文件 / 二进制分片 / SSE 的传输口径与错误响应。
- 移动端端点清单（按域分组）。

本文的事实以仓库源码为准；凡是与源码不一致的地方，以源码为准。

---

## 0. 术语与总览

| 术语 | 含义 |
| --- | --- |
| 宿主（host） | 运行 `dsh web` 并加载本插件的这台电脑。移动 API 由它应答。 |
| 中转（relay） | 独立的纯转发隧道（`dsh-mobile-server` 编出的 `dsh-relay`）。它只按实例号转发，不判断"谁能进这台机器"。 |
| 实例号（instanceId） | 宿主的唯一标识，形如 `a1b2c3d4`。多台宿主共用一个中转时，中转靠它决定把请求转给谁。 |
| Tailscale 信任入口 | Tailscale 落点代理在转发时覆盖写入的 `x-dsh-via: tailscale` 与进程内随机 `x-dsh-tailscale-token`；只有两者同时成立才通过移动鉴权。 |

移动端只有一条认证路径：**Tailscale 通道即全权客户端**。宿主不再签发/校验移动设备凭据，
也不解析请求/响应信封。

---

## 1. Tailscale 信任入口

- 宿主的 Tailscale 落点代理（`lib/tailscale/wiring.cjs` / `lib/relay/tunnel-forwarder.cjs`）在把请求转给
  上游前**覆盖写入** `x-dsh-via: tailscale` 与进程内随机 token（`lib/tailscale/trust.cjs`）。
- 请求只有同时带有效的 `x-dsh-via: tailscale` 与匹配的 `x-dsh-tailscale-token` 才通过
  `lib/mobile/auth.js` 的 `authOutcome`，并得到 `{ tailscale: true, deviceId: 'tailscale', permissions: full }`
  的全权记录。
- 凭据头 `x-dsh-device-credential` / `Authorization` 不参与移动鉴权；旧头即使残留也会被忽略。

## 2. 请求与响应

- **明文 JSON**：业务请求与响应都是普通 JSON，不再有 `X-Dsh-Proto` / 请求信封 / 响应信封。
  大响应在客户端声明 gzip 时由 `sendJson` 压缩，响应头带 `vary: accept-encoding`。
- **鉴权失败**：`401 { ok:false, error:{ code:'unauthorized', message:'缺少或无效的移动 token' } }`。
  逐路由权限校验失败回 `403`（`permission-denied` / `permission-unclassified`）。
- **文件与附件**：`/session/file`、`/file/read`、`/session/attachment`、`/session/archive` 直接回原始字节
  （原始 `content-type` + 准确 `content-length`；归档与附件响应带 `x-dsh-file-size`），不再有分块信封。
- **二进制上传 v3**：`X-Dsh-Wire: bin` + `X-Dsh-Upload-Id` + `X-Dsh-Upload-Offset`，请求体就是该片的裸字节。
- **SSE**：`/session/stream`、`/events/stream` 直接发明文 `data:` 帧，不输出 `x-dsh-proto`。

---

## 3. 测试向量

`packages/protocol/vectors/e2ee-vectors.json` 由 `scripts/gen-e2ee-vectors.cjs` 从
`packages/protocol/src/e2ee.js` 生成，固定输入重算出的期望值供 `remote computer` 绑定与
`mirror` 历史加密等**共享加密原语**的跨端一致性校验使用。移动端配对/E2EE 信封已删除，移动
API 不再消费这些向量；`lib/shared/e2ee.js` 与 `packages/remote-engine/shared/e2ee.cjs` 是同一份
协议源的生成副本。

---

## 3.5 路由表与 wire DTO 真源

- **路由表**：宿主 `lib/routes/mobile-api.js` 是注册真源；`packages/protocol/src/routes.js` 由
  `node scripts/sync-route-table.mjs` 生成（含 `path` 与 `auth`，稳定排序，文件头注明勿手改），
  经 `@dsh-mobile/protocol/contracts` 零加密依赖导出。`node scripts/sync-route-table.mjs --check --strict`
  校验生成物与宿主一致；`scripts/check-api-contract.mjs` 以该表为协议侧真源，与宿主源码、App
  `apps/mobile/src/api/client.ts`、本文端点清单做四方对账。
- **wire DTO**：HTTP JSON 请求/响应类型真源位于 `packages/protocol/src/contracts/api/`
  （`@dsh-mobile/protocol/contracts/api/<domain>` 或 `@dsh-mobile/protocol/contracts/api` barrel，
  纯类型导出、零运行时依赖）。宿主 JS 不引入运行时依赖，以本文件与 JSDoc 注释对齐；
  App `apps/mobile/src/types/api/*.ts` 仅 re-export 共享类型，连接态/UI 类型（如 `MobileSession`、
  `ActiveSession`、`SessionRuntime`）仍留在 App。字段变化先改协议包 DTO，再同步宿主与 App。

---

## 4. 端点清单

除特别标注外，所有端点都要求通过 Tailscale 信任入口（`guarded`）。下表只列当前宿主实际注册的路径与用途，
是 `lib/routes/mobile-api.js` 的镜像；请求/响应字段后续逐条补充，确认"客户端打的地址宿主注册没有"。
核对日期：2026-12-20，共 215 条 `/api/mobile/v1` 端点（协议路由表共 215 条；
其中 `mux` 归稳定外壳持有时由外壳直接挂升级路由）。

### T1 冻结契约（2026-12-20）

- **`GET /api/mobile/v1/status`** 增 `serverTime`（number，毫秒，宿主当前时间）与
  `tailscaleUrls`（string[]，只来自 Tailscale 状态 `tailscaleUrl` 与用户配置 `tailscaleUrls`，
  不复用 LAN / IPv6 / 手填直连 / 中转 / 自定义线路候选）。
- **`POST /api/mobile/v1/host-settings/secret`**：body `{ ns, ref, action: 'describe'|'set'|'unset', value? }`。
  `ref` 必须属于该命名空间在 settings.describe 里声明的 `credentialRef` / `credentialRefs`
  （`web-deepseek-api` 多 ref 各自独立），否则 `400 secret-ref-not-declared`；未知命名空间
  `404 namespace-not-found`；`set` 空值 `400 bad-request`；宿主无 credentials 服务
  `503 credentials-unavailable`；`writable:false` → `403 credential-not-writable`；当前来源为
  `env` / `project-env` / `user-env` 时拒绝覆盖 `409 credential-source-env`（带 `source`）。
  响应 `{ ok:true, ns, ref, configured, source?, writable }`，不含 value 与 masked；不写日志。
- **`POST /api/mobile/v1/session/goal`**：动作集 `create | edit | pause | resume | complete | clear`。
  `create` 无 `ref`（`{ sessionId, action:'create', objective, maxGoalRounds? }` → `{ ok:true, ref:{id,revision} }`）；
  `edit/pause/resume/complete/clear` 带 `ref:{id,revision}` 做 CAS。宿主 `GOAL_*` 码保留：
  `GOAL_NOT_FOUND`→404、`GOAL_ALREADY_EXISTS`/`GOAL_STALE_REVISION`→409、`GOAL_INVALID_*`→400、
  `GOAL_AGENT_NOT_LIVE`/`GOAL_STATE_CORRUPT`→502。
- **`GET /api/mobile/v1/session/goal/history`**（query：`sessionId`、`beforeSeq`、`limit`）：过滤会话日志
  `goal/change` 事件（`session/events`/`session/page` 区间全事件），最新在前（seq 降序）。item：
  快照 `{ seq, time, operation, goal:{id,revision,objective,phase,blockedReason?,maxGoalRounds},
  roundsStarted, createdAt, updatedAt }`；clear `{ seq, time, operation:'clear', cleared:{id,revision}, clearedAt }`。
  响应 `{ ok:true, items, hasMore, nextBeforeSeq }`；`limit` 默认 20、上限 50；单请求最多扫 12 页，
  `nextBeforeSeq` 是下一页传给 `beforeSeq` 的游标（无更多为 `null`）；`hasMore:false` 时不再翻页。
- **`POST /api/mobile/v1/session/plan-mode`**：body `{ sessionId, active:boolean }`，走
  `commands/execute` 的斜杠命令 /plan 或 /plan off，读 `plan` 投影；响应 `{ ok:true, active, pending }`，
  `pending` 是投影的布尔待生效标记（不是 `planMode.get().pending` 的目标状态）。未知命令 /
  缺投影 / 缺网关 → `503 plan-unavailable`；命令 `result.kind==='error'` → `409 plan-command-failed`。
- **`GET /api/mobile/v1/jobs/follow`**（query：`sessionId`、`jobId`、`from`；SSE）：直接调
  `jobController.follow({sessionId?,jobId,from?}, signal)`。帧 JSON（`data: <json>\n\n`，15s 注释心跳）：
  `{type:'opened',sessionId,jobId,job,from}`、`{type:'output',sessionId,jobId,chunks,next,lossy?}`、
  `{type:'status',sessionId,jobId,job}`（写入后关闭）。首帧前 `JOB_NOT_FOUND`/`JOB_FOREIGN_SESSION`
  → `404 job-not-found`（不泄漏存在性）；其他失败 `502 jobs_failed`；缺服务
  `503 jobs-unavailable`；非法 `from`/缺 `jobId` `400 bad-request`；流中途错误发
  `{type:'error',sessionId,jobId,error:{code,message}}` 后关闭。`from` 续传取上一帧 `output.next`；
  `lossy:true` 表示起始偏移前有字节已被淘汰，客户端提示缺口并从 `next` 继续。
  `/jobs/start` 仍恒 `501 jobs-start-unsupported`（设计上不开放启动）。
- **`POST /api/mobile/v1/feedback`**：body `{ content, threadKey?, context? }`；`content` 非空且
  ≤4000 字；自检/探针内容与只有面板标题+详情的状态提示不提交（`400 feedback-self-test` /
  `feedback-status-only`）；进程内限流（≥1.5s 间隔、5 条/分钟）→ `429 feedback-rate-limited`
  （带 `retryAfterMs`）；成功 `{ ok:true, threadKey, message }`；上游错误 `502 feedback-failed`、
  超时 `504 feedback-timeout`；回显不含密钥。
  **`GET /api/mobile/v1/feedback/thread`**（query：`threadKey`）：`{ ok:true, thread:{ id, thread_key, status,
  messages:[{id,author,content,created_at,attachments}], created_at?, last_user_at?, last_staff_at? } }`；
  缺 key `400 bad-request`、不存在 `404 feedback-thread-not-found`。
- **`GET /api/mobile/v1/announcements`**：读宿主侧 `announcementsFile`（state 配置，缺省
  `$DSH_HOME/announcements.json`），滤掉 `expiresAt <= now`，按 `publishedAt` 降序返回
  `{ ok:true, items:[{ id, title, body, url?, publishedAt, expiresAt?, level? }] }`；文件缺失 /
  畸形回 `{ ok:true, items:[] }`，不访问外部网络。
- **App 客户端**：`setApiLocale('zh-CN'|'en')` 动态 `Accept-Language`（普通请求 / 上传分片 / SSE）；
  统一指数退避重试仅用于 GET、fileRead/range 下载、上传分片与带幂等键请求（`session/send` 复用
  `clientMessageId`），写操作不盲目重试；新增 `createGoal`/`completeGoal`/`goalHistory`/`setPlanMode`、
  `jobsFollow`（`jobsStart` 显式返回 unsupported）、`feedbackSubmit`/`feedbackThread`、`announcements`、
  `hostWeb`、`hostSecret`/`describeHostSecret`/`setHostSecret`/`clearHostSecret`、`previewConnection`。

**公开（无需鉴权）**

- `GET /api/mobile/v1/health` — 服务探活，回服务名与版本。
- `POST /api/mobile/v1/remote-computers/pair` — 电脑独立配对（一次性加密邀请，不使用移动端鉴权）。

**状态与连接**

- `GET /api/mobile/v1/status` — 心跳与状态快照（中转地址、p2p 状态、`serverTime`、`tailscaleUrls` 等）。
- `/api/mobile/v1/connection-info` — 局域网 / IPv6 直连候选地址。
- `/api/mobile/v1/tunnel` — 直连隧道地址申请。
- `/api/mobile/v1/p2p/rendezvous` — 点对点隧道会合。
- `/api/mobile/v1/mux` — 对话页长连接（WebSocket 升级路由，帧契约见 mux 长连接设计文档）。

**凭据、设备与同步**

- `/api/mobile/v1/history-key` — 实例历史密钥（HK）的按需补发通道（Tailscale 客户端专享，不归中转）。

**本机画像与学习**

- `/api/mobile/v1/device-profile` — GET 读本机画像（每实例一份，落 dshHome）。
- `POST /api/mobile/v1/device-profile/refresh` — 重算本机画像。
- `POST /api/mobile/v1/device-profile/study` — 归纳学习层（宿主代问模型，手机不直连模型）。
- `/api/mobile/v1/learning-switches` — 学习开关（同路径按 method 分派：GET 读、POST 切）。

**会话**

- `/api/mobile/v1/sessions`、`/api/mobile/v1/monitor`、`/api/mobile/v1/session`、`/api/mobile/v1/session/messages`、`/api/mobile/v1/session/step`
- `/api/mobile/v1/session/changes`、`/api/mobile/v1/session/turn-steps`、`/api/mobile/v1/session/stop-summary`
- `/api/mobile/v1/session/run-timeline`、`/api/mobile/v1/session/turn-outline`、`/api/mobile/v1/session/answer-sources`
- `/api/mobile/v1/session/attachment`、`/api/mobile/v1/session/local-image`、`/api/mobile/v1/session/file`、`/api/mobile/v1/file/read`、`/api/mobile/v1/file/stat`
- `/api/mobile/v1/session/artifacts`、`/api/mobile/v1/session/archive`（会话产出清单，打包与归档）
- `/api/mobile/v1/session/send`、`/api/mobile/v1/session/delivery`、`/api/mobile/v1/session/head`、`/api/mobile/v1/session/read`
- `/api/mobile/v1/session/stop`、`/api/mobile/v1/session/rename`、`/api/mobile/v1/session/fork`、`/api/mobile/v1/session/new`
- `/api/mobile/v1/session/models`、`/api/mobile/v1/session/select-model`、`/api/mobile/v1/session/model-option`、`/api/mobile/v1/session/team-mode`
- `/api/mobile/v1/session/stats`、`/api/mobile/v1/stats/overview`、`/api/mobile/v1/session/search`
- `/api/mobile/v1/session/goal`、`/api/mobile/v1/session/goal/history`、`/api/mobile/v1/session/plan-mode`、`/api/mobile/v1/session/queue/update`、`/api/mobile/v1/commands`
- `/api/mobile/v1/session/write-body` — 把这一轮的回答落成文件（带正文落盘）。
- `/api/mobile/v1/session/side-question` — 侧边提问（宿主无"不落日志跑一轮"能力时如实回 `side-question-unsupported`）。
- `/api/mobile/v1/session/stream`（流式响应）、`/api/mobile/v1/events/stream`（设备事件流）

**目录缓存与变更信号**

- `/api/mobile/v1/commands` 的 `sessionId` 可以省略：不带时回这台设备最近一次问到的命令目录
  副本（一条都没问过就是空表）。命令注册表变更后副本作废，下次再问就重新攒。
- 带会话号时，如果这条会话当前不是活动 Agent（闲置对话），宿主命令注册表查不到它。插件会
  先把它按需恢复成活动 Agent（与打开一条会话同一条路，`session/follow` 带 `activate`）再取
  目录；同一个会话有冷却，不会反复唤醒。恢复不了就照旧回空表。
- 设备事件流会推 `device/catalog-changed`：`{ kinds: ['commands' | 'models'], at }`，只说哪几类
  目录变了、不带内容。客户端收到把对应缓存作废；正开着相关面板的再回源一次即可。这条信号
  只来自电脑上的真实变更（装 / 卸插件、加模型渠道），没有轮询。
- `/api/mobile/v1/question/respond`、`/api/mobile/v1/approval/respond`、`/api/mobile/v1/action-card/act`
  — 提问 / 审批 / 官方操作卡的应答。

**agent 预设**

- `/api/mobile/v1/agent-presets`、`/api/mobile/v1/agent-presets/read`、`/api/mobile/v1/agent-presets/copy`、`/api/mobile/v1/agent-presets/remove`、`/api/mobile/v1/agent-presets/default`

**工作区与目录**

- `/api/mobile/v1/workspaces`、`/api/mobile/v1/directory/list`、`/api/mobile/v1/directory/roots`、`/api/mobile/v1/directory/listing`、`/api/mobile/v1/directory/create`
- `/api/mobile/v1/workspace/create`、`/api/mobile/v1/workspace/delete`、`/api/mobile/v1/workspace/move`、`/api/mobile/v1/workspace/move-session`、`/api/mobile/v1/workspace/rename`
- `/api/mobile/v1/workspace/archive-session`、`/api/mobile/v1/workspace/unarchive-session`、`/api/mobile/v1/workspace/pin-session`、`/api/mobile/v1/workspace/unpin-session`、`/api/mobile/v1/workspace/clear-archived`

**git**

- `/api/mobile/v1/git/repo`、`/api/mobile/v1/git/status`、`/api/mobile/v1/git/diff`、`/api/mobile/v1/git/log`、`/api/mobile/v1/git/show`、`/api/mobile/v1/git/branches`、`/api/mobile/v1/git/overview`
- `/api/mobile/v1/git/stage`、`/api/mobile/v1/git/unstage`、`/api/mobile/v1/git/commit`、`/api/mobile/v1/git/checkout`、`/api/mobile/v1/git/push`、`/api/mobile/v1/git/commit-message`
- `/api/mobile/v1/git/prs`、`/api/mobile/v1/git/pr/checks`、`/api/mobile/v1/git/pr/ready`、`/api/mobile/v1/git/pr/merge`、`/api/mobile/v1/git/pr/comments` — GitHub PR 一层（封闭动词，只读 / 标可评审 / 合并 / 读评论）。
- `/api/mobile/v1/git/forge/capabilities`、`/api/mobile/v1/git/forge/state`、`/api/mobile/v1/git/forge/diff`、`/api/mobile/v1/git/forge/checks`、`/api/mobile/v1/git/forge/commits`、`/api/mobile/v1/git/forge/review`、`/api/mobile/v1/git/forge/reviewers`、`/api/mobile/v1/git/forge/viewed` — Forge 评审只读链与查看标记。
- `POST /api/mobile/v1/git/forge/track`、`/api/mobile/v1/git/forge/dismiss`、`/api/mobile/v1/git/forge/review-write`、`/api/mobile/v1/git/forge/submit-review`、`/api/mobile/v1/git/forge/rerun-checks`、`/api/mobile/v1/git/forge/request-reviews`、`/api/mobile/v1/git/forge/update-branch`、`/api/mobile/v1/git/forge/ready`、`/api/mobile/v1/git/forge/merge` — Forge 评审受控写动作（仅 POST）。
- `/api/mobile/v1/git/worktree/state` — 官方工作树状态读。
- `POST /api/mobile/v1/git/worktree/cleanup`、`/api/mobile/v1/git/worktree/request`、`/api/mobile/v1/git/worktree/cancel`、`/api/mobile/v1/git/worktree/stop`、`/api/mobile/v1/git/worktree/retry`、`/api/mobile/v1/git/worktree/restore`、`/api/mobile/v1/git/worktree/continue` — 工作树生命周期写动作（仅 POST）。

**宿主设置、模型、渠道与技能**

- `/api/mobile/v1/host-settings`、`/api/mobile/v1/host-settings/mutate`、`/api/mobile/v1/host-settings/secret`、`/api/mobile/v1/llm/providers`、`/api/mobile/v1/llm/models`
- `/api/mobile/v1/model-meta`、`/api/mobile/v1/model-meta/apply`
- `/api/mobile/v1/channels`、`/api/mobile/v1/channels/discover`、`/api/mobile/v1/channels/save`、`/api/mobile/v1/channels/delete`
- `/api/mobile/v1/deepseek-account`、`/api/mobile/v1/session-log`、`/api/mobile/v1/host-web`（网页版一次性登录令牌）
- `/api/mobile/v1/skills` — 技能目录只读代理。
- `/api/mobile/v1/skill/list`、`/api/mobile/v1/skill/content`、`/api/mobile/v1/skill/create`、`/api/mobile/v1/skill/save`、`/api/mobile/v1/skill/delete`、`/api/mobile/v1/skill/trash`、`/api/mobile/v1/skill/trash/restore` — 技能文件编辑写侧（固定技能根 + 合法技能名）。

**子代理与引用**

- `/api/mobile/v1/subagents`、`/api/mobile/v1/subagents/prompt`、`/api/mobile/v1/subagents/interrupt`
- `/api/mobile/v1/file-references`、`/api/mobile/v1/session-references`

**定时任务**

- `/api/mobile/v1/schedule/catalog`、`/api/mobile/v1/schedule/list`、`/api/mobile/v1/schedule/history`、`/api/mobile/v1/schedule/view`、`/api/mobile/v1/schedule/delete`
- `/api/mobile/v1/schedule/create`、`/api/mobile/v1/schedule/update`、`/api/mobile/v1/schedule/pause`、`/api/mobile/v1/schedule/resume`、`/api/mobile/v1/schedule/run`

**文件、后台任务与项目写入**

- `/api/mobile/v1/file/create`、`/api/mobile/v1/file/delete`、`/api/mobile/v1/file/rename`
- `/api/mobile/v1/jobs/cancel`、`/api/mobile/v1/jobs/start`（恒 501）、`/api/mobile/v1/jobs/follow`（SSE 任务过程）
- `/api/mobile/v1/feedback`、`/api/mobile/v1/feedback/thread` — 反馈提交与线程读取。
- `/api/mobile/v1/announcements` — 宿主侧公告列表（默认空列表、过滤过期）。
- `/api/mobile/v1/project/writes` — 项目写入暂停开关（GET 读、POST 切）。

**插件**

- `/api/mobile/v1/plugins`、`/api/mobile/v1/plugin/self`、`/api/mobile/v1/plugin/self/auto`
- `/api/mobile/v1/plugin/catalog` — 插件市场清单（只读、带 10 分钟缓存）。
- `/api/mobile/v1/plugin/market`、`/api/mobile/v1/plugin/market/registries`、`/api/mobile/v1/plugin/market/detail`、`/api/mobile/v1/plugin/market/remove`、`/api/mobile/v1/plugin/market/inspect`、`/api/mobile/v1/plugin/market/install`、`/api/mobile/v1/plugin/market/versions`、`/api/mobile/v1/plugin/market/update`、`/api/mobile/v1/plugin/market/progress`、`/api/mobile/v1/plugin/market/cancel`、`/api/mobile/v1/plugin/market/enabled`
- `/api/mobile/v1/plugin/update/status`、`/api/mobile/v1/plugin/update/check`、`/api/mobile/v1/plugin/update/apply`、`/api/mobile/v1/plugin/update/defer` — 插件更新检查 / 应用 / 本轮推迟。

**扩展**

- `/api/mobile/v1/extension/cards`、`/api/mobile/v1/extension/card-state`、`/api/mobile/v1/extension/action`、`/api/mobile/v1/extension/data`
- `/api/mobile/v1/extension/dev/packages`、`/api/mobile/v1/extension/dev/file`、`/api/mobile/v1/extension/dev/archive`
- `/api/mobile/v1/extension/catalog`、`/api/mobile/v1/extension/catalog/file`、`/api/mobile/v1/extension/catalog/archive`

**上传、收件箱**

- `/api/mobile/v1/upload/begin`、`/api/mobile/v1/upload/chunk`、`/api/mobile/v1/upload/finish`、`/api/mobile/v1/upload/abort`
- `/api/mobile/v1/inbox/status`、`/api/mobile/v1/inbox/clear`、`/api/mobile/v1/inbox/auto`

**远程电脑与中转控制**

- `/api/mobile/v1/remote-computers/pair`、`/api/mobile/v1/remote-computers/tunnel`（升级路由）— 远程电脑配对与隧道入口。
- `/api/mobile/v1/relay/config`、`/api/mobile/v1/relay/config/save`、`/api/mobile/v1/relay/enabled`、`/api/mobile/v1/relay/revoke-all`
- `/api/mobile/v1/relay/reconnect`、`/api/mobile/v1/relay/restart-sidecar`、`/api/mobile/v1/relay/check-port`、`/api/mobile/v1/relay/probe`、`/api/mobile/v1/relay/diagnostics`

**其它**

- `/api/mobile/v1/narration` — 过程播报开关。
- `/api/mobile/v1/preview` — 内置浏览器预览（WebSocket 升级路由）。

**历史 / 已下线（宿主不再注册，勿再调用）**

旧版曾列出的性能埋点、推送令牌、总管账本（tasks / knowledge）、手机状态与宠物包等端点已从宿主路由表撤下；
当前客户端若仍引用会得到 404，请以本节的当前清单为准。

---

## 5. 待补

以下内容本文只给出了基础口径，逐条字段与示例留待后续补充：

- 各业务端点的请求/响应字段（尤其会话发送、流式（SSE）帧、附件上传 v3 分片）。
- 明文 SSE 帧与二进制分片的完整示例。
- 压缩协商（`accept-encoding: gzip`）的响应形态。
