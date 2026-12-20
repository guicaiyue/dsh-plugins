import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useI18n, type TranslationKey } from '../i18n';
import {
  ThemedBadge,
  ThemedButton,
} from './settings/SettingsControls';
import { markOnboardingDone } from '../storage/onboardingStore';
import { useThemedStyles, type AppTheme } from '../theme';

export type OnboardingMode = 'initial' | 'replay';

export interface OnboardingScreenProps {
  onFinished: () => void;
  onSkip?: () => void;
  /**
   * initial：首次启动引导，完成/跳过写入首次启动标记；
   * replay：设置页重新查看，完成/跳过只返回，不写也不清除首次启动标记。
   */
  mode?: OnboardingMode;
}

interface OnboardingPage {
  key: string;
  eyebrowKey: TranslationKey;
  titleKey: TranslationKey;
  bodyKey: TranslationKey;
  hintKey: TranslationKey;
}

const PAGES: OnboardingPage[] = [
  {
    key: 'welcome',
    eyebrowKey: 'onboarding.page.welcome.eyebrow',
    titleKey: 'onboarding.page.welcome.title',
    bodyKey: 'onboarding.page.welcome.body',
    hintKey: 'onboarding.page.welcome.hint',
  },
  {
    key: 'connect',
    eyebrowKey: 'onboarding.page.connect.eyebrow',
    titleKey: 'onboarding.page.connect.title',
    bodyKey: 'onboarding.page.connect.body',
    hintKey: 'onboarding.page.connect.hint',
  },
  {
    key: 'session',
    eyebrowKey: 'onboarding.page.session.eyebrow',
    titleKey: 'onboarding.page.session.title',
    bodyKey: 'onboarding.page.session.body',
    hintKey: 'onboarding.page.session.hint',
  },
];

/** replay 模式不写入首次启动引导标记。 */
export function shouldPersistOnboardingCompletion(
  mode: OnboardingMode | undefined,
): boolean {
  return mode !== 'replay';
}

/**
 * 首次启动引导页（3 页）：
 * - 不依赖 navigation，由 App.tsx 或 OnboardingReplay 路由渲染；
 * - 「开始使用」与「跳过」在 initial 模式下先尽力写入 markOnboardingDone()，失败也继续；
 * - replay 模式不触碰首次启动标记；
 * - 通过 busy 态防重复点击。
 */
