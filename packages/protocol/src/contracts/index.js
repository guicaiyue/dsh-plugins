// 协议纯契约导出面（零加密依赖）：常量、错误码、路由清单与字节编码原语。
// 本入口不加载 @noble/ciphers、@noble/hashes、E2EE 或 pairing；只需要契约的
// 宿主、App 与工具应优先消费 `@dsh-mobile/protocol/contracts`。
'use strict';

module.exports = {
  ...require('../constants.js'),
  ...require('../errors.js'),
  ...require('../routes.js'),
  ...require('../bytes.js'),
};
