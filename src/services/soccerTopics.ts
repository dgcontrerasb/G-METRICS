import type { BestMarketPick, MatchAnalysis, MatchFixture } from '../types';
import { formatCompactTeamName } from './leagueCategorizer';
import { settleLedgerPick, soccerPickMarket, type LedgerFinalData } from './pickLedger';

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

const won = (status: string | null): boolean | null => (status === 'WON' ? true : status === 'LOST' ? false : null);

function recommendedLabel(p: BestMarketPick, f: MatchFixture): string {
  const line = p.label.match(/(\d+(?:\.\d+)?)/)?.[1];
  const dir = /menos|under/i.test(p.label) ? 'Menos' : 'Más';
  switch (p.id) {
    case 'dc_1x': return `${teamName(f, 'home')} gana o empata`;
    case 'dc_x2': return `${teamName(f, 'away')} gana o empata`;
    case 'goals_over15': return 'Más de 1.5 goles';
    case 'goals_under35': return 'Menos de 3.5 goles';
    case 'half_2h_goal': return 'Gol en el segundo tiempo';
    case 'shots_on_target': return `${teamName(f, 'home')}: más de 3.5 remates al arco`;
    case 'btts_pick': return /:\s*no/i.test(p.label) ? 'Algún equipo se queda sin marcar' : 'Ambos equipos marcan';
    case 'corners_best': return `${dir} de ${line} córners`;
    case 'cards_best': return `${dir} de ${line} tarjetas`;
    default: return p.label.replace(/\s*\(.*$/, '');
  }
}

function settleRecommended(p: BestMarketPick, f: MatchFixture, homeFav: boolean, final: LedgerFinalData | null) {
  if (!final) return null;
  if (p.id === 'half_2h_goal') {
    const goals = (f.liveEvents || []).filter((e) => e.type === 'GOAL');
    // Solo se comprueba si el minuto a minuto trae todos los goles del marcador.
    if (goals.length !== final.home + final.away) return null;
    return goals.some((g) => g.minute > 45 && !/^45/.test(g.displayMinute || ''));
  }
  if (p.id === 'shots_on_target') {
    return final.corners === null || !f.liveStats ? null : f.liveStats.home.shotsOnTarget > 3.5;
  }
  const { key, line } = soccerPickMarket(p, homeFav);
  return key ? won(settleLedgerPick(key, line, final)) : null;
}

function goalBars(matrix: number[][], over: boolean, line: number): Topic['bars'] {
  const totals = Array(7).fill(0) as number[];
  matrix.forEach((row, h) => row.forEach((p, a) => { totals[Math.min(6, h + a)] += p; }));
  const all = totals.reduce((x, y) => x + y, 0);
  if (!(all > 0)) return undefined;
  return totals.map((p, i) => ({
    label: i === 6 ? '6+' : String(i),
    prob: (p / all) * 100,
    on: over ? i > line : i < line
  }));
}

const cache = new WeakMap<MatchAnalysis, { fixture: MatchFixture; value: MatchPicks }>();

export function buildMatchPicks(f: MatchFixture, a: MatchAnalysis): MatchPicks {
  const known = cache.get(a);
  if (known?.fixture === f) return known.value;

  const final = finalDataOf(f);
  const { dixonColes: dc, goalsMarket: g, cornersMarket: c, refereeCards: r } = a;
  const homeFav = dc.pHomeWin >= dc.pAwayWin;
  const settle = (key: string, line: number | null) => (final ? won(settleLedgerPick(key, line, final)) : null);
  const total = final ? final.home + final.away : null;
  const home = teamName(f, 'home');
  const away = teamName(f, 'away');

  const win: TopicOption[] = [
    { short: home, label: `Gana ${home}`, prob: dc.pHomeWin, hit: settle('win_home', null) },
    { short: 'Empate', label: 'Empate', prob: dc.pDraw, hit: final ? final.home === final.away : null },
    { short: away, label: `Gana ${away}`, prob: dc.pAwayWin, hit: settle('win_away', null) }
  ];
  const lineOption = (over: boolean, line: number, unit: string, prob: number, hit: boolean | null): TopicOption => ({
    short: `${over ? 'Más' : 'Menos'} de ${line}`,
    label: `${over ? 'Más' : 'Menos'} de ${line} ${unit}`,
    prob,
    hit
  });
  const goals: TopicOption[] = [
    lineOption(true, 1.5, 'goles', g.over15, total === null ? null : total > 1.5),
    lineOption(true, 2.5, 'goles', g.over25, total === null ? null : total > 2.5),
    lineOption(false, 3.5, 'goles', g.under35, total === null ? null : total < 3.5)
  ];
  // Misma regla que ya usaba la app para su pronóstico de goles.
  const goalsBest = g.over15 >= 70 || g.under35 < 75 ? 0 : 2;

  const withRecommended = (options: TopicOption[], text: string, prob: number, unit: string, marketKey: string) => {
    const line = parseFloat(text.match(/(\d+(?:\.\d+)?)/)?.[1] || '');
    const over = !/menos|under/i.test(text);
    if (!Number.isFinite(line)) return { options, best: 0 };
    const found = options.findIndex((o) => o.label === `${over ? 'Más' : 'Menos'} de ${line} ${unit}`);
    if (found >= 0) {
      options[found].prob = prob;
      return { options, best: found };
    }
    const extra = lineOption(over, line, unit, prob, settle(`${marketKey}_${over ? 'over' : 'under'}`, line));
    return { options: [...options.slice(0, 2), extra], best: 2 };
  };
  const corners = withRecommended(
    [
      lineOption(true, 7.5, 'córners', c.over75, settle('corners_over', 7.5)),
      lineOption(true, 8.5, 'córners', c.over85, settle('corners_over', 8.5)),
      lineOption(true, 9.5, 'córners', c.over95, settle('corners_over', 9.5))
    ],
    c.recommendedLine, c.recommendedProb, 'córners', 'corners'
  );
  const cards = withRecommended(
    [
      lineOption(true, 3.5, 'tarjetas', r.over35CardsProb, settle('cards_over', 3.5)),
      lineOption(true, 4.5, 'tarjetas', r.over45CardsProb, settle('cards_over', 4.5)),
      lineOption(false, 5.5, 'tarjetas', r.under55CardsProb, settle('cards_under', 5.5))
    ],
    r.recommendedCardPick, r.recommendedCardProb, 'tarjetas', 'cards'
  );
  const winBest = win.reduce((best, o, i) => (o.prob > win[best].prob ? i : best), 0);

  const topics: MatchPicks['topics'] = {
    win: {
      question: '¿Quién gana?',
      options: win,
      best: winBest,
      note: `De cada 100 partidos como este, «${win[winBest].label}» se da en unos ${Math.round(win[winBest].prob)}.`
    },
    goals: {
      question: '¿Cuántos goles habrá?',
      options: goals,
      best: goalsBest,
      note: `Las barras doradas son los casos en que se cumple «${goals[goalsBest].label}».`,
      bars: goalBars(dc.scoreMatrix, goalsBest === 0, goalsBest === 0 ? 1.5 : 3.5)
    },
    corners: {
      question: '¿Cuántos córners habrá?',
      options: corners.options,
      best: corners.best,
      note: `Se esperan unos ${Math.round(c.expectedTotalCorners)} entre los dos equipos.`
    },
    cards: {
      question: '¿Cuántas tarjetas habrá?',
      options: cards.options,
      best: cards.best,
      note: `Se esperan unas ${Math.round(r.expectedYellowCards)} entre los dos equipos.`
    }
  };

  const pickOf = (key: Exclude<TopicKey, 'rec'>): TopicPick => {
    const { label, prob, hit } = topics[key].options[topics[key].best];
    return { label, prob, hit };
  };
  const top = a.verdict?.topSafePick;
  const picks: MatchPicks['picks'] = {
    rec: top
      ? { label: recommendedLabel(top, f), prob: top.probability, hit: settleRecommended(top, f, homeFav, final) }
      : pickOf('win'),
    win: pickOf('win'),
    goals: pickOf('goals'),
    corners: pickOf('corners'),
    cards: pickOf('cards')
  };

  // El recomendado va aparte: es el pronóstico principal y el único que cuenta en los aciertos.
  const list = TOPICS.filter((t) => t.key !== 'rec').map((t) => ({ topic: t.name, ...picks[t.key] }));
  list.push({
    topic: 'Los dos equipos',
    label: g.bttsYes >= g.bttsNo ? 'Ambos equipos marcan' : 'Algún equipo se queda sin marcar',
    prob: Math.max(g.bttsYes, g.bttsNo),
    hit: settle(g.bttsYes >= g.bttsNo ? 'btts_yes' : 'btts_no', null)
  });
  const value: MatchPicks = { picks, topics, list };
  cache.set(a, { fixture: f, value });
  return value;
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
