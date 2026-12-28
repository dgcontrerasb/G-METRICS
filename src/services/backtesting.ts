/**
 * Módulo de Backtesting y Calibración — G-METRICS (Costo $0)
 * ---------------------------------------------------------------------------
 * Funciones puras para evaluar calibración real del modelo (Brier Score) y
 * ventaja frente a la línea de cierre (Closing Line Value - CLV), más un
 * colector deduplicado con debounce que registra predicciones en
 * `public.model_predictions` vía backend seguro (sin exponer Supabase al front).
 */

import { isBttsNoLabel, parseMarketLine } from './math/pickPricing';
import type { MatchAnalysis, MatchFixture, NBAAnalysis, NBAMatchFixture } from '../types';

export interface ModelPredictionRecord {
  id?: number;
  match_id: string;
  market: string;
  /** Probabilidad predicha por el modelo en escala [0, 1]. */
  predicted_probability: number;
  /** Cuota decimal al momento de emitir el pick (> 1.0). */
  odds_at_pick: number;
  /** Cuota decimal al cierre del mercado (null hasta el cierre). */
  odds_at_close: number | null;
  /** Resultado real binario: 1 = acierto, 0 = fallo, null = pendiente. */
  actual_result: 0 | 1 | null;
  /** Envío del cliente: odds_at_pick es una cuota real de bookmaker (se guarda como `odds_is_real`). */
  has_real_odds?: boolean;
  odds_is_real?: boolean | null;
  model_version?: string | null;
  kickoff_at?: string | null;
  /** 'espn_close' cuando el cierre viene de ESPN; cualquier otro valor no se usa en las métricas. */
  close_source?: string | null;
  /** Probabilidad del mercado al cierre, sin margen (0..1). */
  close_fair_prob?: number | null;
  close_line?: number | null;
  created_at?: string;
}

/** Cambiar al modificar los motores: separa en el panel los picks de cada versión. */
export const MODEL_VERSION = '2026-12-27';

export interface BrierScoreSummary {
  /** Brier Score medio en [0, 1] (menor es mejor; < 0.20 = bien calibrado). */
  brierScore: number | null;
  /** Cantidad de predicciones resueltas incluidas en el cálculo. */
  sampleSize: number;
  /** Porcentaje real de acierto (0..100). */
  hitRate: number | null;
  /** Probabilidad media predicha por el modelo (0..100). */
  avgPredictedProb: number | null;
  /** Diferencia (hitRate - avgPredictedProb) en puntos porcentuales. */
  calibrationError: number | null;
}

function normalizeProbability01(prob: number): number {
  if (!Number.isFinite(prob)) return 0;
  // Si entra en escala 0..100 por error de llamada externa, normalizar a 0..1
  const scaled = prob > 1 ? prob / 100 : prob;
  return Math.max(0, Math.min(1, scaled));
}

/**
 * Calcula el Brier Score sobre las predicciones que ya tienen `actual_result` (0 o 1).
 * Fórmula: (1 / N) * sum((p_i - y_i)^2)
 */
export function calculateBrierScore(predictions: ModelPredictionRecord[]): BrierScoreSummary {
  const settled = (predictions || []).filter(
    (p) =>
      p &&
      (p.actual_result === 0 || p.actual_result === 1) &&
      Number.isFinite(Number(p.predicted_probability))
  );

  if (settled.length === 0) {
    return {
      brierScore: null,
      sampleSize: 0,
      hitRate: null,
      avgPredictedProb: null,
      calibrationError: null
    };
  }

  let squaredErrorSum = 0;
  let probSum = 0;
  let wins = 0;

  for (const row of settled) {
    const p = normalizeProbability01(Number(row.predicted_probability));
    const y = Number(row.actual_result) === 1 ? 1 : 0;
    squaredErrorSum += (p - y) * (p - y);
    probSum += p;
    wins += y;
  }

  const n = settled.length;
  const brierScore = Number((squaredErrorSum / n).toFixed(4));
  const hitRate = Number(((wins / n) * 100).toFixed(1));
  const avgPredictedProb = Number(((probSum / n) * 100).toFixed(1));
  const calibrationError = Number((hitRate - avgPredictedProb).toFixed(1));

  return {
    brierScore,
    sampleSize: n,
    hitRate,
    avgPredictedProb,
    calibrationError
  };
}

