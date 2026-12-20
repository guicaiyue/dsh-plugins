import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { useI18n } from '../../../i18n';
import { useThemedStyles, type AppTheme } from '../../../theme';
import {
  MAX_TABLE_COLS,
  MAX_TABLE_ROWS,
  parseDelimitedText,
} from './fileViewerModel';

export function DelimitedPreview({
  text,
  delimiter,
}: {
  text: string;
  delimiter: string;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  const parsed = useMemo(
    () =>
      parseDelimitedText(text, delimiter, {
        maxRows: MAX_TABLE_ROWS,
        maxCols: MAX_TABLE_COLS,
      }),
    [text, delimiter],
  );

  if (parsed.rows.length === 0) {
    return (
      <View style={styles.card}>
        <Text style={styles.hint}>{t('files.viewer.tableEmpty')}</Text>
      </View>
    );
  }

  return (
    <View style={styles.container} testID="file-viewer-table">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator
        keyboardShouldPersistTaps="handled"
      >
        <View>
          {parsed.rows.map((row, rowIndex) => (
            <View
              key={`row-${rowIndex}`}
              style={[styles.row, rowIndex === 0 ? styles.headerRow : null]}
            >
              {row.map((cell, cellIndex) => (
                <Text
                  key={`cell-${rowIndex}-${cellIndex}`}
                  style={[styles.cell, rowIndex === 0 ? styles.headerCell : null]}
                  numberOfLines={2}
                >
                  {cell}
                </Text>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
      {parsed.truncatedRows || parsed.truncatedCols ? (
        <Text style={styles.hint}>
          {t('files.viewer.csvTruncated', { rows: MAX_TABLE_ROWS })}
        </Text>
      ) : null}
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
    container: {
      gap: 8,
    },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      padding: 12,
    },
    hint: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
    },
    row: {
      flexDirection: 'row',
    },
    headerRow: {
      backgroundColor: colors.surfaceAlt,
    },
    cell: {
      borderBottomColor: colors.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderRightColor: colors.border,
      borderRightWidth: StyleSheet.hairlineWidth,
      color: colors.text,
      fontSize: 12,
      minWidth: 96,
      paddingHorizontal: 8,
      paddingVertical: 6,
    },
    headerCell: {
      color: colors.text,
      fontWeight: '700',
    },
  });
};
