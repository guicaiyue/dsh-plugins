import { Context } from '/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/cordis/lib/index.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ws = { register() { return () => {} } }
const out = []

// A: inject 带 connection，但只提供 webServer → apply 会不会被调用
{
  const ctx = new Context()
  ctx.provide('webServer', ws)
  let applied = false
  ctx.plugin({ name: 'A', inject: ['webServer', 'connection'], apply() { applied = true } })
  await sleep(100)
  out.push({ case: 'A inject=[webServer,connection] 只给 webServer', applied })
  ctx.provide('connection', { requestRejection: () => 403 })
  await sleep(100)
  out.push({ case: 'A 后来补上 connection', applied })
}
// B: inject 只有 webServer；apply 里读 ctx.connection 与 ctx.get('connection')
{
  const ctx = new Context()
  ctx.provide('webServer', ws)
  let applied = false, propThrew = null, getBefore
  ctx.plugin({
    name: 'B', inject: ['webServer'],
    apply(c) {
      applied = true
      try { void c.connection } catch (e) { propThrew = e.message }
      getBefore = c.get('connection')
    },
  })
  await sleep(100)
  out.push({ case: 'B inject=[webServer] 只给 webServer：apply', applied, propThrew, getBefore: String(getBefore) })
}
// C: 先 provide connection 再 plugin（inject 只有 webServer）
{
  const ctx = new Context()
  ctx.provide('webServer', ws)
  ctx.provide('connection', { requestRejection: () => 403 })
  let propThrew = null, getRejection
  ctx.plugin({
    name: 'C', inject: ['webServer'],
    apply(c) {
      try { void c.connection } catch (e) { propThrew = e.message }
      getRejection = typeof c.get('connection')?.requestRejection
    },
  })
  await sleep(100)
  out.push({ case: 'C 先 provide connection 再 plugin：ctx.connection 抛错 / ctx.get().requestRejection', propThrew, getRejection })
}
for (const line of out) console.log(JSON.stringify(line))
