import React from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';

import { Badge } from '../../../components/ui';
import { useTheme, useThemedStyles, type AppTheme } from '../../../theme';
import { useI18n } from '../../../i18n';

/**
 * 计划模式开关：独立于目标条展示。
 * `pending` 表示 plan 投影存在与已落盘状态不同的待生效选择；不可用时禁用并提示。
 */
export function PlanModeSwitch({
  active = false,
  pending = false,
  available = true,
  busy = false,
  error = null,
  onToggle,
}: {
  active?: boolean;
  pending?: boolean;
  available?: boolean;
  busy?: boolean;
  error?: string | null;
  onToggle: (next: boolean) => void;
}) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const stateLabel = !available
    ? t('planMode.state.unavailable')
    : pending
      ? active
        ? t('planMode.state.pendingOff')
        : t('planMode.state.pendingOn')
      : active
        ? t('planMode.state.active')
        : t('planMode.state.inactive');

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>{t('planMode.label')}</Text>
        <Badge
          label={stateLabel}
          tone={!available ? 'neutral' : pending ? 'warning' : active ? 'accent' : 'neutral'}
        />
      </View>
      <View style={styles.row}>
        <Text style={styles.hint}>
          {available ? t('planMode.hint') : t('planMode.unavailable')}
        </Text>
        <Switch
          value={active}
          onValueChange={onToggle}
          disabled={!available || busy}
          trackColor={{ false: colors.border, true: colors.accent }}
          thumbColor={colors.white}
        />
      </View>
      {busy ? <Text style={styles.busy}>{t('planMode.busy')}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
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
      gap: 6,
      marginHorizontal: 12,
      marginTop: 8,
      padding: 10,
    },
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
    },
    title: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '700',
    },
    row: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 10,
      justifyContent: 'space-between',
    },
    hint: {
      color: colors.muted,
      flex: 1,
      fontSize: 11,
      lineHeight: 16,
    },
    busy: {
      color: colors.accent,
      fontSize: 11,
    },
    error: {
      color: colors.danger,
      fontSize: 12,
      lineHeight: 18,
    },
  });
};
