import React, { useState } from 'react';
import type { MatchFixture } from '../../types';
import { describePlay, type MatchCenter, type MatchPlay, type PlayKind } from '../../services/matchCenter';
import { teamName } from '../../services/soccerTopics';
import { Crest } from './shared';
import { project, Turf } from './Turf';

const SHOTS: PlayKind[] = ['goal', 'own-goal', 'penalty-goal', 'penalty-miss', 'on-target', 'off-target', 'blocked', 'woodwork'];
const GOALS: PlayKind[] = ['goal', 'own-goal', 'penalty-goal'];
type Filter = 'all' | 'shots' | 'corners' | 'fouls';
const FILTERS: [Filter, string, (p: MatchPlay) => boolean][] = [
  ['all', 'Todo', () => true],
  ['shots', 'Remates', (p) => SHOTS.includes(p.kind)],
  ['corners', 'Córners', (p) => p.kind === 'corner'],
  ['fouls', 'Faltas', (p) => p.kind === 'foul' || p.kind === 'handball']
];

const Marker: React.FC<{ play: MatchPlay; active: boolean; faded: number; onPick: () => void }> = ({ play, active, faded, onPick }) => {
  const [x, y] = project(...play.at!);
  const goal = GOALS.includes(play.kind);
  const r = (active ? 9 : 5.5) * (0.82 + 0.3 * (y / 262));
  const end = active && play.to ? project(...play.to) : null;
  const lift = end ? Math.min(34, Math.hypot(end[0] - x, end[1] - y) * 0.35) : 0;
  return (
    <g opacity={faded} onClick={onPick} style={{ cursor: 'pointer' }}>
      <circle cx={x} cy={y} r="13" fill="transparent" />
      {end && (
        <path
          className="gx-flight"
          d={`M${x} ${y}Q${(x + end[0]) / 2} ${Math.min(y, end[1]) - lift} ${end[0]} ${end[1]}`}
          stroke="#fff" strokeWidth="2.4" strokeLinecap="round" pathLength={1}
        />
      )}
      {active && <circle className="gx-ring" cx={x} cy={y} r={r + 5} stroke="#fff" strokeWidth="1.8" />}
      <ellipse cx={x + 1} cy={y + r * 0.75} rx={r} ry={r * 0.45} fill="#0006" />
      <circle cx={x} cy={y} r={r} fill={play.side === 'home' ? '#e6bd66' : '#8c2139'} stroke={play.side === 'home' ? '#2a1c00' : '#fff'} strokeWidth="1.5" />
      {goal && <path d={`M${x} ${y - r * 0.62}l${r * 0.6} ${r * 0.44}l${-r * 0.23} ${r * 0.7}h${-r * 0.74}l${-r * 0.23} ${-r * 0.7}z`} fill={play.side === 'home' ? '#2a1c00' : '#fff'} />}
    </g>
  );
};

/** Jugadas reales sobre la cancha. En vivo sigue la más reciente hasta que la persona elige otra. */
export const LiveField: React.FC<{ f: MatchFixture; center: MatchCenter }> = ({ f, center }) => {
  const live = center.state === 'in';
  const located = center.plays.filter((p) => p.at);
  const [filter, setFilter] = useState<Filter>(live ? 'all' : 'shots');
  const [picked, setPicked] = useState<string | null>(null);
  const matches = FILTERS.find(([k]) => k === filter)![2];
  const plays = located.filter(matches);
  const found = plays.findIndex((p) => p.id === picked);
  const index = found >= 0 ? found : plays.length - 1;
  const play = plays[index];
  const info = play && describePlay(play);
  const last = index === plays.length - 1;
  // En «Todo» solo se ve la jugada y las cuatro anteriores; en los demás, el mapa completo.
  const shown = filter === 'all'
    ? plays.slice(Math.max(0, index - 4), index + 1)
    : [...plays].sort((a, b) => Number(GOALS.includes(a.kind)) - Number(GOALS.includes(b.kind)));

  return (
    <div className="gx-box gx-live">
      <h3>{live ? 'La cancha en vivo' : 'Las jugadas en la cancha'}</h3>
      <div className="gx-chips" role="group" aria-label="Qué jugadas ver">
        {FILTERS.map(([key, label, test]) => (
          <button type="button" key={key} aria-pressed={filter === key} onClick={() => { setFilter(key); setPicked(null); }}>
            {label} <b>{located.filter(test).length}</b>
          </button>
        ))}
      </div>
      <div className="gx-ends">
        <span><i /><Crest src={f.homeTeam.logo} />{teamName(f, 'home')} →</span>
        <span>← {teamName(f, 'away')}<Crest src={f.awayTeam.logo} /><i className="b" /></span>
      </div>
      <div className="gx-field">
        <Turf>
          {shown.filter((p) => p !== play).map((p) => (
            <Marker
              key={p.id} play={p} active={false} onPick={() => setPicked(p.id)}
              faded={filter === 'all' ? 0.35 + 0.15 * shown.indexOf(p) : GOALS.includes(p.kind) ? 1 : 0.8}
            />
          ))}
          {play && <Marker key={`on-${play.id}`} play={play} active faded={1} onPick={() => undefined} />}
        </Turf>
      </div>
      {play && info ? (
        <div className="gx-now">
          <button type="button" aria-label="Jugada anterior" disabled={index === 0} onClick={() => setPicked(plays[index - 1].id)}>‹</button>
          <div aria-live="polite">
            <span className="gx-d">{play.clock}</span>
            <p>{info.title}<small>{[teamName(f, play.side!), info.detail].filter(Boolean).join(' · ')}</small></p>
          </div>
          <button
            type="button" aria-label="Jugada siguiente" disabled={last}
            onClick={() => setPicked(live && index + 1 === plays.length - 1 ? null : plays[index + 1].id)}
          >›</button>
        </div>
      ) : <p className="gx-empty">Todavía no hay jugadas de este tipo.</p>}
      {play && (live && !last
        ? <button type="button" className="gx-link" onClick={() => setPicked(null)}>Volver a la última jugada</button>
        : <p className="gx-empty">{live
            ? 'Se actualiza sola con cada jugada que registra ESPN. No es la posición del balón segundo a segundo.'
            : 'Toca un punto o usa las flechas para recorrer las jugadas.'}</p>)}
    </div>
  );
};
