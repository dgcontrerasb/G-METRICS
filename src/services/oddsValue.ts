/**
 * Cuotas con valor (ESPN · costo $0)
 * ---------------------------------------------------------------------------
 * ESPN publica las cuotas previas de DraftKings y Bet365. Se quita el margen a una casa
 * para estimar la cuota justa y se comprueba si la OTRA paga más. Una casa nunca se
 * compara consigo misma: su propio margen haría imposible encontrar valor.
 */
import { americanPrice } from './closingOdds';

export type ValueSelection =
  | 'home' | 'draw' | 'away'
  | 'home_or_draw' | 'home_or_away' | 'draw_or_away'
  | 'over' | 'under'
  | 'btts_yes' | 'btts_no';

/** Cuotas decimales previas al partido de una casa. */
export interface BookPrices {
  home?: number;
  draw?: number;
  away?: number;
  homeOrDraw?: number;
  homeOrAway?: number;
  drawOrAway?: number;
  totalLine?: number;
  over?: number;
  under?: number;
}

export interface MatchPrices {
  draftKings: BookPrices | null;
  bet365: BookPrices | null;
}

export interface PriceComparison {
  selection: ValueSelection;
  /** Línea de goles o puntos; null en los demás mercados. */
  line: number | null;
  /** Casa que paga la cuota evaluada. */
  book: string;
  odd: number;
  /** Casa de la que sale la cuota justa. */
  referenceBook: string;
  fairOdd: number;
  fairProbPct: number;
  /** Cuánto paga de más (+) o de menos (-) frente a la cuota justa, en %. */
  edgePct: number;
  /** Hora de la cuota cuando viene de una copia guardada; las de ESPN se piden al momento. */
  takenAt?: string;
}

export interface ValueMatch {
  eventId: string;
  kickoffAt: string;
  league: string;
  home: string;
  away: string;
  homeLogo: string;
  awayLogo: string;
  comparisons: PriceComparison[];
  /** Página del partido en Betplay, si se comparó. */
  betplayUrl?: string | null;
}

export interface ValueOddsReport {
  matchesChecked: number;
  matchesWithBothBooks: number;
  matchesFailed: number;
  matches: ValueMatch[];
  updatedAt: string;
}

/** Por debajo de esto la diferencia es ruido del cálculo de la cuota justa. */
export const MIN_VALUE_PCT = 2;
/** Una diferencia mayor suele ser una cuota atrasada o equivocada, no un regalo. */
export const SUSPICIOUS_VALUE_PCT = 10;

/** Los partidos de baloncesto llevan `B:` delante de su número de ESPN. */
export const BASKETBALL_PREFIX = 'B:';
export const isBasketball = (eventId: string): boolean => eventId.startsWith(BASKETBALL_PREFIX);

/** Nombre de la apuesta en lenguaje sencillo. */
export function selectionLabel(
  c: Pick<PriceComparison, 'selection' | 'line'>,
  m: Pick<ValueMatch, 'eventId' | 'home' | 'away'>
): string {
  const unit = isBasketball(m.eventId) ? 'puntos' : 'goles';
  switch (c.selection) {
    case 'home': return `Gana ${m.home}`;
    case 'draw': return 'Empate';
    case 'away': return `Gana ${m.away}`;
    case 'home_or_draw': return `${m.home} o empate`;
    case 'home_or_away': return 'Gana cualquiera (sin empate)';
    case 'draw_or_away': return `${m.away} o empate`;
    case 'over': return `Más de ${c.line} ${unit}`;
    case 'under': return `Menos de ${c.line} ${unit}`;
    case 'btts_yes': return 'Ambos anotan: Sí';
    case 'btts_no': return 'Ambos anotan: No';
  }
}

const DRAFTKINGS_ID = '100';
const BET365_ID = '2000';

function fractionalPrice(raw: any): number | undefined {
  const text = String(raw?.value ?? '').trim();
  if (/^(evens?|evs)$/i.test(text)) return 2;
  const match = text.match(/^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/);
  if (!match || Number(match[1]) <= 0 || Number(match[2]) <= 0) return undefined;
  return Number((1 + Number(match[1]) / Number(match[2])).toFixed(4));
}

