export interface TeamInfo {
  id: number;
  name: string;
  shortName: string;
  logo: string;
  color?: string; // hex sin '#', según ESPN
  alternateColor?: string;
  rank: number;
  points: number;
  form: ('W' | 'D' | 'L')[];
  attackStrength: number; // relative to league avg (~0.8 to 1.6)
  defenseStrength: number; // lower is better defense (vulnerability factor: ~0.7 to 1.4)
  avgShotsPerMatch: number;
  avgShotsOnTarget: number;
  restHours: number; // hours since last official match
  starPlayer: {
    name: string;
    position: string;
    goalsSeason: number;
    expectedShots: number;
    expectedShotsOnTarget: number;
    goalConversionRate: number; // e.g. 0.28
  };
}

export interface RealMatchTeamStats {
  corners: number;
  yellowCards: number;
  redCards: number;
  shots: number;
  shotsOnTarget: number;
  possessionPct: number;
  foulsCommitted: number;
}

export interface RealMatchStats {
  home: RealMatchTeamStats;
  away: RealMatchTeamStats;
  updatedAt?: number;
}

export interface RealMatchRosterPlayer {
  id: string;
  name: string;
  number: number;
  position: 'POR' | 'DEF' | 'MED' | 'DEL';
  isCaptain?: boolean;
  matchYellowCards: number;
  matchRedCards?: number;
  subbedIn?: boolean;
  subbedOut?: boolean;
}

export interface RealMatchRosters {
  homeFormation?: string;
  awayFormation?: string;
  homeCoach?: string;
  awayCoach?: string;
  homeStarters: RealMatchRosterPlayer[];
  awayStarters: RealMatchRosterPlayer[];
  homeSubstitutes: RealMatchRosterPlayer[];
  awaySubstitutes: RealMatchRosterPlayer[];
}

export type MatchStatus =
  | 'IN_PLAY'
  | 'PAUSED'
  | 'HALFTIME'
  | 'EXTRA_TIME'
  | 'PENALTY_SHOOTOUT'
  | 'SUSPENDED'
  | 'POSTPONED'
  | 'CANCELLED'
  | 'FINISHED'
  | 'TIMED'
  | 'SCHEDULED'
  | 'UPCOMING'
  | 'AWARDED';

export interface MatchScore {
  home: number;
  away: number;
  minute?: number;
  isHalfTime?: boolean;
  statusShort?: string;
  penalties?: { home: number | null; away: number | null };
}

export interface MatchFixture {
  id: string;
  /** Pronósticos guardados antes del partido. Son los únicos que se muestran y cuentan cuando ya empezó. */
  forecast?: import('./services/soccerTopics').SoccerForecast;
  /** Historial de los equipos y de la liga, calculado en el servidor. */
  basis?: import('./services/soccerModel').SoccerBasis;
  espnEventId?: string;
  sourceProviders?: string[];
  footballDataCrossCheck?: {
    homeScore: number;
    awayScore: number;
    matchesPrimary: boolean;
  };
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  startTimestamp?: number;
  status: MatchStatus;
  currentScore?: MatchScore;
  score?: MatchScore;
  liveStats?: RealMatchStats;
  liveEvents?: TimelineEventItem[];
  liveRosters?: RealMatchRosters;
  league: {
    id: number;
    name: string;
    country: string;
    flag: string;
    logo?: string;
    round: string;
    avgGoalsPerMatch: number;
    avgCardsPerMatch: number;
  };
  homeTeam: TeamInfo;
  awayTeam: TeamInfo;
  referee: {
    name: string;
    nationality: string;
    rigor: 'Severo' | 'Moderado' | 'Flexible';
    avgYellowCards: number;
    avgRedCards: number;
    foulsPerCard: number;
  };
  venue: {
    name: string;
    city: string;
    capacity: number;
  };
  travel: {
    awayDistanceKm: number;
    awayFlightHours: number;
  };
  derbyOrRivalry?: boolean;
  externalOdds?: {
    homeOdds?: number;
    drawOdds?: number;
    awayOdds?: number;
    overUnder?: number;
    overOdds?: number;
    underOdds?: number;
    provider?: string;
  };
}

export type Match = MatchFixture;

