import React, { useEffect, useMemo, useState } from 'react';
import { AccuracyEvaluatorService, type OverallAccuracySummary } from '../../services/accuracyEvaluatorService';
import { HitBar, Mark } from '../soccer/shared';

type Segment = 'PRIME_SOCCER' | 'SECONDARY_SOCCER' | 'NBA' | 'ALL';
const SEGMENTS: [Segment, string][] = [['ALL', 'Todo'], ['PRIME_SOCCER', 'Fútbol, ligas principales'], ['SECONDARY_SOCCER', 'Fútbol, otras ligas'], ['NBA', 'Baloncesto']];
const PAGE = 30;

/** Las barras reciben una marca por pronóstico. */
const marks = (hits: number, misses: number) => [...Array<boolean>(hits).fill(true), ...Array<boolean>(misses).fill(false)];

/** Aciertos del mes contando todos los pronósticos de cada partido. */
export const AdminAuditTab: React.FC = () => {
  const [summary, setSummary] = useState<OverallAccuracySummary | null>(null);
  const [segment, setSegment] = useState<Segment>('ALL');
  const [shown, setShown] = useState(PAGE);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');

  const load = () => {
    setError('');
    AccuracyEvaluatorService.getRealTimeAuditSummary().then(setSummary, () => setError('No se pudieron calcular los aciertos. Vuelve a intentarlo.'));
  };
  useEffect(load, []);

  const types = useMemo(() => (summary ? AccuracyEvaluatorService.getFilteredCategories(summary, segment) : []), [summary, segment]);
  if (!summary) return <p className={error ? 'gx-msg bad' : 'gx-blank'}>{error || 'Calculando los aciertos…'}</p>;

  const total = { ALL: summary.consolidated, PRIME_SOCCER: summary.primeSoccer, SECONDARY_SOCCER: summary.secondarySoccer, NBA: summary.nbaBasketball }[segment];
  const picks = types.flatMap((t) => t.sampleMatches);

  const startMonth = async () => {
    setConfirm(false);
    AccuracyEvaluatorService.resetMonthlyCycle();
    try {
      const res = await fetch('/api/admin/pick-ledger/purge', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ maxDays: 30 })
      });
      if (!res.ok) setError('Se reinició en este dispositivo, pero el servidor no borró lo anterior.');
    } catch {
      setError('Se reinició en este dispositivo, pero no hay conexión con el servidor.');
    }
    setSummary(null);
    AccuracyEvaluatorService.getRealTimeAuditSummary().then(setSummary, () => setError('No se pudieron calcular los aciertos.'));
  };

  return (
    <div className="gx-hits">
      <p className="intro">Aquí cuentan todos los pronósticos de cada partido, no solo el principal. Por eso no coincide con lo que ven las demás personas en Cumplidos.</p>
      <div className="gx-chips" role="group" aria-label="Partidos">
        {SEGMENTS.map(([id, label]) => <button type="button" key={id} aria-pressed={segment === id} onClick={() => { setSegment(id); setShown(PAGE); }}>{label}</button>)}
      </div>
      {error && <p className="gx-msg bad" role="alert">{error}</p>}
      {!total.evaluatedMatches ? <p className="gx-blank">Todavía no hay partidos terminados en este grupo.</p> : (
        <>
          <p className="big"><b className="gx-d">{total.hits} de {total.evaluatedMatches}</b> pronósticos acertados, el {Math.round(total.accuracyPercentage)}%</p>
          <section className="gx-box">
            <h3>Por tipo de pronóstico</h3>
            {types.filter((t) => t.evaluatedMatches > 0).map((t) => <HitBar key={t.id} name={t.categoryLabel} hits={marks(t.hits, t.misses)} />)}
          </section>
          <h3>Partidos</h3>
          <ul className="gx-lg">
            {picks.slice(0, shown).map((p, i) => (
              <li key={`${p.fixtureId}-${p.marketType}-${i}`}>
                <span><b>{p.matchTitle}</b><small>{p.leagueName}</small></span>
                <span>{p.predictionLabel}<small>Pasó: {p.actualResult}</small></span>
                {p.status === 'UNVERIFIED' ? <small>Sin dato</small> : <Mark hit={p.isHit} />}
              </li>
            ))}
          </ul>
          {picks.length > shown && <button type="button" className="gx-btn alt wide" onClick={() => setShown(shown + PAGE)}>Ver más</button>}
        </>
      )}
      <div className="tools">
        <button type="button" className="gx-btn alt" onClick={() => AccuracyEvaluatorService.exportToCsvFile(summary, `Aciertos_${new Date().toISOString().slice(0, 10)}.csv`, segment)}>Descargar para Excel</button>
        {!confirm && <button type="button" className="gx-link del" onClick={() => setConfirm(true)}>Empezar un mes nuevo</button>}
      </div>
      {confirm && (
        <div className="sure" role="alert">
          <p>Se borran los aciertos guardados y la cuenta empieza de cero. No se puede deshacer.</p>
          <button type="button" className="gx-btn alt" onClick={() => setConfirm(false)}>Cancelar</button>
          <button type="button" className="gx-btn del" onClick={startMonth}>Empezar de cero</button>
        </div>
      )}
    </div>
  );
};
