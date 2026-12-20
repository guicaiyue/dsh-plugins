import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiError } from '../api/client';
import { Badge, GhostButton, PrimaryButton } from '../components/ui';
import { errorText } from '../core/errors';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type {
  ChannelModel,
  ModelChannel,
  ModelMetaApplyInput,
  ModelMetaItem,
} from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';

const REASONING_LEVELS = [
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];
const MAX_TOKEN_VALUE = 10000000;

interface EditorState {
  provider: string;
  channelName: string;
  model: string;
  modelName: string;
  contextWindow: string;
  maxTokens: string;
  vision: boolean;
  reasoning: string[];
  saving: boolean;
  error: string | null;
}

function applyErrorText(
  error: unknown,
  t: TranslateFn = defaultTranslate,
): string {
  if (error instanceof ApiError) {
    if (error.status === 409 || error.code === 'model-meta-external') {
      return t('modelMeta.apply.external');
    }
    if (error.status === 404 || error.code === 'not-found') {
      return t('modelMeta.apply.notFound');
    }
    if (error.status === 400) {
      return error.message || t('modelMeta.apply.invalid');
    }
    return (
      error.message || t('modelMeta.apply.httpFailed', { status: error.status })
    );
  }
  return errorText(error);
}

function formatTokens(
  value: number | undefined,
  t: TranslateFn = defaultTranslate,
): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return t('modelMeta.tokens.unset');
  }
  if (value >= 1000000) {
    const millions = value / 1000000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  if (value >= 1000 && value % 1000 === 0) {
    return `${value / 1000}K`;
  }
  return String(value);
}

function modelReasoning(model: ChannelModel): string[] | undefined {
  const raw = model.reasoning;
  if (Array.isArray(raw)) {
    return raw.filter((level): level is string => typeof level === 'string');
  }
  if (raw === false) {
    return [];
  }
  return undefined;
}

function parseTokenInput(text: string): number | undefined {
  const trimmed = text.trim();
  if (trimmed === '') {
    return undefined;
  }
  if (!/^\d+$/.test(trimmed)) {
    return Number.NaN;
  }
  return Number(trimmed);
}

function validTokenValue(value: number): boolean {
  return Number.isInteger(value) && value > 0 && value <= MAX_TOKEN_VALUE;
}

function reasoningSummary(
  levels: string[],
  t: TranslateFn = defaultTranslate,
): string {
  const ordered = REASONING_LEVELS.filter(level => levels.includes(level));
  if (ordered.length === 0) {
    return t('modelMeta.reasoning.off');
  }
  if (ordered.length === 1 && ordered[0] === 'off') {
    return t('modelMeta.reasoning.offLevel');
  }
  return ordered.join(t('modelMeta.reasoning.separator'));
}

