import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Badge, GhostButton } from '../../components/ui';
import type { FileListingEntry } from '../../types/api';
import { useThemedStyles, type AppTheme } from '../../theme';
import { useI18n } from '../../i18n';

export function FileEntryRow({
  entry,
  meta,
  deleting,
  actionsDisabled,
  onPress,
  onAction,
}: {
  entry: FileListingEntry;
  meta: string;
  deleting: boolean;
  actionsDisabled: boolean;
  onPress: () => void;
  onAction: () => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);

  const isFolder = entry.kind === 'folder';
  return (
    <View style={styles.row}>
      <Pressable
        style={({ pressed }) => [
          styles.rowMain,
          pressed ? styles.pressed : null,
        ]}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={
          isFolder ? t('screens.components.fileentryrow.1', { v0: entry.name }) : t('screens.components.fileentryrow.2', { v0: entry.name })
        }
      >
        <View style={styles.rowInfo}>
          <View style={styles.rowTitleLine}>
            <Badge
              label={isFolder ? t('screens.chat.modals.mentionmodal.7') : t('screens.chat.modals.mentionmodal.2')}
              tone={isFolder ? 'accent' : 'neutral'}
            />
            <Text style={styles.rowName} numberOfLines={1}>
              {entry.name}
            </Text>
            {entry.hidden ? <Badge label={t('screens.filesscreen.37')} tone="warning" /> : null}
          </View>
          <Text style={styles.rowMeta} numberOfLines={1}>
            {meta}
          </Text>
        </View>
        {isFolder ? <Text style={styles.chevron}>›</Text> : null}
      </Pressable>
      {isFolder ? null : (
        <GhostButton
          label={deleting ? t('screens.channelsscreen.21') : t('screens.chatscreen.44')}
          onPress={onAction}
          disabled={actionsDisabled}
          style={styles.rowAction}
        />
      )}
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
  row: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  rowMain: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    minHeight: 40,
  },
  rowInfo: {
    flex: 1,
  },
  rowTitleLine: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  rowName: {
    color: colors.text,
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '700',
  },
  rowMeta: {
    color: colors.faint,
    fontSize: 11,
    marginTop: 4,
  },
  rowAction: {
    minHeight: 32,
    paddingHorizontal: 10,
  },
  chevron: {
    color: colors.faint,
    fontSize: 18,
  },
  pressed: {
    opacity: 0.72,
  },
});
};
