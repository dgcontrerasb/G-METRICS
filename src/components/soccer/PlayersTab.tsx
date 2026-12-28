import React, { useState } from 'react';
import type { MatchFixture } from '../../types';
import type { CenterPlayer, MatchCenter, PlayerNumbers, Side } from '../../services/matchCenter';
import { teamColor, teamName } from '../../services/soccerTopics';
import { PlayerSheet } from './PlayerSheet';
import { Crest } from './shared';

const Badges: React.FC<{ p: CenterPlayer }> = ({ p }) => (
  <>
    {Array.from({ length: p.stats?.goals || 0 }, (_, i) => <span key={i} role="img" aria-label="Gol">⚽</span>)}
    {(p.stats?.yellow || 0) > 0 && <i className="gx-cy" role="img" aria-label="Tarjeta amarilla" />}
    {(p.stats?.red || 0) > 0 && <i className="gx-cr" role="img" aria-label="Tarjeta roja" />}
    {p.wentOff && <span role="img" aria-label="Salió" className="off">↓</span>}
    {p.cameOn && <span role="img" aria-label="Entró" className="on">↑</span>}
  </>
);

/** Blanco o negro según cuál se lee mejor sobre la camiseta. */
const inkOn = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#1b1712' : '#fff';
};

const Shirt: React.FC<{ color: string; number: string }> = ({ color, number }) => (
  <svg viewBox="0 0 48 44" aria-hidden="true">
    <path d="M16 3L4 9l-3 11 8 3 1-3v21h28V20l1 3 8-3-3-11-12-6c-2 4-14 4-16 0z" fill={color} stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M10 20v21h7V5zM16 3c2 4 14 4 16 0l-3-1H19z" fill="#0002" />
    <text x="24" y="30" textAnchor="middle" fill={inkOn(color)}>{number}</text>
  </svg>
);

const TOPS: [keyof PlayerNumbers, string][] = [
  ['onTarget', 'Remates al arco'], ['shots', 'Remates'], ['goals', 'Goles'], ['assists', 'Asistencias'],
  ['foulsMade', 'Faltas'], ['foulsWon', 'Faltas recibidas'], ['saves', 'Atajadas']
];

