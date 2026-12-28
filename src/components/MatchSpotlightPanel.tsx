import { getNBAFavoritePrice } from '../services/nbaEngine';
import { formatFavoriteSpread } from '../services/math/pickPricing';
import React from 'react';
import {
  Shield,
  Zap,
  Maximize2,
  X,
  Flame,
  MapPin
} from 'lucide-react';
import {
  NBAMatchFixture,
  NBAAnalysis
} from '../types';

export type SpotlightPayload = { type: 'NBA'; fixture: NBAMatchFixture; analysis: NBAAnalysis };

interface MatchSpotlightPanelProps {
  payload: SpotlightPayload | null;
  onClose: () => void;
  onOpenFullModal: (payload: SpotlightPayload) => void;
  showOnboardingTip: boolean;
  onDismissOnboardingTip: () => void;
  onReopenOnboardingTip: () => void;
}

export const MatchSpotlightPanel: React.FC<MatchSpotlightPanelProps> = ({
  payload,
  onClose,
  onOpenFullModal,
  showOnboardingTip,
  onDismissOnboardingTip,
  onReopenOnboardingTip
}) => {

  if (!payload) return null;

  // =========================================================================
  // RENDERIZADO: MODO BALONCESTO / NBA (SHOWCASE SPOTLIGHT + TACTICAL WIRE)
  // =========================================================================
  const { fixture, analysis } = payload;
  const { homeTeam, awayTeam, status } = fixture;
  const isLive = status === 'IN_PLAY';
  const isFinished = status === 'FINISHED';

  const homeScore = fixture.currentScore?.home ?? 0;
  const awayScore = fixture.currentScore?.away ?? 0;

  const homeOff = homeTeam.offensiveRating || 115.2;
  const awayOff = awayTeam.offensiveRating || 113.8;
  const homeOffPct = Math.round((homeOff / (homeOff + awayOff)) * 100);

  const starProps = (analysis.playerProps || []).slice(0, 2);

  const favName = analysis.pHomeWin >= analysis.pAwayWin ? homeTeam.shortName : awayTeam.shortName;
  const favProb = Math.max(analysis.pHomeWin, analysis.pAwayWin);
  const favPrice = getNBAFavoritePrice(analysis);
  const favOdd = favPrice.odd;

  return (
    <aside className="hidden xl:flex flex-col w-[410px] 2xl:w-[435px] shrink-0 select-none relative">
      {showOnboardingTip && (
        <div className="mb-3 p-3.5 rounded-2xl bg-gradient-to-br from-slate-900 via-amber-950 to-slate-900 text-white border border-amber-400/50 shadow-xl relative overflow-hidden">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <Flame className="w-4 h-4 text-amber-400 shrink-0" />
              <h4 className="text-xs font-extrabold">Panel Match Spotlight NBA Activo</h4>
            </div>
            <button
              type="button"
              onClick={onDismissOnboardingTip}
              className="p-1 rounded-lg text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-slate-200 mt-1.5 leading-snug">
            Haz clic en cualquier partido de Baloncesto para inspeccionar el ritmo de posesiones, proyección por cuartos y props de jugadores sin salir de la cartelera.
          </p>
        </div>
      )}

      <div className="rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-hairline)] overflow-hidden flex flex-col">
        {/* Header NBA */}
        <div className="relative bg-gradient-to-br from-slate-950 via-amber-950 to-slate-900 text-white p-4 overflow-hidden">
          <div className="relative z-10 flex items-center justify-between gap-2 mb-3">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-mono uppercase tracking-wider text-amber-300 font-semibold">
              🏀 {fixture.league?.name || 'NBA Official Telemetry'}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="w-6 h-6 rounded-full bg-white/10 hover:bg-rose-500/30 border border-white/15 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="relative z-10 grid grid-cols-[1fr_auto_1fr] items-center gap-2 py-1">
            <div className="flex flex-col items-center text-center min-w-0">
              <div className="w-16 h-16 rounded-2xl bg-white/10 border border-white/20 flex items-center justify-center p-2.5 mb-1.5">
                {homeTeam.logo?.trim() ? (
                  <img src={homeTeam.logo} alt={homeTeam.name} className="w-11 h-11 object-contain" />
                ) : (
                  <Shield className="w-8 h-8 text-amber-300" />
                )}
              </div>
              <span className="text-xs font-extrabold text-white truncate w-full">{homeTeam.shortName}</span>
              <span className="text-[9.5px] font-mono text-amber-300">{homeTeam.wins}-{homeTeam.losses}</span>
            </div>

            <div className="flex flex-col items-center justify-center px-2">
              {isLive || isFinished ? (
                <div className="px-3.5 py-1.5 rounded-2xl bg-slate-900/90 border border-white/20 font-mono tabular-nums text-xl font-black text-white">
                  {homeScore} - {awayScore}
                </div>
              ) : (
                <div className="px-3.5 py-1.5 rounded-2xl bg-white/10 border border-white/20 font-mono text-base font-black text-amber-300">
                  VS
                </div>
              )}
              <span className="mt-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-200 border border-amber-400/30 font-mono text-[10px] font-bold">
                {isLive ? `EN VIVO · ${fixture.livePeriod || 'Q1'}` : isFinished ? 'FINAL' : fixture.time}
              </span>
            </div>

            <div className="flex flex-col items-center text-center min-w-0">
              <div className="w-16 h-16 rounded-2xl bg-white/10 border border-white/20 flex items-center justify-center p-2.5 mb-1.5">
                {awayTeam.logo?.trim() ? (
                  <img src={awayTeam.logo} alt={awayTeam.name} className="w-11 h-11 object-contain" />
                ) : (
                  <Shield className="w-8 h-8 text-amber-300" />
                )}
              </div>
              <span className="text-xs font-extrabold text-white truncate w-full">{awayTeam.shortName}</span>
              <span className="text-[9.5px] font-mono text-amber-300">{awayTeam.wins}-{awayTeam.losses}</span>
            </div>
          </div>

          <div className="relative z-10 mt-3 pt-2 border-t border-white/10 flex items-center justify-center gap-2 text-[10.5px] text-slate-200">
            <MapPin className="w-3 h-3 text-amber-400 shrink-0" />
            <span className="truncate">{fixture.arena?.name || 'Arena Oficial'} · Pace: {analysis.expectedPace.toFixed(1)}</span>
          </div>
        </div>

        {/* Body NBA */}
        <div className="p-3.5 space-y-3 bg-[#141311]">
          <div className="p-3 rounded-2xl bg-[#1f1d1a] border border-[#38342e] shadow-md space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold text-white flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-[#e2b95f]" strokeWidth={2} />
                Choque de Eficiencia Ofensiva (ORTG)
              </span>
              <span className="text-[10px] font-mono font-bold text-[#b0a798] bg-[#141311] px-2 py-0.5 rounded border border-[#38342e]">
                Total Proy: <strong className="text-white font-mono tabular-nums">{analysis.projectedTotalPoints.toFixed(1)}</strong> pts
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono font-bold">
              <span className="text-[#e2b95f]">{homeOff.toFixed(1)} ORTG</span>
              <span className="text-slate-300">{awayOff.toFixed(1)} ORTG</span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#141311] overflow-hidden flex p-0.5 gap-0.5 border border-[#38342e]">
              <div className="h-full rounded-l-full bg-[#e2b95f]" style={{ width: `${homeOffPct}%` }} />
              <div className="h-full rounded-r-full bg-slate-600" style={{ width: `${100 - homeOffPct}%` }} />
            </div>
          </div>

          {/* Proyección por Cuartos */}
          <div className="p-3 rounded-2xl bg-[#1f1d1a] border border-[#38342e] shadow-md space-y-2">
            <span className="text-xs font-extrabold text-white block">
              Proyección de Marcador & Línea Justa
            </span>
            <div className="grid grid-cols-3 gap-2 text-center font-mono tabular-nums">
              <div className="p-2 rounded-xl bg-[#141311] border border-[#38342e]">
                <span className="text-[9.5px] font-mono text-[#e2b95f] uppercase block">{homeTeam.shortName}</span>
                <span className="font-mono text-sm font-black text-white">{analysis.projectedHomeScore.toFixed(0)}</span>
              </div>
              <div className="p-2 rounded-xl bg-[#141311] border border-[#38342e]">
                <span className="text-[9.5px] font-mono text-[#b0a798] uppercase block">Spread Justo</span>
                <span className="font-mono text-sm font-black text-white">
                  {formatFavoriteSpread(analysis.fairSpread, homeTeam.shortName, awayTeam.shortName)}
                </span>
              </div>
              <div className="p-2 rounded-xl bg-[#141311] border border-[#38342e]">
                <span className="text-[9.5px] font-mono text-slate-300 uppercase block">{awayTeam.shortName}</span>
                <span className="font-mono text-sm font-black text-white">{analysis.projectedAwayScore.toFixed(0)}</span>
              </div>
            </div>
          </div>

          {/* Jugadores Estrella Props */}
          {starProps.length > 0 && (
            <div className="p-3 rounded-2xl bg-[#1f1d1a] border border-[#38342e] shadow-md space-y-2">
              <span className="text-xs font-extrabold text-white block">
                Tactical Wire · Jugadores Clave (Proyección)
              </span>
              <div className="space-y-1.5">
                {starProps.map((p) => (
                  <div key={p.id} className="p-2 rounded-xl bg-[#141311] border border-[#38342e] flex items-center justify-between text-[11px]">
                    <div>
                      <span className="font-bold text-white block">{p.name}</span>
                      <span className="text-[10px] text-[#b0a798]">{p.team} · {p.position}</span>
                    </div>
                    <span className="font-mono tabular-nums font-bold text-[#e2b95f] bg-[#1f1d1a] px-2 py-0.5 rounded border border-[#38342e]">
                      +{p.pointsLine} Pts ({p.overPointsProb.toFixed(0)}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Cápsula de Veredicto Rápido NBA */}
          <div className="p-3.5 rounded-2xl bg-[#1f1d1a] border border-[#e2b95f]/60 shadow-md space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase font-extrabold text-[#e2b95f] bg-[#e2b95f]/15 px-2 py-0.5 rounded border border-[#e2b95f]/40">
                Gana {favName}
              </span>
              <span className="font-mono tabular-nums text-xs font-black text-white">
                {favProb.toFixed(1)}% · @{favOdd.toFixed(2)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onOpenFullModal(payload)}
              className="w-full py-2 px-3 rounded-xl bg-[#141311] hover:bg-[#292622] text-white font-bold text-xs border border-[#38342e] flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5 text-[#e2b95f]" strokeWidth={2} />
              <span>Abrir Telemetría Completa y Props</span>
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
};
