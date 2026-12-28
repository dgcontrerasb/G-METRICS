import type { ParlayPick } from '../../types';
import { isBttsNoLabel } from './pickPricing';

/**
 * Correlación entre selecciones de un MISMO partido de fútbol.
 *
 * P(A y B) = pA·pB + phi·sqrt(pA(1-pA)·pB(1-pB)), acotada a los límites lógicos
 * [max(0, pA+pB-1), min(pA, pB)]. Así dos mercados que se refuerzan suben la probabilidad
 * conjunta y dos que se estorban la bajan.
 *
 * Los `phi` son medias calculadas con la matriz Dixon-Coles del proyecto (rho -0.11) sobre
 * xG local 0.8-2.4 y visitante 0.6-2.0. Córners, tarjetas y remates no salen de esa
 * matriz: se tratan como independientes hasta poder medirlos con datos reales.
 */
export type CanonicalParlayMarket =
  | 'HOME_WIN'
  | 'AWAY_WIN'
  | 'DRAW'
  | 'DOUBLE_CHANCE_HOME'
  | 'DOUBLE_CHANCE_AWAY'
  | 'OVER_GOALS'
  | 'UNDER_GOALS'
  | 'BTTS_YES'
  | 'BTTS_NO'
  | 'CORNERS_OVER'
  | 'CARDS_OVER'
  | 'SHOTS_OVER';

type ParlayPickLike = Pick<ParlayPick, 'fixtureId' | 'marketKey' | 'selectionLabel' | 'probability'> &
  Partial<Pick<ParlayPick, 'sport' | 'homeTeamName' | 'awayTeamName'>>;

/** phi frente a "Más de 2.5" y frente a las líneas 1.5 / 3.5 (casi iguales entre sí). */
const PHI_WITH_OVER: Partial<Record<CanonicalParlayMarket, { at25: number; other: number }>> = {
  HOME_WIN: { at25: 0.18, other: 0.06 },
  AWAY_WIN: { at25: 0.12, other: 0.01 },
  DRAW: { at25: -0.33, other: -0.08 },
  DOUBLE_CHANCE_HOME: { at25: -0.12, other: -0.01 },
  DOUBLE_CHANCE_AWAY: { at25: -0.18, other: -0.06 },
  BTTS_YES: { at25: 0.53, other: 0.5 }
};

const PHI_WITH_BTTS_YES: Partial<Record<CanonicalParlayMarket, number>> = {
  HOME_WIN: -0.11,
  AWAY_WIN: -0.06,
  DRAW: 0.19,
  DOUBLE_CHANCE_HOME: 0.06,
  DOUBLE_CHANCE_AWAY: 0.11
};

/** Resultados 1X2 que cubre cada mercado: decide si dos picks se incluyen o se excluyen. */
const RESULT_COVERAGE: Partial<Record<CanonicalParlayMarket, string>> = {
  HOME_WIN: 'H',
  DRAW: 'D',
  AWAY_WIN: 'A',
  DOUBLE_CHANCE_HOME: 'HD',
  DOUBLE_CHANCE_AWAY: 'DA'
};

