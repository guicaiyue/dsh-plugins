/* eslint-env node, es2020 */
/**
 * Mock 路由：交互动作卡决策（POST /api/mobile/v1/action-card/act）。
 *
 * 决策写入 ctx.mockExtras.actionCards[sessionId].decisions[callId]，
 * 下一次 /session/stats 的 projections.actionCards 即可读到。
 */

const VERB_PHASES = {
  enable: 'enabled',
  approve: 'enabled',
  dismiss: 'dismissed',
  create: 'installed',
  cancel: 'cancelled',
  undo: 'dismissed',
  restore: 'enabled',
};

/** 个性化页面操作卡：撤销即移除、恢复即重新安装；插件卡仍按通用阶段映射。 */
const PAGE_VERB_PHASES = {
  create: 'installed',
  cancel: 'cancelled',
  undo: 'removed',
  restore: 'installed',
  dismiss: 'dismissed',
};

function trimmed(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

module.exports = {
  async handle(ctx) {
    const { auth, pathname, sendJson, sendSealed } = ctx;
    if (auth.method !== 'POST' || pathname !== '/api/mobile/v1/action-card/act') {
      return false;
    }
    const body = plainObject(auth.body);
    const sessionId = trimmed(body.sessionId);
    const callId = trimmed(body.callId);
    const verb = trimmed(body.verb);
    if (!sessionId || !callId || !verb) {
      sendJson(ctx.res, 400, {
        ok: false,
        error: { code: 'bad-request', message: '需要 { sessionId, callId, verb }' },
      });
      return true;
    }
    if (!ctx.sessions.get(sessionId)) {
      sendJson(ctx.res, 404, {
        ok: false,
        error: { code: 'session-not-found', message: '会话不存在' },
      });
      return true;
    }
    const store = ctx.mockExtras.actionCards;
    const view = store && store[sessionId];
    const proposal = view && view.proposals ? view.proposals[callId] : null;
    if (!proposal) {
      sendJson(ctx.res, 404, {
        ok: false,
        error: { code: 'not-found', message: '没有找到这张动作卡' },
      });
      return true;
    }
    const payload = plainObject(body.payload);
    if (
      proposal.action === 'create_personalized_page' &&
      verb === 'create' &&
      !['sidebar-right', 'page', 'sidebar-left'].includes(payload.slot)
    ) {
      sendJson(ctx.res, 400, {
        ok: false,
        error: {
          code: 'invalid-location',
          message: 'create 需要有效的 slot（sidebar-right / page / sidebar-left）',
        },
      });
      return true;
    }
    const phase =
      proposal.action === 'create_personalized_page'
        ? PAGE_VERB_PHASES[verb]
        : VERB_PHASES[verb];
    if (!phase) {
      sendJson(ctx.res, 400, {
        ok: false,
        error: {
          code: 'bad-request',
          message: `不支持的动作：${verb}`,
        },
      });
      return true;
    }
    if (!view.decisions || typeof view.decisions !== 'object') {
      view.decisions = {};
    }
    const decision = {
      cardId: callId,
      action: proposal.action,
      phase,
      data: payload,
    };
    view.decisions[callId] = decision;
    sendSealed(ctx.res, auth, {
      ok: true,
      accepted: true,
      result: { status: 'settled', decision },
    });
    return true;
  },
};
