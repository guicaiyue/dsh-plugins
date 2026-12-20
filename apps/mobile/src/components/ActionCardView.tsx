import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { ActionCardDecision, ActionCardProposal } from '../types/api';
import { useThemedStyles, type AppTheme } from '../theme';
import { Badge, GhostButton, PrimaryButton } from './ui';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';

type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

/** 手机端已适配专属操作的两类操作卡；其余类型提示到电脑上处理。 */
const ACTION_PLUGIN = 'enable_official_plugin';
const ACTION_PAGE = 'create_personalized_page';
const KNOWN_ACTIONS = new Set([ACTION_PLUGIN, ACTION_PAGE]);

const PHASE_LABEL_KEYS: Record<string, string> = {
  pending: 'actionCard.phase.pending',
  dismissed: 'actionCard.phase.dismissed',
  enabled: 'actionCard.phase.enabled',
  'already-enabled': 'actionCard.phase.alreadyEnabled',
  installed: 'actionCard.phase.installed',
  creating: 'actionCard.phase.creating',
  installing: 'actionCard.phase.installing',
  cancelled: 'actionCard.phase.cancelled',
  replaced: 'actionCard.phase.replaced',
  failed: 'actionCard.phase.failed',
  interrupted: 'actionCard.phase.interrupted',
  unconfirmed: 'actionCard.phase.unconfirmed',
  removed: 'actionCard.phase.removed',
  kept: 'actionCard.phase.kept',
};

const PHASE_TONES: Record<string, BadgeTone> = {
  pending: 'accent',
  dismissed: 'neutral',
  enabled: 'success',
  'already-enabled': 'success',
  installed: 'success',
  creating: 'warning',
  installing: 'warning',
  cancelled: 'neutral',
  replaced: 'neutral',
  failed: 'danger',
  interrupted: 'warning',
  unconfirmed: 'warning',
  removed: 'neutral',
  kept: 'success',
};

const PHASE_SUCCESS_KEYS: Record<string, string> = {
  enabled: 'actionCard.success.enabled',
  dismissed: 'actionCard.success.dismissed',
  installed: 'actionCard.success.installed',
  cancelled: 'actionCard.success.cancelled',
  create: 'actionCard.success.create',
  approve: 'actionCard.success.approve',
  restore: 'actionCard.success.restore',
  undo: 'actionCard.success.undo',
};

const ACTION_LABEL_KEYS: Record<string, string> = {
  [ACTION_PLUGIN]: 'actionCard.action.plugin',
  [ACTION_PAGE]: 'actionCard.action.page',
};

export function actionCardPhaseLabel(
  phase: string,
  t: TranslateFn = defaultTranslate,
): string {
  const key = PHASE_LABEL_KEYS[phase];
  return key ? t(key as never) : phase || t('actionCard.phase.pending');
}

export function actionCardSuccessNotice(
  verb: string,
  t: TranslateFn = defaultTranslate,
): string {
  const key = PHASE_SUCCESS_KEYS[verb];
  return key ? t(key as never) : t('actionCard.success.fallback');
}

export function actionCardKindLabel(
  action: string,
  t: TranslateFn = defaultTranslate,
): string {
  const key = ACTION_LABEL_KEYS[action];
  return key ? t(key as never) : action || t('actionCard.action.unknown');
}

