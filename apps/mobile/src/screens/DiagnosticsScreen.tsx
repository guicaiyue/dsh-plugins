import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Badge, GhostButton, PrimaryButton } from '../components/ui';
import { errorText } from '../core/errors';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type {
  RelayAddressesView,
  RelayConfigBody,
  RelayConfigView,
  RelayDiagnosticsBody,
  RelayPortCheckBody,
  RelayProbeResult,
} from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';

function timeText(ms: number | undefined | null): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) {
    return '—';
  }
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function yesNo(
  value: boolean | undefined,
  t: TranslateFn = defaultTranslate,
): string {
  if (value === undefined) {
    return '—';
  }
  return value ? t('common.yes') : t('common.no');
}

function orDash(
  value: unknown,
  t: TranslateFn = defaultTranslate,
): string {
  if (value === null || value === undefined || value === '') {
    return '—';
  }
  if (typeof value === 'boolean') {
    return value ? t('common.yes') : t('common.no');
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function prettyJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function portCheckText(
  result: RelayPortCheckBody,
  t: TranslateFn = defaultTranslate,
): string {
  if (result.reason === 'out-of-range') {
    return t('diagnostics.port.outOfRange');
  }
  if (result.reason === 'host-web-port') {
    return t('diagnostics.port.hostWebPort');
  }
  if (result.available) {
    if (result.ours) {
      return t('diagnostics.port.availableOurs', {
        port: result.port ?? '—',
        current: result.currentPort ?? result.port ?? '—',
      });
    }
    return t('diagnostics.port.available', { port: result.port ?? '—' });
  }
  if (result.reason === 'in-use') {
    return t('diagnostics.port.inUse', { port: result.port ?? '—' });
  }
  return result.reason
    ? t('diagnostics.port.unavailableWithReason', {
        port: result.port ?? '—',
        reason: result.reason,
      })
    : t('diagnostics.port.unavailable', { port: result.port ?? '—' });
}

function addressLine(
  label: string,
  values: string[],
  t: TranslateFn = defaultTranslate,
): string {
  return t('diagnostics.address.line', {
    label,
    values: values.length
      ? values.join(t('common.listSeparator'))
      : t('common.none'),
  });
}

function Row({ label, value }: { label: string; value: string }) {
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue} selectable>
        {value}
      </Text>
    </View>
  );
}

