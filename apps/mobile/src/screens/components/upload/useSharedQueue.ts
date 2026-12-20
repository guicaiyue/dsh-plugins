/**
 * 分享队列 React 订阅 hook。
 */

import { useEffect, useState } from 'react';

import {
  getSharedQueue,
  subscribeSharedQueue,
  type SharedUploadEntry,
} from './shareQueue';

export function useSharedQueue(): SharedUploadEntry[] {
  const [entries, setEntries] = useState<SharedUploadEntry[]>(getSharedQueue);
  useEffect(() => {
    const sync = () => setEntries(getSharedQueue());
    sync();
    return subscribeSharedQueue(sync);
  }, []);
  return entries;
}
