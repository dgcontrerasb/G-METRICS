import type { ParlayPick } from '../../types';

/**
 * Mercados canónicos utilizados para detectar pares correlacionados
 * dentro de un mismo partido (Same-Game Parlay / combinada intra-partido).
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

/**
 * Tabla de factores de ajuste conservadores (0.85 - 0.92) para pares de mercados
 * positivamente correlacionados dentro de un MISMO partido (`fixtureId`).
 *
 * El producto simple P(A) * P(B) asume independencia estadística total; cuando dos
 * mercados del mismo encuentro comparten drivers comunes (goles, dominio territorial,
 * volumen de remates), esta capa aplica una penalización conservadora para evitar
 * sobreestimar la probabilidad conjunta y el valor esperado percibido.
 *
 * Clave canónica ordenada alfabéticamente: `${A}__${B}`.
 */
export const PARLAY_CORRELATION_FACTORS: Readonly<Record<string, number>> = {
  'HOME_WIN__OVER_GOALS': 0.88,
  'AWAY_WIN__OVER_GOALS': 0.88,
  'BTTS_YES__OVER_GOALS': 0.85,
  'BTTS_NO__UNDER_GOALS': 0.86,
  'DRAW__UNDER_GOALS': 0.88,
  'CORNERS_OVER__HOME_WIN': 0.90,
  'AWAY_WIN__CORNERS_OVER': 0.90,
  'HOME_WIN__SHOTS_OVER': 0.88,
  'AWAY_WIN__SHOTS_OVER': 0.88,
  'DOUBLE_CHANCE_HOME__OVER_GOALS': 0.91,
  'DOUBLE_CHANCE_AWAY__OVER_GOALS': 0.91,
  'CARDS_OVER__OVER_GOALS': 0.92,
};

function makePairKey(a: CanonicalParlayMarket, b: CanonicalParlayMarket): string {
  return a < b ? `${a}__${b}` : `${b}__${a}`;
}

/**
 * Clasifica un pick del Parlay Builder a su categoría canónica de mercado
 * inspeccionando `marketKey` y `selectionLabel` (insensible a mayúsculas/acentos).
 */
export function classifyParlayMarket(
  marketKey: string,
  selectionLabel = ''
): CanonicalParlayMarket | null {
  const key = (marketKey || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const label = (selectionLabel || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const combined = `${key} ${label}`;

  // Córners, tarjetas y tiros (evaluar antes que over/under de goles)
  if (combined.includes('corner') || combined.includes('esquina')) {
    if (combined.includes('under') || combined.includes('menos')) return null;
    return 'CORNERS_OVER';
  }
  if (combined.includes('card') || combined.includes('tarjet') || combined.includes('amarill')) {
    if (combined.includes('under') || combined.includes('menos')) return null;
    return 'CARDS_OVER';
  }
  if (combined.includes('shot') || combined.includes('tiro') || combined.includes('remat')) {
    if (combined.includes('under') || combined.includes('menos')) return null;
    return 'SHOTS_OVER';
  }

  // Ambos anotan (BTTS)
  if (combined.includes('btts') || combined.includes('ambos') || combined.includes('marcan')) {
    if (combined.includes('no') || combined.includes('btts_no')) return 'BTTS_NO';
    return 'BTTS_YES';
  }

  // Doble oportunidad
  if (
    combined.includes('1x') ||
    combined.includes('dc_home') ||
    combined.includes('double_chance_home') ||
    combined.includes('local o empate')
  ) {
    return 'DOUBLE_CHANCE_HOME';
  }
  if (
    combined.includes('x2') ||
    combined.includes('dc_away') ||
    combined.includes('double_chance_away') ||
    combined.includes('empate o visita') ||
    combined.includes('visita o empate')
  ) {
    return 'DOUBLE_CHANCE_AWAY';
  }

  // Over / Under goles
  if (
    combined.includes('over') ||
    combined.includes('mas de') ||
    combined.includes('+') ||
    /\bo\d/.test(key)
  ) {
    return 'OVER_GOALS';
  }
  if (
    combined.includes('under') ||
    combined.includes('menos de') ||
    /\bu\d/.test(key)
  ) {
    return 'UNDER_GOALS';
  }

  // 1X2 (Victoria Local / Empate / Victoria Visitante)
  if (
    key === 'draw' ||
    key === 'x' ||
    key.includes('empate') ||
    label.includes('empate') ||
    label === 'draw'
  ) {
    return 'DRAW';
  }
  if (
    key === 'home' ||
    key === '1' ||
    key.includes('home_win') ||
    key.includes('1x2_home') ||
    key.includes('ml_home') ||
    label.includes('gana local') ||
    label.includes('victoria local')
  ) {
    return 'HOME_WIN';
  }
  if (
    key === 'away' ||
    key === '2' ||
    key.includes('away_win') ||
    key.includes('1x2_away') ||
    key.includes('ml_away') ||
    label.includes('gana visita') ||
    label.includes('victoria visita')
  ) {
    return 'AWAY_WIN';
  }

  return null;
}

/**
 * Devuelve el factor de correlación para un par de mercados del mismo partido.
 * Si no existe correlación registrada (o son el mismo mercado), devuelve `1.0`.
 */
export function getPairCorrelationFactor(
  marketA: CanonicalParlayMarket,
  marketB: CanonicalParlayMarket
): number {
  if (marketA === marketB) return 1.0;
  return PARLAY_CORRELATION_FACTORS[makePairKey(marketA, marketB)] ?? 1.0;
}

/**
 * Capa aditiva de ajuste por correlación sobre la probabilidad conjunta base.
 *
 * - Si los picks pertenecen a partidos distintos (`fixtureId` diferentes), mantiene
 *   el producto independiente intacto (factor = 1.0).
 * - Para cada par de picks del mismo `fixtureId` cuya combinación esté en
 *   `PARLAY_CORRELATION_FACTORS`, multiplica la probabilidad conjunta por el factor.
 * - Acota el resultado en `[0.1, 99.0]` y redondea a 1 decimal.
 */
export function applyParlayCorrelationAdjustment(
  picks: Array<Pick<ParlayPick, 'fixtureId' | 'marketKey' | 'selectionLabel'>>,
  rawJointProbPercent: number
): number {
  if (!Number.isFinite(rawJointProbPercent) || rawJointProbPercent <= 0) {
    return 0;
  }

  let correlationMultiplier = 1.0;

  for (let i = 0; i < picks.length; i++) {
    const pickA = picks[i];
    if (!pickA.fixtureId) continue;

    for (let j = i + 1; j < picks.length; j++) {
      const pickB = picks[j];
      if (pickA.fixtureId !== pickB.fixtureId) continue;

      const marketA = classifyParlayMarket(pickA.marketKey, pickA.selectionLabel);
      const marketB = classifyParlayMarket(pickB.marketKey, pickB.selectionLabel);
      if (!marketA || !marketB) continue;

      correlationMultiplier *= getPairCorrelationFactor(marketA, marketB);
    }
  }

  const adjusted = Math.max(0.1, Math.min(99.0, rawJointProbPercent * correlationMultiplier));
  return Number(adjusted.toFixed(1));
}
