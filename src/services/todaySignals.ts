/**
 * Apuestas recomendadas (panel privado)
 * ---------------------------------------------------------------------------
 * Elige hasta 3 apuestas de fútbol y 3 de la NBA al día: Betplay paga más de lo justo y nuestro pronóstico,
 * guardado antes del partido, no dice lo contrario. Quedan anotadas solas con su cuota y se
 * lleva la cuenta con dinero de práctica.
 */
import type { BasketballForecast } from './basketballTopics';
import {
  MIN_VALUE_PCT,
  SUSPICIOUS_VALUE_PCT,
  isBasketball,
  selectionLabel,
  type PriceComparison,
  type ValueMatch,
  type ValueSelection
} from './oddsValue';
import type { SoccerForecast } from './soccerTopics';

export interface SignalLeg {
  eventId: string;
  kickoffAt: string;
  league: string;
  home: string;
  away: string;
  homeLogo: string;
  awayLogo: string;
  selection: ValueSelection;
  line: number | null;
  label: string;
  odd: number;
  fairProbPct: number;
}

export type PracticeStatus = 'pending' | 'won' | 'lost' | 'void';

export interface PracticePick {
  id: string;
  /** Las recomendadas llevan un solo partido; algunas anotadas a mano antes llevan dos. */
  legs: Array<SignalLeg & { result: PracticeStatus }>;
  odd: number;
  fairProbPct: number;
  stake: number;
  createdAt: string;
  status: PracticeStatus;
  /** Ganancia (+) o pérdida (-) en pesos; 0 mientras está pendiente. */
  profit: number;
}

export interface RecommendedPick extends PracticePick {
  /** Día de Colombia para el que se recomendó. */
  day: string;
  /** Cuota más baja a la que todavía vale la pena. */
  minOdd: number;
  /** Hora en que se vio la cuota. */
  takenAt: string;
  betplayUrl: string | null;
}

/** Fútbol o baloncesto. */
export type BetSport = 'S' | 'B';
export const sportOf = (eventId: string): BetSport => (isBasketball(eventId) ? 'B' : 'S');

export const isRecommended = (pick: PracticePick): pick is RecommendedPick => 'day' in pick;

/** Por deporte. */
export const MAX_PER_DAY = 3;
/** Con menos apuestas terminadas, ganar o perder puede ser solo suerte. */
export const PRACTICE_GOAL = 300;
/** Cada apuesta es una de 20 partes iguales de la base. */
export const BASE_PARTS = 20;
export const DEFAULT_BASE = 20_000;
/** Las cuotas más altas fallan demasiadas veces seguidas para una base pequeña. */
const MAX_ODD = 3.5;
/** Nuestro pronóstico contradice la apuesta si le da estos puntos menos que el mercado. */
const MAX_DISAGREEMENT = 10;
export const MAX_PRICE_AGE_MS = 2 * 60 * 60 * 1000;
const RESULT_WAIT_MS = 2 * 60 * 60 * 1000;

export const colombiaDay = (at: string | number) =>
  new Date(at).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

type Bet = Pick<PriceComparison, 'selection' | 'line'>;
export type AnyForecast = SoccerForecast | BasketballForecast;

/** Cuánto suele alejarse el total de puntos de la NBA de lo esperado: el mismo valor que usa su cálculo. */
const NBA_POINTS_SPREAD = 13.5;

function basketballChance(forecast: BasketballForecast, { selection, line }: Bet): number | null {
  if (selection === 'home') return forecast.win[0];
  if (selection === 'away') return forecast.win[1];
  const points = forecast.trial?.pts;
  if (!points || line === null || (selection !== 'over' && selection !== 'under')) return null;
  // Lo guardado es para nuestra línea: se lleva a la de la casa con la curva logística equivalente
  const [ourLine, overProb] = points;
  const p = Math.min(0.99, Math.max(0.01, overProb / 100));
  const shifted = Math.log(p / (1 - p)) + ((ourLine - line) * 1.7) / NBA_POINTS_SPREAD;
  const over = 100 / (1 + Math.exp(-shifted));
  return selection === 'over' ? over : 100 - over;
}

