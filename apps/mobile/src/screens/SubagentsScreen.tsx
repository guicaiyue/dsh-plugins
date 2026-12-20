import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Badge, GhostButton, PrimaryButton } from '../components/ui';
import { errorText } from '../core/errors';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type { SubagentEntry } from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';

function modeLabel(
  mode: string | undefined,
  t: TranslateFn = defaultTranslate,
): string {
  switch (mode) {
    case 'continuable':
      return t('subagents.mode.continuable');
    case 'one-shot':
      return t('subagents.mode.oneShot');
    case 'external':
      return t('subagents.mode.external');
    case 'unknown':
      return t('subagents.mode.unknown');
    default:
      return mode || t('subagents.mode.unknownFallback');
  }
}

function reasonLabel(
  reason: string | undefined,
  t: TranslateFn = defaultTranslate,
): string {
  switch (reason) {
    case 'corrupt':
      return t('subagents.reason.corrupt');
    case 'unsupported':
      return t('subagents.reason.unsupported');
    case 'unavailable':
      return t('subagents.reason.unavailable');
    default:
      return reason || t('subagents.reason.default');
  }
}

function entryTitle(entry: SubagentEntry): string {
  return (entry.label || entry.name || entry.id).trim();
}

export function SubagentsScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'Subagents'>>();
  const insets = useSafeAreaInsets();
  const { sessionId, title } = route.params;

  const [entries, setEntries] = useState<SubagentEntry[]>([]);
  const [parentAvailable, setParentAvailable] = useState(true);
  const [rootAvailable, setRootAvailable] = useState<boolean | null>(null);
  const [canSteer, setCanSteer] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [promptTarget, setPromptTarget] = useState<SubagentEntry | null>(null);
  const [promptText, setPromptText] = useState('');
  const [delivery, setDelivery] = useState<'queue' | 'steer'>('queue');
  const [promptBusy, setPromptBusy] = useState(false);
  const [promptError, setPromptError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const body = await client.subagents(sessionId);
      setEntries(Array.isArray(body.entries) ? body.entries : []);
      setParentAvailable(body.parentAvailable !== false);
      setRootAvailable(
        typeof body.rootAvailable === 'boolean' ? body.rootAvailable : null,
      );
      setCanSteer(body.capabilities?.steer === true);
    } catch (err) {
      const message = errorText(err);
      setError(
        message.includes(t('screens.subagentsscreen.1')) || message.includes('unavailable')
          ? t('screens.subagentsscreen.2', { v0: message })
          : message,
      );
    } finally {
      setLoading(false);
    }
  }, [client, sessionId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const openPrompt = (entry: SubagentEntry) => {
    setPromptTarget(entry);
    setPromptText('');
    setDelivery('queue');
    setPromptError(null);
  };

  const closePrompt = () => {
    if (!promptBusy) {
      setPromptTarget(null);
    }
  };

  const submitPrompt = async () => {
    if (!client || !promptTarget || promptBusy) {
      return;
    }
    const text = promptText.trim();
    if (!text) {
      setPromptError(t('screens.schedulesscreen.11'));
      return;
    }
    setPromptBusy(true);
    setPromptError(null);
    try {
      const clientMessageId = `sub-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      await client.subagentPrompt({
        parentSessionId: sessionId,
        childSessionId: promptTarget.id,
        text,
        delivery: canSteer ? delivery : 'queue',
        clientMessageId,
      });
      setNotice(t('screens.subagentsscreen.3', { v0: entryTitle(promptTarget) }));
      setPromptTarget(null);
      await load();
    } catch (err) {
      setPromptError(errorText(err));
    } finally {
      setPromptBusy(false);
    }
  };

  const interrupt = (entry: SubagentEntry) => {
    Alert.alert(
      t('screens.subagentsscreen.4'),
      t('screens.subagentsscreen.5', { v0: entryTitle(entry) }),
      [
        { text: t('screens.agentpresetsscreen.8'), style: 'cancel' },
        {
          text: t('screens.subagentsscreen.6'),
          style: 'destructive',
          onPress: () => {
            if (!client || busyId) {
              return;
            }
            setBusyId(entry.id);
            setError(null);
            setNotice(null);
            void client
              .subagentInterrupt(sessionId, entry.id)
              .then(async () => {
                setNotice(t('screens.subagentsscreen.7', { v0: entryTitle(entry) }));
                await load();
              })
              .catch(err => setError(errorText(err)))
              .finally(() => setBusyId(null));
          },
        },
      ],
    );
  };

  const activeChildren = entries.filter(
    entry => entry.kind === 'child' && entry.activity === 'running',
  ).length;

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.subagentsscreen.8')}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {title ? `${title} · ${sessionId}` : sessionId}
          </Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={() => void load()}
          disabled={loading}
        />
      </View>

      <View style={styles.toolbar}>
        <Text style={styles.toolbarText}>
          {loading && entries.length === 0
            ? t('screens.subagentsscreen.9')
            : t('screens.subagentsscreen.10', { v0: entries.length, v1: activeChildren })}
        </Text>
      </View>

      {parentAvailable === false ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>
            {t('screens.subagentsscreen.11')} </Text>
        </View>
      ) : null}
      {rootAvailable === false ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>
            {t('screens.subagentsscreen.12')} </Text>
        </View>
      ) : null}
      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <GhostButton label={t('components.localimage.5')} onPress={() => void load()} />
        </View>
      ) : null}
      {notice ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{notice}</Text>
          <GhostButton label={t('screens.agentpresetsscreen.20')} onPress={() => setNotice(null)} />
        </View>
      ) : null}

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: insets.bottom + 24 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {loading && entries.length === 0 ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.subagentsscreen.9')}</Text>
          </View>
        ) : entries.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>{t('screens.subagentsscreen.13')}</Text>
            <Text style={styles.emptyHint}>
              {t('screens.subagentsscreen.14')} </Text>
          </View>
        ) : (
          entries.map(entry => {
            const child = entry.kind === 'child';
            const continuable = child && entry.mode === 'continuable';
            const deliverable =
              continuable &&
              entry.targetAvailable !== false &&
              parentAvailable !== false;
            const running = child && entry.activity === 'running';
            const titleText = entryTitle(entry);
            return (
              <View key={`${entry.kind}-${entry.id}`} style={styles.card}>
                <View style={styles.cardHeader}>
                  <Text style={styles.cardTitle} numberOfLines={2}>
                    {titleText}
                  </Text>
                  {child ? (
                    <Badge
                      label={running ? t('screens.jobsscreen.10') : t('screens.subagentsscreen.15')}
                      tone={running ? 'success' : 'neutral'}
                    />
                  ) : (
                    <Badge label={t('screens.subagentsscreen.16')} tone="danger" />
                  )}
                </View>
                <View style={styles.badgeRow}>
                  {child ? (
                    <>
                      <Badge
                        label={modeLabel(entry.mode, t)}
                        tone={continuable ? 'accent' : 'neutral'}
                      />
                      {entry.hasChildren ? (
                        <Badge label={t('screens.subagentsscreen.17')} tone="warning" />
                      ) : null}
                      {entry.targetAvailable === false ? (
                        <Badge label={t('screens.subagentsscreen.18')} tone="danger" />
                      ) : null}
                    </>
                  ) : (
                    <Badge label={reasonLabel(entry.reason, t)} tone="danger" />
                  )}
                  <Text style={styles.idText}>{entry.id}</Text>
                </View>
                {entry.description ? (
                  <Text style={styles.description}>{entry.description}</Text>
                ) : null}
                {entry.path ? (
                  <Text style={styles.metaText}>{t('screens.subagentsscreen.19')}{entry.path}</Text>
                ) : null}
                {typeof entry.depth === 'number' ? (
                  <Text style={styles.metaText}>{t('screens.subagentsscreen.20')}{entry.depth}</Text>
                ) : null}
                {entry.parentSessionId || entry.parentId ? (
                  <Text style={styles.metaText}>
                    {t('screens.subagentsscreen.21')}{entry.parentSessionId || entry.parentId}
                  </Text>
                ) : null}
                {child ? (
                  <View style={styles.actions}>
                    <GhostButton
                      label={t('screens.subagentsscreen.22')}
                      onPress={() => openPrompt(entry)}
                      disabled={!deliverable || busyId !== null}
                    />
                    <GhostButton
                      label={busyId === entry.id ? t('screens.agentpresetsscreen.29') : t('screens.subagentsscreen.6')}
                      tone="danger"
                      onPress={() => interrupt(entry)}
                      disabled={!continuable || !running || busyId !== null}
                    />
                  </View>
                ) : null}
                {child && !continuable ? (
                  <Text style={styles.metaText}>
                    {t('screens.subagentsscreen.23')} </Text>
                ) : null}
                {continuable && entry.targetAvailable === false ? (
                  <Text style={styles.metaText}>
                    {t('screens.subagentsscreen.24')} </Text>
                ) : null}
              </View>
            );
          })
        )}
        <View style={styles.bottomSpace} />
      </ScrollView>

      <Modal
        visible={promptTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={closePrompt}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{t('screens.subagentsscreen.25')}</Text>
            <Text style={styles.modalSub} numberOfLines={2}>
              {promptTarget ? entryTitle(promptTarget) : ''}
            </Text>
            <TextInput
              style={styles.promptInput}
              value={promptText}
              onChangeText={value => {
                setPromptText(value);
                setPromptError(null);
              }}
              placeholder={t('screens.subagentsscreen.26')}
              placeholderTextColor={colors.faint}
              multiline
              textAlignVertical="top"
              editable={!promptBusy}
              autoFocus
            />
            {canSteer ? (
              <>
                <Text style={styles.label}>{t('screens.subagentsscreen.27')}</Text>
                <View style={styles.chipRow}>
                  {(
                    [
                      { key: 'queue', label: t('screens.chatscreen.88') },
                      { key: 'steer', label: t('screens.chatscreen.89') },
                    ] as const
                  ).map(option => (
                    <Pressable
                      key={option.key}
                      onPress={() => setDelivery(option.key)}
                      style={[
                        styles.chip,
                        delivery === option.key ? styles.chipActive : null,
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          delivery === option.key
                            ? styles.chipTextActive
                            : null,
                        ]}
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}
            {promptError ? (
              <Text style={styles.promptError}>{promptError}</Text>
            ) : null}
            <View style={styles.modalActions}>
              <GhostButton
                label={t('screens.agentpresetsscreen.8')}
                onPress={closePrompt}
                disabled={promptBusy}
              />
              <PrimaryButton
                label={promptBusy ? t('screens.subagentsscreen.28') : t('screens.chatscreen.95')}
                onPress={() => void submitPrompt()}
                busy={promptBusy}
                style={styles.modalSend}
              />
            </View>
          </View>
        </View>
      </Modal>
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
  header: {
    alignItems: 'center',
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    paddingBottom: 8,
    paddingHorizontal: 12,
  },
  headerCenter: {
    alignItems: 'center',
    flex: 1,
  },
  headerTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  headerSub: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 1,
  },
  toolbar: {
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  toolbarText: {
    color: colors.muted,
    fontSize: 12,
  },
  errorBox: {
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
    marginHorizontal: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  errorText: {
    color: colors.danger,
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  noticeBox: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
    marginHorizontal: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  noticeText: {
    color: colors.muted,
    flex: 1,
    fontSize: 12,
  },
  listContent: {
    paddingHorizontal: 12,
  },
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
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
  },
  badgeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  idText: {
    color: colors.faint,
    fontSize: 10,
  },
  description: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 8,
  },
  metaText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },
  actions: {
    alignItems: 'center',
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    paddingTop: 8,
  },
  center: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 36,
  },
  centerHint: {
    color: colors.muted,
    fontSize: 12,
  },
  emptyBox: {
    alignItems: 'center',
    borderColor: colors.border,
    borderRadius: radius.md,
    borderStyle: 'dashed',
    borderWidth: 1,
    marginTop: 12,
    paddingHorizontal: 20,
    paddingVertical: 32,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  emptyHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
    textAlign: 'center',
  },
  bottomSpace: {
    height: 28,
  },
  modalBackdrop: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
    flex: 1,
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: 16,
    width: '100%',
  },
  modalTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  modalSub: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 2,
  },
  promptInput: {
    backgroundColor: colors.bg,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    fontSize: 14,
    marginTop: 12,
    minHeight: 100,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  label: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 6,
    marginTop: 10,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    backgroundColor: colors.bg,
    borderColor: colors.border,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  chipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  chipText: {
    color: colors.muted,
    fontSize: 12,
  },
  chipTextActive: {
    color: colors.accent,
    fontWeight: '700',
  },
  promptError: {
    color: colors.danger,
    fontSize: 12,
    marginTop: 8,
  },
  modalActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'flex-end',
    marginTop: 14,
  },
  modalSend: {
    minHeight: 38,
    paddingHorizontal: 18,
  },
});
};
