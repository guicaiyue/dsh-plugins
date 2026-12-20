import React from 'react';
import { Modal, Text, TextInput, View } from 'react-native';

import { GhostButton } from '../../../components/ui';
import { useTheme, useThemedStyles } from '../../../theme';
import { createChatStyles } from '../styles';
import { useI18n } from '../../../i18n';

export function GoalEditModal({
  visible,
  text,
  error,
  goalBusy,
  onChangeText,
  onClose,
  onSave,
}: {
  visible: boolean;
  text: string;
  error: string | null;
  goalBusy: string | null;
  onChangeText: (text: string) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createChatStyles);

  const close = () => {
    if (goalBusy !== 'edit') {
      onClose();
    }
  };
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={close}
    >
      <View style={styles.goalModalOverlay}>
        <View style={styles.goalModalCard}>
          <Text style={styles.goalModalTitle}>{t('screens.chat.modals.goaleditmodal.1')}</Text>
          <TextInput
            style={styles.goalModalInput}
            value={text}
            onChangeText={onChangeText}
            placeholder={t('screens.chat.modals.goaleditmodal.2')}
            placeholderTextColor={colors.faint}
            multiline
            editable={goalBusy !== 'edit'}
          />
          {error ? <Text style={styles.goalModalError}>{error}</Text> : null}
          <View style={styles.goalModalActions}>
            <GhostButton
              label={t('screens.agentpresetsscreen.8')}
              onPress={close}
              disabled={goalBusy === 'edit'}
            />
            <GhostButton
              label={goalBusy === 'edit' ? t('screens.artifactsscreen.37') : t('screens.artifactsscreen.38')}
              onPress={onSave}
              disabled={goalBusy !== null || !text.trim()}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}
