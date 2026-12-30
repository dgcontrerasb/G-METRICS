import type { MatchFixture } from '../../types';
import { identifyCompetitionCategory } from '../../services/leagueCategorizer';

const FLAGS: Record<string, string> = {
  COLOMBIA: 'col', ENGLAND: 'eng', SPAIN: 'esp', ITALY: 'ita', GERMANY: 'ger', FRANCE: 'fra', ARGENTINA: 'arg',
  BRAZIL: 'bra', PORTUGAL: 'por', NETHERLANDS: 'ned', MEXICO: 'mex', USA: 'usa', TURKEY: 'tur', BELGIUM: 'bel',
  SAUDI_ARABIA: 'ksa', CHILE: 'chi', ECUADOR: 'ecu', URUGUAY: 'uru', PERU: 'per', PARAGUAY: 'par'
};

export function countryFlagUrl(league: Pick<MatchFixture['league'], 'name' | 'country'>): string | undefined {
  const code = FLAGS[identifyCompetitionCategory(league.name, league.country).key];
  return code ? `https://a.espncdn.com/i/teamlogos/countries/500/${code}.png` : undefined;
}

/** Dentro de cada país: primera división, copas y después las categorías menores. */
const LOWER = /championship|league one|league two|hypermotion|segunda|serie b|s[ée]rie b|2\. bundesliga|ligue 2|primera b|expansi[oó]n|liga 2/i;
const CUP = /\b(cup|copa|coppa|coupe|pokal|beker|supercopa|superliga)\b/i;

export interface LeagueBlock {
  key: string;
  league: MatchFixture['league'];
  place: string;
  fixtures: MatchFixture[];
}

/** Identifica el torneo de un partido; el menú y el filtro usan la misma clave. */
export const leagueKey = (f: MatchFixture): string =>
  `${identifyCompetitionCategory(f.league.name, f.league.country, f.homeTeam.name, f.awayTeam.name).key}|${f.league.name}`;

/** Un bloque por torneo: UEFA/CONMEBOL y selecciones, países principales, copas de Asia/África y el resto. */
export function groupByLeague(fixtures: MatchFixture[]): LeagueBlock[] {
  const blocks = new Map<string, LeagueBlock & { priority: number; division: number }>();
  for (const f of fixtures) {
    const cat = identifyCompetitionCategory(f.league.name, f.league.country, f.homeTeam.name, f.awayTeam.name);
    const key = leagueKey(f);
    const block = blocks.get(key);
    if (block) block.fixtures.push(f);
    else {
      blocks.set(key, {
        key,
        league: f.league,
        place: cat.isInternational ? 'Internacional' : cat.name,
        priority: /^(AFC|CAF|OFC|CONCACAF)\b/i.test(f.league.name) ? 49 : cat.priority,
        division: LOWER.test(f.league.name) ? 2 : CUP.test(f.league.name) ? 1 : 0,
        fixtures: [f]
      });
    }
  }
  const list = [...blocks.values()].sort(
    (a, b) => a.priority - b.priority || a.place.localeCompare(b.place, 'es') || a.division - b.division || a.league.name.localeCompare(b.league.name, 'es')
  );
  list.forEach((b) => b.fixtures.sort((x, y) => x.time.localeCompare(y.time)));
  return list;
}
