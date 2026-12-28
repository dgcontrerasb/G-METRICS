import React, { useEffect, useState } from 'react';
import type { MatchAnalysis, MatchFixture, TimelineEventItem } from '../../types';
import { fetchMatchDetail, knownMatchDetail, type MatchDetailData } from '../../services/apiService';
import { describePlay, type MatchCenter, type MatchPlay, type PlayKind } from '../../services/matchCenter';
import type { MatchHistory, RecentMatch } from '../../services/matchHistory';
import {
  TOPICS, buildMatchPicks, clockLabel, isFinishedMatch, isLiveMatch, offInfo, teamColor, teamName,
  type MatchPicks, type TopicKey
} from '../../services/soccerTopics';
import { ProGate } from '../ProGate';
import { LiveField } from './LiveField';
import { PlayerSheet } from './PlayerSheet';
import { PlayersTab, type PlayerRef } from './PlayersTab';
import { Crest, LeagueTag, Mark, pct } from './shared';
import { project, Turf, type Point } from './Turf';

type FieldTopic = Exclude<TopicKey, 'rec'>;
type Tab = 'picks' | 'field' | 'data' | 'history' | 'players';

const SPOTS: Record<FieldTopic, Point> = { win: [0.5, 0.36], goals: [0.87, 0.6], corners: [0.88, 0.1], cards: [0.3, 0.86] };