function positiveNumber(raw: unknown): number | undefined {
  const n = Number(raw ?? NaN);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Lee `/events/{id}/competitions/{id}/odds` de un partido que aún no empieza. */
export function parsePrematchPrices(payload: any): MatchPrices {
  const items: any[] = Array.isArray(payload?.items) ? payload.items : [];
  const byId = (id: string) => items.find((it) => String(it?.provider?.id) === id);

  const dk = byId(DRAFTKINGS_ID);
  // Solo campos `preMatch`: `homeTeamOdds.odds` de Bet365 pasa a ser la cuota EN VIVO al empezar.
  const b365 = byId(BET365_ID)?.bettingOdds?.teamOdds;

  return {
    draftKings: dk
      ? {
          home: americanPrice(dk.homeTeamOdds?.current?.moneyLine),
          draw: americanPrice(dk.current?.draw),
          away: americanPrice(dk.awayTeamOdds?.current?.moneyLine),
          totalLine: positiveNumber(dk.current?.total?.american),
          over: americanPrice(dk.current?.over),
          under: americanPrice(dk.current?.under)
        }
      : null,
    bet365: b365
      ? {
          home: fractionalPrice(b365.preMatchFullTimeResultHome),
          draw: fractionalPrice(b365.preMatchFullTimeResultDraw),
          away: fractionalPrice(b365.preMatchFullTimeResultAway),
          homeOrDraw: fractionalPrice(b365.preMatchDoubleChanceHomeOrDraw),
          homeOrAway: fractionalPrice(b365.preMatchDoubleChanceHomeOrAway),
          drawOrAway: fractionalPrice(b365.preMatchDoubleChanceDrawOrAway),
          totalLine: positiveNumber(b365.preMatchOverUnderHandicap?.value),
          over: fractionalPrice(b365.preMatchGoalLineOver),
          under: fractionalPrice(b365.preMatchGoalLineUnder)
        }
      : null
  };
}

/**
 * Probabilidades sin margen por el método de potencia (p = (1/cuota)^k, con suma 1).
 * Repartir el margen en proporción infla las cuotas altas y hace ver valor donde no lo hay.
 */
export function fairProbabilities(odds: Array<number | undefined>): number[] | null {
  if (odds.some((o) => !o || o <= 1)) return null;
  const implied = odds.map((o) => 1 / (o as number));
  const sum = implied.reduce((a, b) => a + b, 0);
  if (sum < 0.99 || sum > 1.3) return null;
  let low = 0.5;
  let high = 3;
  for (let i = 0; i < 50; i++) {
    const k = (low + high) / 2;
    if (implied.reduce((acc, p) => acc + p ** k, 0) > 1) low = k;
    else high = k;
  }
  const raised = implied.map((p) => p ** low);
  const total = raised.reduce((a, b) => a + b, 0);
  return raised.map((p) => p / total);
}

function compareAgainst(book: string, prices: BookPrices, referenceBook: string, reference: BookPrices): PriceComparison[] {
  const out: PriceComparison[] = [];
  const add = (selection: ValueSelection, odd: number | undefined, prob: number, line: number | null = null) => {
    if (!odd || odd <= 1) return;
    out.push({
      selection,
      line,
      book,
      odd: Number(odd.toFixed(2)),
      referenceBook,
      fairOdd: Number((1 / prob).toFixed(2)),
      fairProbPct: Number((prob * 100).toFixed(1)),
      edgePct: Number(((odd * prob - 1) * 100).toFixed(1))
    });
  };

  const result = fairProbabilities([reference.home, reference.draw, reference.away]);
  if (result) {
    const [home, draw, away] = result;
    add('home', prices.home, home);
    add('draw', prices.draw, draw);
    add('away', prices.away, away);
    add('home_or_draw', prices.homeOrDraw, home + draw);
    add('home_or_away', prices.homeOrAway, home + away);
    add('draw_or_away', prices.drawOrAway, draw + away);
  }

  // Otra línea es otra apuesta. En líneas enteras o de cuarto se devuelve dinero: la cuenta cambia.
  const line = prices.totalLine;
  if (line && line === reference.totalLine && line % 1 === 0.5) {
    const goals = fairProbabilities([reference.over, reference.under]);
    if (goals) {
      add('over', prices.over, goals[0], line);
      add('under', prices.under, goals[1], line);
    }
  }
  return out;
}

/** Compara cada casa contra la cuota justa de la otra, de mayor a menor valor. */
export function comparePrices({ draftKings, bet365 }: MatchPrices): PriceComparison[] {
  if (!draftKings || !bet365) return [];
  return [
    ...compareAgainst('DraftKings', draftKings, 'Bet365', bet365),
    ...compareAgainst('Bet365', bet365, 'DraftKings', draftKings)
  ].sort((a, b) => b.edgePct - a.edgePct);
}

type JsonFetcher = (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

/** Consulta y compara las cuotas de una lista de partidos, en paralelo y con tiempo límite. */
export async function buildValueOddsReport(options: {
  fixtures: Array<Omit<ValueMatch, 'comparisons'>>;
  fetchJson: JsonFetcher;
  deadlineMs: number;
  concurrency?: number;
}): Promise<ValueOddsReport> {
  const queue = options.fixtures.filter((f) => /^\d+$/.test(f.eventId));
  const total = queue.length;
  const matches: ValueMatch[] = [];
  let checked = 0;

  const worker = async () => {
    while (queue.length > 0 && Date.now() < options.deadlineMs) {
      const fixture = queue.shift()!;
      const url = `https://sports.core.api.espn.com/v2/sports/soccer/leagues/all/events/${fixture.eventId}/competitions/${fixture.eventId}/odds`;
      try {
        const res = await options.fetchJson(url);
        if (!res.ok && res.status !== 404) continue;
        const comparisons = res.ok ? comparePrices(parsePrematchPrices(await res.json())) : [];
        checked += 1;
        if (comparisons.length > 0) matches.push({ ...fixture, comparisons });
      } catch {
        // Sin respuesta: queda contado como no revisado.
      }
    }
  };
  await Promise.all(Array.from({ length: options.concurrency ?? 10 }, worker));

  matches.sort((a, b) => b.comparisons[0].edgePct - a.comparisons[0].edgePct);
  return {
    matchesChecked: checked,
    matchesWithBothBooks: matches.length,
    matchesFailed: total - checked,
    matches,
    updatedAt: new Date().toISOString()
  };
}
