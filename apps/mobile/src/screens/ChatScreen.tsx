import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  Clipboard,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { launchImageLibrary } from 'react-native-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { createSseFrameDecoder } from '../core/sseFrame';
import { openSse, type SseSubscription } from '../api/sse';
import { ApiError } from '../api/client';
import { errorText } from '../core/errors';
import { parseModelOptions } from '../core/modelOptions';
import {
  appendReferenceToken,
  fileReferenceToken,
  normalizeMentionQuery,
  sessionReferenceToken,
} from '../core/mention';
import { AttachmentImage } from '../components/AttachmentImage';
import {
  ActionCardView,
  actionCardSuccessNotice,
} from '../components/ActionCardView';
import { Markdown } from '../components/Markdown';
import { QuestionCardView } from '../components/QuestionCardView';
import { GhostButton, PrimaryButton } from '../components/ui';
import type { RootStackParamList } from '../navigation/types';
import { useApp } from '../state/AppContext';
import {
  loadOutbox,
  saveOutbox,
  type OutboxEntry,
} from '../storage/outboxStore';
import { useSessionDraft } from './chat/useSessionDraft';
import {
  addTemplate,
  readPromptTemplates,
  removeTemplate,
  templateTitleFromText,
  writePromptTemplates,
  type PromptTemplate,
} from '../storage/promptTemplates';
import type {
  ActionCardView as ActionCardViewModel,
  AnswerSource,
  ApprovalCard,
  CommandItem,
  FileReferenceItem,
  GoalInfo,
  MessageBlock,
  MessageItem,
  OutgoingImage,
  QueueItem,
  QuestionCard,
  SessionChangeFile,
  SessionModelsBody,
  SessionModelsGroup,
  SessionModelsModel,
  SessionModelsOptionChoice,
  SessionModelsOptionRow,
  SessionReferenceItem,
  SessionDetail,
  StopSummary,
  TurnStep,
} from '../types/api';
import { useTheme, useThemedStyles } from '../theme';
import {
  asRecord,
  chatRowsOf,
  formatTime,
  goalActionErrorText,
  goalPhaseLabel,
  isGoalConflict,
  isRetryableOutboxError,
  liveStepLabel,
  messageText,
  normalizeImageMediaType,
  oldestSeqOf,
  planModeErrorText,
  questionReplyOf,
  queueItemText,
  readActionCards,
  readGoal,
  readPlanMode,
  saveBodyErrorText,
  stepKey,
  stringField,
  turnProcessOf,
  type ChatItem,
  type ChatRow,
  type InsightKind,
  type JobEntry,
  type LiveStepEntry,
  type PlanModeState,
  type ProcessState,
  type StepDetailState,
} from './chat/chatModel';
import { createChatStyles } from './chat/styles';
import { ChatMenuModal } from './chat/modals/ChatMenuModal';
import { GoalEditModal } from './chat/modals/GoalEditModal';
import { InsightModal } from './chat/modals/InsightModal';
import { JobsModal } from './chat/modals/JobsModal';
import { LongEditorModal } from './chat/modals/LongEditorModal';
import { MentionModal } from './chat/modals/MentionModal';
import { MessageActionModal } from './chat/modals/MessageActionModal';
import {
  ModelPickerModal,
  type ModelPickerStage,
} from './chat/modals/ModelPickerModal';
import { ProcessModal } from './chat/modals/ProcessModal';
import { RenameModal } from './chat/modals/RenameModal';
import { SaveBodyModal } from './chat/modals/SaveBodyModal';
import { TemplatesModal } from './chat/modals/TemplatesModal';
import { GoalCreateModal } from './components/goal/GoalCreateModal';
import { PlanModeSwitch } from './components/goal/PlanModeSwitch';
import { TurnErrorNotice } from './chat/modals/TurnErrorNotice';
import { useI18n } from '../i18n';

