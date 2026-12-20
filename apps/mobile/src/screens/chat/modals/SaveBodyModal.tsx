import React from 'react';
import { Modal, Pressable, Switch, Text, TextInput, View } from 'react-native';

import { GhostButton, PrimaryButton } from '../../../components/ui';
import { useTheme, useThemedStyles } from '../../../theme';
import { createChatStyles } from '../styles';
import { useI18n } from '../../../i18n';

export function SaveBodyModal({
  visible,
  insetsBottom,
  content,
  path,
  format,
  overwrite,
  busy,
  error,
  onChangePath,
  onChangeFormat,
  onChangeOverwrite,
  onClose,
  onSave,
}: {
  visible: boolean;
  insetsBottom: number;
  content: string;
  path: string;
  format: 'markdown' | 'text';
  overwrite: boolean;
  busy: boolean;
  error: string | null;
  onChangePath: (value: string) => void;
  onChangeFormat: (value: 'markdown' | 'text') => void;
  onChangeOverwrite: (value: boolean) => void;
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
      <View style={styles.modalBackdrop}>
        <Pressable style={styles.modalFill} onPress={onClose} />
        <View
          style={[
            styles.menuSheet,
            { paddingBottom: Math.max(insetsBottom, 16) },
          ]}
        >
          <Text style={styles.menuTitle}>{t('screens.chat.modals.messageactionmodal.5')}</Text>
          <Text style={styles.menuInfo}>
            {t('screens.chat.modals.savebodymodal.1')} </Text>
          <Text style={styles.saveBodyPreview} numberOfLines={3}>
            {content}
          </Text>
          <TextInput
            style={styles.saveBodyInput}
            value={path}
            onChangeText={onChangePath}
            placeholder={t('screens.chat.modals.savebodymodal.2')}
            placeholderTextColor={colors.faint}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            onSubmitEditing={onSave}
          />
          <Text style={styles.saveBodyFieldLabel}>{t('screens.chat.modals.savebodymodal.3')}</Text>
          <View style={styles.saveBodyFormatRow}>
            <Pressable
              style={[
                styles.saveBodyFormatButton,
                format === 'markdown' ? styles.saveBodyFormatActive : null,
              ]}
              disabled={busy}
              onPress={() => onChangeFormat('markdown')}
            >
              <Text
                style={[
                  styles.saveBodyFormatText,
                  format === 'markdown'
                    ? styles.saveBodyFormatTextActive
                    : null,
                ]}
              >
                Markdown
              </Text>
            </Pressable>
            <Pressable
              style={[
                styles.saveBodyFormatButton,
                format === 'text' ? styles.saveBodyFormatActive : null,
              ]}
              disabled={busy}
              onPress={() => onChangeFormat('text')}
            >
              <Text
                style={[
                  styles.saveBodyFormatText,
                  format === 'text' ? styles.saveBodyFormatTextActive : null,
                ]}
              >
                {t('screens.modelmetascreen.17')} </Text>
            </Pressable>
          </View>
          <View style={styles.saveBodyOverwriteRow}>
            <Text style={styles.saveBodyFieldLabel}>{t('screens.filesscreen.54')}</Text>
            <Switch
              value={overwrite}
              onValueChange={onChangeOverwrite}
              disabled={busy}
              trackColor={{ false: colors.border, true: colors.accent }}
              thumbColor={colors.white}
            />
          </View>
          {error ? <Text style={styles.modelError}>{error}</Text> : null}
          <View style={styles.saveBodyActions}>
            <GhostButton label={t('screens.agentpresetsscreen.8')} onPress={onClose} disabled={busy} />
            <PrimaryButton
              label={busy ? t('screens.artifactsscreen.37') : t('screens.artifactsscreen.38')}
              busy={busy}
              onPress={onSave}
              style={styles.saveBodySave}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}
