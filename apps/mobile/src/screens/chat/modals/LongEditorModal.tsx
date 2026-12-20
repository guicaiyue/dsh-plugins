import React from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Text,
  TextInput,
  View,
} from 'react-native';

import { GhostButton } from '../../../components/ui';
import { useTheme, useThemedStyles } from '../../../theme';
import { createChatStyles } from '../styles';
import { useI18n } from '../../../i18n';

export function LongEditorModal({
  visible,
  insetsTop,
  insetsBottom,
  text,
  selection,
  onChangeText,
  onSelectionChange,
  onCancel,
  onFinish,
}: {
  visible: boolean;
  insetsTop: number;
  insetsBottom: number;
  text: string;
  selection: { start: number; end: number } | undefined;
  onChangeText: (text: string) => void;
  onSelectionChange: (
    selection: { start: number; end: number } | undefined,
  ) => void;
  onCancel: () => void;
  onFinish: () => void;
}) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createChatStyles);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={onCancel}
    >
      <KeyboardAvoidingView style={styles.longEditorRoot} behavior="padding">
        <View
          style={[
            styles.longEditorRoot,
            {
              paddingTop: Math.max(insetsTop, 8),
              paddingBottom: Math.max(insetsBottom, 12),
            },
          ]}
        >
          <View style={styles.longEditorHeader}>
            <GhostButton label={t('screens.agentpresetsscreen.8')} onPress={onCancel} />
            <View style={styles.longEditorHeading}>
              <Text style={styles.longEditorTitle}>{t('screens.chat.modals.longeditormodal.1')}</Text>
              <Text style={styles.longEditorCount}>{text.length} {t('screens.chat.modals.longeditormodal.2')}</Text>
            </View>
            <GhostButton label={t('screens.uploadscreen.15')} onPress={onFinish} />
          </View>
          <TextInput
            style={styles.longEditorInput}
            value={text}
            onChangeText={value => {
              onChangeText(value);
              onSelectionChange(undefined);
            }}
            selection={selection}
            onSelectionChange={event => {
              if (selection) {
                onSelectionChange(event.nativeEvent.selection);
              }
            }}
            placeholder={t('screens.chat.modals.longeditormodal.3')}
            placeholderTextColor={colors.faint}
            multiline
            textAlignVertical="top"
            autoFocus
            scrollEnabled
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
