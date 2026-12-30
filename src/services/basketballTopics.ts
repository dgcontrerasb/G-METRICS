import type { NBAAnalysis, NBAMatchFixture } from '../types';
import { readableClock } from './basketballCenter';
import { poissonOver } from './nbaEngine';
import type { TopicPick } from './soccerTopics';

/** Los pronósticos de un partido de baloncesto en palabras sencillas, con su resultado real. */

export type BasketballTopic = 'win' | 'pts' | 'thr' | 'q1' | 'h1';
export type TrialTopic = Exclude<BasketballTopic, 'win'>;

export const BASKETBALL_TOPICS: { key: BasketballTopic; name: string; question: string }[] = [
  { key: 'win', name: 'Ganador', question: '¿Quién gana?' },
  { key: 'pts', name: 'Puntos', question: '¿Cuántos puntos habrá?' },
  { key: 'thr', name: 'Triples', question: '¿Cuántos triples habrá?' },
  { key: 'q1', name: 'Cuarto 1', question: '¿Cuántos puntos en el primer cuarto?' },
  { key: 'h1', name: 'Mitad 1', question: '¿Cuántos puntos en la primera mitad?' }
];

export interface LinePick extends TopicPick {
  /** Versión corta para la lista. */
  short: string;
  over: boolean;
  line: number;
  expected: number;
  /** Lo que va o lo que hubo; null si aún no se sabe. */
  count: number | null;
}

export interface BasketballPicks {
  win: TopicPick & { homeFavorite: boolean };
  /** null cuando el torneo no tiene datos propios para calcularlos: solo se da el ganador. */
  trial: Record<TrialTopic, LinePick> | null;
  /** Probabilidad de ganar de cada equipo. */
  chances: [home: number, away: number];
  /** Marcador esperado. */
  score: [home: number, away: number];
  /** Cuándo se guardó; undefined si todavía puede cambiar. */
  savedAt?: number;
}

export const isLiveGame = (f: NBAMatchFixture): boolean => f.status === 'IN_PLAY';
export const isFinishedGame = (f: NBAMatchFixture): boolean =>
  f.status === 'FINISHED' && Boolean(f.currentScore) && f.currentScore!.home !== f.currentScore!.away;
export const isNBA = (f: NBAMatchFixture): boolean => (f.league?.name || 'NBA') === 'NBA';
export const gameTeamName = (f: NBAMatchFixture, side: 'home' | 'away'): string => {
  const team = side === 'home' ? f.homeTeam : f.awayTeam;
  return team.nickname || team.shortName;
};

export function gameClock(f: NBAMatchFixture): { label: string; period?: string; time?: string } {
  if (f.offLabel) return { label: f.offLabel };
  if (f.status === 'FINISHED') return { label: 'Final' };
  if (!isLiveGame(f)) return { label: f.time };
  if (f.livePeriod === 'HT') return { label: 'Descanso' };
  if (!f.livePeriod) return { label: 'En vivo' };
  // El universitario masculino se juega en dos mitades, no en cuartos.
  const halves = f.league?.name === 'NCAA Baloncesto';
  const number = f.livePeriod.slice(1);
  const name = f.livePeriod === 'OT' ? 'Extra' : `${halves ? 'Mitad' : 'Cuarto'} ${number}`;
  const time = f.liveClock && readableClock(f.liveClock);
  return { label: time ? `${name} · ${time}` : name, period: f.livePeriod === 'OT' ? 'Extra' : `${halves ? 'M' : 'C'}${number}`, time };
}

/** Una línea guardada: la cantidad, la probabilidad de pasarla y lo que se espera. */
type SavedLine = [line: number, overProb: number, expected: number];

