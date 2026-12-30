import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PriceComparison, ValueMatch } from '../src/services/oddsValue';
import type { BasketballForecast } from '../src/services/basketballTopics';
import type { SoccerForecast } from '../src/services/soccerTopics';
import {
  chooseRecommended,
  eventsToSettle,
  followBase,
  forecastChance,
  parseFinalScore,
  settlePick,
  type PracticePick
} from '../src/services/todaySignals';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const TODAY = '2026-12-29T19:45:00Z';
const price = (extra: Partial<PriceComparison> = {}): PriceComparison => ({
  selection: 'away', line: null, book: 'Betplay', odd: 1.67, referenceBook: 'Pinnacle',
  fairOdd: 1.63, fairProbPct: 61.3, edgePct: 2.4, takenAt: '2026-12-29T11:00:00.000Z', ...extra
});
const match = (eventId: string, comparisons: PriceComparison[], kickoffAt = TODAY): ValueMatch => ({
  eventId, kickoffAt, league: 'Liga', home: `Local ${eventId}`, away: `Visita ${eventId}`,
  homeLogo: '', awayLogo: '', comparisons, betplayUrl: null
});
const forecast = (home: number, draw: number, away: number): SoccerForecast => ({
  rec: ['win_away', null, away],
  win: { options: [['win_home', null, home], ['draw', null, draw], ['win_away', null, away]], best: 2 },
  goals: { options: [], best: 0, bars: [10, 20, 25, 20, 15, 6, 4] },
  corners: { options: [], best: 0 },
  cards: { options: [], best: 0 },
  btts: ['btts_no', null, 55]
});
const choose = (matches: ValueMatch[], saved: PracticePick[] = [], ours = forecast(18, 24, 58), now = NOW) =>
  chooseRecommended({ sport: 'S', matches, forecasts: new Map(matches.map((m) => [m.eventId, ours])), saved, now });
const score = (home: number, away: number) => ({ home, away });

describe('elegir las recomendadas', () => {
  it('descarta otras casas, ventajas increíbles, cuotas altas o viejas y partidos de otro día', () => {
    const picks = choose([
      match('1', [price()]),
      match('2', [price({ book: 'Bet365' })]),
      match('3', [price({ edgePct: 1.9 })]),
      match('4', [price({ edgePct: 15 })]),
      match('5', [price({ odd: 3.6, edgePct: 5 })]),
      match('6', [price({ takenAt: '2026-12-29T09:00:00.000Z' })]),
      match('7', [price()], '2026-12-29T11:00:00Z'),
      match('8', [price()], '2026-12-30T19:45:00Z')
    ]);
    assert.deepEqual(picks.map((p) => p.legs[0].eventId), ['1']);
    assert.deepEqual([picks[0].id, picks[0].day, picks[0].stake, picks[0].minOdd], ['rec:S:2026-12-29:1', '2026-12-29', 1000, 1.67]);
  });

  it('no recomienda si nuestro pronóstico la contradice o no existe', () => {
    assert.equal(choose([match('1', [price()])], [], forecast(30, 25, 45)).length, 0);
    assert.equal(chooseRecommended({ sport: 'S', matches: [match('1', [price()])], forecasts: new Map(), saved: [], now: NOW }).length, 0);
  });

  it('guarda como mucho 3 al día, una por partido, y no repite', () => {
    const matches = ['1', '2', '3', '4', '5'].map((id, i) =>
      match(id, [price({ edgePct: 3 + i }), price({ selection: 'draw_or_away', odd: 1.9, edgePct: 2.1 })]));
    const first = choose(matches);
    assert.deepEqual(first.map((p) => p.legs[0].eventId), ['5', '4', '3']);
    assert.equal(choose(matches, first).length, 0);
    const more = choose(matches, first.slice(0, 2));
    assert.deepEqual(more.map((p) => [p.id, p.legs[0].eventId]), [['rec:S:2026-12-29:3', '3']]);
  });

  it('lee nuestra probabilidad para cada tipo de apuesta', () => {
    const f = forecast(50, 30, 20);
    const chance = (selection: PriceComparison['selection'], line: number | null = null) => forecastChance(f, { selection, line });
    assert.deepEqual(
      [chance('home'), chance('home_or_draw'), chance('under', 2.5), chance('over', 2.5), chance('btts_yes')],
      [50, 80, 55, 45, 45]
    );
    assert.equal(forecastChance({ ...f, goals: { options: [], best: 0 } }, { selection: 'over', line: 2.5 }), null);
  });
});

