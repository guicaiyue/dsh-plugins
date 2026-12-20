/**
 * ChatScreen 的纯模型/helper：不依赖 React、React Native 组件或样式，
 * 可在 Node/jest 中直接测试。
 */

import { ApiError } from '../../api/client';
import { errorText } from '../../core/errors';
import { defaultTranslate, type TranslateFn } from '../../i18n';
import type { OutboxStatus } from '../../storage/outboxStore';
import type {
  ActionCardDecision,
  ActionCardProposal,
  ActionCardView as ActionCardViewModel,
  AnswerSource,
  GoalInfo,
  JobChunk,
  JobFollowFrame,
  JobView,
  MessageItem,
  QueueItem,
  SessionChangeFile,
  SessionStepDetail,
  StopSummary,
  TurnStep,
} from '../../types/api';

export type ChatItem = MessageItem & {
  outboxId?: string;
  outboxStatus?: OutboxStatus;
  outboxError?: string;
};

export type InsightKind = 'sources' | 'changes' | 'summary';

/** 兼容旧调用与测试的中文静态标签；新 UI 使用 INSIGHT_TITLE_KEYS / SOURCE_KIND_KEYS 走 t()。 */
export const INSIGHT_TITLES: Record<InsightKind, string> = {
  sources: defaultTranslate('chat.insight.sources'),
  changes: defaultTranslate('chat.insight.changes'),
  summary: defaultTranslate('chat.insight.summary'),
};

export const SOURCE_KIND_LABELS: Record<AnswerSource['kind'], string> = {
  web: defaultTranslate('chat.source.web'),
  search: defaultTranslate('chat.source.search'),
  file: defaultTranslate('chat.source.file'),
};

export const INSIGHT_TITLE_KEYS = {
  sources: 'chat.insight.sources',
  changes: 'chat.insight.changes',
  summary: 'chat.insight.summary',
} as const;

export const SOURCE_KIND_KEYS = {
  web: 'chat.source.web',
  search: 'chat.source.search',
  file: 'chat.source.file',
} as const;

export function changeLabelOf(
  file: SessionChangeFile,
  t: TranslateFn = defaultTranslate,
): string {
  const hasOld = typeof file.oldText === 'string';
  const hasNew = typeof file.newText === 'string';
  if (hasOld && hasNew) {
    return t('chat.change.modified');
  }
  if (hasNew) {
    return t('chat.change.added');
  }
  if (hasOld) {
    return t('chat.change.deleted');
  }
  return t('chat.change.modified');
}

export function changePreviewText(text: string): string {
  return text.length > 400 ? `${text.slice(0, 400)}…` : text;
}

export function stopSummaryIsEmpty(summary: StopSummary): boolean {
  return (
    summary.did.length === 0 &&
    summary.saw.length === 0 &&
    (summary.unfinished?.length ?? 0) === 0 &&
    !summary.closing &&
    (summary.outboundCount ?? 0) <= 0
  );
}

export interface ProcessState {
  itemId: string;
  turn?: number;
  steps: TurnStep[];
  count: number;
  hasMoreOlder: boolean;
  olderSteps: TurnStep[];
  cursor: string | null;
  loadingMore: boolean;
  error: string | null;
}

export interface StepDetailState {
  step: TurnStep;
  data: SessionStepDetail | null;
  loading: boolean;
  error: string | null;
}

export function turnProcessOf(
  item: MessageItem,
): { steps: TurnStep[]; count: number; hasMoreOlder: boolean } | null {
  const raw = (item as Record<string, unknown>).turnProcess;
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const process = raw as {
    steps?: unknown;
    count?: unknown;
    stepsTruncated?: unknown;
  };
  const steps = Array.isArray(process.steps)
    ? process.steps.filter(
        (step): step is TurnStep =>
          Boolean(step) &&
          typeof step === 'object' &&
          typeof (step as { kind?: unknown }).kind === 'string',
      )
    : [];
  const count =
    typeof process.count === 'number' && Number.isFinite(process.count)
      ? process.count
      : steps.length;
  if (steps.length === 0 && count <= 0) {
    return null;
  }
  return {
    steps,
    count,
    hasMoreOlder: process.stepsTruncated === true || count > steps.length,
  };
}

export function stepKey(step: TurnStep): string {
  return [
    step.kind,
    step.callId || '',
    step.index ?? '',
    step.seq ?? '',
    step.resultSeq ?? '',
    step.name || '',
  ].join('|');
}