/** Media con intervalo de confianza del 95 %. */
export interface MeanEstimate {
  mean: number;
  low: number | null;
  high: number | null;
  picks: number;
  matches: number;
}

export interface MarketBacktest {
  market: string;
  summary: BrierScoreSummary;
  /** Aciertos reales menos prometidos, en puntos porcentuales (negativo = promete de más). */
  gap: MeanEstimate | null;
  /** Mejora del Brier frente a predecir siempre la frecuencia media del mercado (0 = no aporta). */
  skillVsBaseRate: number | null;
  vsClose: CloseComparison | null;
}

export interface CloseComparison {
  picks: number;
  matches: number;
  modelBrier: number;
  marketBrier: number;
  avgMarketProb: number;
  /** Brier del mercado menos Brier del modelo: positivo = el modelo predice mejor que el cierre. */
  advantage: MeanEstimate;
  /** Rentabilidad (%) de apostar 1 unidad a cada pick a la cuota de cierre. */
  roiAtClose: MeanEstimate | null;
}

export interface BacktestReport {
  settled: number;
  matches: number;
  excluded: { duplicatedBtts: number; afterKickoff: number };
  overall: BrierScoreSummary;
  gap: MeanEstimate | null;
  vsClose: CloseComparison | null;
  verdict: 'INSUFFICIENT' | 'MODEL_BETTER' | 'MARKET_BETTER' | 'NO_DIFFERENCE';
  /** CLV (%) de los picks sellados con cuota real frente al cierre real. */
  clv: (MeanEstimate & { beatCloseRate: number }) | null;
  /** Rentabilidad (%) a la cuota real del pick cuando el modelo veía al menos un 2 % de valor. */
  valuePicks: MeanEstimate | null;
  calibration: Array<{ from: number; to: number; picks: number; predicted: number; actual: number }>;
  markets: MarketBacktest[];
}

/** Partidos distintos necesarios para comparar el modelo con el mercado. */
export const MIN_MATCHES_FOR_VERDICT = 100;
const MIN_VALUE_EDGE = 0.02;

/**
 * Media con error estándar agrupado por partido: los picks de un mismo partido
 * aciertan o fallan juntos y no cuentan como observaciones independientes.
 */
export function clusteredMean(items: Array<{ cluster: string; value: number }>): MeanEstimate | null {
  if (items.length === 0) return null;
  const n = items.length;
  const mean = items.reduce((sum, it) => sum + it.value, 0) / n;
  const residuals = new Map<string, number>();
  for (const it of items) residuals.set(it.cluster, (residuals.get(it.cluster) ?? 0) + it.value - mean);
  const matches = residuals.size;
  if (matches < 2) return { mean, low: null, high: null, picks: n, matches };
  const squares = Array.from(residuals.values()).reduce((sum, r) => sum + r * r, 0);
  const margin = 1.96 * (Math.sqrt(squares * (matches / (matches - 1))) / n);
  return { mean, low: mean - margin, high: mean + margin, picks: n, matches };
}

const isSettled = (r: ModelPredictionRecord) => r.actual_result === 0 || r.actual_result === 1;
const validOdd = (v: unknown): v is number => Number.isFinite(Number(v)) && Number(v) > 1;
const hasClose = (r: ModelPredictionRecord) =>
  r.close_source === 'espn_close' && Number(r.close_fair_prob) > 0 && Number(r.close_fair_prob) < 1;

/** Agrupa mercados con línea variable (`corners_over_8.5` → `corners_over`). */
export function marketGroup(market: string): string {
  const m = String(market || '').toLowerCase();
  const variable = m.match(/^(corners|cards|nba)_(over|under)_/);
  return variable ? `${variable[1]}_${variable[2]}` : m;
}

