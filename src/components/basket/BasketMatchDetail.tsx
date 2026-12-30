import React, { useId, useState } from 'react';
import { periodEnd, type BasketballCenter } from '../../services/basketballCenter';
import {
  BASKETBALL_TOPICS, buildBasketballPicks, gameClock, gameTeamName, isFinishedGame, isLiveGame, isNBA,
  type BasketballPicks, type BasketballTopic, type LinePick
} from '../../services/basketballTopics';
import { basketballReasons, seasonRecord } from '../../services/matchReasons';
import { fetchBasketballCenter, knownBasketballCenter } from '../../services/nbaApiService';
import type { NBAAnalysis, NBAMatchFixture } from '../../types';
import { ProGate } from '../ProGate';
import { LiveCourt } from '../court/LiveCourt';
import { Crest, DetailHero, Mark, NoForecast, pct, RetryBox, SavedNote, useMatchFeed } from '../soccer/shared';
import { project, type Point } from '../soccer/Turf';
import { BasketPlayers } from './BasketPlayers';
import { basketLeague } from './leagues';
import { Parquet } from './Parquet';
import { Note, courtColors } from './parts';
import { ShotCourt } from './ShotCourt';

type Tab = 'picks' | 'court' | 'data' | 'history' | 'players';
type Center = BasketballCenter | null | undefined;

const TABS: [Tab, string][] = [['picks', 'Pronósticos'], ['court', 'Cancha'], ['data', 'Datos'], ['history', 'Historial'], ['players', 'Jugadores']];
const SPOTS: Record<BasketballTopic, Point> = { win: [0.5, 0.42], pts: [0.8, 0.2], thr: [0.2, 0.2], q1: [0.24, 0.86], h1: [0.76, 0.86] };
const SIDES = ['home', 'away'] as const;
const FEED = { known: knownBasketballCenter, fetch: fetchBasketballCenter, stateOf: (c: BasketballCenter) => c.state };

const day = (value: string | number) =>
  new Date(value).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', timeZone: 'America/Bogota' });

const WinnerOptions: React.FC<{ f: NBAMatchFixture; picks: BasketballPicks }> = ({ f, picks: { win, chances, score: [h, v] } }) => {
  return (
    <>
      <div className="gx-opts">
        {SIDES.map((side) => {
          const top = (side === 'home') === win.homeFavorite;
          return (
            <div key={side} className={`gx-op${top ? ' top' : ''}`}>
              <span className="gx-d">{pct(chances[side === 'home' ? 0 : 1])}</span>{gameTeamName(f, side)}{top && <Mark hit={win.hit} />}
            </div>
          );
        })}
      </div>
      <p>{isNBA(f) ? `Se espera un ${h} a ${v}. En baloncesto no hay empate: siempre gana uno de los dos.` : 'En baloncesto no hay empate: siempre gana uno de los dos.'}</p>
    </>
  );
};

const LineOptions: React.FC<{ pick: LinePick; unit: string; closed: boolean }> = ({ pick, unit, closed }) => {
  const { line, over, prob, hit, count } = pick;
  const max = Math.max(pick.expected, line, count || 0) * 1.12;
  const options = [
    { label: `Más de ${line}`, prob: over ? prob : 100 - prob, top: over },
    { label: `Menos de ${line}`, prob: over ? 100 - prob : prob, top: !over }
  ];
  return (
    <>
      <div className="gx-opts">
        {options.map((o) => (
          <div key={o.label} className={`gx-op${o.top ? ' top' : ''}`}><span className="gx-d">{pct(o.prob)}</span>{o.label}{o.top && <Mark hit={hit} />}</div>
        ))}
      </div>
      <p>Se esperan {pick.expected} {unit}.</p>
      {count !== null && (
        <div className="gx-line2">
          <div className="rail" aria-hidden="true"><i style={{ width: `${(count / max) * 100}%` }} /><b style={{ left: `${(line / max) * 100}%` }} /></div>
          <p><span>{closed ? 'Hubo' : 'Van'} {count} {unit}</span><span>La raya marca {line}</span></p>
        </div>
      )}
    </>
  );
};