/** Los pronósticos de un partido tal como quedaron antes de empezar. */
export interface BasketballForecast {
  /** Cuándo se guardó. Sin guardar todavía: undefined. */
  at?: number;
  win: [home: number, away: number];
  score: [home: number, away: number];
  trial: Record<TrialTopic, SavedLine> | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Los pronósticos que salen del cálculo, en el formato en que se guardan. */
export function basketballForecast(f: NBAMatchFixture, a: NBAAnalysis): BasketballForecast {
  const save = (line: number, overProb: number, expected: number): SavedLine => [line, round1(overProb), Math.round(expected)];
  const period = (key: 'Q1' | '1H') => {
    const q = a.quarterProjections.find((x) => x.quarter === key);
    return q && save(q.overLine, q.overProb, q.projectedTotal);
  };
  const threes = a.threePointersMarket;
  const q1 = period('Q1');
  const h1 = period('1H');
  let trial: BasketballForecast['trial'] = null;
  if (isNBA(f) && threes && q1 && h1) {
    const line = Math.max(16.5, threes.threePointLine - 2);
    trial = {
      pts: save(a.fairTotalLine, a.overTotalProb, a.preMatchTotalPoints ?? a.projectedTotalPoints),
      thr: save(line, poissonOver(threes.projectedTotal3PM, line), threes.projectedTotal3PM),
      q1,
      h1
    };
  }
  return {
    win: [round1(a.pHomeWin), round1(a.pAwayWin)],
    score: [Math.round(a.preMatchHomeScore ?? a.projectedHomeScore), Math.round(a.preMatchAwayScore ?? a.projectedAwayScore)],
    trial
  };
}

const cache = new WeakMap<NBAAnalysis, { fixture: NBAMatchFixture; value: BasketballPicks | null }>();

/**
 * Vale lo guardado antes del partido, y es lo mismo que se ve antes, durante y después.
 * null: el partido empezó sin pronóstico guardado, así que no hay nada que mostrar ni que contar.
 */
export function buildBasketballPicks(f: NBAMatchFixture, a: NBAAnalysis): BasketballPicks | null {
  const known = cache.get(a);
  if (known?.fixture === f) return known.value;
  const saved = f.forecast ?? (f.status === 'SCHEDULED' ? basketballForecast(f, a) : null);
  const value = saved && readForecast(f, saved);
  cache.set(a, { fixture: f, value });
  return value;
}

function readForecast(f: NBAMatchFixture, saved: BasketballForecast): BasketballPicks {
  const done = isFinishedGame(f);
  const score = done || isLiveGame(f) ? f.currentScore : undefined;
  const homeFavorite = saved.win[0] >= saved.win[1];
  const win = {
    label: `Gana ${gameTeamName(f, homeFavorite ? 'home' : 'away')}`,
    prob: Math.max(...saved.win),
    hit: done ? f.currentScore!.home > f.currentScore!.away === homeFavorite : null,
    homeFavorite
  };

  const line = (unit: string, where: string, [value, overProb, expected]: SavedLine, count: number | null, closed: boolean): LinePick => {
    const over = overProb >= 50;
    const passed = count !== null && count > value;
    const short = `${over ? 'Más' : 'Menos'} de ${value} ${unit}`;
    return {
      label: short + where, short, over, line: value, expected, count,
      prob: over ? overProb : round1(100 - overProb),
      // Pasar la línea es definitivo aunque falte tiempo; no pasarla solo se sabe al final.
      hit: count === null ? null : passed ? over : closed ? !over : null
    };
  };
  const q = f.quarters;
  const points = (list: { home: number; away: number }[]) => list.reduce((sum, x) => sum + x.home + x.away, 0);
  const period = (where: string, line_: SavedLine, played: NonNullable<typeof q>['q1'][]) => {
    // Un cuarto terminado en cero es un dato que ESPN no publicó: así no se comprueba.
    const known = played.every((x) => !x.isCompleted || x.home + x.away > 0);
    const started = Boolean(score) && known && played.length > 0 && (played[0].isCompleted || played[0].isCurrent);
    return line('puntos', where, line_, started ? points(played) : null, started && (done || played.every((x) => x.isCompleted)));
  };

  const t = saved.trial;
  return {
    win,
    chances: saved.win,
    score: saved.score,
    savedAt: saved.at,
    trial: t && {
      pts: line('puntos', '', t.pts, score ? score.home + score.away : null, done),
      thr: line('triples', '', t.thr, score && f.actualThrees ? f.actualThrees.home + f.actualThrees.away : null, done),
      q1: period(' en el primer cuarto', t.q1, q ? [q.q1] : []),
      h1: period(' en la primera mitad', t.h1, q ? [q.q1, q.q2] : [])
    }
  };
}

export const topicPick = (p: BasketballPicks | null, topic: BasketballTopic): (TopicPick & { short?: string }) | null =>
  (topic === 'win' ? p?.win : p?.trial?.[topic]) ?? null;
