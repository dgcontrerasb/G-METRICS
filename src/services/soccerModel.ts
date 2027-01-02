import type { MatchFixture } from '../types';

/**
 * Cálculo de los pronósticos de fútbol con datos reales.
 * 1. Con cuotas de ganador y de goles, manda la cuota sin la ganancia de la casa: es el dato que mejor acierta.
 * 2. Sin cuotas (ligas menores), se deduce de los goles de cada equipo frente a lo normal de su liga.
 * 3. Sin cuotas ni historial, no se recomienda nada.
 * Los números fijos de este archivo salen de `scripts/calculo-futbol.ts`.
 */

/** Resultado de un partido, lo único que necesita el historial. */
export interface PlayedMatch {
  t: number;
  league: string;
  home: string;
  away: string;
  goals: [home: number, away: number];
  /** null cuando no se publicaron estadísticas. */
  corners: number | null;
  cards: number | null;
}

/** Sumas por equipo y por liga. Lo reciente pesa más: cada 120 días el peso se reduce a la mitad. */
export interface SoccerHistory {
  /** Último día ya sumado, AAAA-MM-DD. */
  through: string;
  /** peso, goles a favor, esperados a favor, en contra, esperados en contra, peso con estadísticas, córners y tarjetas del partido. */
  teams: Record<string, number[]>;
  /** peso, goles local, goles visita, gana local, empate, más de 1.5, 2.5 y 3.5, ambos marcan, peso con estadísticas, córners, más de 7.5 a 10.5, tarjetas, más de 3.5 y 4.5. */
  leagues: Record<string, number[]>;
}

/** Lo que se sabe de un partido antes de empezar. */
export interface SoccerBasis {
  /** Goles esperados según el historial; null si alguno de los dos tiene muy pocos partidos. */
  goals: [home: number, away: number] | null;
  corners: number | null;
  cards: number | null;
  /** La liga publica estadísticas. */
  hasStats: boolean;
  /** Lo normal en la liga, de 0 a 1. */
  normal: Record<string, number>;
  /** Promedios de la liga, o generales si la liga tiene pocos datos. */
  league: { goals: [number, number]; corners: number; cards: number };
}

const HALF_LIFE = 120 * 86_400_000;
const EPOCH = Date.parse('2026-07-01T00:00:00Z');
const weightAt = (t: number) => 2 ** ((t - EPOCH) / HALF_LIFE);

const L = { w: 0, hg: 1, ag: 2, home: 3, draw: 4, g15: 5, g25: 6, g35: 7, btts: 8, sw: 9, corners: 10, c75: 11, c85: 12, c95: 13, c105: 14, cards: 15, k35: 16, k45: 17 } as const;
const L_SIZE = 18;
const T_SIZE = 8;
/** Suma de todas las ligas: sirve de referencia cuando una liga tiene pocos partidos. */
const ALL = '*';

/** Cuánto pesan el promedio general en la liga y el de la liga en el equipo, en partidos. */
const LEAGUE_PRIOR = 30;
const TEAM_PRIOR = 8;
const MIN_TEAM = 3;
const MIN_STATS = 3;
/** Ajustados con partidos reales: qué parte de la diferencia observada se mantiene en el partido siguiente. */
export const FIT = { diff: 1, total: 0.4, league: 1, corners: 0.3, cards: 0.7, cornersSpread: 200, cardsSpread: 200 };

export const emptyHistory = (): SoccerHistory => ({ through: '', teams: {}, leagues: {} });

const mean = (own: number, ownWeight: number, prior: number, strength: number) => (own + prior * strength) / (ownWeight + strength);

