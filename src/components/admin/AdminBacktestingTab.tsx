import React, { useState, useEffect, useCallback, useRef } from 'react';
import { RefreshCw, Activity, CheckCircle2, ChevronDown, History } from 'lucide-react';
import { plainHonesty, plainMarkets, plainMoney, plainVerdict, type Tone } from '../../services/backtestingPlainSummary';
import { ValueOddsPanel } from './ValueOddsPanel';
import { BacktestReport, MIN_MATCHES_FOR_VERDICT, MeanEstimate, ModelPredictionRecord } from '../../services/backtesting';

interface AdminBacktestingTabProps {
  buildAdminHeaders: (pin?: string, includeJson?: boolean, idempotent?: boolean) => Record<string, string>;
}

interface BacktestingApiResponse {
  success: boolean;
  total: number;
  settledTotal?: number;
  pendingTotal?: number;
  migrationPending: boolean;
  picksWithoutClosing: number;
  versions: string[];
  version: string;
  report: BacktestReport;
  predictions: ModelPredictionRecord[];
  error?: string;
}

const MARKET_LABELS: Record<string, string> = {
  '1x2_home': 'Gana local',
  '1x2_draw': 'Empate',
  '1x2_away': 'Gana visitante',
  dc_1x: 'Local o empate',
  dc_x2: 'Visitante o empate',
  btts_yes: 'Ambos anotan: Sí',
  btts_no: 'Ambos anotan: No',
  corners_over: 'Más córners',
  corners_under: 'Menos córners',
  cards_over: 'Más tarjetas',
  cards_under: 'Menos tarjetas',
  nba_ml_home: 'Baloncesto: gana local',
  nba_ml_away: 'Baloncesto: gana visitante',
  nba_over: 'Baloncesto: más puntos',
  nba_under: 'Baloncesto: menos puntos'
};

function marketLabel(market: string): string {
  const key = market.toLowerCase();
  if (MARKET_LABELS[key]) return MARKET_LABELS[key];
  const withLine = key.match(/^(.*?)_?(over|under)_([\d.]+)$/);
  if (!withLine) return market;
  const group = MARKET_LABELS[`${withLine[1]}_${withLine[2]}`];
  return group ? `${group} (${withLine[3]})` : `${withLine[2] === 'over' ? 'Más' : 'Menos'} de ${withLine[3]} goles`;
}

const signed = (n: number, digits = 1) => `${n > 0 ? '+' : ''}${n.toFixed(digits)}`;

/** Verde o rojo solo cuando el intervalo entero queda a un lado del cero. */
function estimateColor(e: MeanEstimate | null | undefined): string {
  if (!e || e.low === null || e.high === null) return 'text-[#b0a798]';
  return e.low > 0 ? 'text-[#94c096]' : e.high < 0 ? 'text-rose-400' : 'text-white';
}

const VERDICTS: Record<BacktestReport['verdict'], { title: string; tone: string }> = {
  INSUFFICIENT: { title: 'Aún no hay muestra suficiente para comparar con el mercado', tone: 'border-[#38342e] text-white' },
  MODEL_BETTER: { title: 'El modelo predice mejor que la cuota de cierre', tone: 'border-[#94c096]/40 text-[#94c096]' },
  MARKET_BETTER: { title: 'La cuota de cierre predice mejor que el modelo', tone: 'border-rose-500/40 text-rose-300' },
  NO_DIFFERENCE: { title: 'No hay diferencia demostrable entre el modelo y el mercado', tone: 'border-[#e2b95f]/40 text-[#e2b95f]' }
};