export function DiagnosticsScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();

  const [configBody, setConfigBody] = useState<RelayConfigBody | null>(null);
  const [diagnostics, setDiagnostics] = useState<RelayDiagnosticsBody | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [portText, setPortText] = useState('');
  const [checkingPort, setCheckingPort] = useState(false);
  const [portResult, setPortResult] = useState<RelayPortCheckBody | null>(null);

  const [probing, setProbing] = useState(false);
  const [probeResults, setProbeResults] = useState<RelayProbeResult[] | null>(
    null,
  );
  const [reconnecting, setReconnecting] = useState(false);
  const [restarting, setRestarting] = useState(false);

  const load = useCallback(async () => {
    if (!client) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [config, diag] = await Promise.all([
        client.relayConfig(),
        client.relayDiagnostics(),
      ]);
      setConfigBody(config);
      setDiagnostics(diag);
      setPortText(current => {
        if (current.trim()) {
          return current;
        }
        const port = config.config.lanPort ?? diag.addresses.port;
        return port ? String(port) : '';
      });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  const config: RelayConfigView | null = configBody?.config ?? null;
  const addresses: RelayAddressesView | null =
    configBody?.addresses ?? diagnostics?.addresses ?? null;
  const relayUrls = config?.relayUrls?.length
    ? config.relayUrls
    : config?.relayUrl
      ? [config.relayUrl]
      : [];

  const runCheckPort = async () => {
    if (!client) {
      return;
    }
    const port = Number(portText.trim());
    if (!Number.isInteger(port)) {
      setActionError(t('screens.diagnosticsscreen.1'));
      setPortResult(null);
      return;
    }
    setCheckingPort(true);
    setActionError(null);
    setPortResult(null);
    try {
      const result = await client.relayCheckPort(port);
      setPortResult(result);
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setCheckingPort(false);
    }
  };

  const runProbe = async () => {
    if (!client || relayUrls.length === 0) {
      setActionError(t('screens.diagnosticsscreen.2'));
      return;
    }
    setProbing(true);
    setActionError(null);
    setProbeResults(null);
    try {
      const body = await client.relayProbe(relayUrls);
      setProbeResults(
        Array.isArray(body.results) ? body.results : [],
      );
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setProbing(false);
    }
  };

  const confirmReconnect = () => {
    Alert.alert(
      t('screens.diagnosticsscreen.3'),
      t('screens.diagnosticsscreen.4'),
      [
        { text: t('screens.agentpresetsscreen.8'), style: 'cancel' },
        {
          text: t('screens.diagnosticsscreen.5'),
          onPress: () => {
            if (!client) {
              return;
            }
            setReconnecting(true);
            setActionError(null);
            setNotice(null);
            void client
              .relayReconnect()
              .then(() => {
                setNotice(t('screens.diagnosticsscreen.6'));
              })
              .catch(err => {
                setActionError(errorText(err));
              })
              .finally(() => {
                setReconnecting(false);
              });
          },
        },
      ],
    );
  };

  const confirmRestartSidecar = () => {
    Alert.alert(
      t('screens.diagnosticsscreen.7'),
      t('screens.diagnosticsscreen.8'),
      [
        { text: t('screens.agentpresetsscreen.8'), style: 'cancel' },
        {
          text: t('screens.diagnosticsscreen.9'),
          onPress: () => {
            if (!client) {
              return;
            }
            setRestarting(true);
            setActionError(null);
            setNotice(null);
            void client
              .relayRestartSidecar()
              .then(() => {
                setNotice(t('screens.diagnosticsscreen.10'));
              })
              .catch(err => {
                setActionError(errorText(err));
              })
              .finally(() => {
                setRestarting(false);
              });
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView edges={['top']} style={styles.flex}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.diagnosticsscreen.11')}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {t('screens.diagnosticsscreen.12')} </Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={() => {
            void load();
          }}
          disabled={loading}
        />
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 28 },
        ]}
      >
        {loading && !diagnostics ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.diagnosticsscreen.13')}</Text>
          </View>
        ) : null}

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
            <GhostButton
              label={t('components.localimage.5')}
              onPress={() => {
                void load();
              }}
            />
          </View>
        ) : null}

        {notice ? (
          <View style={styles.noticeBox}>
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        ) : null}

        {actionError ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{actionError}</Text>
          </View>
        ) : null}

        {diagnostics ? (
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.artifactsscreen.13')}</Text>
              <View style={styles.statusLine}>
                <Badge
                  label={diagnostics.relay.enabled ? t('screens.diagnosticsscreen.14') : t('screens.diagnosticsscreen.15')}
                  tone={diagnostics.relay.enabled ? 'success' : 'neutral'}
                />
                <Badge
                  label={t('screens.diagnosticsscreen.16', { v0: orDash(diagnostics.sidecar.state, t) })}
                  tone={
                    diagnostics.sidecar.state === 'running'
                      ? 'success'
                      : 'warning'
                  }
                />
                {diagnostics.mirror ? (
                  <Badge
                    label={
                      diagnostics.mirror.ok === true
                        ? t('screens.diagnosticsscreen.17')
                        : diagnostics.mirror.ok === false
                          ? t('screens.diagnosticsscreen.18')
                          : t('screens.diagnosticsscreen.19')
                    }
                    tone={
                      diagnostics.mirror.ok === true
                        ? 'success'
                        : diagnostics.mirror.ok === false
                          ? 'danger'
                          : 'neutral'
                    }
                  />
                ) : null}
              </View>
              <Row
                label={t('screens.diagnosticsscreen.20')}
                value={`${orDash(diagnostics.host.plugin, t)} · ${orDash(
                  diagnostics.host.platform,
                  t,
                )} / ${orDash(diagnostics.host.arch, t)}`}
              />
              <Row
                label={t('screens.diagnosticsscreen.21')}
                value={orDash(diagnostics.host.osVersion, t)}
              />
              <Row
                label={t('screens.diagnosticsscreen.22')}
                value={orDash(diagnostics.host.webPort, t)}
              />
              <Row
                label={t('screens.diagnosticsscreen.23')}
                value={
                  diagnostics.tunnel
                    ? `${orDash(diagnostics.tunnel.state, t)}${
                        diagnostics.tunnel.kind
                          ? ` · ${orDash(diagnostics.tunnel.kind, t)}`
                          : ''
                      }${diagnostics.tunnel.error ? ` · ${orDash(diagnostics.tunnel.error, t)}` : ''}`
                    : t('screens.diagnosticsscreen.24')
                }
              />
              <Row
                label={t('screens.diagnosticsscreen.25')}
                value={t('screens.diagnosticsscreen.26', { v0: orDash(diagnostics.port.requested, t), v1: orDash(diagnostics.port.inUse, t), v2: diagnostics.port.adjusted ? t('diagnostics.port.adjusted') : '' })}
              />
              <Row
                label={t('screens.diagnosticsscreen.27')}
                value={t('screens.diagnosticsscreen.28', { v0: orDash(diagnostics.sidecar.restarts, t), v1: timeText(
                  diagnostics.sidecar.restartedAt,
                ), v2: diagnostics.sidecar.restartError
                    ? t('diagnostics.errorSuffix', { error: diagnostics.sidecar.restartError })
                    : '' })}
              />
              {diagnostics.mirror ? (
                <Row
                  label={t('screens.diagnosticsscreen.29')}
                  value={t('screens.diagnosticsscreen.30', { v0: timeText(diagnostics.mirror.pushedAt), v1: diagnostics.mirror.error
                      ? t('diagnostics.errorSuffix', { error: diagnostics.mirror.error })
                      : '' })}
                />
              ) : null}
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.diagnosticsscreen.31')}</Text>
              {config ? (
                <>
                  <Row label={t('screens.diagnosticsscreen.32')} value={orDash(config.name, t)} />
                  <Row
                    label={t('screens.diagnosticsscreen.33')}
                    value={
                      relayUrls.length ? relayUrls.join('\n') : t('screens.diagnosticsscreen.34')
                    }
                  />
                  <Row label={t('screens.diagnosticsscreen.14')} value={yesNo(config.enabled, t)} />
                  <Row label={t('screens.diagnosticsscreen.35')} value={yesNo(config.lanEnabled, t)} />
                  <Row
                    label={t('screens.diagnosticsscreen.36')}
                    value={yesNo(config.lanDiscoveryEnabled, t)}
                  />
                  <Row
                    label={t('screens.diagnosticsscreen.37')}
                    value={t('screens.artifactsscreen.32', { v0: orDash(config.lanPort, t), v1: config.lanPortFixed ? t('diagnostics.lanPort.fixed') : t('diagnostics.lanPort.auto') })}
                  />
                  <Row
                    label={t('screens.diagnosticsscreen.38')}
                    value={orDash(config.pairingPolicy, t)}
                  />
                  <Row
                    label={t('screens.diagnosticsscreen.39')}
                    value={orDash(config.ipVersionPolicy, t)}
                  />
                  <Row
                    label={t('screens.diagnosticsscreen.40')}
                    value={orDash(config.preferredLanAddress, t)}
                  />
                  <Row
                    label={t('screens.diagnosticsscreen.41')}
                    value={orDash(config.manualLanUrl, t)}
                  />
                  <Row
                    label={t('screens.diagnosticsscreen.42')}
                    value={orDash(config.manualIpv6Url, t)}
                  />
                  <Row
                    label={t('screens.diagnosticsscreen.43')}
                    value={orDash(config.manualTcpUrl, t)}
                  />
                  <Row
                    label={t('screens.diagnosticsscreen.44')}
                    value={config.registerSecretSet ? t('screens.diagnosticsscreen.45') : t('screens.diagnosticsscreen.46')}
                  />
                </>
              ) : (
                <Text style={styles.mutedText}>{t('screens.diagnosticsscreen.47')}</Text>
              )}
            </View>
          </>
        ) : null}

        {addresses ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t('screens.diagnosticsscreen.48')}</Text>
            <Text style={styles.monoLine}>
              {addressLine(t('screens.diagnosticsscreen.49'), addresses.lan || [], t)}
            </Text>
            <Text style={styles.monoLine}>
              {addressLine(t('screens.diagnosticsscreen.50'), addresses.public || [], t)}
            </Text>
            <Text style={styles.monoLine}>
              {addressLine('IPv6', addresses.ipv6 || [], t)}
            </Text>
            <Row
              label={t('screens.diagnosticsscreen.51')}
              value={t('screens.artifactsscreen.32', { v0: orDash(addresses.port, t), v1: addresses.adjusted ? t('diagnostics.port.adjusted') : '' })}
            />
            <Row label={t('screens.diagnosticsscreen.52')} value={orDash(addresses.preferred, t)} />
            <Row label={t('screens.diagnosticsscreen.53')} value={orDash(addresses.manual, t)} />
            <Row label={t('screens.diagnosticsscreen.54')} value={orDash(addresses.manualIpv6, t)} />
            <Row label={t('screens.diagnosticsscreen.55')} value={orDash(addresses.manualTcp, t)} />
          </View>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('screens.diagnosticsscreen.56')}</Text>
          <Text style={styles.mutedText}>
            {t('screens.diagnosticsscreen.57')} </Text>
          <View style={styles.portRow}>
            <TextInput
              style={styles.portInput}
              value={portText}
              onChangeText={setPortText}
              keyboardType="number-pad"
              placeholder={t('screens.diagnosticsscreen.58')}
              placeholderTextColor={colors.faint}
            />
            <PrimaryButton
              label={checkingPort ? t('screens.diagnosticsscreen.59') : t('screens.diagnosticsscreen.60')}
              onPress={() => {
                void runCheckPort();
              }}
              disabled={checkingPort}
              style={styles.inlineButton}
            />
          </View>
          {portResult ? (
            <Text
              style={
                portResult.available ? styles.okText : styles.warnText
              }
            >
              {portCheckText(portResult, t)}
            </Text>
          ) : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('screens.diagnosticsscreen.61')}</Text>
          <Text style={styles.mutedText}>
            {t('screens.diagnosticsscreen.62')} </Text>
          <PrimaryButton
            label={probing ? t('screens.diagnosticsscreen.63') : t('screens.diagnosticsscreen.64')}
            onPress={() => {
              void runProbe();
            }}
            disabled={probing || relayUrls.length === 0}
            style={styles.actionButton}
          />
          {probeResults ? (
            probeResults.length > 0 ? (
              probeResults.map(item => (
                <View key={item.url} style={styles.probeRow}>
                  <Text style={styles.probeUrl} numberOfLines={1}>
                    {item.url}
                  </Text>
                  <Text style={styles.probeMs}>{item.ms} ms</Text>
                </View>
              ))
            ) : (
              <Text style={styles.mutedText}>{t('screens.diagnosticsscreen.65')}</Text>
            )
          ) : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('screens.diagnosticsscreen.66')}</Text>
          <Text style={styles.mutedText}>
            {t('screens.diagnosticsscreen.67')} </Text>
          <PrimaryButton
            label={reconnecting ? t('screens.diagnosticsscreen.68') : t('screens.diagnosticsscreen.3')}
            onPress={confirmReconnect}
            disabled={reconnecting}
            style={styles.actionButton}
          />
          <PrimaryButton
            label={restarting ? t('screens.diagnosticsscreen.68') : t('screens.diagnosticsscreen.7')}
            onPress={confirmRestartSidecar}
            disabled={restarting}
            style={styles.actionButton}
          />
        </View>

        {diagnostics ? (
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t('screens.diagnosticsscreen.69')}</Text>
              {!diagnostics.faults.installed ? (
                <Text style={styles.mutedText}>{t('screens.diagnosticsscreen.70')}</Text>
              ) : diagnostics.faults.faults.length === 0 ? (
                <Text style={styles.okText}>{t('screens.diagnosticsscreen.71')}</Text>
              ) : (
                diagnostics.faults.faults.map((fault, index) => (
                  <View
                    key={`${fault.at}-${fault.kind}-${index}`}
                    style={styles.faultRow}
                  >
                    <View style={styles.faultHeader}>
                      <Badge
                        label={fault.fatal ? t('screens.diagnosticsscreen.72') : t('screens.diagnosticsscreen.73')}
                        tone={fault.fatal ? 'danger' : 'warning'}
                      />
                      <Text style={styles.faultKind}>
                        {fault.kind} · {timeText(fault.at)}
                      </Text>
                    </View>
                    <Text style={styles.faultMessage}>{fault.message}</Text>
                  </View>
                ))
              )}
              {typeof diagnostics.faults.total === 'number' ? (
                <Text style={styles.mutedText}>
                  {t('screens.diagnosticsscreen.74')} {diagnostics.faults.total} {t('screens.diagnosticsscreen.75')}{' '}
                  {diagnostics.faults.faults.length} {t('screens.diagnosticsscreen.76')} </Text>
              ) : null}
            </View>

            {diagnostics.apply ? (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>{t('screens.diagnosticsscreen.77')}</Text>
                <Text style={styles.jsonBlock} selectable>
                  {prettyJson(diagnostics.apply)}
                </Text>
              </View>
            ) : null}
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
    flex: 1,
    backgroundColor: colors.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 8,
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
  },
  headerTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  headerSub: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 2,
  },
  content: {
    padding: 12,
    gap: 12,
  },
  center: {
    paddingVertical: 32,
    alignItems: 'center',
    gap: 10,
  },
  centerHint: {
    color: colors.muted,
    fontSize: 13,
  },
  errorBox: {
    borderWidth: 1,
    borderColor: colors.danger,
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.md,
    padding: 12,
    gap: 8,
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
    lineHeight: 19,
  },
  noticeBox: {
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
    borderRadius: radius.md,
    padding: 12,
  },
  noticeText: {
    color: colors.accent,
    fontSize: 13,
    lineHeight: 19,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 8,
  },
  cardTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  statusLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  row: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
  },
  rowLabel: {
    color: colors.muted,
    fontSize: 12,
    width: 100,
    paddingTop: 1,
  },
  rowValue: {
    flex: 1,
    color: colors.text,
    fontSize: 12,
    lineHeight: 18,
  },
  monoLine: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 19,
  },
  mutedText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  okText: {
    color: colors.success,
    fontSize: 13,
    lineHeight: 19,
  },
  warnText: {
    color: colors.warning,
    fontSize: 13,
    lineHeight: 19,
  },
  portRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  portInput: {
    flex: 1,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    color: colors.text,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
  },
  inlineButton: {
    minWidth: 96,
  },
  actionButton: {
    marginTop: 2,
  },
  probeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  probeUrl: {
    flex: 1,
    color: colors.text,
    fontSize: 12,
  },
  probeMs: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  faultRow: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    padding: 10,
    gap: 6,
  },
  faultHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  faultKind: {
    color: colors.muted,
    fontSize: 11,
    flex: 1,
  },
  faultMessage: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 18,
  },
  jsonBlock: {
    color: colors.text,
    fontSize: 11,
    lineHeight: 17,
    fontFamily: 'monospace',
  },
});
};
