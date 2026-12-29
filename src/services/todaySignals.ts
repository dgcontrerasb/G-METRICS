/**
 * "¿Qué hago hoy?" (panel privado)
 * ---------------------------------------------------------------------------
 * Convierte las cuotas con valor de Betplay en pocas señales claras, arma un parlay solo
 * cuando hay dos señales buenas el mismo día y lleva la cuenta de las apuestas de práctica.
 */
import {
  MIN_VALUE_PCT,
  SUSPICIOUS_VALUE_PCT,
  selectionLabel,
  type ValueMatch,
  type ValueSelection
} from './oddsValue';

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

export interface Signal {
  id: string;
  legs: SignalLeg[];
  odd: number;
  fairProbPct: number;
  /** Cuota más baja a la que todavía hay valor; null en parlays (se mira pata por pata). */
  minOdd: number | null;
  /** Pesos de práctica. */
  stake: number;
  risk: 'normal' | 'high' | 'very_high';
  takenAt: string | null;
  betplayUrl: string | null;
}

export interface TodayReport {
  matchesCompared: number;
  signals: Signal[];
  parlay: Signal | null;
}

export type PracticeStatus = 'pending' | 'won' | 'lost' | 'void';

export interface PracticePick {
  id: string;
  legs: Array<SignalLeg & { result: PracticeStatus }>;
  odd: number;
  fairProbPct: number;
  stake: number;
  createdAt: string;
  status: PracticeStatus;
  /** Ganancia (+) o pérdida (-) en pesos; 0 mientras está pendiente. */
  profit: number;
}

export interface PracticeSummary {
  settled: number;
  won: number;
  staked: number;
  profit: number;
}

export const PRACTICE_STAKE = 10_000;
/** Con menos apuestas terminadas, ganar o perder puede ser solo suerte. */
export const PRACTICE_GOAL = 300;
const RESULT_WAIT_MS = 2 * 60 * 60 * 1000;

function riskOf(odd: number): Pick<Signal, 'risk' | 'stake'> {
  if (odd <= 2.5) return { risk: 'normal', stake: PRACTICE_STAKE };
  if (odd <= 5) return { risk: 'high', stake: PRACTICE_STAKE / 2 };
  return { risk: 'very_high', stake: PRACTICE_STAKE / 4 };
}

const colombiaDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

function matchSignal(match: ValueMatch): Signal | null {
  // Una sola por partido: dos apuestas del mismo partido suelen ganar o perder juntas
  const pick = match.comparisons
    .filter((c) => c.book === 'Betplay' && c.edgePct >= MIN_VALUE_PCT && c.edgePct < SUSPICIOUS_VALUE_PCT)
    .sort((a, b) => b.edgePct - a.edgePct)[0];
  if (!pick) return null;
  const { eventId, kickoffAt, league, home, away, homeLogo, awayLogo } = match;
  const needed = Math.ceil(((1 + MIN_VALUE_PCT / 100) / (pick.fairProbPct / 100)) * 100) / 100;
  return {
    id: [eventId, pick.selection, pick.line ?? ''].join(':'),
    legs: [{
      eventId, kickoffAt, league, home, away, homeLogo, awayLogo,
      selection: pick.selection,
      line: pick.line,
      label: selectionLabel(pick, match),
      odd: pick.odd,
      fairProbPct: pick.fairProbPct
    }],
    odd: pick.odd,
    fairProbPct: pick.fairProbPct,
    minOdd: Math.min(pick.odd, needed),
    ...riskOf(pick.odd),
    takenAt: pick.takenAt ?? null,
    betplayUrl: match.betplayUrl ?? null
  };
}

/** Une las dos señales menos arriesgadas del primer día que tenga dos. */
function buildParlay(signals: Signal[]): Signal | null {
  const usable = signals.filter((s) => s.risk !== 'very_high');
  const days = Array.from(new Set(usable.map((s) => colombiaDay(s.legs[0].kickoffAt)))).sort();
  for (const day of days) {
    const pair = usable.filter((s) => colombiaDay(s.legs[0].kickoffAt) === day).slice(0, 2);
    if (pair.length < 2) continue;
    return {
      id: pair.map((s) => s.id).join('+'),
      legs: pair.flatMap((s) => s.legs),
      odd: Number((pair[0].odd * pair[1].odd).toFixed(2)),
      fairProbPct: Number(((pair[0].fairProbPct * pair[1].fairProbPct) / 100).toFixed(1)),
      minOdd: null,
      stake: PRACTICE_STAKE / 4,
      risk: 'very_high',
      takenAt: pair.map((s) => s.takenAt).sort()[0],
      betplayUrl: null
    };
  }
  return null;
}

export function buildTodayReport(matches: ValueMatch[], now: number): TodayReport {
  const compared = matches.filter(
    (m) => Date.parse(m.kickoffAt) > now && m.comparisons.some((c) => c.book === 'Betplay')
  );
  const signals = compared
    .map(matchSignal)
    .filter((s): s is Signal => s !== null)
    .sort((a, b) => a.odd - b.odd);
  return { matchesCompared: compared.length, signals, parlay: buildParlay(signals) };
}

export function toPracticePick(signal: Signal, now: number): PracticePick {
  return {
    id: signal.id,
    legs: signal.legs.map((leg) => ({ ...leg, result: 'pending' as const })),
    odd: signal.odd,
    fairProbPct: signal.fairProbPct,
    stake: signal.stake,
    createdAt: new Date(now).toISOString(),
    status: 'pending',
    profit: 0
  };
}

/** Solo se puede quitar antes de empezar: borrar las perdidas falsearía la cuenta. */
export function canRemovePick(pick: PracticePick, now: number): boolean {
  return pick.legs.every((leg) => Date.parse(leg.kickoffAt) > now);
}

/** Goles a los 90 minutos, que son los que cuentan para la casa; 'void' si no se jugó. */
export type MatchScore = { home: number; away: number } | 'void';

/** Lee `/summary?event=` de ESPN. Devuelve null si aún no hay resultado seguro. */
export function parseFinalScore(payload: any): MatchScore | null {
  const competition = payload?.header?.competitions?.[0];
  const status = competition?.status?.type;
  const name = String(status?.name || '');
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|FORFEIT/.test(name)) return 'void';
  if (status?.completed !== true) return null;

  const goalsOf = (side: 'home' | 'away'): number | null => {
    const team = (competition.competitors ?? []).find((c: any) => c?.homeAway === side);
    const halves = (Array.isArray(team?.linescores) ? team.linescores : [])
      .slice(0, 2)
      .map((l: any) => Number.parseInt(l?.displayValue ?? l?.value, 10));
    if (halves.length === 2 && halves.every(Number.isInteger)) return halves[0] + halves[1];
    // Sin goles por tiempo, el marcador solo sirve si no hubo prórroga
    const score = Number.parseInt(team?.score, 10);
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
  // Un partido anulado sale del parlay: cuenta como cuota 1
  const odd = played.length === legs.length ? pick.odd : played.reduce((acc, leg) => acc * leg.odd, 1);
  return { ...pick, legs, status: 'won', profit: Math.round(pick.stake * (odd - 1)) };
}

export function summarizePractice(picks: PracticePick[]): PracticeSummary {
  const settled = picks.filter((p) => p.status === 'won' || p.status === 'lost');
  return {
    settled: settled.length,
    won: settled.filter((p) => p.status === 'won').length,
    staked: settled.reduce((acc, p) => acc + p.stake, 0),
    profit: settled.reduce((acc, p) => acc + p.profit, 0)
  };
}
