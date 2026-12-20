// 2026-12-19：Tailscale-only 收口——删除协议 v2 信封解封/封包分支与设备凭据原因码；
// 只保留鉴权（Tailscale 信任入口）、逐路由权限校验与异常收口。
// 移动端路由守卫住在「代」里，不进外壳：外壳一旦静态引用移动鉴权，改一次就得让用户重启 DSH。
// 放在 lib/mobile/ 前缀下，外壳边界守卫会禁止外壳引用它，防止又被搬回去。
'use strict';

const { sendJson } = require('../shared/http-util');

/**
 * 移动端路由守卫：Tailscale 信任入口鉴权 + 逐路由权限 + 把 handler 抛出的异常统一收成 500。
 *
 * 与 localOnly 的不对称是刻意的：移动端请求从 tailnet 进来，跨站不是它的风险；它的风险是
 * 「没带进程内 Tailscale 信任标记也能读别人的会话」，所以只校验 Tailscale 通道。
 * 鉴权失败回 401 `unauthorized`。`note` 只在通过之后叫，401 那条不算，否则随便谁打一下都能把
 * 面板骗成「连上了」。
 */
const createGuarded = (ctx, authorized, note = null, extra = {}) => {
  const onAuthorized = typeof extra.onAuthorized === 'function' ? extra.onAuthorized : null
  // 按设备权限子集做逐路由校验的钩子（见 lib/mobile/permissions.js）。两个函数由装配层注入，
  // 本文件仍然**不含任何具体路由**（测试钉着这一点）：resolve 把 path+method 摘成所需权限位，
  // has 判断这条记录够不够。不给就完全不校验（纯明文测试/调用方）。
  const permission = extra.permission && typeof extra.permission === 'object' ? extra.permission : null
  const resolvePermission = permission && typeof permission.resolve === 'function' ? permission.resolve : null
  const hasPermission = permission && typeof permission.has === 'function' ? permission.has : null
  return (handler) => async (req, res) => {
    // `authorized` 的两种返回值都认：布尔（测试）与带 reason 的对象（宿主用）。
    const outcome = authorized(req)
    const passed = outcome === true || (outcome && typeof outcome === 'object' && outcome.ok === true)
    if (!passed) {
      return sendJson(res, 401, { ok: false, error: { code: 'unauthorized', message: '缺少或无效的移动 token' } })
    }
    // 鉴权结果里的记录挂到请求上：流那条路要按设备登记，而设备 id 只在这条记录里。
    if (outcome && typeof outcome === 'object' && outcome.record) req.__dshRecord = outcome.record
    if (note) {
      // 记账本身绝不能影响请求结果：它坏了也只是面板少一个确认。
      try { note() } catch { /* 忽略 */ }
    }

    // 按设备权限子集校验本条路由（见 lib/mobile/permissions.js）。位置定死在「已鉴权、
    // 已挂 record」之后、handler 之前：越权直接回 403；401 与 403 必须是两种处置。
    // BASE 路由 resolve 回 null，自然放行。
    if (resolvePermission) {
      const need = resolvePermission(req.url || req.originalUrl || '', req.method)
      if (need === 'unknown') {
        // 没分类的路由 fail-closed：宁可这条功能报错，也别给它开一个静默的全权口子。
        return sendJson(res, 403, { ok: false, error: { code: 'permission-unclassified', message: '这条接口没有登记所需权限，暂不放行' } })
      }
      if (need && (!hasPermission || !hasPermission(req.__dshRecord, need))) {
        const granted = req.__dshRecord && Array.isArray(req.__dshRecord.permissions) ? req.__dshRecord.permissions.slice() : null
        return sendJson(res, 403, {
          ok: false,
          error: { code: 'permission-denied', message: '这台手机没有这个操作的权限，请到电脑端的插件里把权限提上来', required: need, granted },
        })
      }
    }

    if (onAuthorized) {
      try { onAuthorized(req) } catch { /* 记账不影响请求 */ }
    }
    try {
      await handler(ctx, req, res)
    } catch (error) {
      try {
        const method = String(req.method || 'GET').toUpperCase()
        const path = String(req.url || req.originalUrl || '/').split('?')[0]
        ctx?.logger?.error?.('dsh-mobile-plugin: 移动请求异常 %s %s: %s%s', method, path,
          String(error?.message || error), error?.stack ? `\n${error.stack}` : '')
      } catch { /* 日志失败不影响错误响应 */ }
      sendJson(res, 500, { ok: false, error: { code: 'internal', message: String(error?.message || error) } })
    }
  }
}


module.exports = { createGuarded };
