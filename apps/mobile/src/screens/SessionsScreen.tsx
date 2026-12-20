import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

import { openSse, type SseSubscription } from '../api/sse';
import { createSseFrameDecoder } from '../core/sseFrame';
import { errorText } from '../core/errors';
import { Badge, GhostButton, PrimaryButton } from '../components/ui';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import {
  MAX_TAG_LENGTH,
  addTag,
  allTags,
  readBookmarks,
  readTags,
  removeTag,
  toggleBookmark,
  writeBookmarks,
  writeTags,
  type TagMap,
} from '../storage/sessionPrefs';
import type {
  SessionRow,
  SessionSearchItem,
  WorkspaceRow,
} from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { useI18n } from '../i18n';

import {
  badgesOf,
  formatReadTime,
  readPositionOf,
  readPositionText,
  unreadKind,
  type UnreadKind,
} from './components/sessionHelpers';

export { formatReadTime, readPositionText, unreadKind };
export type { UnreadKind };

export function SessionsScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const { client, active } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const [view, setView] = useState<'active' | 'archived'>('active');
  const [rows, setRows] = useState<SessionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [eventsConnected, setEventsConnected] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [workspaces, setWorkspaces] = useState<WorkspaceRow[]>([]);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [creatingId, setCreatingId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SessionSearchItem[] | null>(
    null,
  );
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [actionRow, setActionRow] = useState<SessionRow | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [renameRow, setRenameRow] = useState<SessionRow | null>(null);
  const [renameText, setRenameText] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [moveRow, setMoveRow] = useState<SessionRow | null>(null);
  const [moveWorkspaces, setMoveWorkspaces] = useState<WorkspaceRow[]>([]);
  const [moveLoading, setMoveLoading] = useState(false);
  const [moveBusy, setMoveBusy] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [clearingArchived, setClearingArchived] = useState(false);
  const [bookmarks, setBookmarks] = useState<Set<string>>(new Set());
  const [tagsMap, setTagsMap] = useState<TagMap>({});
  const [bookmarkOnly, setBookmarkOnly] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [tagTarget, setTagTarget] = useState<SessionRow | null>(null);
  const [tagInput, setTagInput] = useState('');
  const [tagError, setTagError] = useState<string | null>(null);
  const requestSeq = useRef(0);
  const revisionRef = useRef<string | null>(null);
  const rowsById = useMemo(() => {
    const map = new Map<string, SessionRow>();
    for (const row of rows) {
      map.set(row.sessionId, row);
    }
    return map;
  }, [rows]);

  const refresh = useCallback(
    async (silent = false, fresh = false) => {
      if (!client) {
        return;
      }
      const seq = ++requestSeq.current;
      if (!silent) {
        setLoading(true);
      }
      setError(null);
      try {
        const rev =
          !fresh && view === 'active' ? revisionRef.current : null;
        const body = await client.sessions({
          archived: view === 'archived',
          fresh: fresh || undefined,
          ...(rev ? { rev } : {}),
          ...(view === 'archived' ? { limit: 50 } : {}),
        });
        if (seq !== requestSeq.current) {
          return;
        }
        if (body.unchanged) {
          setStale(false);
          return;
        }
        if (Array.isArray(body.items)) {
          setRows(body.items);
          setHasMore(Boolean(body.hasMore));
          setStale(Boolean(body.stale));
          if (view === 'active') {
            revisionRef.current =
              typeof body.revision === 'string' ? body.revision : null;
          }
        }
      } catch (err) {
        if (seq === requestSeq.current) {
          setError(errorText(err));
        }
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
        }
      }
    },
    [client, view],
  );

  useFocusEffect(
    useCallback(() => {
      // 每次焦点回到列表都强制拉取一次，确保从 Chat 返回后未读态已同步。
      void refresh(false, true);
      // 事件流断开时的兜底轮询，降低依赖。
      const timer = setInterval(() => void refresh(true), 15000);
      return () => clearInterval(timer);
    }, [refresh]),
  );

  useEffect(() => {
    let alive = true;
    void Promise.all([readBookmarks(), readTags()]).then(([ids, map]) => {
      if (!alive) {
        return;
      }
      setBookmarks(new Set(ids));
      setTagsMap(map);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    setRows([]);
    setHasMore(false);
    setStale(false);
    revisionRef.current = null;
    setSearchResults(null);
    setSearchError(null);
    setActionRow(null);
    setNotice(null);
  }, [view]);

  const loadMore = async () => {
    if (!client || loadingMore || !hasMore || view !== 'archived') {
      return;
    }
    setLoadingMore(true);
    setError(null);
    try {
      const body = await client.sessions({
        archived: true,
        offset: rows.length,
        limit: 50,
      });
      if (Array.isArray(body.items)) {
        setRows(prev => {
          const seen = new Set(prev.map(row => row.sessionId));
          return [
            ...prev,
            ...body.items.filter(row => !seen.has(row.sessionId)),
          ];
        });
      }
      setHasMore(Boolean(body.hasMore));
      setStale(Boolean(body.stale));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoadingMore(false);
    }
  };

  // 设备级事件流：跨设备列表/状态变化的实时刷新信号。
  useEffect(() => {
    if (!client) {
      return undefined;
    }
    let disposed = false;
    let subscription: SseSubscription | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const refreshSoon = () => {
      if (debounceTimer) {
        return;
      }
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void refresh(true);
      }, 450);
    };

    const connect = () => {
      if (disposed || !client) {
        return;
      }
      let built;
      try {
        built = client.buildEventStreamRequest();
      } catch {
        return;
      }
      const decode = createSseFrameDecoder();
      subscription = openSse(built.url, built.headers, {
        onOpen: () => {
          if (!disposed) {
            setEventsConnected(true);
            attempt = 0;
          }
        },
        onData: data => {
          if (disposed) {
            return;
          }
          try {
            const frame = decode(JSON.parse(data)) as Record<string, any>;
            if (frame.type === 'device/heartbeat') {
              setEventsConnected(true);
              return;
            }
            if (frame.type !== 'device/event' || !frame.payload) {
              return;
            }
            const type = frame.payload.type;
            if (
              type === 'device/list-changed' ||
              type === 'device/workspaces-changed' ||
              type === 'device/session-state' ||
              type === 'device/session-activity'
            ) {
              refreshSoon();
            } else if (type === 'device/heartbeat') {
              setEventsConnected(true);
            }
          } catch {
            // 单帧解不开不打断流。
          }
        },
        onClose: reason => {
          if (disposed || reason === 'abort') {
            return;
          }
          setEventsConnected(false);
          attempt += 1;
          const delay = Math.min(15000, 1500 * Math.pow(1.6, Math.min(attempt, 5)));
          reconnectTimer = setTimeout(connect, delay);
        },
      });
    };

    connect();
    return () => {
      disposed = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      subscription?.close();
    };
  }, [client, refresh]);

  useEffect(() => {
    if (workspaceOpen) {
      void loadWorkspaces();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceOpen]);

  useEffect(() => {
    if (!searchOpen) {
      setSearchResults(null);
      setSearchError(null);
      setSearchLoading(false);
      return undefined;
    }
    const query = searchQuery.trim();
    if (!query) {
      setSearchResults(null);
      setSearchError(null);
      setSearchLoading(false);
      return undefined;
    }
    if (!client) {
      return undefined;
    }
    let alive = true;
    setSearchLoading(true);
    setSearchError(null);
    const timer = setTimeout(async () => {
      try {
        const body = await client.searchSessions(query);
        if (alive) {
          setSearchResults(Array.isArray(body.items) ? body.items : []);
        }
      } catch (err) {
        if (alive) {
          setSearchError(errorText(err));
          setSearchResults([]);
        }
      } finally {
        if (alive) {
          setSearchLoading(false);
        }
      }
    }, 350);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [searchQuery, searchOpen, client]);

  const loadWorkspaces = async () => {
    if (!client) {
      return;
    }
    setWorkspaceLoading(true);
    setWorkspaceError(null);
    try {
      const body = await client.workspaces();
      setWorkspaces(Array.isArray(body.items) ? body.items : []);
    } catch (err) {
      setWorkspaceError(errorText(err));
    } finally {
      setWorkspaceLoading(false);
    }
  };

  const createSession = async (workspaceId: string) => {
    if (!client || creatingId) {
      return;
    }
    setCreatingId(workspaceId);
    setWorkspaceError(null);
    try {
      const body = await client.newSession(workspaceId);
      setWorkspaceOpen(false);
      void refresh(true, true);
      navigation.navigate('Chat', {
        sessionId: body.sessionId,
        title: t('screens.sessionsscreen.1'),
      });
    } catch (err) {
      setWorkspaceError(errorText(err));
    } finally {
      setCreatingId(null);
    }
  };

  const openAction = (row: SessionRow) => {
    setActionError(null);
    setActionRow(row);
  };

  const persistBookmarks = (ids: string[]) => {
    setBookmarks(new Set(ids));
    writeBookmarks(ids).catch(err => {
      setNotice(t('screens.sessionsscreen.2', { v0: errorText(err) }));
    });
  };

  const toggleBookmarkFor = (row: SessionRow) => {
    setActionRow(null);
    setActionError(null);
    persistBookmarks(toggleBookmark(Array.from(bookmarks), row.sessionId));
  };

  const persistTags = (next: TagMap) => {
    setTagsMap(next);
    writeTags(next).catch(err => {
      setTagError(t('screens.sessionsscreen.3', { v0: errorText(err) }));
    });
  };

  const openTagEditor = (row: SessionRow) => {
    setActionRow(null);
    setActionError(null);
    setTagTarget(row);
    setTagInput('');
    setTagError(null);
  };

  const closeTagEditor = () => {
    setTagTarget(null);
    setTagInput('');
    setTagError(null);
  };

  const addTagToTarget = () => {
    if (!tagTarget) {
      return;
    }
    const raw = tagInput.trim();
    if (!raw) {
      return;
    }
    const next = addTag(tagsMap, tagTarget.sessionId, raw);
    setTagInput('');
    setTagError(null);
    persistTags(next);
  };

  const removeTagFromTarget = (tag: string) => {
    if (!tagTarget) {
      return;
    }
    const next = removeTag(tagsMap, tagTarget.sessionId, tag);
    setTagError(null);
    persistTags(next);
  };

  const runAction = async (
    row: SessionRow,
    kind: 'pin' | 'unpin' | 'archive' | 'unarchive',
  ) => {
    if (!client || actionBusy) {
      return;
    }
    setActionBusy(kind);
    setActionError(null);
    try {
      if (kind === 'pin') {
        await client.pinSession(row.sessionId);
      } else if (kind === 'unpin') {
        await client.unpinSession(row.sessionId);
      } else if (kind === 'archive') {
        await client.archiveSession(row.sessionId);
      } else {
        await client.unarchiveSession(row.sessionId);
      }
      setActionRow(null);
      await refresh(true, true);
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setActionBusy(null);
    }
  };

  const runFork = async (row: SessionRow) => {
    if (!client || actionBusy) {
      return;
    }
    setActionBusy('fork');
    setActionError(null);
    try {
      const result = await client.forkSession(row.sessionId);
      setActionRow(null);
      await refresh(true, true);
      navigation.navigate('Chat', {
        sessionId: result.sessionId,
        title: t('screens.chatscreen.23', { v0: row.title }),
      });
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setActionBusy(null);
    }
  };

  const openRename = (row: SessionRow) => {
    setActionRow(null);
    setRenameRow(row);
    setRenameText(row.title || '');
    setRenameError(null);
  };

  const openMove = (row: SessionRow) => {
    setActionRow(null);
    setMoveRow(row);
    setMoveError(null);
    setMoveBusy(null);
    setMoveWorkspaces([]);
    if (!client) {
      return;
    }
    setMoveLoading(true);
    void client
      .workspaces({ fresh: true })
      .then(body => {
        setMoveWorkspaces(Array.isArray(body.items) ? body.items : []);
      })
      .catch(err => setMoveError(errorText(err)))
      .finally(() => setMoveLoading(false));
  };

  const moveToWorkspace = async (workspaceId: string) => {
    if (!client || !moveRow || moveBusy) {
      return;
    }
    setMoveBusy(workspaceId);
    setMoveError(null);
    try {
      await client.moveSessionToWorkspace(workspaceId, moveRow.sessionId);
      const target = moveWorkspaces.find(item => item.workspaceId === workspaceId);
      setNotice(
        t('screens.sessionsscreen.4', { v0: target
            ? (target.title || target.name || target.path || target.workspaceId).trim()
            : workspaceId }),
      );
      setMoveRow(null);
      await refresh(true, true);
    } catch (err) {
      setMoveError(errorText(err));
    } finally {
      setMoveBusy(null);
    }
  };

  const saveRename = async () => {
    if (!client || !renameRow || renameBusy) {
      return;
    }
    const title = renameText.trim();
    if (!title) {
      setRenameError(t('screens.chatscreen.22'));
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    try {
      await client.renameSession(renameRow.sessionId, title);
      setRenameRow(null);
      await refresh(true, true);
    } catch (err) {
      setRenameError(errorText(err));
    } finally {
      setRenameBusy(false);
    }
  };

  const confirmClearArchived = () => {
    if (!client || clearingArchived) {
      return;
    }
    Alert.alert(
      t('screens.sessionsscreen.5'),
      t('screens.sessionsscreen.6'),
      [
        { text: t('screens.agentpresetsscreen.8'), style: 'cancel' },
        {
          text: t('screens.sessionsscreen.7'),
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setClearingArchived(true);
              setError(null);
              try {
                const result = await client.clearArchived();
                await refresh(true, true);
                setNotice(t('screens.sessionsscreen.8', { v0: result.deleted ?? 0 }));
              } catch (err) {
                setError(errorText(err));
              } finally {
                setClearingArchived(false);
              }
            })();
          },
        },
      ],
    );
  };

  const renderRow = ({ item }: { item: SessionRow }) => {
    const badges = badgesOf(
      item,
      view === 'archived',
      bookmarks.has(item.sessionId),
      colors,
      t,
    );
    const rowTags = tagsMap[item.sessionId] ?? [];
    const unread = unreadKind(item);
    const positionText = readPositionText(item, t);
    const position = readPositionOf(item);
    const rawReadError =
      position &&
      (unread === 'failure' || position.status === 'failed')
        ? (position.message || item.lastTurnError || '').trim()
        : '';
    const readError =
      rawReadError.length > 120
        ? `${rawReadError.slice(0, 119)}…`
        : rawReadError;
    const lastText =
      item.lastMessage && typeof item.lastMessage.text === 'string'
        ? item.lastMessage.text
        : '';
    const subtitle =
      lastText || (item.lastMessage ? t('screens.chatscreen.84') : t('screens.sessionsscreen.9'));
    return (
      <Pressable
        style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
        onPress={() =>
          navigation.navigate('Chat', {
            sessionId: item.sessionId,
            title: item.title,
          })
        }
        onLongPress={() => openAction(item)}
      >
        <View style={styles.rowTop}>
          {unread ? (
            <View
              accessible
              accessibilityLabel={
                unread === 'failure' ? t('screens.sessionsscreen.10') : t('screens.sessionsscreen.11')
              }
              testID={`unread-dot-${item.sessionId}`}
              style={[
                styles.unreadDot,
                unread === 'failure'
                  ? styles.unreadDotFailure
                  : styles.unreadDotSuccess,
              ]}
            />
          ) : null}
          <Text style={styles.rowTitle} numberOfLines={1}>
            {item.title || t('screens.sessionsscreen.12')}
          </Text>
          <Pressable
            style={styles.moreButton}
            hitSlop={10}
            onPress={() => openAction(item)}
          >
            <Text style={styles.moreText}>⋯</Text>
          </Pressable>
        </View>
        {badges.length > 0 ? (
          <View style={styles.badgeRow}>
            {badges.map(badge => (
              <View
                key={badge.label}
                style={[styles.badge, { backgroundColor: badge.bg }]}
              >
                <Text style={[styles.badgeText, { color: badge.color }]}>
                  {badge.label}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        {rowTags.length > 0 ? (
          <View style={styles.tagRow} testID={`row-tags-${item.sessionId}`}>
            {rowTags.slice(0, 5).map(tag => (
              <Badge key={tag} label={tag} tone="accent" />
            ))}
            {rowTags.length > 5 ? (
              <Text style={styles.tagOverflow}>+{rowTags.length - 5}</Text>
            ) : null}
          </View>
        ) : null}
        {positionText ? (
          <Text
            style={styles.readPosition}
            numberOfLines={1}
            testID={`read-position-${item.sessionId}`}
          >
            {positionText}
          </Text>
        ) : null}
        {readError ? (
          <Text
            style={styles.readError}
            numberOfLines={1}
            ellipsizeMode="tail"
            testID={`read-error-${item.sessionId}`}
          >
            {readError}
          </Text>
        ) : null}
        <Text style={styles.rowSubtitle} numberOfLines={2}>
          {subtitle}
        </Text>
        {item.cwd ? (
          <Text style={styles.rowCwd} numberOfLines={1}>
            {item.cwd}
          </Text>
        ) : null}
      </Pressable>
    );
  };

  const renderSearchRow = ({ item }: { item: SessionSearchItem }) => {
    const row = rowsById.get(item.sessionId);
    return (
      <Pressable
        style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
        onPress={() =>
          navigation.navigate('Chat', {
            sessionId: item.sessionId,
            title: row?.title || t('screens.sessionsscreen.13', { v0: item.sessionId.slice(0, 8) }),
          })
        }
      >
        <Text style={styles.rowTitle} numberOfLines={1}>
          {row?.title || t('screens.sessionsscreen.13', { v0: item.sessionId.slice(0, 8) })}
        </Text>
        <Text style={styles.searchSnippet} numberOfLines={3}>
          {item.snippet}
        </Text>
      </Pressable>
    );
  };

  const searching = searchOpen && searchQuery.trim().length > 0;
  const running = rows.filter(row => row.running).length;
  const pending = rows.filter(row => row.pendingInteraction).length;
  const tagOptions = useMemo(() => allTags(tagsMap), [tagsMap]);
  const filtering = bookmarkOnly || selectedTag !== null;
  const filteredRows = useMemo(
    () =>
      rows.filter(row => {
        if (bookmarkOnly && !bookmarks.has(row.sessionId)) {
          return false;
        }
        if (selectedTag) {
          const rowTags = tagsMap[row.sessionId];
          if (!rowTags || !rowTags.includes(selectedTag)) {
            return false;
          }
        }
        return true;
      }),
    [rows, bookmarks, bookmarkOnly, selectedTag, tagsMap],
  );
  const clearFilters = () => {
    setBookmarkOnly(false);
    setSelectedTag(null);
  };
  const actionBookmarked = actionRow
    ? bookmarks.has(actionRow.sessionId)
    : false;
  const tagTargetTags = tagTarget
    ? tagsMap[tagTarget.sessionId] ?? []
    : [];

  const actionButton = (
    label: string,
    kind: string | null,
    onPress: () => void,
    tone: 'default' | 'danger' = 'default',
  ) => (
    <Pressable
      key={label}
      style={({ pressed }) => [styles.actionButton, pressed ? styles.rowPressed : null]}
      disabled={actionBusy !== null}
      onPress={onPress}
    >
      <Text
        style={[
          styles.actionLabel,
          tone === 'danger' ? { color: colors.danger } : null,
        ]}
      >
        {kind !== null && actionBusy === kind ? t('screens.sessionsscreen.14', { v0: label }) : label}
      </Text>
    </Pressable>
  );

  return (
    <View style={[styles.flex, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <View style={styles.flex}>
          <Text style={styles.title}>{t('screens.chatscreen.4')}</Text>
          <Text style={styles.subtitle} numberOfLines={1}>
            {active?.hostName ?? t('screens.sessionsscreen.15')} · {active?.instanceId ?? ''} ·{' '}
            {eventsConnected ? t('screens.sessionsscreen.16') : t('screens.sessionsscreen.17')}
          </Text>
        </View>
        <GhostButton
          label={searchOpen ? t('screens.sessionsscreen.18') : t('screens.modelmetascreen.38')}
          onPress={() => {
            setSearchOpen(value => !value);
            if (searchOpen) {
              setSearchQuery('');
            }
          }}
        />
        <GhostButton
          label={t('screens.sessionsscreen.19')}
          onPress={() => navigation.navigate('Settings')}
        />
      </View>

      <View style={styles.toolbar}>
        <View style={styles.segment}>
          <Pressable
            style={[styles.segmentItem, view === 'active' ? styles.segmentActive : null]}
            onPress={() => setView('active')}
          >
            <Text
              style={[
                styles.segmentText,
                view === 'active' ? styles.segmentTextActive : null,
              ]}
            >
              {t('screens.sessionsscreen.20')} </Text>
          </Pressable>
          <Pressable
            style={[styles.segmentItem, view === 'archived' ? styles.segmentActive : null]}
            onPress={() => setView('archived')}
          >
            <Text
              style={[
                styles.segmentText,
                view === 'archived' ? styles.segmentTextActive : null,
              ]}
            >
              {t('screens.sessionsscreen.21')} </Text>
          </Pressable>
        </View>
        <View style={styles.toolbarActions}>
          <GhostButton
            label={loading ? t('screens.agentpresetsscreen.14') : t('screens.agentpresetsscreen.15')}
            onPress={() => void refresh(false, true)}
            disabled={loading}
          />
          <GhostButton
            label={t('screens.sessionsscreen.22')}
            onPress={() => setWorkspaceOpen(true)}
          />
        </View>
      </View>

      {searchOpen ? (
        <View style={styles.searchBar}>
          <TextInput
            style={styles.searchInput}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t('screens.sessionsscreen.23')}
            placeholderTextColor={colors.faint}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            returnKeyType="search"
          />
          {searchLoading ? (
            <ActivityIndicator color={colors.accent} size="small" />
          ) : null}
          {searchQuery ? (
            <GhostButton label={t('screens.filesscreen.31')} onPress={() => setSearchQuery('')} />
          ) : null}
        </View>
      ) : null}

      {!searching ? (
        <View style={styles.filterBar}>
          <View style={styles.filterRow}>
            <Pressable
              testID="bookmark-only-toggle"
              accessibilityRole="button"
              accessibilityState={{ selected: bookmarkOnly }}
              style={[
                styles.filterChip,
                bookmarkOnly ? styles.filterChipActive : null,
              ]}
              onPress={() => setBookmarkOnly(value => !value)}
            >
              <Text
                style={[
                  styles.filterChipText,
                  bookmarkOnly ? styles.filterChipTextActive : null,
                ]}
              >
                {t('screens.sessionsscreen.24')} </Text>
            </Pressable>
            <Text style={styles.filterCount}>{t('screens.sessionsscreen.25')} {bookmarks.size}</Text>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tagFilterRow}
          >
            <Pressable
              testID="tag-filter-all"
              accessibilityRole="button"
              accessibilityState={{ selected: selectedTag === null }}
              style={[
                styles.filterChip,
                selectedTag === null ? styles.filterChipActive : null,
              ]}
              onPress={() => setSelectedTag(null)}
            >
              <Text
                style={[
                  styles.filterChipText,
                  selectedTag === null ? styles.filterChipTextActive : null,
                ]}
              >
                {t('screens.sessionsscreen.26')} </Text>
            </Pressable>
            {tagOptions.map(tag => {
              const selected = selectedTag === tag;
              return (
                <Pressable
                  key={tag}
                  testID={`tag-filter-${tag}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={[
                    styles.filterChip,
                    selected ? styles.filterChipActive : null,
                  ]}
                  onPress={() => setSelectedTag(selected ? null : tag)}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      selected ? styles.filterChipTextActive : null,
                    ]}
                  >
                    {tag}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {!searching ? (
        <View style={styles.toolbarTextRow}>
          <Text style={styles.toolbarText}>
            {view === 'active' ? t('screens.sessionsscreen.27', { v0: rows.length }) : t('screens.sessionsscreen.28', { v0: rows.length })}
            {view === 'active' && running ? t('screens.sessionsscreen.29', { v0: running }) : ''}
            {view === 'active' && pending ? t('screens.sessionsscreen.30', { v0: pending }) : ''}
            {stale ? t('screens.sessionsscreen.31') : ''}
          </Text>
          {view === 'archived' && rows.length > 0 ? (
            <GhostButton
              label={clearingArchived ? t('screens.sessionsscreen.32') : t('screens.sessionsscreen.33')}
              tone="danger"
              onPress={confirmClearArchived}
              disabled={clearingArchived}
            />
          ) : null}
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <GhostButton label={t('components.localimage.5')} onPress={() => void refresh()} />
        </View>
      ) : null}
      {notice ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{notice}</Text>
          <GhostButton label={t('screens.agentpresetsscreen.20')} onPress={() => setNotice(null)} />
        </View>
      ) : null}

      {searchError ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{searchError}</Text>
        </View>
      ) : null}

      {searching ? (
        <FlatList
          data={searchResults ?? []}
          keyExtractor={item => item.sessionId}
          renderItem={renderSearchRow}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: insets.bottom + 24 },
          ]}
          ListEmptyComponent={
            searchLoading ? (
              <ActivityIndicator
                color={colors.accent}
                style={styles.loading}
                size="large"
              />
            ) : (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>{t('screens.sessionsscreen.34')}</Text>
                <Text style={styles.emptyHint}>
                  {t('screens.sessionsscreen.35')} </Text>
              </View>
            )
          }
          ItemSeparatorComponent={() => <View style={styles.separator} />}
        />
      ) : (
        <FlatList
          data={filteredRows}
          keyExtractor={item => item.sessionId}
          renderItem={renderRow}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: insets.bottom + 24 },
          ]}
          refreshing={loading}
          onRefresh={() => void refresh(false, true)}
          ListEmptyComponent={
            loading ? (
              <ActivityIndicator
                color={colors.accent}
                style={styles.loading}
                size="large"
              />
            ) : filtering && rows.length > 0 ? (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>{t('screens.sessionsscreen.34')}</Text>
                <Text style={styles.emptyHint}>
                  {t('screens.sessionsscreen.36')} </Text>
                <GhostButton
                  label={t('screens.filesscreen.39')}
                  onPress={clearFilters}
                  style={styles.clearFilterButton}
                />
              </View>
            ) : (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>
                  {view === 'archived' ? t('screens.sessionsscreen.37') : t('screens.sessionsscreen.38')}
                </Text>
                <Text style={styles.emptyHint}>
                  {view === 'archived'
                    ? t('screens.sessionsscreen.39')
                    : t('screens.sessionsscreen.40')}
                </Text>
              </View>
            )
          }
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          ListFooterComponent={
            hasMore ? (
              <GhostButton
                label={loadingMore ? t('screens.schedulesscreen.73') : t('screens.sessionsscreen.41')}
                onPress={() => void loadMore()}
                disabled={loadingMore}
                style={styles.loadMore}
              />
            ) : undefined
          }
        />
      )}

      <Modal
        visible={workspaceOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setWorkspaceOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={styles.modalBackdropFill}
            onPress={() => setWorkspaceOpen(false)}
          />
          <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>{t('screens.sessionsscreen.42')}</Text>
              <GhostButton
                label={t('components.attachmentimage.4')}
                onPress={() => setWorkspaceOpen(false)}
              />
            </View>
            {workspaceError ? (
              <Text style={styles.errorText}>{workspaceError}</Text>
            ) : null}
            {workspaceLoading ? (
              <ActivityIndicator
                color={colors.accent}
                style={styles.loading}
                size="large"
              />
            ) : workspaces.length === 0 ? (
              <Text style={styles.emptyHint}>
                {t('screens.sessionsscreen.43')} </Text>
            ) : (
              <FlatList
                data={workspaces}
                keyExtractor={item => item.workspaceId}
                renderItem={({ item }) => {
                  const label =
                    item.title || item.name || item.path || item.workspaceId;
                  return (
                    <Pressable
                      style={styles.workspaceRow}
                      onPress={() => void createSession(item.workspaceId)}
                      disabled={creatingId !== null}
                    >
                      <Text style={styles.workspaceName} numberOfLines={1}>
                        {label}
                      </Text>
                      {item.path ? (
                        <Text style={styles.workspacePath} numberOfLines={1}>
                          {item.path}
                        </Text>
                      ) : null}
                      {creatingId === item.workspaceId ? (
                        <ActivityIndicator color={colors.accent} size="small" />
                      ) : null}
                    </Pressable>
                  );
                }}
                ItemSeparatorComponent={() => (
                  <View style={styles.separator} />
                )}
              />
            )}
            <View style={styles.workspaceFooter}>
              <GhostButton
                label={t('screens.sessionsscreen.44')}
                onPress={() => {
                  setWorkspaceOpen(false);
                  navigation.navigate('Workspaces');
                }}
              />
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={actionRow !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setActionRow(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={styles.modalBackdropFill}
            onPress={() => setActionRow(null)}
          />
          <View
            style={[styles.actionSheet, { paddingBottom: insets.bottom + 14 }]}
          >
            <Text style={styles.sheetTitle} numberOfLines={1}>
              {actionRow?.title || t('screens.sessionsscreen.45')}
            </Text>
            {actionError ? (
              <Text style={[styles.errorText, styles.actionError]}>
                {actionError}
              </Text>
            ) : null}
            {actionRow ? (
              <ScrollView>
                {actionButton(t('screens.filesscreen.14'), 'rename', () => openRename(actionRow))}
                {view === 'active' && !actionRow.pinned
                  ? actionButton(t('screens.sessionsscreen.46'), 'pin', () => void runAction(actionRow, 'pin'))
                  : null}
                {view === 'active' && actionRow.pinned
                  ? actionButton(t('screens.sessionsscreen.47'), 'unpin', () =>
                      void runAction(actionRow, 'unpin'),
                    )
                  : null}
                {view === 'active'
                  ? actionButton(
                      t('screens.sessionsscreen.48'),
                      'archive',
                      () => void runAction(actionRow, 'archive'),
                      'danger',
                    )
                  : actionButton(t('screens.sessionsscreen.49'), 'unarchive', () =>
                      void runAction(actionRow, 'unarchive'),
                    )}
                {actionButton(t('screens.sessionsscreen.50'), 'fork', () => void runFork(actionRow))}
                {actionButton(t('screens.sessionsscreen.51'), 'move', () =>
                  openMove(actionRow),
                )}
                {actionButton(
                  actionBookmarked ? t('screens.sessionsscreen.52') : t('screens.sessionsscreen.53'),
                  null,
                  () => toggleBookmarkFor(actionRow),
                )}
                {actionButton(t('screens.sessionsscreen.54'), null, () =>
                  openTagEditor(actionRow),
                )}
                {actionButton(t('screens.agentpresetsscreen.8'), null, () => setActionRow(null))}
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>

      <Modal
        visible={renameRow !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setRenameRow(null)}
      >
        <View style={styles.renameBackdrop}>
          <View style={styles.renameCard}>
            <Text style={styles.sheetTitle}>{t('screens.sessionsscreen.55')}</Text>
            <TextInput
              style={styles.renameInput}
              value={renameText}
              onChangeText={text => {
                setRenameText(text);
                setRenameError(null);
              }}
              placeholder={t('screens.sessionsscreen.56')}
              placeholderTextColor={colors.faint}
              autoFocus
              editable={!renameBusy}
              onSubmitEditing={() => void saveRename()}
            />
            {renameError ? (
              <Text style={styles.errorText}>{renameError}</Text>
            ) : null}
            <View style={styles.renameActions}>
              <GhostButton
                label={t('screens.agentpresetsscreen.8')}
                onPress={() => setRenameRow(null)}
                disabled={renameBusy}
              />
              <PrimaryButton
                label={t('screens.artifactsscreen.38')}
                busy={renameBusy}
                onPress={() => void saveRename()}
                style={styles.renameSave}
              />
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={moveRow !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!moveBusy) {
            setMoveRow(null);
          }
        }}
      >
        <View style={styles.renameBackdrop}>
          <View style={styles.renameCard}>
            <Text style={styles.sheetTitle}>{t('screens.sessionsscreen.51')}</Text>
            <Text style={styles.moveHint} numberOfLines={1}>
              {moveRow?.title || moveRow?.sessionId || ''}
            </Text>
            {moveError ? (
              <Text style={styles.errorText}>{moveError}</Text>
            ) : null}
            {moveLoading ? (
              <View style={styles.moveLoading}>
                <ActivityIndicator color={colors.accent} />
                <Text style={styles.moveHint}>{t('screens.sessionsscreen.57')}</Text>
              </View>
            ) : moveWorkspaces.length === 0 ? (
              <Text style={styles.moveHint}>
                {t('screens.sessionsscreen.58')} </Text>
            ) : (
              <ScrollView style={styles.moveList}>
                {moveWorkspaces.map(workspace => {
                  const current =
                    moveRow?.workspaceId === workspace.workspaceId;
                  const busy = moveBusy === workspace.workspaceId;
                  return (
                    <Pressable
                      key={workspace.workspaceId}
                      disabled={current || moveBusy !== null}
                      onPress={() => void moveToWorkspace(workspace.workspaceId)}
                      style={({ pressed }) => [
                        styles.moveItem,
                        pressed && !current ? styles.rowPressed : null,
                        current ? styles.moveItemCurrent : null,
                      ]}
                    >
                      <View style={styles.moveItemMain}>
                        <Text style={styles.moveItemTitle} numberOfLines={1}>
                          {(workspace.title ||
                            workspace.name ||
                            workspace.path ||
                            workspace.workspaceId
                          ).trim()}
                        </Text>
                        <Text style={styles.moveItemPath} numberOfLines={1}>
                          {workspace.path || workspace.workspaceId}
                        </Text>
                      </View>
                      {current ? (
                        <Text style={styles.moveCurrent}>{t('screens.sessionsscreen.59')}</Text>
                      ) : busy ? (
                        <Text style={styles.moveCurrent}>{t('screens.sessionsscreen.60')}</Text>
                      ) : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
            <View style={styles.renameActions}>
              <GhostButton
                label={t('screens.agentpresetsscreen.8')}
                onPress={() => setMoveRow(null)}
                disabled={moveBusy !== null}
              />
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={tagTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={closeTagEditor}
      >
        <View style={styles.renameBackdrop}>
          <View style={styles.renameCard}>
            <Text style={styles.sheetTitle}>{t('screens.sessionsscreen.61')}</Text>
            <Text style={styles.moveHint} numberOfLines={1}>
              {tagTarget?.title || tagTarget?.sessionId || ''}
            </Text>
            {tagError ? (
              <Text style={styles.tagErrorText}>{tagError}</Text>
            ) : null}
            <View style={styles.tagChipRow}>
              {tagTargetTags.length > 0 ? (
                tagTargetTags.map(tag => (
                  <Pressable
                    key={tag}
                    testID={`remove-tag-${tag}`}
                    accessibilityRole="button"
                    accessibilityLabel={t('screens.sessionsscreen.62', { v0: tag })}
                    style={styles.tagChip}
                    onPress={() => removeTagFromTarget(tag)}
                  >
                    <Text style={styles.tagChipText}>{tag}</Text>
                    <Text style={styles.tagChipRemove}>×</Text>
                  </Pressable>
                ))
              ) : (
                <Text style={styles.moveHint}>{t('screens.sessionsscreen.63')}</Text>
              )}
            </View>
            <View style={styles.tagInputRow}>
              <TextInput
                style={[styles.renameInput, styles.tagInput]}
                value={tagInput}
                onChangeText={text => {
                  setTagInput(text);
                  setTagError(null);
                }}
                placeholder={t('screens.sessionsscreen.64')}
                placeholderTextColor={colors.faint}
                maxLength={MAX_TAG_LENGTH}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={addTagToTarget}
              />
              <PrimaryButton
                label={t('screens.sessionsscreen.65')}
                disabled={tagInput.trim().length === 0}
                onPress={addTagToTarget}
                style={styles.tagAddButton}
              />
            </View>
            <View style={styles.renameActions}>
              <GhostButton label={t('components.attachmentimage.4')} onPress={closeTagEditor} />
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
    flex: 1,
    backgroundColor: colors.bg,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
  },
  title: {
    color: colors.text,
    fontSize: 24,
    fontWeight: '800',
  },
  subtitle: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 2,
  },
  toolbar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  segment: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    padding: 2,
  },
  segmentItem: {
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  segmentActive: {
    backgroundColor: colors.accentSoft,
  },
  segmentText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
  },
  segmentTextActive: {
    color: colors.accent,
  },
  toolbarActions: {
    flexDirection: 'row',
    gap: 8,
  },
  toolbarTextRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  toolbarText: {
    color: colors.muted,
    flex: 1,
    fontSize: 12,
  },
  searchBar: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  searchInput: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    flex: 1,
    fontSize: 13,
    minHeight: 38,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  filterBar: {
    paddingBottom: 6,
    paddingHorizontal: 16,
  },
  filterRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    marginBottom: 6,
  },
  filterChip: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  filterChipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  filterChipText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '500',
  },
  filterChipTextActive: {
    color: colors.accent,
    fontWeight: '700',
  },
  filterCount: {
    color: colors.muted,
    fontSize: 11,
  },
  tagFilterRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    paddingRight: 4,
  },
  errorBox: {
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    marginHorizontal: 16,
    marginVertical: 4,
    padding: 10,
  },
  errorText: {
    color: colors.danger,
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },
  noticeBox: {
    alignItems: 'center',
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    marginHorizontal: 16,
    marginVertical: 4,
    padding: 10,
  },
  noticeText: {
    color: colors.accent,
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  row: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: 8,
    padding: 14,
  },
  rowPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  rowTop: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  rowTitle: {
    color: colors.text,
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
  },
  unreadDot: {
    borderRadius: radius.pill,
    height: 8,
    width: 8,
  },
  unreadDotSuccess: {
    backgroundColor: colors.accent,
  },
  unreadDotFailure: {
    backgroundColor: colors.danger,
  },
  readPosition: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 6,
  },
  readError: {
    color: colors.danger,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 4,
  },
  moreButton: {
    alignItems: 'center',
    height: 26,
    justifyContent: 'center',
    width: 30,
  },
  moreText: {
    color: colors.muted,
    fontSize: 20,
    fontWeight: '700',
    lineHeight: 22,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  badge: {
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  tagRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  tagOverflow: {
    color: colors.muted,
    fontSize: 11,
  },
  rowSubtitle: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
  },
  rowCwd: {
    color: colors.faint,
    fontSize: 11,
    marginTop: 6,
  },
  searchSnippet: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
  },
  separator: {
    height: 1,
    backgroundColor: colors.border,
  },
  loadMore: {
    marginBottom: 16,
    marginTop: 8,
  },
  loading: {
    paddingVertical: 48,
  },
  empty: {
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 64,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  emptyHint: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 20,
    marginTop: 8,
    textAlign: 'center',
  },
  clearFilterButton: {
    marginTop: 12,
  },
  modalBackdrop: {
    backgroundColor: 'rgba(0,0,0,0.55)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalBackdropFill: {
    flex: 1,
  },
  sheet: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderWidth: 1,
    maxHeight: '72%',
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  sheetHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sheetTitle: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
  },
  workspaceRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 14,
  },
  workspaceName: {
    color: colors.text,
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  workspacePath: {
    color: colors.faint,
    flex: 1.2,
    fontSize: 11,
  },
  workspaceFooter: {
    alignItems: 'center',
    paddingTop: 12,
  },
  actionSheet: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderWidth: 1,
    maxHeight: '72%',
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  actionButton: {
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: 14,
  },
  actionLabel: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '500',
  },
  actionError: {
    marginBottom: 8,
  },
  renameBackdrop: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  renameCard: {
    alignSelf: 'stretch',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: 18,
  },
  renameInput: {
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
  renameActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'flex-end',
    marginTop: 16,
  },
  renameSave: {
    minHeight: 36,
    paddingHorizontal: 18,
  },
  moveHint: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 6,
  },
  moveLoading: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 16,
  },
  moveList: {
    marginTop: 10,
    maxHeight: 300,
  },
  moveItem: {
    alignItems: 'center',
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 12,
  },
  moveItemCurrent: {
    opacity: 0.6,
  },
  moveItemMain: {
    flex: 1,
  },
  moveItemTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  moveItemPath: {
    color: colors.faint,
    fontSize: 11,
    marginTop: 2,
  },
  moveCurrent: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '700',
  },
  tagChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
  },
  tagChip: {
    alignItems: 'center',
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  tagChipText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  tagChipRemove: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  tagInputRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  tagInput: {
    flex: 1,
    marginTop: 0,
  },
  tagAddButton: {
    minHeight: 38,
    paddingHorizontal: 14,
  },
  tagErrorText: {
    color: colors.danger,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
  },
});
};
