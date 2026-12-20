import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Badge } from '../../../components/ui';
import { useThemedStyles, type AppTheme } from '../../../theme';
import { useI18n } from '../../../i18n';
import type { TurnErrorNoticeItem } from '../chatModel';

/**
 * `kind: 'turn-error'` 结构化行的可见错误卡片。
 * 只展示宿主给的 `message`（与可选 code/turn），不伪装成普通消息气泡，
 * 也不走 `messageText` 的 `[非文本内容]` 兜底。
 */
export function TurnErrorNotice({ notice }: { notice: TurnErrorNoticeItem }) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.card} testID="turn-error-notice">
      <View style={styles.header}>
        <Text style={styles.title}>{t('chat.turnError.title')}</Text>
        {notice.code ? <Badge label={notice.code} tone="danger" /> : null}
        {typeof notice.turn === 'number' ? (
          <Text style={styles.meta}>
            {t('chat.turnError.turn', { turn: notice.turn })}
          </Text>
        ) : null}
      </View>
      <Text style={styles.message} selectable>
        {notice.message}
      </Text>
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
    card: {
      backgroundColor: colors.dangerSoft,
      borderColor: colors.danger,
      borderRadius: radius.md,
      borderWidth: 1,
      gap: 6,
      marginHorizontal: 12,
      marginVertical: 6,
      padding: 10,
    },
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    title: {
      color: colors.danger,
      fontSize: 12,
      fontWeight: '700',
    },
    meta: {
      color: colors.muted,
      fontSize: 11,
    },
    message: {
      color: colors.text,
      fontSize: 13,
      lineHeight: 19,
    },
  });
};