export function ModelMetaScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const [channels, setChannels] = useState<ModelChannel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);

  const [metaQuery, setMetaQuery] = useState('');
  const [metaResults, setMetaResults] = useState<ModelMetaItem[]>([]);
  const [metaLoading, setMetaLoading] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [metaSearched, setMetaSearched] = useState(false);

  const load = useCallback(async () => {
    if (!client) {
      setLoading(false);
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
    load();
  }, [load]);

  const openEditor = (channel: ModelChannel, model: ChannelModel) => {
    setNotice(null);
    setEditor({
      provider: channel.id,
      channelName: channel.name,
      model: model.id,
      modelName: model.name || model.id,
      contextWindow:
        typeof model.contextWindow === 'number' && model.contextWindow > 0
          ? String(model.contextWindow)
          : '',
      maxTokens:
        typeof model.maxTokens === 'number' && model.maxTokens > 0
          ? String(model.maxTokens)
          : '',
      vision: model.vision === true,
      reasoning: modelReasoning(model) ?? [],
      saving: false,
      error: null,
    });
  };

  const updateEditor = (patch: Partial<EditorState>) => {
    setEditor(prev => (prev ? { ...prev, ...patch } : prev));
  };

  const toggleReasoning = (level: string) => {
    setEditor(prev => {
      if (!prev) {
        return prev;
      }
      if (level === 'off') {
        return {
          ...prev,
          reasoning: prev.reasoning.includes('off') ? [] : ['off'],
        };
      }
      const withoutOff = prev.reasoning.filter(item => item !== 'off');
      const next = withoutOff.includes(level)
        ? withoutOff.filter(item => item !== level)
        : [...withoutOff, level];
      return { ...prev, reasoning: next };
    });
  };

  const saveEditor = async () => {
    if (!client || !editor || editor.saving) {
      return;
    }
    const contextWindow = parseTokenInput(editor.contextWindow);
    if (
      contextWindow !== undefined &&
      !validTokenValue(contextWindow)
    ) {
      updateEditor({
        error: t('screens.modelmetascreen.1', { v0: MAX_TOKEN_VALUE }),
      });
      return;
    }
    const maxTokens = parseTokenInput(editor.maxTokens);
    if (maxTokens !== undefined && !validTokenValue(maxTokens)) {
      updateEditor({
        error: t('screens.modelmetascreen.2', { v0: MAX_TOKEN_VALUE }),
      });
      return;
    }
    if (
      contextWindow !== undefined &&
      maxTokens !== undefined &&
      maxTokens >= contextWindow
    ) {
      updateEditor({ error: t('screens.modelmetascreen.3') });
      return;
    }
    const input: ModelMetaApplyInput = {
      provider: editor.provider,
      model: editor.model,
      vision: editor.vision,
      reasoning: editor.reasoning,
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      ...(maxTokens !== undefined ? { maxTokens } : {}),
    };
    updateEditor({ saving: true, error: null });
    try {
      const result = await client.modelMetaApply(input);
      setEditor(null);
      setNotice(t('screens.modelmetascreen.4', { v0: result.provider, v1: result.model }));
      await load();
    } catch (err) {
      updateEditor({ saving: false, error: applyErrorText(err, t) });
    }
  };

  const searchMeta = async () => {
    if (!client || metaLoading) {
      return;
    }
    const keyword = metaQuery.trim();
    if (!keyword) {
      setMetaError(t('screens.modelmetascreen.5'));
      setMetaResults([]);
      setMetaSearched(false);
      return;
    }
    setMetaLoading(true);
    setMetaError(null);
    try {
      const body = await client.modelMeta(keyword, 10);
      setMetaResults(
        Array.isArray(body.items) ? (body.items as ModelMetaItem[]) : [],
      );
      setMetaSearched(true);
    } catch (err) {
      setMetaResults([]);
      setMetaSearched(false);
      setMetaError(errorText(err));
    } finally {
      setMetaLoading(false);
    }
  };

  const fillFromMeta = (item: ModelMetaItem) => {
    if (!editor) {
      setNotice(t('screens.modelmetascreen.6'));
      return;
    }
    setEditor({
      ...editor,
      contextWindow:
        typeof item.contextWindow === 'number'
          ? String(item.contextWindow)
          : editor.contextWindow,
      maxTokens:
        typeof item.maxTokens === 'number'
          ? String(item.maxTokens)
          : editor.maxTokens,
      vision: typeof item.vision === 'boolean' ? item.vision : editor.vision,
      error: null,
    });
    setNotice(t('screens.modelmetascreen.7', { v0: item.name || item.id }));
  };

  const customChannels = channels.filter(
    channel => channel.source === 'custom',
  );

  return (
    <SafeAreaView style={styles.flex} edges={['top']}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.modelmetascreen.8')}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {t('screens.modelmetascreen.9')} </Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={() => load()}
          disabled={loading || !client}
        />
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <GhostButton label={t('components.localimage.5')} onPress={() => load()} />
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
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {!client ? (
          <View style={styles.card}>
            <Text style={styles.cardHint}>
              {t('screens.modelmetascreen.10')} </Text>
          </View>
        ) : null}

        {client && loading && channels.length === 0 && !error ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.channelsscreen.13')}</Text>
          </View>
        ) : null}

        {client && (!loading || channels.length > 0) ? (
          <>
            <Text style={styles.sectionTitle}>
              {t('screens.channelsscreen.15')}{customChannels.length}）
            </Text>
            {customChannels.length === 0 && !loading ? (
              <View style={styles.card}>
                <Text style={styles.cardHint}>
                  {t('screens.modelmetascreen.11')} </Text>
              </View>
            ) : null}

            {customChannels.map(channel => (
              <View key={channel.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {channel.name}
                  </Text>
                  <View style={styles.badges}>
                    <Badge label={t('screens.channelsscreen.16')} tone="success" />
                    {channel.protocol ? (
                      <Badge label={channel.protocol} tone="neutral" />
                    ) : null}
                  </View>
                </View>
                <Text style={styles.meta} numberOfLines={1}>
                  {channel.id}
                </Text>
                {(channel.models || []).length === 0 ? (
                  <Text style={styles.cardHint}>{t('screens.modelmetascreen.12')}</Text>
                ) : null}
                {(channel.models || []).map(model => {
                  const reasoning = modelReasoning(model);
                  const active =
                    editor?.provider === channel.id &&
                    editor.model === model.id;
                  return (
                    <Pressable
                      key={model.id}
                      onPress={() => openEditor(channel, model)}
                      style={[
                        styles.modelRow,
                        active ? styles.modelRowActive : null,
                      ]}
                    >
                      <View style={styles.modelHeader}>
                        <View style={styles.modelTitleWrap}>
                          <Text style={styles.modelName} numberOfLines={1}>
                            {model.name || model.id}
                          </Text>
                          <Text style={styles.modelId} numberOfLines={1}>
                            {model.id}
                          </Text>
                        </View>
                        <Text style={styles.editLink}>
                          {active ? t('screens.modelmetascreen.13') : t('screens.channelsscreen.20')}
                        </Text>
                      </View>
                      <View style={styles.chipRow}>
                        <Badge
                          label={t('screens.modelmetascreen.14', { v0: formatTokens(model.contextWindow, t) })}
                          tone={model.contextWindow ? 'accent' : 'neutral'}
                        />
                        <Badge
                          label={t('screens.modelmetascreen.15', { v0: formatTokens(model.maxTokens, t) })}
                          tone={model.maxTokens ? 'accent' : 'neutral'}
                        />
                        {typeof model.vision === 'boolean' ? (
                          <Badge
                            label={model.vision ? t('screens.modelmetascreen.16') : t('screens.modelmetascreen.17')}
                            tone={model.vision ? 'success' : 'neutral'}
                          />
                        ) : (
                          <Badge label={t('screens.modelmetascreen.18')} tone="neutral" />
                        )}
                        {reasoning === undefined ? (
                          <Badge label={t('screens.modelmetascreen.19')} tone="neutral" />
                        ) : (
                          <Badge
                            label={
                              reasoning.length > 0
                                ? t('screens.modelmetascreen.20', { v0: reasoning.join(' / ') })
                                : t('screens.modelmetascreen.21')
                            }
                            tone={reasoning.length > 0 ? 'warning' : 'neutral'}
                          />
                        )}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ))}

            {editor ? (
              <View style={styles.editorCard}>
                <View style={styles.cardHeader}>
                  <Text style={styles.editorTitle} numberOfLines={1}>
                    {t('screens.modelmetascreen.22')} </Text>
                  <Badge label={t('screens.modelmetascreen.23')} tone="accent" />
                </View>
                <Text style={styles.editorSub} numberOfLines={1}>
                  {editor.channelName}（{editor.provider}）
                </Text>
                <Text style={styles.editorModel} numberOfLines={1}>
                  {editor.modelName} · {editor.model}
                </Text>

                {editor.error ? (
                  <View style={styles.editorErrorBox}>
                    <Text style={styles.errorText}>{editor.error}</Text>
                  </View>
                ) : null}

                <Text style={styles.fieldLabel}>{t('screens.modelmetascreen.24')}</Text>
                <TextInput
                  style={styles.input}
                  value={editor.contextWindow}
                  onChangeText={value => updateEditor({ contextWindow: value })}
                  keyboardType="numeric"
                  placeholder={t('screens.modelmetascreen.25')}
                  placeholderTextColor={colors.faint}
                  editable={!editor.saving}
                />

                <Text style={styles.fieldLabel}>{t('screens.modelmetascreen.26')}</Text>
                <TextInput
                  style={styles.input}
                  value={editor.maxTokens}
                  onChangeText={value => updateEditor({ maxTokens: value })}
                  keyboardType="numeric"
                  placeholder={t('screens.modelmetascreen.27')}
                  placeholderTextColor={colors.faint}
                  editable={!editor.saving}
                />

                <View style={styles.switchRow}>
                  <View style={styles.switchTextWrap}>
                    <Text style={styles.fieldLabelInline}>{t('screens.modelmetascreen.28')}</Text>
                    <Text style={styles.switchHint}>
                      {t('screens.modelmetascreen.29')} </Text>
                  </View>
                  <Switch
                    value={editor.vision}
                    onValueChange={value => updateEditor({ vision: value })}
                    disabled={editor.saving}
                    trackColor={{
                      false: colors.border,
                      true: colors.accentSoft,
                    }}
                    thumbColor={editor.vision ? colors.accent : colors.muted}
                  />
                </View>

                <Text style={styles.fieldLabel}>
                  {t('screens.modelmetascreen.30')} </Text>
                <View style={styles.chipRow}>
                  {REASONING_LEVELS.map(level => {
                    const active = editor.reasoning.includes(level);
                    return (
                      <Pressable
                        key={level}
                        disabled={editor.saving}
                        onPress={() => toggleReasoning(level)}
                        style={[
                          styles.levelChip,
                          active ? styles.levelChipActive : null,
                        ]}
                      >
                        <Text
                          style={[
                            styles.levelText,
                            active ? styles.levelTextActive : null,
                          ]}
                        >
                          {level}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Text style={styles.editorSummary}>
                  {t('screens.modelmetascreen.31')}{reasoningSummary(editor.reasoning, t)}
                </Text>

                <View style={styles.editorActions}>
                  <GhostButton
                    label={t('screens.agentpresetsscreen.8')}
                    onPress={() => setEditor(null)}
                    disabled={editor.saving}
                  />
                  <PrimaryButton
                    label={editor.saving ? t('screens.artifactsscreen.37') : t('screens.modelmetascreen.32')}
                    onPress={() => saveEditor()}
                    busy={editor.saving}
                    style={styles.saveButton}
                  />
                </View>
                <Text style={styles.footnote}>
                  {t('screens.modelmetascreen.33')} </Text>
              </View>
            ) : null}

            <View style={styles.searchCard}>
              <Text style={styles.sectionTitle}>{t('screens.modelmetascreen.34')}</Text>
              <Text style={styles.cardHint}>
                {t('screens.modelmetascreen.35')} </Text>
              <View style={styles.searchRow}>
                <TextInput
                  style={styles.searchInput}
                  value={metaQuery}
                  onChangeText={setMetaQuery}
                  placeholder={t('screens.modelmetascreen.36')}
                  placeholderTextColor={colors.faint}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                  onSubmitEditing={() => searchMeta()}
                  editable={!metaLoading}
                />
                <GhostButton
                  label={metaLoading ? t('screens.modelmetascreen.37') : t('screens.modelmetascreen.38')}
                  onPress={() => searchMeta()}
                  disabled={metaLoading}
                />
              </View>
              {metaError ? (
                <View style={styles.editorErrorBox}>
                  <Text style={styles.errorText}>{metaError}</Text>
                </View>
              ) : null}
              {metaSearched &&
              !metaLoading &&
              metaResults.length === 0 &&
              !metaError ? (
                <Text style={styles.cardHint}>{t('screens.modelmetascreen.39')}</Text>
              ) : null}
              {metaResults.map(item => (
                <View key={item.id} style={styles.metaCard}>
                  <View style={styles.modelHeader}>
                    <View style={styles.modelTitleWrap}>
                      <Text style={styles.modelName} numberOfLines={1}>
                        {item.name || item.id}
                      </Text>
                      <Text style={styles.modelId} numberOfLines={1}>
                        {item.id}
                      </Text>
                    </View>
                    <GhostButton
                      label={t('screens.modelmetascreen.40')}
                      onPress={() => fillFromMeta(item)}
                    />
                  </View>
                  <View style={styles.chipRow}>
                    <Badge
                      label={t('screens.modelmetascreen.14', { v0: formatTokens(item.contextWindow, t) })}
                      tone={item.contextWindow ? 'accent' : 'neutral'}
                    />
                    <Badge
                      label={t('screens.modelmetascreen.15', { v0: formatTokens(item.maxTokens, t) })}
                      tone={item.maxTokens ? 'accent' : 'neutral'}
                    />
                    {typeof item.vision === 'boolean' ? (
                      <Badge
                        label={item.vision ? t('screens.modelmetascreen.16') : t('screens.modelmetascreen.17')}
                        tone={item.vision ? 'success' : 'neutral'}
                      />
                    ) : null}
                    {Array.isArray(item.reasoning) ? (
                      <Badge
                        label={
                          item.reasoning.length > 0
                            ? t('screens.modelmetascreen.20', { v0: item.reasoning.join(' / ') })
                            : t('screens.modelmetascreen.21')
                        }
                        tone={
                          item.reasoning.length > 0 ? 'warning' : 'neutral'
                        }
                      />
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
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
    paddingBottom: 32,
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
  sectionTitle: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 6,
    marginTop: 4,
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
  meta: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 4,
  },
  badges: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  modelRow: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    marginTop: 8,
    padding: 10,
  },
  modelRowActive: {
    borderColor: colors.accent,
  },
  modelHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
  },
  modelTitleWrap: {
    flex: 1,
  },
  modelName: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  modelId: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 2,
  },
  editLink: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  chipRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  editorCard: {
    backgroundColor: colors.surface,
    borderColor: colors.accent,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: 10,
    padding: 12,
  },
  editorTitle: {
    color: colors.text,
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
  },
  editorSub: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 4,
  },
  editorModel: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 18,
    marginTop: 2,
  },
  editorErrorBox: {
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.sm,
    marginBottom: 8,
    marginTop: 8,
    padding: 10,
  },
  fieldLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 4,
    marginTop: 10,
  },
  fieldLabelInline: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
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
  switchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    marginTop: 12,
  },
  switchTextWrap: {
    flex: 1,
  },
  switchHint: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 2,
  },
  levelChip: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  levelChipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  levelText: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '600',
  },
  levelTextActive: {
    color: colors.text,
  },
  editorSummary: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 8,
  },
  editorActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  saveButton: {
    flex: 1,
  },
  footnote: {
    color: colors.faint,
    fontSize: 10,
    lineHeight: 15,
    marginTop: 10,
    textAlign: 'center',
  },
  searchCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: 10,
    padding: 12,
  },
  searchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  searchInput: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    flex: 1,
    fontSize: 13,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  metaCard: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    marginTop: 8,
    padding: 10,
  },
});
};
