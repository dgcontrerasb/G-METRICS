import React, { useEffect, useState } from 'react';
import { buildNBAH2HAnalysis } from '../services/nbaEngine';
import type { NBAMatchFixture } from '../types';

export const MetricBox: React.FC<{
  label: string;
  value: string;
  sub?: string;
  highlight?: boolean;
}> = ({ label, value, sub, highlight = false }) => (
  <div
    className={`py-2 px-2 text-center flex flex-col items-center justify-center border-b border-[var(--border-hairline)] ${
      highlight ? 'border-l-2 border-l-[#8ab88d]' : ''
    }`}
  >
    <div className="text-[9.5px] font-mono text-[var(--text-muted)] uppercase leading-tight line-clamp-1 max-w-full" title={label}>
      {label}
    </div>
    <div className={`text-sm font-mono tabular-nums font-extrabold mt-0.5 ${highlight ? 'text-[#94c096]' : 'text-[var(--text-primary)]'}`}>
      {value}
    </div>
    {sub && <div className="text-[9px] font-mono text-[var(--text-dim)] truncate max-w-full mt-0.5">{sub}</div>}
  </div>
);

type SeriesState = { status: 'loading' | 'error' } | { status: 'ready'; series: unknown };

interface NBAHeadToHeadPanelProps {
  fixture: NBAMatchFixture;
  referenceLine: number;
}

