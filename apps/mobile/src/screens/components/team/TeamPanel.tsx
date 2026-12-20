import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Badge, GhostButton, PrimaryButton } from '../../../components/ui';
import { errorText } from '../../../core/errors';
import { useApp } from '../../../state/AppContext';
import { useThemedStyles, type AppTheme } from '../../../theme';
import { useI18n, type TranslateFn } from '../../../i18n';
import type { MobileClient } from '../../../api/client';
import type { SubagentEntry } from '../../../types/api';
import {
  loadTeamSnapshot,
  subagentContinuable,
  subagentModeLabel,
  subagentTitle,
  subagentUnavailableReason,
  teamToggleErrorText,
  toggleTeamMode,
  type TeamSnapshot,
  type TeamTaskItem,
} from './teamModel';

function memberActivity(
  entry: SubagentEntry,
  t: TranslateFn,
): { label: string; tone: 'success' | 'neutral' } {
  if (entry.activity === 'running') {
    return { label: t('team.member.running'), tone: 'success' };
  }
  return { label: t('team.member.inactive'), tone: 'neutral' };
}

function memberUnavailableText(
  entry: SubagentEntry,
  t: TranslateFn,
): string | null {
  const reason = subagentUnavailableReason(entry);
  if (!reason) {
    return null;
  }
  if (reason === 'diagnostic') {
    return t('team.member.reason.diagnostic', {
      reason: entry.reason || t('team.member.reason.default'),
    });
  }
  if (reason === 'oneShot') {
    return t('team.member.reason.oneShot');
  }
  if (reason === 'targetUnavailable') {
    return t('team.member.reason.targetUnavailable');
  }
  return t('team.member.reason.unknown');
}

function taskStatusLabel(
  status: string | undefined,
  t: TranslateFn,
): string {
  switch (status) {
    case 'pending':
      return t('team.task.pending');
    case 'in_progress':
      return t('team.task.in_progress');
    case 'completed':
      return t('team.task.completed');
    case 'deleted':
      return t('team.task.deleted');
    default:
      return status || t('team.task.unknown');
  }
}

function taskStatusTone(
  status: string | undefined,
): 'neutral' | 'accent' | 'success' | 'warning' {
  switch (status) {
    case 'in_progress':
      return 'accent';
    case 'completed':
      return 'success';
    case 'pending':
      return 'warning';
    default:
      return 'neutral';
  }
}

/**
 * 团队面板的纯展示层：成员来自 `/subagents`，任务与开关状态来自 `/session/stats`。
 * 容器 `TeamPanel` 负责取数与开关写入。
 */
