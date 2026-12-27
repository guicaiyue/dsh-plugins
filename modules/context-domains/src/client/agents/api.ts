import type { ContextDomainsKit } from '../kit/index.ts'
import type { AgentPageMemory } from './memory.ts'

function kitOf(): ContextDomainsKit | undefined {
  const holder = globalThis as typeof globalThis & { __dshContextDomainsKit?: ContextDomainsKit }
  return holder.__dshContextDomainsKit
}

export function agentPageMemory(): AgentPageMemory | undefined {
  return kitOf()?.agentPageMemory as AgentPageMemory | undefined
}

export function contextRequest<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const kit = kitOf()
  if (kit === undefined) return Promise.reject(new Error('环境调控浏览器入口尚未就绪。'))
  return kit.call<T>(path, body, signal)
}

export function openSession(id: string, parentSessionId?: string): boolean {
  try {
    return kitOf()?.openSession?.(id, parentSessionId) ?? false
  } catch {
    return false
  }
}

export function workspaceOptions(): readonly { workspaceId: string; title: string }[] {
  try {
    return kitOf()?.workspaces?.() ?? []
  } catch {
    return []
  }
}

export function agentRequest<T>(endpoint: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  return contextRequest<T>(`/agents/${endpoint}`, body, signal)
}

export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : '请求未完成。'
}

export function errorCode(cause: unknown): string | undefined {
  if (typeof cause !== 'object' || cause === null || !('code' in cause)) return undefined
  return typeof cause.code === 'string' ? cause.code : undefined
}

export function errorStatus(cause: unknown): number | undefined {
  if (typeof cause !== 'object' || cause === null || !('status' in cause)) return undefined
  return typeof cause.status === 'number' ? cause.status : undefined
}

export function requestId(): string {
  const random = globalThis.crypto
  if (typeof random.randomUUID === 'function') return random.randomUUID()
  const bytes = random.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function detailEndpoint(id: string, version?: number): string {
  const query = new URLSearchParams({ id })
  if (version !== undefined) query.set('version', String(version))
  return `detail?${query}`
}

export function formatDate(value: string | number | undefined): string {
  if (value === undefined) return '未读取'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '未读取' : date.toLocaleString()
}
