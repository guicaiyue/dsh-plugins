// 协议 legacy 导出面：E2EE 与字节运行环境兼容层。
// 旧配对协议（pairing.js）已随移动端 Tailscale-only 收口删除；新客户端只消费 contracts。
'use strict';

module.exports = {
  ...require('../runtime.js'),
  ...require('../e2ee.js'),
};
