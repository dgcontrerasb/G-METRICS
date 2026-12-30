import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGoogleEntry } from '../../hooks/useGoogleEntry';
import type { LicenseValidationResult } from '../../services/licenseService';
import { loadMatchesOfDay, type EntranceMatch, type EntranceMatches, type EntranceSport } from '../../services/matchOfDay';
import type { HelpTab } from '../HelpWindow';
import { Brand } from '../Brand';
import { Window } from '../Window';
import { loadCrest, loadImage, loadTextures } from './assets';
import './entrance.css';
import type { Scene } from './scene/scene';
import { STOPS, buildTour } from './tour';

/** La entrada: del camerino a la cancha con el partido del día, en un recorrido que avanza solo. Sin 3D, la misma información en una página quieta. */

type Mode = 'loading' | '3d' | 'still';
const LAST = STOPS.length - 1;
const LOOK_MS = 9000;
const SPORTS: [EntranceSport, string][] = [['futbol', 'Fútbol'], ['baloncesto', 'Baloncesto']];
const ACTIVE_SPORT_KEY = 'futbolstats_active_sport';

const prefersStill = () =>
  matchMedia('(prefers-reduced-motion: reduce)').matches || Boolean((navigator as { connection?: { saveData?: boolean } }).connection?.saveData);
const firstSport = (m: EntranceMatches): EntranceSport => {
  let saved: string | null = null;
  try { saved = localStorage.getItem(ACTIVE_SPORT_KEY); } catch { /* sin almacenamiento */ }
  return m.baloncesto && (saved === 'NBA' || !m.futbol) ? 'baloncesto' : 'futbol';
};

const GoogleMark = () => (
  <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.9-6.9C35.9 2.4 30.5 0 24 0 14.6 0 6.5 5.4 2.6 13.2l8 6.2C12.4 13.7 17.7 9.5 24 9.5z" />
    <path fill="#4285F4" d="M47 24.6c0-1.6-.2-3.1-.4-4.6H24v9h12.9c-.6 3-2.2 5.5-4.8 7.2l7.7 6C44.4 38 47 31.9 47 24.6z" />
    <path fill="#FBBC05" d="M10.5 28.6a14.5 14.5 0 0 1 0-9.2l-8-6.2a24 24 0 0 0 0 21.6z" />
    <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.5-5 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.9l-8 6.2C6.5 42.6 14.6 48 24 48z" />
  </svg>
);

const SignIn: React.FC<{ auth: ReturnType<typeof useGoogleEntry>; onLegal: (tab: HelpTab) => void }> = ({ auth, onLegal }) => {
  const [accepted, setAccepted] = useState(false);
  const [missing, setMissing] = useState(false);
  const message = missing && !accepted ? 'Marca la casilla para continuar.' : auth.error;
  return (
    <form className="in" onSubmit={(e) => { e.preventDefault(); setMissing(!accepted); if (accepted) auth.start(); }}>
      <label>
        <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
        <span>
          Soy mayor de 18 años y acepto los <button type="button" onClick={() => onLegal('TERMS')}>Términos</button> y la{' '}
          <button type="button" onClick={() => onLegal('PRIVACY')}>Privacidad</button>
        </span>
      </label>
      <button className="goo" disabled={auth.loading}><GoogleMark />{auth.loading ? 'Entrando…' : 'Continuar con Google'}</button>
      <output role="status">{message}</output>
    </form>
  );
};

const TeamForm: React.FC<{ team: EntranceMatch['home'] }> = ({ team }) => (
  <div className="equipo">
    <img src={team.logo} alt="" crossOrigin="anonymous" />
    <b>{team.name}</b>
    {team.last.length > 0 && <span>{team.last.map((x, i) => <i key={i} className={x}>{x}</i>)}</span>}
  </div>
);

