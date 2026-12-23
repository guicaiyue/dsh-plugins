/**
 * 凭证事件扇出（`credentials/reference-updated` / `credentials/record-updated`）。
 *
 * DSH 的 `CredentialProvider.notifyUpdated/notifyRecordUpdated` 用的是
 * `this.ctx.events.dispatch('emit', args)` 且不带 thisArg/filter。门面不是 Cordis `Service`
 * 子类（避免把 cordis 打进模块产物），所以在这里复刻同一套「监听者失败被收容、INVARIANT 重抛」
 * 的语义：行为与 DSH 基类一致，换后端也不改变事件契约。
 */
import type { CredentialKey, CredentialRef, LoggerLike } from './types.ts'

export interface CredentialNotifier {
  notifyUpdated(ref: CredentialRef): void
  notifyRecordUpdated(key: CredentialKey): void
}

/** 建一个把两个事件扇出到 `ctx.events` 的 notifier。 */
export function createCredentialNotifier(ctx: any, logger: LoggerLike = {}): CredentialNotifier {
  function warnListenerFailure(event: string, subject: string, error: unknown): void {
    try {
      logger.warn?.(`credentials: a ${event} listener for "${subject}" failed`)
      logger.warn?.(String(error instanceof Error ? error.message : error))
    } catch {
      // 日志缺失绝不能改写已提交操作的结果。
    }
  }

  function fanOut(event: string, subject: string): void {
    let invariantFailure: unknown
    const args = [event, subject]
    for (const listener of ctx.events.dispatch('emit', args)) {
      try {
        const returned = listener(subject)
        if (returned != null && typeof returned.then === 'function') {
          Promise.resolve(returned).then(undefined, (error: unknown) => warnListenerFailure(event, subject, error))
        }
      } catch (error: any) {
        if (error?.code === 'INVARIANT') {
          invariantFailure ??= error
          continue
        }
        warnListenerFailure(event, subject, error)
      }
    }
    if (invariantFailure !== undefined) throw invariantFailure
  }

  return {
    notifyUpdated(ref: CredentialRef): void {
      fanOut('credentials/reference-updated', String(ref))
    },
    notifyRecordUpdated(key: CredentialKey): void {
      fanOut('credentials/record-updated', String(key))
    },
  }
}
