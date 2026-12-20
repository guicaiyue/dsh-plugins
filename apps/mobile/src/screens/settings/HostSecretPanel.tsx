import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import type { MobileClient } from '../../api/client';
import {
  useI18n,
  type TranslationKey,
  type TranslationParams,
} from '../../i18n';
import { useTheme, useThemedStyles, type AppTheme } from '../../theme';
import type {
  HostSecretBody,
  HostSettingNamespace,
} from '../../types/api';
import {
  hostSecretErrorInfo,
  hostSecretRefs,
  isEnvSecretSource,
  isSecretEditable,
  secretConfiguredLabelKey,
  secretSourceInfo,
  validateSecretDraft,
  type HostSecretRef,
} from './hostSecretModel';
import { ThemedBadge, ThemedButton } from './SettingsControls';

type SecretClient = Pick<
  MobileClient,
  'describeHostSecret' | 'setHostSecret' | 'clearHostSecret'
>;

interface ErrorState {
  key: TranslationKey;
  params?: TranslationParams;
}

interface SecretSlotState {
  loading: boolean;
  busy: boolean;
  status: HostSecretBody | null;
  draft: string;
  error: ErrorState | null;
  notice: TranslationKey | null;
}

function emptySlot(): SecretSlotState {
  return {
    loading: true,
    busy: false,
    status: null,
    draft: '',
    error: null,
    notice: null,
  };
}

function slotKey(ref: HostSecretRef): string {
  return `${ref.field ?? ''}:${ref.ref}`;
}

