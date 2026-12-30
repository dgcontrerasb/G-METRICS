import assert from 'node:assert/strict';
import { test } from 'node:test';
import { basketballEntrance, dayLabel, pickBasketball, pickSoccer, plainLine, soccerEntrance } from '../src/services/matchOfDay';
import { calculateMatchAnalysis } from '../src/services/mathEngine';
import { calculateNBAAnalysis } from '../src/services/nbaEngine';
import type { MatchHistory } from '../src/services/matchHistory';
import type { MatchFixture, NBAMatchFixture } from '../src/types';

const team = (name: string, rank = 5) => ({
  id: 1, name, shortName: name.slice(0, 3), logo: `${name}.png`, rank, points: 30, form: [], attackStrength: 1.3, defenseStrength: 1,
  avgShotsPerMatch: 12, avgShotsOnTarget: 5, restHours: 96,
  starPlayer: { name: 'X', position: 'DEL', goalsSeason: 5, expectedShots: 2, expectedShotsOnTarget: 1, goalConversionRate: 0.2 }
});
const match = (id: string, extra: object = {}): MatchFixture => ({
  id, date: '2026-12-30', time: '15:00', status: 'SCHEDULED',
  league: { id: 1, name: 'Premier League', country: 'England', flag: '', round: '' }, venue: { name: '', city: '', capacity: 0 },
  referee: { name: 'Por confirmar', avgYellowCards: 4, avgRedCards: 0.12, rigor: 'Moderado' },
  homeTeam: team('Local'), awayTeam: team('Visita'), ...extra
}) as unknown as MatchFixture;
const nbaTeam = (name: string, wins: number) => ({
  id: 1, name, shortName: name, nickname: name, city: name, logo: `${name}.png`, conference: 'Este', wins, losses: 30 - wins, pace: 99,
  offensiveRating: 105 + wins / 2, defensiveRating: 120 - wins / 2, netRating: 0, threePointAttemptRate: 0.41, threePointPct: 36.5, restDays: 1
});
const game = (id: string, league: string, wins: number, extra: object = {}): NBAMatchFixture => ({
  id, date: '2026-12-29', time: '19:00', status: 'SCHEDULED', league: { name: league, country: 'Estados Unidos' },
  homeTeam: nbaTeam('Norte', wins), awayTeam: nbaTeam('Sur', 8), arena: { name: '', city: '' }, ...extra
}) as unknown as NBAMatchFixture;

test('el día se dice en palabras', () => {
  assert.deepEqual(['2026-12-29', '2026-12-30', '2026-12-31'].map((d) => dayLabel(d, '2026-12-29')), ['Hoy', 'Mañana', 'Jueves']);
});

test('las líneas se dicen con cantidades enteras y significan lo mismo', () => {
  assert.equal(plainLine('Más de 1.5 goles'), '2 goles o más');
  assert.equal(plainLine('Menos de 5.5 tarjetas'), '5 tarjetas o menos');
  assert.equal(plainLine('Gana Everton'), 'Gana Everton');
});

test('nunca se elige un partido empezado, terminado o cancelado', () => {
  const list = [match('a', { status: 'IN_PLAY' }), match('b', { status: 'FINISHED' }), match('c', { status: 'CANCELLED' })];
  assert.equal(pickSoccer(list), undefined);
  assert.equal(pickSoccer([...list, match('d'), match('e', { homeTeam: team('Líder', 1) })])?.id, 'e');
  assert.equal(pickBasketball([game('u', 'NCAA Baloncesto', 29), game('n', 'NBA', 10), game('m', 'NBA', 24), game('v', 'NBA', 28, { status: 'IN_PLAY' })])?.id, 'm');
});

test('sin historial no se inventan rachas ni cruces', () => {
  const f = match('x');
  const m = soccerEntrance(f, calculateMatchAnalysis(f), null, '1 partido en 1 torneo', '2026-12-29');
  assert.deepEqual([m.day, m.past, m.home.last, m.away.last], ['Mañana', '', [], []]);
  assert.match(m.topics[0].why, /De cada 100 partidos/);
  assert.equal(m.options.length, 3);
});

test('los cruces se cuentan con los datos reales y la racha va de vieja a reciente', () => {
  const f = match('y');
  const past = (id: string, homeScore: number, awayScore: number) => ({ id, date: '', competition: '', home: { id: '1', name: '', logo: '' }, away: { id: '2', name: '', logo: '' }, homeScore, awayScore });
  const recent = (result: string) => ({ result });
  const h = { homeId: '1', awayId: '2', headToHead: [past('1', 2, 0), past('2', 1, 1), past('3', 0, 1)], homeRecent: ['W', 'L', 'D'].map(recent), awayRecent: [] } as unknown as MatchHistory;
  const m = soccerEntrance(f, calculateMatchAnalysis(f), h, '', '2026-12-30');
  assert.equal(m.past, 'Últimos 3 cruces: Local ganó 1, Visita ganó 1 y hubo 1 empate');
  assert.deepEqual(m.home.last, ['E', 'P', 'G']);
});

test('en baloncesto no hay empate, y fuera de la NBA solo se da el ganador', () => {
  const nba = game('z', 'NBA', 24);
  const m = basketballEntrance(nba, calculateNBAAnalysis(nba), null, '', '2026-12-29');
  assert.equal(m.options.reduce((s, o) => s + o.prob, 0), 100);
  assert.equal(m.options.length, 2);
  assert.ok(m.topics.slice(1).every((t) => /de prueba/.test(t.why)));
  const college = game('w', 'NCAA Baloncesto', 24);
  assert.deepEqual(basketballEntrance(college, calculateNBAAnalysis(college), null, '', '2026-12-29').topics.map((t) => t.id), ['Ganador']);
});
