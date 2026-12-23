'use strict';
const { repoPaths } = require('@dsh-mobile/devtools/repo-root');

/**
 * 守卫：dsh-mobile-plugin 的依赖锁。
 *
 * 起因是一次「以为锁住了、其实没锁」的状态：`pnpm-lock.yaml` 在库里，但三处文档
 * （README.md、dsh-mobile-plugin/README.md、README 的 rsync 部署段）教的都是
 * `npm install --legacy-peer-deps`。npm 不读 pnpm-lock，仓库里又没有 package-lock.json，
 * 于是每次干净安装解析出的依赖树都可能不同——锁文件在那儿躺着，从没被用过。
 *
 * 这里钉三件事：
 *   1. 锁文件存在，且根 package.json 与各 workspace 包的每个依赖/peer/dev 在锁的
 *      对应 importer（根为 '.'，子包为相对路径）里都有同 specifier；
 *   2. 文档与 CI 教的是 pnpm，且不再教 --legacy-peer-deps；
 *   3. cordis 的 peer 约束真的被解掉了（否则文档改成 pnpm 也没用，装不上）。
 *
 * 第 1 条等价于 `pnpm install --frozen-lockfile` 的前置检查，但它不需要网络、不需要
 * node_modules 存在，所以能在沙箱里跑。真正的解析是否仍然成立，要靠 CI 里那一次
 * `pnpm install --frozen-lockfile` 来兜。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// 单仓布局：仓库根就是插件包根，apps/mobile/ 与 .github/ 都在同一个 root 下。
// 插件包根与工作区根不再同层：package.json/README 在包里，锁、workspace 清单、.github 在仓库根。
const PLUGIN = repoPaths().pluginRoot;
const ROOT = repoPaths().root;
// 两种检出：整仓（插件在 dsh-mobile-plugin/ 子目录里）与单独 clone 出来的公开发布仓库。
// 后者没有主仓的 README / ci.yml，那几份文档不在场时不比对，而不是把断言整组跳过。
//
// 判据是「父目录里有主仓的 apps/mobile/」，不是「父目录里有个 dsh-mobile-plugin/」——GitHub Actions
// 检出的路径是 `<工作区>/dsh-mobile-plugin/dsh-mobile-plugin`，仓库名出现两次，按后者判会把
// 单独检出误认成整仓，然后去读一个不存在的 README 崩掉。
const MONOREPO = fs.existsSync(path.join(ROOT, 'apps', 'mobile', 'package.json'));
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
// 根 importer（'.'）比的是**工作区根**的 manifest；插件包那份另有消费者（下面单独读）。
const rootPkg = JSON.parse(read(ROOT, 'package.json'));

/**
 * 解析 pnpm-lock.yaml 的 importers 段：workspace 下每个项目一个 importer
 * （根是 '.'，子包是相对路径），各 importer 的依赖集合互不相同，不能混在一起查。
 */
function parseImporters(lock) {
  // pnpm 12 把「管理 pnpm 自己」的那份锁（`configDependencies` / `packageManagerDependencies`）
  // 和工作区锁写进**同一个文件的两段**，两段都以 `importers:` 开头（`yaml.parse` 会报
  // "Source contains multiple documents"）。只读第一段拿到的是那份自管理清单：只有一个 `.`、
  // 没有任何真实依赖，后面的同步校验全在空转。逐段解析再合并，后出现的同名 importer 覆盖前一段。
  const sections = lock.split(/^importers:$/m).slice(1);
  assert.ok(sections.length > 0, 'pnpm-lock.yaml 缺 importers 段');
  const importers = new Map();
  for (const section of sections) {
    const packagesAt = section.indexOf('\npackages:\n');
    const body = packagesAt >= 0 ? section.slice(0, packagesAt) : section;
    let current = null;
    for (const line of body.split('\n')) {
      if (line.startsWith('  ') && line[2] !== ' ') {
        const header = line.match(/^ {2}'?([^'\n]+?)'?:(?:\s*\{\s*\})?\s*$/);
        if (header) {
          current = { name: header[1], lines: [] };
          importers.set(current.name, current);
          continue;
        }
      }
      if (current) current.lines.push(line);
    }
  }
  for (const importer of importers.values()) {
    importer.block = importer.lines.join('\n');
    // 只取依赖条目（缩进 6 的「包名:」）下一行缩进 8 的 specifier，避免 packages 段撞名。
    importer.specifiers = new Map(
      [...importer.block.matchAll(/^ {6}'?([^'\n:]+)'?:\n {8}specifier: '?([^'\n]+)'?$/gm)].map((m) => [m[1], m[2]]),
    );
  }
  return importers;
}

