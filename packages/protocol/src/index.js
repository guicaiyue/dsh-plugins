// 协议包兼容入口：组合纯契约（contracts）与 E2EE（legacy）导出面，
// 保留既有导出名与取值。新代码按需选择 `@dsh-mobile/protocol/contracts`
// 或 `@dsh-mobile/protocol/legacy`。
// 选路策略是 TS 真源，由宿主同步脚本转译消费，不在此入口 re-export。
'use strict';

module.exports = {
  ...require('./contracts/index.js'),
  ...require('./legacy/index.js'),
};
