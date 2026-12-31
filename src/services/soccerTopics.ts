import type { BestMarketPick, MatchAnalysis, MatchFixture } from '../types';
import { formatCompactTeamName } from './leagueCategorizer';
import { settleLedgerPick, type LedgerFinalData } from './pickLedger';

/** Los pronósticos de un partido, agrupados por tema y en palabras sencillas, con su resultado real. */

export type TopicKey = 'rec' | 'win' | 'goals' | 'corners' | 'cards';

export const TOPICS: { key: TopicKey; name: string }[] = [
  { key: 'rec', name: 'Recomendado' },
  { key: 'win', name: 'Ganador' },
  { key: 'goals', name: 'Goles' },
  { key: 'corners', name: 'Córners' },
  { key: 'cards', name: 'Tarjetas' }
];

export interface TopicPick {
  label: string;
  prob: number;
  /** true: se cumplió. false: no se cumplió. null: aún no se puede comprobar. */
  hit: boolean | null;
}

export interface TopicOption extends TopicPick {
  short: string;
}

export interface Topic {
  question: string;
  options: TopicOption[];
  best: number;
  note: string;
  /** Probabilidad (0-100) de cada cantidad; `on` marca las que cumplen el pronóstico. */
  bars?: { label: string; prob: number; on: boolean }[];
}

export interface MatchPicks {
  picks: Record<TopicKey, TopicPick>;
  topics: Record<Exclude<TopicKey, 'rec'>, Topic>;
  list: (TopicPick & { topic: string })[];
  /** De qué trata el recomendado: «Goles», «Ganador»… */
  recKind: string;
  expectedGoals: number;
  /** Cuándo se guardó; undefined si todavía puede cambiar. */
  savedAt?: number;
}

const LIVE = new Set(['IN_PLAY', 'PAUSED', 'HALFTIME', 'EXTRA_TIME', 'PENALTY_SHOOTOUT']);
export const isLiveMatch = (f: MatchFixture): boolean => LIVE.has(f.status);
export const isFinishedMatch = (f: MatchFixture): boolean => f.status === 'FINISHED' && Boolean(f.currentScore);
export const teamName = (f: MatchFixture, side: 'home' | 'away'): string =>
  formatCompactTeamName(side === 'home' ? f.homeTeam.name : f.awayTeam.name);

/** Datos finales. Córners y tarjetas quedan en null cuando ESPN no publicó estadísticas del partido. */
export function finalDataOf(f: MatchFixture): LedgerFinalData | null {
  if (!isFinishedMatch(f) || !f.currentScore) return null;
  const h = f.liveStats?.home;
  const a = f.liveStats?.away;
  const sum = (pick: (s: NonNullable<typeof h>) => number) => (h && a ? pick(h) + pick(a) : 0);
  const corners = sum((s) => s.corners);
  const cards = sum((s) => s.yellowCards + s.redCards);
  const hasStats = corners > 0 || sum((s) => s.shots) > 0 || sum((s) => s.foulsCommitted) > 0;
  return {
    home: f.currentScore.home,
    away: f.currentScore.away,
    corners: hasStats ? corners : null,
    cards: hasStats || cards > 0 ? cards : null
  };
}

/** Un pronóstico guardado: qué se comprueba, con qué línea y con qué probabilidad. */
export type SavedOption = [key: string, line: number | null, prob: number];
interface SavedTopic {
  options: SavedOption[];
  best: number;
  /** Cantidad esperada de goles, córners o tarjetas. */
  expected?: number;
  /** Probabilidad de 0, 1, 2… goles. */
  bars?: number[];
}

/** Los pronósticos de un partido tal como quedaron antes de empezar. */
export interface SoccerForecast {
  /** Cuándo se guardó. Sin guardar todavía: undefined. */
  at?: number;
  rec: SavedOption;
  win: SavedTopic;
  goals: SavedTopic;
  corners: SavedTopic;
  cards: SavedTopic;
  btts: SavedOption;
}