function leagueNormals(h: SoccerHistory, league: string, now: number) {
  const k = weightAt(now);
  const all = h.leagues[ALL];
  const own = h.leagues[league] || [];
  const at = (i: number, weight: number) => {
    const general = all?.[weight] ? all[i] / all[weight] : 0;
    return mean((own[i] || 0) / k, (own[weight] || 0) / k, general, LEAGUE_PRIOR);
  };
  const g = (i: number) => at(i, L.w);
  const s = (i: number) => at(i, L.sw);
  const [home, draw] = [g(L.home), g(L.draw)];
  return {
    league: { goals: [g(L.hg), g(L.ag)] as [number, number], corners: s(L.corners), cards: s(L.cards) },
    normal: {
      win_home: home, win_away: 1 - home - draw, dc_1x: home + draw, dc_x2: 1 - home, btts_yes: g(L.btts),
      'goals_over1.5': g(L.g15), 'goals_over2.5': g(L.g25), 'goals_over3.5': g(L.g35),
      'corners_over7.5': s(L.c75), 'corners_over8.5': s(L.c85), 'corners_over9.5': s(L.c95), 'corners_over10.5': s(L.c105),
      'cards_over3.5': s(L.k35), 'cards_over4.5': s(L.k45)
    } as Record<string, number>,
    hasStats: (own[L.sw] || 0) / k >= 15
  };
}

/** Suma un partido terminado. Hay que pasarlos del más antiguo al más reciente. */
export function addMatch(h: SoccerHistory, m: PlayedMatch): void {
  const w = weightAt(m.t);
  const [hg, ag] = m.goals;
  const total = hg + ag;
  const known = h.leagues[ALL]?.[L.w] ? leagueNormals(h, m.league, m.t).league.goals : ([1.5, 1.2] as [number, number]);
  const stats = m.corners !== null && m.cards !== null;
  const team = (id: string, gf: number, ga: number, xf: number, xa: number) => {
    const row = (h.teams[`${m.league}:${id}`] ||= Array(T_SIZE).fill(0));
    [1, gf, xf, ga, xa, stats ? 1 : 0, stats ? m.corners! : 0, stats ? m.cards! : 0].forEach((v, i) => { row[i] += v * w; });
  };
  team(m.home, hg, ag, known[0], known[1]);
  team(m.away, ag, hg, known[1], known[0]);
  const c = m.corners ?? 0;
  const k = m.cards ?? 0;
  const values = [1, hg, ag, hg > ag, hg === ag, total > 1, total > 2, total > 3, hg > 0 && ag > 0,
    ...(stats ? [1, c, c > 7, c > 8, c > 9, c > 10, k, k > 3, k > 4] : Array(9).fill(0))].map(Number);
  for (const key of [m.league, ALL]) {
    const row = (h.leagues[key] ||= Array(L_SIZE).fill(0));
    values.forEach((v, i) => { row[i] += v * w; });
  }
}

const round = (x: number) => Math.round(x * 1000) / 1000;

export function basisOf(h: SoccerHistory, league: string, home: string, away: string, now: number): SoccerBasis | undefined {
  if (!h.leagues[ALL]) return undefined;
  const k = weightAt(now);
  const { normal, league: avg, hasStats } = leagueNormals(h, league, now);
  for (const key of Object.keys(normal)) normal[key] = round(normal[key]);
  const H = h.teams[`${league}:${home}`];
  const A = h.teams[`${league}:${away}`];
  const basis: SoccerBasis = { goals: null, corners: null, cards: null, hasStats, normal, league: avg };
  if (!H || !A) return basis;
  if (H[0] / k >= MIN_TEAM && A[0] / k >= MIN_TEAM) {
    const rate = (row: number[], got: number, expected: number) => (row[got] / k + TEAM_PRIOR) / (row[expected] / k + TEAM_PRIOR);
    const rawHome = Math.log(rate(H, 1, 2) * rate(A, 3, 4));
    const rawAway = Math.log(rate(A, 1, 2) * rate(H, 3, 4));
    const both = ((rawHome + rawAway) / 2) * FIT.total;
    const gap = ((rawHome - rawAway) / 2) * FIT.diff;
    basis.goals = [both + gap, both - gap].map((x, i) => round(Math.min(5, Math.max(0.2, avg.goals[i] * Math.exp(x))))) as [number, number];
  }
  if (hasStats && H[5] / k >= MIN_STATS && A[5] / k >= MIN_STATS) {
    const expected = (i: number, normalValue: number, keep: number) => {
      const ratio = (row: number[]) => mean(row[i] / k, row[5] / k, normalValue, TEAM_PRIOR) / normalValue;
      return round(normalValue * (ratio(H) * ratio(A)) ** keep);
    };
    basis.corners = expected(6, avg.corners, FIT.corners);
    basis.cards = expected(7, avg.cards, FIT.cards);
  }
  return basis;
}

