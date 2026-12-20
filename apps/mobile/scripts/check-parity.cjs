#!/usr/bin/env node
'use strict';

/**
 * 功能对比（feature parity）校验器。
 *
 * 以 docs/feature-parity/original-feature-inventory.md（APK v0.5.178 的 clean-room
 * 功能清单基线）对照 docs/feature-parity/parity.json 的逐项声明，并核验每个已实现/
 * 部分实现条目引用的源码、页面、API 方法、测试与截图真实存在。
 *
 * 用法：
 *   node scripts/check-parity.cjs               # 校验并打印摘要
 *   node scripts/check-parity.cjs --write-doc   # 校验并重写 parity.md 摘要
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PARITY_DIR = path.join(ROOT, 'docs', 'feature-parity');
const MANIFEST_PATH = path.join(PARITY_DIR, 'parity.json');
const SUMMARY_PATH = path.join(PARITY_DIR, 'parity.md');
const STATUSES = ['implemented', 'partial', 'not-implemented'];
const STATUS_LABELS = {
  implemented: '已实现',
  partial: '部分实现',
  'not-implemented': '未实现',
};

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fail(errors, message) {
  errors.push(message);
}

function readManifest(errors) {
  let text;
  try {
    text = fs.readFileSync(MANIFEST_PATH, 'utf8');
  } catch (error) {
    fail(errors, `无法读取 ${path.relative(ROOT, MANIFEST_PATH)}: ${error.message}`);
    return null;
  }
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) {
      fail(errors, 'parity.json 顶层必须是包含 items 数组的对象');
      return null;
    }
    return parsed;
  } catch (error) {
    fail(errors, `parity.json 不是合法 JSON: ${error.message}`);
    return null;
  }
}

function baselineSections(baselinePath, errors) {
  let text;
  try {
    text = fs.readFileSync(baselinePath, 'utf8');
  } catch (error) {
    fail(errors, `无法读取功能基线 ${path.relative(ROOT, baselinePath)}: ${error.message}`);
    return new Map();
  }
  const sections = new Map();
  const re = /^###\s+(2\.\d+)\s+(.+)$/gm;
  let match;
  while ((match = re.exec(text)) !== null) {
    sections.set(match[1], match[2].trim());
  }
  if (sections.size === 0) {
    fail(errors, '功能基线中没有解析到 2.x 章节');
  }
  return sections;
}

function fileExists(relativePath) {
  return fs.existsSync(path.join(ROOT, relativePath));
}

function verifyEvidence(item, errors) {
  const where = `[${item.id}]`;
  const screens = Array.isArray(item.screens) ? item.screens : [];
  for (const screen of screens) {
    const relative = path.join('src', 'screens', screen);
    if (!fileExists(relative)) {
      fail(errors, `${where} 页面不存在: ${relative}`);
      continue;
    }
    const content = fs.readFileSync(path.join(ROOT, relative), 'utf8');
    if (!/export\s+(function|default)/.test(content)) {
      fail(errors, `${where} 页面没有导出组件: ${relative}`);
    }
  }

  const components = Array.isArray(item.components) ? item.components : [];
  for (const component of components) {
    const relative = path.join('src', 'components', component);
    if (!fileExists(relative)) {
      fail(errors, `${where} 组件不存在: ${relative}`);
    }
  }

  const core = Array.isArray(item.core) ? item.core : [];
  for (const entry of core) {
    if (!fileExists(entry)) {
      fail(errors, `${where} 核心文件不存在: ${entry}`);
    }
  }

  const clientMethods = Array.isArray(item.clientMethods) ? item.clientMethods : [];
  if (clientMethods.length > 0) {
    const clientPath = path.join(ROOT, 'src', 'api', 'client.ts');
    const clientText = fs.existsSync(clientPath)
      ? fs.readFileSync(clientPath, 'utf8')
      : '';
    for (const method of clientMethods) {
      const re = new RegExp(`\\b${escapeRegExp(method)}\\s*\\(`);
      if (!re.test(clientText)) {
        fail(errors, `${where} 在 src/api/client.ts 中找不到方法 ${method}`);
      }
    }
  }

  const tests = Array.isArray(item.tests) ? item.tests : [];
  for (const test of tests) {
    const relative = path.join('__tests__', test);
    if (!fileExists(relative)) {
      fail(errors, `${where} 测试不存在: ${relative}`);
    }
  }

  const screenshots = Array.isArray(item.screenshots) ? item.screenshots : [];
  for (const shot of screenshots) {
    const relative = path.join('docs', 'screenshots', shot);
    if (!fileExists(relative)) {
      fail(errors, `${where} 截图不存在: ${relative}`);
    }
  }

  return (
    screens.length +
    components.length +
    core.length +
    clientMethods.length +
    tests.length +
    screenshots.length
  );
}

function readTextFile(relativePath, label, errors) {
  try {
    return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
  } catch (error) {
    fail(errors, `无法读取${label} ${relativePath}: ${error.message}`);
    return null;
  }
}

function collectMatches(text, regex) {
  const out = [];
  let match;
  while ((match = regex.exec(text)) !== null) {
    out.push(match[1].trim().replace(/^["']|["']$/g, ''));
  }
  return out;
}

/**
 * 校验 App 当前版本的四处坐标互相一致（版本名 + buildNumber）：
 * apps/mobile/package.json、src/version.ts、android/app/build.gradle、
 * ios/DshApp.xcodeproj/project.pbxproj。
 *
 * parity.json 的 `apk` 字段是历史基线（v0.5.178 / 597），只保留给功能清单做来源说明，
 * 不参与和“当前 App 版本”的相等校验，避免每次 bump App 版本都让功能对比门禁变红。
 */
