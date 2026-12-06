/**
 * Negative Binomial distribution module for high-variance soccer count markets
 * (corners, yellow cards, shots on target).
 *
 * Parameterization:
 *   Mean = mu (> 0)
 *   Dispersion = r (> 0), where Var(X) = mu + mu^2 / r
 *   As r -> Infinity, NegativeBinomial(mu, r) converges to Poisson(mu).
 *
 * Independent of the existing Poisson / Dixon-Coles goals pipeline.
 */

export type HighVarianceMarket = 'corners' | 'cards' | 'shots_on_target';

/**
 * Calibrated fallback dispersion priors (r) when historical team/league samples
 * are unavailable or too small to estimate sample variance reliably.
 * Lower r = heavier tails (more overdispersion relative to Poisson).
 */
export const DEFAULT_DISPERSION_R: Record<HighVarianceMarket, number> = {
  corners: 45,
  cards: 18,
  shots_on_target: 45
};

const LANCZOS_COEFFICIENTS = [
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7
];

/**
 * Natural logarithm of the Gamma function via Lanczos approximation.
 * Numerically stable for all positive real z.
 */
export function logGamma(z: number): number {
  if (!Number.isFinite(z) || z <= 0) {
    return NaN;
  }

  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }

  const shifted = z - 1;
  let x = 0.99999999999980993;
  for (let i = 0; i < LANCZOS_COEFFICIENTS.length; i += 1) {
    x += LANCZOS_COEFFICIENTS[i] / (shifted + i + 1);
  }

  const t = shifted + LANCZOS_COEFFICIENTS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(x);
}

/**
 * Internal Poisson PMF fallback used only when dispersionR -> Infinity
 * (no overdispersion detected).
 */
function poissonPmfFallback(k: number, lambda: number): number {
  if (k < 0 || !Number.isInteger(k)) return 0;
  if (lambda <= 0) return k === 0 ? 1 : 0;
  const logP = -lambda + k * Math.log(lambda) - logGamma(k + 1);
  return Math.exp(logP);
}

/**
 * Estimates the Negative Binomial dispersion parameter r from historical count samples
 * using method of moments:
 *   Var(X) = mu + mu^2 / r  =>  r = mu^2 / (Var(X) - mu)
 *
 * Returns `fallbackR` if the sample is too small (< minSamples) or not finite.
 * Returns `Infinity` (triggers exact Poisson limit) when sample variance <= sample mean
 * with sufficient sample size, unless clamped by `maxR`.
 */
export function estimateDispersionR(
  samples: readonly number[],
  options?: {
    fallbackR?: number;
    minSamples?: number;
    minR?: number;
    maxR?: number;
  }
): number {
  const fallbackR = options?.fallbackR ?? 12;
  const minSamples = options?.minSamples ?? 15;
  const minR = options?.minR ?? 1.5;
  const maxR = options?.maxR ?? 200;

  const valid = samples.filter((v) => Number.isFinite(v) && v >= 0);
  if (valid.length < minSamples) {
    return fallbackR;
  }

  const n = valid.length;
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += valid[i];
  const mean = sum / n;
  if (mean <= 0) return fallbackR;

  let sqDiffSum = 0;
  for (let i = 0; i < n; i += 1) {
    const diff = valid[i] - mean;
    sqDiffSum += diff * diff;
  }
  const variance = sqDiffSum / (n - 1);

  if (variance <= mean + 1e-6) {
    return maxR;
  }

  const rawR = (mean * mean) / (variance - mean);
  if (!Number.isFinite(rawR) || rawR <= 0) {
    return fallbackR;
  }

  return Math.min(maxR, Math.max(minR, rawR));
}

/**
 * Negative Binomial PMF: P(X = k | mean, dispersionR)
 *   P(X = k) = Gamma(k + r) / (Gamma(r) * k!) * (r / (r + mu))^r * (mu / (r + mu))^k
 */
export function negativeBinomialPmf(k: number, mean: number, dispersionR: number): number {
  if (!Number.isInteger(k) || k < 0) return 0;
  if (!Number.isFinite(mean) || mean <= 0) return k === 0 ? 1 : 0;
  if (!Number.isFinite(dispersionR) || dispersionR <= 0) {
    return poissonPmfFallback(k, mean);
  }
  if (dispersionR > 1e5) {
    return poissonPmfFallback(k, mean);
  }

  const r = dispersionR;
  const p = r / (r + mean);
  const logProb =
    logGamma(k + r) -
    logGamma(r) -
    logGamma(k + 1) +
    r * Math.log(p) +
    k * Math.log(1 - p);

  const prob = Math.exp(logProb);
  return Number.isFinite(prob) ? Math.max(0, Math.min(1, prob)) : 0;
}

/**
 * Negative Binomial CDF: P(X <= maxK | mean, dispersionR)
 */
export function negativeBinomialCdf(maxK: number, mean: number, dispersionR: number): number {
  const floorK = Math.floor(maxK);
  if (floorK < 0) return 0;
  if (!Number.isFinite(mean) || mean <= 0) return 1;

  let cumulative = 0;
  for (let k = 0; k <= floorK; k += 1) {
    cumulative += negativeBinomialPmf(k, mean, dispersionR);
    if (cumulative >= 1) return 1;
  }
  return Math.max(0, Math.min(1, cumulative));
}

/**
 * Probability of exceeding a half-point line: P(X > lineFloor) = 1 - P(X <= lineFloor).
 * Example: Over 9.5 corners => lineFloor = 9.
 */
export function negativeBinomialOverProb(
  lineFloor: number,
  mean: number,
  dispersionR: number
): number {
  const cdf = negativeBinomialCdf(lineFloor, mean, dispersionR);
  return Math.max(0, Math.min(1, 1 - cdf));
}