const PicksTab: React.FC<{ f: NBAMatchFixture; a: NBAAnalysis; center: Center; startTopic: BasketballTopic }> = ({ f, a, center, startTopic }) => {
  const [topic, setTopic] = useState<BasketballTopic>(startTopic);
  const picks = buildBasketballPicks(f, a);
  if (!picks) return <NoForecast />;
  const { win, trial } = picks;
  const periodClosed = (key: BasketballTopic) =>
    isFinishedGame(f) || (key === 'q1' && Boolean(f.quarters?.q1.isCompleted)) || (key === 'h1' && Boolean(f.quarters?.q2.isCompleted));
  return (
    <>
      <div className="gx-best"><div>
        <small>Pronóstico principal, el que cuenta en los aciertos</small>
        <div className="r"><span className="gx-d">{win.label}</span><span className="gx-d">{pct(win.prob)}</span></div>
        <ul>{basketballReasons(f, picks, center).map((x) => <li key={x}>{x}</li>)}</ul>
        {win.hit !== null && <p className="res"><Mark hit={win.hit} />{win.hit ? 'Se cumplió' : 'No se cumplió'}</p>}
        <SavedNote at={picks.savedAt} />
      </div></div>
      {!trial ? (
        <div className="gx-box">
          <h3>Solo damos el ganador</h3>
          <p className="gx-empty">De este torneo no tenemos datos suficientes para puntos ni triples.</p>
          <WinnerOptions f={f} picks={picks} />
        </div>
      ) : (
        <>
          <div className="gx-sec" style={{ padding: '20px 14px 4px' }}><h2>Explora el partido</h2><span>Toca un escudo</span></div>
          <div className="gx-field">
            <Parquet {...courtColors(f)} />
            {BASKETBALL_TOPICS.map(({ key, name }) => {
              const [x, y] = project(...SPOTS[key]);
              return (
                <button type="button" key={key} aria-pressed={topic === key} style={{ left: `${x / 3.6}%`, top: `${y / 2.62}%` }} onClick={() => setTopic(key)}>
                  <span><span>{name}</span><span className="gx-d">{pct(key === 'win' ? win.prob : trial[key].prob)}</span></span>
                </button>
              );
            })}
          </div>
          <div className="gx-box">
            <h3>{BASKETBALL_TOPICS.find((t) => t.key === topic)!.question}</h3>
            {topic === 'win'
              ? <WinnerOptions f={f} picks={picks} />
              : <LineOptions pick={trial[topic]} unit={topic === 'thr' ? 'triples' : 'puntos'} closed={periodClosed(topic)} />}
          </div>
          <div className="gx-box">
            <h3>Pronósticos de prueba</h3>
            <p className="gx-empty">No suman en los aciertos. Los usamos para probar y mejorar la app.</p>
            {BASKETBALL_TOPICS.flatMap(({ key, name }) => key === 'win' ? [] : [(
              <div className="gx-li" key={key}>
                <span>{trial[key].label}<small>{name}</small></span>
                <span className="gx-d">{pct(trial[key].prob)}</span>
                {trial[key].hit === null ? <span /> : <Mark hit={trial[key].hit} />}
              </div>
            )])}
          </div>
        </>
      )}
    </>
  );
};

/** Ventaja de cada equipo a lo largo del partido: arriba el local, abajo el visitante. */
const LeadChart: React.FC<{ f: NBAMatchFixture; center: BasketballCenter }> = ({ f, center }) => {
  const id = useId();
  const { leads } = center;
  const W = 340, H = 130, MID = 65;
  const last = leads.at(-1)![0];
  const periods = Math.max(4, center.periods[0].length);
  const end = periodEnd(periods);
  const best = [Math.max(0, ...leads.map(([, d]) => d)), Math.max(0, ...leads.map(([, d]) => -d))];
  const scale = 48 / Math.max(8, ...best);
  const x = (second: number) => ((second / end) * W).toFixed(1);
  const shape = `M0 ${MID}${leads.map(([t, d]) => `H${x(t)}V${(MID - d * scale).toFixed(1)}`).join('')}H${x(center.state === 'post' ? end : last)}V${MID}Z`;
  return (
    <div className="gx-box">
      <h3>Quién iba ganando</h3>
      <svg className="gx-run" viewBox={`0 0 ${W} ${H + 4}`} role="img" aria-label="Ventaja de cada equipo durante el partido">
        <defs>
          <clipPath id={`${id}a`}><rect width={W} height={MID} /></clipPath>
          <clipPath id={`${id}b`}><rect y={MID} width={W} height={H} /></clipPath>
        </defs>
        {Array.from({ length: periods - 1 }, (_, i) => <path key={i} d={`M${x(periodEnd(i + 1))} 8V${H - 8}`} stroke="var(--gx-ln)" />)}
        <path d={shape} fill="var(--gx-fill)" clipPath={`url(#${id}a)`} />
        <path d={shape} fill="var(--gx-wbg)" clipPath={`url(#${id}b)`} />
        <path d={`M0 ${MID}H${W}`} stroke="var(--gx-mid)" strokeWidth="1.5" />
      </svg>
      <div className="gx-three" style={{ marginTop: 4 }}>
        <span>Dorado: {gameTeamName(f, 'home')}. Máxima ventaja, {best[0]}.</span>
        <span>Burdeos: {gameTeamName(f, 'away')}. Máxima ventaja, {best[1]}.</span>
      </div>
    </div>
  );
};

