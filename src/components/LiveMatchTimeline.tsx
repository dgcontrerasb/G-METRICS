import React, { useState, useMemo } from 'react';
import { MatchFixture, MatchAnalysis, TimelineEventItem } from '../types';
import { getSoccerMatchEvents } from '../services/lineupService';
import {
  Clock,
  ArrowUpRight,
  ArrowDownRight
} from 'lucide-react';

interface LiveMatchTimelineProps {
  fixture: MatchFixture;
  analysis?: MatchAnalysis;
}

type EventFilter = 'ALL' | 'GOALS' | 'CARDS' | 'CORNERS';

export const LiveMatchTimeline: React.FC<LiveMatchTimelineProps> = ({
  fixture,
  analysis
}) => {
  const [filter, setFilter] = useState<EventFilter>('ALL');
  const isLive = fixture.status === 'IN_PLAY';
  const isFinished = fixture.status === 'FINISHED';
  const currentMinute = fixture.currentScore?.minute ?? (isLive ? 68 : isFinished ? 90 : 0);
  const homeScore = fixture.currentScore?.home ?? 0;
  const awayScore = fixture.currentScore?.away ?? 0;

  // Retrieve 1:1 synchronized match events with real player names from lineupService
  const events: TimelineEventItem[] = useMemo(() => {
    return getSoccerMatchEvents(fixture);
  }, [fixture]);

  // Filtered Events
  const filteredEvents = useMemo(() => {
    if (filter === 'ALL') return events;
    if (filter === 'GOALS') return events.filter((e) => e.type === 'GOAL');
    if (filter === 'CARDS') return events.filter((e) => e.type === 'YELLOW_CARD' || e.type === 'RED_CARD');
    if (filter === 'CORNERS') return events.filter((e) => e.type === 'CORNER');
    return events;
  }, [events, filter]);

  // If match is scheduled (has not started yet)
  if (!isLive && !isFinished) {
    return (
      <div className="py-7 px-4 text-center bg-[#161b22] rounded-2xl border border-[#30363d] space-y-3.5">
        <div className="w-11 h-11 mx-auto rounded-full bg-[#0b0e14] border border-[#30363d] flex items-center justify-center text-[#d9b114]">
          <Clock className="w-5 h-5 text-[#d9b114]" />
        </div>

        <div className="space-y-1">
          <h4 className="font-sans font-bold text-sm text-white">
            Partido programado
          </h4>
          <p className="font-sans text-xs text-[#8b949e] max-w-sm mx-auto leading-relaxed">
            Inicio hoy a las <strong className="text-white font-mono">{fixture.time}</strong>.
          </p>
        </div>

        {/* Pre-match Context Strip */}
        <div className="p-3 rounded-xl bg-[#0b0e14] border border-[#30363d] text-left space-y-1.5 text-xs shadow-2xs">
          <div className="flex items-center justify-between text-[#8b949e]">
            <span>Árbitro Oficial:</span>
            <span className="font-semibold text-white">{fixture.referee.name} ({fixture.referee.rigor})</span>
          </div>
          <div className="flex items-center justify-between text-[#8b949e]">
            <span>Estadio:</span>
            <span className="font-semibold text-white truncate max-w-[200px]">{fixture.venue.name}</span>
          </div>
          <div className="flex items-center justify-between text-[#8b949e]">
            <span>Ciudad:</span>
            <span className="font-semibold text-white">{fixture.venue.city}</span>
          </div>
        </div>

        <p className="text-[11px] font-sans text-[#d9b114] font-medium">
          Aquí se registrarán goles, tarjetas, córners y cambios en tiempo real.
        </p>
      </div>
    );
  }

  const liveStats = fixture.liveStats;
  const totalRealCorners = liveStats
    ? liveStats.home.corners + liveStats.away.corners
    : events.filter((e) => e.type === 'CORNER').length;
  const totalRealCards = liveStats
    ? liveStats.home.yellowCards + liveStats.away.yellowCards + liveStats.home.redCards + liveStats.away.redCards
    : events.filter((e) => e.type === 'YELLOW_CARD' || e.type === 'RED_CARD').length;

  const statBars = liveStats
    ? [
        ...(liveStats.home.possessionPct !== 50 || liveStats.away.possessionPct !== 50
          ? [{ label: 'Posesión', home: Math.round(liveStats.home.possessionPct), away: Math.round(liveStats.away.possessionPct), suffix: '%' }]
          : []),
        ...(liveStats.home.shots > 0 || liveStats.away.shots > 0
          ? [{ label: 'Remates', home: liveStats.home.shots, away: liveStats.away.shots, suffix: '' }]
          : []),
        { label: 'A Puerta', home: liveStats.home.shotsOnTarget, away: liveStats.away.shotsOnTarget, suffix: '' },
        { label: 'Córners', home: liveStats.home.corners, away: liveStats.away.corners, suffix: '' },
        ...(liveStats.home.foulsCommitted > 0 || liveStats.away.foulsCommitted > 0
          ? [{ label: 'Faltas', home: liveStats.home.foulsCommitted, away: liveStats.away.foulsCommitted, suffix: '' }]
          : []),
        { label: 'Tarjetas', home: liveStats.home.yellowCards + liveStats.home.redCards, away: liveStats.away.yellowCards + liveStats.away.redCards, suffix: '' }
      ]
    : [];

  return (
    <div className="space-y-4 py-1">
      {/* 1. Estadísticas en Vivo — Barras comparativas limpias sin 6 cajas */}
      {liveStats && (
        <section className="space-y-3 pb-4 border-b border-[var(--border-hairline)]">
          <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-[0.1em] pb-1.5 border-b border-[var(--border-subtle)]">
            <span className="text-[#00ff66] font-bold truncate max-w-[130px]">
              {fixture.homeTeam.shortName || fixture.homeTeam.name}
            </span>
            <span className="text-[var(--text-muted)] font-bold">Estadísticas en Vivo</span>
            <span className="text-sky-400 font-bold truncate max-w-[130px] text-right">
              {fixture.awayTeam.shortName || fixture.awayTeam.name}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5">
            {statBars.map((st) => {
              const total = Math.max(1, st.home + st.away);
              const homePct = st.home === 0 && st.away === 0 ? 0 : Math.round((st.home / total) * 100);
              const awayPct = st.home === 0 && st.away === 0 ? 0 : 100 - homePct;
              return (
                <div key={st.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                    <span className="font-bold text-[#00ff66]">{st.home}{st.suffix}</span>
                    <span className="text-[10px] font-sans uppercase tracking-wider text-[var(--text-muted)] font-semibold">
                      {st.label}
                    </span>
                    <span className="font-bold text-sky-400">{st.away}{st.suffix}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1 h-1">
                    <div className="bg-[var(--border-hairline)] rounded-full overflow-hidden flex justify-end">
                      <div className="bg-[#00e676] h-full rounded-full" style={{ width: `${homePct}%` }} />
                    </div>
                    <div className="bg-[var(--border-hairline)] rounded-full overflow-hidden">
                      <div className="bg-sky-400 h-full rounded-full" style={{ width: `${awayPct}%` }} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. Filtros de Jugadas — Pestañas editoriales planas */}
      <div className="flex items-center gap-4 border-b border-[var(--border-hairline)] overflow-x-auto scrollbar-none">
        <button
          onClick={() => setFilter('ALL')}
          type="button"
          className={`pb-2 text-xs font-sans transition-colors cursor-pointer whitespace-nowrap border-b-2 -mb-[1px] ${
            filter === 'ALL'
              ? 'border-[#d9b114] text-[var(--text-primary)] font-bold'
              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)] font-medium'
          }`}
        >
          Todos ({events.length})
        </button>
        <button
          onClick={() => setFilter('GOALS')}
          type="button"
          className={`pb-2 text-xs font-sans transition-colors cursor-pointer whitespace-nowrap border-b-2 -mb-[1px] ${
            filter === 'GOALS'
              ? 'border-[#00e676] text-[#00ff66] font-bold'
              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)] font-medium'
          }`}
        >
          Goles ({events.filter((e) => e.type === 'GOAL').length})
        </button>
        <button
          onClick={() => setFilter('CARDS')}
          type="button"
          className={`pb-2 text-xs font-sans transition-colors cursor-pointer whitespace-nowrap border-b-2 -mb-[1px] ${
            filter === 'CARDS'
              ? 'border-[#d9b114] text-[#d9b114] font-bold'
              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)] font-medium'
          }`}
        >
          Tarjetas ({totalRealCards})
        </button>
        <button
          onClick={() => setFilter('CORNERS')}
          type="button"
          className={`pb-2 text-xs font-sans transition-colors cursor-pointer whitespace-nowrap border-b-2 -mb-[1px] ${
            filter === 'CORNERS'
              ? 'border-[#d9b114] text-[var(--text-primary)] font-bold'
              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)] font-medium'
          }`}
        >
          Córners ({totalRealCorners})
        </button>
      </div>

      {/* 3. Línea de Tiempo Vertical Editorial (sin cajas por evento) */}
      <div className="relative pl-5 pt-1">
        <div className="absolute left-2 top-2 bottom-2 w-px bg-[var(--border-subtle)]" />

        {filteredEvents.length === 0 ? (
          <div className="py-8 text-center text-xs text-[var(--text-muted)]">
            No hay eventos registrados para este filtro.
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {filteredEvents.map((ev) => {
              const minLabel = ev.displayMinute || `${ev.minute}'`;

              if (ev.type === 'PERIOD_START' || ev.type === 'PERIOD_HALF' || ev.type === 'PERIOD_END') {
                return (
                  <div key={ev.id} className="relative py-2.5 flex items-center justify-between gap-2">
                    <span className="absolute -left-[15px] w-2 h-2 rounded-full bg-[var(--text-dim)]" />
                    <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-[var(--text-muted)]">
                      {ev.detail}
                    </span>
                  </div>
                );
              }

              if (ev.type === 'GOAL') {
                return (
                  <div key={ev.id} className="relative py-2.5 pl-1 space-y-0.5">
                    <span className="absolute -left-[16px] top-3.5 w-2.5 h-2.5 rounded-full bg-[#00e676]" />
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono tabular-nums font-extrabold text-xs text-[#00ff66] shrink-0 w-9">
                          {minLabel}
                        </span>
                        <span className="font-sans font-bold text-xs sm:text-[13px] text-[var(--text-primary)] truncate">
                          ⚽ GOL · {ev.playerPrimary}
                        </span>
                      </div>
                      <span className="text-[10.5px] font-mono font-bold text-[#00ff66] shrink-0 uppercase">
                        {ev.teamSide === 'HOME' ? fixture.homeTeam.shortName : fixture.awayTeam.shortName}
                      </span>
                    </div>
                    <p className="text-[11.5px] font-sans text-[var(--text-muted)] pl-11 leading-snug">
                      {ev.detail}
                    </p>
                  </div>
                );
              }

              if (ev.type === 'YELLOW_CARD' || ev.type === 'RED_CARD') {
                const isRed = ev.type === 'RED_CARD';
                return (
                  <div key={ev.id} className="relative py-2.5 pl-1 space-y-0.5">
                    <span
                      className={`absolute -left-[15px] top-3.5 w-2 h-2 rounded-full ${
                        isRed ? 'bg-rose-500' : 'bg-[#d9b114]'
                      }`}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`font-mono tabular-nums font-bold text-xs shrink-0 w-9 ${
                            isRed ? 'text-rose-400' : 'text-[#d9b114]'
                          }`}
                        >
                          {minLabel}
                        </span>
                        <span className="font-sans font-semibold text-xs text-[var(--text-primary)] truncate">
                          {isRed ? '🟥 Roja' : '🟨 Amarilla'} · {ev.playerPrimary}
                        </span>
                      </div>
                      <span className="text-[10.5px] font-mono text-[var(--text-muted)] shrink-0">
                        {ev.teamSide === 'HOME' ? fixture.homeTeam.shortName : fixture.awayTeam.shortName}
                      </span>
                    </div>
                    {ev.detail && (
                      <p className="text-[11px] font-sans text-[var(--text-muted)] pl-11 leading-tight">
                        {ev.detail}
                      </p>
                    )}
                  </div>
                );
              }

              if (ev.type === 'SUBSTITUTION') {
                return (
                  <div key={ev.id} className="relative py-2.5 pl-1 space-y-1">
                    <span className="absolute -left-[15px] top-3.5 w-2 h-2 rounded-full bg-[#d9b114]" />
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono tabular-nums font-bold text-xs text-[#d9b114] shrink-0 w-9">
                          {minLabel}
                        </span>
                        <span className="font-sans font-semibold text-xs text-[var(--text-primary)] truncate">
                          Cambio en {ev.teamSide === 'HOME' ? fixture.homeTeam.shortName : fixture.awayTeam.shortName}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-dim)] shrink-0">
                        Cambio
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs pl-11">
                      <div className="flex items-center gap-1 text-[#00ff66] font-medium min-w-0">
                        <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{ev.playerPrimary}</span>
                      </div>
                      <div className="flex items-center gap-1 text-rose-400 font-medium min-w-0">
                        <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{ev.playerSecondary}</span>
                      </div>
                    </div>
                  </div>
                );
              }

              if (ev.type === 'CORNER') {
                return (
                  <div key={ev.id} className="relative py-2.5 pl-1 flex items-center justify-between gap-2">
                    <span className="absolute -left-[15px] top-3.5 w-2 h-2 rounded-full bg-rose-500" />
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono tabular-nums font-bold text-xs text-[var(--text-muted)] shrink-0 w-9">
                        {minLabel}
                      </span>
                      <span className="font-sans font-medium text-xs text-[var(--text-primary)] truncate">
                        {ev.detail || `Tiro de esquina · ${ev.teamSide === 'HOME' ? fixture.homeTeam.shortName : fixture.awayTeam.shortName}`}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-dim)] shrink-0">
                      Córner
                    </span>
                  </div>
                );
              }

              return null;
            })}
          </div>
        )}
      </div>
    </div>
  );
};
