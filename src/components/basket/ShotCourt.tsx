import React, { useState } from 'react';
import type { BasketballCenter, CourtShot } from '../../services/basketballCenter';
import { gameTeamName } from '../../services/basketballTopics';
import type { NBAMatchFixture } from '../../types';
import { Crest } from '../soccer/shared';
import { Parquet, shotPoint } from './Parquet';
import { Note, courtColors } from './parts';

const periodName = (n: number) => (n <= 4 ? `cuarto ${n}` : `tiempo extra ${n - 4}`);

const describe = (s: CourtShot): string => {
  const what = s.three ? (s.made ? 'Triple' : 'Triple fallado') : s.made ? 'Canasta' : 'Tiro fallado';
  return s.player ? `${what} de ${s.player}` : what;
};

const Dot: React.FC<{ shot: CourtShot; active?: boolean; onPick?: () => void }> = ({ shot, active, onPick }) => {
  const [cx, cy] = shotPoint(shot.side, shot.x, shot.y);
  const r = active ? 6 : 4.2;
  const away = shot.side === 1;
  return (
    <g onClick={onPick} style={{ cursor: 'pointer' }}>
      <circle cx={cx} cy={cy} r="10" fill="transparent" />
      {active && <circle className="gx-ring" cx={cx} cy={cy} r="10" stroke="#fff" strokeWidth="2" />}
      {shot.made
        ? <circle cx={cx} cy={cy} r={r} fill={away ? '#8c2139' : '#e6bd66'} stroke={away ? '#fff' : '#2a1c00'} strokeWidth="1.2" />
        : <circle cx={cx} cy={cy} r={r - 0.8} fill="#0003" stroke={away ? '#ef9fb0' : '#f0cd7f'} strokeWidth="1.5" />}
    </g>
  );
};

/** Cada tiro del partido sobre la cancha, por cuartos. En vivo sigue el más reciente. */
export const ShotCourt: React.FC<{ f: NBAMatchFixture; center: BasketballCenter; /** Solo el conteo: los tiros van en la cancha en vivo. */ numbersOnly?: boolean }> = ({ f, center, numbersOnly }) => {
  const [chosenPeriod, setPeriod] = useState<number | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  if (center.state === 'pre') {
    return <Note title="Aún no empieza">Cuando arranque el partido verás aquí cada tiro sobre la cancha: quién lo hizo, desde dónde y si entró.</Note>;
  }
  if (!center.shots.length) {
    return <Note title="Sin tiros para mostrar">{center.state === 'in' ? 'Todavía no se ha publicado ningún tiro.' : 'No se publicó desde dónde fueron los tiros de este partido.'}</Note>;
  }

  const periods = [...new Set(center.shots.map((s) => s.period))];
  const period = chosenPeriod !== null && periods.includes(chosenPeriod) ? chosenPeriod : periods.at(-1)!;
  const shots = center.shots.filter((s) => s.period === period);
  const found = shots.findIndex((s) => s.id === picked);
  const index = found >= 0 ? found : shots.length - 1;
  const shot = shots[index];
  const following = center.state === 'in' && period === periods.at(-1);
  const go = (to: number) => setPicked(following && to === shots.length - 1 ? null : shots[to].id);
  const count = (side: 0 | 1, onlyThrees: boolean) => {
    const list = shots.filter((s) => s.side === side && (!onlyThrees || s.three));
    return `${list.filter((s) => s.made).length} de ${list.length}`;
  };
  const home = gameTeamName(f, 'home');
  const away = gameTeamName(f, 'away');

  return (
    <>
      <div className="gx-box gx-live">
        <h3>{numbersOnly ? 'Tiros por cuarto' : center.state === 'in' ? 'Los tiros en vivo' : 'Todos los tiros'}</h3>
        <div className="gx-chips" role="group" aria-label="Qué parte del partido ver">
          {periods.map((n) => (
            <button type="button" key={n} aria-pressed={n === period} onClick={() => { setPeriod(n === periods.at(-1) ? null : n); setPicked(null); }}>
              {n <= 4 ? 'Cuarto' : 'Extra'} <b>{n <= 4 ? n : n - 4}</b>
            </button>
          ))}
        </div>
        {!numbersOnly && <>
        <div className="gx-ends">
          <span><i className="b" /><Crest src={f.awayTeam.logo} />{away} ataca aquí</span>
          <span>{home} ataca aquí<Crest src={f.homeTeam.logo} /><i /></span>
        </div>
        <div className="gx-field">
          <Parquet {...courtColors(f)}>
            {shots.filter((s) => s !== shot).map((s) => <Dot key={s.id} shot={s} onPick={() => setPicked(s.id)} />)}
            <Dot key={`on-${shot.id}`} shot={shot} active />
          </Parquet>
        </div>
        <div className="gx-key">
          <span><svg viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5.5" fill="var(--gx-mut)" /></svg>Entró</span>
          <span><svg viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="var(--gx-mut)" strokeWidth="2" /></svg>Falló</span>
        </div>
        <div className="gx-now b">
          <button type="button" aria-label="Tiro anterior" disabled={index === 0} onClick={() => go(index - 1)}>‹</button>
          <div aria-live="polite">
            <span className="gx-d">{shot.clock}</span>
            <p>{describe(shot)}
              <small>
                {[shot.side ? away : home, shot.meters !== null && `desde ${shot.meters.toLocaleString('es-CO')} metros`, `iban ${shot.score.join(' - ')}`].filter(Boolean).join(' · ')}
              </small>
            </p>
          </div>
          <button type="button" aria-label="Tiro siguiente" disabled={index === shots.length - 1} onClick={() => go(index + 1)}>›</button>
        </div>
        </>}
      </div>
      <div className="gx-box">
        <h3>Tiros del {periodName(period)}</h3>
        <div className="gx-three" style={{ margin: '10px 0' }}><b>{home}</b><b>{away}</b></div>
        {([['Tiros anotados', false], ['Triples anotados', true]] as const).map(([label, threes]) => (
          <div className="gx-st" key={label}>
            <p><span className="gx-d">{count(0, threes)}</span><span>{label}</span><span className="gx-d">{count(1, threes)}</span></p>
          </div>
        ))}
      </div>
    </>
  );
};
