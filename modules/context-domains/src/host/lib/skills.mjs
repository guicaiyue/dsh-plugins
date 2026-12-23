// 用户级 skill 的开关：把 skill 目录搬到「特殊目录」，再从那里搬回来。
//
// 为什么用搬目录：用户根（~/.dsh/skills、~/.agents/skills）是 filesystem provider 的
// 发现源，目录不在根下就不会被扫到；比在运行时遮罩更彻底，也不会留下同名占位。
// 搬走的目标是 $DSH_HOME/context-domains/disabled/<rootKey>/<name>，与任何 skill 根都不重叠。
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { dataDir, dshHome } from './paths.mjs'

/** skill 名必须是单段目录名：不允许分隔符、不允许 ..，杜绝越界。 */
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export function userSkillRoots(env = process.env) {
  return [
    { key: 'dsh', dir: path.join(dshHome(env), 'skills') },
    { key: 'agents', dir: path.join(os.homedir(), '.agents', 'skills') },
  ]
}

export function disabledDir(rootKey, env = process.env) {
  return path.join(dataDir(env), 'disabled', rootKey)
}

const badRequest = (message) => Object.assign(new Error(message), { status: 400 })
const notFound = (message) => Object.assign(new Error(message), { status: 404 })
const conflict = (message) => Object.assign(new Error(message), { status: 409 })

function rootByKey(rootKey, env) {
  const root = userSkillRoots(env).find((item) => item.key === rootKey)
  if (root === undefined) throw badRequest(`未知的 skill 根：${rootKey}`)
  return root
}

/** 目录搬运：同盘 rename；跨盘（容器里 bind mount → volume）退回复制 + 删除。 */
async function moveDir(from, to) {
  try {
    await fs.rename(from, to)
    return
  } catch (error) {
    if (error?.code !== 'EXDEV') throw error
  }
  await fs.cp(from, to, { recursive: true, errorOnExist: true, force: false })
  await fs.rm(from, { recursive: true, force: true })
}

/** 从 skill 的 SKILL.md 路径反推「它在哪个用户根下、叫什么」。 */
export function locateUserSkill(skillPath, env = process.env) {
  if (typeof skillPath !== 'string' || skillPath === '') return undefined
  for (const root of userSkillRoots(env)) {
    const rel = path.relative(root.dir, skillPath)
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) continue
    const name = rel.split(path.sep)[0]
    if (name === '' || name.startsWith('.')) continue
    return { root: root.key, name }
  }
  return undefined
}

/** 关闭：把 skill 目录搬到 disabled 目录。 */
export async function disableUserSkill({ root, name }, env = process.env) {
  if (!NAME_RE.test(name ?? '')) throw badRequest(`非法的 skill 名：${name}`)
  const base = rootByKey(root, env)
  const from = path.join(base.dir, name)
  const to = path.join(disabledDir(root, env), name)
  const stat = await fs.lstat(from).catch(() => null)
  if (stat === null || !stat.isDirectory()) throw notFound(`skill 不在根下：${name}`)
  await fs.mkdir(path.dirname(to), { recursive: true })
  const existing = await fs.lstat(to).catch(() => null)
  if (existing !== null) throw conflict(`目标已存在：${name}`)
  await moveDir(from, to)
  return { root, name }
}

/** 开启：把 skill 目录搬回原来的根。 */
export async function enableUserSkill({ root, name }, env = process.env) {
  if (!NAME_RE.test(name ?? '')) throw badRequest(`非法的 skill 名：${name}`)
  const base = rootByKey(root, env)
  const from = path.join(disabledDir(root, env), name)
  const to = path.join(base.dir, name)
  const stat = await fs.lstat(from).catch(() => null)
  if (stat === null || !stat.isDirectory()) throw notFound(`已关闭目录里没有：${name}`)
  await fs.mkdir(base.dir, { recursive: true })
  const existing = await fs.lstat(to).catch(() => null)
  if (existing !== null) throw conflict(`原位置已有同名目录：${name}`)
  await moveDir(from, to)
  return { root, name }
}

/** 列出 disabled 目录里实际存在的 skill（state 记录之外的兜底）。 */
export async function listDisabledOnDisk(env = process.env) {
  const found = []
  for (const root of userSkillRoots(env)) {
    const dir = disabledDir(root.key, env)
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      found.push({ root: root.key, name: entry.name })
    }
  }
  return found
}
