#!/usr/bin/env node
/**
 * 核心文档校验：
 *   1. 根 README.md / EN-README.md / apps/mobile/README.md / docs/*.md 的相对链接与 HTML href/src 目标存在；
 *   2. parity.json 引用的源码/测试/截图真实存在（复用 apps/mobile/scripts/check-parity.cjs）；
 *   3. 根 README.md 与 EN-README.md 的 Markdown 标题层级结构一致。
 *
 * 忽略：外链（http/https/mailto 等）、纯锚点、模板占位符、生成目录（docs/plugin-release-notes/）。
 * 代码块与行内代码里的链接示例不算链接。
 *
 * apps/mobile/ 尚未入 Git（或独立检出本插件包）时，apps/mobile/README.md 与 parity 检查会显式告警并跳过；
 * 传 --require-app 时改为失败（CI 在 apps/mobile/ 入库后应带此参数运行）。
 *
 * 用法：node scripts/check-docs.mjs [--require-app]
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoPaths } from '@dsh-mobile/devtools/repo-root';

const PATHS = repoPaths();
/** 插件包根：README / EN-README / docs/*.md 都在包里。 */
const PLUGIN = PATHS.pluginRoot;
/** 仓库根：`apps/mobile` 在仓库层。 */
const ROOT = PATHS.root;

/**
 * 每个被校验的文件该按哪个根解析：`apps/` 开头的是跨包路径（仓库根），
 * 其余（README、docs/…）都在插件包内。链接基准与逐文件存在性检查都用它，
 * 否则会把包内文件当仓库路径去找、找不到就 continue 静默丢掉（校验只剩 app 那一个）。
 */
const rootForFile = (file) => (file.startsWith('apps/') ? ROOT : PLUGIN);
const REQUIRE_APP = process.argv.includes('--require-app');

/** 生成目录/生成文件：仓库里按需生成，不要求当前检出存在。 */
const GENERATED_TARGETS = ['docs/plugin-release-notes/', 'docs/plugin-release-notes.md'];

const errors = [];
const warnings = [];
const stats = { files: 0, links: 0, ignored: 0, parity: 'skipped' };

function rel(abs) {
  return path.relative(ROOT, abs).split(path.sep).join('/');
}

function warning(message) {
  warnings.push(message);
}

/** 去掉围栏代码块与行内代码，避免把示例里的 `![alt](url)` 当链接。 */
function stripCode(markdown) {
  return markdown
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1\s*$/gm, '')
    .replace(/(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, '');
}

function extractTargets(markdown) {
  const text = stripCode(markdown);
  const targets = [];
  const push = (raw) => {
    if (typeof raw === 'string') targets.push(raw.trim());
  };

  for (const match of text.matchAll(/!?\[[^\]]*\]\(([^)\n]+)\)/g)) {
    let target = match[1].trim();
    if (target.startsWith('<')) {
      const end = target.indexOf('>');
      if (end > 0) target = target.slice(1, end);
    } else {
      target = target.split(/\s+/)[0];
    }
    push(target);
  }
  for (const match of text.matchAll(/^ {0,3}\[[^\]]+\]:\s*(\S+)/gm)) push(match[1]);
  for (const match of text.matchAll(/(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    push(match[1] ?? match[2]);
  }
  return targets;
}

function isIgnoredTarget(target) {
  if (!target) return true;
  if (target.startsWith('#')) return true;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)) return true; // http:, https:, mailto:, dsh-session: …
  if (/[<>{}|$]/.test(target)) return true; // 模板占位符
  return false;
}

function checkFileLinks(file, markdown, baseRoot = rootForFile(file)) {
  const baseDir = path.dirname(path.join(baseRoot, file));
  for (const raw of extractTargets(markdown)) {
    if (isIgnoredTarget(raw)) {
      stats.ignored += 1;
      continue;
    }
    let target = raw;
    const hash = target.indexOf('#');
    if (hash >= 0) target = target.slice(0, hash);
    const query = target.indexOf('?');
    if (query >= 0) target = target.slice(0, query);
    if (!target) {
      stats.ignored += 1;
      continue;
    }
    try {
      target = decodeURIComponent(target);
    } catch {
      // 保留原样，下面按路径判定
    }
    const abs = target.startsWith('/')
      ? path.resolve(baseRoot, `.${target}`)
      : path.resolve(baseDir, target);
    const relative = path.relative(baseRoot, abs).split(path.sep).join('/');
    if (GENERATED_TARGETS.some((prefix) => relative === prefix || relative.startsWith(prefix))) {
      stats.ignored += 1;
      continue;
    }
    stats.links += 1;
    if (!fs.existsSync(abs)) {
      errors.push(`${file}: 相对链接目标不存在 → ${raw}`);
    }
  }
}