export function stepStateLabel(
  state: string | undefined,
  t: TranslateFn = defaultTranslate,
): string {
  switch (state) {
    case 'running':
      return t('chat.step.running');
    case 'ok':
      return t('chat.step.ok');
    case 'error':
      return t('chat.step.error');
    case 'stopped':
      return t('chat.step.stopped');
    default:
      return state || '';
  }
}

/** 「保存为文件」错误映射：保留定向提示，其余优先显示 API message。 */
export function saveBodyErrorText(
  error: unknown,
  t: TranslateFn = defaultTranslate,
): string {
  if (error instanceof ApiError) {
    if (error.code === 'file-exists') {
      return t('chat.save.fileExists');
    }
    if (error.code === 'no-cwd') {
      return t('chat.save.noCwd');
    }
    if (error.message) {
      return error.message;
    }
    const fallbacks: Record<
      string,
      | 'chat.save.outsideAllowed'
      | 'chat.save.parentMissing'
      | 'chat.save.invalidFormat'
      | 'chat.save.invalidContent'
    > = {
      'outside-allowed': 'chat.save.outsideAllowed',
      'parent-missing': 'chat.save.parentMissing',
      'invalid-format': 'chat.save.invalidFormat',
      'invalid-content': 'chat.save.invalidContent',
    };
    const key = fallbacks[error.code];
    return key
      ? t(key)
      : t('chat.save.failedWithCode', { code: error.code });
  }
  return errorText(error);
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function readGoal(projections: Record<string, unknown>): GoalInfo | null {
  const raw = asRecord(projections.goal);
  if (!raw) {
    return null;
  }
  const inner = asRecord(raw.goal) || raw;
  const objective =
    typeof inner.objective === 'string' ? inner.objective : '';
  const id = typeof inner.id === 'string' ? inner.id : '';
  if (!id && !objective) {
    return null;
  }
  const phase =
    typeof inner.phase === 'string' && inner.phase ? inner.phase : 'active';
  const createdAt =
    typeof raw.createdAt === 'number'
      ? raw.createdAt
      : typeof inner.createdAt === 'number'
        ? inner.createdAt
        : undefined;
  const updatedAt =
    typeof raw.updatedAt === 'number'
      ? raw.updatedAt
      : typeof inner.updatedAt === 'number'
        ? inner.updatedAt
        : undefined;
  const roundsStarted =
    typeof raw.roundsStarted === 'number'
      ? raw.roundsStarted
      : typeof inner.roundsStarted === 'number'
        ? inner.roundsStarted
        : undefined;
  return {
    id,
    revision: typeof inner.revision === 'number' ? inner.revision : 0,
    objective,
    phase,
    createdAt,
    updatedAt,
    roundsStarted,
  };
}

export function goalPhaseLabel(
  phase: string,
  t: TranslateFn = defaultTranslate,
): string {
  switch (phase) {
    case 'active':
      return t('chat.goal.active');
    case 'paused':
      return t('chat.goal.paused');
    case 'blocked':
      return t('chat.goal.blocked');
    case 'complete':
      return t('chat.goal.complete');
    default:
      return phase || t('chat.goal.unknown');
  }
}

/** 兼容旧调用与测试的中文静态标签；新 UI 使用 jobStatusLabel(status, t)。 */
export const JOB_STATUS_LABELS: Record<string, string> = {
  running: defaultTranslate('chat.job.running'),
  completed: defaultTranslate('chat.job.completed'),
  failed: defaultTranslate('chat.job.failed'),
  killed: defaultTranslate('chat.job.killed'),
  stopping: defaultTranslate('chat.job.stopping'),
  pending: defaultTranslate('chat.job.pending'),
};

export function jobStatusLabel(
  status: string,
  t: TranslateFn = defaultTranslate,
): string {
  switch (status) {
    case 'running':
      return t('chat.job.running');
    case 'completed':
      return t('chat.job.completed');
    case 'failed':
      return t('chat.job.failed');
    case 'killed':
      return t('chat.job.killed');
    case 'stopping':
      return t('chat.job.stopping');
    case 'pending':
      return t('chat.job.pending');
    default:
      return status || t('chat.job.unknown');
  }
}

export function jobCancellable(status: string): boolean {
  return status === 'running' || status === 'stopping' || status === 'pending';
}

export function readActionCards(
  projections: Record<string, unknown>,
): ActionCardViewModel | null {
  const raw = asRecord(projections.actionCards);
  if (!raw) {
    return null;
  }
  const proposals: Record<string, ActionCardProposal> = {};
  const rawProposals = asRecord(raw.proposals);
  if (rawProposals) {
    for (const [key, value] of Object.entries(rawProposals)) {
      const item = asRecord(value);
      if (!item) {
        continue;
      }
      const cardId =
        typeof item.cardId === 'string' && item.cardId ? item.cardId : key;
      const action = typeof item.action === 'string' ? item.action : '';
      const title = typeof item.title === 'string' ? item.title : '';
      if (!action && !title) {
        continue;
      }
      proposals[cardId] = {
        cardId,
        turn: typeof item.turn === 'number' ? item.turn : 0,
        action,
        title,
        brief: typeof item.brief === 'string' ? item.brief : '',
        details: asRecord(item.details) || {},
      };
    }
  }
  const decisions: Record<string, ActionCardDecision> = {};
  const rawDecisions = asRecord(raw.decisions);
  if (rawDecisions) {
    for (const [key, value] of Object.entries(rawDecisions)) {
      const item = asRecord(value);
      if (!item) {
        continue;
      }
      const cardId =
        typeof item.cardId === 'string' && item.cardId ? item.cardId : key;
      const phase = typeof item.phase === 'string' ? item.phase : '';
      if (!phase) {
        continue;
      }
      decisions[cardId] = {
        cardId,
        action: typeof item.action === 'string' ? item.action : '',
        phase,
        data: asRecord(item.data) || {},
      };
    }
  }
  if (Object.keys(proposals).length === 0) {
    return null;
  }
  return { proposals, decisions };
}

export function isRetryableOutboxError(error: unknown): boolean {
  if (error instanceof ApiError) {
    if (error.status === 408 || error.status === 429) {
      return true;
    }
    return error.status >= 500 || error.status === 0;
  }
  return true;
}

export function messageText(
  item: MessageItem,
  t: TranslateFn = defaultTranslate,
): string {
  if (item.text) {
    return item.text;
  }
  const blocks = Array.isArray(item.blocks) ? item.blocks : [];
  const text = blocks
    .filter(block => block && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text ?? '')
    .join('');
  if (text) {
    return text;
  }
  if (Array.isArray(item.images) && item.images.length > 0) {
    return t('chat.message.imageCount', { count: item.images.length });
  }
  return t('chat.message.nonText');
}

/**
 * 聊天区只把真正的 user/assistant 消息画成气泡。
 *
 * `/session/messages` 会与消息混排下发结构化行（`kind: 'turn-error' / 'command' /
 * 'compaction' / 'wake'` 等），它们没有 `role`/正文；目标操作（`goal/change`）触发
 * 自动轮次后，这类行若被当成普通消息渲染，就会出现 header 只有「操作/Operation」
 * 按钮、正文 `[非文本内容]` 的空白气泡。未知角色（如投影/事件误入的 `operation`）
 * 同样不应当作聊天消息显示。
 */
export function isChatBubbleItem(item: MessageItem): boolean {
  if (!item || typeof item !== 'object') {
    return false;
  }
  if (item.kind !== undefined) {
    return false;
  }
  return item.role === 'user' || item.role === 'assistant';
}

/** 过滤出聊天区应显示的消息（保留原顺序，不修改输入数组）。 */
export function displayableMessages(items: MessageItem[]): MessageItem[] {
  return items.filter(isChatBubbleItem);
}

export interface TurnErrorNoticeItem {
  id: string;
  message: string;
  code?: string;
  turn?: number;
  seq?: number;
  time?: number;
}

/** 把 `kind: 'turn-error'` 结构化行读成可见错误提示；非 turn-error 返回 null。 */
export function readTurnError(
  item: MessageItem,
  t: TranslateFn = defaultTranslate,
): TurnErrorNoticeItem | null {
  if (!item || typeof item !== 'object' || item.kind !== 'turn-error') {
    return null;
  }
  const rawMessage =
    typeof item.message === 'string' ? item.message.trim() : '';
  const rawText = typeof item.text === 'string' ? item.text.trim() : '';
  const message = rawMessage || rawText || t('chat.turnError.fallback');
  const code =
    typeof item.code === 'string' && item.code.trim()
      ? item.code.trim()
      : undefined;
  const turn =
    typeof item.turn === 'number' && Number.isFinite(item.turn)
      ? item.turn
      : undefined;
  const seq =
    typeof item.seq === 'number' && Number.isFinite(item.seq)
      ? item.seq
      : undefined;
  const time =
    typeof item.time === 'number' && Number.isFinite(item.time)
      ? item.time
      : undefined;
  const id =
    typeof item.id === 'string' && item.id
      ? item.id
      : `turn-error-${seq ?? 'x'}`;
  return {
    id,
    message,
    ...(code ? { code } : {}),
    ...(turn !== undefined ? { turn } : {}),
    ...(seq !== undefined ? { seq } : {}),
    ...(time !== undefined ? { time } : {}),
  };
}

/** 提取所有 turn-error 结构化行的可见错误提示（保持原顺序）。 */
export function turnErrorNotices(
  items: MessageItem[],
  t: TranslateFn = defaultTranslate,
): TurnErrorNoticeItem[] {
  const out: TurnErrorNoticeItem[] = [];
  for (const item of items) {
    const notice = readTurnError(item, t);
    if (notice) {
      out.push(notice);
    }
  }
  return out;
}

export type ChatRow =
  | { type: 'message'; key: string; item: ChatItem }
  | { type: 'turnError'; key: string; notice: TurnErrorNoticeItem };

/**
 * 组装聊天列表行：user/assistant 消息按原顺序进入气泡；
 * `turn-error` 单独成为错误提示行（不伪装成消息气泡、不走 `messageText`）；
 * 其它结构化行（command/compaction/wake 等）继续忽略。
 */
export function chatRowsOf(
  messages: MessageItem[],
  extras: ChatItem[] = [],
  t: TranslateFn = defaultTranslate,
): ChatRow[] {
  const rows: ChatRow[] = [];
  for (const item of messages) {
    if (item && item.kind === 'turn-error') {
      const notice = readTurnError(item, t);
      if (notice) {
        const seq = typeof item.seq === 'number' ? item.seq : '';
        rows.push({
          type: 'turnError',
          key: `turn-error:${notice.id}:${seq}`,
          notice,
        });
      }
      continue;
    }
    if (isChatBubbleItem(item)) {
      rows.push({
        type: 'message',
        key: item.id,
        item: item as ChatItem,
      });
    }
  }
  for (const item of extras) {
    if (isChatBubbleItem(item)) {
      rows.push({ type: 'message', key: item.id, item });
    }
  }
  return rows;
}

export function stringField(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value ? value : undefined;
}

export function formatTime(time?: number): string {
  if (!time) {
    return '';
  }
  const date = new Date(time);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export interface LiveStepEntry {
  key: string;
  step?: {
    summary?: string;
    name?: string;
    kind?: string;
    state?: string;
  };
}

export interface JobEntry {
  id: string;
  kind: string;
  label: string;
  status: string;
  detail?: string;
  startedAt?: number;
  finishedAt?: number;
}

export function liveStepLabel(entry: LiveStepEntry): string {
  const step = entry.step || {};
  return step.summary || step.name || step.kind || entry.key;
}

export function questionReplyOf(
  item: MessageItem,
): {
  questions: Array<{ id: string; question: string }>;
  answers: Array<{ id: string; selected?: string[]; custom?: string }>;
} | null {
  const value = item.questionReply;
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value as Record<string, unknown>;
  return {
    questions: Array.isArray(record.questions)
      ? (record.questions as Array<{ id: string; question: string }>)
      : [],
    answers: Array.isArray(record.answers)
      ? (record.answers as Array<{ id: string; selected?: string[]; custom?: string }>)
      : [],
  };
}

export function oldestSeqOf(items: MessageItem[]): number | null {
  let oldest: number | null = null;
  for (const item of items) {
    if (typeof item.seq === 'number') {
      oldest = oldest === null ? item.seq : Math.min(oldest, item.seq);
    }
  }
  return oldest;
}

export function queueItemText(item: QueueItem): string {
  const content = item.message && item.message.content;
  if (Array.isArray(content)) {
    const text = content
      .filter(
        block =>
          block &&
          block.type === 'text' &&
          typeof block.text === 'string',
      )
      .map(block => String(block.text))
      .join('');
    if (text) {
      return text;
    }
  }
  return typeof item.text === 'string' ? item.text : '';
}

export function normalizeImageMediaType(
  rawType: string | undefined,
  fileName?: string,
): string | null {
  const value = (rawType || '').toLowerCase();
  if (value === 'image/png') {
    return 'image/png';
  }
  if (value === 'image/jpeg' || value === 'image/jpg') {
    return 'image/jpeg';
  }
  if (value === 'image/webp') {
    return 'image/webp';
  }
  if (value === 'image/gif') {
    return 'image/gif';
  }
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.png')) {
    return 'image/png';
  }
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
    return 'image/jpeg';
  }
  if (lower.endsWith('.webp')) {
    return 'image/webp';
  }
  if (lower.endsWith('.gif')) {
    return 'image/gif';
  }
  return null;
}

