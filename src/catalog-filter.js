export const DEFAULT_LEVEL_TIERS = { 1: [1], 2: [1, 2], 3: [2, 3], 4: [3, 4], 5: [4, 5] };

export function trackMatches(track, filters) {
  if (filters.age === 'family' && track.age !== 'family') return false;
  if (filters.age === '18plus' && track.age !== '18plus') return false;
  return !filters.genres?.length || (track.genres || []).some((g) => filters.genres.includes(g));
}

export function levelPool(tracks, catalog, level, filters) {
  const normalTiers = catalog.levelTiers || DEFAULT_LEVEL_TIERS;
  const expert = filters.difficulty === 'expert';
  const tiers = (expert ? catalog.levelTiersExpert || normalTiers : normalTiers)[level] || [];
  return tracks.filter((track) => trackMatches(track, filters) &&
    (tiers.includes(track.tier) || (expert && level >= 4 && track.genres?.includes('underground'))));
}
