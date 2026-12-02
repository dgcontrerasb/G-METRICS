import React, { useState, useEffect, useMemo } from 'react';
import {
  ShieldCheck,
  Check,
  X,
  Calendar,
  Filter,
  BarChart2,
  Lock,
  ChevronRight,
  ChevronDown,
  Search,
  Loader2
} from 'lucide-react';
import {
  useHistoricalAudit,
  AuditPickItem,
  WeeklyAuditSummary
} from '../services/historicalAuditService';

interface HistoricalAuditViewProps {
  onSelectAuditPick?: (pick: AuditPickItem) => void;
  loadingPickId?: string | null;
}

function extractCompactScore(officialResult: string): string {
  const match = officialResult.match(/\d+\s*-\s*\d+/);
  return match ? match[0].replace(/\s+/g, ' ') : officialResult;
}

export const HistoricalAuditView: React.FC<HistoricalAuditViewProps> = ({
  onSelectAuditPick,
  loadingPickId = null
}) => {
  const auditData = useHistoricalAudit(true);
  const [selectedWeekNo, setSelectedWeekNo] = useState<number>(() => {
    return auditData.weeks[0]?.weekNo || 45;
  });
  const [sportFilter, setSportFilter] = useState<'ALL' | 'SOCCER' | 'NBA'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [visibleCount, setVisibleCount] = useState<number>(24);
  const [showMarketBreakdown, setShowMarketBreakdown] = useState<boolean>(false);

  useEffect(() => {
    setVisibleCount(24);
  }, [selectedWeekNo, sportFilter, searchQuery]);

  const currentWeek: WeeklyAuditSummary = useMemo(() => {
    return (
      auditData.weeks.find((w) => w.weekNo === selectedWeekNo) ||
      auditData.weeks[0]
    );
  }, [auditData, selectedWeekNo]);

  const filteredPicks: AuditPickItem[] = useMemo(() => {
    if (!currentWeek?.picks) return [];
    let list = currentWeek.picks;
    if (sportFilter !== 'ALL') {
      list = list.filter((p) => p.sport === sportFilter);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(
        (p) =>
          p.match.toLowerCase().includes(q) ||
          p.league.toLowerCase().includes(q) ||
          p.pick.toLowerCase().includes(q) ||
          p.market.toLowerCase().includes(q)
      );
    }
    return list;
  }, [currentWeek, sportFilter, searchQuery]);

  return (
    <div className="space-y-4 text-[var(--text-primary)]">
      {/* ================= 1. FRANJA EDITORIAL GLOBAL (CERO CAJAS ANIDADAS) ================= */}
      <div className="pb-3.5 border-b border-[var(--border-subtle)] space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-3 flex-wrap">
            <span className="text-3xl sm:text-4xl font-black font-mono tabular-nums tracking-tight text-[#00ff66]">
              {auditData.globalAccuracy}%
            </span>
            <span className="text-xs font-semibold text-[var(--text-muted)]">
              Efectividad Global Verificada · Pick #1 Estelar
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-[var(--text-muted)]">
            <span>
              <strong className="text-[var(--text-primary)] font-bold">
                {auditData.totalPicksWon}/{auditData.totalPicksAudited}
              </strong>{' '}
              aciertos
            </span>
            <span>
              ROI{' '}
              <strong className="text-[#00ff66] font-bold">+{auditData.accumulatedROI}%</strong>
            </span>
            <span>
              Racha{' '}
              <strong className="text-[var(--text-primary)] font-bold">
                {auditData.maxConsecutiveStreak}
              </strong>
            </span>
            <span>
              Cuota{' '}
              <strong className="text-[#d9b114] font-bold">
                @{auditData.avgWinningOdd.toFixed(2)}
              </strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#00ff66] shrink-0" />
            <span>1 Partido = 1 Veredicto sellado pre-partido · Cero ediciones retroactivas</span>
          </span>
          <button
            type="button"
            onClick={() => setShowMarketBreakdown((prev) => !prev)}
            className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-[#d9b114] hover:underline cursor-pointer"
          >
            <span>{showMarketBreakdown ? 'Ocultar por mercado' : 'Ver por mercado'}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${showMarketBreakdown ? 'rotate-180' : ''}`}
            />
          </button>
        </div>

        {/* Desglose por mercado plegable (líneas limpias 1px, sin 6 sub-cajas) */}
        {showMarketBreakdown && (
          <div className="pt-2.5 border-t border-[var(--border-hairline)] grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
            {auditData.marketAccuracy.map((m, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-3 py-1 border-b border-[var(--border-hairline)] text-xs"
              >
                <span className="font-semibold text-[var(--text-primary)] truncate">
                  {m.icon} {m.market}
                </span>
                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="w-16 h-1 rounded-full bg-[var(--border-hairline)] overflow-hidden">
                    <div
                      className="bg-[#00e676] h-full rounded-full"
                      style={{ width: `${m.accuracy}%` }}
                    />
                  </div>
                  <span className="font-mono tabular-nums font-bold text-[#00ff66] w-10 text-right">
                    {m.accuracy}%
                  </span>
                  <span className="font-mono tabular-nums text-[10px] text-[var(--text-dim)] w-10 text-right">
                    ({m.samples})
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ================= 3. SELECTOR DE SEMANA Y FILTROS INTERACTIVOS ================= */}
      <div className="space-y-2 pt-1">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          {/* Selector de Semanas */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 scrollbar-none">
            {auditData.weeks.map((w) => {
              const isSelected = w.weekNo === selectedWeekNo;
              return (
                <button
                  key={w.weekNo}
                  type="button"
                  onClick={() => setSelectedWeekNo(w.weekNo)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap border shrink-0 ${
                    isSelected
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300 shadow-[0_0_15px_rgba(16,185,129,0.25)]'
                      : 'bg-[#161b22] border-[#30363d] text-[#8b949e] hover:text-white hover:border-[#8b949e]'
                  }`}
                >
                  <Calendar className="w-3 h-3" />
                  <span>{w.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[9px] font-mono font-black ${
                      isSelected
                        ? 'bg-emerald-400 text-black'
                        : 'bg-[#0b0e14] text-[#00ff66] border border-[#30363d]'
                    }`}
                  >
                    {w.accuracyRate}%
                  </span>
                </button>
              );
            })}
          </div>

          {/* Filtro por Deporte */}
          <div className="flex items-center gap-1 p-0.5 rounded-xl bg-[#161b22] border border-[#30363d] shrink-0 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setSportFilter('ALL')}
              className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition-colors cursor-pointer ${
                sportFilter === 'ALL' ? 'bg-[#0b0e14] text-white shadow-xs' : 'text-[#8b949e] hover:text-white'
              }`}
            >
              Todos ({currentWeek.picks.length})
            </button>
            <button
              type="button"
              onClick={() => setSportFilter('SOCCER')}
              className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition-colors cursor-pointer flex items-center gap-1 ${
                sportFilter === 'SOCCER' ? 'bg-[#0b0e14] text-white shadow-xs' : 'text-[#8b949e] hover:text-white'
              }`}
            >
              <span>⚽ Fútbol</span>
            </button>
            <button
              type="button"
              onClick={() => setSportFilter('NBA')}
              className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition-colors cursor-pointer flex items-center gap-1 ${
                sportFilter === 'NBA' ? 'bg-[#0b0e14] text-white shadow-xs' : 'text-[#8b949e] hover:text-white'
              }`}
            >
              <span>🏀 NBA</span>
            </button>
          </div>
        </div>

        {/* Buscador de Eventos */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#8b949e]" />
          <input
            type="text"
            placeholder="Buscar por equipo, torneo, mercado o selección..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-[#161b22] border border-[#30363d] rounded-xl py-1.5 pl-8 pr-3 text-xs text-white placeholder-[#8b949e] focus:outline-none focus:border-emerald-400 font-medium"
          />
        </div>
      </div>

      {/* ================= 4. BITÁCORA DE PICKS AUDITADOS ================= */}
      <div className="space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-[11px] text-[#8b949e] px-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span>
              Mostrando <b>{filteredPicks.length}</b> de <b>{currentWeek.picks.length}</b> picks de la {currentWeek.label}
            </span>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[10px] font-mono font-bold">
              <span className="relative flex h-1.5 w-1.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500" />
              </span>
              <span>Actualizado en vivo</span>
            </span>
          </div>
          <span className="font-mono text-[#00ff66] font-bold">
            {currentWeek.wonPicks} Acertados · {currentWeek.totalPicks - currentWeek.wonPicks} Fallados
          </span>
        </div>

        {/* Micro-indicación interactiva */}
        <div className="flex items-center justify-between gap-2 px-1 pt-0.5 text-[11px] text-[#8b949e]">
          <span className="inline-flex items-center gap-1.5">
            <BarChart2 className="w-3.5 h-3.5 text-[#d9b114] shrink-0" />
            <span>Toca cualquier partido para ver estadísticas completas, minuto a minuto y picks.</span>
          </span>
        </div>

        {/* Listado limpio sin cajas (formato ledger interactivo) */}
        <div className="border-y border-[#30363d]/70 divide-y divide-[#30363d]/45">
          {filteredPicks.slice(0, visibleCount).map((pick) => {
            const isWon = pick.status === 'WON';
            const isLoadingRow = loadingPickId === pick.id;
            const compactScore = extractCompactScore(pick.officialResult);

            return (
              <button
                key={pick.id}
                type="button"
                onClick={() => onSelectAuditPick?.(pick)}
                disabled={isLoadingRow}
                className="group w-full text-left py-2.5 sm:py-3 px-2 sm:px-3 flex items-center gap-2.5 sm:gap-3.5 hover:bg-[#161b22]/85 transition-colors cursor-pointer content-visibility-auto disabled:opacity-70"
              >
                {/* Check verde o X roja */}
                <span
                  aria-label={isWon ? 'Pick acertado' : 'Pick no cumplido'}
                  title={isWon ? 'Pick acertado' : 'Pick no cumplido'}
                  className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full flex items-center justify-center shrink-0 border ${
                    isWon
                      ? 'bg-[#00ff66]/10 border-[#00ff66]/45 text-[#00ff66]'
                      : 'bg-rose-500/10 border-rose-500/45 text-rose-400'
                  }`}
                >
                  {isWon ? (
                    <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4" strokeWidth={2.8} />
                  ) : (
                    <X className="w-3.5 h-3.5 sm:w-4 sm:h-4" strokeWidth={2.8} />
                  )}
                </span>

                {/* Contenido central: Liga/Fecha + Duelo + Pick */}
                <div className="min-w-0 flex-1">
                  {/* Línea superior: deporte · liga · fecha */}
                  <div className="flex items-center gap-1.5 text-[10px] text-[#8b949e] mb-0.5 truncate">
                    <span className="shrink-0">{pick.sport === 'NBA' ? '🏀' : '⚽'}</span>
                    <span className="font-semibold text-slate-300 truncate">{pick.league}</span>
                    <span className="text-[#30363d]">·</span>
                    <span className="font-mono shrink-0">{pick.date}</span>
                  </div>

                  {/* Línea principal: Equipos + Marcador */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                      {pick.homeLogo ? (
                        <img
                          src={pick.homeLogo}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          className="w-4 h-4 sm:w-5 sm:h-5 object-contain shrink-0"
                        />
                      ) : null}
                      <span className="font-bold text-xs sm:text-[13.5px] text-white group-hover:text-[#d9b114] transition-colors truncate">
                        {pick.match}
                      </span>
                      {pick.awayLogo ? (
                        <img
                          src={pick.awayLogo}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          className="w-4 h-4 sm:w-5 sm:h-5 object-contain shrink-0"
                        />
                      ) : null}
                    </div>

                    <span
                      className={`font-mono font-black text-xs sm:text-sm tabular-nums shrink-0 ${
                        isWon ? 'text-white' : 'text-slate-300'
                      }`}
                    >
                      {compactScore}
                    </span>
                  </div>

                  {/* Línea inferior: Pick #1 + cuota + certeza */}
                  <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-0.5 text-[10.5px] sm:text-[11px]">
                    <span className="text-[#8b949e] truncate max-w-[230px] sm:max-w-none">
                      <span className="text-slate-400 font-semibold">Pick #1:</span>{' '}
                      <span className="text-slate-200 font-medium">{pick.pick}</span>
                    </span>
                    <span className="font-mono font-bold text-[#d9b114]">@{pick.odd.toFixed(2)}</span>
                    <span className="font-mono text-[10px] text-[#00ff66]/90">
                      {pick.certainty}%
                    </span>
                  </div>
                </div>

                {/* Indicador interactivo de estadísticas */}
                <div className="shrink-0 flex items-center gap-1 text-[10.5px] font-semibold text-[#8b949e] group-hover:text-[#d9b114] transition-colors pl-1">
                  {isLoadingRow ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#d9b114]" />
                  ) : (
                    <>
                      <span className="hidden sm:inline font-mono text-[10px] uppercase tracking-wider">
                        Stats
                      </span>
                      <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {filteredPicks.length > visibleCount && (
          <div className="pt-2 flex justify-center">
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => prev + 24)}
              className="px-4 py-2 rounded-xl bg-[#161b22] hover:bg-[#1c2129] border border-[#30363d] hover:border-[#d9b114]/60 text-xs font-semibold text-white transition-colors cursor-pointer font-mono"
            >
              Cargar 24 partidos más ({filteredPicks.length - visibleCount} restantes)
            </button>
          </div>
        )}
      </div>

      {/* ================= 5. GARANTÍA METODOLÓGICA & COMPROMISO ================= */}
      <div className="p-3.5 rounded-2xl bg-[#0b0e14] border border-[#30363d] flex items-start gap-3 text-[11px] text-[#8b949e] leading-relaxed">
        <Lock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        <div>
          <span className="font-extrabold text-white block mb-0.5">
            Protocolo de Inmutabilidad Cuantitativa:
          </span>
          Todos los pronósticos y métricas de gol esperado (+EV) quedan registrados y congelados 15
          minutos antes del inicio reglamentario de cada partido. Las cuotas mostradas corresponden al
          consenso oficial de mercado al momento del sellado. No se publican pronósticos post-hoc ni
          se ocultan selecciones no cumplidas.
        </div>
      </div>
    </div>
  );
};
