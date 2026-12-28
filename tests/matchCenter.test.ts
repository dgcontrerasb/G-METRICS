import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { arrangeLines, describePlay, parseMatchCenter, parsePlayerSeason, toField, type CenterPlayer } from '../src/services/matchCenter';

const athlete = (displayName: string) => ({ athlete: { displayName } });
const play = (id: string, type: string, team: string, people: string[], over: Record<string, unknown> = {}) => ({
  play: { id, type: { type }, team: { displayName: team }, participants: people.map(athlete), clock: { displayValue: "10'" }, ...over }
});
const match = (over: Record<string, unknown> = {}) => ({
  header: { competitions: [{ status: { type: { state: 'in' } }, competitors: [
    { homeAway: 'home', id: '1', team: { displayName: 'Porto' } }, { homeAway: 'away', id: '2', team: { displayName: 'Nacional ' } }
  ] }] },
  ...over
});
const player = (id: string, position: string): CenterPlayer =>
  ({ id, name: id, shortName: id, number: '1', position, starter: true, cameOn: false, wentOff: false, stats: null });

describe('centro del partido', () => {
  it('el local ataca a la derecha y el visitante a la izquierda', () => {
    assert.deepEqual(toField('home', 90, 20), [0.9, 0.8]);
    const [u, v] = toField('away', 90, 20)!;
    assert.ok(Math.abs(u - 0.1) < 1e-9 && Math.abs(v - 0.2) < 1e-9);
    assert.equal(toField('home', undefined, 20), undefined);
  });

  it('no repite la misma jugada y descarta lo que no reconoce', () => {
    const c = parseMatchCenter(match({ commentary: [
      play('a', 'foul', 'Porto', ['Uno', 'Dos'], { fieldPositionX: 50, fieldPositionY: 50 }),
      play('a', 'foul', 'Porto', ['Uno', 'Dos'], { fieldPositionX: 50, fieldPositionY: 50 }),
      play('b', 'clear', 'Porto', ['Uno']),
      play('c', 'goal---header', 'Nacional', ['Tres'])
    ] }));
    assert.deepEqual(c.plays.map((p) => [p.kind, p.side]), [['foul', 'home'], ['goal', 'away']]);
    assert.equal(c.hasLocations, true);
  });

  it('en el fuera de lugar nombra al adelantado y no a quien dio el pase', () => {
    const c = parseMatchCenter(match({ commentary: [
      play('a', 'offside', 'Porto', ['Pasador'], { text: 'Offside, Porto. Delantero Real is caught offside.' })
    ] }));
    assert.equal(describePlay(c.plays[0]).title, 'Fuera de lugar de Delantero Real');
  });

  it('sin datos del proveedor no inventa estadísticas, tarjetas ni alineación', () => {
    const c = parseMatchCenter(match());
    assert.deepEqual([c.stats, c.cards, c.teams, c.shootout, c.plays], [[], null, null, null, []]);
  });

  it('ordena la formación por líneas y de izquierda a derecha', () => {
    const order = ['G', 'RB', 'LB', 'LM', 'CD-R', 'CD-L', 'AM-R', 'RM', 'F', 'AM', 'AM-L'];
    const lines = arrangeLines(order.map((pos, i) => ({ player: player(pos, pos), place: i + 1 })), '4-2-3-1');
    assert.deepEqual(lines.map((l) => l.map((p) => p.id)), [
      ['G'], ['LB', 'CD-L', 'CD-R', 'RB'], ['LM', 'RM'], ['AM-L', 'AM', 'AM-R'], ['F']
    ]);
  });

  it('la temporada omite torneos en ceros', () => {
    const rows = parsePlayerSeason({ statistics: {
      names: ['starts', 'totalGoals'],
      splits: [{ displayName: 'Liga', stats: ['4', '8'] }, { displayName: 'Copa', stats: ['0', '0'] }]
    } });
    assert.deepEqual(rows.map((r) => [r.competition, r.values.totalGoals]), [['Liga', 8]]);
  });
});
