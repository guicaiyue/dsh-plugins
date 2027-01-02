// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { Rail } from '../../src/client/rail.js'
import { fallbackTranslate } from '../../src/client/i18n.js'
import { createProject, emptyGitSnapshot } from '../../src/shared/types.js'

const now = '2027-01-02T00:00:00Z'
const base = createProject({id:'p',name:'demo',repoPath:'/demo',now,git:emptyGitSnapshot(now)})
const structure = {...base.diagrams.structure, branch:'master', status:'ready', htmlPath:'a.html'}
const project = {...base, diagrams:[structure,
  {...structure, id:'c', branch:null, title:'细节图', htmlPath:'b.html'},
]}
const props = {sessionId:'s',
  useTabInfo:()=>({sidebar:{fullscreen:false},tab:{visible:true}}), openStudio:vi.fn(), t:fallbackTranslate}
const response = (projects:unknown[]) => Response.json({ok:true,value:{projects}})
afterEach(() => {cleanup(); vi.unstubAllGlobals()})

test('展示图册实际分支，无分支照常查看，切换会话立即卸载旧图', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(response([project])).mockResolvedValueOnce(response([]))
  vi.stubGlobal('fetch',fetch)
  const {rerender,container} = render(<Rail {...props}/>)
  const select = await screen.findByLabelText('选择架构图')
  expect(screen.getByText('master')).toBeDefined()
  expect([...select.querySelectorAll('option')].map(o=>o.textContent)).toEqual(['系统全景图','细节图'])
  fireEvent.change(select,{target:{value:'c'}})
  expect(container.querySelector('iframe')?.src).toContain('b.html')
  expect(screen.queryByText('master')).toBeNull()
  expect(screen.queryByText('main')).toBeNull()
  rerender(<Rail {...props} sessionId="new session"/>)
  expect(container.querySelector('iframe')).toBeNull()
  expect(await screen.findByText('当前工作区还没有建模项目')).toBeDefined()
  expect(fetch.mock.calls[1]?.[0]).toContain('sessionId=new%20session')
})

test('同仓库多项目不猜测，失败后可刷新并手选', async () => {
  vi.stubGlobal('fetch',vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(response([project,{...project,id:'q',name:'q'}])))
  const {container} = render(<Rail {...props}/>)
  await screen.findByText('读取图册失败')
  fireEvent.click(screen.getByText('刷新'))
  const select = await screen.findByLabelText('选择当前工作区的建模项目')
  expect(container.querySelector('iframe')).toBeNull()
  fireEvent.change(select,{target:{value:'q'}})
  expect(container.querySelector('iframe')?.src).toContain('a.html')
})
