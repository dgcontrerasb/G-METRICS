/**
 * Más casas para "Cuotas con valor" (The Odds API)
 * ---------------------------------------------------------------------------
 * Pinnacle trabaja con márgenes muy bajos: su cuota sin margen es la referencia de lo justo.
 * Cada liga cuesta 1 crédito y el plan gratuito trae 500 al mes. Antes de gastar se pregunta
 * el cupo real (esa consulta es gratis) y se reparte entre los días que quedan del mes.
 */
import { fairProbabilities, type PriceComparison, type ValueMatch, type ValueSelection } from './oddsValue';

export interface MarketBook {
  key: string;
  title: string;
  /** Hora de la cuota, en milisegundos. */
  at: number;
  home: number;
  draw: number;
  away: number;
}

export interface MarketEvent {
  kickoffAt: string;
  home: string;
  away: string;
  books: MarketBook[];
}

export interface LeagueSnapshot {
  takenAt: number;
  events: MarketEvent[];
}

export type MarketSnapshots = Record<string, LeagueSnapshot>;

export interface MarketFixture extends Omit<ValueMatch, 'comparisons'> {
  espnLeagueId: string;
}

export interface MarketQuota {
  remaining: number;
  used: number;
  activeSports: string[];
}

const API_BASE = 'https://api.the-odds-api.com/v4/sports';
/** Pasado este tiempo la cuota ya no se muestra y la liga se puede volver a consultar. */
export const SNAPSHOT_TTL_MS = 6 * 60 * 60 * 1000;
const FETCH_WINDOW_MS = 30 * 60 * 60 * 1000;
const MAX_LEAGUES_PER_REFRESH = 8;
const MAX_CLOCK_GAP_MS = 30 * 60 * 1000;
const REFERENCE_KEY = 'pinnacle';
/** Casas de intercambio: su cuota no descuenta la comisión y parecería mejor de lo que es. */
const EXCHANGES = new Set(['betfair_ex_eu', 'betfair_ex_uk', 'matchbook', 'smarkets']);

/** Liga de ESPN -> liga de The Odds API. La liga colombiana no existe en esa API. */
const SPORT_BY_ESPN_LEAGUE: Record<string, string> = {
  '700': 'soccer_epl',
  '3914': 'soccer_efl_champ',
  '3915': 'soccer_england_league1',
  '3916': 'soccer_england_league2',
  '3920': 'soccer_england_efl_cup',
  '740': 'soccer_spain_la_liga',
  '3921': 'soccer_spain_segunda_division',
  '3951': 'soccer_spain_copa_del_rey',
  '730': 'soccer_italy_serie_a',
  '3931': 'soccer_italy_serie_b',
  '720': 'soccer_germany_bundesliga',
  '3927': 'soccer_germany_bundesliga2',
  '3954': 'soccer_germany_dfb_pokal',
  '710': 'soccer_france_ligue_one',
  '3926': 'soccer_france_ligue_two',
  '715': 'soccer_portugal_primeira_liga',
  '725': 'soccer_netherlands_eredivisie',
  '735': 'soccer_spl',
  '3901': 'soccer_belgium_first_div',
  '3946': 'soccer_turkey_super_league',
  '21231': 'soccer_saudi_arabia_pro_league',
  '3906': 'soccer_australia_aleague',
  '775': 'soccer_uefa_champs_league',
  '776': 'soccer_uefa_europa_league',
  '20296': 'soccer_uefa_europa_conference_league',
  '2395': 'soccer_uefa_nations_league',
  '783': 'soccer_conmebol_copa_libertadores',
  '5454': 'soccer_conmebol_copa_sudamericana',
  '745': 'soccer_argentina_primera_division',
  '630': 'soccer_brazil_campeonato',
  '4007': 'soccer_brazil_serie_b',
  '640': 'soccer_chile_campeonato',
  '760': 'soccer_mexico_ligamx',
  '770': 'soccer_usa_mls',
  '750': 'soccer_japan_j_league',
  '3960': 'soccer_norway_eliteserien',
  '3945': 'soccer_sweden_allsvenskan'
};

/**
 * Créditos que se pueden gastar ahora sin quedarse corto a fin de mes: al cerrar el día
 * debe quedar al menos la parte proporcional a los días que faltan.
 */
export function creditsAvailableToday(remaining: number, used: number, now: Date): number {
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const reserved = ((remaining + used) * (daysInMonth - now.getUTCDate())) / daysInMonth;
  return Math.max(0, Math.floor(remaining - reserved));
}