export function TeamPanelView({
  snapshot,
  loading,
  unavailable,
  busy,
  error,
  notice,
  onRefresh,
  onToggle,
  onDismissNotice,
}: {
  snapshot: TeamSnapshot;
  loading: boolean;
  unavailable: boolean;
  busy: boolean;
  error: string | null;
  notice: string | null;
  onRefresh: () => void;
  onToggle: () => void;
  onDismissNotice: () => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);

  const childEntries = snapshot.entries;
  const tasks = snapshot.tasks;
  return (
    <View style={styles.card} testID="team-panel">
      <View style={styles.header}>
        <View style={styles.headerMain}>
          <Text style={styles.title}>{t('team.title')}</Text>
          <Badge
            label={
              unavailable
                ? t('team.state.unavailable')
                : snapshot.enabled
                  ? t('team.state.on')
                  : t('team.state.off')
            }
            tone={
              unavailable ? 'neutral' : snapshot.enabled ? 'success' : 'warning'
            }
          />
        </View>
        <GhostButton
          label={loading ? t('common.loading') : t('team.refresh')}
          onPress={onRefresh}
          disabled={loading || busy}
        />
      </View>
      <Text style={styles.hint}>
        {unavailable ? t('team.unavailableHint') : t('team.hint')}
      </Text>
      <PrimaryButton
        label={
          busy
            ? t('team.busy')
            : snapshot.enabled
              ? t('team.toggle.off')
              : t('team.toggle.on')
        }
        onPress={onToggle}
        busy={busy}
        disabled={unavailable || loading}
        style={styles.toggleButton}
      />
      {loading && !snapshot.projectionPresent && childEntries.length === 0 ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator />
          <Text style={styles.meta}>{t('team.loading')}</Text>
        </View>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {notice ? (
        <View style={styles.noticeRow}>
          <Text style={styles.noticeText}>{notice}</Text>
          <Pressable hitSlop={8} onPress={onDismissNotice}>
            <Text style={styles.noticeDismiss}>{t('common.close')}</Text>
          </Pressable>
        </View>
      ) : null}
      {snapshot.statsError ? (
        <Text style={styles.error}>{snapshot.statsError}</Text>
      ) : null}
      {snapshot.failure ? (
        <Text style={styles.error}>
          {t('team.error.toggle', { message: snapshot.failure })}
        </Text>
      ) : null}
      {snapshot.subagentsError ? (
        <Text style={styles.error}>{snapshot.subagentsError}</Text>
      ) : null}

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{t('team.members.title')}</Text>
          <Text style={styles.meta}>
            {t('team.members.count', { count: childEntries.length })}
          </Text>
        </View>
        {childEntries.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>{t('team.emptyMembers')}</Text>
            <Text style={styles.meta}>{t('team.emptyMembersHint')}</Text>
          </View>
        ) : (
          childEntries.map(entry => {
            const activity = memberActivity(entry, t);
            const unavailableText = memberUnavailableText(entry, t);
            const continuable = subagentContinuable(entry);
            return (
              <View key={`${entry.kind}:${entry.id}`} style={styles.row}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {subagentTitle(entry) || entry.id}
                  </Text>
                  <View style={styles.badgeRow}>
                    <Badge label={activity.label} tone={activity.tone} />
                    <Badge
                      label={subagentModeLabel(entry, t)}
                      tone={continuable ? 'accent' : 'neutral'}
                    />
                    {!continuable && entry.kind === 'child' ? (
                      <Badge
                        label={t('team.member.notContinuable')}
                        tone="warning"
                      />
                    ) : null}
                  </View>
                  {entry.description ? (
                    <Text style={styles.meta} numberOfLines={2}>
                      {entry.description}
                    </Text>
                  ) : null}
                  {entry.path ? (
                    <Text style={styles.meta} numberOfLines={1}>
                      {t('team.member.path', { path: entry.path })}
                    </Text>
                  ) : null}
                  {unavailableText ? (
                    <Text style={styles.warn}>{unavailableText}</Text>
                  ) : null}
                </View>
              </View>
            );
          })
        )}
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{t('team.tasks.title')}</Text>
          <Text style={styles.meta}>
            {t('team.tasks.count', { count: tasks.length })}
          </Text>
        </View>
        {tasks.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>{t('team.emptyTasks')}</Text>
            <Text style={styles.meta}>{t('team.emptyTasksHint')}</Text>
          </View>
        ) : (
          tasks.map(task => (
            <TaskRow key={task.id} task={task} />
          ))
        )}
      </View>
    </View>
  );
}

