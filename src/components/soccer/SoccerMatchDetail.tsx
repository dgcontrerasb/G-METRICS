import React, { useEffect, useMemo, useState } from 'react';
import type { MatchAnalysis, MatchFixture, TimelineEventItem } from '../../types';
import { fetchMatchHistory } from '../../services/apiService';
import type { MatchHistory, RecentMatch } from '../../services/matchHistory';
import {
  TOPICS, buildMatchPicks, clockLabel, isFinishedMatch, isLiveMatch, teamColor, teamName,
  type MatchPicks, type TopicKey
} from '../../services/soccerTopics';
import { LineupRosterTab } from '../LineupRosterTab';
import { ProGate } from '../ProGate';
import { Crest, LeagueTag, Mark, pct } from './shared';

type FieldTopic = Exclude<TopicKey, 'rec'>;
type Tab = 'picks' | 'history' | 'match' | 'lineup';
type Point = [number, number];

/* Cancha en perspectiva: (u, v) van de 0 a 1 a lo largo y a lo ancho del campo. */
const project = (u: number, v: number): Point => {
  const top = 250, bottom = 348, y0 = 16, y1 = 246;
  const q = (v * top) / (bottom * (1 - v) + v * top);
  return [180 + (u - 0.5) * (top + (bottom - top) * q), y0 + (y1 - y0) * q];
};
const path = (pts: Point[]) =>
  pts.map((pt, i) => (i ? 'L' : 'M') + project(...pt).map((n) => n.toFixed(1)).join(' ')).join('');
const rect = (a: number, b: number, c: number, d: number) => path([[a, b], [c, b], [c, d], [a, d], [a, b]]);
const arc = (cx: number, cy: number, rx: number, ry: number, from: number, to: number) =>
  path(Array.from({ length: 41 }, (_, i): Point => {
    const t = from + ((to - from) * i) / 40;
    return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
  }));
const goal = (u: number, dir: number) => {
  const a = project(u, 0.42), b = project(u, 0.58), h = 26, k = dir * 11;
  return `M${a[0]} ${a[1]}v${-h}L${b[0]} ${b[1] - h}v${h}M${a[0]} ${a[1] - h}l${k} 5v${h - 5}M${b[0]} ${b[1] - h}l${k} 5v${h - 5}M${a[0] + k} ${a[1] - h + 5}L${b[0] + k} ${b[1] - h + 5}`;
};
const LINES =
  rect(0, 0, 1, 1) + path([[0.5, 0], [0.5, 1]]) + arc(0.5, 0.5, 0.087, 0.135, 0, 2 * Math.PI) +
  rect(0, 0.2, 0.157, 0.8) + rect(0.843, 0.2, 1, 0.8) + rect(0, 0.365, 0.052, 0.635) + rect(0.948, 0.365, 1, 0.635) +
  arc(0.105, 0.5, 0.087, 0.135, -0.93, 0.93) + arc(0.895, 0.5, 0.087, 0.135, Math.PI - 0.93, Math.PI + 0.93);
const EDGE = ([[-0.03, -0.05], [1.03, -0.05], [1.03, 1.03], [-0.03, 1.03]] as Point[]).map((pt) => project(...pt).join(' '));
const SPOTS: Record<FieldTopic, Point> = { win: [0.5, 0.36], goals: [0.87, 0.6], corners: [0.88, 0.1], cards: [0.3, 0.86] };

