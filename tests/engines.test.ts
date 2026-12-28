import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyParlayCorrelationAdjustment,
  calculateMatchAnalysis,
  classifyParlayMarket,
  computeParlayJointProbability,
  evaluateParlayStressAndFairOdds,
  extractMatchBettingMarketSuggestions,
  generateGMetricsAdminParlays,
  generateGMetricsSingleValueBets
} from '../src/services/mathEngine';
import {
  calculateNBAAnalysis,
  evaluateNBAMarketsLiveStatus,
  extractNBABettingMarketSuggestions,
  generateGMetricsNBABankerPicks,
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
import { getNBADidacticAdvice } from '../src/services/didacticService';
import type { MatchFixture, NBAMatchFixture, NBAPlayerProp } from '../src/types';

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

const player = (name: string, team: string, position: string, apg: number, rpg: number) =>
  ({
    id: name,
    name,
    team,
    position,
    seasonPpg: 24,
    season3pm: 2.4,
    seasonApg: apg,
    seasonRpg: rpg,
    projectedMinutes: 34,
    usageRate: 28
  }) as NBAPlayerProp;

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
    homeTeam: {
      ...team('h', 'Clippers Test', 'Clippers', 106, 117, 10),
      keyPlayers: [player('Base Uno', 'Clippers Test', 'PG', 9.5, 3.1), player('Pívot Uno', 'Clippers Test', 'C', 1.8, 12.4)]
    },
    awayTeam: {
      ...team('a', 'Philadelphia Test', 'PHI 76ers', 118, 108, 30),
      keyPlayers: [player('Base Dos', 'Philadelphia Test', 'PG', 4.2, 4.6)]
    },
    arena: { name: 'Arena', city: 'X' },
    h2h: { totalMatches: 0, homeWins: 0, awayWins: 0 },
    ...overrides
  } as unknown as NBAMatchFixture;
}

describe('precio de una selección', () => {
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

  it('la cápsula del favorito visitante sale con signo menos', () => {
    const fixture = nba();
    const analysis = calculateNBAAnalysis(fixture);
    assert.ok(analysis.pAwayWin > 60 && analysis.fairSpread > 0);
    const spread = evaluateNBAMarketsLiveStatus(fixture, analysis).find((m) => m.id === 'NBA_SPREAD')!;
    assert.match(spread.label, /PHI 76ers -\d/);
  });
});

