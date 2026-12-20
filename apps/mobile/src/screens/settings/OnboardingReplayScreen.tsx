import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useMemo } from 'react';

import { OnboardingScreen } from '../OnboardingScreen';
import type { RootStackParamList } from '../../navigation/types';
import { createOnboardingReplayHandlers } from './onboardingReplay';

/**
 * 设置页「重新查看引导」路由：
 * 以 replay 模式渲染 OnboardingScreen，完成/跳过都返回设置页，
 * 不写入也不清除首次启动引导标记。
 */
export function OnboardingReplayScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const handlers = useMemo(
    () => createOnboardingReplayHandlers(navigation),
    [navigation],
  );
  return (
    <OnboardingScreen
      mode="replay"
      onFinished={handlers.onFinished}
      onSkip={handlers.onSkip}
    />
  );
}
