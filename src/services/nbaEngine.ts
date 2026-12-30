import {
  NBAMatchFixture,
  NBAAnalysis,
  NBAQuarterProjection
} from '../types';
import { recordNBAModelPredictionFromAnalysis } from './backtesting';
import {
  evaluateNBAMultipleAndLogisticRegression,
  shrinkLambdaBayesian,
  evaluateBayesianCredibility
} from './math';
import {
  PricedSelection,
  isRealOdd,
  parseMarketLine,
  priceSelection,
  resolveSpreadPick
} from './math/pickPricing';

// Standard normal cumulative distribution function (CDF approximation)
function normalCDF(z: number): number {
  if (z < -7) return 0;
  if (z > 7) return 1;

  // Abramowitz and Stegun approximation
  const b1 = 0.319381530;
  const b2 = -0.356563782;
  const b3 = 1.781477937;
  const b4 = -1.821255978;
  const b5 = 1.330274429;
  const p = 0.2316419;
  const c = 0.39894228;

  if (z >= 0) {
    const t = 1.0 / (1.0 + p * z);
    return 1.0 - c * Math.exp(-z * z / 2.0) * t *
      (t * (t * (t * (t * b5 + b4) + b3) + b2) + b1);
  } else {
    const t = 1.0 / (1.0 - p * z);
    return c * Math.exp(-z * z / 2.0) * t *
      (t * (t * (t * (t * b5 + b4) + b3) + b2) + b1);
  }
}

// Factorial helper for Poisson calculation
function factorial(n: number): number {
  let res = 1;
  for (let i = 2; i <= n; i++) res *= i;
  return res;
}

// Exact Poisson probability P(X = k)
function poissonPMF(lambda: number, k: number): number {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return (Math.pow(lambda, k) * Math.exp(-lambda)) / factorial(k);
}

// Exact Poisson cumulative probability P(X > line)
export function poissonOver(lambda: number, line: number): number {
  const threshold = Math.floor(line);
  let cdf = 0;
  for (let k = 0; k <= threshold; k++) {
    cdf += poissonPMF(lambda, k);
  }
  const overProb = Math.max(0.01, Math.min(0.99, 1 - cdf));
  return Math.round(overProb * 1000) / 10; // percentage with 1 decimal
}

// In-memory memoization cache for calculated NBA analyses
const nbaAnalysisCache = new Map<string, { analysis: NBAAnalysis; timestamp: number }>();

export function clearNBAAnalysisCache(): void {
  nbaAnalysisCache.clear();
}

/**
 * Calculates comprehensive pre-game and live in-play adaptive analytics for NBA fixtures
 */