function checkVersionAlignment(_manifest, errors) {
  const versions = [];
  const buildNumbers = [];
  const addCoordinate = (source, versionName, buildNumber) => {
    if (typeof versionName === 'string' && versionName.trim()) {
      versions.push({ source, value: versionName.trim() });
    } else {
      fail(errors, `版本坐标缺失: ${source} 缺少版本名`);
    }
    if (buildNumber === undefined || buildNumber === null || String(buildNumber).trim() === '') {
      fail(errors, `版本坐标缺失: ${source} 缺少 buildNumber`);
    } else {
      buildNumbers.push({ source, value: String(buildNumber).trim() });
    }
  };

  const pkgText = readTextFile('package.json', 'package.json', errors);
  if (pkgText !== null) {
    try {
      const pkg = JSON.parse(pkgText);
      addCoordinate('package.json', pkg.version, pkg.buildNumber);
    } catch (error) {
      fail(errors, `无法解析 package.json: ${error.message}`);
    }
  }

  const versionText = readTextFile('src/version.ts', 'version.ts', errors);
  if (versionText !== null) {
    const appVersion = /export\s+const\s+APP_VERSION\s*=\s*['"]([^'"]+)['"]/.exec(versionText);
    const appBuildNumber = /export\s+const\s+APP_BUILD_NUMBER\s*=\s*['"]([^'"]+)['"]/.exec(versionText);
    addCoordinate(
      'src/version.ts',
      appVersion ? appVersion[1] : '',
      appBuildNumber ? appBuildNumber[1] : ''
    );
  }

  const gradleText = readTextFile('android/app/build.gradle', 'build.gradle', errors);
  if (gradleText !== null) {
    const versionCode = /versionCode\s+(\d+)\b/.exec(gradleText);
    const versionName = /versionName\s+["']([^"']+)["']/.exec(gradleText);
    addCoordinate(
      'android/app/build.gradle',
      versionName ? versionName[1] : '',
      versionCode ? versionCode[1] : ''
    );
  }

  const pbxText = readTextFile(
    'ios/DshApp.xcodeproj/project.pbxproj',
    'project.pbxproj',
    errors
  );
  if (pbxText !== null) {
    const marketingMatches = collectMatches(
      pbxText,
      /MARKETING_VERSION\s*=\s*([^;]+);/g
    );
    const buildMatches = collectMatches(
      pbxText,
      /CURRENT_PROJECT_VERSION\s*=\s*([^;]+);/g
    );
    if (marketingMatches.length === 0) {
      fail(errors, '版本坐标缺失: ios/DshApp.xcodeproj/project.pbxproj 缺少 MARKETING_VERSION');
    } else if (new Set(marketingMatches).size > 1) {
      const unique = Array.from(new Set(marketingMatches));
      fail(
        errors,
        `版本不一致: project.pbxproj 内 MARKETING_VERSION 不唯一（${unique.join(' / ')}）`
      );
    }
    if (buildMatches.length === 0) {
      fail(
        errors,
        '版本坐标缺失: ios/DshApp.xcodeproj/project.pbxproj 缺少 CURRENT_PROJECT_VERSION'
      );
    } else if (new Set(buildMatches).size > 1) {
      const unique = Array.from(new Set(buildMatches));
      fail(
        errors,
        `版本不一致: project.pbxproj 内 CURRENT_PROJECT_VERSION 不唯一（${unique.join(' / ')}）`
      );
    }
    addCoordinate(
      'ios/DshApp.xcodeproj/project.pbxproj',
      marketingMatches[0] || '',
      buildMatches[0] || ''
    );
  }

  const uniqueVersions = Array.from(new Set(versions.map(item => item.value)));
  if (uniqueVersions.length > 1) {
    const detail = versions
      .map(item => `${item.source}=${item.value}`)
      .join('，');
    fail(
      errors,
      `版本不一致: App 版本名坐标不一致（${detail}）`
    );
  }
  const uniqueBuilds = Array.from(new Set(buildNumbers.map(item => item.value)));
  if (uniqueBuilds.length > 1) {
    const detail = buildNumbers
      .map(item => `${item.source}=${item.value}`)
      .join('，');
    fail(
      errors,
      `版本不一致: App buildNumber 坐标不一致（${detail}）`
    );
  }
}

