/** Normaliza IDs quitando prefijos como `nba-espn-`, `espn-`, etc. */
export function normalizeMatchId(rawId?: string | number | null): string {
  if (rawId === undefined || rawId === null) return '';
  return String(rawId)
    .trim()
    .replace(/^nba-espn-/i, '')
    .replace(/^espn-/i, '')
    .replace(/^soccer-espn-/i, '')
    .trim();
}