const poisson = (mean: number, size = 16) => {
  const out = [Math.exp(-mean)];
  for (let i = 1; i < size; i++) out.push((out[i - 1] * mean) / i);
  return out;
};

function fromGoals(home: number, away: number) {
  const h = poisson(home);
  const a = poisson(away);
  const totals = Array(7).fill(0) as number[];
  let [win, draw, lose, both] = [0, 0, 0, 0];
  let [top, score] = [0, [0, 0] as [number, number]];
  h.forEach((x, i) => a.forEach((y, j) => {
    const p = x * y;
    if (i > j) win += p; else if (i === j) draw += p; else lose += p;
    if (i && j) both += p;
    totals[Math.min(6, i + j)] += p;
    if (p > top) { top = p; score = [i, j]; }
  }));
  return { win, draw, lose, both, totals, score: [score[0], score[1], top] as [number, number, number] };
}

const bisect = (low: number, high: number, tooLow: (x: number) => boolean) => {
  for (let i = 0; i < 28; i++) {
    const mid = (low + high) / 2;
    if (tooLow(mid)) low = mid; else high = mid;
  }
  return (low + high) / 2;
};

const usable = (odds: (number | undefined)[]): odds is number[] => odds.every((o) => typeof o === 'number' && Number.isFinite(o) && o > 1);

/** Más de la línea en una cantidad muy variable, como córners o tarjetas. */
function overLine(expected: number, line: number, spread: number): number {
  let p = (spread / (spread + expected)) ** spread;
  let sum = 0;
  for (let k = 0; k <= Math.floor(line); k++) {
    sum += p;
    p *= ((k + spread) / (k + 1)) * (expected / (spread + expected));
  }
  return 1 - sum;
}

export type ForecastSource = 'odds' | 'history' | 'none';

export interface SoccerChances {
  source: ForecastSource;
  /** De 0 a 1, con las mismas claves con que se guardan los pronósticos. */
  chance: Record<string, number>;
  goals: [home: number, away: number];
  totals: number[];
  /** Marcador más probable y su probabilidad. */
  score: [home: number, away: number, prob: number];
  /** Promedio de la liga cuando no hay estadísticas de los equipos. */
  corners: { expected: number; own: boolean };
  cards: { expected: number; own: boolean };
}

const GENERAL: SoccerBasis['league'] = { goals: [1.5, 1.2], corners: 9.5, cards: 4.2 };

/** En unas ligas jugar en casa pesa menos que en otras: se corrige con lo que de verdad pasa en cada una. */
function leagueResult(r: ReturnType<typeof fromGoals>, basis: SoccerBasis | undefined): number[] {
  const own = [r.win, r.draw, r.lose];
  if (!basis) return own;
  const { win_home: home, win_away: away } = basis.normal;
  const typical = fromGoals(...basis.league.goals);
  const fixed = [home / typical.win, (1 - home - away) / typical.draw, away / typical.lose].map((ratio, i) => own[i] * ratio ** FIT.league);
  const sum = fixed.reduce((s, x) => s + x, 0);
  return fixed.map((x) => x / sum);
}

