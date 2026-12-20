import React from 'react';
import { Modal, Text, TextInput, View } from 'react-native';

import { GhostButton, PrimaryButton } from '../../../components/ui';
import { useTheme, useThemedStyles } from '../../../theme';
import { createChatStyles } from '../styles';
import { useI18n } from '../../../i18n';

export function RenameModal({
  visible,
  text,
  error,
  busy,
  onChangeText,
  onClose,
  onSave,
}: {
  visible: boolean;
  text: string;
  error: string | null;
  busy: boolean;
  onChangeText: (value: string) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createChatStyles);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.renameBackdrop}>
        <View style={styles.renameCard}>
          <Text style={styles.menuTitle}>{t('screens.sessionsscreen.55')}</Text>
          <TextInput
            style={styles.renameInput}
            value={text}
            onChangeText={onChangeText}
            placeholder={t('screens.sessionsscreen.56')}
            placeholderTextColor={colors.faint}
            autoFocus
            editable={!busy}
            onSubmitEditing={onSave}
          />
          {error ? <Text style={styles.modelError}>{error}</Text> : null}
          <View style={styles.renameActions}>
            <GhostButton label={t('screens.agentpresetsscreen.8')} onPress={onClose} disabled={busy} />
            <PrimaryButton
              label={t('screens.artifactsscreen.38')}
              busy={busy}
              onPress={onSave}
              style={styles.renameSave}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}
