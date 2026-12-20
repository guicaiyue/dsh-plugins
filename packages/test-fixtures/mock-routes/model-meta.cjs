// Mock：模型公开资料（/model-meta）与自建渠道模型能力写入（/model-meta/apply）。
// 与 lib/mobile/model-meta.js + lib/mobile/model-caps.js 的行为保持一致，供 App 端联调。
'use strict';
/* eslint-env node, es2022 */

const MODEL_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const MAX_TOKENS = 10000000;
const MAX_PROVIDER_CHARS = 64;
const MAX_MODEL_CHARS = 200;
const REVISION = 'mock-model-meta-rev-1';
const GEMINI_LEVELS = ['minimal', 'low', 'medium', 'high'];

// 键是折叠后的模型名（小写、只留字母与数字），与真实快照的 foldKey 一致。
const MODEL_META_TABLE = {
  qwen25: {
    id: 'qwen2.5',
    name: 'Qwen 2.5',
    contextWindow: 131072,
    maxTokens: 8192,
    vision: false,
    reasoning: [],
  },
  qwen25coder: {
    id: 'qwen2.5-coder',
    name: 'Qwen 2.5 Coder',
    contextWindow: 131072,
    maxTokens: 8192,
    vision: false,
    reasoning: [],
  },
  claudesonnet45: {
    id: 'claude-sonnet-4-5',
    name: 'Claude Sonnet 4.5',
    contextWindow: 200000,
    maxTokens: 64000,
    vision: true,
    reasoning: ['off', 'low', 'medium', 'high'],
  },
  claudeopus41: {
    id: 'claude-opus-4-1',
    name: 'Claude Opus 4.1',
    contextWindow: 200000,
    maxTokens: 32000,
    vision: true,
    reasoning: ['low', 'medium', 'high'],
  },
  gpt4o: {
    id: 'gpt-4o',
    name: 'GPT-4o',
    contextWindow: 128000,
    maxTokens: 16384,
    vision: true,
    reasoning: [],
  },
  gpt4omini: {
    id: 'gpt-4o-mini',
    name: 'GPT-4o mini',
    contextWindow: 128000,
    maxTokens: 16384,
    vision: true,
    reasoning: [],
  },
  deepseekchat: {
    id: 'deepseek-chat',
    name: 'DeepSeek Chat',
    contextWindow: 128000,
    maxTokens: 8192,
    vision: false,
    reasoning: [],
  },
  deepseekreasoner: {
    id: 'deepseek-reasoner',
    name: 'DeepSeek Reasoner',
    contextWindow: 128000,
    maxTokens: 65536,
    vision: false,
    reasoning: ['low', 'medium', 'high'],
  },
  gemini25pro: {
    id: 'gemini-2.5-pro',
    name: 'Gemini 2.5 Pro',
    contextWindow: 1048576,
    maxTokens: 65536,
    vision: true,
    reasoning: ['minimal', 'low', 'medium', 'high'],
  },
  gemini25flash: {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    contextWindow: 1048576,
    maxTokens: 65536,
    vision: true,
    reasoning: ['minimal', 'low', 'medium', 'high'],
  },
};

function foldKey(value) {
  if (typeof value !== 'string') return '';
  const flat = value.trim().toLowerCase();
  const cut = flat.lastIndexOf('/');
  const bare = cut < 0 ? flat : flat.slice(cut + 1);
  return bare.replace(/[^a-z0-9]+/g, '');
}

function searchModelMeta(query, limit) {
  const needle = foldKey(query);
  const max =
    Number.isFinite(limit) && limit > 0 ? Math.min(Math.trunc(limit), 100) : 20;
  if (needle === '') return [];
  const hits = [];
  for (const key of Object.keys(MODEL_META_TABLE)) {
    const row = MODEL_META_TABLE[key];
    const name = foldKey(row.name);
    if (key.indexOf(needle) < 0 && name.indexOf(needle) < 0) continue;
    const rank =
      key === needle || name === needle
        ? 0
        : key.startsWith(needle) || name.startsWith(needle)
          ? 1
          : 2;
    hits.push({ rank, length: key.length, key });
  }
  hits.sort(
    (left, right) =>
      left.rank - right.rank ||
      left.length - right.length ||
      left.key.localeCompare(right.key),
  );
  return hits.slice(0, max).map(hit => ({
    ...MODEL_META_TABLE[hit.key],
    ...(Array.isArray(MODEL_META_TABLE[hit.key].reasoning)
      ? { reasoning: [...MODEL_META_TABLE[hit.key].reasoning] }
      : {}),
  }));
}

