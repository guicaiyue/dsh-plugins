import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('design spec and all three designs validate', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/cli.mjs'), 'spec', 'validate', '--root', ROOT], {
    encoding: 'utf8',
  })
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout)
  assert.equal(out.ok, true)
  assert.deepEqual(out.errors, [])
  assert.deepEqual(out.designs.map((d) => d.id).sort(), ['mist', 'paper', 'stone'])
})

test('client/client.js matches design/ and spec/kit.css', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/build.mjs'), '--check'], { encoding: 'utf8' })
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
})
