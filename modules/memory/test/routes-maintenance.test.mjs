// Cockpit-only maintenance surface: POST /dsh-horon/_dsh/maintenance/run and
// GET /dsh-horon/_dsh/maintenance/manual. Every whitelisted command is exercised against the
// fixture CLI; malformed arguments are rejected before any process is spawned.
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import {
  API,
  callRoute,
  cleanupTempDirs,
  findPython,
  isolateHome,
  jsonBody,
  makePlugin,
  makeRuntimeSource,
  tempDir,
} from './support.mjs'

const env = await isolateHome()
const python = findPython()
assert.ok(python, 'python is required for the local runtime fixture')
const source = await makeRuntimeSource()
const dataDir = await tempDir('dsh-horon-routes-maintenance-')
const plugin = await makePlugin({
  source,
  python,
  dataDir,
  hooks: false,
  project: false,
  skills: false,
})

after(async () => {
  await cleanupTempDirs()
})

const run = (body, options) =>
  callRoute(plugin, { method: 'POST', url: `${API}/maintenance/run`, body, ...options })
const manual = (query, options) =>
  callRoute(plugin, { method: 'GET', url: `${API}/maintenance/manual${query}`, ...options })

test('maintenance/run executes every read command with the documented result shape', async (t) => {
  for (const [name, args, expected] of [
    ['audit (no args)', [], /Success\./],
    ['audit (tag)', ['TagA'], /Success\./],
    ['audit (--concept)', ['--concept', 'a', 'b'], /Success\./],
    ['compile', ['--target', 'x'], /Success\./],
    ['compile (--assume)', ['--target', 'x', '--assume', 's1', 's2'], /Success\./],
    ['suggest_name', ['x'], /Success\./],
    ['read_hook', ['1'], /Success\./],
    ['list_concepts', [], /Success\./],
    ['list_concepts (--tag)', ['--tag', 'TagA & TagB'], /Success\./],
    ['read_concept', ['1'], /CONCEPT: sample/],
    ['read_concept (batch)', ['1', '2'], /CONCEPT: sample/],
    ['list_tags', [], /TAG: alpha/],
  ]) {
    await t.test(name, async () => {
      const res = await run({ command: name.split(' ')[0], args })
      assert.equal(res.status, 200)
      const body = jsonBody(res)
      assert.deepEqual(Object.keys(body).sort(), ['code', 'ok', 'stderr', 'stdout'])
      assert.equal(body.ok, true)
      assert.equal(body.code, 0)
      assert.equal(body.stderr, '')
      assert.match(body.stdout, expected)
      assert.equal(body.timedOut, undefined)
    })
  }
})

test('maintenance/run executes every write command with the documented result shape', async (t) => {
  for (const [name, command, args] of [
    ['create_tag', 'create_tag', ['sample']],
    ['delete_tag', 'delete_tag', ['sample']],
    ['place', 'place', ['a', '--in', 'b', '--at', '1']],
    ['cut', 'cut', ['a', '--from', 'b']],
    ['cut --both', 'cut', ['a', '--from', 'b', '--both']],
    ['set role', 'set', ['sample', 'role', 'guard']],
    ['set role --lifespan', 'set', ['sample', 'role', 'guard', '--lifespan', 'session']],
    ['set role --activation-rule', 'set', ['sample', 'role', 'guard', '--activation-rule', 'rule text']],
    ['set lifespan', 'set', ['sample', 'lifespan', 'turn']],
    ['set active', 'set', ['sample', 'active', '1']],
    ['set on_fire', 'set', ['sample', 'on_fire', 'text']],
    [
      'set sensor_hook with options',
      'set',
      [
        'sample',
        'sensor_hook',
        'hook',
        '--match-pattern',
        'pat',
        '--jev',
        '0.5',
        '--tool',
        'bash',
        '--jev-threshold',
        '0.4',
        '--adapter',
        'dsh',
      ],
    ],
    [
      'set tool_guard with options',
      'set',
      ['sample', 'tool_guard', 'bash', '--args-pattern', 'git\\s+push', '--adapter', 'codex'],
    ],
    ['update --append', 'update', ['sample', 'content', '--append', 'more text']],
    ['update --old/--new', 'update', ['sample', 'content', '--old', 'old', '--new', 'new']],
    ['update --new/--old', 'update', ['sample', 'content', '--new', 'new', '--old', 'old']],
    ['delete node', 'delete', ['sample']],
    ['delete name', 'delete', ['sample', 'name', 'alias']],
    ['delete tag', 'delete', ['sample', 'tag', 'Tag']],
    ['delete when_to_read', 'delete', ['sample', 'when_to_read']],
    ['delete activation-rule', 'delete', ['sample', 'activation-rule']],
    ['delete activation_rule', 'delete', ['sample', 'activation_rule']],
    ['delete sensor_hook', 'delete', ['sample', 'sensor_hook']],
    ['delete sensor-hook', 'delete', ['sample', 'sensor-hook']],
    ['delete tool_guard', 'delete', ['sample', 'tool_guard']],
    ['delete tool-guard', 'delete', ['sample', 'tool-guard']],
    ['delete inhibition', 'delete', ['sample', 'inhibition', 'other']],
  ]) {
    await t.test(name, async () => {
      const res = await run({ command, args })
      assert.equal(res.status, 200)
      const body = jsonBody(res)
      assert.deepEqual(Object.keys(body).sort(), ['code', 'ok', 'stderr', 'stdout'])
      assert.equal(body.ok, true)
      assert.equal(body.code, 0)
      assert.match(body.stdout, /Success\./)
    })
  }
})

