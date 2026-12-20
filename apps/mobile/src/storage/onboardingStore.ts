/**
 * 首次启动引导（Onboarding）完成标记的持久化。
 *
 * 仅保存一个布尔语义的标记：key 存在且值为 '1' 表示引导已完成。
 * 读失败按「未完成」兜底（不抛），避免存储故障把应用启动卡死；
 * 写入/清除失败向上抛出，由调用方（引导页按钮或 App 接线）决定是否吞掉。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

export const ONBOARDING_KEY = 'dsh.onboarding.v1';

const DONE_VALUE = '1';

/**
 * 读取引导是否已完成。
 * - 值为 '1' 返回 true，其它值（含 null / 空串 / 历史脏数据）返回 false；
 * - 读取异常（AsyncStorage 不可用等）返回 false，不向上抛。
 */
export async function isOnboardingDone(): Promise<boolean> {
  try {
    const value = await AsyncStorage.getItem(ONBOARDING_KEY);
    return value === DONE_VALUE;
  } catch {
    return false;
  }
}

/**
 * 标记引导已完成（写入 '1'）。
 * 写入异常向上抛出；调用方如不希望阻塞用户，可在 catch 中忽略后继续进入。
 */
export async function markOnboardingDone(): Promise<void> {
  await AsyncStorage.setItem(ONBOARDING_KEY, DONE_VALUE);
}

/**
 * 清除引导完成标记（用于设置页「重新查看引导」等）。
 * 删除异常向上抛出。
 */
export async function resetOnboarding(): Promise<void> {
  await AsyncStorage.removeItem(ONBOARDING_KEY);
}
