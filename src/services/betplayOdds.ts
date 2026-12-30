/**
 * Betplay para "Cuotas con valor" (OddsPapi v4)
 * ---------------------------------------------------------------------------
 * Una consulta trae hasta 5 ligas de UNA casa. Se piden Betplay y Pinnacle seguidas, para
 * comparar cuotas del mismo momento. El plan gratuito trae 250 consultas al mes y se
 * renueva el día 1 (UTC). Rushbet se probó y se descartó: casi nunca mejora a Betplay.
 */
import {
  SNAPSHOT_TTL_MS,
  creditsAvailableToday,
  findMarketEvent,
  mergeComparisons,
  type MarketFixture
} from './marketOdds';
import { fairProbabilities, type PriceComparison, type ValueMatch, type ValueSelection } from './oddsValue';

export interface BetplayEvent {
  kickoffAt: string;
  home: string;
  away: string;
  url: string | null;
  comparisons: PriceComparison[];
}

/** Copias por liga de OddsPapi. */
export type BetplaySnapshots = Record<string, { takenAt: number; events: BetplayEvent[] }>;

export interface BetplayQuota {
  remaining: number;
  used: number;
}

const API_BASE = 'https://api.oddspapi.io/v4';
const BETPLAY = 'betplay';
const PINNACLE = 'pinnacle+30';
const LEAGUES_PER_CALL = 5;
const CALLS_PER_BATCH = 2;
const WINDOW_MS = 30 * 60 * 60 * 1000;
const KEEP_EVENTS_MS = 72 * 60 * 60 * 1000;

/** Liga de ESPN -> ligas de OddsPapi. La colombiana aparece con varios códigos según el torneo. */
const TOURNAMENTS_BY_ESPN_LEAGUE: Record<string, string[]> = {
  '650': ['241', '27070', '27072'],
  '8313': ['1335'],
  '783': ['384'],
  '5454': ['480'],
  '775': ['7'],
  '776': ['679'],
  '20296': ['34480'],
  '2395': ['23755'],
  '700': ['17'],
  '3914': ['18'],
  '3915': ['24'],
  '3916': ['25'],
  '3918': ['19'],
  '3920': ['21'],
  '740': ['8'],
  '3921': ['54'],
  '3951': ['329'],
  '730': ['23'],
  '3931': ['53'],
  '720': ['35'],
  '3927': ['44'],
  '3954': ['217'],
  '710': ['34'],
  '3926': ['182'],
  '715': ['238'],
  '725': ['37'],
  '735': ['36'],
  '3901': ['38'],
  '3946': ['52'],
  '21231': ['955'],
  '3906': ['136'],
  '630': ['325'],
  '4007': ['390'],
  '640': ['27665'],
  '760': ['27464', '27466'],
  '770': ['242'],
  '670': ['406'],
  '660': ['240'],
  '680': ['278'],
  '3934': ['693'],
  '750': ['196'],
  '3960': ['20'],
  '3945': ['40'],
  NBA: ['132']
};
/** Van primero aunque tengan menos partidos: son las que más interesan aquí. */
const PRIORITY_LEAGUES = new Set(['650', '8313', '783', '5454', 'NBA']);

interface MarketSpec {
  id: string;
  line: number | null;
  outcomes: Array<[id: string, selection: ValueSelection]>;
}

const goals = (id: number, line: number): MarketSpec => ({
  id: String(id),
  line,
  outcomes: [[String(id), 'over'], [String(id + 1), 'under']]
});

const MARKETS: MarketSpec[] = [
  { id: '101', line: null, outcomes: [['101', 'home'], ['102', 'draw'], ['103', 'away']] },
  { id: '104', line: null, outcomes: [['104', 'btts_yes'], ['105', 'btts_no']] },
  goals(108, 1.5),
  goals(1010, 2.5),
  goals(1012, 3.5),
  goals(1014, 4.5)
];

const BASKETBALL_SPORT_ID = 11;
const NBA_WINNER: MarketSpec = { id: '111', line: null, outcomes: [['111', 'home'], ['112', 'away']] };
/** Puntos totales con prórroga, de 180.5 a 259.5: el número del mercado sube de dos en dos. */
const NBA_TOTALS = Array.from({ length: 80 }, (_, i) => goals(11166 + 2 * i, 180.5 + i));

