/**
 * CR1 检查用的观察者行（独立写法，不复用开发 probe）。
 * 通过公开路径 ctx.inject(['credentials']) 取服务，记录：
 *   - 服务是不是门面（有 harnessStatus）、9 个方法在不在；
 *   - loader 里与 credentials 相关的行（disabled / fiber 状态）；
 *   - resolve 种子 key、写/读、切后端后的状态（orchestrator 改用户层补丁驱动）。
 * 结果写 $CHK_PROBE_OUT（JSON），供 run-check 断言。
 */
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const name = 'cr1-chk-probe'
export const inject = []

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const METHODS = ['resolve', 'describe', 'set', 'unset', 'readRecord', 'describeRecord', 'listRecords', 'modifyRecord', 'deleteRecord']

export function apply(ctx) {
  const outFile = process.env.CHK_PROBE_OUT
  if (!outFile) return
  const result = { pid: process.pid, steps: [], errors: [], done: false }
  const flush = () => {
    try {
      mkdirSync(path.dirname(outFile), { recursive: true })
      writeFileSync(outFile, `${JSON.stringify(result, null, 2)}\n`)
    } catch {}
  }
  const step = (name, value) => {
    result.steps.push({ name, value, at: Date.now() })
    flush()
  }
  const errText = (e) => String(e?.message ?? e)

  function rows() {
    try {
      const loader = ctx.get('loader')
      const out = []
      for (const entry of loader.entries()) {
        const id = String(entry.options?.id ?? '')
        const nm = String(entry.options?.name ?? '')
        if (!id.includes('credential') && !nm.includes('credential')) continue
        out.push({ id, name: nm, disabled: entry.disabled === true, fiber: entry.fiber ? entry.fiber.state : null })
      }
      return out
    } catch (e) {
      return { error: errText(e) }
    }
  }

  const events = { ref: 0, record: 0 }
  ctx.on('credentials/reference-updated', () => { events.ref += 1 })
  ctx.on('credentials/record-updated', () => { events.record += 1 })

  // 支持外部命令注入（orchestrator 写 $CHK_PROBE_CMD，探针轮询执行），用于在同一次运行时里
  // 让脚本在切换后主动调服务（而不是只在启动时取一次）。
  const cmdFile = process.env.CHK_PROBE_CMD
  let cursor = 0
  async function runCommands(svc) {
    if (!cmdFile) return
    let text = ''
    try { text = readFileSync(cmdFile, 'utf8') } catch { return }
    const lines = text.split('\n').filter((l) => l.trim() !== '')
    while (cursor < lines.length) {
      const line = lines[cursor]
      cursor += 1
      let cmd
      try { cmd = JSON.parse(line) } catch { continue }
      try {
        if (cmd.op === 'status') step(cmd.id, svc.harnessStatus?.() ?? null)
        else if (cmd.op === 'resolve') step(cmd.id, (await svc.resolve(cmd.ref)) ?? null)
        else if (cmd.op === 'set') { await svc.set(cmd.ref, cmd.value); step(cmd.id, 'ok') }
        else if (cmd.op === 'unset') { await svc.unset(cmd.ref); step(cmd.id, 'ok') }
        else if (cmd.op === 'listRecords') step(cmd.id, await svc.listRecords())
        else if (cmd.op === 'rows') step(cmd.id, rows())
        else if (cmd.op === 'done') { result.done = true; step(cmd.id, events) }
      } catch (e) {
        step(cmd.id, { error: errText(e), code: e?.code ?? null })
      }
      flush()
    }
  }

  ctx.inject(['credentials'], async (scoped) => {
    const svc = scoped.get('credentials')
    step('service', {
      isFacade: typeof svc?.harnessStatus === 'function',
      ctor: String(svc?.constructor?.name ?? 'unknown'),
      status: typeof svc?.harnessStatus === 'function' ? svc.harnessStatus() : null,
      methods: METHODS.filter((m) => typeof svc?.[m] === 'function'),
    })
    step('loaderRows.boot', rows())
    if (cmdFile) {
      for (;;) {
        await runCommands(svc)
        if (result.done) break
        await sleep(200)
      }
      return
    }
    // 没有命令文件时的默认探测：读种子 + 写一个值。
    try {
      step('resolve.SEED', (await svc.resolve('CHECK_SEED')) ?? null)
    } catch (e) {
      step('resolve.SEED', { error: errText(e), code: e?.code ?? null })
    }
    step('done', events)
    result.done = true
    flush()
  })
}
