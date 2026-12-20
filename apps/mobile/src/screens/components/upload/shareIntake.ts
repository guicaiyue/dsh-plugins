/**
 * 系统分享接入（T5）：把 T3 `receivedShares` 的 payload 放进分享队列。
 *
 * 仅在 App 启动/回到前台/原生分享事件到来时调用；
 * 文件复制到缓存的逻辑在原生侧完成（`SharedFile.localPath`）。
 */

import { systemNative } from '../../../native/system';
import type { SharedPayload } from '../../../native/types';
import {
  addSharedEntries,
  sharedFileEntries,
  type SharedUploadEntry,
} from './shareQueue';

/** 同步处理一批分享 payload：展开文件条目并追加到队列。 */
export function intakeSharedPayloads(
  payloads: SharedPayload[],
): SharedUploadEntry[] {
  const entries = sharedFileEntries(payloads);
  if (entries.length > 0) {
    addSharedEntries(entries);
  }
  return entries;
}

/** 拉取并清空原生分享队列（启动/前台/事件触发时使用）。 */
export async function drainSharedShares(): Promise<SharedUploadEntry[]> {
  try {
    const payloads = await systemNative.receivedShares.drain();
    return intakeSharedPayloads(payloads);
  } catch {
    return [];
  }
}

/** 只查看原生分享队列而不清空（诊断/测试用）。 */
export async function peekSharedShares(): Promise<SharedUploadEntry[]> {
  try {
    const payloads = await systemNative.receivedShares.peek();
    return sharedFileEntries(payloads);
  } catch {
    return [];
  }
}
