import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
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

import { Badge, GhostButton } from '../components/ui';
import { errorText } from '../core/errors';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type { ModelChannel } from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';

const PROTOCOLS: { id: string; label: string }[] = [
  { id: 'openai-completions', label: 'OpenAI Completions' },
  { id: 'openai-responses', label: 'OpenAI Responses' },
  { id: 'anthropic-messages', label: 'Anthropic Messages' },
  { id: 'google-generative-ai', label: 'Google Generative AI' },
];

interface ChannelEditorState {
  mode: 'create' | 'edit';
  id?: string;
  name: string;
  protocol: string;
  baseUrl: string;
  modelsText: string;
  saving: boolean;
  discovering: boolean;
  error: string | null;
  info: string | null;
}

function protocolLabel(
  protocol: string | undefined,
  t: TranslateFn = defaultTranslate,
): string {
  if (!protocol) {
    return t('channels.protocolUndeclared');
  }
  return PROTOCOLS.find(item => item.id === protocol)?.label || protocol;
}

function parseModels(text: string): { id: string }[] {
  return text
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map(id => ({ id }));
}

export function ChannelsScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();

  const [channels, setChannels] = useState<ModelChannel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [editor, setEditor] = useState<ChannelEditorState | null>(null);

  const load = useCallback(async () => {
    if (!client) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const body = await client.channels();
      setChannels(Array.isArray(body.channels) ? body.channels : []);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setNotice(null);
    setEditor({
      mode: 'create',
      name: '',
      protocol: PROTOCOLS[0].id,
      baseUrl: '',
      modelsText: '',
      saving: false,
      discovering: false,
      error: null,
      info: null,
    });
  };

  const openEdit = (channel: ModelChannel) => {
    setNotice(null);
    setEditor({
      mode: 'edit',
      id: channel.id,
      name: channel.name,
      protocol: channel.protocol || PROTOCOLS[0].id,
      baseUrl: channel.baseUrl || '',
      modelsText: (channel.models || []).map(model => model.id).join('\n'),
      saving: false,
      discovering: false,
      error: null,
      info: null,
    });
  };

  const updateEditor = (patch: Partial<ChannelEditorState>) => {
    setEditor(prev => (prev ? { ...prev, ...patch } : prev));
  };

  const discoverModels = async () => {
    if (!client || !editor || editor.discovering || editor.saving) {
      return;
    }
    const baseUrl = editor.baseUrl.trim();
    if (!baseUrl) {
      updateEditor({ error: t('screens.channelsscreen.1') });
      return;
    }
    updateEditor({ discovering: true, error: null, info: null });
    try {
      const body = await client.channelDiscover({
        ...(editor.mode === 'edit' && editor.id ? { id: editor.id } : {}),
        protocol: editor.protocol,
        baseUrl,
      });
      const ids = (body.models || []).map(model => model.id);
      updateEditor({
        discovering: false,
        baseUrl: body.baseUrl || baseUrl,
        modelsText: ids.join('\n'),
        info: t('screens.channelsscreen.2', { v0: ids.length }),
      });
    } catch (err) {
      updateEditor({ discovering: false, error: errorText(err) });
    }
  };

  const saveEditor = async () => {
    if (!client || !editor || editor.saving || editor.discovering) {
      return;
    }
    const name = editor.name.trim();
    const baseUrl = editor.baseUrl.trim();
    const models = parseModels(editor.modelsText);
    if (!name) {
      updateEditor({ error: t('screens.channelsscreen.3') });
      return;
    }
    if (!baseUrl) {
      updateEditor({ error: t('screens.channelsscreen.4') });
      return;
    }
    if (models.length === 0) {
      updateEditor({ error: t('screens.channelsscreen.5') });
      return;
    }
    updateEditor({ saving: true, error: null, info: null });
    try {
      const result = await client.channelSave({
        ...(editor.mode === 'edit' && editor.id ? { id: editor.id } : {}),
        name,
        protocol: editor.protocol,
        baseUrl,
        models,
      });
      setEditor(null);
      setNotice(
        t('screens.channelsscreen.6', { v0: editor.mode === 'create' ? t('channels.saved.created') : t('channels.saved.updated'), v1: result.channel.name }),
      );
      await load();
    } catch (err) {
      updateEditor({ saving: false, error: errorText(err) });
    }
  };

  const doDelete = async (channel: ModelChannel) => {
    if (!client || deleting) {
      return;
    }
    setDeleting(channel.id);
    setError(null);
    setNotice(null);
    try {
      await client.channelDelete(channel.id);
      setNotice(t('screens.channelsscreen.7', { v0: channel.name }));
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setDeleting(null);
    }
  };

  const confirmDelete = (channel: ModelChannel) => {
    Alert.alert(
      t('screens.channelsscreen.8'),
      t('screens.channelsscreen.9', { v0: channel.name }),
      [
        { text: t('screens.agentpresetsscreen.8'), style: 'cancel' },
        {
          text: t('screens.agentpresetsscreen.9'),
          style: 'destructive',
          onPress: () => void doDelete(channel),
        },
      ],
    );
  };

  const external = channels.filter(channel => channel.source !== 'custom');
  const custom = channels.filter(channel => channel.source === 'custom');

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.channelsscreen.10')}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {t('screens.channelsscreen.11')} </Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={() => void load()}
          disabled={loading}
        />
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <GhostButton label={t('components.localimage.5')} onPress={() => void load()} />
        </View>
      ) : null}
      {notice ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{notice}</Text>
          <Pressable onPress={() => setNotice(null)}>
            <Text style={styles.noticeDismiss}>{t('screens.agentpresetsscreen.20')}</Text>
          </Pressable>
        </View>
      ) : null}

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 24 },
        ]}
      >
        <View style={styles.topActions}>
          <GhostButton label={t('screens.channelsscreen.12')} onPress={openCreate} />
        </View>

        {loading && channels.length === 0 && !error ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.channelsscreen.13')}</Text>
          </View>
        ) : null}

        {channels.length === 0 && !loading && !error ? (
          <View style={styles.card}>
            <Text style={styles.cardHint}>
              {t('screens.channelsscreen.14')} </Text>
          </View>
        ) : null}

        {custom.length > 0 ? (
          <Text style={styles.sectionTitle}>{t('screens.channelsscreen.15')}{custom.length}）</Text>
        ) : null}
        {custom.map(channel => (
          <View key={channel.id} style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle} numberOfLines={1}>
                {channel.name}
              </Text>
              <Badge label={t('screens.channelsscreen.16')} tone="success" />
            </View>
            <Text style={styles.meta} numberOfLines={1}>
              {channel.id} · {protocolLabel(channel.protocol, t)}
            </Text>
            <Text style={styles.meta} selectable numberOfLines={2}>
              {channel.baseUrl || t('screens.channelsscreen.17')}
            </Text>
            <Text style={styles.modelsLine} numberOfLines={3}>
              {t('screens.channelsscreen.18')}{channel.models?.length || 0}）：
              {(channel.models || []).map(model => model.id).join('、') || t('screens.channelsscreen.19')}
            </Text>
            <View style={styles.actions}>
              <GhostButton label={t('screens.channelsscreen.20')} onPress={() => openEdit(channel)} />
              <GhostButton
                label={deleting === channel.id ? t('screens.channelsscreen.21') : t('screens.agentpresetsscreen.9')}
                tone="danger"
                onPress={() => confirmDelete(channel)}
                disabled={deleting !== null}
              />
            </View>
          </View>
        ))}

        {external.length > 0 ? (
          <Text style={styles.sectionTitle}>
            {t('screens.channelsscreen.22')}{external.length}）
          </Text>
        ) : null}
        {external.map(channel => (
          <View key={channel.id} style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle} numberOfLines={1}>
                {channel.name}
              </Text>
              <View style={styles.badges}>
                {channel.active ? (
                  <Badge label={t('screens.channelsscreen.23')} tone="success" />
                ) : null}
                <Badge label={t('screens.channelsscreen.24')} tone="neutral" />
              </View>
            </View>
            <Text style={styles.meta} numberOfLines={1}>
              {channel.id}
              {channel.protocol ? ` · ${protocolLabel(channel.protocol, t)}` : ''}
            </Text>
            {channel.baseUrl ? (
              <Text style={styles.meta} selectable numberOfLines={2}>
                {channel.baseUrl}
              </Text>
            ) : null}
            <Text style={styles.modelsLine} numberOfLines={3}>
              {t('screens.channelsscreen.18')}{channel.models?.length || 0}）：
              {(channel.models || []).map(model => model.id).join('、') || t('screens.channelsscreen.19')}
            </Text>
          </View>
        ))}

        {channels.length > 0 ? (
          <Text style={styles.footnote}>
            {t('screens.channelsscreen.25')} </Text>
        ) : null}
      </ScrollView>

      <Modal
        visible={editor !== null}
        animationType="slide"
        onRequestClose={() => {
          if (editor && !editor.saving) {
            setEditor(null);
          }
        }}
      >
        <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
          <View style={styles.header}>
            <GhostButton
              label={t('screens.agentpresetsscreen.8')}
              onPress={() => {
                if (editor && !editor.saving) {
                  setEditor(null);
                }
              }}
              disabled={Boolean(editor?.saving)}
            />
            <View style={styles.headerCenter}>
              <Text style={styles.headerTitle}>
                {editor?.mode === 'edit' ? t('screens.channelsscreen.26') : t('screens.channelsscreen.12')}
              </Text>
              <Text style={styles.headerSub} numberOfLines={1}>
                {editor?.mode === 'edit'
                  ? editor.id || ''
                  : t('screens.channelsscreen.27')}
              </Text>
            </View>
            <GhostButton
              label={editor?.saving ? t('screens.artifactsscreen.37') : t('screens.artifactsscreen.38')}
              onPress={() => void saveEditor()}
              disabled={Boolean(editor?.saving || editor?.discovering)}
            />
          </View>
          {editor ? (
            <ScrollView
              style={styles.flex}
              contentContainerStyle={[
                styles.editorContent,
                { paddingBottom: insets.bottom + 24 },
              ]}
            >
              {editor.error ? (
                <View style={styles.editorErrorBox}>
                  <Text style={styles.errorText}>{editor.error}</Text>
                </View>
              ) : null}
              {editor.info ? (
                <View style={styles.editorInfoBox}>
                  <Text style={styles.infoText}>{editor.info}</Text>
                </View>
              ) : null}

              <Text style={styles.fieldLabel}>{t('screens.channelsscreen.28')}</Text>
              <TextInput
                style={styles.input}
                value={editor.name}
                onChangeText={value => updateEditor({ name: value })}
                placeholder={t('screens.channelsscreen.29')}
                placeholderTextColor={colors.faint}
                editable={!editor.saving}
              />

              {editor.mode === 'create' ? (
                <>
                  <Text style={styles.fieldLabel}>
                    {t('screens.channelsscreen.30')} </Text>
                  <TextInput
                    style={styles.input}
                    value={editor.id || ''}
                    onChangeText={value =>
                      updateEditor({ id: value.trim() || undefined })
                    }
                    placeholder={t('screens.channelsscreen.31')}
                    placeholderTextColor={colors.faint}
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!editor.saving}
                  />
                </>
              ) : null}

              <Text style={styles.fieldLabel}>{t('screens.channelsscreen.32')}</Text>
              <View style={styles.protocolRow}>
                {PROTOCOLS.map(item => {
                  const active = editor.protocol === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      disabled={editor.saving}
                      onPress={() => updateEditor({ protocol: item.id })}
                      style={[
                        styles.protocolChoice,
                        active ? styles.protocolChoiceActive : null,
                      ]}
                    >
                      <Text
                        style={[
                          styles.protocolText,
                          active ? styles.protocolTextActive : null,
                        ]}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.fieldLabel}>{t('screens.channelsscreen.33')}</Text>
              <TextInput
                style={styles.input}
                value={editor.baseUrl}
                onChangeText={value => updateEditor({ baseUrl: value })}
                placeholder="https://api.example.com/v1"
                placeholderTextColor={colors.faint}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!editor.saving}
              />

              <View style={styles.modelHeader}>
                <Text style={[styles.fieldLabel, styles.modelLabel]}>
                  {t('screens.channelsscreen.34')} </Text>
                <GhostButton
                  label={editor.discovering ? t('screens.channelsscreen.35') : t('screens.channelsscreen.36')}
                  onPress={() => void discoverModels()}
                  disabled={editor.discovering || editor.saving}
                />
              </View>
              <TextInput
                style={styles.modelsInput}
                value={editor.modelsText}
                onChangeText={value => updateEditor({ modelsText: value })}
                placeholder={'model-a\nmodel-b'}
                placeholderTextColor={colors.faint}
                multiline
                autoCapitalize="none"
                autoCorrect={false}
                editable={!editor.saving}
              />

              <Text style={styles.footnote}>
                {t('screens.channelsscreen.37')} </Text>
            </ScrollView>
          ) : null}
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
  errorBox: {
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    flexDirection: 'row',
    gap: 10,
    marginHorizontal: 12,
    marginTop: 8,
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
    backgroundColor: colors.accentSoft,
    flexDirection: 'row',
    gap: 10,
    marginHorizontal: 12,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  noticeText: {
    color: colors.text,
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  noticeDismiss: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  content: {
    padding: 12,
  },
  topActions: {
    alignItems: 'flex-start',
    marginBottom: 10,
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
    fontSize: 14,
    fontWeight: '700',
  },
  cardHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  sectionTitle: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 6,
    marginTop: 4,
  },
  meta: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 4,
  },
  modelsLine: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
  },
  badges: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  actions: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  editorContent: {
    padding: 12,
  },
  editorErrorBox: {
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.sm,
    marginBottom: 8,
    padding: 10,
  },
  editorInfoBox: {
    backgroundColor: colors.accentSoft,
    borderRadius: radius.sm,
    marginBottom: 8,
    padding: 10,
  },
  infoText: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 17,
  },
  fieldLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 4,
    marginTop: 10,
  },
  input: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    fontSize: 13,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  protocolRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  protocolChoice: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  protocolChoiceActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  protocolText: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '600',
  },
  protocolTextActive: {
    color: colors.text,
  },
  modelHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
  },
  modelLabel: {
    flex: 1,
  },
  modelsInput: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    fontFamily: 'monospace',
    fontSize: 12,
    lineHeight: 18,
    minHeight: 120,
    paddingHorizontal: 10,
    paddingVertical: 8,
    textAlignVertical: 'top',
  },
  footnote: {
    color: colors.faint,
    fontSize: 10,
    lineHeight: 15,
    marginTop: 10,
    textAlign: 'center',
  },
});
};
