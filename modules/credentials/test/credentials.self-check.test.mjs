// modules/credentials/test/credentials.self-check.test.mjs
// 门面自检：DSH 的 `credentials` 服务如果长出第 10 个抽象方法，门面转发就会有缺口。
// 这里直接读 DSH 包的类型声明（`@deepseek-ai/dsh-credentials`）核对 9 个方法清单，
// 并验证运行时「后端缺方法」的点名逻辑。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'

import {
  abstractMethodsInDeclaration,
  backendMethodNames,
  implementedCredentialMethods,
  missingCredentialMethods,
} from '../src/host/self-check.ts'
import { CREDENTIAL_METHODS, CREDENTIAL_WRITE_METHODS } from '../src/host/types.ts'

const require = createRequire(import.meta.url)

/** DSH 的 `CredentialProvider` 类型声明文件路径。 */
function dshCredentialsTypes() {
  const pkg = require.resolve('@deepseek-ai/dsh-credentials/package.json')
  return path.join(path.dirname(pkg), 'lib/types/index.d.ts')
}

test('DSH 抽象类的方法面与门面转发的 9 个方法一致（DSH 加第 10 个方法时这里会红）', () => {
  const source = readFileSync(dshCredentialsTypes(), 'utf8')
  const abstract = abstractMethodsInDeclaration(source)
  assert.deepEqual(
    abstract,
    [...CREDENTIAL_METHODS],
    'DSH 的 credentials 抽象方法变了：门面要补转发（facade.ts 的 CREDENTIAL_METHODS）与事件/自检',
  )
})

test('9 个方法名就是 DSH 的接口面：4 个写方法在前面的清单里', () => {
  assert.deepEqual([...CREDENTIAL_METHODS], [
    'resolve',
    'describe',
    'set',
    'unset',
    'readRecord',
    'describeRecord',
    'listRecords',
    'modifyRecord',
    'deleteRecord',
  ])
  assert.deepEqual([...CREDENTIAL_WRITE_METHODS], ['set', 'unset', 'modifyRecord', 'deleteRecord'])
})

test('abstractMethodsInDeclaration 只认 abstract 方法声明', () => {
  const source = [
    'export declare abstract class CredentialProvider extends Service {',
    '    constructor(ctx: Context);',
    '    abstract resolve(ref: CredentialRef): Promise<unknown>;',
    '    abstract rotate(ref: CredentialRef): Promise<void>;',
    '    protected notifyUpdated(ref: CredentialRef): void;',
    '}',
  ].join('\n')
  assert.deepEqual(abstractMethodsInDeclaration(source), ['resolve', 'rotate'])
  assert.deepEqual(abstractMethodsInDeclaration(''), [])
})

test('missingCredentialMethods 点名缺少的接口方法（不是等消费者撞 TypeError）', () => {
  const complete = Object.fromEntries(CREDENTIAL_METHODS.map((name) => [name, () => {}]))
  assert.deepEqual(missingCredentialMethods(complete), [])
  const partial = { ...complete }
  delete partial.set
  delete partial.deleteRecord
  assert.deepEqual(missingCredentialMethods(partial), ['set', 'deleteRecord'])
  assert.deepEqual(missingCredentialMethods({ resolve: 'not-a-function' }), CREDENTIAL_METHODS)
  assert.deepEqual(missingCredentialMethods(null), [...CREDENTIAL_METHODS])
})

test('backendMethodNames / implementedCredentialMethods 反映真实原型链', () => {
  class Backend {
    resolve() {}
    set() {}
  }
  const instance = new Backend()
  assert.deepEqual(backendMethodNames(instance).sort(), ['resolve', 'set'])
  assert.deepEqual(implementedCredentialMethods(instance).sort(), ['resolve', 'set'])
  assert.deepEqual(backendMethodNames(null), [])
})
