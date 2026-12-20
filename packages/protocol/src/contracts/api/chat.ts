// Chat messages, steps, turn outline, answer sources, changes, stop summary and run timeline types.

export interface MessageImage {
  mediaType?: string;
  name?: string;
  width?: number;
  height?: number;
  bytes?: number;
  attachmentId?: string;
  data?: string;
  [key: string]: unknown;
}

export interface OutgoingImage {
  mediaType: string;
  data: string;
  name?: string;
  width?: number;
  height?: number;
}

export interface MessageBlock {
  type: string;
  text?: string;
  [key: string]: unknown;
}

export interface MessageItem {
  id: string;
  role: 'user' | 'assistant' | 'system' | string;
  text: string;
  blocks?: MessageBlock[];
  images?: MessageImage[];
  seq?: number;
  time?: number;
  turn?: number;
  clientMessageId?: string;
  [key: string]: unknown;
}

export interface MessagesBody {
  ok: true;
  items: MessageItem[];
  hasMore: boolean;
  lastSeq: number;
  oldestSeq?: number;
  resyncRequired?: boolean;
  toolResults?: unknown[];
}

export interface AttachmentBody {
  ok: true;
  mediaType: string;
  data: string;
  name?: string;
}

export interface TurnStep {
  kind: 'think' | 'tool' | string;
  callId?: string;
  name?: string;
  summary?: string;
  state?: string;
  seq?: number;
  resultSeq?: number;
  index?: number;
  subSteps?: unknown[];
  [key: string]: unknown;
}

export interface TurnProcess {
  count?: number;
  steps?: TurnStep[];
  stepsTruncated?: boolean;
  startSeq?: number;
  endSeq?: number;
  endTime?: number;
  [key: string]: unknown;
}

export interface SessionStepDetail {
  kind: 'think' | 'tool' | string;
  state?: string;
  name?: string;
  text?: string;
  argsRaw?: string;
  output?: string;
  diffs?: unknown[];
  truncated?: boolean;
  [key: string]: unknown;
}

export interface SessionStepBody {
  ok: true;
  step: SessionStepDetail;
}

export interface TurnStepsBody {
  ok: true;
  steps: TurnStep[];
  hasMore: boolean;
  count: number;
  bytes?: number;
  nextCursor?: string;
}

/** `/session/turn-outline` 的一轮：轮号、轮首事件序号与有界预览。 */
export interface TurnOutlineTurn {
  turn: number;
  seq: number;
  prompt: string;
  response: string;
}

export interface TurnOutlineResponse {
  ok: true;
  available: boolean;
  total: number;
  turns: TurnOutlineTurn[];
  hasMore: boolean;
  nextCursor: number | null;
  asOfSeq?: number;
}

export type WriteBodyFormat = 'markdown' | 'text';

export interface WriteBodyResponse {
  ok: true;
  path: string;
  created: boolean;
  overwritten: boolean;
  bytes: number;
  format: WriteBodyFormat;
  mediaType: string;
}

/** `/session/answer-sources` 的一条来源：只给指针，不带正文。 */
export interface AnswerSource {
  obsId: number;
  kind: 'web' | 'search' | 'file';
  place: string;
  title: string;
  step: number;
  mediaIds: number[];
  source: string;
}

export interface AnswerSourcesResponse {
  ok: true;
  turn: number | null;
  sources: AnswerSource[];
}

/** `/session/changes` 的一个已证实前后文本文件。 */
export interface SessionChangeFile {
  path: string;
  oldText?: string;
  newText?: string;
}

export interface SessionChangesResponse {
  ok: true;
  files: SessionChangeFile[];
  truncated?: boolean;
}

/** `/session/stop-summary` 的停止交代。 */
export interface StopSummary {
  did: string[];
  saw: string[];
  unfinished?: string[];
  closing?: string;
  outboundCount?: number;
}

export interface StopSummaryResponse {
  ok: true;
  summary: StopSummary;
  source?: 'live' | 'history' | string;
}

/** `/session/delivery` 的投递回查结果。 */
export interface SessionDeliveryResponse {
  ok: true;
  delivered: boolean;
  seq?: number;
}

/** 运行时间线的一步：kind 只有 think / tool 两档。 */
export type RunTimelineStepKind = 'think' | 'tool';

/** 一步的状态；认不出的状态宿主不写。 */
export type RunTimelineStepState = 'running' | 'ok' | 'error' | 'stopped';

/** 整次运行的结局。 */
export type RunTimelineStatus =
  | 'running'
  | 'done'
  | 'partial'
  | 'failed'
  | 'stopped';

/** `/session/run-timeline` 的一步（与宿主 stepOfEntry 同形）。 */
export interface RunTimelineStep {
  id: string;
  kind: RunTimelineStepKind;
  title: string;
  tool?: string;
  callId?: string;
  seq?: number;
  index?: number;
  resultSeq?: number;
  state?: RunTimelineStepState;
  durationMs?: number;
  at?: number;
}

/** 一轮的运行时间线。 */
export interface RunTimelineRun {
  id: string;
  title: string;
  status: RunTimelineStatus;
  startedAt?: number;
  endedAt?: number;
  steps: RunTimelineStep[];
}

export interface RunTimelineResponse {
  ok: true;
  run: RunTimelineRun;
}

export interface ActionCardProposal {
  cardId: string;
  turn: number;
  action: string;
  title: string;
  brief: string;
  details: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ActionCardDecision {
  cardId: string;
  action: string;
  phase: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ActionCardView {
  proposals: Record<string, ActionCardProposal>;
  decisions: Record<string, ActionCardDecision>;
}

export interface ActionCardActResult {
  status: 'accepted' | 'settled' | 'refused' | 'unconfirmed' | string;
  decision?: ActionCardDecision;
  reason?: string;
}

export interface ActionCardActBody {
  ok: true;
  accepted: true;
  result: ActionCardActResult;
}
