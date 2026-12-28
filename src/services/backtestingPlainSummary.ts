/**
 * Traduce el informe de backtesting a lenguaje cotidiano para el panel.
 * Funciones puras: aquí se decide QUÉ se afirma; el componente solo lo pinta.
 */
import { MIN_MATCHES_FOR_VERDICT, type BacktestReport, type MeanEstimate } from './backtesting';

export type Tone = 'good' | 'bad' | 'neutral' | 'waiting';

export interface PlainVerdict {
  tone: Tone;
  title: string;
  meaning: string;
  action: string;
}

export interface PlainMoney {
  tone: Tone;
  stakePerPick: number;
  picks: number;
  staked: number;
  /** Ganancia (+) o pérdida (−) en pesos. */
  result: number;
  /** false: el resultado todavía puede deberse a la suerte. */
  conclusive: boolean;
}

export interface PlainMarket {
  market: string;
  tone: Tone;
  status: string;
  promised: number;
  actual: number;
  picks: number;
}

const STAKE = 10_000;
/** Diferencias menores a 3 aciertos de cada 100 no cambian ninguna decisión. */
const RELEVANT_GAP = 3;

const isConclusive = (e: MeanEstimate) => e.low !== null && e.high !== null && (e.low > 0 || e.high < 0);

export function plainVerdict(report: BacktestReport): PlainVerdict {
  switch (report.verdict) {
    case 'MODEL_BETTER':
      return {
        tone: 'good',
        title: 'Buena señal: la app está acertando mejor que la casa de apuestas',
        meaning: 'Las probabilidades de la app se acercaron más a lo que pasó que las cuotas finales de la casa.',
        action: 'Sigue midiendo. Es una buena señal, pero no garantiza ganancias futuras.'
      };
    case 'MARKET_BETTER':
      return {
        tone: 'bad',
        title: 'Por ahora, la app no le gana a la casa de apuestas',
        meaning: 'La casa calcula mejor que la app lo que va a pasar. Quien apuesta así, a la larga pierde.',
        action: 'No apuestes dinero siguiendo estos pronósticos ni los anuncies como ganadores.'
      };
    case 'NO_DIFFERENCE':
      return {
        tone: 'neutral',
        title: 'Empate: la app acierta parecido a la casa de apuestas',
        meaning: 'No basta para ganar dinero, porque la casa cobra una comisión escondida en cada cuota.',
        action: 'Todavía no hay motivo para apostar dinero con estos pronósticos.'
      };
    default:
      return {
        tone: 'waiting',
        title: 'Todavía no se puede saber',
        meaning: `Hay ${report.vsClose?.matches ?? 0} partidos para comparar y hacen falta ${MIN_MATCHES_FOR_VERDICT}. Con menos, el resultado puede ser suerte.`,
        action: 'Espera. Los partidos se van sumando solos cada día.'
      };
  }
}

export function plainMoney(report: BacktestReport): PlainMoney | null {
  const roi = report.vsClose?.roiAtClose;
  if (!roi) return null;
  const staked = roi.picks * STAKE;
  const result = Math.round((staked * roi.mean) / 100 / 1000) * 1000;
  const conclusive = isConclusive(roi) && roi.matches >= MIN_MATCHES_FOR_VERDICT;
  return {
    tone: !conclusive ? 'neutral' : result > 0 ? 'good' : 'bad',
    stakePerPick: STAKE,
    picks: roi.picks,
    staked,
    result,
    conclusive
  };
}

/** Compara lo que la app promete con lo que acierta. No dice si se gana dinero. */
export function plainHonesty(gap: MeanEstimate | null): { tone: Tone; status: string } {
  if (!gap || gap.matches < MIN_MATCHES_FOR_VERDICT) return { tone: 'waiting', status: 'Faltan partidos' };
  if (isConclusive(gap) && gap.mean <= -RELEVANT_GAP) return { tone: 'bad', status: 'Promete de más' };
  if (isConclusive(gap) && gap.mean >= RELEVANT_GAP) return { tone: 'good', status: 'Acierta más de lo que dice' };
  return { tone: 'good', status: 'Cumple lo que dice' };
}

export function plainMarkets(report: BacktestReport): PlainMarket[] {
  const order: Tone[] = ['bad', 'neutral', 'good', 'waiting'];
  return report.markets
    .map(({ market, summary, gap }) => ({
      market,
      ...plainHonesty(gap),
      promised: Math.round(summary.avgPredictedProb ?? 0),
      actual: Math.round(summary.hitRate ?? 0),
      picks: summary.sampleSize
    }))
    .sort((a, b) => order.indexOf(a.tone) - order.indexOf(b.tone) || b.picks - a.picks);
}