function check(root = ROOT) {
  const errors = [];
  const manifest = readManifest(errors);
  if (!manifest) {
    return { ok: false, errors, summary: null, manifest: null };
  }
  const baselineName = typeof manifest.baseline === 'string'
    ? manifest.baseline
    : 'original-feature-inventory.md';
  const sections = baselineSections(path.join(PARITY_DIR, baselineName), errors);
  checkVersionAlignment(manifest, errors);

  const seenIds = new Set();
  const coveredSections = new Set();
  const counts = { implemented: 0, partial: 0, 'not-implemented': 0 };

  for (const item of manifest.items) {
    if (!item || typeof item !== 'object') {
      fail(errors, 'items 中存在非对象条目');
      continue;
    }
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const where = `[${id || '?'}]`;
    if (!id) {
      fail(errors, '条目缺少 id');
      continue;
    }
    if (seenIds.has(id)) {
      fail(errors, `${where} 条目 id 重复`);
    }
    seenIds.add(id);
    if (typeof item.title !== 'string' || !item.title.trim()) {
      fail(errors, `${where} 缺少 title`);
    }
    if (typeof item.section !== 'string' || !sections.has(item.section)) {
      fail(errors, `${where} 引用的章节 ${item.section} 不在功能基线中`);
    } else {
      coveredSections.add(item.section);
    }
    if (!STATUSES.includes(item.status)) {
      fail(errors, `${where} 状态非法: ${item.status}`);
    } else {
      counts[item.status] += 1;
    }
    const gap = typeof item.gap === 'string' ? item.gap.trim() : '';
    const evidenceCount = verifyEvidence(item, errors);
    if (item.status === 'implemented') {
      if (evidenceCount === 0) {
        fail(errors, `${where} 标为已实现但没有源码/测试/截图证据`);
      }
    } else if (item.status === 'partial') {
      if (!gap) {
        fail(errors, `${where} 标为部分实现但缺少 gap 说明`);
      }
      if (evidenceCount === 0) {
        fail(errors, `${where} 标为部分实现但没有已完成部分的证据`);
      }
    } else if (item.status === 'not-implemented') {
      if (!gap) {
        fail(errors, `${where} 标为未实现但缺少 gap 说明`);
      }
    }
  }

  for (const section of sections.keys()) {
    if (!coveredSections.has(section)) {
      fail(errors, `功能基线章节 ${section} 没有任何对比条目`);
    }
  }

  const summary = {
    items: manifest.items.length,
    implemented: counts.implemented,
    partial: counts.partial,
    notImplemented: counts['not-implemented'],
    sections: [...sections.keys()].sort((a, b) => Number(a.slice(2)) - Number(b.slice(2))),
  };
  return { ok: errors.length === 0, errors, summary, manifest, sections };
}