function detailText(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function detailsSummary(details: Record<string, unknown> | undefined): string {
  if (!details || typeof details !== 'object') {
    return '';
  }
  return Object.entries(details)
    .map(([key, value]) => {
      const text = detailText(value);
      return text ? `${key}: ${text}` : '';
    })
    .filter(Boolean)
    .join(' · ');
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function pendingBuildsOf(decision: ActionCardDecision | null | undefined): string[] {
  const data = recordOf(decision?.data);
  const builds = data.pendingBuilds;
  if (
    Array.isArray(builds) &&
    builds.length > 0 &&
    builds.every(item => typeof item === 'string')
  ) {
    return builds as string[];
  }
  return [];
}

function actionNote(
  proposal: ActionCardProposal,
  decision: ActionCardDecision | null | undefined,
  phase: string,
  t: TranslateFn = defaultTranslate,
): string | null {
  const data = recordOf(decision?.data);
  const parts: string[] = [];
  if (data.application === 'restart-required') {
    parts.push(t('actionCard.note.restart'));
  }
  if (typeof data.errorCode === 'string' && data.errorCode) {
    parts.push(t('actionCard.note.errorCode', { code: data.errorCode }));
  }
  const builds = pendingBuildsOf(decision);
  if (builds.length > 0) {
    parts.push(
      t('actionCard.note.pendingBuilds', {
        builds: builds.join(t('common.listSeparator')),
      }),
    );
  }

  if (proposal.action === ACTION_PLUGIN) {
    if (phase === 'already-enabled') {
      parts.push(t('actionCard.plugin.already'));
    } else if (phase === 'unconfirmed') {
      parts.push(t('actionCard.plugin.unconfirmed'));
    } else if (phase === 'failed') {
      parts.push(t('actionCard.plugin.failed'));
    } else if (phase === 'dismissed') {
      parts.push(t('actionCard.plugin.dismissed'));
    }
  } else if (proposal.action === ACTION_PAGE) {
    const slot =
      typeof data.slot === 'string'
        ? data.slot
        : typeof proposal.details?.slot === 'string'
          ? proposal.details.slot
          : '';
    const custom =
      typeof data.customLocation === 'string' ? data.customLocation : '';
    if (slot && phase !== 'pending') {
      parts.push(
        t('actionCard.page.location', {
          slot: `${slot}${custom ? ` · ${custom}` : ''}`,
        }),
      );
    }
    if (phase === 'creating') {
      parts.push(t('actionCard.page.preparing'));
    } else if (phase === 'installing') {
      parts.push(t('actionCard.page.installing'));
    } else if (phase === 'installed' || phase === 'kept') {
      parts.push(t('actionCard.page.installed'));
    } else if (phase === 'cancelled') {
      parts.push(t('actionCard.page.cancelled'));
    } else if (phase === 'failed' || phase === 'interrupted') {
      parts.push(t('actionCard.page.failed'));
    } else if (phase === 'removed') {
      parts.push(t('actionCard.page.removed'));
    } else if (phase === 'unconfirmed') {
      parts.push(t('actionCard.page.unconfirmed'));
    }
  } else if (!KNOWN_ACTIONS.has(proposal.action)) {
    parts.push(
      t('actionCard.unsupported', {
        action: proposal.action || t('actionCard.unknownAction'),
      }),
    );
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function ActionCardView({
  proposal,
  decision,
  busy,
  error,
  onAction,
}: {
  proposal: ActionCardProposal;
  decision?: ActionCardDecision | null;
  busy?: boolean;
  error?: string | null;
  onAction: (verb: string, payload?: Record<string, unknown>) => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);

  const phase =
    decision && typeof decision.phase === 'string' && decision.phase
      ? decision.phase
      : 'pending';
  const summary = detailsSummary(proposal.details);
  const note = actionNote(proposal, decision, phase, t);
  const data = recordOf(decision?.data);
  const isPlugin = proposal.action === ACTION_PLUGIN;
  const isPage = proposal.action === ACTION_PAGE;

  const pageSlot =
    typeof data.slot === 'string'
      ? data.slot
      : typeof proposal.details?.slot === 'string'
        ? proposal.details.slot
        : '';
  const customLocation =
    typeof data.customLocation === 'string' ? data.customLocation : '';
  const pageCreatePayload: Record<string, unknown> | undefined = pageSlot
    ? { slot: pageSlot, ...(customLocation ? { customLocation } : {}) }
    : undefined;

  const dismiss = () => onAction('dismiss');
  const busyLabel = busy ? t('components.actioncardview.1') : '';

  let actions: React.ReactNode = null;

  if (isPlugin) {
    if (phase === 'pending') {
      actions = (
        <View style={styles.actions}>
          <PrimaryButton
            label={busy ? busyLabel : t('components.actioncardview.2')}
            onPress={() => onAction('enable')}
            disabled={busy}
            busy={busy}
            style={styles.primaryAction}
          />
          <GhostButton label={t('components.actioncardview.3')} onPress={dismiss} disabled={busy} />
        </View>
      );
    } else if (phase === 'failed' && pendingBuildsOf(decision).length > 0) {
      actions = (
        <View style={styles.actions}>
          <PrimaryButton
            label={busy ? busyLabel : t('components.actioncardview.4')}
            onPress={() => onAction('approve')}
            disabled={busy}
            busy={busy}
            style={styles.primaryAction}
          />
          <GhostButton
            label={t('components.actioncardview.5')}
            onPress={() => onAction('enable')}
            disabled={busy}
          />
        </View>
      );
    } else if (
      phase === 'failed' ||
      phase === 'unconfirmed' ||
      phase === 'interrupted'
    ) {
      actions = (
        <View style={styles.actions}>
          <PrimaryButton
            label={busy ? busyLabel : t('components.actioncardview.5')}
            onPress={() => onAction('enable')}
            disabled={busy}
            busy={busy}
            style={styles.primaryAction}
          />
          <GhostButton label={t('components.actioncardview.3')} onPress={dismiss} disabled={busy} />
        </View>
      );
    }
  } else if (isPage) {
    if (phase === 'pending') {
      actions = (
        <View style={styles.actions}>
          <PrimaryButton
            label={busy ? busyLabel : t('components.actioncardview.6')}
            onPress={() =>
              pageCreatePayload && onAction('create', pageCreatePayload)
            }
            disabled={busy || !pageCreatePayload}
            busy={busy}
            style={styles.primaryAction}
          />
          <GhostButton label={t('components.actioncardview.3')} onPress={dismiss} disabled={busy} />
        </View>
      );
    } else if (
      phase === 'failed' ||
      phase === 'interrupted' ||
      phase === 'cancelled' ||
      phase === 'unconfirmed'
    ) {
      actions = (
        <View style={styles.actions}>
          <PrimaryButton
            label={busy ? busyLabel : t('components.actioncardview.7')}
            onPress={() =>
              pageCreatePayload && onAction('create', pageCreatePayload)
            }
            disabled={busy || !pageCreatePayload}
            busy={busy}
            style={styles.primaryAction}
          />
          <GhostButton label={t('components.actioncardview.3')} onPress={dismiss} disabled={busy} />
        </View>
      );
    } else if (phase === 'creating') {
      actions = (
        <View style={styles.actions}>
          <GhostButton
            label={busy ? busyLabel : t('components.actioncardview.8')}
            onPress={() => onAction('cancel')}
            disabled={busy}
          />
        </View>
      );
    } else if (phase === 'installing') {
      actions = (
        <View style={styles.actions}>
          <GhostButton label={t('components.actioncardview.9')} onPress={() => undefined} disabled />
        </View>
      );
    } else if (phase === 'installed' || phase === 'kept') {
      actions = (
        <View style={styles.actions}>
          <GhostButton
            label={busy ? busyLabel : t('components.actioncardview.10')}
            onPress={() => onAction('undo')}
            disabled={busy}
          />
        </View>
      );
    } else if (phase === 'removed') {
      actions = (
        <View style={styles.actions}>
          <PrimaryButton
            label={busy ? busyLabel : t('components.actioncardview.11')}
            onPress={() => onAction('restore')}
            disabled={busy}
            busy={busy}
            style={styles.primaryAction}
          />
        </View>
      );
    } else if (phase === 'dismissed') {
      actions = (
        <View style={styles.actions}>
          <PrimaryButton
            label={busy ? busyLabel : t('components.actioncardview.12')}
            onPress={() =>
              pageCreatePayload && onAction('create', pageCreatePayload)
            }
            disabled={busy || !pageCreatePayload}
            busy={busy}
            style={styles.primaryAction}
          />
        </View>
      );
    }
  } else if (phase === 'pending') {
    actions = (
      <View style={styles.actions}>
        <GhostButton label={t('components.actioncardview.13')} onPress={() => undefined} disabled />
        <GhostButton label={t('components.actioncardview.3')} onPress={dismiss} disabled={busy} />
      </View>
    );
  }

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title} numberOfLines={2}>
          {proposal.title || proposal.cardId}
        </Text>
        <Badge
          label={actionCardPhaseLabel(phase, t)}
          tone={PHASE_TONES[phase] || 'neutral'}
        />
      </View>
      {proposal.brief ? (
        <Text style={styles.brief}>{proposal.brief}</Text>
      ) : null}
      <View style={styles.metaRow}>
        <Text style={styles.actionText}>
          {t('components.actioncardview.14')} {actionCardKindLabel(proposal.action, t)}
        </Text>
        {summary ? (
          <Text style={styles.details} numberOfLines={2}>
            {summary}
          </Text>
        ) : null}
      </View>
      {note ? <Text style={styles.note}>{note}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {actions}
    </View>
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
    marginHorizontal: 12,
    marginTop: 8,
    padding: 12,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
  },
  title: {
    color: colors.text,
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
  },
  brief: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
  },
  metaRow: {
    gap: 3,
    marginTop: 8,
  },
  actionText: {
    color: colors.faint,
    fontSize: 11,
  },
  details: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
  },
  note: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 8,
  },
  error: {
    color: colors.danger,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 8,
  },
  actions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  primaryAction: {
    minHeight: 36,
  },
});
};