function headingLevels(markdown) {
  const text = stripCode(markdown);
  return [...text.matchAll(/^(#{1,6})\s+(.+?)\s*#*\s*$/gm)].map((m) => m[1].length);
}

function checkHeadingParity() {
  const zhPath = path.join(PLUGIN, 'README.md');
  const enPath = path.join(PLUGIN, 'EN-README.md');
  if (!fs.existsSync(zhPath) || !fs.existsSync(enPath)) {
    errors.push('README.md 或 EN-README.md 不存在，无法比对标题结构');
    return;
  }
  const zh = headingLevels(fs.readFileSync(zhPath, 'utf8'));
  const en = headingLevels(fs.readFileSync(enPath, 'utf8'));
  if (zh.length < 3 || en.length < 3) {
    errors.push(`README 标题过少（中文 ${zh.length} / 英文 ${en.length}），解析可能失效`);
    return;
  }
  if (zh.length !== en.length) {
    errors.push(`README.md 与 EN-README.md 标题数量不一致：${zh.length} vs ${en.length}`);
    return;
  }
  for (let i = 0; i < zh.length; i += 1) {
    if (zh[i] !== en[i]) {
      errors.push(`README.md 与 EN-README.md 第 ${i + 1} 个标题层级不一致：H${zh[i]} vs H${en[i]}`);
      return;
    }
  }
  stats.headings = zh.length;
}

function checkParity() {
  const appDir = path.join(ROOT, 'apps', 'mobile');  // 跨包：仓库根
  const script = path.join(appDir, 'scripts', 'check-parity.cjs');
  const manifest = path.join(appDir, 'docs', 'feature-parity', 'parity.json');
  if (!fs.existsSync(script) || !fs.existsSync(manifest)) {
    const message = 'apps/mobile/scripts/check-parity.cjs 或 parity.json 不存在（app 尚未入库/独立检出），跳过 parity 证据校验';
    if (REQUIRE_APP) errors.push(message);
    else warning(message);
    return;
  }
  const result = spawnSync(process.execPath, [script], { cwd: appDir, encoding: 'utf8' });
  if (result.status !== 0) {
    const detail = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split('\n').slice(-12).join('\n');
    errors.push(`parity 证据校验失败（退出码 ${result.status}）：\n${detail}`);
    return;
  }
  const summary = (result.stdout ?? '').trim().split('\n')[0] || 'ok';
  stats.parity = summary;
}

const coreFiles = ['README.md', 'EN-README.md'];
for (const required of coreFiles) {
  if (!fs.existsSync(path.join(rootForFile(required), required))) errors.push(`核心文档不存在：${required}`);
}

const docsDir = path.join(PLUGIN, 'docs');
if (fs.existsSync(docsDir)) {
  for (const name of fs.readdirSync(docsDir).filter((n) => n.endsWith('.md')).sort()) {
    coreFiles.push(`docs/${name}`);
  }
}

const appReadme = path.join(ROOT, 'apps', 'mobile', 'README.md');  // 跨包：仓库根
if (fs.existsSync(appReadme)) {
  coreFiles.push('apps/mobile/README.md');
} else {
  const message = 'apps/mobile/README.md 不存在（app 尚未入库/独立检出），跳过 app README 链接校验';
  if (REQUIRE_APP) errors.push(message);
  else warning(message);
}

for (const file of coreFiles) {
  const baseRoot = rootForFile(file);
  const abs = path.join(baseRoot, file);
  if (!fs.existsSync(abs)) continue;
  stats.files += 1;
  checkFileLinks(file, fs.readFileSync(abs, 'utf8'), baseRoot);
}

checkHeadingParity();
checkParity();

process.stdout.write('文档校验：\n');
process.stdout.write(`  核心 Markdown：${stats.files} 个\n`);
process.stdout.write(`  相对链接：检查 ${stats.links} 条（忽略外链/锚点/代码/生成目录 ${stats.ignored} 条）\n`);
process.stdout.write(`  parity 证据：${stats.parity}\n`);
process.stdout.write(
  `  README/EN-README 标题结构：${stats.headings ? `一致（${stats.headings} 个标题）` : '未比对（源码缺失）'}\n`,
);
for (const message of warnings) process.stdout.write(`  ! ${message}\n`);
if (errors.length) {
  process.stderr.write(`文档校验失败（${errors.length} 项）：\n`);
  for (const message of errors) process.stderr.write(`  - ${message}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write('✔ 文档校验通过\n');
}