// ── 目标 / 计划模式 / 任务过程 ────────────────────────────────────────────

export interface PlanModeState {
  active: boolean;
  pending: boolean;
}

/** 从 `/session/stats` 的 projections 读取归一化后的 planMode；投影缺失返回 null。 */
export function readPlanMode(
  projections: Record<string, unknown>,
): PlanModeState | null {
  const raw = asRecord(projections.planMode);
  if (!raw || typeof raw.active !== 'boolean') {
    return null;
  }
  return { active: raw.active, pending: raw.pending === true };
}

/** 目标 CAS 冲突：HTTP 409 或宿主 GOAL_STALE_REVISION / GOAL_ALREADY_EXISTS。 */
export function isGoalConflict(error: unknown): boolean {
  if (!(error instanceof ApiError)) {
    return false;
  }
  return (
    error.status === 409 ||
    error.code === 'GOAL_STALE_REVISION' ||
    error.code === 'GOAL_ALREADY_EXISTS' ||
    error.code === 'goal-conflict' ||
    error.code === 'goal-stale-revision'
  );
}

/** 目标动作错误文案：CAS 冲突、已存在、缺失、宿主失败各有明确提示。 */
export function goalActionErrorText(
  error: unknown,
  t: TranslateFn = defaultTranslate,
): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'GOAL_STALE_REVISION':
      case 'goal-conflict':
      case 'goal-stale-revision':
        return t('goals.error.stale');
      case 'GOAL_ALREADY_EXISTS':
      case 'goal-already-exists':
        return t('goals.error.exists');
      case 'GOAL_NOT_FOUND':
      case 'goal-not-found':
      case 'no-goal':
        return t('goals.error.notFound');
      case 'GOAL_AGENT_NOT_LIVE':
      case 'GOAL_STATE_CORRUPT':
        return t('goals.error.host');
      case 'GOAL_INVALID_MAX_ROUNDS':
        return t('goals.error.maxRounds');
      case 'GOAL_INVALID_OBJECTIVE':
      case 'GOAL_INVALID_EDIT':
        return t('goals.error.objective');
      default:
        return error.message || t('goals.error.generic');
    }
  }
  return errorText(error);
}