/** Mock 渠道模型上真正写过的能力字段（与宿主 capabilityOf 同义）。 */
function capabilityOf(model) {
  if (!model || typeof model !== 'object') return {};
  const caps = {};
  if (Number(model.contextWindow) > 0) {
    caps.contextWindow = Math.trunc(Number(model.contextWindow));
  }
  if (Number(model.maxTokens) > 0) {
    caps.maxTokens = Math.trunc(Number(model.maxTokens));
  }
  if (typeof model.vision === 'boolean') caps.vision = model.vision;
  if (Array.isArray(model.reasoning)) {
    caps.reasoning = MODEL_LEVELS.filter(level =>
      model.reasoning.includes(level),
    );
  } else if (model.reasoning === false) {
    caps.reasoning = [];
  }
  return caps;
}

/** 自建渠道里写过能力/声明了协议的模型，键是 `${provider}\u0001${model}`。 */
function overridesOf(channels) {
  const out = {};
  for (const channel of Array.isArray(channels) ? channels : []) {
    if (!channel || channel.source !== 'custom') continue;
    const models = Array.isArray(channel.models) ? channel.models : [];
    for (const model of models) {
      const id = model && typeof model.id === 'string' ? model.id : '';
      if (id === '') continue;
      const caps = capabilityOf(model);
      if (typeof channel.protocol === 'string') caps.protocol = channel.protocol;
      if (Object.keys(caps).length > 0) {
        out[`${channel.id}\u0001${id}`] = caps;
      }
    }
  }
  return out;
}

function normalizeApply(body) {
  const provider =
    typeof body.provider === 'string' ? body.provider.trim() : '';
  const model = typeof body.model === 'string' ? body.model.trim() : '';
  if (provider === '' || provider.length > MAX_PROVIDER_CHARS) {
    return { error: { code: 'bad-request', message: '渠道 id 不合法' } };
  }
  if (model === '' || model.length > MAX_MODEL_CHARS) {
    return { error: { code: 'bad-request', message: '模型 id 不合法' } };
  }
  const patch = {};
  if (body.contextWindow !== undefined) {
    const value = Number(body.contextWindow);
    if (!Number.isInteger(value) || value <= 0 || value > MAX_TOKENS) {
      return {
        error: { code: 'bad-request', message: '上下文窗口必须是正整数' },
      };
    }
    patch.contextWindow = value;
  }
  if (body.maxTokens !== undefined) {
    const value = Number(body.maxTokens);
    if (!Number.isInteger(value) || value <= 0 || value > MAX_TOKENS) {
      return {
        error: { code: 'bad-request', message: '输出上限必须是正整数' },
      };
    }
    patch.maxTokens = value;
  }
  if (body.vision !== undefined) {
    if (typeof body.vision !== 'boolean') {
      return {
        error: { code: 'bad-request', message: '读图能力必须是布尔值' },
      };
    }
    patch.vision = body.vision;
  }
  if (body.reasoning !== undefined) {
    if (!Array.isArray(body.reasoning)) {
      return {
        error: { code: 'bad-request', message: '推理档位必须是数组' },
      };
    }
    const levels = [];
    for (const level of body.reasoning) {
      if (!MODEL_LEVELS.includes(level)) {
        return {
          error: {
            code: 'bad-request',
            message: `推理档位不认识：${String(level)}`,
          },
        };
      }
      if (!levels.includes(level)) levels.push(level);
    }
    patch.reasoning = MODEL_LEVELS.filter(level => levels.includes(level));
    if (patch.reasoning.length === 1 && patch.reasoning[0] === 'off') {
      patch.reasoning = [];
    }
  }
  if (Object.keys(patch).length === 0) {
    return { error: { code: 'bad-request', message: '没有要改的字段' } };
  }
  const context = patch.contextWindow;
  const output = patch.maxTokens;
  if (context !== undefined && output !== undefined && output >= context) {
    return {
      error: { code: 'bad-request', message: '输出上限必须小于上下文窗口' },
    };
  }
  return { provider, model, patch };
}