export type MatchEventType =
  | 'GOAL'
  | 'YELLOW_CARD'
  | 'RED_CARD'
  | 'CORNER'
  | 'SUBSTITUTION'
  | 'PERIOD_START'
  | 'PERIOD_HALF'
  | 'PERIOD_END';

export interface TimelineEventItem {
  id: string;
  minute: number;
  displayMinute?: string;
  type: MatchEventType;
  teamSide: 'HOME' | 'AWAY' | 'NEUTRAL';
  teamName?: string;
  playerName?: string;
  playerPrimary?: string;
  playerSecondary?: string;
  detail?: string;
  scoreSnapshot?: { home: number; away: number };
}

export interface DixonColesResult {
  lambdaHome: number;
  lambdaAway: number;
  totalXG: number;
  pHomeWin: number; // percentage 0-100
  pDraw: number;
  pAwayWin: number;
  fairOddsHome: number;
  fairOddsDraw: number;
  fairOddsAway: number;
  scoreMatrix: number[][]; // 7x7 matrix [homeGoals][awayGoals]
  mostLikelyScores: { score: string; home: number; away: number; probability: number }[];
}

export interface GoalsMarketResult {
  bttsYes: number;
  bttsNo: number;
  over15: number;
  under15: number;
  over25: number;
  under25: number;
  over35: number;
  under35: number;
  doubleChance1X: number;
  doubleChanceX2: number;
  doubleChance12: number;
  firstHalfGoalProb: number;
  secondHalfGoalProb: number;
}

export interface CornersMarketResult {
  lambdaHomeCorners: number;
  lambdaAwayCorners: number;
  expectedTotalCorners: number;
  over75: number;
  over85: number;
  over95: number;
  over105: number;
  under95: number;
  under105: number;
  recommendedLine: string;
  recommendedProb: number;
  recommendedOdd: number;
}

export interface RefereeCardResult {
  refereeName: string;
  rigor: 'Severo' | 'Moderado' | 'Flexible';
  rigorFactor: number;
  matchTensionFactor: number;
  expectedYellowCards: number;
  expectedHomeYellows: number;
  expectedAwayYellows: number;
  expectedRedCards: number;
  redCardRiskPercent: number;
  over35CardsProb: number;
  over45CardsProb: number;
  under45CardsProb: number;
  under55CardsProb: number;
  recommendedCardPick: string;
  recommendedCardProb: number;
  recommendedCardOdd: number;
  tensionExplanation: string;
}

export interface ShotsPlayerResult {
  homeTotalShots: number;
  homeShotsOnTarget: number;
  awayTotalShots: number;
  awayShotsOnTarget: number;
  homeStar: {
    name: string;
    position: string;
    expectedShots: number;
    expectedShotsOnTarget: number;
    anytimeGoalProb: number;
  };
  awayStar: {
    name: string;
    position: string;
    expectedShots: number;
    expectedShotsOnTarget: number;
    anytimeGoalProb: number;
  };
}

export interface UrgencyResult {
  homeRank: number;
  awayRank: number;
  homePoints: number;
  awayPoints: number;
  homeContext: string;
  awayContext: string;
  urgencyIndex: number; // 1 to 10
  motivationSummary: string;
}

export interface HalfGoalsResult {
  firstHalfPercent: number;
  secondHalfPercent: number;
  equalPercent: number;
  expected1stHalfGoals: number;
  expected2ndHalfGoals: number;
  rationale: string;
}

export interface LateGoalsResult {
  lateGoalPercent: number; // min 75-90+
  dramaRating: 'Alta Intensidad' | 'Media Intensidad' | 'Partido Controlado';
  rationale: string;
}

export interface BilateralFatigueResult {
  homeRestHours: number;
  awayRestHours: number;
  awayTravelKm: number;
  awayTravelHours: number;
  awayPenaltyPercent: number; // e.g. 8.5%
  homePenaltyPercent: number;
  fatigueDiagnosis: string;
}

export interface CleanSheetResult {
  homeCleanSheetPercent: number;
  awayCleanSheetPercent: number;
  homeDefenseRating: string;
  awayDefenseRating: string;
}

