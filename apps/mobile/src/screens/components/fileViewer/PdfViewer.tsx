import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Pdf from 'react-native-pdf';

import { GhostButton } from '../../../components/ui';
import { useI18n } from '../../../i18n';
import { useThemedStyles, type AppTheme } from '../../../theme';

export function PdfViewer({ uri }: { uri: string }) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const retry = () => {
    setError(null);
    setLoading(true);
    setPercent(0);
    setRetryKey(value => value + 1);
  };

  return (
    <View style={styles.container}>
      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>
            {t('files.viewer.pdfError', { error })}
          </Text>
          <GhostButton label={t('common.retry')} onPress={retry} />
        </View>
      ) : (
        <Pdf
          key={`pdf-${retryKey}`}
          source={{ uri, cache: false }}
          style={styles.pdf}
          onLoadProgress={progress => {
            setLoading(true);
            setPercent(Math.round((Number(progress) || 0) * 100));
          }}
          onLoadComplete={numberOfPages => {
            setPages(Number(numberOfPages) || 0);
            setLoading(false);
          }}
          onPageChanged={nextPage => {
            setPage(Number(nextPage) || 1);
          }}
          onError={pdfError => {
            setLoading(false);
            setError(
              pdfError instanceof Error
                ? pdfError.message
                : String(pdfError ?? 'pdf error'),
            );
          }}
        />
      )}

      {loading && !error ? (
        <View style={styles.loadingOverlay} pointerEvents="none">
          <Text style={styles.hint}>
            {t('files.viewer.pdfProgress', { percent })}
          </Text>
        </View>
      ) : null}

      {pages > 0 && !error ? (
        <View style={styles.pageBadge} pointerEvents="none">
          <Text style={styles.pageText}>
            {t('files.viewer.pdfPages', { page, total: pages })}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
    container: {
      flex: 1,
    },
    pdf: {
      backgroundColor: colors.bg,
      flex: 1,
      width: '100%',
    },
    loadingOverlay: {
      alignItems: 'center',
      backgroundColor: colors.surfaceAlt,
      borderRadius: radius.sm,
      bottom: 16,
      left: 16,
      paddingHorizontal: 12,
      paddingVertical: 8,
      position: 'absolute',
      right: 16,
    },
    hint: {
      color: colors.muted,
      fontSize: 12,
    },
    pageBadge: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.pill,
      borderWidth: 1,
      bottom: 16,
      paddingHorizontal: 12,
      paddingVertical: 6,
      position: 'absolute',
      right: 16,
    },
    pageText: {
      color: colors.text,
      fontSize: 11,
      fontWeight: '600',
    },
    errorBox: {
      alignItems: 'center',
      backgroundColor: colors.dangerSoft,
      borderRadius: radius.sm,
      gap: 10,
      margin: 16,
      padding: 12,
    },
    errorText: {
      color: colors.danger,
      fontSize: 12,
      lineHeight: 17,
      textAlign: 'center',
    },
  });
};
