import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { foldKey } from '../src/normalize.js';

const file = (name) => new URL(`../data/${name}`, import.meta.url);
const read = async (name) => JSON.parse(await readFile(file(name), 'utf8'));

export function applyOverride(track, ov, genres) {
  if (!ov) return track;
  const out = { ...track, edited: true };
  if (Number.isFinite(ov.startOffset)) out.startOffset = Number(ov.startOffset);
  if (Number.isFinite(ov.tier)) out.tier = Math.min(5, Math.max(1, Math.round(ov.tier)));
  if (Array.isArray(ov.genres) && ov.genres.length) {
    const allowed = ov.genres.filter((g) => genres.includes(g));
    if (allowed.length) out.genres = allowed;
  }
  if (ov.age === 'family' || ov.age === '18plus') out.age = ov.age;
  if (out.genres.includes('memes')) out.age = '18plus';
  if (typeof ov.note === 'string' && ov.note.trim()) out.note = ov.note.trim();
  if (ov.hidden === true) out.hidden = true;
  return out;
}

function titleKey(track) {
  const title = track.title.split(/\s*\((?:feat\.|remix|acoustic|live)\b/i, 1)[0];
  return track.artistKey + ':' + foldKey(title).replaceAll(' ', '');
}

export async function curateCatalog(tracks, overrides, genres) {
  const { additions, excludeArtists, excludeTracks } = await read('catalog-curation.json');
  const excluded = new Set(excludeTracks.map(({ id }) => id));
  const excludedArtists = new Set(excludeArtists);
  const retained = tracks.filter(t => !t.needs_review && !excluded.has(t.id) && !excludedArtists.has(t.artistKey))
    .map(t => applyOverride(t, overrides[t.id], genres)).filter(t => !t.hidden);
  const ids = new Set(retained.map(({ id }) => id));
  const titles = new Set(retained.map(titleKey));
  for (const raw of additions) {
    if (ids.has(raw.id) || titles.has(titleKey(raw))) continue;
    const edited = applyOverride(raw, overrides[raw.id], genres);
    if (edited.hidden) continue;
    ids.add(edited.id);
    titles.add(titleKey(edited));
    retained.push(edited);
  }
  return retained;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const payload = await read('tracks.json');
  const overrides = await read('overrides.json');
  const before = new Set(payload.tracks.map(({ id }) => id));
  payload.tracks = await curateCatalog(payload.tracks, overrides, payload.allGenres);
  payload.generatedAt = new Date().toISOString();
  payload.source = 'iTunes artist whitelist + reviewed exact Apple Music track IDs (data/catalog-curation.json)';
  payload.note = 'Каталог включает отобранные релизы с казахским текстом и смешанные треки с казахскими партиями. Старые позиции без достаточных подтверждений частично отсеяны.';
  payload.count = payload.tracks.length;
  payload.edited = payload.tracks.filter(t => t.edited).length;
  payload.byTier = {};
  payload.byGenre = {};
  payload.byAge = {};
  for (const t of payload.tracks) {
    payload.byTier[t.tier] = (payload.byTier[t.tier] || 0) + 1;
    payload.byAge[t.age] = (payload.byAge[t.age] || 0) + 1;
    for (const genre of t.genres) payload.byGenre[genre] = (payload.byGenre[genre] || 0) + 1;
  }
  payload.genres = payload.allGenres.filter(g => (payload.byGenre[g] || 0) >= payload.genreMinTracks);
  await writeFile(file('tracks.json'), JSON.stringify(payload, null, 1) + '\n');
  const added = payload.tracks.filter(({ id }) => !before.delete(id)).length;
  console.log(`Каталог: ${payload.count} треков, +${added}, исключено ${before.size}, правок в игре ${payload.edited}`);
}
