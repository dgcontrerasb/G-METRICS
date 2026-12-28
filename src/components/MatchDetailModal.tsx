import { formatFavoriteSpread, priceSelection } from '../services/math/pickPricing';
import React, { useState, useEffect } from 'react';
import { MatchFixture, MatchAnalysis, NBAMatchFixture, NBAAnalysis } from '../types';
import { getNBADidacticAdvice } from '../services/didacticService';
import {
  X,
  Sparkles,
  Clock,
  Check,
  Flame,
  Share2,
  BarChart2,
  Target,
  Zap
} from 'lucide-react';
import { useToast } from '../context/ToastContext';
import { LineupRosterTab } from './LineupRosterTab';
import { formatCompactTeamName } from '../services/leagueCategorizer';
import { evaluateNBAMarketsLiveStatus } from '../services/nbaEngine';
import { MetricBox, NBAHeadToHeadPanel } from './NBAHeadToHeadPanel';
import { PlayerStatsModal, PlayerModalPayload } from './PlayerStatsModal';
import { ProGate } from './ProGate';

export type DetailMatchPayload =
  | { type: 'SOCCER'; fixture: MatchFixture; analysis: MatchAnalysis }
  | { type: 'NBA'; fixture: NBAMatchFixture; analysis: NBAAnalysis };

interface MatchDetailModalProps {
  payload: DetailMatchPayload | null;
  isOpen: boolean;
  onClose: () => void;
  isSelected?: boolean;
  onToggleSelect?: (fixtureId: string) => void;
  isPro?: boolean;
}

type TabNBA = 'PICKS' | 'QUARTERS_3PM' | 'PACE_STREAK' | 'LINEUPS';

