/** Horon Python 进程的 spawn（旧包 harness.js 的 runPython 与解释器默认值）。 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { HarnessConfig } from './types.ts'

// Defaults must not carry anybody's absolute path: a clone on another machine has to work with
// no `root`/`python` at all. The Horon repository is `~/horon` unless the profile says otherwise.
export function defaultRoot(): string {
  return path.join(os.homedir(), 'horon')
}

// The interpreter that has fastapi + uvicorn: the repository venv when it exists, else PATH python.
export function defaultPython(root: string): string {
  const venv =
    process.platform === 'win32'
      ? path.join(root, '.venv', 'Scripts', 'python.exe')
      : path.join(root, '.venv', 'bin', 'python')
  return existsSync(venv) ? venv : 'python'
}

const UTF8_ENV = { PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }

export interface HarnessSettings {
  readonly root: string
  readonly python: string
}

export function settings(config?: HarnessConfig | undefined): HarnessSettings {
  const root = config?.root ?? defaultRoot()
  return { root, python: config?.python ?? defaultPython(root) }
}

export interface PythonRunResult {
  readonly code: number | null
  readonly out: string
  readonly err: string
  readonly notReady?: string | undefined
}

/** Run `python <script> <args>` in the Horon root, feeding `stdin`; resolve {code, out, err}. */
export function runPython(
  config: HarnessConfig,
  script: string,
  args: readonly string[],
  { stdin, env, signal, timeoutMs }: { stdin?: string | undefined; env?: Record<string, string> | undefined; signal?: AbortSignal | undefined; timeoutMs?: number | undefined } = {},
): Promise<PythonRunResult> {
  return runPythonFile(config, { relative: script }, args, { stdin, env, signal, timeoutMs })
}

/**
 * Run a Python script by absolute path (for example the module-asset gateway wrapper) with the
 * same interpreter, cwd (Horon root), env and stdin handling as `runPython`.
 */
export function runPythonFile(
  config: HarnessConfig,
  script: { relative: string } | { absolute: string },
  args: readonly string[],
  { stdin, env, signal, timeoutMs }: { stdin?: string | undefined; env?: Record<string, string> | undefined; signal?: AbortSignal | undefined; timeoutMs?: number | undefined } = {},
): Promise<PythonRunResult> {
  return new Promise<PythonRunResult>((resolve, reject) => {
    const spawnIt = (): void => {
      const { root, python } = settings(config)
      const target = 'absolute' in script ? script.absolute : path.join(root, script.relative)
      const child = spawn(python, [target, ...args], {
        cwd: root,
        env: { ...process.env, ...UTF8_ENV, ...(config.env ?? {}), ...env },
        shell: false,
        windowsHide: true,
        signal,
      })
      const out: Buffer[] = []
      const err: Buffer[] = []
      const timer = timeoutMs ? setTimeout(() => child.kill(), timeoutMs) : undefined
      child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
      child.stderr.on('data', (chunk: Buffer) => err.push(chunk))
      child.on('error', (e) => {
        clearTimeout(timer)
        reject(e)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        resolve({ code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') })
      })
      child.stdin.on('error', () => {})
      child.stdin.end(stdin ?? '')
    }
    if (typeof config.ensureRuntime !== 'function') {
      spawnIt()
      return
    }
    config
      .ensureRuntime()
      .then((pending) => {
        if (pending) {
          resolve({ code: 0, out: '', err: '', notReady: pending })
          return
        }
        spawnIt()
      })
      .catch((error: unknown) => {
        resolve({ code: 0, out: '', err: '', notReady: error instanceof Error ? error.message : String(error) })
      })
  })
}