export type MarketPickCategory =
  | 'CORNERS'
  | 'CARDS'
  | 'SAFE_GOALS'
  | 'DOUBLE_CHANCE'
  | 'BTTS'
  | 'SHOTS'
  | 'HALF_GOALS'
  | '1X2';

export interface BestMarketPick {
  id: string;
  category: MarketPickCategory;
  categoryLabel: string;
  label: string;
  plainTitle: string;
  probability: number;
  fairOdd: number;
  riskLevel: 'Riesgo Bajo' | 'Riesgo Moderado';
  whySaferThanWinner: string;
  stepByStepGuide: {
    step1: string;
    step2: string;
    step3: string;
  };
  glossaryTerm: {
    term: string;
    definition: string;
    example: string;
  };
}

export interface VerdictResult {
  closeMatchPercent: number; // diff <= 1 or draw
  wideWinPercent: number; // diff >= 2
  recommendedPicks: { label: string; market: string; probability: number; odd: number }[];
  topSafePick: BestMarketPick;
  allRankedPicks: BestMarketPick[];
  confidenceTier: 'Alta Convicción' | 'Valor Estadístico' | 'Precaución Táctica';
  technicalVerdict: string;
  keyTacticalFactor: string;
}

export interface MarketOddsComparison {
  provider: string; // e.g. 'The Odds API / Consenso del Mercado'
  bookmakerHomeOdds: number;
  bookmakerDrawOdds: number;
  bookmakerAwayOdds: number;
  impliedHomeProb: number;
  impliedDrawProb: number;
  impliedAwayProb: number;
  /** false: las cuotas mostradas son las justas del modelo, no las de una casa. */
  hasRealOdds?: boolean;
  valueBetDetected: boolean;
  valueSide?: '1' | 'X' | '2';
  valueEdgePercent?: number; // e.g. +7.4%
  valueExplanation?: string;
}

export interface MatchAnalysis {
  matchId: string;
  dixonColes: DixonColesResult;
  goalsMarket: GoalsMarketResult;
  cornersMarket: CornersMarketResult;
  refereeCards: RefereeCardResult;
  shotsAndPlayers: ShotsPlayerResult;
  urgency: UrgencyResult;
  halfGoals: HalfGoalsResult;
  lateGoals: LateGoalsResult;
  fatigue: BilateralFatigueResult;
  cleanSheet: CleanSheetResult;
  verdict: VerdictResult;
  marketOdds?: MarketOddsComparison;
}

export interface CacheMetadata {
  date: string;
  cachedAt: string;
  source: 'cache' | 'api' | 'fallback';
  callsConsumed: number;
  remainingCalls: number;
  totalMatches: number;
}

// ==========================================
// BASKETBALL / NBA SPECIFIC TYPES
// ==========================================

export type ActiveSport = 'SOCCER' | 'NBA';

export interface NBAQuarterScore {
  home: number;
  away: number;
  isCompleted: boolean;
  isCurrent: boolean;
}

export interface NBAQuarterProjection {
  quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4' | '1H' | '2H';
  label: string;
  projectedHome: number;
  projectedAway: number;
  projectedTotal: number;
  favorite: string;
  spread: number;
  overLine: number;
  overProb: number;
  underProb: number;
  status: 'PENDING' | 'IN_PLAY' | 'FINAL';
  actualHome?: number;
  actualAway?: number;
}

export interface NBATeamInfo {
  id: number;
  name: string;
  shortName: string;
  city: string;
  logo: string;
  conference: 'Este' | 'Oeste';
  division: string;
  wins: number;
  losses: number;
  streak: string;
  pace: number; // Posesiones por 48 min
  offensiveRating: number; // Puntos por 100 posesiones
  defensiveRating: number; // Puntos permitidos por 100 posesiones
  netRating: number;
  threePointAttemptRate: number;
  threePointPct: number;
  restDays: number;
  /** Nombre corto para mostrar, como lo da ESPN: «Celtics». */
  nickname?: string;
  color?: string;
  alternateColor?: string;
}

