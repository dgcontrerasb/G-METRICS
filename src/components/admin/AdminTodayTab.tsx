import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  PRACTICE_GOAL,
  canRemovePick,
  type PracticePick,
  type PracticeSummary,
  type Signal,
  type TodayReport
} from '../../services/todaySignals';
import '../../styles/today.css';

interface AdminTodayTabProps {
  buildAdminHeaders: (pin?: string, includeJson?: boolean, idempotent?: boolean) => Record<string, string>;
}

interface Today extends TodayReport {
  betplay: { remaining: number; spendableToday: number; pendingLeagues: number } | null;
}

interface Practice {
  picks: PracticePick[];
  summary: PracticeSummary;
}

const RISK_LABEL = { normal: 'Normal', high: 'Arriesgada', very_high: 'Muy arriesgada' } as const;
/** Consultas que gasta revisar un grupo de ligas de Betplay. */
const BETPLAY_BATCH_COST = 2;

const money = (n: number) => `$${Math.abs(Math.round(n)).toLocaleString('es-CO')}`;
const when = (iso: string) =>
  new Date(iso).toLocaleString('es-CO', { weekday: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const hour = (iso: string) => new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });

/** "6 de cada 10"; en apuestas difíciles, "1 de cada 8". */
function frequency(pct: number): { hits: number; of: number } {
  return pct >= 15 ? { hits: Math.min(9, Math.round(pct / 10)), of: 10 } : { hits: 1, of: Math.round(100 / pct) };
}

const Frequency: React.FC<{ pct: number }> = ({ pct }) => {
  const { hits, of } = frequency(pct);
  return (
    <>
      <div className="td-dots" aria-hidden="true">
        {Array.from({ length: of }, (_, i) => <i key={i} className={i < hits ? 'y' : ''} />)}
      </div>
      <p className="td-say">Acierta {hits === 1 ? 'más o menos 1' : `unas ${hits}`} de cada {of} veces</p>
    </>
  );
};

const Crest: React.FC<{ src: string }> = ({ src }) => (src ? <img src={src} alt="" loading="lazy" /> : null);

