import React from 'react';
import { Modal, Pressable, Text, View } from 'react-native';

import type { SessionDetail } from '../../../types/api';
import type { InsightKind } from '../chatModel';
import { createChatStyles } from '../styles';
import { useThemedStyles } from '../../../theme';
import { useI18n } from '../../../i18n';

export function ChatMenuModal({
  visible,
  insetsBottom,
  title,
  sessionInfo,
  forking,
  onClose,
  onRefresh,
  onRename,
  onFork,
  onOpenTemplates,
  onOpenInsight,
  onOpenSchedules,
  onOpenSubagents,
  onOpenGoalHistory,
  onOpenTurnOutline,
  onOpenRunTimeline,
  onOpenArtifacts,
  onOpenSessionInfo,
}: {
  visible: boolean;
  insetsBottom: number;
  title: string;
  sessionInfo: SessionDetail | null;
  forking: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onRename: () => void;
  onFork: () => void;
  onOpenTemplates: () => void;
  onOpenInsight: (kind: InsightKind) => void;
  onOpenSchedules: () => void;
  onOpenSubagents: () => void;
  onOpenGoalHistory: () => void;
  onOpenTurnOutline: () => void;
  onOpenRunTimeline: () => void;
  onOpenArtifacts: () => void;
  onOpenSessionInfo: () => void;
}) {
  const { t } = useI18n();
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
            { paddingBottom: Math.max(insetsBottom, 16) },
          ]}
        >
          <Text style={styles.menuTitle} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.menuInfo} numberOfLines={2}>
            {sessionInfo?.cwd || t('screens.chat.modals.chatmenumodal.1')} {t('screens.chat.modals.chatmenumodal.2')}{' '}
            {sessionInfo?.lastSeq ?? 0}
          </Text>
          <Pressable style={styles.menuRow} onPress={onRefresh}>
            <Text style={styles.menuLabel}>{t('screens.chat.modals.chatmenumodal.3')}</Text>
          </Pressable>
          <Pressable style={styles.menuRow} onPress={onRename}>
            <Text style={styles.menuLabel}>{t('screens.sessionsscreen.55')}</Text>
          </Pressable>
          <Pressable
            style={styles.menuRow}
            disabled={forking}
            onPress={onFork}
          >
            <Text style={styles.menuLabel}>
              {forking ? t('screens.chat.modals.chatmenumodal.4') : t('screens.sessionsscreen.50')}
            </Text>
          </Pressable>
          <Pressable style={styles.menuRow} onPress={onOpenSchedules}>
            <Text style={styles.menuLabel}>{t('screens.schedulesscreen.45')}</Text>
          </Pressable>
          <Pressable style={styles.menuRow} onPress={onOpenSubagents}>
            <Text style={styles.menuLabel}>{t('screens.subagentsscreen.8')}</Text>
          </Pressable>
          <Pressable style={styles.menuRow} onPress={onOpenGoalHistory}>
            <Text style={styles.menuLabel}>{t('goals.entry.history')}</Text>
          </Pressable>
          <Pressable style={styles.menuRow} onPress={onOpenTurnOutline}>
            <Text style={styles.menuLabel}>{t('screens.sessioninfoscreen.19')}</Text>
          </Pressable>
          <Pressable style={styles.menuRow} onPress={onOpenRunTimeline}>
            <Text style={styles.menuLabel}>{t('screens.runtimelinescreen.10')}</Text>
          </Pressable>
          <Pressable style={styles.menuRow} onPress={onOpenTemplates}>
            <Text style={styles.menuLabel}>{t('screens.chat.modals.chatmenumodal.5')}</Text>
          </Pressable>
          <Pressable
            style={styles.menuRow}
            onPress={() => onOpenInsight('sources')}
          >
            <Text style={styles.menuLabel}>{t('screens.chat.modals.chatmenumodal.6')}</Text>
          </Pressable>
          <Pressable
            style={styles.menuRow}
            onPress={() => onOpenInsight('changes')}
          >
            <Text style={styles.menuLabel}>{t('screens.chat.modals.chatmenumodal.7')}</Text>
          </Pressable>
          <Pressable
            style={styles.menuRow}
            onPress={() => onOpenInsight('summary')}
          >
            <Text style={styles.menuLabel}>{t('screens.chat.modals.chatmenumodal.8')}</Text>
          </Pressable>
          <Pressable style={styles.menuRow} onPress={onOpenArtifacts}>
            <Text style={styles.menuLabel}>{t('screens.artifactsscreen.10')}</Text>
          </Pressable>
          <Pressable style={styles.menuRow} onPress={onOpenSessionInfo}>
            <Text style={styles.menuLabel}>{t('screens.sessioninfoscreen.8')}</Text>
          </Pressable>
          <Pressable style={styles.menuRow} onPress={onClose}>
            <Text style={styles.menuLabel}>{t('screens.agentpresetsscreen.8')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