/** El pronóstico principal como sale en la app: reemplaza al cartel del túnel cuando no hay 3D. */
const AppCard: React.FC<{ match: EntranceMatch }> = ({ match }) => (
  <div className="ficha">
    <p>{match.home.name} y {match.away.name}</p>
    <h3>{match.main.label} <b>{match.main.prob}%</b></h3>
    <ul>{match.main.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
  </div>
);

const formKey = (m: EntranceMatch) => {
  const seen = new Set([...m.home.last, ...m.away.last]);
  if (!seen.size) return '';
  return seen.has('E') ? 'G es ganó, E es empató y P es perdió.' : 'G es ganó y P es perdió.';
};

interface Props {
  onUnlock: (result: LicenseValidationResult, key: string) => void;
  onOpenAdmin: () => void;
  onOpenGuide: (tab: HelpTab) => void;
}

export const Entrance: React.FC<Props> = ({ onUnlock, onOpenAdmin, onOpenGuide }) => {
  const auth = useGoogleEntry(onUnlock);
  const [matches, setMatches] = useState<EntranceMatches | null>(null);
  const [sport, setSport] = useState<EntranceSport>('futbol');
  const [mode, setMode] = useState<Mode>('loading');
  const [run, setRun] = useState(0);
  const [stop, setStop] = useState(0);
  const [topic, setTopic] = useState(0);
  const [answer, setAnswer] = useState<number | null>(null);
  const [entering, setEntering] = useState(false);
  /** home: aún no empieza; play: avanza solo; look: espera un momento en un escudo; pause: detenido; done: espera la respuesta. */
  const [tourState, setTourState] = useState<'home' | 'play' | 'look' | 'pause' | 'done'>('home');
  const [look, setLook] = useState(0);

  const match = matches?.[sport];
  const tour = useMemo(() => (match ? buildTour(match) : null), [match]);
  const available = SPORTS.filter(([id]) => !matches || matches[id]);
  // Al volver de Google no se carga nada pesado: la persona ya va a entrar.
  const [ready, setReady] = useState(!auth.loading);
  useEffect(() => { if (!auth.loading) setReady(true); }, [auth.loading]);
  useEffect(() => { if (auth.error) setEntering(true); }, [auth.error]);

  const canvas = useRef<HTMLCanvasElement>(null);
  const veil = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene | null>(null);
  const sections = useRef<(HTMLElement | null)[]>([]);
  const panels = useRef<(HTMLDivElement | null)[]>([]);
  const pins = useRef<(HTMLButtonElement | null)[]>([]);
  const lockers = useRef<Partial<Record<EntranceSport, HTMLButtonElement | null>>>({});
  const clock = useRef(0);
  const place = useRef(0);
  /** Pronóstico que la persona tocó; mientras se ve, el recorrido la espera. */
  const picked = useRef<number | null>(null);
  const [hint, setHint] = useState(false);
  const bars = useRef<(HTMLButtonElement | null)[]>([]);
  const pauseButton = useRef<HTMLButtonElement>(null);
  const switching = useRef<Promise<void> | undefined>(undefined);
  const insist = useRef(false);
  const sportRef = useRef(sport);
  sportRef.current = sport;

  const pinList = () => pins.current.filter((p): p is HTMLButtonElement => Boolean(p));
  const placeLockers = useCallback(() => {
    const at = scene.current?.lockers();
    if (!at) return;
    for (const [id] of SPORTS) {
      const el = lockers.current[id];
      if (el) el.style.transform = `translate(${at[id][0]}px,${at[id][1]}px) translate(-50%,-50%)`;
    }
  }, []);

  /** Lleva la escena y los textos al momento en que va el reloj. */
  const show = useCallback((instant = false) => {
    if (!scene.current || !tour) return;
    const now = tour.at(clock.current);
    const p = now.place;
    place.current = p;
    scene.current.go(p, instant);
    setStop(now.stop);
    setTopic(picked.current ?? now.topic);
    let strongest = 0;
    panels.current.forEach((el, i) => {
      if (!el) return;
      const o = Math.max(0, 1 - Math.abs(p - i) * (p < i ? 9 : 12));
      el.style.opacity = String(o);
      el.style.visibility = o ? 'visible' : 'hidden';
      strongest = Math.max(strongest, o);
    });
    veil.current?.style.setProperty('--v', String(strongest));
    bars.current.forEach((el, i) => el?.style.setProperty('--f', String(i < now.stop ? 1 : i > now.stop ? 0 : now.fill)));
    const home = p === 0;
    for (const el of Object.values(lockers.current)) if (el) el.hidden = !home;
    if (home) window.setTimeout(placeLockers, 350);
  }, [tour, placeLockers]);

  /** Salta a una parada. Un fundido corto evita que la cámara cruce todo el camino de golpe. */
  const jump = useCallback((time: number) => {
    clock.current = time;
    show(true);
    canvas.current?.animate([{ opacity: 0 }, { opacity: 1 }], 500);
  }, [show]);

  const begin = async () => {
    await switching.current;
    setAnswer(null);
    clock.current = 0;
    setTourState('play');
  };

  const goHome = () => {
    setAnswer(null);
    setTourState('home');
    if (scene.current) jump(0);
    else scrollTo({ top: 0, behavior: 'smooth' });
  };

  const goTo = (i: number) => {
    if (scene.current && tour) {
      setTourState('play');
      jump(tour.starts[i]);
    } else sections.current[i]?.scrollIntoView({ behavior: 'smooth' });
  };

  /** Apaga el 3D y deja la página quieta en la misma parada. */
  const settle = useCallback(() => {
    const at = scene.current ? Math.round(place.current) : 0;
    scene.current?.stop();
    scene.current = null;
    [...panels.current, ...pins.current].forEach((el) => el?.removeAttribute('style'));
    setMode('still');
    if (at) requestAnimationFrame(() => requestAnimationFrame(() => sections.current[at]?.scrollIntoView()));
  }, []);

  useEffect(() => {
    window.history.scrollRestoration = 'manual';
    scrollTo(0, 0);
    return () => { window.history.scrollRestoration = 'auto'; scrollTo(0, 0); };
  }, []);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    loadMatchesOfDay().then((found) => {
      if (!alive) return;
      setSport(firstSport(found));
      setMatches(found);
    });
    return () => { alive = false; };
  }, [ready]);

  // Arranque de la escena, una vez que se conocen los partidos.
  useEffect(() => {
    if (!matches) return;
    if (!Object.keys(matches).length || (!insist.current && prefersStill())) { settle(); return; }
    let alive = true;
    (async () => {
      try {
        const crestsOf = async (m: EntranceMatch) => {
          const [home, away] = await Promise.all([loadCrest(m.home.logo, m.home.name), loadCrest(m.away.logo, m.away.name)]);
          return [m.id, { home, away }] as const;
        };
        const fonts = ['800 40px "Big Shoulders Display"', '500 16px "Hanken Grotesk"', '600 16px "Hanken Grotesk"'];
        const [{ startScene }, surfaces, logo, marca, crests] = await Promise.all([
          import('./scene/scene'), loadTextures(), loadImage('/icon-512.png'), loadImage('/marca.webp'), Promise.all(Object.values(matches).map(crestsOf)), ...fonts.map((f) => document.fonts.load(f, 'Ñá%').catch(() => []))
        ]);
        if (!alive || !canvas.current) return;
        const made = await startScene(canvas.current, {
          matches, sport: sportRef.current, crests: { ...Object.fromEntries(crests), logo, marca }, surfaces, pins: pinList(), onSlow: insist.current ? undefined : settle
        });
        if (!alive) { made.stop(); return; }
        scene.current = made;
        setMode('3d');
      } catch (e) {
        console.warn('La entrada en 3D no pudo abrir:', e);
        if (alive) settle();
      }
    })();
    return () => {
      alive = false;
      scene.current?.stop();
      scene.current = null;
    };
  }, [matches, run, settle]);

  // El reloj del recorrido. Se detiene en pausa, con la ventana de entrar abierta o con la pestaña oculta.
  useEffect(() => {
    if (mode !== '3d' || !tour) return;
    if (tourState !== 'look' && tourState !== 'pause') picked.current = null;
    if (tourState !== 'play' || entering) { show(tourState === 'home'); return; }
    let frame = 0;
    let last = 0;
    const tick = (t: number) => {
      clock.current += last ? Math.min(0.1, (t - last) / 1000) : 0;
      last = t;
      show();
      if (clock.current >= tour.seconds) setTourState('done');
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [mode, tour, tourState, entering, show]);

  useEffect(() => {
    if (tourState !== 'look' || entering) return;
    const back = window.setTimeout(() => setTourState('play'), LOOK_MS);
    return () => window.clearTimeout(back);
  }, [tourState, look, entering]);

  const touring = tourState === 'play' || tourState === 'look' || tourState === 'pause';
  useEffect(() => { if (touring) pauseButton.current?.focus({ preventScroll: true }); }, [touring]);

  // Deslizar o tocar en cualquier parte no altera el recorrido: solo recuerda cómo se maneja.
  useEffect(() => {
    if (mode !== '3d' || !touring || entering) return;
    let hide = 0;
    const remind = (e: Event) => {
      if (e.type === 'click' && (e.target as Element).closest('button, a, label, input, .gx-win')) return;
      setHint(true);
      window.clearTimeout(hide);
      hide = window.setTimeout(() => setHint(false), 2600);
    };
    const events = ['wheel', 'touchmove', 'click'];
    events.forEach((name) => window.addEventListener(name, remind, { passive: true }));
    return () => {
      events.forEach((name) => window.removeEventListener(name, remind));
      window.clearTimeout(hide);
      setHint(false);
    };
  }, [mode, touring, entering]);

  useEffect(() => {
    if (mode !== '3d') return;
    const onResize = () => window.setTimeout(placeLockers, 350);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [mode, placeLockers]);

  // En la página quieta, la barra de abajo sigue lo que se está leyendo.
  useEffect(() => {
    if (mode !== 'still') return;
    const onScroll = () => {
      let k = 0;
      sections.current.forEach((s, i) => { if (s && s.getBoundingClientRect().top < innerHeight * 0.45) k = i; });
      setStop(k);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, [mode]);

  // Cambio de deporte: la escena prepara el otro estadio.
  useEffect(() => { switching.current = scene.current?.sport(sport, pinList()); }, [sport, mode]);

  const choose = (id: EntranceSport) => {
    // La app abre en el deporte que se eligió aquí.
    try { localStorage.setItem(ACTIVE_SPORT_KEY, id === 'baloncesto' ? 'NBA' : 'SOCCER'); } catch { /* sin almacenamiento */ }
    if (id === sport) return;
    setTopic(0);
    setAnswer(null);
    setSport(id);
  };

  const restart = () => {
    insist.current = true;
    scrollTo(0, 0);
    clock.current = 0;
    setTourState('home');
    setMode('loading');
    setRun((n) => n + 1);
  };

  /** Tocar un escudo lo muestra con calma. Si fue sin querer, el recorrido sigue solo donde iba. */
  const pickTopic = (i: number) => {
    setTopic(i);
    if (mode !== '3d') return;
    picked.current = i;
    if (tourState === 'play') setTourState('look');
    else if (tourState === 'look') setLook((n) => n + 1);
  };

  const taps = useRef<number[]>([]);
  const tapLogo = () => {
    taps.current = [...taps.current, Date.now()].filter((t) => Date.now() - t < 1500);
    if (taps.current.length < 3) return;
    taps.current = [];
    onOpenAdmin();
  };

  const best = match?.options.reduce((a, b) => (b.prob > a.prob ? b : a));
  const chosen = answer === null ? null : match?.options[answer];
  const section = (i: number) => ({
    ref: (el: HTMLElement | null) => { sections.current[i] = el; }
  });
  const panel = (i: number) => (el: HTMLDivElement | null) => { panels.current[i] = el; };
  const stops = match || !matches ? STOPS.map((name, i) => [name, i] as const) : ([['Camerino', 0], ['Túnel', 1], ['Entrar', 4]] as const);

  return (
    <>
    <div className={`entrada preserve-dark ${mode === '3d' ? 'viva' : mode}${answer === null ? '' : ' respondio'}${mode === '3d' && tourState === 'home' ? ' inicio' : ''}`} data-sport={sport} data-paso={stop}>
      <canvas key={run} ref={canvas} aria-hidden="true" />
      <div className="velo" ref={veil} />
      {mode === '3d' && available.map(([id, name]) => (
        <button key={id} type="button" className="casillero" aria-pressed={id === sport} ref={(el) => { lockers.current[id] = el; }} onClick={() => choose(id)}><span>{name}</span></button>
      ))}

      <header>
        <button type="button" className="marca" onClick={tapLogo}><img className="mark" src="/icon-512.png" alt="" /><Brand /></button>
        <div className="mandos">
          {mode === '3d' && touring && (
            <>
              <button type="button" className={`pausa${tourState === 'pause' ? ' quieto' : ''}`} ref={pauseButton} onClick={() => setTourState(tourState === 'pause' ? 'play' : 'pause')}>
                <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true"><path d={tourState !== 'pause' ? 'M3 2h4v14H3zM11 2h4v14h-4z' : 'M4 1.5v15l12-7.5z'} /></svg>
                <span>{tourState === 'pause' ? 'Seguir' : 'Pausar'}</span>
              </button>
              {stop < LAST && <button type="button" className="salta" onClick={() => goTo(LAST)}>Saltar</button>}
            </>
          )}
          <button type="button" className="btn entra" onClick={() => setEntering(true)} disabled={auth.loading}>{auth.loading ? 'Entrando…' : 'Entrar'}</button>
        </div>
      </header>

      <p className={`pista${hint ? ' ve' : ''}`} role="status">{hint && (tourState === 'pause' ? 'El recorrido está en pausa. Toca Seguir.' : 'Avanza solo. Puedes pausarlo arriba.')}</p>

      <main>
        <section {...section(0)}>
          <div className="panel" ref={panel(0)}>
            <div className="txt">
              <h1>Vive el partido antes de que empiece</h1>
              <p>G METRICS estudia los partidos del día y te dice qué es lo más probable y por qué.</p>
              {mode === 'still' && available.length > 0 && (
                <div className="elige" role="group" aria-label="Elige tu deporte">
                  {available.map(([id, name]) => <button key={id} type="button" aria-pressed={id === sport} onClick={() => choose(id)}>{name}</button>)}
                </div>
              )}
            </div>
            {mode !== 'still' && (
              <div className="empieza">
                <button type="button" className="btn" onClick={begin} disabled={mode === 'loading'}>{mode === 'loading' ? 'Preparando…' : 'Iniciar recorrido'}</button>
                <button type="button" className="goo" aria-label="Entrar con Google" onClick={() => setEntering(true)} disabled={auth.loading}><GoogleMark />{auth.loading ? 'Entrando…' : 'Entrar'}</button>
                {mode === '3d' && <p>Dura menos de un minuto. <button type="button" onClick={settle}>Verlo sin movimiento</button></p>}
              </div>
            )}
            {mode === 'still' && match && <button type="button" className="mover" onClick={restart}>Ver en 3D</button>}
          </div>
        </section>

        <section {...section(1)}>
          <div className="panel" ref={panel(1)}>
            <div className="txt">
              <h2>Así funciona</h2>
              <p>Son tres pasos{mode === '3d' && ' y están en los muros del túnel'}.</p>
              <ol className="pasos">
                <li><b>Reunimos los datos.</b> Resultados recientes e historial de los dos equipos.</li>
                <li><b>Calculamos.</b> Qué es más probable en cada partido, en una escala de 0 a 100.</li>
                <li><b>Te decimos por qué.</b> Cada pronóstico trae sus razones.</li>
              </ol>
            </div>
            {match && <AppCard match={match} />}
          </div>
        </section>

        {match && (
          <>
            <section {...section(2)}>
              <div className="panel der" ref={panel(2)}>
                <div className="txt">
                  <h2>Un partido de ejemplo</h2>
                  <p>{match.day} a las {match.time}: {match.home.name} y {match.away.name}. {formKey(match)}</p>
                </div>
                <div className="ficha">
                  <TeamForm team={match.home} />
                  <TeamForm team={match.away} />
                  {match.past && <p>{match.past}.</p>}
                </div>
              </div>
            </section>

            <section {...section(3)}>
              <div className="panel der" ref={panel(3)}>
                <div className="pins" role="group" aria-label="Pronósticos del partido. Toca uno para ver la razón">
                  {match.topics.map((t, i) => (
                    <button key={`${sport}-${t.id}`} type="button" className="pin" aria-pressed={i === topic} ref={(el) => { pins.current[i] = el; }} onClick={() => pickTopic(i)}>
                      <span><small>{t.id}</small><b>{t.prob}%</b></span>
                    </button>
                  ))}
                </div>
                <div className="txt">
                  <div className="tema" aria-live="polite">
                    <h2>{match.topics[topic].title}</h2>
                    <p><b>{match.topics[topic].prob}%</b><span>{match.topics[topic].why}</span></p>
                  </div>
                  {match.topics.length > 1 && <p className="toca">{mode === '3d' ? 'Toca un escudo para verlo con calma' : 'Toca otro escudo para ver su razón'}</p>}
                </div>
              </div>
            </section>
          </>
        )}

        <section {...section(4)}>
          <div className="panel der" ref={panel(4)}>
            <div className="txt">
              {match && best ? (
                <>
                  <h2>¿Tú quién crees que gana?</h2>
                  <div className={`opc${chosen ? ' lista' : ''}`} style={{ '--n': match.options.length } as React.CSSProperties}>
                    {match.options.map((o, i) => (
                      <button key={o.name} type="button" aria-pressed={i === answer} onClick={() => { setAnswer(i); scene.current?.kick(); }}>
                        {o.side && <img src={match[o.side].logo} alt="" crossOrigin="anonymous" />}
                        <span className={o.side ? undefined : 'sin'}>{o.name}</span>
                        <em>{chosen && `${o.prob}%`}</em>
                        <i style={chosen ? { transform: `scaleX(${o.prob / 100})` } : undefined} />
                      </button>
                    ))}
                  </div>
                  <p className="dice" aria-live="polite">
                    {!chosen ? 'Elige y compara con G METRICS.'
                      : chosen === best ? `Coincides con G METRICS: ${best.name} es ${best.side ? 'el' : 'lo'} más probable.`
                        : `G METRICS ve más probable ${best.side ? `a ${best.name}` : 'el empate'}. A tu elección le da ${chosen.prob} de cada 100.`}
                  </p>
                  {chosen && <SignIn auth={auth} onLegal={onOpenGuide} />}
                </>
              ) : (
                <>
                  <h2>Entra a G METRICS</h2>
                  <SignIn auth={auth} onLegal={onOpenGuide} />
                </>
              )}
              <p className="aviso">
                G METRICS es estadística deportiva, no una casa de apuestas.{' '}
                {match && <button type="button" onClick={goHome}>{available.length > 1 ? 'Ver otro deporte' : 'Volver al inicio'}</button>}
              </p>
            </div>
          </div>
        </section>
      </main>

      <nav aria-label="Recorrido">
        {stops.map(([name, i]) => <button key={i} type="button" ref={(el) => { bars.current[i] = el; }} aria-current={i === stop ? 'step' : undefined} onClick={() => goTo(i)}>{name}</button>)}
      </nav>
    </div>

    {entering && (
      <Window title="Entrar" size="sm" className="entrar preserve-dark" onClose={() => setEntering(false)}>
        <img className="sello" src="/icon-512.png" alt="" />
        <Brand />
        <SignIn auth={auth} onLegal={onOpenGuide} />
      </Window>
    )}
    </>
  );
};