export function soccerChances(basis: SoccerBasis | undefined, odds: MatchFixture['externalOdds']): SoccerChances {
  const avg = basis?.league || GENERAL;
  let goals: [number, number] = basis?.goals || avg.goals;
  let source: ForecastSource = basis?.goals ? 'history' : 'none';
  let market: number[] | null = null;
  const line = odds?.overUnder;
  const winner = [odds?.homeOdds, odds?.drawOdds, odds?.awayOdds];
  if (usable(winner)) {
    const margin = winner.reduce((s, o) => s + 1 / o, 0);
    if (margin >= 0.97 && margin <= 1.25) {
      market = winner.map((o) => 1 / o / margin);
      let total = goals[0] + goals[1];
      const sides = [odds?.overOdds, odds?.underOdds];
      const hasTotal = Boolean(line) && usable(sides);
      if (hasTotal) {
        const [o, u] = sides as number[];
        const over = 1 / o / (1 / o + 1 / u);
        total = bisect(0.5, 7, (mean) => {
          const p = poisson(mean, 20);
          const above = p.reduce((s, x, i) => s + (i > line! ? x : 0), 0);
          const exact = p.reduce((s, x, i) => s + (i === line ? x : 0), 0);
          return above / (1 - exact) < over;
        });
      }
      const share = bisect(0.03, 0.97, (s) => {
        const r = fromGoals(total * s, total * (1 - s));
        return r.win - r.lose < market![0] - market![2];
      });
      goals = [total * share, total * (1 - share)];
      // Sin línea de goles ni historial, los goles serían solo el promedio: no alcanza para recomendar.
      if (hasTotal || source === 'history') source = 'odds';
    }
  }
  const r = fromGoals(...goals);
  const [win, draw, lose] = market || leagueResult(r, basis);
  const from = (n: number) => r.totals.slice(n).reduce((s, x) => s + x, 0);
  const corners = { expected: basis?.corners ?? avg.corners, own: basis?.corners != null };
  const cards = { expected: basis?.cards ?? avg.cards, own: basis?.cards != null };
  const chance: Record<string, number> = {
    win_home: win, draw, win_away: lose, dc_1x: win + draw, dc_x2: lose + draw, btts_yes: r.both,
    'goals_over1.5': from(2), 'goals_over2.5': from(3), 'goals_over3.5': from(4)
  };
  for (const x of [7.5, 8.5, 9.5, 10.5]) chance[`corners_over${x}`] = overLine(corners.expected, x, FIT.cornersSpread);
  for (const x of [3.5, 4.5]) chance[`cards_over${x}`] = overLine(cards.expected, x, FIT.cardsSpread);
  return { source, chance, goals, totals: r.totals, score: r.score, corners, cards };
}

export interface Recommendation {
  key: string;
  line: number | null;
  prob: number;
  /** Con qué frecuencia pasa normalmente en la liga. */
  normal: number;
}

/** Ni demasiado obvio ni demasiado arriesgado, y claramente por encima de lo normal en la liga. */
export const PICK_RULE = { min: 0.7, max: 0.85, above: 0.05 };

/** «Gana o empata» casi siempre es claro y se repetiría en la mitad de los partidos: solo sale si no hay otro. */
const lastResort = (p: Recommendation) => Number(p.key.startsWith('dc_'));

/** El pronóstico en que este partido más se aparta de lo normal. null: ninguno es claro. */
export function recommend(c: SoccerChances, basis: SoccerBasis | undefined): Recommendation | null {
  if (c.source === 'none' || !basis) return null;
  const list: Recommendation[] = [];
  for (const [id, normal] of Object.entries(basis.normal)) {
    if (id.startsWith('corners') && !c.corners.own) continue;
    if (id.startsWith('cards') && !c.cards.own) continue;
    const [, key, line] = id.match(/^(.+?)(\d+\.\d)?$/) || [];
    const value = line ? Number(line) : null;
    list.push({ key, line: value, prob: c.chance[id], normal });
    if (line) list.push({ key: key.replace('over', 'under'), line: value, prob: 1 - c.chance[id], normal: 1 - normal });
    else if (key === 'btts_yes') list.push({ key: 'btts_no', line: null, prob: 1 - c.chance[id], normal: 1 - normal });
  }
  return list
    .filter((p) => p.prob >= PICK_RULE.min && p.prob <= PICK_RULE.max && p.prob - p.normal >= PICK_RULE.above)
    .sort((a, b) => lastResort(a) - lastResort(b) || b.prob - b.normal - (a.prob - a.normal))[0] || null;
}
