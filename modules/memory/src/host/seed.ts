// Bundled tag plugins: shipped inside this module so a fresh install is not a bare graph.
//
// A Horon tag plugin is two things at once, and neither is something npm can install:
//   - a Python file the service loads from `<dataDir>/tag_plugins/<tag>.py`;
//   - a tag in the memory database, whose source concept carries the description.
// So on first start this module does both: copies the file when it is missing (never overwriting
// one the user edited) and registers the tag when the database does not have it yet. Both steps
// are idempotent, so it runs on every start without a marker file to keep in sync.

import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { moduleFile } from './paths.ts'

/** Where the plugins bundled with this module live. */
export const bundledTagPluginsDir = moduleFile('tag_plugins')

const GATE_CONTENT = `# 记忆入库

这不是一个主题分类，是一道**写时门禁**：任何节点想进这张图谱，都要先过它。

## 门禁拦三件事（只看正文形状，不看内容对错）

1. **正文非空行合计超过 8192 B** —— 超长的唯一原因是把多天历史堆进同一个节点。正确做法是把流水拆成独立概念、互相指向，正文只留「当前判断」和指针。
2. **像整段对话/会话转写** —— 连续 8 行以上「用户：/助手：」角色标记，或 8 行以上时间戳且全篇没有标题结构。这是把聊天记录当记忆。
3. **缺书腰（when_to_read 为空）** —— 书腰是语义检索的唯一入口。没有它的节点只能靠名字被翻到，\`search_semantic\` 永远命中不了，等于入库即失联。

## 说明

- 只检查正文形状，不判断内容对错。
- 改正文时只查长度与流水账，不查书腰；书腰在入库那一刻必填。
- 规则由 dsh-horon 自动维护，不需要手动修改。
`

/**
 * The tag plugins this module installs when they are missing.
 *
 * `file` is relative to `tag_plugins/` next to this module; `content` and `whenToRead` are only
 * used when the tag does not exist yet, so an existing graph keeps whatever it already says.
 */
export const BUNDLED_TAG_PLUGINS = [
  {
    tag: '记忆入库',
    file: '记忆入库.py',
    whenToRead: '当要把一条记忆写入图谱、给节点挂「记忆入库」Tag、或判断某个节点为什么被拒绝入库时',
    content: GATE_CONTENT,
  },
]

const DUPLICATE_TAG = /already exists/i
const DUPLICATE_CONCEPT = /already belongs to concept/i

export interface TagPluginSpec {
  readonly tag: string
  readonly file: string
  readonly whenToRead: string
  readonly content: string
}

export interface CliResultLike {
  readonly code: number | null
  readonly out: string
  readonly err: string
}

export type RunCliLike = (args: string[]) => Promise<CliResultLike>

interface SeedResult {
  readonly copied: string[]
  readonly registered: string[]
  readonly failed: string[]
}

async function copyMissing(sourceDir: string, targetDir: string, spec: TagPluginSpec): Promise<boolean> {
  const from = path.join(sourceDir, spec.file)
  const to = path.join(targetDir, spec.file)
  if (existsSync(to)) return false
  if (!existsSync(from)) return false
  await fs.mkdir(targetDir, { recursive: true })
  // `COPYFILE_EXCL` keeps a plugin the user is editing while the install lands.
  await fs.copyFile(from, to, 1 /* COPYFILE_EXCL */)
  return true
}

async function registerTag(runCli: RunCliLike, spec: TagPluginSpec): Promise<string[]> {
  const created: string[] = []
  // The CLI answers a duplicate with a message rather than a non-zero code in some versions, so
  // "already there" is decided on the text and only an unrelated failure is raised.
  const concept = await runCli([
    'create_concept',
    spec.tag,
    '--content',
    spec.content,
    '--when-to-read',
    spec.whenToRead,
  ])
  const conceptText = concept.out + concept.err
  if (DUPLICATE_CONCEPT.test(conceptText)) {
    // already in the graph; keep whatever the user's own copy says
  } else if (concept.code === 0) {
    created.push(`concept ${spec.tag}`)
  } else {
    throw new Error(`create_concept ${spec.tag}: ${conceptText.trim()}`)
  }

  const tag = await runCli(['create_tag', spec.tag])
  const tagText = tag.out + tag.err
  if (DUPLICATE_TAG.test(tagText)) {
    // already registered
  } else if (tag.code === 0) {
    created.push(`tag ${spec.tag}`)
  } else {
    throw new Error(`create_tag ${spec.tag}: ${tagText.trim()}`)
  }
  return created
}

export interface SeedTagPluginsOptions {
  readonly tagPluginsDir: string
  readonly runCli: RunCliLike
  readonly sourceDir?: string | undefined
  readonly specs?: readonly TagPluginSpec[] | undefined
}

/**
 * Install the bundled tag plugins: copy each file into `tagPluginsDir` when it is missing, then
 * register the tag when the database does not have it. Safe to call on every start.
 *
 * Returns what actually changed, so the caller can log one line and stay quiet afterwards.
 */
export async function seedTagPlugins({
  tagPluginsDir,
  runCli,
  sourceDir = bundledTagPluginsDir,
  specs = BUNDLED_TAG_PLUGINS,
}: SeedTagPluginsOptions): Promise<SeedResult> {
  const call = runCli
  if (typeof call !== 'function') throw new Error('seedTagPlugins needs a local runCli callback')
  const copied: string[] = []
  const registered: string[] = []
  const failed: string[] = []
  for (const spec of specs) {
    try {
      if (await copyMissing(sourceDir, tagPluginsDir, spec)) copied.push(spec.file)
      registered.push(...(await registerTag(call, spec)))
    } catch (error) {
      failed.push(`${spec.tag}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { copied, registered, failed }
}
