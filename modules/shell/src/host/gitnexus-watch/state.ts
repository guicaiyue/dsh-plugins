/**
 * 用户 opt-in 的持久化状态：`$DSH_HOME/gitnexus-watch.json`。
 *
 * 文档形状（版本 1）：`{ "version": 1, "enabled": ["<canonical repo path>", ...] }`。
 * 只存 canonical 绝对路径；默认（文件不存在）是空集 —— 所有监听默认关闭。
 * 写经 kernel 的原子写（临时文件 + rename + 0600），读损坏文件时带 warning 退回空集，
 * 但不会在 GET 时覆盖用户文件。
 */
import { isAbsolute, join } from 'node:path'

import { JsonFileError, messageOf, readJsonFile, writeJsonFile } from '@dsh-harness/kernel'

import { STATE_FILE_NAME, STATE_VERSION } from './constants.ts'

export interface WatchStateRead {
  readonly enabled: ReadonlySet<string>
  readonly warning?: string
}

export function resolveWatchStateFile(dshHome: string): string {
  return join(dshHome, STATE_FILE_NAME)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function readWatchState(file: string): Promise<WatchStateRead> {
  let parsed: unknown
  try {
    parsed = await readJsonFile<unknown>(file)
  } catch (error) {
    if (error instanceof JsonFileError && error.code === 'not-found') {
      return { enabled: new Set() }
    }
    return {
      enabled: new Set(),
      warning: `GitNexus watch state file is unreadable (${messageOf(error)}); enabled set treated as empty`,
    }
  }
  if (!isRecord(parsed)) {
    return {
      enabled: new Set(),
      warning: 'GitNexus watch state file is malformed (not a JSON object); enabled set treated as empty',
    }
  }
  const raw = parsed.enabled
  if (!Array.isArray(raw)) {
    return {
      enabled: new Set(),
      warning: 'GitNexus watch state file is malformed (enabled is not an array); enabled set treated as empty',
    }
  }
  const enabled = new Set<string>()
  let dropped = 0
  for (const item of raw) {
    if (typeof item !== 'string') {
      dropped += 1
      continue
    }
    const value = item.trim()
    if (value === '' || value.includes('\0') || !isAbsolute(value)) {
      dropped += 1
      continue
    }
    enabled.add(value)
  }
  if (dropped > 0) {
    return {
      enabled,
      warning: `GitNexus watch state file has ${String(dropped)} invalid enabled path(s) ignored`,
    }
  }
  return { enabled }
}

export async function writeWatchState(file: string, enabled: ReadonlySet<string>): Promise<void> {
  await writeJsonFile(file, { version: STATE_VERSION, enabled: [...enabled].sort() })
}
