import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addMarketComparisons,
  compareWithReference,
  creditsAvailableToday,
  findMarketEvent,
  refreshSnapshots,
  type MarketEvent,
  type MarketFixture
} from '../src/services/marketOdds';
import { parseEspnCurrentOdds } from '../src/services/nbaApiService';

const NOW = Date.parse('2027-01-10T12:00:00Z');
const KICKOFF = '2027-01-10T19:45:00Z';
const fixture = (home: string, away: string, espnLeagueId = '3914'): MarketFixture => ({
  eventId: `${home}-${away}`, espnLeagueId, kickoffAt: KICKOFF, league: '', home, away, homeLogo: '', awayLogo: ''
});
const book = (key: string, home: number, draw: number, away: number, at = NOW) => ({ key, title: key, at, home, draw, away });
const event = (home: string, away: string, books = [book('pinnacle', 2.02, 3.44, 3.97)]): MarketEvent => ({
  kickoffAt: KICKOFF, home, away, books
});

describe('cupo de The Odds API', () => {
  it('reparte los créditos entre los días del mes', () => {
    assert.equal(creditsAvailableToday(500, 0, new Date('2027-01-01T00:00:00Z')), 16);
    assert.equal(creditsAvailableToday(2, 498, new Date('2026-12-28T00:00:00Z')), 0);
    assert.equal(creditsAvailableToday(20, 480, new Date('2027-01-31T00:00:00Z')), 20);
  });

  const fetcher = (remaining: number, calls: string[]) => async (url: string) => {
    const paid = url.includes('/odds/');
    if (paid) calls.push(url.match(/sports\/(\w+)/)![1]);
    return {
      ok: true,
      status: 200,
      json: async () => (paid ? [] : [{ key: 'soccer_efl_champ', active: true }, { key: 'soccer_epl', active: true }]),
      header: (name: string) =>
        ({ 'x-requests-remaining': String(remaining), 'x-requests-used': String(500 - remaining), 'x-requests-last': paid ? '1' : '0' })[name] ?? null
    };
  };
  const fixtures = [fixture('A', 'B'), fixture('C', 'D'), fixture('E', 'F', '700'), fixture('G', 'H', '650')];

  it('no gasta si va por encima del ritmo ni si no conoce el cupo', async () => {
    const calls: string[] = [];
    const base = { apiKey: 'k', fixtures, snapshots: {}, now: NOW };
    const tight = await refreshSnapshots({ ...base, fetchJson: fetcher(100, calls) });
    assert.equal(tight.pendingLeagues, 2);
    const offline = await refreshSnapshots({ ...base, fetchJson: async () => { throw new Error('red'); } });
    assert.equal(offline.quota, null);
    assert.deepEqual(calls, []);
  });

  it('consulta solo ligas con partidos cuya copia venció', async () => {
    const calls: string[] = [];
    const hour = 60 * 60 * 1000;
    const result = await refreshSnapshots({
      apiKey: 'k', fixtures, now: NOW, fetchJson: fetcher(450, calls),
      snapshots: { soccer_epl: { takenAt: NOW - hour, events: [] }, soccer_efl_champ: { takenAt: NOW - 7 * hour, events: [] } }
    });
    assert.deepEqual(calls, ['soccer_efl_champ']);
    assert.equal(result.quota!.remaining, 449);
    assert.equal(result.snapshots.soccer_efl_champ.takenAt, NOW);
  });
});

describe('emparejar partidos entre ESPN y The Odds API', () => {
  it('reconoce nombres distintos del mismo equipo', () => {
    const events = [event('Troyes', 'Rennes'), event('Benfica', 'Sporting Lisbon'), event('Al-Faisaly KSA FC', 'Al-Riyadh')];
    assert.equal(findMarketEvent(fixture('Troyes', 'Stade Rennais'), events), events[0]);
    assert.equal(findMarketEvent(fixture('Benfica', 'Sporting CP'), events), events[1]);
    assert.equal(findMarketEvent(fixture('Al Faisaly', 'Al Riyadh'), events), events[2]);
  });

  it('no confunde equipos de la misma ciudad ni otra hora', () => {
    const events = [event('Sheffield Wednesday', 'Hull City'), event('Paris Saint Germain', 'Lens')];
    assert.equal(findMarketEvent(fixture('Sheffield United', 'Derby County'), events), null);
    assert.equal(findMarketEvent(fixture('Paris FC', 'Lyon'), events), null);
    assert.equal(findMarketEvent({ ...fixture('Troyes', 'Rennes'), kickoffAt: '2027-01-10T15:00:00Z' }, [event('Troyes', 'Rennes')]), null);
  });
});

