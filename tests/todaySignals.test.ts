import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PriceComparison, ValueMatch } from '../src/services/oddsValue';
import {
  buildTodayReport,
  canRemovePick,
  eventsToSettle,
  parseFinalScore,
  settlePick,
  summarizePractice,
  toPracticePick
} from '../src/services/todaySignals';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const price = (extra: Partial<PriceComparison>): PriceComparison => ({
  selection: 'away', line: null, book: 'Betplay', odd: 1.67, referenceBook: 'Pinnacle',
  fairOdd: 1.63, fairProbPct: 61.3, edgePct: 2.4, takenAt: '2026-12-29T11:00:00.000Z', ...extra
});
const match = (eventId: string, comparisons: PriceComparison[], kickoffAt = '2026-12-30T19:45:00Z'): ValueMatch => ({
  eventId, kickoffAt, league: 'Liga', home: `Local ${eventId}`, away: `Visita ${eventId}`,
  homeLogo: '', awayLogo: '', comparisons, betplayUrl: null
});
const hearts = match('1', [price({})]);
const falkirk = match('2', [price({ odd: 3.6, fairProbPct: 29.4, edgePct: 5.9 })]);
const score = (home: number, away: number) => ({ home, away });

describe('señales de hoy', () => {
  it('solo acepta Betplay con valor creíble y una apuesta por partido', () => {
    const report = buildTodayReport([
      hearts,
      match('3', [price({ book: 'Bet365', edgePct: 5 })]),
      match('4', [price({ edgePct: 1.9 })]),
      match('5', [price({ edgePct: 15 })]),
      match('6', [price({ edgePct: 3 }), price({ selection: 'draw_or_away', edgePct: 4, odd: 1.3 })]),
      match('7', [price({})], '2026-12-29T11:00:00Z')
    ], NOW);
    assert.deepEqual(report.signals.map((s) => s.id), ['6:draw_or_away:', '1:away:']);
    assert.equal(report.matchesCompared, 4);
  });

  it('pone menos dinero cuanto más alta la cuota y calcula la cuota mínima', () => {
    const { signals } = buildTodayReport([
      hearts, falkirk, match('8', [price({ odd: 8, fairProbPct: 12.8, edgePct: 2.7 })])
    ], NOW);
    assert.deepEqual(signals.map((s) => [s.stake, s.risk]), [[10000, 'normal'], [5000, 'high'], [2500, 'very_high']]);
    assert.deepEqual(signals.map((s) => s.minOdd), [1.67, 3.47, 7.97]);
  });

  it('arma el parlay solo con dos señales del mismo día en Colombia', () => {
    const parlay = buildTodayReport([hearts, falkirk], NOW).parlay!;
    assert.equal(parlay.odd, 6.01);
    assert.equal(parlay.fairProbPct, 18);
    assert.equal(parlay.stake, 2500);
    // 03:00 UTC del 30 todavía es 29 en Colombia
    assert.equal(buildTodayReport([hearts, { ...falkirk, kickoffAt: '2026-12-30T03:00:00Z' }], NOW).parlay, null);
    assert.equal(buildTodayReport([hearts], NOW).parlay, null);
  });
});

describe('resultado final', () => {
  const payload = (name: string, completed: boolean, h: string[], a: string[], s: [string, string]) => ({
    header: { competitions: [{
      status: { type: { name, completed } },
      competitors: [
        { homeAway: 'home', score: s[0], linescores: h.map((displayValue) => ({ displayValue })) },
        { homeAway: 'away', score: s[1], linescores: a.map((displayValue) => ({ displayValue })) }
      ]
    }] }
  });
  it('cuenta solo los 90 minutos', () => {
    assert.deepEqual(parseFinalScore(payload('STATUS_FULL_TIME', true, ['0', '0'], ['0', '2'], ['0', '2'])), score(0, 2));
    assert.deepEqual(parseFinalScore(payload('STATUS_FINAL_AET', true, ['1', '0', '1', '0'], ['0', '1', '0', '0'], ['2', '1'])), score(1, 1));
    assert.equal(parseFinalScore(payload('STATUS_FINAL_AET', true, [], [], ['2', '1'])), null);
  });
  it('no inventa: en juego queda pendiente y aplazado se anula', () => {
    assert.equal(parseFinalScore(payload('STATUS_SECOND_HALF', false, ['1', '0'], ['0', '0'], ['1', '0'])), null);
    assert.equal(parseFinalScore(payload('STATUS_POSTPONED', false, [], [], ['0', '0'])), 'void');
    assert.equal(parseFinalScore({}), null);
  });
});

describe('apuestas de práctica', () => {
  const report = buildTodayReport([hearts, falkirk], NOW);
  const single = toPracticePick(report.signals[0], NOW);
  const parlay = toPracticePick(report.parlay!, NOW);

  it('gana y pierde lo que corresponde', () => {
    const won = settlePick(single, new Map([['1', score(0, 1)]]));
    const lost = settlePick(single, new Map([['1', score(1, 1)]]));
    assert.deepEqual([won.status, won.profit, lost.status, lost.profit], ['won', 6700, 'lost', -10000]);
    assert.deepEqual(summarizePractice([won, lost, single]), { settled: 2, won: 1, staked: 20000, profit: -3300 });
  });

  it('liquida todos los tipos de apuesta', () => {
    const result = (selection: PriceComparison['selection'], line: number | null, h: number, a: number) =>
      settlePick(
        toPracticePick(buildTodayReport([match('9', [price({ selection, line })])], NOW).signals[0], NOW),
        new Map([['9', score(h, a)]])
      ).status;
    assert.equal(result('home', null, 1, 0), 'won');
    assert.equal(result('draw', null, 1, 1), 'won');
    assert.equal(result('home_or_draw', null, 1, 1), 'won');
    assert.equal(result('home_or_away', null, 1, 1), 'lost');
    assert.equal(result('draw_or_away', null, 1, 0), 'lost');
    assert.equal(result('over', 2.5, 2, 1), 'won');
    assert.equal(result('under', 2.5, 2, 1), 'lost');
    assert.equal(result('btts_yes', null, 2, 0), 'lost');
    assert.equal(result('btts_no', null, 2, 0), 'won');
  });

  it('el parlay espera a las dos, pierde con una y descuenta los anulados', () => {
    const half = settlePick(parlay, new Map([['1', score(0, 1)]]));
    assert.equal(half.status, 'pending');
    assert.equal(settlePick(half, new Map([['2', score(0, 1)]])).profit, 12525);
    assert.equal(settlePick(parlay, new Map([['2', score(2, 0)]])).status, 'lost');
    assert.equal(settlePick(half, new Map([['2', 'void' as const]])).profit, 1675);
    assert.equal(settlePick(parlay, new Map([['1', 'void' as const], ['2', 'void' as const]])).status, 'void');
  });

  it('busca el resultado dos horas después y no deja borrar lo ya empezado', () => {
    const kickoff = Date.parse('2026-12-30T19:45:00Z');
    assert.deepEqual(eventsToSettle([single, parlay], kickoff + 3600_000), []);
    assert.deepEqual(eventsToSettle([single, parlay], kickoff + 2 * 3600_000), ['1', '2']);
    assert.equal(canRemovePick(single, NOW), true);
    assert.equal(canRemovePick(single, kickoff + 1), false);
  });
});
