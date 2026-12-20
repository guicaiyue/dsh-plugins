// Device profile, learning switches and narration types.

export interface DeviceProfile {
  name?: string;
  platform?: string;
  workspaces: string[];
  recentTitles: string[];
  note?: string;
  updatedAt: number;
  revision: string;
}

export interface DeviceProfileBody {
  ok: true;
  profile: DeviceProfile;
}

export interface DeviceProfileStudyError {
  ok: false;
  error: { code: string; message?: string };
}

export type DeviceProfileStudyBody = DeviceProfileBody | DeviceProfileStudyError;

export interface LearningSwitchesBody {
  ok: true;
  passiveEnabled: boolean;
  modelEnabled: boolean;
}

/** `/narration` 的过程播报开关。 */
export interface NarrationResponse {
  ok: true;
  enabled: boolean;
}