function activePrices(fixture: any, bookmaker: string, market: MarketSpec): Array<number | undefined> {
  const book = fixture?.bookmakerOdds?.[bookmaker];
  const data = book?.markets?.[market.id];
  const isOpen = book?.bookmakerIsActive === true && book.suspended !== true && data?.marketActive === true;
  return market.outcomes.map(([id]) => {
    const quote = isOpen ? data.outcomes?.[id]?.players?.['0'] : undefined;
    const price = Number(quote?.price);
    return quote?.active === true && price > 1 ? price : undefined;
  });
}

/**
 * En la NBA solo se miran el ganador y la línea principal de puntos, la más pareja en Pinnacle.
 * En las demás líneas alguna casa suele ir atrasada y aparecen ventajas que no existen.
 */
function marketsOf(reference: any): MarketSpec[] {
  if (Number(reference?.sportId) !== BASKETBALL_SPORT_ID) return MARKETS;
  const [main] = NBA_TOTALS.flatMap((market) => {
    const [over, under] = activePrices(reference, PINNACLE, market);
    return over && under ? [{ market, gap: Math.abs(over - under) }] : [];
  }).sort((a, b) => a.gap - b.gap);
  return main ? [NBA_WINNER, main.market] : [NBA_WINNER];
}

/** Solo se enlaza a Betplay: la dirección llega de un tercero. */
function betplayUrl(raw: unknown): string | null {
  try {
    const url = new URL(String(raw));
    const isBetplay = url.hostname === 'betplay.com.co' || url.hostname.endsWith('.betplay.com.co');
    return url.protocol === 'https:' && isBetplay ? url.href : null;
  } catch {
    return null;
  }
}

/** Une las dos respuestas por partido y compara Betplay con la cuota justa de Pinnacle. */
export function compareBetplay(betplay: any, pinnacle: any, now: number): Map<string, BetplayEvent[]> {
  const references = new Map<string, any>(
    (Array.isArray(pinnacle) ? pinnacle : []).map((f: any) => [String(f?.fixtureId), f])
  );
  const byTournament = new Map<string, BetplayEvent[]>();
  for (const fixture of Array.isArray(betplay) ? betplay : []) {
    const reference = references.get(String(fixture?.fixtureId));
    const kickoff = Date.parse(fixture?.startTime || '');
    if (!reference || !(kickoff > now && kickoff - now <= KEEP_EVENTS_MS)) continue;

    const comparisons = marketsOf(reference).flatMap((market): PriceComparison[] => {
      const fair = fairProbabilities(activePrices(reference, PINNACLE, market));
      if (!fair) return [];
      return activePrices(fixture, BETPLAY, market).flatMap((odd, i) =>
        odd === undefined
          ? []
          : [{
              selection: market.outcomes[i][1],
              line: market.line,
              book: 'Betplay',
              odd: Number(odd.toFixed(2)),
              referenceBook: 'Pinnacle',
              fairOdd: Number((1 / fair[i]).toFixed(2)),
              fairProbPct: Number((fair[i] * 100).toFixed(1)),
              edgePct: Number(((odd * fair[i] - 1) * 100).toFixed(1)),
              takenAt: new Date(now).toISOString()
            }]
      );
    });
    if (comparisons.length === 0) continue;
    const tournament = String(fixture.tournamentId);
    const event: BetplayEvent = {
      kickoffAt: new Date(kickoff).toISOString(),
      home: String(fixture.participant1Name || reference.participant1Name || ''),
      away: String(fixture.participant2Name || reference.participant2Name || ''),
      url: betplayUrl(fixture.bookmakerOdds?.[BETPLAY]?.fixturePath),
      comparisons
    };
    byTournament.set(tournament, [...(byTournament.get(tournament) ?? []), event]);
  }
  return byTournament;
}

function pendingTournaments(fixtures: MarketFixture[], snapshots: BetplaySnapshots, now: number, maxAgeMs: number): string[] {
  const score = new Map<string, number>();
  for (const f of fixtures) {
    const kickoff = Date.parse(f.kickoffAt);
    if (!(kickoff > now && kickoff - now <= WINDOW_MS)) continue;
    for (const id of TOURNAMENTS_BY_ESPN_LEAGUE[f.espnLeagueId] ?? []) {
      score.set(id, (score.get(id) ?? 0) + (PRIORITY_LEAGUES.has(f.espnLeagueId) ? 1000 : 1));
    }
  }
  return Array.from(score.entries())
    .filter(([id]) => !(now - (snapshots[id]?.takenAt ?? 0) < maxAgeMs))
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);
}