const Field: React.FC<{ picks: MatchPicks; topic: FieldTopic; onTopic: (t: FieldTopic) => void }> = ({ picks, topic, onTopic }) => (
  <div className="gx-field">
    <Turf />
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
        <small>Pronóstico principal, el que cuenta en los aciertos</small>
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
        <h3>Pronósticos de prueba</h3>
        <p className="gx-empty">No suman en los aciertos. Los usamos para probar y mejorar la app.</p>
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

const TIMELINE: PlayKind[] = ['goal', 'own-goal', 'penalty-goal', 'penalty-miss', 'yellow', 'red', 'sub', 'var'];
const FROM_EVENT: Partial<Record<TimelineEventItem['type'], PlayKind>> = {
  GOAL: 'goal', YELLOW_CARD: 'yellow', RED_CARD: 'red', SUBSTITUTION: 'sub'
};

/** Respaldo con lo que ya trae la lista, mientras llega (o si falla) el detalle del partido. */
const listedPlays = (f: MatchFixture): MatchPlay[] =>
  (f.liveEvents || [])
    .filter((e) => FROM_EVENT[e.type])
    .sort((x, y) => minuteOf(x) - minuteOf(y))
    .map((e) => ({
      id: e.id, kind: FROM_EVENT[e.type]!, side: e.teamSide === 'HOME' ? 'home' : 'away',
      clock: e.displayMinute || `${e.minute}'`, player: e.playerPrimary, other: e.playerSecondary
    }));

const EventIcon: React.FC<{ kind: PlayKind }> = ({ kind }) =>
  kind === 'goal' || kind === 'own-goal' || kind === 'penalty-goal' ? <Ball />
    : kind === 'yellow' ? <i className="gx-cy" aria-hidden="true" />
    : kind === 'red' ? <i className="gx-cr" aria-hidden="true" />
    : <span aria-hidden="true">{kind === 'sub' ? '⇄' : kind === 'var' ? '▢' : '✕'}</span>;

const DataTab: React.FC<{ f: MatchFixture; center: MatchCenter | null | undefined }> = ({ f, center }) => {
  const live = center?.state === 'in' || isLiveMatch(f);
  if (!live && !isFinishedMatch(f) && center?.state !== 'post') {
    return (
      <div className="gx-box">
        <h3>Aún no empieza</h3>
        <p className="gx-empty">Aquí verás las tarjetas, las estadísticas y el minuto a minuto del partido.</p>
      </div>
    );
  }
  const s = f.liveStats;
  const cards = center?.cards || (s && {
    home: { yellow: s.home.yellowCards, red: s.home.redCards }, away: { yellow: s.away.yellowCards, red: s.away.redCards }
  });
  const rows: [string, number, number, string][] = center?.stats.length
    ? center.stats
    : s
    ? ([
        // 50-50 exacto es el valor de relleno cuando no hay dato de posesión.
        ['Posesión', s.home.possessionPct, s.away.possessionPct, '%'],
        ['Remates', s.home.shots, s.away.shots, ''],
        ['Remates al arco', s.home.shotsOnTarget, s.away.shotsOnTarget, ''],
        ['Córners', s.home.corners, s.away.corners, ''],
        ['Faltas', s.home.foulsCommitted, s.away.foulsCommitted, '']
      ] as [string, number, number, string][]).filter(([n, x, y]) => x + y > 0 && !(n === 'Posesión' && x === 50 && y === 50))
    : [];
  const timeline = center?.plays.length ? center.plays.filter((p) => TIMELINE.includes(p.kind)) : listedPlays(f);
  // En vivo interesa lo último; en un partido terminado, la historia desde el comienzo.
  const events = live ? [...timeline].reverse() : timeline;
  return (
    <>
      {center?.shootout && (
        <div className="gx-box">
          <h3>Tanda de penales</h3>
          {(['home', 'away'] as const).map((side) => (
            <div className="gx-kicks" key={side}>
              <p>{teamName(f, side)}<span className="gx-d">{center.shootout![side].filter((k) => k.scored).length}</span></p>
              {center.shootout![side].map((k, i) => <span key={i}><Mark hit={k.scored} />{k.player}</span>)}
            </div>
          ))}
        </div>
      )}
      {cards && (
        <div className="gx-box">
          <h3>Tarjetas</h3>
          <div className="gx-cardz">
            {(['home', 'away'] as const).map((side) => {
              const { yellow: y, red: r } = cards[side];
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
            {events.map((e) => {
              const { title, detail } = describePlay(e);
              return (
                <div className="gx-ev" key={e.id}>
                  <span className="gx-d">{e.clock}</span>
                  <EventIcon kind={e.kind} />
                  <span>{title}<small>{[detail, e.side && teamName(f, e.side)].filter(Boolean).join(' · ')}</small></span>
                </div>
              );
            })}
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
  const [detail, setDetail] = useState<MatchDetailData | null | undefined>(() => knownMatchDetail(f.espnEventId));
  const [attempt, setAttempt] = useState(0);
  const [player, setPlayer] = useState<PlayerRef | null>(null);

  // Un solo pedido trae todo. Se repite cada 20 s en vivo y cada 2 min antes de empezar.
  useEffect(() => {
    setDetail(knownMatchDetail(f.espnEventId));
    setPlayer(null);
    if (!f.espnEventId) { setDetail(null); return; }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const next = document.hidden ? undefined : await fetchMatchDetail(f.espnEventId!);
      if (!alive) return;
      if (next) setDetail(next);
      else if (next === null) setDetail((prev) => prev || null);
      if (next !== null && next?.center.state !== 'post') timer = setTimeout(load, next?.center.state === 'pre' ? 120_000 : 20_000);
      else if (next === null) timer = setTimeout(load, 60_000);
    };
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [f.espnEventId, attempt]);

  const center = detail && detail.center;
  const history = detail && detail.history;
  const lineup = player && center?.teams?.[player.side];
  const chosen = lineup ? [...lineup.lines.flat(), ...lineup.bench].find((p) => p.id === player.id) : undefined;

  const score = isLiveMatch(f) || isFinishedMatch(f) ? f.currentScore : undefined;
  const off = offInfo(f);
  const idle = f.status === 'CANCELLED' || f.status === 'POSTPONED';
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
          <div className="gx-d">{score ? `${score.home} - ${score.away}` : f.time}<small className={off ? 'off' : undefined}>{off ? off.label : score ? clockLabel(f) : f.date}</small></div>
          <div><Crest src={f.awayTeam.logo} /><p>{teamName(f, 'away')}</p></div>
        </div>
        <p className="gx-meta">
          {venue && <>{venue}{city ? `, ${city}` : ''}<br /></>}
          {(!idle || referee) && `Árbitro: ${referee || (isFinishedMatch(f) ? 'sin dato' : 'por confirmar')}`}
        </p>
      </div>
      <div className="gx-tabs" role="group" aria-label="Información del partido">
        {([['picks', 'Pronósticos'], ['field', 'Cancha'], ['data', 'Datos'], ['history', 'Historial'], ['players', 'Jugadores']] as const).map(([k, n]) => (
          <button type="button" key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{n}</button>
        ))}
      </div>
      {off && <div className="gx-box gx-off"><h3>{`Partido ${off.label.toLowerCase()}`}</h3><p>{off.text}</p></div>}
      {tab === 'picks' && (
        <ProGate isPro={isPro} featureName="Pronósticos del partido" className="m-3">
          <PicksTab key={f.id} f={f} a={analysis} history={history} startTopic={startTopic === 'rec' ? 'win' : startTopic} />
        </ProGate>
      )}
      {tab !== 'picks' && detail === null && (
        <div className="gx-box gx-retry">
          <p>No pudimos traer los detalles de este partido.</p>
          <button type="button" className="gx-btn" onClick={() => { setDetail(undefined); setAttempt((n) => n + 1); }}>Intentar de nuevo</button>
        </div>
      )}
      {tab === 'field' && <LiveField key={f.id} f={f} center={center} idle={idle} onPlayer={setPlayer} />}
      {tab === 'data' && !idle && <DataTab f={f} center={center} />}
      {tab === 'history' && detail !== null && <HistoryTab f={f} history={history} />}
      {tab === 'players' && !idle && detail !== null && <PlayersTab key={f.id} f={f} center={center} onPlayer={setPlayer} />}
      {player && chosen && center && (
        <PlayerSheet
          key={chosen.id}
          player={chosen}
          team={teamName(f, player.side)}
          crest={player.side === 'home' ? f.homeTeam.logo : f.awayTeam.logo}
          state={center.state}
          onClose={() => setPlayer(null)}
        />
      )}
    </article>
  );
};
