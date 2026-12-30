import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupByBasketLeague } from '../src/components/basket/leagues';
import { parseBasketballCenter } from '../src/services/basketballCenter';
import { basketballForecast, buildBasketballPicks, gameClock } from '../src/services/basketballTopics';
import { calculateNBAAnalysis } from '../src/services/nbaEngine';
import type { NBAMatchFixture } from '../src/types';

const team = (name: string, wins: number) => ({
  id: 1, name, shortName: name, nickname: name, city: name, logo: '', conference: 'Este', wins, losses: 30 - wins, pace: 99,
  offensiveRating: 105 + wins / 2, defensiveRating: 120 - wins / 2, netRating: 0, threePointAttemptRate: 0.41, threePointPct: 36.5, restDays: 1
});
let id = 0;
const game = (over: Record<string, unknown> = {}): NBAMatchFixture => ({
  id: `b${++id}`, date: '2026-12-28', time: '19:00', status: 'SCHEDULED', league: { name: 'NBA', country: 'Estados Unidos' },
  homeTeam: team('Norte', 24), awayTeam: team('Sur', 8), arena: { name: '', city: '' }, ...over
}) as unknown as NBAMatchFixture;
const quarter = (home: number, away: number, isCompleted = true) => ({ home, away, isCompleted, isCurrent: !isCompleted });
const quarters = { q1: quarter(40, 38), q2: quarter(30, 30), q3: quarter(30, 20), q4: quarter(30, 20) };
/** Como en la app: el pronóstico se guarda sin empezar y luego se comprueba con el partido jugado. */
const picksOf = (f: NBAMatchFixture) => {
  const before = { ...f, status: 'SCHEDULED', currentScore: undefined, quarters: undefined } as NBAMatchFixture;
  return buildBasketballPicks({ ...f, forecast: { ...basketballForecast(before, calculateNBAAnalysis(before)), at: 1 } }, calculateNBAAnalysis(f))!;
};

const summary = (state = 'post') => ({
  header: { id: '9', competitions: [{
    id: '9', date: '2026-12-28T00:00Z', status: { type: { state } },
    competitors: [
      { homeAway: 'home', team: { id: '1' }, linescores: [{ displayValue: '30' }] },
      { homeAway: 'away', team: { id: '2' }, linescores: [{ displayValue: '28' }] }
    ]
  }] },
  boxscore: { players: [{ team: { id: '2' }, statistics: [{
    names: ['MIN', 'PTS', 'FG', '3PT', 'FT', 'REB', 'AST', 'TO', 'STL', 'BLK'],
    athletes: [
      { starter: true, athlete: { id: '7', displayName: 'Ana Real', shortName: 'A. Real', jersey: '7' }, stats: ['30', '12', '5-10', '2-4', '0-0', '3', '4', '1', '2', '0'] },
      { starter: false, didNotPlay: true, athlete: { id: '8', displayName: 'No Jugó' }, stats: [] }
    ]
  }] }] },
  plays: [
    { id: 'a', shootingPlay: true, scoringPlay: true, pointsAttempted: 3, text: 'A. Real makes 26-foot three point jumper', team: { id: '2' }, participants: [{ athlete: { id: '7' } }], coordinate: { x: 25, y: 26 }, period: { number: 1 }, clock: { displayValue: '11:00' }, homeScore: 0, awayScore: 3 },
    { id: 'b', shootingPlay: true, scoringPlay: true, text: 'A. Real makes free throw 1 of 2', team: { id: '2' }, coordinate: { x: 25, y: 14 }, period: { number: 1 }, clock: { displayValue: '10:00' }, homeScore: 0, awayScore: 4 },
    { id: 'c', shootingPlay: true, scoringPlay: false, text: 'misses', team: { id: '1' }, coordinate: { x: -214748340, y: -214748365 }, period: { number: 1 }, clock: { displayValue: '45.2' }, homeScore: 0, awayScore: 4 }
  ],
  seasonseries: [{ events: [
    { id: '9', date: '2026-12-28T00:00Z', statusType: { completed: true }, competitors: [{ homeAway: 'home', team: { id: '1' }, score: '30' }, { homeAway: 'away', team: { id: '2' }, score: '28' }] },
    { id: '5', date: '2026-11-01T00:00Z', statusType: { completed: true }, competitors: [{ homeAway: 'home', team: { id: '2' }, score: '99' }, { homeAway: 'away', team: { id: '1' }, score: '90' }] },
    { id: '6', date: '2026-11-05T00:00Z', statusType: { completed: false }, competitors: [{ homeAway: 'home', team: { id: '2' }, score: '0' }, { homeAway: 'away', team: { id: '1' }, score: '0' }] }
  ] }]
});

