import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildBacktestReport,
  clusteredMean,
  evaluateModelPredictionOutcome,
  type ModelPredictionRecord
} from '../src/services/backtesting';
import {
  captureClosingOdds,
  closingForMarket,
  fetchMatchClosing,
  parseEspnClosingOdds,
  type MatchClosingUpdate
} from '../src/services/closingOdds';
import { buildNBAH2HAnalysis } from '../src/services/nbaEngine';
import type { NBAMatchFixture } from '../src/types';

const side = (moneyLine: string) => ({ close: { moneyLine: { american: moneyLine } } });
const provider = (name: string, home: string, away: string, close: Record<string, string>) => ({
  provider: { name, priority: name === 'DraftKings' ? 1 : 5 },
  homeTeamOdds: side(home),
  awayTeamOdds: side(away),
  close: Object.fromEntries(
    Object.entries(close).map(([k, v]) => [k, { american: v }])
  )
});
// Forma real de Aston Villa–Leeds (ESPN 401878737)
const SOCCER = {
  items: [
    provider('DraftKings - Live Odds', '-20000', '+5000', { draw: '+12000', over: '+1280', under: '-3200', total: '2.5' }),
    provider('DraftKings', '+105', '+240', { draw: '+250', over: '-130', under: '+105', total: '2.5' })
  ]
};

const row = (over: Partial<ModelPredictionRecord>): ModelPredictionRecord => ({
  match_id: '1',
  market: '1X2_HOME',
  predicted_probability: 0.6,
  odds_at_pick: 1.67,
  odds_at_close: null,
  actual_result: 1,
  ...over
});
const near = (a: number, b: number, tol = 0.001) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

describe('cuotas de cierre de ESPN', () => {
  it('ignora la cuota en vivo y toma el cierre pre-partido', () => {
    const closing = parseEspnClosingOdds(SOCCER)!;
    assert.equal(closing.provider, 'DraftKings');
    near(closing.home!, 2.05);
    assert.equal(parseEspnClosingOdds({ items: [SOCCER.items[0]] }), null);
  });

  it('quita el margen y las tres probabilidades suman 1', () => {
    const closing = parseEspnClosingOdds(SOCCER)!;
    const p = ['1x2_home', '1x2_draw', '1X2_AWAY'].map((m) => closingForMarket(m, closing).fairProb!);
    near(p[0] + p[1] + p[2], 1);
    near(closingForMarket('dc_1x', closing).fairProb!, p[0] + p[1]);
    assert.equal(closingForMarket('dc_1x', closing).odd, null);
  });

  it('solo usa el precio de un total si la línea coincide', () => {
    const closing = parseEspnClosingOdds(SOCCER)!;
    near(closingForMarket('over_2.5', closing).odd!, 1.7692);
    assert.deepEqual(closingForMarket('under_3.5', closing), { odd: null, fairProb: null, line: 2.5 });
    assert.equal(closingForMarket('btts_yes', closing).fairProb, null);
  });

  it('un fallo de red deja el partido pendiente; un 404 lo cierra sin cuota', async () => {
    const reply = (status: number) => async () => ({ ok: status === 200, status, json: async () => ({}) });
    assert.equal((await fetchMatchClosing('10', false, reply(500))).resolved, false);
    assert.equal((await fetchMatchClosing('10', false, reply(404))).resolved, true);
  });

  it('consulta cada partido una sola vez y guarda todos sus picks', async () => {
    const urls: string[] = [];
    const saved: MatchClosingUpdate[] = [];
    const result = await captureClosingOdds({
      rows: [
        { id: 1, match_id: '10', market: '1X2_HOME' },
        { id: 2, match_id: '10', market: 'btts_yes' }
      ],
      normalizeId: (id) => id,
      fetchJson: async (url) => {
        urls.push(url);
        return { ok: true, status: 200, json: async () => (url.endsWith('/odds') ? SOCCER : { date: '2026-12-26T12:30Z' }) };
      },
      save: async (u) => (saved.push(u), true),
      deadlineMs: Date.now() + 5000
    });
    assert.equal(urls.length, 2);
    assert.deepEqual(result, { matchesChecked: 1, picksPriced: 1 });
    assert.deepEqual(saved[0].rowIds, [1, 2]);
    assert.equal(saved[0].kickoffAt, '2026-12-26T12:30:00.000Z');
  });
});

