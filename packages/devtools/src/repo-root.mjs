/**
 * 仓库根与关键目录解析（阶段 0 路径统一的唯一入口）。
 *
 * 历史脚本按「插件在 dsh-mobile-plugin/ 子目录、app/ 与 dsh-desktop 在父目录」猜路径
 * （`path.resolve(dirname, '../..')`）。当前仓库已经是单仓布局：仓库根就是插件根，
 * App 在 `apps/mobile/`（兼容旧 `app/`），面板在 `apps/panel/`（兼容旧 `React/`）。
 * 这里统一向上找仓库根，并兼容旧的父仓布局。
 *
 * 判定仓库根的标记（任一）：
 *   - `pnpm-workspace.yaml`
 *   - `docs/monorepo-maintenance-plan.md`
 *   - `package.json` 的 `name` 是本包（`dsh-mobile-plugin` 或改名后的 `@xirizhi/dsh-mobile-plugin`）
 *
 * 旧父仓布局下，插件目录本身带 `package.json(name=dsh-mobile-plugin)`，而它的父目录才是
 * 仓库根（带 workspace 标记或与 `dsh-mobile-plugin/` 平级的 package.json）——此时返回父目录。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));

function isDir(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function readPackage(dir) {
  const file = path.join(dir, 'package.json');
  if (!isFile(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** 同一个包的两种写法：改名前后各一个（改名只发生在 monorepo 里，旧仓不动）。 */
const PLUGIN_PACKAGE_NAMES = new Set(['dsh-mobile-plugin', '@xirizhi/dsh-mobile-plugin']);

function isPluginPackage(dir) {
  const pkg = readPackage(dir);
  return Boolean(pkg && PLUGIN_PACKAGE_NAMES.has(pkg.name));
}

/** 这个目录本身是否像一个仓库根（当前单仓布局）。 */
function isRepoRoot(dir) {
  if (isFile(path.join(dir, 'pnpm-workspace.yaml'))) return true;
  if (isFile(path.join(dir, 'docs', 'monorepo-maintenance-plan.md'))) return true;
  return isPluginPackage(dir);
}

/** 旧父仓布局：当前目录是插件目录，父目录是工作区/主仓根。 */
function looksLikeParentRepoRoot(dir) {
  if (isFile(path.join(dir, 'pnpm-workspace.yaml'))) return true;
  if (isFile(path.join(dir, 'docs', 'monorepo-maintenance-plan.md'))) return true;
  // 旧布局的父仓有 package.json，并且与 dsh-mobile-plugin/ 子目录平级。
  if (isFile(path.join(dir, 'package.json')) && isDir(path.join(dir, 'dsh-mobile-plugin'))) return true;
  return false;
}

function normalizeStart(startDir) {
  const raw = startDir ?? MODULE_DIR;
  let dir = path.resolve(raw);
  if (isFile(dir)) dir = path.dirname(dir);
  return dir;
}

/**
 * 从 `startDir`（默认当前模块所在目录）向上找仓库根。
 *
 * @param {string} [startDir] 文件或目录路径；省略时从本模块位置开始。
 * @returns {string} 仓库根绝对路径
 */
export function findRepoRoot(startDir) {
  let dir = normalizeStart(startDir);
  while (true) {
    if (isPluginPackage(dir)) {
      const parent = path.dirname(dir);
      if (parent !== dir && looksLikeParentRepoRoot(parent)) return parent;
      return dir;
    }
    if (isRepoRoot(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(
        `找不到仓库根：从 ${normalizeStart(startDir)} 向上都没有 pnpm-workspace.yaml、`
        + 'docs/monorepo-maintenance-plan.md 或 package.json(name=dsh-mobile-plugin)',
      );
    }
    dir = parent;
  }
}

function pickDir(candidates, fallback) {
  for (const candidate of candidates) {
    if (isDir(candidate)) return candidate;
  }
  return fallback;
}

/**
 * 仓库的关键目录。
 *
 * - `root` / `workspaceRoot`：工作区仓库根（**拼 `apps/`、`packages/` 这类跨包路径用的就是它**）
 * - `pluginRoot`：可发布插件包根（本仓库自己的那个包；拼 `lib/`、`docs/`、`package.json` 用它）
 * - `appRoot`：移动端 App（存在 `apps/mobile` 时优先，否则 `app`）
 * - `panelRoot`：桌面面板源码（存在 `apps/panel` 时优先，否则 `React`）
 *
 * 这两个根**不一定相同**：当前布局下仓库根就是插件根（两者相等）；一旦宿主被搬进
 * `packages/dsh-mobile-plugin/`（monorepo 里一个包一个目录），仓库根在上、插件根在
 * `packages/` 下一层，此时拼错根就会静默指空。所以调用方必须按「路径属于谁」选根，
 * 不要再用 `path.resolve(dirname,'..')` 自己算一个含糊的 root。
 *
 * @param {string} [startDir]
 * @returns {{ root: string, workspaceRoot: string, pluginRoot: string, appRoot: string, panelRoot: string }}
 */
export function repoPaths(startDir) {
  const root = findRepoRoot(startDir);
  // 插件根的候选：根自己就是插件包（当前布局）> monorepo 里的 packages/<包目录> > 旧父仓布局的 <root>/dsh-mobile-plugin。
  // 少了 packages/dsh-mobile-plugin 这一档时，pluginRoot 会退回 root —— 那样 root===pluginRoot，
  // 所有拼 lib/ 的地方都会指到仓库根上，而且不报错。
  const pluginRoot = isPluginPackage(root)
    ? root
    : (isDir(path.join(root, 'packages', 'dsh-mobile-plugin'))
      ? path.join(root, 'packages', 'dsh-mobile-plugin')
      : (isDir(path.join(root, 'dsh-mobile-plugin')) ? path.join(root, 'dsh-mobile-plugin') : root));

  const appRoot = pickDir(
    [
      path.join(root, 'apps', 'mobile'),
      path.join(root, 'app'),
      path.join(pluginRoot, 'apps', 'mobile'),
      path.join(pluginRoot, 'app'),
    ],
    path.join(root, 'apps', 'mobile'),
  );

  const panelRoot = pickDir(
    [
      path.join(root, 'apps', 'panel'),
      path.join(root, 'React'),
      path.join(pluginRoot, 'apps', 'panel'),
      path.join(pluginRoot, 'React'),
    ],
    path.join(root, 'apps', 'panel'),
  );

  return { root, workspaceRoot: root, pluginRoot, appRoot, panelRoot };
}
