import React, { useEffect, useRef } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { useThemedStyles, type AppTheme } from '../theme';
import { useI18n } from '../i18n';

export interface SplashOverlayProps {
  /** 启动动画结束（或 reduce motion 跳过）后调用一次。 */
  onFinish?: () => void;
}

const LOGO_FADE_DURATION_MS = 450;
const LOGO_SCALE_DURATION_MS = 700;
const RING_DURATION_MS = 700;
const SUBTITLE_DELAY_MS = 180;
const SUBTITLE_FADE_DURATION_MS = 480;
const REDUCED_MOTION_HOLD_MS = 60;
// 动画回调偶发不触发时的兜底，保证启动流程不会被卡住。
const SAFETY_TIMEOUT_MS = 1200;

/**
 * 冷启动品牌启动层：
 * - 深色全屏遮罩覆盖在 AppGate 之上，不响应点击、无按钮；
 * - 中心为「AI-HUB」品牌字、副标题与 Animated 图形；
 * - reduce motion 开启时不做位移动画，短暂停顿后直接结束；
 * - 卸载时停止动画并清理定时器，onFinish 保证最多调用一次。
 */
export function SplashOverlay({ onFinish }: SplashOverlayProps) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);

  const onFinishRef = useRef(onFinish);
  useEffect(() => {
    onFinishRef.current = onFinish;
  }, [onFinish]);

  const logoOpacity = useRef(new Animated.Value(0)).current;
  const logoScale = useRef(new Animated.Value(0.85)).current;
  const subtitleOpacity = useRef(new Animated.Value(0)).current;
  const ringOpacity = useRef(new Animated.Value(0.55)).current;
  const ringScale = useRef(new Animated.Value(0.8)).current;

  useEffect(() => {
    let alive = true;
    let settled = false;
    let animation: Animated.CompositeAnimation | null = null;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    let safetyTimer: ReturnType<typeof setTimeout> | null = null;

    const clearTimers = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
      if (safetyTimer) {
        clearTimeout(safetyTimer);
        safetyTimer = null;
      }
    };

    const settle = () => {
      if (!alive || settled) {
        return;
      }
      settled = true;
      clearTimers();
      onFinishRef.current?.();
    };

    AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then(reduceMotion => {
        if (!alive) {
          return;
        }
        if (reduceMotion) {
          holdTimer = setTimeout(settle, REDUCED_MOTION_HOLD_MS);
          return;
        }
        animation = Animated.parallel([
          Animated.timing(logoOpacity, {
            toValue: 1,
            duration: LOGO_FADE_DURATION_MS,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(logoScale, {
            toValue: 1,
            duration: LOGO_SCALE_DURATION_MS,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(ringOpacity, {
            toValue: 0.12,
            duration: RING_DURATION_MS,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(ringScale, {
            toValue: 1.3,
            duration: RING_DURATION_MS,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.sequence([
            Animated.delay(SUBTITLE_DELAY_MS),
            Animated.timing(subtitleOpacity, {
              toValue: 1,
              duration: SUBTITLE_FADE_DURATION_MS,
              easing: Easing.out(Easing.quad),
              useNativeDriver: true,
            }),
          ]),
        ]);
        safetyTimer = setTimeout(settle, SAFETY_TIMEOUT_MS);
        animation.start(({ finished }) => {
          if (finished) {
            settle();
          }
        });
      });

    return () => {
      alive = false;
      clearTimers();
      animation?.stop();
    };
  }, [logoOpacity, logoScale, ringOpacity, ringScale, subtitleOpacity]);

  return (
    <View
      style={styles.root}
      testID="splash-overlay"
      accessibilityViewIsModal
      accessibilityLabel={t('components.splashoverlay.1')}
    >
      <View style={styles.brand}>
        <View style={styles.logoWrap}>
          <Animated.View
            style={[
              styles.ring,
              {
                opacity: ringOpacity,
                transform: [{ scale: ringScale }],
              },
            ]}
          />
          <Animated.View
            style={[
              styles.logo,
              {
                opacity: logoOpacity,
                transform: [{ scale: logoScale }],
              },
            ]}
          >
            <View style={styles.logoCore} />
          </Animated.View>
        </View>
        <Text style={styles.title}>AI-HUB</Text>
        <Animated.Text style={[styles.subtitle, { opacity: subtitleOpacity }]}>
          {t('components.splashoverlay.2')} </Animated.Text>
      </View>
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
  root: {
    alignItems: 'center',
    backgroundColor: colors.bg,
    bottom: 0,
    elevation: 10,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 10,
  },
  brand: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoWrap: {
    alignItems: 'center',
    height: 120,
    justifyContent: 'center',
    width: 120,
  },
  ring: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
    borderRadius: 48,
    borderWidth: 1.5,
    height: 96,
    position: 'absolute',
    width: 96,
  },
  logo: {
    alignItems: 'center',
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
    borderRadius: radius.lg,
    borderWidth: 1,
    elevation: 6,
    height: 68,
    justifyContent: 'center',
    shadowColor: colors.accent,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.35,
    shadowRadius: 16,
    width: 68,
  },
  logoCore: {
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    height: 24,
    width: 24,
  },
  title: {
    color: colors.text,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: 3,
    marginTop: 24,
  },
  subtitle: {
    color: colors.muted,
    fontSize: 14,
    letterSpacing: 0.4,
    marginTop: 10,
  },
});
};
