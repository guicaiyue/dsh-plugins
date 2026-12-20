const path = require('node:path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

// pnpm workspace：apps/mobile 需要能看到仓库根与 packages/*。
const workspaceRoot = path.resolve(__dirname, '..', '..');
const packagesRoot = path.join(workspaceRoot, 'packages');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const config = {
  watchFolders: [workspaceRoot, packagesRoot],
  resolver: {
    nodeModulesPaths: [path.join(__dirname, 'node_modules'), path.join(workspaceRoot, 'node_modules')],
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