const DataTab: React.FC<{ f: NBAMatchFixture; center: BasketballCenter }> = ({ f, center }) => {
  if (center.state === 'pre') return <Note title="Aún no empieza">Aquí verás el marcador por cuartos, quién iba ganando y las estadísticas.</Note>;
  const columns = Math.max(4, center.periods[0].length);
  return (
    <>
      <div className="gx-box">
        <h3>Puntos por cuarto</h3>
        <table className="gx-q">
          <thead><tr><th scope="col"><span className="sr-only">Equipo</span></th>{Array.from({ length: columns }, (_, i) => <th scope="col" key={i}>{i < 4 ? i + 1 : `E${i - 3}`}</th>)}<th scope="col">Total</th></tr></thead>
          <tbody>
            {SIDES.map((side, s) => {
              const mine = center.periods[s];
              const theirs = center.periods[1 - s];
              return (
                <tr key={side}>
                  <th scope="row"><span><Crest src={(s ? f.awayTeam : f.homeTeam).logo} />{gameTeamName(f, side)}</span></th>
                  {Array.from({ length: columns }, (_, i) => <td key={i} className={mine[i] < theirs[i] ? 'lo' : ''}>{mine[i] ?? '–'}</td>)}
                  <td>{mine.reduce((sum, n) => sum + n, 0)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {columns > 4 && <p className="gx-empty">E1, E2…: tiempos extra.</p>}
      </div>
      {center.leads.length > 4 && <LeadChart f={f} center={center} />}
      {center.stats.length > 0 && (
        <div className="gx-box">
          <h3>Estadísticas</h3>
          <div className="gx-three" style={{ margin: '10px 0' }}><b>{gameTeamName(f, 'home')}</b><b>{gameTeamName(f, 'away')}</b></div>
          {center.stats.map(({ label, values: [x, y], unit }) => (
            <div className="gx-st" key={label}>
              <p><span className="gx-d">{Math.round(x)}{unit}</span><span>{label}</span><span className="gx-d">{Math.round(y)}{unit}</span></p>
              <div className="gx-bar"><i style={{ flex: x || 0.01 }} /><i className="end" style={{ flex: y || 0.01 }} /></div>
            </div>
          ))}
        </div>
      )}
    </>
  );
};

const HistoryTab: React.FC<{ f: NBAMatchFixture; center: BasketballCenter }> = ({ f, center }) => (
  <>
    <div className="gx-box">
      <h3>Esta temporada entre ellos</h3>
      {center.series.length ? center.series.map((g) => {
        const [host, guest] = g.sameHome ? SIDES : ([...SIDES].reverse() as ('home' | 'away')[]);
        const logo = (side: 'home' | 'away') => (side === 'home' ? f.homeTeam : f.awayTeam).logo;
        return (
          <div className="gx-hh" key={g.id}>
            <small>{day(g.date)}</small>
            <span className={g.score[0] > g.score[1] ? 'w' : ''}>{gameTeamName(f, host)}</span>
            <Crest src={logo(host)} />
            <span className="gx-d">{g.score.join(' - ')}</span>
            <Crest src={logo(guest)} />
            <span className={g.score[1] > g.score[0] ? 'w' : ''}>{gameTeamName(f, guest)}</span>
          </div>
        );
      }) : <p className="gx-empty">No encontramos otros partidos entre ellos esta temporada.</p>}
    </div>
    <div className="gx-box">
      <h3>Cómo vienen</h3>
      {SIDES.map((side, i) => {
        const total = seasonRecord(f, side);
        return (
          <React.Fragment key={side}>
            <div className="gx-fh"><Crest src={(i ? f.awayTeam : f.homeTeam).logo} />{gameTeamName(f, side)}{total && `: ${total}`}</div>
            {center.form[i].length ? center.form[i].map((g) => (
              <div className="gx-fm" key={g.id}>
                <b className={g.won ? 'W' : 'L'}>{g.won ? 'G' : 'P'}</b>
                <span>{g.atHome ? 'vs.' : 'en casa de'} {g.opponent}<small>{day(g.date)}</small></span>
                <span className="gx-d">{g.scored} - {g.allowed}</span>
              </div>
            )) : center.state === 'pre' && <p className="gx-empty">Sin partidos recientes registrados.</p>}
          </React.Fragment>
        );
      })}
      <p className="gx-empty">
        {center.form.some((list) => list.length)
          ? 'G: ganó, P: perdió. Primero van los puntos del equipo.'
          : center.state !== 'pre' && 'Los últimos partidos de cada equipo solo se publican antes de empezar.'}
      </p>
    </div>
  </>
);

const ONLY_SCORE: Record<Exclude<Tab, 'picks'>, [string, string]> = {
  court: ['Sin tiros para mostrar', 'De este torneo solo tenemos el marcador.'],
  data: ['Datos', 'De este torneo solo tenemos el marcador.'],
  history: ['Historial', 'De este torneo no tenemos los partidos anteriores.'],
  players: ['Jugadores', 'De este torneo no tenemos los datos de los jugadores.']
};

export const BasketMatchDetail: React.FC<{
  fixture: NBAMatchFixture;
  analysis: NBAAnalysis;
  startTopic: BasketballTopic;
  isPro: boolean;
  isFavorite: boolean;
  onToggleFavorite: (id: string) => void;
  onClose?: () => void;
}> = ({ fixture: f, analysis, startTopic, isPro, isFavorite, onToggleFavorite, onClose }) => {
  const [tab, setTab] = useState<Tab>('picks');
  // ESPN solo publica jugadas, jugadores e historial completos de la NBA.
  const detailed = isNBA(f);
  const [center, retry] = useMatchFeed(detailed ? f.espnEventId : undefined, FEED);
  const score = isLiveGame(f) || isFinishedGame(f) ? f.currentScore : undefined;
  const place = [f.arena.name, f.arena.city].filter(Boolean).join(', ');

  return (
    <article className="gx gx-sheet" aria-label={`${gameTeamName(f, 'home')} contra ${gameTeamName(f, 'away')}`}>
      <DetailHero
        league={basketLeague(f)}
        home={{ ...f.homeTeam, name: gameTeamName(f, 'home') }}
        away={{ ...f.awayTeam, name: gameTeamName(f, 'away') }}
        middle={score ? `${score.home} - ${score.away}` : f.time}
        status={score || f.offLabel ? gameClock(f).label : day(f.startTimestamp ?? `${f.date}T12:00:00-05:00`)}
        isFavorite={isFavorite}
        onToggleFavorite={() => onToggleFavorite(f.id)}
        onClose={onClose}
      >{place}</DetailHero>
      <div className="gx-tabs" role="group" aria-label="Información del partido">
        {TABS.map(([key, name]) => <button type="button" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{name}</button>)}
      </div>
      {tab === 'picks' ? (
        <ProGate isPro={isPro} featureName="Pronósticos del partido" className="m-3">
          <PicksTab f={f} a={analysis} center={center} startTopic={startTopic} />
        </ProGate>
      ) : !detailed ? <Note title={ONLY_SCORE[tab][0]}>{ONLY_SCORE[tab][1]}</Note>
        : center === null ? <RetryBox onRetry={retry} />
        : center === undefined ? <Note>Buscando los datos del partido…</Note>
        : tab === 'court' ? (center.state === 'pre' ? <ShotCourt f={f} center={center} /> : (
          <LiveCourt
            key={f.id} sport="b" espnId={f.espnEventId} fallback={<ShotCourt f={f} center={center} />}
            teams={[{ name: gameTeamName(f, 'home'), logo: f.homeTeam.logo }, { name: gameTeamName(f, 'away'), logo: f.awayTeam.logo }]}
          >
            <ShotCourt f={f} center={center} numbersOnly />
          </LiveCourt>
        ))
        : tab === 'data' ? <DataTab f={f} center={center} />
        : tab === 'history' ? <HistoryTab f={f} center={center} />
        : <BasketPlayers f={f} center={center} />}
    </article>
  );
};