type JsonFetcher = (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

/** Cupo real. Esta consulta es gratis. */
async function fetchQuota(apiKey: string, fetchJson: JsonFetcher): Promise<BetplayQuota | null> {
  try {
    const res = await fetchJson(`${API_BASE}/account?apiKey=${apiKey}`);
    if (!res.ok) return null;
    const plan = (await res.json())?.subscriptions?.find((s: any) => s?.is_active);
    const limit = Number(plan?.request_limit ?? NaN);
    const used = Number(plan?.request_count ?? NaN);
    return Number.isFinite(limit) && Number.isFinite(used) ? { remaining: Math.max(0, limit - used), used } : null;
  } catch {
    return null;
  }
}

/** Actualiza un grupo de hasta 5 ligas si el ritmo diario lo permite. Sin cupo conocido no gasta. */
export async function refreshBetplay(options: {
  apiKey: string;
  fixtures: MarketFixture[];
  snapshots: BetplaySnapshots;
  fetchJson: JsonFetcher;
  now: number;
  /** Con cuántas horas de vieja se vuelve a pedir una liga. */
  maxAgeMs?: number;
}): Promise<{ snapshots: BetplaySnapshots; quota: BetplayQuota | null; changed: boolean; pendingLeagues: number }> {
  const { apiKey, fixtures, fetchJson, now } = options;
  const snapshots: BetplaySnapshots = Object.fromEntries(
    Object.entries(options.snapshots).filter(([, snap]) => now - snap.takenAt < SNAPSHOT_TTL_MS)
  );
  const pending = pendingTournaments(fixtures, snapshots, now, options.maxAgeMs ?? SNAPSHOT_TTL_MS);
  const quota = await fetchQuota(apiKey, fetchJson);
  const canSpend = quota && creditsAvailableToday(quota.remaining, quota.used, new Date(now)) >= CALLS_PER_BATCH;
  if (!canSpend || pending.length === 0) return { snapshots, quota, changed: false, pendingLeagues: pending.length };

  const batch = pending.slice(0, LEAGUES_PER_CALL);
  const load = async (bookmaker: string) => {
    quota.remaining -= 1;
    quota.used += 1;
    const res = await fetchJson(
      `${API_BASE}/odds-by-tournaments?tournamentIds=${batch.join(',')}&bookmaker=${encodeURIComponent(bookmaker)}&verbosity=3&apiKey=${apiKey}`
    );
    // 404: ninguna de esas ligas tiene cuotas ahora
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`OddsPapi ${res.status}`);
    return res.json();
  };
  try {
    // Una tras otra: el servicio exige medio segundo entre llamadas y cobra las que rechaza
    const betplay = await load(BETPLAY);
    if (Array.isArray(betplay) && betplay.length > 0) await new Promise((resolve) => setTimeout(resolve, 600));
    const pinnacle = Array.isArray(betplay) && betplay.length > 0 ? await load(PINNACLE) : [];
    const events = compareBetplay(betplay, pinnacle, now);
    for (const id of batch) snapshots[id] = { takenAt: now, events: events.get(id) ?? [] };
    return { snapshots, quota, changed: true, pendingLeagues: pending.length - batch.length };
  } catch {
    return { snapshots, quota, changed: false, pendingLeagues: pending.length };
  }
}

/** Suma las cuotas de Betplay a los partidos ya comparados. */
export function addBetplayComparisons(
  matches: ValueMatch[],
  fixtures: MarketFixture[],
  snapshots: BetplaySnapshots
): ValueMatch[] {
  const byId = new Map(matches.map((m) => [m.eventId, m]));
  for (const { espnLeagueId, ...fixture } of fixtures) {
    const events = (TOURNAMENTS_BY_ESPN_LEAGUE[espnLeagueId] ?? []).flatMap((id) => snapshots[id]?.events ?? []);
    const event = findMarketEvent({ ...fixture, espnLeagueId }, events);
    if (!event) continue;
    const comparisons = mergeComparisons(byId.get(fixture.eventId)?.comparisons ?? [], event.comparisons);
    byId.set(fixture.eventId, { ...fixture, comparisons, betplayUrl: event.url });
  }
  return Array.from(byId.values()).sort((a, b) => b.comparisons[0].edgePct - a.comparisons[0].edgePct);
}
