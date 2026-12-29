/**
 * Cuotas de cierre reales (ESPN · costo $0)
 * ---------------------------------------------------------------------------
 * El marcador de ESPN borra las cuotas cuando el partido termina, pero su API
 * "core" conserva apertura y cierre por partido. Este módulo las interpreta y
 * asigna a cada pick su cuota de cierre y la probabilidad del mercado sin margen.
 */

export interface EspnClosingOdds {
  provider: string;
  home?: number;
  away?: number;
  draw?: number;
  totalLine?: number;
  over?: number;
  under?: number;
}

export interface MarketClosing {
  /** Cuota decimal de cierre; null si ESPN no cotiza ese mercado o esa línea. */
  odd: number | null;
  /** Probabilidad del mercado al cierre, sin el margen de la casa (0..1). */
  fairProb: number | null;
  /** Línea de cierre en mercados de totales. */
  line: number | null;
}

export interface ClosingCaptureRow {
  id: number;
  match_id: string;
  market: string;
}

export interface MatchClosingResult {
  /** false cuando hubo un fallo de red: el partido se reintenta en la próxima pasada. */
  resolved: boolean;
  closing: EspnClosingOdds | null;
  kickoffAt: string | null;
}

export interface MatchClosingUpdate {
  rowIds: number[];
  kickoffAt: string | null;
  priced: Array<{ id: number; closing: MarketClosing }>;
}

export function americanPrice(raw: unknown): number | undefined {
  const text = String((raw as any)?.american ?? raw ?? '').trim().toUpperCase();
  if (!text) return undefined;
  if (text === 'EVEN' || text === 'EV') return 2;
  const n = Number(text.replace('+', ''));
  if (!Number.isFinite(n) || Math.abs(n) < 100) return undefined;
  return Number((n > 0 ? 1 + n / 100 : 1 + 100 / Math.abs(n)).toFixed(4));
}

/** Reparte el margen de la casa en proporción; null si las cuotas no forman un mercado creíble. */
export function removeMargin(odds: Array<number | undefined>): number[] | null {
  if (odds.some((o) => !o || o <= 1)) return null;
  const implied = odds.map((o) => 1 / (o as number));
  const sum = implied.reduce((a, b) => a + b, 0);
  if (sum < 0.99 || sum > 1.3) return null;
  return implied.map((p) => p / sum);
}

/**
 * Lee la respuesta de `/events/{id}/competitions/{id}/odds`.
 * Descarta los proveedores "Live Odds": su campo `close` es la última cuota EN VIVO.
 */
export function parseEspnClosingOdds(payload: any): EspnClosingOdds | null {
  const items: any[] = Array.isArray(payload?.items) ? payload.items : [];
  const candidates = items
    .filter((it) => !/live/i.test(String(it?.provider?.name || '')))
    .sort((a, b) => Number(b?.provider?.priority ?? 0) - Number(a?.provider?.priority ?? 0));

  for (const it of candidates) {
    const totalLine = Number(it?.close?.total?.american ?? NaN);
    const closing: EspnClosingOdds = {
      provider: String(it?.provider?.name || 'ESPN'),
      home: americanPrice(it?.homeTeamOdds?.close?.moneyLine),
      away: americanPrice(it?.awayTeamOdds?.close?.moneyLine),
      draw: americanPrice(it?.close?.draw),
      totalLine: Number.isFinite(totalLine) && totalLine > 0 ? totalLine : undefined,
      over: americanPrice(it?.close?.over),
      under: americanPrice(it?.close?.under)
    };
    if ((closing.home && closing.away) || (closing.totalLine && closing.over && closing.under)) {
      return closing;
    }
  }
  return null;
}

