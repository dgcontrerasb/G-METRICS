import React, { useMemo, useState } from 'react';
import { useSavedResults, type AuditPickItem } from '../../services/historicalAuditService';
import { HitBar, Mark, NO_HITS, pct, tally } from '../soccer/shared';

type Segment = 'ALL' | 'PRIME_SOCCER' | 'SECONDARY_SOCCER' | 'NBA';
const SEGMENTS: [Segment, string][] = [['ALL', 'Todo'], ['PRIME_SOCCER', 'Fútbol, ligas principales'], ['SECONDARY_SOCCER', 'Fútbol, otras ligas'], ['NBA', 'Baloncesto']];
const PAGE = 30;

const segmentOf = (p: AuditPickItem): Segment => (p.sport === 'NBA' ? 'NBA' : p.prime ? 'PRIME_SOCCER' : 'SECONDARY_SOCCER');
const kindOf = (p: AuditPickItem) => (p.main ? 'Principal' : p.market);

function downloadCsv(picks: AuditPickItem[]) {
  const cell = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;
  const rows = picks.map((p) => [p.date, p.league, p.home, p.away, p.score.join('-'), kindOf(p), p.pick, `${Math.round(p.prob)}%`, p.hit ? 'Cumplido' : 'No cumplido']);
  const csv = '\uFEFF' + [['Fecha', 'Torneo', 'Local', 'Visitante', 'Marcador', 'Tipo', 'Pronóstico', 'Probabilidad', 'Resultado'], ...rows].map((r) => r.map(cell).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `Aciertos_${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

/** Aciertos de los últimos días con todos los pronósticos guardados de cada partido. */
export const AdminAuditTab: React.FC = () => {
  const all = useSavedResults();
  const [segment, setSegment] = useState<Segment>('ALL');
  const [shown, setShown] = useState(PAGE);

  const picks = useMemo(
    () => (all || []).filter((p) => segment === 'ALL' || segmentOf(p) === segment).sort((x, y) => y.date.localeCompare(x.date)),
    [all, segment]
  );
  const types = useMemo(() => {
    const map = new Map<string, boolean[]>();
    picks.forEach((p) => map.set(kindOf(p), [...(map.get(kindOf(p)) || []), p.hit]));
    return [...map].sort((x, y) => Number(y[0] === 'Principal') - Number(x[0] === 'Principal') || y[1].length - x[1].length);
  }, [picks]);
  if (!all) return <p className="gx-blank">Calculando los aciertos…</p>;
  const { won, total } = tally(picks.map((p) => p.hit));

  return (
    <div className="gx-hits">
      <p className="intro">Últimos 5 días, contando hoy, solo con pronósticos guardados antes de cada partido. Aquí entran también los de prueba; en Cumplidos las demás personas ven solo el principal.</p>
      <div className="gx-chips" role="group" aria-label="Partidos">
        {SEGMENTS.map(([id, label]) => <button type="button" key={id} aria-pressed={segment === id} onClick={() => { setSegment(id); setShown(PAGE); }}>{label}</button>)}
      </div>
      {!total ? <div className="gx-blank"><h3>{NO_HITS.title}</h3><p>{NO_HITS.text}</p></div> : (
        <>
          <p className="big"><b className="gx-d">{won} de {total}</b> pronósticos acertados, el {pct((won / total) * 100)}</p>
          <section className="gx-box">
            <h3>Por tipo de pronóstico</h3>
            {types.map(([name, hits]) => <HitBar key={name} name={name} hits={hits} />)}
          </section>
          <h3>Partidos</h3>
          <ul className="gx-lg">
            {picks.slice(0, shown).map((p) => (
              <li key={`${p.id}-${kindOf(p)}`}>
                <span><b>{p.home} - {p.away}</b><small>{p.league}</small></span>
                <span>{p.pick}<small>{kindOf(p)}. Quedó {p.score.join(' - ')}</small></span>
                <Mark hit={p.hit} />
              </li>
            ))}
          </ul>
          {picks.length > shown && <button type="button" className="gx-btn alt wide" onClick={() => setShown(shown + PAGE)}>Ver más</button>}
          <div className="tools">
            <button type="button" className="gx-btn alt" onClick={() => downloadCsv(picks)}>Descargar para Excel</button>
          </div>
        </>
      )}
    </div>
  );
};
