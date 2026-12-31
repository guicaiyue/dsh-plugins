import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// The shell apply() restores persisted watchers. Never let a host test read the real profile.
export function isolateWatchEnv(test) {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-shell-host-'))
  const keys = { DSH_HOME: 'dsh', GITNEXUS_HOME: 'gitnexus' }
  const previous = new Map(Object.keys(keys).map((key) => [key, process.env[key]]))
  for (const [key, subdir] of Object.entries(keys)) process.env[key] = path.join(fixture, subdir)
  test.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    fs.rmSync(fixture, { force: true, recursive: true })
  })
}
