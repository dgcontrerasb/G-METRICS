import test from 'node:test';
import { mapApiSportsFixture } from '../src/services/apiService';
import assert from 'node:assert/strict';
import { extractFootballDataReferee, parseEspnMatchHistory, rewindTeamContext } from '../src/services/matchHistory';
import { buildMatchPicks, finalDataOf, offInfo, teamColor } from '../src/services/soccerTopics';
import { groupByLeague } from '../src/components/soccer/leagueLook';
import { findNBARosterForTeam } from '../src/services/nbaRostersData';
import { calculateMatchAnalysis } from '../src/services/mathEngine';
import type { MatchFixture } from '../src/types';

test('el árbitro sale del dato oficial y no se inventa', () => {
  const referees = [{ name: 'Asistente', type: 'ASSISTANT_REFEREE_N1' }, { name: 'Anthony Taylor', type: 'REFEREE' }];
  assert.equal(extractFootballDataReferee({ referees }), 'Anthony Taylor');
  assert.equal(extractFootballDataReferee({ referees: [] }), undefined);
});

test('la forma y el récord vuelven a como estaban antes del partido', () => {
  assert.deepEqual(rewindTeamContext('WDLWW', '10-4-3', 2, 1), { form: 'DLWW', record: '9-4-3' });
  assert.deepEqual(rewindTeamContext('LDLWW', '10-4-3', 2, 1), { form: 'LDLWW', record: '10-4-3' });
  assert.deepEqual(rewindTeamContext('WDLWW', '10-4-3', undefined, undefined), { form: 'WDLWW', record: '10-4-3' });
});

test('los enfrentamientos excluyen el partido actual y los futuros', () => {
  const side = (homeAway: string, id: string, score: string) => ({ homeAway, team: { id, displayName: id }, score });
  const ev = (id: string, date: string) => ({ id, date, status: 'post', competitors: [side('home', '1', '2'), side('away', '2', '0')] });
  const h = parseEspnMatchHistory(
    {
      header: { competitions: [{ date: '2026-12-20T20:00Z', competitors: [side('home', '1', ''), side('away', '2', '')] }] },
      seasonseries: [{ type: 'head-to-head', events: [ev('99', '2026-12-20T20:00Z'), ev('5', '2025-03-01T20:00Z'), ev('7', '2027-03-01T20:00Z')] }]
    },
    '99'
  );
  assert.deepEqual(h.headToHead.map((m) => m.id), ['5']);
});

const team = (name: string) => ({
  id: 1, name, shortName: name, logo: '', rank: 5, points: 30, form: ['W', 'D', 'L'], attackStrength: 1.3, defenseStrength: 1,
  avgShotsPerMatch: 12, avgShotsOnTarget: 5, restHours: 96,
  starPlayer: { name: 'X', position: 'DEL', goalsSeason: 5, expectedShots: 2, expectedShotsOnTarget: 1, goalConversionRate: 0.2 }
});
const fixture = (extra: object): MatchFixture =>
  ({
    id: `t${JSON.stringify(extra).length}`, date: '2026-12-26', time: '15:00', status: 'SCHEDULED',
    league: { id: 1, name: 'Liga', country: 'X', flag: '', round: '' }, venue: { name: '', city: '', capacity: 0 },
    referee: { name: 'Por confirmar', avgYellowCards: 4, avgRedCards: 0.12, rigor: 'Moderado' },
    homeTeam: team('Local'), awayTeam: team('Visita'), ...extra
  }) as unknown as MatchFixture;

test('un partido sin jugar no marca nada como cumplido', () => {
  const f = fixture({});
  const data = buildMatchPicks(f, calculateMatchAnalysis(f));
  assert.ok(data.list.every((x) => x.hit === null && x.topic !== 'Recomendado'));
  assert.ok(data.list.every((p) => p.hit === null));
});