describe('comparar con Pinnacle', () => {
  it('elige la mejor cuota y descarta casas de intercambio y cuotas de otra hora', () => {
    const best = compareWithReference(
      event('Millwall', 'Portsmouth', [
        book('pinnacle', 2.02, 3.44, 3.97),
        book('betsson', 2.15, 3.3, 3.8),
        book('betfair_ex_eu', 9, 9, 9),
        book('onexbet', 5, 5, 5, NOW - 2 * 60 * 60 * 1000)
      ])
    );
    assert.equal(best[0].book, 'betsson');
    assert.equal(best[0].odd, 2.15);
    assert.ok(best[0].edgePct > 2 && best[0].edgePct < 6, String(best[0].edgePct));
    assert.ok(best[1].edgePct < 0);
  });

  it('sin Pinnacle no inventa una referencia', () => {
    assert.deepEqual(compareWithReference(event('A', 'B', [book('betsson', 2, 3, 4)])), []);
  });

  it('Pinnacle sustituye el ganador de ESPN y conserva los goles', () => {
    const { espnLeagueId: _league, ...base } = fixture('Millwall', 'Portsmouth');
    const espn = { book: 'DraftKings', odd: 2.05, referenceBook: 'Bet365', fairOdd: 2, fairProbPct: 50, edgePct: 2.3 };
    const books = [book('pinnacle', 2.02, 3.44, 3.97), book('betsson', 2.0, 3.3, 3.8)];
    const [match] = addMarketComparisons(
      [{ ...base, comparisons: [{ ...espn, selection: 'home', line: null }, { ...espn, selection: 'over', line: 2.5 }] }],
      [fixture('Millwall', 'Portsmouth')],
      { soccer_efl_champ: { takenAt: NOW, events: [event('Millwall', 'Portsmouth', books)] } }
    );
    assert.deepEqual(match.comparisons.filter((c) => c.referenceBook === 'Bet365').map((c) => c.selection), ['over']);
    assert.equal(match.comparisons.length, 4);
  });

  it('agrega partidos que ESPN no podía comparar', () => {
    const books = [book('pinnacle', 2.02, 3.44, 3.97), book('betsson', 2.15, 3.3, 3.8)];
    const matches = addMarketComparisons([], [fixture('Millwall', 'Portsmouth')], {
      soccer_efl_champ: { takenAt: NOW, events: [event('Millwall', 'Portsmouth', books)] }
    });
    assert.equal(matches.length, 1);
    assert.equal(matches[0].comparisons.length, 3);
  });
});

describe('cuota vigente de la NBA en ESPN', () => {
  it('lee ganador, hándicap y total sin gastar cupo', () => {
    const side = (line: string, odds: string) => ({ close: { line, odds } });
    const odds = parseEspnCurrentOdds({
      provider: { name: 'DraftKings' },
      moneyline: { home: side('', '-179'), away: side('', '+150') },
      pointSpread: { home: side('-4.5', '-110'), away: side('+4.5', '-109') },
      total: { over: side('o223.5', '-108'), under: side('u223.5', '-112') }
    })!;
    assert.deepEqual([odds.homeMoneyline, odds.awayMoneyline, odds.spreadPoint, odds.totalPoint], [1.56, 2.5, -4.5, 223.5]);
    assert.equal(odds.homeSpreadOdds, 1.91);
    assert.equal(parseEspnCurrentOdds(undefined), undefined);
  });
});