export interface NBAMatchFixture {
  id: string;
  /** Pronósticos guardados antes del partido. */
  forecast?: import('./services/basketballTopics').BasketballForecast;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm COT (Hora Colombia)
  startTimestamp?: number;
  status: 'SCHEDULED' | 'IN_PLAY' | 'FINISHED';
  /** Aplazado, cancelado o suspendido: no se juega ni cuenta como terminado. */
  offLabel?: string;
  league?: {
    id?: string;
    name: string;
    country?: string;
    logo?: string;
  };
  livePeriod?: 'Q1' | 'Q2' | 'HT' | 'Q3' | 'Q4' | 'OT';
  liveClock?: string; // e.g. '4:32'
  currentScore?: {
    home: number;
    away: number;
  };
  quarters?: {
    q1: NBAQuarterScore;
    q2: NBAQuarterScore;
    q3: NBAQuarterScore;
    q4: NBAQuarterScore;
    ot?: NBAQuarterScore;
  };
  homeTeam: NBATeamInfo;
  awayTeam: NBATeamInfo;
  arena: {
    name: string;
    city: string;
  };
  /** Cuota vigente de la casa antes del partido (a diferencia de `consensusOdds`, que es la apertura). */
  currentOdds?: {
    homeMoneyline?: number;
    awayMoneyline?: number;
    total?: number;
    overOdds?: number;
    underOdds?: number;
  };
  /** Triples anotados según el boxscore de ESPN. */
  actualThrees?: { home: number; away: number };
  espnEventId?: string;
  homeEspnId?: string;
  awayEspnId?: string;
  externalOdds?: {
    bookmaker?: string;
    homeMoneyline?: number;
    awayMoneyline?: number;
    spreadPoint?: number;
    homeSpreadOdds?: number;
    awaySpreadOdds?: number;
    totalPoint?: number;
    overOdds?: number;
    underOdds?: number;
  };
  consensusOdds?: {
    provider?: string;
    homeMoneyline?: number;
    awayMoneyline?: number;
    spread?: string | number;
    total?: string | number;
    overOdds?: number;
    underOdds?: number;
  };
  preMatchLocked?: boolean;
  preMatchSnapshot?: {
    capturedAt: number;
    homeWins: number;
    homeLosses: number;
    awayWins: number;
    awayLosses: number;
    consensusOdds?: NBAMatchFixture['consensusOdds'];
    externalOdds?: NBAMatchFixture['externalOdds'];
  };
}

export interface NBAAnalysis {
  matchId: string;
  isLive: boolean;
  // Métricas totales
  expectedPace: number;
  projectedHomeScore: number;
  projectedAwayScore: number;
  projectedTotalPoints: number;
  preMatchHomeScore?: number;
  preMatchAwayScore?: number;
  preMatchTotalPoints?: number;
  isPreMatchLocked?: boolean;
  // Probabilidades y líneas
  pHomeWin: number;
  pAwayWin: number;
  fairSpread: number; // e.g. -6.5
  fairTotalLine: number; // e.g. 224.5
  overTotalProb: number;
  underTotalProb: number;
  // Mercado de Triples Totales del Encuentro
  threePointersMarket?: {
    projectedHome3PM: number;
    projectedAway3PM: number;
    projectedTotal3PM: number;
    threePointLine: number; // e.g. 26.5
    over3PMProb: number;
    under3PMProb: number;
  };
  // Desglose de Cuartos y Mitades
  quarterProjections: NBAQuarterProjection[];
  // Cuotas de mercado y Valor (+EV)
  marketOdds?: {
    bookmakerHomeOdds: number;
    bookmakerAwayOdds: number;
    bookmakerSpread: number;
    bookmakerSpreadOdds: number;
    bookmakerTotal: number;
    bookmakerOverOdds: number;
    bookmakerUnderOdds: number;
    /** false: las cuotas mostradas son las justas del modelo, no las de una casa. */
    hasRealOdds?: boolean;
    hasRealSpreadOdds?: boolean;
    hasRealTotalOdds?: boolean;
    valueBetDetected: boolean;
    valueSide?: 'HOME' | 'AWAY' | 'OVER' | 'UNDER';
    valueEdgePercent?: number;
    valueExplanation?: string;
    marketDivergenceWarning?: boolean;
    fairHomeOdds?: number;
    fairAwayOdds?: number;
  };
}

// =========================================================================
// SISTEMA CUANTITATIVO DE APUESTAS Y PARLAYS INTELIGENTES (COLOMBIAN BOOKS)
// =========================================================================

