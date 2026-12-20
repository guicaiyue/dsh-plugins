import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useThemedStyles, type AppTheme } from '../../theme';

export type NoticeTone = 'success' | 'error' | 'info';

export interface Notice {
  tone: NoticeTone;
  text: string;
}

export function NoticeBox({ notice }: { notice: Notice }) {
  const styles = useThemedStyles(createStyles);

  const boxStyle =
    notice.tone === 'error'
      ? styles.noticeError
      : notice.tone === 'success'
        ? styles.noticeSuccess
        : styles.noticeInfo;
  const textStyle =
    notice.tone === 'error'
      ? styles.noticeErrorText
      : notice.tone === 'success'
        ? styles.noticeSuccessText
        : styles.noticeInfoText;
  return (
    <View style={[styles.notice, boxStyle]}>
      <Text style={[styles.noticeText, textStyle]}>{notice.text}</Text>
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
  notice: {
    borderRadius: radius.sm,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  noticeInfo: {
    backgroundColor: colors.accentSoft,
  },
  noticeSuccess: {
    backgroundColor: theme.mode === 'dark' ? '#12302A' : '#E6F6EE',
  },
  noticeError: {
    backgroundColor: colors.dangerSoft,
  },
  noticeText: {
    fontSize: 12,
    lineHeight: 17,
  },
  noticeInfoText: {
    color: colors.accent,
  },
  noticeSuccessText: {
    color: colors.success,
  },
  noticeErrorText: {
    color: colors.danger,
  },
});
};
