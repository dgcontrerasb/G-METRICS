import React, { useState } from 'react';
import { DetailMatchPayload } from './MatchDetailModal';
import { getNBALineupData } from '../services/lineupService';
import { UserCheck, BarChart2, LayoutGrid, List, Users } from 'lucide-react';
import { PlayerStatsModal, PlayerModalPayload } from './PlayerStatsModal';
import { BasketballCourt25D, BasketballStarterPlayer, BasketballBenchPlayer } from './BasketballCourt25D';

const LineupUnavailableNotice: React.FC<{ text: string }> = ({ text }) => (
  <div className="p-3 rounded-xl bg-[#1f1d1a] border border-[#38342e] flex items-start gap-2.5">
    <Users className="w-5 h-5 text-[#e2b95f] shrink-0 mt-0.5" />
    <p className="text-[13px] leading-snug text-slate-300">{text}</p>
  </div>
);

interface LineupRosterTabProps {
  payload: Extract<DetailMatchPayload, { type: 'NBA' }>;
}

export const LineupRosterTab: React.FC<LineupRosterTabProps> = ({ payload }) => {
  const [selectedPlayerModal, setSelectedPlayerModal] = useState<PlayerModalPayload | null>(null);
  const [selectedTeam, setSelectedTeam] = useState<'HOME' | 'AWAY'>('HOME');
  const [courtViewMode, setCourtViewMode] = useState<'COURT' | 'LIST'>('COURT');

  const nbaData = getNBALineupData(payload.fixture);
  const homeTeam = payload.fixture.homeTeam;
  const awayTeam = payload.fixture.awayTeam;
  const isNBALive = payload.fixture.status === 'IN_PLAY';
  const isNBAFinished = payload.fixture.status === 'FINISHED';
  const isNBAMatchStarted = isNBALive || isNBAFinished;
  const isNBAConfirmed = nbaData.status === 'CONFIRMED';

  const currentTeamName = selectedTeam === 'HOME' ? homeTeam.name : awayTeam.name;
  const currentLogo = selectedTeam === 'HOME' ? homeTeam.logo : awayTeam.logo;
  const currentStarters = selectedTeam === 'HOME' ? nbaData.homeStarters : nbaData.awayStarters;
  const currentBench = selectedTeam === 'HOME' ? nbaData.homeBench : nbaData.awayBench;
  const currentCoach = selectedTeam === 'HOME' ? nbaData.homeCoach : nbaData.awayCoach;

  const resolveNBAPlayerLiveProps = (starter: BasketballStarterPlayer | BasketballBenchPlayer, teamName: string) => {
    const matchedProp = payload.analysis.playerProps.find(
      (p) => p.name.toLowerCase() === starter.name.toLowerCase()
    );
    const ppg = starter.ppg || matchedProp?.seasonPpg || 14.5;
    const threePm = ('threePm' in starter ? starter.threePm : undefined) || matchedProp?.season3pm || 1.8;
    const apg = ('apg' in starter ? starter.apg : undefined) || 3.5;

    const ptsLine = matchedProp?.pointsLine ?? Math.max(8.5, Math.floor(ppg) - 0.5);
    const threePointersLine = matchedProp?.threePointersLine ?? Math.max(0.5, Math.floor(threePm) + 0.5);
    const astLine = matchedProp?.astLine ?? Math.floor(apg) + 0.5;
    const rebLine = matchedProp?.rebLine ?? 5.5;
    const praLine = matchedProp?.praLine ?? Math.floor(ptsLine + astLine + rebLine) - 0.5;

    return {
      id: String(starter.id),
      name: starter.name,
      number: starter.number,
      position: starter.position,
      teamName: teamName || currentTeamName,
      ppg,
      threePm,
      apg,
      projectedPoints: matchedProp?.projectedPoints ?? ppg,
      pointsLine: ptsLine,
      overPointsProb: matchedProp?.overPointsProb ?? 60,
      projected3pm: matchedProp?.projected3pm ?? threePm,
      threePointersLine,
      over3pmProb: matchedProp?.over3pmProb ?? 56,
      astLine,
      overAstProb: matchedProp?.overAstProb,
      rebLine,
      overRebProb: matchedProp?.overRebProb,
      praLine,
      overPraProb: matchedProp?.overPraProb,
      isInjured: starter.isInjured,
      injuryStatus: starter.injuryStatus
    };
  };

  const handleOpenPlayerFromCourt = (starter: BasketballStarterPlayer | BasketballBenchPlayer, teamName: string) => {
    setSelectedPlayerModal({
      sport: 'NBA',
      fixtureId: payload.fixture.id,
      matchTitle: `${homeTeam.name} vs ${awayTeam.name}`,
      homeTeamName: homeTeam.name,
      awayTeamName: awayTeam.name,
      matchDate: payload.fixture.date,
      matchTime: payload.fixture.time,
      matchStatus: payload.fixture.status,
      player: resolveNBAPlayerLiveProps(starter, teamName)
    });
  };

  return (
    <div className="space-y-3 text-xs">
      {/* View Mode Conmutador (Vista Cancha vs Lista por Equipo) */}
      <div className="flex items-center justify-between p-1 bg-[#141311] rounded-xl border border-[#38342e] gap-1 font-mono">
        <button
          type="button"
          onClick={() => setCourtViewMode('COURT')}
          className={`flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 border whitespace-nowrap ${
            courtViewMode === 'COURT'
              ? 'bg-[#1f1d1a] border-[#38342e] text-white shadow-2xs font-bold'
              : 'bg-transparent border-transparent text-[#b0a798] hover:text-white'
          }`}
        >
          <LayoutGrid className="w-3 h-3 shrink-0 text-[#e2b95f]" />
          <span>Vista Cancha</span>
        </button>
        <button
          type="button"
          onClick={() => setCourtViewMode('LIST')}
          className={`flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 border whitespace-nowrap ${
            courtViewMode === 'LIST'
              ? 'bg-[#1f1d1a] border-[#38342e] text-white shadow-2xs font-bold'
              : 'bg-transparent border-transparent text-[#b0a798] hover:text-white'
          }`}
        >
          <List className="w-3 h-3 shrink-0 text-[#e2b95f]" />
          <span>Lista por Equipo</span>
        </button>
      </div>

      {nbaData.status === 'UNAVAILABLE' && (
        <LineupUnavailableNotice text="No tenemos los jugadores de este partido, por eso no mostramos el quinteto." />
      )}

      {/* 2D HORIZONTAL COURT VIEW */}
      {courtViewMode === 'COURT' && (
        <BasketballCourt25D
          homeStarters={nbaData.homeStarters}
          awayStarters={nbaData.awayStarters}
          homeTeam={{ name: homeTeam.name, logo: homeTeam.logo }}
          awayTeam={{ name: awayTeam.name, logo: awayTeam.logo }}
          homeBench={nbaData.homeBench}
          awayBench={nbaData.awayBench}
          isLive={payload.fixture.status === 'IN_PLAY'}
          liveScore={payload.fixture.currentScore}
          liveClock={payload.fixture.liveClock}
          livePeriod={payload.fixture.livePeriod}
          quarters={payload.fixture.quarters}
          liveSituation={payload.fixture.liveSituation}
          arenaName={nbaData.arenaName}
          arenaCity={nbaData.arenaCity}
          leagueName={payload.fixture.league?.name || 'NBA · Temporada Regular'}
          matchDateLabel={payload.fixture.date}
          matchTimeLabel={payload.fixture.time}
          isConfirmed={isNBAConfirmed}
          onSelectPlayer={handleOpenPlayerFromCourt}
        />
      )}

      {/* LIST VIEW (Team by Team) */}
      {courtViewMode === 'LIST' && (
        <div className="space-y-3">
          {/* Team Selector Switcher */}
          <div className="grid grid-cols-2 p-1 bg-[#141311] rounded-xl border border-[#38342e] gap-1 text-center font-mono">
            <button
              type="button"
              onClick={() => setSelectedTeam('HOME')}
              className={`py-1.5 px-3 rounded-lg flex items-center justify-center gap-2 transition-all cursor-pointer font-semibold ${
                selectedTeam === 'HOME'
                  ? 'bg-[#1f1d1a] text-white border border-[#38342e] shadow-2xs font-bold'
                  : 'text-[#b0a798] hover:text-white'
              }`}
            >
              {homeTeam.logo?.trim() ? (
                <img
                  src={homeTeam.logo}
                  alt=""
                  className="w-4 h-4 object-contain shrink-0"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              ) : null}
              <span className="truncate">{homeTeam.name}</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedTeam('AWAY')}
              className={`py-1.5 px-3 rounded-lg flex items-center justify-center gap-2 transition-all cursor-pointer font-semibold ${
                selectedTeam === 'AWAY'
                  ? 'bg-[#1f1d1a] text-white border border-[#38342e] shadow-2xs font-bold'
                  : 'text-[#b0a798] hover:text-white'
              }`}
            >
              {awayTeam.logo?.trim() ? (
                <img
                  src={awayTeam.logo}
                  alt=""
                  className="w-4 h-4 object-contain shrink-0"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              ) : null}
              <span className="truncate">{awayTeam.name}</span>
            </button>
          </div>

          {/* Header: DT */}
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-[#1f1d1a] border border-[#38342e] shadow-2xs">
            <div className="flex items-center gap-2">
              {currentLogo?.trim() ? (
                <img
                  src={currentLogo}
                  alt=""
                  className="w-5 h-5 object-contain"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              ) : null}
              <span className="font-semibold text-white text-xs">{currentTeamName}</span>
            </div>
            <div className="text-[11px] font-mono text-[#b0a798]">
              {currentCoach && `📋 ${currentCoach}`}
            </div>
          </div>

          {currentStarters.length === 0 ? null : (
            <>

          {/* Starters List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 px-1">
              <span className="flex items-center gap-1">
                <UserCheck className="w-3.5 h-3.5 text-amber-600" />
                <span>{isNBAConfirmed ? 'Quinteto Inicial Titular' : 'Plantel de referencia'}</span>
              </span>
              <span className={`font-semibold text-[10px] ${isNBAConfirmed ? 'text-emerald-700' : 'text-amber-700'}`}>{isNBAConfirmed ? 'OFICIAL' : 'SIN CONFIRMAR'}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {currentStarters.map((player) => {
                const resolvedPlayer = resolveNBAPlayerLiveProps(player, currentTeamName);

                const handleOpenNBAModal = () => {
                  setSelectedPlayerModal({
                    sport: 'NBA',
                    fixtureId: payload.fixture.id,
                    matchTitle: `${homeTeam.name} vs ${awayTeam.name}`,
                    homeTeamName: homeTeam.name,
                    awayTeamName: awayTeam.name,
                    matchDate: payload.fixture.date,
                    matchTime: payload.fixture.time,
                    matchStatus: payload.fixture.status,
                    player: resolvedPlayer
                  });
                };

                return (
                  <div
                    key={player.id}
                    className="p-2.5 rounded-xl bg-[#1f1d1a] border border-[#38342e] flex items-center justify-between gap-2 hover:border-[#e2b95f]/50 transition-colors shadow-2xs"
                  >
                    <div
                      onClick={handleOpenNBAModal}
                      className="flex items-center gap-2 min-w-0 cursor-pointer flex-1 group"
                    >
                      <div className="w-7 h-7 rounded-lg bg-[#141311] border border-[#38342e] flex items-center justify-center font-mono font-semibold text-xs text-[#e2b95f] shrink-0 group-hover:border-[#e2b95f]/60 transition-colors">
                        {player.position}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-white text-xs flex items-center gap-1.5 flex-wrap group-hover:text-[#e2b95f] transition-colors">
                          <span className="truncate">#{player.number} {player.name}</span>
                          {player.isInjured && (
                            <span className="px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-400 font-mono text-[9.5px] font-semibold border border-rose-500/30 shrink-0">
                              🚑 {player.injuryStatus || 'GTD'}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-[#b0a798] tracking-tight flex items-center gap-1.5 flex-wrap">
                          <span className="text-[#e2b95f] font-semibold">{player.ppg} PPG</span>
                          <span>·</span>
                          <span>{player.threePm} 3PM</span>
                          <span>·</span>
                          <span>{player.apg} APG</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center shrink-0">
                      <button
                        type="button"
                        onClick={handleOpenNBAModal}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-semibold transition-all cursor-pointer flex items-center gap-1 border ${
                          'bg-[#141311] hover:bg-[#292622] text-white border-[#38342e] hover:border-[#e2b95f]/60'
                        }`}
                        title="Ver estadísticas del jugador"
                      >
                        <BarChart2 className="w-3 h-3 text-[#e2b95f]" />
                        <span>Stats & Props</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Bench & Injuries for List View */}
          <div className="space-y-2 pt-2 border-t border-[#38342e]">
            <span className="text-[11px] font-mono text-[#b0a798] font-medium block px-1">
              🔄 Rotación de Banco & Bajas
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {currentBench.map((sub) => {
                const resolvedBench = resolveNBAPlayerLiveProps(sub, currentTeamName);
                const handleOpenNBABenchModal = () => {
                  setSelectedPlayerModal({
                    sport: 'NBA',
                    fixtureId: payload.fixture.id,
                    matchTitle: `${homeTeam.name} vs ${awayTeam.name}`,
                    homeTeamName: homeTeam.name,
                    awayTeamName: awayTeam.name,
                    matchDate: payload.fixture.date,
                    matchTime: payload.fixture.time,
                    matchStatus: payload.fixture.status,
                    player: resolvedBench
                  });
                };

                return (
                  <div
                    key={sub.id}
                    onClick={handleOpenNBABenchModal}
                    className={`p-2 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition-colors group shadow-2xs ${
                      sub.isInjured
                        ? 'bg-rose-500/10 hover:bg-rose-500/20 border-rose-500/30 text-rose-300'
                        : 'bg-[#1f1d1a] hover:bg-[#292622] border-[#38342e] text-white hover:border-[#e2b95f]/50'
                    }`}
                    title="Haz clic para ver estadísticas y cuotas del jugador"
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="w-5 h-5 rounded bg-[#141311] border border-[#38342e] text-[#b0a798] font-mono text-[10px] font-semibold flex items-center justify-center shrink-0 group-hover:border-[#e2b95f]/60">
                        {sub.position}
                      </span>
                      <span className="text-xs truncate font-medium text-white group-hover:text-[#e2b95f] transition-colors">#{sub.number} {sub.name}</span>
                      {sub.isInjured && (
                        <span className="px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-400 border border-rose-500/30 text-[9.5px] font-mono font-semibold shrink-0">
                          🚑 {sub.injuryStatus || 'Out'}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] font-mono tabular-nums text-[#e2b95f] group-hover:underline shrink-0 font-semibold flex items-center gap-1">
                      <BarChart2 className="w-3 h-3 text-[#e2b95f]" />
                      <span>{sub.ppg} PTS</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
            </>
          )}
        </div>
      )}

      {/* Player Stats & Props Modal */}
      <PlayerStatsModal
        payload={selectedPlayerModal}
        isOpen={Boolean(selectedPlayerModal)}
        onClose={() => setSelectedPlayerModal(null)}
      />
    </div>
  );
};