describe('informe de backtesting', () => {
  it('no usa como cierre una cuota que no venga de ESPN', () => {
    const report = buildBacktestReport([row({ odds_at_close: 1.5, odds_is_real: true })]);
    assert.equal(report.vsClose, null);
    assert.equal(report.clv, null);
  });

  it('la cuota justa del modelo no cuenta para CLV ni rentabilidad del pick', () => {
    const closed = { odds_at_close: 1.5, close_source: 'espn_close', close_fair_prob: 0.64 };
    const fair = buildBacktestReport([row({ ...closed, odds_is_real: false })]);
    assert.equal(fair.clv, null);
    assert.equal(fair.valuePicks, null);
    const real = buildBacktestReport([row({ ...closed, odds_is_real: true, odds_at_pick: 1.8 })]);
    near(real.clv!.mean, 20);
    near(real.valuePicks!.mean, 80);
    near(real.vsClose!.roiAtClose!.mean, 50);
  });

  it('descarta el «No» duplicado de ambos anotan y los picks posteriores al inicio', () => {
    const report = buildBacktestReport([
      row({ market: 'btts_yes', predicted_probability: 0.61 }),
      row({ market: 'btts_no', predicted_probability: 0.61, actual_result: 0 }),
      row({ match_id: '2', market: 'btts_no', predicted_probability: 0.55 }),
      row({ match_id: '3', created_at: '2026-12-26T13:00:00Z', kickoff_at: '2026-12-26T12:30:00Z' })
    ]);
    assert.deepEqual(report.excluded, { duplicatedBtts: 1, afterKickoff: 1 });
    assert.equal(report.settled, 2);
  });

  it('los picks de un mismo partido no estrechan el intervalo', () => {
    const values = [1, -1, 1, -1, 1, 1];
    const once = clusteredMean(values.map((value, i) => ({ cluster: `${i}`, value })))!;
    const tripled = clusteredMean(values.flatMap((value, i) => [0, 1, 2].map(() => ({ cluster: `${i}`, value }))))!;
    near(tripled.high! - tripled.low!, once.high! - once.low!, 1e-9);
  });

  it('solo da veredicto con 100 partidos o más', () => {
    const sample = (n: number, model: number) =>
      Array.from({ length: n }, (_, i) =>
        row({
          match_id: String(i),
          predicted_probability: model,
          actual_result: i % 2 ? 1 : 0,
          odds_at_close: 1.9,
          close_source: 'espn_close',
          close_fair_prob: 0.5
        })
      );
    assert.equal(buildBacktestReport(sample(99, 0.8)).verdict, 'INSUFFICIENT');
    assert.equal(buildBacktestReport(sample(400, 0.8)).verdict, 'MARKET_BETTER');
    assert.equal(buildBacktestReport(sample(400, 0.5)).verdict, 'NO_DIFFERENCE');
  });
});

describe('liquidación', () => {
  it('no liquida con el marcador de la prórroga', () => {
    const match = { homeScore: 2, awayScore: 1, wentToExtraTime: true };
    assert.equal(evaluateModelPredictionOutcome('1X2_HOME', match), null);
    assert.equal(evaluateModelPredictionOutcome('1X2_HOME', { ...match, wentToExtraTime: false }), 1);
    assert.equal(evaluateModelPredictionOutcome('1X2_HOME', { homeScore: NaN, awayScore: 0 }), null);
  });
});

describe('historial directo NBA', () => {
  const team = (name: string) => ({ name, shortName: name, logo: '' });
  const fixture = {
    id: 'x', espnEventId: '99', homeEspnId: '18', homeTeam: team('Knicks'), awayTeam: team('Spurs')
  } as unknown as NBAMatchFixture;
  const game = (id: string, completed: boolean, home: string, hs: string, away: string, as: string) => ({
    id, date: '2026-12-25T17:00:00Z', statusType: { completed },
    competitors: [{ homeAway: 'home', team: { id: home }, score: hs }, { homeAway: 'away', team: { id: away }, score: as }]
  });

  it('muestra solo duelos jugados y nunca inventa', () => {
    assert.equal(buildNBAH2HAnalysis(fixture, [{ events: [game('1', false, '24', '0', '18', '0')] }], 220), null);
    const h2h = buildNBAH2HAnalysis(fixture, [{ events: [game('1', true, '24', '93', '18', '91')] }], 220)!;
    assert.equal(h2h.totalMatches, 1);
    assert.equal(h2h.awayWins, 1);
    assert.equal(h2h.recentMatches[0].homeShortName, 'Spurs');
    assert.equal(h2h.underCount, 1);
  });
});
