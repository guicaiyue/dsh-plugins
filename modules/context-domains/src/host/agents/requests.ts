import type { AgentLaunchResult } from '../../shared/agents/types.ts'
import type { AgentStore } from './store.ts'
import { agentDigest } from './catalog.ts'
import { AgentError } from './errors.ts'

export function createAgentRequests() {
  const records = new Map<string, { digest: string; result: Promise<unknown>; finished: boolean; expires: number }>()
  const limit = 1024
  return function once<T>(operation: string, requestId: string, input: unknown, run: () => Promise<T>): Promise<T> {
    const now = Date.now()
    for (const [key, record] of records) {
      if (record.finished && record.expires <= now) records.delete(key)
    }
    const key = `${operation}:${requestId}`
    const digest = agentDigest(input)
    const previous = records.get(key)
    if (previous) {
      if (previous.digest !== digest) throw new AgentError(409, 'request-conflict', '此请求 ID 已用于不同的请求内容。')
      return previous.result as Promise<T>
    }
    if (records.size >= limit) throw new AgentError(503, 'requests-busy', 'Preset 请求过多，请稍后重试。')
    const record = { digest, result: Promise.resolve<unknown>(undefined), finished: false, expires: 0 }
    const result = Promise.resolve().then(run).finally(() => {
      record.finished = true
      record.expires = Date.now() + 30 * 60 * 1000
    })
    record.result = result
    records.set(key, record)
    return result
  }
}


export async function trackAgentLaunch(
  store: AgentStore,
  profile: string,
  request: string,
  input: unknown,
  run: () => Promise<AgentLaunchResult>,
): Promise<AgentLaunchResult> {
  const requestId = agentDigest(request)
  const digest = agentDigest(input)
  const sameRequest = (row: { requestId: string }) => row.requestId === requestId
  const existing = (await store.view(profile)).launches?.find(sameRequest)
  const check = (record: NonNullable<typeof existing>): AgentLaunchResult => {
    if (record.digest !== digest) throw new AgentError(409, 'request-conflict', '此请求 ID 已用于不同的请求内容。')
    if (!record.result) throw new AgentError(409, 'launch-unknown', '此请求仍在进行，或宿主曾中断。请先查看会话列表。')
    return record.result
  }
  if (existing) return check(existing)

  const previous = await store.mutate(profile, (data) => {
    const now = Date.now()
    const cutoff = now - 7 * 24 * 60 * 60 * 1000
    const receipts = (data.launches ?? []).filter((row) => row.createdAt > cutoff)
    const used = receipts.find(sameRequest)
    if (used) return check(used)
    if (receipts.length >= 2048) throw new AgentError(503, 'requests-busy', '近期启动请求过多，请稍后重试。')
    receipts.push({ requestId, digest, createdAt: now })
    data.launches = receipts
    return undefined
  })
  if (previous) return previous

  let result: AgentLaunchResult
  try {
    result = await run()
  } catch (error) {
    if (error instanceof AgentError && error.code !== 'launch-unknown') {
      await store.mutate(profile, (data) => { data.launches = (data.launches ?? []).filter((row) => !sameRequest(row)) })
        .catch(() => undefined)
    }
    throw error
  }
  try {
    await store.mutate(profile, (data) => {
      const record = data.launches?.find(sameRequest)
      if (record) record.result = result
    })
  } catch {
    return {
      ...result,
      status: 'unverified',
      diagnostics: [...result.diagnostics, {
        severity: 'warning', path: 'session', code: 'launch-record-unavailable',
        message: '已取得会话 ID，启动回执未能保存。请通过此 ID 检查会话。',
      }],
    }
  }
  return result
}
