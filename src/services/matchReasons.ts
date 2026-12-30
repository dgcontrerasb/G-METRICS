import type { MatchAnalysis, MatchFixture, NBAAnalysis, NBAMatchFixture } from '../types';
import type { BasketballCenter } from './basketballCenter';
import { gameTeamName, isFinishedGame, isNBA } from './basketballTopics';
import type { MatchHistory, RecentMatch } from './matchHistory';
import { buildMatchPicks, teamName } from './soccerTopics';

/** Las razones de cada pronóstico, sacadas solo de datos reales. Las usan el detalle y la entrada. */

/** Cruces anteriores que ganó un equipo. */
export const winsOf = (h: MatchHistory, id: string): number =>
  h.headToHead.filter((m) => m.homeScore !== m.awayScore && (m.homeScore > m.awayScore ? m.home.id : m.away.id) === id).length;

export const recentWins = (list: RecentMatch[]): number => list.filter((m) => m.result === 'W').length;

export function soccerReasons(f: MatchFixture, a: MatchAnalysis, h: MatchHistory | null | undefined): string[] {
  const out: string[] = [];
  const home = teamName(f, 'home');
  const away = teamName(f, 'away');
  const n = h?.headToHead.length || 0;
  if (h && n > 1) {
    const aboutGoals = /goles|marca|gol /i.test(buildMatchPicks(f, a).picks.rec.label);
    if (aboutGoals) {
      const goals = h.headToHead.reduce((s, m) => s + m.homeScore + m.awayScore, 0);
      out.push(`Hubo ${(goals / n).toFixed(1)} goles por partido en sus últimos ${n} enfrentamientos.`);
    } else {
      out.push(`Últimos ${n} enfrentamientos: ${home} ganó ${winsOf(h, h.homeId)}, ${away} ganó ${winsOf(h, h.awayId)}.`);
    }
  }
  if (h && h.homeRecent.length >= 3 && h.awayRecent.length >= 3) {
    out.push(`${home} ganó ${recentWins(h.homeRecent)} de sus últimos ${h.homeRecent.length} y ${away} ganó ${recentWins(h.awayRecent)} de ${h.awayRecent.length}.`);
  }
  out.push(`Se esperan ${a.dixonColes.totalXG.toFixed(1)} goles en el partido.`);
  return out;
}

/** Ganados y perdidos antes del partido; null si no se conocen o si ya podrían incluir este resultado. */
export const seasonRecord = (f: NBAMatchFixture, side: 'home' | 'away'): string | null => {
  const { wins, losses } = side === 'home' ? f.homeTeam : f.awayTeam;
  return wins + losses > 0 && (!isFinishedGame(f) || f.preMatchSnapshot) ? `${wins} ganados y ${losses} perdidos` : null;
};

export const expectedScore = (a: NBAAnalysis): [home: number, away: number] =>
  [Math.round(a.preMatchHomeScore ?? a.projectedHomeScore), Math.round(a.preMatchAwayScore ?? a.projectedAwayScore)];

/** Partidos de esta temporada que ganó el local de hoy. */
export const seriesWins = (c: BasketballCenter): number => c.series.filter((g) => (g.score[0] > g.score[1]) === g.sameHome).length;

export function basketballReasons(f: NBAMatchFixture, a: NBAAnalysis, center: BasketballCenter | null | undefined, homeFavorite: boolean): string[] {
  const home = gameTeamName(f, 'home');
  const away = gameTeamName(f, 'away');
  const out: string[] = [];
  if (isNBA(f)) {
    const [h, v] = expectedScore(a);
    out.push(`Marcador esperado: ${home} ${h}, ${away} ${v}.`);
  }
  const records = [seasonRecord(f, 'home'), seasonRecord(f, 'away')];
  if (records[0] && records[1]) out.push(`Esta temporada, ${home} lleva ${records[0]}; ${away}, ${records[1]}.`);
  if (center?.series.length) {
    const total = center.series.length;
    const wins = seriesWins(center);
    const result = wins * 2 === total ? `cada uno ganó ${wins}` : wins * 2 > total ? `${home} ganó ${wins}` : `${away} ganó ${total - wins}`;
    out.push(`Esta temporada ya jugaron ${total === 1 ? 'una vez' : `${total} veces`}: ${result}.`);
  }
  const missing = center?.state === 'pre' ? center.absences[homeFavorite ? 0 : 1].filter((x) => x.out).length : 0;
  if (missing) out.push(`${homeFavorite ? home : away} tiene ${missing === 1 ? 'una baja' : `${missing} bajas`} por lesión.`);
  return out;
}
