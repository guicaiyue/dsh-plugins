// skills provider（旧包 `test/host-smoke.mjs` 的 skills 段）：ME4 删旧包后这块是模块里唯一
// 没有覆盖的默认开启行为（生产默认 `skills: true`，见 `src/host/config.ts` 的 `settings()`）。
//
// 覆盖：
//   1. `renderHoronSkill` 对上游手册的改写（登录句 / 启动清单 / 四种角色 / 自省 / 起名 / Tag 行 /
//      list_concepts→list_tags / Tag 成员列表 / 电路段 / 守卫尾句 / 推荐段落 / delete 说明），
//      断言逐条搬自旧 `packages/dsh-horon/test/host-smoke.mjs`（删包前在 git c41dd25）；
//   2. `parseSkill` frontmatter 解析；
//   3. `horonSkillFile` 的候选顺序（源码 `.agents/skills/horon-cli/SKILL.md` 优先，缺了退回模块 `skills/`）；
//   4. `registerSkills`：两个 skill 经 provider 可列可读（locator / resourceBase / provider / rank），
//      `skills:false` 时不注册，`project:false` 时只有 horon-cli；
//   5. `renderProjectSkill` 的占位替换与「没有 cwd / 未初始化」两种提示。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import {
  cleanupTempDirs,
  findPython,
  makeCtx,
  makePlugin,
  makeRuntimeSource,
  tempDir,
} from './support.mjs'
import { settings } from '../src/host/config.ts'
import { moduleFile } from '../src/host/paths.ts'
import { renderProjectSkill } from '../src/host/project-run.ts'
import {
  SKILL_PROVIDER,
  horonSkillFile,
  parseSkill,
  registerSkills,
  renderHoronSkill,
} from '../src/host/skills.ts'

after(cleanupTempDirs)

// 旧包 host-smoke 的手册夹具：每段都埋了一条要被改写/删掉的原文，所以改写规则命中与否都能断言。
const FIXTURE_MANUAL = [
  '---',
  'name: horon-cli',
  'description: stub',
  '---',
  '',
  '# Horon 使用说明书',
  '',
  '## 调用入口',
  '',
  'stub',
  '',
  '### 会话开始时',
  '',
  '- **每次新会话（包括上下文压缩之后）**，先运行 `login`，在线离线都要运行。stub 修改启动清单用 `add/delete <节点> tag boot`。',
  '- **在线与离线**：旧在线内容',
  '',
  '# 1. 概念怎样承载记忆与状态',
  '',
  'stub',
  '',
  '## 名称、正文与书腰（when_to_read）',
  '',
  'stub',
  '',
  '### 怎么起名',
  '',
  '#### 1. plain 节点',
  '',
  'stub',
  '',
  '#### 2. 电路节点与 Tag',
  '',
  '旧角色命名内容',
  '',
  '#### 3. 自检与改名',
  '',
  '- **检查现名时可以用 `suggest_name <节点>`**：候选只供参考，自己挑或改，改完跑 `audit --concept <节点>`。',
  '- stub',
  '',
  '## 四种角色',
  '',
  '旧角色内容',
  '',
  '# 2. 保存、组织和读取知识',
  '',
  '## 写入与更新',
  '',
  '`--old` 说明。长文本和多行文本用对应的文件参数。',
  '',
  '#### 自省',
  '',
  '旧自省内容',
  '',
  '## Tag',
  '',
  '旧治理内容',
  '',
  '## 检索与阅读',
  '',
  '| 可用线索 | 命令 | 结果 |',
  '| :--- | :--- | :--- |',
  '| Tag（或全库清单） | `list_concepts [--tag "Tag 表达式"]` | 全库或包含指定 Tag 成员的节点清单（支持 `TagA & TagB`、`TagA \\| TagB`） |',
  '',
  '推荐一般不用手动管，只在两种情况下动手：用 `place <B> --in <A> --at <名次>` 调名次，用 `cut <B...> --from <A>` 删掉。',
  '',
  '### 怎样拉取记忆（何时读 vs 何时查）',
  '',
  '- **读**：上下文里已有概念名、ID 或书腰（Boot 清单、`[ YOU MAY ALSO NEED ]` 推荐、Tag 成员列表），直接 `read_concept`。',
  '',
  '## 记录',
  '',
  '| 场景 | 写法 |',
  '| :--- | :--- |',
  '| 一条做法需要自动提醒 | 光写 `plain` 下次动手前不会自己想起来读——打开 [horon-circuit](../horon-circuit/SKILL.md) 搭成膝跳反射（见第 3 节） |',
  '',
  '# 3. 电路：把靠自觉记不住的事做成膝跳反射',
  '',
  '旧电路内容',
  '',
  '## 读取 Circuit 题头与逆向诊断 (`compile`)',
  '',
  '旧内容',
  '',
  '## 被守卫拦截时',
  '',
  '缺前置就先把那一步做完；规则过时或误伤时，读 [horon-circuit](../horon-circuit/SKILL.md) 修正它；需要人类授权时，告诉用户卡在哪里。',
  '',
  '# 4. 图谱维护与插件',
  '',
  '## Tag、插件与出口',
  '',
  '旧治理内容',
  '',
  '## 节点超长',
  '',
  '旧超长内容',
  '',
  '## 模型与现实的校正',
  '',
  '旧校正内容',
  '',
].join('\n')