test('maintenance/run accepts the documented argument-count and length limits', async () => {
  const many = await run({ command: 'read_concept', args: Array(64).fill('1') })
  assert.equal(many.status, 200)
  assert.equal(jsonBody(many).ok, true)

  const long = await run({ command: 'create_tag', args: ['x'.repeat(8192)] })
  assert.equal(long.status, 200)
  assert.equal(jsonBody(long).ok, true)
})

test('maintenance/run reports a non-zero CLI exit as ok:false without an HTTP error', async () => {
  const res = await run({ command: 'audit', args: ['FAIL'] })
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  assert.deepEqual(Object.keys(body).sort(), ['code', 'ok', 'stderr', 'stdout'])
  assert.equal(body.ok, false)
  assert.equal(body.code, 1)
  assert.equal(body.stdout, '')
  assert.match(body.stderr, /STUB_FAIL/)
})

test('maintenance/run rejects unknown commands and malformed args arrays', async (t) => {
  for (const [name, body, pattern] of [
    ['missing command', {}, /unsupported maintenance command: undefined/],
    ['unknown command', { command: 'bash', args: [] }, /unsupported maintenance command: bash/],
    ['normal tool command', { command: 'login', args: [] }, /unsupported maintenance command: login/],
    ['non-string command', { command: 123, args: [] }, /unsupported maintenance command: 123/],
    ['args is a string', { command: 'audit', args: 'x' }, /args must be an array of strings/],
    ['non-string arg', { command: 'audit', args: [1] }, /args must be an array of strings/],
    ['too many args', { command: 'audit', args: Array(65).fill('x') }, /args supports at most 64 entries/],
    [
      'arg too long',
      { command: 'audit', args: ['x'.repeat(8193)] },
      /each arg must be at most 8192 characters/,
    ],
  ]) {
    await t.test(name, async () => {
      const res = await run(body)
      assert.equal(res.status, 400)
      assert.match(jsonBody(res).error, pattern)
    })
  }
})

