import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachBasis, catchUp, playedMatch } from '../src/services/soccerHistory';
import { addMatch, basisOf, emptyHistory, PICK_RULE, recommend, soccerChances, type PlayedMatch } from '../src/services/soccerModel';
import { optionKind, soccerForecast } from '../src/services/soccerTopics';
import { mapApiSportsFixture } from '../src/services/apiService';

const DAY = 86_400_000;
const START = Date.parse('2026-09-01T18:00:00Z');
const NOW = START + 130 * DAY;

/** Liga de 6 equipos: el 1 golea y el 6 pierde; los partidos del 2 tienen muchas tarjetas. */
function season(stats: boolean) {
  const h = emptyHistory();
  let t = START;
  for (let round = 0; round < 4; round++) for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) {
    if (a === b) continue;
    const goals: [number, number] = a === 1 ? [3, 0] : b === 1 ? [0, 2] : a === 6 ? [0, 1] : b === 6 ? [2, 0] : [(a + round) % 3, (b + round) % 2];
    const match: PlayedMatch = { t, league: '9', home: String(a), away: String(b), goals, corners: stats ? 9 + ((a + b) % 3) : null, cards: stats ? (a === 2 || b === 2 ? 7 : 3) : null };
    addMatch(h, match);
    t += DAY;
  }
  return h;
}

test('las probabilidades suman 100 y siguen un orden lógico', () => {
  const basis = basisOf(season(true), '9', '1', '6', NOW)!;
  const { chance, totals } = soccerChances(basis, undefined);
  assert.ok(Math.abs(chance.win_home + chance.draw + chance.win_away - 1) < 1e-6);
  assert.ok(Math.abs(totals.reduce((s, x) => s + x, 0) - 1) < 0.001);
  assert.ok(chance['goals_over1.5'] > chance['goals_over2.5'] && chance['goals_over2.5'] > chance['goals_over3.5']);
  assert.ok(chance.win_home > basis.normal.win_home);
});

test('en una liga menor, sin cuotas ni estadísticas, se deduce de los goles y nunca se habla de córners o tarjetas', () => {
  const h = season(false);
  const strong = basisOf(h, '9', '1', '6', NOW)!;
  const c = soccerChances(strong, undefined);
  assert.equal(c.source, 'history');
  assert.equal(strong.corners, null);
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) {
    if (a === b) continue;
    const basis = basisOf(h, '9', String(a), String(b), NOW)!;
    const pick = recommend(soccerChances(basis, undefined), basis);
    if (!pick) continue;
    assert.ok(!/corners|cards/.test(pick.key));
    assert.ok(pick.prob >= PICK_RULE.min && pick.prob <= PICK_RULE.max && pick.prob - pick.normal >= PICK_RULE.above);
  }
});

test('sin historial ni cuotas no se recomienda nada', () => {
  const basis = basisOf(season(true), '9', '77', '78', NOW)!;
  assert.equal(soccerChances(basis, undefined).source, 'none');
  assert.equal(recommend(soccerChances(basis, undefined), basis), null);
  const f = mapApiSportsFixture({ fixture: { id: 1, timestamp: NOW / 1000, status: { short: 'NS' } }, teams: { home: { id: 1, name: 'A' }, away: { id: 2, name: 'B' } } }, '');
  const forecast = soccerForecast(f);
  assert.equal(forecast.rec, null);
  assert.equal(forecast.corners.average, true);
});

test('con cuotas, el ganador es el de las cuotas sin la ganancia de la casa', () => {
  const odds = { homeOdds: 1.5, drawOdds: 4.4, awayOdds: 7, overUnder: 2.5, overOdds: 1.8, underOdds: 2 };
  const basis = basisOf(season(true), '9', '3', '4', NOW)!;
  const c = soccerChances(basis, odds);
  const margin = 1 / 1.5 + 1 / 4.4 + 1 / 7;
  assert.equal(c.source, 'odds');
  assert.ok(Math.abs(c.chance.win_home - 1 / 1.5 / margin) < 1e-9);
  assert.ok(Math.abs(c.chance['goals_over2.5'] - (1 / 1.8) / (1 / 1.8 + 1 / 2)) < 0.01);
});

