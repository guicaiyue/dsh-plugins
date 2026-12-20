// Background job and subagent types.

export interface SubagentEntry {
  kind: 'child' | 'diagnostic';
  id: string;
  mode?: 'one-shot' | 'continuable' | 'unknown' | 'external' | string;
  activity?: 'running' | 'inactive' | string;
  hasChildren?: boolean;
  name?: string;
  label?: string;
  description?: string;
  parentSessionId?: string;
  parentId?: string;
  path?: string;
  depth?: number;
  targetAvailable?: boolean | null;
  reason?: string;
  [key: string]: unknown;
}

export interface SubagentCapabilities {
  images: boolean | null;
  delivery: boolean | null;
  queue: boolean;
  steer: boolean | null;
  [key: string]: unknown;
}

export interface SubagentsBody {
  ok: true;
  entries: SubagentEntry[];
  parentAvailable: boolean;
  rootSessionId?: string;
  rootAvailable?: boolean | null;
  capabilities?: SubagentCapabilities;
}

export interface JobEntry {
  id: string;
  kind: string;
  label: string;
  status: string;
  startedAt?: number;
  detail?: string;
  finishedAt?: number;
  [key: string]: unknown;
}

export interface JobCancelBody {
  ok: true;
  id: string;
  outcome: string;
}


export interface JobView {
  id: string;
  kind: string;
  label: string;
  owner?: string;
  outputLimitBytes?: number;
  status: 'running' | 'stopping' | 'completed' | 'killed' | 'failed' | string;
  progress?: unknown;
  detail?: string;
  exitCode?: number;
  startedAt?: number;
  finishedAt?: number;
  output?: { total?: number; earliest?: number; spillPaths?: string[]; [key: string]: unknown };
  [key: string]: unknown;
}

export interface JobChunk {
  at: number;
  text: string;
  channel?: 'stdout' | 'stderr' | 'log';
  gapBefore?: true;
  [key: string]: unknown;
}

interface JobFollowFrameBase {
  sessionId: string | null;
  jobId: string;
  [key: string]: unknown;
}

export interface JobFollowOpenedFrame extends JobFollowFrameBase {
  type: 'opened';
  job: JobView;
  from: number;
}

export interface JobFollowOutputFrame extends JobFollowFrameBase {
  type: 'output';
  chunks: JobChunk[];
  next: number;
  lossy?: true;
}

export interface JobFollowStatusFrame extends JobFollowFrameBase {
  type: 'status';
  job: JobView;
}

export interface JobFollowErrorFrame {
  type: 'error';
  sessionId: string | null;
  jobId: string;
  error: { code: string; message?: string };
}

export type JobFollowFrame =
  | JobFollowOpenedFrame
  | JobFollowOutputFrame
  | JobFollowStatusFrame
  | JobFollowErrorFrame
  | (JobFollowFrameBase & { type: string });

/** /jobs/start 恒 501：客户端显式返回 unsupported 形状，而不是抛成笼统网络错误。 */
export interface JobsStartUnsupportedBody {
  ok: false;
  supported: false;
  error: { code: 'jobs-start-unsupported'; message?: string };
}