function ToolBlock({ block }: { block: MessageBlock }) {
  const { t } = useI18n();
  const styles = useThemedStyles(createChatStyles);

  const [expanded, setExpanded] = useState(false);
  const name = stringField(block, 'name') || 'tool';
  const state = stringField(block, 'state');
  const argsRaw = stringField(block, 'argsRaw');
  const output = stringField(block, 'output');
  const argsPreview = argsRaw
    ? argsRaw.length > 140
      ? `${argsRaw.slice(0, 140)}…`
      : argsRaw
    : '';
  const outputPreview = output
    ? output.length > 260
      ? `${output.slice(0, 260)}…`
      : output
    : '';
  return (
    <Pressable
      style={styles.toolCard}
      onPress={() => setExpanded(value => !value)}
      disabled={!argsRaw && !output}
    >
      <View style={styles.toolHeader}>
        <Text style={styles.toolName} numberOfLines={1}>
          {t('screens.chatscreen.1')} {name}
        </Text>
        {state ? (
          <Text style={styles.toolState} numberOfLines={1}>
            {state}
          </Text>
        ) : null}
      </View>
      {argsPreview ? (
        <Text
          style={styles.toolBody}
          numberOfLines={expanded ? undefined : 2}
          selectable
        >
          {expanded ? argsRaw : argsPreview}
        </Text>
      ) : null}
      {outputPreview ? (
        <Text
          style={styles.toolOutput}
          numberOfLines={expanded ? undefined : 3}
          selectable
        >
          {expanded ? output : outputPreview}
        </Text>
      ) : null}
      {argsRaw || output ? (
        <Text style={styles.toolToggle}>
          {expanded ? t('screens.chatscreen.2') : t('screens.chatscreen.3')}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function ChatScreen() {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createChatStyles);

  const { client, active } = useApp();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'Chat'>>();
  const { sessionId, title, atSeq, draft } = route.params;
  const requestedAtSeq =
    typeof atSeq === 'number' && Number.isInteger(atSeq) && atSeq >= 0
      ? atSeq
      : null;
  const insets = useSafeAreaInsets();

  const [headerTitle, setHeaderTitle] = useState(title || t('screens.chatscreen.4'));
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [sessionInfo, setSessionInfo] = useState<SessionDetail | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameText, setRenameText] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [forking, setForking] = useState(false);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [streamText, setStreamText] = useState('');
  const [input, setInput] = useState('');
  const [longEditorOpen, setLongEditorOpen] = useState(false);
  const [longEditorText, setLongEditorText] = useState('');
  const [longEditorSelection, setLongEditorSelection] = useState<
    { start: number; end: number } | undefined
  >(undefined);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approvals, setApprovals] = useState<ApprovalCard[]>([]);
  const [questions, setQuestions] = useState<QuestionCard[]>([]);
  const [approvalBusy, setApprovalBusy] = useState<string | null>(null);
  const [approvalErrors, setApprovalErrors] = useState<Record<string, string>>({});
  const [stopping, setStopping] = useState(false);
  const [models, setModels] = useState<SessionModelsBody | null>(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [pickerStage, setPickerStage] = useState<ModelPickerStage | null>(null);
  const [selectedEffort, setSelectedEffort] = useState<string | undefined>(
    undefined,
  );
  const [modelBusy, setModelBusy] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [optionBusy, setOptionBusy] = useState<string | null>(null);
  const [optionError, setOptionError] = useState<string | null>(null);
  const [commands, setCommands] = useState<CommandItem[]>([]);
  const [liveSteps, setLiveSteps] = useState<LiveStepEntry[]>([]);
  const [jobs, setJobs] = useState<JobEntry[]>([]);
  const [turnActive, setTurnActive] = useState(false);
  const [sendMode, setSendMode] = useState<'queue' | 'steer'>('queue');
  const [hasOlder, setHasOlder] = useState(false);
  const [oldestSeq, setOldestSeq] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [highlightSeq, setHighlightSeq] = useState<number | null>(null);
  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [queueBusy, setQueueBusy] = useState<string | null>(null);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [editingQueueId, setEditingQueueId] = useState<string | null>(null);
  const [queueEditText, setQueueEditText] = useState('');
  const [queueEditBusy, setQueueEditBusy] = useState(false);
  const [pendingImages, setPendingImages] = useState<OutgoingImage[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [goal, setGoal] = useState<GoalInfo | null>(null);
  const [goalBusy, setGoalBusy] = useState<string | null>(null);
  const [goalError, setGoalError] = useState<string | null>(null);
  const [goalEditOpen, setGoalEditOpen] = useState(false);
  const [goalEditText, setGoalEditText] = useState('');
  const [goalEditError, setGoalEditError] = useState<string | null>(null);
  const [goalCreateOpen, setGoalCreateOpen] = useState(false);
  const [goalCreateObjective, setGoalCreateObjective] = useState('');
  const [goalCreateRounds, setGoalCreateRounds] = useState('');
  const [goalCreateError, setGoalCreateError] = useState<string | null>(null);
  const [planMode, setPlanMode] = useState<PlanModeState | null>(null);
  const [planModeBusy, setPlanModeBusy] = useState(false);
  const [planModeError, setPlanModeError] = useState<string | null>(null);
  const [actionCards, setActionCards] = useState<ActionCardViewModel | null>(
    null,
  );
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const [jobsOpen, setJobsOpen] = useState(false);
  const [jobCancelBusy, setJobCancelBusy] = useState<string | null>(null);
  const [jobCancelError, setJobCancelError] = useState<string | null>(null);
  const [templates, setTemplates] = useState<PromptTemplate[]>([]);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templateTitle, setTemplateTitle] = useState('');
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [templatesBusy, setTemplatesBusy] = useState(false);
  const [messageAction, setMessageAction] = useState<ChatItem | null>(null);
  const [messageActionBusy, setMessageActionBusy] = useState<string | null>(null);
  const [messageActionError, setMessageActionError] = useState<string | null>(null);
  const [saveBodyOpen, setSaveBodyOpen] = useState(false);
  const [saveBodyContent, setSaveBodyContent] = useState('');
  const [saveBodyPath, setSaveBodyPath] = useState('');
  const [saveBodyFormat, setSaveBodyFormat] = useState<'markdown' | 'text'>(
    'markdown',
  );
  const [saveBodyOverwrite, setSaveBodyOverwrite] = useState(false);
  const [saveBodyBusy, setSaveBodyBusy] = useState(false);
  const [saveBodyError, setSaveBodyError] = useState<string | null>(null);
  const [insightKind, setInsightKind] = useState<InsightKind | null>(null);
  const [insightLoading, setInsightLoading] = useState(false);
  const [insightError, setInsightError] = useState<string | null>(null);
  const [insightTurn, setInsightTurn] = useState<number | null>(null);
  const [insightSources, setInsightSources] = useState<AnswerSource[]>([]);
  const [insightChanges, setInsightChanges] = useState<SessionChangeFile[]>([]);
  const [insightTruncated, setInsightTruncated] = useState(false);
  const [insightSummary, setInsightSummary] = useState<StopSummary | null>(
    null,
  );
  const [processOpen, setProcessOpen] = useState<ProcessState | null>(null);
  const [stepDetail, setStepDetail] = useState<StepDetailState | null>(null);
  const [pickingImage, setPickingImage] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionTab, setMentionTab] = useState<'file' | 'session'>('file');
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionFileItems, setMentionFileItems] = useState<FileReferenceItem[]>(
    [],
  );
  const [mentionSessionItems, setMentionSessionItems] = useState<
    SessionReferenceItem[]
  >([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const [mentionError, setMentionError] = useState<string | null>(null);
  const [mentionRetry, setMentionRetry] = useState(0);
  const mentionSeqRef = useRef(0);
  const [outboxEntries, setOutboxEntries] = useState<OutboxEntry[]>([]);
  const outboxRef = useRef<OutboxEntry[]>([]);
  const flushingOutboxRef = useRef(false);
  const insightRequestSeqRef = useRef(0);
  const lastSeqRef = useRef(0);
  const reloadRef = useRef<() => Promise<void>>(async () => undefined);
  const atSeqLoadRef = useRef(0);
  const listRef = useRef<FlatList<ChatRow>>(null);
  const messagesRef = useRef<MessageItem[]>([]);
  const atBottomRef = useRef(true);
  const templateIdCounterRef = useRef(0);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const clearRouteDraft = useCallback(() => {
    navigation.setParams({ draft: undefined });
  }, [navigation]);

  useSessionDraft({
    sessionId,
    routeDraft: draft,
    clearRouteDraft,
    input,
    setInput,
  });

  useEffect(() => {
    if (!notice) {
      return undefined;
    }
    const timer = setTimeout(() => setNotice(null), 2500);
    return () => clearTimeout(timer);
  }, [notice]);

  // 挂载时回填本地提示词模板；读取失败按「无模板」处理，不影响聊天。
  useEffect(() => {
    let alive = true;
    const hydrate = async () => {
      try {
        const saved = await readPromptTemplates();
        if (alive) {
          setTemplates(saved);
        }
      } catch {
        // 读取失败按「无模板」处理，不打断聊天。
      }
    };
    void hydrate();
    return () => {
      alive = false;
    };
  }, []);

  // 「@ 引用」候选搜索：打开/切 tab/改 query 后 300ms 防抖请求；seq+alive 丢弃过期结果。
  useEffect(() => {
    if (!mentionOpen || !client) {
      return;
    }
    const activeClient = client;
    const seq = mentionSeqRef.current + 1;
    mentionSeqRef.current = seq;
    let alive = true;
    setMentionLoading(true);
    setMentionError(null);
    const tab = mentionTab;
    const query = normalizeMentionQuery(mentionQuery);
    const timer = setTimeout(() => {
      const run = async () => {
        try {
          if (tab === 'file') {
            const body = await activeClient.fileReferences(sessionId, query);
            if (!alive || mentionSeqRef.current !== seq) return;
            setMentionFileItems(body.items);
          } else {
            const body = await activeClient.sessionReferences(sessionId, query);
            if (!alive || mentionSeqRef.current !== seq) return;
            setMentionSessionItems(body.items);
          }
          setMentionLoading(false);
        } catch (err) {
          if (!alive || mentionSeqRef.current !== seq) return;
          setMentionError(t('screens.chatscreen.5', { v0: errorText(err) }));
          setMentionLoading(false);
        }
      };
      void run();
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [mentionOpen, mentionTab, mentionQuery, mentionRetry, client, sessionId, t]);

  const openMention = useCallback(() => {
    mentionSeqRef.current += 1;
    setMentionTab('file');
    setMentionQuery('');
    setMentionFileItems([]);
    setMentionSessionItems([]);
    setMentionError(null);
    setMentionLoading(false);
    setMentionOpen(true);
  }, []);

  const closeMention = useCallback(() => {
    mentionSeqRef.current += 1;
    setMentionOpen(false);
    setMentionError(null);
    setMentionLoading(false);
  }, []);

  const applyMention = useCallback(
    (item: FileReferenceItem | SessionReferenceItem) => {
      const isFile = mentionTab === 'file';
      const token = isFile
        ? fileReferenceToken(item as FileReferenceItem)
        : sessionReferenceToken(item as SessionReferenceItem);
      const label = isFile
        ? (item as FileReferenceItem).path
        : (item as SessionReferenceItem).label;
      setInput(previous => appendReferenceToken(previous, token));
      closeMention();
      setNotice(t('screens.chatscreen.6', { v0: label }));
    },
    [mentionTab, closeMention, t],
  );

  const openTemplates = useCallback(() => {
    setChatMenuOpen(false);
    setTemplateError(null);
    setTemplateTitle('');
    setTemplatesOpen(true);
  }, []);

  const openLongEditor = useCallback(() => {
    setLongEditorText(input);
    // 打开时把光标放到末尾，长文本可直接从末尾续写。
    setLongEditorSelection({ start: input.length, end: input.length });
    setLongEditorOpen(true);
  }, [input]);

  const cancelLongEditor = useCallback(() => {
    setLongEditorOpen(false);
    setLongEditorSelection(undefined);
    setLongEditorText('');
  }, []);

  const finishLongEditor = useCallback(() => {
    setInput(longEditorText);
    setLongEditorOpen(false);
    setLongEditorSelection(undefined);
    setNotice(t('screens.chatscreen.7'));
  }, [longEditorText, t]);

  const closeTemplates = useCallback(() => {
    if (templatesBusy) {
      return;
    }
    setTemplatesOpen(false);
    setTemplateError(null);
  }, [templatesBusy]);

  const applyTemplate = useCallback((template: PromptTemplate) => {
    setInput(template.text);
    setTemplatesOpen(false);
    setTemplateError(null);
    setNotice(t('screens.chatscreen.8'));
  }, [t]);

  const saveCurrentTemplate = useCallback(async () => {
    if (templatesBusy) {
      return;
    }
    const text = input.trim();
    if (!text) {
      setTemplateError(t('screens.chatscreen.9'));
      return;
    }
    const title = templateTitle.trim() || templateTitleFromText(text);
    const existing = new Set(templates.map(item => item.id));
    const base = Date.now();
    let seq = templateIdCounterRef.current;
    let id = '';
    do {
      seq += 1;
      id = `tpl-${base}-${seq}`;
    } while (existing.has(id));
    templateIdCounterRef.current = seq;
    const next = addTemplate(templates, { id, title, text }, base);
    setTemplatesBusy(true);
    try {
      await writePromptTemplates(next);
      setTemplates(next);
      setTemplateTitle('');
      setTemplateError(null);
      setNotice(t('screens.chatscreen.10'));
    } catch (err) {
      setTemplateError(t('screens.chatscreen.11', { v0: errorText(err) }));
    } finally {
      setTemplatesBusy(false);
    }
  }, [input, templateTitle, templates, templatesBusy, t]);

  const deleteTemplate = useCallback(
    async (id: string) => {
      if (templatesBusy) {
        return;
      }
      const previous = templates;
      const next = removeTemplate(previous, id);
      setTemplates(next);
      setTemplatesBusy(true);
      try {
        await writePromptTemplates(next);
        setTemplateError(null);
      } catch (err) {
        setTemplates(previous);
        setTemplateError(t('screens.chatscreen.11', { v0: errorText(err) }));
      } finally {
        setTemplatesBusy(false);
      }
    },
    [templates, templatesBusy, t],
  );

  const loadGoal = useCallback(async () => {
    if (!client) {
      return;
    }
    try {
      const body = await client.sessionStats(sessionId);
      const projections = asRecord(body.projections) || {};
      setGoal(readGoal(projections));
      setPlanMode(readPlanMode(projections));
      setActionCards(readActionCards(projections));
    } catch {
      // 目标投影读不到时保留上一次显示，不打断聊天。
    }
  }, [client, sessionId]);

  useEffect(() => {
    void loadGoal();
    const timer = setInterval(() => void loadGoal(), 20000);
    return () => clearInterval(timer);
  }, [loadGoal]);

  useEffect(() => {
    if (!turnActive) {
      void loadGoal();
    }
  }, [turnActive, loadGoal]);

  const doGoalAction = async (
    action: 'edit' | 'pause' | 'resume' | 'complete' | 'clear',
    objective?: string,
  ) => {
    if (!client || !goal || goalBusy) {
      return;
    }
    setGoalBusy(action);
    setGoalError(null);
    if (action === 'edit') {
      setGoalEditError(null);
    }
    try {
      const ref = { id: goal.id, revision: goal.revision };
      if (action === 'complete') {
        await client.completeGoal(sessionId, ref);
      } else {
        await client.sessionGoal(sessionId, action, ref, objective);
      }
      setGoalEditOpen(false);
      setNotice(
        action === 'pause'
          ? t('screens.chatscreen.12')
          : action === 'resume'
            ? t('screens.chatscreen.13')
            : action === 'complete'
              ? t('goals.notice.completed')
              : action === 'clear'
                ? t('screens.chatscreen.14')
                : t('screens.chatscreen.15'),
      );
      await loadGoal();
    } catch (err) {
      const message = goalActionErrorText(err, t);
      if (action === 'edit') {
        setGoalEditError(message);
      } else {
        setGoalError(message);
      }
      if (isGoalConflict(err)) {
        // CAS ref 过期：刷新投影拿到最新 revision，用户可直接重试。
        await loadGoal();
      }
    } finally {
      setGoalBusy(null);
    }
  };

  const openGoalCreate = () => {
    if (goalBusy) {
      return;
    }
    setGoalCreateObjective('');
    setGoalCreateRounds('');
    setGoalCreateError(null);
    setGoalCreateOpen(true);
  };

  const saveGoalCreate = () => {
    if (!client || goalBusy) {
      return;
    }
    const objective = goalCreateObjective.trim();
    if (!objective) {
      setGoalCreateError(t('goals.error.objective'));
      return;
    }
    const roundsText = goalCreateRounds.trim();
    let maxGoalRounds: number | undefined;
    if (roundsText) {
      if (!/^[1-9]\d*$/.test(roundsText)) {
        setGoalCreateError(t('goals.error.maxRounds'));
        return;
      }
      maxGoalRounds = Number(roundsText);
      if (!Number.isSafeInteger(maxGoalRounds) || maxGoalRounds <= 0) {
        setGoalCreateError(t('goals.error.maxRounds'));
        return;
      }
    }
    void (async () => {
      if (!client || goalBusy) {
        return;
      }
      setGoalBusy('create');
      setGoalCreateError(null);
      try {
        await client.createGoal(sessionId, objective, maxGoalRounds);
        setGoalCreateOpen(false);
        setNotice(t('goals.notice.created'));
        await loadGoal();
      } catch (err) {
        setGoalCreateError(goalActionErrorText(err, t));
        if (isGoalConflict(err)) {
          await loadGoal();
        }
      } finally {
        setGoalBusy(null);
      }
    })();
  };

  const togglePlanMode = async (next: boolean) => {
    if (!client || planModeBusy) {
      return;
    }
    setPlanModeBusy(true);
    setPlanModeError(null);
    try {
      const body = await client.setPlanMode(sessionId, next);
      const nextState: PlanModeState = {
        active: typeof body.active === 'boolean' ? body.active : next,
        pending: body.pending === true,
      };
      setPlanMode(nextState);
      setNotice(
        nextState.pending
          ? t('planMode.notice.pending')
          : nextState.active
            ? t('planMode.notice.on')
            : t('planMode.notice.off'),
      );
    } catch (err) {
      setPlanModeError(planModeErrorText(err, t));
    } finally {
      setPlanModeBusy(false);
    }
  };

  const openGoalEdit = () => {
    if (!goal) {
      return;
    }
    setGoalEditText(goal.objective || '');
    setGoalEditError(null);
    setGoalEditOpen(true);
  };

  const saveGoalEdit = () => {
    const objective = goalEditText.trim();
    if (!objective) {
      setGoalEditError(t('screens.chatscreen.16'));
      return;
    }
    void doGoalAction('edit', objective);
  };

  const confirmClearGoal = () => {
    Alert.alert(t('screens.chatscreen.17'), t('screens.chatscreen.18'), [
      { text: t('screens.agentpresetsscreen.8'), style: 'cancel' },
      {
        text: t('screens.chatscreen.19'),
        style: 'destructive',
        onPress: () => void doGoalAction('clear'),
      },
    ]);
  };

  const doActionCard = async (
    cardId: string,
    verb: string,
    payload?: Record<string, unknown>,
  ) => {
    if (!client || actionBusy) {
      return;
    }
    setActionBusy(cardId);
    setActionErrors(prev => {
      if (!(cardId in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[cardId];
      return next;
    });
    try {
      const body = await client.actionCardAct(
        sessionId,
        cardId,
        verb,
        payload,
      );
      const result = body && body.result ? body.result : null;
      if (
        result &&
        (result.status === 'refused' || result.status === 'unconfirmed')
      ) {
        const fallback =
          result.status === 'refused'
            ? t('screens.chatscreen.20')
            : t('screens.chatscreen.21');
        setActionErrors(prev => ({
          ...prev,
          [cardId]: result.reason || fallback,
        }));
      } else {
        if (
          result &&
          result.status === 'settled' &&
          result.decision &&
          typeof result.decision === 'object'
        ) {
          const decision = result.decision;
          setActionCards(prev =>
            prev
              ? {
                  ...prev,
                  decisions: { ...prev.decisions, [cardId]: decision },
                }
              : prev,
          );
        }
        setNotice(actionCardSuccessNotice(verb, t));
      }
      await loadGoal();
    } catch (err) {
      setActionErrors(prev => ({ ...prev, [cardId]: errorText(err) }));
    } finally {
      setActionBusy(null);
    }
  };

  const cancelJob = async (jobId: string) => {
    if (!client || jobCancelBusy) {
      return;
    }
    setJobCancelBusy(jobId);
    setJobCancelError(null);
    try {
      await client.jobCancel(sessionId, jobId);
      setJobs(prev =>
        prev.map(job =>
          job.id === jobId
            ? { ...job, status: 'killed', finishedAt: Date.now() }
            : job,
        ),
      );
    } catch (err) {
      setJobCancelError(errorText(err));
    } finally {
      setJobCancelBusy(null);
    }
  };

  const reloadSnapshot = useCallback(async () => {
    if (!client) {
      return;
    }
    setHighlightSeq(null);
    atSeqLoadRef.current += 1;
    try {
      const body = await client.messages(sessionId, { limit: 60 });
      if (body && Array.isArray(body.items)) {
        const page = body.items;
        const firstSeq = oldestSeqOf(page);
        const current = messagesRef.current;
        const hadOlder =
          firstSeq !== null &&
          current.some(
            item => typeof item.seq === 'number' && item.seq < firstSeq,
          );
        setMessages(prev => {
          if (firstSeq === null) {
            return page;
          }
          const pageIds = new Set(page.map(item => item.id));
          const older = prev.filter(
            item =>
              typeof item.seq === 'number' &&
              item.seq < firstSeq &&
              !pageIds.has(item.id),
          );
          return older.length > 0 ? [...older, ...page] : page;
        });
        if (hadOlder) {
          const existingMin = oldestSeqOf(current);
          if (existingMin !== null) {
            setOldestSeq(prev =>
              prev === null ? existingMin : Math.min(prev, existingMin),
            );
          }
        } else {
          setHasOlder(Boolean(body.hasMore));
          setOldestSeq(
            typeof body.oldestSeq === 'number' ? body.oldestSeq : firstSeq,
          );
        }
        if (typeof body.lastSeq === 'number') {
          lastSeqRef.current = Math.max(lastSeqRef.current, body.lastSeq);
        }
        void client.markSessionRead(sessionId).catch(() => undefined);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [client, sessionId]);

  /** 载入包含 atSeq 目标消息的一窗（beforeSeq = atSeq + 1），并高亮目标。 */
  const loadAtSeqWindow = useCallback(
    async (targetSeq: number) => {
      if (!client) {
        return;
      }
      const token = ++atSeqLoadRef.current;
      setLoading(true);
      atBottomRef.current = true;
      try {
        const body = await client.messages(sessionId, {
          limit: 60,
          beforeSeq: targetSeq + 1,
        });
        if (atSeqLoadRef.current !== token) {
          return;
        }
        if (body && Array.isArray(body.items)) {
          const page = body.items;
          const firstSeq = oldestSeqOf(page);
          setMessages(page);
          setOldestSeq(
            typeof body.oldestSeq === 'number' ? body.oldestSeq : firstSeq,
          );
          setHasOlder(Boolean(body.hasMore));
          setHighlightSeq(targetSeq);
          if (typeof body.lastSeq === 'number') {
            lastSeqRef.current = Math.max(lastSeqRef.current, body.lastSeq);
          }
          client.markSessionRead(sessionId).catch(() => undefined);
          setTimeout(() => {
            listRef.current?.scrollToEnd({ animated: false });
          }, 80);
        }
      } catch (err) {
        if (atSeqLoadRef.current === token) {
          setError(errorText(err));
        }
      } finally {
        if (atSeqLoadRef.current === token) {
          setLoading(false);
        }
      }
    },
    [client, sessionId],
  );

  const loadModels = useCallback(
    async (fresh = false) => {
      if (!client) {
        return;
      }
      try {
        const body = await client.sessionModels(sessionId, { fresh });
        if (body && body.ok) {
          setModels({
            ...body,
            options: parseModelOptions(body.options),
          });
        }
      } catch {
        // 模型目录拉不到不挡聊天，只影响选择器显示。
      }
    },
    [client, sessionId],
  );

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  useEffect(() => {
    if (!client) {
      return;
    }
    let alive = true;
    void client
      .commands(sessionId)
      .then(body => {
        if (alive && Array.isArray(body.items)) {
          setCommands(body.items);
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client, sessionId]);

  useEffect(() => {
    setHeaderTitle(title || t('screens.chatscreen.4'));
  }, [title, sessionId, t]);

  useEffect(() => {
    if (!client) {
      return undefined;
    }
    let alive = true;
    void client
      .sessionDetail(sessionId)
      .then(body => {
        if (alive && body && body.session) {
          setSessionInfo(body.session);
          if (body.session.title) {
            setHeaderTitle(body.session.title);
          }
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client, sessionId]);

  const refreshSessionInfo = useCallback(async () => {
    if (!client) {
      return;
    }
    try {
      const body = await client.sessionDetail(sessionId);
      if (body && body.session) {
        setSessionInfo(body.session);
      }
    } catch {
      // 会话信息仅用于展示，拉取失败不挡聊天。
    }
  }, [client, sessionId]);

  const openRename = () => {
    setChatMenuOpen(false);
    setRenameText(headerTitle);
    setRenameError(null);
    setRenameOpen(true);
  };

  const saveRename = async () => {
    if (!client || renameBusy) {
      return;
    }
    const nextTitle = renameText.trim();
    if (!nextTitle) {
      setRenameError(t('screens.chatscreen.22'));
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    try {
      await client.renameSession(sessionId, nextTitle);
      setHeaderTitle(nextTitle);
      setSessionInfo(prev => (prev ? { ...prev, title: nextTitle } : prev));
      navigation.setParams({ sessionId, title: nextTitle });
      setRenameOpen(false);
    } catch (err) {
      setRenameError(errorText(err));
    } finally {
      setRenameBusy(false);
    }
  };

  const forkCurrent = async () => {
    if (!client || forking) {
      return;
    }
    setForking(true);
    setError(null);
    try {
      const result = await client.forkSession(sessionId);
      setChatMenuOpen(false);
      navigation.push('Chat', {
        sessionId: result.sessionId,
        title: t('screens.chatscreen.23', { v0: headerTitle }),
      });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setForking(false);
    }
  };

  const actOnQueue = async (
    item: QueueItem,
    kind: 'steer' | 'remove',
  ) => {
    if (!client || queueBusy) {
      return;
    }
    setQueueBusy(item.id);
    setQueueError(null);
    try {
      await client.queueUpdate(sessionId, item.id, { kind });
      setQueueItems(prev => prev.filter(entry => entry.id !== item.id));
      if (editingQueueId === item.id) {
        setEditingQueueId(null);
        setQueueEditText('');
      }
    } catch (err) {
      setQueueError(errorText(err));
    } finally {
      setQueueBusy(null);
    }
  };

  const startEditQueue = (item: QueueItem) => {
    setEditingQueueId(item.id);
    setQueueEditText(queueItemText(item));
    setQueueError(null);
  };

  const saveQueueEdit = async () => {
    if (!client || !editingQueueId || queueEditBusy) {
      return;
    }
    const text = queueEditText.trim();
    if (!text) {
      setQueueError(t('screens.chatscreen.24'));
      return;
    }
    setQueueEditBusy(true);
    setQueueError(null);
    try {
      await client.queueUpdate(sessionId, editingQueueId, {
        kind: 'edit',
        content: [{ type: 'text', text }],
      });
      setQueueItems(prev =>
        prev.map(entry =>
          entry.id === editingQueueId
            ? {
                ...entry,
                message: {
                  ...(entry.message ?? {}),
                  content: [{ type: 'text', text }],
                },
              }
            : entry,
        ),
      );
      setEditingQueueId(null);
      setQueueEditText('');
    } catch (err) {
      setQueueError(errorText(err));
    } finally {
      setQueueEditBusy(false);
    }
  };

  useEffect(() => {
    reloadRef.current = reloadSnapshot;
  }, [reloadSnapshot]);

  useEffect(() => {
    lastSeqRef.current = 0;
    setMessages([]);
    messagesRef.current = [];
    setHasOlder(false);
    setOldestSeq(null);
    setLoadingOlder(false);
    setLoading(true);
    setHighlightSeq(requestedAtSeq);
    atBottomRef.current = true;
    setQueueItems([]);
    setQueueBusy(null);
    setQueueError(null);
    setEditingQueueId(null);
    setQueueEditText('');
    setQueueEditBusy(false);
    setPendingImages([]);
    setPickingImage(false);
    setPickError(null);
    setStreamText('');
    setError(null);
    if (requestedAtSeq !== null) {
      loadAtSeqWindow(requestedAtSeq).catch(() => undefined);
    } else {
      void reloadSnapshot();
    }
  }, [loadAtSeqWindow, reloadSnapshot, requestedAtSeq]);

  const commitOutbox = useCallback(
    (updater: (prev: OutboxEntry[]) => OutboxEntry[]) => {
      const next = updater(outboxRef.current);
      outboxRef.current = next;
      setOutboxEntries(next);
      void saveOutbox(next);
    },
    [],
  );

  useEffect(() => {
    let alive = true;
    void loadOutbox().then(entries => {
      if (!alive) {
        return;
      }
      // 与已有内存态合并，避免加载前刚写入的条目被覆盖。
      const current = outboxRef.current;
      if (current.length === 0) {
        outboxRef.current = entries;
        setOutboxEntries(entries);
      } else {
        const ids = new Set(current.map(entry => entry.id));
        const merged = [
          ...entries.filter(entry => !ids.has(entry.id)),
          ...current,
        ];
        outboxRef.current = merged;
        setOutboxEntries(merged);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const openInsight = useCallback(
    async (kind: InsightKind, turn?: number) => {
      if (!client) {
        return;
      }
      const seq = insightRequestSeqRef.current + 1;
      insightRequestSeqRef.current = seq;
      const isCurrent = () => insightRequestSeqRef.current === seq;
      setInsightKind(kind);
      setInsightLoading(true);
      setInsightError(null);
      setInsightTurn(typeof turn === 'number' ? turn : null);
      setInsightSources([]);
      setInsightChanges([]);
      setInsightTruncated(false);
      setInsightSummary(null);
      try {
        if (kind === 'sources') {
          const res = await client.answerSources(sessionId, turn);
          if (!isCurrent()) {
            return;
          }
          setInsightTurn(res.turn);
          setInsightSources(res.sources);
        } else if (kind === 'summary') {
          const res = await client.stopSummary(sessionId, turn);
          if (!isCurrent()) {
            return;
          }
          setInsightSummary(res.summary);
          setInsightTurn(turn ?? null);
        } else {
          let resolvedTurn: number | null;
          if (typeof turn === 'number') {
            resolvedTurn = turn;
          } else {
            const outline = await client.turnOutline(sessionId, { limit: 200 });
            if (!isCurrent()) {
              return;
            }
            const last =
              outline.turns.length > 0
                ? outline.turns[outline.turns.length - 1]
                : null;
            resolvedTurn = last ? last.turn : null;
          }
          if (resolvedTurn === null) {
            return;
          }
          const targetTurn = resolvedTurn;
          const res = await client.sessionChanges(sessionId, targetTurn);
          if (!isCurrent()) {
            return;
          }
          setInsightChanges(res.files);
          setInsightTruncated(Boolean(res.truncated));
          setInsightTurn(targetTurn);
        }
      } catch (err) {
        if (isCurrent()) {
          setInsightError(errorText(err));
        }
      } finally {
        if (isCurrent()) {
          setInsightLoading(false);
        }
      }
    },
    [client, sessionId],
  );

  const closeInsight = () => {
    insightRequestSeqRef.current += 1;
    setInsightKind(null);
    setInsightLoading(false);
    setInsightError(null);
    setInsightTurn(null);
    setInsightSources([]);
    setInsightChanges([]);
    setInsightTruncated(false);
    setInsightSummary(null);
  };

  const copyInsightPlace = (place: string) => {
    Clipboard.setString(place);
    setNotice(t('screens.chatscreen.25'));
  };

  const flushOutbox = useCallback(
    async (manual = false) => {
      if (!client || !active || flushingOutboxRef.current) {
        return;
      }
      const now = Date.now();
      const candidates = outboxRef.current.filter(
        entry =>
          entry.sessionId === sessionId &&
          (!entry.instanceId || entry.instanceId === active.instanceId) &&
          entry.status === 'pending' &&
          (manual || !entry.nextAttemptAt || entry.nextAttemptAt <= now),
      );
      if (candidates.length === 0) {
        return;
      }
      flushingOutboxRef.current = true;
      try {
        for (const entry of candidates) {
          if (!outboxRef.current.some(item => item.id === entry.id)) {
            continue;
          }
          try {
            const delivery = await client.sessionDelivery(
              entry.sessionId,
              entry.clientMessageId,
            );
            if (delivery.delivered) {
              commitOutbox(prev =>
                prev.filter(item => item.id !== entry.id),
              );
              if (entry.sessionId === sessionId) {
                atBottomRef.current = true;
                void reloadRef.current();
              }
              continue;
            }
          } catch (err) {
            if (err instanceof ApiError && err.status === 404) {
              commitOutbox(prev =>
                prev.map(item =>
                  item.id === entry.id
                    ? {
                        ...item,
                        status: 'failed' as const,
                        lastError: t('screens.chatscreen.26'),
                      }
                    : item,
                ),
              );
              continue;
            }
            // 回查失败（网络等）不挡重发：交给下面的原发送流程判断。
          }
          if (!outboxRef.current.some(item => item.id === entry.id)) {
            continue;
          }
          const attempts = entry.attempts + 1;
          commitOutbox(prev =>
            prev.map(item =>
              item.id === entry.id
                ? { ...item, attempts, status: 'pending' as const, lastError: undefined }
                : item,
            ),
          );
          try {
            await client.sendMessage(
              entry.sessionId,
              entry.text,
              entry.clientMessageId,
              entry.images && entry.images.length > 0
                ? { images: entry.images }
                : {},
            );
            commitOutbox(prev => prev.filter(item => item.id !== entry.id));
            if (entry.sessionId === sessionId) {
              atBottomRef.current = true;
              void reloadRef.current();
            }
          } catch (err) {
            const retryable = isRetryableOutboxError(err);
            const nextAttemptAt = retryable
              ? Date.now() + Math.min(30000, 3000 * 2 ** Math.min(attempts - 1, 4))
              : undefined;
            commitOutbox(prev =>
              prev.map(item =>
                item.id === entry.id
                  ? {
                      ...item,
                      attempts,
                      status: retryable ? 'pending' : 'failed',
                      lastError: errorText(err),
                      ...(nextAttemptAt ? { nextAttemptAt } : {}),
                    }
                  : item,
              ),
            );
          }
        }
      } finally {
        flushingOutboxRef.current = false;
      }
    },
    [client, active, sessionId, commitOutbox, t],
  );

  useEffect(() => {
    if (!client) {
      return undefined;
    }
    const timer = setInterval(() => {
      void flushOutbox();
    }, 5000);
    return () => {
      clearInterval(timer);
    };
  }, [client, flushOutbox]);

  useEffect(() => {
    if (connected) {
      void flushOutbox();
    }
  }, [connected, flushOutbox]);

  const retryOutboxEntry = async (entry: OutboxEntry) => {
    commitOutbox(prev =>
      prev.map(item =>
        item.id === entry.id
          ? { ...item, status: 'pending', lastError: undefined, nextAttemptAt: 0 }
          : item,
      ),
    );
    await flushOutbox(true);
  };

  const discardOutboxEntry = (entry: OutboxEntry) => {
    commitOutbox(prev => prev.filter(item => item.id !== entry.id));
    if (entry.sessionId === sessionId) {
      if (!input.trim() && entry.text) {
        setInput(entry.text);
      }
      if (entry.images && entry.images.length > 0) {
        setPendingImages(prev => (prev.length > 0 ? prev : entry.images ?? []));
      }
    }
  };

  const loadOlder = useCallback(async () => {
    if (!client || loadingOlder || !hasOlder) {
      return;
    }
    const before = oldestSeq ?? oldestSeqOf(messagesRef.current);
    if (before === null) {
      return;
    }
    setLoadingOlder(true);
    setError(null);
    atBottomRef.current = false;
    try {
      const body = await client.messages(sessionId, {
        limit: 60,
        beforeSeq: before,
      });
      if (Array.isArray(body.items)) {
        setMessages(prev => {
          const seen = new Set(prev.map(item => item.id));
          const extra = body.items.filter(
            item =>
              !seen.has(item.id) &&
              (typeof item.seq !== 'number' || item.seq < before),
          );
          return extra.length > 0 ? [...extra, ...prev] : prev;
        });
        const minSeq =
          typeof body.oldestSeq === 'number'
            ? body.oldestSeq
            : oldestSeqOf(body.items);
        if (minSeq !== null) {
          setOldestSeq(prev => (prev === null ? minSeq : Math.min(prev, minSeq)));
        }
        setHasOlder(Boolean(body.hasMore));
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoadingOlder(false);
    }
  }, [client, sessionId, loadingOlder, hasOlder, oldestSeq]);

  useEffect(() => {
    if (!client) {
      return undefined;
    }
    let disposed = false;
    let subscription: SseSubscription | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const handleFrame = (frame: Record<string, any>) => {
      const type = frame.type;
      if (type === 'session/heartbeat') {
        setConnected(true);
        return;
      }
      if (type === 'session/resync-required') {
        setStreamText('');
        setLiveSteps([]);
        void reloadRef.current();
        return;
      }
      if (type === 'approval/requested' || type === 'approval/asked') {
        const card: ApprovalCard = {
          rpcId: String(frame.rpcId ?? ''),
          sessionId: String(frame.sessionId ?? sessionId),
          approvalId: String(frame.approvalId ?? ''),
          ...(typeof frame.toolName === 'string' ? { toolName: frame.toolName } : {}),
          ...(typeof frame.reason === 'string' ? { reason: frame.reason } : {}),
          ...(typeof frame.fact === 'string' ? { fact: frame.fact } : {}),
          ...(frame.factHighlight === true ? { factHighlight: true } : {}),
          ...(typeof frame.command === 'string' ? { command: frame.command } : {}),
        };
        if (card.rpcId && card.approvalId) {
          setApprovals(prev =>
            prev.some(item => item.approvalId === card.approvalId)
              ? prev
              : [...prev, card],
          );
        }
        return;
      }
      if (type === 'approval/resolved' || type === 'approval/decided') {
        const data =
          frame.data && typeof frame.data === 'object'
            ? (frame.data as Record<string, any>)
            : {};
        const approvalId = String(
          frame.approvalId ?? data.approvalId ?? data.id ?? '',
        );
        if (approvalId) {
          setApprovals(prev =>
            prev.filter(item => item.approvalId !== approvalId),
          );
        }
        return;
      }
      if (type === 'question/requested') {
        const card: QuestionCard = {
          rpcId: String(frame.rpcId ?? ''),
          sessionId: String(frame.sessionId ?? sessionId),
          questions: Array.isArray(frame.questions) ? frame.questions : [],
        };
        if (card.rpcId && card.questions.length > 0) {
          setQuestions(prev =>
            prev.some(item => item.rpcId === card.rpcId) ? prev : [...prev, card],
          );
        }
        return;
      }
      if (type === 'question/resolved') {
        const rpcId = String(frame.questionRpcId ?? frame.rpcId ?? '');
        if (rpcId) {
          setQuestions(prev => prev.filter(item => item.rpcId !== rpcId));
        }
        return;
      }
      if (type === 'session/queue') {
        setQueueItems(
          Array.isArray(frame.items) ? (frame.items as QueueItem[]) : [],
        );
        return;
      }
      if (type === 'session/jobs') {
        setJobs(Array.isArray(frame.jobs) ? (frame.jobs as JobEntry[]) : []);
        return;
      }
      if (type === 'session/live-steps') {
        const steps = Array.isArray(frame.steps)
          ? (frame.steps as LiveStepEntry[])
          : [];
        if (frame.full === true) {
          setLiveSteps(steps);
        } else {
          setLiveSteps(prev => {
            const map = new Map(prev.map(entry => [entry.key, entry]));
            for (const entry of steps) {
              if (entry && typeof entry.key === 'string') {
                map.set(entry.key, entry);
              }
            }
            return [...map.values()];
          });
        }
        if (steps.length > 0) {
          setTurnActive(true);
        }
        return;
      }
      if (type === 'session/question-reply') {
        const item = frame.item as MessageItem | undefined;
        if (item && typeof item.id === 'string') {
          setMessages(prev =>
            prev.some(entry => entry.id === item.id) ? prev : [...prev, item],
          );
        }
        return;
      }

      // 实时会话事件是内层事件本身（{type:'assistant/chunk', data, seq}）；
      // 断线回放帧可能仍带 session/event 外壳，两种形状都认。
      const event = type === 'session/event' && frame.event ? frame.event : frame;
      const eventType =
        event && typeof event.type === 'string' ? event.type : '';
      if (!eventType) {
        return;
      }
      const seq =
        typeof frame.seq === 'number'
          ? frame.seq
          : typeof event.seq === 'number'
            ? event.seq
            : null;
      if (seq !== null) {
        lastSeqRef.current = Math.max(lastSeqRef.current, seq);
      }
      if (eventType === 'assistant/chunk') {
        const data =
          event.data && typeof event.data === 'object'
            ? (event.data as Record<string, any>)
            : {};
        const chunk = (
          data.chunk && typeof data.chunk === 'object'
            ? data.chunk
            : event.chunk
        ) as Record<string, any> | undefined;
        const chunkType =
          chunk && typeof chunk.type === 'string' ? chunk.type : '';
        if (
          chunk &&
          typeof chunk.text === 'string' &&
          chunk.text &&
          (!chunkType || chunkType === 'text-delta' || chunkType === 'text')
        ) {
          setTurnActive(true);
          setStreamText(prev => prev + chunk.text);
        }
        return;
      }
      if (eventType === 'turn/start') {
        setTurnActive(true);
        return;
      }
      if (eventType === 'assistant/message') {
        setStreamText('');
        void reloadRef.current();
        return;
      }
      if (eventType === 'turn/end' || eventType === 'turn/aborted') {
        setStreamText('');
        setTurnActive(false);
        setLiveSteps([]);
        void reloadRef.current();
        return;
      }
      if (eventType === 'user/message') {
        setTurnActive(true);
        void reloadRef.current();
        return;
      }
    };

    const connect = () => {
      if (disposed || !client) {
        return;
      }
      let built;
      try {
        built = client.buildSseRequest(sessionId, lastSeqRef.current);
      } catch (err) {
        setError(errorText(err));
        return;
      }
      const decode = createSseFrameDecoder();
      subscription = openSse(built.url, built.headers, {
        onOpen: () => {
          if (!disposed) {
            setConnected(true);
            attempt = 0;
          }
        },
        onData: data => {
          if (disposed) {
            return;
          }
          try {
            const frame = decode(JSON.parse(data)) as Record<string, any>;
            handleFrame(frame);
          } catch (err) {
            console.warn('[chat] bad SSE frame', err);
          }
        },
        onClose: reason => {
          if (disposed) {
            return;
          }
          setConnected(false);
          if (reason === 'abort') {
            return;
          }
          attempt += 1;
          const delay = Math.min(5000, 1500 + attempt * 500);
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
      subscription?.close();
    };
  }, [client, sessionId]);

  const pickImage = async () => {
    if (pickingImage) {
      return;
    }
    setPickingImage(true);
    setPickError(null);
    try {
      const result = await launchImageLibrary({
        mediaType: 'photo',
        selectionLimit: 1,
        includeBase64: true,
        maxWidth: 1600,
        maxHeight: 1600,
        quality: 0.8,
      });
      if (result.didCancel) {
        return;
      }
      if (result.errorCode) {
        setPickError(result.errorMessage || result.errorCode);
        return;
      }
      const asset = result.assets?.[0];
      if (!asset || !asset.base64) {
        setPickError(t('screens.chatscreen.27'));
        return;
      }
      const mediaType = normalizeImageMediaType(asset.type, asset.fileName);
      if (!mediaType) {
        setPickError(t('screens.chatscreen.28'));
        return;
      }
      if (asset.base64.length > 6 * 1024 * 1024) {
        setPickError(t('screens.chatscreen.29'));
        return;
      }
      setPendingImages(prev => [
        ...prev,
        {
          mediaType,
          data: asset.base64 ?? '',
          name: asset.fileName || `image-${Date.now()}`,
          width: asset.width,
          height: asset.height,
        },
      ]);
    } catch (err) {
      setPickError(errorText(err));
    } finally {
      setPickingImage(false);
    }
  };

  const removePendingImage = (index: number) => {
    setPendingImages(prev => prev.filter((_, position) => position !== index));
  };

  const send = async (override?: {
    text?: string;
    images?: OutgoingImage[];
  }) => {
    const text = (override?.text !== undefined ? override.text : input).trim();
    const imagesToSend =
      override?.images !== undefined ? override.images : pendingImages;
    if ((!text && imagesToSend.length === 0) || !client || sending) {
      return;
    }
    const clientMessageId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const optimistic: MessageItem = {
      id: `local-${clientMessageId}`,
      role: 'user',
      text,
      time: Date.now(),
      clientMessageId,
      ...(imagesToSend.length > 0
        ? {
            images: imagesToSend.map(image => ({
              mediaType: image.mediaType,
              data: image.data,
              name: image.name,
              width: image.width,
              height: image.height,
            })),
          }
        : {}),
    };
    const outboxId = `ob-${clientMessageId}`;
    const outboxEntry: OutboxEntry = {
      id: outboxId,
      clientMessageId,
      sessionId,
      ...(active ? { instanceId: active.instanceId } : {}),
      text,
      ...(imagesToSend.length > 0 ? { images: imagesToSend } : {}),
      createdAt: Date.now(),
      attempts: 1,
      status: 'sending',
    };
    commitOutbox(prev => [
      ...prev.filter(entry => entry.id !== outboxId),
      outboxEntry,
    ]);
    setSending(true);
    setError(null);
    setHighlightSeq(null);
    if (override?.text === undefined) {
      setInput('');
    }
    if (override?.images === undefined) {
      setPendingImages([]);
    }
    setPickError(null);
    atBottomRef.current = true;
    const wasActive = turnActive;
    const queuedAttempt = wasActive && sendMode === 'queue';
    if (!queuedAttempt) {
      setMessages(prev => [...prev, optimistic]);
    }
    setTurnActive(true);
    try {
      await client.sendMessage(
        sessionId,
        text,
        clientMessageId,
        {
          ...(turnActive ? { mode: sendMode } : {}),
          ...(imagesToSend.length > 0 ? { images: imagesToSend } : {}),
        },
      );
      commitOutbox(prev => prev.filter(entry => entry.id !== outboxId));
    } catch (err) {
      if (!queuedAttempt) {
        setMessages(prev => prev.filter(item => item.id !== optimistic.id));
      }
      const retryable = isRetryableOutboxError(err);
      const nextAttemptAt = retryable ? Date.now() + 3000 : undefined;
      commitOutbox(prev =>
        prev.map(entry =>
          entry.id === outboxId
            ? {
                ...entry,
                status: retryable ? 'pending' : 'failed',
                lastError: errorText(err),
                ...(nextAttemptAt ? { nextAttemptAt } : {}),
              }
            : entry,
        ),
      );
      setError(errorText(err));
      if (!wasActive) {
        setTurnActive(false);
      }
    } finally {
      setSending(false);
    }
  };

  const stop = async () => {
    if (!client || stopping) {
      return;
    }
    setStopping(true);
    try {
      await client.stopSession(sessionId);
      void openInsight('summary').catch(() => undefined);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setStopping(false);
    }
  };

  const respondApproval = async (
    card: ApprovalCard,
    outcome: 'allowed-once' | 'rejected',
  ) => {
    if (!client || approvalBusy) {
      return;
    }
    setApprovalBusy(card.approvalId);
    setApprovalErrors(prev => {
      const next = { ...prev };
      delete next[card.approvalId];
      return next;
    });
    try {
      await client.respondApproval(card, outcome);
      setApprovals(prev =>
        prev.filter(item => item.approvalId !== card.approvalId),
      );
    } catch (err) {
      setApprovalErrors(prev => ({
        ...prev,
        [card.approvalId]: errorText(err),
      }));
    } finally {
      setApprovalBusy(null);
    }
  };

  const currentModelLabel = useMemo(() => {
    if (!models) {
      return t('screens.chatscreen.30');
    }
    const current = models.current;
    if (current && current.provider && current.model) {
      const group = models.groups?.find(item => item.id === current.provider);
      const model = group?.models.find(item => item.id === current.model);
      if (model) {
        const effort = current.reasoningEffort
          ? model.reasoning?.efforts?.find(item => item.id === current.reasoningEffort)
          : undefined;
        return effort ? `${model.name} · ${effort.name}` : model.name;
      }
      return `${current.provider} / ${current.model}`;
    }
    if (models.defaultModel && models.defaultModel.model) {
      return t('screens.chatscreen.31', { v0: models.defaultModel.model });
    }
    return t('screens.chatscreen.32');
  }, [models, t]);

  const openModelPicker = () => {
    setModelError(null);
    setOptionError(null);
    setPickerStage(null);
    setSelectedEffort(undefined);
    setModelPickerOpen(true);
    void loadModels(true);
  };

  const applyModel = async (
    group: SessionModelsGroup,
    model: SessionModelsModel,
    effort?: string,
  ) => {
    if (!client || modelBusy) {
      return;
    }
    setModelBusy(true);
    setModelError(null);
    try {
      await client.selectModel(sessionId, {
        provider: group.id,
        model: model.id,
        ...(effort ? { reasoningEffort: effort } : {}),
      });
      setModels(prev =>
        prev
          ? {
              ...prev,
              current: {
                provider: group.id,
                model: model.id,
                ...(effort ? { reasoningEffort: effort } : {}),
              },
            }
          : prev,
      );
      setModelPickerOpen(false);
      setPickerStage(null);
      setSelectedEffort(undefined);
      // 附加选项按当前模型所在 provider 下发，切换后刷新一次拿新渠道的行。
      void loadModels(true);
    } catch (err) {
      setModelError(errorText(err));
    } finally {
      setModelBusy(false);
    }
  };

  const applyModelOption = async (
    row: SessionModelsOptionRow,
    choice: SessionModelsOptionChoice,
  ) => {
    if (!client || optionBusy) {
      return;
    }
    setOptionBusy(`${row.id}:${choice.id}`);
    setOptionError(null);
    try {
      await client.setModelOption(
        sessionId,
        models?.current?.provider ?? '',
        row.id,
        choice.id,
      );
      setModels(prev =>
        prev
          ? {
              ...prev,
              options: (prev.options ?? []).map(item =>
                item.id === row.id ? { ...item, value: choice.id } : item,
              ),
            }
          : prev,
      );
      setNotice(t('screens.chatscreen.33', { v0: row.title, v1: choice.name }));
      await loadModels(true);
    } catch (err) {
      setOptionError(t('screens.chatscreen.34', { v0: errorText(err) }));
    } finally {
      setOptionBusy(null);
    }
  };

  const openMessageActions = (item: ChatItem) => {
    setMessageActionError(null);
    setMessageActionBusy(null);
    setMessageAction(item);
  };

  const actionMessageText = messageAction ? messageText(messageAction, t).trim() : '';

  const copyMessage = () => {
    if (!actionMessageText) {
      return;
    }
    Clipboard.setString(actionMessageText);
    setMessageAction(null);
    setNotice(t('screens.chatscreen.35'));
  };

  const quoteMessage = () => {
    if (!actionMessageText) {
      return;
    }
    const quoted = actionMessageText
      .split(/\r?\n/)
      .map(line => `> ${line}`)
      .join('\n');
    setInput(prev => `${quoted}\n\n${prev}`);
    setMessageAction(null);
    setNotice(t('screens.chatscreen.36'));
  };

  const openSaveBody = () => {
    if (!actionMessageText) {
      return;
    }
    const seq =
      typeof messageAction?.seq === 'number' ? messageAction.seq : 'draft';
    setSaveBodyContent(actionMessageText);
    setSaveBodyPath(`answer-${seq}.md`);
    setSaveBodyFormat('markdown');
    setSaveBodyOverwrite(false);
    setSaveBodyError(null);
    setSaveBodyBusy(false);
    setMessageActionError(null);
    setMessageAction(null);
    setSaveBodyOpen(true);
  };

  const saveBody = async () => {
    if (!client || saveBodyBusy) {
      return;
    }
    const targetPath = saveBodyPath.trim();
    if (!targetPath) {
      setSaveBodyError(t('screens.chatscreen.37'));
      return;
    }
    setSaveBodyBusy(true);
    setSaveBodyError(null);
    try {
      const result = await client.writeBody(
        sessionId,
        targetPath,
        saveBodyContent,
        saveBodyFormat,
        saveBodyOverwrite,
      );
      setSaveBodyOpen(false);
      setNotice(t('screens.chatscreen.38', { v0: result.path, v1: result.bytes }));
    } catch (err) {
      setSaveBodyError(saveBodyErrorText(err, t));
    } finally {
      setSaveBodyBusy(false);
    }
  };

  const resendMessage = () => {
    if (
      !messageAction ||
      messageAction.role !== 'user' ||
      !actionMessageText ||
      sending
    ) {
      return;
    }
    const text = actionMessageText;
    setMessageAction(null);
    setNotice(t('screens.chatscreen.39'));
    void send({ text, images: [] });
  };

  const branchFromMessage = async () => {
    if (!client || !messageAction || messageActionBusy) {
      return;
    }
    const seq =
      typeof messageAction.seq === 'number' ? messageAction.seq : undefined;
    if (seq === undefined) {
      setMessageActionError(t('screens.chatscreen.40'));
      return;
    }
    setMessageActionBusy('fork');
    setMessageActionError(null);
    try {
      const result = await client.forkSession(sessionId, seq);
      setMessageAction(null);
      navigation.push('Chat', {
        sessionId: result.sessionId,
        title: t('screens.chatscreen.23', { v0: headerTitle }),
      });
    } catch (err) {
      setMessageActionError(errorText(err));
    } finally {
      setMessageActionBusy(null);
    }
  };

  const openProcess = (item: ChatItem) => {
    const process = turnProcessOf(item);
    if (!process) {
      return;
    }
    setStepDetail(null);
    setProcessOpen({
      itemId: item.id,
      ...(typeof item.turn === 'number' ? { turn: item.turn } : {}),
      steps: process.steps,
      count: process.count,
      hasMoreOlder: process.hasMoreOlder,
      olderSteps: [],
      cursor: null,
      loadingMore: false,
      error: null,
    });
  };

  const closeProcess = () => {
    setProcessOpen(null);
    setStepDetail(null);
  };

  const loadOlderSteps = async () => {
    if (!client || !processOpen || processOpen.loadingMore) {
      return;
    }
    const turn = processOpen.turn;
    if (typeof turn !== 'number') {
      setProcessOpen(prev =>
        prev
          ? { ...prev, error: t('screens.chatscreen.41') }
          : prev,
      );
      return;
    }
    setProcessOpen(prev =>
      prev ? { ...prev, loadingMore: true, error: null } : prev,
    );
    try {
      let cursor = processOpen.cursor;
      if (!cursor) {
        const latest = await client.turnSteps(sessionId, {
          turn,
          limit: 24,
        });
        if (!latest.hasMore || !latest.nextCursor) {
          setProcessOpen(prev =>
            prev
              ? { ...prev, hasMoreOlder: false, loadingMore: false }
              : prev,
          );
          return;
        }
        cursor = latest.nextCursor;
      }
      const page = await client.turnSteps(sessionId, {
        turn,
        cursor,
        limit: 24,
      });
      setProcessOpen(prev => {
        if (!prev) {
          return prev;
        }
        const known = new Set(
          [...prev.olderSteps, ...prev.steps].map(stepKey),
        );
        const fresh = (Array.isArray(page.steps) ? page.steps : []).filter(
          step => !known.has(stepKey(step)),
        );
        return {
          ...prev,
          olderSteps: [...fresh, ...prev.olderSteps],
          cursor: page.nextCursor ?? null,
          hasMoreOlder: Boolean(page.hasMore && page.nextCursor),
          loadingMore: false,
        };
      });
    } catch (err) {
      setProcessOpen(prev =>
        prev
          ? { ...prev, loadingMore: false, error: errorText(err) }
          : prev,
      );
    }
  };

  const openStepDetail = async (step: TurnStep) => {
    if (!client) {
      return;
    }
    setStepDetail({
      step,
      data: null,
      loading: true,
      error: null,
    });
    try {
      const kind = step.kind === 'think' ? 'think' : 'tool';
      const body = await client.sessionStep(sessionId, {
        kind,
        ...(step.callId ? { callId: step.callId } : {}),
        ...(typeof step.index === 'number' ? { index: step.index } : {}),
        ...(typeof step.seq === 'number' ? { seq: step.seq } : {}),
        ...(typeof step.resultSeq === 'number'
          ? { resultSeq: step.resultSeq }
          : {}),
      });
      setStepDetail(prev =>
        prev && prev.step === step
          ? { ...prev, data: body.step, loading: false }
          : prev,
      );
    } catch (err) {
      setStepDetail(prev =>
        prev && prev.step === step
          ? { ...prev, error: errorText(err), loading: false }
          : prev,
      );
    }
  };

  const renderMessage = ({ item }: { item: ChatItem }) => {
    const reply = questionReplyOf(item);
    const mine = item.role === 'user' || Boolean(reply);
    const process = turnProcessOf(item);
    const blocks = Array.isArray(item.blocks) ? item.blocks : [];
    const toolBlocks = blocks.filter(block => block && block.type === 'tool-call');
    const images = Array.isArray(item.images) ? item.images : [];
    const unavailable = Array.isArray(item.unavailableImages)
      ? (item.unavailableImages as Array<Record<string, unknown>>)
      : [];
    const text = typeof item.text === 'string' ? item.text : '';
    const empty =
      !text &&
      !reply &&
      toolBlocks.length === 0 &&
      images.length === 0 &&
      unavailable.length === 0;
    const highlighted =
      typeof item.seq === 'number' &&
      highlightSeq !== null &&
      item.seq === highlightSeq;
    return (
      <View
        style={[
          styles.messageRow,
          mine ? styles.messageRowMine : styles.messageRowOther,
        ]}
      >
        <Pressable
          delayLongPress={350}
          onLongPress={() => openMessageActions(item)}
          style={[
            styles.bubble,
            mine ? styles.bubbleMine : styles.bubbleOther,
            item.outboxId ? styles.bubbleOutbox : null,
            highlighted ? styles.bubbleHighlighted : null,
          ]}
        >
          {highlighted ? (
            <View style={styles.locateBadge}>
              <Text style={styles.locateBadgeText}>{t('screens.chatscreen.42')}</Text>
            </View>
          ) : null}
          <View style={styles.roleRow}>
            <Text style={styles.roleLabel}>
              {mine ? t('screens.chatscreen.43') : item.role === 'assistant' ? 'AI' : item.role}
              {item.time ? ` · ${formatTime(item.time)}` : ''}
            </Text>
            <Pressable
              hitSlop={10}
              onPress={() => openMessageActions(item)}
              style={styles.bubbleActionButton}
            >
              <Text style={styles.bubbleActionLabel}>{t('screens.chatscreen.44')}</Text>
            </Pressable>
          </View>
          {text ? (
            mine ? (
              <Text style={styles.messageText} selectable>
                {text}
              </Text>
            ) : (
              <Markdown text={text} />
            )
          ) : null}
          {reply
            ? reply.answers.map(answer => {
                const question = reply.questions.find(
                  entry => entry.id === answer.id,
                );
                const parts = [
                  ...(Array.isArray(answer.selected) ? answer.selected : []),
                  ...(answer.custom ? [answer.custom] : []),
                ];
                return (
                  <View key={answer.id} style={styles.replyRow}>
                    <Text style={styles.replyQuestion}>
                      {question?.question || answer.id}
                    </Text>
                    <Text style={styles.replyAnswer} selectable>
                      {parts.length > 0 ? parts.join('、') : t('screens.chatscreen.45')}
                    </Text>
                  </View>
                );
              })
            : null}
          {toolBlocks.map((block, index) => (
            <ToolBlock
              key={`${item.id}-tool-${index}`}
              block={block}
            />
          ))}
          {images.map((image, index) =>
            client ? (
              <AttachmentImage
                key={
                  (typeof image.attachmentId === 'string' && image.attachmentId) ||
                  `${item.id}-img-${index}`
                }
                client={client}
                sessionId={sessionId}
                image={image}
              />
            ) : null,
          )}
          {unavailable.map((image, index) => (
            <View
              key={`${item.id}-unavailable-${index}`}
              style={styles.unavailableImage}
            >
              <Text style={styles.unavailableText}>
                {t('screens.chatscreen.46')} {typeof image.name === 'string' && image.name
                  ? `：${image.name}`
                  : ''}
              </Text>
            </View>
          ))}
          {item.outboxId ? (
            <View style={styles.outboxBox}>
              <Text style={styles.outboxStatus}>
                {item.outboxStatus === 'pending'
                  ? t('screens.chatscreen.47')
                  : t('screens.chatscreen.48', { v0: item.outboxError || t('common.unknownError') })}
              </Text>
              <View style={styles.outboxActions}>
                <GhostButton
                  label={t('components.localimage.5')}
                  onPress={() => {
                    const entry = outboxRef.current.find(
                      candidate => candidate.id === item.outboxId,
                    );
                    if (entry) {
                      void retryOutboxEntry(entry);
                    }
                  }}
                />
                <GhostButton
                  label={t('screens.agentpresetsscreen.9')}
                  tone="danger"
                  onPress={() => {
                    const entry = outboxRef.current.find(
                      candidate => candidate.id === item.outboxId,
                    );
                    if (entry) {
                      discardOutboxEntry(entry);
                    }
                  }}
                />
              </View>
            </View>
          ) : null}
          {empty ? (
            <Text style={styles.messageText}>{messageText(item, t)}</Text>
          ) : null}
          {process ? (
            <Pressable
              onPress={() => openProcess(item)}
              style={({ pressed }) => [
                styles.processChip,
                pressed ? styles.processChipPressed : null,
              ]}
            >
              <View style={styles.processChipMain}>
                <Text style={styles.processChipTitle}>
                  {t('screens.chatscreen.49')} {process.count}
                </Text>
                <Text style={styles.processChipHint}>
                  {process.steps.length > 0
                    ? t('screens.chatscreen.50', { v0: process.steps.length })
                    : t('screens.chatscreen.51')}
                  {process.hasMoreOlder ? t('screens.chatscreen.52') : ''}
                </Text>
              </View>
              <Text style={styles.processChipArrow}>{t('screens.chatscreen.53')}</Text>
            </Pressable>
          ) : null}
        </Pressable>
      </View>
    );
  };

  const renderRow = ({ item }: { item: ChatRow }) => {
    if (item.type === 'turnError') {
      return <TurnErrorNotice notice={item.notice} />;
    }
    return renderMessage({ item: item.item });
  };

  const streaming = streamText.length > 0;
  const busyState = sending || streaming;
  const footer = useMemo(
    () => (
      <View>
        {approvals.map(card => (
          <View key={card.approvalId} style={styles.approvalCard}>
            <Text style={styles.approvalTitle}>
              {t('screens.chatscreen.54')}{card.toolName ? ` · ${card.toolName}` : ''}
            </Text>
            {card.reason ? (
              <Text style={styles.approvalReason}>{card.reason}</Text>
            ) : null}
            {card.fact ? (
              <Text style={styles.approvalFact}>{card.fact}</Text>
            ) : null}
            {card.command ? (
              <Text style={styles.approvalCommand} selectable>
                {card.command}
              </Text>
            ) : null}
            {approvalErrors[card.approvalId] ? (
              <Text style={styles.approvalError}>
                {approvalErrors[card.approvalId]}
              </Text>
            ) : null}
            <View style={styles.approvalActions}>
              <GhostButton
                label={t('screens.chatscreen.55')}
                tone="danger"
                onPress={() => void respondApproval(card, 'rejected')}
                disabled={approvalBusy !== null}
              />
              <PrimaryButton
                label={t('screens.chatscreen.56')}
                onPress={() => void respondApproval(card, 'allowed-once')}
                busy={approvalBusy === card.approvalId}
                disabled={approvalBusy !== null}
                style={styles.approvalAllow}
              />
            </View>
          </View>
        ))}
        {questions.map(card =>
          client ? (
            <QuestionCardView
              key={card.rpcId}
              card={card}
              client={client}
              onResolved={rpcId =>
                setQuestions(prev => prev.filter(item => item.rpcId !== rpcId))
              }
            />
          ) : null,
        )}
        {streaming ? (
          <View style={[styles.messageRow, styles.messageRowOther]}>
            <View style={[styles.bubble, styles.bubbleOther]}>
              <Text style={styles.roleLabel}>{t('screens.chatscreen.57')}</Text>
              <Text style={styles.messageText} selectable>
                {streamText}
                <Text style={styles.cursor}>▍</Text>
              </Text>
            </View>
          </View>
        ) : sending ? (
          <View style={styles.sendingRow}>
            <ActivityIndicator color={colors.accent} size="small" />
            <Text style={styles.sendingText}>{t('screens.chatscreen.58')}</Text>
          </View>
        ) : null}
      </View>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [approvals, questions, approvalBusy, approvalErrors, streaming, sending, streamText, client],
  );

  const commandQuery =
    input.startsWith('/') && !input.slice(1).includes(' ')
      ? input.slice(1).toLowerCase()
      : null;
  const commandMatches =
    commandQuery === null
      ? []
      : commands
          .filter(item => item.name.toLowerCase().startsWith(commandQuery))
          .slice(0, 8);
  const runningJobs = jobs.filter(
    item => item.status === 'running' || item.status === 'stopping',
  ).length;
  const lastStep =
    liveSteps.length > 0 ? liveStepLabel(liveSteps[liveSteps.length - 1]) : '';
  const queuedItems = queueItems.filter(
    item => item.placement === 'queued' || !item.placement,
  );
  const visibleOutbox = outboxEntries.filter(
    entry => entry.sessionId === sessionId && entry.status !== 'sending',
  );
  const outboxItems: ChatItem[] = visibleOutbox.map(entry => ({
    id: `outbox-${entry.id}`,
    role: 'user',
    text: entry.text,
    ...(entry.images && entry.images.length > 0
      ? {
          images: entry.images.map(image => ({
            mediaType: image.mediaType,
            data: image.data,
            name: image.name,
            width: image.width,
            height: image.height,
          })),
        }
      : {}),
    time: entry.createdAt,
    outboxId: entry.id,
    outboxStatus: entry.status,
    outboxError: entry.lastError,
  }));
  const chatRows = chatRowsOf(messages, outboxItems, t);

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior="padding"
    >
      <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
        <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={() => navigation.goBack()} />
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {headerTitle}
          </Text>
          <Text style={styles.headerSub}>
            {connected ? t('screens.chatscreen.59') : t('screens.chatscreen.60')}
            {active ? ` · ${active.hostName}` : ''}
          </Text>
        </View>
        <View style={styles.headerActions}>
          <GhostButton label={t('screens.agentpresetsscreen.15')} onPress={() => void reloadSnapshot()} />
          <Pressable
            style={styles.menuButton}
            hitSlop={8}
            onPress={() => {
              setChatMenuOpen(true);
              void refreshSessionInfo();
            }}
          >
            <Text style={styles.menuButtonText}>⋯</Text>
          </Pressable>
        </View>
      </View>

      <Pressable style={styles.modelBar} onPress={openModelPicker}>
        <Text style={styles.modelBarLabel} numberOfLines={1}>
          {t('screens.chatscreen.61')}{currentModelLabel}
        </Text>
        <Text style={styles.modelBarAction}>{t('screens.chatscreen.62')}</Text>
      </Pressable>

      <PlanModeSwitch
        active={planMode?.active === true}
        pending={planMode?.pending === true}
        available={planMode !== null}
        busy={planModeBusy}
        error={planModeError}
        onToggle={next => void togglePlanMode(next)}
      />

      {goal ? (
        <View style={styles.goalCard}>
          <View style={styles.goalHeader}>
            <Text style={styles.goalLabel}>
              {t('screens.chatscreen.63')} {goalPhaseLabel(goal.phase, t)}
            </Text>
            <Text style={styles.goalMeta} numberOfLines={1}>
              {goal.roundsStarted
                ? t('screens.chatscreen.64', { v0: goal.roundsStarted })
                : ''}
              {goal.updatedAt
                ? t('screens.chatscreen.65', { v0: goal.roundsStarted ? ' · ' : '', v1: formatTime(
                    goal.updatedAt,
                  ) })
                : ''}
            </Text>
          </View>
          <Text style={styles.goalObjective} numberOfLines={3}>
            {goal.objective || t('screens.chatscreen.66')}
          </Text>
          {goalError ? (
            <Text style={styles.goalError}>{goalError}</Text>
          ) : null}
          <View style={styles.goalActions}>
            {goal.phase === 'active' ? (
              <GhostButton
                label={goalBusy === 'pause' ? t('screens.chatscreen.67') : t('screens.chatscreen.68')}
                onPress={() => void doGoalAction('pause')}
                disabled={goalBusy !== null}
              />
            ) : goal.phase === 'paused' || goal.phase === 'blocked' ? (
              <GhostButton
                label={goalBusy === 'resume' ? t('screens.chatscreen.69') : t('screens.chatscreen.70')}
                onPress={() => void doGoalAction('resume')}
                disabled={goalBusy !== null}
              />
            ) : null}
            {goal.phase !== 'complete' ? (
              <GhostButton
                label={
                  goalBusy === 'complete'
                    ? t('goals.entry.completing')
                    : t('goals.entry.complete')
                }
                tone="success"
                onPress={() => void doGoalAction('complete')}
                disabled={goalBusy !== null}
              />
            ) : (
              <GhostButton
                label={t('goals.entry.create')}
                onPress={openGoalCreate}
                disabled={goalBusy !== null}
              />
            )}
            <GhostButton
              label={t('screens.channelsscreen.20')}
              onPress={openGoalEdit}
              disabled={goalBusy !== null}
            />
            <GhostButton
              label={t('goals.entry.history')}
              onPress={() =>
                navigation.navigate('GoalHistory', {
                  sessionId,
                  title: headerTitle,
                })
              }
              disabled={goalBusy !== null}
            />
            <GhostButton
              label={goalBusy === 'clear' ? t('screens.chatscreen.71') : t('screens.chatscreen.19')}
              tone="danger"
              onPress={confirmClearGoal}
              disabled={goalBusy !== null}
            />
          </View>
        </View>
      ) : (
        <View style={styles.goalCard}>
          <View style={styles.goalHeader}>
            <Text style={styles.goalLabel}>{t('goals.entry.create')}</Text>
            <GhostButton
              label={t('goals.entry.create')}
              onPress={openGoalCreate}
              disabled={goalBusy !== null || !client}
            />
          </View>
          <Text style={styles.goalObjective} numberOfLines={2}>
            {t('goals.entry.createHint')}
          </Text>
        </View>
      )}

      {actionCards
        ? Object.values(actionCards.proposals).map(proposal => (
            <ActionCardView
              key={proposal.cardId}
              proposal={proposal}
              decision={actionCards.decisions[proposal.cardId] || null}
              busy={actionBusy === proposal.cardId}
              error={actionErrors[proposal.cardId] || null}
              onAction={(verb, payload) =>
                void doActionCard(proposal.cardId, verb, payload)
              }
            />
          ))
        : null}

      {turnActive || liveSteps.length > 0 || jobs.length > 0 ? (
        <View style={styles.activityBar}>
          {turnActive ? <Text style={styles.activityTurn}>{t('screens.chatscreen.72')}</Text> : null}
          {liveSteps.length > 0 ? (
            <Text style={styles.activityText} numberOfLines={1}>
              {t('screens.chatscreen.73')} {liveSteps.length} {t('screens.chatscreen.74')}{lastStep}
            </Text>
          ) : null}
          {jobs.length > 0 ? (
            <Pressable
              style={styles.activityJobs}
              onPress={() => {
                setJobCancelError(null);
                setJobsOpen(true);
              }}
            >
              <Text style={styles.activityText} numberOfLines={1}>
                {t('screens.chatscreen.75')} {runningJobs} {t('screens.chatscreen.76')} {jobs.length} {t('screens.artifactsscreen.22')} </Text>
              <Text style={styles.activityJobsAction}>{t('screens.chatscreen.77')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBar}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable onPress={() => setError(null)}>
            <Text style={styles.dismiss}>{t('screens.chatscreen.2')}</Text>
          </Pressable>
        </View>
      ) : null}

      {notice ? (
        <View style={styles.noticeBar}>
          <Text style={styles.noticeText}>{notice}</Text>
          <Pressable onPress={() => setNotice(null)}>
            <Text style={styles.noticeDismiss}>{t('screens.agentpresetsscreen.20')}</Text>
          </Pressable>
        </View>
      ) : null}

      <FlatList
        ref={listRef}
        style={styles.flex}
        data={chatRows}
        extraData={highlightSeq}
        keyExtractor={item => item.key}
        renderItem={renderRow}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          loading && messages.length === 0 ? (
            <ActivityIndicator
              color={colors.accent}
              size="large"
              style={styles.loading}
            />
          ) : hasOlder ? (
            <View style={styles.olderRow}>
              {loadingOlder ? (
                <ActivityIndicator color={colors.accent} size="small" />
              ) : (
                <GhostButton
                  label={t('screens.chatscreen.78')}
                  onPress={() => void loadOlder()}
                />
              )}
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          !loading ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>{t('screens.chatscreen.79')}</Text>
              <Text style={styles.emptyHint}>
                {t('screens.chatscreen.80')} </Text>
            </View>
          ) : undefined
        }
        ListFooterComponent={footer}
        scrollEventThrottle={100}
        onScroll={event => {
          const { contentOffset, contentSize, layoutMeasurement } =
            event.nativeEvent;
          atBottomRef.current =
            contentSize.height -
              (contentOffset.y + layoutMeasurement.height) <
            120;
        }}
        onContentSizeChange={() => {
          if (atBottomRef.current) {
            listRef.current?.scrollToEnd({ animated: false });
          }
        }}
        keyboardShouldPersistTaps="handled"
      />

      {queuedItems.length > 0 ? (
        <View style={styles.queueDock}>
          <Text style={styles.queueTitle}>
            {t('screens.chatscreen.81')} {queuedItems.length}
          </Text>
          {queueError ? (
            <Text style={styles.queueError}>{queueError}</Text>
          ) : null}
          {queuedItems.map(item =>
            editingQueueId === item.id ? (
              <View key={item.id} style={styles.queueEditRow}>
                <TextInput
                  style={styles.queueEditInput}
                  value={queueEditText}
                  onChangeText={setQueueEditText}
                  placeholder={t('screens.chatscreen.82')}
                  placeholderTextColor={colors.faint}
                  autoFocus
                  editable={!queueEditBusy}
                />
                <GhostButton
                  label={queueEditBusy ? t('screens.chatscreen.83') : t('screens.artifactsscreen.38')}
                  onPress={() => void saveQueueEdit()}
                  disabled={queueEditBusy}
                />
                <GhostButton
                  label={t('screens.agentpresetsscreen.8')}
                  onPress={() => {
                    setEditingQueueId(null);
                    setQueueEditText('');
                    setQueueError(null);
                  }}
                  disabled={queueEditBusy}
                />
              </View>
            ) : (
              <View key={item.id} style={styles.queueRow}>
                <Text style={styles.queueText} numberOfLines={2}>
                  {queueItemText(item) || t('screens.chatscreen.84')}
                </Text>
                <GhostButton
                  label={t('screens.chatscreen.85')}
                  onPress={() => void actOnQueue(item, 'steer')}
                  disabled={queueBusy !== null || !turnActive}
                />
                <GhostButton
                  label={t('screens.channelsscreen.20')}
                  onPress={() => startEditQueue(item)}
                  disabled={queueBusy !== null}
                />
                <GhostButton
                  label={queueBusy === item.id ? t('screens.agentpresetsscreen.29') : t('screens.chatscreen.86')}
                  tone="danger"
                  onPress={() => void actOnQueue(item, 'remove')}
                  disabled={queueBusy !== null}
                />
              </View>
            ),
          )}
        </View>
      ) : null}

      {commandMatches.length > 0 ? (
        <View style={styles.commandPanel}>
          {commandMatches.map(item => (
            <Pressable
              key={item.name}
              style={({ pressed }) => [
                styles.commandRow,
                pressed ? styles.commandRowPressed : null,
              ]}
              onPress={() => {
                setInput(
                  item.input && item.input.hint
                    ? `/${item.name} `
                    : `/${item.name}`,
                );
              }}
            >
              <Text style={styles.commandName}>/{item.name}</Text>
              <Text style={styles.commandDesc} numberOfLines={1}>
                {item.description}
                {item.input && item.input.hint ? ` · ${item.input.hint}` : ''}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {turnActive ? (
        <View style={styles.modeRow}>
          <Text style={styles.modeLabel}>{t('screens.chatscreen.87')}</Text>
          <Pressable
            style={[
              styles.modeChip,
              sendMode === 'queue' ? styles.modeChipActive : null,
            ]}
            onPress={() => setSendMode('queue')}
          >
            <Text
              style={[
                styles.modeChipText,
                sendMode === 'queue' ? styles.modeChipTextActive : null,
              ]}
            >
              {t('screens.chatscreen.88')} </Text>
          </Pressable>
          <Pressable
            style={[
              styles.modeChip,
              sendMode === 'steer' ? styles.modeChipActive : null,
            ]}
            onPress={() => setSendMode('steer')}
          >
            <Text
              style={[
                styles.modeChipText,
                sendMode === 'steer' ? styles.modeChipTextActive : null,
              ]}
            >
              {t('screens.chatscreen.89')} </Text>
          </Pressable>
        </View>
      ) : null}

      {pendingImages.length > 0 || pickError ? (
        <View style={styles.pendingBar}>
          {pendingImages.map((image, index) => (
            <View
              key={`${image.name || 'image'}-${index}`}
              style={styles.pendingItem}
            >
              <Image
                source={{
                  uri: `data:${image.mediaType};base64,${image.data}`,
                }}
                style={styles.pendingThumb}
              />
              <Text style={styles.pendingName} numberOfLines={1}>
                {image.name || t('components.localimage.4')}
              </Text>
              <Pressable
                hitSlop={8}
                onPress={() => removePendingImage(index)}
              >
                <Text style={styles.pendingRemove}>×</Text>
              </Pressable>
            </View>
          ))}
          {pickError ? (
            <View style={styles.pickErrorBox}>
              <Text style={styles.pickErrorText}>{pickError}</Text>
              <Pressable onPress={() => setPickError(null)}>
                <Text style={styles.dismiss}>{t('screens.chatscreen.2')}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={styles.longEditorToolbar}>
        <Pressable
          style={styles.longEditorOpenButton}
          hitSlop={6}
          onPress={openMention}
          accessibilityRole="button"
          accessibilityLabel={t('screens.chatscreen.90')}
        >
          <Text style={styles.longEditorOpenText}>{t('screens.chatscreen.90')}</Text>
        </Pressable>
        <Pressable
          style={[
            styles.longEditorOpenButton,
            sending ? styles.longEditorOpenButtonDisabled : null,
          ]}
          hitSlop={6}
          onPress={openLongEditor}
          disabled={sending}
          accessibilityRole="button"
          accessibilityLabel={t('screens.chatscreen.91')}
        >
          <Text style={styles.longEditorOpenText}>{t('screens.chatscreen.91')}</Text>
        </Pressable>
      </View>

      <View
        style={[styles.inputBar, { paddingBottom: Math.max(insets.bottom, 8) }]}
      >
        <GhostButton
          label={pickingImage ? '…' : t('components.localimage.4')}
          onPress={() => void pickImage()}
          disabled={sending || pickingImage}
          style={styles.imageButton}
        />
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={setInput}
          placeholder={t('screens.chatscreen.92')}
          placeholderTextColor={colors.faint}
          multiline
          editable={!sending}
        />
        {busyState ? (
          <GhostButton
            label={stopping ? t('screens.chatscreen.93') : t('screens.chatscreen.94')}
            tone="danger"
            onPress={() => void stop()}
            disabled={stopping}
          />
        ) : null}
        <PrimaryButton
          label={t('screens.chatscreen.95')}
          onPress={() => void send()}
          busy={sending}
          disabled={(!input.trim() && pendingImages.length === 0) || sending}
          style={styles.sendButton}
        />
      </View>

      <LongEditorModal
        visible={longEditorOpen}
        insetsTop={insets.top}
        insetsBottom={insets.bottom}
        text={longEditorText}
        selection={longEditorSelection}
        onChangeText={setLongEditorText}
        onSelectionChange={setLongEditorSelection}
        onCancel={cancelLongEditor}
        onFinish={finishLongEditor}
      />

      <ModelPickerModal
        visible={modelPickerOpen}
        insetsBottom={insets.bottom}
        models={models}
        pickerStage={pickerStage}
        selectedEffort={selectedEffort}
        modelBusy={modelBusy}
        modelError={modelError}
        optionBusy={optionBusy}
        optionError={optionError}
        onClose={() => setModelPickerOpen(false)}
        onSelectEffort={setSelectedEffort}
        onOpenStage={(group, model, initialEffort) => {
          setSelectedEffort(initialEffort);
          setPickerStage({ group, model });
        }}
        onApplyModel={applyModel}
        onBack={() => {
          setPickerStage(null);
          setSelectedEffort(undefined);
        }}
        onApplyOption={applyModelOption}
      />

      <ChatMenuModal
        visible={chatMenuOpen}
        insetsBottom={insets.bottom}
        title={headerTitle}
        sessionInfo={sessionInfo}
        forking={forking}
        onClose={() => setChatMenuOpen(false)}
        onRefresh={() => {
          setChatMenuOpen(false);
          void reloadSnapshot();
        }}
        onRename={openRename}
        onFork={() => void forkCurrent()}
        onOpenTemplates={openTemplates}
        onOpenInsight={kind => {
          setChatMenuOpen(false);
          void openInsight(kind);
        }}
        onOpenSchedules={() => {
          setChatMenuOpen(false);
          navigation.navigate('Schedules', { sessionId });
        }}
        onOpenSubagents={() => {
          setChatMenuOpen(false);
          navigation.navigate('Subagents', { sessionId, title: headerTitle });
        }}
        onOpenGoalHistory={() => {
          setChatMenuOpen(false);
          navigation.navigate('GoalHistory', {
            sessionId,
            title: headerTitle,
          });
        }}
        onOpenTurnOutline={() => {
          setChatMenuOpen(false);
          navigation.navigate('TurnOutline', { sessionId, title: headerTitle });
        }}
        onOpenRunTimeline={() => {
          setChatMenuOpen(false);
          navigation.navigate('RunTimeline', { sessionId, title: headerTitle });
        }}
        onOpenArtifacts={() => {
          setChatMenuOpen(false);
          navigation.navigate('Artifacts', { sessionId, title: headerTitle });
        }}
        onOpenSessionInfo={() => {
          setChatMenuOpen(false);
          navigation.navigate('SessionInfo', { sessionId, title: headerTitle });
        }}
      />

      <RenameModal
        visible={renameOpen}
        text={renameText}
        error={renameError}
        busy={renameBusy}
        onChangeText={value => {
          setRenameText(value);
          setRenameError(null);
        }}
        onClose={() => setRenameOpen(false)}
        onSave={() => void saveRename()}
      />

      <InsightModal
        visible={insightKind !== null}
        insetsBottom={insets.bottom}
        kind={insightKind}
        loading={insightLoading}
        error={insightError}
        turn={insightTurn}
        sources={insightSources}
        changes={insightChanges}
        truncated={insightTruncated}
        summary={insightSummary}
        onClose={closeInsight}
        onRetry={() => {
          if (insightKind) {
            void openInsight(
              insightKind,
              insightTurn !== null ? insightTurn : undefined,
            );
          }
        }}
        onCopyPlace={copyInsightPlace}
      />

      <MessageActionModal
        visible={messageAction !== null}
        insetsBottom={insets.bottom}
        messageAction={messageAction}
        messageActionBusy={messageActionBusy}
        messageActionError={messageActionError}
        actionMessageText={actionMessageText}
        sending={sending}
        onClose={() => setMessageAction(null)}
        onCopy={copyMessage}
        onQuote={quoteMessage}
        onSaveBody={openSaveBody}
        onResend={resendMessage}
        onBranch={() => void branchFromMessage()}
        onOpenInsight={(kind, turn) => {
          setMessageAction(null);
          void openInsight(kind, turn);
        }}
        onOpenRunTimeline={turn => {
          setMessageAction(null);
          navigation.navigate('RunTimeline', {
            sessionId,
            title: headerTitle,
            ...(turn !== undefined ? { turn } : {}),
          });
        }}
      />

      <SaveBodyModal
        visible={saveBodyOpen}
        insetsBottom={insets.bottom}
        content={saveBodyContent}
        path={saveBodyPath}
        format={saveBodyFormat}
        overwrite={saveBodyOverwrite}
        busy={saveBodyBusy}
        error={saveBodyError}
        onChangePath={value => {
          setSaveBodyPath(value);
          setSaveBodyError(null);
        }}
        onChangeFormat={setSaveBodyFormat}
        onChangeOverwrite={value => {
          setSaveBodyOverwrite(value);
          setSaveBodyError(null);
        }}
        onClose={() => {
          if (!saveBodyBusy) {
            setSaveBodyOpen(false);
          }
        }}
        onSave={() => void saveBody()}
      />

      <ProcessModal
        visible={processOpen !== null}
        insetsTop={insets.top}
        insetsBottom={insets.bottom}
        processOpen={processOpen}
        stepDetail={stepDetail}
        onClose={closeProcess}
        onBack={() => setStepDetail(null)}
        onLoadOlderSteps={() => void loadOlderSteps()}
        onOpenStepDetail={step => void openStepDetail(step)}
      />

      <GoalEditModal
        visible={goalEditOpen}
        text={goalEditText}
        error={goalEditError}
        goalBusy={goalBusy}
        onChangeText={setGoalEditText}
        onClose={() => setGoalEditOpen(false)}
        onSave={saveGoalEdit}
      />

      <GoalCreateModal
        visible={goalCreateOpen}
        objective={goalCreateObjective}
        maxRoundsText={goalCreateRounds}
        error={goalCreateError}
        busy={goalBusy === 'create'}
        onChangeObjective={value => {
          setGoalCreateObjective(value);
          setGoalCreateError(null);
        }}
        onChangeMaxRounds={value => {
          setGoalCreateRounds(value);
          setGoalCreateError(null);
        }}
        onClose={() => {
          if (goalBusy !== 'create') {
            setGoalCreateOpen(false);
          }
        }}
        onSave={saveGoalCreate}
      />

      <JobsModal
        visible={jobsOpen}
        jobs={jobs}
        cancelError={jobCancelError}
        cancelBusy={jobCancelBusy}
        onClose={() => setJobsOpen(false)}
        onCancelJob={jobId => void cancelJob(jobId)}
      />

      <TemplatesModal
        visible={templatesOpen}
        insetsBottom={insets.bottom}
        templates={templates}
        inputText={input}
        templateTitle={templateTitle}
        error={templateError}
        busy={templatesBusy}
        onClose={closeTemplates}
        onChangeTitle={setTemplateTitle}
        onApply={applyTemplate}
        onDelete={id => void deleteTemplate(id)}
        onSaveCurrent={() => void saveCurrentTemplate()}
      />

      <MentionModal
        visible={mentionOpen}
        insetsBottom={insets.bottom}
        tab={mentionTab}
        query={mentionQuery}
        loading={mentionLoading}
        error={mentionError}
        fileItems={mentionFileItems}
        sessionItems={mentionSessionItems}
        onClose={closeMention}
        onChangeTab={setMentionTab}
        onChangeQuery={setMentionQuery}
        onRetry={() => setMentionRetry(count => count + 1)}
        onApply={applyMention}
      />
    </KeyboardAvoidingView>
  );
}
