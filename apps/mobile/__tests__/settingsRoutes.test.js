const fs = require('node:fs');
const path = require('node:path');

const { RESERVED_ROUTE_NAMES } = require('../src/navigation/types');
const APP_ROOT = path.resolve(__dirname, '..');

describe('Wave 2 reserved routes wiring', () => {
  test('every reserved route is registered in RootNavigator', () => {
    const navigatorSource = fs.readFileSync(
      path.join(APP_ROOT, 'src', 'navigation', 'RootNavigator.tsx'),
      'utf8',
    );
    for (const route of RESERVED_ROUTE_NAMES) {
      expect(navigatorSource).toContain(`name="${route}"`);
    }
  });

  test('placeholder screen modules exist and export components', () => {
    const files = [
      'src/screens/FileViewerScreen.tsx',
      'src/screens/BrowserScreen.tsx',
      'src/screens/GoalHistoryScreen.tsx',
      'src/screens/FeedbackScreen.tsx',
      'src/screens/AnnouncementsScreen.tsx',
      'src/screens/NotificationSettingsScreen.tsx',
      'src/screens/PrivacyScreen.tsx',
      'src/screens/UpdateScreen.tsx',
      'src/screens/settings/OnboardingReplayScreen.tsx',
    ];
    for (const file of files) {
      const fullPath = path.join(APP_ROOT, file);
      expect(fs.existsSync(fullPath)).toBe(true);
      const content = fs.readFileSync(fullPath, 'utf8');
      expect(content).toMatch(/export\s+function\s+\w+Screen/);
    }
  });
});