test('sin estadísticas publicadas, córners y tarjetas no cuentan', () => {
  const f = fixture({ status: 'FINISHED', currentScore: { home: 2, away: 1, minute: 90 } });
  assert.deepEqual(finalDataOf(f), { home: 2, away: 1, corners: null, cards: null });
  const { picks, topics } = buildMatchPicks(f, calculateMatchAnalysis(f));
  assert.equal(picks.corners.hit, null);
  assert.equal(picks.cards.hit, null);
  assert.deepEqual(topics.win.options.map((o) => o.hit), [true, false, false]);
  assert.deepEqual(topics.goals.options.map((o) => o.hit), [true, true, true]);
});

test('los colores que taparían el escudo se cambian por otro', () => {
  assert.equal(teamColor('ffffff', 'c8102e'), '#c8102e');
  assert.equal(teamColor('000000', 'ffffff', '#123456'), '#123456');
});

test('la Premier va antes que las categorías menores y las copas de Asia', () => {
  const f = (name: string, country: string) =>
    fixture({ id: name, league: { id: 1, name, country, flag: '', round: '' } });
  const order = groupByLeague([
    f('AFC Champions League Elite', 'Internacional'), f('EFL Championship', 'Inglaterra'), f('EFL League One', 'Inglaterra'),
    f('Premier League', 'Inglaterra'), f('Copa Libertadores', 'Internacional')
  ]).map((b) => b.league.name);
  assert.equal(order[0], 'Copa Libertadores');
  assert.equal(order[1], 'Premier League');
  assert.equal(order.at(-1), 'AFC Champions League Elite');
});

test('Brooklyn Nets y Charlotte Hornets no se confunden', () => {
  assert.equal(findNBARosterForTeam('Charlotte Hornets'), findNBARosterForTeam('hornets'));
  assert.equal(findNBARosterForTeam('Brooklyn Nets'), findNBARosterForTeam('nets'));
  assert.notEqual(findNBARosterForTeam('hornets'), findNBARosterForTeam('nets'));
  assert.ok(findNBARosterForTeam('Portland Trail Blazers'));
});

const raw = (short: string, minutesAgo: number) => ({
  fixture: { id: 1, timestamp: Math.floor(Date.now() / 1000) - minutesAgo * 60, status: { short, elapsed: 100 } },
  league: { id: 1, name: 'Copa', country: 'X' },
  teams: { home: { id: 1, name: 'Uno' }, away: { id: 2, name: 'Dos' } },
  goals: { home: 1, away: 1 }
});
test('un alargue sigue en juego después de dos horas y un dato viejo no queda en vivo para siempre', () => {
  assert.equal(mapApiSportsFixture(raw('ET', 145), '2026-12-28').status, 'EXTRA_TIME');
  assert.equal(mapApiSportsFixture(raw('2H', 132), '2026-12-28').status, 'IN_PLAY');
  assert.equal(mapApiSportsFixture(raw('P', 160), '2026-12-28').status, 'PENALTY_SHOOTOUT');
  assert.equal(mapApiSportsFixture(raw('2H', 300), '2026-12-28').status, 'FINISHED');
});

test('un partido cancelado, aplazado o suspendido se marca y no cuenta en los aciertos', () => {
  for (const [short, status, label] of [['CANC', 'CANCELLED', 'Cancelado'], ['PST', 'POSTPONED', 'Aplazado'], ['ABD', 'SUSPENDED', 'Suspendido']]) {
    const f = mapApiSportsFixture({
      fixture: { id: 401931475, date: '2026-12-27T15:00Z', timestamp: Date.parse('2026-12-27T15:00Z') / 1000, status: { short, elapsed: null } },
      league: { id: 1, name: 'Amistoso', country: 'Mundo' },
      teams: { home: { id: 1, name: 'Saudi Arabia' }, away: { id: 2, name: 'Qatar' } },
      goals: { home: null, away: null }
    }, '2026-12-27')!;
    assert.equal(f.status, status);
    assert.equal(offInfo(f)?.label, label);
    assert.equal(buildMatchPicks(f, calculateMatchAnalysis(f)).picks.rec.hit, null);
  }
});
