import React, { useState } from 'react';
import type { BasketballCenter, BoxPlayer } from '../../services/basketballCenter';
import { gameTeamName } from '../../services/basketballTopics';
import type { NBAMatchFixture } from '../../types';
import { PlayerCard, Tiles } from '../soccer/PlayerSheet';
import { Crest } from '../soccer/shared';
import { Note } from './parts';

const SIDES = ['home', 'away'] as const;
const made = (value: string) => value.replace('-', ' de ');

export const BasketPlayers: React.FC<{ f: NBAMatchFixture; center: BasketballCenter }> = ({ f, center }) => {
  const [side, setSide] = useState<0 | 1>(0);
  const [openId, setOpenId] = useState<string | null>(null);

  const team = side === 0 ? f.homeTeam : f.awayTeam;
  const name = gameTeamName(f, SIDES[side]);
  const players = center.players[side];
  const leaders = center.leaders[side];
  const absences = center.absences[side];
  const open = players.find((p) => p.id === openId);

  const group = (title: string, list: BoxPlayer[]) => list.length > 0 && (
    <div className="gx-box">
      <h3>{title}</h3>
      <div className="gx-plh" aria-hidden="true"><span /><span /><span>Pts</span><span>Reb</span><span>Ast</span></div>
      {list.map((p) => (
        <button
          type="button" className="gx-pl b" key={p.id} onClick={() => setOpenId(p.id)}
          aria-label={`Ver a ${p.name}: ${p.points} puntos, ${p.rebounds} rebotes, ${p.assists} asistencias`}
        >
          <span className="gx-d num">{p.number}</span>
          <span>{p.name}<small>{p.minutes} {p.minutes === 1 ? 'minuto' : 'minutos'}</small></span>
          <span className="gx-d">{p.points}</span>
          <span className="gx-d o">{p.rebounds}</span>
          <span className="gx-d o">{p.assists}</span>
        </button>
      ))}
    </div>
  );

  return (
    <>
      <div className="gx-box gx-squad">
        <div className="gx-sw" role="group" aria-label="Equipo">
          {SIDES.map((key, i) => (
            <button type="button" key={key} aria-pressed={side === i} onClick={() => setSide(i as 0 | 1)}>
              <Crest src={i ? f.awayTeam.logo : f.homeTeam.logo} /><span>{gameTeamName(f, key)}</span>
            </button>
          ))}
        </div>
      </div>
      {center.state === 'pre' ? (
        leaders.length > 0 ? (
          <div className="gx-box">
            <h3>Los mejores de {name}</h3>
            <p className="gx-empty">Promedio por partido esta temporada.</p>
            {leaders.map((l) => (
              <div className="gx-pl" key={l.label}>
                <span className="gx-d num">{l.number}</span>
                <span>{l.player}<small>{l.label}</small></span>
                <span className="gx-d">{l.value}</span>
              </div>
            ))}
          </div>
        ) : <Note title="Jugadores">Todavía no hay datos de los jugadores de {name}.</Note>
      ) : players.length > 0 ? (
        <>
          {group('Titulares', players.filter((p) => p.starter))}
          {group('Suplentes', players.filter((p) => !p.starter))}
        </>
      ) : <Note title="Jugadores">Todavía no se han publicado los números de los jugadores.</Note>}
      {absences.length > 0 && center.state !== 'post' && (
        <div className="gx-box">
          <h3>Bajas y dudas</h3>
          {absences.map((a) => (
            <div className="gx-li" key={a.player}><span>{a.player}</span><span className="gx-out">{a.out ? 'No juega' : 'En duda'}</span></div>
          ))}
        </div>
      )}
      {open && (
        <PlayerCard number={open.number} name={open.name} crest={team.logo} detail={`${name} · ${open.starter ? 'titular' : 'suplente'}`} onClose={() => setOpenId(null)}>
          <section>
            <h3>{center.state === 'in' ? 'En lo que va del partido' : 'En este partido'}</h3>
            <Tiles items={[
              ['Puntos', open.points], ['Rebotes', open.rebounds], ['Asistencias', open.assists],
              ['Tiros', made(open.shots)], ['Triples', made(open.threes)], ['Tiros libres', made(open.freeThrows)],
              ['Robos', open.steals], ['Tapones', open.blocks], ['Pérdidas', open.turnovers]
            ]} />
            <p className="gx-empty">Jugó {open.minutes} {open.minutes === 1 ? 'minuto' : 'minutos'}.</p>
          </section>
        </PlayerCard>
      )}
    </>
  );
};