function compareWithClose(rows: ModelPredictionRecord[]): CloseComparison | null {
  const closed = rows.filter(hasClose);
  if (closed.length === 0) return null;
  const n = closed.length;
  let model = 0;
  let market = 0;
  let marketProb = 0;
  const advantages: Array<{ cluster: string; value: number }> = [];
  for (const r of closed) {
    const y = Number(r.actual_result);
    const errModel = (normalizeProbability01(Number(r.predicted_probability)) - y) ** 2;
    const errMarket = (Number(r.close_fair_prob) - y) ** 2;
    model += errModel;
    market += errMarket;
    marketProb += Number(r.close_fair_prob);
    advantages.push({ cluster: r.match_id, value: errMarket - errModel });
  }
  const advantage = clusteredMean(advantages)!;
  return {
    picks: n,
    matches: advantage.matches,
    modelBrier: Number((model / n).toFixed(4)),
    marketBrier: Number((market / n).toFixed(4)),
    avgMarketProb: Number(((marketProb / n) * 100).toFixed(1)),
    advantage,
    roiAtClose: clusteredMean(
      closed
        .filter((r) => validOdd(r.odds_at_close))
        .map((r) => ({ cluster: r.match_id, value: profitPercent(r, Number(r.odds_at_close)) }))
    )
  };
}

const profitPercent = (r: ModelPredictionRecord, odd: number) =>
  (Number(r.actual_result) === 1 ? odd - 1 : -1) * 100;

const calibrationGap = (rows: ModelPredictionRecord[]) =>
  clusteredMean(
    rows.map((r) => ({
      cluster: r.match_id,
      value: (Number(r.actual_result) - normalizeProbability01(Number(r.predicted_probability))) * 100
    }))
  );

/** Informe completo del backtesting. Solo usa como cierre el que viene de ESPN. */
export function buildBacktestReport(predictions: ModelPredictionRecord[]): BacktestReport {
  const settledRows = (predictions || []).filter(
    (r) => r && isSettled(r) && Number.isFinite(Number(r.predicted_probability))
  );

  // Hasta el 27/12/2026 un "Ambos anotan: Sí" destacado se guardaba también como "No".
  // Se reconoce porque el mismo partido tiene ambos lados por encima del 50 %.
  const likelyBttsYes = new Set(
    settledRows
      .filter((r) => r.market.toLowerCase() === 'btts_yes' && Number(r.predicted_probability) >= 0.5)
      .map((r) => r.match_id)
  );
  const excluded = { duplicatedBtts: 0, afterKickoff: 0 };
  const rows = settledRows.filter((r) => {
    if (
      r.market.toLowerCase() === 'btts_no' &&
      Number(r.predicted_probability) >= 0.5 &&
      likelyBttsYes.has(r.match_id)
    ) {
      excluded.duplicatedBtts += 1;
      return false;
    }
    if (r.kickoff_at && r.created_at && Date.parse(r.created_at) >= Date.parse(r.kickoff_at)) {
      excluded.afterKickoff += 1;
      return false;
    }
    return true;
  });

  const vsClose = compareWithClose(rows);
  let verdict: BacktestReport['verdict'] = 'INSUFFICIENT';
  if (vsClose && vsClose.matches >= MIN_MATCHES_FOR_VERDICT) {
    const { low, high } = vsClose.advantage;
    verdict = low !== null && low > 0 ? 'MODEL_BETTER' : high !== null && high < 0 ? 'MARKET_BETTER' : 'NO_DIFFERENCE';
  }

  const realPicks = rows.filter((r) => r.odds_is_real === true && validOdd(r.odds_at_pick));
  const clvRows = realPicks.filter((r) => r.close_source === 'espn_close' && validOdd(r.odds_at_close));
  const clvMean = clusteredMean(
    clvRows.map((r) => ({
      cluster: r.match_id,
      value: (Number(r.odds_at_pick) / Number(r.odds_at_close) - 1) * 100
    }))
  );

  const calibration: BacktestReport['calibration'] = [];
  for (let from = 0; from < 100; from += 10) {
    const bin = rows.filter((r) => {
      const p = normalizeProbability01(Number(r.predicted_probability)) * 100;
      return p >= from && (p < from + 10 || (from === 90 && p === 100));
    });
    const s = calculateBrierScore(bin);
    if (s.sampleSize > 0) {
      calibration.push({ from, to: from + 10, picks: s.sampleSize, predicted: s.avgPredictedProb!, actual: s.hitRate! });
    }
  }

  const groups = new Map<string, ModelPredictionRecord[]>();
  for (const r of rows) {
    const key = marketGroup(r.market);
    groups.set(key, [...(groups.get(key) || []), r]);
  }
  const markets = Array.from(groups.entries())
    .map(([market, list]): MarketBacktest => {
      const summary = calculateBrierScore(list);
      const rate = list.filter((r) => Number(r.actual_result) === 1).length / list.length;
      const baseBrier = rate * (1 - rate);
      return {
        market,
        summary,
        gap: calibrationGap(list),
        skillVsBaseRate: baseBrier > 0 ? Number((1 - summary.brierScore! / baseBrier).toFixed(3)) : null,
        vsClose: compareWithClose(list)
      };
    })
    .sort((a, b) => b.summary.sampleSize - a.summary.sampleSize);

  return {
    settled: rows.length,
    matches: new Set(rows.map((r) => r.match_id)).size,
    excluded,
    overall: calculateBrierScore(rows),
    gap: calibrationGap(rows),
    vsClose,
    verdict,
    clv: clvMean && {
      ...clvMean,
      beatCloseRate: Number(
        ((clvRows.filter((r) => Number(r.odds_at_pick) > Number(r.odds_at_close)).length / clvRows.length) * 100).toFixed(1)
      )
    },
    valuePicks: clusteredMean(
      realPicks
        .filter((r) => normalizeProbability01(Number(r.predicted_probability)) * Number(r.odds_at_pick) - 1 >= MIN_VALUE_EDGE)
        .map((r) => ({ cluster: r.match_id, value: profitPercent(r, Number(r.odds_at_pick)) }))
    ),
    calibration,
    markets
  };
}

