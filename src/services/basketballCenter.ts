/** Lectura de un partido de la NBA en ESPN: tiros con su ubicación real, marcador por cuartos, jugadores e historial. Sin valores inventados. */

export type Pair<T> = [home: T, away: T];

export interface CourtShot {
  id: string;
  period: number;
  clock: string;
  /** 0: local. 1: visitante. */
  side: 0 | 1;
  /** Pies desde la línea lateral (0-50) y desde el aro hacia la mitad de la cancha. */
  x: number;
  y: number;
  made: boolean;
  three: boolean;
  player: string;
  meters: number | null;
  score: Pair<number>;
}

export interface BoxPlayer {
  id: string;
  name: string;
  number: string;
  starter: boolean;
  minutes: number;
  points: number;
  rebounds: number;
  assists: number;
  turnovers: number;
  steals: number;
  blocks: number;
  /** Anotados e intentados, como los publica ESPN: "5-10". */
  shots: string;
  threes: string;
  freeThrows: string;
}

export interface TeamStat { label: string; values: Pair<number>; unit: string }
export interface SeasonLeader { label: string; player: string; number: string; value: string }
export interface FormGame { id: string; date: string; won: boolean; opponent: string; atHome: boolean; scored: number; allowed: number }
export interface SeriesGame { id: string; date: string; /** El local de aquel partido es el local de hoy. */ sameHome: boolean; score: Pair<number> }
export interface Absence { player: string; out: boolean }

export interface BasketballCenter {
  state: 'pre' | 'in' | 'post';
  /** Puntos de cada periodo jugado; del quinto en adelante son tiempos extra. */
  periods: Pair<number[]>;
  shots: CourtShot[];
  /** Segundo de juego y ventaja del local después de cada cambio en el marcador. */
  leads: [second: number, homeLead: number][];
  stats: TeamStat[];
  players: Pair<BoxPlayer[]>;
  leaders: Pair<SeasonLeader[]>;
  form: Pair<FormGame[]>;
  series: SeriesGame[];
  absences: Pair<Absence[]>;
}

const STATS: [key: string, label: string, unit: string][] = [
  ['fieldGoalPct', 'Tiros de campo', '%'], ['threePointFieldGoalPct', 'Triples', '%'], ['freeThrowPct', 'Tiros libres', '%'],
  ['totalRebounds', 'Rebotes', ''], ['assists', 'Asistencias', ''], ['steals', 'Robos', ''], ['blocks', 'Tapones', ''],
  ['turnovers', 'Balones perdidos', ''], ['pointsInPaint', 'Puntos en la pintura', '']
];
const LEADERS: Record<string, string> = { pointsPerGame: 'Puntos', reboundsPerGame: 'Rebotes', assistsPerGame: 'Asistencias' };

const list = (value: any): any[] => (Array.isArray(value) ? value : []);
/** En el último minuto ESPN manda «59.1»: se muestra «0:59». */
export const readableClock = (clock: string): string => (/^\d+(\.\d+)?$/.test(clock) ? `0:${String(Math.floor(Number(clock))).padStart(2, '0')}` : clock);
const seconds = (clock: string): number => {
  const [a, b] = clock.split(':');
  return b === undefined ? Number(a) || 0 : (Number(a) || 0) * 60 + (Number(b) || 0);
};
/** Segundos jugados al terminar un periodo: cuartos de 12 minutos y tiempos extra de 5. */
export const periodEnd = (period: number): number => (period <= 4 ? period * 720 : 2880 + (period - 4) * 300);

