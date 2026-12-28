import React from 'react';
import { Check, ChevronRight, MapPin, Star } from 'lucide-react';

interface FieldTeam {
  name: string;
  logo?: string;
  /** Probabilidad de ganar, 0-100 */
  winProb: number;
}

interface FieldMatchCardProps {
  sport: 'SOCCER' | 'BASKETBALL';
  home: FieldTeam;
  away: FieldTeam;
  /** Solo fútbol */
  drawProb?: number;
  score?: { home: number; away: number } | null;
  isLive: boolean;
  /** Reloj o estado ya resuelto por la fila */
  clock: React.ReactNode;
  venue?: string;
  /** Datos reales del partido en juego (córners, tarjetas, mercados cumplidos) */
  liveInfo?: React.ReactNode;
  pick?: { label: string; probability: number };
  isSelected: boolean;
  onToggleSelect?: () => void;
  isFavorite: boolean;
  onToggleFavorite?: () => void;
  onOpen: () => void;
}

const FIELD = {
  SOCCER: { home: '#17633a', draw: '#2f4a3f', away: '#1b4166', stripe: 'rgba(255,255,255,0.045)' },
  BASKETBALL: { home: '#8a5426', draw: '#8a5426', away: '#2b3a5c', stripe: 'rgba(0,0,0,0.07)' }
};

const Crest: React.FC<{ logo?: string }> = ({ logo }) =>
  logo?.trim() ? (
    <span className="w-9 h-9 shrink-0 rounded-full bg-white/90 flex items-center justify-center">
    <img
      src={logo}
      alt=""
      referrerPolicy="no-referrer"
      className="w-6 h-6 object-contain"
      onError={(e) => {
        e.currentTarget.parentElement!.style.display = 'none';
      }}
    />
    </span>
  ) : null;

/**
 * Fila de partido para móvil. El terreno se reparte según la probabilidad de cada
 * equipo: quien domina ocupa más cancha.
 */
