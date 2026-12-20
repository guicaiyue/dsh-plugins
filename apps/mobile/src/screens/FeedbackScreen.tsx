import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useI18n } from '../i18n';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import type { FeedbackThread } from '../types/api';
import {
  FEEDBACK_CONTENT_MAX,
  FEEDBACK_THREAD_KEY_MAX,
  clearFeedbackThreads,
  feedbackErrorInfo,
  loadFeedbackThreads,
  removeFeedbackThread,
  submitFeedbackWithLocalRecord,
  type LocalFeedbackThread,
} from './settings/feedbackModel';
import { formatLocalDateTime } from './settings/settingsFormat';
import { ThemedBadge, ThemedButton } from './settings/SettingsControls';

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function FeedbackScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'Feedback'>>();
  const insets = useSafeAreaInsets();
  const { client } = useApp();

  const initialThreadKey =
    typeof route.params?.threadKey === 'string'
      ? route.params.threadKey.trim()
      : '';

  const [content, setContent] = useState('');
  const [threadKey, setThreadKey] = useState(initialThreadKey);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [threads, setThreads] = useState<LocalFeedbackThread[]>([]);
  const [activeKey, setActiveKey] = useState(initialThreadKey);
  const [thread, setThread] = useState<FeedbackThread | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const historySeq = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      historySeq.current += 1;
    };
  }, []);

  const reloadThreads = useCallback(async () => {
    const list = await loadFeedbackThreads();
    if (mountedRef.current) {
      setThreads(list);
    }
  }, []);

  useEffect(() => {
    void reloadThreads();
  }, [reloadThreads]);

  const loadHistory = useCallback(
    async (key: string) => {
      const trimmed = key.trim();
      const seq = historySeq.current + 1;
      historySeq.current = seq;
      if (!trimmed) {
        setThread(null);
        setHistoryError(null);
        setHistoryLoading(false);
        return;
      }
      if (!client) {
        setThread(null);
        setHistoryError(t('feedback.error.noHost'));
        setHistoryLoading(false);
        return;
      }
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const body = await client.feedbackThread(trimmed);
        if (!mountedRef.current || historySeq.current !== seq) {
          return;
        }
        setThread(body.thread);
      } catch (err) {
        if (!mountedRef.current || historySeq.current !== seq) {
          return;
        }
        const info = feedbackErrorInfo(err);
        setThread(null);
        setHistoryError(t(info.key, info.params));
      } finally {
        if (mountedRef.current && historySeq.current === seq) {
          setHistoryLoading(false);
        }
      }
    },
    [client, t],
  );

  useEffect(() => {
    if (!initialThreadKey) {
      return;
    }
    setActiveKey(initialThreadKey);
    void loadHistory(initialThreadKey);
  }, [initialThreadKey, loadHistory]);

  const submit = useCallback(async () => {
    if (submitting) {
      return;
    }
    setNotice(null);
    setStorageError(null);
    if (!client) {
      setFormError(t('feedback.error.noHost'));
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      const outcome = await submitFeedbackWithLocalRecord(
        client,
        content,
        threadKey,
      );
      if (!mountedRef.current) {
        return;
      }
      if (!outcome.ok) {
        setFormError(t(outcome.info.key, outcome.info.params));
        return;
      }
      const { result } = outcome;
      setThreads(result.threads);
      if (result.storageError) {
        setStorageError(
          t('feedback.error.localSave', {
            error: describeError(result.storageError),
          }),
        );
      }
      setContent('');
      setThreadKey(result.threadKey);
      setActiveKey(result.threadKey);
      setNotice(
        result.message
          ? t('feedback.submittedWithMessage', {
              threadKey: result.threadKey,
              message: result.message,
            })
          : t('feedback.submitted', { threadKey: result.threadKey }),
      );
      void loadHistory(result.threadKey);
    } finally {
      if (mountedRef.current) {
        setSubmitting(false);
      }
    }
  }, [client, content, loadHistory, submitting, t, threadKey]);

  const selectThread = useCallback(
    (key: string) => {
      setActiveKey(key);
      setThreadKey(key);
      setFormError(null);
      setNotice(null);
      void loadHistory(key);
    },
    [loadHistory],
  );

  const removeLocalThread = useCallback(
    async (key: string) => {
      try {
        await removeFeedbackThread(key);
        const list = await loadFeedbackThreads();
        if (!mountedRef.current) {
          return;
        }
        setThreads(list);
        if (activeKey === key) {
          historySeq.current += 1;
          setActiveKey('');
          setThreadKey('');
          setThread(null);
          setHistoryError(null);
          setHistoryLoading(false);
        }
      } catch (err) {
        if (mountedRef.current) {
          setStorageError(
            t('feedback.error.localClear', { error: describeError(err) }),
          );
        }
      }
    },
    [activeKey, t],
  );

  const clearAllThreads = useCallback(async () => {
    try {
      await clearFeedbackThreads();
      if (!mountedRef.current) {
        return;
      }
      setThreads([]);
      setActiveKey('');
      setThreadKey('');
      setThread(null);
      setHistoryError(null);
      setHistoryLoading(false);
      setNotice(t('feedback.threads.cleared'));
    } catch (err) {
      if (mountedRef.current) {
        setStorageError(
          t('feedback.error.localClear', { error: describeError(err) }),
        );
      }
    }
  }, [t]);

  const messages = Array.isArray(thread?.messages) ? thread.messages : [];

  return (
    <View style={styles.flex}>
      <ScrollView
        style={styles.flex}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 6, paddingBottom: insets.bottom + 32 },
        ]}
      >
        <View style={styles.header}>
          <ThemedButton
            label={t('common.back')}
            tone="ghost"
            onPress={() => navigation.goBack()}
            style={styles.backButton}
          />
          <Text style={styles.title}>{t('feedback.title')}</Text>
        </View>

        {!client ? (
          <Text style={styles.warn}>{t('feedback.error.noHost')}</Text>
        ) : null}

        <View style={styles.card} testID="feedback-form">
          <Text style={styles.cardTitle}>{t('feedback.form.title')}</Text>
          <Text style={styles.hint}>{t('feedback.form.hint')}</Text>
          <TextInput
            style={styles.textArea}
            value={content}
            onChangeText={value => {
              setContent(value);
              if (formError) {
                setFormError(null);
              }
            }}
            placeholder={t('feedback.form.placeholder')}
            placeholderTextColor={colors.faint}
            multiline
            textAlignVertical="top"
            maxLength={FEEDBACK_CONTENT_MAX}
            editable={!submitting}
            accessibilityLabel={t('feedback.form.inputLabel')}
            testID="feedback-content-input"
          />
          <Text style={styles.counter}>
            {t('feedback.form.counter', {
              count: content.length,
              max: FEEDBACK_CONTENT_MAX,
            })}
          </Text>
          <Text style={styles.fieldLabel}>{t('feedback.form.threadKeyLabel')}</Text>
          <TextInput
            style={styles.input}
            value={threadKey}
            onChangeText={value => {
              setThreadKey(value);
              if (formError) {
                setFormError(null);
              }
            }}
            placeholder={t('feedback.form.threadKeyPlaceholder')}
            placeholderTextColor={colors.faint}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={FEEDBACK_THREAD_KEY_MAX}
            editable={!submitting}
            accessibilityLabel={t('feedback.form.threadKeyLabel')}
            testID="feedback-thread-key-input"
          />
          <Text style={styles.hint}>{t('feedback.form.threadKeyHint')}</Text>
          <ThemedButton
            label={t('feedback.form.submit')}
            onPress={() => {
              void submit();
            }}
            busy={submitting}
            disabled={submitting || !client || content.trim() === ''}
            style={styles.submitButton}
          />
          {formError ? (
            <Text style={styles.error} testID="feedback-form-error">
              {formError}
            </Text>
          ) : null}
          {storageError ? (
            <Text style={styles.error} testID="feedback-storage-error">
              {storageError}
            </Text>
          ) : null}
          {notice ? (
            <View style={styles.noticeRow}>
              <Text style={styles.notice} testID="feedback-notice">
                {notice}
              </Text>
              <Pressable
                onPress={() => setNotice(null)}
                accessibilityRole="button"
                accessibilityLabel={t('feedback.dismissLabel')}
              >
                <Text style={styles.link}>{t('common.gotIt')}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        <View style={styles.card} testID="feedback-threads">
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>{t('feedback.threads.title')}</Text>
            <ThemedButton
              label={t('feedback.threads.refresh')}
              tone="ghost"
              onPress={() => {
                void reloadThreads();
              }}
              style={styles.smallButton}
            />
          </View>
          <Text style={styles.hint}>{t('feedback.threads.hint')}</Text>
          {threads.length === 0 ? (
            <Text style={styles.empty}>{t('feedback.threads.empty')}</Text>
          ) : (
            threads.map(item => {
              const selected = item.threadKey === activeKey;
              return (
                <View key={item.threadKey} style={styles.threadRow}>
                  <Pressable
                    style={styles.threadMain}
                    onPress={() => selectThread(item.threadKey)}
                    accessibilityRole="button"
                    accessibilityLabel={t('feedback.threads.openLabel', {
                      threadKey: item.threadKey,
                    })}
                    testID={`feedback-thread-${item.threadKey}`}
                  >
                    <View style={styles.threadTitleRow}>
                      <Text style={styles.threadKey} numberOfLines={1}>
                        {item.threadKey}
                      </Text>
                      {selected ? (
                        <ThemedBadge label={t('feedback.threads.current')} />
                      ) : null}
                    </View>
                    {item.preview ? (
                      <Text style={styles.threadPreview} numberOfLines={2}>
                        {item.preview}
                      </Text>
                    ) : null}
                    <Text style={styles.threadTime}>
                      {formatLocalDateTime(item.lastUsedAt)}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      void removeLocalThread(item.threadKey);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={t('feedback.threads.removeLabel', {
                      threadKey: item.threadKey,
                    })}
                    testID={`feedback-thread-remove-${item.threadKey}`}
                  >
                    <Text style={styles.dangerLink}>
                      {t('feedback.threads.remove')}
                    </Text>
                  </Pressable>
                </View>
              );
            })
          )}
          {threads.length > 0 ? (
            <ThemedButton
              label={t('feedback.threads.clearAll')}
              tone="danger"
              onPress={() => {
                void clearAllThreads();
              }}
              style={styles.clearButton}
            />
          ) : null}
          <Text style={styles.footnote}>{t('feedback.threads.localNote')}</Text>
        </View>

        <View style={styles.card} testID="feedback-history">
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>{t('feedback.history.title')}</Text>
            {activeKey ? (
              <ThemedButton
                label={t('feedback.history.refresh')}
                tone="ghost"
                onPress={() => {
                  void loadHistory(activeKey);
                }}
                disabled={historyLoading}
                busy={historyLoading}
                style={styles.smallButton}
              />
            ) : null}
          </View>
          {!activeKey ? (
            <Text style={styles.empty}>{t('feedback.history.noSelection')}</Text>
          ) : (
            <>
              <Text style={styles.historyKey} selectable>
                {t('feedback.history.threadKey', { threadKey: activeKey })}
              </Text>
              {historyLoading ? (
                <View style={styles.loadingRow}>
                  <ActivityIndicator color={colors.accent} size="small" />
                  <Text style={styles.hint}>
                    {t('feedback.history.loading')}
                  </Text>
                </View>
              ) : null}
              {historyError ? (
                <View style={styles.errorRow}>
                  <Text style={styles.error}>{historyError}</Text>
                  <Pressable
                    onPress={() => {
                      void loadHistory(activeKey);
                    }}
                    disabled={historyLoading}
                    accessibilityRole="button"
                    accessibilityLabel={t('feedback.history.retryLabel')}
                  >
                    <Text style={styles.link}>{t('common.retry')}</Text>
                  </Pressable>
                </View>
              ) : null}
              {thread ? (
                <Text style={styles.historyMeta}>
                  {t('feedback.history.statusValue', {
                    status:
                      thread.status === 'closed'
                        ? t('feedback.history.statusClosed')
                        : t('feedback.history.statusOpen'),
                  })}
                </Text>
              ) : null}
              {!historyLoading && !historyError && thread && messages.length === 0 ? (
                <Text style={styles.empty}>{t('feedback.history.empty')}</Text>
              ) : null}
              {messages.map(message => (
                <View key={String(message.id)} style={styles.message}>
                  <View style={styles.messageHeader}>
                    <Text style={styles.messageAuthor}>
                      {message.author === 'staff'
                        ? t('feedback.history.authorStaff')
                        : t('feedback.history.authorUser')}
                    </Text>
                    <Text style={styles.messageTime}>
                      {formatLocalDateTime(message.created_at)}
                    </Text>
                  </View>
                  <Text style={styles.messageBody} selectable>
                    {message.content}
                  </Text>
                  {Array.isArray(message.attachments) &&
                  message.attachments.length > 0 ? (
                    <View style={styles.attachments}>
                      {message.attachments.map(attachment => (
                        <Text
                          key={`${message.id}-${attachment.url}`}
                          style={styles.attachment}
                          selectable
                        >
                          {attachment.file_name || attachment.url}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                </View>
              ))}
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
    flex: {
      backgroundColor: colors.bg,
      flex: 1,
    },
    content: {
      paddingHorizontal: 16,
    },
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 12,
      marginBottom: 16,
    },
    backButton: {
      minHeight: 36,
      paddingHorizontal: 12,
    },
    title: {
      color: colors.text,
      flex: 1,
      fontSize: 22,
      fontWeight: '800',
    },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      marginBottom: 12,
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
      fontSize: 14,
      fontWeight: '700',
    },
    hint: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
      marginBottom: 8,
      marginTop: 4,
    },
    fieldLabel: {
      color: colors.text,
      fontSize: 12,
      fontWeight: '600',
      marginTop: 8,
    },
    textArea: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.border,
      borderRadius: radius.sm,
      borderWidth: 1,
      color: colors.text,
      fontSize: 13,
      lineHeight: 19,
      minHeight: 140,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    input: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.border,
      borderRadius: radius.sm,
      borderWidth: 1,
      color: colors.text,
      fontSize: 13,
      marginTop: 6,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    counter: {
      color: colors.faint,
      fontSize: 11,
      marginTop: 4,
      textAlign: 'right',
    },
    submitButton: {
      marginTop: 10,
      minHeight: 44,
    },
    error: {
      color: colors.danger,
      flex: 1,
      fontSize: 12,
      lineHeight: 17,
      marginTop: 8,
    },
    errorRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
      marginTop: 4,
    },
    noticeRow: {
      alignItems: 'center',
      backgroundColor: colors.accentSoft,
      borderRadius: radius.sm,
      flexDirection: 'row',
      gap: 8,
      marginTop: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    notice: {
      color: colors.text,
      flex: 1,
      fontSize: 12,
      lineHeight: 17,
    },
    link: {
      color: colors.accent,
      fontSize: 12,
      fontWeight: '600',
    },
    dangerLink: {
      color: colors.danger,
      fontSize: 12,
      fontWeight: '600',
      paddingLeft: 8,
    },
    warn: {
      color: colors.warning,
      fontSize: 12,
      lineHeight: 17,
      marginBottom: 10,
    },
    empty: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
      paddingVertical: 8,
    },
    threadRow: {
      alignItems: 'center',
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      gap: 8,
      paddingVertical: 9,
    },
    threadMain: {
      flex: 1,
      gap: 2,
    },
    threadTitleRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 6,
    },
    threadKey: {
      color: colors.text,
      flexShrink: 1,
      fontFamily: 'monospace',
      fontSize: 12,
      fontWeight: '600',
    },
    threadPreview: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
    },
    threadTime: {
      color: colors.faint,
      fontSize: 10,
    },
    clearButton: {
      marginTop: 10,
      minHeight: 40,
    },
    footnote: {
      color: colors.faint,
      fontSize: 10,
      lineHeight: 15,
      marginTop: 8,
    },
    smallButton: {
      minHeight: 34,
      paddingHorizontal: 10,
    },
    historyKey: {
      color: colors.muted,
      fontFamily: 'monospace',
      fontSize: 11,
      marginTop: 6,
    },
    historyMeta: {
      color: colors.muted,
      fontSize: 11,
      marginTop: 6,
    },
    loadingRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      paddingVertical: 8,
    },
    message: {
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      marginTop: 10,
      paddingTop: 10,
    },
    messageHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    messageAuthor: {
      color: colors.text,
      fontSize: 12,
      fontWeight: '700',
    },
    messageTime: {
      color: colors.faint,
      fontSize: 10,
    },
    messageBody: {
      color: colors.text,
      fontSize: 13,
      lineHeight: 20,
      marginTop: 6,
    },
    attachments: {
      gap: 4,
      marginTop: 6,
    },
    attachment: {
      color: colors.accent,
      fontSize: 11,
    },
  });
};
