// @vitest-environment node
/**
 * GitNexus 自动更新监听（按项目代码库目录）。
 *
 * 用替身子进程验证生命周期与状态：开启/关闭/删除、代码库目录变化后重启、
 * 宿主启动恢复、就绪与刷新输出解析、意外退出与找不到 CLI 的错误。
 */

import { EventEmitter } from 'node:events'
import { chmod, mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import {
  GitNexusAutoUpdater,
  resolveDefaultBin,
  type GitNexusWatchChild,
  type GitNexusWatchSpawn,
} from '../../src/host/gitnexus.js'
import { createProject, emptyGitSnapshot, type Project } from '../../src/shared/types.js'

const NOW = '2026-11-06T12:00:00.000Z'

function makeProject(id: string, repoPath: string, autoUpdate = false): Project {
  return {
    ...createProject({
      id,
      name: id,
      repoPath,
      now: NOW,
      git: emptyGitSnapshot(NOW),
    }),
    gitnexusAutoUpdate: autoUpdate,
  }
}

class FakeChild implements GitNexusWatchChild {
  readonly stdout = new EventEmitter()
  readonly stderr = new EventEmitter()
  readonly signals: string[] = []
  private readonly emitter = new EventEmitter()
  exitOnTerm = true

  on(event: 'error', listener: (error: Error) => void): unknown
  on(
    event: 'exit',
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown
  on(
    event: string,
    listener:
      | ((error: Error) => void)
      | ((code: number | null, signal: NodeJS.Signals | null) => void),
  ): unknown {
    this.emitter.on(event, listener as (...args: unknown[]) => void)
    return this
  }

  kill(signal?: NodeJS.Signals): boolean {
    this.signals.push(signal ?? 'SIGTERM')
    if (signal === 'SIGTERM' && this.exitOnTerm) {
      queueMicrotask(() => this.exit(null, 'SIGTERM'))
    }
    return true
  }

  line(text: string): void {
    this.stdout.emit('data', `${text}\n`)
  }

  exit(code: number | null, signal: NodeJS.Signals | null): void {
    this.emitter.emit('exit', code, signal)
  }

  error(message: string): void {
    this.emitter.emit('error', new Error(message))
  }
}

interface SpawnCall {
  readonly bin: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly env: NodeJS.ProcessEnv
}

function makeSpawner(): {
  spawn: GitNexusWatchSpawn
  children: FakeChild[]
  calls: SpawnCall[]
} {
  const children: FakeChild[] = []
  const calls: SpawnCall[] = []
  const spawn: GitNexusWatchSpawn = (bin, args, options) => {
    calls.push({ bin, args, cwd: options.cwd, env: options.env })
    const child = new FakeChild()
    children.push(child)
    return child
  }
  return { spawn, children, calls }
}

function makeUpdater(
  spawner: ReturnType<typeof makeSpawner>,
  overrides: { resolveBin?: () => Promise<string | undefined> } = {},
): GitNexusAutoUpdater {
  return new GitNexusAutoUpdater({
    dshHome: '/tmp/dsh-home',
    gitnexusHome: '/tmp/gitnexus-home',
    resolveBin: overrides.resolveBin ?? (async () => '/usr/bin/gitnexus'),
    spawnProcess: spawner.spawn,
    stopTimeoutMs: 30,
    logger: { warn: () => {} },
  })
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('GitNexusAutoUpdater', () => {
  test('开启后按代码库目录启动 analyze --watch，就绪行才变 watching', async () => {
    const spawner = makeSpawner()
    const updater = makeUpdater(spawner)
    const project = makeProject('prj_1', '/repos/demo', true)

    await updater.set(project)
    expect(spawner.calls).toHaveLength(1)
    expect(spawner.calls[0]?.args).toEqual(['analyze', '/repos/demo', '--watch'])
    expect(spawner.calls[0]?.cwd).toBe('/repos/demo')
    expect(spawner.calls[0]?.env.GITNEXUS_HOME).toBe('/tmp/gitnexus-home')
    expect(updater.states()).toEqual([
      { projectId: 'prj_1', status: 'starting', detail: null },
    ])

    spawner.children[0]?.line('Watching (/repos/demo); index is up to date.')
    expect(updater.states()).toEqual([
      { projectId: 'prj_1', status: 'watching', detail: '监听中（初始检查无变化）' },
    ])

    spawner.children[0]?.line('Refresh complete: 3 files')
    expect(updater.states()[0]?.status).toBe('watching')
    expect(updater.states()[0]?.detail).toContain('索引已刷新')

    // pino JSON 行也能识别
    spawner.children[0]?.line(
      JSON.stringify({ level: 30, msg: 'Watching (/repos/demo); initial index ready in 120ms.' }),
    )
    expect(updater.states()[0]?.detail).toBe('监听中（初始索引已就绪）')
  })

  test('刷新失败标 error，下一次成功刷新恢复 watching', async () => {
    const spawner = makeSpawner()
    const updater = makeUpdater(spawner)
    await updater.set(makeProject('prj_1', '/repos/demo', true))
    const child = spawner.children[0] as FakeChild
    child.line('Watching (/repos/demo); index is up to date.')
    child.line('Refresh failed: database locked')
    expect(updater.states()[0]?.status).toBe('error')
    expect(updater.states()[0]?.detail).toContain('Refresh failed')
    child.line('Refresh complete: 1 file')
    expect(updater.states()[0]?.status).toBe('watching')
  })

  test('关闭开关只停自己的子进程，索引目录不动', async () => {
    const spawner = makeSpawner()
    const updater = makeUpdater(spawner)
    const project = makeProject('prj_1', '/repos/demo', true)
    await updater.set(project)
    const child = spawner.children[0] as FakeChild

    await updater.set({ ...project, gitnexusAutoUpdate: false })
    expect(child.signals).toEqual(['SIGTERM'])
    expect(updater.states()).toEqual([])
  })

  test('删除项目停掉对应子进程', async () => {
    const spawner = makeSpawner()
    const updater = makeUpdater(spawner)
    await updater.set(makeProject('prj_1', '/repos/demo', true))
    await updater.remove('prj_1')
    expect(spawner.children[0]?.signals).toEqual(['SIGTERM'])
    expect(updater.states()).toEqual([])
  })

  test('代码库目录变化时重启监听；名字变化不重启', async () => {
    const spawner = makeSpawner()
    const updater = makeUpdater(spawner)
    const project = makeProject('prj_1', '/repos/demo', true)
    await updater.set(project)
    await updater.set({ ...project, name: '换个名字' })
    expect(spawner.calls).toHaveLength(1)

    await updater.set({ ...project, repoPath: '/repos/other' })
    expect(spawner.children[0]?.signals).toEqual(['SIGTERM'])
    expect(spawner.calls).toHaveLength(2)
    expect(spawner.calls[1]?.args).toEqual(['analyze', '/repos/other', '--watch'])
    expect(updater.states()).toHaveLength(1)
  })

  test('restore 只启动台账里已开启的项目', async () => {
    const spawner = makeSpawner()
    const updater = makeUpdater(spawner)
    await updater.restore([
      makeProject('prj_on', '/repos/on', true),
      makeProject('prj_off', '/repos/off', false),
    ])
    expect(spawner.calls.map((call) => call.args[1])).toEqual(['/repos/on'])
    expect(updater.states().map((state) => state.projectId)).toEqual(['prj_on'])
  })

  test('子进程意外退出标 error 并保留状态', async () => {
    const spawner = makeSpawner()
    const updater = makeUpdater(spawner)
    await updater.set(makeProject('prj_1', '/repos/demo', true))
    spawner.children[0]?.exit(1, null)
    expect(updater.states()[0]?.status).toBe('error')
    expect(updater.states()[0]?.detail).toContain('退出码 1')
  })

  test('启动错误标 error 并给出原因', async () => {
    const spawner = makeSpawner()
    const updater = makeUpdater(spawner)
    await updater.set(makeProject('prj_1', '/repos/demo', true))
    spawner.children[0]?.error('ENOENT')
    expect(updater.states()[0]?.status).toBe('error')
    expect(updater.states()[0]?.detail).toContain('ENOENT')
  })

  test('找不到 GitNexus CLI 时标 error 且不抛', async () => {
    const spawner = makeSpawner()
    const updater = makeUpdater(spawner, { resolveBin: async () => undefined })
    await updater.set(makeProject('prj_1', '/repos/demo', true))
    expect(spawner.calls).toHaveLength(0)
    expect(updater.states()[0]?.status).toBe('error')
    expect(updater.states()[0]?.detail).toContain('GitNexus CLI')
  })

  test('dispose 停止全部自有子进程，之后不再启动', async () => {
    const spawner = makeSpawner()
    const updater = makeUpdater(spawner)
    await updater.restore([
      makeProject('prj_a', '/repos/a', true),
      makeProject('prj_b', '/repos/b', true),
    ])
    await updater.dispose()
    expect(spawner.children.map((child) => child.signals)).toEqual([['SIGTERM'], ['SIGTERM']])
    expect(updater.states()).toEqual([])
    await updater.set(makeProject('prj_c', '/repos/c', true))
    expect(spawner.calls).toHaveLength(2)
  })

  test('私有安装优先于 PATH', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'dap-gitnexus-bin-'))
    const managed = path.join(root, 'gitnexus-cli', 'current', 'node_modules', '.bin', 'gitnexus')
    await mkdir(path.dirname(managed), { recursive: true })
    await writeFile(managed, '#!/bin/sh\n', 'utf8')
    await chmod(managed, 0o755)
    expect(await resolveDefaultBin(root)).toBe(managed)

    const missing = path.join(root, 'empty-home')
    await mkdir(missing, { recursive: true })
    const previous = process.env.PATH
    try {
      process.env.PATH = path.join(root, 'no-such-bin')
      expect(await resolveDefaultBin(missing)).toBeUndefined()
    } finally {
      process.env.PATH = previous
    }
  })
})
