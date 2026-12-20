import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';

import { GhostButton } from '../../../components/ui';
import { useTheme, useThemedStyles } from '../../../theme';
import type {
  FileReferenceItem,
  SessionReferenceItem,
} from '../../../types/api';
import { createChatStyles } from '../styles';
import { useI18n } from '../../../i18n';

export function MentionModal({
  visible,
  insetsBottom,
  tab,
  query,
  loading,
  error,
  fileItems,
  sessionItems,
  onClose,
  onChangeTab,
  onChangeQuery,
  onRetry,
  onApply,
}: {
  visible: boolean;
  insetsBottom: number;
  tab: 'file' | 'session';
  query: string;
  loading: boolean;
  error: string | null;
  fileItems: FileReferenceItem[];
  sessionItems: SessionReferenceItem[];
  onClose: () => void;
  onChangeTab: (tab: 'file' | 'session') => void;
  onChangeQuery: (value: string) => void;
  onRetry: () => void;
  onApply: (item: FileReferenceItem | SessionReferenceItem) => void;
}) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createChatStyles);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.templatesModalOverlay}>
        <View
          style={[
            styles.mentionModalCard,
            { paddingBottom: Math.max(14, insetsBottom + 12) },
          ]}
        >
          <View style={styles.templatesModalHeader}>
            <Text style={styles.templatesModalTitle}>{t('screens.chat.modals.mentionmodal.1')}</Text>
            <Pressable hitSlop={8} onPress={onClose}>
              <Text style={styles.templatesModalClose}>{t('components.attachmentimage.4')}</Text>
            </Pressable>
          </View>
          <View style={styles.mentionTabs}>
            <Pressable
              style={[
                styles.mentionTab,
                tab === 'file' ? styles.mentionTabActive : null,
              ]}
              onPress={() => onChangeTab('file')}
              accessibilityRole="button"
              accessibilityLabel={t('screens.chat.modals.mentionmodal.2')}
            >
              <Text
                style={[
                  styles.mentionTabText,
                  tab === 'file' ? styles.mentionTabTextActive : null,
                ]}
              >
                {t('screens.chat.modals.mentionmodal.2')} </Text>
            </Pressable>
            <Pressable
              style={[
                styles.mentionTab,
                tab === 'session' ? styles.mentionTabActive : null,
              ]}
              onPress={() => onChangeTab('session')}
              accessibilityRole="button"
              accessibilityLabel={t('screens.chatscreen.4')}
            >
              <Text
                style={[
                  styles.mentionTabText,
                  tab === 'session' ? styles.mentionTabTextActive : null,
                ]}
              >
                {t('screens.chatscreen.4')} </Text>
            </Pressable>
          </View>
          <TextInput
            style={styles.mentionSearchInput}
            value={query}
            onChangeText={onChangeQuery}
            placeholder={tab === 'file' ? t('screens.chat.modals.mentionmodal.3') : t('screens.chat.modals.mentionmodal.4')}
            placeholderTextColor={colors.faint}
            maxLength={200}
            autoCorrect={false}
          />
          {loading ? (
            <View style={styles.mentionStateBox}>
              <ActivityIndicator color={colors.accent} size="small" />
              <Text style={styles.mentionStateText}>{t('screens.chat.modals.mentionmodal.5')}</Text>
            </View>
          ) : error ? (
            <View style={styles.mentionStateBox}>
              <Text style={styles.mentionErrorText}>{error}</Text>
              <GhostButton label={t('components.localimage.5')} onPress={onRetry} />
            </View>
          ) : tab === 'file' ? (
            fileItems.length === 0 ? (
              <View style={styles.mentionStateBox}>
                <Text style={styles.mentionEmptyTitle}>{t('screens.chat.modals.mentionmodal.6')}</Text>
              </View>
            ) : (
              <ScrollView
                style={styles.mentionList}
                keyboardShouldPersistTaps="handled"
              >
                {fileItems.map(item => (
                  <Pressable
                    key={item.path}
                    style={styles.mentionRow}
                    onPress={() => onApply(item)}
                  >
                    <View style={styles.mentionKindBadge}>
                      <Text style={styles.mentionKindText}>
                        {item.kind === 'directory' ? t('screens.chat.modals.mentionmodal.7') : t('screens.chat.modals.mentionmodal.2')}
                      </Text>
                    </View>
                    <Text style={styles.mentionPath} numberOfLines={2}>
                      {item.path}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            )
          ) : sessionItems.length === 0 ? (
            <View style={styles.mentionStateBox}>
              <Text style={styles.mentionEmptyTitle}>{t('screens.sessionsscreen.34')}</Text>
            </View>
          ) : (
            <ScrollView
              style={styles.mentionList}
              keyboardShouldPersistTaps="handled"
            >
              {sessionItems.map(item => (
                <Pressable
                  key={item.sessionId}
                  style={[styles.mentionRow, styles.mentionSessionRow]}
                  onPress={() => onApply(item)}
                >
                  <Text style={styles.mentionLabel} numberOfLines={1}>
                    {item.label}
                  </Text>
                  <Text style={styles.mentionMeta} numberOfLines={1}>
                    {item.cwd
                      ? `${item.cwd} · ${item.sessionId}`
                      : item.sessionId}
                  </Text>
                  <Text style={styles.mentionToken} numberOfLines={1}>
                    {item.mention}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}
