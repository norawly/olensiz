import { filtersFor, selectAnswers, scoreProof } from './ranked.js';
import { hasProfanity } from '../src/nick.js';

const COOKIE = '__Host-olensiz';
const MAX_BODY_BYTES = 8192;
const MIN_PUBLICATION_MS = 10_000;
const MAX_GAME_AGE = 2 * 60 * 60 * 1000;
const PROFILE_AGE = 365 * 86400;
const TOKEN = /^[a-f\d]{64}$/;
const GAME_ID = /^[a-f\d]{32}$/;
const tz = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Almaty', dateStyle: 'short' });

class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

function error(status, code) {
  throw new ApiError(status, code);
}

function json(body, status = 200, extra = {}) {
  return Response.json(body, { status, headers: {
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    ...extra,
  } });
}

const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const nonce = (length) => hex(crypto.getRandomValues(new Uint8Array(length)));

async function tokenHash(token) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
}

async function networkHash(env, request) {
  if (typeof env.RATE_LIMIT_SECRET !== 'string' || env.RATE_LIMIT_SECRET.length < 32) error(503, 'ranking-unavailable');
  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip) error(503, 'ranking-unavailable');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.RATE_LIMIT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(ip))));
}

function getToken(request) {
  const values = (request.headers.get('Cookie') || '')
    .split(';').map((part) => part.trim()).filter((part) => part.startsWith(COOKIE + '='));
  const token = values.length === 1 ? values[0].slice(COOKIE.length + 1) : '';
  return TOKEN.test(token) ? token : null;
}

function cookie(token = '') {
  return { 'Set-Cookie': `${COOKIE}=${token}; Path=/; Max-Age=${token ? PROFILE_AGE : 0}; HttpOnly; Secure; SameSite=Strict` };
}

async function readJson(request) {
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    error(415, 'json-required');
  }
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) error(413, 'body-too-large');
  const reader = request.body?.getReader();
  if (!reader) error(400, 'invalid-body');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let raw = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        error(413, 'body-too-large');
      }
      raw += decoder.decode(value, { stream: true });
    }
    const body = JSON.parse(raw + decoder.decode());
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch (err) {
    if (err instanceof ApiError) throw err;
  }
  error(400, 'invalid-body');
}

function ensureSameOrigin(request, url, write) {
  const site = request.headers.get('Sec-Fetch-Site');
  if ((site && site !== 'same-origin' && site !== 'none')
    || (write && request.headers.get('Origin') !== url.origin)) error(403, 'origin');
}

async function limit(binding, key) {
  if (!(await binding.limit({ key })).success) error(429, 'rate-limited');
}

async function nickFor(value, owner) {
  if (typeof value !== 'string' || value.length > 80) error(400, 'nick-invalid');
  const nick = value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  if (!nick) return `Qonaq ${(await tokenHash('public:' + owner)).slice(0, 6)}`;
  if (nick.length < 2 || nick.length > 20 || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'-]*$/u.test(nick)) {
    error(400, 'nick-invalid');
  }
  if (hasProfanity(nick)) error(400, 'nick-bad');
  return nick;
}

async function start(env, owner, token, body, now) {
  const filters = filtersFor(body.slice);
  if (!filters) error(400, 'slice');
  const recent = owner ? await env.DB.prepare(`
    SELECT answers FROM games WHERE owner = ? AND started > ? ORDER BY started DESC LIMIT 12
  `).bind(owner, now - MAX_GAME_AGE).all() : { results: [] };
  const seen = new Set(recent.results.flatMap((row) => JSON.parse(row.answers).flat()));
  const answers = selectAnswers(filters, seen);
  if (!answers) error(409, 'unavailable');
  if (!owner || !await env.DB.prepare('SELECT 1 FROM players WHERE id = ?').bind(owner).first()) {
    token = nonce(32);
    owner = await tokenHash(token);
    await env.DB.prepare('INSERT INTO players VALUES (?, ?)').bind(owner, now).run();
  }
  const id = nonce(16);
  const [, inserted] = await env.DB.batch([
    env.DB.prepare('UPDATE players SET last_seen = ? WHERE id = ?').bind(now, owner),
    env.DB.prepare(`INSERT INTO games (id, owner, slice, answers, started)
      SELECT ?, id, ?, ?, ? FROM players WHERE id = ?`)
      .bind(id, body.slice, JSON.stringify(answers), now, owner),
  ]);
  if (!inserted.meta.changes) error(409, 'profile-changed');
  return json({ ok: true, id, answers }, 201, cookie(token));
}

