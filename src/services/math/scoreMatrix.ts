/**
 * Matriz de marcadores Dixon-Coles y su reconciliación con un 1X2 objetivo,
 * para que ganador, goles, BTTS y marcadores exactos salgan de una única distribución.
 */
import { dixonColesTau, poissonPmf } from './coreProbabilities';

export interface OutcomeProbabilities {
  home: number;
  draw: number;
  away: number;
}

/** Matriz normalizada: la suma de todas las celdas es 1. */
export function buildScoreMatrix(
  lambdaHome: number,
  lambdaAway: number,
  maxGoals = 6,
  rho = -0.11
): number[][] {
  const matrix: number[][] = [];
  let sum = 0;
  for (let x = 0; x <= maxGoals; x++) {
    matrix[x] = [];
    for (let y = 0; y <= maxGoals; y++) {
      const p =
        poissonPmf(x, lambdaHome) *
        poissonPmf(y, lambdaAway) *
        dixonColesTau(x, y, lambdaHome, lambdaAway, rho);
      matrix[x][y] = p;
      sum += p;
    }
  }
  const total = sum > 0 ? sum : 1;
  return matrix.map((row) => row.map((p) => p / total));
}

export function outcomeProbabilities(matrix: number[][]): OutcomeProbabilities {
  const out = { home: 0, draw: 0, away: 0 };
  matrix.forEach((row, x) =>
    row.forEach((p, y) => {
      if (x > y) out.home += p;
      else if (x === y) out.draw += p;
      else out.away += p;
    })
  );
  return out;
}

export interface ReconciledScoreModel {
  lambdaHome: number;
  lambdaAway: number;
  matrix: number[][];
}

/**
 * Reparte el total de goles esperado (que se conserva) entre ambos equipos hasta reproducir la
 * diferencia local-visitante del 1X2 objetivo, y ajusta las celdas para que coincida exactamente.
 */
export function reconcileScoreModel(
  lambdaHome: number,
  lambdaAway: number,
  target: OutcomeProbabilities,
  maxGoals = 6
): ReconciledScoreModel {
  const targetSum = target.home + target.draw + target.away;
  if (!(targetSum > 0)) {
    return { lambdaHome, lambdaAway, matrix: buildScoreMatrix(lambdaHome, lambdaAway, maxGoals) };
  }
  const goal = {
    home: target.home / targetSum,
    draw: target.draw / targetSum,
    away: target.away / targetSum
  };
  const totalGoals = lambdaHome + lambdaAway;
  const targetGap = goal.home - goal.away;

  let low = 0.08;
  let high = 0.92;
  for (let i = 0; i < 24; i++) {
    const share = (low + high) / 2;
    const probs = outcomeProbabilities(
      buildScoreMatrix(totalGoals * share, totalGoals * (1 - share), maxGoals)
    );
    if (probs.home - probs.away < targetGap) low = share;
    else high = share;
  }

  const share = (low + high) / 2;
  const fittedHome = totalGoals * share;
  const fittedAway = totalGoals * (1 - share);
  const base = buildScoreMatrix(fittedHome, fittedAway, maxGoals);
  const current = outcomeProbabilities(base);
  const matrix = base.map((row, x) =>
    row.map((p, y) => {
      const key = x > y ? 'home' : x === y ? 'draw' : 'away';
      return current[key] > 0 ? (p * goal[key]) / current[key] : p;
    })
  );
  return { lambdaHome: fittedHome, lambdaAway: fittedAway, matrix };
}
