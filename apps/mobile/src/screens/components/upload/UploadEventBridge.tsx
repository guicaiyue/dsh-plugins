/**
 * App 分享/通知点击事件接线（T5）：只渲染 null，把原生事件接到导航与分享队列。
 */

import type { NavigationContainerRef } from '@react-navigation/native';
import { CommonActions } from '@react-navigation/native';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import type { RootStackParamList } from '../../../navigation/types';
import { systemNative } from '../../../native/system';
import {
  createUploadEventController,
  type UploadEventController,
  type UploadNavigationTarget,
} from './uploadEvents';

export function UploadEventBridge({
  navigationRef,
  navReady,
}: {
  navigationRef: NavigationContainerRef<RootStackParamList>;
  navReady?: boolean;
}) {
  const controllerRef = useRef<UploadEventController | null>(null);

  useEffect(() => {
    const target: UploadNavigationTarget = {
      isReady: () => navigationRef.isReady(),
      currentRouteName: () => navigationRef.getCurrentRoute()?.name,
      hasRoute: route =>
        (navigationRef.getRootState()?.routeNames ?? []).includes(route),
      navigate: route => {
        navigationRef.dispatch(CommonActions.navigate(route));
      },
    };
    const controller = createUploadEventController({
      navigation: target,
      native: systemNative,
      appState: AppState,
    });
    controllerRef.current = controller;
    controller.start();

    let unsubscribeState: (() => void) | undefined;
    try {
      unsubscribeState = navigationRef.addListener('state', () => {
        controller.retryPending();
      });
    } catch {
      unsubscribeState = undefined;
    }

    return () => {
      controllerRef.current = null;
      if (unsubscribeState) {
        unsubscribeState();
      }
      controller.stop();
    };
  }, [navigationRef]);

  useEffect(() => {
    if (navReady) {
      controllerRef.current?.retryPending();
    }
  }, [navReady]);

  return null;
}
