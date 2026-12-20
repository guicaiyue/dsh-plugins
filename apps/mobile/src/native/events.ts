import { NativeEventEmitter } from 'react-native';

import type { Unsubscribe } from './types';

export interface EventBus {
  on<T>(event: string, listener: (payload: T) => void): Unsubscribe;
  emit<T>(event: string, payload: T): void;
}

/** 无原生环境（mock / 降级）使用的进程内事件总线。 */
export function createLocalEventBus(): EventBus {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  return {
    on<T>(event: string, listener: (payload: T) => void): Unsubscribe {
      const set = listeners.get(event) ?? new Set<(payload: unknown) => void>();
      const wrapped = listener as (payload: unknown) => void;
      set.add(wrapped);
      listeners.set(event, set);
      return () => {
        const current = listeners.get(event);
        if (!current) return;
        current.delete(wrapped);
        if (current.size === 0) {
          listeners.delete(event);
        }
      };
    },
    emit<T>(event: string, payload: T): void {
      const set = listeners.get(event);
      if (!set) return;
      for (const listener of Array.from(set)) {
        try {
          listener(payload);
        } catch {
          // 监听器异常不影响其它监听器。
        }
      }
    },
  };
}

/** 原生环境使用 NativeEventEmitter 接收原生侧事件。 */
export function createNativeEventBus(nativeModule: object): EventBus {
  let emitter: NativeEventEmitter | null = null;
  try {
    emitter = new NativeEventEmitter(nativeModule as never);
  } catch {
    emitter = null;
  }
  return {
    on<T>(event: string, listener: (payload: T) => void): Unsubscribe {
      if (!emitter) return () => {};
      const subscription = emitter.addListener(event, listener as (value: unknown) => void);
      return () => subscription.remove();
    },
    emit() {
      // 原生事件只能由原生侧发出，JS 侧不需要模拟。
    },
  };
}