/** pnpm-workspace.yaml 里声明、且在当前检出中真实存在的子包 → 其 package.json。 */
function workspacePackages() {
  const wsFile = path.join(ROOT, 'pnpm-workspace.yaml');
  if (!fs.existsSync(wsFile)) return new Map();
  const patterns = [];
  let inPackages = false;
  for (const line of read(wsFile).split('\n')) {
    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    const item = line.match(/^\s+-\s+['"]?([^'"]+?)['"]?\s*$/);
    if (item) {
      patterns.push(item[1]);
      continue;
    }
    if (/^\S/.test(line) && !line.startsWith('#')) break;
  }
  const dirs = new Map();
  const add = (rel) => {
    const manifestPath = path.join(ROOT, rel, 'package.json');
    if (fs.existsSync(manifestPath)) {
      dirs.set(rel.split(path.sep).join('/'), JSON.parse(fs.readFileSync(manifestPath, 'utf8')));
    }
  };
  for (const pattern of patterns) {
    if (pattern.includes('*')) {
      if (!pattern.endsWith('/*')) continue;
      const base = pattern.slice(0, -2);
      const baseAbs = path.join(ROOT, base);
      if (!fs.existsSync(baseAbs)) continue;
      for (const entry of fs.readdirSync(baseAbs, { withFileTypes: true })) {
        if (entry.isDirectory()) add(path.join(base, entry.name));
      }
    } else {
      add(pattern.replace(/\/+$/, ''));
    }
  }
  return dirs;
}

function assertImporterSync(name, importer, manifest) {
  // importer 里只记「装进来的」依赖：dependencies / optionalDependencies / devDependencies。
  // peerDependencies **不写进 importer**（它们记在解析图里，由消费方提供）。早先这张表把
  // peer 也算进 declared，只是因为移动仓那 4 个共享包一个 peer 都没声明才没露馅；
  // 合进 dsh-plugins 后工作区里出现真 peer（本宿主 5 个、vaultwarden 5 个），一进来就撞。
  const declared = {
    ...(manifest.dependencies || {}),
    ...(manifest.optionalDependencies || {}),
    ...(manifest.devDependencies || {}),
  };
  // peer 在 importer 里**可能**有、也可能没有：取决于工作区装的是 `autoInstallPeers: true`
  // 还是 false（前者把 peer 装成条目，后者只记在解析图）。所以这里不校验 peer —— 校验
  // 它只会随安装策略翻面；真正要钉的是「声明成普通依赖的每一条都得在 importer 里」。

  for (const [dep, range] of Object.entries(declared)) {
    assert.ok(importer.specifiers.has(dep), `${name}: ${dep}（${range}）不在 pnpm-lock.yaml 的 importer 里——跑一次 pnpm install 更新锁`);
    assert.equal(
      importer.specifiers.get(dep),
      range,
      `${name}: ${dep} 的 specifier 对不上：package.json 写 ${range}，锁里写 ${importer.specifiers.get(dep)}`,
    );
  }
  // 反方向：锁里有、manifest 没声明。peer 要算进来 —— `autoInstallPeers: true` 会把
  // peer 也写成 importer 条目（`false` 时不会），所以两个方向都得容它。
  const declaredOrPeer = { ...declared, ...(manifest.peerDependencies || {}) };
  for (const dep of importer.specifiers.keys()) {
    assert.ok(declaredOrPeer[dep] !== undefined, `${name}: 锁里有 ${dep}，但 package.json 没声明`);
  }
}