const option = (key: string, line: number | null, prob: number): SavedOption => [key, line, Math.round(prob * 10) / 10];
const lineOf = (text: string): { over: boolean; line: number } => ({
  over: !/menos|under/i.test(text),
  line: parseFloat(text.match(/(\d+(?:\.\d+)?)/)?.[1] || '')
});

function recommendedOption(p: BestMarketPick, homeFav: boolean): SavedOption {
  const { over, line } = lineOf(p.label);
  const save = (key: string, value: number | null = null) => option(key, value, p.probability);
  switch (p.id) {
    case 'goals_over15': return save('goals_over', 1.5);
    case 'goals_under35': return save('goals_under', 3.5);
    case 'shots_on_target': return save('home_shots_over', 3.5);
    case 'btts_pick': return save(/:\s*no/i.test(p.label) ? 'btts_no' : 'btts_yes');
    case 'corners_best': return save(over ? 'corners_over' : 'corners_under', line);
    case 'cards_best': return save(over ? 'cards_over' : 'cards_under', line);
    case 'winner_1x2': return save(homeFav ? 'win_home' : 'win_away');
    default: return save(p.id); // dc_1x, dc_x2 y half_2h_goal
  }
}

function goalChances(matrix: number[][]): number[] | undefined {
  const totals = Array(7).fill(0) as number[];
  matrix.forEach((row, h) => row.forEach((p, a) => { totals[Math.min(6, h + a)] += p; }));
  const all = totals.reduce((x, y) => x + y, 0);
  return all > 0 ? totals.map((p) => Math.round((p / all) * 1000) / 10) : undefined;
}

/** Los pronósticos que salen del cálculo, en el formato en que se guardan. */
export function soccerForecast(a: MatchAnalysis): SoccerForecast {
  const { dixonColes: dc, goalsMarket: g, cornersMarket: c, refereeCards: r } = a;
  const withRecommended = (options: SavedOption[], text: string, prob: number, unit: string): SavedTopic => {
    const { over, line } = lineOf(text);
    if (!Number.isFinite(line)) return { options, best: 0 };
    const chosen = option(`${unit}_${over ? 'over' : 'under'}`, line, prob);
    const found = options.findIndex(([key, value]) => key === chosen[0] && value === line);
    if (found < 0) return { options: [...options.slice(0, 2), chosen], best: 2 };
    options[found] = chosen;
    return { options, best: found };
  };
  const win = [option('win_home', null, dc.pHomeWin), option('draw', null, dc.pDraw), option('win_away', null, dc.pAwayWin)];
  const winBest = win.reduce((best, o, i) => (o[2] > win[best][2] ? i : best), 0);
  const top = a.verdict?.topSafePick;
  return {
    rec: top ? recommendedOption(top, dc.pHomeWin >= dc.pAwayWin) : win[winBest],
    win: { options: win, best: winBest },
    goals: {
      options: [option('goals_over', 1.5, g.over15), option('goals_over', 2.5, g.over25), option('goals_under', 3.5, g.under35)],
      // Misma regla que ya usaba la app para su pronóstico de goles.
      best: g.over15 >= 70 || g.under35 < 75 ? 0 : 2,
      expected: Math.round(dc.totalXG * 10) / 10,
      bars: goalChances(dc.scoreMatrix)
    },
    corners: {
      ...withRecommended(
        [option('corners_over', 7.5, c.over75), option('corners_over', 8.5, c.over85), option('corners_over', 9.5, c.over95)],
        c.recommendedLine, c.recommendedProb, 'corners'
      ),
      expected: Math.round(c.expectedTotalCorners)
    },
    cards: {
      ...withRecommended(
        [option('cards_over', 3.5, r.over35CardsProb), option('cards_over', 4.5, r.over45CardsProb), option('cards_under', 5.5, r.under55CardsProb)],
        r.recommendedCardPick, r.recommendedCardProb, 'cards'
      ),
      expected: Math.round(r.expectedYellowCards)
    },
    btts: g.bttsYes >= g.bttsNo ? option('btts_yes', null, g.bttsYes) : option('btts_no', null, g.bttsNo)
  };
}

const UNITS: Record<string, string> = { goals: 'goles', corners: 'córners', cards: 'tarjetas' };

