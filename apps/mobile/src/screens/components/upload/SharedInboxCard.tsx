import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Badge, GhostButton } from '../../../components/ui';
import { useI18n } from '../../../i18n';
import { useThemedStyles, type AppTheme } from '../../../theme';
import { useSharedQueue } from './useSharedQueue';

export function SharedInboxCard({
  onOpenUpload,
}: {
  onOpenUpload: () => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  const entries = useSharedQueue();

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>{t('upload.share.queueTitle')}</Text>
        <Badge
          label={t('upload.share.count', { count: entries.length })}
          tone={entries.length > 0 ? 'accent' : 'neutral'}
        />
      </View>
      <Text style={styles.hint}>
        {entries.length > 0
          ? t('upload.share.inboxHint')
          : t('upload.share.empty')}
      </Text>
      {entries.length > 0 ? (
        <Text style={styles.latest} numberOfLines={2}>
          {entries
            .slice(0, 2)
            .map(entry => entry.name)
            .join(' · ')}
        </Text>
      ) : null}
      <GhostButton
        label={t('upload.share.openUpload')}
        onPress={onOpenUpload}
        style={styles.button}
      />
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
      marginBottom: 10,
      padding: 12,
    },
    cardHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
    },
    cardTitle: {
      color: colors.text,
      fontSize: 14,
      fontWeight: '700',
    },
    hint: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
      marginTop: 6,
    },
    latest: {
      color: colors.text,
      fontSize: 12,
      lineHeight: 18,
      marginTop: 6,
    },
    button: {
      marginTop: 10,
    },
  });
};
