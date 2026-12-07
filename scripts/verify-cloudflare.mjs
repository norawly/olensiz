import assert from 'node:assert/strict';
import { MAX_GAME_SCORE, stepCount } from '../src/scoring.js';

const origin = process.env.OLENSIZ_TEST_ORIGIN || 'http://127.0.0.1:8787';
const local = /^https?:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(origin);
assert(local || (process.env.OLENSIZ_ALLOW_STAGING === '1' && origin === 'https://olensiz-staging.n00vl400k.workers.dev'), 'Use local or the isolated staging Worker');
const slice = 'random|normal|family';
const globalSlice = 'random|expert|both';

async function api(path, { method = 'GET', body, token, headers = {} } = {}) {
  const requestHeaders = { ...(local ? { 'CF-Connecting-IP': '192.0.2.10' } : {}), ...headers };
  if (method !== 'GET') requestHeaders.Origin ??= origin;
  if (body !== undefined) requestHeaders['Content-Type'] ??= 'application/json';
  if (token) requestHeaders.Cookie = token;
  const response = await fetch(origin + '/api/v1' + path, {
    method, headers: requestHeaders,
    body: typeof body === 'string' ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  return { status: response.status, data: await response.json(), cookie: response.headers.get('Set-Cookie') };
}

function entry(result) {
  assert.equal(result.status, 201);
  assert.match(result.cookie, /^__Host-olensiz=[a-f0-9]{64}; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Strict$/);
  assert.equal(result.data.answers.length, 5);
  return { id: result.data.id, answers: result.data.answers, token: result.cookie.split(';')[0] };
}

function resultFor(game, nick, skipped = false) {
  return {
    id: game.id, nick,
    rounds: game.answers.map(([id]) => ({
      id, guesses: skipped ? Array(stepCount('normal')).fill(null) : [id], elapsedMs: 0, reactionMs: null,
    })),
  };
}

const landing = await fetch(origin + '/');
assert.equal(landing.status, 200);
assert.match(landing.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/);
const html = await landing.text();
const assetPath = html.match(/src="(\/r\/[a-f0-9]+\/src\/main\.js)"/)?.[1];
assert(assetPath, 'The shell references content-versioned modules');
const asset = await fetch(origin + assetPath);
assert.equal(asset.status, 200);
assert.match(asset.headers.get('Cache-Control'), /immutable/);
for (const path of ['/scripts/editor.html', '/worker/index.js', '/.git/config', '/data/overrides.json', '/data/catalog-curation.json']) {
  assert.equal((await fetch(origin + path)).status, 404, path);
}
assert.equal((await api('/boards?slice=random%7Cconstructor%7Cfamily')).status, 400);
assert.equal((await api('/game', { method: 'POST', body: { slice }, headers: { Origin: 'https://elsewhere.example' } })).status, 403);
assert.equal((await api('/game', { method: 'POST', body: '{}' + ' '.repeat(9000) })).status, 413);
assert.equal((await api('/game', { method: 'POST', body: { slice }, headers: { 'Content-Type': 'text/plain' } })).status, 415);

const a = entry(await api('/game', { method: 'POST', body: { slice } }));
const b = entry(await api('/game', { method: 'POST', body: { slice: globalSlice } }));
const score = (game, body) => api('/score', { method: 'POST', body, token: game.token });
const boards = (token, s = slice) => api('/boards?' + new URLSearchParams({ slice: s }), { token });
const a2 = entry(await api('/game', { method: 'POST', body: { slice }, token: a.token }));
const zero = entry(await api('/game', { method: 'POST', body: { slice } }));
const zeroResult = await api('/score', { method: 'POST', body: resultFor(zero, 'No score', true), token: zero.token });
assert.equal(zeroResult.data.saved, false);
assert.equal(zeroResult.data.reason, 'zero-score');
await api('/me', { method: 'DELETE', token: zero.token });
const early = await api('/score', { method: 'POST', body: resultFor(a, 'Early'), token: a.token });
assert.equal(early.status, 429);
assert.equal(early.data.error, 'game-too-fast');
await new Promise(resolve => setTimeout(resolve, 10100));
const nick = 'Local ' + a.id.slice(0, 8);
const result = resultFor(a, nick);
try {
  assert.equal((await score(b, result)).status, 404);
  assert.equal((await score(a, { ...result, nick: '<script>' })).status, 400);
  assert.equal((await score(a, { ...result, nick: 'b1tch' })).status, 400);
  const invalid = structuredClone(result);
  invalid.rounds[0].id = a.answers[1][0];
  assert.equal((await score(a, invalid)).status, 400);
  invalid.rounds[0].id = a.answers[0][0];
  invalid.rounds[0].elapsedMs = 360000;
  assert.equal((await score(a, invalid)).status, 400);
  invalid.rounds[0].elapsedMs = 0;
  invalid.rounds[0].guesses = [null];
  assert.equal((await score(a, invalid)).status, 400);

  // Negative cases deliberately consume limiter budget. Let the real window
  // reset; do not disable production guards for the acceptance suite.
  await new Promise(resolve => setTimeout(resolve, 61000));
  const saved = await score(a, { ...result, score: MAX_GAME_SCORE * 100 });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.score, 9000);
  const blocked = await score(a2, resultFor(a2, 'Too soon'));
  assert.equal(blocked.status, 429);
  assert.equal(blocked.data.error, 'rate-limited');
  const concurrent = await Promise.all(Array.from({length: 4}, () => score(a, result)));
  assert(concurrent.every(r => r.status === 200 && r.data.nick === nick));
  const retry = await score(a, { ...result, nick: 'Other Player' });
  assert.equal(retry.data.nick, nick);
  assert.equal((await score(b, resultFor(b, ''))).status, 200);

  const mine = (await boards(a.token)).data;
  assert.equal(mine.allTime.find(r => r.nick === nick).me, true);
  assert.equal(mine.today.find(r => r.nick === nick).score, 9000);
  assert.equal(mine.global.some(r => r.slice === globalSlice), true);

  const echoed = (await boards(b.token)).data;
  assert.equal(echoed.allTime.find(r => r.nick === nick).me, false);
  assert.equal(JSON.stringify(echoed).includes(a.token), false);

  const deleted = await api('/me', { method: 'DELETE', token: a.token });
  assert.equal(deleted.status, 200);
  assert.match(deleted.cookie, /Max-Age=0/);
  const remaining = (await boards(b.token)).data;
  for (const kind of ['allTime', 'today', 'global']) assert.equal(remaining[kind].some(r => r.nick === nick), false);
  assert.equal(remaining.global.some(r => r.me === true), true);
  assert.equal((await score(a, result)).status, 404);
} finally {
  for (const token of [a.token, b.token]) await api('/me', { method: 'DELETE', token }).catch(() => {});
}
console.log('Cloudflare acceptance: assets, origins, body limits, player isolation, scoring, replay, all three boards, deletion.');
