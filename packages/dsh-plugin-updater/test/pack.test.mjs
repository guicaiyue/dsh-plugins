import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { test } from 'node:test'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('npm pack includes every runtime entry (version.js regression)', () => {
  const output = execFileSync('npm', ['pack', '--dry-run', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  })
  const info = Object.values(JSON.parse(output))[0]
  const files = new Set(info.files.map((file) => file.path))
  for (const required of [
    'index.js',
    'version.js',
    'lib/updater.js',
    'lib/releases.js',
    'lib/http.js',
    'lib/tool.js',
    'client/client.js',
    'cordis.patch.yml',
    'locale/zh.json',
    'locale/en.json',
    'icon.svg',
    'README.md',
    'LICENSE',
  ]) {
    assert.ok(files.has(required), `packed tarball is missing ${required}`)
  }
})
