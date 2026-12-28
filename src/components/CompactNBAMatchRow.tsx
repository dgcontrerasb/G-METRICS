import React from 'react';
import { NBAMatchFixture, NBAAnalysis } from '../types';
import { Check, BarChart2, Star, Flame } from 'lucide-react';
import { FieldMatchCard } from './FieldMatchCard';
import { NBAPredictionCard } from './NBAPredictionCard';
import { formatCompactTeamName } from '../services/leagueCategorizer';
import { evaluateNBAMarketsLiveStatus } from '../services/nbaEngine';

interface CompactNBAMatchRowProps {
  fixture: NBAMatchFixture;
  analysis: NBAAnalysis;
  isSelected?: boolean;
  onToggleSelect?: (fixtureId: string) => void;
  isFavorite?: boolean;
  onToggleFavorite?: (fixtureId: string) => void;
  isExpanded?: boolean;
  onToggleExpand: () => void;
  onOpenDetail?: (fixture: NBAMatchFixture, analysis: NBAAnalysis) => void;
  onSelectSpotlight?: (fixture: NBAMatchFixture, analysis: NBAAnalysis) => void;
  isSpotlightActive?: boolean;
  viewMode?: 'SIMPLE' | 'EXPERT';
  isRecentlyUpdated?: boolean;
  isFullWidthDesktop?: boolean;
}

