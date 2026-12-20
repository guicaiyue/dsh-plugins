// Session statistics overview types.

export type StatsRange =
  | 'today'
  | 'yesterday'
  | '3d'
  | '7d'
  | '30d'
  | 'all';

export interface StatsKpi {
  sessions: number;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  turns: number;
  steps: number;
  llmMs: number;
  toolMs: number;
  activeMs: number;
  days: number;
}

export interface StatsDayPoint {
  day: string;
  uncachedInputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  outputTokens?: number;
  requests?: number;
  turns?: number;
  [key: string]: unknown;
}

export interface StatsHeatCell {
  day: string;
  tokens: number;
}

export interface StatsSessionRow {
  sessionId: string;
  title?: string;
  workspaceName?: string;
  cwd?: string;
  lastText?: string;
  billedTokens: number;
  turns: number;
  lastAt: number;
  gone?: boolean;
  [key: string]: unknown;
}

export interface StatsModelRow {
  provider: string;
  providerName?: string;
  model: string;
  modelName?: string;
  vendor?: string;
  uncachedInputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  outputTokens?: number;
  billedTokens: number;
  turns: number;
  requests: number;
  lastAt?: number;
  [key: string]: unknown;
}

export interface StatsOverview {
  generatedAt: number;
  range: StatsRange;
  kpi: StatsKpi;
  days: StatsDayPoint[];
  heatmap: StatsHeatCell[];
  composition?: {
    systemTokens: number;
    toolsTokens: number;
    messageTokens: number;
  };
  compositionSessionId?: string;
  compositionAt?: number;
  untrackedBilled?: number;
  historyBilled?: number;
  sessions: StatsSessionRow[];
  models: StatsModelRow[];
  [key: string]: unknown;
}

export interface StatsOverviewBody {
  ok: true;
  overview: StatsOverview;
  ranges?: Partial<Record<StatsRange, StatsOverview>>;
}