export function OnboardingScreen({
  onFinished,
  onSkip,
  mode = 'initial',
}: OnboardingScreenProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const pageWidth = Math.max(1, width);
  const safeIndex = Math.min(Math.max(index, 0), PAGES.length - 1);
  const isLast = safeIndex === PAGES.length - 1;
  const page = PAGES[safeIndex];

  const goTo = useCallback(
    (next: number) => {
      const target = Math.min(Math.max(next, 0), PAGES.length - 1);
      setIndex(target);
      scrollRef.current?.scrollTo({
        x: target * pageWidth,
        animated: true,
      });
    },
    [pageWidth],
  );

  const onMomentumEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offset = event.nativeEvent.contentOffset.x;
      const next = Math.round(offset / pageWidth);
      const clamped = Math.min(Math.max(next, 0), PAGES.length - 1);
      setIndex(clamped);
    },
    [pageWidth],
  );

  const finish = useCallback(
    async (skip: boolean) => {
      if (busyRef.current) {
        return;
      }
      busyRef.current = true;
      setBusy(true);
      if (shouldPersistOnboardingCompletion(mode)) {
        try {
          await markOnboardingDone();
        } catch {
          // 存储失败不阻塞用户进入。
        }
      }
      if (skip) {
        if (onSkip) {
          onSkip();
        } else {
          onFinished();
        }
      } else {
        onFinished();
      }
    },
    [mode, onFinished, onSkip],
  );

  const onNext = useCallback(() => {
    if (busyRef.current) {
      return;
    }
    if (isLast) {
      finish(false);
    } else {
      goTo(safeIndex + 1);
    }
  }, [finish, goTo, isLast, safeIndex]);

  // Android 物理返回键：非首页时回到上一页，首页交给系统默认处理。
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (busyRef.current) {
          return true;
        }
        if (safeIndex > 0) {
          goTo(safeIndex - 1);
          return true;
        }
        return false;
      },
    );
    return () => {
      subscription.remove();
    };
  }, [goTo, safeIndex]);

  // 窗口宽度变化（横竖屏切换）时把当前页重新对齐。
  useEffect(() => {
    scrollRef.current?.scrollTo({
      x: safeIndex * pageWidth,
      animated: false,
    });
    // 仅在宽度变化时对齐，不随 index 变化触发（翻页由 goTo 驱动）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageWidth]);

  const footerHint =
    mode === 'replay'
      ? t('onboarding.footer.replay')
      : page.key === 'connect'
        ? t('onboarding.footer.connect')
        : t('onboarding.footer.default');

  return (
    <View
      testID="onboarding-screen"
      style={[
        styles.root,
        {
          paddingTop: insets.top + 8,
          paddingBottom: Math.max(insets.bottom, 12) + 12,
        },
      ]}
    >
      <View style={styles.topBar}>
        <Text style={styles.brand}>AI-HUB</Text>
        <ThemedButton
          label={t('onboarding.skip')}
          tone="ghost"
          onPress={() => {
            finish(true);
          }}
          disabled={busy}
          style={styles.skipButton}
        />
      </View>

      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        bounces={false}
        showsHorizontalScrollIndicator={false}
        style={styles.pager}
        onMomentumScrollEnd={onMomentumEnd}
      >
        {PAGES.map((item, i) => (
          <View
            key={item.key}
            style={[styles.page, { width: pageWidth }]}
            testID={`onboarding-page-${item.key}`}
          >
            <ScrollView
              style={styles.pageScroll}
              contentContainerStyle={styles.pageScrollContent}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.card}>
                <View style={styles.cardTop}>
                  <ThemedBadge
                    label={t('onboarding.step', {
                      step: i + 1,
                      total: PAGES.length,
                    })}
                    tone="accent"
                  />
                </View>
                <Text style={styles.eyebrow}>{t(item.eyebrowKey)}</Text>
                <Text style={styles.title}>{t(item.titleKey)}</Text>
                <Text style={styles.body}>{t(item.bodyKey)}</Text>
                <View style={styles.divider} />
                <Text style={styles.hint}>{t(item.hintKey)}</Text>
              </View>
            </ScrollView>
          </View>
        ))}
      </ScrollView>

      <View style={styles.footer}>
        <View style={styles.dots} testID="onboarding-dots">
          {PAGES.map((item, i) => {
            const active = i === safeIndex;
            return (
              <Pressable
                key={item.key}
                onPress={() => goTo(i)}
                disabled={busy}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('onboarding.dotLabel', { index: i + 1 })}
                accessibilityState={{ selected: active }}
                testID={`onboarding-dot-${i}`}
                style={[styles.dot, active ? styles.dotActive : null]}
              />
            );
          })}
        </View>
        <ThemedButton
          label={isLast ? t('onboarding.start') : t('onboarding.next')}
          onPress={onNext}
          busy={busy}
          disabled={busy}
          style={styles.nextButton}
        />
        <Text style={styles.footerHint} numberOfLines={2}>
          {footerHint}
        </Text>
      </View>
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: colors.bg,
    },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingBottom: 8,
      gap: 8,
    },
    brand: {
      color: colors.text,
      fontSize: 15,
      fontWeight: '700',
      letterSpacing: 0.5,
    },
    skipButton: {
      minHeight: 34,
      paddingHorizontal: 12,
    },
    pager: {
      flex: 1,
    },
    page: {
      flex: 1,
    },
    pageScroll: {
      flex: 1,
    },
    pageScrollContent: {
      flexGrow: 1,
      justifyContent: 'center',
      paddingHorizontal: 20,
      paddingVertical: 16,
    },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.lg,
      borderWidth: 1,
      padding: 20,
      gap: 10,
    },
    cardTop: {
      flexDirection: 'row',
    },
    eyebrow: {
      color: colors.accent,
      fontSize: 12,
      fontWeight: '600',
      letterSpacing: 0.4,
    },
    title: {
      color: colors.text,
      fontSize: 22,
      fontWeight: '700',
      lineHeight: 30,
    },
    body: {
      color: colors.muted,
      fontSize: 14,
      lineHeight: 22,
    },
    divider: {
      backgroundColor: colors.border,
      height: StyleSheet.hairlineWidth,
      marginVertical: 2,
    },
    hint: {
      color: colors.faint,
      fontSize: 12,
      lineHeight: 18,
    },
    footer: {
      paddingHorizontal: 20,
      paddingTop: 8,
      gap: 10,
    },
    dots: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    dot: {
      backgroundColor: colors.border,
      borderRadius: radius.pill,
      height: 8,
      width: 8,
    },
    dotActive: {
      backgroundColor: colors.accent,
      width: 20,
    },
    nextButton: {
      width: '100%',
    },
    footerHint: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
      textAlign: 'center',
    },
  });
};
