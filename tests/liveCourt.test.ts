import assert from 'node:assert/strict';
import { it } from 'node:test';
import { minuteEvents, parseBasketballActions, parseSoccerActions, statusNotice } from '../src/services/liveCourt';

const action = (id: string, type: string, second: number, over: Record<string, unknown> = {}) => ({
  id, type: { text: type }, wallclock: new Date(1e12 + second * 1000).toISOString(), period: { number: 1 }, clock: { displayValue: "7'" }, team: { $ref: 'http://x/teams/2?lang=en' }, ...over
});

it('el córner se cobra desde el banderín y no donde salió la jugada', () => {
  const [awarded, taken] = parseSoccerActions([
    action('2', 'Cross', 30, { text: 'Ana (Sur) Cross', fieldPositionX: 99.5, fieldPositionY: 0.5, fieldPosition2X: 92, fieldPosition2Y: 45 }),
    action('1', 'Corner Awarded', 0, { text: 'Corner, Sur. Conceded by Eva.', fieldPositionX: 90, fieldPositionY: 35 })
  ], ['1', '2']);
  assert.equal(awarded.kind, 'corner');
  assert.equal(awarded.at, undefined);
  assert.equal(taken.title, 'Cobro del córner de Ana');
  assert.ok(taken.at![0] < 0.01 && taken.at![1] < 0.01);
});

it('goles con su autor, y solo lo importante lleva botón', () => {
  const events = parseSoccerActions([
    action('1', 'Goal', 0, { text: 'Goal! Norte 0, Sur 1. Ana (Sur) right footed shot.', fieldPositionX: 91, fieldPositionY: 48, fieldPosition2X: 100, fieldPosition2Y: 48 }),
    action('2', 'Yellow Card', 5, { text: 'Eva (Sur) is shown the yellow card.' }), action('3', 'Red Card', 6, { text: 'Eva (Sur) is shown the red card.' }),
    action('4', 'Penalty - Missed', 7, { text: 'Ana (Sur) misses' }), action('5', 'Goal', 9, { shootout: true })
  ], ['1', '2']);
  assert.equal(events[0].title, 'Gol de Ana');
  assert.deepEqual(events.map((e) => e.key), ['Gol', undefined, 'Roja', 'Penal']);
});

it('sin posiciones solo hay minutos', () => {
  const [goal] = minuteEvents([{ id: '1', kind: 'goal', side: 'home', clock: "45'+2'", player: 'Ana' }, { id: '2', kind: 'foul', side: 'home', clock: "50'" }]);
  assert.deepEqual([goal.minute, goal.period, goal.at], [47, 1, undefined]);
});

it('baloncesto: tiro libre en su línea, faltas en el aro del que ataca y rebotes sin lugar', () => {
  const play = (id: string, type: string, team: string, over = {}) => ({ ...action(id, type, Number(id)), team: { id: team }, coordinate: { x: 25, y: 0 }, ...over });
  const events = parseBasketballActions({
    header: { competitions: [{ competitors: [{ homeAway: 'home', team: { id: '1' } }, { homeAway: 'away', team: { id: '2' } }] }] },
    plays: [play('1', 'Free Throw - 1 of 2', '1', { scoringPlay: true, shootingPlay: true }), play('2', 'Shooting Foul', '1'), play('3', 'Defensive Rebound', '1')]
  });
  assert.ok(Math.abs(events[0].at![0] - (1 - 19 / 94)) < 1e-9);
  assert.ok(events[1].at![0] < 0.1);
  assert.equal(events[2].at, undefined);
});

it('estados fuera de lo normal', () => {
  assert.equal(statusNotice('STATUS_DELAYED', 'pre')![0], 'Empieza más tarde');
  assert.equal(statusNotice('STATUS_RAIN_DELAY', 'in')![0], 'Partido detenido');
  assert.equal(statusNotice('STATUS_IN_PROGRESS', 'in'), null);
});
