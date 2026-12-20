/**
 * @format
 */

import { AppRegistry, LogBox } from 'react-native';
import App from './App';
import { name as appName } from './app.json';

LogBox.ignoreLogs(['Clipboard has been extracted from react-native core']);

AppRegistry.registerComponent(appName, () => App);