/** Ligas con más partidos próximos cuya copia falta o ya venció. */
export function leaguesToRefresh(fixtures: MarketFixture[], snapshots: MarketSnapshots, now: number): string[] {
  const upcoming = new Map<string, number>();
  for (const f of fixtures) {
    const sport = SPORT_BY_ESPN_LEAGUE[f.espnLeagueId];
    const kickoff = Date.parse(f.kickoffAt);
    if (sport && kickoff > now && kickoff - now <= FETCH_WINDOW_MS) upcoming.set(sport, (upcoming.get(sport) || 0) + 1);
  }
  return Array.from(upcoming.entries())
    .filter(([sport]) => !(now - (snapshots[sport]?.takenAt ?? 0) < SNAPSHOT_TTL_MS))
    .sort((a, b) => b[1] - a[1])
    .map(([sport]) => sport);
}

function parseMarketEvents(payload: any): MarketEvent[] {
  if (!Array.isArray(payload)) return [];
  return payload
    .map((ev: any): MarketEvent => ({
      kickoffAt: String(ev?.commence_time || ''),
      home: String(ev?.home_team || ''),
      away: String(ev?.away_team || ''),
      books: (Array.isArray(ev?.bookmakers) ? ev.bookmakers : []).flatMap((b: any): MarketBook[] => {
        const market = b?.markets?.find((m: any) => m?.key === 'h2h');
        const price = (name: string) => Number(market?.outcomes?.find((o: any) => o?.name === name)?.price);
        const book = {
          key: String(b?.key || ''),
          title: String(b?.title || b?.key || ''),
          at: Date.parse(market?.last_update || b?.last_update || ''),
          home: price(ev?.home_team),
          draw: price('Draw'),
          away: price(ev?.away_team)
        };
        return book.home > 1 && book.draw > 1 && book.away > 1 && Number.isFinite(book.at) ? [book] : [];
      })
    }))
    .filter((ev) => ev.home && ev.away && ev.books.length > 0);
}

type JsonFetcher = (
  url: string
) => Promise<{ ok: boolean; status: number; json: () => Promise<any>; header: (name: string) => string | null }>;

/** Cupo real y ligas activas. No gasta créditos. */
export async function fetchMarketQuota(apiKey: string, fetchJson: JsonFetcher): Promise<MarketQuota | null> {
  try {
    const res = await fetchJson(`${API_BASE}?apiKey=${apiKey}`);
    const remaining = Number(res.header('x-requests-remaining') ?? NaN);
    const used = Number(res.header('x-requests-used') ?? NaN);
    if (!res.ok || !Number.isFinite(remaining) || !Number.isFinite(used)) return null;
    const sports = await res.json();
    return {
      remaining,
      used,
      activeSports: Array.isArray(sports) ? sports.filter((s: any) => s?.active).map((s: any) => String(s.key)) : []
    };
  } catch {
    return null;
  }
}

/** Consulta las ligas vencidas que quepan en el ritmo diario. Sin cupo conocido no gasta nada. */
export async function refreshSnapshots(options: {
  apiKey: string;
  fixtures: MarketFixture[];
  snapshots: MarketSnapshots;
  fetchJson: JsonFetcher;
  now: number;
}): Promise<{ snapshots: MarketSnapshots; quota: MarketQuota | null; changed: boolean; pendingLeagues: number }> {
  const { apiKey, fixtures, fetchJson, now } = options;
  const quota = await fetchMarketQuota(apiKey, fetchJson);
  // Lo vencido se descarta: una cuota de hace horas ya no se puede apostar
  const snapshots: MarketSnapshots = Object.fromEntries(
    Object.entries(options.snapshots).filter(([, snap]) => now - snap.takenAt < SNAPSHOT_TTL_MS)
  );
  const wanted = leaguesToRefresh(fixtures, snapshots, now);
  if (!quota) return { snapshots, quota, changed: false, pendingLeagues: wanted.length };

  const active = wanted.filter((sport) => quota.activeSports.includes(sport));
  const allowed = Math.min(MAX_LEAGUES_PER_REFRESH, creditsAvailableToday(quota.remaining, quota.used, new Date(now)));
  let updated = 0;
  await Promise.all(
    active.slice(0, allowed).map(async (sport) => {
      try {
        const res = await fetchJson(`${API_BASE}/${sport}/odds/?apiKey=${apiKey}&regions=eu&markets=h2h&oddsFormat=decimal`);
        const cost = Number(res.header('x-requests-last') ?? 0) || 0;
        quota.remaining -= cost;
        quota.used += cost;
        if (!res.ok) return;
        snapshots[sport] = { takenAt: now, events: parseMarketEvents(await res.json()) };
        updated += 1;
      } catch {
        // Sin respuesta: la liga queda pendiente para la próxima vez.
      }
    })
  );
  return { snapshots, quota, changed: updated > 0, pendingLeagues: active.length - updated };
}

