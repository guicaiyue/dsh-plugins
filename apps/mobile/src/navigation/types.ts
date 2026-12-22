export type FileViewerParams = {
  sessionId?: string;
  title?: string;
  path?: string;
  uri?: string;
  mimeType?: string;
  name?: string;
};

export type BrowserParams = {
  url?: string;
  title?: string;
  mode?: 'webapp' | 'preview' | 'external';
};

export type GoalHistoryParams = {
  sessionId?: string;
  title?: string;
};

export type FeedbackParams = {
  threadKey?: string;
};

export type NotificationSettingsParams = {
  section?: 'notifications' | 'keepalive' | 'widget';
};

export type PrivacyParams = {
  section?: 'permissions' | 'localData';
};

export type RootStackParamList = {
  Connect: undefined;
  LocalWeb: undefined;
  Sessions: undefined;
  Chat: { sessionId: string; title?: string; atSeq?: number; draft?: string };
  Settings: undefined;
  Workspaces: undefined;
  Schedules: { sessionId?: string } | undefined;
  Subagents: { sessionId: string; title?: string };
  SessionInfo: { sessionId: string; title?: string };
  Jobs: { sessionId: string };
  Stats: undefined;
  AgentPresets: undefined;
  Inbox: undefined;
  Upload: undefined;
  HostSettings: undefined;
  DeviceProfile: undefined;
  Channels: undefined;
  ModelMeta: undefined;
  Diagnostics: undefined;
  Artifacts: { sessionId: string; title?: string };
  TurnOutline: { sessionId: string; title?: string };
  RunTimeline: { sessionId: string; title?: string; turn?: number };
  Files: { sessionId?: string; title?: string; path?: string };
  // Wave 2 预留路由（T2a 创建占位屏，后续任务填充实现）。
  FileViewer: FileViewerParams | undefined;
  Browser: BrowserParams | undefined;
  GoalHistory: GoalHistoryParams | undefined;
  Feedback: FeedbackParams | undefined;
  Announcements: undefined;
  NotificationSettings: NotificationSettingsParams | undefined;
  Privacy: PrivacyParams | undefined;
  Update: undefined;
  OnboardingReplay: undefined;
};

/** T2a 为 Wave 2 预留的路由名（测试与后续接线共用）。 */
export const RESERVED_ROUTE_NAMES = [
  'FileViewer',
  'Browser',
  'GoalHistory',
  'Feedback',
  'Announcements',
  'NotificationSettings',
  'Privacy',
  'Update',
  'OnboardingReplay',
] as const;

export type ReservedRouteName = (typeof RESERVED_ROUTE_NAMES)[number];
