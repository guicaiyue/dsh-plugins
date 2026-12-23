/**
 * CR1 隔离 DSH 实测的观察者行。
 *
 * 在真 DSH 0.3 里通过公开路径 `ctx.inject(['credentials'])` 拿到 `credentials` 服务，做一串
 * 读写/切换/降级动作，并把每一步写进 `$CR1_PROBE_OUT`（JSON），供 orchestrator 断言。
 * 不依赖任何仓库内代码；所有证据都来自真实运行的门面与两个后端。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const name = 'cr1-probe'
export const inject = []

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function errorText(error) {
  return String(error?.message ?? error)
}

export function apply(ctx) {
  const outFile = process.env.CR1_PROBE_OUT
  if (!outFile) return
  const result = { pid: process.pid, steps: [], errors: [], done: false }
  const flush = () => {
    try {
      mkdirSync(path.dirname(outFile), { recursive: true })
      writeFileSync(outFile, `${JSON.stringify(result, null, 2)}\n`)
    } catch {
      /* 写证据失败不影响被测逻辑 */
    }
  }
  const step = (name, value) => {
    result.steps.push({ name, value, at: Date.now() })
    flush()
  }

  const events = { ref: 0, record: 0, lastRef: null, lastRecord: null }
  ctx.on('credentials/reference-updated', (ref) => {
    events.ref += 1
    events.lastRef = String(ref)
  })
  ctx.on('credentials/record-updated', (key) => {
    events.record += 1
    events.lastRecord = String(key)
  })

  function loaderRows() {
    try {
      const loader = ctx.get('loader')
      const rows = []
      for (const entry of loader.entries()) {
        const id = String(entry.options?.id ?? '')
        const rowName = String(entry.options?.name ?? '')
        if (!id.includes('credential') && !rowName.includes('credential')) continue
        rows.push({
          id,
          name: rowName,
          disabled: entry.disabled === true,
          fiber: entry.fiber ? entry.fiber.state : null,
        })
      }
      return rows
    } catch (error) {
      return { error: errorText(error) }
    }
  }

  async function waitFor(predicate, timeoutMs) {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      let ok = false
      try {
        ok = predicate() === true
      } catch {
        ok = false
      }
      if (ok) return true
      if (Date.now() > deadline) return false
      await sleep(150)
    }
  }

  ctx.inject(['credentials'], async (scoped) => {
    const svc = scoped.get('credentials')
    step('service', {
      hasHarnessStatus: typeof svc?.harnessStatus === 'function',
      status: typeof svc?.harnessStatus === 'function' ? svc.harnessStatus() : null,
      methods: ['resolve', 'describe', 'set', 'unset', 'readRecord', 'describeRecord', 'listRecords', 'modifyRecord', 'deleteRecord']
        .filter((method) => typeof svc?.[method] === 'function'),
    })
    step('loaderRows.boot', loaderRows())
    const initial = typeof svc?.harnessStatus === 'function' ? svc.harnessStatus() : null
    if (initial !== null && initial.backend === null) {
      // 冷启动就没有后端（配置缺字段 / 后端建不起来）：验证调用拿到明确错误，不是静默回退。
      let rejected = null
      try {
        await svc.resolve('CR1_KEY')
      } catch (error) {
        rejected = { code: error?.code ?? null, message: errorText(error) }
      }
      step('coldStart.resolve', rejected)
      result.done = true
      step('done', { coldStart: true, events })
      return
    }
    try {
      // 1) local 后端：读种子 ref、写/读/删、事件
      step('local.resolve.CR1_KEY', (await svc.resolve('CR1_KEY')) ?? null)
      await svc.set('CR1_WRITE', 'cr1-local-write')
      step('local.resolve.CR1_WRITE', (await svc.resolve('CR1_WRITE')) ?? null)
      await svc.unset('CR1_WRITE')
      step('local.resolve.CR1_WRITE.afterUnset', (await svc.resolve('CR1_WRITE')) ?? null)
      // 只在 local 存储里存在的 ref：切到 vaultwarden 后应当读不到（换后端 = 换 ref/record 空间）。
      await svc.set('CR1_LOCAL_ONLY', 'cr1-local-only')
      step('local.resolve.CR1_LOCAL_ONLY', (await svc.resolve('CR1_LOCAL_ONLY')) ?? null)
      step('events.afterLocalWrites', { ...events })

      // 2) 切到 vaultwarden（orchestrator 改用户层补丁触发 volatile-update）
      const toVault = await waitFor(() => svc.harnessStatus?.().backend === 'vaultwarden', 45000)
      step('wait.vaultwarden', { ok: toVault, status: svc.harnessStatus?.() })
      if (toVault) {
        // 换后端 = 换 record 空间：local 的 CR1_KEY 在 vaultwarden 里读不到
        step('vault.resolve.CR1_KEY', (await svc.resolve('CR1_KEY')) ?? null)
        step('vault.resolve.CR1_LOCAL_ONLY', (await svc.resolve('CR1_LOCAL_ONLY')) ?? null)
        await svc.set('CR1_VAULT_KEY', 'cr1-vault-secret')
        step('vault.resolve.CR1_VAULT_KEY', (await svc.resolve('CR1_VAULT_KEY')) ?? null)
        await svc.modifyRecord('cr1-probe/sample', async () => ({ kind: 'api-key', key: 'probe-key' }))
        step('vault.readRecord', (await svc.readRecord('cr1-probe/sample')) ?? null)
        step('vault.listRecords', await svc.listRecords())
        await svc.deleteRecord('cr1-probe/sample')
        step('events.afterVaultWrites', { ...events })
      }

      // 3) 切回 local
      const toLocal = await waitFor(() => svc.harnessStatus?.().backend === 'local', 45000)
      step('wait.local', { ok: toLocal, status: svc.harnessStatus?.() })
      if (toLocal) {
        step('local.resolve.CR1_KEY.again', (await svc.resolve('CR1_KEY')) ?? null)
        step('local.resolve.CR1_VAULT_KEY', (await svc.resolve('CR1_VAULT_KEY')) ?? null)
        step('local.resolve.CR1_LOCAL_ONLY.again', (await svc.resolve('CR1_LOCAL_ONLY')) ?? null)
      }

      // 4) 坏配置（vaultwarden 缺 password）→ 保留 local 并记 backendError
      const degraded = await waitFor(() => {
        const status = svc.harnessStatus?.()
        return status !== undefined && status.backend === 'local' && typeof status.backendError === 'string'
      }, 45000)
      step('wait.degrade', { ok: degraded, status: svc.harnessStatus?.() })
      if (degraded) step('degrade.resolve.CR1_KEY', (await svc.resolve('CR1_KEY')) ?? null)

      step('loaderRows.final', loaderRows())
      result.done = true
      step('done', { events, status: svc.harnessStatus?.() })
    } catch (error) {
      result.errors.push(String(error?.stack ?? error))
      flush()
    }
  })
}