export function HostSecretPanel({
  client,
  namespace,
}: {
  client: SecretClient | null;
  namespace: HostSettingNamespace;
}) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const ns = namespace.ns;
  const refs = useMemo(() => hostSecretRefs(namespace), [namespace]);
  const [slots, setSlots] = useState<Record<string, SecretSlotState>>({});
  const seqRef = useRef<Record<string, number>>({});
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current = {};
    };
  }, []);

  const patchSlot = useCallback(
    (key: string, patch: Partial<SecretSlotState>) => {
      if (!mountedRef.current) {
        return;
      }
      setSlots(prev => ({
        ...prev,
        [key]: { ...(prev[key] ?? emptySlot()), ...patch },
      }));
    },
    [],
  );

  const describe = useCallback(
    async (entry: HostSecretRef) => {
      const key = slotKey(entry);
      if (!client) {
        patchSlot(key, { loading: false, status: null });
        return;
      }
      const seq = (seqRef.current[key] ?? 0) + 1;
      seqRef.current[key] = seq;
      patchSlot(key, { loading: true, error: null, notice: null });
      try {
        const body = await client.describeHostSecret(ns, entry.ref);
        if (!mountedRef.current || seqRef.current[key] !== seq) {
          return;
        }
        patchSlot(key, { loading: false, status: body, error: null });
      } catch (err) {
        if (!mountedRef.current || seqRef.current[key] !== seq) {
          return;
        }
        patchSlot(key, {
          loading: false,
          error: hostSecretErrorInfo(err),
        });
      }
    },
    [client, ns, patchSlot],
  );

  useEffect(() => {
    setSlots(prev => {
      const next: Record<string, SecretSlotState> = {};
      for (const entry of refs) {
        const key = slotKey(entry);
        next[key] = prev[key] ?? emptySlot();
      }
      return next;
    });
    for (const entry of refs) {
      void describe(entry);
    }
    return () => {
      for (const entry of refs) {
        const key = slotKey(entry);
        seqRef.current[key] = (seqRef.current[key] ?? 0) + 1;
      }
    };
  }, [refs, describe]);

  if (refs.length === 0) {
    return null;
  }

  const setSecret = async (entry: HostSecretRef) => {
    const key = slotKey(entry);
    const current = slots[key] ?? emptySlot();
    if (!client || current.busy) {
      return;
    }
    const validation = validateSecretDraft(current.draft);
    if (validation) {
      patchSlot(key, { error: { key: validation }, notice: null });
      return;
    }
    const seq = (seqRef.current[key] ?? 0) + 1;
    seqRef.current[key] = seq;
    patchSlot(key, { busy: true, error: null, notice: null });
    try {
      // 值只随请求发送，不写日志、不进入任何提示或持久化。
      const body = await client.setHostSecret(ns, entry.ref, current.draft);
      if (!mountedRef.current || seqRef.current[key] !== seq) {
        return;
      }
      patchSlot(key, {
        busy: false,
        status: body,
        draft: '',
        error: null,
        notice: 'hostSettings.secret.setDone',
      });
    } catch (err) {
      if (!mountedRef.current || seqRef.current[key] !== seq) {
        return;
      }
      patchSlot(key, {
        busy: false,
        draft: '',
        error: hostSecretErrorInfo(err),
      });
    }
  };

  const runClear = async (entry: HostSecretRef) => {
    const key = slotKey(entry);
    const current = slots[key] ?? emptySlot();
    if (!client || current.busy) {
      return;
    }
    const seq = (seqRef.current[key] ?? 0) + 1;
    seqRef.current[key] = seq;
    patchSlot(key, { busy: true, error: null, notice: null });
    try {
      const body = await client.clearHostSecret(ns, entry.ref);
      if (!mountedRef.current || seqRef.current[key] !== seq) {
        return;
      }
      patchSlot(key, {
        busy: false,
        status: body,
        draft: '',
        error: null,
        notice: 'hostSettings.secret.clearDone',
      });
    } catch (err) {
      if (!mountedRef.current || seqRef.current[key] !== seq) {
        return;
      }
      patchSlot(key, {
        busy: false,
        error: hostSecretErrorInfo(err),
      });
    }
  };

  const confirmClear = (entry: HostSecretRef) => {
    Alert.alert(
      t('hostSettings.secret.clearConfirmTitle'),
      t('hostSettings.secret.clearConfirmMessage', { ref: entry.ref }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('hostSettings.secret.clearAction'),
          style: 'destructive',
          onPress: () => {
            void runClear(entry);
          },
        },
      ],
    );
  };

  return (
    <View style={styles.panel} testID={`host-secret-panel-${ns}`}>
      <Text style={styles.panelTitle}>{t('hostSettings.secret.title')}</Text>
      <Text style={styles.panelHint}>{t('hostSettings.secret.hint')}</Text>
      {refs.map(entry => {
        const key = slotKey(entry);
        const slot = slots[key] ?? emptySlot();
        const status = slot.status;
        const editable = isSecretEditable(status);
        const envSource = isEnvSecretSource(status?.source);
        const sourceInfo = secretSourceInfo(status?.source);
        return (
          <View
            key={key}
            style={styles.slot}
            testID={`host-secret-slot-${ns}-${entry.ref}`}
          >
            <View style={styles.slotHeader}>
              <View style={styles.slotTitleWrap}>
                <Text style={styles.slotRef} selectable numberOfLines={1}>
                  {entry.ref}
                </Text>
                {entry.field ? (
                  <Text style={styles.slotField} numberOfLines={1}>
                    {entry.field}
                  </Text>
                ) : null}
              </View>
              {slot.loading ? (
                <ActivityIndicator color={colors.accent} size="small" />
              ) : (
                <ThemedBadge
                  label={t(
                    secretConfiguredLabelKey(Boolean(status?.configured)),
                  )}
                  tone={status?.configured ? 'accent' : 'neutral'}
                />
              )}
            </View>

            {sourceInfo ? (
              <Text style={styles.meta}>
                {t(sourceInfo.key, sourceInfo.params)}
              </Text>
            ) : null}
            {status ? (
              <Text style={styles.meta}>
                {status.writable
                  ? t('hostSettings.secret.writable.yes')
                  : t('hostSettings.secret.writable.no')}
              </Text>
            ) : null}
            {envSource ? (
              <Text style={styles.warn}>{t('hostSettings.secret.envHint')}</Text>
            ) : null}
            {status && status.writable === false ? (
              <Text style={styles.warn}>
                {t('hostSettings.secret.notWritableHint')}
              </Text>
            ) : null}

            {editable ? (
              <>
                <TextInput
                  style={styles.input}
                  value={slot.draft}
                  onChangeText={value =>
                    patchSlot(key, { draft: value, error: null, notice: null })
                  }
                  placeholder={t('hostSettings.secret.placeholder')}
                  placeholderTextColor={colors.faint}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  textContentType="password"
                  editable={!slot.busy && !slot.loading}
                  accessibilityLabel={t('hostSettings.secret.inputLabel', {
                    ref: entry.ref,
                  })}
                  testID={`host-secret-input-${ns}-${entry.ref}`}
                />
                <View style={styles.actions}>
                  <ThemedButton
                    label={t('hostSettings.secret.setAction')}
                    onPress={() => {
                      void setSecret(entry);
                    }}
                    busy={slot.busy}
                    disabled={
                      slot.loading ||
                      slot.busy ||
                      !client ||
                      slot.draft.trim() === ''
                    }
                    style={styles.actionButton}
                  />
                  {status?.configured ? (
                    <ThemedButton
                      label={t('hostSettings.secret.clearAction')}
                      tone="danger"
                      onPress={() => confirmClear(entry)}
                      disabled={slot.loading || slot.busy || !client}
                      style={styles.actionButton}
                    />
                  ) : null}
                  <ThemedButton
                    label={t('hostSettings.secret.refreshAction')}
                    tone="ghost"
                    onPress={() => {
                      void describe(entry);
                    }}
                    disabled={slot.loading || slot.busy || !client}
                    style={styles.actionButton}
                  />
                </View>
              </>
            ) : (
              <View style={styles.actions}>
                <ThemedButton
                  label={t('hostSettings.secret.refreshAction')}
                  tone="ghost"
                  onPress={() => {
                    void describe(entry);
                  }}
                  disabled={slot.loading || slot.busy || !client}
                  style={styles.actionButton}
                />
              </View>
            )}

            {slot.error ? (
              <View style={styles.errorRow}>
                <Text style={styles.error}>
                  {t(slot.error.key, slot.error.params)}
                </Text>
                <Pressable
                  onPress={() => {
                    void describe(entry);
                  }}
                  disabled={slot.busy}
                  accessibilityRole="button"
                  accessibilityLabel={t('hostSettings.secret.refreshAction')}
                >
                  <Text style={styles.retry}>{t('common.retry')}</Text>
                </Pressable>
              </View>
            ) : null}
            {slot.notice ? (
              <Text style={styles.notice}>{t(slot.notice)}</Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
    panel: {
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      marginTop: 10,
      paddingTop: 10,
    },
    panelTitle: {
      color: colors.text,
      fontSize: 12,
      fontWeight: '700',
      marginBottom: 4,
    },
    panelHint: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
      marginBottom: 6,
    },
    slot: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.border,
      borderRadius: radius.sm,
      borderWidth: 1,
      marginTop: 8,
      padding: 10,
    },
    slotHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
    },
    slotTitleWrap: {
      flex: 1,
      gap: 2,
    },
    slotRef: {
      color: colors.text,
      fontFamily: 'monospace',
      fontSize: 12,
      fontWeight: '700',
    },
    slotField: {
      color: colors.muted,
      fontFamily: 'monospace',
      fontSize: 10,
    },
    meta: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
      marginTop: 4,
    },
    warn: {
      color: colors.warning,
      fontSize: 11,
      lineHeight: 16,
      marginTop: 4,
    },
    input: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.sm,
      borderWidth: 1,
      color: colors.text,
      fontSize: 13,
      marginTop: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    actions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 8,
    },
    actionButton: {
      minHeight: 38,
      paddingHorizontal: 12,
    },
    errorRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
      marginTop: 6,
    },
    error: {
      color: colors.danger,
      flex: 1,
      fontSize: 11,
      lineHeight: 15,
    },
    retry: {
      color: colors.accent,
      fontSize: 12,
      fontWeight: '600',
    },
    notice: {
      color: colors.success,
      fontSize: 11,
      lineHeight: 15,
      marginTop: 6,
    },
  });
};