/** Duelos reales de la temporada entre ambos equipos (ESPN). */
export const NBAHeadToHeadPanel: React.FC<NBAHeadToHeadPanelProps> = ({ fixture, referenceLine }) => {
  const [state, setState] = useState<SeriesState>({ status: 'loading' });
  const eventId = fixture.league?.id === 'nba' ? fixture.espnEventId : undefined;

  useEffect(() => {
    if (!eventId) {
      setState({ status: 'ready', series: [] });
      return;
    }
    let cancelled = false;
    setState({ status: 'loading' });
    fetch(`/api/nba/summary?eventId=${encodeURIComponent(eventId)}`, { credentials: 'include' })
      .then((res) => res.json())
      .then((json) => {
        if (cancelled) return;
        setState(json?.success && json.data ? { status: 'ready', series: json.data.seasonseries } : { status: 'error' });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  const h2hData = state.status === 'ready' ? buildNBAH2HAnalysis(fixture, state.series, referenceLine) : null;

  if (!h2hData) {
    return (
      <div className="p-3 sm:p-3.5 rounded-2xl bg-[#1f1d1a] border border-[#38342e] shadow-lg text-left">
        <span className="text-[10px] font-mono font-bold text-white uppercase tracking-wider">⚔️ Historial directo</span>
        <p className="mt-1.5 text-xs text-[#b0a798]">
          {state.status === 'loading'
            ? 'Consultando los duelos de esta temporada...'
            : state.status === 'error'
            ? 'No se pudo consultar el historial en ESPN. Vuelve a abrir el partido para reintentar.'
            : eventId
            ? `${fixture.homeTeam.shortName} y ${fixture.awayTeam.shortName} no se han enfrentado todavía esta temporada.`
            : 'ESPN no publica el historial directo de esta liga.'}
        </p>
      </div>
    );
  }

  const latestWinner = h2hData.recentMatches[0].winner;
  const latestWinnerShortName = h2hData.recentMatches[0].winnerShortName;
  const firstLoss = h2hData.recentMatches.findIndex((m) => m.winner !== latestWinner);
  const streakCount = firstLoss === -1 ? h2hData.recentMatches.length : firstLoss;

  return (
    <div className="space-y-2.5">
      {/* 1. RESUMEN EJECUTIVO DE LA SERIE H2H (HEAD TO HEAD) */}
      <div className="p-3 sm:p-3.5 rounded-2xl bg-[#1f1d1a] border border-[#38342e] shadow-lg space-y-2.5 text-left">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <span className="text-xs">⚔️</span>
            <span className="text-[10px] font-mono font-bold text-white uppercase tracking-wider">
              Historial directo de la temporada ({h2hData.totalMatches})
            </span>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {streakCount > 0 && (
              <span
                className={`text-[9px] font-mono px-2 py-0.5 rounded-full font-bold flex items-center gap-1 border ${
                  latestWinner === 'HOME'
                    ? 'bg-[#94c096]/15 text-[#94c096] border-[#94c096]/30'
                    : 'bg-sky-500/15 text-sky-400 border-sky-500/30'
                }`}
                title={`Últimos enfrentamientos directos ganados consecutivamente por ${latestWinnerShortName}`}
              >
                <span>{streakCount >= 2 ? '🔥' : '⚡'}</span>
                <span>
                  {latestWinnerShortName} {streakCount >= 2 ? `+${streakCount}V seguidas` : 'Último ganador'}
                </span>
              </span>
            )}
            <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-[#141311] text-[#b0a798] font-semibold border border-[#38342e]">
              Línea Ref: ~{h2hData.referenceLine} pts
            </span>
          </div>
        </div>

        {/* Marcador de Serie / Balance de Victorias */}
        <div className="p-2.5 rounded-xl bg-[#141311] border border-[#38342e]">
          <div className="flex items-center justify-between gap-2">
            {/* Equipo Local */}
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <img
                src={fixture.homeTeam.logo}
                alt=""
                className="w-6 h-6 object-contain shrink-0"
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
              />
              <div className="min-w-0 text-left">
                <div className="font-bold text-[11px] sm:text-xs text-white truncate">
                  {fixture.homeTeam.shortName}
                </div>
                <div className="text-[9px] font-mono font-bold text-[#94c096]">
                  {h2hData.homeWins}V ({h2hData.homeWinPct}%)
                </div>
              </div>
            </div>

            {/* Marcador Central */}
            <div className="shrink-0 text-center px-2.5 py-0.5 rounded-lg bg-[#1f1d1a] border border-[#38342e] shadow-md flex flex-col items-center justify-center">
              <span className="text-xs sm:text-sm font-mono font-black text-white tracking-tight">
                {h2hData.homeWins} - {h2hData.awayWins}
              </span>
              <span className="block text-[7.5px] font-mono uppercase text-[#b0a798] font-bold tracking-tight">
                SERIE
              </span>
              {streakCount >= 2 && (
                <span
                  className={`mt-0.5 px-1.5 py-0.2 rounded text-[7px] font-mono font-extrabold uppercase tracking-tight border ${
                    latestWinner === 'HOME'
                      ? 'bg-[#94c096]/15 text-[#94c096] border-[#94c096]/30'
                      : 'bg-sky-500/15 text-sky-400 border-sky-500/30'
                  }`}
                >
                  +{streakCount}V racha
                </span>
              )}
            </div>

            {/* Equipo Visita */}
            <div className="flex items-center justify-end gap-2 min-w-0 flex-1 text-right">
              <div className="min-w-0">
                <div className="font-bold text-[11px] sm:text-xs text-white truncate">
                  {fixture.awayTeam.shortName}
                </div>
                <div className="text-[9px] font-mono font-bold text-sky-400">
                  {h2hData.awayWins}V ({h2hData.awayWinPct}%)
                </div>
              </div>
              <img
                src={fixture.awayTeam.logo}
                alt=""
                className="w-6 h-6 object-contain shrink-0"
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
              />
            </div>
          </div>

          {/* Barra de proporción visual */}
          <div className="w-full bg-[#2c2925] h-1.5 rounded-full overflow-hidden mt-2.5 flex">
            <div
              className="bg-[#94c096] h-full transition-all"
              style={{ width: `${h2hData.homeWinPct}%` }}
              title={`${fixture.homeTeam.shortName}: ${h2hData.homeWinPct}%`}
            />
            <div
              className="bg-sky-400 h-full transition-all"
              style={{ width: `${h2hData.awayWinPct}%` }}
              title={`${fixture.awayTeam.shortName}: ${h2hData.awayWinPct}%`}
            />
          </div>
        </div>

        {/* 3 Métricas Clave de los Enfrentamientos */}
        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
          <MetricBox
            label="Promedio Puntos"
            value={`${h2hData.avgTotalPoints} pts`}
            sub="Por duelo directo"
            highlight
          />
          <MetricBox
            label="Tendencia Altas"
            value={`${h2hData.overCount}A / ${h2hData.underCount}B`}
            sub={`Línea ${h2hData.referenceLine}`}
          />
          <MetricBox
            label="Mayor Margen"
            value={`+${h2hData.maxMarginMatch.margin} pts`}
            sub={h2hData.maxMarginMatch.winnerShortName}
          />
        </div>
      </div>

      {/* 2. LISTADO DETALLADO DE LOS ÚLTIMOS 5 ENFRENTAMIENTOS DIRECTOS */}
      <div className="p-3 sm:p-3.5 rounded-2xl bg-[#1f1d1a] border border-[#38342e] shadow-lg space-y-2 text-left">
        <div className="flex items-center justify-between gap-2 px-1">
          <span className="text-[10px] font-mono font-bold text-white uppercase tracking-wider">
            Detalle de los Últimos Partidos Cara a Cara
          </span>
          <span className="text-[9px] font-sans text-[#b0a798]">
            Resaltado en negrita el ganador
          </span>
        </div>

        <div className="space-y-1.5">
          {h2hData.recentMatches.map((m) => {
            const homeWon = m.homeScore > m.awayScore;

            return (
              <div
                key={m.id}
                className="p-2 sm:p-2.5 rounded-xl bg-[#141311] hover:bg-[#2c2925]/50 border border-[#38342e] transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2"
              >
                {/* Meta de fecha y sede */}
                <div className="flex items-center justify-between sm:justify-start gap-1.5 shrink-0 sm:w-28">
                  <div className="text-left leading-tight">
                    <span className="text-[9.5px] font-mono font-bold text-white block">
                      {m.date}
                    </span>
                    <span className="text-[8px] font-sans text-[#b0a798] block truncate max-w-[105px]" title={m.venueName}>
                      {m.venueName}
                    </span>
                  </div>
                </div>

                {/* Duelo de Marcador Central con Logos (Sin cortes, proporciones fluidas) */}
                <div className="flex items-center justify-center gap-1.5 sm:gap-2 flex-1 min-w-0 py-0.5">
                  {/* Local en ese partido */}
                  <div className={`flex items-center gap-1 text-right justify-end flex-1 min-w-0 ${homeWon ? 'font-bold text-white' : 'text-[#b0a798] font-normal'}`}>
                    <span className="text-[10.5px] sm:text-[11px] truncate leading-tight">{m.homeShortName}</span>
                    <img
                      src={m.homeLogo}
                      alt=""
                      className="w-3.5 h-3.5 sm:w-4 sm:h-4 object-contain shrink-0"
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    />
                    <span className="font-mono text-xs font-bold shrink-0">{m.homeScore}</span>
                  </div>

                  <span className="text-[#38342e] font-mono text-[9px] font-bold shrink-0">-</span>

                  {/* Visitante en ese partido */}
                  <div className={`flex items-center gap-1 text-left justify-start flex-1 min-w-0 ${!homeWon ? 'font-bold text-white' : 'text-[#b0a798] font-normal'}`}>
                    <span className="font-mono text-xs font-bold shrink-0">{m.awayScore}</span>
                    <img
                      src={m.awayLogo}
                      alt=""
                      className="w-3.5 h-3.5 sm:w-4 sm:h-4 object-contain shrink-0"
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    />
                    <span className="text-[10.5px] sm:text-[11px] truncate leading-tight">{m.awayShortName}</span>
                  </div>
                </div>

                {/* Badge de resultado y tendencia O/U */}
                <div className="flex items-center justify-between sm:justify-end gap-1.5 shrink-0 border-t sm:border-t-0 pt-1 sm:pt-0 border-[#38342e]">
                  <span className="text-[8.5px] font-mono text-[#b0a798] shrink-0">
                    {m.totalPoints} pts
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[8px] font-mono font-bold border shrink-0 ${
                      m.overUnderResult === 'OVER'
                        ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                        : 'bg-sky-500/15 text-sky-400 border-sky-500/30'
                    }`}
                  >
                    {m.overUnderResult === 'OVER' ? '🔥 Alta' : '❄️ Baja'}
                  </span>
                  <span className="px-1.5 py-0.5 rounded text-[8px] font-mono font-bold bg-[#1f1d1a] text-white border border-[#38342e] shrink-0">
                    +{m.margin} {m.winnerShortName.slice(0, 3)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