export const MatchDetailModal: React.FC<MatchDetailModalProps> = React.memo(({
  payload,
  isOpen,
  onClose,
  isSelected = false,
  onToggleSelect,
  isPro
}) => {
  const [activeTabNBA, setActiveTabNBA] = useState<TabNBA>('PICKS');

  // Lock body scroll without detaching fixed background layers
  useEffect(() => {
    if (!isOpen) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  // Reset tab when fixture ID changes
  useEffect(() => {
    setActiveTabNBA('PICKS');
  }, [payload?.fixture.id, payload?.type]);

  if (!isOpen || payload?.type !== 'NBA') return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      {/* Backdrop blur independiente (fondo visible y difuminado cristalino) */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/75 modal-backdrop-dim transition-opacity animate-in fade-in duration-150"
      />

      {/* Floating Card Window (Modular Bento Quantitative Grid - Mobile & PC) */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 w-full max-w-3xl h-[91vh] sm:h-[88vh] max-h-[720px] sm:my-auto bg-[#1f1d1a] border border-[#38342e] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden overscroll-contain text-[#f3eee3] animate-in zoom-in-95 duration-200"
      >
        {/* 1. HEADER FIJO COMPACTO: Duelo de Equipos y Marcador Bento */}
        <NBAHeader
            fixture={payload.fixture}
            analysis={payload.analysis}
            isSelected={isSelected}
            onToggleSelect={onToggleSelect}
            onClose={onClose}
          />

        {/* 2. SEGMENTED BENTO TAB DOCK (Adaptable Móvil y PC) */}
        <div className="px-3 sm:px-5 py-2 bg-[#1f1d1a] border-b border-[#2c2925] shrink-0">
          <div className="p-1 rounded-2xl bg-[#141311] border border-[#38342e] shadow-inner text-center gap-1 grid grid-cols-4">
            <>
                <TabButton
                  active={activeTabNBA === 'PICKS'}
                  onClick={() => setActiveTabNBA('PICKS')}
                  label="🏀 Picks"
                  badge={payload.analysis.marketOdds?.valueBetDetected ? '+EV' : undefined}
                />
                <TabButton
                  active={activeTabNBA === 'QUARTERS_3PM'}
                  onClick={() => setActiveTabNBA('QUARTERS_3PM')}
                  label="🎯 Cuartos"
                />
                <TabButton
                  active={activeTabNBA === 'PACE_STREAK'}
                  onClick={() => setActiveTabNBA('PACE_STREAK')}
                  label="⚡ Ritmo"
                />
                <TabButton
                  active={activeTabNBA === 'LINEUPS'}
                  onClick={() => setActiveTabNBA('LINEUPS')}
                  label="👕 Equipos"
                />
              </>
          </div>
        </div>

        {/* 3. CONTENIDO CON SCROLL INTERNO Y PADDING INFERIOR SEGURO */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-5 pb-6 space-y-3.5 text-[#f3eee3] bg-[#141311]/70 overscroll-contain">
          <NBATabContent
              tab={activeTabNBA}
              fixture={payload.fixture}
              analysis={payload.analysis}
              isPro={isPro}
            />
        </div>
      </div>
    </div>
  );
});

// ==========================================
// SUBCOMPONENTES: CABECERAS (SOCCER & NBA)
// ==========================================

const NBAHeader: React.FC<{
  fixture: NBAMatchFixture;
  analysis: NBAAnalysis;
  isPro?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (id: string) => void;
  onClose: () => void;
}> = ({ fixture, analysis, isSelected, onToggleSelect, onClose }) => {
  const isLive = fixture.status === 'IN_PLAY';
  const isFinished = fixture.status === 'FINISHED';
  const isValueBet = Boolean(analysis.marketOdds?.valueBetDetected);
  const { showToast } = useToast();

  return (
    <div className="px-3.5 py-2.5 sm:px-5 sm:py-3 border-b border-[#2c2925] bg-[#1f1d1a] shrink-0 space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <span className="text-xs shrink-0">🏀</span>
          <span className="font-mono font-bold text-[#e2b95f] text-[11px] uppercase tracking-tight">NBA</span>
          <span className="text-[#38342e]">·</span>
          <span className="text-[#b0a798] text-[10px] truncate">
            {fixture.arena.name}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isLive ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-400 border border-rose-500/40 font-mono tracking-tight font-bold animate-pulse text-[10px]">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
              <span>EN VIVO • {fixture.livePeriod === 'HT' ? 'MT' : fixture.livePeriod || 'Q1'}</span>
            </span>
          ) : isFinished ? (
            <span className="px-2 py-0.5 rounded-md bg-[#141311] text-[#b0a798] border border-[#38342e] font-mono text-[10px] font-semibold">
              FIN
            </span>
          ) : (
            <span className="text-[#b0a798] font-mono text-[10px] font-medium flex items-center gap-1 bg-[#141311] px-2 py-0.5 rounded-md border border-[#38342e]">
              <Clock className="w-3 h-3 text-[#e2b95f]" strokeWidth={2} />
              <span>{fixture.time}</span>
            </span>
          )}

          {isValueBet && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#94c096]/15 border border-[#94c096]/30 text-[#94c096] font-mono text-[9px] font-bold">
              <Sparkles className="w-2.5 h-2.5 text-[#94c096]" strokeWidth={2} />
              +EV
            </span>
          )}

          

          {/* Share Button (WhatsApp / Native Share) */}
          <button
            type="button"
            onClick={() => {
              const favTeam = analysis.pHomeWin >= analysis.pAwayWin ? fixture.homeTeam : fixture.awayTeam;
              const favProb = Math.max(analysis.pHomeWin, analysis.pAwayWin);
              const title = `🏀 ${fixture.homeTeam.name} vs ${fixture.awayTeam.name}`;
              const text = `🏀 *G METRICS · ANÁLISIS NBA*\n🔥 *${fixture.homeTeam.name} vs ${fixture.awayTeam.name}*\n🏟️ ${fixture.arena?.name || 'NBA Regular'} · ${fixture.time} COT\n\n⭐ *PROYECCIÓN DE DUELA (+EV)*\n🎯 Ganador Probable: ${favTeam.name} (${favProb}%)\n🔥 Puntuación Total Proyectada: ${analysis.projectedTotalPoints} pts\n🎯 Triples Proyectados: ${analysis.threePointersMarket?.projectedTotal3PM || 26.5} 3PM\n\n📱 Analizado en G METRICS`;
              if (navigator.share) {
                navigator.share({ title, text, url: window.location.href }).catch(() => {
                  navigator.clipboard.writeText(text);
                  showToast('Análisis NBA copiado al portapapeles para WhatsApp', 'success');
                });
              } else {
                navigator.clipboard.writeText(text);
                showToast('Análisis NBA copiado al portapapeles para compartir', 'success');
              }
            }}
            className="p-1.5 rounded-lg bg-[#141311] text-[#b0a798] hover:text-white hover:bg-[#292622] border border-[#38342e] transition-colors cursor-pointer"
            title="Compartir pronóstico NBA en WhatsApp / Redes"
          >
            <Share2 className="w-3.5 h-3.5 text-[#e2b95f]" strokeWidth={2} />
          </button>

          {onToggleSelect && (
            <button
              onClick={() => onToggleSelect(fixture.id)}
              className={`p-1.5 rounded-lg text-xs transition-all cursor-pointer flex items-center border ${
                isSelected
                  ? 'bg-[#e2b95f] text-slate-950 border-[#e2b95f] font-bold shadow-2xs'
                  : 'bg-[#141311] hover:bg-[#292622] text-[#b0a798] border-[#38342e]'
              }`}
              title={isSelected ? 'Quitar de mi selección' : 'Añadir a selección'}
            >
              <Check className={`w-3.5 h-3.5 ${isSelected ? 'stroke-[3] text-slate-950' : 'text-[#b0a798]'}`} strokeWidth={2} />
            </button>
          )}

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-[#141311] hover:bg-[#292622] text-[#b0a798] hover:text-white border border-[#38342e] transition-colors cursor-pointer ml-0.5"
            aria-label="Cerrar modal"
            title="Cerrar (ESC)"
          >
            <X className="w-4 h-4" strokeWidth={2} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-3 pt-1">
        <div className="flex items-center justify-end gap-2 sm:gap-2.5 min-w-0">
          <div className="min-w-0 text-right flex-1">
            <div className="text-[9px] font-mono text-[#e2b95f] font-semibold uppercase truncate">
              Local · {fixture.homeTeam.wins}V-{fixture.homeTeam.losses}D
            </div>
            <div className="font-sans font-bold text-xs sm:text-sm text-white leading-tight truncate" title={fixture.homeTeam.name}>
              {formatCompactTeamName(fixture.homeTeam.name)}
            </div>
          </div>
          {fixture.homeTeam.logo?.trim() ? (
            <img
              src={fixture.homeTeam.logo}
              alt=""
              className="w-7 h-7 sm:w-9 sm:h-9 object-contain shrink-0"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
          ) : null}
        </div>

        <div className="text-center flex items-center justify-center shrink-0 px-1">
          <div className="px-3 py-1 rounded-xl bg-[#141311] text-white border border-[#38342e] font-mono font-bold text-xs sm:text-sm whitespace-nowrap inline-flex items-center justify-center gap-1.5 min-w-[54px] shadow-xs">
            {isLive || isFinished ? (
              <span className={isLive ? 'text-amber-300 font-bold' : 'text-white'}>
                {fixture.currentScore ? `${fixture.currentScore.home} - ${fixture.currentScore.away}` : '0 - 0'}
              </span>
            ) : (
              <span className="text-[#e2b95f] text-[10px] font-bold tracking-wider">VS</span>
            )}
          </div>
        </div>

        <div className="flex items-center justify-start gap-2 sm:gap-2.5 min-w-0">
          {fixture.awayTeam.logo?.trim() ? (
            <img
              src={fixture.awayTeam.logo}
              alt=""
              className="w-7 h-7 sm:w-9 sm:h-9 object-contain shrink-0"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
          ) : null}
          <div className="min-w-0 text-left flex-1">
            <div className="text-[9px] font-mono text-sky-400 font-semibold uppercase truncate">
              Visita · {fixture.awayTeam.wins}V-{fixture.awayTeam.losses}D
            </div>
            <div className="font-sans font-bold text-xs sm:text-sm text-white leading-tight truncate" title={fixture.awayTeam.name}>
              {formatCompactTeamName(fixture.awayTeam.name)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// ==========================================
// PESTAÑAS (TAB BUTTON - ESTÉTICA FINTECH LIGHT)
// ==========================================

const TabButton: React.FC<{
  active: boolean;
  onClick: () => void;
  label: string;
  badge?: string;
  badgeClass?: string;
}> = ({ active, onClick, label, badge, badgeClass }) => (
  <button
    type="button"
    onClick={onClick}
    className={`py-1.5 px-1.5 sm:px-2.5 rounded-xl text-[10.5px] sm:text-xs font-sans tracking-tight transition-all cursor-pointer flex items-center justify-center gap-1 min-w-0 ${
      active
        ? 'bg-[#1f1d1a] text-white border border-[#e2b95f]/60 shadow-xs font-bold'
        : 'text-[#b0a798] hover:text-white hover:bg-[#292622] border border-transparent font-medium'
    }`}
  >
    <span className="truncate">{label}</span>
    {badge && (
      <span
        className={`px-1 py-0.2 rounded-md text-[8px] font-mono font-bold shrink-0 border ${
          badgeClass
            ? badgeClass
            : active
            ? 'bg-[#94c096]/15 text-[#94c096] border-[#94c096]/30'
            : 'bg-[#1f1d1a] text-[#b0a798] border-[#38342e]'
        }`}
      >
        {badge}
      </span>
    )}
  </button>
);

// ==========================================
// CONTENIDO MODULAR: FÚTBOL (4 PESTAÑAS)
// ==========================================

// ==========================================
// CONTENIDO MODULAR: NBA (3 PESTAÑAS)
// ==========================================

const NBATabContent: React.FC<{
  tab: TabNBA;
  fixture: NBAMatchFixture;
  analysis: NBAAnalysis;
  isPro?: boolean;
}> = ({ tab, fixture, analysis, isPro }) => {
  const [selectedPlayerModal, setSelectedPlayerModal] = useState<PlayerModalPayload | null>(null);
  const didacticAdvice = getNBADidacticAdvice(fixture, analysis);

  const isLive = fixture.status === 'IN_PLAY';
  const isFinished = fixture.status === 'FINISHED';
  const hasStarted = (isLive || isFinished) && Boolean(fixture.currentScore);

  const evaluatedMarkets = evaluateNBAMarketsLiveStatus(fixture, analysis);

  if (tab === 'LINEUPS') {
    return <LineupRosterTab payload={{ type: 'NBA', fixture, analysis }} />;
  }

  if (tab === 'PICKS') {
    const teamHits = evaluatedMarkets.filter((m) => m.isHit).length;
    const teamMisses = evaluatedMarkets.length - teamHits;

    return (
      <ProGate isPro={isPro} featureName="Picks NBA">
        <div className="space-y-3.5 text-left">
        {/* 1. Tarjeta Principal de Recomendación Pre-Partido */}
        <div className="p-3.5 rounded-2xl bg-[#1f1d1a] border border-[#38342e] text-center shadow-md">
          <div className="flex flex-wrap items-center justify-center gap-2 mb-1">
            <span className="bg-[#141311] text-[#e2b95f] border border-[#e2b95f]/30 text-[10px] px-2.5 py-0.5 rounded-full uppercase tracking-wider flex items-center gap-1 font-mono">
              <Flame className="w-3 h-3 text-[#e2b95f]" />
              {didacticAdvice.badgeLabel}
            </span>
            <span className="bg-[#141311] text-[#94c096] border border-[#94c096]/30 font-mono text-[10px] px-2.5 py-0.5 rounded-full">
              Puntos Pre-Partido: {analysis.preMatchTotalPoints ?? analysis.projectedTotalPoints} pts
            </span>
            {isLive && (
              <span className="bg-[#141311] text-rose-400 border border-rose-500/30 font-mono text-[10px] px-2.5 py-0.5 rounded-full">
                Proy. En Vivo: {analysis.projectedTotalPoints} pts
              </span>
            )}
          </div>

          <div className="text-base sm:text-lg font-sans font-bold text-white mb-1">
            {didacticAdvice.headline}
          </div>

          <div className="flex items-center justify-center gap-4 text-xs font-mono text-[#b0a798]">
            <div>
              Hándicap Justo:{' '}
              <strong className="text-[#e2b95f] tabular-nums">
                {formatFavoriteSpread(analysis.fairSpread, fixture.homeTeam.shortName, fixture.awayTeam.shortName)}
              </strong>
            </div>
            <div>
              Meta Totales: <strong className="text-white tabular-nums">+{analysis.fairTotalLine} pts</strong>
            </div>
          </div>

        </div>

        {/* 1.5 Matriz Bento 2 Columnas NBA (PC 2 Cols / Móvil 1 Col) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-2xl bg-[#1f1d1a] border border-[#38342e] p-3 flex flex-col justify-between gap-2 shadow-md">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono font-bold text-white uppercase tracking-wider">
                🏀 Probabilidad Moneyline
              </span>
              <span className="bg-[#141311] text-[#e2b95f] border border-[#e2b95f]/30 font-mono text-[9px] px-2 py-0.5 rounded-full">
                Pace: {analysis.expectedPace} pos
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="p-2 rounded-xl bg-[#141311] border border-[#38342e] text-center">
                <div className="text-[9px] font-mono text-[#b0a798] uppercase truncate">{formatCompactTeamName(fixture.homeTeam.name)}</div>
                <div className="text-sm font-mono tabular-nums font-bold text-white">{analysis.pHomeWin}%</div>
                <div className="text-[9px] font-mono tabular-nums text-[#b0a798]">{analysis.preMatchHomeScore ?? analysis.projectedHomeScore} pts proy.</div>
              </div>
              <div className="p-2 rounded-xl bg-[#141311] border border-[#38342e] text-center">
                <div className="text-[9px] font-mono text-[#b0a798] uppercase truncate">{formatCompactTeamName(fixture.awayTeam.name)}</div>
                <div className="text-sm font-mono tabular-nums font-bold text-white">{analysis.pAwayWin}%</div>
                <div className="text-[9px] font-mono tabular-nums text-[#b0a798]">{analysis.preMatchAwayScore ?? analysis.projectedAwayScore} pts proy.</div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-[#1f1d1a] border border-[#38342e] p-3 flex flex-col justify-between gap-2 shadow-md">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono font-bold text-white uppercase tracking-wider">
                📊 Eficiencia & Totales
              </span>
              <span className="bg-[#141311] text-[#94c096] border border-[#94c096]/30 font-mono text-[9px] px-2 py-0.5 rounded-full">
                Total: {analysis.preMatchTotalPoints ?? analysis.projectedTotalPoints} pts
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="p-2 rounded-xl bg-[#141311] border border-[#38342e] text-center">
                <div className="text-[9px] font-mono text-[#b0a798] uppercase">Over {analysis.fairTotalLine}</div>
                <div className="text-sm font-mono tabular-nums font-bold text-[#94c096]">{analysis.overTotalProb}%</div>
                <div className="text-[9px] font-mono text-[#b0a798]">Probabilidad Over</div>
              </div>
              <div className="p-2 rounded-xl bg-[#141311] border border-[#38342e] text-center">
                <div className="text-[9px] font-mono text-[#b0a798] uppercase">Under {analysis.fairTotalLine}</div>
                <div className="text-sm font-mono tabular-nums font-bold text-white">{analysis.underTotalProb}%</div>
                <div className="text-[9px] font-mono text-[#b0a798]">Probabilidad Under</div>
              </div>
            </div>
          </div>
        </div>

        {/* 2. Auditoría de los 6 Mercados Generales del Partido */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-mono font-bold text-white uppercase tracking-tight">
                🏀 6 Mercados Generales del Partido
              </span>
              {isLive && (
                <span className="px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/30 font-mono text-[9.5px] font-bold animate-pulse">
                  EN VIVO
                </span>
              )}
              {isFinished && (
                <span className="px-2 py-0.5 rounded-full bg-[#141311] border border-[#38342e] text-[#b0a798] font-mono text-[9.5px] font-bold">
                  RESULTADO FINAL
                </span>
              )}
            </div>

            {hasStarted && (
              <div className="flex items-center gap-2 text-[10.5px] font-mono font-bold bg-[#141311] border border-[#38342e] text-white px-2.5 py-1 rounded-lg">
                <span className="text-[#94c096]">✅ {teamHits} {isFinished ? 'Acertadas' : 'En Ritmo'}</span>
                {teamMisses > 0 && (
                  <>
                    <span className="text-[#38342e]">·</span>
                    <span className="text-rose-400">❌ {teamMisses} {isFinished ? 'No se dieron' : 'Bajo Ritmo'}</span>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {evaluatedMarkets.map((mkt) => {
              return (
                <div
                  key={mkt.id}
                  className={`p-3 rounded-xl border transition-all flex flex-col justify-between gap-2 shadow-2xs ${
                    hasStarted
                      ? mkt.isHit
                        ? 'bg-[#1f1d1a] border-[#94c096]/50 ring-1 ring-[#94c096]/20'
                        : 'bg-[#1f1d1a] border-rose-500/40'
                      : 'bg-[#1f1d1a] border-[#38342e] hover:border-[#b0a798]/40'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1.5 flex-wrap">
                      <span className="text-[10px] font-mono font-bold uppercase text-[#b0a798] bg-[#141311] px-2 py-0.5 rounded-md border border-[#38342e]">
                        {mkt.category}
                      </span>
                      {hasStarted ? (
                        <span
                          className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                            mkt.isHit
                              ? 'bg-[#94c096]/15 text-[#94c096] border-[#94c096]/30'
                              : 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                          }`}
                        >
                          {mkt.statusText}
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono font-bold text-[#94c096] bg-[#141311] px-2 py-0.5 rounded-full border border-[#94c096]/30">
                          {mkt.prob}% Prob.
                        </span>
                      )}
                    </div>

                    <div className="text-xs sm:text-sm font-sans font-bold text-white leading-snug pt-0.5">
                      {mkt.label}
                    </div>

                    <div className="flex items-center justify-between text-[10.5px] font-mono text-[#b0a798] pt-0.5">
                      <span>{mkt.subLabel}</span>
                      {mkt.currentValueLabel && (
                        <span
                          className={`font-bold px-1.5 py-0.2 rounded ${
                            mkt.isHit ? 'bg-[#94c096]/15 text-[#94c096]' : 'bg-rose-500/15 text-rose-400'
                          }`}
                        >
                          {mkt.currentValueLabel}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-[#38342e]">
                    <span className="text-[10.5px] font-mono text-[#b0a798]">
                      Prob: <strong className="text-white tabular-nums">{mkt.prob}%</strong> · Cuota{' '}
                      <strong className="text-[#e2b95f] tabular-nums">@{mkt.odd.toFixed(2)}</strong>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 3. Mercados Individuales por Jugador */}
        <div className="space-y-2 pt-2 border-t border-[#38342e]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-1.5">
              <Target className="w-4 h-4 text-[#e2b95f]" />
              <span className="text-xs font-mono font-bold text-white uppercase tracking-tight">
                Proyecciones Individuales por Jugador (Player Props)
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {analysis.playerProps.map((player) => {
              const safeName = player.name.replace(/\s+/g, '_');
              const astLine = player.astLine ?? 4.5;
              const rebLine = player.rebLine ?? 5.5;
              const praLine = player.praLine ?? Math.floor(player.pointsLine + astLine + rebLine) - 0.5;

              const indivProps = [
                {
                  key: `PROP_PTS_${safeName}`,
                  shortLabel: `+${player.pointsLine} Pts`,
                  fullLabel: `${player.name}: +${player.pointsLine} Puntos`,
                  prob: player.overPointsProb,
                  odd: Number((100 / Math.max(10, player.overPointsProb)).toFixed(2))
                },
                {
                  key: `PROP_3PM_${safeName}`,
                  shortLabel: `+${player.threePointersLine} 3PM`,
                  fullLabel: `${player.name}: +${player.threePointersLine} Triples`,
                  prob: player.over3pmProb,
                  odd: Number((100 / Math.max(10, player.over3pmProb)).toFixed(2))
                },
                {
                  key: `PROP_AST_${safeName}`,
                  shortLabel: `+${astLine} Ast`,
                  fullLabel: `${player.name}: +${astLine} Asistencias`,
                  prob: player.overAstProb,
                  odd: priceSelection(player.overAstProb ?? 0).odd
                },
                {
                  key: `PROP_REB_${safeName}`,
                  shortLabel: `+${rebLine} Reb`,
                  fullLabel: `${player.name}: +${rebLine} Rebotes`,
                  prob: player.overRebProb,
                  odd: priceSelection(player.overRebProb ?? 0).odd
                },
                {
                  key: `PROP_PRA_${safeName}`,
                  shortLabel: `+${praLine} PRA`,
                  fullLabel: `${player.name}: +${praLine} Combo PRA`,
                  prob: player.overPraProb,
                  odd: priceSelection(player.overPraProb ?? 0).odd
                }
              ].filter((p): p is typeof p & { prob: number } => p.prob !== undefined);

              return (
                <div
                  key={player.id}
                  className="p-3 rounded-xl bg-[#1f1d1a] border border-[#38342e] shadow-2xs space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-sans font-bold text-white truncate flex items-center gap-1.5">
                        <span>{player.name}</span>
                        <span className="px-1.5 py-0.2 rounded bg-[#141311] text-[#e2b95f] border border-[#e2b95f]/30 font-mono text-[9.5px]">
                          {player.position}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-[#b0a798] truncate">
                        {player.team} · Promedio: {player.seasonPpg} PPG / {player.season3pm} 3PM
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPlayerModal({
                          sport: 'NBA',
                          fixtureId: fixture.id,
                          matchTitle: `${fixture.homeTeam.name} vs ${fixture.awayTeam.name}`,
                          homeTeamName: fixture.homeTeam.name,
                          awayTeamName: fixture.awayTeam.name,
                          matchDate: fixture.date,
                          matchTime: fixture.time,
                          matchStatus: fixture.status,
                          player: {
                            id: player.id,
                            name: player.name,
                            number: 23,
                            position: player.position,
                            teamName: player.team,
                            ppg: player.seasonPpg,
                            threePm: player.season3pm,
                            usageRate: player.usageRate,
                            projectedPoints: player.projectedPoints,
                            pointsLine: player.pointsLine,
                            overPointsProb: player.overPointsProb,
                            projected3pm: player.projected3pm,
                            threePointersLine: player.threePointersLine,
                            over3pmProb: player.over3pmProb,
                            astLine: player.astLine,
                            overAstProb: player.overAstProb,
                            rebLine: player.rebLine,
                            overRebProb: player.overRebProb,
                            praLine: player.praLine,
                            overPraProb: player.overPraProb
                          }
                        });
                      }}
                      className="px-2 py-1 rounded-lg bg-[#141311] hover:bg-[#292622] text-[#e2b95f] border border-[#e2b95f]/40 font-mono text-[10px] font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <BarChart2 className="w-3 h-3 text-[#e2b95f]" />
                      <span>Detalle</span>
                    </button>
                  </div>

                  {/* Botones de Apuestas Individuales del Jugador */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 font-mono">
                    {indivProps.map((ip) => {
                      return (
                        <div
                          key={ip.key}
                          className={`p-1.5 rounded-lg border text-left transition-all cursor-pointer flex flex-col justify-between ${
                            'bg-[#141311] hover:bg-[#292622] border-[#38342e] text-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 w-full">
                            <span className="text-[10.5px] font-bold truncate">{ip.shortLabel}</span>
                          </div>
                          <div className="text-[9px] flex items-center justify-between opacity-90 mt-0.5">
                            <span className={'text-[#94c096] font-semibold'}>
                              {ip.prob}% prob.
                            </span>
                            <span className="text-white tabular-nums">@{ip.odd.toFixed(2)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <PlayerStatsModal
          payload={selectedPlayerModal}
          isOpen={Boolean(selectedPlayerModal)}
          onClose={() => setSelectedPlayerModal(null)}
        />
        </div>
      </ProGate>
    );
  }

  if (tab === 'QUARTERS_3PM') {
    const threeMkt = evaluatedMarkets.find((m) => m.id === 'NBA_3PM_TOTAL');

    return (
      <div className="space-y-3 text-center">
        {analysis.threePointersMarket && (
          <div
            className={`p-3 rounded-2xl border shadow-md ${
              hasStarted && threeMkt
                ? threeMkt.isHit
                  ? 'bg-[#1f1d1a] border-[#94c096]/50 ring-1 ring-[#94c096]/20'
                  : 'bg-[#1f1d1a] border-rose-500/40'
                : 'bg-[#1f1d1a] border-[#38342e]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-2 px-1">
              <span className="text-[10px] font-mono font-semibold text-[#b0a798] uppercase tracking-wider">
                Mercado de Triples (Meta: +{ Math.max(16.5, analysis.threePointersMarket.threePointLine - 2) } Triples)
              </span>
              {hasStarted && threeMkt && (
                <span
                  className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                    threeMkt.isHit
                      ? 'bg-[#94c096]/15 text-[#94c096] border-[#94c096]/30'
                      : 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                  }`}
                >
                  {threeMkt.statusText} ({threeMkt.currentValueLabel})
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <MetricBox label="Local Triples" value={`${analysis.threePointersMarket.projectedHome3PM}`} sub="3PM esperados" />
              <MetricBox label="Visita Triples" value={`${analysis.threePointersMarket.projectedAway3PM}`} sub="3PM esperados" />
              <MetricBox label="Total Partido" value={`${analysis.threePointersMarket.projectedTotal3PM}`} sub={`Meta +${Math.max(16.5, analysis.threePointersMarket.threePointLine - 2)}`} highlight />
            </div>
          </div>
        )}

        {analysis.quarterProjections && (
          <div className="p-3.5 rounded-2xl bg-[#1f1d1a] border border-[#38342e] shadow-md space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <span className="text-[10.5px] font-mono font-bold text-white uppercase tracking-wider">
                Desglose y Auditoría por Cuartos (1Q - 4Q y 1ra Mitad)
              </span>
              <span className="text-[10px] font-sans text-[#b0a798]">
                Arriba: Pronóstico · Centro: Marcador Real · Abajo: Meta de puntos
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {analysis.quarterProjections.map((qp) => {
                const hasQActual = qp.actualHome !== undefined && qp.actualAway !== undefined;
                const actualTotal = hasQActual ? qp.actualHome! + qp.actualAway! : 0;
                const isQFinal = qp.status === 'FINAL';
                const isQInPlay = qp.status === 'IN_PLAY';
                const qOverHit = hasQActual && actualTotal > qp.overLine;
                const minPointsNeeded = Math.ceil(qp.overLine);

                return (
                  <div
                    key={qp.quarter}
                    className={`p-2.5 rounded-xl border text-left flex flex-col justify-between gap-2 transition-all shadow-2xs ${
                      isQFinal
                        ? qOverHit
                          ? 'bg-[#141311] border-[#94c096]/50 ring-1 ring-[#94c096]/20'
                          : 'bg-[#141311] border-rose-500/40'
                        : isQInPlay
                        ? qOverHit
                          ? 'bg-[#141311] border-[#94c096]/50'
                          : 'bg-[#141311] border-[#e2b95f]/50 ring-1 ring-[#e2b95f]/30'
                        : 'bg-[#141311] border-[#38342e]'
                    }`}
                  >
                    {/* 1. ARRIBA: Pronóstico de la Página + Estado del Cuarto */}
                    <div className="space-y-1 border-b border-[#38342e] pb-1.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-mono font-extrabold text-white">
                          {qp.quarter === '1H' ? '1ra Mitad' : `Cuarto ${qp.quarter}`}
                        </span>
                        {isQFinal ? (
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold border ${
                              qOverHit
                                ? 'bg-[#94c096]/15 text-[#94c096] border-[#94c096]/30'
                                : 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                            }`}
                          >
                            {qOverHit ? '✅ Acertado' : '❌ No se dio'}
                          </span>
                        ) : isQInPlay ? (
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold border ${
                              qOverHit
                                ? 'bg-[#94c096]/15 text-[#94c096] border-[#94c096]/30'
                                : 'bg-[#141311] text-[#e2b95f] border-[#e2b95f]/40 animate-pulse'
                            }`}
                          >
                            {qOverHit ? '✅ Ya Acertado' : '⏳ En juego'}
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded-full text-[9px] font-mono font-semibold bg-[#1f1d1a] text-[#b0a798] border border-[#38342e]">
                            🕒 Por jugar
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-mono text-[#e2b95f] bg-[#1f1d1a] border border-[#38342e] rounded-md px-1.5 py-0.5 font-semibold">
                        Pronóstico: +{qp.overLine} pts
                      </div>
                    </div>

                    {/* 2. CENTRO: Resultado Real (o En Vivo / Esperado) */}
                    <div className="text-center py-0.5">
                      <span className="text-[9px] font-mono uppercase tracking-wider text-[#b0a798] block">
                        {isQFinal
                          ? 'Resultado Real'
                          : isQInPlay
                          ? 'Marcador en Vivo'
                          : 'Puntos Esperados'}
                      </span>
                      <div className="text-base font-mono tabular-nums font-black text-white leading-tight mt-0.5">
                        {hasQActual ? `${actualTotal} pts` : `~${qp.projectedTotal} pts`}
                      </div>
                      <div className="text-[10px] font-mono font-semibold text-[#b0a798]">
                        {hasQActual
                          ? `${fixture.homeTeam.shortName} ${qp.actualHome} - ${qp.actualAway} ${fixture.awayTeam.shortName}`
                          : `Proy: ${qp.projectedHome} - ${qp.projectedAway}`}
                      </div>
                    </div>

                    {/* 3. ABAJO: Explicación clara de la meta (sin jerga confusa de "Línea") */}
                    <div className="pt-1.5 border-t border-[#38342e] text-[9.5px] font-sans leading-snug text-[#b0a798] text-center">
                      {isQFinal ? (
                        qOverHit ? (
                          <span className="text-[#94c096] font-semibold">
                            Meta era {minPointsNeeded}+ pts (Superada por +{actualTotal - minPointsNeeded + 1} pts)
                          </span>
                        ) : (
                          <span className="text-rose-400 font-medium">
                            Meta era {minPointsNeeded}+ pts (Faltaron {Math.max(1, minPointsNeeded - actualTotal)} pts)
                          </span>
                        )
                      ) : isQInPlay ? (
                        <span className="text-[#e2b95f] font-medium">
                          Meta: Se necesitan {minPointsNeeded}+ pts en total
                        </span>
                      ) : (
                        <span>
                          Meta: Hacer <strong>{minPointsNeeded}+ pts</strong> · Fav: <strong>{qp.favorite}</strong>
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  }

  // tab === 'PACE_STREAK'
  const homePace = fixture.homeTeam.pace;
  const awayPace = fixture.awayTeam.pace;
  const combinedPace = analysis.expectedPace || Math.round(((homePace + awayPace) / 2) * 10) / 10;
  const isFastPace = combinedPace >= 100.5;
  const isSlowPace = combinedPace <= 98.0;

  return (
    <div className="space-y-2.5 text-center">
      <NBAHeadToHeadPanel fixture={fixture} referenceLine={analysis.fairTotalLine} />

      {/* 3. RITMO DE POSESIONES (PACE) Y EFICIENCIA OFENSIVA/DEFENSIVA */}
      <div className="p-3 sm:p-3.5 rounded-2xl bg-[#1f1d1a] border border-[#38342e] shadow-lg space-y-2.5 text-left">
        <div className="flex items-center justify-between gap-2 flex-wrap px-1">
          <div className="flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-[#e2b95f]" />
            <span className="text-[10px] font-mono font-bold text-white uppercase tracking-wider">
              Ritmo de Posesiones (Pace) y Eficiencia
            </span>
          </div>
          <span className="text-[9px] font-mono font-bold px-2 py-0.5 rounded-full bg-[#e2b95f]/15 text-[#e2b95f] border border-[#e2b95f]/30">
            Ritmo Conjunto: {combinedPace} pos.
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {/* Local */}
          <div className="p-2.5 rounded-xl bg-[#141311] border border-[#38342e] text-left space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-white truncate">
                {fixture.homeTeam.name}
              </span>
              <span className="text-[9px] font-mono font-semibold px-1.5 py-0.2 rounded bg-[#1f1d1a] border border-[#38342e] text-white">
                Racha: {fixture.homeTeam.streak}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1 text-center">
              <div className="p-1 rounded-lg bg-[#1f1d1a] border border-[#38342e]">
                <span className="text-[7.5px] font-mono text-[#b0a798] uppercase block">Pace</span>
                <span className="text-[11px] font-mono font-bold text-white">{fixture.homeTeam.pace}</span>
              </div>
              <div className="p-1 rounded-lg bg-[#1f1d1a] border border-[#38342e]">
                <span className="text-[7.5px] font-mono text-[#b0a798] uppercase block">Off Rtg</span>
                <span className="text-[11px] font-mono font-bold text-white">{fixture.homeTeam.offensiveRating}</span>
              </div>
              <div className="p-1 rounded-lg bg-[#1f1d1a] border border-[#38342e]">
                <span className="text-[7.5px] font-mono text-[#b0a798] uppercase block">Def Rtg</span>
                <span className="text-[11px] font-mono font-bold text-white">{fixture.homeTeam.defensiveRating}</span>
              </div>
            </div>
          </div>

          {/* Visita */}
          <div className="p-2.5 rounded-xl bg-[#141311] border border-[#38342e] text-left space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-white truncate">
                {fixture.awayTeam.name}
              </span>
              <span className="text-[9px] font-mono font-semibold px-1.5 py-0.2 rounded bg-[#1f1d1a] border border-[#38342e] text-white">
                Racha: {fixture.awayTeam.streak}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1 text-center">
              <div className="p-1 rounded-lg bg-[#1f1d1a] border border-[#38342e]">
                <span className="text-[7.5px] font-mono text-[#b0a798] uppercase block">Pace</span>
                <span className="text-[11px] font-mono font-bold text-white">{fixture.awayTeam.pace}</span>
              </div>
              <div className="p-1 rounded-lg bg-[#1f1d1a] border border-[#38342e]">
                <span className="text-[7.5px] font-mono text-[#b0a798] uppercase block">Off Rtg</span>
                <span className="text-[11px] font-mono font-bold text-white">{fixture.awayTeam.offensiveRating}</span>
              </div>
              <div className="p-1 rounded-lg bg-[#1f1d1a] border border-[#38342e]">
                <span className="text-[7.5px] font-mono text-[#b0a798] uppercase block">Def Rtg</span>
                <span className="text-[11px] font-mono font-bold text-white">{fixture.awayTeam.defensiveRating}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Diagnóstico de Ritmo */}
        <div className="p-2.5 rounded-xl bg-[#141311] border border-[#e2b95f]/40 text-[10.5px] font-sans text-white/90 flex items-start gap-1.5 text-left">
          <Sparkles className="w-3.5 h-3.5 text-[#e2b95f] shrink-0 mt-0.5" />
          <div>
            <strong className="text-[#e2b95f]">Lectura Analítica:</strong>{' '}
            {isFastPace ? (
              <span>Ritmo Alto ({combinedPace} pos/48m). Mayor volumen de tiros y transición rápida. Favorable a líneas Over de puntos y triples.</span>
            ) : isSlowPace ? (
              <span>Ritmo Pausado ({combinedPace} pos/48m). Posesiones largas de media cancha y defensa física. Mayor control defensivo.</span>
            ) : (
              <span>Ritmo Equilibrado ({combinedPace} pos/48m). Flujo estándar de la NBA con posesiones balanceadas entre transición y juego posicional.</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ==========================================
// CAJA DE MÉTRICAS PURAS Y CENTRADAS
// ==========================================