// ============================================================================
// Colector ligero y deduplicado para registrar predicciones en `model_predictions`
// ============================================================================

const SESSION_SENT_KEY = 'gmetrics_model_predictions_sent_v1';
const MAX_BATCH_SIZE = 50;
const FLUSH_DELAY_MS = 1500;

const sentKeysMemory = new Set<string>();
const pendingQueue: ModelPredictionRecord[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let initializedFromStorage = false;

function hydrateSentKeys(): void {
  if (initializedFromStorage || typeof window === 'undefined') return;
  initializedFromStorage = true;
  try {
    const raw = sessionStorage.getItem(SESSION_SENT_KEY);
    if (!raw) return;
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      for (const k of arr) {
        if (typeof k === 'string') sentKeysMemory.add(k);
      }
    }
  } catch {
    // ignore storage errors
  }
}

function persistSentKeys(): void {
  if (typeof window === 'undefined') return;
  try {
    const recent = Array.from(sentKeysMemory).slice(-1500);
    sessionStorage.setItem(SESSION_SENT_KEY, JSON.stringify(recent));
  } catch {
    // ignore storage errors
  }
}

async function flushPredictionQueue(): Promise<void> {
  flushTimer = null;
  if (pendingQueue.length === 0 || typeof window === 'undefined') return;

  const batch = pendingQueue.splice(0, MAX_BATCH_SIZE);
  try {
    await fetch('/api/backtesting/predictions', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ predictions: batch })
    });
  } catch {
    // Silencioso: el registro de backtesting nunca interrumpe la UI
  }
}

function enqueuePrediction(rec: ModelPredictionRecord): void {
  if (typeof window === 'undefined') return;
  hydrateSentKeys();
  const dedupeKey = `${rec.match_id}::${rec.market}`;
  if (sentKeysMemory.has(dedupeKey)) return;

  sentKeysMemory.add(dedupeKey);
  persistSentKeys();
  pendingQueue.push(rec);

  if (pendingQueue.length >= MAX_BATCH_SIZE) {
    if (flushTimer) clearTimeout(flushTimer);
    void flushPredictionQueue();
  } else if (!flushTimer) {
    flushTimer = setTimeout(() => {
      void flushPredictionQueue();
    }, FLUSH_DELAY_MS);
  }
}