async function submit(env, owner, body, now, request) {
  if (!owner || typeof body.id !== 'string' || !GAME_ID.test(body.id)) error(404, 'game');
  const game = await env.DB.prepare('SELECT * FROM games WHERE id = ? AND owner = ?')
    .bind(body.id, owner).first();
  if (!game || game.started < now - MAX_GAME_AGE) error(404, 'game');
  const day = tz.format(new Date(now));
  if (game.submitted === null) {
    const nick = await nickFor(body.nick, owner);
    const mode = filtersFor(game.slice)?.difficulty;
    const total = mode && scoreProof(body.rounds, JSON.parse(game.answers), mode, now - game.started);
    if (!Number.isInteger(total)) error(400, 'proof');
    if (total > 0 && now - game.started < MIN_PUBLICATION_MS) {
      return json({ ok: false, error: 'game-too-fast', retryAfterMs: MIN_PUBLICATION_MS - (now - game.started) },
        429, { 'Retry-After': String(Math.ceil((MIN_PUBLICATION_MS - (now - game.started)) / 1000)) });
    }
    const claim = nonce(16);
    const network = total > 0 ? await networkHash(env, request) : null;
    try {
      await env.DB.batch([
        env.DB.prepare(`UPDATE games SET submitted = ?, result_nick = ?, accepted_at = ?,
          publication_claim = ?, network_hash = ? WHERE id = ? AND owner = ? AND submitted IS NULL`)
          .bind(total, nick, now, claim, network, body.id, owner),
        env.DB.prepare(`INSERT INTO scores (owner, scope, slice, expires, nick, score, date)
          SELECT owner, board.scope, slice, board.expires, result_nick, submitted, accepted_at
          FROM games CROSS JOIN (
            SELECT 'global' AS scope, 0 AS expires
            UNION ALL SELECT ?, 0
            UNION ALL SELECT ?, ?
          ) AS board
          WHERE id = ? AND owner = ? AND publication_claim = ? AND submitted > 0
          ON CONFLICT (owner, scope) DO UPDATE SET nick = excluded.nick,
            score = excluded.score, date = excluded.date, slice = excluded.slice
            WHERE excluded.score > scores.score OR (excluded.score = scores.score AND excluded.nick <> scores.nick)`)
          .bind('all:' + game.slice, `day:${day}:${game.slice}`, now + 2 * 86400_000, body.id, owner, claim),
      ]);
    } catch (err) {
      if (/publication-rate/.test(String(err))) return json({ ok: false, error: 'rate-limited', retryAfterMs: 10_000 }, 429, { 'Retry-After': '10' });
      if (/network-rate/.test(String(err))) return json({ ok: false, error: 'rate-limited', retryAfterMs: 60_000 }, 429, { 'Retry-After': '60' });
      throw err;
    }
  }
  const result = await env.DB.prepare('SELECT submitted, result_nick FROM games WHERE id = ? AND owner = ?')
    .bind(body.id, owner).first();
  if (!result) error(404, 'game');
  if (result.submitted === 0) return json({ ok: true, saved: false, reason: 'zero-score', score: 0, nick: result.result_nick });
  const scope = 'all:' + game.slice;
  const best = await env.DB.prepare('SELECT score FROM scores WHERE owner = ? AND scope = ? AND score > 0')
    .bind(owner, scope).first();
  if (!best) error(404, 'game');
  const better = await env.DB.prepare('SELECT COUNT(*) AS n FROM leaderboard_scores WHERE scope = ? AND score > ?')
    .bind(scope, best.score).first();
  return json({ ok: true, nick: result.result_nick, score: result.submitted, placeAllTime: better.n + 1 });
}

