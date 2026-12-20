import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useI18n } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import { useThemedStyles, type AppTheme } from '../../theme';
import { ThemedButton } from './SettingsControls';

/**
 * T2a 占位屏基础组件：可导航、可返回、跟随主题与语言。
 * Wave 2 各任务用真实实现替换对应的顶层占位屏文件。
 */
export function PlaceholderScreen({
  title,
  hint,
  details,
}: {
  title: string;
  hint: string;
  details?: string[];
}) {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.flex}>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: insets.top + 6,
            paddingBottom: insets.bottom + 32,
          },
        ]}
      >
        <View style={styles.header}>
          <ThemedButton
            label={t('common.back')}
            tone="ghost"
            onPress={() => navigation.goBack()}
            style={styles.backButton}
          />
          <Text style={styles.title}>{title}</Text>
        </View>
        <View style={styles.card} testID="placeholder-screen">
          <Text style={styles.hint}>{hint}</Text>
          {details && details.length > 0
            ? details.map(line => (
                <Text key={line} style={styles.detail} selectable>
                  {line}
                </Text>
              ))
            : null}
        </View>
      </ScrollView>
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
    content: {
      paddingHorizontal: 16,
    },
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 12,
      marginBottom: 16,
    },
    backButton: {
      minHeight: 36,
      paddingHorizontal: 12,
    },
    title: {
      color: colors.text,
      flex: 1,
      fontSize: 22,
      fontWeight: '800',
    },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      gap: 10,
      padding: 16,
    },
    hint: {
      color: colors.muted,
      fontSize: 13,
      lineHeight: 20,
    },
    detail: {
      color: colors.text,
      fontSize: 12,
      lineHeight: 18,
    },
  });
};