const normalizeText = (value: string): string =>
  (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .trim();

/** Clasifica un pick de fútbol en su mercado canónico, o null si no se puede determinar. */
export function classifyParlayMarket(
  marketKey: string,
  selectionLabel = '',
  homeTeamName = '',
  awayTeamName = ''
): CanonicalParlayMarket | null {
  const key = normalizeText(marketKey);
  const label = normalizeText(selectionLabel);
  const combined = `${key} ${label}`;
  if (key.startsWith('nba') || key.startsWith('prop ')) return null;

  const isUnder = /\bunder\b|\bmenos\b/.test(combined);
  if (/corner|esquina/.test(combined)) return isUnder ? null : 'CORNERS_OVER';
  if (/\bcards?\b|tarjet|amarill/.test(combined)) return isUnder ? null : 'CARDS_OVER';
  if (/\bshots?\b|\btiros?\b|remat/.test(combined)) return isUnder ? null : 'SHOTS_OVER';
  // Goles por mitad: otra distribución, no equivale al total del partido
  if (/mitad|tiempo|\bhalf\b|\bfh\b|\b[12]t\b/.test(combined)) return null;

  if (/btts|ambos/.test(combined)) return isBttsNoLabel(combined) ? 'BTTS_NO' : 'BTTS_YES';

  // \b evita que la clave "1X2" se lea como doble oportunidad "1X"
  if (/\b1x\b|dc home|double chance home|local o empate/.test(combined)) return 'DOUBLE_CHANCE_HOME';
  if (/\bx2\b|dc away|double chance away|empate o visita|visita o empate/.test(combined)) {
    return 'DOUBLE_CHANCE_AWAY';
  }

  if (isUnder) return 'UNDER_GOALS';
  if (/\bover\b|\bmas de\b/.test(combined)) return 'OVER_GOALS';

  if (key === 'draw' || key === 'x' || /\bempate\b/.test(combined) || /1x2 draw/.test(key)) return 'DRAW';
  if (key === 'home' || key === '1' || /home win|1x2 home|ml home|(gana|victoria) local/.test(combined)) {
    return 'HOME_WIN';
  }
  if (key === 'away' || key === '2' || /away win|1x2 away|ml away|(gana|victoria) visita/.test(combined)) {
    return 'AWAY_WIN';
  }

  const winner = label.match(/^(?:gana|victoria de)\s+(.+?)(?:\s*\(.*\))?$/)?.[1];
  if (winner) {
    const matches = (team: string) => {
      const name = normalizeText(team);
      return Boolean(name) && (name.includes(winner) || winner.includes(name));
    };
    const isHome = matches(homeTeamName);
    const isAway = matches(awayTeamName);
    if (isHome !== isAway) return isHome ? 'HOME_WIN' : 'AWAY_WIN';
  }
  return null;
}

function goalLine(pick: ParlayPickLike): number | null {
  const fromLabel = pick.selectionLabel.match(/(\d+[.,]5)/)?.[1];
  if (fromLabel) return parseFloat(fromLabel.replace(',', '.'));
  const digits = pick.marketKey.match(/(?:over|under)[_ ]?(\d)[._]?5/i)?.[1];
  return digits ? Number(digits) + 0.5 : null;
}

/** phi entre dos picks. 1 = uno incluye al otro; -1 = se excluyen o se reparten el resto. */
function pairPhi(
  a: ParlayPickLike,
  marketA: CanonicalParlayMarket,
  b: ParlayPickLike,
  marketB: CanonicalParlayMarket
): number {
  const coverA = RESULT_COVERAGE[marketA];
  const coverB = RESULT_COVERAGE[marketB];
  if (coverA && coverB) {
    const isNested = [...coverA].every((r) => coverB.includes(r)) || [...coverB].every((r) => coverA.includes(r));
    return isNested ? 1 : -1;
  }

  const isGoals = (m: CanonicalParlayMarket) => m === 'OVER_GOALS' || m === 'UNDER_GOALS';
  if (isGoals(marketA) && isGoals(marketB)) return marketA === marketB ? 1 : -1;
  if (marketA.startsWith('BTTS') && marketB.startsWith('BTTS')) return marketA === marketB ? 1 : -1;

  if (isGoals(marketA) || isGoals(marketB)) {
    const [goalsPick, goalsMarket, other] = isGoals(marketA) ? [a, marketA, marketB] : [b, marketB, marketA];
    const row = PHI_WITH_OVER[other === 'BTTS_NO' ? 'BTTS_YES' : other];
    if (!row) return 0;
    const phi = goalLine(goalsPick) === 2.5 ? row.at25 : row.other;
    return phi * (goalsMarket === 'UNDER_GOALS' ? -1 : 1) * (other === 'BTTS_NO' ? -1 : 1);
  }

  if (marketA.startsWith('BTTS') || marketB.startsWith('BTTS')) {
    const [btts, other] = marketA.startsWith('BTTS') ? [marketA, marketB] : [marketB, marketA];
    return (PHI_WITH_BTTS_YES[other] ?? 0) * (btts === 'BTTS_NO' ? -1 : 1);
  }
  return 0;
}

const toUnitProbability = (percent: number): number => Math.max(0.01, Math.min(0.99, percent / 100));

/**
 * Factor que multiplica al producto independiente para dos picks.
 * > 1: se refuerzan; < 1: se estorban; 0: imposibles a la vez; 1: independientes.
 */
export function getPairCorrelationFactor(a: ParlayPickLike, b: ParlayPickLike): number {
  if (!a.fixtureId || a.fixtureId !== b.fixtureId) return 1;
  if (a.sport === 'NBA' || b.sport === 'NBA') return 1;
  const marketA = classifyParlayMarket(a.marketKey, a.selectionLabel, a.homeTeamName, a.awayTeamName);
  const marketB = classifyParlayMarket(b.marketKey, b.selectionLabel, b.homeTeamName, b.awayTeamName);
  if (!marketA || !marketB) return 1;

  const pA = toUnitProbability(a.probability);
  const pB = toUnitProbability(b.probability);
  const phi = pairPhi(a, marketA, b, marketB);
  const joint = pA * pB + phi * Math.sqrt(pA * (1 - pA) * pB * (1 - pB));
  const bounded = Math.max(0, pA + pB - 1, Math.min(joint, pA, pB));
  return bounded / (pA * pB);
}

/**
 * Ajusta la probabilidad conjunta (producto independiente, en %) por la correlación entre picks
 * del mismo partido. Nunca supera la probabilidad de la selección más difícil del boleto.
 */
export function applyParlayCorrelationAdjustment(picks: ParlayPickLike[], rawJointProbPercent: number): number {
  if (!Number.isFinite(rawJointProbPercent) || rawJointProbPercent <= 0) return 0;

  let multiplier = 1;
  for (let i = 0; i < picks.length; i++) {
    for (let j = i + 1; j < picks.length; j++) {
      multiplier *= getPairCorrelationFactor(picks[i], picks[j]);
    }
  }
  const hardest = picks.length > 0 ? Math.min(...picks.map((p) => p.probability)) : 99;
  return Number(Math.max(0, Math.min(99, hardest, rawJointProbPercent * multiplier)).toFixed(1));
}

/** Probabilidad conjunta del boleto en %, con la correlación entre picks del mismo partido. */
export function computeParlayJointProbability(picks: ParlayPickLike[]): number {
  if (picks.length === 0) return 0;
  const product = picks.reduce((acc, p) => acc * toUnitProbability(p.probability), 1);
  return applyParlayCorrelationAdjustment(picks, product * 100);
}
