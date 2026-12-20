// Session list/detail, models, commands, approvals, questions and goals wire DTOs.
// 单一真源：packages/protocol/src/contracts/api/sessions.ts（App 通过 @dsh-mobile/protocol/contracts/api/sessions 消费）。
// App 连接态类型（MobileSession / ActiveSession / SessionRuntime）不属于 wire 契约，留在 App。

import type { PendingInteraction } from './common';

export interface SessionRow {
  sessionId: string;
  title: string;
  running: boolean;
  blank?: boolean;
  cwd?: string | null;
  agentPreset?: string;
  pinned?: boolean;
  archived?: boolean;
  scheduled?: boolean;
  completed?: boolean;
  lastTurnError?: string;
  pendingInteraction?: PendingInteraction | null;
  pendingCard?: Record<string, unknown> | null;
  lastTurn?: Record<string, unknown> | null;
  lastMessage?: { role?: string; text?: string; time?: number } | null;
  updatedAt?: number;
  worktree?: { branch?: string };
  origin?: string;
  parentSessionId?: string;
  [key: string]: unknown;
}

export interface SessionsBody {
  ok: true;
  items: SessionRow[];
  hasMore?: boolean;
  generatedAt?: number;
  revision?: string;
  emptyConfirmed?: boolean;
  unchanged?: boolean;
  stale?: boolean;
}

export interface NewSessionBody {
  ok: true;
  sessionId: string;
  cwd?: string | null;
}

export interface SendMessageBody {
  ok: true;
  accepted?: boolean;
  handledAs?: string;
  [key: string]: unknown;
}

export interface SessionDetail {
  sessionId: string;
  cwd?: string | null;
  title?: string;
  blank?: boolean;
  agentPreset?: string;
  lastSeq?: number;
  lastMessage?: { role?: string; text?: string; at?: number } | null;
}

export interface SessionDetailBody {
  ok: true;
  session: SessionDetail;
}

export interface SessionSearchItem {
  sessionId: string;
  snippet: string;
}

export interface SessionSearchBody {
  ok: true;
  items: SessionSearchItem[];
  hasMore?: boolean;
}

export interface SessionForkBody {
  ok: true;
  sessionId: string;
  [key: string]: unknown;
}

export interface SessionModelsCurrent {
  provider?: string;
  model?: string;
  reasoningEffort?: string;
}

export interface SessionModelsEffort {
  id: string;
  name: string;
  description?: string;
}

export interface SessionModelsModel {
  id: string;
  name: string;
  description?: string;
  badge?: { text: string; tone?: string };
  reasoning?: {
    efforts?: SessionModelsEffort[];
    defaultEffort?: string;
  };
}

export interface SessionModelsGroup {
  id: string;
  name: string;
  models: SessionModelsModel[];
}

export interface SessionModelsOptionChoice {
  id: string;
  name: string;
  description?: string;
}

export interface SessionModelsOptionRow {
  id: string;
  title: string;
  value: string;
  choices: SessionModelsOptionChoice[];
}

export interface SessionModelsBody {
  ok: true;
  current?: SessionModelsCurrent;
  defaultModel?: SessionModelsCurrent;
  routable?: boolean;
  routableProviders?: string[];
  groups?: SessionModelsGroup[];
  options?: SessionModelsOptionRow[];
  failures?: Array<{ id?: string; name?: string; message?: string }>;
  revision?: number;
  meta?: Record<string, unknown>;
}

export interface ModelOptionResponse {
  ok: true;
}

export interface CommandItem {
  name: string;
  description: string;
  input?: { hint?: string };
}

export interface CommandsBody {
  ok: true;
  items: CommandItem[];
}

export interface ClearArchivedBody {
  ok: true;
  deleted: number;
}

export interface QueueItem {
  id: string;
  placement?: 'queued' | 'steering' | string;
  message?: {
    id?: string;
    content?: Array<Record<string, unknown>>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface ApprovalCard {
  rpcId: string;
  sessionId: string;
  approvalId: string;
  toolName?: string;
  reason?: string;
  fact?: string;
  factHighlight?: boolean;
  command?: string;
}

export interface QuestionOption {
  label: string;
  description?: string;
}

export interface QuestionItem {
  id: string;
  question: string;
  header?: string;
  detail?: string;
  detailFormat?: string;
  options?: QuestionOption[];
  multiSelect?: boolean;
  intent?: { kind?: string; approve?: string };
  [key: string]: unknown;
}

export interface QuestionCard {
  rpcId: string;
  sessionId: string;
  questions: QuestionItem[];
}

export interface SessionStatsBody {
  ok: true;
  projections: Record<string, unknown>;
}

export interface GoalInfo {
  id: string;
  revision: number;
  objective: string;
  phase: 'active' | 'paused' | 'blocked' | string;
  createdAt?: number;
  updatedAt?: number;
  roundsStarted?: number;
}

export interface GoalRef {
  id: string;
  revision: number;
}

export interface GoalBlockReason {
  code: string;
  message: string;
}

export interface GoalSnapshot {
  id: string;
  revision: number;
  objective: string;
  phase: 'active' | 'paused' | 'blocked' | 'complete' | string;
  blockedReason?: GoalBlockReason;
  maxGoalRounds: number;
}

export interface GoalCreateBody {
  ok: true;
  ref: GoalRef;
  [key: string]: unknown;
}

export interface SessionGoalBody {
  ok: true;
  [key: string]: unknown;
}

export interface GoalHistorySnapshotItem {
  seq: number;
  time: number;
  operation: string;
  goal: GoalSnapshot;
  roundsStarted: number;
  createdAt: number;
  updatedAt: number;
}

export interface GoalHistoryClearItem {
  seq: number;
  time: number;
  operation: 'clear';
  cleared: GoalRef;
  clearedAt: number;
}

export type GoalHistoryItem = GoalHistorySnapshotItem | GoalHistoryClearItem;

export interface GoalHistoryBody {
  ok: true;
  items: GoalHistoryItem[];
  hasMore: boolean;
  nextBeforeSeq: number | null;
}

/** POST /session/plan-mode：`pending` 是 plan 投影的待生效布尔标记（不是目标状态）。 */
export interface SessionPlanModeBody {
  ok: true;
  active: boolean;
  pending: boolean;
}

export interface SessionTeamModeBody {
  ok: true;
  enabled: boolean;
  [key: string]: unknown;
}