function mapTopPickMarketKey(analysis: MatchAnalysis): string {
  const top = analysis.verdict?.topSafePick;
  if (!top) return '1X2';
  const label = String(top.label || '').toLowerCase();
  if (top.id === 'goals_over15') return 'over_1.5';
  if (top.id === 'goals_under35') return 'under_3.5';
  if (top.id === 'dc_1x') return 'dc_1x';
  if (top.id === 'dc_x2') return 'dc_x2';
  if (top.id === 'btts_pick') return isBttsNoLabel(label) ? 'btts_no' : 'btts_yes';
  if (top.id === 'winner_1x2') {
    return analysis.dixonColes.pHomeWin >= analysis.dixonColes.pAwayWin ? '1X2_HOME' : '1X2_AWAY';
  }
  if (top.category === 'CORNERS') {
    const m = label.match(/(\d+(?:\.\d+)?)/);
    return `corners_${label.includes('menos') ? 'under' : 'over'}_${m ? m[1] : '8.5'}`;
  }
  if (top.category === 'CARDS') {
    const m = label.match(/(\d+(?:\.\d+)?)/);
    return `cards_${label.includes('menos') ? 'under' : 'over'}_${m ? m[1] : '3.5'}`;
  }
  return String(top.id || top.category || '1X2').toLowerCase();
}

function enqueueMarketProbability(
  matchId: string,
  market: string,
  probPct: number,
  explicitOdd?: number,
  hasRealOdds = false
): void {
  if (!Number.isFinite(probPct) || probPct <= 0) return;
  const clampedProb = Math.max(1, Math.min(99, probPct));
  const hasExplicit =
    Number.isFinite(explicitOdd) && (explicitOdd as number) > 1.0 && (explicitOdd as number) <= 100;
  const computedOdd = hasExplicit
    ? (explicitOdd as number)
    : Math.min(100, Math.max(1.01, 100 / clampedProb));

  enqueuePrediction({
    match_id: matchId,
    market,
    predicted_probability: Number((clampedProb / 100).toFixed(4)),
    odds_at_pick: Number(computedOdd.toFixed(2)),
    odds_at_close: null,
    actual_result: null,
    has_real_odds: Boolean(hasRealOdds && hasExplicit),
    model_version: MODEL_VERSION
  });
}

function parseRecommendedLineKey(prefix: 'corners' | 'cards', label: string): string | null {
  const clean = String(label || '').toLowerCase();
  const match = clean.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const dir = clean.includes('menos') || clean.includes('under') ? 'under' : 'over';
  return `${prefix}_${dir}_${match[1]}`;
}

/**
 * La auditoría recalcula partidos TERMINADOS como si fueran `SCHEDULED`, así que el
 * estado no basta: sin una hora de inicio futura, el cálculo no es un pronóstico.
 */
export function isBeforeKickoff(fixture: { status: string; startTimestamp?: number }, nowMs = Date.now()): boolean {
  return fixture.status === 'SCHEDULED' && Number(fixture.startTimestamp) > nowMs;
}

/**
 * Hook de una línea invocado al finalizar `calculateMatchAnalysis`.
 * Solo registra partidos pre-partido (SCHEDULED) sin alterar ningún cálculo.
 */
