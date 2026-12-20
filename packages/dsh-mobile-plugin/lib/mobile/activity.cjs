'use strict'

/**
 * 「手机上最近来过没有」。
 *
 * `note()` 是唯一记账入口：移动端守卫每放行一个带有效 Tailscale 信任头的请求就叫一次
 * （401 不算），引导最后一页与连接自检靠它把「等手机连上」变成真结论。
 *
 * 移动端已收敛为 Tailscale-only：不再有设备凭据 / deviceId 维度的交互记账，
 * 只保留全局时间戳这一项必要活动统计。
 *
 * 放在模块作用域就够 —— 一个进程就是一个宿主，插件的代被换掉时这些账跟着重置。
 */

let lastMobileAt = 0

/** 装配期兼容口：旧调用方仍会传凭据库；Tailscale-only 下不需要任何注入。 */
function configure() {}

/** 记一次「手机来过」。守卫里调用；异常一律吞掉——记账坏了也只是面板少一个确认。 */
function note() {
  lastMobileAt = Date.now()
}

/** 面板读的快照。`0` = 从来没来过。 */
function snapshot() {
  return { lastMobileAt }
}

module.exports = { note, configure, snapshot }
