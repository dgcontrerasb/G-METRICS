import React, { useEffect, useState } from 'react';
import { getColombiaDateString } from '../../services/apiService';
import { EASY_KIND, teamColor } from '../../services/soccerTopics';
import type { MatchFixture } from '../../types';
import { countryFlagUrl } from './leagueLook';

/** Lo que hace falta para mostrar un torneo, sea de fútbol o de baloncesto. */
export type LeagueInfo = Pick<MatchFixture['league'], 'name' | 'country' | 'logo'>;

export const pct = (p: number): string => `${Math.round(p)}%`;

export const Mark: React.FC<{ hit: boolean | null }> = ({ hit }) =>
  hit === null ? null : hit ? (
    <span className="gx-ok" role="img" aria-label="Cumplido"><svg viewBox="0 0 20 20"><path d="M4 11l4 4 8-10" /></svg></span>
  ) : (
    <span className="gx-no" role="img" aria-label="No cumplido"><svg viewBox="0 0 20 20"><path d="M5 5l10 10M15 5L5 15" /></svg></span>
  );

const EMPTY_CREST =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path d="M20 3l14 4v12c0 9-6 15-14 18C12 34 6 28 6 19V7z" fill="#8b8578" stroke="#d8bb7a" stroke-width="2"/></svg>'
  );

export const Crest: React.FC<{ src?: string }> = ({ src }) => {
  const [failed, setFailed] = useState<string | null>(null);
  const ok = src && failed !== src;
  return (
    <img
      className="gx-crest"
      src={ok ? src : EMPTY_CREST}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => src && setFailed(src)}
    />
  );
};

/** Logo del torneo; si no hay, la bandera del país; si tampoco, un trofeo. */
export const LeagueMark: React.FC<{ league: LeagueInfo }> = ({ league }) => {
  const sources = [league.logo, countryFlagUrl(league)].filter(Boolean) as string[];
  const [index, setIndex] = useState(0);
  const src = sources[index];
  if (!src) return <>🏆</>;
  return <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setIndex((i) => i + 1)} />;
};

export const LeagueTag: React.FC<{ league: LeagueInfo }> = ({ league }) => (
  <span className="gx-cup"><b><LeagueMark key={league.name} league={league} /></b><span>{league.name}</span></span>
);

const dayLabel = (offset: number, date: string): string => {
  const d = new Date(`${date}T12:00:00`);
  if (offset <= 1) return `${offset < 0 ? 'Ayer' : offset ? 'Mañana' : 'Hoy'} ${d.getDate()}`;
  return `${['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'][d.getDay()]} ${d.getDate()}`;
};

export const DayPicker: React.FC<{ current: string; onChange: (date: string) => void }> = ({ current, onChange }) => (
  <div className="gx-days" data-tour="days" role="group" aria-label="Día">
    {[-1, 0, 1, 2, 3].map((offset) => {
      const date = getColombiaDateString(offset);
      return <button type="button" key={date} aria-pressed={date === current} onClick={() => onChange(date)}>{dayLabel(offset, date)}</button>;
    })}
  </div>
);

export const matchCount = (n: number) => `${n} ${n === 1 ? 'partido' : 'partidos'}`;

