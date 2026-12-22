import {
  NavigationContainer,
  createNavigationContainerRef,
} from '@react-navigation/native';
import React, { useEffect, useMemo, useState } from 'react';
import { StatusBar, StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SplashOverlay } from './src/components/SplashOverlay';
import { I18nProvider } from './src/i18n';
import type { RootStackParamList } from './src/navigation/types';
import { RootNavigator } from './src/navigation/RootNavigator';
import { UploadEventBridge } from './src/screens/components/upload/UploadEventBridge';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { AppProvider } from './src/state/AppContext';
import { LocalRuntimeProvider } from './src/state/LocalRuntimeContext';
import { isOnboardingDone } from './src/storage/onboardingStore';
import { ThemeProvider, useTheme } from './src/theme';

type AppGateState = 'checking' | 'onboarding' | 'ready';

function AppGate() {
  const { theme } = useTheme();
  const [state, setState] = useState<AppGateState>('checking');
  const [navReady, setNavReady] = useState(false);
  const navigationRef = useMemo(
    () => createNavigationContainerRef<RootStackParamList>(),
    [],
  );

  useEffect(() => {
    let alive = true;
    void isOnboardingDone().then(done => {
      if (alive) {
        setState(done ? 'ready' : 'onboarding');
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  if (state === 'checking') {
    return (
      <View style={[styles.checking, { backgroundColor: theme.colors.bg }]} />
    );
  }
  if (state === 'onboarding') {
    return (
      <OnboardingScreen
        onFinished={() => setState('ready')}
        onSkip={() => setState('ready')}
      />
    );
  }
  return (
    <AppProvider>
      <LocalRuntimeProvider>
        <UploadEventBridge navigationRef={navigationRef} navReady={navReady} />
        <NavigationContainer
          ref={navigationRef}
          theme={theme.navigation}
          onReady={() => setNavReady(true)}
        >
          <StatusBar barStyle={theme.statusBarStyle} />
          <RootNavigator />
        </NavigationContainer>
      </LocalRuntimeProvider>
    </AppProvider>
  );
}

export default function App() {
  const [splashDone, setSplashDone] = useState(false);
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <I18nProvider>
          <AppRoot
            splashDone={splashDone}
            onSplashDone={() => setSplashDone(true)}
          />
        </I18nProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function AppRoot({
  splashDone,
  onSplashDone,
}: {
  splashDone: boolean;
  onSplashDone: () => void;
}) {
  const { theme } = useTheme();
  const rootStyle = useMemo(
    () => [styles.root, { backgroundColor: theme.colors.bg }],
    [theme],
  );
  return (
    <View style={rootStyle}>
      <AppGate />
      {!splashDone ? <SplashOverlay onFinish={onSplashDone} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  checking: {
    flex: 1,
  },
});