const SignalCard: React.FC<{ signal: Signal; noted: boolean; busy: boolean; onNote: () => void }> = ({
  signal, noted, busy, onNote
}) => {
  const [leg] = signal.legs;
  const isParlay = signal.legs.length > 1;
  return (
    <article className="td-card">
      {isParlay ? (
        <ul className="td-legs">
          {signal.legs.map((l) => (
            <li key={l.eventId}>
              <div><b>{l.label}</b><small>{l.home} – {l.away} · {when(l.kickoffAt)}</small></div>
              <span>{l.odd.toFixed(2)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="td-top">
          <Crest src={leg.homeLogo} />
          <span>{leg.home} – {leg.away}</span>
          <Crest src={leg.awayLogo} />
        </div>
      )}
      <div className="td-mid">
        <div>
          <small>{isParlay ? 'Deben acertar las dos' : `${when(leg.kickoffAt)} · ${leg.league}`}</small>
          {!isParlay && <h4>{leg.label}</h4>}
        </div>
        <div className="td-odd"><small>{isParlay ? 'Juntas pagan' : 'Betplay paga'}</small>{signal.odd.toFixed(2)}</div>
      </div>
      <Frequency pct={signal.fairProbPct} />
      <dl>
        <dt>Cuánto</dt><dd>{money(signal.stake)} de práctica</dd>
        <dt>Riesgo</dt><dd className={signal.risk === 'normal' ? '' : 'risk'}>{RISK_LABEL[signal.risk]}</dd>
        {signal.minOdd !== null && <><dt>Sirve si paga</dt><dd>{signal.minOdd.toFixed(2)} o más</dd></>}
        {signal.takenAt && <><dt>Cuota vista</dt><dd>{hour(signal.takenAt)}</dd></>}
      </dl>
      <div className={`td-act${signal.betplayUrl ? '' : ' one'}`}>
        {signal.betplayUrl && (
          <a className="ghost" href={signal.betplayUrl} target="_blank" rel="noopener noreferrer">Ver en Betplay</a>
        )}
        <button type="button" className={noted ? 'done' : 'main'} disabled={noted || busy} onClick={onNote}>
          {noted ? 'Anotada' : 'Anotar de práctica'}
        </button>
      </div>
    </article>
  );
};

function headline(today: Today | null): { title: string; text: string } {
  if (!today) return { title: 'No pude revisar', text: 'Las cuotas no respondieron. Toca actualizar en un momento.' };
  const n = today.signals.length;
  if (n > 0) {
    return {
      title: n === 1 ? 'Hay 1 señal' : `Hay ${n} señales`,
      text: `Betplay paga ${n === 1 ? 'esta' : 'estas'} mejor de lo que ${n === 1 ? 'vale' : 'valen'}. Anótala${n === 1 ? '' : 's'} de práctica, sin dinero.`
    };
  }
  if (today.matchesCompared === 0) {
    return today.betplay
      ? { title: 'Aún no hay cuotas', text: 'Betplay no tiene partidos para comparar ahora. Vuelve más tarde.' }
      : { title: 'No pude revisar Betplay', text: 'El servicio de cuotas no respondió. Toca actualizar en un momento.' };
  }
  return {
    title: 'Hoy no se apuesta',
    text: `Revisé ${today.matchesCompared} partidos de Betplay y ninguno paga más de lo que vale. Es lo normal muchos días.`
  };
}

function pendingNote(today: Today): string | null {
  if (!today.betplay || today.betplay.pendingLeagues === 0) return null;
  return today.betplay.spendableToday >= BETPLAY_BATCH_COST
    ? 'Faltan ligas por revisar: toca actualizar para seguir.'
    : 'Quedaron ligas sin revisar para no agotar las consultas del mes.';
}

const STATUS_TEXT = { pending: 'Esperando resultado', won: 'Ganada', lost: 'Perdida', void: 'Anulada' } as const;

const PracticeView: React.FC<{ practice: Practice; busy: boolean; onRemove: (id: string) => void }> = ({
  practice: { picks, summary }, busy, onRemove
}) => {
  const waiting = picks.filter((p) => p.status === 'pending').length;
  const title =
    picks.length === 0 ? 'Aún no hay nada'
    : summary.settled === 0 ? (waiting === 1 ? '1 esperando' : `${waiting} esperando`)
    : summary.profit === 0 ? 'Vas en cero'
    : `${summary.profit > 0 ? 'Irías ganando' : 'Irías perdiendo'} ${money(summary.profit)}`;
  return (
    <>
      <h3 className="td-big">{title}</h3>
      <p className="td-lead">
        {picks.length === 0
          ? 'Toca «Anotar de práctica» en una señal y aparecerá aquí.'
          : summary.settled === 0
            ? 'Cuando terminen los partidos, el resultado aparece solo.'
            : `Acertaste ${summary.won} de ${summary.settled}. Habrías apostado ${money(summary.staked)}.`}
      </p>
      <div className="td-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (summary.settled / PRACTICE_GOAL) * 100)}%` }} /></div>
      <p className="td-say flush">
        {summary.settled} de {PRACTICE_GOAL} terminadas. Antes de llegar ahí, ganar o perder puede ser solo suerte.
      </p>
      <ul className="td-notes">
        {picks.map((pick) => (
          <li key={pick.id}>
            <div>
              <b>{pick.legs.map((l) => l.label).join(' + ')}</b>
              <small>{pick.legs.map((l) => `${l.home} – ${l.away}`).join(' / ')}</small>
              <small>{when(pick.legs[0].kickoffAt)} · Cuota {pick.odd.toFixed(2)} · {money(pick.stake)}</small>
            </div>
            <div className={`st ${pick.status}`}>
              {STATUS_TEXT[pick.status]}
              {(pick.status === 'won' || pick.status === 'lost') && (
                <strong>{pick.profit > 0 ? '+' : '−'}{money(pick.profit)}</strong>
              )}
              {pick.status === 'pending' && canRemovePick(pick, Date.now()) && (
                <button type="button" disabled={busy} onClick={() => onRemove(pick.id)}>Quitar</button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
};

/** Dice en lenguaje sencillo si hoy hay algo que valga la pena y lleva la práctica sin dinero. */
export const AdminTodayTab: React.FC<AdminTodayTabProps> = ({ buildAdminHeaders }) => {
  const [view, setView] = useState<'today' | 'practice'>('today');
  const [today, setToday] = useState<Today | null>(null);
  const [practice, setPractice] = useState<Practice | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/today', { credentials: 'include', headers: buildAdminHeaders() });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error);
      setToday(json.today);
      setPractice(json.practice);
    } catch (err) {
      setError((err instanceof Error && !(err instanceof SyntaxError) && err.message) || 'No se pudo cargar. Si acabas de actualizar la app, reinicia el servidor.');
    } finally {
      setIsLoading(false);
    }
  }, [buildAdminHeaders]);

  useEffect(() => {
    void load();
  }, [load]);

  const change = async (url: string, init: RequestInit) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, { credentials: 'include', ...init });
      const json = await res.json();
      if (!res.ok || !json?.success) setError(json?.error || 'No se pudo guardar.');
      else setPractice(json.practice);
    } catch {
      setError('No se pudo guardar. Revisa la conexión.');
    } finally {
      setBusy(false);
    }
  };
  const note = (id: string) =>
    void change('/api/admin/practice', { method: 'POST', headers: buildAdminHeaders(undefined, true), body: JSON.stringify({ id }) });
  const remove = (id: string) =>
    void change(`/api/admin/practice/${encodeURIComponent(id)}`, { method: 'DELETE', headers: buildAdminHeaders() });

  const noted = new Set((practice?.picks ?? []).map((p) => p.id));
  const card = (signal: Signal) => (
    <SignalCard key={signal.id} signal={signal} noted={noted.has(signal.id)} busy={busy || !practice} onNote={() => note(signal.id)} />
  );
  const { title, text } = headline(today);
  const pending = today && pendingNote(today);

  return (
    <section className="td">
      <div className="td-head">
        <h2>¿Qué hago hoy?</h2>
        <button type="button" onClick={() => void load()} disabled={isLoading} aria-label="Actualizar">
          <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>
      <div className="td-sw">
        <button type="button" aria-pressed={view === 'today'} onClick={() => setView('today')}>Hoy</button>
        <button type="button" aria-pressed={view === 'practice'} onClick={() => setView('practice')}>Mi práctica</button>
      </div>

      {error && <p className="td-err" role="alert">{error}</p>}
      {isLoading && !today && !practice ? (
        <p className="td-lead">Revisando las cuotas de Betplay...</p>
      ) : error && !today && !practice ? null : view === 'today' ? (
        <>
          <h3 className="td-big">{title}</h3>
          <p className="td-lead">{text}</p>
          {pending && <p className="td-say flush">{pending}</p>}
          {today?.signals.map(card)}
          {today && today.matchesCompared > 0 && (
            <>
              <h3 className="td-sec">Parlay de hoy</h3>
              {today.parlay ? (
                <>
                  <p className="td-lead">Junta 2 señales del mismo día. Paga más, pero si falla una se pierde todo.</p>
                  {card(today.parlay)}
                </>
              ) : (
                <p className="td-none">No hay parlay. Solo se arma con 2 señales buenas el mismo día.</p>
              )}
              <p className="td-say flush">Que haya señal no significa que vaya a ganar. Mira la cuota en Betplay antes: puede haber cambiado.</p>
            </>
          )}
        </>
      ) : practice ? (
        <PracticeView practice={practice} busy={busy} onRemove={remove} />
      ) : (
        <p className="td-lead">No pude leer tus apuestas de práctica. Siguen guardadas: toca actualizar.</p>
      )}
    </section>
  );
};