/** Cuándo se guardó el pronóstico, para que se vea que fue antes del partido. */
export const SavedNote: React.FC<{ at?: number }> = ({ at }) => (at ? (
  <p className="saved">
    Guardado antes del partido, el {new Date(at).toLocaleString('es-CO', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' })}
  </p>
) : null);

/** El partido empezó sin pronóstico guardado: se dice, en vez de calcular uno cuando ya se conoce el marcador. */
export const NoForecast: React.FC = () => (
  <div className="gx-box">
    <h3>Sin pronóstico guardado</h3>
    <p className="gx-empty">Este partido empezó antes de que guardáramos su pronóstico. No calculamos uno después, porque no sería justo contarlo. Por eso no suma en los aciertos.</p>
  </div>
);

export const NO_HITS = {
  title: 'Todavía no hay aciertos para contar',
  text: 'Solo contamos los pronósticos guardados antes de cada partido. Aparecerán aquí cuando terminen.'
};

type Hits = (boolean | null)[];
export const tally = (hits: Hits) => {
  const done = hits.filter((h) => h !== null);
  return { won: done.filter(Boolean).length, total: done.length };
};

/** Aciertos del día con una marca por partido. */
export const DayHits: React.FC<{ hits: Hits }> = ({ hits }) => {
  const { won, total } = tally(hits);
  if (!total) return null;
  return (
    <div className="gx-hit">
      <span className="gx-d">{won} de {total}</span>
      <span>
        aciertos del pronóstico principal
        <span className="gx-ticks" aria-hidden="true">
          {hits.filter((h) => h !== null).slice(0, 40).map((h, i) => <i key={i} className={h ? '' : 'n'} />)}
        </span>
      </span>
    </div>
  );
};

export const HitBar: React.FC<{ name: string; hits: Hits }> = ({ name, hits }) => {
  const { won, total } = tally(hits);
  if (!total) return null;
  return (
    <div className="gx-ag">
      <p><span>{name}</span><span>{won} de {total}</span></p>
      <div className="gx-bar"><i style={{ width: `${(won / total) * 100}%` }} /><i className="end" style={{ flex: 1 }} /></div>
    </div>
  );
};

/** El cálculo anterior de fútbol se cuenta aparte en cuanto hay resultados del nuevo. */
export const splitOld = <T extends { old?: boolean }>(list: T[]): { now: T[]; before: T[] } => {
  const now = list.filter((p) => !p.old);
  return now.length ? { now, before: list.filter((p) => p.old) } : { now: list, before: [] };
};

export const OldNote: React.FC<{ hits: Hits }> = ({ hits }) => {
  const { won, total } = tally(hits);
  return total ? <p className="gx-easy">En enero de 2027 cambiamos el cálculo de fútbol. El anterior va aparte: <b>{won} de {total}</b>.</p> : null;
};

/** Dice cuántos aciertos vienen del pronóstico más fácil y cómo queda la cuenta sin él. */
export const EasyNote: React.FC<{ picks: { kind: string; hit: boolean | null }[] }> = ({ picks }) => {
  const easy = tally(picks.filter((p) => p.kind === EASY_KIND).map((p) => p.hit));
  const rest = tally(picks.filter((p) => p.kind !== EASY_KIND).map((p) => p.hit));
  if (!easy.total) return null;
  return (
    <p className="gx-easy">
      <b>{easy.won} de {easy.total}</b> son de «{EASY_KIND}». Pasa en la mayoría de los partidos, así que es más fácil de acertar que quién gana.
      {rest.total > 0 && <> Sin contarlo: <b>{rest.won} de {rest.total}</b>.</>}
    </p>
  );
};

/** Un torneo de la lista, que se abre y se cierra. */
export const LeagueSection: React.FC<{
  league: LeagueInfo; place: string; closed: boolean; onToggle: () => void;
  /** Aciertos del pronóstico principal; sin ellos se muestra cuántos partidos hay. */
  hits: Hits; count: number; children: React.ReactNode;
}> = ({ league, place, closed, onToggle, hits, count, children }) => {
  const { won, total } = tally(hits);
  return (
    <section className="gx-lg">
      <button type="button" className="gx-lh" aria-expanded={!closed} onClick={onToggle}>
        <span className="gx-tile"><LeagueMark league={league} /></span>
        <span><strong>{league.name}</strong><small>{place}</small></span>
        <span className="n">{total ? <>{won} de {total}<br />aciertos</> : matchCount(count)}</span>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 7l6 6 6-6" /></svg>
      </button>
      {!closed && children}
    </section>
  );
};

export const ExportBar: React.FC<{
  count: number; onPDF: () => void; onExcel: () => void; onCancel: () => void;
}> = ({ count, onPDF, onExcel, onCancel }) => (
  <div className="gx-export">
    <span>{count ? `${matchCount(count)} para descargar` : 'Toca los partidos que quieras descargar'}</span>
    <button type="button" className="gx-btn" disabled={!count} onClick={onPDF}>PDF</button>
    <button type="button" className="gx-btn" disabled={!count} onClick={onExcel}>Excel</button>
    <button type="button" className="gx-btn alt" onClick={onCancel}>Cancelar</button>
  </div>
);

export interface CardTeam { name: string; logo?: string; color?: string; alternateColor?: string }

/** Colores de los dos equipos para el fondo de una tarjeta. */
const teamTint = (home: CardTeam, away: CardTeam) => ({
  '--a': teamColor(home.color, home.alternateColor),
  '--b': teamColor(away.color, away.alternateColor, '#45413b')
}) as React.CSSProperties;

/** Tarjeta de «Recomendados». */
export const FeaturedCard: React.FC<{
  league: LeagueInfo; home: CardTeam; away: CardTeam; middle: string;
  pick: { label: string; prob: number; hit: boolean | null }; active: boolean; onClick: () => void;
}> = ({ league, home, away, middle, pick, active, onClick }) => (
  <button type="button" className={`gx-rec${active ? ' sel' : ''}`} aria-current={active || undefined} onClick={onClick}>
    <span>
      <span className="gx-art" style={teamTint(home, away)}>
        <LeagueTag league={league} />
        <span><Crest src={home.logo} />{home.name}</span>
        <time className="gx-d">{middle}</time>
        <span><Crest src={away.logo} />{away.name}</span>
      </span>
      <span className="gx-plate">
        <span><small>{pick.hit === null ? 'Recomendado' : pick.hit ? 'Se cumplió' : 'No se cumplió'}</small>{pick.label}</span>
        <span className="gx-d">{pct(pick.prob)}</span>
      </span>
    </span>
  </button>
);

/** Cabecera del detalle: torneo, equipos, marcador y favorito. */
export const DetailHero: React.FC<{
  league: LeagueInfo; home: CardTeam; away: CardTeam; middle: string; status: string; isOff?: boolean;
  isFavorite: boolean; onToggleFavorite: () => void; onClose?: () => void; children?: React.ReactNode;
}> = ({ league, home, away, middle, status, isOff, isFavorite, onToggleFavorite, onClose, children }) => (
  <div className="gx-hero" style={teamTint(home, away)}>
    <div className="gx-top">
      {onClose ? <button type="button" onClick={onClose}>← Volver</button> : <span />}
      <button
        type="button"
        aria-pressed={isFavorite}
        aria-label={isFavorite ? 'Quitar de favoritos' : 'Guardar en favoritos'}
        onClick={onToggleFavorite}
      >
        <svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" /></svg>
      </button>
    </div>
    <LeagueTag league={league} />
    <div className="gx-vs">
      <div><Crest src={home.logo} /><p>{home.name}</p></div>
      <div className="gx-d">{middle}<small className={isOff ? 'off' : undefined}>{status}</small></div>
      <div><Crest src={away.logo} /><p>{away.name}</p></div>
    </div>
    <p className="gx-meta">{children}</p>
  </div>
);

export const RetryBox: React.FC<{ onRetry: () => void }> = ({ onRetry }) => (
  <div className="gx-box gx-retry">
    <p>No pudimos traer los detalles de este partido.</p>
    <button type="button" className="gx-btn" onClick={onRetry}>Intentar de nuevo</button>
  </div>
);

interface FeedSource<T> {
  known: (id?: string) => T | undefined;
  fetch: (id: string) => Promise<T | null>;
  stateOf: (detail: T) => 'pre' | 'in' | 'post';
}

/**
 * Detalle de un partido que se mantiene al día: cada 20 s en vivo y cada 2 min antes de empezar.
 * undefined: buscando. null: no se pudo traer. `source` debe ser una constante.
 */
export function useMatchFeed<T>(id: string | undefined, source: FeedSource<T>): [T | null | undefined, () => void] {
  const [detail, setDetail] = useState<T | null | undefined>(() => source.known(id));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setDetail(source.known(id));
    if (!id) { setDetail(null); return; }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const next = document.hidden ? undefined : await source.fetch(id);
      if (!alive) return;
      if (next) setDetail(next);
      else if (next === null) setDetail((prev) => prev || null);
      const state = next ? source.stateOf(next) : undefined;
      if (next === null) timer = setTimeout(load, 60_000);
      else if (state !== 'post') timer = setTimeout(load, state === 'pre' ? 120_000 : 20_000);
    };
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [id, source, attempt]);

  return [detail, () => { setDetail(undefined); setAttempt((n) => n + 1); }];
}
