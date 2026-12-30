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

const cache = new WeakMap<NBAAnalysis, { fixture: NBAMatchFixture; value: BasketballPicks }>();

export function buildBasketballPicks(f: NBAMatchFixture, a: NBAAnalysis): BasketballPicks {
  const known = cache.get(a);
  if (known?.fixture === f) return known.value;

  const done = isFinishedGame(f);
  const score = done || isLiveGame(f) ? f.currentScore : undefined;
  const homeFavorite = a.pHomeWin >= a.pAwayWin;
  const win = {
    label: `Gana ${gameTeamName(f, homeFavorite ? 'home' : 'away')}`,
    prob: Math.max(a.pHomeWin, a.pAwayWin),
    hit: done ? f.currentScore!.home > f.currentScore!.away === homeFavorite : null,
    homeFavorite
  };

  const line = (unit: string, where: string, value: number, overProb: number, expected: number, count: number | null, closed: boolean): LinePick => {
    const over = overProb >= 50;
    const passed = count !== null && count > value;
    const short = `${over ? 'Más' : 'Menos'} de ${value} ${unit}`;
    return {
      label: short + where, short, over, line: value, expected: Math.round(expected), count,
      prob: over ? overProb : 100 - overProb,
      // Pasar la línea es definitivo aunque falte tiempo; no pasarla solo se sabe al final.
      hit: count === null ? null : passed ? over : closed ? !over : null
    };
  };
  const period = (key: 'Q1' | '1H', where: string): LinePick | null => {
    const q = a.quarterProjections.find((x) => x.quarter === key);
    if (!q) return null;
    const count = score && q.actualHome !== undefined && q.actualAway !== undefined ? q.actualHome + q.actualAway : null;
    return line('puntos', where, q.overLine, q.overProb, q.projectedTotal, count, done || q.status === 'FINAL');
  };

  let trial: BasketballPicks['trial'] = null;
  const threes = a.threePointersMarket;
  const q1 = period('Q1', ' en el primer cuarto');
  const h1 = period('1H', ' en la primera mitad');
  if (isNBA(f) && threes && q1 && h1) {
    const threesLine = Math.max(16.5, threes.threePointLine - 2);
    trial = {
      pts: line('puntos', '', a.fairTotalLine, a.overTotalProb, a.preMatchTotalPoints ?? a.projectedTotalPoints, score ? score.home + score.away : null, done),
      thr: line('triples', '', threesLine, poissonOver(threes.projectedTotal3PM, threesLine), threes.projectedTotal3PM,
        score && f.actualThrees ? f.actualThrees.home + f.actualThrees.away : null, done),
      q1,
      h1
    };
  }
  const value = { win, trial };
  cache.set(a, { fixture: f, value });
  return value;
}

export const topicPick = (p: BasketballPicks, topic: BasketballTopic): (TopicPick & { short?: string }) | null =>
  topic === 'win' ? p.win : p.trial?.[topic] ?? null;
