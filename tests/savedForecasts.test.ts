import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapApiSportsFixture } from '../src/services/apiService';
import { basketballForecast, buildBasketballPicks } from '../src/services/basketballTopics';
import { basketballEntry, createForecastStore, soccerEntry, type ForecastRows, type SavedForecast } from '../src/services/forecastStore';
import { mergeDays, soccerResults } from '../src/services/historicalAuditService';
import { calculateMatchAnalysis } from '../src/services/mathEngine';
import { calculateNBAAnalysis } from '../src/services/nbaEngine';
import type { SoccerBasis } from '../src/services/soccerModel';
import { buildMatchPicks, EASY_KIND, optionKind, soccerForecast, type SoccerForecast } from '../src/services/soccerTopics';
import type { NBAMatchFixture } from '../src/types';

const HOUR = 3_600_000;
const basis: SoccerBasis = {
  goals: [1.9, 1], corners: null, cards: null, hasStats: false, league: { goals: [1.5, 1.2], corners: 9.5, cards: 4.2 },
  normal: { win_home: 0.44, win_away: 0.3, dc_1x: 0.7, dc_x2: 0.56, btts_yes: 0.52, 'goals_over1.5': 0.76, 'goals_over2.5': 0.53, 'goals_over3.5': 0.3 }
};
const raw = (id: number, startsIn: number, short = 'NS', goals: [number, number] | null = null): any => ({
  espnEventId: String(id),
  basis,
  fixture: { id, timestamp: Math.floor((Date.now() + startsIn) / 1000), status: { short, elapsed: goals ? 90 : null } },
  league: { id: 1, name: 'Premier League', country: 'Inglaterra' },
  teams: { home: { id: 1, name: 'Arsenal' }, away: { id: 2, name: 'Everton' } },
  goals: { home: goals?.[0] ?? null, away: goals?.[1] ?? null }
});
const memory = (rows: Record<string, SavedForecast> = {}) => {
  const table: ForecastRows & { rows: typeof rows } = {
    rows,
    read: async (ids) => Object.fromEntries(ids.filter((id) => rows[id]).map((id) => [id, rows[id]])),
    insert: async (fresh) => { for (const [id, f] of Object.entries(fresh)) rows[id] ||= f; }
  };
  return table;
};

test('solo se guarda lo que aún no empieza y juega en las próximas horas', async () => {
  const table = memory();
  await createForecastStore(table)([
    raw(1, 2 * HOUR), raw(2, 50 * HOUR), raw(3, -HOUR, '2H', [1, 0]), raw(4, -3 * HOUR, 'FT', [2, 0]), raw(5, -60_000), raw(6, HOUR, 'PST')
  ], soccerEntry);
  assert.deepEqual(Object.keys(table.rows), ['S:1']);
});

test('el primero que se guarda es el que vale, aunque otra visita llegue después', async () => {
  const table = memory();
  const [first] = await createForecastStore(table)([raw(1, 2 * HOUR)], soccerEntry);
  const original = JSON.stringify(first.forecast);
  const later = { ...raw(1, 2 * HOUR), externalOdds: { homeWin: 9, draw: 5, awayWin: 1.2 } };
  await createForecastStore(table)([later], soccerEntry);
  assert.equal(JSON.stringify(later.forecast), original);
  // Dos servidores a la vez: gana la fila que ya estaba en la tabla.
  const other = { ...(first.forecast as SavedForecast), at: 5 };
  const race: ForecastRows = { read: (() => { let n = 0; return async () => (n++ ? { 'S:1': other } : {}) as Record<string, SavedForecast>; })(), insert: async () => {} };
  const [mine] = await createForecastStore(race)([raw(1, 2 * HOUR)], soccerEntry);
  assert.equal(mine.forecast.at, 5);
});

test('si no se puede leer lo guardado, no se inventa nada', async () => {
  const broken: ForecastRows = { read: async () => { throw new Error('sin conexión'); }, insert: async () => assert.fail('no debe guardar') };
  const [f] = await createForecastStore(broken)([{ ...raw(1, 2 * HOUR), forecast: { at: 1 } as SavedForecast }], soccerEntry);
  assert.equal(f.forecast, undefined);
});

test('un partido terminado sin pronóstico guardado no muestra ni cuenta nada', () => {
  const f = mapApiSportsFixture(raw(4, -3 * HOUR, 'FT', [2, 0]), '');
  assert.equal(buildMatchPicks(f, calculateMatchAnalysis(f)), null);
  assert.deepEqual(soccerResults(f), []);
  const game = { ...f, status: 'FINISHED' } as unknown as NBAMatchFixture;
  assert.equal(buildBasketballPicks(game, {} as never), null);
});