export function recordModelPredictionFromAnalysis(
  fixture: MatchFixture,
  analysis: MatchAnalysis
): void {
  if (typeof window === 'undefined') return;
  if (!fixture || !isBeforeKickoff(fixture)) return;

  const matchId = String(fixture.espnEventId || fixture.id || '').trim();
  if (!matchId) return;

  // 1. Si se detectó valor +EV en 1X2 con cuota real de mercado, registrar ese mercado exacto primero
  const mo = analysis.marketOdds;
  const ext = fixture.externalOdds;
  const realHomeOdd = typeof ext?.homeOdds === 'number' && Number.isFinite(ext.homeOdds) && ext.homeOdds > 1.0 ? ext.homeOdds : undefined;
  const realAwayOdd = typeof ext?.awayOdds === 'number' && Number.isFinite(ext.awayOdds) && ext.awayOdds > 1.0 ? ext.awayOdds : undefined;
  const realDrawOdd = typeof ext?.drawOdds === 'number' && Number.isFinite(ext.drawOdds) && ext.drawOdds > 1.0 ? ext.drawOdds : undefined;

  if (mo?.valueBetDetected && mo.valueSide) {
    const sideProb =
      mo.valueSide === '1'
        ? analysis.dixonColes.pHomeWin
        : mo.valueSide === '2'
        ? analysis.dixonColes.pAwayWin
        : analysis.dixonColes.pDraw;
    const realSideOdd =
      mo.valueSide === '1' ? realHomeOdd : mo.valueSide === '2' ? realAwayOdd : realDrawOdd;
    const sideOdd =
      realSideOdd ??
      (mo.valueSide === '1'
        ? mo.bookmakerHomeOdds
        : mo.valueSide === '2'
        ? mo.bookmakerAwayOdds
        : mo.bookmakerDrawOdds);
    const market =
      mo.valueSide === '1' ? '1X2_HOME' : mo.valueSide === '2' ? '1X2_AWAY' : '1X2_DRAW';

    if (Number.isFinite(sideOdd) && sideOdd > 1.0 && Number.isFinite(sideProb)) {
      enqueueMarketProbability(matchId, market, sideProb, sideOdd, Boolean(realSideOdd));
    }
  }

  // 2. Registrar también el pick principal recomendado (topSafePick) solo si su mercado es liquidable
  const top = analysis.verdict?.topSafePick;
  if (top && Number.isFinite(top.probability) && Number.isFinite(top.fairOdd) && top.fairOdd > 1.0) {
    const mappedTopKey = mapTopPickMarketKey(analysis);
    if (mappedTopKey !== 'half_2h_goal' && mappedTopKey !== 'shots_on_target') {
      enqueueMarketProbability(matchId, mappedTopKey, top.probability, top.fairOdd, false);
    }
  }

  // 3. Ganador 1X2 (lado favorito del modelo; marca hasRealOdds=true SOLO si proviene de fixture.externalOdds)
  const dc = analysis.dixonColes;
  if (dc) {
    if (dc.pHomeWin >= dc.pDraw && dc.pHomeWin >= dc.pAwayWin) {
      enqueueMarketProbability(
        matchId,
        '1X2_HOME',
        dc.pHomeWin,
        realHomeOdd ?? mo?.bookmakerHomeOdds ?? dc.fairOddsHome,
        Boolean(realHomeOdd)
      );
    } else if (dc.pAwayWin >= dc.pDraw) {
      enqueueMarketProbability(
        matchId,
        '1X2_AWAY',
        dc.pAwayWin,
        realAwayOdd ?? mo?.bookmakerAwayOdds ?? dc.fairOddsAway,
        Boolean(realAwayOdd)
      );
    } else {
      enqueueMarketProbability(
        matchId,
        '1X2_DRAW',
        dc.pDraw,
        realDrawOdd ?? mo?.bookmakerDrawOdds ?? dc.fairOddsDraw,
        Boolean(realDrawOdd)
      );
    }
  }

  // 4. Mercados de Goles, BTTS y Doble Oportunidad
  const gm = analysis.goalsMarket;
  if (gm) {
    enqueueMarketProbability(matchId, 'over_1.5', gm.over15);
    enqueueMarketProbability(matchId, 'over_2.5', gm.over25);
    enqueueMarketProbability(matchId, 'under_3.5', gm.under35);

    if (gm.bttsYes >= gm.bttsNo) {
      enqueueMarketProbability(matchId, 'btts_yes', gm.bttsYes);
    } else {
      enqueueMarketProbability(matchId, 'btts_no', gm.bttsNo);
    }

    if (gm.doubleChance1X >= gm.doubleChanceX2) {
      enqueueMarketProbability(matchId, 'dc_1x', gm.doubleChance1X);
    } else {
      enqueueMarketProbability(matchId, 'dc_x2', gm.doubleChanceX2);
    }
  }

  // 5. Córners (línea recomendada)
  const cm = analysis.cornersMarket;
  if (cm && Number.isFinite(cm.recommendedProb)) {
    const cornersKey = parseRecommendedLineKey('corners', cm.recommendedLine);
    if (cornersKey) {
      enqueueMarketProbability(matchId, cornersKey, cm.recommendedProb, cm.recommendedOdd);
    }
  }

  // 6. Tarjetas (línea recomendada)
  const rc = analysis.refereeCards;
  if (rc && Number.isFinite(rc.recommendedCardProb)) {
    const cardsKey = parseRecommendedLineKey('cards', rc.recommendedCardPick);
    if (cardsKey) {
      enqueueMarketProbability(matchId, cardsKey, rc.recommendedCardProb, rc.recommendedCardOdd);
    }
  }
}

/**
 * Hook de una línea invocado al finalizar `calculateNBAAnalysis`.
 * Solo registra partidos pre-partido (SCHEDULED) de baloncesto sin alterar ningún cálculo.
 */
