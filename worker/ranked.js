import { MODES, ROUNDS, roundScore } from '../src/scoring.js';
import { levelPool } from '../src/catalog-filter.js';
import catalog from '../.build/ranked-catalog.json';

const trackIds = new Set(catalog.tracks.map(({ id }) => id));
const integerBetween = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

export function filtersFor(slice) {
  if (typeof slice !== 'string' || slice.length > 130) return null;
  const [category, difficulty, age, extra] = slice.split('|');
  if (extra !== undefined || !Object.hasOwn(MODES, difficulty)
    || !['family', '18plus', 'both'].includes(age)) return null;
  const genres = category === 'random' ? [] : category.startsWith('g:') ? category.slice(2).split('+') : [''];
  if (genres.some((genre) => !catalog.genres.includes(genre))) return null;
  if (genres.join('+') !== [...new Set(genres)].sort().join('+')) return null;
  return { age, difficulty, genres };
}

function randomOrder(pool, seen) {
  const ranks = crypto.getRandomValues(new Uint32Array(pool.length));
  return pool.map(({ id }, i) => ({ id, rank: ranks[i] }))
    .sort((a, b) => Number(seen.has(a.id)) - Number(seen.has(b.id)) || a.rank - b.rank)
    .map(({ id }) => id);
}

export function selectAnswers(filters, seen) {
  const pools = Array.from({ length: ROUNDS }, (_, i) => randomOrder(levelPool(catalog.tracks, catalog, i + 1, filters), seen));
  const primary = Array(ROUNDS);
  const assigned = new Map();
  // Augment the matching when two levels compete for a scarce track.
  function assign(level, visited) {
    for (const id of pools[level]) {
      if (visited.has(id)) continue;
      visited.add(id);
      const other = assigned.get(id);
      if (other === undefined || assign(other, visited)) {
        assigned.set(id, level);
        primary[level] = id;
        return true;
      }
    }
    return false;
  }
  if (!pools.every((_, level) => assign(level, new Set()))) return null;

  const choices = primary.map((id) => [id]);
  const spareOrder = pools.map((_, i) => i).sort((a, b) => pools[a].length - pools[b].length);
  for (let spare = 0; spare < 6; spare++) {
    for (const level of spareOrder) {
      const id = pools[level].find((candidate) => !assigned.has(candidate));
      if (!id) continue;
      choices[level].push(id);
      assigned.set(id, level);
    }
  }
  return choices;
}

// Guesses determine correctness and the step. Client times can affect the
// bonus, but a submission must also fit the elapsed time observed by the server.
export function scoreProof(rounds, answers, mode, availableMs) {
  if (!Array.isArray(rounds) || rounds.length !== ROUNDS) return null;
  const maxSteps = MODES[mode].stepMs.length;
  const seen = new Set();
  let total = 0;
  let spent = 0;
  for (const [index, round] of rounds.entries()) {
    const { id, guesses, reactionMs, elapsedMs } = round ?? {};
    if (!answers[index].includes(id) || seen.has(id)
      || !Array.isArray(guesses) || !integerBetween(guesses.length, 1, maxSteps)
      || !Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs > 7_200_000
      || (reactionMs !== null && (!Number.isFinite(reactionMs) || reactionMs < 0 || reactionMs > elapsedMs))) return null;
    seen.add(id);
    const tried = guesses.filter((guess) => guess !== null);
    if (new Set(tried).size !== tried.length || tried.some((guess) =>
      typeof guess !== 'string' || !trackIds.has(guess))) return null;
    const stepIndex = guesses.length - 1;
    const solved = guesses.at(-1) === id;
    if (guesses.slice(0, -1).includes(id) || (!solved && guesses.length !== maxSteps)) return null;
    const bonusVoid = guesses.slice(0, -1).some((guess) => guess !== null);
    spent += elapsedMs;
    total += roundScore({ solved, stepIndex, bonusVoid, mode, timeToFirstInputMs: reactionMs }).total;
  }
  return spent <= availableMs + 50 ? total : null;
}