export function parseBasketballCenter(summary: any): BasketballCenter {
  const header = summary?.header?.competitions?.[0];
  const eventId = String(summary?.header?.id || header?.id || '');
  const sides = (['home', 'away'] as const).map((key) => list(header?.competitors).find((c) => c?.homeAway === key));
  if (!sides[0]?.team?.id || !sides[1]?.team?.id) throw new Error('Partido sin equipos');
  const ids = sides.map((c) => String(c.team.id));
  const pair = <T,>(read: (id: string, index: 0 | 1) => T): Pair<T> => [read(ids[0], 0), read(ids[1], 1)];
  const ofTeam = (source: any, id: string) => list(source).find((entry) => String(entry?.team?.id) === id);
  const rawState = header?.status?.type?.state;
  const state = rawState === 'in' || rawState === 'post' ? rawState : 'pre';

  const names = new Map<string, string>();
  const players = pair((id) =>
    list(list(ofTeam(summary?.boxscore?.players, id)?.statistics)[0]?.athletes).flatMap((entry): BoxPlayer[] => {
      const keys = list(list(ofTeam(summary?.boxscore?.players, id)?.statistics)[0]?.names);
      const stats = list(entry?.stats);
      const read = (name: string) => String(stats[keys.indexOf(name)] ?? '');
      const athlete = entry?.athlete;
      if (!athlete?.id) return [];
      names.set(String(athlete.id), athlete.shortName || athlete.displayName);
      const minutes = parseInt(read('MIN'), 10);
      if (!minutes) return [];
      const num = (name: string) => parseInt(read(name), 10) || 0;
      return [{
        id: String(athlete.id), name: athlete.displayName, number: String(athlete.jersey || ''), starter: Boolean(entry.starter),
        minutes, points: num('PTS'), rebounds: num('REB'), assists: num('AST'), turnovers: num('TO'), steals: num('STL'), blocks: num('BLK'),
        shots: read('FG'), threes: read('3PT'), freeThrows: read('FT')
      }];
    }).sort((a, b) => b.points - a.points || b.minutes - a.minutes)
  );

  const shots: CourtShot[] = [];
  const leads: BasketballCenter['leads'] = [];
  for (const play of list(summary?.plays)) {
    const period = Number(play?.period?.number) || 0;
    const clock = String(play?.clock?.displayValue || '');
    const home = Number(play?.homeScore);
    const away = Number(play?.awayScore);
    if (!period || !Number.isFinite(home) || !Number.isFinite(away)) continue;
    if (play.scoringPlay && home - away !== (leads.at(-1)?.[1] ?? 0)) leads.push([Math.round(periodEnd(period) - seconds(clock)), home - away]);

    const text = String(play.text || '');
    const { x, y } = play.coordinate || {};
    const side = ids.indexOf(String(play.team?.id));
    // ESPN marca los tiros libres y lo que no tiene ubicación con coordenadas imposibles.
    if (!play.shootingPlay || side < 0 || /free throw/i.test(text) || !(x >= 0 && x <= 50) || !(y >= -6 && y <= 90)) continue;
    const feet = Number(text.match(/(\d+)-foot/)?.[1]);
    shots.push({
      id: String(play.id), period, clock: readableClock(clock), side: side as 0 | 1, x, y, made: Boolean(play.scoringPlay),
      three: Number(play.pointsAttempted) === 3 || /three point/i.test(text),
      player: names.get(String(play.participants?.[0]?.athlete?.id)) || '',
      meters: feet ? Math.round(feet * 3.048) / 10 : null, score: [home, away]
    });
  }

  const teamStats = pair((id) => new Map(list(ofTeam(summary?.boxscore?.teams, id)?.statistics).map((s) => [s?.name, parseFloat(s?.displayValue)])));
  const stats = state === 'pre' ? [] : STATS.flatMap(([key, label, unit]): TeamStat[] => {
    const values = teamStats.map((m) => m.get(key)) as Pair<number>;
    return values.every(Number.isFinite) ? [{ label, unit, values }] : [];
  });

  const startsAt = Date.parse(header?.date || '') || Infinity;
  const seen = new Set<string>();
  const series = list(summary?.seasonseries).flatMap((s) => list(s?.events)).flatMap((ev): SeriesGame[] => {
    const id = String(ev?.id || '');
    const host = list(ev?.competitors).find((c) => c?.homeAway === 'home');
    const guest = list(ev?.competitors).find((c) => c?.homeAway === 'away');
    const score: Pair<number> = [parseInt(host?.score, 10), parseInt(guest?.score, 10)];
    if (!id || id === eventId || seen.has(id) || ev?.statusType?.completed !== true || !(Date.parse(ev.date) < startsAt)) return [];
    if (!score.every(Number.isFinite) || !ids.includes(String(host?.team?.id)) || !ids.includes(String(guest?.team?.id))) return [];
    seen.add(id);
    return [{ id, date: ev.date, sameHome: String(host.team.id) === ids[0], score }];
  }).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));

  return {
    state,
    periods: [0, 1].map((i) => list(sides[i].linescores).map((l) => parseInt(l?.displayValue ?? l?.value, 10) || 0)) as Pair<number[]>,
    shots,
    leads,
    stats,
    players: state === 'pre' ? [[], []] : players,
    leaders: pair((id) => list(ofTeam(summary?.leaders, id)?.leaders).flatMap((l): SeasonLeader[] => {
      const top = list(l?.leaders)[0];
      return LEADERS[l?.name] && top?.athlete?.displayName
        ? [{ label: LEADERS[l.name], player: top.athlete.displayName, number: String(top.athlete.jersey || ''), value: String(top.displayValue || '') }]
        : [];
    })),
    form: pair((id) => list(ofTeam(summary?.lastFiveGames, id)?.events).flatMap((g): FormGame[] => {
      const atHome = String(g?.homeTeamId) === id;
      const [scored, allowed] = (atHome ? [g?.homeTeamScore, g?.awayTeamScore] : [g?.awayTeamScore, g?.homeTeamScore]).map(Number);
      return g?.opponent?.displayName && Number.isFinite(scored) && Number.isFinite(allowed)
        ? [{ id: String(g.id), date: g.gameDate, won: scored > allowed, opponent: g.opponent.displayName, atHome, scored, allowed }]
        : [];
    }).sort((a, b) => Date.parse(b.date) - Date.parse(a.date))),
    series,
    absences: pair((id) => list(ofTeam(summary?.injuries, id)?.injuries).flatMap((i): Absence[] =>
      i?.athlete?.displayName ? [{ player: i.athlete.displayName, out: i.status === 'Out' }] : []))
  };
}
