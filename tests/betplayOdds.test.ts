import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addBetplayComparisons, compareBetplay, refreshBetplay } from '../src/services/betplayOdds';
import type { MarketFixture } from '../src/services/marketOdds';

const NOW = Date.parse('2027-01-20T12:00:00Z');
const KICKOFF = '2027-01-20T23:00:00.000Z';
const market = (prices: Record<string, number>, marketActive = true) => ({
  marketActive,
  outcomes: Object.fromEntries(Object.entries(prices).map(([id, price]) => [id, { players: { '0': { active: true, price } } }]))
});
// Forma real de /v4/odds-by-tournaments
const feed = (book: string, markets: Record<string, unknown>, extra: Record<string, unknown> = {}) => [
  {
    fixtureId: 'id1', tournamentId: 241, startTime: KICKOFF,
    participant1Name: 'Atletico Nacional', participant2Name: 'Millonarios FC',
    bookmakerOdds: {
      [book]: {
        bookmakerIsActive: true, suspended: false,
        fixturePath: 'https://tienda.betplay.com.co/apuestas#event/1', markets, ...extra
      }
    }
  }
];
const pinnacle = feed('pinnacle+30', {
  '101': market({ '101': 2.02, '102': 3.44, '103': 3.97 }),
  '1010': market({ '1010': 1.95, '1011': 1.95 })
});
const betplay = feed('betplay', {
  '101': market({ '101': 2.2, '102': 3.2, '103': 3.6 }),
  '1010': market({ '1010': 1.9, '1011': 1.85 }),
  '104': market({ '104': 1.8, '105': 1.9 })
});
const fixture = (espnLeagueId: string, home = 'Atlético Nacional', away = 'Millonarios'): MarketFixture => ({
  eventId: `${espnLeagueId}-${home}`, espnLeagueId, kickoffAt: '2027-01-20T23:00Z', league: '', home, away, homeLogo: '', awayLogo: ''
});

describe('Betplay contra Pinnacle', () => {
  it('calcula el valor y omite mercados sin referencia', () => {
    const [event] = compareBetplay(betplay, pinnacle, NOW).get('241')!;
    const home = event.comparisons.find((c) => c.selection === 'home')!;
    assert.equal(home.book, 'Betplay');
    assert.ok(home.edgePct > 5 && home.edgePct < 8, String(home.edgePct));
    assert.equal(event.comparisons.find((c) => c.selection === 'over')!.edgePct, -5);
    assert.ok(!event.comparisons.some((c) => c.selection.startsWith('btts')));
  });

  it('en la NBA solo compara el ganador y la línea de puntos más pareja', () => {
    const nba = (book: string, markets: Record<string, unknown>) => feed(book, markets).map((f) => ({ ...f, sportId: 11, tournamentId: 132 }));
    const reference = nba('pinnacle+30', {
      '111': market({ '111': 2.08, '112': 1.819 }),
      '11254': market({ '11254': 1.92, '11255': 1.94 }),
      '11272': market({ '11272': 2.6, '11273': 1.5 })
    });
    const prices = nba('betplay', {
      '111': market({ '111': 2.2, '112': 1.73 }),
      '11254': market({ '11254': 1.91, '11255': 1.9 }),
      '11272': market({ '11272': 3.2, '11273': 1.4 })
    });
    const [event] = compareBetplay(prices, reference, NOW).get('132')!;
    assert.deepEqual(event.comparisons.map((c) => [c.selection, c.line]), [['home', null], ['away', null], ['over', 224.5], ['under', 224.5]]);
  });

  it('descarta cuotas suspendidas y enlaces que no son de Betplay', () => {
    const closed = feed('betplay', { '101': market({ '101': 9, '102': 9, '103': 9 }) }, { suspended: true });
    assert.equal(compareBetplay(closed, pinnacle, NOW).size, 0);
    const markets = betplay[0].bookmakerOdds.betplay.markets;
    const odd = feed('betplay', markets, { fixturePath: 'https://betplay.com.co.ejemplo.test/' });
    assert.equal(compareBetplay(odd, pinnacle, NOW).get('241')![0].url, null);
  });

  it('encuentra el partido de ESPN y sustituye la comparación más floja', () => {
    const events = compareBetplay(betplay, pinnacle, NOW).get('241')!;
    const { espnLeagueId: _league, ...base } = fixture('650');
    const espn = { selection: 'home' as const, line: null, book: 'DraftKings', odd: 2.1, referenceBook: 'Bet365', fairOdd: 2, fairProbPct: 50, edgePct: 5 };
    const [match] = addBetplayComparisons([{ ...base, comparisons: [espn] }], [fixture('650')], { '241': { takenAt: NOW, events } });
    assert.ok(match.comparisons.every((c) => c.book === 'Betplay'));
    assert.equal(match.betplayUrl, 'https://tienda.betplay.com.co/apuestas#event/1');
  });
});

describe('cupo de OddsPapi', () => {
  const run = async (used: number, fixtures: MarketFixture[], snapshots = {}) => {
    const calls: string[] = [];
    const result = await refreshBetplay({
      apiKey: 'k', fixtures, snapshots, now: NOW,
      fetchJson: async (url) => {
        if (url.includes('/account')) {
          return { ok: true, status: 200, json: async () => ({ subscriptions: [{ is_active: true, request_limit: 250, request_count: used }] }) };
        }
        calls.push(url);
        return { ok: true, status: 200, json: async () => (url.includes('bookmaker=betplay') ? betplay : pinnacle) };
      }
    });
    return { calls, result };
  };

  it('pide como mucho 5 ligas y pone primero la colombiana', async () => {
    const fixtures = [...['700', '700', '740', '730', '720', '710'].map((id, i) => fixture(id, `L${i}`, `V${i}`)), fixture('650')];
    const { calls, result } = await run(20, fixtures);
    assert.equal(calls.length, 2);
    const ids = new URL(calls[0]).searchParams.get('tournamentIds')!.split(',');
    assert.equal(ids.length, 5);
    assert.deepEqual(new Set(ids.slice(0, 3)), new Set(['241', '27070', '27072']));
    assert.equal(result.quota!.remaining, 228);
    assert.equal(result.snapshots['241'].events.length, 1);
    assert.equal(result.pendingLeagues, 3);
  });

  it('no gasta fuera del ritmo ni repite una liga vigente', async () => {
    assert.equal((await run(200, [fixture('650')])).calls.length, 0);
    const fresh = { '17': { takenAt: NOW - 1000, events: [] } };
    assert.equal((await run(20, [fixture('700')], fresh)).calls.length, 0);
  });
});
