import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { useTheme, useThemedStyles, type AppTheme } from '../../theme';

export type ThemedButtonTone = 'primary' | 'ghost' | 'danger' | 'success';

export function ThemedButton({
  label,
  onPress,
  disabled,
  busy,
  tone = 'primary',
  style,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  tone?: ThemedButtonTone;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const off = Boolean(disabled || busy);
  const labelColor =
    tone === 'primary'
      ? colors.white
      : tone === 'danger'
        ? colors.danger
        : tone === 'success'
          ? colors.success
          : colors.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityState={{ disabled: off }}
      style={({ pressed }) => [
        styles.button,
        tone === 'primary' ? styles.primary : null,
        tone === 'ghost' ? styles.ghost : null,
        tone === 'danger' ? styles.danger : null,
        tone === 'success' ? styles.success : null,
        pressed && !off ? styles.pressed : null,
        off ? styles.disabled : null,
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator
          color={tone === 'primary' ? colors.white : colors.accent}
          size="small"
        />
      ) : null}
      <Text style={[styles.label, { color: labelColor }]}>{label}</Text>
    </Pressable>
  );
}

export function ThemedBadge({
  label,
  tone = 'accent',
}: {
  label: string;
  tone?: 'accent' | 'neutral';
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View
      style={[
        styles.badge,
        tone === 'accent' ? styles.badgeAccent : styles.badgeNeutral,
      ]}
    >
      <Text
        style={[
          styles.badgeLabel,
          { color: tone === 'accent' ? colors.accent : colors.muted },
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

/** 设置页入口行：标题 + 可选说明 + 右侧箭头。 */
export function SettingsRow({
  title,
  hint,
  onPress,
  testID,
}: {
  title: string;
  hint?: string;
  onPress: () => void;
  testID?: string;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      testID={testID}
      style={({ pressed }) => [
        styles.row,
        pressed ? styles.rowPressed : null,
      ]}
    >
      <View style={styles.rowInfo}>
        <Text style={styles.rowTitle}>{title}</Text>
        {hint ? <Text style={styles.rowHint}>{hint}</Text> : null}
      </View>
      <Text style={[styles.rowChevron, { color: colors.faint }]}>›</Text>
    </Pressable>
  );
}

/** 设置页分段选择项（主题 / 语言）。 */
export function ChoiceChip({
  label,
  selected,
  onPress,
  disabled,
  testID,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled: Boolean(disabled) }}
      testID={testID}
      style={({ pressed }) => [
        styles.chip,
        selected ? styles.chipSelected : null,
        pressed && !disabled ? styles.pressed : null,
        disabled ? styles.disabled : null,
      ]}
    >
      <Text
        style={[styles.chipLabel, selected ? styles.chipLabelSelected : null]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
    button: {
      alignItems: 'center',
      borderRadius: radius.md,
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'center',
      minHeight: 46,
      paddingHorizontal: 18,
    },
    primary: {
      backgroundColor: colors.accent,
    },
    ghost: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
    },
    danger: {
      backgroundColor: colors.dangerSoft,
      borderColor: colors.danger,
      borderWidth: 1,
    },
    success: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.success,
      borderWidth: 1,
    },
    pressed: {
      opacity: 0.78,
    },
    disabled: {
      opacity: 0.45,
    },
    label: {
      fontSize: 15,
      fontWeight: '600',
    },
    badge: {
      borderRadius: radius.pill,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 3,
    },
    badgeAccent: {
      backgroundColor: colors.accentSoft,
      borderColor: colors.accent,
    },
    badgeNeutral: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.border,
    },
    badgeLabel: {
      fontSize: 11,
      fontWeight: '600',
    },
    row: {
      alignItems: 'center',
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      gap: 12,
      paddingVertical: 11,
    },
    rowPressed: {
      opacity: 0.7,
    },
    rowInfo: {
      flex: 1,
      gap: 2,
    },
    rowTitle: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '600',
    },
    rowHint: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 15,
    },
    rowChevron: {
      fontSize: 20,
      lineHeight: 22,
    },
    chip: {
      alignItems: 'center',
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.sm,
      borderWidth: 1,
      justifyContent: 'center',
      minHeight: 38,
      paddingHorizontal: 14,
    },
    chipSelected: {
      backgroundColor: colors.accentSoft,
      borderColor: colors.accent,
    },
    chipLabel: {
      color: colors.muted,
      fontSize: 13,
      fontWeight: '600',
    },
    chipLabelSelected: {
      color: colors.accent,
    },
  });
};
