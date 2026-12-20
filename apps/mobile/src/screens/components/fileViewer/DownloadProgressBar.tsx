import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { GhostButton } from '../../../components/ui';
import { useI18n } from '../../../i18n';
import { useThemedStyles, type AppTheme } from '../../../theme';
import { formatBytes } from '../fileHelpers';

export function DownloadProgressBar({
  fileName,
  bytes,
  total,
  onCancel,
  testID,
}: {
  fileName: string;
  bytes: number;
  total?: number;
  onCancel?: () => void;
  testID?: string;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  const hasTotal = typeof total === 'number' && Number.isFinite(total) && total > 0;
  const fraction = hasTotal ? Math.min(1, Math.max(0, bytes / (total as number))) : undefined;
  const percent = fraction !== undefined ? `${Math.round(fraction * 100)}%` : null;
  const sizeText = hasTotal
    ? `${formatBytes(bytes)} / ${formatBytes(total)}`
    : formatBytes(bytes);

  return (
    <View style={styles.box} testID={testID}>
      <View style={styles.line}>
        <Text style={styles.label} numberOfLines={1}>
          {t('files.download.progress', { name: fileName })}
        </Text>
        {percent ? <Text style={styles.percent}>{percent}</Text> : null}
      </View>
      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            { width: fraction !== undefined ? `${Math.round(fraction * 100)}%` : '35%' },
          ]}
        />
      </View>
      <View style={styles.line}>
        <Text style={styles.meta}>{sizeText}</Text>
        {onCancel ? (
          <GhostButton
            label={t('files.download.cancel')}
            onPress={onCancel}
            style={styles.cancel}
          />
        ) : null}
      </View>
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
    box: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      gap: 8,
      padding: 12,
    },
    line: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
    },
    label: {
      color: colors.text,
      flex: 1,
      fontSize: 12,
      fontWeight: '600',
    },
    percent: {
      color: colors.accent,
      fontSize: 12,
      fontWeight: '700',
    },
    track: {
      backgroundColor: colors.border,
      borderRadius: radius.pill,
      height: 6,
      overflow: 'hidden',
    },
    fill: {
      backgroundColor: colors.accent,
      borderRadius: radius.pill,
      height: 6,
    },
    meta: {
      color: colors.muted,
      flex: 1,
      fontSize: 11,
    },
    cancel: {
      minHeight: 30,
      paddingHorizontal: 10,
    },
  });
};
