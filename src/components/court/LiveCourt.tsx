import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { minuteEvents, statusNotice, type CourtEvent, type CourtFeed, type CourtKind, type CourtSport } from '../../services/liveCourt';
import type { MatchPlay } from '../../services/matchCenter';
import { Crest } from '../soccer/shared';
import type { Court, Path } from './court3d';
import cesped from '../entrance/scene/textures/cesped.webp';
import duela from '../entrance/scene/textures/duela.webp';
import publico from '../entrance/scene/textures/publico.webp';
import balon from '../entrance/scene/textures/balon.webp';
import balonmano from '../entrance/scene/textures/balonmano.webp';
import './court.css';

const FILES = { cesped, duela, publico, balon, balonmano, logo: '/logo-360.webp' };
/** Avisos que se ven unos segundos. */
const BRIEF = new Set<CourtKind>(['amarilla', 'roja', 'corner', 'fuera', 'cambio', 'penal']);
/** Segundos que dura cada momento cuando se saltan las esperas. */
const CAP: Partial<Record<CourtKind, number>> = {
  gol: 5.5, amarilla: 3, roja: 3.4, corner: 2.4, fuera: 2.4, cambio: 2.2, penal: 3.4, pausa: 3, fin: 6, salto: 1.6, tiro: 2.3, libre: 2.2, rebote: 1, perdida: 1.8
};
const HOLD = new Set<CourtKind>(['gol', 'pausa', 'fin', ...BRIEF]);
const POLL = { in: 8_000, pre: 60_000 };
/** ESPN corrige a veces lo último: ese tramo se vuelve a pedir. */
const OVERLAP = 60;

interface Team { name: string; logo?: string }

async function fetchFeed(sport: CourtSport, espnId: string, since: number): Promise<CourtFeed | null> {
  try {
    const res = await fetch(`/api/live-court?sport=${sport}&espnId=${encodeURIComponent(espnId)}&desde=${since}`);
    const json = res.ok ? await res.json() : null;
    return json?.success ? json : null;
  } catch { return null; }
}

/** Jugadas del partido, al día. null: no se pudieron traer. */
function useCourtFeed(sport: CourtSport, espnId?: string) {
  const [feed, setFeed] = useState<{ events: CourtEvent[]; state: CourtFeed['state']; status: string; skew: number } | null | undefined>(undefined);
  useEffect(() => {
    if (!espnId) { setFeed(null); return; }
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let events: CourtEvent[] = [];
    const load = async () => {
      const next = document.hidden && events.length ? undefined : await fetchFeed(sport, espnId, Math.max(0, events.length - OVERLAP));
      if (!alive) return;
      if (next) {
        events = [...events.slice(0, next.from), ...next.events];
        setFeed({ events, state: next.state, status: next.status, skew: next.now - Date.now() / 1000 });
      } else if (next === null) setFeed((prev) => prev || null);
      if (next?.state !== 'post') timer = setTimeout(load, next === null ? 20_000 : POLL[next?.state === 'pre' ? 'pre' : 'in']);
    };
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [sport, espnId]);
  return feed;
}

const Behind: React.FC<{ last: number; skew: number }> = ({ last, skew }) => {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => { const id = setInterval(() => setNow(Date.now() / 1000), 1000); return () => clearInterval(id); }, []);
  const s = Math.max(0, Math.round(now + skew - last));
  return <span className="gx-cv-lag">Última jugada publicada: hace {s < 90 ? `${s} s` : `${Math.round(s / 60)} min`}</span>;
};

