import { useEffect, useRef } from 'react';
import { readSessionDraft, writeSessionDraft } from '../../storage/sessionDrafts';

interface SessionDraftOptions {
  sessionId: string;
  routeDraft?: string;
  clearRouteDraft: () => void;
  input: string;
  setInput: (value: string) => void;
}

/**
 * 聊天草稿水合与 300ms 防抖落盘。
 *
 * 行为与原先内联在 ChatScreen 里的 effect 完全一致：
 * - 挂载/切换会话时异步读草稿；读取完成前用户没输入才回填；
 * - 路由传入的引用内容优先于旧草稿，并清掉路由参数；
 * - 水合完成前不写，避免空串清掉已有草稿；
 * - 卸载或切会话时同步触发一次落盘（发后即忘）。
 */
export function useSessionDraft({
  sessionId,
  routeDraft,
  clearRouteDraft,
  input,
  setInput,
}: SessionDraftOptions): void {
  const latestInputRef = useRef(input);
  const draftHydratedRef = useRef(false);
  const draftSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  useEffect(() => {
    let alive = true;
    draftHydratedRef.current = false;
    const hydrate = async () => {
      try {
        const saved = await readSessionDraft(sessionId);
        if (
          alive &&
          saved &&
          latestInputRef.current === '' &&
          !draftHydratedRef.current
        ) {
          setInput(saved);
        }
      } catch {
        // 读取失败按「无草稿」处理，不打断聊天。
      } finally {
        if (alive) {
          draftHydratedRef.current = true;
        }
      }
    };
    void hydrate();
    return () => {
      alive = false;
    };
  }, [sessionId, setInput]);

  useEffect(() => {
    if (typeof routeDraft === 'string' && routeDraft.length > 0) {
      // 路由传入的引用内容优先于旧草稿，直接标记已完成水合。
      draftHydratedRef.current = true;
      setInput(routeDraft);
      clearRouteDraft();
    }
  }, [routeDraft, clearRouteDraft, setInput]);

  // 输入变化后 300ms 防抖落盘；水合完成前不写，避免空串清掉已有草稿。
  useEffect(() => {
    latestInputRef.current = input;
    if (!draftHydratedRef.current) {
      return undefined;
    }
    if (draftSaveTimerRef.current !== null) {
      clearTimeout(draftSaveTimerRef.current);
    }
    draftSaveTimerRef.current = setTimeout(() => {
      draftSaveTimerRef.current = null;
      void writeSessionDraft(sessionId, latestInputRef.current).catch(
        () => undefined,
      );
    }, 300);
    return undefined;
  }, [input, sessionId]);

  // 卸载或切换会话时同步触发一次落盘（发后即忘，不阻塞卸载）。
  useEffect(() => {
    return () => {
      const hadPendingTimer = draftSaveTimerRef.current !== null;
      if (draftSaveTimerRef.current !== null) {
        clearTimeout(draftSaveTimerRef.current);
        draftSaveTimerRef.current = null;
      }
      if (hadPendingTimer || draftHydratedRef.current) {
        void writeSessionDraft(sessionId, latestInputRef.current).catch(
          () => undefined,
        );
      }
    };
  }, [sessionId]);
}