export function recordNBAModelPredictionFromAnalysis(
  fixture: NBAMatchFixture,
  analysis: NBAAnalysis
): void {
  if (typeof window === 'undefined') return;
  if (!fixture || !isBeforeKickoff(fixture)) return;

  const matchId = String(fixture.espnEventId || fixture.id || '').trim();
  if (!matchId) return;

  const mo = analysis.marketOdds;
  // `consensusOdds` guarda la APERTURA; el pick se mide con la cuota vigente al sellarlo
  const realHomeMl = fixture.externalOdds?.homeMoneyline || fixture.currentOdds?.homeMoneyline;
  const realAwayMl = fixture.externalOdds?.awayMoneyline || fixture.currentOdds?.awayMoneyline;
  const hasRealHomeMl = typeof realHomeMl === 'number' && Number.isFinite(realHomeMl) && realHomeMl > 1.02;
  const hasRealAwayMl = typeof realAwayMl === 'number' && Number.isFinite(realAwayMl) && realAwayMl > 1.02;

  // 1. Ganador (Moneyline favorito — marca hasRealOdds=true SOLO cuando viene cuota real de mercado)
  if (Number.isFinite(analysis.pHomeWin) && Number.isFinite(analysis.pAwayWin)) {
    if (analysis.pHomeWin >= analysis.pAwayWin) {
      enqueueMarketProbability(
        matchId,
        'nba_ml_home',
        analysis.pHomeWin,
        hasRealHomeMl ? realHomeMl : (mo?.bookmakerHomeOdds || mo?.fairHomeOdds),
        hasRealHomeMl
      );
    } else {
      enqueueMarketProbability(
        matchId,
        'nba_ml_away',
        analysis.pAwayWin,
        hasRealAwayMl ? realAwayMl : (mo?.bookmakerAwayOdds || mo?.fairAwayOdds),
        hasRealAwayMl
      );
    }
  }

  // 2. Total de puntos: verificar si existe una línea REAL de bookmaker (mo.bookmakerTotal cae a fairTotalLine si no hay)
  const rawRealTotal =
    fixture.externalOdds?.totalPoint ??
    fixture.currentOdds?.total ??
    parseMarketLine(fixture.consensusOdds?.total);
  const hasRealBookieTotal =
    typeof rawRealTotal === 'number' && Number.isFinite(rawRealTotal) && rawRealTotal > 50;
  const realOverOdd = fixture.externalOdds?.overOdds || fixture.currentOdds?.overOdds;
  const realUnderOdd = fixture.externalOdds?.underOdds || fixture.currentOdds?.underOdds;
  const hasRealOverOdd = typeof realOverOdd === 'number' && Number.isFinite(realOverOdd) && realOverOdd > 1.05;
  const hasRealUnderOdd = typeof realUnderOdd === 'number' && Number.isFinite(realUnderOdd) && realUnderOdd > 1.05;

  const totalLine = hasRealBookieTotal ? rawRealTotal : analysis.fairTotalLine;
  const projectedTotal = analysis.preMatchTotalPoints ?? analysis.projectedTotalPoints;

  if (Number.isFinite(totalLine) && totalLine > 50 && Number.isFinite(projectedTotal)) {
    const lineLabel = Number(totalLine.toFixed(1));
    const isFiba = Boolean(fixture.league?.id && fixture.league.id !== 'nba');
    const sigma = isFiba ? 11.5 : 13.5;

    let overProbForLine: number;
    if (hasRealBookieTotal) {
      // Probabilidad logística sobre la línea real de mercado con shrinkage conservador hacia 50%
      const z = (projectedTotal - totalLine) / sigma;
      const rawOver = 100 / (1 + Math.exp(-Math.max(-10, Math.min(10, z))));
      overProbForLine = Number((rawOver * 0.72 + 50 * 0.28).toFixed(1));
    } else {
      // Sin línea real de mercado, usar la probabilidad logística calibrada sobre fairTotalLine
      const z = (projectedTotal - totalLine) / sigma;
      const rawOver = 100 / (1 + Math.exp(-Math.max(-10, Math.min(10, z))));
      overProbForLine = Number((rawOver * 0.80 + 50 * 0.20).toFixed(1));
    }
    const underProbForLine = Number((100 - overProbForLine).toFixed(1));

    if (Number.isFinite(overProbForLine) && Number.isFinite(underProbForLine)) {
      if (overProbForLine >= underProbForLine) {
        enqueueMarketProbability(
          matchId,
          `nba_over_${lineLabel}`,
          overProbForLine,
          hasRealBookieTotal && hasRealOverOdd ? realOverOdd : undefined,
          Boolean(hasRealBookieTotal && hasRealOverOdd)
        );
      } else {
        enqueueMarketProbability(
          matchId,
          `nba_under_${lineLabel}`,
          underProbForLine,
          hasRealBookieTotal && hasRealUnderOdd ? realUnderOdd : undefined,
          Boolean(hasRealBookieTotal && hasRealUnderOdd)
        );
      }
    }
  }
}

