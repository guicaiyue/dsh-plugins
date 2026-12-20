import React from 'react';
import { Modal, StyleSheet, Text, TextInput, View } from 'react-native';

import { GhostButton, PrimaryButton } from '../../../components/ui';
import { useTheme, useThemedStyles, type AppTheme } from '../../../theme';
import { useI18n } from '../../../i18n';

/**
 * 创建目标弹层：objective 必填，maxGoalRounds 可选（正整数）。
 * 只发 `create`（无 ref）；创建成功后由父组件刷新 goal 投影。
 */
export function GoalCreateModal({
  visible,
  objective,
  maxRoundsText,
  error,
  busy,
  onChangeObjective,
  onChangeMaxRounds,
  onClose,
  onSave,
}: {
  visible: boolean;
  objective: string;
  maxRoundsText: string;
  error: string | null;
  busy: boolean;
  onChangeObjective: (text: string) => void;
  onChangeMaxRounds: (text: string) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const close = () => {
    if (!busy) {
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
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>{t('goals.create.title')}</Text>
          <Text style={styles.label}>{t('goals.create.objectiveLabel')}</Text>
          <TextInput
            style={styles.input}
            value={objective}
            onChangeText={onChangeObjective}
            placeholder={t('goals.create.objectivePlaceholder')}
            placeholderTextColor={colors.faint}
            multiline
            editable={!busy}
          />
          <Text style={styles.label}>{t('goals.create.roundsLabel')}</Text>
          <TextInput
            style={styles.input}
            value={maxRoundsText}
            onChangeText={onChangeMaxRounds}
            placeholder={t('goals.create.roundsPlaceholder')}
            placeholderTextColor={colors.faint}
            keyboardType="number-pad"
            editable={!busy}
          />
          <Text style={styles.hint}>{t('goals.create.roundsHint')}</Text>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <View style={styles.actions}>
            <GhostButton
              label={t('common.cancel')}
              onPress={close}
              disabled={busy}
            />
            <PrimaryButton
              label={busy ? t('goals.create.busy') : t('goals.create.submit')}
              onPress={onSave}
              disabled={!objective.trim()}
              busy={busy}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
    overlay: {
      alignItems: 'center',
      backgroundColor: 'rgba(0,0,0,0.55)',
      flex: 1,
      justifyContent: 'center',
      padding: 20,
    },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      gap: 8,
      maxWidth: 480,
      padding: 16,
      width: '100%',
    },
    title: {
      color: colors.text,
      fontSize: 16,
      fontWeight: '700',
    },
    label: {
      color: colors.muted,
      fontSize: 12,
      fontWeight: '600',
      marginTop: 4,
    },
    input: {
      backgroundColor: colors.bg,
      borderColor: colors.border,
      borderRadius: radius.sm,
      borderWidth: 1,
      color: colors.text,
      fontSize: 14,
      minHeight: 42,
      paddingHorizontal: 10,
      paddingVertical: 8,
      textAlignVertical: 'top',
    },
    hint: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
    },
    error: {
      color: colors.danger,
      fontSize: 12,
      lineHeight: 18,
    },
    actions: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'flex-end',
      marginTop: 6,
    },
  });
};
