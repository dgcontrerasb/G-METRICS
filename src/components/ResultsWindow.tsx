import React, { useMemo, useState } from 'react';
import { useSavedResults, type AuditPickItem } from '../services/historicalAuditService';
import { Crest, EasyNote, HitBar, Mark, matchCount, NO_HITS, OldNote, pct, splitOld, tally } from './soccer/shared';
import { Window } from './Window';

type Sport = 'ALL' | 'SOCCER' | 'NBA';
const PAGE = 24;
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** «2026-12-23» pasa a «23 dic». */
const shortDate = (date: string) => {
  const [month, day] = date.split('-').slice(-2).map(Number);
  return MONTHS[month - 1] && day ? `${day} ${MONTHS[month - 1]}` : date;
};

const Row: React.FC<{ pick: AuditPickItem; loading: boolean; onOpen?: (pick: AuditPickItem) => void }> = ({ pick, loading, onOpen }) => {
  const [h, a] = pick.score;
  const team = (name: string, logo: string, own: number, other: number) => (
    <span className={`gx-tm${own < other ? ' lose' : ''}`}>
      <Crest src={logo} /><span>{name}</span><span className="gx-d">{own}</span>
    </span>
  );
  return (
    <button type="button" className="gx-row" disabled={loading} aria-busy={loading} onClick={() => onOpen?.(pick)}>
      <time>{loading ? '…' : shortDate(pick.date)}</time>
      <span>
        <small className="lg">{pick.league}</small>
        {team(pick.home, pick.homeLogo, h, a)}
        {team(pick.away, pick.awayLogo, a, h)}
      </span>
      <span className="gx-pk">
        <span className="gx-d">{pct(pick.prob)}<Mark hit={pick.hit} /></span>
        <small>{pick.pick}</small>
      </span>
    </button>
  );
};

/** Aciertos del pronóstico principal en los últimos 5 días. */
export const ResultsWindow: React.FC<{
  onClose: () => void; onSelectPick?: (pick: AuditPickItem) => void; loadingPickId?: string | null;
}> = ({ onClose, onSelectPick, loadingPickId }) => {
  const all = useSavedResults();
  const [sport, setSport] = useState<Sport>('ALL');
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [byType, setByType] = useState(false);

  const ofSport = useMemo(
    () => (all || []).filter((p) => p.main && (sport === 'ALL' || p.sport === sport)).sort((x, y) => y.date.localeCompare(x.date)),
    [all, sport]
  );
  const picks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? ofSport.filter((p) => `${p.home} ${p.away} ${p.league} ${p.pick}`.toLowerCase().includes(q)) : ofSport;
  }, [ofSport, search]);
  const { now, before } = useMemo(() => {
    const soccer = splitOld(ofSport.filter((p) => p.sport === 'SOCCER'));
    return { now: [...soccer.now, ...ofSport.filter((p) => p.sport !== 'SOCCER')], before: soccer.before };
  }, [ofSport]);
  const types = useMemo(() => {
    const map = new Map<string, boolean[]>();
    now.forEach((p) => map.set(p.market, [...(map.get(p.market) || []), p.hit]));
    return [...map].sort((x, y) => y[1].length - x[1].length);
  }, [now]);
  const { won, total } = tally(now.map((p) => p.hit));
  const promised = now.reduce((s, p) => s + p.prob, 0) / (now.length || 1);

  return (
    <Window title="Resultados de los últimos 5 días" note="Desde hoy hacia atrás. Cuenta solo el pronóstico principal, guardado antes de cada partido." onClose={onClose} className="gx-results">
      {!all ? (
        <p className="gx-blank">Revisando los partidos de estos días… Si tarda mucho, revisa tu conexión y vuelve a abrir esta ventana.</p>
      ) : !all.length ? (
        <div className="gx-blank"><h3>{NO_HITS.title}</h3><p>{NO_HITS.text}</p></div>
      ) : (
        <>
          <div className="gx-chips" role="group" aria-label="Deporte">
            {([['ALL', 'Todos'], ['SOCCER', 'Fútbol'], ['NBA', 'Baloncesto']] as [Sport, string][]).map(([id, label]) => (
              <button type="button" key={id} aria-pressed={sport === id} onClick={() => { setSport(id); setShown(PAGE); }}>{label}</button>
            ))}
          </div>
          {total > 0 && (
            <div className="sum">
              <p><b className="gx-d">{won} de {total}</b> aciertos, el {pct((won / total) * 100)}. Esperábamos el {pct(promised)}</p>
              <div className="gx-bar"><i style={{ width: `${(won / total) * 100}%` }} /><i className="end" style={{ flex: 1 }} /></div>
              <OldNote hits={before.map((p) => p.hit)} />
              <EasyNote picks={now.map((p) => ({ kind: p.market, hit: p.hit }))} />
              <button type="button" className="gx-link" aria-expanded={byType} onClick={() => setByType(!byType)}>{byType ? 'Ocultar los tipos de pronóstico' : 'Ver por tipo de pronóstico'}</button>
              {byType && types.map(([name, hits]) => <HitBar key={name} name={name} hits={hits} />)}
            </div>
          )}
          <input className="gx-in" type="text" value={search} onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }} placeholder="Buscar equipo o torneo" aria-label="Buscar equipo o torneo" />
          <p className="count">{matchCount(picks.length)}. Toca uno para ver el detalle.</p>
          {picks.length > 0 && <div className="gx-lg">{picks.slice(0, shown).map((p) => <Row key={p.id} pick={p} loading={loadingPickId === p.id} onOpen={onSelectPick} />)}</div>}
          {picks.length > shown && <button type="button" className="gx-btn alt wide" onClick={() => setShown(shown + PAGE)}>Ver más partidos</button>}
          <p className="count">No entran los partidos cancelados o aplazados ni los pronósticos de prueba.</p>
        </>
      )}
    </Window>
  );
};