const PROJECT_TEMPLATE = [
  '---',
  'name: horon-project',
  'description: 项目知识库手册',
  '---',
  '',
  '# 项目知识库',
  '',
  '项目自身的知识放在 `{{HORON_PROJECT_DIR}}/`。',
  '',
  '- `["project", "root"]`：输出当前仓库第一层领域索引',
  '',
  '{{HORON_INDEX}}',
  '',
  '## 读取流程（最多 3 轮）',
  '',
  '## 知识库不符',
  '',
  '变更历史不手写；叶子约 1500 字。',
  '',
].join('\n')

async function fixtureSource() {
  const source = await tempDir('dsh-horon-skills-src-')
  await mkdir(path.join(source, '.agents', 'skills', 'horon-cli'), { recursive: true })
  await writeFile(path.join(source, '.agents', 'skills', 'horon-cli', 'SKILL.md'), FIXTURE_MANUAL)
  return source
}

test('renderHoronSkill：正常模型手册的改写（旧 host-smoke 的逐条断言）', () => {
  const content = renderHoronSkill(FIXTURE_MANUAL)
  assert.doesNotMatch(content, /horon-project|\["project", "root"\]/, 'the memory skill does not carry project knowledge')
  assert.match(content, /由 Horon 后台维护/, 'circuit and governance sections point at the backend')
  assert.match(content, /你只写 `plain` 节点/, 'roles collapse to plain + backend note')
  assert.match(content, /现场只追加原始记录/, 'self-reflection keeps only the on-the-spot rule')
  assert.match(content, /拆不动就停下/, 'oversize section keeps one actionable line')
  assert.match(content, /# 4\. 节点超长/, 'oversize becomes its own top-level section')
  assert.ok(!content.includes('修改启动清单'), 'the model is not told how to edit the boot list')
  assert.ok(!content.includes('说明理由'), 'the model does not instruct the backend')
  assert.ok(!content.includes('由后台判断'), 'the model does not hand judgement to the backend')
  assert.match(content, /#### 2\. 自检与改名/, 'naming subsections are renumbered after the circuit one is removed')
  assert.match(content, /## 被守卫拦截时/)
  assert.match(content, /规则过时或误伤时，告诉用户卡在哪里。/)
  assert.ok(!content.includes('修正它'), 'the skill does not tell the model to edit circuit rules')
  assert.match(content, /\| Tag \| `list_tags` \| 已有 Tag 名 \|/, 'the list_concepts row is replaced by list_tags')
  assert.match(content, /`list_tags` 里的 Tag/, 'the read-handle bullet no longer points at a Tag member list')
  assert.match(content, /推荐一般不用手动管，自动共读会慢慢长出来。/, 'the place/cut paragraph is replaced')
  assert.match(content, /delete <节点>` 删整个节点/, 'the deleted node form is documented')
  assert.match(content, /delete <节点> name\\|tag <值>/, 'the property delete form is documented')
  // 模块自己的改写（旧包没有、现在模型面收成同一套）：登录句与入口说明。
  assert.match(content, /需要跨会话背景（boot 节点、最近改动）时自己运行 `login`/, 'login bullet is rewritten')
  assert.match(content, /下文所有 `python frontend\/cli\.py <命令>` 都改用 `horon` 工具/, 'entry moves python to the tool')
  assert.ok(!content.includes('在线离线都要运行'), 'the original login sentence is gone')
  assert.ok(!content.includes('在线与离线'), 'the online/offline bullet is dropped')
  assert.match(content, /名字检查不在你的职责里/, 'suggest_name/audit --concept bullet is rewritten')
  assert.ok(!content.includes('suggest_name'), 'maintenance naming commands are not taught')

  for (const stale of ['list_concepts', 'place <B>', 'cut <B...>', 'horon-circuit', 'Tag 成员列表']) {
    assert.ok(!content.includes(stale), `the normal skill must not mention ${stale}`)
  }
  for (const banned of [
    '读取 Circuit 题头',
    '## Tag、插件与出口',
    'suggest_name',
    'tool_guard',
    'compile --target',
    '旧电路内容',
    '旧治理内容',
    '在线与离线',
    '旧角色内容',
    '旧角色命名内容',
    '旧自省内容',
    '旧超长内容',
    '旧校正内容',
    '模型与现实的校正',
    '## 节点超长',
    '交给后台',
    '由后台判断',
    '说明理由',
    '修改启动清单',
    '#### 3. 自检与改名',
  ]) {
    assert.ok(!content.includes(banned), `the normal skill must not teach ${banned}`)
  }
  assert.ok(content.includes('delete <节点>'), 'delete note is appended after the record section')
})

test('parseSkill：frontmatter 缺失即报错，字段与正文按 YAML 头切分', () => {
  assert.throws(() => parseSkill('# 没有头\n', 'x.md'), /has no YAML frontmatter/)
  const parsed = parseSkill('---\nname: horon-cli\ndescription: "带引号"\n---\n\n正文\n', 'x.md')
  assert.equal(parsed.name, 'horon-cli')
  assert.equal(parsed.description, '带引号')
  assert.equal(parsed.content, '正文')
  assert.equal(renderHoronSkill('---\nname: horon-cli\ndescription: X\n---\n\n正文\n'), '正文')
})

test('horonSkillFile：源码 `.agents/skills/horon-cli/SKILL.md` 优先，缺了退回模块 skills/', async () => {
  const source = await fixtureSource()
  assert.equal(horonSkillFile(source), path.join(source, '.agents', 'skills', 'horon-cli', 'SKILL.md'))
  // 模块内兜底手册 `modules/memory/skills/horon-cli/SKILL.md` 是发布组装（assemble-horon.mjs）的生成物：
  // 有就必须被选中（这就是「随插件打包、不用另装」的那条路径），没有才返回 null（不是抛错）。
  const moduleManual = moduleFile('skills/horon-cli/SKILL.md')
  const fallback = horonSkillFile(os.tmpdir())
  if (fs.existsSync(moduleManual)) assert.equal(fallback, moduleManual, '源码没有手册时退回模块内兜底手册')
  else assert.equal(fallback, null, '源码与模块都没有手册时返回 null（不是抛错）')
})

test('registerSkills：两个 skill 经 provider 可列可读（正文 = 改写后的手册 / 渲染后的项目模板）', async () => {
  const source = await fixtureSource()
  const made = makeCtx()
  registerSkills(made.ctx, { skills: true, project: true, projectDir: 'docs/horon', sourceDir: source })
  assert.equal(made.providers.length, 1, 'skills:true 注册一个 provider')
  const provider = made.providers[0]
  assert.equal(provider.name, SKILL_PROVIDER)

  const listed = await provider.list({})
  assert.deepEqual(
    listed.map((candidate) => candidate.name),
    ['horon-cli', 'horon-project'],
  )
  const [cli, project] = listed
  for (const candidate of listed) {
    assert.equal(candidate.provider, SKILL_PROVIDER)
    assert.equal(candidate.source, 'bundled')
    assert.equal(candidate.invocation.modelInvocable, true)
    assert.equal(candidate.invocation.userInvocable, true)
    assert.equal(candidate.resourceBase.kind, 'directory')
    assert.equal(candidate.resourceBase.path, path.dirname(candidate.locator).split(path.sep).join('/'))
  }
  assert.equal(cli.locator, path.join(source, '.agents', 'skills', 'horon-cli', 'SKILL.md'))
  assert.ok(project.locator.endsWith(path.join('modules', 'memory', 'horon-project', 'SKILL.md')), project.locator)
  assert.equal(project.description, parseSkill(fs.readFileSync(project.locator, 'utf8'), project.locator).description)
  assert.match(project.description, /验收用户路径/)
  assert.equal(cli.rank, project.rank)

  const cliSkill = await provider.get(cli, {})
  assert.equal(cliSkill.content, renderHoronSkill(FIXTURE_MANUAL), 'provider.get 给的正文就是 renderHoronSkill 的结果')
  assert.equal(typeof cliSkill.rank, 'undefined', 'summary 不带内部 rank')
  assert.equal(cliSkill.name, 'horon-cli')

  const projectSkill = await provider.get(project, { cwd: source })
  assert.match(projectSkill.content, /项目知识库/)
  assert.match(projectSkill.content, /\["project", "root"\]/)
  assert.match(projectSkill.content, /读取流程（最多 3 轮）/, 'the project skill keeps the 3-round read flow')
  assert.match(projectSkill.content, /## 知识库不符/, 'the project skill keeps the mismatch report format')
  assert.match(projectSkill.content, /变更历史不手写/, 'the project skill keeps the leaf format rules')
  assert.match(projectSkill.content, /^## 用户路径与验收$/m)
  assert.match(projectSkill.content, /叶子约 1500 字/, 'the project skill keeps the leaf size')
  assert.match(projectSkill.content, /当前项目尚未初始化 docs\/horon\/index\.md/, 'a repo without the index gets the init hint')
  assert.ok(!projectSkill.content.includes('{{HORON_INDEX}}'), 'no unresolved placeholder')
  assert.ok(!projectSkill.content.includes('{{HORON_PROJECT_DIR}}'), 'no unresolved placeholder')

  const projectSkillNoCwd = await provider.get(project, {})
  assert.match(projectSkillNoCwd.content, /本会话没有工作目录/, 'missing cwd says project is unavailable, not unreadable')
  assert.doesNotMatch(projectSkillNoCwd.content, /尚未初始化/, 'missing cwd is not reported as an uninitialised repo')
})

test('registerSkills：skills:false 不注册；project:false 只列 horon-cli', async () => {
  const source = await fixtureSource()

  const off = makeCtx()
  registerSkills(off.ctx, { skills: false, project: true, projectDir: 'docs/horon', sourceDir: source })
  assert.equal(off.providers.length, 0, 'skills:false 时连 provider 工厂都不注册')

  const noProject = makeCtx()
  registerSkills(noProject.ctx, { skills: true, project: false, projectDir: 'docs/horon', sourceDir: source })
  const listed = await noProject.providers[0].list({})
  assert.deepEqual(
    listed.map((candidate) => candidate.name),
    ['horon-cli'],
  )

  // 源码里没有手册：模块内兜底手册（发布生成物）在时仍然列出记忆 skill；两者都没有才只留项目 skill。
  const noManual = makeCtx()
  registerSkills(noManual.ctx, { skills: true, project: true, projectDir: 'docs/horon', sourceDir: os.tmpdir() })
  const fallback = await noManual.providers[0].list({})
  assert.deepEqual(
    fallback.map((candidate) => candidate.name),
    fs.existsSync(moduleFile('skills/horon-cli/SKILL.md')) ? ['horon-cli', 'horon-project'] : ['horon-project'],
  )
})

test('renderProjectSkill：占位替换 + 未初始化提示 + 无 cwd 提示；坏 projectDir 被拒', () => {
  const rendered = renderProjectSkill(PROJECT_TEMPLATE, { cwd: os.tmpdir(), projectDir: 'docs/horon' })
  assert.match(rendered, /放在 `docs\/horon\/`/)
  assert.match(rendered, /当前项目尚未初始化 docs\/horon\/index\.md/)
  assert.ok(!rendered.includes('{{HORON_PROJECT_DIR}}'))

  const noCwd = renderProjectSkill(PROJECT_TEMPLATE, { projectDir: 'docs/horon' })
  assert.match(noCwd, /本会话没有工作目录/)
  assert.doesNotMatch(noCwd, /尚未初始化/)

  assert.throws(() => renderProjectSkill(PROJECT_TEMPLATE, { projectDir: '../escape' }), /projectDir|非法|invalid/i)
})

test('生产默认：settings({}).skills 为 true，显式 false 才关（旧包 host-smoke 跑的就是默认开启）', () => {
  assert.equal(settings({}).skills, true)
  assert.equal(settings({}).project, true)
  assert.equal(settings({}).projectDir, 'docs/horon')
  assert.equal(settings({ skills: false }).skills, false)
})

test('装配接线：apply 在默认 skills 下注册 provider（两个 skill 可列可读），skills:false 不注册', async () => {
  const python = findPython()
  assert.ok(python, 'python is required for the local runtime fixture')
  const source = await makeRuntimeSource()
  await writeFile(path.join(source, '.agents', 'skills', 'horon-cli', 'SKILL.md'), FIXTURE_MANUAL)

  const on = await makePlugin({
    source,
    python,
    dataDir: await tempDir('dsh-horon-skills-on-'),
    hooks: false,
    project: true,
    skills: true,
  })
  assert.equal(on.providers.length, 1, 'apply 走 registerSkills，skills:true 时注册一个 provider')
  const listed = await on.providers[0].list({})
  assert.deepEqual(
    listed.map((candidate) => candidate.name),
    ['horon-cli', 'horon-project'],
  )
  const cliSkill = await on.providers[0].get(listed[0], {})
  assert.equal(cliSkill.content, renderHoronSkill(FIXTURE_MANUAL))
  assert.equal(cliSkill.provider, SKILL_PROVIDER)

  const off = await makePlugin({
    source,
    python,
    dataDir: await tempDir('dsh-horon-skills-off-'),
    hooks: false,
    project: true,
    skills: false,
  })
  assert.equal(off.providers.length, 0, 'skills:false 时整条 provider 都不注册')
})
