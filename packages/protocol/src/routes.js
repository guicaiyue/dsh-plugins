// 移动端路由表（由宿主 lib/routes/mobile-api.js 生成，勿手改）。
// 生成器：scripts/sync-route-table.mjs；宿主路由变更后运行 `node scripts/sync-route-table.mjs` 更新。
// 只记录已注册的 path 与鉴权档：anonymous 为公开豁免（见 test/mobile-routes.test.cjs PUBLIC_ROUTES），
// 其余均经 guarded（WebSocket 升级路由在服务内鉴权）。HTTP method、since 与 DTO 类型待后续阶段补齐，不在此编造。
'use strict';

const API_PREFIX = '/api/mobile/v1';

const MOBILE_ROUTES = Object.freeze([
  {
    "path": "/api/mobile/v1/action-card/act",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/agent-presets",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/agent-presets/copy",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/agent-presets/default",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/agent-presets/read",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/agent-presets/remove",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/announcements",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/approval/respond",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/channels",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/channels/delete",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/channels/discover",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/channels/save",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/commands",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/connection-info",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/deepseek-account",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/device-profile",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/device-profile/refresh",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/device-profile/study",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/directory/create",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/directory/list",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/directory/listing",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/directory/roots",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/events/stream",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/extension/action",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/extension/card-state",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/extension/cards",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/extension/catalog",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/extension/catalog/archive",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/extension/catalog/file",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/extension/data",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/extension/dev/archive",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/extension/dev/file",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/extension/dev/packages",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/feedback",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/feedback/thread",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/file-references",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/file/create",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/file/delete",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/file/read",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/file/rename",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/file/stat",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/branches",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/checkout",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/commit",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/commit-message",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/diff",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/capabilities",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/checks",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/commits",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/diff",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/dismiss",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/merge",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/ready",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/request-reviews",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/rerun-checks",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/review",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/review-write",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/reviewers",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/state",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/submit-review",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/track",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/update-branch",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/forge/viewed",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/log",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/overview",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/pr/checks",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/pr/comments",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/pr/merge",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/pr/ready",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/prs",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/push",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/repo",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/show",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/stage",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/status",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/unstage",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/worktree/cancel",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/worktree/cleanup",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/worktree/continue",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/worktree/request",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/worktree/restore",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/worktree/retry",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/worktree/state",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/git/worktree/stop",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/health",
    "auth": "anonymous"
  },
  {
    "path": "/api/mobile/v1/history-key",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/host-settings",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/host-settings/mutate",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/host-settings/secret",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/host-web",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/inbox/auto",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/inbox/clear",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/inbox/status",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/jobs/cancel",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/jobs/follow",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/jobs/start",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/learning-switches",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/llm/models",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/llm/providers",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/model-meta",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/model-meta/apply",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/monitor",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/mux",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/narration",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/p2p/rendezvous",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/catalog",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/market",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/market/cancel",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/market/detail",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/market/enabled",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/market/inspect",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/market/install",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/market/progress",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/market/registries",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/market/remove",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/market/update",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/market/versions",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/self",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/self/auto",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/update/apply",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/update/check",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/update/defer",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugin/update/status",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/plugins",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/preview",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/project/writes",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/question/respond",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/relay/check-port",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/relay/config",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/relay/config/save",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/relay/diagnostics",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/relay/enabled",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/relay/probe",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/relay/reconnect",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/relay/restart-sidecar",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/relay/revoke-all",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/remote-computers/pair",
    "auth": "anonymous"
  },
  {
    "path": "/api/mobile/v1/remote-computers/tunnel",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/schedule/catalog",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/schedule/create",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/schedule/delete",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/schedule/history",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/schedule/list",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/schedule/pause",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/schedule/resume",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/schedule/run",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/schedule/update",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/schedule/view",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session-log",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session-references",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/answer-sources",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/archive",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/artifacts",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/attachment",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/changes",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/delivery",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/file",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/fork",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/goal",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/goal/history",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/head",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/local-image",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/messages",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/model-option",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/models",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/new",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/plan-mode",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/queue/update",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/read",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/rename",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/run-timeline",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/search",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/select-model",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/send",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/side-question",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/stats",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/step",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/stop",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/stop-summary",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/stream",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/team-mode",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/turn-outline",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/turn-steps",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/session/write-body",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/sessions",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/skill/content",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/skill/create",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/skill/delete",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/skill/list",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/skill/save",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/skill/trash",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/skill/trash/restore",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/skills",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/stats/overview",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/status",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/subagents",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/subagents/interrupt",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/subagents/prompt",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/tunnel",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/upload/abort",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/upload/begin",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/upload/chunk",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/upload/finish",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/workspace/archive-session",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/workspace/clear-archived",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/workspace/create",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/workspace/delete",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/workspace/move",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/workspace/move-session",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/workspace/pin-session",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/workspace/rename",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/workspace/unarchive-session",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/workspace/unpin-session",
    "auth": "guarded"
  },
  {
    "path": "/api/mobile/v1/workspaces",
    "auth": "guarded"
  }
].map((row) => Object.freeze(row)));

const MOBILE_ROUTE_PATHS = Object.freeze(MOBILE_ROUTES.map((row) => row.path));

const PUBLIC_MOBILE_ROUTE_PATHS = Object.freeze(MOBILE_ROUTES.filter((row) => row.auth === 'anonymous').map((row) => row.path));

function isRegisteredRoute(path) {
  return MOBILE_ROUTE_PATHS.includes(path);
}

module.exports = { API_PREFIX, MOBILE_ROUTES, MOBILE_ROUTE_PATHS, PUBLIC_MOBILE_ROUTE_PATHS, isRegisteredRoute };
