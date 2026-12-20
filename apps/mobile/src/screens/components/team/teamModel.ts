import { ApiError } from '../../../api/client';
import { errorText } from '../../../core/errors';
import { defaultTranslate, type TranslateFn } from '../../../i18n';
import type { MobileClient } from '../../../api/client';
import type { SubagentEntry } from '../../../types/api';

export interface TeamTaskItem {
  id: string;
  label: string;
  status?: string;
  owner?: string;
  ready?: boolean;
  blockedBy?: string[];
  description?: string;
}

export interface TeamProjection {
  enabled: boolean;
  tasks: TeamTaskItem[];
  projectionPresent: boolean;
  failure?: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** 读取 `/session/stats` 的 agentTeam 投影：enabled + tasks（任务字段宽松解析）。 */
export function readAgentTeam(
  projections: Record<string, unknown>,
): TeamProjection {
  const raw = asRecord(projections.agentTeam);
  if (!raw) {
    return { enabled: false, tasks: [], projectionPresent: false };
  }
  const tasksRaw = Array.isArray(raw.tasks) ? raw.tasks : [];
  const tasks: TeamTaskItem[] = [];
  for (const entry of tasksRaw) {
    const record = asRecord(entry);
    if (!record) {
      continue;
    }
    const id =
      typeof record.id === 'string' && record.id
        ? record.id
        : typeof record.taskId === 'string'
          ? record.taskId
          : '';
    const subject =
      typeof record.subject === 'string'
        ? record.subject
        : typeof record.title === 'string'
          ? record.title
          : typeof record.label === 'string'
            ? record.label
            : '';
    const description =
      typeof record.description === 'string' ? record.description : '';
    const label = subject || description || id;
    if (!id && !label) {
      continue;
    }
    const blockedBy = Array.isArray(record.blockedBy)
      ? record.blockedBy.filter(
          (item): item is string => typeof item === 'string' && item.length > 0,
        )
      : [];
    tasks.push({
      id: id || label,
      label: label || id,
      ...(typeof record.status === 'string' ? { status: record.status } : {}),
      ...(typeof record.ownerName === 'string' && record.ownerName
        ? { owner: record.ownerName }
        : typeof record.owner === 'string' && record.owner
          ? { owner: record.owner }
          : {}),
      ...(typeof record.ready === 'boolean' ? { ready: record.ready } : {}),
      ...(blockedBy.length > 0 ? { blockedBy } : {}),
      ...(description && description !== label ? { description } : {}),
    });
  }
  return {
    enabled: raw.enabled === true,
    tasks,
    projectionPresent: true,
    ...(typeof raw.failure === 'string' && raw.failure
      ? { failure: raw.failure }
      : {}),
  };
}

/** 成员是否支持继续对话：子代理且 continuable 且宿主确认目标可用。 */
export function subagentContinuable(entry: SubagentEntry): boolean {
  return (
    entry.kind === 'child' &&
    entry.mode === 'continuable' &&
    entry.targetAvailable !== false
  );
}

/** 成员标题：label / name / id 取第一个非空值。 */
export function subagentTitle(entry: SubagentEntry): string {
  const value = entry.label || entry.name || entry.id || '';
  return String(value).trim();
}

/** 成员不可继续的原因码（诊断/一次性/目标不可用）。 */
export function subagentUnavailableReason(
  entry: SubagentEntry,
): 'diagnostic' | 'oneShot' | 'targetUnavailable' | 'unknown' | null {
  if (subagentContinuable(entry)) {
    return null;
  }
  if (entry.kind === 'diagnostic') {
    return 'diagnostic';
  }
  if (entry.kind !== 'child') {
    return 'unknown';
  }
  if (entry.targetAvailable === false) {
    return 'targetUnavailable';
  }
  if (entry.mode === 'one-shot') {
    return 'oneShot';
  }
  return 'unknown';
}

export function subagentModeLabel(
  entry: SubagentEntry,
  t: TranslateFn = defaultTranslate,
): string {
  if (entry.kind === 'diagnostic') {
    return t('team.member.diagnostic');
  }
  switch (entry.mode) {
    case 'continuable':
      return t('team.member.continuable');
    case 'one-shot':
      return t('team.member.oneShot');
    default:
      return entry.mode || t('subagents.mode.unknownFallback');
  }
}

function isUnavailableError(error: unknown): boolean {
  if (error instanceof ApiError) {
    if (
      error.status === 503 ||
      error.code === 'host-unavailable' ||
      error.code === 'host-unsupported' ||
      /unavailable/i.test(error.code)
    ) {
      return true;
    }
  }
  const message = errorText(error);
  return /host-unavailable|host-unsupported|unavailable/i.test(message);
}

export interface TeamSnapshot {
  enabled: boolean;
  tasks: TeamTaskItem[];
  projectionPresent: boolean;
  failure: string | null;
  entries: SubagentEntry[];
  parentAvailable: boolean;
  rootAvailable: boolean | null;
  statsError: string | null;
  subagentsError: string | null;
  pluginUnavailable: boolean;
}

export interface TeamClient {
  sessionStats: MobileClient['sessionStats'];
  subagents: MobileClient['subagents'];
}

/**
 * 组合 `/session/stats`（团队开关 + 任务）与 `/subagents`（成员）。
 * 两边并发读取、分别记录错误；任一侧明确 unavailable 视为团队插件未加载。
 */
export async function loadTeamSnapshot(
  client: TeamClient,
  sessionId: string,
  t: TranslateFn = defaultTranslate,
): Promise<TeamSnapshot> {
  const [statsResult, subagentsResult] = await Promise.allSettled([
    client.sessionStats(sessionId),
    client.subagents(sessionId),
  ]);

  let projection: TeamProjection = {
    enabled: false,
    tasks: [],
    projectionPresent: false,
  };
  let statsError: string | null = null;
  let statsUnavailable = false;
  if (statsResult.status === 'fulfilled') {
    const body = statsResult.value;
    const projections =
      body && body.projections && typeof body.projections === 'object'
        ? body.projections
        : {};
    projection = readAgentTeam(projections);
  } else {
    const error = statsResult.reason;
    statsUnavailable = isUnavailableError(error);
    statsError = t('team.error.stats', { message: errorText(error) });
  }

  let entries: SubagentEntry[] = [];
  let parentAvailable = true;
  let rootAvailable: boolean | null = null;
  let subagentsError: string | null = null;
  let subagentsUnavailable = false;
  if (subagentsResult.status === 'fulfilled') {
    const body = subagentsResult.value;
    entries = Array.isArray(body.entries) ? body.entries : [];
    parentAvailable = body.parentAvailable !== false;
    rootAvailable =
      typeof body.rootAvailable === 'boolean' ? body.rootAvailable : null;
  } else {
    const error = subagentsResult.reason;
    subagentsUnavailable = isUnavailableError(error);
    subagentsError = t('team.error.subagents', { message: errorText(error) });
  }

  return {
    enabled: projection.enabled,
    tasks: projection.tasks,
    projectionPresent: projection.projectionPresent,
    failure: projection.failure ?? null,
    entries,
    parentAvailable,
    rootAvailable,
    statsError,
    subagentsError,
    pluginUnavailable: statsUnavailable || subagentsUnavailable,
  };
}

/** 切换团队协作开关；返回宿主确认后的 enabled。 */
export async function toggleTeamMode(
  client: Pick<MobileClient, 'setSessionTeamMode'>,
  sessionId: string,
  enabled: boolean,
): Promise<boolean> {
  const body = await client.setSessionTeamMode(sessionId, enabled);
  return typeof body.enabled === 'boolean' ? body.enabled : enabled;
}

/** 团队开关错误文案：插件未加载 / 只有根会话可切换 / 其他。 */
export function teamToggleErrorText(
  error: unknown,
  t: TranslateFn = defaultTranslate,
): string {
  if (error instanceof ApiError) {
    if (isUnavailableError(error)) {
      return t('team.error.unavailable');
    }
    if (
      error.code === 'TEAM_LEAD_REQUIRED' ||
      error.code === 'team-lead-required' ||
      /TEAM_LEAD_REQUIRED/.test(error.message)
    ) {
      return t('team.error.leadOnly');
    }
    if (error.message) {
      return t('team.error.toggle', { message: error.message });
    }
  }
  return t('team.error.toggle', { message: errorText(error) });
}