/** 计划模式切换错误文案：不可用 / 命令被拒 / 会话忙分开提示。 */
export function planModeErrorText(
  error: unknown,
  t: TranslateFn = defaultTranslate,
): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'plan-unavailable':
        return t('planMode.error.unavailable');
      case 'plan-command-failed':
        return error.message || t('planMode.error.failed');
      case 'session-agent-busy':
        return t('planMode.error.busy');
      default:
        return error.message || t('planMode.error.generic');
    }
  }
  return errorText(error);
}

/** 目标历史 operation 的本地化标签。 */
export function goalHistoryOperationLabel(
  operation: string,
  t: TranslateFn = defaultTranslate,
): string {
  switch (operation) {
    case 'create':
      return t('goals.history.operation.create');
    case 'edit':
      return t('goals.history.operation.edit');
    case 'pause':
      return t('goals.history.operation.pause');
    case 'resume':
      return t('goals.history.operation.resume');
    case 'complete':
      return t('goals.history.operation.complete');
    case 'clear':
      return t('goals.history.operation.clear');
    default:
      return t('goals.history.operation.unknown');
  }
}

const TERMINAL_JOB_STATUSES = new Set([
  'completed',
  'killed',
  'failed',
  'cancelled',
  'canceled',
]);

/** 后台任务是否已经进入终态（终态后 `/jobs/follow` 流结束不再重连）。 */
export function jobFollowTerminal(status: string): boolean {
  return TERMINAL_JOB_STATUSES.has(status);
}