async function handle(ctx) {
  const {
    res,
    auth,
    pathname,
    query,
    sendJson,
    sendSealed,
    mockExtras,
  } = ctx;
  const method = String(
    (auth && auth.method) || (ctx.req && ctx.req.method) || 'GET',
  ).toUpperCase();
  const channels =
    mockExtras && Array.isArray(mockExtras.channels) ? mockExtras.channels : [];

  if (pathname === '/api/mobile/v1/model-meta') {
    if (method !== 'GET') {
      sendJson(res, 405, {
        ok: false,
        error: { code: 'method-not-allowed', message: '这条要 GET' },
      });
      return true;
    }
    const keyword = (query.get('q') || '').trim();
    const limit = Number(query.get('limit'));
    const overrides = overridesOf(channels);
    if (keyword !== '') {
      sendSealed(res, auth, {
        ok: true,
        revision: REVISION,
        items: searchModelMeta(keyword, limit),
        overrides,
      });
      return true;
    }
    sendSealed(res, auth, {
      ok: true,
      revision: REVISION,
      total: Object.keys(MODEL_META_TABLE).length,
      items: MODEL_META_TABLE,
      overrides,
    });
    return true;
  }

  if (pathname === '/api/mobile/v1/model-meta/apply') {
    if (method !== 'POST') {
      sendJson(res, 405, {
        ok: false,
        error: { code: 'method-not-allowed', message: '这条要 POST' },
      });
      return true;
    }
    const body = auth && auth.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendJson(res, 400, {
        ok: false,
        error: { code: 'bad-request', message: '需要一份模型配置' },
      });
      return true;
    }
    const normalized = normalizeApply(body);
    if (normalized.error) {
      sendJson(res, 400, { ok: false, error: normalized.error });
      return true;
    }
    const channel = channels.find(item => item && item.id === normalized.provider);
    if (!channel || channel.source !== 'custom') {
      sendJson(res, 409, {
        ok: false,
        error: {
          code: 'model-meta-external',
          message: '这条渠道不归本机配置，改不了它的模型参数',
        },
      });
      return true;
    }
    if (
      channel.protocol === 'google-generative-ai' &&
      Array.isArray(normalized.patch.reasoning) &&
      normalized.patch.reasoning.some(level => !GEMINI_LEVELS.includes(level))
    ) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: 'bad-request',
          message: 'Gemini 原生仅支持 minimal、low、medium、high 推理档位',
        },
      });
      return true;
    }
    const models = Array.isArray(channel.models) ? channel.models : [];
    const index = models.findIndex(model => model && model.id === normalized.model);
    if (index < 0) {
      sendJson(res, 404, {
        ok: false,
        error: { code: 'not-found', message: '这条渠道里没有这个模型' },
      });
      return true;
    }
    const current = models[index];
    const context =
      normalized.patch.contextWindow !== undefined
        ? normalized.patch.contextWindow
        : Number(current.contextWindow);
    const output =
      normalized.patch.maxTokens !== undefined
        ? normalized.patch.maxTokens
        : Number(current.maxTokens);
    if (Number(context) > 0 && Number(output) > 0 && output >= context) {
      sendJson(res, 400, {
        ok: false,
        error: { code: 'bad-request', message: '输出上限必须小于上下文窗口' },
      });
      return true;
    }
    if (normalized.patch.contextWindow !== undefined) {
      current.contextWindow = normalized.patch.contextWindow;
    }
    if (normalized.patch.maxTokens !== undefined) {
      current.maxTokens = normalized.patch.maxTokens;
    }
    if (normalized.patch.vision !== undefined) {
      current.vision = normalized.patch.vision;
    }
    if (normalized.patch.reasoning !== undefined) {
      current.reasoning = [...normalized.patch.reasoning];
    }
    if (mockExtras && typeof mockExtras.bumpChannelsRevision === 'function') {
      mockExtras.bumpChannelsRevision();
    }
    sendSealed(res, auth, {
      ok: true,
      provider: normalized.provider,
      model: normalized.model,
      capability: capabilityOf(current),
    });
    return true;
  }

  return false;
}

module.exports = { handle };
