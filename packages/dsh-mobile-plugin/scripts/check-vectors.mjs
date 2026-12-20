#!/usr/bin/env node
/**
 * E2EE 跨端向量一致性校验。
 *
 * `scripts/gen-e2ee-vectors.cjs` 固定写回 `packages/protocol/vectors/e2ee-vectors.json`，会复用并覆写仓库文件。
 * 这里不直接运行它：把生成器与它依赖的 `packages/protocol/src/{runtime,bytes,e2ee}.js`
 * 拷进临时目录重算，再与仓库里的 `packages/protocol/vectors/e2ee-vectors.json` 逐字节比较，保证校验过程不修改仓库文件。
 *
 * 用法：node scripts/check-vectors.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { repoPaths } from '@dsh-mobile/devtools/repo-root';

const PATHS = repoPaths();
/** 插件包根：生成器就在本包里。 */
const PLUGIN = PATHS.pluginRoot;
/** 仓库根：协议包与 node_modules 在仓库层。 */
const ROOT = PATHS.root;
const GENERATOR = path.join(PLUGIN, 'scripts', 'gen-e2ee-vectors.cjs');
const PROTOCOL_SRC = path.join(ROOT, 'packages', 'protocol', 'src');
const E2EE_FILES = ['runtime.js', 'bytes.js', 'e2ee.js'];
const VECTORS = path.join(ROOT, 'packages', 'protocol', 'vectors', 'e2ee-vectors.json');

function fail(message) {
  process.stderr.write(`✘ 向量校验失败：${message}\n`);
  process.exitCode = 1;
}

function firstDiffLine(a, b) {
  const left = a.split('\n');
  const right = b.split('\n');
  const max = Math.max(left.length, right.length);
  for (let i = 0; i < max; i += 1) {
    if (left[i] !== right[i]) {
      return {
        line: i + 1,
        expected: right[i] ?? '<EOF>',
        actual: left[i] ?? '<EOF>',
      };
    }
  }
  return null;
}

function main() {
  if (!fs.existsSync(GENERATOR)) return fail(`缺少生成器 ${path.relative(ROOT, GENERATOR)}`);
  const e2eeFiles = E2EE_FILES.map((name) => path.join(PROTOCOL_SRC, name));
  const missing = e2eeFiles.filter((file) => !fs.existsSync(file));
  if (missing.length > 0) {
    return fail(`缺少协议 E2EE 真源：${missing.map((file) => path.relative(ROOT, file)).join('、')}`);
  }
  if (!fs.existsSync(VECTORS)) return fail(`缺少 packages/protocol/vectors/e2ee-vectors.json（先用生成器生成并提交）`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-e2ee-vectors-'));
  try {
    fs.mkdirSync(path.join(tmp, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'packages', 'protocol', 'src'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'packages', 'protocol', 'vectors'), { recursive: true });
    fs.copyFileSync(GENERATOR, path.join(tmp, 'scripts', 'gen-e2ee-vectors.cjs'));
    for (const name of E2EE_FILES) {
      fs.copyFileSync(path.join(PROTOCOL_SRC, name), path.join(tmp, 'packages', 'protocol', 'src', name));
    }
    // 真源依赖 @noble；临时目录不在仓库 node_modules 树下，链接过去让 Node 正常解析。
    try {
      fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'), 'dir');
    } catch {
      // 已经存在或平台不允许符号链接：退回 NODE_PATH 解析（下方 spawn env）。
    }

    const result = spawnSync(process.execPath, [path.join(tmp, 'scripts', 'gen-e2ee-vectors.cjs')], {
      cwd: tmp,
      encoding: 'utf8',
      env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') },
    });
    if (result.status !== 0) {
      return fail(`生成器退出码 ${result.status}\n${result.stdout ?? ''}${result.stderr ?? ''}`);
    }
    const regeneratedPath = path.join(tmp, 'packages', 'protocol', 'vectors', 'e2ee-vectors.json');
    if (!fs.existsSync(regeneratedPath)) {
      return fail('生成器没有在临时目录产出 packages/protocol/vectors/e2ee-vectors.json');
    }
    const expected = fs.readFileSync(VECTORS);
    const actual = fs.readFileSync(regeneratedPath);
    if (expected.equals(actual)) {
      process.stdout.write(`✔ e2ee-vectors.json 与重生成结果逐字节一致（${expected.length} 字节）\n`);
      return;
    }
    const diff = firstDiffLine(actual.toString('utf8'), expected.toString('utf8'));
    const detail = diff
      ? `第 ${diff.line} 行不同\n      仓库: ${diff.expected}\n      重算: ${diff.actual}`
      : `字节长度不同：仓库 ${expected.length} / 重算 ${actual.length}`;
    return fail(
      `packages/protocol/vectors/e2ee-vectors.json 与 scripts/gen-e2ee-vectors.cjs 重算结果不一致（${detail}）\n` +
        '  协议或实现变更时，运行 node scripts/gen-e2ee-vectors.cjs 并把新向量与两端实现一起提交。',
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main();
