#!/usr/bin/env node
/**
 * 单仓发版预检（不依赖外部主仓的 dsh-desktop / dsh-mobile-extensions 检出）。
 *
 * 与 preflight-release.mjs 的关系：完整预检把版本/tag、工作区干净、跨仓契约都当硬门禁；
 * 单仓检出不具备那些外部源，且开发中途工作区必然有未提交改动。这份脚本只跑**仓库内**
 * 能自证的部分，并把不适用项明确标为提示而不是静默跳过：
 *
 *   1. 版本/tag        —— 只提示（tag 已存在 / 未打 tag 都不挡）
 *   2. 工作区干净      —— 只提示（有未提交改动打印条数）
 *   3. 更新说明        —— 硬检查：十门齐全、版本一致、与 package.json 盖章一致
 *   4. 面板重建        —— 硬检查：源码重建结果与盘上 lib/panel/index.html 逐字节一致
 *   5. 选路规则同步    —— 非 strict 检查；缺 App 源时明确告警跳过（不伪造源）
 *   6. 作者文档         —— 非 strict 检查；缺外部 dsh-mobile-extensions 时明确告警跳过
 *   7. 宿主兼容范围     —— 联网检查；取不到 npm 时明确跳过
 *   8. npm pack + 校验和 —— 关键产物齐全、无源码/测试/脚本夹带、扩展入口齐全，打印 tgz sha256
 *
 * 用法：node scripts/preflight-standalone.mjs [--skip-panel] [--skip-network]
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { repoPaths } from '@dsh-mobile/devtools/repo-root';
import { peerRanges, runHostRangeCheck } from './host-range-check.mjs';
import {
  compactReleaseNotes,
  notesFilePath,
  readNotesFile,
  STAMP_FIELD,
  validatePluginReleaseNotes,
} from './plugin-release-notes.mjs';

const PATHS = repoPaths();
const PLUGIN = PATHS.pluginRoot;
const REPO = PATHS.root;
const PANEL_ROOT = PATHS.panelRoot;
const PANEL_ARTIFACT = path.join(PLUGIN, 'lib', 'panel', 'index.html');

const SKIP_PANEL = process.argv.includes('--skip-panel');
const SKIP_NETWORK = process.argv.includes('--skip-network');

const REQUIRED_FILES = [
  'package.json',
  'host.js',
  'lib/index.js',
  'lib/panel/index.html',
  'dsh-mobile-credentials/lib/credentials.js',
  'icon.png',
  'locale/zh.json',
  'locale/en.json',
  'extensions/catalog.json',
  'docs/extension-authoring.md',
  'docs/extension-distribution.md',
  'docs/extension-balance-cutover.md',
  'docs/extension-sample/README.md',
  'docs/extension-sample/manifest.json',
  'docs/extension-sample/index.html',
];
const FORBIDDEN_PREFIXES = ['apps/', 'test/', 'scripts/', 'node_modules/'];

let failed = false;
function section(label) { process.stdout.write(`\n[${label}]\n`); }
function ok(text) { process.stdout.write(`  ✔ ${text}\n`); }
function warn(text) { process.stdout.write(`  · ${text}\n`); }
function fail(text) { process.stdout.write(`  ✘ ${text}\n`); failed = true; }

function digestFile(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readPkg() {
  return JSON.parse(fs.readFileSync(path.join(PLUGIN, 'package.json'), 'utf8'));
}

function checkVersionTagHint() {
  section('1/8 版本/tag（仅提示）');
  const pkg = readPkg();
  const version = String(pkg.version ?? '');
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    fail(`package.json 版本号不是三段 SemVer：${JSON.stringify(version)}`);
    return;
  }
  warn(`当前版本 ${version}（仅提示：--standalone 不拦 tag 状态）`);
  const tag = `v${version}`;
  const existing = spawnSync('git', ['tag', '-l', tag], { cwd: REPO, encoding: 'utf8' });
  if (existing.status === 0 && existing.stdout.trim()) {
    warn(`tag ${tag} 已存在（发布前请确认是否要抬版本）`);
  } else {
    warn(`tag ${tag} 尚未创建`);
  }
}

function checkCleanHint() {
  section('2/8 工作区状态（仅提示）');
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: REPO, encoding: 'utf8' });
  if (status.status !== 0) {
    warn('读不到 git 状态，跳过');
    return;
  }
  const lines = status.stdout.trim().split('\n').filter(Boolean);
  if (lines.length === 0) ok('工作区干净');
  else warn(`工作区有 ${lines.length} 处未提交改动（--standalone 仅提示；正式发版前需提交）`);
}

function checkNotes() {
  section('3/8 插件更新说明');
  const pkg = readPkg();
  const version = String(pkg.version ?? '');
  const file = notesFilePath(version, PLUGIN);
  if (!fs.existsSync(file)) {
    fail(`缺少 ${path.relative(REPO, file)}（先写说明并 --check/--stamp）`);
    return;
  }
  let data;
  try {
    data = readNotesFile(file, PLUGIN);
  } catch (error) {
    fail(error.message);
    return;
  }
  const problems = validatePluginReleaseNotes(data, { version });
  if (problems.length > 0) {
    fail(`更新说明不合规：\n    ${problems.join('\n    ')}`);
    return;
  }
  const stamped = pkg[STAMP_FIELD];
  const expected = compactReleaseNotes(data);
  if (!stamped || JSON.stringify(stamped) !== JSON.stringify(expected)) {
    fail(`${STAMP_FIELD} 与说明文件对不上（跑 node scripts/plugin-release-notes.mjs --version ${version} --stamp）`);
    return;
  }
  ok(`${version} 更新说明齐全且与 package.json 盖章一致`);
}

function checkPanel() {
  section('4/8 面板重建');
  if (SKIP_PANEL) { warn('--skip-panel：跳过面板重建'); return; }
  if (!fs.existsSync(PANEL_ARTIFACT)) {
    fail(`缺少 lib/panel/index.html（在 apps/panel/ 跑 pnpm run build）`);
    return;
  }
  const before = digestFile(PANEL_ARTIFACT);
  const build = spawnSync('pnpm', ['run', 'build'], { cwd: PANEL_ROOT, encoding: 'utf8' });
  if (build.status !== 0) {
    const tail = `${build.stdout ?? ''}${build.stderr ?? ''}`.trim().split('\n').slice(-6).join('\n');
    fail(`面板重建失败：\n    ${tail}`);
    return;
  }
  const after = digestFile(PANEL_ARTIFACT);
  if (before !== after) {
    fail('面板产物与当前源码重建结果不一致（重建已覆盖产物，需提交 lib/panel/index.html）');
    return;
  }
  ok(`面板产物与源码重建一致（sha256 ${after.slice(0, 16)}…）`);
}

function runNodeScriptCheck(script, label, skipWhenWarn) {
  section(label);
  const result = spawnSync(process.execPath, [script, '--check'], { cwd: PLUGIN, encoding: 'utf8' });
  const out = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  if (result.status !== 0) {
    fail(`${script} 检查失败：\n${out.split('\n').map((l) => `    ${l}`).join('\n')}`);
    return;
  }
  if (skipWhenWarn.some((needle) => out.includes(needle))) {
    warn(out.split('\n').map((l) => l.replace(/^⚠ /, '')).join('\n    '));
    return;
  }
  ok(out.split('\n').slice(-1)[0] || `${script} 通过`);
}

function checkHostRange() {
  section('7/8 宿主兼容范围');
  if (SKIP_NETWORK) { warn('--skip-network：跳过联网查询'); return; }
  const peers = peerRanges(readPkg());
  if (peers.length === 0) { fail('package.json 里没有可体检的 @deepseek-ai/* peer'); return; }
  const result = runHostRangeCheck(peers, (line) => process.stdout.write(`  ${line}\n`));
  if (result.skipped) { warn(`${result.skipped}，跳过`); return; }
  if (result.misses.length > 0) {
    const first = result.misses[0];
    fail(`${first.name} 的 ${first.range} 接不住 ${first.tag} ${first.version}`);
    return;
  }
  ok(`${peers.length} 个 peer 都接纳当前渠道版本`);
}

function checkPack() {
  section('8/8 npm pack 与校验和');
  const version = String(readPkg().version ?? '');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-standalone-'));
  try {
    const packed = spawnSync('npm', ['pack', '--json', '--pack-destination', dir], { cwd: PLUGIN, encoding: 'utf8' });
    if (packed.status !== 0) {
      fail(`npm pack 失败：${(packed.stderr || '').trim().split('\n').pop() ?? '没有输出'}`);
      return;
    }
    const jsonStart = Math.min(
      ...[packed.stdout.indexOf('['), packed.stdout.indexOf('{')].filter((index) => index >= 0),
    );
    if (!Number.isFinite(jsonStart)) { fail('npm pack --json 输出无法解析'); return; }
    const parsed = JSON.parse(packed.stdout.slice(jsonStart));
    const info = Array.isArray(parsed) ? parsed[0] : Object.values(parsed)[0];
    const files = new Set((info.files ?? []).map((file) => file.path));
    if (String(info.version) !== version) {
      fail(`包内版本 ${info.version} ≠ package.json ${version}`);
      return;
    }
    const missing = REQUIRED_FILES.filter((file) => !files.has(file));
    if (missing.length) { fail(`包内缺关键产物：${missing.join('、')}`); return; }
    const leaked = [...files].filter((file) => FORBIDDEN_PREFIXES.some((prefix) => file.startsWith(prefix)));
    if (leaked.length) { fail(`包内夹带不该发的东西：${leaked.slice(0, 5).join('、')}`); return; }
    const catalog = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'extensions', 'catalog.json'), 'utf8'));
    const bad = [];
    for (const row of Array.isArray(catalog.packages) ? catalog.packages : []) {
      const slug = typeof row === 'object' && row !== null ? row.slug : null;
      if (typeof slug !== 'string') { bad.push(String(slug)); continue; }
      for (const required of ['manifest.json', 'index.html']) {
        if (!files.has(`extensions/${slug}/${required}`)) bad.push(`${slug}/${required}`);
      }
    }
    if (bad.length) { fail(`随包扩展缺入口：${bad.join('、')}`); return; }
    const tgz = path.join(dir, info.filename || `dsh-mobile-plugin-${version}.tgz`);
    if (!fs.existsSync(tgz)) { fail(`找不到打出的包：${tgz}`); return; }
    const checksum = digestFile(tgz);
    fs.writeFileSync(`${tgz}.sha256`, `${checksum}  ${path.basename(tgz)}\n`);
    ok(`包内 ${files.size} 个文件；关键产物齐全、无夹带、扩展入口齐`);
    ok(`tgz：${path.basename(tgz)}（${fs.statSync(tgz).size} 字节）`);
    ok(`sha256：${checksum}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

process.stdout.write('插件单仓发版预检（不依赖外部主仓）\n');
checkVersionTagHint();
checkCleanHint();
checkNotes();
checkPanel();
runNodeScriptCheck('scripts/sync-route-policy.mjs', '5/8 选路规则同步（非 strict）', ['跳过：']);
runNodeScriptCheck('scripts/sync-author-docs.mjs', '6/8 作者文档同步（非 strict）', ['跳过：']);
checkHostRange();
checkPack();

process.stdout.write(`\n${failed ? '✘ 单仓预检有失败项（见上）' : '✔ 单仓预检通过'}\n`);
process.exitCode = failed ? 1 : 0;
