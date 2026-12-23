/**
 * K12a 检查探针 2：leftpanel 并发的两次 POST（一次改 hidden、一次改 collection）是否丢更新。
 *
 * 用被测包 index.js 的 apply() 取到真实路由 handler，状态落在临时 DSH_HOME（mkdtemp），
 * 不碰 ~/.dsh。期望（BLOCKED.md #2）：后写的整体覆盖先写的 → hidden 更新丢失。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const HOST = await import(pathToFileURL(new URL('../packages/dsh-leftpanel/index.js', import.meta.url).pathname).href)

const dir = await mkdtemp(join(tmpdir(), 'chk-k12a-post-'))
const warnings = []
let handler
const ctx = {
  inject(names, callback) {
    callback({
      connection: {
        fetch: {
          register(route) {
            handler = route.fetch
            return () => {}
          },
        },
      },
    })
  },
  effect(factory) {
    const dispose = factory()
    return typeof dispose === 'function' ? dispose : () => {}
  },
  logger: { warn: (message) => warnings.push(message) },
}
process.env.DSH_HOME = dir
try {
  HOST.apply(ctx)
  if (typeof handler !== 'function') throw new Error('state route not registered')
  const request = (method, body) =>
    handler(
      new Request('http://local' + HOST.STATE_PATH, {
        method,
        ...(body === undefined ? {} : { body }),
      }),
    )

  const warm = await request('GET')
  console.log('warm GET:', warm.status, await warm.text())

  const [r1, r2] = await Promise.all([
    request('POST', JSON.stringify({ hidden: ['plugins'] })),
    request('POST', JSON.stringify({ collection: { enabled: false, selectedId: 'horon' } })),
  ])
  console.log('r1 (hidden POST):    ', r1.status, await r1.text())
  console.log('r2 (collection POST):', r2.status, await r2.text())

  const raw = await readFile(join(dir, 'left-panel.json'), 'utf8')
  console.log('final file:', raw.trim())

  const final = JSON.parse(raw)
  const lostHidden = !final.hidden.includes('plugins')
  console.log(lostHidden ? 'BUG REPRODUCED: the hidden update was lost' : 'NOT REPRODUCED: both halves survived')
  process.exitCode = lostHidden ? 0 : 1
} finally {
  if (process.env.DSH_HOME === dir) delete process.env.DSH_HOME
  await rm(dir, { recursive: true, force: true })
}
