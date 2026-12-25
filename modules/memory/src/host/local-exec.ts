/** 本地运行时的子进程执行：`frontend/cli.py` 与独立 Python 脚本，一律 spawn 数组、不经过 shell。 */

import { spawn } from 'node:child_process'
import path from 'node:path'
import { modelEnv } from './model-env.ts'
import { outboundModeEnv } from './outbound.ts'
import { UTF8_ENV } from './local-files.ts'
import type { LocalSettings, RunOptions, RunResult } from './local-types.ts'

export function localEnv(s: LocalSettings, models?: Readonly<Record<string, unknown>> | undefined): Record<string, string> {
  const root = s.root
  return {
    HORON_DB: s.dbFile,
    HORON_LOCAL_DIR: s.localDir,
    HORON_ROOT: root,
    PYTHONPATH: [root, path.join(root, 'vendor'), process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
    ...modelEnv(models ?? {}),
    // 网关包装脚本（dsh_gateway.py）读的显式模式标记；不写进 models 记录。
    ...outboundModeEnv(models ?? {}),
  }
}

function spawnPython(
  s: LocalSettings,
  models: Readonly<Record<string, unknown>> | undefined,
  script: string,
  args: readonly string[],
  { stdin, signal, timeoutMs, env }: RunOptions,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(s.python, [script, ...args], {
      cwd: s.srcDir,
      env: { ...process.env, ...UTF8_ENV, ...localEnv(s, models), ...(env ?? {}) },
      shell: false,
      windowsHide: true,
      signal,
    })
    const out: Buffer[] = []
    const err: Buffer[] = []
    let timedOut = false
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true
          child.kill()
        }, timeoutMs)
      : undefined
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk))
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({
        code,
        out: Buffer.concat(out).toString('utf8'),
        err: Buffer.concat(err).toString('utf8'),
        ...(timedOut ? { timedOut: true } : {}),
      })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(stdin ?? '')
  })
}

export function runLocalCli(
  s: LocalSettings,
  models: Readonly<Record<string, unknown>> | undefined,
  args: readonly string[],
  options: RunOptions = {},
): Promise<RunResult> {
  return spawnPython(s, models, path.join(s.srcDir, 'frontend', 'cli.py'), args, options)
}

// Run a standalone Python script (for example the cockpit graph helper) from the local runtime
// tree with the same interpreter, environment and argument-array spawn as runLocalCli.
export function runLocalScript(
  s: LocalSettings,
  models: Readonly<Record<string, unknown>> | undefined,
  scriptPath: string,
  args: readonly string[],
  options: RunOptions = {},
): Promise<RunResult> {
  return spawnPython(s, models, scriptPath, args ?? [], options)
}