/** Probabilidad que da nuestro pronóstico a una apuesta; null si no la calcula. */
export function forecastChance(forecast: AnyForecast, bet: Bet): number | null {
  if ('trial' in forecast) return basketballChance(forecast, bet);
  const { selection, line } = bet;
  const [home, draw, away] = ['win_home', 'draw', 'win_away'].map(
    (key) => forecast.win.options.find(([k]) => k === key)?.[2] ?? NaN
  );
  // `bars` trae la probabilidad de 0, 1, 2… goles
  const under = forecast.goals.bars?.reduce((acc, p, goals) => (goals < (line ?? NaN) ? acc + p : acc), 0) ?? NaN;
  const [bttsKey, , bttsProb] = forecast.btts;
  const bttsYes = bttsKey === 'btts_yes' ? bttsProb : 100 - bttsProb;
  const chance: Record<ValueSelection, number> = {
    home, draw, away,
    home_or_draw: home + draw,
    home_or_away: home + away,
    draw_or_away: draw + away,
    over: 100 - under,
    under,
    btts_yes: bttsYes,
    btts_no: 100 - bttsYes
  };
  const result = chance[selection];
  return Number.isFinite(result) ? result : null;
}

/** Ventaja repartida entre lo que se arriesga: a igual ventaja, prefiere la que acierta más veces. */
const strength = (c: PriceComparison) => c.edgePct / (c.odd - 1);

/** Partidos de hoy de un deporte con cuota de Betplay que aún no empiezan. */
export function comparedToday(matches: ValueMatch[], sport: BetSport, now: number): ValueMatch[] {
  return matches.filter(
    (m) =>
      sportOf(m.eventId) === sport &&
      Date.parse(m.kickoffAt) > now &&
      colombiaDay(m.kickoffAt) === colombiaDay(now) &&
      m.comparisons.some((c) => c.book === 'Betplay')
  );
}

/** Las apuestas nuevas de un deporte que se pueden recomendar hoy, sin pasar de 3 con las ya guardadas. */
export function chooseRecommended(options: {
  sport: BetSport;
  matches: ValueMatch[];
  forecasts: Map<string, AnyForecast>;
  saved: PracticePick[];
  now: number;
}): RecommendedPick[] {
  const { sport, matches, forecasts, now } = options;
  const day = colombiaDay(now);
  const savedToday = options.saved.filter(isRecommended).filter((p) => p.day === day && sportOf(p.legs[0].eventId) === sport);
  const usedIds = new Set(savedToday.map((p) => p.id));
  const usedEvents = new Set(savedToday.map((p) => p.legs[0].eventId));
  // El número va en el id: aunque dos visitas elijan a la vez, no pueden guardarse más de 3
  const freeIds = Array.from({ length: MAX_PER_DAY }, (_, i) => `rec:${sport}:${day}:${i + 1}`).filter((id) => !usedIds.has(id));

  const isGood = (match: ValueMatch, c: PriceComparison): boolean => {
    const forecast = forecasts.get(match.eventId);
    const ours = forecast ? forecastChance(forecast, c) : null;
    return (
      c.book === 'Betplay' &&
      c.edgePct >= MIN_VALUE_PCT &&
      c.edgePct < SUSPICIOUS_VALUE_PCT &&
      c.odd <= MAX_ODD &&
      now - Date.parse(c.takenAt ?? '') <= MAX_PRICE_AGE_MS &&
      ours !== null &&
      ours >= c.fairProbPct - MAX_DISAGREEMENT
    );
  };

  return comparedToday(matches, sport, now)
    .filter((m) => !usedEvents.has(m.eventId))
    .flatMap((match) => {
      // Una sola por partido: dos apuestas del mismo partido suelen ganar o perder juntas
      const price = match.comparisons.filter((c) => isGood(match, c)).sort((a, b) => strength(b) - strength(a))[0];
      return price ? [{ match, price }] : [];
    })
    .sort((a, b) => strength(b.price) - strength(a.price))
    .slice(0, freeIds.length)
    .map(({ match, price }, i) => {
      const { eventId, kickoffAt, league, home, away, homeLogo, awayLogo } = match;
      const needed = Math.ceil(((1 + MIN_VALUE_PCT / 100) / (price.fairProbPct / 100)) * 100) / 100;
      return {
        id: freeIds[i],
        day,
        legs: [{
          eventId, kickoffAt, league, home, away, homeLogo, awayLogo,
          selection: price.selection,
          line: price.line,
          label: selectionLabel(price, match),
          odd: price.odd,
          fairProbPct: price.fairProbPct,
          result: 'pending' as const
        }],
        odd: price.odd,
        fairProbPct: price.fairProbPct,
        minOdd: Math.min(price.odd, needed),
        stake: DEFAULT_BASE / BASE_PARTS,
        takenAt: price.takenAt!,
        betplayUrl: match.betplayUrl ?? null,
        createdAt: new Date(now).toISOString(),
        status: 'pending' as const,
        profit: 0
      };
    });
}

/** Goles a los 90 minutos o puntos con prórroga, que son los que cuentan para la casa; 'void' si no se jugó. */
export type MatchScore = { home: number; away: number } | 'void';

