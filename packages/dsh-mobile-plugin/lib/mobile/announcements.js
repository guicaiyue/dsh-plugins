'use strict';

/**
 * `/api/mobile/v1/announcements`：宿主侧的公告列表。
 *
 * 公告文件由宿主本地提供，不做任何外部网络请求：路径取状态里的 `announcementsFile`
 * （非空字符串时，原样当绝对/相对路径用），否则默认 `$DSH_HOME/announcements.json`。
 * 文件不存在、读失败或 JSON 畸形都按空列表处理（手机只显示空态，不把配置问题当 500）。
 *
 * 文件内容接受两种形状：数组，或 `{ items: [...] }`。条目字段：
 *   `{ id, title, body, url?, publishedAt, expiresAt?, level? }`
 * `publishedAt` / `expiresAt` 接受毫秒时间戳数字或可解析的 ISO 字符串，输出统一为毫秒数字；
 * 过期（`expiresAt <= now`）的条目被过滤，其余按 `publishedAt` 降序、同时间保持原顺序。
 */

const fs = require('node:fs');
const path = require('node:path');
const { sendJson } = require('../shared/http-util');
const { dshHome } = require('../shared/paths.js');

const ANNOUNCEMENTS_MAX_ITEMS = 50;
const ANNOUNCEMENTS_MAX_TEXT = 4000;
const URL_MAX = 500;

/** 毫秒时间戳：有限正数或可解析的 ISO 日期，否则 null。 */
function timeOf(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.floor(value);
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function textOf(value, max) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

function httpUrlOf(value) {
  if (typeof value !== 'string') return '';
  const raw = value.trim().slice(0, URL_MAX);
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return raw;
  } catch {
    return '';
  }
}

/** 一条公告 → 手机形状；id/title/publishedAt 任一缺失就丢掉整条。 */
function normalizeAnnouncement(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = textOf(raw.id, 120);
  if (!id) return null;
  const title = textOf(raw.title, 200);
  if (!title) return null;
  const body = typeof raw.body === 'string' ? raw.body : '';
  const publishedAt = timeOf(raw.publishedAt);
  if (publishedAt === null) return null;
  const expiresAt = timeOf(raw.expiresAt);
  const url = httpUrlOf(raw.url);
  const level = textOf(raw.level, 20);
  return {
    id,
    title,
    body: body.length > ANNOUNCEMENTS_MAX_TEXT ? body.slice(0, ANNOUNCEMENTS_MAX_TEXT) : body,
    ...(url ? { url } : {}),
    publishedAt,
    ...(expiresAt !== null ? { expiresAt } : {}),
    ...(level ? { level } : {}),
  };
}

/** 过滤过期、排序、去重、封顶。纯函数，方便单测。 */
function selectAnnouncements(items, now) {
  const at = Number.isFinite(now) ? now : Date.now();
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(items) ? items : []) {
    const item = normalizeAnnouncement(raw);
    if (!item) continue;
    if (typeof item.expiresAt === 'number' && item.expiresAt <= at) continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push({ item, index: out.length });
  }
  out.sort((a, b) => (b.item.publishedAt - a.item.publishedAt) || (a.index - b.index));
  return out.slice(0, ANNOUNCEMENTS_MAX_ITEMS).map((entry) => entry.item);
}

/** 公告文件路径：状态里显式配置优先，否则 `$DSH_HOME/announcements.json`。 */
function announcementsFileOf(state) {
  const configured = state && typeof state.announcementsFile === 'string' ? state.announcementsFile.trim() : '';
  return configured || path.join(dshHome(), 'announcements.json');
}

/** 读公告文件并返回列表；任何读取/解析问题都回落空列表。 */
function readAnnouncements(state, now) {
  let rawText;
  try {
    rawText = fs.readFileSync(announcementsFileOf(state), 'utf8');
  } catch {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return [];
  }
  const items = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.items) ? parsed.items : []);
  return selectAnnouncements(items, now);
}

/** GET /api/mobile/v1/announcements */
async function handleAnnouncements(state, _req, res) {
  sendJson(res, 200, { ok: true, items: readAnnouncements(state, Date.now()) });
}

module.exports = {
  ANNOUNCEMENTS_MAX_ITEMS,
  announcementsFileOf,
  handleAnnouncements,
  normalizeAnnouncement,
  readAnnouncements,
  selectAnnouncements,
};
