import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('npm pack includes every runtime entry, docs, locale, icon, and license', async () => {
  const output = execFileSync('npm', ['pack', '--dry-run', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  })
  const info = Object.values(JSON.parse(output))[0]
  const files = new Set(info.files.map(file => file.path))
  for (const required of [
    'package.json',
    'index.js',
    'lib/config.js',
    'lib/errors.js',
    'lib/mask.js',
    'lib/records.js',
    'lib/fallbacks.js',
    'lib/legacy.js',
    'lib/policy.js',
    'lib/vault-client.js',
    'lib/session.js',
    'lib/item-codec.js',
    'lib/provider.js',
    'lib/http.js',
    'lib/crypto/kdf.js',
    'lib/crypto/hkdf.js',
    'lib/crypto/enc-string.js',
    'lib/crypto/keys.js',
    'client/client.js',
    'cordis.patch.yml',
    'locale/en.json',
    'locale/zh.json',
    'icon.svg',
    'assets/icon-180.png',
    'docs/market/guicaiyue__dsh-plugins--packages-dsh-credentials-vaultwarden.yml',
    'README.md',
    'LICENSE',
  ]) {
    assert.ok(files.has(required), `packed tarball is missing ${required}`)
  }
  assert.ok(![...files].some(file => file.startsWith('test/')), 'tests must not be packed')
  assert.ok(![...files].some(file => file.startsWith('node_modules/')), 'node_modules must not be packed')
  assert.ok(![...files].some(file => file.includes('.credentials') || file.endsWith('state.json')))

  const pkg = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.name, '@xirizhi/dsh-credentials-vaultwarden')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh?.client?.platform, 'web')
  assert.equal(pkg.dsh?.client?.immediately, true)
  assert.deepEqual(Object.keys(pkg.dependencies), ['yaml'])
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./client'], './client/client.js')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.exports['./icon'], './icon.svg')

  // PNG IHDR: 180 x 180 RGBA.
  const png = await readFile(path.join(ROOT, 'assets', 'icon-180.png'))
  assert.equal(png.subarray(1, 4).toString('ascii'), 'PNG')
  assert.equal(png.readUInt32BE(16), 180)
  assert.equal(png.readUInt32BE(20), 180)
})
