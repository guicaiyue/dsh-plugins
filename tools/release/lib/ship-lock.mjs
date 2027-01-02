import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export function shipDir(root) {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: root, encoding: 'utf8',
  }).trim()
  return path.join(common, 'dsh-ship')
}

// flock locks the open file description shared with the child, not the pathname.
// The parent keeps it alive for the callback; even SIGKILL releases the lock.
export async function withShipLock(root, callback) {
  const dir = shipDir(root)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const fd = fs.openSync(path.join(dir, 'operation.lock'), 'a', 0o600)
  try {
    const lock = spawnSync('flock', ['-n', '3'], { stdio: ['ignore', 'ignore', 'inherit', fd] })
    if (lock.error) throw lock.error
    if (lock.status !== 0) throw new Error('无法获取合入/上线锁，请用 pnpm ship:status 查看当前任务')
    return await callback(dir)
  } finally {
    fs.closeSync(fd)
  }
}
