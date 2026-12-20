import React from 'react';
import { Modal, Pressable, Text, View } from 'react-native';

import type { ChatItem } from '../chatModel';
import { createChatStyles } from '../styles';
import { useThemedStyles } from '../../../theme';
import { useI18n } from '../../../i18n';

export function MessageActionModal({
  visible,
  insetsBottom,
  messageAction,
  messageActionBusy,
  messageActionError,
  actionMessageText,
  sending,
  onClose,
  onCopy,
  onQuote,
  onSaveBody,
  onResend,
  onBranch,
  onOpenInsight,
  onOpenRunTimeline,
}: {
  visible: boolean;
  insetsBottom: number;
  messageAction: ChatItem | null;
  messageActionBusy: string | null;
  messageActionError: string | null;
  actionMessageText: string;
  sending: boolean;
  onClose: () => void;
  onCopy: () => void;
  onQuote: () => void;
  onSaveBody: () => void;
  onResend: () => void;
  onBranch: () => void;
  onOpenInsight: (
    kind: 'sources' | 'changes',
    turn: number | undefined,
  ) => void;
  onOpenRunTimeline: (turn: number | undefined) => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createChatStyles);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!messageActionBusy) {
          onClose();
        }
      }}
    >
      <View style={styles.modalBackdrop}>
        <Pressable
          style={styles.modalFill}
          onPress={() => {
            if (!messageActionBusy) {
              onClose();
            }
          }}
        />
        <View
          style={[
            styles.menuSheet,
            { paddingBottom: Math.max(insetsBottom, 16) },
          ]}
        >
          <Text style={styles.menuTitle}>{t('screens.chat.modals.messageactionmodal.1')}</Text>
          <Text style={styles.menuInfo} numberOfLines={3}>
            {actionMessageText || t('screens.chat.modals.messageactionmodal.2')}
          </Text>
          {messageActionError ? (
            <Text style={styles.modelError}>{messageActionError}</Text>
          ) : null}
          <Pressable
            style={styles.menuRow}
            disabled={!actionMessageText}
            onPress={onCopy}
          >
            <Text
              style={[
                styles.menuLabel,
                !actionMessageText ? styles.menuLabelDisabled : null,
              ]}
            >
              {t('screens.chat.modals.messageactionmodal.3')} </Text>
          </Pressable>
          <Pressable
            style={styles.menuRow}
            disabled={!actionMessageText}
            onPress={onQuote}
          >
            <Text
              style={[
                styles.menuLabel,
                !actionMessageText ? styles.menuLabelDisabled : null,
              ]}
            >
              {t('screens.chat.modals.messageactionmodal.4')} </Text>
          </Pressable>
          <Pressable
            style={styles.menuRow}
            disabled={!actionMessageText}
            onPress={onSaveBody}
          >
            <Text
              style={[
                styles.menuLabel,
                !actionMessageText ? styles.menuLabelDisabled : null,
              ]}
            >
              {t('screens.chat.modals.messageactionmodal.5')} </Text>
          </Pressable>
          {messageAction?.role === 'user' ? (
            <Pressable
              style={styles.menuRow}
              disabled={!actionMessageText || sending}
              onPress={onResend}
            >
              <Text
                style={[
                  styles.menuLabel,
                  !actionMessageText || sending
                    ? styles.menuLabelDisabled
                    : null,
                ]}
              >
                {t('screens.chat.modals.messageactionmodal.6')} </Text>
            </Pressable>
          ) : null}
          <Pressable
            style={styles.menuRow}
            disabled={
              messageActionBusy !== null ||
              typeof messageAction?.seq !== 'number'
            }
            onPress={onBranch}
          >
            <Text
              style={[
                styles.menuLabel,
                messageActionBusy !== null ||
                typeof messageAction?.seq !== 'number'
                  ? styles.menuLabelDisabled
                  : null,
              ]}
            >
              {messageActionBusy === 'fork'
                ? t('screens.chat.modals.chatmenumodal.4')
                : t('screens.chat.modals.messageactionmodal.7')}
            </Text>
          </Pressable>
          <Pressable
            style={styles.menuRow}
            disabled={messageActionBusy !== null}
            onPress={() => {
              const turn =
                typeof messageAction?.turn === 'number'
                  ? messageAction.turn
                  : undefined;
              onOpenInsight('sources', turn);
            }}
          >
            <Text
              style={[
                styles.menuLabel,
                messageActionBusy !== null
                  ? styles.menuLabelDisabled
                  : null,
              ]}
            >
              {t('screens.chat.modals.messageactionmodal.8')} </Text>
          </Pressable>
          <Pressable
            style={styles.menuRow}
            disabled={messageActionBusy !== null}
            onPress={() => {
              const turn =
                typeof messageAction?.turn === 'number'
                  ? messageAction.turn
                  : undefined;
              onOpenInsight('changes', turn);
            }}
          >
            <Text
              style={[
                styles.menuLabel,
                messageActionBusy !== null
                  ? styles.menuLabelDisabled
                  : null,
              ]}
            >
              {t('screens.chat.modals.messageactionmodal.9')} </Text>
          </Pressable>
          <Pressable
            style={styles.menuRow}
            disabled={messageActionBusy !== null}
            onPress={() => {
              const turn =
                typeof messageAction?.turn === 'number'
                  ? messageAction.turn
                  : undefined;
              onOpenRunTimeline(turn);
            }}
          >
            <Text
              style={[
                styles.menuLabel,
                messageActionBusy !== null
                  ? styles.menuLabelDisabled
                  : null,
              ]}
            >
              {t('screens.chat.modals.messageactionmodal.10')} </Text>
          </Pressable>
          <Pressable style={styles.menuRow} onPress={onClose}>
            <Text style={styles.menuLabel}>{t('screens.agentpresetsscreen.8')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
