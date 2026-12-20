// Wire DTO 真源：@dsh-mobile/protocol/contracts/api/sessions；App 本地连接态类型留在本文件。
import type { MobileSession } from '../session';

export type * from '@dsh-mobile/protocol/contracts/api/sessions';

export type ActiveSession = MobileSession;

export interface SessionRuntime {
  session: MobileSession;
  baseUrls: string[];
}
