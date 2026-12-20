import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Badge, GhostButton } from '../components/ui';
import { errorText } from '../core/errors';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type {
  HostSettingNamespace,
  HostSettingField,
  HostSettingOp,
  HostSettingsBody,
  LlmProvidersBody,
} from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { defaultTranslate, useI18n, type TranslateFn } from '../i18n';
import { HostSecretPanel } from './settings/HostSecretPanel';

function valueText(
  value: unknown,
  t: TranslateFn = defaultTranslate,
): string {
  if (value === undefined || value === null) {
    return t('hostSettings.value.unset');
  }
  if (typeof value === 'string') {
    return value || t('hostSettings.value.empty');
  }
  if (typeof value === 'boolean') {
    return value ? t('hostSettings.value.on') : t('hostSettings.value.off');
  }
  if (typeof value === 'number' || typeof value === 'bigint') {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? '[]' : JSON.stringify(value, null, 2);
  }
  if (typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>).length === 0
      ? '{}'
      : JSON.stringify(value, null, 2);
  }
  return String(value);
}

interface NamespaceEditorState {
  ns: string;
  namespace: HostSettingNamespace;
  mode: 'fields' | 'json';
  fields: FieldNode[];
  draft: Record<string, string | boolean>;
  rawJson: string;
  saving: boolean;
  error: string | null;
}

const MAX_FIELD_DEPTH = 4;

interface FieldLeafNode {
  kind: 'leaf';
  field: HostSettingField;
  path: string[];
  draftKey: string;
}

interface FieldGroupNode {
  kind: 'group';
  field: HostSettingField;
  path: string[];
  draftKey: string;
  children: FieldNode[];
}

type FieldNode = FieldLeafNode | FieldGroupNode;

function namespaceObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function editableField(field: HostSettingField): boolean {
  return (
    field.type === 'boolean' ||
    field.type === 'string' ||
    field.type === 'number' ||
    field.type === 'enum'
  );
}

function expandableMap(field: HostSettingField): boolean {
  return (
    field.type === 'map' && Array.isArray(field.fields) && field.fields.length > 0
  );
}

function collectFieldNodes(
  fields: HostSettingField[],
  basePath: string[],
  seenFields: Set<HostSettingField>,
  seenKeys: Set<string>,
): FieldNode[] {
  const nodes: FieldNode[] = [];
  for (const field of fields) {
    if (!field || typeof field.key !== 'string' || field.key === '') {
      continue;
    }
    if (seenFields.has(field)) {
      continue;
    }
    const path = [...basePath, field.key];
    const draftKey = path.join('.');
    if (seenKeys.has(draftKey)) {
      continue;
    }
    if (editableField(field)) {
      seenKeys.add(draftKey);
      nodes.push({ kind: 'leaf', field, path, draftKey });
      continue;
    }
    if (!expandableMap(field) || path.length >= MAX_FIELD_DEPTH) {
      continue;
    }
    const childSeen = new Set(seenFields);
    childSeen.add(field);
    const children = collectFieldNodes(
      field.fields || [],
      path,
      childSeen,
      seenKeys,
    );
    if (children.length > 0) {
      seenKeys.add(draftKey);
      nodes.push({ kind: 'group', field, path, draftKey, children });
    }
  }
  return nodes;
}

function collectLeaves(nodes: FieldNode[]): FieldLeafNode[] {
  const leaves: FieldLeafNode[] = [];
  for (const node of nodes) {
    if (node.kind === 'leaf') {
      leaves.push(node);
    } else {
      leaves.push(...collectLeaves(node.children));
    }
  }
  return leaves;
}

function getPathValue(source: unknown, path: string[]): unknown {
  let current: unknown = source;
  for (const key of path) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(cloneValue);
  }
  if (value && typeof value === 'object') {
    const copy: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      copy[key] = cloneValue(entry);
    }
    return copy;
  }
  return value;
}

function setPathValue(
  target: Record<string, unknown>,
  path: string[],
  value: unknown,
): void {
  let current = target;
  for (let index = 0; index < path.length - 1; index += 1) {
    const key = path[index];
    const next = current[key];
    if (!next || typeof next !== 'object' || Array.isArray(next)) {
      const created: Record<string, unknown> = {};
      current[key] = created;
      current = created;
    } else {
      current = next as Record<string, unknown>;
    }
  }
  current[path[path.length - 1]] = value;
}

