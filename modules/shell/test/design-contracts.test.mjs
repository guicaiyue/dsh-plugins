import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { queryContracts, resolveContractFiles } from '../src/host/design-library/contracts.ts'
import { createDesignLibraryTool } from '../src/host/design-library/tool.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const sourcePair = {
  contractsFile: path.join(root, 'libs', 'ui-react', 'src', 'contracts.json'),
  docFile: path.join(root, 'libs', 'ui-react', 'CONTRACTS.md'),
}
const candidates = [sourcePair]

test('contracts 查询：无 names 只回 51 项紧凑元数据，传 names 一次返回 ready propsDoc 与 planned 禁用说明', () => {
  const list = queryContracts({}, candidates)
  assert.equal(list.ok, true)
  assert.equal(list.mode, 'list')
  assert.equal(list.total, 51)
  assert.equal(list.readyCount, 43)
  assert.equal(list.plannedCount, 8)
  assert.equal(list.contracts.length, 51)
  assert.equal(list.contracts[0].propsDoc, undefined, '列表态不带长文档')

  const detail = queryContracts({ names: ['card', 'Badge', 'slider', 'split', '不存在组件'] }, candidates)
  assert.equal(detail.mode, 'detail')
  assert.deepEqual(detail.missing, ['不存在组件'])
  const byName = Object.fromEntries(detail.results.map((row) => [row.name, row]))

  assert.equal(byName.card.importable, true)
  assert.equal(byName.card.export, 'Card')
  assert.match(byName.card.propsDoc, /variant/)
  assert.match(byName.card.propsDoc, /header/)

  assert.equal(byName.badge.status, 'ready')
  assert.match(byName.badge.propsDoc, /tone/)

  assert.equal(byName.slider.status, 'planned')
  assert.equal(byName.slider.importable, false)
  assert.match(byName.slider.guidance, /禁止 import/)

  // 多导出契约：split（Split, ListDetail）一次带回两个组件的文档
  assert.match(byName.split.propsDoc, /ListDetail/)
  assert.match(byName.split.propsDoc, /Split/)

  // 用导出名也能精确查
  const byExport = queryContracts({ names: ['StatusAlert'] }, candidates)
  assert.equal(byExport.results[0].name, 'alert')
  assert.match(byExport.results[0].propsDoc, /tone/)
})

test('contracts 查询：脱离 monorepo 相对路径，只从安装包资产目录解析仍可用', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsg-contracts-assets-'))
  try {
    const installedAssets = path.join(tmp, 'lib', 'modules', 'shell', 'assets', 'ui-react')
    fs.mkdirSync(installedAssets, { recursive: true })
    fs.copyFileSync(sourcePair.contractsFile, path.join(installedAssets, 'contracts.json'))
    fs.copyFileSync(sourcePair.docFile, path.join(installedAssets, 'CONTRACTS.md'))

    const installedPair = {
      contractsFile: path.join(installedAssets, 'contracts.json'),
      docFile: path.join(installedAssets, 'CONTRACTS.md'),
    }
    assert.deepEqual(resolveContractFiles([installedPair]), installedPair)
    assert.equal(resolveContractFiles([{ contractsFile: '/nonexistent/a.json', docFile: '/nonexistent/b.md' }]), null)

    const out = queryContracts({ id: 'button' }, [installedPair])
    assert.equal(out.results[0].name, 'button')
    assert.match(out.results[0].propsDoc, /variant/)
    assert.equal(out.results[0].importFrom, '@dsh-harness/ui-react')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('design_library 工具暴露 contracts action：参数校验与只读不落盘', async () => {
  const tool = createDesignLibraryTool({})
  assert.ok(tool.parameters.properties.action.enum.includes('contracts'))
  assert.ok(tool.parameters.properties.names)

  const res = JSON.parse(await tool.execute({ action: 'contracts', names: ['card'] }))
  assert.equal(res.ok, true)
  assert.equal(res.results[0].name, 'card')

  const bad = JSON.parse(await tool.execute({ action: 'contracts', names: 'card' }))
  assert.equal(bad.ok, false)
  assert.equal(bad.error.code, 'invalid-field')
})
