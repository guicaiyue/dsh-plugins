import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React, { useMemo } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { ChatScreen } from '../screens/ChatScreen';
import { ConnectScreen } from '../screens/ConnectScreen';
import { LocalWebScreen } from '../screens/LocalWebScreen';
import { SessionsScreen } from '../screens/SessionsScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { SchedulesScreen } from '../screens/SchedulesScreen';
import { SubagentsScreen } from '../screens/SubagentsScreen';
import { SessionInfoScreen } from '../screens/SessionInfoScreen';
import { StatsScreen } from '../screens/StatsScreen';
import { AgentPresetsScreen } from '../screens/AgentPresetsScreen';
import { InboxScreen } from '../screens/InboxScreen';
import { UploadScreen } from '../screens/UploadScreen';
import { HostSettingsScreen } from '../screens/HostSettingsScreen';
import { DeviceProfileScreen } from '../screens/DeviceProfileScreen';
import { ChannelsScreen } from '../screens/ChannelsScreen';
import { ModelMetaScreen } from '../screens/ModelMetaScreen';
import { DiagnosticsScreen } from '../screens/DiagnosticsScreen';
import { ArtifactsScreen } from '../screens/ArtifactsScreen';
import { JobsScreen } from '../screens/JobsScreen';
import { WorkspacesScreen } from '../screens/WorkspacesScreen';
import { FilesScreen } from '../screens/FilesScreen';
import { TurnOutlineScreen } from '../screens/TurnOutlineScreen';
import { RunTimelineScreen } from '../screens/RunTimelineScreen';
import { FileViewerScreen } from '../screens/FileViewerScreen';
import { BrowserScreen } from '../screens/BrowserScreen';
import { GoalHistoryScreen } from '../screens/GoalHistoryScreen';
import { FeedbackScreen } from '../screens/FeedbackScreen';
import { AnnouncementsScreen } from '../screens/AnnouncementsScreen';
import { NotificationSettingsScreen } from '../screens/NotificationSettingsScreen';
import { PrivacyScreen } from '../screens/PrivacyScreen';
import { UpdateScreen } from '../screens/UpdateScreen';
import { OnboardingReplayScreen } from '../screens/settings/OnboardingReplayScreen';
import { useApp } from '../state/AppContext';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import type { RootStackParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();

function ConnectNavigator() {
  const { theme } = useTheme();
  const screenOptions = useMemo(
    () => ({
      headerShown: false,
      contentStyle: { backgroundColor: theme.colors.bg },
      animation: 'slide_from_right' as const,
    }),
    [theme],
  );
  return (
    <Stack.Navigator initialRouteName="Connect" screenOptions={screenOptions}>
      <Stack.Screen name="Connect" component={ConnectScreen} />
      <Stack.Screen name="LocalWeb" component={LocalWebScreen} />
    </Stack.Navigator>
  );
}

function MainNavigator() {
  const { theme } = useTheme();
  const screenOptions = useMemo(
    () => ({
      headerShown: false,
      contentStyle: { backgroundColor: theme.colors.bg },
      animation: 'slide_from_right' as const,
    }),
    [theme],
  );
  return (
    <Stack.Navigator initialRouteName="Sessions" screenOptions={screenOptions}>
      <Stack.Screen name="Sessions" component={SessionsScreen} />
      <Stack.Screen name="Chat" component={ChatScreen} />
      <Stack.Screen name="Settings" component={SettingsScreen} />
      <Stack.Screen name="Workspaces" component={WorkspacesScreen} />
      <Stack.Screen name="Schedules" component={SchedulesScreen} />
      <Stack.Screen name="Subagents" component={SubagentsScreen} />
      <Stack.Screen name="SessionInfo" component={SessionInfoScreen} />
      <Stack.Screen name="Stats" component={StatsScreen} />
      <Stack.Screen name="AgentPresets" component={AgentPresetsScreen} />
      <Stack.Screen name="Inbox" component={InboxScreen} />
      <Stack.Screen name="Upload" component={UploadScreen} />
      <Stack.Screen name="HostSettings" component={HostSettingsScreen} />
      <Stack.Screen name="DeviceProfile" component={DeviceProfileScreen} />
      <Stack.Screen name="Channels" component={ChannelsScreen} />
      <Stack.Screen name="ModelMeta" component={ModelMetaScreen} />
      <Stack.Screen name="Diagnostics" component={DiagnosticsScreen} />
      <Stack.Screen name="Artifacts" component={ArtifactsScreen} />
      <Stack.Screen name="Jobs" component={JobsScreen} />
      <Stack.Screen name="Files" component={FilesScreen} />
      <Stack.Screen name="TurnOutline" component={TurnOutlineScreen} />
      <Stack.Screen name="RunTimeline" component={RunTimelineScreen} />
      {/* Wave 2 预留路由：当前为 T2a 占位屏，由后续任务替换实现。 */}
      <Stack.Screen name="FileViewer" component={FileViewerScreen} />
      <Stack.Screen name="Browser" component={BrowserScreen} />
      <Stack.Screen name="GoalHistory" component={GoalHistoryScreen} />
      <Stack.Screen name="Feedback" component={FeedbackScreen} />
      <Stack.Screen name="Announcements" component={AnnouncementsScreen} />
      <Stack.Screen
        name="NotificationSettings"
        component={NotificationSettingsScreen}
      />
      <Stack.Screen name="Privacy" component={PrivacyScreen} />
      <Stack.Screen name="Update" component={UpdateScreen} />
      <Stack.Screen name="OnboardingReplay" component={OnboardingReplayScreen} />
    </Stack.Navigator>
  );
}

export function RootNavigator() {
  const { ready, active } = useApp();
  const { theme } = useTheme();
  const styles = useThemedStyles(createStyles);

  if (!ready) {
    return (
      <View style={styles.splash}>
        <Text style={styles.brand}>AI-HUB</Text>
        <ActivityIndicator color={theme.colors.accent} size="large" />
      </View>
    );
  }

  if (!active) {
    return <ConnectNavigator />;
  }
  return <MainNavigator />;
}

const createStyles = (theme: AppTheme) => {
  const { colors } = theme;
  return StyleSheet.create({
    splash: {
      alignItems: 'center',
      backgroundColor: colors.bg,
      flex: 1,
      gap: 18,
      justifyContent: 'center',
    },
    brand: {
      color: colors.text,
      fontSize: 24,
      fontWeight: '800',
      letterSpacing: 2,
    },
  });
};