test('lo que se ve antes del partido es lo mismo que se comprueba después', async () => {
  const table = memory();
  const [before] = await createForecastStore(table)([raw(1, 2 * HOUR)], soccerEntry);
  const see = (r: object) => { const f = mapApiSportsFixture(r, ''); return { f, p: buildMatchPicks(f, calculateMatchAnalysis(f))! }; };
  const [after] = await createForecastStore(table)([raw(1, -3 * HOUR, 'FT', [0, 5])], soccerEntry);
  const a = see(before).p;
  const { f, p: b } = see(after);
  assert.deepEqual([b.picks.rec!.label, b.picks.rec!.prob], [a.picks.rec!.label, a.picks.rec!.prob]);
  assert.equal(a.picks.rec!.hit, null);
  assert.equal(b.picks.goals.hit, b.picks.goals.label.startsWith('Más'));
  assert.ok(b.savedAt);
  assert.equal(soccerResults(f).filter((x) => x.main).length, b.picks.rec!.hit === null ? 0 : 1);
});

test('cada tipo de recomendado se comprueba con su propio resultado', () => {
  const base = mapApiSportsFixture(raw(1, -3 * HOUR, 'FT', [1, 1]), '');
  const forecast = soccerForecast(mapApiSportsFixture(raw(1, HOUR), ''));
  const cases: [NonNullable<SoccerForecast['rec']>, boolean | null][] = [
    [['dc_1x', null, 70], true], [['win_home', null, 60], false], [['draw', null, 40], true], [['goals_over', 1.5, 70], true], [['goals_over', 2.5, 70], false],
    [['goals_under', 3.5, 70], true], [['btts_no', null, 60], false], [['corners_over', 8.5, 60], null], [['home_shots_over', 3.5, 60], null], [['half_2h_goal', null, 70], null]
  ];
  for (const [rec, expected] of cases) {
    const f = { ...base, id: rec.join('-'), forecast: { ...forecast, rec } };
    assert.equal(buildMatchPicks(f, { ...calculateMatchAnalysis(f) })!.picks.rec!.hit, expected, rec[0]);
  }
});

test('en baloncesto, sin puntos por cuarto oficiales no se marca el cuarto', () => {
  const team = (name: string, wins: number) => ({ id: 1, name, shortName: name, nickname: name, city: name, logo: '', conference: 'Este', wins, losses: 30 - wins, pace: 99, offensiveRating: 115, defensiveRating: 110, netRating: 0, threePointAttemptRate: 0.41, threePointPct: 36.5, restDays: 1 });
  const before = { id: 'q', date: '2026-12-28', time: '19:00', status: 'SCHEDULED', league: { name: 'NBA' }, homeTeam: team('Norte', 24), awayTeam: team('Sur', 8), arena: { name: '', city: '' } } as unknown as NBAMatchFixture;
  const after = { ...before, status: 'FINISHED', currentScore: { home: 130, away: 108 }, forecast: { ...basketballForecast(before, calculateNBAAnalysis(before)), at: 1 } } as NBAMatchFixture;
  const p = buildBasketballPicks(after, calculateNBAAnalysis(after))!;
  assert.equal(p.trial!.q1.hit, null);
  assert.equal(p.trial!.h1.hit, null);
  assert.equal(p.win.hit, true);
  const empty = { home: 0, away: 0, isCompleted: true, isCurrent: false };
  const zero = { ...after, quarters: { q1: empty, q2: empty, q3: empty, q4: empty } } as NBAMatchFixture;
  assert.equal(buildBasketballPicks(zero, calculateNBAAnalysis(zero))!.trial!.q1.hit, null);
});

test('un partido de baloncesto en juego no se guarda', () => {
  assert.equal(basketballEntry({ id: '9', date: new Date(Date.now() + HOUR).toISOString(), status: { type: { state: 'in' } } }).kickoff, 0);
});

test('los últimos días incluyen hoy, sin repetir partidos ni pasarse de la fecha', () => {
  const past = [{ id: 'a', date: '2026-12-25' }, { id: 'b', date: '2026-12-29' }];
  const today = [{ id: 'b', date: '2026-12-29' }, { id: 'c', date: '2026-12-30' }];
  assert.deepEqual(mergeDays(past, today, '2026-12-26').map((x) => x.id), ['b', 'c']);
});

test('el gol en el segundo tiempo va aparte de los demás pronósticos de goles', () => {
  assert.equal(optionKind(['half_2h_goal', null, 82]), EASY_KIND);
  assert.equal(optionKind(['goals_over', 1.5, 70]), 'Goles');
});

test('los resultados distinguen el cálculo nuevo del anterior, que se cuenta aparte', () => {
  const now = soccerForecast(mapApiSportsFixture(raw(1, HOUR), ''));
  const done = mapApiSportsFixture(raw(1, -3 * HOUR, 'FT', [3, 0]), '');
  const main = (forecast: SoccerForecast) => soccerResults({ ...done, forecast }).find((x) => x.main);
  assert.equal(main(now)!.old, false);
  assert.equal(main({ ...now, v: undefined })!.old, true);
  assert.equal(main({ ...now, rec: null }), undefined);
});