const Field: React.FC<{ picks: MatchPicks; topic: FieldTopic; onTopic: (t: FieldTopic) => void }> = ({ picks, topic, onTopic }) => (
  <div className="gx-field">
    <svg viewBox="0 0 360 262" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="gx-light" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#000" stopOpacity=".38" /><stop offset=".45" stopColor="#fff" stopOpacity=".07" /><stop offset="1" stopColor="#fff" stopOpacity=".13" />
        </linearGradient>
      </defs>
      <path d={`M${EDGE.join('L')}Z`} fill="#2c5a34" />
      <path d={`M${EDGE[3]}L${EDGE[2]}l-3 9H${project(-0.03, 1.03)[0] + 3}Z`} fill="#1c3b22" />
      {Array.from({ length: 10 }, (_, i) => (
        <path key={i} d={rect(i / 10, 0, (i + 1) / 10, 1)} fill={i % 2 ? '#376e3e' : '#3f7a45'} />
      ))}
      <path d={rect(0, 0, 1, 1)} fill="url(#gx-light)" />
      <path d={LINES} stroke="#fffc" strokeWidth="1.6" />
      <path d={goal(0, -1) + goal(1, 1)} stroke="#fff" strokeWidth="2" />
    </svg>
    {TOPICS.filter((t) => t.key !== 'rec').map((t) => {
      const key = t.key as FieldTopic;
      const [x, y] = project(...SPOTS[key]);
      return (
        <button
          type="button"
          key={key}
          aria-pressed={topic === key}
          style={{ left: `${x / 3.6}%`, top: `${y / 2.62}%` }}
          onClick={() => onTopic(key)}
        >
          <span><span>{t.name}</span><span className="gx-d">{pct(picks.picks[key].prob)}</span></span>
        </button>
      );
    })}
  </div>
);

function reasons(f: MatchFixture, a: MatchAnalysis, h: MatchHistory | null | undefined): string[] {
  const out: string[] = [];
  const home = teamName(f, 'home');
  const away = teamName(f, 'away');
  const n = h?.headToHead.length || 0;
  if (h && n > 1) {
    const aboutGoals = /goles|marca|gol /i.test(buildMatchPicks(f, a).picks.rec.label);
    if (aboutGoals) {
      const goals = h.headToHead.reduce((s, m) => s + m.homeScore + m.awayScore, 0);
      out.push(`Hubo ${(goals / n).toFixed(1)} goles por partido en sus últimos ${n} enfrentamientos.`);
    } else {
      out.push(`Últimos ${n} enfrentamientos: ${home} ganó ${winsOf(h, h.homeId)}, ${away} ganó ${winsOf(h, h.awayId)}.`);
    }
  }
  if (h && h.homeRecent.length >= 3 && h.awayRecent.length >= 3) {
    const wins = (l: RecentMatch[]) => l.filter((m) => m.result === 'W').length;
    out.push(`${home} ganó ${wins(h.homeRecent)} de sus últimos ${h.homeRecent.length} y ${away} ganó ${wins(h.awayRecent)} de ${h.awayRecent.length}.`);
  }
  out.push(`Se esperan ${a.dixonColes.totalXG.toFixed(1)} goles en el partido.`);
  return out;
}

const winsOf = (h: MatchHistory, id: string) =>
  h.headToHead.filter((m) => m.homeScore !== m.awayScore && (m.homeScore > m.awayScore ? m.home.id : m.away.id) === id).length;

const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' });