function optionText([key, line]: SavedOption, f: MatchFixture): { label: string; short: string } {
  const home = teamName(f, 'home');
  const away = teamName(f, 'away');
  const same = (text: string) => ({ label: text, short: text });
  switch (key) {
    case 'win_home': return { label: `Gana ${home}`, short: home };
    case 'win_away': return { label: `Gana ${away}`, short: away };
    case 'draw': return same('Empate');
    case 'dc_1x': return same(`${home} gana o empata`);
    case 'dc_x2': return same(`${away} gana o empata`);
    case 'half_2h_goal': return same('Gol en el segundo tiempo');
    case 'home_shots_over': return same(`${home}: más de ${line} remates al arco`);
    case 'btts_yes': return same('Ambos equipos marcan');
    case 'btts_no': return same('Algún equipo se queda sin marcar');
  }
  const [unit, side] = key.split('_');
  const short = `${side === 'over' ? 'Más' : 'Menos'} de ${line}`;
  return { label: `${short} ${UNITS[unit]}`, short };
}

/** Se cumple en la mayoría de los partidos: se muestra aparte para no inflar los aciertos de goles. */
export const EASY_KIND = 'Gol en el segundo tiempo';

/** De qué trata un pronóstico, para agrupar los aciertos. */
export const optionKind = ([key]: SavedOption): string =>
  key.startsWith('dc_') ? 'Doble oportunidad'
    : key.startsWith('btts') ? 'Ambos equipos marcan'
    : key.startsWith('corners') ? 'Córners'
    : key.startsWith('cards') ? 'Tarjetas'
    : key === 'home_shots_over' ? 'Remates al arco'
    : key === 'half_2h_goal' ? EASY_KIND
    : key.startsWith('goals') ? 'Goles' : 'Ganador';

/** true o false según el resultado real; null mientras no se pueda comprobar. */
function settleOption([key, line]: SavedOption, f: MatchFixture, final: LedgerFinalData | null): boolean | null {
  if (!final) return null;
  const total = final.home + final.away;
  if (key === 'draw') return final.home === final.away;
  if (key === 'goals_over') return total > line!;
  if (key === 'goals_under') return total < line!;
  if (key === 'half_2h_goal') {
    const goals = (f.liveEvents || []).filter((e) => e.type === 'GOAL');
    // Solo se comprueba si el minuto a minuto trae todos los goles del marcador.
    if (goals.length !== total) return null;
    return goals.some((g) => g.minute > 45 && !/^45/.test(g.displayMinute || ''));
  }
  if (key === 'home_shots_over') return final.corners === null || !f.liveStats ? null : f.liveStats.home.shotsOnTarget > line!;
  const result = settleLedgerPick(key, line, final);
  return result === 'WON' ? true : result === 'LOST' ? false : null;
}

/** El partido ya empezó: desde aquí no se calcula ningún pronóstico nuevo. */
export const hasStarted = (f: MatchFixture): boolean => isLiveMatch(f) || f.status === 'FINISHED';

const cache = new WeakMap<MatchAnalysis, { fixture: MatchFixture; value: MatchPicks | null }>();

/**
 * Vale lo guardado antes del partido, y es lo mismo que se ve antes, durante y después.
 * null: el partido empezó sin pronóstico guardado, así que no hay nada que mostrar ni que contar.
 */
export function buildMatchPicks(f: MatchFixture, a: MatchAnalysis): MatchPicks | null {
  const known = cache.get(a);
  if (known?.fixture === f) return known.value;
  const saved = f.forecast ?? (hasStarted(f) ? null : soccerForecast(a));
  const value = saved && readForecast(f, saved);
  cache.set(a, { fixture: f, value });
  return value;
}