const EstimateTile: React.FC<{ title: string; estimate: MeanEstimate | null; extra?: string; empty: string }> = ({
  title,
  estimate,
  extra,
  empty
}) => (
  <div className="bg-[#1f1d1a] border border-[#38342e] rounded-2xl p-4">
    <div className="text-xs text-[#b0a798] font-semibold mb-1">{title}</div>
    <div className={`text-2xl font-mono font-black tabular-nums ${estimateColor(estimate)}`}>
      {estimate ? `${signed(estimate.mean)}%` : '—'}
    </div>
    <p className="text-[11px] text-[#b0a798] mt-1">
      {estimate
        ? [
            estimate.low !== null && estimate.high !== null
              ? `Entre ${signed(estimate.low)}% y ${signed(estimate.high)}% (95 %)`
              : null,
            `${estimate.picks} picks, ${estimate.matches} partidos`,
            extra
          ]
            .filter(Boolean)
            .join(' · ')
        : empty}
    </p>
  </div>
);

const TONES: Record<Tone, { dot: string; text: string; border: string }> = {
  good: { dot: 'bg-[#94c096]', text: 'text-[#94c096]', border: 'border-[#94c096]/40' },
  bad: { dot: 'bg-rose-500', text: 'text-rose-300', border: 'border-rose-500/40' },
  neutral: { dot: 'bg-[#e2b95f]', text: 'text-[#e2b95f]', border: 'border-[#e2b95f]/40' },
  waiting: { dot: 'bg-[#b0a798]', text: 'text-[#b0a798]', border: 'border-[#38342e]' }
};

const pesos = (n: number) => `$${Math.abs(n).toLocaleString('es-CO')}`;

