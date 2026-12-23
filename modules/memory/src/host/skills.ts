/**
 * Horon skill provider（旧包 index.js 的 skills 段）：正常模型只看到 `horon-cli` 与
 * `horon-project` 两个 skill。正文来自运行时源码的 `.agents/skills/<name>/SKILL.md`（缺了退回
 * 模块内 `skills/`），`horon-cli` 正文由本文件按「正常模型工具面」改写后再给出。
 */
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { renderProjectSkill } from './project-run.ts'
import { moduleFile } from './paths.ts'
import type { HostCtx } from './types.ts'

const SKILL_RANK = 600
export const SKILL_PROVIDER = 'harness-memory'

export interface ParsedSkill {
  readonly name: string | undefined
  readonly description: string | undefined
  readonly content: string
}

export function parseSkill(raw: string, file: string): ParsedSkill {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (match?.[1] === undefined) throw new Error(`${file} has no YAML frontmatter`)
  const front = match[1]
  const field = (key: string): string | undefined => {
    const found = new RegExp(`^${key}:[ \\t]*(.+)$`, 'm').exec(front)
    return found?.[1] === undefined ? undefined : found[1].trim().replace(/^(['"])(.*)\1$/, '$2')
  }
  return {
    name: field('name'),
    description: field('description'),
    content: raw.slice(match[0].length).trim(),
  }
}

const MEMORY_SKILL_DESCRIPTION =
  '需要跨会话背景（历史判断、偏好、本机或跨项目事实）或要读写 Horon 记忆节点时阅读。'
const PROJECT_SKILL_DESCRIPTION =
  '定位功能、修改代码、调研、排查报错之前先查项目知识，可以直达相关文件、少翻代码。新增或修改功能后，同步维护知识库。'

// The upstream manual tells the model to run `login` at the start of every session. This plugin no
// longer does it for the model, so rewrite that one bullet instead of forking the whole manual.
const LOGIN_SENTENCE =
  /- \*\*每次新会话（包括上下文压缩之后）\*\*，先运行 `login`，在线离线都要运行。/

export function horonSkillFile(sourceDir: string): string | null {
  const candidates = [
    path.join(sourceDir, '.agents', 'skills', 'horon-cli', 'SKILL.md'),
    moduleFile('skills/horon-cli/SKILL.md'),
  ]
  for (const file of candidates) if (existsSync(file)) return file
  return null
}

// Circuit building and graph governance are maintenance work: the normal model never gets the
// commands for them (`set role` / `tool_guard` / `compile` / `create_tag` are not in NORMAL_COMMANDS),
// so the manual's how-to sections would only teach operations it cannot perform. Replace them with
// the part it does need: obey runtime reminders/blocks, and keep writing observations as text.
const MANUAL_CUTS = [
  {
    from: '## 四种角色',
    to: '# 2. 保存、组织和读取知识',
    replacement:
      '## 四种角色\n\n' +
      '你只写 `plain` 节点（知识、实体、项目说明）。`sensor` / `logic` / `guard` 由 Horon 后台维护，你在 `read_concept` 题头里可能看到它们；读到提醒就遵守、被拦就停，不要改它们的属性。',
  },
  {
    from: '## 自省',
    to: '## Tag\n',
    replacement:
      '## 自省\n\n' +
      '现场只追加原始记录；被批评或被纠正的当下不写解释。读记录、改写「当前判断」、合并旧记录不在你的职责里。',
  },
  {
    from: '#### 2. 电路节点与 Tag',
    to: '#### 3. 自检与改名',
    replacement: '',
  },
  {
    from: '## Tag\n',
    to: '## 检索与阅读',
    replacement:
      '## Tag\n\n' +
      '> Tag 由 Horon 后台维护。你只能把节点挂到已有 Tag（`["add", "<节点>", "tag", "<Tag>"]`）。\n',
  },
  {
    from: '# 3. 电路：把靠自觉记不住的事做成膝跳反射',
    to: '## 被守卫拦截时',
    replacement:
      '# 3. 电路与治理（由 Horon 后台维护）\n\n' +
      '> 电路（sensor / logic / guard）与 Tag、插件的创建和配置，都由 Horon 后台维护，不在你的职责里。你只要遵守运行时注入的提醒与拦截；观察照第 2 节写进节点正文。',
  },
  {
    from: '# 4. 图谱维护与插件',
    to: '## 节点超长',
    replacement: '',
  },
  {
    from: '## 节点超长',
    to: '## 模型与现实的校正',
    replacement:
      '# 4. 节点超长\n\n' +
      '正文超长会提示（8192 B 预警、12288 B 硬上限）：拆成两个节点或删掉重复内容；拆不动就停下，不要硬写。',
  },
  {
    from: '## 模型与现实的校正',
    to: null,
    replacement: '',
  },
]

function cutManualSection(body: string, { from, to, replacement }: { from: string; to: string | null; replacement: string }): string {
  const start = body.indexOf(from)
  if (start === -1) return body
  const end = to === null ? body.length : body.indexOf(to, start + from.length)
  if (end === -1) return body
  const tail = body.slice(end)
  return `${body.slice(0, start)}${replacement}${replacement && tail ? '\n\n' : ''}${tail}`
}

// Drop one bullet/paragraph: everything from `from` to the blank line after it.
function cutManualParagraph(body: string, from: string): string {
  const start = body.indexOf(from)
  if (start === -1) return body
  const end = body.indexOf('\n\n', start)
  if (end === -1) return body.slice(0, start)
  return `${body.slice(0, start)}\n${body.slice(end + 2)}`
}

// Commands the normal tool does not expose still have stale mentions in the manual:
// `list_concepts` / `place` / `cut` and the circuit skill link. The normal surface is
// create / update / add / set / delete on plain memory nodes only.
const LIST_CONCEPTS_ROW =
  '| Tag（或全库清单） | `list_concepts [--tag "Tag 表达式"]` | 全库或包含指定 Tag 成员的节点清单（支持 `TagA & TagB`、`TagA \\| TagB`） |'
const LIST_TAGS_ROW = '| Tag | `list_tags` | 已有 Tag 名 |'
const CIRCUIT_ROW_CELL =
  '光写 `plain` 下次动手前不会自己想起来读——打开 [horon-circuit](../horon-circuit/SKILL.md) 搭成膝跳反射（见第 3 节）'
const CIRCUIT_ROW_CELL_REPLACEMENT =
  '光写 `plain` 下次动手前不会自己想起来读——把「下次遇到这个情境先做什么」写进节点正文。'
const GUARD_TAIL =
  '缺前置就先把那一步做完；规则过时或误伤时，读 [horon-circuit](../horon-circuit/SKILL.md) 修正它；需要人类授权时，告诉用户卡在哪里。'
const GUARD_TAIL_REPLACEMENT = '缺前置就先把那一步做完；规则过时或误伤时，告诉用户卡在哪里。'
const RECORD_TAIL = '长文本和多行文本用对应的文件参数。'
const DELETE_NOTE =
  '删除：`delete <节点>` 删整个节点；`delete <节点> name|tag <值>` 删别名或 Tag；`delete <节点> when_to_read` 清书腰。'

// The upstream manual lets a project node hold the repository's own knowledge. That knowledge now
// lives in the project section below, so point the node at it instead of leaving both statements.
// Renaming checks (`suggest_name`, `audit --concept`) are maintenance commands too.
const SUGGEST_SENTENCE =
  '- **检查现名时可以用 `suggest_name <节点>`**：候选只供参考，自己挑或改，改完跑 `audit --concept <节点>`。'
const SUGGEST_REPLACEMENT =
  '- **名字检查不在你的职责里**：你只需保证名字符合上面的规则；读到名字与正文不符，当场改名。'

const PROJECT_NODE_SENTENCE =
  '例如，一个项目节点可以汇集项目目的、相关知识、执行路线和成果入口；一个状态节点可以表达某项工作是否达到判定标准。'
const PROJECT_NODE_REPLACEMENT =
  '例如，一个项目节点可以汇集项目目的、执行路线和成果入口，以及指向项目知识库（`horon-project` skill）的指针；项目自身的架构、环境、模块与踩坑放项目知识库，不放这里。一个状态节点可以表达某项工作是否达到判定标准。'

const BOOT_LIST_SENTENCE = '修改启动清单用 `add/delete <节点> tag boot`。'

const ENTRY_HEADING = '## 调用入口'
const ENTRY_NOTE =
  '## 调用入口\n\n> 本插件里，下文所有 `python frontend/cli.py <命令>` 都改用 `horon` 工具执行：args 就是命令后面的参数，一项一个；不要用终端跑 python。'

export function renderHoronSkill(raw: string): string {
  let body = parseSkill(raw, 'horon-cli').content
  body = body.replace(
    LOGIN_SENTENCE,
    '- **需要跨会话背景（boot 节点、最近改动）时自己运行 `login`**（插件不再自动执行）：',
  )
  body = body.replace(BOOT_LIST_SENTENCE, '')
  body = body.replace(SUGGEST_SENTENCE, SUGGEST_REPLACEMENT)
  body = body.replace(PROJECT_NODE_SENTENCE, PROJECT_NODE_REPLACEMENT)
  body = body.replace(ENTRY_HEADING, ENTRY_NOTE)
  body = cutManualParagraph(body, '- **在线与离线**：')
  for (const cut of MANUAL_CUTS) body = cutManualSection(body, cut)
  // The circuit-naming subsection is gone, so the remaining naming section becomes number 2.
  body = body.replace('#### 3. 自检与改名', '#### 2. 自检与改名')
  body = body.replace(LIST_CONCEPTS_ROW, LIST_TAGS_ROW)
  body = body.replace('Tag 成员列表', '`list_tags` 里的 Tag')
  body = body.replace(CIRCUIT_ROW_CELL, CIRCUIT_ROW_CELL_REPLACEMENT)
  body = body.replace(GUARD_TAIL, GUARD_TAIL_REPLACEMENT)
  body = cutManualSection(body, {
    from: '推荐一般不用手动管',
    to: '### 怎样拉取记忆',
    replacement: '推荐一般不用手动管，自动共读会慢慢长出来。',
  })
  body = body.replace(RECORD_TAIL, `${RECORD_TAIL}\n\n${DELETE_NOTE}`)
  return body.trimEnd()
}

interface SkillCandidate {
  readonly name: string
  readonly description: string
  readonly invocation: { modelInvocable: boolean; userInvocable: boolean }
  readonly provider: string
  readonly source: string
  readonly rank: number
  readonly resourceBase: { kind: 'directory'; path: string }
  readonly locator: string
}

function skillCandidate({ name, description, locator }: { name: string; description: string; locator: string }): SkillCandidate {
  return {
    name,
    description,
    invocation: { modelInvocable: true, userInvocable: true },
    provider: SKILL_PROVIDER,
    source: 'bundled',
    rank: SKILL_RANK,
    resourceBase: { kind: 'directory', path: path.dirname(locator).split(path.sep).join('/') },
    locator,
  }
}

export interface RegisterSkillsOptions {
  readonly skills: boolean
  readonly project: boolean
  readonly projectDir: string
  readonly sourceDir: string
}

export function registerSkills(ctx: HostCtx, { skills, project, projectDir, sourceDir }: RegisterSkillsOptions): void {
  if (!skills) return
  const projectTemplate = moduleFile('horon-project/SKILL.md')
  const provider = {
    name: SKILL_PROVIDER,
    async list(_options?: unknown): Promise<SkillCandidate[]> {
      const candidates: SkillCandidate[] = []
      const memoryFile = horonSkillFile(sourceDir)
      if (memoryFile) {
        try {
          await fs.access(memoryFile)
          candidates.push(
            skillCandidate({
              name: 'horon-cli',
              description: MEMORY_SKILL_DESCRIPTION,
              locator: memoryFile,
            }),
          )
        } catch {
          // Missing manual: skip only the memory skill.
        }
      }
      if (project) {
        try {
          await fs.access(projectTemplate)
          candidates.push(
            skillCandidate({
              name: 'horon-project',
              description: PROJECT_SKILL_DESCRIPTION,
              locator: projectTemplate,
            }),
          )
        } catch {
          // Missing template: skip only the project skill.
        }
      }
      return candidates
    },
    async get(candidate: SkillCandidate, options?: { cwd?: string | undefined; signal?: AbortSignal | undefined }): Promise<Record<string, unknown>> {
      const { rank: _rank, locator, ...summary } = candidate
      const raw = await fs.readFile(locator, { encoding: 'utf8', signal: options?.signal ?? undefined })
      const content =
        candidate.name === 'horon-project'
          ? renderProjectSkill(parseSkill(raw, locator).content, {
              cwd: options?.cwd,
              projectDir,
            })
          : renderHoronSkill(raw)
      return { ...summary, content }
    },
  }
  ctx.inject?.(['skills'], (skillsCtx: HostCtx) => skillsCtx.skills?.registerProvider(() => provider))
}
