import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';

import { GhostButton } from '../../../components/ui';
import type {
  AnswerSource,
  SessionChangeFile,
  StopSummary,
} from '../../../types/api';
import {
  INSIGHT_TITLE_KEYS,
  SOURCE_KIND_KEYS,
  changeLabelOf,
  changePreviewText,
  stopSummaryIsEmpty,
  type InsightKind,
} from '../chatModel';
import { createChatStyles } from '../styles';
import { useTheme, useThemedStyles } from '../../../theme';
import { useI18n } from '../../../i18n';

export function InsightModal({
  visible,
  insetsBottom,
  kind,
  loading,
  error,
  turn,
  sources,
  changes,
  truncated,
  summary,
  onClose,
  onRetry,
  onCopyPlace,
}: {
  visible: boolean;
  insetsBottom: number;
  kind: InsightKind | null;
  loading: boolean;
  error: string | null;
  turn: number | null;
  sources: AnswerSource[];
  changes: SessionChangeFile[];
  truncated: boolean;
  summary: StopSummary | null;
  onClose: () => void;
  onRetry: () => void;
  onCopyPlace: (place: string) => void;
}) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createChatStyles);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <Pressable style={styles.modalFill} onPress={onClose} />
        <View
          style={[
            styles.menuSheet,
            styles.insightSheet,
            { paddingBottom: Math.max(insetsBottom, 16) },
          ]}
        >
          <View style={styles.sheetHeader}>
            <View style={styles.insightTitleBlock}>
              <Text style={styles.sheetTitle} numberOfLines={1}>
                {kind ? t(INSIGHT_TITLE_KEYS[kind]) : ''}
              </Text>
              {turn !== null ? (
                <Text style={styles.insightTurnSub}>{t('screens.runtimelinescreen.13')} {turn} {t('screens.runtimelinescreen.14')}</Text>
              ) : null}
            </View>
            <Pressable hitSlop={8} onPress={onClose}>
              <Text style={styles.insightClose}>{t('components.attachmentimage.4')}</Text>
            </Pressable>
          </View>
          {loading ? (
            <View style={styles.insightLoadingBox}>
              <ActivityIndicator color={colors.accent} />
              <Text style={styles.insightMuted}>{t('screens.schedulesscreen.73')}</Text>
            </View>
          ) : error ? (
            <View style={styles.processErrorBox}>
              <Text style={styles.processErrorText}>{error}</Text>
              <GhostButton label={t('components.localimage.5')} onPress={onRetry} />
            </View>
          ) : kind === 'sources' ? (
            <ScrollView style={styles.insightScroll}>
              {sources.length === 0 ? (
                <Text style={styles.stepsEmpty}>{t('screens.chat.modals.insightmodal.1')}</Text>
              ) : (
                sources.map((source, index) => (
                  <View
                    key={`${source.obsId}-${source.kind}-${index}`}
                    style={styles.insightItem}
                  >
                    <View style={styles.insightItemHeader}>
                      <View style={styles.insightBadge}>
                        <Text style={styles.insightBadgeText}>
                          {t(SOURCE_KIND_KEYS[source.kind]) || source.kind}
                        </Text>
                      </View>
                      <Text style={styles.insightItemTitle} numberOfLines={2}>
                        {source.title}
                      </Text>
                    </View>
                    <Text
                      style={styles.insightPlace}
                      selectable
                      onPress={() => onCopyPlace(source.place)}
                    >
                      {source.place}
                    </Text>
                    <Text style={styles.stepMeta}>
                      {t('screens.chat.modals.insightmodal.2')} {source.step} · {source.source}
                    </Text>
                  </View>
                ))
              )}
            </ScrollView>
          ) : kind === 'changes' ? (
            <ScrollView style={styles.insightScroll}>
              {changes.length === 0 ? (
                <Text style={styles.stepsEmpty}>
                  {turn === null ? t('screens.chat.modals.insightmodal.3') : t('screens.chat.modals.insightmodal.4')}
                </Text>
              ) : (
                changes.map((file, index) => (
                  <View
                    key={`${file.path}-${index}`}
                    style={styles.insightItem}
                  >
                    <View style={styles.insightItemHeader}>
                      <View style={styles.insightBadge}>
                        <Text style={styles.insightBadgeText}>
                          {changeLabelOf(file, t)}
                        </Text>
                      </View>
                      <Text style={styles.insightItemTitle} numberOfLines={2}>
                        {file.path}
                      </Text>
                    </View>
                    {typeof file.oldText === 'string' ? (
                      <Text style={styles.insightDiffOld} numberOfLines={3}>
                        {t('screens.chat.modals.insightmodal.5')}{changePreviewText(file.oldText)}
                      </Text>
                    ) : null}
                    {typeof file.newText === 'string' ? (
                      <Text style={styles.insightDiffNew} numberOfLines={3}>
                        {t('screens.chat.modals.insightmodal.6')}{changePreviewText(file.newText)}
                      </Text>
                    ) : null}
                  </View>
                ))
              )}
              {truncated ? (
                <Text style={styles.insightFootnote}>
                  {t('screens.chat.modals.insightmodal.7')} </Text>
              ) : null}
            </ScrollView>
          ) : kind === 'summary' ? (
            <ScrollView style={styles.insightScroll}>
              {!summary || stopSummaryIsEmpty(summary) ? (
                <Text style={styles.stepsEmpty}>{t('screens.chat.modals.insightmodal.8')}</Text>
              ) : (
                <>
                  {summary.did.length > 0 ? (
                    <View style={styles.insightSection}>
                      <Text style={styles.insightSectionTitle}>{t('screens.chat.modals.insightmodal.9')}</Text>
                      {summary.did.map((line, index) => (
                        <Text key={`did-${index}`} style={styles.insightBullet}>
                          · {line}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                  {summary.saw.length > 0 ? (
                    <View style={styles.insightSection}>
                      <Text style={styles.insightSectionTitle}>{t('screens.chat.modals.insightmodal.10')}</Text>
                      {summary.saw.map((line, index) => (
                        <Text key={`saw-${index}`} style={styles.insightBullet}>
                          · {line}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                  {summary.unfinished && summary.unfinished.length > 0 ? (
                    <View style={styles.insightSection}>
                      <Text style={styles.insightSectionTitle}>{t('screens.chat.modals.insightmodal.11')}</Text>
                      {summary.unfinished.map((line, index) => (
                        <Text
                          key={`unfinished-${index}`}
                          style={styles.insightBullet}
                        >
                          · {line}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                  {summary.closing ? (
                    <View style={styles.insightSection}>
                      <Text style={styles.insightSectionTitle}>{t('screens.chat.modals.insightmodal.12')}</Text>
                      <Text style={styles.insightClosing}>
                        {summary.closing}
                      </Text>
                    </View>
                  ) : null}
                  {(summary.outboundCount ?? 0) > 0 ? (
                    <View style={styles.insightSection}>
                      <Text style={styles.insightSectionTitle}>{t('screens.chat.modals.insightmodal.13')}</Text>
                      <Text style={styles.insightBullet}>
                        · {summary.outboundCount} {t('screens.chat.modals.insightmodal.14')} </Text>
                    </View>
                  ) : null}
                </>
              )}
            </ScrollView>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}
