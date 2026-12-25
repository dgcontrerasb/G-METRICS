import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { RefreshCw, Activity, TrendingUp, Target, Database, CheckCircle2 } from 'lucide-react';
import {
  ModelPredictionRecord,
  BrierScoreSummary,
  CLVSummary,
  calculateBrierScore
} from '../../services/backtesting';

interface AdminBacktestingTabProps {
  buildAdminHeaders: (pin?: string, includeJson?: boolean, idempotent?: boolean) => Record<string, string>;
}

interface BacktestingApiResponse {
  success: boolean;
  total: number;
  settledTotal?: number;
  pendingTotal?: number;
  status?: 'settled' | 'pending' | 'all';
  limit: number;
  brier: BrierScoreSummary;
  clv: CLVSummary;
  predictions: ModelPredictionRecord[];
  error?: string;
}

export const AdminBacktestingTab: React.FC<AdminBacktestingTabProps> = ({ buildAdminHeaders }) => {
  const [limit, setLimit] = useState<number>(100);
  const [statusFilter, setStatusFilter] = useState<'settled' | 'pending' | 'all'>('settled');
  const [data, setData] = useState<BacktestingApiResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSettling, setIsSettling] = useState<boolean>(false);
  const [settleInfo, setSettleInfo] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadSummary = useCallback(async (n: number, status: 'settled' | 'pending' | 'all') => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/admin/backtesting/summary?limit=${n}&status=${status}`, {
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
        if (json.clvBackfilled > 0) extras.push(`${json.clvBackfilled} CLV`);
        if (json.purgedStalePending > 0) extras.push(`${json.purgedStalePending} pendientes >14d limpiados`);
        if (json.autoSeal && (json.autoSeal.parlaysSealed > 0 || json.autoSeal.singlesSealed > 0)) {
          extras.push(`sellado hoy: ${json.autoSeal.parlaysSealed} parlays / ${json.autoSeal.singlesSealed} singles`);
        }
        setSettleInfo(
          `Liquidación completada: ${json.settled ?? 0} calificados de ${json.pendingChecked ?? 0} pendientes revisados${extras.length ? ` · ${extras.join(' · ')}` : ''}.`
        );
        await loadSummary(limit, statusFilter);
      }
    } catch {
      setErrorMsg('Error de red al liquidar partidos terminados.');
    } finally {
      setIsSettling(false);
    }
  }, [buildAdminHeaders, limit, statusFilter, loadSummary]);

  useEffect(() => {
    void loadSummary(limit, statusFilter);
  }, [limit, statusFilter, loadSummary]);

  const brier = data?.brier;
  const clv = data?.clv;
  const rows = data?.predictions || [];

  const marketBreakdown = useMemo(() => {
    const groups = new Map<string, ModelPredictionRecord[]>();
    for (const r of rows) {
      if (r.actual_result !== 0 && r.actual_result !== 1) continue;
      const raw = String(r.market || '').toLowerCase();
      const key = raw.startsWith('corners_')
        ? 'corners_*'
        : raw.startsWith('cards_')
        ? 'cards_*'
        : raw.startsWith('nba_over_')
        ? 'nba_over_*'
        : raw.startsWith('nba_under_')
        ? 'nba_under_*'
        : raw;
      const list = groups.get(key) || [];
      list.push(r);
      groups.set(key, list);
    }
    return Array.from(groups.entries())
      .map(([market, list]) => ({
        market,
        summary: calculateBrierScore(list)
      }))
      .filter((item) => item.summary.sampleSize > 0)
      .sort((a, b) => b.summary.sampleSize - a.summary.sampleSize);
  }, [rows]);

  const brierColor =
    brier?.brierScore === null || brier?.brierScore === undefined
      ? 'text-[#8b949e]'
      : brier.brierScore <= 0.2
      ? 'text-[#00ff66]'
      : brier.brierScore <= 0.25
      ? 'text-[#d9b114]'
      : 'text-rose-400';

  const clvColor =
    clv?.avgClvPercent === null || clv?.avgClvPercent === undefined
      ? 'text-[#8b949e]'
      : clv.avgClvPercent > 0
      ? 'text-[#00ff66]'
      : 'text-rose-400';

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="bg-[#161b22] border border-[#30363d] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#d9b114]" />
            <span>Backtesting &amp; Calibración (Brier Score · CLV)</span>
          </h3>
          <p className="text-[11px] text-[#8b949e] mt-0.5">
            Fuente: tabla <span className="font-mono text-white">model_predictions</span> (RLS estricto{' '}
            <span className="font-mono">service_role</span>).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'settled' | 'pending' | 'all')}
            className="px-2.5 py-1.5 rounded-xl bg-[#0b0e14] border border-[#30363d] text-xs font-mono text-white focus:outline-none focus:border-[#d9b114]"
            aria-label="Estado de predicciones"
          >
            <option value="settled">Calificados</option>
            <option value="pending">Pendientes</option>
            <option value="all">Todos</option>
          </select>

          <select
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            className="px-2.5 py-1.5 rounded-xl bg-[#0b0e14] border border-[#30363d] text-xs font-mono text-white focus:outline-none focus:border-[#d9b114]"
            aria-label="Cantidad de picks"
          >
            <option value={50}>Últimos 50</option>
            <option value={100}>Últimos 100</option>
            <option value={250}>Últimos 250</option>
            <option value={500}>Últimos 500</option>
          </select>

          <button
            type="button"
            onClick={() => void handleSettleNow()}
            disabled={isSettling || isLoading}
            className="px-3 py-1.5 rounded-xl bg-[#00ff66]/10 hover:bg-[#00ff66]/20 border border-[#00ff66]/30 text-xs font-semibold text-[#00ff66] flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            <CheckCircle2 className={`w-3.5 h-3.5 ${isSettling ? 'animate-pulse' : ''}`} />
            <span>{isSettling ? 'Liquidando...' : 'Liquidar ahora'}</span>
          </button>

          <button
            type="button"
            onClick={() => void loadSummary(limit, statusFilter)}
            disabled={isLoading || isSettling}
            className="px-3 py-1.5 rounded-xl bg-[#0b0e14] hover:bg-[#21262d] border border-[#30363d] text-xs font-semibold text-white flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#d9b114] ${isLoading ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      {settleInfo && (
        <div className="p-3 rounded-xl bg-[#00ff66]/10 border border-[#00ff66]/30 text-xs text-[#00ff66]">
          {settleInfo}
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* KPI Bento Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-[#161b22] border border-[#30363d] rounded-2xl p-4">
          <div className="flex items-center justify-between text-[11px] text-[#8b949e] mb-1">
            <span className="uppercase tracking-wider font-semibold">Brier Score</span>
            <Target className="w-4 h-4 text-[#d9b114]" />
          </div>
          <div className={`text-2xl font-mono font-black tabular-nums ${brierColor}`}>
            {brier?.brierScore !== null && brier?.brierScore !== undefined
              ? brier.brierScore.toFixed(4)
              : '—'}
          </div>
          <p className="text-[11px] text-[#8b949e] mt-1 font-mono">
            {brier && brier.sampleSize > 0
              ? `n=${brier.sampleSize} · Hit ${brier.hitRate}% vs Mod ${brier.avgPredictedProb}%`
              : 'Sin picks liquidados aún (actual_result)'}
          </p>
        </div>

        <div className="bg-[#161b22] border border-[#30363d] rounded-2xl p-4">
          <div className="flex items-center justify-between text-[11px] text-[#8b949e] mb-1">
            <span className="uppercase tracking-wider font-semibold">CLV Promedio</span>
            <TrendingUp className="w-4 h-4 text-[#d9b114]" />
          </div>
          <div className={`text-2xl font-mono font-black tabular-nums ${clvColor}`}>
            {clv?.avgClvPercent !== null && clv?.avgClvPercent !== undefined
              ? `${clv.avgClvPercent >= 0 ? '+' : ''}${clv.avgClvPercent.toFixed(2)}%`
              : '—'}
          </div>
          <p className="text-[11px] text-[#8b949e] mt-1 font-mono">
            {clv && clv.sampleSize > 0
              ? `n=${clv.sampleSize} · Beat Close ${clv.positiveClvRate}%`
              : 'Sin cuotas de cierre aún (odds_at_close)'}
          </p>
        </div>

        <div className="bg-[#161b22] border border-[#30363d] rounded-2xl p-4">
          <div className="flex items-center justify-between text-[11px] text-[#8b949e] mb-1">
            <span className="uppercase tracking-wider font-semibold">Muestra Sellada</span>
            <Database className="w-4 h-4 text-[#d9b114]" />
          </div>
          <div className="text-2xl font-mono font-black tabular-nums text-white">
            {(data?.total ?? 0).toLocaleString('es-CO')}
          </div>
          <p className="text-[11px] text-[#8b949e] mt-1 font-mono">
            {data?.settledTotal !== undefined
              ? `${data.settledTotal.toLocaleString('es-CO')} calificados · ${(data.pendingTotal ?? 0).toLocaleString('es-CO')} pendientes`
              : `Mostrando últimos ${rows.length} registros`}
          </p>
        </div>
      </div>

      {/* Calibration Breakdown by Market */}
      {marketBreakdown.length > 0 && (
        <div className="bg-[#161b22] border border-[#30363d] rounded-2xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#30363d] flex items-center justify-between">
            <span className="text-xs font-bold text-white">Calibración por Mercado (Muestra Actual)</span>
            <span className="text-[10px] font-mono text-[#8b949e]">Meta: Brier ≤ 0.20 · Error ≈ 0 pp</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#0b0e14] text-[#8b949e] font-mono text-[10px] uppercase">
                <tr>
                  <th className="px-3 py-2">Mercado</th>
                  <th className="px-3 py-2 text-right">n</th>
                  <th className="px-3 py-2 text-right">Hit Real</th>
                  <th className="px-3 py-2 text-right">Prob. Mod</th>
                  <th className="px-3 py-2 text-right">Error (pp)</th>
                  <th className="px-3 py-2 text-right">Brier</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30363d]/60 font-mono text-[11px]">
                {marketBreakdown.map(({ market, summary }) => {
                  const err = summary.calibrationError ?? 0;
                  const bs = summary.brierScore ?? 0;
                  const errCls =
                    Math.abs(err) <= 4
                      ? 'text-[#00ff66]'
                      : Math.abs(err) <= 8
                      ? 'text-[#d9b114]'
                      : 'text-rose-400';
                  const bsCls = bs <= 0.2 ? 'text-[#00ff66]' : bs <= 0.24 ? 'text-[#d9b114]' : 'text-rose-400';
                  return (
                    <tr key={market} className="hover:bg-[#0b0e14]/60">
                      <td className="px-3 py-1.5 text-white font-semibold">{market}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-[#8b949e]">{summary.sampleSize}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-white">{summary.hitRate}%</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-[#8b949e]">{summary.avgPredictedProb}%</td>
                      <td className={`px-3 py-1.5 text-right tabular-nums font-bold ${errCls}`}>
                        {err >= 0 ? `+${err}` : err} pp
                      </td>
                      <td className={`px-3 py-1.5 text-right tabular-nums font-bold ${bsCls}`}>
                        {bs.toFixed(4)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Recent Predictions Table */}
      <div className="bg-[#161b22] border border-[#30363d] rounded-2xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#30363d] flex items-center justify-between">
          <span className="text-xs font-bold text-white">Últimas Predicciones Registradas</span>
          <span className="text-[10px] font-mono text-[#8b949e]">Insert-only · Pre-partido</span>
        </div>

        {isLoading ? (
          <div className="py-10 text-center">
            <RefreshCw className="w-5 h-5 text-[#d9b114] animate-spin mx-auto mb-2" />
            <p className="text-xs text-[#8b949e]">Consultando model_predictions...</p>
          </div>
        ) : rows.length === 0 ? (
          <div className="py-10 px-4 text-center text-xs text-[#8b949e]">
            Aún no hay predicciones en <span className="font-mono text-white">model_predictions</span>.
            Ejecuta <span className="font-mono text-[#d9b114]">sql/model_predictions.sql</span> en Supabase y abre la cartelera pre-partido.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#0b0e14] text-[#8b949e] font-mono text-[10px] uppercase sticky top-0">
                <tr>
                  <th className="px-3 py-2">Match ID</th>
                  <th className="px-3 py-2">Mercado</th>
                  <th className="px-3 py-2 text-right">Prob. Mod</th>
                  <th className="px-3 py-2 text-right">Cuota Pick</th>
                  <th className="px-3 py-2 text-right">Cuota Close</th>
                  <th className="px-3 py-2 text-center">Resultado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30363d]/60 font-mono text-[11px]">
                {rows.map((r, idx) => (
                  <tr key={`${r.match_id}_${r.market}_${idx}`} className="hover:bg-[#0b0e14]/60">
                    <td className="px-3 py-2 text-[#8b949e]">{r.match_id}</td>
                    <td className="px-3 py-2 text-white font-semibold">{r.market}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-[#d9b114]">
                      {(Number(r.predicted_probability) * 100).toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-white">
                      @{Number(r.odds_at_pick).toFixed(2)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-[#8b949e]">
                      {r.odds_at_close ? `@${Number(r.odds_at_close).toFixed(2)}` : '—'}
                    </td>
                    <td className="px-3 py-2 text-center">
                      {r.actual_result === 1 ? (
                        <span className="text-[#00ff66] font-bold">WON (1)</span>
                      ) : r.actual_result === 0 ? (
                        <span className="text-rose-400 font-bold">LOST (0)</span>
                      ) : (
                        <span className="text-[#8b949e]">PENDING</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