/** Vista principal: responde en palabras normales si los pronósticos sirven. */
const PlainReport: React.FC<{ report: BacktestReport; onlyOldModel: boolean }> = ({ report, onlyOldModel }) => {
  const verdict = plainVerdict(report);
  const money = plainMoney(report);
  const honesty = plainHonesty(report.gap);
  const card = 'bg-[#1f1d1a] border rounded-2xl p-4';

  return (
    <>
      <section className={`${card} ${TONES[verdict.tone].border}`}>
        <div className="flex items-start gap-3">
          <span className={`mt-1.5 w-4 h-4 rounded-full shrink-0 ${TONES[verdict.tone].dot}`} aria-hidden="true" />
          <div className="space-y-2">
            <h4 className="text-lg font-bold text-white leading-snug">{verdict.title}</h4>
            <p className="text-sm text-[#dcd4c5]">{verdict.meaning}</p>
            <p className="text-sm text-white">
              <strong>Qué hacer:</strong> {verdict.action}
            </p>
          </div>
        </div>
      </section>

      {onlyOldModel && (
        <p className="text-sm text-[#dcd4c5] px-1">
          Estas notas son de la app <strong className="text-white">antes de las correcciones del 27 de diciembre</strong>. La
          versión corregida todavía no tiene partidos terminados para calificarla.
        </p>
      )}

      {money && (
        <section className={`${card} border-[#38342e] space-y-1.5`}>
          <h4 className="text-sm font-bold text-white">Si hubieras apostado {pesos(money.stakePerPick)} a cada pronóstico</h4>
          <p className={`text-2xl font-black tabular-nums ${TONES[money.tone].text}`}>
            {money.result === 0 ? 'Habrías quedado igual' : `${money.result > 0 ? 'Ganarías' : 'Perderías'} ${pesos(money.result)}`}
          </p>
          <p className="text-sm text-[#dcd4c5]">
            Habrías apostado {pesos(money.staked)} en total, en {money.picks.toLocaleString('es-CO')} pronósticos.
            {!money.conclusive && ' Con estos datos, el resultado todavía puede ser cuestión de suerte.'}
          </p>
          <p className="text-xs text-[#b0a798]">Es un ejemplo: nadie apostó este dinero.</p>
        </section>
      )}

      <section className={`${card} border-[#38342e] space-y-1.5`}>
        <h4 className="text-sm font-bold text-white">¿La app cumple lo que dice?</h4>
        <p className="text-sm text-[#dcd4c5]">
          De cada 100 pronósticos, dijo que acertaría{' '}
          <strong className="text-white">{Math.round(report.overall.avgPredictedProb ?? 0)}</strong> y acertó{' '}
          <strong className="text-white">{Math.round(report.overall.hitRate ?? 0)}</strong>.
        </p>
        <p className={`text-sm font-bold ${TONES[honesty.tone].text}`}>{honesty.status}</p>
      </section>

      <section className={`${card} border-[#38342e]`}>
        <h4 className="text-sm font-bold text-white">Por tipo de pronóstico</h4>
        <p className="text-xs text-[#b0a798] mt-0.5">
          Cuántos dijo que acertaría de cada 100 y cuántos acertó. Cumplir no significa ganar dinero: eso depende de la cuota.
        </p>
        <ul className="mt-2 divide-y divide-[#38342e]/60">
          {plainMarkets(report).map((m) => (
            <li key={m.market} className="py-2.5 flex items-center gap-3">
              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${TONES[m.tone].dot}`} aria-hidden="true" />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-white">{marketLabel(m.market)}</div>
                <div className={`text-xs ${TONES[m.tone].text}`}>{m.status}</div>
              </div>
              <div className="text-right text-sm text-[#dcd4c5] tabular-nums shrink-0">
                Dijo {m.promised}, acertó <strong className="text-white">{m.actual}</strong>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <p className="text-xs text-[#b0a798] px-1">
        No tienes que hacer nada: se actualiza solo cada día. Con mirarlo una vez por semana es suficiente.
      </p>
    </>
  );
};

export const AdminBacktestingTab: React.FC<AdminBacktestingTabProps> = ({ buildAdminHeaders }) => {
  const [limit, setLimit] = useState<number>(100);
  const [statusFilter, setStatusFilter] = useState<'settled' | 'pending' | 'all'>('settled');
  const [data, setData] = useState<BacktestingApiResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [version, setVersion] = useState<string>('all');
  const [showDetail, setShowDetail] = useState<boolean>(false);
  const [isSettling, setIsSettling] = useState<boolean>(false);
  const [isFetchingCloses, setIsFetchingCloses] = useState<boolean>(false);
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);
  const [settleInfo, setSettleInfo] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadSummary = useCallback(async (n: number, status: 'settled' | 'pending' | 'all', ver: string) => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/admin/backtesting/summary?limit=${n}&status=${status}&version=${encodeURIComponent(ver)}`, {
        credentials: 'include',
        headers: buildAdminHeaders()
      });
      const json = (await res.json()) as BacktestingApiResponse;
      if (!res.ok || !json.success) {
        setErrorMsg(json.error || 'No se pudo cargar el módulo de backtesting.');
      } else {
        setData(json);
      }
    } catch {
      setErrorMsg('Error de red al consultar /api/admin/backtesting/summary.');
    } finally {
      setIsLoading(false);
    }
  }, [buildAdminHeaders]);

  const handleSettleNow = useCallback(async () => {
    setIsSettling(true);
    setErrorMsg(null);
    setSettleInfo(null);
    try {
      const res = await fetch('/api/cron/settle-model-predictions', {
        credentials: 'include',
        headers: buildAdminHeaders()
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        setErrorMsg(json?.error || 'No se pudo ejecutar la liquidación automática.');
      } else {
        const extras: string[] = [];
        if (json.closing?.picksPriced > 0) extras.push(`${json.closing.picksPriced} con cuota de cierre`);
        if (json.purgedStalePending > 0) extras.push(`${json.purgedStalePending} pendientes >14d limpiados`);
        if (json.autoSeal && (json.autoSeal.parlaysSealed > 0 || json.autoSeal.singlesSealed > 0)) {
          extras.push(`sellado hoy: ${json.autoSeal.parlaysSealed} parlays / ${json.autoSeal.singlesSealed} singles`);
        }
        setSettleInfo(
          `Liquidación completada: ${json.settled ?? 0} calificados de ${json.pendingChecked ?? 0} pendientes revisados${extras.length ? ` · ${extras.join(' · ')}` : ''}.`
        );
        await loadSummary(limit, statusFilter, version);
      }
    } catch {
      setErrorMsg('Error de red al liquidar partidos terminados.');
    } finally {
      setIsSettling(false);
    }
  }, [buildAdminHeaders, limit, statusFilter, version, loadSummary]);

  useEffect(() => {
    void loadSummary(limit, statusFilter, version);
  }, [limit, statusFilter, version, loadSummary]);

  // El servidor procesa por tandas (límite de tiempo de Vercel): se repite hasta vaciar la cola
  const handleFetchCloses = useCallback(async () => {
    setIsFetchingCloses(true);
    setErrorMsg(null);
    let matches = 0;
    let priced = 0;
    try {
      for (let round = 0; round < 60 && isMounted.current; round++) {
        const res = await fetch('/api/admin/backtesting/closing-odds', {
          method: 'POST',
          credentials: 'include',
          headers: buildAdminHeaders()
        });
        const json = await res.json();
        if (!res.ok || !json?.success) {
          setErrorMsg(json?.error || 'No se pudieron traer las cuotas de cierre.');
          break;
        }
        matches += json.matchesChecked;
        priced += json.picksPriced;
        setSettleInfo(`Cuotas de cierre: ${matches} partidos revisados, ${priced} picks con cierre real, ${json.remaining} por revisar.`);
        if (json.remaining === 0 || json.matchesChecked === 0) break;
      }
      await loadSummary(limit, statusFilter, version);
    } catch {
      setErrorMsg('Error de red al traer las cuotas de cierre.');
    } finally {
      setIsFetchingCloses(false);
    }
  }, [buildAdminHeaders, limit, statusFilter, version, loadSummary]);

  const report = data?.report;
  const rows = data?.predictions || [];
  const isBusy = isLoading || isSettling || isFetchingCloses;
  const vsClose = report?.vsClose;

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="bg-[#1f1d1a] border border-[#38342e] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#e2b95f]" />
            <span>¿Están funcionando los pronósticos?</span>
          </h3>
          <p className="text-[11px] text-[#b0a798] mt-0.5">
            Compara lo que dijo la app antes de cada partido con lo que pasó y con las cuotas de la casa.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data && data.versions.length > 1 && (
            <select
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-[#141311] border border-[#38342e] text-xs font-mono text-white focus:outline-none focus:border-[#e2b95f]"
              aria-label="Versión del modelo"
            >
              <option value="all">Todas las versiones</option>
              {data.versions.map((v) => (
                <option key={v} value={v}>
                  {v === 'anterior' ? 'App anterior' : `App desde ${v}`}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => void loadSummary(limit, statusFilter, version)}
            disabled={isBusy}
            className="px-3 py-1.5 rounded-xl bg-[#141311] hover:bg-[#2c2925] border border-[#38342e] text-xs font-semibold text-white flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#e2b95f] ${isLoading ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      <ValueOddsPanel buildAdminHeaders={buildAdminHeaders} />

      {settleInfo && (
        <div className="p-3 rounded-xl bg-[#94c096]/10 border border-[#94c096]/30 text-xs text-[#94c096]">
          {settleInfo}
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      {data?.migrationPending && (
        <div className="p-3 rounded-xl bg-[#e2b95f]/10 border border-[#e2b95f]/30 text-xs text-[#e2b95f]">
          Falta un paso para comparar con el cierre: ejecuta{' '}
          <span className="font-mono text-white">sql/model_predictions_closing_odds.sql</span> en Supabase. Solo añade
          columnas; hasta entonces verás únicamente la calibración.
        </div>
      )}

      {isLoading && !data && <p className="py-10 text-center text-sm text-[#b0a798]">Cargando resultados...</p>}

      {report && report.settled === 0 && (
        <p className="bg-[#1f1d1a] border border-[#38342e] rounded-2xl p-4 text-sm text-[#dcd4c5]">
          Aún no hay pronósticos con el partido terminado. Vuelve en unos días.
        </p>
      )}

      {report && report.settled > 0 && (
        <PlainReport report={report} onlyOldModel={data!.versions.length === 1 && data!.versions[0] === 'anterior'} />
      )}

      {data && (
        <button
          type="button"
          onClick={() => setShowDetail((v) => !v)}
          aria-expanded={showDetail}
          className="w-full px-4 py-3 rounded-2xl bg-[#141311] hover:bg-[#2c2925] border border-[#38342e] text-sm font-semibold text-[#dcd4c5] flex items-center justify-between transition cursor-pointer"
        >
          <span>{showDetail ? 'Ocultar detalle técnico' : 'Ver detalle técnico'}</span>
          <ChevronDown className={`w-4 h-4 transition-transform ${showDetail ? 'rotate-180' : ''}`} />
        </button>
      )}

      {showDetail && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSettleNow()}
            disabled={isBusy}
            className="px-3 py-1.5 rounded-xl bg-[#94c096]/10 hover:bg-[#94c096]/20 border border-[#94c096]/30 text-xs font-semibold text-[#94c096] flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            <CheckCircle2 className={`w-3.5 h-3.5 ${isSettling ? 'animate-pulse' : ''}`} />
            <span>{isSettling ? 'Liquidando...' : 'Liquidar ahora'}</span>
          </button>

          {data && !data.migrationPending && data.picksWithoutClosing > 0 && (
            <button
              type="button"
              onClick={() => void handleFetchCloses()}
              disabled={isBusy}
              className="px-3 py-1.5 rounded-xl bg-[#e2b95f]/10 hover:bg-[#e2b95f]/20 border border-[#e2b95f]/30 text-xs font-semibold text-[#e2b95f] flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
            >
              <History className={`w-3.5 h-3.5 ${isFetchingCloses ? 'animate-pulse' : ''}`} />
              <span>
                {isFetchingCloses ? 'Trayendo cierres...' : `Traer cierres (${data.picksWithoutClosing.toLocaleString('es-CO')})`}
              </span>
            </button>
          )}
          <span className="text-[11px] text-[#b0a798]">
            {(data?.settledTotal ?? 0).toLocaleString('es-CO')} picks calificados,{' '}
            {(data?.pendingTotal ?? 0).toLocaleString('es-CO')} pendientes
          </span>
        </div>
      )}

      {showDetail && report && report.settled > 0 && (
        <>
          <div className={`bg-[#1f1d1a] border rounded-2xl p-4 ${VERDICTS[report.verdict].tone}`}>
            <div className="text-base font-bold">{VERDICTS[report.verdict].title}</div>
            <p className="text-xs text-[#b0a798] mt-1">
              {vsClose
                ? `Error del modelo ${vsClose.modelBrier.toFixed(4)} y del mercado ${vsClose.marketBrier.toFixed(4)} (Brier, menor es mejor) en ${vsClose.picks} picks de ${vsClose.matches} partidos.`
                : 'Ningún pick calificado tiene todavía cuota de cierre real.'}
              {report.verdict === 'INSUFFICIENT' && ` Se necesitan ${MIN_MATCHES_FOR_VERDICT} partidos con cierre.`}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <EstimateTile
              title="Rentabilidad a la cuota de cierre"
              estimate={vsClose?.roiAtClose ?? null}
              empty="Sin cuotas de cierre todavía"
            />
            <EstimateTile
              title="Rentabilidad de los picks con valor"
              estimate={report.valuePicks}
              empty="Sin picks calificados con cuota real y al menos 2 % de valor"
            />
            <EstimateTile
              title="Ventaja sobre el cierre (CLV)"
              estimate={report.clv}
              extra={report.clv ? `mejoran el cierre ${report.clv.beatCloseRate}%` : undefined}
              empty="Sin picks sellados con cuota real y cierre"
            />
          </div>

          <div className="bg-[#1f1d1a] border border-[#38342e] rounded-2xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#38342e]">
              <span className="text-xs font-bold text-white">¿Acierta lo que promete?</span>
              <p className="text-[11px] text-[#b0a798]">
                Barra y primera cifra: aciertos reales. Marca dorada y segunda cifra: lo que predijo el modelo. {report.settled.toLocaleString('es-CO')}{' '}
                picks de {report.matches.toLocaleString('es-CO')} partidos.
              </p>
            </div>
            <div className="p-4 space-y-2">
              {report.calibration.map((bin) => (
                <div key={bin.from} className="flex items-center gap-3 text-[11px] font-mono tabular-nums">
                  <span className="w-16 shrink-0 text-[#b0a798]">
                    {bin.from}–{bin.to}%
                  </span>
                  <div className="relative flex-1 h-3 rounded bg-[#141311]">
                    <div className="h-full rounded bg-[#58a6ff]" style={{ width: `${bin.actual}%` }} />
                    <div className="absolute -top-0.5 h-4 w-0.5 bg-[#e2b95f]" style={{ left: `${bin.predicted}%` }} />
                  </div>
                  <span className="w-32 sm:w-40 shrink-0 text-right text-white">
                    {bin.actual}% / {bin.predicted}% <span className="text-[#b0a798]">({bin.picks})</span>
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-[#1f1d1a] border border-[#38342e] rounded-2xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#38342e]">
              <span className="text-xs font-bold text-white">Resultado por mercado</span>
              <p className="text-[11px] text-[#b0a798]">
                Ambos anotan, córners y tarjetas no tienen cierre en ESPN: solo se mide si aciertan lo que prometen.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-[#141311] text-[#b0a798] text-[11px]">
                  <tr>
                    <th className="px-3 py-2">Mercado</th>
                    <th className="px-3 py-2 text-right">Picks</th>
                    <th className="px-3 py-2 text-right">Acierto</th>
                    <th className="px-3 py-2 text-right">Modelo</th>
                    <th className="px-3 py-2 text-right">Desvío</th>
                    <th className="px-3 py-2 text-right">Brier</th>
                    <th className="px-3 py-2 text-right">Con cierre</th>
                    <th className="px-3 py-2 text-right">Brier modelo / mercado</th>
                    <th className="px-3 py-2 text-right">Rentab. al cierre</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#38342e]/60 font-mono text-[11px] tabular-nums">
                  {report.markets.map(({ market, summary, skillVsBaseRate, vsClose: close }) => (
                    <tr key={market} className="hover:bg-[#141311]/60">
                      <td className="px-3 py-1.5 text-white font-sans font-semibold whitespace-nowrap">{marketLabel(market)}</td>
                      <td className="px-3 py-1.5 text-right text-[#b0a798]">{summary.sampleSize}</td>
                      <td className="px-3 py-1.5 text-right text-white">{summary.hitRate}%</td>
                      <td className="px-3 py-1.5 text-right text-[#b0a798]">{summary.avgPredictedProb}%</td>
                      <td className="px-3 py-1.5 text-right text-white">{signed(summary.calibrationError ?? 0)} pp</td>
                      <td
                        className="px-3 py-1.5 text-right text-white"
                        title={
                          skillVsBaseRate === null
                            ? undefined
                            : `Mejora frente a decir siempre la media del mercado: ${signed(skillVsBaseRate * 100)}%`
                        }
                      >
                        {summary.brierScore?.toFixed(4)}
                      </td>
                      <td className="px-3 py-1.5 text-right text-[#b0a798]">{close?.picks ?? 0}</td>
                      <td className={`px-3 py-1.5 text-right ${estimateColor(close?.advantage)}`}>
                        {close ? `${close.modelBrier.toFixed(4)} / ${close.marketBrier.toFixed(4)}` : '—'}
                      </td>
                      <td
                        className={`px-3 py-1.5 text-right ${estimateColor(close?.roiAtClose)}`}
                        title={
                          close?.roiAtClose && close.roiAtClose.low !== null && close.roiAtClose.high !== null
                            ? `Entre ${signed(close.roiAtClose.low)}% y ${signed(close.roiAtClose.high)}%`
                            : undefined
                        }
                      >
                        {close?.roiAtClose ? `${signed(close.roiAtClose.mean)}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {report.excluded.duplicatedBtts + report.excluded.afterKickoff > 0 && (
            <p className="text-[11px] text-[#b0a798] px-1">
              Fuera del cálculo: {report.excluded.duplicatedBtts} picks de «Ambos anotan» guardados con el lado contrario y{' '}
              {report.excluded.afterKickoff} registrados con el partido ya empezado.
            </p>
          )}
        </>
      )}

      {showDetail && (
      <div className="bg-[#1f1d1a] border border-[#38342e] rounded-2xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#38342e] flex items-center justify-between">
          <span className="text-xs font-bold text-white">Últimos picks registrados</span>
          <div className="flex items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'settled' | 'pending' | 'all')}
              className="px-2.5 py-1.5 rounded-xl bg-[#141311] border border-[#38342e] text-xs font-mono text-white focus:outline-none focus:border-[#e2b95f]"
              aria-label="Estado de predicciones"
            >
              <option value="settled">Calificados</option>
              <option value="pending">Pendientes</option>
              <option value="all">Todos</option>
            </select>

            <select
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className="px-2.5 py-1.5 rounded-xl bg-[#141311] border border-[#38342e] text-xs font-mono text-white focus:outline-none focus:border-[#e2b95f]"
              aria-label="Cantidad de picks"
            >
              <option value={50}>Últimos 50</option>
              <option value={100}>Últimos 100</option>
              <option value={250}>Últimos 250</option>
              <option value={500}>Últimos 500</option>
            </select>
          </div>
        </div>

        {isLoading ? (
          <div className="py-10 text-center">
            <RefreshCw className="w-5 h-5 text-[#e2b95f] animate-spin mx-auto mb-2" />
            <p className="text-xs text-[#b0a798]">Consultando model_predictions...</p>
          </div>
        ) : rows.length === 0 ? (
          <div className="py-10 px-4 text-center text-xs text-[#b0a798]">
            Aún no hay predicciones en <span className="font-mono text-white">model_predictions</span>.
            Ejecuta <span className="font-mono text-[#e2b95f]">sql/model_predictions.sql</span> en Supabase y abre la cartelera pre-partido.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#141311] text-[#b0a798] font-mono text-[10px] uppercase sticky top-0">
                <tr>
                  <th className="px-3 py-2">Partido</th>
                  <th className="px-3 py-2">Mercado</th>
                  <th className="px-3 py-2 text-right">Modelo</th>
                  <th className="px-3 py-2 text-right">Cuota pick</th>
                  <th className="px-3 py-2 text-right">Cuota cierre</th>
                  <th className="px-3 py-2 text-center">Resultado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#38342e]/60 font-mono text-[11px]">
                {rows.map((r, idx) => (
                  <tr key={`${r.match_id}_${r.market}_${idx}`} className="hover:bg-[#141311]/60">
                    <td className="px-3 py-2 text-[#b0a798]">{r.match_id}</td>
                    <td className="px-3 py-2 text-white font-sans font-semibold whitespace-nowrap">{marketLabel(r.market)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-[#e2b95f]">
                      {(Number(r.predicted_probability) * 100).toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-white">
                      @{Number(r.odds_at_pick).toFixed(2)}
                      {!r.odds_is_real && <span className="text-[#b0a798]"> justa</span>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-[#b0a798]">
                      {r.close_source === 'espn_close' && r.odds_at_close ? `@${Number(r.odds_at_close).toFixed(2)}` : '—'}
                    </td>
                    <td className="px-3 py-2 text-center">
                      {r.actual_result === 1 ? (
                        <span className="text-[#94c096] font-bold">Ganado</span>
                      ) : r.actual_result === 0 ? (
                        <span className="text-rose-400 font-bold">Perdido</span>
                      ) : (
                        <span className="text-[#b0a798]">Pendiente</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}
    </div>
  );
};
