import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Badge } from '../../../components/ui';
import { useI18n } from '../../../i18n';
import { useThemedStyles, type AppTheme } from '../../../theme';
import type { SharedUploadEntry } from './shareQueue';

function formatEntrySize(value: number | undefined): string {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function SharedQueueCard({
  entries,
  selectedId,
  onSelect,
  disabled,
}: {
  entries: SharedUploadEntry[];
  selectedId: string | null;
  onSelect: (entry: SharedUploadEntry) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);

  if (!entries || entries.length === 0) {
    return null;
  }

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>{t('upload.share.queueTitle')}</Text>
        <Badge
          label={t('upload.share.count', { count: entries.length })}
          tone="accent"
        />
      </View>
      <Text style={styles.hint}>{t('upload.share.queueHint')}</Text>
      {entries.map(entry => {
        const selected = entry.id === selectedId;
        return (
          <Pressable
            key={entry.id}
            onPress={() => onSelect(entry)}
            disabled={disabled}
            style={({ pressed }) => [
              styles.row,
              selected ? styles.rowSelected : null,
              pressed && !disabled ? styles.rowPressed : null,
              disabled ? styles.rowDisabled : null,
            ]}
          >
            <View style={styles.rowMain}>
              <Text style={styles.name} numberOfLines={2}>
                {entry.name || t('upload.share.unnamed')}
              </Text>
              <Text style={styles.meta}>
                {formatEntrySize(entry.size)} · {t('upload.share.source')}
              </Text>
            </View>
            <Badge
              label={
                selected ? t('upload.share.selected') : t('upload.share.select')
              }
              tone={selected ? 'success' : 'neutral'}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.lg,
      borderWidth: 1,
      gap: 8,
      padding: 14,
    },
    cardHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
    },
    cardTitle: {
      color: colors.text,
      fontSize: 15,
      fontWeight: '600',
    },
    hint: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
    },
    row: {
      alignItems: 'center',
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.border,
      borderRadius: radius.sm,
      borderWidth: 1,
      flexDirection: 'row',
      gap: 10,
      padding: 10,
    },
    rowSelected: {
      borderColor: colors.accent,
    },
    rowPressed: {
      opacity: 0.75,
    },
    rowDisabled: {
      opacity: 0.5,
    },
    rowMain: {
      flex: 1,
      gap: 3,
    },
    name: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '600',
      lineHeight: 19,
    },
    meta: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
    },
  });
};