test('las tarjetas salen de los partidos de cada equipo', () => {
  const h = season(true);
  const rough = basisOf(h, '9', '2', '3', NOW)!;
  const calm = basisOf(h, '9', '3', '4', NOW)!;
  assert.ok(rough.cards! > rough.league.cards && calm.cards! < calm.league.cards);
});

test('el gol en el segundo tiempo ya no se recomienda', () => {
  const h = season(true);
  for (let a = 1; a <= 5; a++) {
    const basis = basisOf(h, '9', String(a), '6', NOW)!;
    const pick = recommend(soccerChances(basis, undefined), basis);
    if (pick) assert.notEqual(optionKind([pick.key, pick.line, pick.prob]), 'Gol en el segundo tiempo');
  }
});

const event = (over: object = {}) => ({
  id: '1', uid: 's:600~l:9~e:1', date: '2027-01-02T18:00Z', season: { slug: 'regular-season' }, status: { type: { name: 'STATUS_FULL_TIME' } },
  competitions: [{
    competitors: [
      { homeAway: 'away', score: '1', team: { id: '2' }, statistics: [{ name: 'wonCorners', displayValue: '4' }] },
      { homeAway: 'home', score: '2', team: { id: '1' }, statistics: [{ name: 'wonCorners', displayValue: '5' }] }
    ],
    details: [{ yellowCard: true }, { redCard: true }, { scoringPlay: true }]
  }],
  ...over
});

test('del historial solo entran partidos oficiales terminados', () => {
  assert.deepEqual(playedMatch(event()), { t: Date.parse('2027-01-02T18:00Z'), league: '9', home: '1', away: '2', goals: [2, 1], corners: 9, cards: 2 });
  assert.equal(playedMatch(event({ status: { type: { name: 'STATUS_IN_PROGRESS' } } })), null);
  assert.equal(playedMatch(event({ season: { slug: 'club-friendly' } })), null);
});

test('el historial suma cada día una sola vez y espera si ESPN falla', async () => {
  const seed = { ...emptyHistory(), through: '2026-12-31' };
  const asked: string[] = [];
  let down = true;
  const load = async (day: string) => {
    asked.push(day);
    if (day === '2027-01-02' && down) throw new Error('sin conexión');
    return day === '2027-01-02' ? [event()] : [];
  };
  const first = await catchUp(seed, '2027-01-03', load);
  assert.equal(first.through, '2027-01-01');
  down = false;
  const second = await catchUp(first, '2027-01-03', load);
  assert.equal(second.through, '2027-01-03');
  assert.ok(second.teams['9:1']);
  assert.equal(seed.teams['9:1'], undefined);
  const before = asked.length;
  assert.equal(await catchUp(second, '2027-01-03', load), second);
  assert.equal(asked.length, before);
});

test('un partido sin identificadores de ESPN queda sin historial', () => {
  const [f] = attachBasis([{ teams: { home: { id: 1 }, away: { id: 2 } } }], season(true), NOW);
  assert.equal(f.basis, undefined);
});

test('«gana o empata» solo se recomienda cuando no hay otro pronóstico claro', () => {
  const basis = basisOf(season(true), '9', '3', '4', NOW)!;
  const flat = { ...soccerChances(basis, undefined), source: 'odds' as const };
  const chance = Object.fromEntries(Object.entries(basis.normal)) as Record<string, number>;
  const only = { ...flat, chance: { ...chance, dc_1x: 0.84, 'goals_over2.5': 0.6 } };
  const normal = { ...basis.normal, dc_1x: 0.6, 'goals_over2.5': 0.6 };
  assert.equal(recommend(only, { ...basis, normal })?.key, 'dc_1x');
  const both = { ...only, chance: { ...only.chance, 'goals_over2.5': 0.72 } };
  assert.equal(recommend(both, { ...basis, normal })?.key, 'goals_over');
});