export interface JobFollowErrorInfo {
  code: string;
  message?: string;
}

export interface JobFollowState {
  job: JobView | null;
  status: string;
  chunks: JobChunk[];
  from: number;
  next: number;
  lossy: boolean;
  opened: boolean;
  terminal: boolean;
  error: JobFollowErrorInfo | null;
}

/** 任务过程流的初始状态；`from` 用于首次就从某个偏移开始续传。 */
export function initialJobFollowState(from = 0): JobFollowState {
  const start =
    Number.isFinite(from) && from > 0 ? Math.floor(from) : 0;
  return {
    job: null,
    status: '',
    chunks: [],
    from: start,
    next: start,
    lossy: false,
    opened: false,
    terminal: false,
    error: null,
  };
}

/** 把一条 `/jobs/follow` 帧折进当前状态（opened / output / status / error）。 */
export function applyJobFollowFrame(
  state: JobFollowState,
  frame: JobFollowFrame,
): JobFollowState {
  switch (frame.type) {
    case 'opened': {
      const opened = frame as unknown as {
        job?: JobView;
        from?: number;
      };
      const job = opened.job && typeof opened.job === 'object' ? opened.job : null;
      const from =
        typeof opened.from === 'number' && opened.from >= 0
          ? Math.floor(opened.from)
          : state.from;
      const status =
        job && typeof job.status === 'string' && job.status
          ? job.status
          : state.status;
      return {
        ...state,
        job,
        status,
        from,
        next: from,
        opened: true,
        terminal: jobFollowTerminal(status),
        error: null,
      };
    }
    case 'output': {
      const output = frame as unknown as {
        chunks?: JobChunk[];
        next?: number;
        lossy?: boolean;
      };
      const chunks = Array.isArray(output.chunks)
        ? output.chunks.filter(
            (chunk): chunk is JobChunk =>
              Boolean(chunk) && typeof chunk === 'object',
          )
        : [];
      const next =
        typeof output.next === 'number' && Number.isFinite(output.next)
          ? output.next
          : state.next;
      if (chunks.length === 0 && next === state.next && output.lossy !== true) {
        return state;
      }
      return {
        ...state,
        chunks: chunks.length > 0 ? [...state.chunks, ...chunks] : state.chunks,
        next,
        lossy: state.lossy || output.lossy === true,
      };
    }
    case 'status': {
      const statusFrame = frame as unknown as { job?: JobView };
      const job =
        statusFrame.job && typeof statusFrame.job === 'object'
          ? statusFrame.job
          : state.job;
      const status =
        job && typeof job.status === 'string' && job.status
          ? job.status
          : state.status;
      return {
        ...state,
        job,
        status,
        terminal: jobFollowTerminal(status),
      };
    }
    case 'error': {
      const errorFrame = frame as unknown as {
        error?: { code?: string; message?: string };
      };
      const code =
        errorFrame.error && typeof errorFrame.error.code === 'string'
          ? errorFrame.error.code
          : 'jobs_failed';
      const message =
        errorFrame.error && typeof errorFrame.error.message === 'string'
          ? errorFrame.error.message
          : undefined;
      return {
        ...state,
        error: {
          code,
          ...(message ? { message } : {}),
        },
      };
    }
    default:
      return state;
  }
}