function evidenceLabels(item) {
  const parts = [];
  if (Array.isArray(item.screens) && item.screens.length > 0) {
    parts.push(`页面 ${item.screens.join('、')}`);
  }
  if (Array.isArray(item.components) && item.components.length > 0) {
    parts.push(`组件 ${item.components.join('、')}`);
  }
  if (Array.isArray(item.clientMethods) && item.clientMethods.length > 0) {
    parts.push(`API ${item.clientMethods.join('、')}`);
  }
  if (Array.isArray(item.tests) && item.tests.length > 0) {
    parts.push(`测试 ${item.tests.join('、')}`);
  }
  if (Array.isArray(item.screenshots) && item.screenshots.length > 0) {
    parts.push(`截图 ${item.screenshots.length} 张`);
  }
  return parts.length > 0 ? parts.join('；') : '—';
}

function renderSummary(result) {
  const { manifest, summary } = result;
  const lines = [];
  lines.push('# AI-HUB v0.5.178 功能对比摘要');
  lines.push('');
  lines.push('> 本文件由 `node scripts/check-parity.cjs --write-doc` 生成，请勿手工编辑。');
  lines.push('> 基线：`original-feature-inventory.md`（APK v0.5.178 clean-room 功能清单）；');
  lines.push('> 声明：`parity.json`；校验：`__tests__/feature-parity.test.js`。');
  lines.push('');
  lines.push(`- APK 基线：\`${manifest.apk.package}\` versionName \`${manifest.apk.versionName}\` / versionCode \`${manifest.apk.versionCode}\``);
  lines.push(`- 条目总数：${summary.items}`);
  lines.push(`- 已实现：${summary.implemented}`);
  lines.push(`- 部分实现：${summary.partial}`);
  lines.push(`- 未实现：${summary.notImplemented}`);
  lines.push('');
  lines.push('| 章节 | 条目 | 状态 | 证据 | 缺口 / 说明 |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const item of manifest.items) {
    const note = [item.gap, item.note].filter(Boolean).join(' ');
    lines.push(
      `| ${item.section} | ${item.title} | ${STATUS_LABELS[item.status] || item.status} | ${evidenceLabels(item)} | ${note || '—'} |`
    );
  }
  lines.push('');
  return lines.join('\n');
}

function printSummary(result) {
  if (!result.summary) {
    console.error('功能对比校验失败：');
    for (const error of result.errors) {
      console.error(`  - ${error}`);
    }
    return;
  }
  const { summary } = result;
  console.log(
    `功能对比条目 ${summary.items}：已实现 ${summary.implemented} / 部分 ${summary.partial} / 未实现 ${summary.notImplemented}`
  );
  console.log(`覆盖基线章节 ${summary.sections.length} 个: ${summary.sections.join(', ')}`);
  if (!result.ok) {
    console.error(`校验失败（${result.errors.length} 项）：`);
    for (const error of result.errors) {
      console.error(`  - ${error}`);
    }
  }
}

if (require.main === module) {
  const result = check();
  if (process.argv.includes('--write-doc') && result.manifest && result.summary) {
    fs.writeFileSync(SUMMARY_PATH, renderSummary(result));
    console.log(`已写入 ${path.relative(ROOT, SUMMARY_PATH)}`);
  }
  printSummary(result);
  process.exit(result.ok ? 0 : 1);
}

module.exports = { check, renderSummary, ROOT, MANIFEST_PATH, SUMMARY_PATH };
