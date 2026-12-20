import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GhostButton, PrimaryButton } from '../components/ui';
import { errorText } from '../core/errors';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import type {
  DirectoryListing,
  DirectoryRoot,
  WorkspaceRow,
} from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { useI18n } from '../i18n';

function workspaceTitle(row: WorkspaceRow): string {
  return (row.title || row.name || row.path || row.workspaceId).trim();
}

export function WorkspacesScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();

  const [workspaces, setWorkspaces] = useState<WorkspaceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [listingLoading, setListingLoading] = useState(false);
  const [listingError, setListingError] = useState<string | null>(null);
  const [roots, setRoots] = useState<DirectoryRoot[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [addingWorkspace, setAddingWorkspace] = useState(false);

  const [renameTarget, setRenameTarget] = useState<WorkspaceRow | null>(null);
  const [renameText, setRenameText] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(
    async (fresh = false) => {
      if (!client) {
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const body = await client.workspaces({ fresh });
        if (Array.isArray(body.items)) {
          setWorkspaces(body.items);
        }
      } catch (err) {
        setError(errorText(err));
      } finally {
        setLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const loadListing = useCallback(
    async (path?: string) => {
      if (!client) {
        return;
      }
      setListingLoading(true);
      setListingError(null);
      setFolderError(null);
      try {
        const body = await client.listDirectory(path);
        if (body && body.listing) {
          setListing(body.listing);
        }
      } catch (err) {
        setListingError(errorText(err));
      } finally {
        setListingLoading(false);
      }
    },
    [client],
  );

  const openPicker = () => {
    setPickerOpen(true);
    setListing(null);
    setListingError(null);
    setCreatingFolder(false);
    setFolderName('');
    setFolderError(null);
    setShowHidden(false);
    void loadListing();
    if (client && roots.length === 0) {
      void client
        .directoryRoots()
        .then(body => {
          if (Array.isArray(body.roots)) {
            setRoots(body.roots);
          }
        })
        .catch(() => undefined);
    }
  };

  const createFolder = async () => {
    if (!client || !listing?.path || folderBusy) {
      return;
    }
    const name = folderName.trim();
    if (!name) {
      setFolderError(t('screens.workspacesscreen.1'));
      return;
    }
    if (/[\\/]/.test(name) || name === '.' || name === '..') {
      setFolderError(t('screens.workspacesscreen.2'));
      return;
    }
    setFolderBusy(true);
    setFolderError(null);
    try {
      await client.createDirectory(listing.path, name);
      setCreatingFolder(false);
      setFolderName('');
      await loadListing(listing.path);
    } catch (err) {
      setFolderError(errorText(err));
    } finally {
      setFolderBusy(false);
    }
  };

  const addCurrentWorkspace = async () => {
    if (!client || !listing?.path || addingWorkspace) {
      return;
    }
    setAddingWorkspace(true);
    setListingError(null);
    try {
      const result = await client.createWorkspace(listing.path);
      const title = result.workspace
        ? workspaceTitle(result.workspace)
        : listing.path;
      setNotice(
        result.created === false
          ? t('screens.workspacesscreen.3', { v0: title })
          : t('screens.workspacesscreen.4', { v0: title }),
      );
      setPickerOpen(false);
      await load(true);
    } catch (err) {
      setListingError(errorText(err));
    } finally {
      setAddingWorkspace(false);
    }
  };

  const startRename = (row: WorkspaceRow) => {
    setRenameTarget(row);
    setRenameText(workspaceTitle(row));
    setRenameError(null);
  };

  const saveRename = async () => {
    if (!client || !renameTarget || renameBusy) {
      return;
    }
    const title = renameText.trim();
    if (!title) {
      setRenameError(t('screens.workspacesscreen.5'));
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    try {
      await client.renameWorkspace(renameTarget.workspaceId, title);
      setWorkspaces(prev =>
        prev.map(row =>
          row.workspaceId === renameTarget.workspaceId
            ? { ...row, title }
            : row,
        ),
      );
      setNotice(t('screens.workspacesscreen.6', { v0: title }));
      setRenameTarget(null);
    } catch (err) {
      setRenameError(errorText(err));
    } finally {
      setRenameBusy(false);
    }
  };

  const removeWorkspace = async (row: WorkspaceRow) => {
    if (!client || deletingId) {
      return;
    }
    setDeletingId(row.workspaceId);
    setError(null);
    try {
      await client.deleteWorkspace(row.workspaceId);
      setNotice(t('screens.workspacesscreen.7', { v0: workspaceTitle(row) }));
      await load(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setDeletingId(null);
    }
  };

  const confirmDelete = (row: WorkspaceRow) => {
    Alert.alert(
      t('screens.workspacesscreen.8'),
      t('screens.workspacesscreen.9', { v0: workspaceTitle(row) }),
      [
        { text: t('screens.agentpresetsscreen.8'), style: 'cancel' },
        {
          text: t('screens.agentpresetsscreen.9'),
          style: 'destructive',
          onPress: () => void removeWorkspace(row),
        },
      ],
    );
  };

  const entries = (listing?.entries ?? []).filter(
    entry => showHidden || !entry.hidden,
  );
  const crumbs = listing?.crumbs ?? [];

  return (
    <View style={[styles.flex, { paddingTop: insets.top + 6 }]}>
      <View style={styles.header}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>{t('screens.filesscreen.16')}</Text>
          <Text style={styles.headerSub}>{t('screens.workspacesscreen.10')}</Text>
        </View>
        <GhostButton
          label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
          onPress={() => void load(true)}
          disabled={loading}
        />
      </View>

      <View style={styles.toolbar}>
        <Text style={styles.toolbarText}>
          {workspaces.length} {t('screens.workspacesscreen.11')} </Text>
        <PrimaryButton
          label={t('screens.workspacesscreen.12')}
          onPress={openPicker}
          style={styles.addButton}
        />
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <GhostButton label={t('components.localimage.5')} onPress={() => void load(true)} />
        </View>
      ) : null}
      {notice ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{notice}</Text>
          <GhostButton label={t('screens.agentpresetsscreen.20')} onPress={() => setNotice(null)} />
        </View>
      ) : null}

      <FlatList
        data={workspaces}
        keyExtractor={item => item.workspaceId}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: insets.bottom + 24 },
        ]}
        refreshing={loading}
        onRefresh={() => void load(true)}
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator
              color={colors.accent}
              size="large"
              style={styles.loading}
            />
          ) : (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>{t('screens.workspacesscreen.13')}</Text>
              <Text style={styles.emptyHint}>
                {t('screens.workspacesscreen.14')} </Text>
            </View>
          )
        }
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        renderItem={({ item }) => {
          return (
            <View style={styles.row}>
              <View style={styles.rowBody}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {workspaceTitle(item)}
                </Text>
                <Text style={styles.rowPath} numberOfLines={1}>
                  {item.path || t('screens.workspacesscreen.15')}
                </Text>
              </View>
              <View style={styles.rowActions}>
                {item.path ? (
                  <GhostButton
                    label={t('screens.workspacesscreen.16')}
                    onPress={() =>
                      navigation.navigate('Files', {
                        title: workspaceTitle(item),
                        path: item.path,
                      })
                    }
                  />
                ) : null}
                <GhostButton label={t('screens.filesscreen.14')} onPress={() => startRename(item)} />
                <GhostButton
                  label={deletingId === item.workspaceId ? t('screens.channelsscreen.21') : t('screens.agentpresetsscreen.9')}
                  tone="danger"
                  onPress={() => confirmDelete(item)}
                  disabled={deletingId !== null}
                />
              </View>
            </View>
          );
        }}
      />

      <Modal
        visible={pickerOpen}
        animationType="slide"
        onRequestClose={() => setPickerOpen(false)}
      >
        <View
          style={[
            styles.picker,
            {
              paddingTop: insets.top + 6,
              paddingBottom: insets.bottom + 10,
            },
          ]}
        >
          <View style={styles.header}>
            <GhostButton label={t('screens.agentpresetsscreen.8')} onPress={() => setPickerOpen(false)} />
            <View style={styles.headerCenter}>
              <Text style={styles.headerTitle}>{t('screens.workspacesscreen.17')}</Text>
              <Text style={styles.headerSub}>{t('screens.workspacesscreen.18')}</Text>
            </View>
            <GhostButton
              label={t('screens.workspacesscreen.19')}
              onPress={() => void loadListing()}
              disabled={listingLoading}
            />
          </View>

          {roots.length > 1 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.rootBar}
              contentContainerStyle={styles.rootBarContent}
            >
              {roots.map(root => (
                <Pressable
                  key={root.path}
                  style={styles.rootChip}
                  onPress={() => void loadListing(root.path)}
                >
                  <Text style={styles.rootChipText}>{root.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}

          {crumbs.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.crumbBar}
              contentContainerStyle={styles.crumbBarContent}
            >
              {crumbs.map((crumb, index) => (
                <React.Fragment key={crumb.path}>
                  {index > 0 ? <Text style={styles.crumbSep}>/</Text> : null}
                  <Pressable onPress={() => void loadListing(crumb.path)}>
                    <Text
                      style={[
                        styles.crumb,
                        index === crumbs.length - 1
                          ? styles.crumbActive
                          : null,
                      ]}
                    >
                      {crumb.name || '/'}
                    </Text>
                  </Pressable>
                </React.Fragment>
              ))}
            </ScrollView>
          ) : null}

          <Text style={styles.currentPath} numberOfLines={2} selectable>
            {listing?.path || t('screens.workspacesscreen.20')}
          </Text>

          <View style={styles.pickerActions}>
            <GhostButton
              label={showHidden ? t('screens.workspacesscreen.21') : t('screens.workspacesscreen.22')}
              onPress={() => setShowHidden(value => !value)}
            />
            <GhostButton
              label={t('screens.workspacesscreen.23')}
              onPress={() => {
                setCreatingFolder(true);
                setFolderName('');
                setFolderError(null);
              }}
              disabled={!listing || folderBusy}
            />
            <PrimaryButton
              label={addingWorkspace ? t('screens.workspacesscreen.24') : t('screens.workspacesscreen.25')}
              busy={addingWorkspace}
              onPress={() => void addCurrentWorkspace()}
              disabled={!listing || addingWorkspace}
              style={styles.pickerPrimary}
            />
          </View>

          {creatingFolder ? (
            <View style={styles.folderRow}>
              <TextInput
                style={styles.folderInput}
                value={folderName}
                onChangeText={value => {
                  setFolderName(value);
                  setFolderError(null);
                }}
                placeholder={t('screens.workspacesscreen.26')}
                placeholderTextColor={colors.faint}
                autoFocus
                editable={!folderBusy}
                onSubmitEditing={() => void createFolder()}
              />
              <GhostButton
                label={folderBusy ? t('screens.filesscreen.49') : t('screens.filesscreen.50')}
                onPress={() => void createFolder()}
                disabled={folderBusy}
              />
              <GhostButton
                label={t('screens.agentpresetsscreen.8')}
                onPress={() => {
                  setCreatingFolder(false);
                  setFolderName('');
                  setFolderError(null);
                }}
                disabled={folderBusy}
              />
            </View>
          ) : null}
          {folderError ? (
            <Text style={styles.inlineError}>{folderError}</Text>
          ) : null}
          {listingError ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{listingError}</Text>
              <GhostButton
                label={t('components.localimage.5')}
                onPress={() => void loadListing(listing?.path)}
              />
            </View>
          ) : null}

          {listingLoading ? (
            <ActivityIndicator
              color={colors.accent}
              size="large"
              style={styles.loading}
            />
          ) : (
            <FlatList
              data={entries}
              keyExtractor={item => item.path}
              contentContainerStyle={styles.listContent}
              ItemSeparatorComponent={() => (
                <View style={styles.separator} />
              )}
              ListEmptyComponent={
                <View style={styles.empty}>
                  <Text style={styles.emptyTitle}>{t('screens.workspacesscreen.27')}</Text>
                  <Text style={styles.emptyHint}>
                    {t('screens.workspacesscreen.28')} </Text>
                </View>
              }
              renderItem={({ item }) => (
                <Pressable
                  style={({ pressed }) => [
                    styles.folderRowItem,
                    pressed ? styles.folderRowPressed : null,
                  ]}
                  onPress={() => void loadListing(item.path)}
                >
                  <Text style={styles.folderIcon}>📁</Text>
                  <Text style={styles.folderName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={styles.folderChevron}>›</Text>
                </Pressable>
              )}
            />
          )}
          {listing?.truncated ? (
            <Text style={styles.truncated}>{t('screens.workspacesscreen.29')}</Text>
          ) : null}
        </View>
      </Modal>

      <Modal
        visible={renameTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setRenameTarget(null)}
      >
        <View style={styles.dialogBackdrop}>
          <View style={styles.dialogCard}>
            <Text style={styles.dialogTitle}>{t('screens.workspacesscreen.30')}</Text>
            <TextInput
              style={styles.dialogInput}
              value={renameText}
              onChangeText={value => {
                setRenameText(value);
                setRenameError(null);
              }}
              placeholder={t('screens.workspacesscreen.31')}
              placeholderTextColor={colors.faint}
              autoFocus
              editable={!renameBusy}
              onSubmitEditing={() => void saveRename()}
            />
            {renameError ? (
              <Text style={styles.inlineError}>{renameError}</Text>
            ) : null}
            <View style={styles.dialogActions}>
              <GhostButton
                label={t('screens.agentpresetsscreen.8')}
                onPress={() => setRenameTarget(null)}
                disabled={renameBusy}
              />
              <PrimaryButton
                label={t('screens.artifactsscreen.38')}
                busy={renameBusy}
                onPress={() => void saveRename()}
                style={styles.dialogSave}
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
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  toolbarText: {
    color: colors.muted,
    flex: 1,
    fontSize: 12,
  },
  addButton: {
    minHeight: 34,
    paddingHorizontal: 12,
  },
  errorBox: {
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    flexDirection: 'row',
    gap: 10,
    marginHorizontal: 12,
    marginBottom: 8,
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
  loading: {
    paddingVertical: 48,
  },
  empty: {
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 48,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  emptyHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
    textAlign: 'center',
  },
  separator: {
    backgroundColor: colors.border,
    height: StyleSheet.hairlineWidth,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 12,
  },
  rowBody: {
    flex: 1,
  },
  rowTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  rowPath: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 2,
  },
  rowGit: {
    color: colors.accent,
    fontSize: 11,
    marginTop: 3,
  },
  rowActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  picker: {
    backgroundColor: colors.bg,
    flex: 1,
  },
  rootBar: {
    maxHeight: 40,
  },
  rootBarContent: {
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  rootChip: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  rootChipText: {
    color: colors.text,
    fontSize: 12,
  },
  crumbBar: {
    maxHeight: 38,
  },
  crumbBarContent: {
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  crumb: {
    color: colors.accent,
    fontSize: 12,
    paddingHorizontal: 4,
  },
  crumbActive: {
    color: colors.text,
    fontWeight: '700',
  },
  crumbSep: {
    color: colors.faint,
    fontSize: 12,
  },
  currentPath: {
    color: colors.muted,
    fontSize: 11,
    paddingHorizontal: 14,
    paddingBottom: 8,
  },
  pickerActions: {
    alignItems: 'center',
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 10,
  },
  pickerPrimary: {
    minHeight: 34,
    paddingHorizontal: 12,
  },
  folderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  folderInput: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    flex: 1,
    fontSize: 13,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  inlineError: {
    color: colors.danger,
    fontSize: 12,
    marginTop: 8,
    paddingHorizontal: 14,
  },
  folderRowItem: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  folderRowPressed: {
    backgroundColor: colors.surface,
  },
  folderIcon: {
    fontSize: 16,
  },
  folderName: {
    color: colors.text,
    flex: 1,
    fontSize: 14,
  },
  folderChevron: {
    color: colors.faint,
    fontSize: 18,
  },
  truncated: {
    color: colors.faint,
    fontSize: 11,
    paddingHorizontal: 14,
    paddingVertical: 8,
    textAlign: 'center',
  },
  dialogBackdrop: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  dialogCard: {
    alignSelf: 'stretch',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: 18,
  },
  dialogTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  dialogInput: {
    backgroundColor: colors.bg,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    fontSize: 14,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  dialogActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'flex-end',
    marginTop: 16,
  },
  dialogSave: {
    minHeight: 36,
    paddingHorizontal: 18,
  },
});
};