/** 拼接已收到的输出块；缺口块前插入本地化缺口标记。 */
export function jobFollowOutputText(
  state: JobFollowState,
  gapLabel: string = defaultTranslate('jobs.process.gap'),
): string {
  return state.chunks
    .map(chunk => {
      const text = typeof chunk.text === 'string' ? chunk.text : '';
      if (chunk.gapBefore) {
        return `${gapLabel}\n${text}`;
      }
      return text;
    })
    .join('');
}

/** 流断开后是否应自动从 `state.next` 续传：终态或收到 error 帧后不再自动重连。 */
export function jobFollowShouldReconnect(state: JobFollowState): boolean {
  return !state.terminal && state.error === null;
}

/** 重连退避（毫秒）：上限 5s，确定性可测。 */
export function jobFollowReconnectDelay(attempt: number): number {
  const safe =
    Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 1;
  return Math.min(5000, 800 + safe * 400);
}

/** 任务过程流错误文案：404 / 503 / 502 分开提示。 */
export function jobFollowErrorText(
  error: JobFollowErrorInfo,
  t: TranslateFn = defaultTranslate,
): string {
  switch (error.code) {
    case 'job-not-found':
      return t('jobs.process.errorNotFound');
    case 'jobs-unavailable':
      return t('jobs.process.errorUnavailable');
    case 'jobs_failed':
      return t('jobs.process.errorFailed');
    default:
      return error.message
        ? t('jobs.process.errorWithCode', {
            message: error.message,
            code: error.code,
          })
        : t('jobs.process.errorWithCode', {
            message: t('jobs.process.errorFailed'),
            code: error.code,
          });
  }
}
