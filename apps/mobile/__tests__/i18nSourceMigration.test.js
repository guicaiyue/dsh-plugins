/* eslint-env node */
const fs = require('fs');
const path = require('path');

function collectFiles(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
}

describe('retained screen/component migration invariants', () => {
  const root = path.join(__dirname, '..', 'src');
  const files = [];
  collectFiles(path.join(root, 'screens'), files);
  collectFiles(path.join(root, 'components'), files);
  const excluded = new Set([
    path.join(root, 'screens', 'SettingsScreen.tsx'),
    path.join(root, 'screens', 'OnboardingScreen.tsx'),
    path.join(root, 'screens', 'FileViewerScreen.tsx'),
    path.join(root, 'screens', 'BrowserScreen.tsx'),
    path.join(root, 'screens', 'GoalHistoryScreen.tsx'),
    path.join(root, 'screens', 'FeedbackScreen.tsx'),
    path.join(root, 'screens', 'AnnouncementsScreen.tsx'),
    path.join(root, 'screens', 'NotificationSettingsScreen.tsx'),
    path.join(root, 'screens', 'PrivacyScreen.tsx'),
    path.join(root, 'screens', 'UpdateScreen.tsx'),
  ]);
  const retained = files.filter(
    file =>
      !excluded.has(file) &&
      !file.includes(`${path.sep}screens${path.sep}settings${path.sep}`),
  );

  test('retained screens/components no longer import static colors', () => {
    expect(retained.length).toBeGreaterThan(30);
    for (const file of retained) {
      const source = fs.readFileSync(file, 'utf8');
      expect(source).not.toMatch(
        /import\s*\{[^}]*\bcolors\b[^}]*\}\s*from\s*['"][^'"]*theme['"]/,
      );
    }
  });

  test('retained screens/components have no hardcoded Chinese copy outside comments', () => {
    for (const file of retained) {
      const source = fs.readFileSync(file, 'utf8');
      const stripped = source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      expect({ file, hasChinese: /[\u4e00-\u9fff]/.test(stripped) }).toEqual({
        file,
        hasChinese: false,
      });
    }
  });
});