/** Lee `/summary?event=` de ESPN. Devuelve null si aún no hay resultado seguro. */
export function parseFinalScore(payload: any, sport: BetSport = 'S'): MatchScore | null {
  const competition = payload?.header?.competitions?.[0];
  const status = competition?.status?.type;
  const name = String(status?.name || '');
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|FORFEIT/.test(name)) return 'void';
  if (status?.completed !== true) return null;

  const goalsOf = (side: 'home' | 'away'): number | null => {
    const team = (competition.competitors ?? []).find((c: any) => c?.homeAway === side);
    const score = Number.parseInt(team?.score, 10);
    if (sport === 'B') return score > 0 ? score : null;
    const halves = (Array.isArray(team?.linescores) ? team.linescores : [])
      .slice(0, 2)
      .map((l: any) => Number.parseInt(l?.displayValue ?? l?.value, 10));
    if (halves.length === 2 && halves.every(Number.isInteger)) return halves[0] + halves[1];
    // Sin goles por tiempo, el marcador solo sirve si no hubo prórroga
    return name === 'STATUS_FULL_TIME' && Number.isInteger(score) ? score : null;
  };
  const home = goalsOf('home');
  const away = goalsOf('away');
  return home === null || away === null ? null : { home, away };
}

function legResult(leg: SignalLeg, score: MatchScore): PracticeStatus {
  if (score === 'void') return 'void';
  const { home, away } = score;
  const line = leg.line ?? NaN;
  const wins: Record<ValueSelection, boolean> = {
    home: home > away,
    draw: home === away,
    away: away > home,
    home_or_draw: home >= away,
    home_or_away: home !== away,
    draw_or_away: away >= home,
    over: home + away > line,
    under: home + away < line,
    btts_yes: home > 0 && away > 0,
    btts_no: home === 0 || away === 0
  };
  return wins[leg.selection] ? 'won' : 'lost';
}

/** Partidos anotados que ya deberían haber terminado. */
export function eventsToSettle(picks: PracticePick[], now: number): string[] {
  const due = picks
    .filter((p) => p.status === 'pending')
    .flatMap((p) => p.legs)
    .filter((leg) => leg.result === 'pending' && now - Date.parse(leg.kickoffAt) >= RESULT_WAIT_MS);
  return Array.from(new Set(due.map((leg) => leg.eventId)));
}

/** Aplica los resultados conocidos. Devuelve el mismo objeto si nada cambió. */
export function settlePick(pick: PracticePick, scores: Map<string, MatchScore>): PracticePick {
  if (pick.status !== 'pending') return pick;
  let changed = false;
  const legs = pick.legs.map((leg) => {
    const score = leg.result === 'pending' ? scores.get(leg.eventId) : undefined;
    if (!score) return leg;
    changed = true;
    return { ...leg, result: legResult(leg, score) };
  });
  if (!changed) return pick;

  if (legs.some((leg) => leg.result === 'lost')) return { ...pick, legs, status: 'lost', profit: -pick.stake };
  if (legs.some((leg) => leg.result === 'pending')) return { ...pick, legs };
  const played = legs.filter((leg) => leg.result === 'won');
  if (played.length === 0) return { ...pick, legs, status: 'void', profit: 0 };
  // Un partido anulado cuenta como cuota 1
  const odd = played.length === legs.length ? pick.odd : played.reduce((acc, leg) => acc * leg.odd, 1);
  return { ...pick, legs, status: 'won', profit: Math.round(pick.stake * (odd - 1)) };
}

export interface PracticeAccount {
  settled: number;
  won: number;
  /** Lo que se pone en cada apuesta. */
  stake: number;
  /** Lo que queda de la base. */
  balance: number;
  /** La base no alcanzó para seguir: lo posterior ya no se apostó. */
  ranOut: boolean;
}

/** Recorre las terminadas en orden, siempre con el mismo valor, partiendo de una base. */
export function followBase(picks: PracticePick[], base: number): PracticeAccount {
  const stake = base / BASE_PARTS;
  const account: PracticeAccount = { settled: 0, won: 0, stake, balance: base, ranOut: false };
  const finished = picks
    .filter((p) => p.status === 'won' || p.status === 'lost')
    .sort((a, b) => a.legs[0].kickoffAt.localeCompare(b.legs[0].kickoffAt));
  for (const pick of finished) {
    account.settled += 1;
    if (pick.status === 'won') account.won += 1;
    if (account.ranOut) continue;
    account.balance += pick.status === 'won' ? Math.round(stake * (pick.odd - 1)) : -stake;
    account.ranOut = account.balance < stake;
  }
  return account;
}