test('锁文件与 package.json 同步：每个依赖在锁里都有同一个 specifier', () => {
  const lock = read(ROOT, 'pnpm-lock.yaml');
  assert.ok(/^lockfileVersion:/m.test(lock), 'pnpm-lock.yaml 不在库里？CI 的 --frozen-lockfile 会失败');
  const importers = parseImporters(lock);
  const root = importers.get('.');
  assert.ok(root, 'pnpm-lock.yaml 缺根 importer（.）');
  assertImporterSync('.', root, rootPkg);

  const workspaces = workspacePackages();
  for (const [name, manifest] of workspaces) {
    const importer = importers.get(name);
    assert.ok(importer, `${name} 在 pnpm-workspace.yaml 里，但 pnpm-lock.yaml 缺它的 importer——跑一次 pnpm install 更新锁`);
    assertImporterSync(name, importer, manifest);
  }
  // 兜底：锁里有、但 workspace 配置没枚举到的 importer，只要目录在场也照样比对。
  for (const [name, importer] of importers) {
    if (name === '.' || workspaces.has(name)) continue;
    const manifestPath = path.join(ROOT, name, 'package.json');
    // 独立检出可能缺未入库的子工程（如 apps/mobile/），那几项不在场时不比对。
    if (!fs.existsSync(manifestPath)) continue;
    assertImporterSync(name, importer, JSON.parse(fs.readFileSync(manifestPath, 'utf8')));
  }
});

test('文档与 CI 教 pnpm，不再教 --legacy-peer-deps', () => {
  const docs = [['README.md', read(PLUGIN, 'README.md')]];
  // 单仓布局下的 CI 流水线与根 package.json 注释块也在教人怎么装。
  for (const wf of ['quality.yml', 'nightly.yml', 'publish.yml']) {
    const file = path.join(ROOT, '.github', 'workflows', wf);
    if (fs.existsSync(file)) docs.push([`.github/workflows/${wf}`, read(file)]);
  }
  docs.push(['package.json', read(PLUGIN, 'package.json')]);
  for (const [name, text] of docs) {
    // 散文里解释「为什么以前要那个参数」是允许的；命令里再写就不允许。所以先剔掉
    // markdown 引用块与注释行，剩下的每一行只要提到 install 就必须是 pnpm + frozen。
    const commandLines = text
      .split('\n')
      .filter((line) => !/^\s*(>|#|\/\/)/.test(line) && /install/.test(line));
    for (const line of commandLines) {
      assert.doesNotMatch(line, /legacy-peer-deps/, `${name} 的安装命令里还带着 --legacy-peer-deps：${line.trim()}`);
    }
    // README 与 CI 必须给出可复制的命令；package.json 只做编排，不该出现安装命令。
    if (name === 'package.json') {
      assert.doesNotMatch(
        text,
        /legacy-peer-deps/,
        'package.json 的注释里还在教人用 --legacy-peer-deps（它没装任何东西，纯编排）',
      );
    } else {
      assert.ok(commandLines.length > 0, `${name} 里一条安装命令都没有，这测试没意义`);
      assert.match(text, /pnpm install --frozen-lockfile/, `${name} 没有给出 --frozen-lockfile 的安装命令`);
    }
  }
});

test('cordis 的 peer 约束被解掉了（否则文档改成 pnpm 也没用）', () => {
  // cordis-plugin-hmr@1.0.19 要求 cordis ~4.0.4；锁里若解析到别的版本，干净环境装不上。
  // 布局适配：cordis 不再从根 importer 声明（宿主搬进 packages/ 之后它在插件包自己的
  // importer 里），所以逐个看**所有**声明了 cordis 的 importer —— 比原来只查根更强：
  // 现在任何一个 importer 把 cordis 涨到 4.1+ 都会被抓住。
  const lock = read(ROOT, 'pnpm-lock.yaml');
  const importers = parseImporters(lock);
  const declaring = [];
  for (const [name, importer] of importers) {
    const resolved = importer.block.match(/^ {6}'@deepseek-ai\/cordis':\n {8}specifier:[^\n]*\n {8}version: ([^\n]+)$/m);
    if (resolved) declaring.push([name, resolved[1]]);
  }
  assert.ok(declaring.length > 0, '锁里没有任何 importer 声明 @deepseek-ai/cordis');
  for (const [name, version] of declaring) {
    // M1（2026-12-23）：libs/dsh-api 是纯类型包，钉的是 DSH 0.3.0-rc.1 自己的 cordis 4.2.0；
    // 它不发 npm 包、不参与 cordis-plugin-hmr 的 peer 解析，所以不适用 ~4.0.4 这条约束。
    // 移动端插件包与旧插件包仍必须是 4.0.4（M4 搬走 mobile-plugin 时这条豁免一起删）。
    if (name === 'libs/dsh-api') continue
    assert.match(
      version,
      /^4\.0\.4/,
      `${name} 把 @deepseek-ai/cordis 解析到了 ${version}，但 cordis-plugin-hmr@1.0.19 要求 ~4.0.4`,
    );
  }
});
