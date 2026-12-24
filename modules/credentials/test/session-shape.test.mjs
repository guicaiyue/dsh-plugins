/**
 * VaultSession 形状守卫（F2）：公开面在类原型上、不再运行时拼装原型、方法签名不写 this: any。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const libDir = fileURLToPath(new URL('../src/host/lib/', import.meta.url))

test('会话公开面都在类原型上，不再运行时拼装原型（源码守卫）', async () => {
  const { VaultSession } = await import('../src/host/lib/session.ts')
  const methods = [
    'start', 'ensureReady', 'refresh', 'dispose', 'status',
    'getRef', 'setRef', 'unsetRef',
    'getCredentialEntry', 'listCredentialEntries', 'listLegacyRefEntries',
    'getRecord', 'getRecordEntry', 'listRecordEntries',
    'createCredential', 'updateCredential', 'deleteCredential',
    'modifyRecord', 'deleteRecord', 'tryImportLegacy', 'tryMigrateOldRefs',
  ]
  for (const name of methods) {
    assert.equal(typeof VaultSession.prototype[name], 'function', `${name} must be a prototype method`)
  }
  const files = (await readdir(libDir)).filter(name => /^session.*\.ts$/.test(name))
  assert.ok(files.includes('session.ts'))
  for (const file of files) {
    const source = await readFile(path.join(libDir, file), 'utf8')
    assert.equal(/Object\.assign\s*\(\s*VaultSession\.prototype/.test(source), false, `${file} 不得运行时拼装原型`)
    assert.equal(/this:\s*any/.test(source), false, `${file} 不得用 this: any 接收者`)
    assert.equal(/Record<string,\s*any>\s*=\s*\{/.test(source), false, `${file} 不得导出 any 方法组`)
  }
})