const PicksTab: React.FC<{
  f: MatchFixture; a: MatchAnalysis; history: MatchHistory | null | undefined; startTopic: FieldTopic;
}> = ({ f, a, history, startTopic }) => {
  const [topic, setTopic] = useState<FieldTopic>(startTopic);
  const data = buildMatchPicks(f, a);
  const { rec } = data.picks;
  const t = data.topics[topic];
  const max = t.bars ? Math.max(...t.bars.map((b) => b.prob)) : 1;
  return (
    <>
      <div className="gx-best"><div>
        <small>Pronóstico recomendado</small>
        <div className="r"><span className="gx-d">{rec.label}</span><span className="gx-d">{pct(rec.prob)}</span></div>
        <ul>{reasons(f, a, history).map((x) => <li key={x}>{x}</li>)}</ul>
        {rec.hit !== null && <p className="res"><Mark hit={rec.hit} />{rec.hit ? 'Se cumplió' : 'No se cumplió'}</p>}
      </div></div>
      <div className="gx-sec" style={{ padding: '20px 14px 4px' }}><h2>Explora el partido</h2><span>Toca un escudo</span></div>
      <Field picks={data} topic={topic} onTopic={setTopic} />
      <div className="gx-box">
        <h3>{t.question}</h3>
        <div className="gx-opts">
          {t.options.map((o, i) => (
            <div key={o.label} className={`gx-op${i === t.best ? ' top' : ''}`}>
              <span className="gx-d">{pct(o.prob)}</span>{o.short}<Mark hit={o.hit} />
            </div>
          ))}
        </div>
        <p>{t.note}</p>
        {t.bars && (
          <div className="gx-dist" aria-hidden="true">
            {t.bars.map((b) => (
              <div key={b.label} className={b.on ? 'on' : ''}>
                <i style={{ height: `${Math.max(2, (b.prob / max) * 88)}px` }} />{b.label}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="gx-box">
        <h3>{data.hits ? `${data.hits.won} de ${data.hits.total} pronósticos cumplidos` : 'Todos los pronósticos'}</h3>
        {data.list.map((x) => (
          <div className="gx-li" key={x.topic}>
            <span>{x.label}<small>{x.topic}</small></span>
            <span className="gx-d">{pct(x.prob)}</span>
            {x.hit === null ? <span /> : <Mark hit={x.hit} />}
          </div>
        ))}
      </div>
    </>
  );
};

const HistoryTab: React.FC<{ f: MatchFixture; history: MatchHistory | null | undefined }> = ({ f, history: h }) => {
  if (h === undefined) return <div className="gx-box"><p className="gx-empty">Buscando el historial…</p></div>;
  if (h === null) return <div className="gx-box"><h3>Historial</h3><p className="gx-empty">No pudimos traer el historial de este partido.</p></div>;
  const homeWins = winsOf(h, h.homeId);
  const awayWins = winsOf(h, h.awayId);
  const draws = h.headToHead.length - homeWins - awayWins;
  return (
    <>
      <div className="gx-box">
        <h3>Últimos enfrentamientos</h3>
        {h.headToHead.length ? (
          <>
            <div className="gx-three">
              <span><span className="gx-d">{homeWins}</span>{teamName(f, 'home')}</span>
              <span><span className="gx-d">{draws}</span>{draws === 1 ? 'Empate' : 'Empates'}</span>
              <span><span className="gx-d">{awayWins}</span>{teamName(f, 'away')}</span>
            </div>
            <div className="gx-bar">
              <i style={{ flex: homeWins }} /><i className="mid" style={{ flex: draws }} /><i className="end" style={{ flex: awayWins }} />
            </div>
            {h.headToHead.map((m) => (
              <div className="gx-hh" key={m.id}>
                <small>{longDate(m.date)}{m.competition ? ` · ${m.competition}` : ''}</small>
                <span className={m.homeScore > m.awayScore ? 'w' : ''}>{m.home.name}</span>
                <Crest src={m.home.logo} />
                <span className="gx-d">{m.homeScore} - {m.awayScore}</span>
                <Crest src={m.away.logo} />
                <span className={m.awayScore > m.homeScore ? 'w' : ''}>{m.away.name}</span>
              </div>
            ))}
          </>
        ) : (
          <p className="gx-empty">No hay enfrentamientos anteriores registrados entre estos equipos.</p>
        )}
      </div>
      <div className="gx-box">
        <h3>Cómo vienen</h3>
        {([['home', h.homeRecent], ['away', h.awayRecent]] as const).map(([side, list]) => (
          <React.Fragment key={side}>
            <div className="gx-fh"><Crest src={side === 'home' ? f.homeTeam.logo : f.awayTeam.logo} />{teamName(f, side)}</div>
            {list.length ? list.map((m) => (
              <div className="gx-fm" key={m.id}>
                <b className={m.result}>{{ W: 'G', D: 'E', L: 'P' }[m.result]}</b>
                <span>{m.atHome ? 'vs.' : 'en casa de'} {m.opponent}<small>{longDate(m.date)}</small></span>
                <span className="gx-d">{m.goalsFor} - {m.goalsAgainst}</span>
              </div>
            )) : <p className="gx-empty">Sin partidos recientes registrados.</p>}
          </React.Fragment>
        ))}
        <p className="gx-empty">G: ganó, E: empató, P: perdió. El marcador muestra primero los goles del equipo.</p>
      </div>
    </>
  );
};

const Ball = () => (
  <svg viewBox="0 0 20 20" role="img" aria-label="Gol">
    <circle cx="10" cy="10" r="8.5" fill="#fff" stroke="#222" strokeWidth="1.5" /><path d="M10 6l3.6 2.6-1.4 4.2H7.8L6.4 8.6z" fill="#222" />
  </svg>
);

/** Minuto con el tiempo añadido como decimales: 45'+2' va después de 45' y antes de 46'. */
const minuteOf = (e: TimelineEventItem) => e.minute + (Number(e.displayMinute?.match(/\+\s*(\d+)/)?.[1]) || 0) / 100;

const MatchTab: React.FC<{ f: MatchFixture }> = ({ f }) => {
  if (!isLiveMatch(f) && !isFinishedMatch(f)) {
    return (
      <div className="gx-box">
        <h3>Aún no empieza</h3>
        <p className="gx-empty">Aquí verás el marcador, las tarjetas, los córners y el minuto a minuto del partido.</p>
      </div>
    );
  }
  const s = f.liveStats;
  const events = (f.liveEvents || [])
    .filter((e) => ['GOAL', 'YELLOW_CARD', 'RED_CARD', 'SUBSTITUTION'].includes(e.type))
    .sort((x, y) => minuteOf(x) - minuteOf(y));
  const rows: [string, number, number, string][] = s
    ? ([
        // 50-50 exacto es el valor de relleno cuando no hay dato de posesión.
        ['Posesión', s.home.possessionPct, s.away.possessionPct, '%'],
        ['Remates', s.home.shots, s.away.shots, ''],
        ['Remates al arco', s.home.shotsOnTarget, s.away.shotsOnTarget, ''],
        ['Córners', s.home.corners, s.away.corners, ''],
        ['Faltas', s.home.foulsCommitted, s.away.foulsCommitted, '']
      ] as [string, number, number, string][]).filter(([n, x, y]) => x + y > 0 && !(n === 'Posesión' && x === 50 && y === 50))
    : [];
  return (
    <>
      {s && (
        <div className="gx-box">
          <h3>Tarjetas</h3>
          <div className="gx-cardz">
            {(['home', 'away'] as const).map((side) => {
              const { yellowCards: y, redCards: r } = s[side];
              return (
                <div key={side}>
                  {teamName(f, side)}
                  <span className="gx-cs" aria-hidden="true">
                    {Array.from({ length: y }, (_, i) => <i className="gx-cy" key={`y${i}`} />)}
                    {Array.from({ length: r }, (_, i) => <i className="gx-cr" key={`r${i}`} />)}
                  </span>
                  {y} {y === 1 ? 'amarilla' : 'amarillas'}{r > 0 && `, ${r} ${r === 1 ? 'roja' : 'rojas'}`}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {rows.length > 0 && (
        <div className="gx-box">
          <h3>Estadísticas</h3>
          <div className="gx-three" style={{ margin: '10px 0' }}><b>{teamName(f, 'home')}</b><b>{teamName(f, 'away')}</b></div>
          {rows.map(([name, x, y, unit]) => (
            <div className="gx-st" key={name}>
              <p><span className="gx-d">{Math.round(x)}{unit}</span><span>{name}</span><span className="gx-d">{Math.round(y)}{unit}</span></p>
              <div className="gx-bar"><i style={{ flex: x }} /><i className="end" style={{ flex: y }} /></div>
            </div>
          ))}
        </div>
      )}
      <div className="gx-box">
        <h3>Minuto a minuto</h3>
        {events.length ? (
          <div style={{ marginTop: 10 }}>
            {events.map((e) => (
              <div className="gx-ev" key={e.id}>
                <span className="gx-d">{e.displayMinute || `${e.minute}'`}</span>
                {e.type === 'GOAL' ? <Ball />
                  : e.type === 'SUBSTITUTION' ? <span role="img" aria-label="Cambio">⇄</span>
                  : <i className={e.type === 'RED_CARD' ? 'gx-cr' : 'gx-cy'} role="img" aria-label={e.type === 'RED_CARD' ? 'Tarjeta roja' : 'Tarjeta amarilla'} />}
                <span>
                  {e.playerPrimary || (e.type === 'GOAL' ? 'Gol' : e.type === 'SUBSTITUTION' ? 'Cambio' : 'Tarjeta')}
                  {e.type === 'SUBSTITUTION' && e.playerSecondary && ` por ${e.playerSecondary}`}
                  <small>{e.teamSide === 'HOME' ? teamName(f, 'home') : teamName(f, 'away')}</small>
                </span>
              </div>
            ))}
          </div>
        ) : <p className="gx-empty">Todavía no tenemos el detalle de las jugadas de este partido.</p>}
      </div>
    </>
  );
};

const known = (value: string | undefined, fillers: RegExp) => (value && !fillers.test(value) ? value : null);

export const SoccerMatchDetail: React.FC<{
  fixture: MatchFixture;
  analysis: MatchAnalysis;
  startTopic: TopicKey;
  isPro: boolean;
  isFavorite: boolean;
  onToggleFavorite: (id: string) => void;
  onClose?: () => void;
}> = ({ fixture: f, analysis, startTopic, isPro, isFavorite, onToggleFavorite, onClose }) => {
  const [tab, setTab] = useState<Tab>('picks');
  const [history, setHistory] = useState<MatchHistory | null | undefined>(undefined);
  const lineupPayload = useMemo(() => ({ type: 'SOCCER' as const, fixture: f, analysis }), [f, analysis]);

  useEffect(() => {
    let alive = true;
    setHistory(undefined);
    if (!f.espnEventId) setHistory(null);
    else fetchMatchHistory(f.espnEventId).then((h) => alive && setHistory(h));
    return () => { alive = false; };
  }, [f.espnEventId]);

  const score = isLiveMatch(f) || isFinishedMatch(f) ? f.currentScore : undefined;
  const venue = known(f.venue?.name, /^(estadio (principal|oficial)|por confirmar)?$/i);
  const city = known(f.venue?.city, /^(por confirmar|sede( oficial)?|ciudad)?$/i);
  const referee = known(f.referee?.name, /^(por confirmar|árbitro.*)?$/i);

  return (
    <article className="gx gx-sheet" aria-label={`${teamName(f, 'home')} contra ${teamName(f, 'away')}`}>
      <div
        className="gx-hero"
        style={{
          '--a': teamColor(f.homeTeam.color, f.homeTeam.alternateColor),
          '--b': teamColor(f.awayTeam.color, f.awayTeam.alternateColor, '#45413b')
        } as React.CSSProperties}
      >
        <div className="gx-top">
          {onClose ? <button type="button" onClick={onClose}>← Volver</button> : <span />}
          <button
            type="button"
            aria-pressed={isFavorite}
            aria-label={isFavorite ? 'Quitar de favoritos' : 'Guardar en favoritos'}
            onClick={() => onToggleFavorite(f.id)}
          >
            <svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" /></svg>
          </button>
        </div>
        <LeagueTag league={f.league} />
        <div className="gx-vs">
          <div><Crest src={f.homeTeam.logo} /><p>{teamName(f, 'home')}</p></div>
          <div className="gx-d">{score ? `${score.home} - ${score.away}` : f.time}<small>{score ? clockLabel(f) : f.date}</small></div>
          <div><Crest src={f.awayTeam.logo} /><p>{teamName(f, 'away')}</p></div>
        </div>
        <p className="gx-meta">
          {venue && <>{venue}{city ? `, ${city}` : ''}<br /></>}
          Árbitro: {referee || (isFinishedMatch(f) ? 'sin dato' : 'por confirmar')}
        </p>
      </div>
      <div className="gx-tabs" role="group" aria-label="Información del partido">
        {([['picks', 'Pronósticos'], ['history', 'Historial'], ['match', 'Partido'], ['lineup', 'Alineación']] as const).map(([k, n]) => (
          <button type="button" key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{n}</button>
        ))}
      </div>
      {tab === 'picks' && (
        <ProGate isPro={isPro} featureName="Pronósticos del partido" className="m-3">
          <PicksTab key={f.id} f={f} a={analysis} history={history} startTopic={startTopic === 'rec' ? 'win' : startTopic} />
        </ProGate>
      )}
      {tab === 'history' && <HistoryTab f={f} history={history} />}
      {tab === 'match' && <MatchTab f={f} />}
      {tab === 'lineup' && <div className="p-3"><LineupRosterTab payload={lineupPayload} /></div>}
    </article>
  );
};