function readForecast(f: MatchFixture, saved: SoccerForecast): MatchPicks {
  const final = finalDataOf(f);
  const read = (o: SavedOption): TopicOption => ({ ...optionText(o, f), prob: o[2], hit: settleOption(o, f, final) });
  const topic = (question: string, t: SavedTopic, note: (best: TopicOption) => string): Topic => {
    const options = t.options.map(read);
    return { question, options, best: t.best, note: note(options[t.best]) };
  };
  const [, goalsLine] = saved.goals.options[saved.goals.best];
  const goalsOver = saved.goals.options[saved.goals.best][0] === 'goals_over';
  const topics: MatchPicks['topics'] = {
    win: topic('¿Quién gana?', saved.win, (o) => `De cada 100 partidos como este, «${o.label}» se da en unos ${Math.round(o.prob)}.`),
    goals: {
      ...topic('¿Cuántos goles habrá?', saved.goals, (o) => `Las barras doradas son los casos en que se cumple «${o.label}».`),
      bars: saved.goals.bars?.map((prob, i) => ({ label: i === 6 ? '6+' : String(i), prob, on: goalsOver ? i > goalsLine! : i < goalsLine! }))
    },
    corners: topic('¿Cuántos córners habrá?', saved.corners, () => `Se esperan unos ${saved.corners.expected} entre los dos equipos.`),
    cards: topic('¿Cuántas tarjetas habrá?', saved.cards, () => `Se esperan unas ${saved.cards.expected} entre los dos equipos.`)
  };
  const pick = ({ label, prob, hit }: TopicOption): TopicPick => ({ label, prob, hit });
  const best = (key: Exclude<TopicKey, 'rec'>) => pick(topics[key].options[topics[key].best]);
  const picks = { rec: pick(read(saved.rec)), win: best('win'), goals: best('goals'), corners: best('corners'), cards: best('cards') };
  // El recomendado va aparte: es el pronóstico principal y el único que cuenta en los aciertos.
  const list = TOPICS.filter((t) => t.key !== 'rec').map((t) => ({ topic: t.name, ...picks[t.key] }));
  list.push({ topic: 'Los dos equipos', ...pick(read(saved.btts)) });
  return { picks, topics, list, recKind: optionKind(saved.rec), expectedGoals: saved.goals.expected!, savedAt: saved.at };
}

/** Color del equipo, o un neutro cuando es tan claro u oscuro que el escudo se perdería encima. */
export function teamColor(color?: string, alternate?: string, neutral = '#8b8578'): string {
  for (const raw of [color, alternate]) {
    const hex = String(raw || '').replace('#', '');
    if (!/^[0-9a-f]{6}$/i.test(hex)) continue;
    const [r, g, b] = [0, 2, 4].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (luminance > 0.02 && luminance < 0.62) return `#${hex}`;
  }
  return neutral;
}

/** Partido sin resultado: cómo se marca y qué significa. null si se juega o se jugó con normalidad. */
export function offInfo(f: MatchFixture): { label: string; short: string; text: string } | null {
  const noCount = 'Su pronóstico no cuenta en los aciertos.';
  if (f.status === 'CANCELLED') return { label: 'Cancelado', short: 'No se jugó', text: `Este partido no se jugó, por eso no tiene marcador, jugadas ni alineaciones. ${noCount}` };
  if (f.status === 'POSTPONED') return { label: 'Aplazado', short: 'Pasa a otra fecha', text: `Este partido se jugará en otra fecha, por eso todavía no tiene marcador ni jugadas. ${noCount}` };
  if (f.status === 'SUSPENDED') return { label: 'Suspendido', short: 'Sin resultado final', text: `Este partido está detenido y no tiene un resultado final. ${noCount}` };
  return null;
}

export function clockLabel(f: MatchFixture): string {
  if (f.status === 'FINISHED') return 'Final';
  if (!isLiveMatch(f)) return f.time;
  const s = f.currentScore;
  if (f.status === 'PENALTY_SHOOTOUT' || s?.statusShort === 'PEN') return 'Penales';
  if (s?.isHalfTime || f.status === 'HALFTIME' || f.status === 'PAUSED') return 'Descanso';
  const m = s?.minute;
  if (!m) return 'En vivo';
  if (s?.statusShort === '1H' && m > 45) return `45+${m - 45}'`;
  if (s?.statusShort === '2H' && m > 90) return `90+${m - 90}'`;
  return `${m}'`;
}
