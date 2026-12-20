// 协议 v2 的常量真源（阶段 1 最小集合，从宿主/App 现有实现提取）。
// 只放纯值常量：不得依赖 node:*、Buffer、process、React、React Native 或 DOM。
'use strict';

/** 协议版本：请求信封与 X-Dsh-Proto 使用的 v2 代号。 */
const PROTO_VERSION = 2;
/** 线上信封里的 `v` 字段值。 */
const ENVELOPE_VERSION = 2;

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

/** AEAD 算法名：Node/BoringSSL 与 @noble/ciphers 两端都支持 AES-256-GCM。 */
const AEAD = 'aes-256-gcm';

/** 移动 API 路径前缀。 */
const API_PREFIX = '/api/mobile/v1';

/** 配对/密钥派生 HKDF info 标签（与 apps/mobile/src/core/e2ee.ts、lib/shared/e2ee.js 一致）。 */
const HKDF_INFO = Object.freeze({
  PAIR: 'dsh-pair-v2',
  UP: 'dsh-v2|up',
  DOWN: 'dsh-v2|down',
  SIG: 'dsh-v2|sig',
});

/** 协议头名（规范大小写；Node 侧匹配时使用小写，见 HEADERS_LOWER）。 */
const HEADERS = Object.freeze({
  INSTANCE: 'X-Dsh-Instance',
  DEVICE_CREDENTIAL: 'X-Dsh-Device-Credential',
  PROTO: 'X-Dsh-Proto',
  DEVICE: 'X-Dsh-Device',
  DEVICE_NAME: 'X-Dsh-Device-Name',
  DEVICE_MODEL: 'X-Dsh-Device-Model',
  PLATFORM: 'X-Dsh-Platform',
  OS_VERSION: 'X-Dsh-Os-Version',
  APP_VERSION: 'X-Dsh-App-Version',
  PACKAGE_ID: 'X-Dsh-Package-Id',
  BUILD_NUMBER: 'X-Dsh-Build-Number',
  CHANNEL: 'X-Dsh-Channel',
  KEY_ID: 'X-Dsh-Key-Id',
  TS: 'X-Dsh-Ts',
  NONCE: 'X-Dsh-Nonce',
  SIG: 'X-Dsh-Sig',
  PARAMS: 'X-Dsh-Params',
  ACCEPT_ENC: 'X-Dsh-Accept-Enc',
  REQUEST_ID: 'X-Dsh-Request-Id',
  VIA: 'X-Dsh-Via',
  HEARTBEAT_MS: 'X-Dsh-Heartbeat-Ms',
  CONTENT_TYPE: 'X-Dsh-Content-Type',
  FILE_SIZE: 'X-Dsh-File-Size',
  RANGE_START: 'X-Dsh-Range-Start',
  RANGE_LENGTH: 'X-Dsh-Range-Length',
  UPLOAD_ID: 'X-Dsh-Upload-Id',
  UPLOAD_OFFSET: 'X-Dsh-Upload-Offset',
  WIRE: 'X-Dsh-Wire',
  VOICE_PROVIDER: 'X-Dsh-Voice-Provider',
  MIRROR_ENV: 'X-Dsh-Mirror-Env',
});

const HEADERS_LOWER = Object.freeze(
  Object.fromEntries(Object.entries(HEADERS).map(([key, value]) => [key, value.toLowerCase()])),
);

module.exports = {
  PROTO_VERSION,
  ENVELOPE_VERSION,
  NONCE_BYTES,
  TAG_BYTES,
  KEY_BYTES,
  AEAD,
  API_PREFIX,
  HKDF_INFO,
  HEADERS,
  HEADERS_LOWER,
};