test('maintenance/run validates the argument shape of each command', async (t) => {
  const cases = [
    ['list_tags', ['x'], /list_tags expects 0 arguments/],
    ['create_tag', [], /create_tag expects 1 argument/],
    ['create_tag', ['a', 'b'], /create_tag expects 1 argument/],
    ['create_tag', [''], /tag name must not be empty/],
    ['create_tag', ['-x'], /tag name must not start with "-"/],
    ['delete_tag', [], /delete_tag expects 1 argument/],
    ['read_concept', [], /read_concept needs at least one concept/],
    ['read_concept', ['-x'], /concept must not start with "-"/],
    ['read_hook', [], /read_hook needs at least one concept/],
    ['suggest_name', [], /suggest_name expects 1 argument/],
    ['suggest_name', ['a', 'b'], /suggest_name expects 1 argument/],
    ['list_concepts', ['x'], /list_concepts accepts either no arguments or --tag <expression>/],
    ['list_concepts', ['--tag'], /list_concepts accepts either no arguments or --tag <expression>/],
    ['list_concepts', ['--tag', ''], /tag expression must not be empty/],
    ['list_concepts', ['--tag', 'a', 'b'], /list_concepts accepts either no arguments or --tag <expression>/],
    ['audit', ['--concept'], /audit --concept needs at least one concept/],
    ['audit', ['a', 'b'], /audit accepts no arguments, a tag, or --concept <concept\.\.\.>/],
    ['audit', ['--target', 'x'], /audit accepts no arguments, a tag, or --concept <concept\.\.\.>/],
    ['audit', ['-x'], /tag must not start with "-"/],
    ['compile', [], /compile expects --target <target> \[--assume <sensor\.\.\.>\]/],
    ['compile', ['--target'], /compile expects --target <target> \[--assume <sensor\.\.\.>\]/],
    ['compile', ['--target', 'x', '--assume'], /compile expects --target <target> \[--assume <sensor\.\.\.>\]/],
    ['compile', ['--target', 'x', '--bad', 'y'], /compile expects --target <target> \[--assume <sensor\.\.\.>\]/],
    ['place', ['a', '--in', 'b'], /place expects <suggested> --in <owner> --at <rank>/],
    ['place', ['a', '--in', 'b', '--at', '0'], /rank must be a positive integer/],
    ['place', ['a', '--in', 'b', '--at', 'abc'], /rank must be a positive integer/],
    ['place', ['a', '--in', 'b', '--at', '1000001'], /rank must be a positive integer/],
    ['cut', ['a', '--from'], /cut expects <suggested\.\.\.> --from <owner> \[--both\]/],
    ['cut', ['a', '--both'], /cut expects <suggested\.\.\.> --from <owner> \[--both\]/],
    ['cut', ['--from', 'b'], /cut expects <suggested\.\.\.> --from <owner> \[--both\]/],
    ['cut', ['a', '--from', 'b', '--both', 'x'], /cut expects <suggested\.\.\.> --from <owner> \[--both\]/],
    ['set', ['x', 'role'], /set expects <concept> <property> <value> \[options\]/],
    ['set', ['x', 'bad', 'v'], /unsupported maintenance property: bad/],
    ['set', ['x', 'role', 'plain-ish'], /role must be plain, sensor, logic or guard/],
    ['set', ['x', 'lifespan', 'forever'], /lifespan must be turn, session or permanent/],
    ['set', ['x', 'active', '2'], /active must be 0 or 1/],
    ['set', ['x', 'role', 'guard', '--bad', 'v'], /unsupported set option: --bad/],
    ['set', ['x', 'role', 'guard', '--lifespan', 'forever'], /lifespan must be turn, session or permanent/],
    ['set', ['x', 'tool_guard', 'bash', '--lifespan', 'turn'], /--lifespan is only valid with role/],
    ['set', ['x', 'sensor_hook', 'h', '--activation-rule', 'r'], /--activation-rule is only valid with role/],
    ['set', ['x', 'role', 'guard', '--match-pattern', 'p'], /--match-pattern is only valid with sensor_hook/],
    ['set', ['x', 'role', 'guard', '--tool', 'bash'], /--tool is only valid with sensor_hook/],
    ['set', ['x', 'role', 'guard', '--adapter', 'dsh'], /--adapter is only valid with sensor_hook or tool_guard/],
    ['set', ['x', 'sensor_hook', 'h', '--adapter', 'nope'], /unsupported adapter: nope/],
    ['set', ['x', 'sensor_hook', 'h', '--jev-threshold', '2'], /--jev-threshold must be a number between 0 and 1/],
    ['set', ['x', 'sensor_hook', 'h', '--match-pattern', ''], /--match-pattern must not be empty/],
    ['set', ['x', 'tool_guard', 'bash', '--args-pattern'], /--args-pattern needs a value/],
    ['set', ['x', 'role', 'guard', '--lifespan'], /--lifespan needs a value/],
    ['set', ['x', 'role', 'guard', 'extra'], /unexpected argument: extra/],
    [
      'update',
      [],
      /update expects <concept> content --append <text> or <concept> content --old <old> --new <new>/,
    ],
    [
      'update',
      ['x'],
      /update expects <concept> content --append <text> or <concept> content --old <old> --new <new>/,
    ],
    ['update', ['x', 'title', '--append', 't'], /update only supports the content field/],
    [
      'update',
      ['x', 'content'],
      /update expects <concept> content --append <text> or <concept> content --old <old> --new <new>/,
    ],
    ['update', ['x', 'content', '--append'], /update expects <concept> content --append <text>/],
    ['update', ['x', 'content', '--append', ''], /append text must not be empty/],
    ['update', ['x', 'content', '--append', 'a', 'b'], /update expects <concept> content --append <text>/],
    [
      'update',
      ['x', 'content', '--old', 'a'],
      /update expects <concept> content --old <old> --new <new> \(or the reverse flag order\)/,
    ],
    [
      'update',
      ['x', 'content', '--old', 'a', '--new'],
      /update expects <concept> content --old <old> --new <new> \(or the reverse flag order\)/,
    ],
    [
      'update',
      ['x', 'content', '--old', 'a', '--new', 'b', 'extra'],
      /update expects <concept> content --old <old> --new <new> \(or the reverse flag order\)/,
    ],
    [
      'update',
      ['x', 'content', '--old', 'a', '--append', 'b'],
      /update expects <concept> content --old <old> --new <new> \(or the reverse flag order\)/,
    ],
    ['update', ['x', 'content', '--old-file', 'f'], /update does not accept file options/],
    ['update', ['x', 'content', '--new-file', 'f'], /update does not accept file options/],
    ['update', ['x', 'content', '--append-file', 'f'], /update does not accept file options/],
    ['update', ['x', 'content', '--old_file', 'f'], /update does not accept file options/],
    ['update', ['x', 'content', '--new_file', 'f'], /update does not accept file options/],
    ['update', ['x', 'content', '--append_file', 'f'], /update does not accept file options/],
    ['delete', [], /delete expects <concept> or <concept> <kind> \[value\]/],
    ['delete', ['a', 'b', 'c', 'd'], /delete expects <concept> or <concept> <kind> \[value\]/],
    ['delete', ['a', 'bad-kind'], /unsupported delete kind: bad-kind/],
    ['delete', ['a', 'name'], /delete <concept> name needs a value/],
    ['delete', ['a', 'tag'], /delete <concept> tag needs a value/],
    ['delete', ['a', 'inhibition'], /delete <concept> inhibition needs a value/],
    ['delete', ['a', 'when_to_read', 'v'], /delete <concept> when_to_read takes no value/],
    ['delete', ['a', 'activation-rule', 'v'], /delete <concept> activation-rule takes no value/],
    ['delete', ['a', 'sensor_hook', 'v'], /delete <concept> sensor_hook takes no value/],
    ['delete', ['a', 'tool_guard', 'v'], /delete <concept> tool_guard takes no value/],
    ['delete', ['-x'], /concept must not start with "-"/],
  ]
  for (const [command, args, pattern] of cases) {
    const label = `${command} ${JSON.stringify(args).slice(0, 80)}`
    await t.test(label, async () => {
      const res = await run({ command, args })
      assert.equal(res.status, 400)
      assert.match(jsonBody(res).error, pattern)
    })
  }
})

