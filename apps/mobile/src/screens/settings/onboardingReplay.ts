/**
 * 设置页「重新查看引导」的纯接线逻辑。
 *
 * 引导重看通过独立路由 OnboardingReplay 渲染 OnboardingScreen（mode='replay'）：
 * - 完成/跳过都只返回上一页（设置页）；
 * - replay 模式不写入首次启动引导标记，也不清除它，因此不会重复首次启动引导；
 * - AppGate 只在启动时读取一次 isOnboardingDone()，导航栈内重看不影响门控状态。
 */

export interface OnboardingReplayNavigation {
  goBack: () => void;
}

export interface OnboardingReplayHandlers {
  onFinished: () => void;
  onSkip: () => void;
}

export function createOnboardingReplayHandlers(
  navigation: OnboardingReplayNavigation,
): OnboardingReplayHandlers {
  const back = () => {
    navigation.goBack();
  };
  return { onFinished: back, onSkip: back };
}