describe('NBA', () => {
  const ours: BasketballForecast = { win: [40, 60], score: [110, 114], trial: { pts: [224.5, 50, 224], thr: [24.5, 50, 25], q1: [55.5, 50, 56], h1: [111.5, 50, 112] } };
  const total = price({ selection: 'under', line: 230.5, odd: 1.95, fairProbPct: 53, edgePct: 3.3 });
  const matches = [match('B:9', [total]), match('9', [price()])];

  it('se elige aparte del fútbol, con sus palabras y su propio cupo', () => {
    const saved = choose([match('9', [price()])]);
    const picks = chooseRecommended({ sport: 'B', matches, forecasts: new Map([['B:9', ours]]), saved, now: NOW });
    assert.deepEqual(picks.map((p) => [p.id, p.legs[0].label]), [['rec:B:2026-12-29:1', 'Menos de 230.5 puntos']]);
    const settle = (h: number, a: number) => settlePick(picks[0], new Map([['B:9', score(h, a)]])).status;
    assert.deepEqual([settle(110, 112), settle(120, 112)], ['won', 'lost']);
  });

  it('lleva nuestro total de puntos a la línea de la casa', () => {
    const chance = (selection: PriceComparison['selection'], line: number | null = null) => Math.round(forecastChance(ours, { selection, line })!);
    assert.deepEqual([chance('home'), chance('away'), chance('over', 224.5), chance('over', 230.5), chance('under', 230.5)], [40, 60, 50, 32, 68]);
    assert.equal(forecastChance({ ...ours, trial: null }, { selection: 'over', line: 224.5 }), null);
  });

  it('cuenta el marcador final completo, con prórroga', () => {
    const team = (homeAway: string, points: string) => ({ homeAway, score: points, linescores: Array(5).fill({ displayValue: '20' }) });
    const payload = (completed: boolean) => ({ header: { competitions: [{ status: { type: { name: 'STATUS_FINAL', completed } }, competitors: [team('home', '121'), team('away', '118')] }] } });
    assert.deepEqual(parseFinalScore(payload(true), 'B'), score(121, 118));
    assert.equal(parseFinalScore(payload(false), 'B'), null);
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

describe('resultados y cuenta', () => {
  const single = choose([match('1', [price()])])[0];
  const other = { ...single, legs: [{ ...single.legs[0], eventId: '2' }] };
  // Así quedaron guardadas algunas anotadas a mano antes
  const double: PracticePick = { ...single, id: '1+2', odd: 6.01, stake: 2500, legs: [single.legs[0], { ...other.legs[0], odd: 3.6 }] };

  it('gana y pierde lo que corresponde', () => {
    const won = settlePick(single, new Map([['1', score(0, 1)]]));
    const lost = settlePick(single, new Map([['1', score(1, 1)]]));
    assert.deepEqual([won.status, won.profit, lost.status, lost.profit], ['won', 670, 'lost', -1000]);
    const account = followBase([won, lost, single], 20_000);
    assert.deepEqual(account, { settled: 2, won: 1, stake: 1000, balance: 19_670, ranOut: false });
    assert.equal(followBase([won, lost], 100_000).balance, 98_350);
  });

  it('deja de apostar cuando la base se acaba', () => {
    const at = (day: number) => `2027-01-${String(day).padStart(2, '0')}T20:00:00Z`;
    const finished = (status: 'won' | 'lost', day: number): PracticePick =>
      ({ ...single, status, legs: [{ ...single.legs[0], kickoffAt: at(day) }] });
    const picks = [finished('won', 25), ...Array.from({ length: 20 }, (_, i) => finished('lost', i + 1))];
    assert.deepEqual(followBase(picks, 20_000), { settled: 21, won: 1, stake: 1000, balance: 0, ranOut: true });
  });

  it('liquida todos los tipos de apuesta', () => {
    const result = (selection: PriceComparison['selection'], line: number | null, h: number, a: number) =>
      settlePick({ ...single, legs: [{ ...single.legs[0], selection, line }] }, new Map([['1', score(h, a)]])).status;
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

  it('las dobles anotadas antes esperan a las dos, pierden con una y descuentan los anulados', () => {
    const half = settlePick(double, new Map([['1', score(0, 1)]]));
    assert.equal(half.status, 'pending');
    assert.equal(settlePick(half, new Map([['2', score(0, 1)]])).profit, 12525);
    assert.equal(settlePick(double, new Map([['2', score(2, 0)]])).status, 'lost');
    assert.equal(settlePick(half, new Map([['2', 'void' as const]])).profit, 1675);
    assert.equal(settlePick(double, new Map([['1', 'void' as const], ['2', 'void' as const]])).status, 'void');
  });

  it('busca el resultado dos horas después', () => {
    const kickoff = Date.parse(TODAY);
    assert.deepEqual(eventsToSettle([single, other], kickoff + 3600_000), []);
    assert.deepEqual(eventsToSettle([single, other], kickoff + 2 * 3600_000), ['1', '2']);
  });
});
