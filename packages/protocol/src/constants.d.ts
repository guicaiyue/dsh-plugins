/**
 * 协议 v2 常量类型声明（实现见 packages/protocol/src/constants.js）。
 */

export const PROTO_VERSION: 2;
export const ENVELOPE_VERSION: 2;
export const NONCE_BYTES: 12;
export const TAG_BYTES: 16;
export const KEY_BYTES: 32;
export const AEAD: 'aes-256-gcm';
export const API_PREFIX: '/api/mobile/v1';

export interface HkdfInfo {
  PAIR: 'dsh-pair-v2';
  UP: 'dsh-v2|up';
  DOWN: 'dsh-v2|down';
  SIG: 'dsh-v2|sig';
}

export const HKDF_INFO: Readonly<HkdfInfo>;

export interface ProtocolHeaders {
  INSTANCE: 'X-Dsh-Instance';
  DEVICE_CREDENTIAL: 'X-Dsh-Device-Credential';
  PROTO: 'X-Dsh-Proto';
  DEVICE: 'X-Dsh-Device';
  DEVICE_NAME: 'X-Dsh-Device-Name';
  DEVICE_MODEL: 'X-Dsh-Device-Model';
  PLATFORM: 'X-Dsh-Platform';
  OS_VERSION: 'X-Dsh-Os-Version';
  APP_VERSION: 'X-Dsh-App-Version';
  PACKAGE_ID: 'X-Dsh-Package-Id';
  BUILD_NUMBER: 'X-Dsh-Build-Number';
  CHANNEL: 'X-Dsh-Channel';
  KEY_ID: 'X-Dsh-Key-Id';
  TS: 'X-Dsh-Ts';
  NONCE: 'X-Dsh-Nonce';
  SIG: 'X-Dsh-Sig';
  PARAMS: 'X-Dsh-Params';
  ACCEPT_ENC: 'X-Dsh-Accept-Enc';
  REQUEST_ID: 'X-Dsh-Request-Id';
  VIA: 'X-Dsh-Via';
  HEARTBEAT_MS: 'X-Dsh-Heartbeat-Ms';
  CONTENT_TYPE: 'X-Dsh-Content-Type';
  FILE_SIZE: 'X-Dsh-File-Size';
  RANGE_START: 'X-Dsh-Range-Start';
  RANGE_LENGTH: 'X-Dsh-Range-Length';
  UPLOAD_ID: 'X-Dsh-Upload-Id';
  UPLOAD_OFFSET: 'X-Dsh-Upload-Offset';
  WIRE: 'X-Dsh-Wire';
  VOICE_PROVIDER: 'X-Dsh-Voice-Provider';
  MIRROR_ENV: 'X-Dsh-Mirror-Env';
}

export const HEADERS: Readonly<ProtocolHeaders>;
export const HEADERS_LOWER: Readonly<{ [K in keyof ProtocolHeaders]: Lowercase<ProtocolHeaders[K]> }>;
