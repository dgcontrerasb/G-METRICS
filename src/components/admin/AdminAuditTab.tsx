import React, { useState, useEffect } from 'react';
import { RefreshCw, Download, Trash2, Trophy, CheckCircle2, Target } from 'lucide-react';
import {
  AccuracyEvaluatorService,
  OverallAccuracySummary,
  RankingStatItem
} from '../../services/accuracyEvaluatorService';

export const AdminAuditTab: React.FC = () => {
  const [summary, setSummary] = useState<OverallAccuracySummary | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [sportFilter, setSportFilter] = useState<'PRIME_SOCCER' | 'SECONDARY_SOCCER' | 'NBA' | 'ALL'>('PRIME_SOCCER');
  const [confirmResetCycle, setConfirmResetCycle] = useState<boolean>(false);

  useEffect(() => {
    let isMounted = true;
    setIsLoading(true);

    AccuracyEvaluatorService.getRealTimeAuditSummary()
      .then((res) => {
        if (isMounted) {
          setSummary(res);
          setIsLoading(false);
        }
      })
      .catch(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const handleDownloadCsv = () => {
    if (!summary) return;
    const dateStr = new Date().toISOString().split('T')[0];
    const sportName =
      sportFilter === 'PRIME_SOCCER'
        ? 'Futbol_Ligas_Principales'
        : sportFilter === 'SECONDARY_SOCCER'
        ? 'Futbol_Ligas_Secundarias'
        : sportFilter === 'NBA'
        ? 'NBA_Baloncesto'
        : 'Consolidado_Global';
    AccuracyEvaluatorService.exportToCsvFile(
      summary,
      `Auditoria_Mensual_${sportName}_${dateStr}.csv`,
      sportFilter
    );
  };

  const handleResetMonthlyCycle = async () => {
    AccuracyEvaluatorService.resetMonthlyCycle();
    try {
      await fetch('/api/admin/pick-ledger/purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxDays: 30 })
      });
    } catch {
      // ignore
    }
    setConfirmResetCycle(false);
    setIsLoading(true);
    AccuracyEvaluatorService.getRealTimeAuditSummary()
      .then((res) => {
        setSummary(res);
        setIsLoading(false);
      })
      .catch(() => setIsLoading(false));
  };

  if (isLoading || !summary) {
    return (
      <div className="py-12 text-center space-y-2">
        <RefreshCw className="w-7 h-7 text-[#e2b95f] animate-spin mx-auto" />
        <p className="text-xs font-semibold text-[#b0a798]">
          Calculando efectividad real por competición...
        </p>
      </div>
    );
  }

  const activeStats =
    sportFilter === 'PRIME_SOCCER'
      ? summary.primeSoccer
      : sportFilter === 'SECONDARY_SOCCER'
      ? summary.secondarySoccer
      : sportFilter === 'NBA'
      ? summary.nbaBasketball
      : summary.consolidated;

  const allSampleMatches = summary.metricsByCategory.flatMap((c) => c.sampleMatches);
  const filteredMatches = allSampleMatches.filter((rec) => {
    if (sportFilter === 'ALL') return true;
    if (sportFilter === 'PRIME_SOCCER') return rec.sport === 'SOCCER' && rec.leagueTier === 'PRIME';
    if (sportFilter === 'SECONDARY_SOCCER') return rec.sport === 'SOCCER' && rec.leagueTier === 'SECONDARY';
    if (sportFilter === 'NBA') return rec.sport === 'NBA';
    return true;
  });

  // Cálculo aislado de tarjetas de mercado según la pestaña activa
  const filteredCategories = AccuracyEvaluatorService.getFilteredCategories(summary, sportFilter);

  const highConvictionMatches = filteredMatches.filter((rec) => {
    if (rec.status === 'UNVERIFIED') return false;
    const mLow = (rec.marketType || '').toLowerCase();
    const pLow = (rec.predictionLabel || '').toLowerCase();
    if (mLow.includes('doble oportunidad')) return true;
    if (mLow.includes('over 1.5') || pLow.includes('1.5')) return true;
    if (mLow.includes('under 3.5') || pLow.includes('3.5')) return true;
    if (mLow.includes('hándicap') || mLow.includes('spread')) return true;
    if (mLow.includes('córners') && (pLow.includes('7.5') || pLow.includes('8.5'))) return true;
    return false;
  });
  const highConvictionHits = highConvictionMatches.filter((r) => r.isHit).length;
  const highConvictionTotal = highConvictionMatches.length;
  const highConvictionAccuracy =
    highConvictionTotal > 0
      ? Number(((highConvictionHits / highConvictionTotal) * 100).toFixed(1))
      : activeStats.accuracyPercentage;

  // Selección dinámica de los 2 paneles Top 5 según deporte y segmento
  const primaryTop5List: RankingStatItem[] =
    sportFilter === 'NBA'
      ? summary.topNBATeams
      : sportFilter === 'SECONDARY_SOCCER'
      ? summary.topSecondarySoccerLeagues
      : sportFilter === 'PRIME_SOCCER'
      ? summary.topPrimeSoccerLeagues
      : [...summary.topPrimeSoccerLeagues, ...summary.topSecondarySoccerLeagues]
          .sort((a, b) => b.accuracyPercentage - a.accuracyPercentage || b.hits - a.hits)
          .slice(0, 5);

  const secondaryTop5List: RankingStatItem[] =
    sportFilter === 'NBA'
      ? summary.topNBAMarkets
      : sportFilter === 'SECONDARY_SOCCER'
      ? summary.topSecondarySoccerPredictions
      : sportFilter === 'PRIME_SOCCER'
      ? summary.topPrimeSoccerPredictions
      : summary.topAllSoccerPredictions;

  const primaryTop5Title =
    sportFilter === 'NBA'
      ? 'Top 5 Equipos NBA con Más Aciertos'
      : sportFilter === 'SECONDARY_SOCCER'
      ? 'Top 5 Ligas Secundarias con Más Acierto'
      : 'Top 5 Ligas con Mayor Efectividad';

  const secondaryTop5Title =
    sportFilter === 'NBA'
      ? 'Top 5 Mercados & Líneas NBA con Más Acierto'
      : 'Top 5 Pronósticos con Más Acierto en Fútbol';

  const getSegmentHeaderLabel = () => {
    if (sportFilter === 'PRIME_SOCCER') return '⚽ Fútbol · Ligas Principales';
    if (sportFilter === 'SECONDARY_SOCCER') return '🌍 Fútbol · Ligas Secundarias';
    if (sportFilter === 'NBA') return '🏀 Baloncesto · NBA';
    return '🌐 Consolidado Global';
  };

  return (
    <div className="space-y-3.5 font-sans text-white">
      {/* 0. Selector de Segmento */}
      <div className="grid grid-cols-2 sm:grid-cols-4 p-1 bg-[#141311] rounded-xl border border-[#38342e] gap-1 text-center text-xs">
        <button
          type="button"
          onClick={() => setSportFilter('PRIME_SOCCER')}
          className={`py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer font-semibold ${
            sportFilter === 'PRIME_SOCCER'
              ? 'bg-[#1f1d1a] text-[#94c096] border border-[#94c096]/40 shadow-2xs font-bold'
              : 'text-[#b0a798] hover:text-white'
          }`}
        >
          <span>⚽ Principales</span>
        </button>

        <button
          type="button"
          onClick={() => setSportFilter('SECONDARY_SOCCER')}
          className={`py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer font-semibold ${
            sportFilter === 'SECONDARY_SOCCER'
              ? 'bg-[#1f1d1a] text-sky-400 border border-sky-400/40 shadow-2xs font-bold'
              : 'text-[#b0a798] hover:text-white'
          }`}
        >
          <span>🌍 Secundarias</span>
        </button>

        <button
          type="button"
          onClick={() => setSportFilter('NBA')}
          className={`py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer font-semibold ${
            sportFilter === 'NBA'
              ? 'bg-[#1f1d1a] text-[#e2b95f] border border-[#e2b95f]/40 shadow-2xs font-bold'
              : 'text-[#b0a798] hover:text-white'
          }`}
        >
          <span>🏀 Baloncesto</span>
        </button>

        <button
          type="button"
          onClick={() => setSportFilter('ALL')}
          className={`py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer font-semibold ${
            sportFilter === 'ALL'
              ? 'bg-[#1f1d1a] text-white border border-[#38342e] shadow-2xs font-bold'
              : 'text-[#b0a798] hover:text-white'
          }`}
        >
          <span>🌐 Global</span>
        </button>
      </div>

      {/* 1. Resumen Principal y Exportación */}
      <div className="p-4 rounded-2xl bg-[#141311] border border-[#38342e] flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="space-y-1 flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-[#94c096] border border-emerald-500/30">
              {getSegmentHeaderLabel()}
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#1f1d1a] text-[#b0a798] border border-[#38342e]">
              📅 Acta Oficial · Excel Listo para Tabla Dinámica
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            <div className="p-2.5 rounded-xl bg-[#1f1d1a] border border-[#38342e]">
              <span className="text-[10px] font-bold text-[#b0a798] uppercase block">
                Efectividad Global (Toda Cartelera)
              </span>
              <div className="flex items-baseline gap-1.5 mt-0.5">
                <span className="text-base sm:text-lg font-black font-mono text-white">
                  {activeStats.accuracyPercentage}%
                </span>
                <span className="text-[11px] font-medium text-[#b0a798] font-mono">
                  ({activeStats.hits}/{activeStats.evaluatedMatches} verificados)
                </span>
              </div>
              <span className="text-[10px] text-[#b0a798] block mt-0.5">
                Incluye mercados abiertos y alta varianza (+2.5, BTTS).
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold text-[#94c096] uppercase">
                  Filtro Alta Convicción G METRICS
                </span>
                <span className="px-1.5 py-0.2 rounded-full bg-[#94c096]/20 text-[#94c096] border border-[#94c096]/40 font-mono text-[9px] font-bold">
                  ÉLITE &gt; 75%
                </span>
              </div>
              <div className="flex items-baseline gap-1.5 mt-0.5">
                <span className="text-base sm:text-lg font-black font-mono text-[#94c096]">
                  {highConvictionAccuracy}%
                </span>
                <span className="text-[11px] font-medium text-emerald-400 font-mono">
                  ({highConvictionHits}/{highConvictionTotal} aciertos)
                </span>
              </div>
              <span className="text-[10px] text-[#b0a798] block mt-0.5">
                Picks de alta seguridad (1X/X2, Over 1.5, Under 3.5, Córners 7.5+).
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="px-3.5 py-2 rounded-xl bg-[#e2b95f] hover:bg-[#c29e10] text-[#141311] font-bold text-xs transition cursor-pointer flex items-center gap-1.5 shadow-2xs"
            title="Descargar informe oficial de auditoría mensual en formato CSV (.csv)"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Descargar Informe (.csv)</span>
          </button>

          {confirmResetCycle ? (
            <div className="flex items-center gap-1 bg-rose-500/10 border border-rose-500/30 rounded-xl px-2.5 py-1.5 animate-fadeIn">
              <span className="text-[11px] text-rose-400 font-bold">¿Reiniciar mes?</span>
              <button
                type="button"
                onClick={handleResetMonthlyCycle}
                className="px-2 py-0.5 rounded bg-rose-600 text-white text-xs font-bold cursor-pointer"
              >
                Sí
              </button>
              <button
                type="button"
                onClick={() => setConfirmResetCycle(false)}
                className="px-2 py-0.5 rounded bg-[#1f1d1a] text-[#b0a798] hover:text-white border border-[#38342e] text-xs font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmResetCycle(true)}
              className="px-2.5 py-2 rounded-xl bg-[#1f1d1a] hover:bg-rose-500/20 text-[#b0a798] hover:text-rose-400 border border-[#38342e] text-xs font-medium transition cursor-pointer flex items-center gap-1"
              title="Reiniciar ciclo mensual"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Nuevo Mes</span>
            </button>
          )}
        </div>
      </div>

      {/* 1.5 Indicadores Rápidos */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="p-2.5 rounded-xl bg-[#1f1d1a] border border-[#38342e] text-xs">
          <span className="text-[#b0a798] block text-[10px] uppercase font-semibold">Muestras</span>
          <span className="text-base font-bold font-mono text-white">{activeStats.totalMatches}</span>
        </div>

        <div className="p-2.5 rounded-xl bg-[#1f1d1a] border border-[#38342e] text-xs">
          <span className="text-[#94c096] block text-[10px] uppercase font-semibold">Aciertos</span>
          <span className="text-base font-bold font-mono text-[#94c096]">{activeStats.hits}</span>
        </div>

        <div className="p-2.5 rounded-xl bg-[#1f1d1a] border border-[#38342e] text-xs">
          <span className="text-rose-400 block text-[10px] uppercase font-semibold">Fallos</span>
          <span className="text-base font-bold font-mono text-rose-400">{activeStats.misses}</span>
        </div>

        <div className="p-2.5 rounded-xl bg-[#1f1d1a] border border-[#38342e] text-xs">
          <span className="text-[#e2b95f] block text-[10px] uppercase font-semibold">
            {sportFilter === 'SECONDARY_SOCCER' ? 'Sin Acta' : 'Cobertura'}
          </span>
          <span className="text-base font-bold font-mono text-[#e2b95f]">
            {sportFilter === 'SECONDARY_SOCCER' ? `${activeStats.unverifiedCount}` : `${activeStats.coveragePercentage}%`}
          </span>
        </div>
      </div>

      {/* 2. Doble Panel Top 5 (Ligas/Equipos + Pronósticos/Mercados) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Panel Top 5 Izquierdo: Ligas (Fútbol) o Equipos (NBA) */}
        <div className="p-3.5 rounded-2xl bg-[#141311] border border-[#38342e] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-white flex items-center gap-1.5">
              <Trophy className="w-3.5 h-3.5 text-[#e2b95f]" />
              <span>{primaryTop5Title}</span>
            </span>
          </div>

          <div className="space-y-1.5">
            {primaryTop5List.length === 0 ? (
              <p className="text-xs text-[#b0a798] p-2 text-center">Sin registros verificados en este segmento.</p>
            ) : (
              primaryTop5List.map((item, idx) => {
                const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`;
                return (
                  <div
                    key={`${item.name}-${idx}`}
                    className="p-2 rounded-xl bg-[#1f1d1a] border border-[#38342e] flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="w-6 h-6 rounded-lg bg-[#141311] border border-[#38342e] text-white font-mono text-xs font-bold flex items-center justify-center shrink-0">
                        {medal}
                      </span>
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold text-white truncate block">{item.name}</span>
                        <div className="w-full bg-[#141311] h-1.5 rounded-full mt-1 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              item.sport === 'NBA' ? 'bg-[#e2b95f]' : 'bg-[#94c096]'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(10, item.accuracyPercentage))}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 font-mono">
                      <span className="font-bold text-white text-xs">{item.accuracyPercentage}%</span>
                      <span className="text-[10px] text-[#b0a798] block">
                        {item.hits}/{item.evaluatedMatches}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Panel Top 5 Derecho: Pronósticos Más Efectivos (Fútbol) o Mercados NBA (Baloncesto) */}
        <div className="p-3.5 rounded-2xl bg-[#141311] border border-[#38342e] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-white flex items-center gap-1.5">
              <Target className="w-3.5 h-3.5 text-[#94c096]" />
              <span>{secondaryTop5Title}</span>
            </span>
          </div>

          <div className="space-y-1.5">
            {secondaryTop5List.length === 0 ? (
              <p className="text-xs text-[#b0a798] p-2 text-center">Sin pronósticos verificados en este segmento.</p>
            ) : (
              secondaryTop5List.map((item, idx) => {
                const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`;
                return (
                  <div
                    key={`${item.name}-${idx}`}
                    className="p-2 rounded-xl bg-[#1f1d1a] border border-[#38342e] flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="w-6 h-6 rounded-lg bg-[#141311] border border-[#38342e] text-white font-mono text-xs font-bold flex items-center justify-center shrink-0">
                        {medal}
                      </span>
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold text-white truncate block">{item.name}</span>
                        <div className="w-full bg-[#141311] h-1.5 rounded-full mt-1 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              item.sport === 'NBA' ? 'bg-[#e2b95f]' : 'bg-[#94c096]'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(10, item.accuracyPercentage))}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 font-mono">
                      <span className="font-bold text-white text-xs">{item.accuracyPercentage}%</span>
                      <span className="text-[10px] text-[#b0a798] block">
                        {item.hits}/{item.evaluatedMatches}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* 3. Efectividad por Mercado (Aislada por Segmento) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {filteredCategories.map((m) => (
          <div
            key={m.id}
            className="p-3 rounded-xl bg-[#141311] border border-[#38342e] space-y-1.5"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-white">{m.categoryLabel}</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-[#94c096] border border-emerald-500/30">
                {m.accuracyPercentage}%
              </span>
            </div>
            <div className="w-full bg-[#1f1d1a] h-1.5 rounded-full overflow-hidden">
              <div
                className="h-full rounded-full bg-[#94c096]"
                style={{ width: `${m.accuracyPercentage}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono text-[#b0a798]">
              <span>Evaluados: {m.evaluatedMatches}</span>
              <span className="text-[#94c096] font-semibold">✓ {m.hits}</span>
              <span className="text-rose-400">✕ {m.misses}</span>
            </div>
          </div>
        ))}
      </div>

      {/* 4. Tabla Detallada de Partidos Evaluados */}
      <div className="p-3 rounded-2xl bg-[#141311] border border-[#38342e] space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-white flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#94c096]" />
            <span>Historial Verificado ({filteredMatches.length})</span>
          </span>
          <span className="text-[10px] text-[#b0a798] font-mono">{summary.lastUpdated}</span>
        </div>

        <div className="overflow-x-auto bg-[#1f1d1a] rounded-xl border border-[#38342e]">
          <table className="w-full text-left text-xs font-mono">
            <thead>
              <tr className="border-b border-[#38342e] bg-[#141311] text-[#b0a798] text-[10px] uppercase">
                <th className="py-2 px-2.5">Partido</th>
                <th className="py-2 px-2">Mercado</th>
                <th className="py-2 px-2">Pronóstico</th>
                <th className="py-2 px-2">Real</th>
                <th className="py-2 px-2.5 text-right">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#38342e] text-white">
              {filteredMatches.map((rec, i) => (
                <tr key={`${rec.fixtureId}-${i}`} className="hover:bg-[#2c2925] transition-colors">
                  <td className="py-2 px-2.5 font-sans font-semibold text-white">
                    <div>{rec.matchTitle}</div>
                    <span className="text-[10px] text-[#b0a798] font-normal block">{rec.leagueName}</span>
                  </td>
                  <td className="py-2 px-2 text-[#b0a798] text-[11px]">{rec.marketType}</td>
                  <td className="py-2 px-2 text-white font-semibold text-[11px]">{rec.predictionLabel}</td>
                  <td className="py-2 px-2 text-[#b0a798] text-[11px]">{rec.actualResult}</td>
                  <td className="py-2 px-2.5 text-right">
                    {rec.status === 'UNVERIFIED' ? (
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-amber-500/15 text-[#e2b95f] border border-amber-500/30">
                        ANULADO
                      </span>
                    ) : rec.isHit ? (
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-emerald-500/15 text-[#94c096] border border-emerald-500/30">
                        ✓ ACIERTO
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-rose-500/15 text-rose-400 border border-rose-500/30">
                        ✕ FALLO
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