export function calculateNBAAnalysis(fixture: NBAMatchFixture): NBAAnalysis {
  const isLive = fixture.status === 'IN_PLAY';
  const isFinished = fixture.status === 'FINISHED';

  // Live cache key includes current score so in-game updates bust cache immediately
  const liveKey = `${fixture.id}_${fixture.status}_${fixture.currentScore?.home ?? 0}_${fixture.currentScore?.away ?? 0}_${fixture.livePeriod ?? 'PRE'}`;
  const cached = nbaAnalysisCache.get(liveKey);
  if (cached && Date.now() - cached.timestamp < 10000) { // 10s TTL for live
    return cached.analysis;
  }

  const { homeTeam, awayTeam } = fixture;
  const leagueKey = `${fixture.league?.id || ''} ${fixture.league?.name || ''}`.toLowerCase();
  const isNcaaWomen = leagueKey.includes('femen') || leagueKey.includes('women');
  const isNcaaMen = !isNcaaWomen && (leagueKey.includes('ncaa') || leagueKey.includes('college'));
  const isWnba = leagueKey.includes('wnba');
  const isFibaLeague = Boolean(fixture.league?.id && fixture.league.id !== 'nba');

  const LEAGUE_AVG_PACE = isNcaaWomen
    ? 66.5
    : isNcaaMen
    ? 68.5
    : isWnba
    ? 79.0
    : isFibaLeague
    ? 74.0
    : 99.0;
  const LEAGUE_AVG_ORTG = isNcaaWomen
    ? 99.0
    : isNcaaMen
    ? 104.5
    : isWnba
    ? 102.0
    : isFibaLeague
    ? 107.0
    : 112.5;
  // Promedio de puntos por equipo/partido (para shrink Bayesiano en escala de puntos, nunca ORTG/100 pos.)
  const LEAGUE_AVG_TEAM_SCORE = Number(((LEAGUE_AVG_PACE * LEAGUE_AVG_ORTG) / 100).toFixed(1));

  // 1. Pre-match Pace Projection (escalada al ritmo real de cada liga)
  const paceScale = isFibaLeague ? LEAGUE_AVG_PACE / 99.5 : 1.0;
  const ortgScale = isFibaLeague ? LEAGUE_AVG_ORTG / 114.0 : 0.97;
  const maxLeaguePace = isFibaLeague ? LEAGUE_AVG_PACE * 1.12 : 106;
  const maxLeagueOrtg = isFibaLeague ? LEAGUE_AVG_ORTG * 1.10 : 115.5;
  const maxLeagueDrtg = isFibaLeague ? LEAGUE_AVG_ORTG * 1.10 : 114.5;

  const adjHomePace = isFibaLeague ? Math.min(maxLeaguePace, homeTeam.pace * paceScale) : homeTeam.pace;
  const adjAwayPace = isFibaLeague ? Math.min(maxLeaguePace, awayTeam.pace * paceScale) : awayTeam.pace;
  const adjHomeORTG = Math.min(maxLeagueOrtg, homeTeam.offensiveRating * ortgScale);
  const adjAwayORTG = Math.min(maxLeagueOrtg, awayTeam.offensiveRating * ortgScale);
  const adjHomeDRTG = Math.min(maxLeagueDrtg, homeTeam.defensiveRating * ortgScale);
  const adjAwayDRTG = Math.min(maxLeagueDrtg, awayTeam.defensiveRating * ortgScale);

  const basePace = (adjHomePace * adjAwayPace) / LEAGUE_AVG_PACE;
  // Home court gives ~2.0 points efficiency boost per 100 possessions
  const homeORTG = (adjHomeORTG * adjAwayDRTG) / LEAGUE_AVG_ORTG + 2.0;
  const awayORTG = (adjAwayORTG * adjHomeDRTG) / LEAGUE_AVG_ORTG - 0.4;

  let baseHomeScore = Math.round(((basePace * homeORTG) / 100) * 10) / 10;
  let baseAwayScore = Math.round(((basePace * awayORTG) / 100) * 10) / 10;

  // Rest days adjustments
  if (homeTeam.restDays === 0) baseHomeScore -= 1.8; // Back-to-back penalty
  if (awayTeam.restDays === 0) baseAwayScore -= 2.6; // Road back-to-back penalty
  if (homeTeam.restDays >= 3) baseHomeScore += 1.2;

  // 2. IMMUTABLE PRE-MATCH BASELINES & LIVE IN-PLAY ADAPTIVE RE-ESTIMATION
  // Las líneas y probabilidades pre-partido jamás se recalibran con cuartos completados ni marcador final.
  const rawPreMatchTotalPoints = Math.round((baseHomeScore + baseAwayScore) * 10) / 10;
  const fairTotalLine = Math.floor(rawPreMatchTotalPoints - 6.5) + 0.5;

  // Multiple Linear & Logistic Regression Calibration + Bayesian Shrinkage (Layers 3 & 6)
  const homeWinPct = homeTeam.wins && (homeTeam.wins + homeTeam.losses) > 0
    ? homeTeam.wins / (homeTeam.wins + homeTeam.losses)
    : 0.52;
  const awayWinPct = awayTeam.wins && (awayTeam.wins + awayTeam.losses) > 0
    ? awayTeam.wins / (awayTeam.wins + awayTeam.losses)
    : 0.48;

  const nbaReg = evaluateNBAMultipleAndLogisticRegression(
    {
      homePace: homeTeam.pace,
      awayPace: awayTeam.pace,
      homeOffensiveRating: homeTeam.offensiveRating,
      awayOffensiveRating: awayTeam.offensiveRating,
      homeDefensiveRating: homeTeam.defensiveRating,
      awayDefensiveRating: awayTeam.defensiveRating,
      homeThreePointPct: (homeTeam.threePointPct || 36.5) / 100,
      awayThreePointPct: (awayTeam.threePointPct || 36.5) / 100,
      homeRestDays: homeTeam.restDays,
      awayRestDays: awayTeam.restDays,
      isFibaLeague,
      homeWinPct,
      awayWinPct
    },
    baseHomeScore,
    baseAwayScore,
    fairTotalLine
  );

  baseHomeScore = shrinkLambdaBayesian(nbaReg.regressedHomeScore, LEAGUE_AVG_TEAM_SCORE, 75);
  baseAwayScore = shrinkLambdaBayesian(nbaReg.regressedAwayScore, LEAGUE_AVG_TEAM_SCORE, 75);
  let preMatchHomeScore = Math.round(baseHomeScore * 10) / 10;
  let preMatchAwayScore = Math.round(baseAwayScore * 10) / 10;
  const preMatchTotalPoints = Math.round((preMatchHomeScore + preMatchAwayScore) * 10) / 10;

  // 3. Pre-Match Win Probability via Normal Distribution + Elo/Bradley-Terry + Bayesian 2-Way Shrinkage
  const rawZScore = (preMatchHomeScore - preMatchAwayScore) / 11.2;
  const pHomeWinRawNormal = normalCDF(rawZScore) * 100;
  const pHomeWinEnsemble = pHomeWinRawNormal * 0.70 + nbaReg.eloBradleyTerryHomeWinProb * 0.30;
  const bayesWin = evaluateBayesianCredibility({
    observedProbability: pHomeWinEnsemble,
    category: 'NBA_MONEYLINE_2WAY',
    derbyOrRivalry: false,
    fatiguePenalty: (homeTeam.restDays === 0 ? 0.05 : 0) + (awayTeam.restDays === 0 ? 0.06 : 0)
  });
  const modelPHomeWin = Math.round(bayesWin.posteriorProbability * 10) / 10;

  // 3.5 Cuotas Reales Pre-Partido & Anclaje de Coherencia (Guardrail anti-cuotas absurdas ej. @8.20)
  const realHomeOdds = fixture.externalOdds?.homeMoneyline || fixture.consensusOdds?.homeMoneyline;
  const realAwayOdds = fixture.externalOdds?.awayMoneyline || fixture.consensusOdds?.awayMoneyline;
  const realSpread = fixture.externalOdds?.spreadPoint ?? parseMarketLine(fixture.consensusOdds?.spread);
  const realTotal = fixture.externalOdds?.totalPoint ?? parseMarketLine(fixture.consensusOdds?.total);
  const realOverOdds = fixture.externalOdds?.overOdds || fixture.consensusOdds?.overOdds;
  const realUnderOdds = fixture.externalOdds?.underOdds || fixture.consensusOdds?.underOdds;

  const hasValidTwoWayOdds = Boolean(
    typeof realHomeOdds === 'number' &&
      typeof realAwayOdds === 'number' &&
      isFinite(realHomeOdds) &&
      isFinite(realAwayOdds) &&
      realHomeOdds >= 1.03 &&
      realHomeOdds <= 25.0 &&
      realAwayOdds >= 1.03 &&
      realAwayOdds <= 25.0 &&
      1 / realHomeOdds + 1 / realAwayOdds >= 0.98 &&
      1 / realHomeOdds + 1 / realAwayOdds <= 1.20
  );

  let pHomeWin = modelPHomeWin;
  let marketDivergenceWarning = false;
  if (hasValidTwoWayOdds && realHomeOdds && realAwayOdds) {
    const overround = 1 / realHomeOdds + 1 / realAwayOdds;
    const marketHomeProb = ((1 / realHomeOdds) / overround) * 100;
    const divergence = Math.abs(modelPHomeWin - marketHomeProb);

    let anchoredHome = modelPHomeWin;
    if (divergence <= 12) {
      anchoredHome = modelPHomeWin * 0.65 + marketHomeProb * 0.35;
    } else if (divergence <= 25) {
      anchoredHome = modelPHomeWin * 0.35 + marketHomeProb * 0.65;
    } else {
      anchoredHome = modelPHomeWin * 0.15 + marketHomeProb * 0.85;
      marketDivergenceWarning = true;
    }
    pHomeWin = Math.max(8, Math.min(92, Math.round(anchoredHome * 10) / 10));

    if (divergence > 15) {
      const targetMargin =
        typeof realSpread === 'number' && isFinite(realSpread) && Math.abs(realSpread) <= 24
          ? -realSpread
          : Math.max(-16, Math.min(16, (pHomeWin - 50) * 0.30));
      const halfTotal = preMatchTotalPoints / 2;
      preMatchHomeScore = Math.round((halfTotal + targetMargin / 2) * 10) / 10;
      preMatchAwayScore = Math.round((preMatchTotalPoints - preMatchHomeScore) * 10) / 10;
    }
  }
  const pAwayWin = Math.round((100 - pHomeWin) * 10) / 10;
  const preMatchDiff = preMatchHomeScore - preMatchAwayScore;
  const fairSpread = Math.round(-preMatchDiff * 2) / 2; // Home favored is negative (e.g. -6.5)

  let projectedHomeScore = preMatchHomeScore;
  let projectedAwayScore = preMatchAwayScore;
  let expectedPace = Math.round(basePace * 10) / 10;

  // Estimate minutes remaining if live (solo actualiza proyección en vivo, nunca las líneas pre-partido)
  const totalGameMinutes = isFibaLeague ? 40 : 48;
  let minutesRemaining = totalGameMinutes;
  if (isFinished) {
    minutesRemaining = 0;
    if (fixture.currentScore) {
      projectedHomeScore = fixture.currentScore.home;
      projectedAwayScore = fixture.currentScore.away;
    } else {
      projectedHomeScore = preMatchHomeScore;
      projectedAwayScore = preMatchAwayScore;
    }
  } else if (isLive && fixture.currentScore) {
    const curHome = fixture.currentScore.home;
    const curAway = fixture.currentScore.away;
    const curTotal = curHome + curAway;

    const qMins = totalGameMinutes / 4;
    let elapsedMinutes = qMins;
    if (fixture.livePeriod === 'Q1') elapsedMinutes = qMins * 0.5;
    else if (fixture.livePeriod === 'Q2') elapsedMinutes = qMins * 1.5;
    else if (fixture.livePeriod === 'HT') elapsedMinutes = qMins * 2.0;
    else if (fixture.livePeriod === 'Q3') elapsedMinutes = qMins * 2.5;
    else if (fixture.livePeriod === 'Q4') elapsedMinutes = qMins * 3.5;
    else if (fixture.livePeriod === 'OT') elapsedMinutes = totalGameMinutes;

    minutesRemaining = Math.max(0, totalGameMinutes - elapsedMinutes);
    const fractionElapsed = elapsedMinutes / totalGameMinutes;
    const fractionRemaining = minutesRemaining / totalGameMinutes;

    // Calculate live effective pace from actual points scored so far
    if (fractionElapsed > 0.1 && curTotal > 15) {
      const paceFactor = curTotal / (fractionElapsed * (preMatchHomeScore + preMatchAwayScore));
      expectedPace = Math.round(basePace * Math.max(0.85, Math.min(1.20, paceFactor)) * 10) / 10;

      // Adaptive projected score = Points already scored + remaining projected points
      const remainingHomeExp = (preMatchHomeScore * fractionRemaining) * paceFactor;
      const remainingAwayExp = (preMatchAwayScore * fractionRemaining) * paceFactor;

      projectedHomeScore = Math.round((curHome + remainingHomeExp) * 10) / 10;
      projectedAwayScore = Math.round((curAway + remainingAwayExp) * 10) / 10;
    }
  }

  const projectedTotalPoints = Math.round((projectedHomeScore + projectedAwayScore) * 10) / 10;

  // Over / Under Total probability calibrated with Logistic Sigmoid Regression and Bayesian Credibility
  const bayesTotal = evaluateBayesianCredibility({
    observedProbability: nbaReg.logisticOverTotalProb,
    category: 'SAFE_GOALS',
    derbyOrRivalry: false
  });
  const overTotalProb = Math.round(bayesTotal.posteriorProbability * 10) / 10;
  const underTotalProb = Math.round((100 - overTotalProb) * 10) / 10;

  // 4. Quarter Projections Breakdown (1Q, 2Q, 3Q, 4Q and Halves - líneas pre-partido 100% fijas)
  const halfMins = totalGameMinutes / 2;
  const qMins = totalGameMinutes / 4;
  const quarterWeights = [
    { key: 'Q1' as const, label: '1er Cuarto (1Q)', weight: 0.254, elapsed: minutesRemaining <= totalGameMinutes - qMins },
    { key: 'Q2' as const, label: '2do Cuarto (2Q)', weight: 0.246, elapsed: minutesRemaining <= halfMins },
    { key: 'Q3' as const, label: '3er Cuarto (3Q)', weight: 0.252, elapsed: minutesRemaining <= qMins },
    { key: 'Q4' as const, label: '4to Cuarto (4Q)', weight: 0.248, elapsed: minutesRemaining === 0 }
  ];

  // Probabilidad de superar la línea de un periodo según el total proyectado y su dispersión
  const gameTotalSd = isFibaLeague ? 11.5 : 13.5;
  const periodOverProb = (projectedTotal: number, line: number, gameShare: number) =>
    Math.round(normalCDF((projectedTotal - line) / (gameTotalSd * Math.sqrt(gameShare))) * 1000) / 10;

  const quarterProjections: NBAQuarterProjection[] = quarterWeights.map((qw, idx) => {
    const qHome = Math.round((preMatchHomeScore * qw.weight) * 10) / 10;
    const qAway = Math.round((preMatchAwayScore * qw.weight) * 10) / 10;
    const qTotal = Math.round((qHome + qAway) * 10) / 10;
    const qSpread = Math.round(-(qHome - qAway) * 2) / 2;
    // Safe Pick Over Line per quarter (2.5-pt safety cushion below expected total)
    const minQFloor = isNcaaWomen ? 26.5 : isNcaaMen ? 29.5 : isFibaLeague ? 32.5 : 43.5;
    const qOverLine = Math.max(minQFloor, Math.floor(qTotal - 2.5) + 0.5);

    const qOverProb = periodOverProb(qTotal, qOverLine, 0.25);

    let status: 'PENDING' | 'IN_PLAY' | 'FINAL' = 'PENDING';
    let actualHome: number | undefined;
    let actualAway: number | undefined;

    // Check if quarter has reported scores
    const qKey = qw.key.toLowerCase() as 'q1' | 'q2' | 'q3' | 'q4';
    if (fixture.quarters && fixture.quarters[qKey]) {
      const qData = fixture.quarters[qKey];
      if (qData.isCompleted) {
        status = 'FINAL';
        actualHome = qData.home;
        actualAway = qData.away;
      } else if (qData.isCurrent) {
        status = 'IN_PLAY';
        actualHome = qData.home;
        actualAway = qData.away;
      }
    } else if ((isFinished || isLive) && fixture.currentScore) {
      // Fallback quarter split if API only returned total score
      const curH = fixture.currentScore.home;
      const curA = fixture.currentScore.away;
      if (isFinished) {
        status = 'FINAL';
        const splitsH = [
          Math.round(curH * 0.26),
          Math.round(curH * 0.24),
          Math.round(curH * 0.25),
          curH - Math.round(curH * 0.26) - Math.round(curH * 0.24) - Math.round(curH * 0.25)
        ];
        const splitsA = [
          Math.round(curA * 0.25),
          Math.round(curA * 0.25),
          Math.round(curA * 0.24),
          curA - Math.round(curA * 0.25) - Math.round(curA * 0.25) - Math.round(curA * 0.24)
        ];
        actualHome = splitsH[idx];
        actualAway = splitsA[idx];
      } else if (qw.elapsed) {
        status = 'FINAL';
        actualHome = Math.round(qHome);
        actualAway = Math.round(qAway);
      }
    }

    return {
      quarter: qw.key,
      label: qw.label,
      projectedHome: qHome,
      projectedAway: qAway,
      projectedTotal: qTotal,
      favorite: qHome >= qAway ? homeTeam.shortName : awayTeam.shortName,
      spread: qSpread,
      overLine: qOverLine,
      overProb: qOverProb,
      underProb: Math.round((100 - qOverProb) * 10) / 10,
      status,
      actualHome,
      actualAway
    };
  });

  // Add 1st Half (1H) projection with actuals
  const firstHalfHome = Math.round((quarterProjections[0].projectedHome + quarterProjections[1].projectedHome) * 10) / 10;
  const firstHalfAway = Math.round((quarterProjections[0].projectedAway + quarterProjections[1].projectedAway) * 10) / 10;
  const q1Status = quarterProjections[0].status;
  const q2Status = quarterProjections[1].status;
  const q1ActualH = quarterProjections[0].actualHome;
  const q2ActualH = quarterProjections[1].actualHome;
  const q1ActualA = quarterProjections[0].actualAway;
  const q2ActualA = quarterProjections[1].actualAway;
  const has1HActuals = q1ActualH !== undefined && q1ActualA !== undefined;
  const actual1HHome = has1HActuals ? (q1ActualH + (q2ActualH ?? 0)) : undefined;
  const actual1HAway = has1HActuals ? (q1ActualA + (q2ActualA ?? 0)) : undefined;
  const firstHalfStatus: 'PENDING' | 'IN_PLAY' | 'FINAL' =
    (q1Status === 'FINAL' && q2Status === 'FINAL') || isFinished
      ? 'FINAL'
      : (q1Status !== 'PENDING' || q2Status !== 'PENDING' || isLive)
      ? 'IN_PLAY'
      : 'PENDING';

  const firstHalfLine = Math.max(isFibaLeague ? 69.5 : 88.5, Math.floor(firstHalfHome + firstHalfAway - 4.5) + 0.5);
  const firstHalfOverProb = periodOverProb(firstHalfHome + firstHalfAway, firstHalfLine, 0.5);

  quarterProjections.push({
    quarter: '1H',
    label: '1ra Mitad (1H)',
    projectedHome: firstHalfHome,
    projectedAway: firstHalfAway,
    projectedTotal: Math.round((firstHalfHome + firstHalfAway) * 10) / 10,
    favorite: firstHalfHome >= firstHalfAway ? homeTeam.shortName : awayTeam.shortName,
    spread: Math.round(-(firstHalfHome - firstHalfAway) * 2) / 2,
    overLine: firstHalfLine,
    overProb: firstHalfOverProb,
    underProb: Math.round((100 - firstHalfOverProb) * 10) / 10,
    status: firstHalfStatus,
    actualHome: actual1HHome,
    actualAway: actual1HAway
  });

  // 5. Team 3-Pointers Market Projections (Triples Totales del Encuentro - Immutable Pre-Match Line)
  const home3PA = basePace * (homeTeam.threePointAttemptRate || 0.40);
  const away3PA = basePace * (awayTeam.threePointAttemptRate || 0.40);
  const projHome3PM = Math.round((home3PA * ((homeTeam.threePointPct || 36.5) / 100)) * 10) / 10;
  const projAway3PM = Math.round((away3PA * ((awayTeam.threePointPct || 36.5) / 100)) * 10) / 10;
  const projTotal3PM = Math.round((projHome3PM + projAway3PM) * 10) / 10;
  const threePointLine = Math.floor(projTotal3PM) - 0.5;
  const over3PMProb = poissonOver(projTotal3PM, threePointLine);
  const under3PMProb = Math.round((100 - over3PMProb) * 10) / 10;

  const threePointersMarket = {
    projectedHome3PM: projHome3PM,
    projectedAway3PM: projAway3PM,
    projectedTotal3PM: projTotal3PM,
    threePointLine,
    over3PMProb,
    under3PMProb
  };

  // 6. Cuotas Reales Pre-Partido & Validación Anti-+EV Ficticio (Guardrail Coherencia)
  const fairOddsHome = Math.max(1.05, Math.min(12.0, Math.round((100 / Math.max(8, pHomeWin)) * 100) / 100));
  const fairOddsAway = Math.max(1.05, Math.min(12.0, Math.round((100 / Math.max(8, pAwayWin)) * 100) / 100));

  const bookmakerHomeOdds =
    hasValidTwoWayOdds && realHomeOdds ? realHomeOdds : fairOddsHome;
  const bookmakerAwayOdds =
    hasValidTwoWayOdds && realAwayOdds ? realAwayOdds : fairOddsAway;
  const bookmakerSpread = realSpread !== undefined ? realSpread : fairSpread;
  const bookmakerTotal = realTotal !== undefined ? realTotal : fairTotalLine;
  const spreadPick = resolveSpreadPick(bookmakerSpread, preMatchDiff);
  const realSpreadOdds = spreadPick.pickHome
    ? fixture.externalOdds?.homeSpreadOdds
    : fixture.externalOdds?.awaySpreadOdds;
  const hasRealSpreadOdds = realSpread !== undefined && isRealOdd(realSpreadOdds);
  const hasRealTotalOdds = realTotal !== undefined && isRealOdd(realOverOdds) && isRealOdd(realUnderOdds);

  const homeEV = ((pHomeWin / 100) * (bookmakerHomeOdds - 1) - (1 - pHomeWin / 100)) * 100;
  const awayEV = ((pAwayWin / 100) * (bookmakerAwayOdds - 1) - (1 - pAwayWin / 100)) * 100;

  let valueBetDetected = false;
  let valueSide: 'HOME' | 'AWAY' | 'OVER' | 'UNDER' | undefined;
  let valueEdgePercent: number | undefined;
  let valueExplanation: string | undefined;

  const bookmakerName = fixture.externalOdds?.bookmaker || fixture.consensusOdds?.provider || 'Casas de Apuestas';

  // Solo hay valor frente a cuotas reales de bookmaker
  if (
    hasValidTwoWayOdds &&
    !marketDivergenceWarning &&
    homeEV >= 2.5 &&
    homeEV <= 15.0 &&
    pHomeWin >= 45 &&
    bookmakerHomeOdds <= 2.85
  ) {
    valueBetDetected = true;
    valueSide = 'HOME';
    valueEdgePercent = Math.round(homeEV * 10) / 10;
    valueExplanation = `Ventaja +EV en ${homeTeam.shortName} (@${bookmakerHomeOdds.toFixed(2)} en ${bookmakerName}): Probabilidad del modelo (${pHomeWin}%) supera la cuota de mercado.`;
  } else if (
    hasValidTwoWayOdds &&
    !marketDivergenceWarning &&
    awayEV >= 2.5 &&
    awayEV <= 15.0 &&
    pAwayWin >= 42 &&
    bookmakerAwayOdds <= 2.85
  ) {
    valueBetDetected = true;
    valueSide = 'AWAY';
    valueEdgePercent = Math.round(awayEV * 10) / 10;
    valueExplanation = `Ventaja +EV en ${awayTeam.shortName} (@${bookmakerAwayOdds.toFixed(2)} en ${bookmakerName}): Probabilidad del modelo (${pAwayWin}%) supera la cuota de mercado.`;
  }

  const analysisResult: NBAAnalysis = {
    matchId: fixture.id,
    isLive,
    expectedPace,
    projectedHomeScore,
    projectedAwayScore,
    projectedTotalPoints,
    preMatchHomeScore,
    preMatchAwayScore,
    preMatchTotalPoints,
    isPreMatchLocked: Boolean(fixture.preMatchLocked),
    pHomeWin,
    pAwayWin,
    fairSpread,
    fairTotalLine,
    overTotalProb,
    underTotalProb,
    threePointersMarket,
    quarterProjections,
    marketOdds: {
      bookmakerHomeOdds,
      bookmakerAwayOdds,
      bookmakerSpread,
      bookmakerSpreadOdds: priceSelection(spreadPick.probability, hasRealSpreadOdds ? realSpreadOdds : undefined).odd,
      bookmakerTotal,
      bookmakerOverOdds: priceSelection(overTotalProb, hasRealTotalOdds ? realOverOdds : undefined).odd,
      bookmakerUnderOdds: priceSelection(underTotalProb, hasRealTotalOdds ? realUnderOdds : undefined).odd,
      hasRealOdds: hasValidTwoWayOdds,
      hasRealSpreadOdds,
      hasRealTotalOdds,
      valueBetDetected,
      valueSide,
      valueEdgePercent,
      valueExplanation,
      marketDivergenceWarning,
      fairHomeOdds: fairOddsHome,
      fairAwayOdds: fairOddsAway
    }
  };

  nbaAnalysisCache.set(liveKey, {
    analysis: analysisResult,
    timestamp: Date.now()
  });

  // Backtesting silencioso pre-partido (NBA / Baloncesto · costo $0)
  recordNBAModelPredictionFromAnalysis(fixture, analysisResult);

  return analysisResult;
}

export interface NBAFavoritePrice extends PricedSelection {
  isHome: boolean;
  probability: number;
  /** El motor detectó valor justo en este favorito (no en el rival). */
  isValueBet: boolean;
}

/** Precio del favorito a ganador: cuota real si existe, cuota justa del modelo si no. */
export function getNBAFavoritePrice(analysis: NBAAnalysis): NBAFavoritePrice {
  const isHome = analysis.pHomeWin >= analysis.pAwayWin;
  const probability = Math.max(analysis.pHomeWin, analysis.pAwayWin);
  const market = analysis.marketOdds;
  const realOdd = market?.hasRealOdds
    ? isHome
      ? market.bookmakerHomeOdds
      : market.bookmakerAwayOdds
    : undefined;
  return {
    ...priceSelection(probability, realOdd),
    isHome,
    probability,
    isValueBet: Boolean(market?.valueBetDetected && market.valueSide === (isHome ? 'HOME' : 'AWAY'))
  };
}
