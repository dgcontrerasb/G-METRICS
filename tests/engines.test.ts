import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calculateMatchAnalysis
} from '../src/services/mathEngine';
import {
  calculateNBAAnalysis,
  getNBAFavoritePrice
} from '../src/services/nbaEngine';
import {
  coversSpread,
  formatFavoriteSpread,
  isBttsNoLabel,
  parseMarketLine,
  parseSpreadFromLabel,
  priceSelection,
  resolveSpreadPick
} from '../src/services/math/pickPricing';
import {
  buildScoreMatrix,
  outcomeProbabilities,
  reconcileScoreModel
} from '../src/services/math/scoreMatrix';
import type { MatchFixture, NBAMatchFixture } from '../src/types';

let nextId = 0;
const near = (actual: number, expected: number, tolerance: number, message?: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ''} ${actual} != ${expected} (±${tolerance})`);

function soccer(overrides: Partial<MatchFixture> = {}): MatchFixture {
  const team = (id: string, name: string, attackStrength: number, defenseStrength: number) => ({
    id,
    name,
    shortName: name,
    logo: '',
    rank: 8,
    points: 20,
    restHours: 120,
    form: ['W', 'W', 'D', 'W', 'L'],
    attackStrength,
    defenseStrength,
    avgShotsPerMatch: 13,
    avgShotsOnTarget: 4.5
  });
  return {
    id: `test-soccer-${++nextId}`,
    date: '2026-12-28',
    time: '15:00',
    status: 'SCHEDULED',
    league: { id: 'l', name: 'Liga Test', country: 'X', avgGoalsPerMatch: 2.7 },
    homeTeam: team('h', 'Norte', 1.5, 0.85),
    awayTeam: team('a', 'Sur', 1, 1.1),
    referee: { name: 'Árbitro', avgYellowCards: 4, avgRedCards: 0.15, rigor: 'Equilibrado' },
    travel: { awayDistanceKm: 100, awayFlightHours: 0.5 },
    derbyOrRivalry: false,
    ...overrides
  } as unknown as MatchFixture;
}

function nba(overrides: Partial<NBAMatchFixture> = {}): NBAMatchFixture {
  const team = (id: string, name: string, shortName: string, off: number, def: number, wins: number) => ({
    id,
    name,
    shortName,
    logo: '',
    city: name,
    conference: 'Este',
    wins,
    losses: 40 - wins,
    pace: 99,
    offensiveRating: off,
    defensiveRating: def,
    netRating: off - def,
    threePointAttemptRate: 0.41,
    threePointPct: 36.5,
    restDays: 1
  });
  return {
    id: `test-nba-${++nextId}`,
    date: '2026-12-28',
    time: '19:00',
    status: 'SCHEDULED',
    league: { id: 'nba', name: 'NBA', country: 'USA' },
    homeTeam: team('h', 'Clippers Test', 'Clippers', 106, 117, 10),
    awayTeam: team('a', 'Philadelphia Test', 'PHI 76ers', 118, 108, 30),
    arena: { name: 'Arena', city: 'X' },
    ...overrides
  } as unknown as NBAMatchFixture;
}

describe('precio de una selección', () => {
  it('distingue «ambos anotan: sí» de «no»', () => {
    assert.equal(isBttsNoLabel('Ambos Equipos Anotan: Sí'), false);
    assert.equal(isBttsNoLabel('Ambos Equipos Anotan: No'), true);
  });

  it('sin cuota real no hay EV ni stake', () => {
    assert.deepEqual(priceSelection(80), {
      fairMinOdd: 1.25,
      odd: 1.25,
      hasRealOdds: false,
      valueEdgePct: 0,
      kellyStakePct: 0
    });
  });

  it('con cuota real calcula EV y Kelly, y nunca apuesta con EV negativo', () => {
    const good = priceSelection(50, 2.1);
    assert.equal(good.valueEdgePct, 5);
    assert.equal(good.kellyStakePct, 1.1);
    const bad = priceSelection(68.1, 1.27);
    assert.equal(bad.valueEdgePct, -13.5);
    assert.equal(bad.kellyStakePct, 0);
  });
});

describe('hándicap NBA', () => {
  it('lee las líneas de ESPN y las etiquetas con números en el nombre', () => {
    assert.equal(parseMarketLine('-5.5'), -5.5);
    assert.equal(parseMarketLine('o223.5'), 223.5);
    assert.equal(parseMarketLine('PK'), 0);
    assert.equal(parseMarketLine('TOR -5.5'), undefined);
    assert.equal(parseSpreadFromLabel('Hándicap PHI 76ers -6 pts'), -6);
    assert.equal(parseSpreadFromLabel('Hándicap 76ers +4.5'), 4.5);
  });

  it('el favorito siempre lleva signo negativo', () => {
    assert.equal(formatFavoriteSpread(6, 'Clippers', 'PHI 76ers'), 'PHI 76ers -6');
    assert.equal(formatFavoriteSpread(-6, 'Clippers', 'PHI 76ers'), 'Clippers -6');
  });

  it('un favorito visitante que gana por menos de la línea no cubre', () => {
    const pick = { pickHome: false, line: -6 };
    assert.equal(coversSpread(pick, 100, 103), false);
    assert.equal(coversSpread(pick, 100, 107), true);
    assert.equal(coversSpread(pick, 100, 106), false); // empate exacto con la línea
  });

  it('contra su propia línea la probabilidad es ~50% y contra otra depende del margen', () => {
    near(resolveSpreadPick(6, -6).probability, 50, 0.1);
    const pick = resolveSpreadPick(2, -8); // la casa da -2 al visitante; el modelo, -8
    assert.equal(pick.pickHome, false);
    assert.equal(pick.line, -2);
    assert.ok(pick.probability > 55);
  });

});

describe('veredicto NBA', () => {
  it('un favorito caro no se anuncia como apuesta conveniente', () => {
    const fixture = nba({
      consensusOdds: { homeMoneyline: 4, awayMoneyline: 1.27, spread: '+8.5', total: 'o225.5' }
    });
    const analysis = calculateNBAAnalysis(fixture);
    const price = getNBAFavoritePrice(analysis);
    assert.equal(price.hasRealOdds, true);
    assert.ok(price.valueEdgePct < 0);
    assert.equal(analysis.marketOdds?.bookmakerSpread, 8.5);
  });

  it('sin cuotas reales no detecta valor ni inventa EV', () => {
    const fixture = nba();
    const analysis = calculateNBAAnalysis(fixture);
    assert.equal(analysis.marketOdds?.valueBetDetected, false);
  });
});

describe('fútbol: 1X2 y goles coherentes', () => {
  it('la matriz reconciliada reproduce el 1X2 y conserva los goles esperados', () => {
    for (const target of [
      { home: 0.478, draw: 0.262, away: 0.26 },
      { home: 0.8, draw: 0.13, away: 0.07 },
      { home: 0.15, draw: 0.25, away: 0.6 }
    ]) {
      const model = reconcileScoreModel(1.9, 0.9, target);
      const out = outcomeProbabilities(model.matrix);
      near(out.home, target.home, 1e-6);
      near(out.draw, target.draw, 1e-6);
      near(out.away, target.away, 1e-6);
      near(model.lambdaHome + model.lambdaAway, 2.8, 1e-9);
    }
  });

  it('no cambia nada si el objetivo ya es el de la matriz', () => {
    const model = reconcileScoreModel(1.6, 1.1, outcomeProbabilities(buildScoreMatrix(1.6, 1.1)));
    near(model.lambdaHome, 1.6, 0.001);
  });

  it('el análisis completo da el mismo 1X2 en la tabla de marcadores', () => {
    const { dixonColes: dc } = calculateMatchAnalysis(
      soccer({ externalOdds: { homeOdds: 2.4, drawOdds: 3.3, awayOdds: 3 } } as Partial<MatchFixture>)
    );
    const out = outcomeProbabilities(dc.scoreMatrix);
    near(out.home, dc.pHomeWin, 0.3);
    near(out.draw, dc.pDraw, 0.3);
    near(out.away, dc.pAwayWin, 0.3);
  });

  it('sin cuota real las cuotas mostradas son las justas', () => {
    const { marketOdds, dixonColes } = calculateMatchAnalysis(soccer());
    assert.equal(marketOdds?.hasRealOdds, false);
    assert.equal(marketOdds?.bookmakerHomeOdds, dixonColes.fairOddsHome);
    assert.equal(marketOdds?.valueBetDetected, false);
  });
});

