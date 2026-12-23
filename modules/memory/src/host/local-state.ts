/** 本地运行时在**本进程里**的准备状态（旧包 local.js 的模块级 `init`，逐字段照搬）。 */
import type { LocalSettings, RuntimeState } from './local-types.ts'

export interface InitState {
  key: string
  state: string
  step: number
  label: string
  startedAt: number
  error: string
  promise: Promise<RuntimeState> | null
  root: string
  python: string
}

export const init: InitState = {
  key: '',
  state: 'idle',
  step: 0,
  label: '',
  startedAt: 0,
  error: '',
  promise: null,
  root: '',
  python: '',
}

export function setStep(step: number, label: string, log?: ((message: string) => void) | undefined): void {
  init.step = step
  init.label = label
  if (log) log(label)
}

export function runtimeKey(s: LocalSettings): string {
  return [s.dataDir, s.sourceDir, s.managed ? s.venvDir : s.python].join('|')
}