describe('jugadores y veredicto NBA', () => {
  it('asistencias y rebotes dependen de la media de cada jugador', () => {
    const [guard, center, other] = calculateNBAAnalysis(nba()).playerProps;
    assert.ok(guard.astLine! > other.astLine!);
    assert.ok(center.rebLine! > guard.rebLine!);
    assert.notEqual(guard.overAstProb, other.overAstProb);
  });

  it('quien no tira triples no sale favorito para anotar uno', () => {
    const fixture = nba();
    fixture.homeTeam.keyPlayers = [{ ...player('Pívot Cero', 'Clippers Test', 'C', 2, 10), season3pm: 0 }];
    assert.ok(calculateNBAAnalysis(fixture).playerProps[0].over3pmProb < 25);
  });

  it('sin media real no publica probabilidad', () => {
    const fixture = nba();
    fixture.homeTeam.keyPlayers = [player('Sin Datos', 'Clippers Test', 'PG', 0, 0)];
    const prop = calculateNBAAnalysis(fixture).playerProps[0];
    assert.equal(prop.overAstProb, undefined);
    assert.equal(prop.overPraProb, undefined);
  });

  it('un favorito caro no se anuncia como apuesta conveniente', () => {
    const fixture = nba({
      consensusOdds: { homeMoneyline: 4, awayMoneyline: 1.27, spread: '+8.5', total: 'o225.5' }
    });
    const analysis = calculateNBAAnalysis(fixture);
    const price = getNBAFavoritePrice(analysis);
    assert.equal(price.hasRealOdds, true);
    assert.ok(price.valueEdgePct < 0);
    assert.equal(analysis.marketOdds?.bookmakerSpread, 8.5);
    const advice = getNBADidacticAdvice(fixture, analysis);
    assert.notEqual(advice.signal, 'GREEN');
    assert.doesNotMatch(advice.badgeLabel, /conviene/i);
  });

  it('sin cuotas reales no detecta valor ni inventa EV', () => {
    const fixture = nba();
    const analysis = calculateNBAAnalysis(fixture);
    assert.equal(analysis.marketOdds?.valueBetDetected, false);
    const suggestions = extractNBABettingMarketSuggestions(fixture, analysis);
    assert.ok(suggestions.length > 0);
    suggestions.forEach((s) => {
      assert.equal(s.expectedValue, 0);
      near(s.odds, 1 / s.impliedProb, 0.01);
    });
    generateGMetricsNBABankerPicks([fixture]).forEach((b) => {
      assert.equal(b.hasRealOdds, false);
      assert.equal(b.valueEdgePct, 0);
      assert.equal(b.recommendedKellyStakePct, 0);
    });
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

describe('correlación entre selecciones del mismo partido', () => {
  const pick = (marketKey: string, selectionLabel: string, probability: number, fixtureId = 'f1') => ({
    fixtureId,
    marketKey,
    selectionLabel,
    probability,
    homeTeamName: 'Norte',
    awayTeamName: 'Sur'
  });

  it('clasifica bien los mercados que antes se confundían', () => {
    assert.equal(classifyParlayMarket('BTTS', 'Ambos Equipos Anotan: Sí'), 'BTTS_YES');
    assert.equal(classifyParlayMarket('BTTS', 'Ambos Equipos Anotan: No'), 'BTTS_NO');
    assert.equal(classifyParlayMarket('btts_no', ''), 'BTTS_NO');
    assert.equal(classifyParlayMarket('1x2_home', 'Gana Norte'), 'HOME_WIN');
    assert.equal(classifyParlayMarket('DOUBLE_CHANCE', 'Gana o Empata Norte (1X)'), 'DOUBLE_CHANCE_HOME');
    assert.equal(classifyParlayMarket('OVER_15', 'Más de 1.5 Goles'), 'OVER_GOALS');
    assert.equal(classifyParlayMarket('X', 'Victoria de Sur', 'Norte', 'Sur'), 'DRAW');
    assert.equal(classifyParlayMarket('Victoria de Sur', 'Victoria de Sur', 'Norte', 'Sur'), 'AWAY_WIN');
    assert.equal(isBttsNoLabel('Ambos Equipos Anotan: Sí'), false);
  });

  it('lo que se refuerza sube, lo que se estorba baja y lo imposible es 0', () => {
    const home = pick('HOME', 'Gana Norte', 55);
    const over = pick('OVER_25', 'Más de 2.5 Goles', 55);
    const under = pick('UNDER_25', 'Menos de 2.5 Goles', 45);
    const btts = pick('BTTS_YES', 'Ambos Equipos Anotan: Sí', 55);
    assert.ok(computeParlayJointProbability([home, over]) > 30.25);
    assert.ok(computeParlayJointProbability([btts, over]) > 40);
    assert.ok(computeParlayJointProbability([home, under]) < 24.75);
    assert.equal(computeParlayJointProbability([home, pick('AWAY', 'Gana Sur', 25)]), 0);
  });

  it('no toca partidos distintos ni supera la selección más difícil', () => {
    const picks = [pick('HOME', 'Gana Norte', 60), pick('OVER_25', 'Más de 2.5 Goles', 50, 'f2')];
    assert.equal(applyParlayCorrelationAdjustment(picks, 30), 30);
    const nested = [pick('HOME', 'Gana Norte', 60), pick('DOUBLE_CHANCE', 'Norte o Empate (1X)', 80)];
    assert.equal(computeParlayJointProbability(nested), 60);
  });
});

describe('parlays y sencillas de fútbol', () => {
  const pool = () => Array.from({ length: 5 }, () => soccer({
    homeTeam: { ...soccer().homeTeam, attackStrength: 1.9, defenseStrength: 0.65 },
    awayTeam: { ...soccer().awayTeam, attackStrength: 0.75, defenseStrength: 1.35 }
  }));

  it('el consejo usa los números reales del boleto', () => {
    const items = [70, 70, 80].map((probability, i) => ({ id: String(i), probability, odd: 1.4 }));
    const { stressTest, jointProbability } = evaluateParlayStressAndFairOdds(items);
    assert.equal(jointProbability, 39.2);
    assert.equal(stressTest.expectedWinsPer100, 39);
    assert.equal(stressTest.relativeProbabilityGainPct, 104);
    assert.match(stressTest.gMetricsAdvice, /39\.2% a 80%/);
    assert.doesNotMatch(stressTest.beginnerExplanation, /simulaciones/);
  });

  it('los parlays sugeridos no anuncian EV sin cuotas reales', () => {
    const parlays = generateGMetricsAdminParlays(pool());
    assert.ok(parlays.length > 0);
    parlays.forEach((p) => {
      assert.equal(p.expectedValueEdgePct, 0);
      assert.equal(p.recommendedKellyStakePct, 0);
      assert.equal(p.combinedEstimatedOdd, p.combinedFairMinOdd);
      near(p.combinedFairMinOdd, 100 / p.jointProbability, 0.01);
    });
  });

  it('las sencillas Banker sin cuota real llevan la cuota justa', () => {
    const bankers = generateGMetricsSingleValueBets(pool()).filter((s) => s.betType === 'BANKER');
    assert.ok(bankers.length > 0);
    bankers.forEach((s) => {
      assert.equal(s.hasRealOdds, false);
      assert.equal(s.valueEdgePct, 0);
      assert.equal(s.recommendedKellyStakePct, 0);
      near(s.estimatedBookieOdd, 100 / s.probability, 0.01);
    });
  });

  it('las patas de parlay usan cuota justa cuando no hay real', () => {
    extractMatchBettingMarketSuggestions(pool()[0]).forEach((s) => near(s.odds, 1 / s.impliedProb, 0.01));
  });
});
