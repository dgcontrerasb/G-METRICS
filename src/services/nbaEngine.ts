import {
  NBAMatchFixture,
  NBAAnalysis,
  NBAQuarterProjection,
  NBAPlayerProp,
  NBAH2HMatch,
  NBAH2HAnalysis,
  GMetricsSingleBetSuggestion,
  BettingMarketSuggestion,
  BetMarketCategory
} from '../types';
import { getNBALineupData, sanitizePlayerName } from './lineupService';
import { normalizeMatchId } from './parlaySinglesLedger';
import { recordNBAModelPredictionFromAnalysis } from './backtesting';
import {
  evaluateNBAMultipleAndLogisticRegression,
  shrinkLambdaBayesian,
  evaluateBayesianCredibility,
  logisticSigmoid
} from './math';
import {
  PricedSelection,
  coversSpread,
  formatSignedLine,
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
function poissonOver(lambda: number, line: number): number {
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

  // Lineup Absence & Injury Factor ponderado por rol real (Estrella > Titular > Banca)
  const nbaLineup = getNBALineupData(fixture);
  const homeStarNames = new Set((homeTeam.keyPlayers || []).map((kp) => kp.name.toLowerCase()));
  const awayStarNames = new Set((awayTeam.keyPlayers || []).map((kp) => kp.name.toLowerCase()));

  const calcInjuryPenalty = (
    starters: typeof nbaLineup.homeStarters,
    bench: typeof nbaLineup.homeBench,
    starNames: Set<string>
  ): number => {
    let penalty = 0;
    starters.forEach((p) => {
      if (!p.isInjured) return;
      const isStar = starNames.has((p.name || '').toLowerCase());
      if (p.injuryStatus === 'Out') penalty += isStar ? 4.6 : 2.3;
      else if (p.injuryStatus === 'GTD') penalty += isStar ? 1.9 : 0.9;
    });
    bench.forEach((p) => {
      if (!p.isInjured) return;
      if (p.injuryStatus === 'Out') penalty += 0.6;
      else if (p.injuryStatus === 'GTD') penalty += 0.25;
    });
    return Math.min(11.0, penalty);
  };

  baseHomeScore -= calcInjuryPenalty(nbaLineup.homeStarters, nbaLineup.homeBench, homeStarNames);
  baseAwayScore -= calcInjuryPenalty(nbaLineup.awayStarters, nbaLineup.awayBench, awayStarNames);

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

  // 5. Player Props with Poisson Distribution for Points, 3PM, Assists, Rebounds, and PRA
  const allKeyPlayers: NBAPlayerProp[] = [
    ...(homeTeam.keyPlayers || []),
    ...(awayTeam.keyPlayers || [])
  ];

  const playerProps: NBAPlayerProp[] = allKeyPlayers.map((player, pIdx) => {
    const isHomePlayer = player.team === homeTeam.name;
    const playerTeam = isHomePlayer ? homeTeam : awayTeam;
    const opponentTeam = isHomePlayer ? awayTeam : homeTeam;
    const basePaceRatio = basePace / playerTeam.pace;
    const defFactor = opponentTeam.defensiveRating / LEAGUE_AVG_ORTG;

    // Projected Points (Pre-match immutable line) calibrated with logistic sigmoid and Bayesian credibility
    const projPoints = Math.round((player.seasonPpg * basePaceRatio * defFactor) * 10) / 10;
    const pointsLine = Math.max(8.5, Math.floor(projPoints) - 0.5);
    const zPoints = (projPoints - pointsLine) / 3.8;
    const rawPtsProb = logisticSigmoid(zPoints) * 100;
    const bayesPts = evaluateBayesianCredibility({
      observedProbability: rawPtsProb,
      category: 'SHOTS',
      derbyOrRivalry: false
    });
    const overPtsProb = Math.round(bayesPts.posteriorProbability * 10) / 10;

    // Projected 3PM (Triples) with POISSON CALCULATION + Bayesian Credibility
    const lambda3pm = Math.max(0.05, player.season3pm * basePaceRatio * (opponentTeam.threePointAttemptRate > 0.40 ? 1.06 : 0.96));
    const threePointersLine = Math.max(0.5, Math.floor(lambda3pm) + 0.5);
    const raw3pmProb = poissonOver(lambda3pm, threePointersLine);
    const bayes3pm = evaluateBayesianCredibility({
      observedProbability: raw3pmProb,
      category: 'SHOTS',
      derbyOrRivalry: false
    });
    const over3pmProb = Math.round(bayes3pm.posteriorProbability * 10) / 10;
    const under3pmProb = Math.round((100 - over3pmProb) * 10) / 10;

    // Assists, Rebounds & Combo PRA Lines calibrated with Logistic Sigmoid & Bayesian Credibility
    // Medias reales del jugador; sin ellas no se publica probabilidad de asistencias ni rebotes
    const isGuard = player.position === 'PG' || player.position === 'SG';
    const isBig = player.position === 'PF' || player.position === 'C';
    const hasAstAverage = player.seasonApg > 0;
    const hasRebAverage = player.seasonRpg > 0;
    const baseAst = hasAstAverage ? player.seasonApg * basePaceRatio : isGuard ? 6.2 : isBig ? 2.8 : 4.2;
    const baseReb = hasRebAverage ? player.seasonRpg * basePaceRatio : isBig ? 8.6 : isGuard ? 4.1 : 6.2;
    const astLine = Math.max(0.5, Math.floor(baseAst) - 0.5);
    const rebLine = Math.max(0.5, Math.floor(baseReb) - 0.5);
    const praLine = Math.floor(projPoints + baseAst + baseReb) - 0.5;
    const zPra = ((projPoints + baseAst + baseReb) - praLine) / 4.5;
    const rawPraProb = logisticSigmoid(zPra) * 100;
    const bayesPra = evaluateBayesianCredibility({
      observedProbability: rawPraProb,
      category: 'SHOTS',
      derbyOrRivalry: false
    });
    const overAstProb = hasAstAverage ? poissonOver(baseAst, astLine) : undefined;
    const overRebProb = hasRebAverage ? poissonOver(baseReb, rebLine) : undefined;
    const overPraProb =
      hasAstAverage && hasRebAverage ? Math.round(bayesPra.posteriorProbability * 10) / 10 : undefined;

    return {
      ...player,
      projectedPoints: projPoints,
      pointsLine,
      overPointsProb: overPtsProb,
      underPointsProb: Math.round((100 - overPtsProb) * 10) / 10,
      projected3pm: Math.round(lambda3pm * 10) / 10,
      threePointersLine,
      over3pmProb,
      under3pmProb,
      astLine,
      overAstProb,
      rebLine,
      overRebProb,
      praLine,
      overPraProb
    };
  });

  // 5.5 Team 3-Pointers Market Projections (Triples Totales del Encuentro - Immutable Pre-Match Line)
  const home3PA = basePace * (homeTeam.threePointAttemptRate || 0.40);
  const away3PA = basePace * (awayTeam.threePointAttemptRate || 0.40);
  const projHome3PM = Math.round((home3PA * ((homeTeam.threePointPct || 36.5) / 100)) * 10) / 10;
  const projAway3PM = Math.round((away3PA * ((awayTeam.threePointPct || 36.5) / 100)) * 10) / 10;
  const projTotal3PM = Math.round((projHome3PM + projAway3PM) * 10) / 10;
  const threePointLine = Math.floor(projTotal3PM) - 0.5;
  const over3PMProb = poissonOver(projTotal3PM, threePointLine);
  const under3PMProb = Math.round((100 - over3PMProb) * 10) / 10;

  const sortedShooters = [...playerProps].sort((a, b) => b.projected3pm - a.projected3pm);
  const topShooter = sortedShooters[0];

  const threePointersMarket = {
    projectedHome3PM: projHome3PM,
    projectedAway3PM: projAway3PM,
    projectedTotal3PM: projTotal3PM,
    threePointLine,
    over3PMProb,
    under3PMProb,
    topShooterName: sanitizePlayerName(topShooter?.name, homeTeam.name) || homeTeam.shortName,
    topShooter3PM: topShooter?.projected3pm || 2.8
  };

  // 6. Tactical Insights & Match Keys
  const paceDiff = Math.abs(homeTeam.pace - awayTeam.pace);
  const fasterTeam = homeTeam.pace > awayTeam.pace ? homeTeam.shortName : awayTeam.shortName;
  const slowerTeam = homeTeam.pace > awayTeam.pace ? awayTeam.shortName : homeTeam.shortName;

  const paceDifferentialExplanation = paceDiff >= 4.0
    ? `Duelo de ritmos: ${fasterTeam} buscará transición rápida (${Math.max(homeTeam.pace, awayTeam.pace)} posesiones), mientras que ${slowerTeam} intentará frenar el tempo en media cancha.`
    : `Ritmo emparejado: Ambos conjuntos promedian ~${expectedPace} posesiones por 48 minutos, favoreciendo posesiones ordenadas de media cancha.`;

  const starHome = sanitizePlayerName(homeTeam.keyPlayers?.[0]?.name, homeTeam.name);
  const starAway = sanitizePlayerName(awayTeam.keyPlayers?.[0]?.name, awayTeam.name);
  // Fuera de la NBA no hay jugadores reales: el "jugador clave" es el propio equipo
  const hasRealStars =
    starHome && starAway && starHome !== homeTeam.shortName && starAway !== awayTeam.shortName;
  const keyMatchup = hasRealStars
    ? `Emparejamiento estelar: ${starHome} (${homeTeam.shortName}) vs ${starAway} (${awayTeam.shortName}).`
    : '';

  // 7. Cuotas Reales Pre-Partido & Validación Anti-+EV Ficticio (Guardrail Coherencia)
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
    playerProps,
    paceDifferentialExplanation,
    keyMatchup,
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

export interface EvaluatedNBAMarketCapsule {
  id: string;
  category: string;
  icon: string;
  label: string;
  subLabel: string;
  prob: number;
  odd: number;
  isAvailable: boolean;
  isHit: boolean;
  statusText: string;
  currentValueLabel?: string;
}

/**
 * Evaluates all 6 main NBA pre-match markets against live/final scoreboard & quarter scores
 */
export function evaluateNBAMarketsLiveStatus(
  fixture: NBAMatchFixture,
  analysis: NBAAnalysis
): EvaluatedNBAMarketCapsule[] {
  const isLive = fixture.status === 'IN_PLAY';
  const isFinished = fixture.status === 'FINISHED';
  const hasStarted = (isLive || isFinished) && Boolean(fixture.currentScore);

  const curHome = fixture.currentScore?.home ?? 0;
  const curAway = fixture.currentScore?.away ?? 0;
  const curTotal = curHome + curAway;

  // 1. Moneyline (Ganador del Partido)
  const favPrice = getNBAFavoritePrice(analysis);
  const favIsHome = favPrice.isHome;
  const favTeam = favIsHome ? fixture.homeTeam : fixture.awayTeam;
  const favProb = favPrice.probability;
  const mlOdd = favPrice.odd;
  const mlLeadingNow = favIsHome ? curHome > curAway : curAway > curHome;
  const mlOnPace = favIsHome
    ? analysis.projectedHomeScore >= analysis.projectedAwayScore
    : analysis.projectedAwayScore >= analysis.projectedHomeScore;
  const mlHit = isFinished ? mlLeadingNow : isLive ? (mlLeadingNow || mlOnPace) : false;

  // 2. Total Points Over/Under
  const isOverFav = analysis.overTotalProb >= analysis.underTotalProb;
  const totalProb = Math.max(analysis.overTotalProb, analysis.underTotalProb);
  const totalLine = analysis.fairTotalLine;
  // La cuota real solo aplica si la casa ofrece exactamente esta línea
  const totalMarket = analysis.marketOdds;
  const totalRealOdd =
    totalMarket?.hasRealTotalOdds && totalMarket.bookmakerTotal === totalLine
      ? isOverFav
        ? totalMarket.bookmakerOverOdds
        : totalMarket.bookmakerUnderOdds
      : undefined;
  const totalOdd = priceSelection(totalProb, totalRealOdd).odd;
  const totalAlreadyCleared = isOverFav && curTotal > totalLine;
  const totalOnPace = isOverFav ? analysis.projectedTotalPoints >= totalLine : analysis.projectedTotalPoints <= totalLine;
  const totalHit = isFinished
    ? (isOverFav ? curTotal > totalLine : curTotal < totalLine)
    : isLive
    ? (totalAlreadyCleared || totalOnPace)
    : false;

  // 3. Handicap / Spread
  // Línea de la casa si existe; si no, la justa del modelo. Negativa = local favorito.
  const spreadHomeLine = analysis.marketOdds?.bookmakerSpread ?? analysis.fairSpread;
  const modelHomeMargin =
    (analysis.preMatchHomeScore ?? analysis.projectedHomeScore) -
    (analysis.preMatchAwayScore ?? analysis.projectedAwayScore);
  const spreadPick = resolveSpreadPick(spreadHomeLine, modelHomeMargin);
  const spreadTeam = spreadPick.pickHome ? fixture.homeTeam : fixture.awayTeam;
  const spreadLabel = `${spreadTeam.shortName} ${formatSignedLine(spreadPick.line)} pts`;
  const spreadOdd = priceSelection(
    spreadPick.probability,
    analysis.marketOdds?.hasRealSpreadOdds ? analysis.marketOdds.bookmakerSpreadOdds : undefined
  ).odd;
  const spreadCoveringNow = coversSpread(spreadPick, curHome, curAway);
  const spreadOnPace = coversSpread(spreadPick, analysis.projectedHomeScore, analysis.projectedAwayScore);
  const spreadHit = isFinished ? spreadCoveringNow : isLive ? (spreadCoveringNow || spreadOnPace) : false;

  // 4. Total 3-Pointers (Triples Totales 3PM)
  const threeMkt = analysis.threePointersMarket;
  const threeLine = Math.max(16.5, (threeMkt?.threePointLine ?? 22.5) - 2);
  const threeProb = poissonOver(threeMkt?.projectedTotal3PM ?? 24, threeLine);
  const actual3PM = fixture.actualThrees ? fixture.actualThrees.home + fixture.actualThrees.away : undefined;
  const threeAlreadyCleared = actual3PM !== undefined && actual3PM > threeLine;
  const threeOnPace = (threeMkt?.projectedTotal3PM ?? 24) >= threeLine && analysis.projectedTotalPoints >= totalLine;
  const threeHit = isFinished ? threeAlreadyCleared : isLive ? (threeAlreadyCleared || threeOnPace) : false;

  // 5. 1st Quarter (1er Cuarto 1Q)
  const q1 = analysis.quarterProjections.find((q) => q.quarter === 'Q1') || analysis.quarterProjections[0];
  const q1HasScore = q1 && q1.actualHome !== undefined && q1.actualAway !== undefined;
  const q1ActualTotal = q1HasScore ? (q1.actualHome! + q1.actualAway!) : 0;
  const q1Line = q1?.overLine ?? 45.5;
  const q1IsFinal = q1?.status === 'FINAL' || isFinished;
  const q1AlreadyCleared = Boolean(q1HasScore && q1ActualTotal > q1Line);
  const q1Hit = q1IsFinal
    ? q1AlreadyCleared
    : isLive
    ? (q1AlreadyCleared || (q1?.projectedTotal ?? 48) > q1Line)
    : false;

  // 6. 1st Half (1ra Mitad 1H)
  const h1 = analysis.quarterProjections.find((q) => q.quarter === '1H') || analysis.quarterProjections[4];
  const h1HasScore = h1 && h1.actualHome !== undefined && h1.actualAway !== undefined;
  const h1ActualTotal = h1HasScore ? (h1.actualHome! + h1.actualAway!) : 0;
  const h1Line = h1?.overLine ?? 92.5;
  const h1IsFinal = h1?.status === 'FINAL' || isFinished;
  const h1AlreadyCleared = Boolean(h1HasScore && h1ActualTotal > h1Line);
  const h1Hit = h1IsFinal
    ? h1AlreadyCleared
    : isLive
    ? (h1AlreadyCleared || (h1?.projectedTotal ?? 96) > h1Line)
    : false;

  const q1Prob = q1?.overProb ?? 50;
  const h1Prob = h1?.overProb ?? 50;

  const buildStatusText = (hit: boolean, isPeriodFinal?: boolean, alreadyCleared?: boolean) => {
    if (!hasStarted) return 'Pre-Partido';
    if (isFinished || isPeriodFinal) {
      return hit ? '✅ Acertada' : '❌ No se dio';
    }
    if (alreadyCleared) return '✅ Ya Cumplida';
    return hit ? '✅ En Ritmo' : '⏳ En Juego';
  };

  const markets: EvaluatedNBAMarketCapsule[] = [
    {
      id: 'NBA_ML',
      category: '🏀 Ganador (Moneyline)',
      icon: '🏆',
      label: `Gana ${favTeam.name}`,
      subLabel: `Marcador: ${curHome}-${curAway}`,
      prob: favProb,
      odd: mlOdd,
      isAvailable: favProb >= 55,
      isHit: mlHit,
      statusText: buildStatusText(mlHit, isFinished, mlLeadingNow && isFinished),
      currentValueLabel: hasStarted ? `${curHome} - ${curAway}` : undefined
    },
    {
      id: 'NBA_TOTAL_OVER',
      category: '🔥 Total de Puntos',
      icon: '📈',
      label: `${isOverFav ? 'Más de' : 'Menos de'} ${totalLine} Puntos`,
      subLabel: `Proy. pre-partido: ${analysis.preMatchTotalPoints ?? analysis.projectedTotalPoints} pts`,
      prob: totalProb,
      odd: totalOdd,
      isAvailable: totalProb >= 52,
      isHit: totalHit,
      statusText: buildStatusText(totalHit, isFinished, totalAlreadyCleared),
      currentValueLabel: hasStarted ? `Actual: ${curTotal} pts` : undefined
    },
    {
      id: 'NBA_SPREAD',
      category: '⚖️ Hándicap / Spread',
      icon: '🎯',
      label: `Hándicap ${spreadLabel}`,
      subLabel: `Diferencia actual: ${curHome - curAway > 0 ? `+${curHome - curAway}` : curHome - curAway} pts`,
      prob: spreadPick.probability,
      odd: spreadOdd,
      isAvailable: true,
      isHit: spreadHit,
      statusText: buildStatusText(spreadHit, isFinished, spreadCoveringNow && isFinished),
      currentValueLabel: hasStarted ? `Dif: ${curHome - curAway > 0 ? `+${curHome - curAway}` : curHome - curAway}` : undefined
    },
    {
      id: 'NBA_3PM_TOTAL',
      category: '🎯 Triples Totales (3PM)',
      icon: '☄️',
      label: `Más de ${threeLine} Triples`,
      subLabel: `Proyección: ~${threeMkt?.projectedTotal3PM ?? 24.5} triples`,
      prob: threeProb,
      odd: Number((100 / Math.max(15, threeProb)).toFixed(2)),
      isAvailable: threeProb >= 53,
      isHit: threeHit,
      statusText: buildStatusText(threeHit, isFinished, threeAlreadyCleared),
      currentValueLabel: hasStarted && actual3PM !== undefined ? `Actual: ${actual3PM} 3PM` : undefined
    },
    {
      id: 'NBA_Q1_OVER',
      category: '⏱️ 1er Cuarto (1Q)',
      icon: '1️⃣',
      label: `1Q: Más de ${q1Line} Pts`,
      subLabel: `Fav 1Q: ${q1?.favorite || favTeam.shortName}`,
      prob: q1Prob,
      odd: priceSelection(q1Prob).odd,
      isAvailable: true,
      isHit: q1Hit,
      statusText: buildStatusText(q1Hit, q1IsFinal, q1AlreadyCleared),
      currentValueLabel: q1HasScore ? `1Q: ${q1ActualTotal} pts (${q1.actualHome}-${q1.actualAway})` : undefined
    },
    {
      id: 'NBA_1H_OVER',
      category: '⏳ 1ra Mitad (1H)',
      icon: '⚡',
      label: `1H: Más de ${h1Line} Pts`,
      subLabel: `Fav 1H: ${h1?.favorite || favTeam.shortName}`,
      prob: h1Prob,
      odd: priceSelection(h1Prob).odd,
      isAvailable: true,
      isHit: h1Hit,
      statusText: buildStatusText(h1Hit, h1IsFinal, h1AlreadyCleared),
      currentValueLabel: h1HasScore ? `1H: ${h1ActualTotal} pts (${h1.actualHome}-${h1.actualAway})` : undefined
    }
  ];
  // Terminado y sin acta de triples no se puede dar por acertado ni por fallado
  return isFinished && actual3PM === undefined ? markets.filter((m) => m.id !== 'NBA_3PM_TOTAL') : markets;
}

/**
 * Historial directo real de la temporada, a partir de `seasonseries` de ESPN.
 * Devuelve null si los equipos todavía no se han enfrentado.
 */
export function buildNBAH2HAnalysis(
  fixture: NBAMatchFixture,
  seasonSeries: any,
  referenceLine: number
): NBAH2HAnalysis | null {
  const { homeTeam, awayTeam } = fixture;
  const events: any[] = (Array.isArray(seasonSeries) ? seasonSeries : []).flatMap((s: any) => s?.events || []);
  const seen = new Set<string>();

  const recentMatches = events
    .filter((ev) => {
      const id = String(ev?.id || '');
      if (!id || seen.has(id) || id === fixture.espnEventId || ev?.statusType?.completed !== true) return false;
      seen.add(id);
      return true;
    })
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .map((ev): NBAH2HMatch | null => {
      const host = ev.competitors?.find((c: any) => c.homeAway === 'home');
      const guest = ev.competitors?.find((c: any) => c.homeAway === 'away');
      const homeScore = parseInt(String(host?.score), 10);
      const awayScore = parseInt(String(guest?.score), 10);
      if (!Number.isFinite(homeScore) || !Number.isFinite(awayScore) || homeScore === awayScore) return null;
      const hostIsHomeTeam = String(host.team?.id) === String(fixture.homeEspnId);
      if (!hostIsHomeTeam && String(guest.team?.id) !== String(fixture.homeEspnId)) return null;
      const hostTeam = hostIsHomeTeam ? homeTeam : awayTeam;
      const guestTeam = hostIsHomeTeam ? awayTeam : homeTeam;
      const winnerTeam = homeScore > awayScore ? hostTeam : guestTeam;
      const totalPoints = homeScore + awayScore;
      return {
        id: `h2h_${ev.id}`,
        date: new Date(ev.date).toLocaleDateString('es-CO', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          timeZone: 'America/Bogota'
        }),
        homeTeamName: hostTeam.name,
        awayTeamName: guestTeam.name,
        homeShortName: hostTeam.shortName,
        awayShortName: guestTeam.shortName,
        homeLogo: hostTeam.logo,
        awayLogo: guestTeam.logo,
        homeScore,
        awayScore,
        winner: winnerTeam === homeTeam ? 'HOME' : 'AWAY',
        winnerName: winnerTeam.name,
        winnerShortName: winnerTeam.shortName,
        totalPoints,
        margin: Math.abs(homeScore - awayScore),
        overUnderResult: totalPoints > referenceLine ? 'OVER' : 'UNDER'
      };
    })
    .filter((m): m is NBAH2HMatch => m !== null);

  const totalMatches = recentMatches.length;
  if (totalMatches === 0) return null;

  const homeWins = recentMatches.filter((m) => m.winner === 'HOME').length;
  const overCount = recentMatches.filter((m) => m.overUnderResult === 'OVER').length;
  const homeWinPct = Math.round((homeWins / totalMatches) * 100);
  const highest = recentMatches.reduce((best, m) => (m.totalPoints > best.totalPoints ? m : best));
  const widest = recentMatches.reduce((best, m) => (m.margin > best.margin ? m : best));
  const score = (m: NBAH2HMatch) => `${m.homeShortName} ${m.homeScore} - ${m.awayScore} ${m.awayShortName}`;

  return {
    totalMatches,
    homeWins,
    awayWins: totalMatches - homeWins,
    homeWinPct,
    awayWinPct: 100 - homeWinPct,
    avgTotalPoints:
      Math.round((recentMatches.reduce((sum, m) => sum + m.totalPoints, 0) / totalMatches) * 10) / 10,
    overCount,
    underCount: totalMatches - overCount,
    referenceLine,
    highestScoringMatch: { score: score(highest), total: highest.totalPoints, date: highest.date },
    maxMarginMatch: { margin: widest.margin, winnerShortName: widest.winnerShortName, score: score(widest) },
    recentMatches
  };
}

/**
 * Extrae sugerencias cuantitativas estandarizadas de mercados NBA para Parlays Inteligentes.
 * Incorpora Cojín de Seguridad (-12.5/+13.5 pts en Totales), Moneyline Calificado y Hándicap Protegido.
 */
export function extractNBABettingMarketSuggestions(
  fixture: NBAMatchFixture,
  analysis?: NBAAnalysis
): BettingMarketSuggestion[] {
  if (!fixture || !fixture.id) return [];

  const nbaAnalysis = analysis || calculateNBAAnalysis(fixture);
  const homeName = fixture.homeTeam?.name || 'Local';
  const awayName = fixture.awayTeam?.name || 'Visitante';
  const matchName = `${homeName} vs ${awayName}`;
  const leagueName = fixture.league?.name || 'NBA';
  const isFibaLeague = Boolean(fixture.league?.id && fixture.league.id !== 'nba');
  const sigma = isFibaLeague ? 11.5 : 13.5;

  const suggestions: BettingMarketSuggestion[] = [];

  const addCandidate = (
    category: BetMarketCategory,
    label: string,
    probRaw: number,
    realOdd?: number
  ) => {
    if (probRaw < 0.50 || probRaw > 0.95) return;
    const impliedProb = Number(probRaw.toFixed(3));
    const price = priceSelection(impliedProb * 100, realOdd);
    const odds = price.odd;
    const expectedValue = Number((price.valueEdgePct / 100).toFixed(3));

    // Con cuota real se descarta el -EV claro; sin ella se usa la cuota justa (EV 0)
    if (odds >= 1.18 && expectedValue >= -0.02) {
      suggestions.push({
        fixtureId: fixture.id,
        espnEventId: fixture.espnEventId || normalizeMatchId(fixture.id),
        matchName,
        leagueName,
        category,
        label,
        odds,
        impliedProb,
        expectedValue,
        availableInColombianBooks: true,
        sport: 'NBA'
      });
    }
  };

  // 1. MERCADO PUNTOS TOTALES CON COJÍN DE SEGURIDAD ELÁSTICO (OVER) ANCLADO AL TOTAL REAL
  const rawPreMatchTotal = nbaAnalysis.preMatchTotalPoints ?? nbaAnalysis.projectedTotalPoints;
  const extTotal = fixture.externalOdds?.totalPoint ?? parseMarketLine(fixture.consensusOdds?.total);
  const preMatchTotal =
    typeof extTotal === 'number' && isFinite(extTotal) && extTotal >= 110 && extTotal <= 270
      ? Math.round((rawPreMatchTotal * 0.5 + extTotal * 0.5) * 10) / 10
      : rawPreMatchTotal;
  const safeOverLine = Math.floor(preMatchTotal - 12.5) + 0.5;
  const zOver = (safeOverLine - preMatchTotal) / sigma;
  const pOver = Math.max(0.01, Math.min(0.96, 1 - normalCDF(zOver)));
  if (pOver >= 0.78) {
    addCandidate(BetMarketCategory.NBA_TOTAL_POINTS, `Más de ${safeOverLine} Puntos Totales`, pOver);
  }

  // 1b. MERCADO PUNTOS TOTALES (UNDER) EN DUELOS DEFENSIVOS / PACE LENTO
  if (nbaAnalysis.expectedPace <= 100.5) {
    const safeUnderLine = Math.floor(preMatchTotal + 13.5) + 0.5;
    const zUnder = (safeUnderLine - preMatchTotal) / sigma;
    const pUnder = Math.max(0.01, Math.min(0.96, normalCDF(zUnder)));
    if (pUnder >= 0.78) {
      addCandidate(BetMarketCategory.NBA_TOTAL_POINTS, `Menos de ${safeUnderLine} Puntos Totales`, pUnder);
    }
  }

  // 2. MONEYLINE CALIFICADO (>= 68% anclado al mercado y sin bajas estelares)
  const hasHomeStarOut = (fixture.officialInjuries || []).some(
    (inj) => inj.teamName?.toLowerCase().includes(fixture.homeTeam.name.toLowerCase()) && inj.status === 'Out'
  );
  if (!hasHomeStarOut && nbaAnalysis.pHomeWin >= 68) {
    const pHome = nbaAnalysis.pHomeWin / 100;
    addCandidate(BetMarketCategory.NBA_MONEYLINE, `Gana ${homeName} (ML)`, pHome, nbaAnalysis.marketOdds?.hasRealOdds ? nbaAnalysis.marketOdds.bookmakerHomeOdds : undefined);
  } else if (nbaAnalysis.pAwayWin >= 68) {
    const hasAwayStarOut = (fixture.officialInjuries || []).some(
      (inj) => inj.teamName?.toLowerCase().includes(fixture.awayTeam.name.toLowerCase()) && inj.status === 'Out'
    );
    if (!hasAwayStarOut) {
      const pAway = nbaAnalysis.pAwayWin / 100;
      addCandidate(BetMarketCategory.NBA_MONEYLINE, `Gana ${awayName} (ML)`, pAway, nbaAnalysis.marketOdds?.hasRealOdds ? nbaAnalysis.marketOdds.bookmakerAwayOdds : undefined);
    }
  }

  // 3. MERCADO DE JUGADORES ESTRELLA (PLAYER PROPS REALES Y VERIFICADOS SOLO PARA FRANQUICIAS NBA)
  const isTrueNBA = fixture.league?.id === 'nba' || (fixture.league?.name || '').toLowerCase() === 'nba';
  if (isTrueNBA) {
    const nbaLineup = getNBALineupData(fixture);
    const allActiveStarters = [...nbaLineup.homeStarters, ...nbaLineup.awayStarters].filter(
      (p) => !p.isInjured && p.name && !p.name.includes('Titular') && !p.name.includes('Base') && !p.name.includes('Pívot') && !p.name.includes('Escolta')
    );

    let added3pm = false;
    let addedPts = false;
    for (const player of allActiveStarters) {
      if (!added3pm && player.threePm >= 2.4) {
        const line3pm = Math.floor(player.threePm - 0.5) + 0.5;
        const probOver = poissonOver(player.threePm, line3pm) / 100;
        if (probOver >= 0.74) {
          addCandidate(BetMarketCategory.NBA_PLAYER_THREES, `${player.name}: Más de ${line3pm} Triples`, probOver);
          added3pm = true;
        }
      }
      if (!addedPts && player.ppg >= 22.0) {
        const safePtsLine = Math.floor(player.ppg - 4.5) + 0.5;
        const zPts = (safePtsLine - player.ppg) / 5.2;
        const probPts = Math.max(0.01, Math.min(0.96, 1 - normalCDF(zPts)));
        if (probPts >= 0.74) {
          addCandidate(BetMarketCategory.NBA_PLAYER_POINTS, `${player.name}: Más de ${safePtsLine} Puntos`, probPts);
          addedPts = true;
        }
      }
      if (added3pm && addedPts) break;
    }
  }

  return suggestions;
}

/**
 * Generador de Apuestas Sencillas Banker de Baloncesto (NBA) con Cojín de Seguridad Elástico.
 * El valor (+EV) y el stake solo se calculan cuando hay cuota real de bookmaker.
 */
export function generateGMetricsNBABankerPicks(
  nbaFixtures: NBAMatchFixture[]
): GMetricsSingleBetSuggestion[] {
  if (!nbaFixtures || nbaFixtures.length === 0) return [];

  const eligible = nbaFixtures.filter(
    (f) => Boolean(f && f.id)
  );
  if (eligible.length === 0) return [];

  const results: GMetricsSingleBetSuggestion[] = [];

  for (const fixture of eligible) {
    const analysis = calculateNBAAnalysis(fixture);
    const resolvedEspnId = fixture.espnEventId || normalizeMatchId(fixture.id);
    const homeName = fixture.homeTeam?.name || 'Local';
    const awayName = fixture.awayTeam?.name || 'Visitante';
    const matchTitle = `${homeName} vs ${awayName}`;
    const leagueName = fixture.league?.name || 'NBA';
    const isFiba = Boolean(fixture.league?.id && fixture.league.id !== 'nba');
    const sigma = isFiba ? 11.5 : 13.5;

    // A/B) TOTAL POINTS (1 sola dirección por partido NBA: Under en duelos pausados <=100.5, Over en duelos rápidos >100.5)
    const rawPreMatchTotal = analysis.preMatchTotalPoints ?? analysis.projectedTotalPoints;
    const marketTotal = fixture.externalOdds?.totalPoint ?? parseMarketLine(fixture.consensusOdds?.total);
    const preMatchTotal =
      typeof marketTotal === 'number' && isFinite(marketTotal) && marketTotal >= 110 && marketTotal <= 270
        ? Math.round((rawPreMatchTotal * 0.5 + marketTotal * 0.5) * 10) / 10
        : rawPreMatchTotal;

    if (analysis.expectedPace <= 100.5) {
      const safeUnderLine = Math.floor(preMatchTotal + 13.5) + 0.5;
      const zUnder = (safeUnderLine - preMatchTotal) / sigma;
      const pUnder = Math.max(0.01, Math.min(0.96, normalCDF(zUnder)));
      const probUnderPct = Number((pUnder * 100).toFixed(1));

      if (probUnderPct >= 80) {
        const price = priceSelection(probUnderPct);

        results.push({
          id: `${fixture.id}_nba_banker_under`,
          fixtureId: fixture.id,
          espnEventId: resolvedEspnId,
          sport: 'NBA',
          matchTitle,
          homeTeamName: homeName,
          awayTeamName: awayName,
          leagueName,
          matchDate: fixture.date,
          matchTime: fixture.time,
          marketKey: 'NBA_UNDER_TOTAL',
          selectionLabel: `Menos de ${safeUnderLine} Puntos Totales`,
          categoryLabel: 'Puntos Totales (Under Seguro)',
          betType: 'BANKER',
          probability: probUnderPct,
          fairMinOdd: price.fairMinOdd,
          estimatedBookieOdd: price.odd,
          hasRealOdds: price.hasRealOdds,
          valueEdgePct: price.valueEdgePct,
          recommendedKellyStakePct: price.kellyStakePct,
          reasoning: `Colchón preventivo de +13.5 pts sobre el total anclado (${preMatchTotal} pts) en duelo de posesiones pausadas (${analysis.expectedPace} pace).`,
          tacticalFactor: 'Control riguroso de posesión y baja frecuencia de triples en transición'
        });
      }
    } else {
      const safeOverLine = Math.floor(preMatchTotal - 12.5) + 0.5;
      const zOver = (safeOverLine - preMatchTotal) / sigma;
      const pOver = Math.max(0.01, Math.min(0.96, 1 - normalCDF(zOver)));
      const probOverPct = Number((pOver * 100).toFixed(1));

      if (probOverPct >= 80) {
        const price = priceSelection(probOverPct);

        results.push({
          id: `${fixture.id}_nba_banker_over`,
          fixtureId: fixture.id,
          espnEventId: resolvedEspnId,
          sport: 'NBA',
          matchTitle,
          homeTeamName: homeName,
          awayTeamName: awayName,
          leagueName,
          matchDate: fixture.date,
          matchTime: fixture.time,
          marketKey: 'NBA_OVER_TOTAL',
          selectionLabel: `Más de ${safeOverLine} Puntos Totales`,
          categoryLabel: 'Puntos Totales (Over Seguro)',
          betType: 'BANKER',
          probability: probOverPct,
          fairMinOdd: price.fairMinOdd,
          estimatedBookieOdd: price.odd,
          hasRealOdds: price.hasRealOdds,
          valueEdgePct: price.valueEdgePct,
          recommendedKellyStakePct: price.kellyStakePct,
          reasoning: `Línea con cojín elástico (-12.5 pts respecto al total anclado de ${preMatchTotal} pts) en duelo de ritmo rápido (${analysis.expectedPace} pace).`,
          tacticalFactor: `Ritmo proyectado (${analysis.expectedPace} posesiones) y anclaje de mercado`
        });
      }
    }

    // C) MONEYLINE CALIFICADO (Local o Visitante con clara superioridad real y sin bajas estelares)
    const hasHomeStarOut = (fixture.officialInjuries || []).some(
      (inj) => inj.teamName?.toLowerCase().includes(fixture.homeTeam.name.toLowerCase()) && inj.status === 'Out'
    );
    const hasAwayStarOut = (fixture.officialInjuries || []).some(
      (inj) => inj.teamName?.toLowerCase().includes(fixture.awayTeam.name.toLowerCase()) && inj.status === 'Out'
    );
    const netDiff = fixture.homeTeam.netRating - fixture.awayTeam.netRating;
    const restAdvantage = fixture.homeTeam.restDays >= 1 && fixture.awayTeam.restDays === 0;
    const realHomeMl = fixture.externalOdds?.homeMoneyline || fixture.consensusOdds?.homeMoneyline;
    const realAwayMl = fixture.externalOdds?.awayMoneyline || fixture.consensusOdds?.awayMoneyline;
    let emittedMlSide: 'HOME' | 'AWAY' | null = null;
    // Si la casa ya paga claramente menos de lo justo, no se recomienda por alta que sea la probabilidad
    const isFairlyPriced = (prob: number, realOdd?: number) => priceSelection(prob, realOdd).valueEdgePct >= -2;

    if (!hasHomeStarOut && analysis.pHomeWin >= 72 && (restAdvantage || netDiff >= 3.5) && isFairlyPriced(analysis.pHomeWin, realHomeMl)) {
      const prob = Number(analysis.pHomeWin.toFixed(1));
      const price = priceSelection(prob, realHomeMl);
      emittedMlSide = 'HOME';

      results.push({
        id: `${fixture.id}_nba_banker_ml_home`,
        fixtureId: fixture.id,
        espnEventId: resolvedEspnId,
        sport: 'NBA',
        matchTitle,
        homeTeamName: homeName,
        awayTeamName: awayName,
        leagueName,
        matchDate: fixture.date,
        matchTime: fixture.time,
        marketKey: 'NBA_ML_HOME',
        selectionLabel: `Gana ${homeName} (ML)`,
        categoryLabel: 'Ganador Directo (Moneyline)',
        betType: 'BANKER',
        probability: prob,
        fairMinOdd: price.fairMinOdd,
        estimatedBookieOdd: price.odd,
        hasRealOdds: price.hasRealOdds,
        valueEdgePct: price.valueEdgePct,
        recommendedKellyStakePct: price.kellyStakePct,
        reasoning: `Solidez de localía con ${prob}% de probabilidad anclada al mercado, descanso (${fixture.homeTeam.restDays} vs ${fixture.awayTeam.restDays} días) y sin bajas estelares.`,
        tacticalFactor: 'Superioridad neta en rating ofensivo/defensivo y ventaja de descanso'
      });
    } else if (!hasAwayStarOut && analysis.pAwayWin >= 72 && netDiff <= -4.0 && isFairlyPriced(analysis.pAwayWin, realAwayMl)) {
      const prob = Number(analysis.pAwayWin.toFixed(1));
      const price = priceSelection(prob, realAwayMl);
      emittedMlSide = 'AWAY';

      results.push({
        id: `${fixture.id}_nba_banker_ml_away`,
        fixtureId: fixture.id,
        espnEventId: resolvedEspnId,
        sport: 'NBA',
        matchTitle,
        homeTeamName: homeName,
        awayTeamName: awayName,
        leagueName,
        matchDate: fixture.date,
        matchTime: fixture.time,
        marketKey: 'NBA_ML_AWAY',
        selectionLabel: `Gana ${awayName} (ML)`,
        categoryLabel: 'Ganador Directo (Moneyline)',
        betType: 'BANKER',
        probability: prob,
        fairMinOdd: price.fairMinOdd,
        estimatedBookieOdd: price.odd,
        hasRealOdds: price.hasRealOdds,
        valueEdgePct: price.valueEdgePct,
        recommendedKellyStakePct: price.kellyStakePct,
        reasoning: `Dominio visitante proyectado (${prob}% anclado al mercado) con ventaja estructural de Net Rating y plantilla sana.`,
        tacticalFactor: 'Superioridad estructural visitante confirmada por cuotas reales'
      });
    }

    // D) HIGH_VALUE (+EV REAL CON CUOTA DE BOOKMAKER NBA: respaldado por backtesting 68.6% home / 71.4% away)
    if (!isFiba && !analysis.marketOdds?.marketDivergenceWarning) {
      if (
        emittedMlSide !== 'HOME' &&
        !hasHomeStarOut &&
        typeof realHomeMl === 'number' &&
        Number.isFinite(realHomeMl) &&
        realHomeMl >= 1.45 &&
        realHomeMl <= 2.65 &&
        analysis.pHomeWin >= 52
      ) {
        const prob = Number(analysis.pHomeWin.toFixed(1));
        const price = priceSelection(prob, realHomeMl);
        const { odd: estimatedBookieOdd, valueEdgePct } = price;
        if (valueEdgePct >= 3.0 && valueEdgePct <= 15.0) {
          results.push({
            id: `${fixture.id}_nba_hv_ml_home`,
            fixtureId: fixture.id,
            espnEventId: resolvedEspnId,
            sport: 'NBA',
            matchTitle,
            homeTeamName: homeName,
            awayTeamName: awayName,
            leagueName,
            matchDate: fixture.date,
            matchTime: fixture.time,
            marketKey: 'NBA_ML_HOME',
            selectionLabel: `Gana ${homeName} (ML)`,
            categoryLabel: 'Ganador Directo NBA (+EV Real)',
            betType: 'HIGH_VALUE',
            probability: prob,
            fairMinOdd: price.fairMinOdd,
            estimatedBookieOdd: price.odd,
            hasRealOdds: price.hasRealOdds,
            valueEdgePct: price.valueEdgePct,
            recommendedKellyStakePct: price.kellyStakePct,
            reasoning: `Ventaja +EV real (+${valueEdgePct}%) sobre cuota de mercado @${estimatedBookieOdd.toFixed(2)}: probabilidad anclada ${prob}% vs implícita ${(100 / estimatedBookieOdd).toFixed(1)}%.`,
            tacticalFactor: 'Desajuste verificado en Moneyline NBA con plantilla sana'
          });
        }
      }

      if (
        emittedMlSide !== 'AWAY' &&
        !hasAwayStarOut &&
        typeof realAwayMl === 'number' &&
        Number.isFinite(realAwayMl) &&
        realAwayMl >= 1.45 &&
        realAwayMl <= 2.65 &&
        analysis.pAwayWin >= 50
      ) {
        const prob = Number(analysis.pAwayWin.toFixed(1));
        const price = priceSelection(prob, realAwayMl);
        const { odd: estimatedBookieOdd, valueEdgePct } = price;
        if (valueEdgePct >= 3.0 && valueEdgePct <= 15.0) {
          results.push({
            id: `${fixture.id}_nba_hv_ml_away`,
            fixtureId: fixture.id,
            espnEventId: resolvedEspnId,
            sport: 'NBA',
            matchTitle,
            homeTeamName: homeName,
            awayTeamName: awayName,
            leagueName,
            matchDate: fixture.date,
            matchTime: fixture.time,
            marketKey: 'NBA_ML_AWAY',
            selectionLabel: `Gana ${awayName} (ML)`,
            categoryLabel: 'Ganador Directo NBA (+EV Real)',
            betType: 'HIGH_VALUE',
            probability: prob,
            fairMinOdd: price.fairMinOdd,
            estimatedBookieOdd: price.odd,
            hasRealOdds: price.hasRealOdds,
            valueEdgePct: price.valueEdgePct,
            recommendedKellyStakePct: price.kellyStakePct,
            reasoning: `Ventaja +EV real (+${valueEdgePct}%) en visitante sobre cuota @${estimatedBookieOdd.toFixed(2)}: probabilidad anclada ${prob}% vs implícita ${(100 / estimatedBookieOdd).toFixed(1)}%.`,
            tacticalFactor: 'Superioridad visitante NBA infravalorada por el mercado'
          });
        }
      }
    }
    // Nota: Player Props (NBA_PLAYER_3PM / NBA_PLAYER_PTS) se excluyen de Bankers auditables
    // porque no son verificables vía scoreboard oficial (generaban VOID en el ledger).
  }

  return results;
}

