type Completion = { projectId: string; diagramId: string; project: string; title: string; at: number }
type Inbox = { receiveDiagrams(rows: Completion[]): void }

/** 常驻入口跟踪出图，不依赖工作台是否还在。请求串行，提交任务后立即恢复快轮询。 */
export function watchCompletions() {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function' || !window.addEventListener) return
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending = false
  let again = false
  function poll() { void refresh() }
  async function refresh() {
    clearTimeout(timer)
    if (pending) { again = true; return }
    pending = true
    let delay = 30000
    try {
      const response = await window.fetch('/dsh-archify-projects/projects?view=completions', {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]), cache: 'no-store',
      })
      if (response.status === 404) { pending = false; return }
      const result = await response.json()
      if (controller.signal.aborted) return
      if (result.ok && Array.isArray(result.value?.diagrams)) {
        const inbox = Reflect.get(globalThis, Symbol.for('dsh-harness.notifications')) as Inbox | undefined
        inbox?.receiveDiagrams(result.value.diagrams)
        if (result.value.running) delay = 2500
      }
    } catch { /* 宿主重启或断网时保留上次快照 */ }
    pending = false
    if (!controller.signal.aborted) timer = setTimeout(poll, again ? 0 : delay)
    again = false
  }
  window.addEventListener('archify:submitted', poll)
  poll()
  return () => {
    window.removeEventListener('archify:submitted', poll)
    controller.abort()
    clearTimeout(timer)
  }
}
