import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  getNBALineupData,
  getSoccerLineupData,
  getSoccerMatchEvents,
  resolveTeamStarPlayerName
} from '../src/services/lineupService';

const team = (name: string) => ({ id: 1, name, shortName: name, logo: '' });
const soccer = (over: Record<string, unknown> = {}): any => ({
  id: 'f1',
  status: 'IN_PLAY',
  homeTeam: team('Equipo Desconocido Uno'),
  awayTeam: team('Equipo Desconocido Dos'),
  currentScore: { home: 2, away: 1, minute: 60 },
  ...over
});
const squad = (prefix: string) =>
  Array.from({ length: 11 }, (_, i) => ({ id: `${prefix}${i}`, name: `${prefix} Real ${i}`, number: i + 1, position: 'MED' }));

describe('nunca se inventan jugadores', () => {
  it('sin datos del proveedor no hay alineación ni se marca como confirmada', () => {
    const data = getSoccerLineupData(soccer());
    assert.equal(data.status, 'UNAVAILABLE');
    assert.equal(data.homeStarters.length + data.awayStarters.length, 0);
    assert.equal(data.homeCoach, '');
  });

  it('con titulares oficiales se confirma y conserva los nombres', () => {
    const liveRosters = { homeStarters: squad('Ana'), awayStarters: squad('Bea'), homeSubstitutes: [], awaySubstitutes: [] };
    const data = getSoccerLineupData(soccer({ liveRosters }));
    assert.equal(data.status, 'CONFIRMED');
    assert.equal(data.homeStarters[0].name, 'Ana Real 0');
  });

  it('un marcador sin detalle no genera goleadores ni minutos', () => {
    assert.deepEqual(getSoccerMatchEvents(soccer()), []);
  });

  it('un gol sin autor se muestra sin nombre y se ocultan córners con minuto estimado', () => {
    const events = getSoccerMatchEvents(
      soccer({
        liveEvents: [
          { id: 'g1', minute: 10, type: 'GOAL', teamSide: 'HOME', detail: 'Gol' },
          { id: 'corner_home_sync_1_20', minute: 20, type: 'CORNER', teamSide: 'HOME', detail: 'Córner' }
        ]
      })
    );
    assert.equal(events.length, 1);
    assert.equal(events[0].playerPrimary, undefined);
  });

  it('la estrella de un equipo desconocido queda vacía', () => {
    assert.equal(resolveTeamStarPlayerName('Equipo Desconocido Uno'), '');
  });

  it('un equipo de baloncesto fuera de la NBA no recibe suplentes prestados', () => {
    const data = getNBALineupData({
      id: 'b1',
      status: 'IN_PLAY',
      homeTeam: team('Universidad Uno'),
      awayTeam: team('Universidad Dos')
    } as any);
    assert.equal(data.status, 'UNAVAILABLE');
    assert.equal(data.homeStarters.length + data.homeBench.length + data.awayBench.length, 0);
  });
});
