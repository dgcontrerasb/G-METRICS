import type { NBAMatchFixture } from '../../types';
import type { LeagueInfo } from '../soccer/shared';

const LOGO = 'https://a.espncdn.com/i/teamlogos/leagues/500/';
const COLLEGE = 'https://a.espncdn.com/redesign/assets/img/icons/NCAASports_';

/** Torneos en el orden en que se muestran. */
const LEAGUES: Record<string, { name: string; logo?: string }> = {
  NBA: { name: 'NBA', logo: `${LOGO}nba.png` },
  WNBA: { name: 'WNBA', logo: `${LOGO}wnba.png` },
  'FIBA Internacional': { name: 'FIBA Internacional' },
  'NCAA Baloncesto': { name: 'Universitario masculino', logo: `${COLLEGE}MensBasketball.png` },
  'NCAA Femenil': { name: 'Universitario femenino', logo: `${COLLEGE}WomensBasketball.png` }
};
const ORDER = Object.keys(LEAGUES);

export interface BasketLeagueBlock { key: string; league: LeagueInfo; fixtures: NBAMatchFixture[] }

/** Identifica el torneo; el menú y el filtro usan la misma clave. */
export const basketLeagueKey = (f: NBAMatchFixture): string => f.league?.name || 'NBA';

export function basketLeague(f: NBAMatchFixture): LeagueInfo {
  const key = basketLeagueKey(f);
  return { country: f.league?.country || '', ...(LEAGUES[key] || { name: key }) };
}

const STATE = { IN_PLAY: 0, SCHEDULED: 1, FINISHED: 2 };

/** Un bloque por torneo; dentro, primero lo que se está jugando y al final lo terminado. */
export function groupByBasketLeague(fixtures: NBAMatchFixture[]): BasketLeagueBlock[] {
  const blocks = new Map<string, BasketLeagueBlock>();
  for (const f of fixtures) {
    const key = basketLeagueKey(f);
    if (!blocks.has(key)) blocks.set(key, { key, league: basketLeague(f), fixtures: [] });
    blocks.get(key)!.fixtures.push(f);
  }
  const rank = (key: string) => (ORDER.includes(key) ? ORDER.indexOf(key) : ORDER.length);
  const list = [...blocks.values()].sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key, 'es'));
  list.forEach((b) => b.fixtures.sort((x, y) => STATE[x.status] - STATE[y.status] || x.time.localeCompare(y.time)));
  return list;
}