export const CompactNBAMatchRow: React.FC<CompactNBAMatchRowProps> = React.memo(({
  fixture,
  analysis,
  isSelected = false,
  onToggleSelect,
  isFavorite = false,
  onToggleFavorite,
  isExpanded = false,
  onToggleExpand,
  onOpenDetail,
  onSelectSpotlight,
  isSpotlightActive = false,
  viewMode = 'SIMPLE',
  isRecentlyUpdated = false,
  isFullWidthDesktop = false
}) => {
  const { homeTeam, awayTeam, status } = fixture;
  const isLive = status === 'IN_PLAY';
  const isFinished = status === 'FINISHED';
  if (!analysis) return null;
  const isValueBet = Boolean(analysis?.marketOdds?.valueBetDetected);
  const hasStarted = (isLive || isFinished) && Boolean(fixture.currentScore);
  const evaluatedMarkets = hasStarted ? evaluateNBAMarketsLiveStatus(fixture, analysis) : [];
  const hitsCount = evaluatedMarkets.filter((m) => m.isHit).length;
  const mainPickHit = evaluatedMarkets[0]?.isHit ?? false;
  const favTeam = analysis.pHomeWin >= analysis.pAwayWin ? homeTeam : awayTeam;
  const favProb = Math.max(analysis.pHomeWin, analysis.pAwayWin);
  const openMatch = () => {
    if (typeof window !== 'undefined' && window.innerWidth >= 1280 && onSelectSpotlight) {
      onSelectSpotlight(fixture, analysis);
    } else if (onOpenDetail) {
      onOpenDetail(fixture, analysis);
    } else {
      onToggleExpand();
    }
  };
  return (
    <div data-tour="tour-match-card" className={`transition-colors duration-150 ${
      isRecentlyUpdated
        ? 'border-l-2 border-[#94c096] bg-[var(--accent-cyber-subtle)]'
        : isSpotlightActive
        ? 'border-l-2 border-[#e2b95f] bg-[var(--brand-gold-subtle)]'
        : isSelected
        ? 'border-l-2 border-[#e2b95f] bg-[var(--brand-gold-subtle)]'
        : 'border-l-2 border-transparent hover:bg-[var(--bg-card-hover)]'
    }`}>
      <FieldMatchCard
        sport="BASKETBALL"
        home={{ name: formatCompactTeamName(homeTeam.name), logo: homeTeam.logo, winProb: analysis.pHomeWin }}
        away={{ name: formatCompactTeamName(awayTeam.name), logo: awayTeam.logo, winProb: analysis.pAwayWin }}
        score={isLive || isFinished ? fixture.currentScore ?? { home: 0, away: 0 } : null}
        isLive={isLive}
        clock={
isLive ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400 font-mono tabular-nums tracking-tight font-semibold text-[10px] animate-pulse border border-rose-500/30 shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
                  <span>VIVO • {fixture.livePeriod === 'HT' ? 'MT' : fixture.livePeriod || 'Q1'}</span>
                </span>
              ) : isFinished ? (
                <span className="px-1.5 py-0.5 rounded bg-[#141311] text-[#b0a798] font-mono tabular-nums text-[10px] font-medium border border-[#38342e] shrink-0">
                  FIN
                </span>
              ) : (
                <span className="px-1.5 py-0.5 rounded bg-[#141311] text-[#b0a798] font-mono tabular-nums text-[10px] font-medium border border-[#38342e] shrink-0">
                  {fixture.time}
                </span>
              )
        }
        venue={fixture.arena?.name}
        liveInfo={
          hasStarted ? `${mainPickHit ? '✅' : '❌'} ${isFinished ? 'Se cumplieron' : 'Van'} ${hitsCount} de ${evaluatedMarkets.length} pronósticos` : undefined
        }
        pick={
          isFinished
            ? undefined
            : { label: `Gana ${favTeam.name}`, probability: Math.round(favProb) }
        }
        isSelected={isSelected}
        onToggleSelect={onToggleSelect ? () => onToggleSelect(fixture.id) : undefined}
        isFavorite={isFavorite}
        onToggleFavorite={onToggleFavorite ? () => onToggleFavorite(fixture.id) : undefined}
        onOpen={openMatch}
      />
      <div
        onClick={openMatch}
        className={`max-sm:hidden px-3 sm:px-4 py-2 cursor-pointer select-none ${
          isFullWidthDesktop
            ? 'flex flex-col gap-1.5 md:grid md:grid-cols-[1.08fr_1fr] md:items-center md:gap-4'
            : 'flex flex-col gap-1.5'
        }`}
      >
        <div className="@container w-full flex flex-col gap-1.5 min-w-0">
          {/* LÍNEA 1: EJE SIMÉTRICO 3 COLUMNAS (LOCAL · VS/MARCADOR · VISITANTE) */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 min-w-0">
            {/* Columna 1: Local (Alineado a la derecha hacia el centro) */}
            <div className="flex items-center justify-end gap-1.5 min-w-0 text-right">
              <span
                className="font-sans font-semibold text-[13.5px] sm:text-[15px] tracking-tight text-white truncate"
                title={homeTeam.name}
              >
                {formatCompactTeamName(homeTeam.name)}
              </span>
              {homeTeam.logo?.trim() ? (
                <img
                  src={homeTeam.logo}
                  alt=""
                  className="w-4 h-4 sm:w-5 sm:h-5 object-contain shrink-0"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              ) : null}
            </div>

            {/* Columna 2: Marcador Central Simétrico (editorial tabular sin caja) */}
            <div className="px-2 py-0.5 font-mono tabular-nums font-bold text-sm sm:text-base shrink-0 whitespace-nowrap text-center min-w-[44px] flex items-center justify-center">
              {isLive || isFinished ? (
                <span className={isLive ? 'text-rose-400 font-bold' : 'text-white'}>
                  {fixture.currentScore ? `${fixture.currentScore.home} - ${fixture.currentScore.away}` : '0 - 0'}
                </span>
              ) : (
                <span className="text-[#b0a798] text-[10px] font-medium">VS</span>
              )}
            </div>

            {/* Columna 3: Visitante (Alineado a la izquierda desde el centro) */}
            <div className="flex items-center justify-start gap-1.5 min-w-0 text-left">
              {awayTeam.logo?.trim() ? (
                <img
                  src={awayTeam.logo}
                  alt=""
                  className="w-4 h-4 sm:w-5 sm:h-5 object-contain shrink-0"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              ) : null}
              <span
                className="font-sans font-semibold text-[13.5px] sm:text-[15px] tracking-tight text-white truncate"
                title={awayTeam.name}
              >
                {formatCompactTeamName(awayTeam.name)}
              </span>
            </div>
          </div>

          {/* LÍNEA 2: HORA COMPACTA + PICK MÓVIL / LIGA PC + CUOTAS + FAVORITO + CHECKBOX */}
          <div className="flex items-center justify-between gap-1.5 sm:gap-2 pt-1 border-t border-[#2c2925] text-[11px]">
            {/* Izquierda: Hora / Estado + Liga o Pick en Móvil */}
            <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
              {isRecentlyUpdated && (
                <span className="px-2 py-0.5 rounded-md bg-[#94c096] text-slate-950 font-mono font-bold text-[9.5px] uppercase tracking-tight animate-bounce shrink-0 shadow-xs">
                  🏀 ¡PUNTOS! {fixture.currentScore ? `${fixture.currentScore.home}-${fixture.currentScore.away}` : ''}
                </span>
              )}
              {isLive ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400 font-mono tabular-nums tracking-tight font-semibold text-[10px] animate-pulse border border-rose-500/30 shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
                  <span>VIVO • {fixture.livePeriod === 'HT' ? 'MT' : fixture.livePeriod || 'Q1'}</span>
                </span>
              ) : isFinished ? (
                <span className="px-1.5 py-0.5 rounded bg-[#141311] text-[#b0a798] font-mono tabular-nums text-[10px] font-medium border border-[#38342e] shrink-0">
                  FIN
                </span>
              ) : (
                <span className="px-1.5 py-0.5 rounded bg-[#141311] text-[#b0a798] font-mono tabular-nums text-[10px] font-medium border border-[#38342e] shrink-0">
                  {fixture.time}
                </span>
              )}

              {hasStarted ? (
                <span
                  className={`px-1.5 py-0.5 rounded font-mono text-[9.5px] font-bold border shrink-0 ${
                    mainPickHit
                      ? 'bg-[#94c096]/15 text-[#94c096] border-[#94c096]/40'
                      : 'bg-rose-500/15 text-rose-400 border-rose-500/40'
                  }`}
                  title="Estado de las apuestas pre-partido y props de jugadores"
                >
                  {mainPickHit ? '✅' : '❌'} {hitsCount}/{evaluatedMarkets.length} <span className="hidden @min-[360px]:inline">Mercados</span>
                </span>
              ) : (
                <span
                  className="inline-flex sm:hidden items-center gap-1 px-1.5 py-0.5 rounded bg-[#141311] text-slate-300 border border-[#38342e] font-mono text-[9.5px] font-semibold truncate min-w-0"
                  title={`Gana ${favTeam.name} (${favProb}%)`}
                >
                  🏀 {favTeam.shortName || formatCompactTeamName(favTeam.name)} <strong className="font-mono tabular-nums text-white">{favProb}%</strong>
                </span>
              )}

              <span className={hasStarted ? 'hidden @min-[490px]:inline text-[#38342e] shrink-0' : 'hidden sm:inline text-[#38342e] shrink-0'}>·</span>

              <span
                className={hasStarted ? 'hidden @min-[490px]:inline text-[11px] font-normal text-[#b0a798] truncate' : 'hidden sm:inline text-[11px] font-normal text-[#b0a798] truncate'}
                title={`${fixture.league?.name || 'NBA'} · ${fixture.arena?.name || ''}`}
              >
                {fixture.league?.name || 'NBA'}
                {fixture.arena?.name ? ` · ${fixture.arena.name}` : ''}
              </span>
            </div>

            {/* Derecha: Botón Cuotas (adaptativo por ancho de tarjeta) + Estrella Favorito + Checkbox fino de 20px */}
            <div className="flex items-center gap-1 sm:gap-1.5 @min-[435px]:gap-2 shrink-0 ml-auto">
              <button
                data-tour="tour-h2h-btn"
                type="button"
                title="Ver cuotas, estadísticas y datos completos"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onSelectSpotlight) onSelectSpotlight(fixture, analysis);
                  if (onOpenDetail) onOpenDetail(fixture, analysis);
                  else onToggleExpand();
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md hover:bg-[var(--bg-card-hover)] text-slate-300 hover:text-white text-[10.5px] font-semibold transition-colors shrink-0 cursor-pointer"
              >
                <BarChart2 className="w-3 h-3 text-[#e2b95f]" strokeWidth={2} />
                <span className="hidden @min-[435px]:inline">Ver Cuotas y Datos</span>
                <span className="hidden @min-[305px]:@max-[435px]:inline">Ver Cuotas</span>
                <span className="hidden @max-[305px]:inline">Cuotas</span>
              </button>

              {onToggleFavorite && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleFavorite(fixture.id);
                  }}
                  className={`w-6 h-6 rounded-md transition-colors cursor-pointer border flex items-center justify-center shrink-0 ${
                    isFavorite
                      ? 'bg-[#e2b95f]/15 text-[#e2b95f] border-[#e2b95f]/50 shadow-2xs'
                      : 'bg-[#141311] text-[#b0a798] hover:text-[#e2b95f] hover:border-[#e2b95f]/40 border-[#38342e]'
                  }`}
                  title={isFavorite ? 'Quitar de Favoritos (Alertas activas)' : 'Añadir a Favoritos para recibir alertas en vivo'}
                  aria-label={isFavorite ? 'Quitar de Favoritos' : 'Añadir a Favoritos'}
                >
                  <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-[#e2b95f] text-[#e2b95f]' : ''}`} strokeWidth={2} />
                </button>
              )}

              {onToggleSelect && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleSelect(fixture.id);
                  }}
                  className={`w-5 h-5 rounded-md transition-colors cursor-pointer border flex items-center justify-center shrink-0 ${
                    isSelected
                      ? 'bg-[#e2b95f] text-slate-950 border-[#e2b95f]'
                      : 'bg-[#141311] text-transparent hover:border-[#b0a798] border-[#38342e]'
                  }`}
                  title={isSelected ? 'Quitar de selección' : 'Seleccionar partido'}
                  aria-label={isSelected ? 'Quitar de selección' : 'Seleccionar partido'}
                >
                  <Check className={`w-3 h-3 ${isSelected ? 'text-slate-950 stroke-[2.5]' : 'opacity-0'}`} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* TELEMETRÍA RÁPIDA NBA +EV (Opción 1: solo visible en PC cuando cierra fila en md:col-span-2) */}
        {isFullWidthDesktop && (
          <div className="hidden md:flex flex-col justify-between gap-1.5 pl-4 border-l border-[#2c2925] min-w-0">
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
              <span className="inline-flex items-center gap-1 font-bold text-slate-300 uppercase tracking-wider">
                <Flame className="w-3 h-3 text-[#e2b95f]" strokeWidth={2} />
                <span>Telemetría Rápida NBA</span>
                {isValueBet && (
                  <span className="px-1.5 py-0.2 rounded bg-[#94c096]/15 text-[#94c096] border border-[#94c096]/30 text-[9px] font-bold">
                    +EV
                  </span>
                )}
              </span>
              <span className="text-[#b0a798] tabular-nums">
                Pace: <strong className="text-white font-mono tabular-nums">{analysis.expectedPace}</strong> · Total:{' '}
                <strong className="text-white font-mono tabular-nums">{analysis.projectedTotalPoints} pts</strong>
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center font-mono tabular-nums text-[10px]">
              <div className="px-1.5 py-0.5 rounded-md bg-[#141311] border border-[#38342e] text-[#b0a798] truncate">
                {homeTeam.shortName || 'LOC'}: <strong className="text-white font-mono tabular-nums">{analysis.pHomeWin}%</strong>
              </div>
              <div className="px-1.5 py-0.5 rounded-md bg-[#141311] border border-[#38342e] text-[#b0a798] truncate">
                O/{analysis.fairTotalLine}: <strong className="text-white font-mono tabular-nums">{analysis.overTotalProb}%</strong>
              </div>
              <div className="px-1.5 py-0.5 rounded-md bg-[#141311] border border-[#38342e] text-[#b0a798] truncate">
                {awayTeam.shortName || 'VIS'}: <strong className="text-white font-mono tabular-nums">{analysis.pAwayWin}%</strong>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#141311] text-slate-300 border border-[#38342e] text-[10.5px] font-semibold truncate min-w-0"
                title={`Gana ${favTeam.name}`}
              >
                🏀 Gana {favTeam.shortName || formatCompactTeamName(favTeam.name)} ·{' '}
                <strong className="font-mono tabular-nums text-white">{favProb}%</strong>
              </span>

            </div>
          </div>
        )}
      </div>

      {!onOpenDetail && isExpanded && (
        <div className="border-t border-[#2c2925] p-2 sm:p-3 bg-[#141311]/80">
          <NBAPredictionCard
            fixture={fixture}
            analysis={analysis}
            isSelected={isSelected}
            onToggleSelect={onToggleSelect}
            isExpanded={true}
            onToggleExpand={onToggleExpand}
            viewMode={viewMode}
          />
        </div>
      )}
    </div>
  );
});