test('los tiros salen solo de jugadas con ubicación y jugador reales', () => {
  const c = parseBasketballCenter(summary());
  assert.equal(c.shots.length, 1);
  assert.deepEqual({ ...c.shots[0], id: undefined }, {
    id: undefined, period: 1, clock: '11:00', side: 1, x: 25, y: 26, made: true, three: true, player: 'A. Real', meters: 7.9, score: [0, 3]
  });
  assert.deepEqual(c.leads, [[60, -3], [120, -4]]);
});

test('solo aparecen quienes jugaron, y nadie antes de empezar', () => {
  const c = parseBasketballCenter(summary());
  assert.deepEqual(c.players[1].map((p) => p.name), ['Ana Real']);
  assert.equal(c.players[1][0].shots, '5-10');
  assert.deepEqual(parseBasketballCenter(summary('pre')).players, [[], []]);
});

test('el historial deja fuera el partido abierto y los que no se jugaron', () => {
  const c = parseBasketballCenter(summary());
  assert.deepEqual(c.series, [{ id: '5', date: '2026-11-01T00:00Z', sameHome: false, score: [99, 90] }]);
});

test('sin equipos no se inventa un partido', () => {
  assert.throws(() => parseBasketballCenter({}));
});

test('los universitarios solo dan ganador', () => {
  const p = picksOf(game({ league: { name: 'NCAA Femenil' } }));
  assert.equal(p.trial, null);
  assert.equal(p.win.label, 'Gana Norte');
  assert.equal(p.win.hit, null);
});

test('un partido terminado comprueba el ganador, y los triples solo con el dato oficial', () => {
  const over = { status: 'FINISHED', currentScore: { home: 130, away: 108 }, quarters };
  const p = picksOf(game(over));
  assert.equal(p.win.hit, true);
  assert.equal(p.trial!.thr.hit, null);
  assert.notEqual(p.trial!.pts.hit, null);
  assert.equal(p.trial!.q1.count, 78);
  assert.notEqual(picksOf(game({ ...over, actualThrees: { home: 20, away: 20 } })).trial!.thr.hit, null);
  assert.equal(picksOf(game({ ...over, currentScore: { home: 100, away: 108 } })).win.hit, false);
});

test('en vivo solo se da por resuelto lo que ya no puede cambiar', () => {
  const live = picksOf(game({
    status: 'IN_PLAY', livePeriod: 'Q2', liveClock: '5:00', currentScore: { home: 50, away: 45 },
    quarters: { q1: quarter(30, 25), q2: quarter(20, 20, false), q3: quarter(0, 0, false), q4: quarter(0, 0, false) }
  }));
  assert.equal(live.win.hit, null);
  assert.equal(live.trial!.pts.hit, null);
  assert.notEqual(live.trial!.q1.hit, null);
});

test('el reloj distingue cuartos, mitades y descanso', () => {
  const live = (over: Record<string, unknown>) => gameClock(game({ status: 'IN_PLAY', liveClock: '7:38', ...over })).label;
  assert.equal(live({ livePeriod: 'Q4' }), 'Cuarto 4 · 7:38');
  assert.equal(live({ livePeriod: 'Q2', league: { name: 'NCAA Baloncesto' } }), 'Mitad 2 · 7:38');
  assert.equal(live({ livePeriod: 'Q3', liveClock: '9.4' }), 'Cuarto 3 · 0:09');
  assert.equal(live({ livePeriod: 'HT' }), 'Descanso');
  assert.equal(gameClock(game()).label, '19:00');
});

test('la NBA va primero y en cada torneo lo terminado queda al final', () => {
  const blocks = groupByBasketLeague([
    game({ league: { name: 'NCAA Femenil' } }), game({ id: 'fin', status: 'FINISHED' }), game({ id: 'vivo', status: 'IN_PLAY' }), game({ id: 'pre' })
  ]);
  assert.deepEqual(blocks.map((b) => b.league.name), ['NBA', 'Universitario femenino']);
  assert.deepEqual(blocks[0].fixtures.map((f) => f.id), ['vivo', 'pre', 'fin']);
});
