import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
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
import type { AgentPresetRow } from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';

const PRESET_ID_RE = /^[a-z0-9][a-z0-9-]*$/;

function presetTitle(preset: AgentPresetRow): string {
  return preset.name || preset.id;
}

function brokenText(
  preset: AgentPresetRow,
  t: TranslateFn = defaultTranslate,
): string | null {
  if (preset.broken === true) {
    return t('agentPresets.broken');
  }
  if (typeof preset.broken === 'string' && preset.broken.trim()) {
    return t('agentPresets.brokenWith', { error: preset.broken });
  }
  return null;
}

export function AgentPresetsScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();

  const [presets, setPresets] = useState<AgentPresetRow[]>([]);
  const [authorable, setAuthorable] = useState(true);
  const [hasDocument, setHasDocument] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [viewTarget, setViewTarget] = useState<AgentPresetRow | null>(null);
  const [viewContent, setViewContent] = useState('');
  const [viewLoading, setViewLoading] = useState(false);
  const [viewError, setViewError] = useState<string | null>(null);

  const [copyTarget, setCopyTarget] = useState<AgentPresetRow | null>(null);
  const [copyId, setCopyId] = useState('');
  const [copyName, setCopyName] = useState('');
  const [copyBusy, setCopyBusy] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const body = await client.agentPresets();
      setPresets(Array.isArray(body.presets) ? body.presets : []);
      setAuthorable(body.authorable === true);
      setHasDocument(body.hasDocument === true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  const openView = async (preset: AgentPresetRow) => {
    if (!client) {
      return;
    }
    setViewTarget(preset);
    setViewContent('');
    setViewError(null);
    setViewLoading(true);
    try {
      const body = await client.readAgentPreset(preset.id);
      setViewContent(body.content || '');
    } catch (err) {
      setViewError(errorText(err));
    } finally {
      setViewLoading(false);
    }
  };

  const openCopy = (preset: AgentPresetRow) => {
    const base = `${preset.id}-copy`;
    setCopyTarget(preset);
    setCopyId(PRESET_ID_RE.test(base) ? base : 'custom-preset');
    setCopyName(preset.name ? t('screens.agentpresetsscreen.1', { v0: preset.name }) : '');
    setCopyError(null);
  };

  const closeCopy = () => {
    if (!copyBusy) {
      setCopyTarget(null);
    }
  };

  const submitCopy = async () => {
    if (!client || !copyTarget || copyBusy) {
      return;
    }
    const id = copyId.trim();
    if (!PRESET_ID_RE.test(id)) {
      setCopyError(t('screens.agentpresetsscreen.2'));
      return;
    }
    if (presets.some(preset => preset.id === id)) {
      setCopyError(t('screens.agentpresetsscreen.3'));
      return;
    }
    setCopyBusy(true);
    setCopyError(null);
    try {
      const body = await client.copyAgentPreset(
        copyTarget.id,
        id,
        copyName.trim() || undefined,
      );
      setNotice(t('screens.agentpresetsscreen.4', { v0: body.agentPreset || id }));
      setCopyTarget(null);
      await load();
    } catch (err) {
      setCopyError(errorText(err));
    } finally {
      setCopyBusy(false);
    }
  };

  const setDefault = async (preset: AgentPresetRow) => {
    if (!client || busyId) {
      return;
    }
    setBusyId(preset.id);
    setError(null);
    setNotice(null);
    try {
      await client.setDefaultAgentPreset(preset.id);
      setNotice(t('screens.agentpresetsscreen.5', { v0: presetTitle(preset) }));
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  const removePreset = (preset: AgentPresetRow) => {
    Alert.alert(
      t('screens.agentpresetsscreen.6'),
      t('screens.agentpresetsscreen.7', { v0: presetTitle(preset) }),
      [
        { text: t('screens.agentpresetsscreen.8'), style: 'cancel' },
        {
          text: t('screens.agentpresetsscreen.9'),
          style: 'destructive',
          onPress: () => {
            if (!client || busyId) {
              return;
            }
            setBusyId(preset.id);
            setError(null);
            setNotice(null);
            void client
              .removeAgentPreset(preset.id)
              .then(async () => {
                setNotice(t('screens.agentpresetsscreen.10', { v0: presetTitle(preset) }));
                await load();
              })
              .catch(err => setError(errorText(err)))
              .finally(() => setBusyId(null));
          },
        },
      ],
    );
  };

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.agentpresetsscreen.12')}</Text>
          <Text style={styles.headerSub}>{t('screens.agentpresetsscreen.13')}</Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={() => void load()}
          disabled={loading}
        />
      </View>

      <View style={styles.toolbar}>
        <Text style={styles.toolbarText}>
          {loading && presets.length === 0
            ? t('screens.agentpresetsscreen.16')
            : t('screens.agentpresetsscreen.17', { v0: presets.length, v1: presets.filter(preset => preset.isDefault).length })}
        </Text>
      </View>

      {!authorable ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>
            {t('screens.agentpresetsscreen.18')} </Text>
        </View>
      ) : null}
      {hasDocument ? null : (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{t('screens.agentpresetsscreen.19')}</Text>
        </View>
      )}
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
        {loading && presets.length === 0 ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.agentpresetsscreen.16')}</Text>
          </View>
        ) : presets.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>{t('screens.agentpresetsscreen.21')}</Text>
            <Text style={styles.emptyHint}>
              {t('screens.agentpresetsscreen.22')} </Text>
          </View>
        ) : (
          presets.map(preset => {
            const broken = brokenText(preset, t);
            const isUser = preset.trust === 'user';
            return (
              <View key={preset.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <Text style={styles.cardTitle} numberOfLines={2}>
                    {presetTitle(preset)}
                  </Text>
                  {preset.isDefault ? (
                    <Badge label={t('screens.agentpresetsscreen.23')} tone="accent" />
                  ) : null}
                </View>
                <View style={styles.badgeRow}>
                  <Badge
                    label={isUser ? t('screens.agentpresetsscreen.24') : t('screens.agentpresetsscreen.25')}
                    tone={isUser ? 'success' : 'neutral'}
                  />
                  {broken ? <Badge label={t('screens.agentpresetsscreen.26')} tone="danger" /> : null}
                  <Text style={styles.idText}>{preset.id}</Text>
                </View>
                {preset.description ? (
                  <Text style={styles.description}>{preset.description}</Text>
                ) : null}
                {broken ? <Text style={styles.brokenText}>{broken}</Text> : null}
                <View style={styles.actions}>
                  <GhostButton
                    label={t('screens.agentpresetsscreen.27')}
                    onPress={() => void openView(preset)}
                    disabled={busyId !== null}
                  />
                  <GhostButton
                    label={t('screens.agentpresetsscreen.28')}
                    onPress={() => openCopy(preset)}
                    disabled={!authorable || busyId !== null}
                  />
                  <GhostButton
                    label={busyId === preset.id ? t('screens.agentpresetsscreen.29') : t('screens.agentpresetsscreen.30')}
                    onPress={() => void setDefault(preset)}
                    disabled={
                      preset.isDefault || Boolean(broken) || busyId !== null
                    }
                  />
                  {isUser ? (
                    <GhostButton
                      label={t('screens.agentpresetsscreen.9')}
                      tone="danger"
                      onPress={() => removePreset(preset)}
                      disabled={!authorable || busyId !== null}
                    />
                  ) : null}
                </View>
              </View>
            );
          })
        )}
        <View style={styles.bottomSpace} />
      </ScrollView>

      <Modal
        visible={viewTarget !== null}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setViewTarget(null)}
      >
        <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
          <View style={styles.header}>
            <GhostButton label={t('components.attachmentimage.4')} onPress={() => setViewTarget(null)} />
            <View style={styles.headerCenter}>
              <Text style={styles.headerTitle}>{t('screens.agentpresetsscreen.31')}</Text>
              <Text style={styles.headerSub} numberOfLines={1}>
                {viewTarget
                  ? t('screens.agentpresetsscreen.32', { v0: presetTitle(viewTarget), v1: viewTarget.trust === 'user'
                    ? t('agentPresets.presetKind.user')
                    : t('agentPresets.presetKind.bundled') })
                  : ''}
              </Text>
            </View>
            <View style={styles.headerSpacer} />
          </View>
          <ScrollView
            style={styles.flex}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: insets.bottom + 24 },
            ]}
          >
            {viewError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{viewError}</Text>
              </View>
            ) : viewLoading ? (
              <View style={styles.center}>
                <ActivityIndicator color={colors.accent} />
                <Text style={styles.centerHint}>{t('screens.agentpresetsscreen.33')}</Text>
              </View>
            ) : (
              <View style={styles.codeCard}>
                <Text style={styles.codeText} selectable>
                  {viewContent || t('screens.agentpresetsscreen.34')}
                </Text>
              </View>
            )}
          </ScrollView>
        </View>
      </Modal>

      <Modal
        visible={copyTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={closeCopy}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{t('screens.agentpresetsscreen.35')}</Text>
            <Text style={styles.modalSub} numberOfLines={2}>
              {t('screens.agentpresetsscreen.36')}{copyTarget ? presetTitle(copyTarget) : ''}{t('screens.agentpresetsscreen.37')} </Text>
            <Text style={styles.label}>{t('screens.agentpresetsscreen.38')}</Text>
            <TextInput
              style={styles.input}
              value={copyId}
              onChangeText={value => {
                setCopyId(value);
                setCopyError(null);
              }}
              autoCapitalize="none"
              autoFocus
              editable={!copyBusy}
            />
            <Text style={styles.label}>{t('screens.agentpresetsscreen.39')}</Text>
            <TextInput
              style={styles.input}
              value={copyName}
              onChangeText={value => {
                setCopyName(value);
                setCopyError(null);
              }}
              placeholder={t('screens.agentpresetsscreen.40')}
              placeholderTextColor={colors.faint}
              editable={!copyBusy}
            />
            {copyError ? (
              <Text style={styles.copyError}>{copyError}</Text>
            ) : null}
            <View style={styles.modalActions}>
              <GhostButton
                label={t('screens.agentpresetsscreen.8')}
                onPress={closeCopy}
                disabled={copyBusy}
              />
              <PrimaryButton
                label={copyBusy ? t('screens.agentpresetsscreen.41') : t('screens.agentpresetsscreen.28')}
                onPress={() => void submitCopy()}
                busy={copyBusy}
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
  headerSpacer: {
    width: 60,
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
  brokenText: {
    color: colors.danger,
    fontSize: 12,
    marginTop: 6,
  },
  actions: {
    alignItems: 'center',
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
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
  codeCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    padding: 12,
  },
  codeText: {
    color: colors.text,
    fontFamily: 'monospace',
    fontSize: 12,
    lineHeight: 18,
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
  label: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 6,
    marginTop: 10,
  },
  input: {
    backgroundColor: colors.bg,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    fontSize: 14,
    minHeight: 40,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  copyError: {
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