export interface FinishedMatchOutcomeInput {
  homeScore: number;
  awayScore: number;
  corners?: number | null;
  yellowCards?: number | null;
  redCards?: number | null;
  /** Fútbol: hubo prórroga o penales, así que el marcador ya no es el de los 90 minutos. */
  wentToExtraTime?: boolean;
}

/**
 * Evalúa de forma pura si una predicción registrada en `model_predictions`
 * resultó ganada (1), perdida (0) o aún no liquidable (null, p. ej. falta telemetría).
 */
export function evaluateModelPredictionOutcome(
  market: string,
  match: FinishedMatchOutcomeInput
): 0 | 1 | null {
  if (!match || !Number.isFinite(match.homeScore) || !Number.isFinite(match.awayScore)) {
    return null;
  }
  const m = String(market || '').trim().toLowerCase();
  if (match.wentToExtraTime && !m.startsWith('nba_')) return null;
  const h = match.homeScore;
  const a = match.awayScore;
  const totalGoals = h + a;

  if (m === '1x2_home') return h > a ? 1 : 0;
  if (m === '1x2_away') return a > h ? 1 : 0;
  if (m === '1x2_draw') return h === a ? 1 : 0;
  if (m === 'dc_1x') return h >= a ? 1 : 0;
  if (m === 'dc_x2') return a >= h ? 1 : 0;
  if (m === 'btts_yes') return h > 0 && a > 0 ? 1 : 0;
  if (m === 'btts_no') return h === 0 || a === 0 ? 1 : 0;

  const overGoals = m.match(/^over_(\d+(?:\.\d+)?)$/);
  if (overGoals) return totalGoals > parseFloat(overGoals[1]) ? 1 : 0;

  const underGoals = m.match(/^under_(\d+(?:\.\d+)?)$/);
  if (underGoals) return totalGoals < parseFloat(underGoals[1]) ? 1 : 0;

  const cornersMatch = m.match(/^corners_(over|under)_(\d+(?:\.\d+)?)$/);
  if (cornersMatch) {
    if (match.corners === null || match.corners === undefined || !Number.isFinite(match.corners)) {
      return null;
    }
    const line = parseFloat(cornersMatch[2]);
    return cornersMatch[1] === 'over' ? (match.corners > line ? 1 : 0) : (match.corners < line ? 1 : 0);
  }

  const cardsMatch = m.match(/^cards_(over|under)_(\d+(?:\.\d+)?)$/);
  if (cardsMatch) {
    if (match.yellowCards === null || match.yellowCards === undefined || !Number.isFinite(match.yellowCards)) {
      return null;
    }
    const totalCards = match.yellowCards + (Number.isFinite(match.redCards ?? NaN) ? Number(match.redCards) : 0);
    const line = parseFloat(cardsMatch[2]);
    return cardsMatch[1] === 'over' ? (totalCards > line ? 1 : 0) : (totalCards < line ? 1 : 0);
  }

  if (m === 'nba_ml_home') return h > a ? 1 : a > h ? 0 : null;
  if (m === 'nba_ml_away') return a > h ? 1 : h > a ? 0 : null;

  const nbaTotals = m.match(/^nba_(over|under)_(\d+(?:\.\d+)?)$/);
  if (nbaTotals) {
    const line = parseFloat(nbaTotals[2]);
    if (totalGoals === line) return null; // Push exacto
    return nbaTotals[1] === 'over' ? (totalGoals > line ? 1 : 0) : totalGoals < line ? 1 : 0;
  }

  return null;
}
