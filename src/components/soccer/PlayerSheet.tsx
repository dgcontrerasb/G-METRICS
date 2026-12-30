import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fetchPlayerSeason } from '../../services/apiService';
import { positionName, type CenterPlayer, type MatchCenter, type SeasonRow } from '../../services/matchCenter';
import { Crest } from './shared';

const SEASON: [string, string][] = [
  ['starts', 'De titular'], ['totalGoals', 'Goles'], ['goalAssists', 'Asistencias'], ['totalShots', 'Remates'],
  ['shotsOnTarget', 'Al arco'], ['yellowCards', 'Amarillas']
];
const SEASON_KEEPER: [string, string][] = [
  ['starts', 'De titular'], ['saves', 'Atajadas'], ['goalsConceded', 'Goles en contra'], ['cleanSheet', 'Arco en cero'], ['yellowCards', 'Amarillas']
];

export const Tiles: React.FC<{ items: [string, number | string][] }> = ({ items }) => (
  <div className="gx-tiles">
    {items.map(([label, value]) => <div key={label}><span className="gx-d">{value}</span>{label}</div>)}
  </div>
);

/** Marco de la ficha de un jugador; lo comparten fútbol y baloncesto. */
export const PlayerCard: React.FC<{
  number: string; name: string; crest?: string; detail: string; onClose: () => void; children: React.ReactNode;
}> = ({ number, name, crest, detail, onClose, children }) => {
  const close = useRef(onClose);
  close.current = onClose;
  const closeButton = useRef<HTMLButtonElement>(null);

  // «Atrás» y Escape cierran solo la ficha, no el partido que está debajo.
  useEffect(() => {
    let popped = false;
    const before = document.activeElement as HTMLElement | null;
    window.history.pushState({ ...window.history.state, gmPlayer: true }, '');
    const onPop = () => { popped = true; close.current(); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      close.current();
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey, true);
    closeButton.current?.focus();
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onKey, true);
      if (!popped && window.history.state?.gmPlayer) window.history.back();
      before?.focus?.({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div className="gx gx-pop" role="dialog" aria-modal="true" aria-label={name} onClick={onClose}>
      <div className="gx-card" onClick={(e) => e.stopPropagation()}>
        <div className="gx-who">
          <span className="gx-d num">{number}</span>
          <div>
            <h2>{name}</h2>
            <p><Crest src={crest} />{detail}</p>
          </div>
          <button ref={closeButton} type="button" aria-label="Cerrar" onClick={onClose}>✕</button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
};

export const PlayerSheet: React.FC<{
  player: CenterPlayer; team: string; crest?: string; state: MatchCenter['state']; onClose: () => void;
}> = ({ player: p, team, crest, state, onClose }) => {
  const [season, setSeason] = useState<SeasonRow[] | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    if (/^\d+$/.test(p.id)) fetchPlayerSeason(p.id).then((rows) => alive && setSeason(rows));
    else setSeason(null);
    return () => { alive = false; };
  }, [p.id]);

  const keeper = /^GK?$/i.test(p.position);
  const s = p.stats;
  const played = p.starter || p.cameOn;
  const match: [string, number][] = !s ? [] : [
    ...(keeper ? [['Atajadas', s.saves], ['Goles en contra', s.conceded]] : [
      ['Goles', s.goals], ['Asistencias', s.assists], ['Remates', s.shots], ['Al arco', s.onTarget], ['Fuera de lugar', s.offsides]
    ]) as [string, number][],
    ['Faltas', s.foulsMade], ['Faltas recibidas', s.foulsWon], ['Amarillas', s.yellow],
    ...(s.red ? [['Rojas', s.red] as [string, number]] : [])
  ];
  const role = positionName(p.position);

  return (
    <PlayerCard number={p.number} name={p.name} crest={crest} detail={[team, role].filter(Boolean).join(' · ')} onClose={onClose}>
      {state !== 'pre' && (
        <section>
          <h3>En este partido</h3>
          {!played ? <p className="gx-empty">{state === 'in' ? 'Está en el banco.' : 'No entró a jugar.'}</p>
            : match.length ? <Tiles items={match} />
            : <p className="gx-empty">ESPN no publicó sus números de este partido.</p>}
        </section>
      )}
      <section>
        <h3>Su temporada</h3>
        {season === undefined ? <p className="gx-empty">Buscando sus números…</p>
          : season === null ? <p className="gx-empty">No pudimos traer sus números de temporada.</p>
          : season.length === 0 ? <p className="gx-empty">ESPN no tiene números de temporada para este jugador.</p>
          : season.map((row, i) => (
              <div key={`${row.competition}${i}`} className="gx-comp">
                <p>{row.competition}{row.team && row.team !== team && <small>{row.team}</small>}</p>
                <Tiles items={(keeper ? SEASON_KEEPER : SEASON).filter(([k]) => k in row.values).map(([k, label]) => [label, row.values[k]])} />
              </div>
            ))}
      </section>
    </PlayerCard>
  );
};