const GENERIC_WORDS = new Set(['fc', 'afc', 'cf', 'sc', 'ac', 'cd', 'ud', 'sd', 'rcd', 'club', 'de', 'the']);

function teamWords(name: string): string[] {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ø/g, 'o')
    .replace(/ß/g, 'ss')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !GENERIC_WORDS.has(w));
}

/** 2 = mismo nombre, 1 = uno contiene al otro ("Wolves" no cuenta), 0 = distinto. */
function teamSimilarity(a: string, b: string): number {
  const wa = teamWords(a);
  const wb = teamWords(b);
  if (wa.length === 0 || wb.length === 0) return 0;
  if (wa.join(' ') === wb.join(' ')) return 2;
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  return short.every((w) => long.includes(w)) ? 1 : 0;
}

/**
 * Busca el mismo partido dentro de la liga y a la misma hora. Basta un equipo con nombre
 * idéntico (nadie juega dos partidos a la vez); con nombres parecidos deben coincidir los dos.
 */
export function findMarketEvent<T extends Pick<MarketEvent, 'kickoffAt' | 'home' | 'away'>>(
  fixture: MarketFixture,
  events: T[]
): T | null {
  const kickoff = Date.parse(fixture.kickoffAt);
  const scored = events
    .filter((ev) => Math.abs(Date.parse(ev.kickoffAt) - kickoff) <= 30 * 60 * 1000)
    .map((ev) => ({ ev, home: teamSimilarity(fixture.home, ev.home), away: teamSimilarity(fixture.away, ev.away) }))
    .filter(({ home, away }) => home === 2 || away === 2 || (home > 0 && away > 0))
    .sort((a, b) => b.home + b.away - (a.home + a.away));
  if (scored.length === 0) return null;
  if (scored[1] && scored[1].home + scored[1].away === scored[0].home + scored[0].away) return null;
  return scored[0].ev;
}

/** Mejor cuota de cada resultado frente a la cuota justa de Pinnacle, todas de la misma hora. */
export function compareWithReference(event: MarketEvent): PriceComparison[] {
  const reference = event.books.find((b) => b.key === REFERENCE_KEY);
  const fair = reference && fairProbabilities([reference.home, reference.draw, reference.away]);
  if (!reference || !fair) return [];
  const payers = event.books.filter(
    (b) => b.key !== REFERENCE_KEY && !EXCHANGES.has(b.key) && Math.abs(b.at - reference.at) <= MAX_CLOCK_GAP_MS
  );
  if (payers.length === 0) return [];

  return (['home', 'draw', 'away'] as const).map((selection: ValueSelection & keyof MarketBook, i) => {
    const best = payers.reduce((top, b) => (Number(b[selection]) > Number(top[selection]) ? b : top));
    const odd = Number(best[selection]);
    return {
      selection,
      line: null,
      book: best.title,
      odd: Number(odd.toFixed(2)),
      referenceBook: reference.title,
      fairOdd: Number((1 / fair[i]).toFixed(2)),
      fairProbPct: Number((fair[i] * 100).toFixed(1)),
      edgePct: Number(((odd * fair[i] - 1) * 100).toFixed(1)),
      takenAt: new Date(best.at).toISOString()
    };
  });
}

/**
 * Suma comparaciones hechas contra Pinnacle. Es mejor referencia que las casas de ESPN: de
 * estas solo se conservan las líneas de goles que Pinnacle no cubra.
 */
export function mergeComparisons(current: PriceComparison[], extra: PriceComparison[]): PriceComparison[] {
  const covered = new Set(extra.map((c) => c.line));
  const kept = current.filter((c) => c.referenceBook === 'Pinnacle' || (c.line !== null && !covered.has(c.line)));
  return [...kept, ...extra].sort((a, b) => b.edgePct - a.edgePct);
}

/** Suma las casas de The Odds API a los partidos ya comparados. */
export function addMarketComparisons(
  matches: ValueMatch[],
  fixtures: MarketFixture[],
  snapshots: MarketSnapshots
): ValueMatch[] {
  const byId = new Map(matches.map((m) => [m.eventId, m]));
  for (const { espnLeagueId, ...fixture } of fixtures) {
    const events = snapshots[SPORT_BY_ESPN_LEAGUE[espnLeagueId]]?.events;
    const event = events && findMarketEvent({ ...fixture, espnLeagueId }, events);
    const extra = event ? compareWithReference(event) : [];
    if (extra.length === 0) continue;
    const comparisons = mergeComparisons(byId.get(fixture.eventId)?.comparisons ?? [], extra);
    byId.set(fixture.eventId, { ...fixture, comparisons });
  }
  return Array.from(byId.values()).sort((a, b) => b.comparisons[0].edgePct - a.comparisons[0].edgePct);
}
