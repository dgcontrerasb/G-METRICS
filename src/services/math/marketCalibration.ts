/**
 * Market Calibration & Overround Removal Utilities
 *
 * Pure functions used exclusively by the +EV comparator to:
 * 1. Strip bookmaker margin (overround / vig) from raw decimal odds so implied
 *    market probabilities sum to 100%.
 * 2. Blend the statistical model probability with the vig-free fair market
 *    probability to prevent false-positive +EV signals.
 */

/**
 * Configurable Model-Market blend weights (no UI toggle for now).
 *
 * Rationale (65% Model / 35% Fair Market):
 * Real bookmaker markets aggregate late team news, lineup leaks, weather, and
 * sharp liquidity that a statistical model alone cannot always observe.
 * Anchoring 35% to the vig-free fair market probability shrinks model
 * estimation variance and filters out overconfident +EV false positives while
 * preserving 65% of G-METRICS's proprietary edge.
 */
export const MODEL_MARKET_BLEND_WEIGHT = 0.65;
export const MARKET_FAIR_BLEND_WEIGHT = 0.35;

/**
 * Removes bookmaker overround (vig/margin) from an array of decimal odds
 * using proportional normalization:
 *   fairProb_i = ((1 / odd_i) / sum(1 / odd_j)) * 100
 *
 * Returns fair probabilities in percentage scale (0..100, 1 decimal place).
 */
export function removeOverround(oddsArray: number[]): number[] {
  if (!Array.isArray(oddsArray) || oddsArray.length === 0) {
    return [];
  }

  const rawImplied = oddsArray.map((odd) =>
    Number.isFinite(odd) && odd > 1.0 ? 1 / odd : 0
  );
  const totalImplied = rawImplied.reduce((sum, p) => sum + p, 0);

  if (totalImplied <= 0) {
    return oddsArray.map(() => 0);
  }

  return rawImplied.map(
    (p) => Math.round((p / totalImplied) * 1000) / 10
  );
}

/**
 * Computes the calibrated final probability by blending the statistical model
 * output with the vig-free fair market probability:
 *   finalProb = modelWeight * modelProb + (1 - modelWeight) * fairMarketProb
 *
 * Inputs and output are on the percentage scale (0..100, 1 decimal place).
 */
export function blendModelWithFairMarket(
  modelProb: number,
  fairMarketProb: number,
  modelWeight: number = MODEL_MARKET_BLEND_WEIGHT
): number {
  const safeWeight = Math.max(0, Math.min(1, modelWeight));
  const marketWeight = 1 - safeWeight;
  const blended = safeWeight * modelProb + marketWeight * fairMarketProb;
  return Math.round(blended * 10) / 10;
}