export const LiveCourt: React.FC<{
  sport: CourtSport;
  espnId?: string;
  teams: [home: Team, away: Team];
  /** Jugadas por minuto, para los torneos sin posiciones. */
  plays?: MatchPlay[];
  /** Lo que se muestra si no hay jugadas o el teléfono no puede con la cancha 3D. */
  fallback: React.ReactNode;
  /** Lo que acompaña a la cancha. */
  children?: React.ReactNode;
}> = ({ sport, espnId, teams, plays, fallback, children }) => {
  const feed = useCourtFeed(sport, espnId);
  const simpleEvents = useMemo(() => {
    if (!feed || feed.events.length || sport === 'b') return [];
    const list = minuteEvents(plays || []);
    const last = list.at(-1);
    return feed.state === 'post' && last ? [...list, { ...last, id: 'final', kind: 'final' as const, side: null, title: 'Partido terminado', detail: undefined, made: false, key: undefined, minute: undefined }] : list;
  }, [feed, plays, sport]);
  const simple = simpleEvents.length > 0;
  const events = simple ? simpleEvents : feed?.events || [];
  const live = feed?.state === 'in';

  const box = useRef<HTMLDivElement>(null);
  const [court, setCourt] = useState<Court | null>(null);
  const [failed, setFailed] = useState(false);
  const ready = events.length > 0;
  useEffect(() => {
    if (!ready || !box.current) return;
    let gone = false;
    let made: Court | null = null;
    import('./court3d.js').then(async ({ createCourt }) => {
      await document.fonts?.load('800 40px "Big Shoulders Display"').catch(() => undefined);
      if (gone || !box.current) return;
      made = await createCourt(box.current, FILES);
      if (gone) return made.stop();
      made.setMatch(sport);
      setCourt(made);
    }).catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; made?.stop(); setCourt(null); };
  }, [ready, sport]);

  // Lo que cambia en cada cuadro vive fuera de React.
  const run = useRef({ i: -1, t: 0, dur: 0, path: null as Path | null, hit: null as CourtEvent | null, hitAt: 0, note: 0 });
  const latest = useRef({ events, live, simple });
  latest.current = { events, live, simple };
  const [index, setIndex] = useState(0);
  /** En vivo: va con lo último que se publica. Falso al mirar algo de antes. */
  const [following, setFollowing] = useState(true);
  const [playing, setPlaying] = useState(true);
  const mode = useRef({ following, playing });
  mode.current = { following, playing };
  const [zone, setZone] = useState<number | null>(null);
  const [team, setTeam] = useState<0 | 1 | null>(null);
  const [wide, setWide] = useState(false);
  const [note, setNote] = useState<CourtEvent | null>(null);
  const [cheer, setCheer] = useState<CourtEvent | null>(null);
  const [plus, setPlus] = useState<{ id: string; text: string; x: number; y: number; side: number } | null>(null);
  const [scored, setScored] = useState(true);

  const enter = useCallback((n: number, jump: boolean) => {
    if (!court) return;
    const { events: list, live: on, simple: minutes } = latest.current;
    const r = run.current;
    const e = list[n];
    if (!e) return;
    const after = list[n + 1];
    const raw = after ? Math.max(0, after.t - e.t) : 0;
    const cap = CAP[e.kind];
    const behind = list.at(-1)!.t - e.t;
    const room = minutes ? cap || 2 : on && mode.current.following && behind < 25 ? raw : cap ? (HOLD.has(e.kind) ? cap : Math.min(Math.max(raw, 0.3), cap)) : Math.min(raw, 3.2);
    if (jump) {
      const prev = list.slice(0, n).findLast((x) => x.at);
      court.jump(prev && !e.at ? court.plan(prev, court.where(), null, 0).end : e.at ? court.plan({ ...e, to: undefined, hoop: undefined }, court.where(), null, 0).end : undefined);
      setCheer(null); setPlus(null); setNote(null); r.note = 0;
    }
    r.i = n; r.t = 0;
    r.path = court.plan(e, court.where(), e.kind === 'fin' || e.kind === 'final' ? null : after?.at, room);
    r.dur = Math.max(room, r.path.need, 0.05);
    const pays = Boolean(e.made);
    r.hit = pays ? e : null;
    r.hitAt = minutes ? 0.3 : r.path.hit;
    setScored(!pays);
    if (BRIEF.has(e.kind)) { setNote(e); r.note = 2.8; if (e.kind === 'amarilla' || e.kind === 'roja') court.showCard(e.kind === 'roja'); }
    setIndex(n);
  }, [court]);

  const goLive = useCallback(() => {
    setZone(null); setPlaying(true); setFollowing(true);
    mode.current = { following: true, playing: true };
    const { events: list, live: on, simple: minutes } = latest.current;
    enter(on && !minutes ? Math.max(0, list.length - 4) : list.length - 1, true);
  }, [enter]);

  useEffect(() => { if (court) goLive(); }, [court, goLive]);

  useEffect(() => {
    if (!court) return;
    court.onFrame((dt) => {
      const r = run.current;
      const { events: list, live: on, simple: minutes } = latest.current;
      if (r.note > 0 && (r.note -= dt) <= 0) setNote(null);
      if (!r.path || (!mode.current.playing && r.t >= r.dur)) return;
      const behind = on && mode.current.following ? list.at(-1)!.t - (list[r.i]?.t ?? 0) : 0;
      // Quedó muy atrás (por ejemplo, con el teléfono bloqueado): vuelve directo a lo último.
      if (!minutes && behind > 90 && list.length - r.i > 6) { enter(Math.max(0, list.length - 4), true); return; }
      r.t += dt * (behind > 30 ? 1.6 : 1);
      if (!minutes) court.move(r.path, r.t);
      if (r.hit && r.t >= r.hitAt) {
        const e = r.hit;
        r.hit = null;
        setScored(true);
        if (e.kind === 'gol') { court.goal(e.side); setCheer(e); }
        else { const [x, y] = court.spot(3.6); setPlus({ id: e.id, text: `+${e.points}`, side: e.side || 0, x: Math.min(90, Math.max(10, x * 100)), y: Math.min(80, Math.max(16, y * 100)) }); }
      }
      if (r.t >= r.dur && mode.current.playing && list[r.i + 1]) enter(r.i + 1, false);
    });
  }, [court, enter]);

  useEffect(() => { if (cheer) { const id = setTimeout(() => setCheer(null), 4200); return () => clearTimeout(id); } }, [cheer]);
  useEffect(() => { court?.setFollow(!wide); }, [court, wide]);

  const event = events[Math.min(index, events.length - 1)];
  const past = useMemo(() => events.slice(0, index + 1), [events, index]);
  const score = useMemo(() => {
    const total = [0, 0];
    for (const e of past) if (e.made && e.side !== null && (scored || e !== past.at(-1))) total[e.side] += e.points || 1;
    return total;
  }, [past, scored]);
  /** Pausa, descanso o final: dura hasta la siguiente jugada. */
  const stop = useMemo(() => {
    for (let n = past.length - 1; n >= 0; n--) {
      if (['pausa', 'fin', 'final'].includes(past[n].kind)) return past[n];
      if (!BRIEF.has(past[n].kind)) return null;
    }
    return null;
  }, [past]);
  const periodName = (n: number) => (sport === 'b' ? (n <= 4 ? `Cuarto ${n}` : `Extra ${n - 4}`) : n <= 2 ? `Tiempo ${n}` : `Extra ${n - 2}`);
  const finished = useMemo(() => {
    const top = events.at(-1)?.period || 0;
    return [...new Set(events.map((e) => e.period))].filter((n) => n < top || events.some((e) => e.period === n && (e.kind === 'fin' || e.kind === 'final')));
  }, [events]);
  const resting = !simple && (stop?.kind === 'fin' || stop?.kind === 'final');
  const whole = zone === null && stop?.kind === 'final';
  const shown = zone ?? (resting ? stop!.period : null);
  const zoneEvents = useMemo(() => (shown === null ? [] : events.filter((e) =>
    e.at && e.side !== null && (whole || e.period === shown) && (sport === 'b' ? e.kind === 'tiro' : e.kind !== 'falta') && (team === null || e.side === team)
  )), [events, shown, whole, sport, team]);

  useEffect(() => {
    if (!court || !event) return;
    if (simple) court.view('time', past);
    else if (shown !== null) court.view('heat', zoneEvents);
    else court.view(null, past.slice(-60).filter((e) => e.at && e.period === event.period && (sport === 'b' ? e.kind === 'tiro' : e.to)).slice(sport === 'b' ? -4 : -5));
  }, [court, event, past, simple, shown, zoneEvents, sport]);

  const notice = feed && statusNotice(feed.status, feed.state);
  if (feed === undefined) return <div className="gx-box"><p className="gx-empty">Buscando las jugadas…</p></div>;
  if (failed || !event) return <>{notice && <div className="gx-box gx-off"><h3>{notice[0]}</h3><p>{notice[1]}</p></div>}{fallback}</>;

  const seek = (n: number, keep: boolean) => { mode.current = { following: false, playing: keep }; setFollowing(false); setPlaying(keep); setZone(null); enter(Math.min(events.length - 1, Math.max(0, n)), true); };
  const watching = live && following;
  const nameOf = (e: CourtEvent) => (e.side === null ? '' : teams[e.side].name);
  const line = (e: CourtEvent) => [nameOf(e), e.detail].filter(Boolean).join(' · ');
  const sign: [string, string, string] | null = zone !== null ? null
    : watching && notice ? [notice[0], notice[1], '']
    : stop ? [stop.title, line(stop) || (resting ? (sport === 'b' ? 'De dónde tiró cada equipo' : 'Quién tuvo más el balón en cada zona') : ''), '']
    : note ? [note.title, line(note), note.kind] : null;
  const moments = events.flatMap((e, n) => (e.key ? [{ n, e }] : []));

  return (
    <>
      <div className="gx-box gx-live gx-cv">
        <h3>{live ? 'La cancha en vivo' : 'La cancha'}</h3>
        <div className="gx-cv-score">
          <span><Crest src={teams[0].logo} />{teams[0].name}</span>
          <b className="gx-d">{score[0]} - {score[1]}<small>{event.kind === 'final' ? 'Final' : `${periodName(event.period)} · ${event.clock}`}</small></b>
          <span>{teams[1].name}<Crest src={teams[1].logo} /></span>
        </div>
        <div className="gx-cv-field">
          <div className="gx-cv-3d" ref={box} />
          {!court && <p className="gx-cv-wait">Preparando la cancha…</p>}
          {!simple && <><span className="gx-cv-end">{teams[1].name} ataca aquí</span><span className="gx-cv-end r">{teams[0].name} ataca aquí</span></>}
          {sign && <div className="gx-cv-sign" role="status" key={sign[0] + sign[1]}>{/amarilla|roja/.test(sign[2]) && <i className={sign[2]} />}<div><b className="gx-d">{sign[0]}</b>{sign[1] && <small>{sign[1]}</small>}</div></div>}
          {plus && zone === null && <span className={`gx-cv-plus gx-d${plus.side ? ' v' : ''}`} key={plus.id} style={{ left: `${plus.x}%`, top: `${plus.y}%` }}>{plus.text}</span>}
          {cheer && zone === null && (
            <div className="gx-cv-goal" role="status" key={cheer.id}>
              <Crest src={teams[cheer.side ?? 0].logo} />
              <div><b className="gx-d">¡Gol!</b><span>{cheer.title.match(/ de (?!penal)(.+)$/)?.[1] || nameOf(cheer)}</span><small>{nameOf(cheer)} · {cheer.clock}</small></div>
            </div>
          )}
        </div>
        <div className="gx-now">
          <button type="button" aria-label="Jugada anterior" disabled={index === 0} onClick={() => seek(index - 1, false)}>‹</button>
          {shown !== null && !simple
            ? <div><p>{sport === 'b' ? 'Zonas de tiro' : 'Zonas de juego'}: {whole ? 'todo el partido' : periodName(shown).toLowerCase()}<small>{zoneEvents.length.toLocaleString('es-CO')} {sport === 'b' ? 'tiros' : 'jugadas'}</small></p></div>
            : <div><span className="gx-d">{event.clock}</span><p>{event.title}<small>{line(event)}</small></p></div>}
          <button type="button" aria-label="Jugada siguiente" disabled={index >= events.length - 1} onClick={() => seek(index + 1, false)}>›</button>
        </div>
        {!simple && (
          <div className="gx-key">
            <span><i className="h" />{teams[0].name}</span><span><i className="a" />{teams[1].name}</span>{shown !== null && <span>Baldosa más grande: más jugadas</span>}
          </div>
        )}
        {live && (watching
          ? <p className="gx-cv-live"><i />En vivo{!simple && <Behind last={events.at(-1)!.t} skew={feed!.skew} />}</p>
          : <button type="button" className="gx-cv-back" onClick={goLive}>Seguir en vivo</button>)}
        {shown !== null && !simple && (
          <div className="gx-chips" role="group" aria-label="Equipo">
            {([null, 0, 1] as const).map((side) => <button type="button" key={String(side)} aria-pressed={team === side} onClick={() => setTeam(side)}>{side === null ? 'Los dos' : teams[side].name}</button>)}
          </div>
        )}
        {!simple && finished.length > 0 && (
          <div className="gx-chips" role="group" aria-label="Zonas por parte del partido">
            <button type="button" aria-pressed={zone === null} onClick={() => setZone(null)}>{live ? 'Jugadas' : 'Partido'}</button>
            {finished.map((n) => <button type="button" key={n} aria-pressed={zone === n} onClick={() => setZone(n)}>{periodName(n)}</button>)}
          </div>
        )}
        <div className="gx-cv-tools">
          {!simple && shown === null && <button type="button" onClick={() => setWide(!wide)}>{wide ? 'Seguir el balón' : 'Ver toda la cancha'}</button>}
          {!watching && !simple && index < events.length - 1 && <button type="button" onClick={() => { if (!playing) setZone(null); setPlaying(!playing); }}>{playing ? 'Pausar' : 'Reproducir'}</button>}
          {!live && !simple && index >= events.length - 1 && <button type="button" onClick={() => seek(0, true)}>Ver desde el inicio</button>}
        </div>
        {moments.length > 0 && (
          <>
            <h3 className="gx-cv-h">Momentos importantes</h3>
            <div className="gx-cv-moments">
              {moments.map(({ n, e }) => (
                <button type="button" key={e.id} onClick={() => { seek(simple ? n : e.kind === 'gol' ? n - 4 : n - 1, true); box.current?.scrollIntoView({ block: 'center' }); }}>
                  {e.side !== null && <Crest src={teams[e.side].logo} />}{e.key} <b>{sport === 'b' ? `${periodName(e.period)}, ${e.clock}` : e.clock}</b>
                </button>
              ))}
            </div>
          </>
        )}
        <p className="gx-empty">
          {simple ? `De este torneo solo se publican goles, penales, tarjetas y cambios. Van por minuto: arriba ${teams[0].name}, abajo ${teams[1].name}.`
            : sport === 'b' ? 'Los tiros, faltas y pérdidas salen en su lugar real. Los pases no se publican: entre dos jugadas el balón va en línea recta.'
            : 'Cada pase, saque y remate sale del lugar que publica ESPN. Entre dos toques el balón va en línea recta.'}
        </p>
      </div>
      {children}
    </>
  );
};