function TaskRow({ task }: { task: TeamTaskItem }) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.row}>
      <View style={styles.rowMain}>
        <Text style={styles.rowTitle} numberOfLines={2}>
          {task.label}
        </Text>
        <View style={styles.badgeRow}>
          <Badge
            label={taskStatusLabel(task.status, t)}
            tone={taskStatusTone(task.status)}
          />
          {task.ready === true ? (
            <Badge label={t('team.task.ready')} tone="success" />
          ) : null}
          {task.ready === false ? (
            <Badge label={t('team.task.notReady')} tone="neutral" />
          ) : null}
        </View>
        {task.owner ? (
          <Text style={styles.meta}>
            {t('team.task.owner', { owner: task.owner })}
          </Text>
        ) : null}
        {task.blockedBy && task.blockedBy.length > 0 ? (
          <Text style={styles.meta}>
            {t('team.task.blockedBy', { ids: task.blockedBy.join(', ') })}
          </Text>
        ) : null}
        {task.description ? (
          <Text style={styles.meta} numberOfLines={3}>
            {task.description}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const EMPTY_SNAPSHOT: TeamSnapshot = {
  enabled: false,
  tasks: [],
  projectionPresent: false,
  failure: null,
  entries: [],
  parentAvailable: true,
  rootAvailable: null,
  statsError: null,
  subagentsError: null,
  pluginUnavailable: false,
};

/**
 * 团队面板容器：组合 `/session/stats`（agentTeam enabled/tasks）、`/subagents`（成员）
 * 与 `/session/team-mode`（开关）。`teamAvailable` 来自 `/status`（插件是否注册）。
 */
export function TeamPanel({
  sessionId,
  client: clientProp,
  teamAvailable = null,
  onChanged,
}: {
  sessionId: string;
  client?: MobileClient | null;
  teamAvailable?: boolean | null;
  onChanged?: (enabled: boolean) => void;
}) {
  const { t } = useI18n();
  const app = useApp();
  const client = clientProp !== undefined ? clientProp : app.client;

  const [snapshot, setSnapshot] = useState<TeamSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!client) {
      setSnapshot(EMPTY_SNAPSHOT);
      setLoading(false);
      setError(t('team.error.unavailable'));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await loadTeamSnapshot(client, sessionId, t);
      if (!mountedRef.current) {
        return;
      }
      setSnapshot(next);
      onChangedRef.current?.(next.enabled);
    } catch (err) {
      if (mountedRef.current) {
        setError(t('team.error.toggle', { message: errorText(err) }));
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [client, sessionId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async () => {
    if (!client || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const enabled = await toggleTeamMode(
        client,
        sessionId,
        !snapshot.enabled,
      );
      if (!mountedRef.current) {
        return;
      }
      setSnapshot(prev => ({
        ...prev,
        enabled,
        pluginUnavailable: false,
      }));
      onChangedRef.current?.(enabled);
      setNotice(enabled ? t('team.notice.on') : t('team.notice.off'));
      const refreshed = await loadTeamSnapshot(client, sessionId, t);
      if (mountedRef.current) {
        setSnapshot(prev => ({
          ...prev,
          ...refreshed,
          enabled,
        }));
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(teamToggleErrorText(err, t));
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const unavailable =
    teamAvailable === false || snapshot.pluginUnavailable;

  return (
    <TeamPanelView
      snapshot={snapshot}
      loading={loading}
      unavailable={unavailable}
      busy={busy}
      error={error}
      notice={notice}
      onRefresh={() => void load()}
      onToggle={() => void toggle()}
      onDismissNotice={() => setNotice(null)}
    />
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      gap: 8,
      marginBottom: 10,
      padding: 12,
    },
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
    },
    headerMain: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      flex: 1,
    },
    title: {
      color: colors.text,
      fontSize: 14,
      fontWeight: '700',
    },
    hint: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
    },
    toggleButton: {
      marginTop: 2,
    },
    loadingRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
    },
    error: {
      color: colors.danger,
      fontSize: 12,
      lineHeight: 18,
    },
    warn: {
      color: colors.warning,
      fontSize: 11,
      lineHeight: 16,
    },
    noticeRow: {
      alignItems: 'center',
      backgroundColor: colors.accentSoft,
      borderRadius: radius.sm,
      flexDirection: 'row',
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    noticeText: {
      color: colors.text,
      flex: 1,
      fontSize: 12,
    },
    noticeDismiss: {
      color: colors.accent,
      fontSize: 12,
      fontWeight: '600',
    },
    section: {
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      gap: 6,
      paddingTop: 8,
    },
    sectionHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
    },
    sectionTitle: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '700',
    },
    meta: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
    },
    emptyBox: {
      alignItems: 'center',
      gap: 4,
      paddingVertical: 10,
    },
    emptyTitle: {
      color: colors.muted,
      fontSize: 12,
      fontWeight: '600',
    },
    row: {
      backgroundColor: colors.bg,
      borderColor: colors.border,
      borderRadius: radius.sm,
      borderWidth: 1,
      padding: 8,
    },
    rowMain: {
      gap: 4,
    },
    rowTitle: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '600',
    },
    badgeRow: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 5,
    },
  });
};
