import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

// DSH client-hmr observes entry stat, not sibling chunks. The entry itself can be
// byte-identical when only a lazy page changes, and pnpm may reuse its inode.
export function clientStamp(dir) {
  const entry = path.join(dir, 'dist', 'client.js')
  if (fs.realpathSync(entry) !== fs.realpathSync(dir) + '/dist/client.js') throw new Error('浏览器入口路径异常')
  const { mtimeMs, ctimeMs, size } = fs.statSync(entry)
  return { entry, revision: `${mtimeMs}:${ctimeMs}:${size}` }
}

export function publishClient(dir, prior) {
  const { entry, revision } = clientStamp(dir)
  if (entry !== prior.entry) throw new Error('浏览器入口已移动，需重启')
  if (revision !== prior.revision) return
  // Never touch timestamps on a file hard-linked to the shared package store.
  const tmp = `${entry}.${randomUUID()}.tmp`
  fs.copyFileSync(entry, tmp, fs.constants.COPYFILE_EXCL)
  try {
    fs.renameSync(tmp, entry)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
  if (clientStamp(dir).revision === prior.revision) throw new Error('无法更新浏览器产物标记，请用 --restart 重试')
}