function rows(result, owner) {
  return result.results.map((r) => ({
    nick: r.nick, score: r.score, slice: r.slice, me: r.owner === owner, legacy: r.legacy === 1,
  }));
}

async function boards(env, owner, url, now) {
  const slice = url.searchParams.get('slice');
  const n = url.searchParams.get('limit') ?? '7';
  if (typeof slice !== 'string' || slice.length > 130 || !/^\d{1,3}$/.test(n) || Number(n) < 1 || Number(n) > 100) error(400, 'query');
  if (!filtersFor(slice) && !await env.DB.prepare('SELECT 1 FROM legacy_scores WHERE scope = ? LIMIT 1').bind('all:' + slice).first()) error(400, 'query');
  const top = 'SELECT owner, slice, nick, score, date, legacy FROM leaderboard_scores WHERE scope = ? AND score > 0 ORDER BY score DESC, date, owner LIMIT ?';
  const [allTime, today, global, categories] = await env.DB.batch([
    env.DB.prepare(top).bind('all:' + slice, Number(n)),
    env.DB.prepare(top).bind(`day:${tz.format(new Date(now))}:${slice}`, Number(n)),
    env.DB.prepare(top).bind('global', Number(n)),
    env.DB.prepare(`SELECT slice, count FROM category_counts ORDER BY count DESC, slice LIMIT 100`),
  ]);
  return json({ ok: true, allTime: rows(allTime, owner), today: rows(today, owner),
    global: rows(global, owner), categories: categories.results });
}

const routes = new Map([
  ['/api/v1/boards', 'GET'], ['/api/v1/game', 'POST'],
  ['/api/v1/score', 'POST'], ['/api/v1/me', 'DELETE'],
]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/') && url.pathname !== '/api') return env.ASSETS.fetch(request);
    try {
      const method = routes.get(url.pathname);
      if (!method) error(404, 'route');
      if (request.method !== method) return json({ ok: false, error: 'method' }, 405, { Allow: method });
      ensureSameOrigin(request, url, method !== 'GET');
      // The network address is used transiently by the edge limiter. It is
      // neither an account identifier nor a field in the D1 database.
      const network = request.headers.get('CF-Connecting-IP') ?? 'local';
      await limit(method === 'GET' ? env.READ_RATE : env.WRITE_RATE, network);
      const token = getToken(request);
      const owner = token ? await tokenHash(token) : null;
      const now = Date.now();
      if (method === 'GET') return await boards(env, owner, url, now);
      if (owner) await limit(env.PLAYER_RATE, owner);
      if (method === 'DELETE') {
        if (owner) await env.DB.prepare('DELETE FROM players WHERE id = ?').bind(owner).run();
        return json({ ok: true }, 200, cookie());
      }
      const body = await readJson(request);
      if (url.pathname === '/api/v1/game') return await start(env, owner, token, body, now);
      return await submit(env, owner, body, now, request);
    } catch (err) {
      if (err instanceof ApiError) return json({ ok: false, error: err.message }, err.status);
      console.error('olensiz-api-failed', { path: routes.has(url.pathname) ? url.pathname : 'other' });
      return json({ ok: false, error: 'temporary' }, 503);
    }
  },

  async scheduled(_event, env) {
    const now = Date.now();
    await env.DB.prepare('DELETE FROM publication_events WHERE rowid IN (SELECT rowid FROM publication_events WHERE accepted_at < ? LIMIT 2000)').bind(now - 60_000).run();
    await env.DB.prepare('DELETE FROM games WHERE id IN (SELECT id FROM games WHERE started < ? LIMIT 2000)')
      .bind(now - MAX_GAME_AGE).run();
    await env.DB.prepare('DELETE FROM scores WHERE rowid IN (SELECT rowid FROM scores WHERE expires > 0 AND expires < ? LIMIT 2000)')
      .bind(now).run();
    await env.DB.prepare('DELETE FROM players WHERE id IN (SELECT id FROM players WHERE last_seen < ? LIMIT 500)')
      .bind(now - PROFILE_AGE * 1000).run();
  },
};