function draftValueFromCurrent(
  field: HostSettingField,
  current: unknown,
): string | boolean {
  if (field.type === 'boolean') {
    return current === true;
  }
  return current === undefined || current === null ? '' : String(current);
}

function jsonValueFromDraft(
  field: HostSettingField,
  draftValue: string | boolean | undefined,
): unknown {
  if (field.type === 'boolean') {
    return draftValue === true;
  }
  const text = typeof draftValue === 'string' ? draftValue : '';
  if (field.type === 'number') {
    if (text.trim() === '') {
      return undefined;
    }
    const numeric = Number(text);
    return Number.isFinite(numeric) ? numeric : undefined;
  }
  return text;
}

function objectFromDraft(
  source: Record<string, unknown>,
  nodes: FieldNode[],
  draft: Record<string, string | boolean>,
): Record<string, unknown> {
  const next = cloneValue(source) as Record<string, unknown>;
  for (const leaf of collectLeaves(nodes)) {
    const parsed = jsonValueFromDraft(leaf.field, draft[leaf.draftKey]);
    if (parsed !== undefined) {
      setPathValue(next, leaf.path, parsed);
    }
  }
  return next;
}

function FieldLeafView({
  field,
  pathLabel,
  draftValue,
  originalValue,
  saving,
  onChange,
}: {
  field: HostSettingField;
  pathLabel: string;
  draftValue: string | boolean | undefined;
  originalValue: unknown;
  saving: boolean;
  onChange: (value: string | boolean) => void;
}) {
  const { t } = useI18n();  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.fieldBlock}>
      <Text style={styles.fieldLabel} numberOfLines={1} ellipsizeMode="middle">
        {pathLabel}
      </Text>
      <Text style={styles.fieldMeta}>
        {field.type}
        {typeof field.min === 'number' ? t('screens.hostsettingsscreen.1', { v0: field.min }) : ''}
        {typeof field.max === 'number' ? t('screens.hostsettingsscreen.2', { v0: field.max }) : ''}
        {typeof field.step === 'number' ? t('screens.hostsettingsscreen.3', { v0: field.step }) : ''}
        {t('screens.hostsettingsscreen.4', { v0: valueText(originalValue, t) })}
      </Text>
      {field.type === 'boolean' ? (
        <View style={styles.switchRow}>
          <Text style={styles.switchValue}>
            {draftValue === true ? t('screens.hostsettingsscreen.5') : t('components.attachmentimage.4')}
          </Text>
          <Switch
            accessibilityLabel={t('screens.hostsettingsscreen.6', { v0: pathLabel })}
            value={draftValue === true}
            onValueChange={value => onChange(value)}
            disabled={saving}
            trackColor={{
              false: colors.border,
              true: colors.accentSoft,
            }}
            thumbColor={draftValue === true ? colors.accent : colors.faint}
          />
        </View>
      ) : field.type === 'enum' ? (
        <View style={styles.enumRow}>
          {(field.options || []).map(option => {
            const text = String(option);
            const active = draftValue === text;
            return (
              <Pressable
                key={text}
                accessibilityRole="button"
                accessibilityLabel={`${pathLabel} ${text}`}
                accessibilityState={{ selected: active }}
                disabled={saving}
                onPress={() => onChange(text)}
                style={[
                  styles.enumChoice,
                  active ? styles.enumChoiceActive : null,
                ]}
              >
                <Text
                  style={[
                    styles.enumText,
                    active ? styles.enumTextActive : null,
                  ]}
                >
                  {text}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <TextInput
          accessibilityLabel={pathLabel}
          style={styles.input}
          value={typeof draftValue === 'string' ? draftValue : ''}
          onChangeText={value => onChange(value)}
          placeholder={field.type === 'number' ? t('screens.hostsettingsscreen.7') : t('screens.hostsettingsscreen.8')}
          placeholderTextColor={colors.faint}
          keyboardType={field.type === 'number' ? 'decimal-pad' : 'default'}
          editable={!saving}
        />
      )}
    </View>
  );
}

function NamespaceCard({
  item,
  onEdit,
  children,
}: {
  item: HostSettingNamespace;
  onEdit?: () => void;
  children?: React.ReactNode;
}) {
  const { t } = useI18n();  const styles = useThemedStyles(createStyles);

  const objectEntries =
    item.value &&
    typeof item.value === 'object' &&
    !Array.isArray(item.value)
      ? Object.entries(item.value as Record<string, unknown>)
      : null;
  const secrets = Array.isArray(item.secrets) ? item.secrets : [];
  const applies = item.applies === 'restart' ? t('screens.hostsettingsscreen.9') : t('screens.hostsettingsscreen.10');
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>{item.ns}</Text>
        <Badge
          label={applies}
          tone={item.applies === 'restart' ? 'warning' : 'neutral'}
        />
      </View>
      <Text style={styles.namespaceMeta}>
        {t('screens.deviceprofilescreen.12')} {item.revision ?? 0}
        {item.credentialRef ? t('screens.hostsettingsscreen.11', { v0: item.credentialRef }) : ''}
      </Text>
      {objectEntries && objectEntries.length > 0 ? (
        objectEntries.map(([key, value]) => (
          <View key={key} style={styles.valueRow}>
            <Text style={styles.valueKey}>{key}</Text>
            <Text style={styles.valueText} selectable>
              {valueText(value, t)}
            </Text>
          </View>
        ))
      ) : (
        <View style={styles.valueRow}>
          <Text style={styles.valueKey}>{t('screens.hostsettingsscreen.12')}</Text>
          <Text style={styles.valueText} selectable>
            {valueText(item.value, t)}
          </Text>
        </View>
      )}
      {secrets.length > 0 ? (
        <View style={styles.secretBox}>
          <Text style={styles.secretTitle}>{t('screens.hostsettingsscreen.13')}</Text>
          {secrets.map(secret => (
            <View key={secret.path} style={styles.secretRow}>
              <Text style={styles.secretPath} numberOfLines={1}>
                {secret.path}
              </Text>
              <Badge
                label={secret.set ? t('screens.diagnosticsscreen.45') : t('screens.diagnosticsscreen.46')}
                tone={secret.set ? 'success' : 'neutral'}
              />
            </View>
          ))}
        </View>
      ) : null}
      {children}
      {onEdit ? (
        <GhostButton
          label={t('screens.hostsettingsscreen.14')}
          onPress={onEdit}
          style={styles.editButton}
        />
      ) : null}
    </View>
  );
}

export function HostSettingsScreen() {
  const { t } = useI18n();  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();

  const [settings, setSettings] = useState<HostSettingsBody | null>(null);
  const [providers, setProviders] = useState<LlmProvidersBody | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editor, setEditor] = useState<NamespaceEditorState | null>(null);

  const load = useCallback(async () => {
    if (!client) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [nextSettings, nextProviders] = await Promise.all([
        client.hostSettings(),
        client.llmProviders(),
      ]);
      setSettings(nextSettings);
      setProviders(nextProviders);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  const openEditor = (item: HostSettingNamespace) => {
    if (!settings?.writable) {
      return;
    }
    const fields = collectFieldNodes(
      item.fields || [],
      [],
      new Set<HostSettingField>(),
      new Set<string>(),
    );
    const leaves = collectLeaves(fields);
    const objectValue = namespaceObject(item.value);
    const draft: Record<string, string | boolean> = {};
    for (const leaf of leaves) {
      draft[leaf.draftKey] = draftValueFromCurrent(
        leaf.field,
        getPathValue(objectValue, leaf.path),
      );
    }
    setNotice(null);
    setEditor({
      ns: item.ns,
      namespace: item,
      mode: leaves.length > 0 ? 'fields' : 'json',
      fields,
      draft,
      rawJson: JSON.stringify(item.value ?? {}, null, 2),
      saving: false,
      error: null,
    });
  };

  const updateEditor = (patch: Partial<NamespaceEditorState>) => {
    setEditor(prev => (prev ? { ...prev, ...patch } : prev));
  };

  const saveEditor = async () => {
    if (!client || !editor || editor.saving) {
      return;
    }
    const ns = editor.namespace.ns;
    const original = namespaceObject(editor.namespace.value);
    const ops: HostSettingOp[] = [];
    let problem: string | null = null;
    if (editor.mode === 'fields') {
      for (const leaf of collectLeaves(editor.fields)) {
        const field = leaf.field;
        const draftValue = editor.draft[leaf.draftKey];
        const current = getPathValue(original, leaf.path);
        const label = leaf.draftKey;
        const path = [...leaf.path];
        if (field.type === 'boolean') {
          const next = draftValue === true;
          if (next !== Boolean(current)) {
            ops.push({ op: 'set', path, value: next });
          }
          continue;
        }
        const text = typeof draftValue === 'string' ? draftValue : '';
        if (field.type === 'number') {
          if (text.trim() === '') {
            if (current === undefined) {
              continue;
            }
            problem = t('screens.hostsettingsscreen.15', { v0: label });
            break;
          }
          const numeric = Number(text);
          if (!Number.isFinite(numeric)) {
            problem = t('screens.hostsettingsscreen.16', { v0: label });
            break;
          }
          if (typeof field.min === 'number' && numeric < field.min) {
            problem = t('screens.hostsettingsscreen.17', { v0: label, v1: field.min });
            break;
          }
          if (typeof field.max === 'number' && numeric > field.max) {
            problem = t('screens.hostsettingsscreen.18', { v0: label, v1: field.max });
            break;
          }
          if (numeric !== current) {
            ops.push({ op: 'set', path, value: numeric });
          }
          continue;
        }
        if (field.type === 'enum') {
          if (text !== String(current ?? '')) {
            ops.push({ op: 'set', path, value: text });
          }
          continue;
        }
        if (text !== String(current ?? '')) {
          ops.push({ op: 'set', path, value: text });
        }
      }
    } else {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(editor.rawJson);
      } catch {
        problem = t('screens.hostsettingsscreen.19');
      }
      if (
        !problem &&
        (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      ) {
        problem = t('screens.hostsettingsscreen.20');
      }
      if (!problem) {
        const next = parsed as Record<string, unknown>;
        for (const [key, value] of Object.entries(next)) {
          if (JSON.stringify(original[key]) !== JSON.stringify(value)) {
            ops.push({ op: 'set', path: [key], value });
          }
        }
        for (const key of Object.keys(original)) {
          if (!(key in next)) {
            ops.push({ op: 'unset', path: [key] });
          }
        }
      }
    }
    if (problem) {
      updateEditor({ error: problem });
      return;
    }
    if (ops.length === 0) {
      updateEditor({ error: t('screens.hostsettingsscreen.21') });
      return;
    }
    updateEditor({ saving: true, error: null });
    try {
      const body = await client.hostSettingsMutate(
        ns,
        ops,
        editor.namespace.revision,
      );
      setEditor(null);
      setSettings(prev =>
        prev
          ? {
              ...prev,
              namespaces: prev.namespaces.map(entry =>
                entry.ns === ns ? body.namespace : entry,
              ),
            }
          : prev,
      );
      setNotice(t('screens.hostsettingsscreen.22', { v0: ns }));
    } catch (err) {
      updateEditor({ saving: false, error: errorText(err) });
    }
  };

  const switchToJson = (current: NamespaceEditorState) => {
    if (current.saving) {
      return;
    }
    const merged = objectFromDraft(
      namespaceObject(current.namespace.value),
      current.fields,
      current.draft,
    );
    updateEditor({
      mode: 'json',
      rawJson: JSON.stringify(merged, null, 2),
      error: null,
    });
  };

  const renderFieldNodes = (
    current: NamespaceEditorState,
    nodes: FieldNode[],
  ): React.ReactNode[] =>
    nodes.map(node => {
      if (node.kind === 'leaf') {
        const originalValue = getPathValue(
          namespaceObject(current.namespace.value),
          node.path,
        );
        return (
          <FieldLeafView
            key={`leaf:${node.draftKey}`}
            field={node.field}
            pathLabel={node.draftKey}
            draftValue={current.draft[node.draftKey]}
            originalValue={originalValue}
            saving={current.saving}
            onChange={value =>
              updateEditor({
                draft: { ...current.draft, [node.draftKey]: value },
              })
            }
          />
        );
      }
      return (
        <View key={`group:${node.draftKey}`} style={styles.fieldGroup}>
          <Text
            style={styles.fieldGroupTitle}
            numberOfLines={2}
            ellipsizeMode="middle"
            accessibilityRole="header"
          >
            {node.draftKey}
          </Text>
          <Text style={styles.fieldGroupMeta}>
            {t('screens.hostsettingsscreen.23')} {collectLeaves(node.children).length} {t('screens.hostsettingsscreen.24')} </Text>
          {renderFieldNodes(current, node.children)}
        </View>
      );
    });

  const namespaces = Array.isArray(settings?.namespaces)
    ? settings.namespaces
    : [];
  const providerList = Array.isArray(providers?.providers)
    ? providers.providers
    : [];

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.hostsettingsscreen.25')}</Text>
          <Text style={styles.headerSub}>{t('screens.hostsettingsscreen.26')}</Text>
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
        {loading && !settings && !providers ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.centerHint}>{t('screens.hostsettingsscreen.27')}</Text>
          </View>
        ) : null}

        {settings ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t('screens.artifactsscreen.13')}</Text>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>{t('screens.hostsettingsscreen.28')}</Text>
              <Text style={styles.statValue}>{namespaces.length} {t('screens.hostsettingsscreen.29')}</Text>
            </View>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>{t('screens.hostsettingsscreen.30')}</Text>
              <Text style={styles.statValue}>{providerList.length} {t('screens.hostsettingsscreen.29')}</Text>
            </View>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>{t('screens.hostsettingsscreen.31')}</Text>
              <Text style={styles.statValue}>
                {settings.hasDocument ? t('screens.hostsettingsscreen.32') : t('screens.hostsettingsscreen.33')}
              </Text>
            </View>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>{t('screens.hostsettingsscreen.34')}</Text>
              <Text style={styles.statValue}>
                {settings.writable ? t('screens.hostsettingsscreen.35') : t('screens.hostsettingsscreen.36')}
              </Text>
            </View>
          </View>
        ) : null}

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>{t('screens.hostsettingsscreen.30')}</Text>
            {providers?.revision ? (
              <Text style={styles.namespaceMeta}>
                {providers.revision.slice(0, 10)}
              </Text>
            ) : null}
          </View>
          {providerList.length === 0 ? (
            <Text style={styles.cardHint}>{t('screens.hostsettingsscreen.37')}</Text>
          ) : (
            providerList.map(provider => (
              <View key={provider.provider} style={styles.providerRow}>
                <View style={styles.providerMain}>
                  <Text style={styles.providerName} numberOfLines={1}>
                    {provider.displayName || provider.provider}
                  </Text>
                  <Text style={styles.providerId} numberOfLines={1}>
                    {provider.provider}
                  </Text>
                </View>
                <Badge
                  label={provider.active ? t('screens.hostsettingsscreen.38') : t('screens.hostsettingsscreen.39')}
                  tone={provider.active ? 'success' : 'neutral'}
                />
              </View>
            ))
          )}
        </View>

        <Text style={styles.sectionTitle}>
          {t('screens.hostsettingsscreen.40')}{namespaces.length}）
        </Text>
        {settings && namespaces.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.cardHint}>{t('screens.hostsettingsscreen.41')}</Text>
          </View>
        ) : null}
        {namespaces.map(item => (
          <NamespaceCard
            key={item.ns}
            item={item}
            onEdit={
              settings?.writable ? () => openEditor(item) : undefined
            }
          >
            <HostSecretPanel client={client} namespace={item} />
          </NamespaceCard>
        ))}

        {settings ? (
          <Text style={styles.footnote}>
            {t('screens.hostsettingsscreen.42')} </Text>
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
                {editor ? t('screens.hostsettingsscreen.43', { v0: editor.ns }) : t('screens.hostsettingsscreen.14')}
              </Text>
              <Text style={styles.headerSub} numberOfLines={1}>
                {editor
                  ? t('screens.hostsettingsscreen.44', { v0: editor.namespace.revision ?? 0, v1: editor.mode === 'fields' ? t('hostSettings.editor.mode.fields') : t('hostSettings.editor.mode.json') })
                  : ''}
              </Text>
            </View>
            <GhostButton
              label={editor?.saving ? t('screens.artifactsscreen.37') : t('screens.artifactsscreen.38')}
              onPress={() => void saveEditor()}
              disabled={Boolean(editor?.saving)}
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
              {editor.mode === 'fields' ? (
                <>
                  <View style={styles.modeRow}>
                    <Text style={styles.modeHint}>
                      {t('screens.hostsettingsscreen.45')} </Text>
                    <GhostButton
                      label={t('screens.hostsettingsscreen.46')}
                      onPress={() => switchToJson(editor)}
                      disabled={editor.saving}
                    />
                  </View>
                  {renderFieldNodes(editor, editor.fields)}
                </>
              ) : (
                <>
                  <Text style={styles.fieldMeta}>
                    {editor.fields.length === 0
                      ? t('screens.hostsettingsscreen.47')
                      : t('screens.hostsettingsscreen.48')}
                  </Text>
                  <TextInput
                    style={styles.jsonInput}
                    value={editor.rawJson}
                    onChangeText={value =>
                      updateEditor({ rawJson: value })
                    }
                    multiline
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!editor.saving}
                  />
                </>
              )}
              <Text style={styles.footnote}>
                {t('screens.hostsettingsscreen.49')} </Text>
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
    color: '#FFC4C4',
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  content: {
    padding: 12,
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
    fontSize: 14,
    fontWeight: '700',
  },
  cardHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
  },
  statRow: {
    alignItems: 'center',
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 8,
  },
  statLabel: {
    color: colors.muted,
    fontSize: 12,
  },
  statValue: {
    color: colors.text,
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'right',
  },
  providerRow: {
    alignItems: 'center',
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
    paddingTop: 8,
  },
  providerMain: {
    flex: 1,
  },
  providerName: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  providerId: {
    color: colors.faint,
    fontFamily: 'monospace',
    fontSize: 11,
    marginTop: 2,
  },
  sectionTitle: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 8,
    marginTop: 4,
  },
  namespaceMeta: {
    color: colors.faint,
    fontSize: 11,
    marginTop: 3,
  },
  valueRow: {
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: 8,
    paddingTop: 8,
  },
  valueKey: {
    color: colors.muted,
    fontSize: 11,
  },
  valueText: {
    color: colors.text,
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 17,
    marginTop: 3,
  },
  secretBox: {
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: 10,
    paddingTop: 8,
  },
  secretTitle: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 4,
  },
  secretRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 4,
  },
  secretPath: {
    color: colors.text,
    flex: 1,
    fontFamily: 'monospace',
    fontSize: 11,
  },
  footnote: {
    color: colors.faint,
    fontSize: 10,
    lineHeight: 15,
    marginTop: 4,
    textAlign: 'center',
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
  editButton: {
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
  modeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 8,
  },
  modeHint: {
    color: colors.muted,
    flexShrink: 1,
    fontSize: 11,
    lineHeight: 16,
  },
  fieldGroup: {
    borderLeftColor: colors.accentSoft,
    borderLeftWidth: 2,
    marginTop: 10,
    paddingLeft: 10,
  },
  fieldGroupTitle: {
    color: colors.text,
    flexShrink: 1,
    fontFamily: 'monospace',
    fontSize: 12,
    fontWeight: '700',
  },
  fieldGroupMeta: {
    color: colors.faint,
    fontSize: 10,
    lineHeight: 15,
    marginBottom: 2,
    marginTop: 2,
  },
  fieldBlock: {
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: 12,
    paddingTop: 10,
  },
  fieldLabel: {
    color: colors.text,
    flexShrink: 1,
    fontFamily: 'monospace',
    fontSize: 12,
    fontWeight: '700',
  },
  fieldMeta: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginBottom: 6,
    marginTop: 2,
  },
  switchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  switchValue: {
    color: colors.text,
    fontSize: 12,
  },
  enumRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  enumChoice: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  enumChoiceActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  enumText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
  },
  enumTextActive: {
    color: colors.text,
  },
  input: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    fontSize: 13,
    minWidth: 0,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  jsonInput: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    fontFamily: 'monospace',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
    minHeight: 220,
    paddingHorizontal: 10,
    paddingVertical: 8,
    textAlignVertical: 'top',
  },
});
};