export const FieldMatchCard: React.FC<FieldMatchCardProps> = ({
  sport,
  home,
  away,
  drawProb = 0,
  score,
  isLive,
  clock,
  venue,
  liveInfo,
  pick,
  isSelected,
  onToggleSelect,
  isFavorite,
  onToggleFavorite,
  onOpen
}) => {
  const total = Math.max(1, home.winProb + drawProb + away.winProb);
  const homeEdge = (home.winProb / total) * 100;
  const awayEdge = 100 - (away.winProb / total) * 100;
  const colors = FIELD[sport];
  const isSoccer = sport === 'SOCCER';
  const chalk = 'border-[rgba(255,255,255,0.22)]';
  const summary = `${home.name} ${Math.round(home.winProb)}%, ${isSoccer ? `empate ${Math.round(drawProb)}%, ` : ''}${away.name} ${Math.round(away.winProb)}%`;

  return (
    <div className="sm:hidden px-3 py-3 space-y-2">
      <div className="flex items-center gap-2 min-h-10">
        <span className="shrink-0">{clock}</span>
        {venue ? (
          <span className="flex items-center gap-1 min-w-0 text-[13px] leading-tight text-[var(--text-muted)]">
            <MapPin className="w-3.5 h-3.5 shrink-0 text-[#e2b95f]" />
            <span className="line-clamp-2">{venue}</span>
          </span>
        ) : null}
        <div className="flex items-center ml-auto shrink-0">
          {onToggleFavorite && (
            <button
              type="button"
              onClick={onToggleFavorite}
              aria-pressed={isFavorite}
              aria-label={isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
              className="w-10 h-10 flex items-center justify-center cursor-pointer"
            >
              <Star className={`w-5 h-5 ${isFavorite ? 'fill-[#e2b95f] text-[#e2b95f]' : 'text-[var(--text-muted)]'}`} />
            </button>
          )}
          {onToggleSelect && (
            <button
              type="button"
              onClick={onToggleSelect}
              aria-pressed={isSelected}
              aria-label={isSelected ? 'Quitar de la selección' : 'Seleccionar partido'}
              className="w-10 h-10 -mr-2 flex items-center justify-center cursor-pointer"
            >
              <span
                className={`w-[22px] h-[22px] rounded-md border-2 flex items-center justify-center ${
                  isSelected ? 'bg-[#e2b95f] border-[#e2b95f] text-slate-950' : 'border-[#8f8778] text-transparent'
                }`}
              >
                <Check className="w-4 h-4" strokeWidth={3} />
              </span>
            </button>
          )}
        </div>
      </div>

      <button
        type="button"
        data-tour="tour-h2h-btn"
        onClick={onOpen}
        aria-label={`Ver análisis. Probabilidad de ganar: ${summary}`}
        className="preserve-dark relative block w-full overflow-hidden rounded-lg text-left cursor-pointer active:brightness-110"
        style={{
          background: `linear-gradient(90deg, ${colors.home} ${homeEdge}%, ${colors.draw} ${homeEdge}%, ${colors.draw} ${awayEdge}%, ${colors.away} ${awayEdge}%)`
        }}
      >
        <span
          className="absolute inset-0"
          style={{
            background: isSoccer
              ? `repeating-linear-gradient(90deg, ${colors.stripe} 0 9%, transparent 9% 18%)`
              : `repeating-linear-gradient(0deg, ${colors.stripe} 0 1px, transparent 1px 9px)`
          }}
        />
        {/* Líneas de la cancha */}
        <span className={`absolute inset-1.5 border ${chalk} rounded-[3px]`}>
          <span className={`absolute left-1/2 inset-y-0 border-l ${chalk}`} />
          <span className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[76px] h-[76px] rounded-full border ${chalk}`} />
          <span className={`absolute left-0 inset-y-[20%] w-[15%] border ${chalk} border-l-0 ${isSoccer ? '' : 'rounded-r-full'}`} />
          <span className={`absolute right-0 inset-y-[20%] w-[15%] border ${chalk} border-r-0 ${isSoccer ? '' : 'rounded-l-full'}`} />
        </span>

        <span className="relative grid grid-cols-[1fr_76px_1fr] items-center gap-1 px-4 pt-3.5 pb-2 text-[#fafafa]">
          <span className="flex items-center gap-2">
            <Crest logo={home.logo} />
            <strong className="font-mono tabular-nums text-[22px] leading-none">{Math.round(home.winProb)}%</strong>
          </span>
          <span className="font-mono tabular-nums font-bold text-center whitespace-nowrap">
            {score ? (
              <span className={`${isSoccer ? 'text-[24px]' : 'text-[17px]'} ${isLive ? 'text-[#ffd84d]' : ''}`}>
                {score.home}-{score.away}
              </span>
            ) : (
              <span className="text-[15px]">VS</span>
            )}
          </span>
          <span className="flex items-center justify-end gap-2">
            <strong className="font-mono tabular-nums text-[22px] leading-none">{Math.round(away.winProb)}%</strong>
            <Crest logo={away.logo} />
          </span>
        </span>
        <span className="relative grid grid-cols-[1fr_auto_1fr] items-start gap-2 px-4 pb-3.5 text-[#fafafa]">
          <span className="font-bold text-[15px] leading-tight break-words">{home.name}</span>
          <span className="text-[12px] leading-tight pt-0.5 text-[#e8ecef]">
            {isSoccer ? `Empate ${Math.round(drawProb)}%` : ''}
          </span>
          <span className="font-bold text-[15px] leading-tight text-right break-words">{away.name}</span>
        </span>
      </button>

      {pick ? (
        <div className="preserve-dark flex items-stretch rounded-lg overflow-hidden bg-[#292622]">
          <button type="button" onClick={onOpen} className="flex-1 min-w-0 flex items-center gap-2 pl-3.5 pr-2 py-2.5 text-left cursor-pointer">
            <span className="flex-1 min-w-0">
              <span className="block text-[12px] text-[#a9b1bb]">Lo más probable</span>
              <span className="block text-[15px] leading-snug font-semibold text-[#fafafa]">{pick.label}</span>
            </span>
            <ChevronRight className="w-4 h-4 shrink-0 text-[#a9b1bb]" />
          </button>
          <span className="w-[92px] shrink-0 flex items-center justify-center bg-[#e2b95f]" style={{ color: '#14110a' }}>
            <strong className="font-mono tabular-nums text-[21px] leading-none">{pick.probability}%</strong>
          </span>
        </div>
      ) : null}

      {liveInfo ? <div className="text-[13px] text-[var(--text-muted)]">{liveInfo}</div> : null}
    </div>
  );
};
