/**
 * Precio y línea de una selección. Regla única del proyecto:
 * el valor esperado (+EV) y el stake Kelly SOLO existen frente a una cuota real de bookmaker.
 * Sin cuota real se devuelve la cuota justa del modelo, con EV 0 y stake 0.
 */

const KELLY_FRACTION = 0.25;
const MAX_KELLY_PCT = 5;

/** Desviación típica del margen final en baloncesto (puntos). */
const BASKETBALL_MARGIN_SD = 12.5;

export interface PricedSelection {
  /** Cuota mínima para no perder a largo plazo según el modelo (100 / prob). */
  fairMinOdd: number;
  /** Cuota real si existe; si no, la cuota justa. */
  odd: number;
  hasRealOdds: boolean;
  /** EV en % sobre la cuota real. 0 cuando no hay cuota real. */
  valueEdgePct: number;
  /** Kelly fraccional (25%) con tope del 5%. 0 sin cuota real o sin ventaja. */
  kellyStakePct: number;
}

export function isRealOdd(odd: unknown): odd is number {
  return typeof odd === 'number' && Number.isFinite(odd) && odd > 1.01 && odd <= 100;
}

export function priceSelection(probabilityPct: number, realOdd?: number | null): PricedSelection {
  const p = Math.max(0.01, Math.min(0.99, probabilityPct / 100));
  const fairMinOdd = Number((1 / p).toFixed(2));
  if (!isRealOdd(realOdd)) {
    return { fairMinOdd, odd: fairMinOdd, hasRealOdds: false, valueEdgePct: 0, kellyStakePct: 0 };
  }
  const edge = p * realOdd - 1;
  const kelly = (edge / (realOdd - 1)) * KELLY_FRACTION * 100;
  return {
    fairMinOdd,
    odd: Number(realOdd.toFixed(2)),
    hasRealOdds: true,
    valueEdgePct: Number((edge * 100).toFixed(1)),
    kellyStakePct: Number(Math.max(0, Math.min(MAX_KELLY_PCT, kelly)).toFixed(1))
  };
}

/** Convierte líneas de ESPN ("o223.5", "-5.5", 223.5, "PK") a número. */
export function parseMarketLine(raw: unknown): number | undefined {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined;
  const text = String(raw ?? '').trim();
  if (/^(pk|pick|even)$/i.test(text)) return 0;
  const match = text.match(/^[ou]?\s*([+-]?\d+(?:\.\d+)?)$/i);
  return match ? parseFloat(match[1]) : undefined;
}

export function formatSignedLine(line: number): string {
  return line >= 0 ? `+${Math.abs(line)}` : `${line}`;
}

/** Hándicap expresado sobre el favorito: el favorito siempre lleva signo negativo. */
export function formatFavoriteSpread(homeLine: number, homeName: string, awayName: string): string {
  if (homeLine === 0) return 'Parejo (0)';
  return homeLine < 0 ? `${homeName} ${homeLine}` : `${awayName} -${homeLine}`;
}

function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const tail =
    0.3989423 *
    Math.exp((-z * z) / 2) *
    t *
    (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - tail : tail;
}

export interface SpreadPick {
  pickHome: boolean;
  /** Línea con signo desde el punto de vista del equipo elegido. */
  line: number;
  probability: number;
}

/**
 * Elige el lado del hándicap y su probabilidad de cubrir.
 * `homeLine` es la línea del local (negativa si es favorito). El margen esperado
 * promedia modelo y mercado, igual que los totales. Contra la línea justa del propio
 * modelo la probabilidad es ~50% por definición: ahí no hay apuesta que recomendar.
 */
export function resolveSpreadPick(homeLine: number, modelHomeMargin: number): SpreadPick {
  const expectedHomeMargin = (modelHomeMargin - homeLine) / 2;
  const pHomeCovers = normalCdf((expectedHomeMargin + homeLine) / BASKETBALL_MARGIN_SD) * 100;
  const isEven = Math.abs(pHomeCovers - 50) < 1;
  const pickHome = isEven ? homeLine <= 0 : pHomeCovers > 50;
  return {
    pickHome,
    line: pickHome ? homeLine : homeLine === 0 ? 0 : -homeLine,
    probability: Number((pickHome ? pHomeCovers : 100 - pHomeCovers).toFixed(1))
  };
}

/** true si el equipo elegido cubre: su puntuación más la línea supera la del rival. */
export function coversSpread(pick: Pick<SpreadPick, 'pickHome' | 'line'>, home: number, away: number): boolean {
  return pick.pickHome ? home + pick.line > away : away + pick.line > home;
}

/** Extrae la línea con signo de una etiqueta ("Hándicap PHI 76ers -6 pts" -> -6). */
export function parseSpreadFromLabel(label: string): number | undefined {
  const match = String(label || '').match(/(?:^|\s)([+-]\d+(?:\.\d+)?)(?!\d)/);
  return match ? parseFloat(match[1]) : undefined;
}

/** "Ambos Equipos Anotan: No". Busca la palabra completa: "aNOtan" también contiene "no". */
export function isBttsNoLabel(label: string): boolean {
  return /\bno\b/i.test(String(label || '').replace(/_/g, ' '));
}