export const PlayersTab: React.FC<{ f: MatchFixture; center: MatchCenter | null | undefined }> = ({ f, center }) => {
  const [side, setSide] = useState<Side>('home');
  const [open, setOpen] = useState<{ side: Side; id: string } | null>(null);
  const [top, setTop] = useState<keyof PlayerNumbers>('onTarget');

  if (center === undefined) return <div className="gx-box"><p className="gx-empty">Buscando las alineaciones…</p></div>;
  if (!center?.teams) {
    return (
      <div className="gx-box">
        <h3>{center?.state === 'pre' ? 'Alineación por confirmar' : 'Sin alineación'}</h3>
        <p className="gx-empty">
          {center === null ? 'No pudimos traer la alineación. Intenta de nuevo en un momento.'
            : center.state === 'pre' ? 'Los titulares suelen publicarse cerca de una hora antes del partido. Aparecerán aquí apenas salgan.'
            : 'ESPN no publicó la alineación de este partido.'}
        </p>
      </div>
    );
  }

  const team = center.teams[side];
  const color = side === 'home'
    ? teamColor(f.homeTeam.color, f.homeTeam.alternateColor)
    : teamColor(f.awayTeam.color, f.awayTeam.alternateColor, '#45413b');
  const everyone = (['home', 'away'] as const).flatMap((s) =>
    [...center.teams![s].lines.flat(), ...center.teams![s].bench].map((p) => ({ s, p })));
  const tops = TOPS.filter(([key]) => everyone.some(({ p }) => (p.stats?.[key] || 0) > 0));
  const current = tops.find(([key]) => key === top) || tops[0];
  const ranking = current
    ? everyone.filter(({ p }) => (p.stats?.[current[0]] || 0) > 0)
        .sort((a, b) => b.p.stats![current[0]] - a.p.stats![current[0]]).slice(0, 6)
    : [];
  const selected = open && everyone.find(({ s, p }) => s === open.side && p.id === open.id);
  const played = team.bench.filter((p) => p.cameOn);
  const waiting = team.bench.filter((p) => !p.cameOn);
  const count = team.lines.length;

  return (
    <>
      <div className="gx-box gx-squad">
        <div className="gx-sw" role="group" aria-label="Equipo">
          {(['home', 'away'] as const).map((s) => (
            <button type="button" key={s} aria-pressed={side === s} onClick={() => setSide(s)}>
              <Crest src={s === 'home' ? f.homeTeam.logo : f.awayTeam.logo} /><span>{teamName(f, s)}</span>
            </button>
          ))}
        </div>
        <div className="gx-pitch">
          <svg viewBox="0 0 360 470" preserveAspectRatio="none" fill="none" aria-hidden="true">
            <path d="M34 6H326L358 464H2Z" fill="#3b7341" />
            {[0, 2, 4, 6].map((i) => {
              const y = 6 + i * 57.25, k = (n: number) => 34 - (32 * (n - 6)) / 458;
              return <path key={i} d={`M${k(y)} ${y}H${360 - k(y)}L${360 - k(y + 57.25)} ${y + 57.25}H${k(y + 57.25)}Z`} fill="#437e49" />;
            })}
            <g stroke="#fffb" strokeWidth="2">
              <path d="M34 6H326L358 464H2Z" />
              <path d="M126 6c0 60 108 60 108 0" />
              <path d="M84 464l5-88h182l5 88M136 464l2-36h84l2 36M145 376c8-26 62-26 70 0" />
            </g>
          </svg>
          {team.lines.map((line, i) => (
            <div className="gx-line" key={i} style={{ top: `${count > 1 ? 88 - (i * 78) / (count - 1) : 50}%`, width: `${97 - i * 2.4}%` }}>
              {line.map((p) => (
                <button type="button" key={p.id} onClick={() => setOpen({ side, id: p.id })} aria-label={`Ver a ${p.name}`}>
                  <span className="gx-shirt">
                    <Shirt color={i === 0 ? '#2b2823' : color} number={p.number} />
                    <span className="gx-bdg"><Badges p={p} /></span>
                  </span>
                  <span className="nm">{p.shortName}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
        <p className="gx-empty">{team.formation && <><b>Formación {team.formation}.</b> </>}Toca un jugador para ver sus números.</p>
      </div>

      {current && (
        <div className="gx-box">
          <h3>Los que más destacan</h3>
          <div className="gx-chips" role="group" aria-label="Qué comparar">
            {tops.map(([key, label]) => (
              <button type="button" key={key} aria-pressed={current[0] === key} onClick={() => setTop(key)}>{label}</button>
            ))}
          </div>
          {ranking.map(({ s, p }) => (
            <button type="button" className="gx-pl" key={s + p.id} onClick={() => setOpen({ side: s, id: p.id })}>
              <Crest src={s === 'home' ? f.homeTeam.logo : f.awayTeam.logo} />
              <span>{p.name}</span>
              <span className="gx-d">{p.stats![current[0]]}</span>
            </button>
          ))}
        </div>
      )}

      {([['Entraron desde el banco', played], ['Suplentes', waiting]] as const).map(([title, players]) => players.length > 0 && (
        <div className="gx-box" key={title}>
          <h3>{title}</h3>
          {players.map((p) => (
            <button type="button" className="gx-pl" key={p.id} onClick={() => setOpen({ side, id: p.id })}>
              <span className="gx-d num">{p.number}</span>
              <span>{p.name}</span>
              <span className="gx-bdg"><Badges p={p} /></span>
            </button>
          ))}
        </div>
      ))}

      {selected && (
        <PlayerSheet
          key={selected.p.id}
          player={selected.p}
          team={teamName(f, selected.s)}
          crest={selected.s === 'home' ? f.homeTeam.logo : f.awayTeam.logo}
          state={center.state}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
};