/** Cierre que corresponde a un mercado de `model_predictions`. */
export function closingForMarket(market: string, closing: EspnClosingOdds | null): MarketClosing {
  const none: MarketClosing = { odd: null, fairProb: null, line: null };
  if (!closing) return none;
  const m = String(market || '').trim().toLowerCase();

  if (m.startsWith('1x2_') || m.startsWith('dc_')) {
    const fair = removeMargin([closing.home, closing.draw, closing.away]);
    if (!fair) return none;
    const [pHome, pDraw, pAway] = fair;
    if (m === '1x2_home') return { odd: closing.home!, fairProb: pHome, line: null };
    if (m === '1x2_draw') return { odd: closing.draw!, fairProb: pDraw, line: null };
    if (m === '1x2_away') return { odd: closing.away!, fairProb: pAway, line: null };
    // ESPN no publica precio de doble oportunidad, pero su probabilidad sale del 1X2
    if (m === 'dc_1x') return { odd: null, fairProb: pHome + pDraw, line: null };
    if (m === 'dc_x2') return { odd: null, fairProb: pAway + pDraw, line: null };
    return none;
  }

  if (m === 'nba_ml_home' || m === 'nba_ml_away') {
    const fair = removeMargin([closing.home, closing.away]);
    if (!fair) return none;
    return m === 'nba_ml_home'
      ? { odd: closing.home!, fairProb: fair[0], line: null }
      : { odd: closing.away!, fairProb: fair[1], line: null };
  }

  const total = m.match(/^(?:nba_)?(over|under)_(\d+(?:\.\d+)?)$/);
  if (total && closing.totalLine) {
    // Otra línea es otra apuesta: se guarda la línea de cierre, pero no su precio
    if (Math.abs(Number(total[2]) - closing.totalLine) > 0.01) return { ...none, line: closing.totalLine };
    const fair = removeMargin([closing.over, closing.under]);
    if (!fair) return { ...none, line: closing.totalLine };
    return total[1] === 'over'
      ? { odd: closing.over!, fairProb: fair[0], line: closing.totalLine }
      : { odd: closing.under!, fairProb: fair[1], line: closing.totalLine };
  }

  return none;
}

type JsonFetcher = (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

const BASKETBALL_LEAGUES = ['nba', 'mens-college-basketball', 'womens-college-basketball', 'wnba', 'fiba'];

/** Consulta el cierre y la hora real de inicio de un partido ya jugado. */
export async function fetchMatchClosing(
  eventId: string,
  isBasketball: boolean,
  fetchJson: JsonFetcher
): Promise<MatchClosingResult> {
  const unresolved: MatchClosingResult = { resolved: false, closing: null, kickoffAt: null };
  if (!/^\d+$/.test(eventId)) return { resolved: true, closing: null, kickoffAt: null };
  const sport = isBasketball ? 'basketball' : 'soccer';
  const leagues = isBasketball ? BASKETBALL_LEAGUES : ['all'];

  for (const league of leagues) {
    const base = `https://sports.core.api.espn.com/v2/sports/${sport}/leagues/${league}/events/${eventId}`;
    try {
      const eventRes = await fetchJson(base);
      if (eventRes.status === 404) continue;
      if (!eventRes.ok) return unresolved;
      const kickoffMs = Date.parse(String((await eventRes.json())?.date || ''));
      const kickoffAt = Number.isFinite(kickoffMs) ? new Date(kickoffMs).toISOString() : null;

      const oddsRes = await fetchJson(`${base}/competitions/${eventId}/odds`);
      if (oddsRes.status === 404) return { resolved: true, closing: null, kickoffAt };
      if (!oddsRes.ok) return unresolved;
      return { resolved: true, closing: parseEspnClosingOdds(await oddsRes.json()), kickoffAt };
    } catch {
      return unresolved;
    }
  }
  return { resolved: true, closing: null, kickoffAt: null };
}

/**
 * Completa el cierre de los picks ya liquidados, partido a partido y en paralelo.
 * Se detiene en `deadlineMs`; lo que falte queda pendiente para la próxima pasada.
 */
export async function captureClosingOdds(options: {
  rows: ClosingCaptureRow[];
  normalizeId: (matchId: string) => string;
  fetchJson: JsonFetcher;
  save: (update: MatchClosingUpdate) => Promise<boolean>;
  deadlineMs: number;
  concurrency?: number;
}): Promise<{ matchesChecked: number; picksPriced: number }> {
  const byMatch = new Map<string, ClosingCaptureRow[]>();
  for (const row of options.rows) {
    const basketball = String(row.market).toLowerCase().startsWith('nba_');
    const key = `${basketball ? 'b' : 's'}:${options.normalizeId(row.match_id)}`;
    byMatch.set(key, [...(byMatch.get(key) || []), row]);
  }

  const queue = Array.from(byMatch.entries());
  let matchesChecked = 0;
  let picksPriced = 0;

  const worker = async () => {
    while (queue.length > 0 && Date.now() < options.deadlineMs) {
      const [key, rows] = queue.shift()!;
      const result = await fetchMatchClosing(key.slice(2), key.startsWith('b:'), options.fetchJson);
      if (!result.resolved) continue;
      const priced = rows
        .map((row) => ({ id: row.id, closing: closingForMarket(row.market, result.closing) }))
        .filter(({ closing }) => closing.odd !== null || closing.fairProb !== null || closing.line !== null);
      const saved = await options.save({ rowIds: rows.map((r) => r.id), kickoffAt: result.kickoffAt, priced });
      if (!saved) continue;
      matchesChecked += 1;
      picksPriced += priced.filter(({ closing }) => closing.fairProb !== null).length;
    }
  };

  await Promise.all(Array.from({ length: options.concurrency ?? 10 }, worker));
  return { matchesChecked, picksPriced };
}
