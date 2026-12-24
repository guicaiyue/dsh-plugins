#!/usr/bin/env node
/**
 * 插件测试总入口：文件级并发跑 node --test，失败后只重跑挂掉的那几个。
 *
 * 为什么不再直接写 `node --test --test-concurrency=1 ...`：
 *   - 397 个测试文件逐个进程排队，多核机器上大部分核闲着；
 *   - CI 上假时钟/定时器类用例在全量并发下偶发失败，所以本地默认并发 4，CI 仍默认 1；
 *     本地连续跑稳了或把那些用例修稳，再把 CI 的 DSH_TEST_CONCURRENCY 抬上去。
 *
 * 用法：
 *   node scripts/run-tests.mjs              # 全部测试（并发数看 DSH_TEST_CONCURRENCY，本地默认 4）
 *   node scripts/run-tests.mjs --failed     # 只重跑上次挂掉的测试文件 / e2e / facade
 *   node scripts/run-tests.mjs --shard 1/2  # 分片：只跑第 1 片（2 片中的）；也接受 --shard=1/2
 *   node scripts/run-tests.mjs test/a.test.cjs  # 只跑指定文件
 *   node scripts/run-tests.mjs --help       # 用法
 *
 * 分片规则：test/*.test.cjs 先按文件名稳定排序，再按序号轮转分配（第 i 片取下标 % n === i - 1）。
 * 各片互不重叠、并集等于全量；e2e / facade 只在第 1 片跑一次，因此分片合起来覆盖完整入口。
 * 分片模式不读写 --failed 状态文件（避免多个分片互相覆盖失败记录）。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
const TEST_DIR = path.join(PLUGIN, 'test');
const STATE_FILE = path.join(PLUGIN, 'node_modules', '.cache', 'dsh-plugin-test-failed.json');
// 测试一律用隔离的 DSH_HOME：本机跑测试绝不能写真实 ~/.dsh（updater / 回执等会落盘）。
if (!process.env.DSH_HOME) {
  process.env.DSH_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-plugin-test-home-'))
}
const E2E = path.join('test', 'lan-direct-e2e.cjs');
const FACADE = path.join('test', 'sidecar-facade.cjs');

const HELP_TEXT = `用法：
  node scripts/run-tests.mjs                    全部测试（并发数看 DSH_TEST_CONCURRENCY，本地默认 4）
  node scripts/run-tests.mjs --failed           只重跑上次挂掉的测试文件 / e2e / facade
  node scripts/run-tests.mjs --shard <i/n>      只跑第 i/n 片（也接受 --shard=i/n）
  node scripts/run-tests.mjs <file...>          只跑指定测试文件
  node scripts/run-tests.mjs --help             显示本帮助

分片：按文件名稳定排序后轮转切分，各片并集等于 test/*.test.cjs 全量；e2e / facade 只在第 1 片运行。
--shard 不能与 --failed 或指定文件同时使用。`;

function usageError(message) {
  process.stderr.write(`错误：${message}\n\n${HELP_TEXT}\n`);
  process.exit(2);
}

function parseShardSpec(spec) {
  if (!spec) usageError('--shard 需要一个 <i/n> 参数，例如 --shard 1/2');
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(spec);
  if (!match) usageError(`--shard 参数格式应为 <i/n>（正整数），收到：${spec}`);
  const index = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(total) || index > total) {
    usageError(`--shard 分片序号必须满足 1 <= i <= n，收到：${spec}`);
  }
  return { index, total };
}

function parseArgs(argv) {
  let help = false;
  let failedOnly = false;
  let shard = null;
  const explicit = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--failed') {
      failedOnly = true;
    } else if (arg === '--shard') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('-')) {
        usageError('--shard 需要一个 <i/n> 参数，例如 --shard 1/2');
      }
      shard = parseShardSpec(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--shard=')) {
      shard = parseShardSpec(arg.slice('--shard='.length));
    } else if (arg.startsWith('-')) {
      usageError(`未知参数：${arg}`);
    } else {
      explicit.push(arg);
    }
  }
  if (failedOnly && shard) usageError('--failed 不能和 --shard 同时使用');
  if (shard && explicit.length) usageError('--shard 不能和指定测试文件同时使用');
  return { help, failedOnly, shard, explicit };
}

const { help, failedOnly, shard, explicit } = parseArgs(process.argv.slice(2));
if (help) {
  process.stdout.write(`${HELP_TEXT}\n`);
  process.exit(0);
}

function concurrency() {
  const raw = Number(process.env.DSH_TEST_CONCURRENCY);
  if (Number.isInteger(raw) && raw > 0) return raw;
  if (process.env.CI) return 1;
  return Math.max(1, Math.min(4, os.availableParallelism()));
}

function allTestFiles() {
  return fs
    .readdirSync(TEST_DIR)
    .filter((name) => name.endsWith('.test.cjs'))
    .sort()
    .map((name) => path.join('test', name));
}

/** 稳定排序后的文件按序号轮转分配：第 index 片取下标 % total === index - 1。 */
function shardFiles(files, { index, total }) {
  return files.filter((_, i) => i % total === index - 1);
}