test('GET maintenance/manual returns each whitelisted manual from the runtime source', async (t) => {
  for (const name of ['horon-cli', 'horon-circuit', 'horon-plugin']) {
    await t.test(name, async () => {
      const res = await manual(`?name=${name}`)
      assert.equal(res.status, 200)
      const body = jsonBody(res)
      assert.equal(body.name, name)
      assert.equal(body.path, path.join(source, '.agents', 'skills', name, 'SKILL.md'))
      assert.match(body.content, new RegExp(`stub content for ${name}`))
    })
  }
})

test('GET maintenance/manual rejects unknown names and path traversal', async (t) => {
  for (const [query, pattern] of [
    ['', /unsupported manual: \(missing\)/],
    ['?name=', /unsupported manual: \(missing\)/],
    ['?name=../escape', /unsupported manual: \.\.\/escape/],
    ['?name=..%2F..%2Fetc%2Fpasswd', /unsupported manual: \.\.\/\.\.\/etc\/passwd/],
    ['?name=horon-memory', /unsupported manual: horon-memory/],
    ['?name=horon-cli%00', /unsupported manual: horon-cli/],
  ]) {
    await t.test(query || '(no query)', async () => {
      const res = await manual(query)
      assert.equal(res.status, 400)
      assert.match(jsonBody(res).error, pattern)
    })
  }
})

test('GET maintenance/manual returns 404 when the manual file is missing', async () => {
  fs.rmSync(path.join(source, '.agents', 'skills', 'horon-plugin', 'SKILL.md'), { force: true })
  const res = await manual('?name=horon-plugin')
  assert.equal(res.status, 404)
  assert.match(jsonBody(res).error, /manual not found: \.agents\/skills\/horon-plugin\/SKILL\.md/)
  assert.match(jsonBody(res).error, /not prepared yet/)
})
