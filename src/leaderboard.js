import { CONFIG } from './config.js';
import { sanitizeNick, hasProfanity } from './nick.js';

export { sanitizeNick, hasProfanity };
export const enabled = () => Boolean(CONFIG.LEADERBOARD_ENDPOINT);

async function api(path, { method = 'GET', body, timeout = 5000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(CONFIG.LEADERBOARD_ENDPOINT + path, {
      method, signal: controller.signal, credentials: 'same-origin', cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    if (!res.ok || data?.ok !== true) {
      const err = new Error(data?.error || 'temporary');
      err.retryAfterMs = data?.retryAfterMs;
      throw err;
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export function fetchBoards(slice, limit = CONFIG.LEADERBOARD_PREVIEW_N) {
  return api('/boards?' + new URLSearchParams({ slice, limit }));
}

export function openGame(slice) {
  const request = () => api('/game', { method: 'POST', body: { slice }, timeout: 3500 });
  // Serialize the first cookie write and deletion across tabs when supported.
  return navigator.locks ? navigator.locks.request('olensiz-profile', request) : request();
}

// One request per game while pending; successful responses survive UI rerenders.
const publications = new Map();
export function submitScore(id, rawNick, rounds) {
  if (publications.has(id)) return publications.get(id);
  const nick = sanitizeNick(rawNick);
  if (nick && hasProfanity(nick)) throw new Error('nick-bad');
  const request = api('/score', { method: 'POST', body: { id, nick, rounds } });
  publications.set(id, request);
  request.then(() => {
    if (publications.size > 20) publications.delete(publications.keys().next().value);
  }, () => { if (publications.get(id) === request) publications.delete(id); });
  return request;
}

export function deleteProfile() {
  const request = () => api('/me', { method: 'DELETE' });
  return navigator.locks ? navigator.locks.request('olensiz-profile', request) : request();
}

/* ------------------------------------------------------------------ */
/* Снимки таблиц на время вкладки                                       */
/* ------------------------------------------------------------------ */

const boardSnapshots = new Map();
let globalSnapshot = null;

export function cachedBoards(slice) {
  const own = boardSnapshots.get(slice);
  return own ? { ...own, global: globalSnapshot } : null;
}

export function saveBoards(slice, boards) {
  boardSnapshots.delete(slice);
  boardSnapshots.set(slice, boards);
  globalSnapshot = boards.global;
  if (boardSnapshots.size > 12) boardSnapshots.delete(boardSnapshots.keys().next().value);
}

export function clearBoards() {
  boardSnapshots.clear();
  globalSnapshot = null;
}

/* ------------------------------------------------------------------ */
/* Имя игрока (блок H3)                                                */
/* ------------------------------------------------------------------ */

export function savedNick() {
  try {
    return sanitizeNick(localStorage.getItem(CONFIG.NICK_KEY) || '');
  } catch {
    return '';
  }
}

export function rememberNick(nick) {
  try {
    localStorage.setItem(CONFIG.NICK_KEY, sanitizeNick(nick));
  } catch {
    /* приватный режим */
  }
}