function readState() {
  try {
    const state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return {
      files: Array.isArray(state.files) ? state.files : [],
      all: state.all === true,
      e2e: state.e2e === true,
      facade: state.facade === true,
    };
  } catch {
    return null;
  }
}

function writeState(state) {
  const empty = state.files.length === 0 && !state.all && !state.e2e && !state.facade;
  if (empty) {
    fs.rmSync(STATE_FILE, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
}

/** 从 TAP 的失败 location 里取出真正挂在 test/ 下的测试文件。 */
function failedFilesFromTap(tapFile) {
  let text = '';
  try {
    text = fs.readFileSync(tapFile, 'utf8');
  } catch {
    return [];
  }
  const failed = new Set();
  for (const match of text.matchAll(/location: '([^']+):\d+:\d+'/g)) {
    const abs = path.resolve(PLUGIN, match[1]);
    const rel = path.relative(TEST_DIR, abs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
    if (rel.endsWith('.test.cjs')) failed.add(path.join('test', rel));
  }
  return [...failed].sort();
}

function runNodeTest(files, rerunHint = 'npm test -- --failed') {
  const tapDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-plugin-test-tap-'));
  const tapFile = path.join(tapDir, 'tap.txt');
  try {
    const result = spawnSync(
      process.execPath,
      [
        '--test',
        `--test-concurrency=${concurrency()}`,
        '--test-reporter=spec',
        '--test-reporter-destination=stdout',
        '--test-reporter=tap',
        `--test-reporter-destination=${tapFile}`,
        ...files,
      ],
      { cwd: PLUGIN, stdio: 'inherit' },
    );
    if (result.status === 0) return { ok: true, failedFiles: [] };
    const failedFiles = failedFilesFromTap(tapFile);
    process.stderr.write(`\n只重跑失败文件：${rerunHint}\n`);
    if (failedFiles.length) process.stderr.write(`失败文件：${failedFiles.join(' ')}\n`);
    return { ok: false, failedFiles, all: failedFiles.length === 0 };
  } finally {
    fs.rmSync(tapDir, { recursive: true, force: true });
  }
}

function runScript(rel) {
  const result = spawnSync(process.execPath, [rel], { cwd: PLUGIN, stdio: 'inherit' });
  if (result.status === 0) return true;
  process.stderr.write(`\n只重跑这一步：node ${rel}\n`);
  return false;
}

function main() {
  const previous = failedOnly ? readState() : null;
  const state = previous ?? { files: [], all: false, e2e: false, facade: false };

  if (failedOnly && !previous) {
    process.stdout.write('上次没有失败的测试记录，不用重跑。\n');
    return 0;
  }

  let files;
  let shardHint = null;
  if (explicit.length) {
    files = explicit.map((file) => path.relative(PLUGIN, path.resolve(process.cwd(), file)));
  } else if (failedOnly && state.all) {
    files = allTestFiles();
  } else if (failedOnly) {
    files = state.files.filter((file) => fs.existsSync(path.join(PLUGIN, file)));
  } else if (shard) {
    const all = allTestFiles();
    files = shardFiles(all, shard);
    const hooks = shard.index === 1 ? 'e2e/facade 在本片运行' : 'e2e/facade 由第 1 片运行';
    process.stdout.write(`分片 ${shard.index}/${shard.total}：运行 ${files.length}/${all.length} 个测试文件（${hooks}）\n`);
    shardHint = `node scripts/run-tests.mjs --shard ${shard.index}/${shard.total}`;
  } else {
    files = allTestFiles();
  }

  if (explicit.length === 0 && files.length === 0 && failedOnly) {
    // 测试文件上次已经过了，只剩 e2e / facade 没补跑。
  } else if (files.length) {
    const result = runNodeTest(files, shardHint ?? undefined);
    state.files = result.failedFiles;
    state.all = result.all === true;
    if (!result.ok) {
      if (shard) {
        process.stderr.write('分片模式不写入失败状态文件；重跑本分片或使用全量入口。\n');
      } else {
        writeState(state);
      }
      return 1;
    }
  }

  if (explicit.length) {
    writeState({ files: [], all: false, e2e: false, facade: false });
    return 0;
  }

  const shardRunsHooks = !shard || shard.index === 1;
  const shouldRunE2e = shardRunsHooks && (failedOnly ? Boolean(previous.e2e) : true);
  if (shouldRunE2e) {
    state.e2e = false;
    state.facade = false;
    if (!runScript(E2E)) {
      state.e2e = true;
      if (!shard) writeState(state);
      return 1;
    }
  }

  const shouldRunFacade = shardRunsHooks && (failedOnly ? Boolean(previous.facade) : true);
  if (shouldRunFacade) {
    state.facade = false;
    if (!runScript(FACADE)) {
      state.facade = true;
      if (!shard) writeState(state);
      return 1;
    }
  }

  if (!shard) writeState({ files: [], all: false, e2e: false, facade: false });
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  process.stderr.write(`${error?.stack || error}\n`);
  process.exitCode = 1;
}
