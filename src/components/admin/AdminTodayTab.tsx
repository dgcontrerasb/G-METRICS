import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  BASE_PARTS,
  DEFAULT_BASE,
  PRACTICE_GOAL,
  colombiaDay,
  followBase,
  isRecommended,
  sportOf,
  type BetSport,
  type PracticePick,
  type RecommendedPick
} from '../../services/todaySignals';
import '../../styles/today.css';

interface AdminTodayTabProps {
  buildAdminHeaders: (pin?: string, includeJson?: boolean, idempotent?: boolean) => Record<string, string>;
}

interface Today {
  /** Partidos comparados por deporte; null si no se pudo revisar. */
  matchesCompared: Record<BetSport, number | null>;
  betplay: { remaining: number; spendableToday: number; pendingLeagues: number } | null;
}

const SPORTS: { id: BetSport; name: string }[] = [{ id: 'S', name: 'Fútbol' }, { id: 'B', name: 'NBA' }];
const BASES = [DEFAULT_BASE, 50_000, 100_000];
const STATUS_TEXT = { pending: 'Esperando resultado', won: 'Ganada', lost: 'Perdida', void: 'Anulada' } as const;

const money = (n: number) => `$${Math.abs(Math.round(n)).toLocaleString('es-CO')}`;
const when = (iso: string) =>
  new Date(iso).toLocaleString('es-CO', { weekday: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const hour = (iso: string) => new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
const isOver = (pick: PracticePick) => pick.status === 'won' || pick.status === 'lost';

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

const PickCard: React.FC<{ pick: RecommendedPick; stake: number }> = ({ pick, stake }) => {
  const [leg] = pick.legs;
  const started = Date.parse(leg.kickoffAt) <= Date.now();
  return (
    <article className="td-card">
      <div className="td-top">
        <Crest src={leg.homeLogo} />
        <span>{leg.home} – {leg.away}</span>
        <Crest src={leg.awayLogo} />
      </div>
      <div className="td-mid">
        <div>
          <small>{when(leg.kickoffAt)} · {leg.league}</small>
          <h4>{leg.label}</h4>
        </div>
        <div className="td-odd"><small>Betplay paga</small>{pick.odd.toFixed(2)}</div>
      </div>
      <Frequency pct={pick.fairProbPct} />
      <dl>
        <dt>Si pones</dt><dd>{money(stake)}</dd>
        <dt>Si acierta, recibes</dt><dd>{money(stake * pick.odd)}</dd>
        <dt>Lo justo sería</dt><dd>{money((stake * 100) / pick.fairProbPct)}</dd>
        <dt>Vale la pena si paga</dt><dd>{pick.minOdd.toFixed(2)} o más</dd>
        <dt>Cuota vista</dt><dd>{hour(pick.takenAt)}</dd>
      </dl>
      <div className="td-act">
        {started || !pick.betplayUrl ? (
          <span className={`td-state ${pick.status}`}>
            {started ? STATUS_TEXT[pick.status] : 'Guardada antes del partido'}
          </span>
        ) : (
          <a className="ghost" href={pick.betplayUrl} target="_blank" rel="noopener noreferrer">Ver si sigue en {pick.odd.toFixed(2)}</a>
        )}
      </div>
    </article>
  );
};

function headline(count: number): { title: string; text: string } {
  return count === 0
    ? { title: 'Hoy no hay ninguna', text: 'Es lo normal muchos días: no apostar también es una buena decisión.' }
    : {
        title: `${count} para hoy`,
        text: 'Betplay paga un poco más de lo justo y nuestro pronóstico no dice lo contrario. Ya se guardan solas: no tienes que anotar nada.'
      };
}

function noneText(compared: number | null): string {
  if (compared === null) return 'No pude revisar las cuotas. Toca actualizar en un momento.';
  if (compared === 0) return 'No hay partidos de hoy por empezar con cuota para comparar.';
  return `Revisé ${compared === 1 ? '1 partido y no vale' : `${compared} partidos y ninguno vale`} la pena.`;
}

const HowMuch: React.FC<{ base: number; onBase: (base: number) => void }> = ({ base, onBase }) => (
  <>
    <h3 className="td-sec">¿Cuánto y a cuál?</h3>
    <p className="td-lead">Ejemplo con una base de práctica de:</p>
    <div className="td-bases">
      {BASES.map((value) => (
        <button key={value} type="button" aria-pressed={value === base} onClick={() => onBase(value)}>{money(value)}</button>
      ))}
    </div>
    <ul className="td-rules">
      <li><b>A todas, lo mismo.</b> Nadie sabe cuál va a fallar. La base se parte en {BASE_PARTS} y va una parte a cada una: {money(base / BASE_PARTS)}.</li>
      <li><b>Cada una por separado.</b> Si se juntan en una sola, con que falle una se pierde todo.</li>
      <li><b>Si pierdes, no subas el valor.</b> Tratar de recuperar es lo que acaba la base más rápido.</li>
      <li><b>Si la cuota bajó del mínimo, déjala pasar.</b> Ya no paga lo suficiente.</li>
    </ul>
  </>
);

const PickList: React.FC<{ picks: PracticePick[]; stakeOf: (pick: PracticePick) => number }> = ({ picks, stakeOf }) => (
  <ul className="td-notes">
    {picks.map((pick) => {
      const stake = stakeOf(pick);
      return (
        <li key={pick.id}>
          <div>
            <b>{pick.legs.map((l) => l.label).join(' + ')}</b>
            <small>{pick.legs.map((l) => `${l.home} – ${l.away}`).join(' / ')}</small>
            <small>{when(pick.legs[0].kickoffAt)} · Cuota {pick.odd.toFixed(2)} · {money(stake)}</small>
          </div>
          <div className={`st ${pick.status}`}>
            {STATUS_TEXT[pick.status]}
            {isOver(pick) && (
              <strong>{pick.status === 'won' ? `+${money((pick.profit / pick.stake) * stake)}` : `−${money(stake)}`}</strong>
            )}
          </div>
        </li>
      );
    })}
  </ul>
);

const AccountView: React.FC<{ picks: PracticePick[]; base: number }> = ({ picks, base }) => {
  const [sport, setSport] = useState<BetSport>('S');
  const recommended = picks.filter(isRecommended).filter((p) => sportOf(p.legs[0].eventId) === sport);
  const older = picks.filter((p) => !isRecommended(p));
  const account = followBase(recommended, base);
  const change = account.balance - base;
  return (
    <>
      <div className="td-bases two">
        {SPORTS.map(({ id, name }) => (
          <button key={id} type="button" aria-pressed={id === sport} onClick={() => setSport(id)}>{name}</button>
        ))}
      </div>
      <h3 className="td-big">{account.settled === 0 ? 'Empieza de cero' : `Quedan ${money(account.balance)}`}</h3>
      <p className="td-lead">
        {account.settled === 0
          ? 'Cuando terminen los partidos recomendados, el resultado aparece aquí solo.'
          : `De ${money(base)} de práctica: ${change === 0 ? 'ni ganas ni pierdes' : `${change > 0 ? 'ganas' : 'pierdes'} ${money(change)}`}. Acertaron ${account.won} de ${account.settled}.`}
      </p>
      {account.ranOut && <p className="td-err">La base se acabó: con dinero de verdad habría que parar aquí.</p>}
      <div className="td-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (account.settled / PRACTICE_GOAL) * 100)}%` }} /></div>
      <p className="td-say flush">
        {account.settled} de {PRACTICE_GOAL} terminadas. Antes de llegar ahí, ganar o perder puede ser solo suerte.
      </p>
      <PickList picks={recommended} stakeOf={() => account.stake} />
      {older.length > 0 && (
        <details className="td-old">
          <summary>Las que anotaste tú antes ({older.length})</summary>
          <p className="td-say flush">No entran en la cuenta de arriba.</p>
          <PickList picks={older} stakeOf={(p) => p.stake} />
        </details>
      )}
    </>
  );
};

/** Hasta 3 apuestas de fútbol y 3 de la NBA al día, guardadas solas, y su cuenta con dinero de práctica. */
export const AdminTodayTab: React.FC<AdminTodayTabProps> = ({ buildAdminHeaders }) => {
  const [view, setView] = useState<'today' | 'account'>('today');
  const [today, setToday] = useState<Today | null>(null);
  const [picks, setPicks] = useState<PracticePick[] | null>(null);
  const [base, setBase] = useState(DEFAULT_BASE);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/today', { credentials: 'include', headers: buildAdminHeaders() });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error);
      setToday(json.today);
      setPicks(json.picks);
    } catch (err) {
      setError((err instanceof Error && !(err instanceof SyntaxError) && err.message) || 'No se pudo cargar. Si acabas de actualizar la app, reinicia el servidor.');
    } finally {
      setIsLoading(false);
    }
  }, [buildAdminHeaders]);

  useEffect(() => {
    void load();
  }, [load]);

  const todayPicks = (picks ?? [])
    .filter(isRecommended)
    .filter((p) => p.day === colombiaDay(Date.now()))
    .sort((a, b) => a.legs[0].kickoffAt.localeCompare(b.legs[0].kickoffAt));
  const { title, text } = today || todayPicks.length > 0
    ? headline(todayPicks.length)
    : { title: 'No pude revisar', text: 'Las cuotas no respondieron. Toca actualizar en un momento.' };
  const hasData = Boolean(today || picks);

  return (
    <section className="td">
      <div className="td-head">
        <h2>Apuestas recomendadas</h2>
        <button type="button" onClick={() => void load()} disabled={isLoading} aria-label="Actualizar">
          <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>
      <div className="td-sw">
        <button type="button" aria-pressed={view === 'today'} onClick={() => setView('today')}>Hoy</button>
        <button type="button" aria-pressed={view === 'account'} onClick={() => setView('account')}>La cuenta</button>
      </div>

      {error && <p className="td-err" role="alert">{error}</p>}
      {!hasData ? (
        isLoading ? <p className="td-lead">Revisando las cuotas de Betplay...</p>
        : !error && <p className="td-lead">No pude revisar. Toca actualizar en un momento.</p>
      ) : !picks ? (
        <p className="td-lead">No pude leer las recomendadas. Siguen guardadas: toca actualizar.</p>
      ) : view === 'today' ? (
        <>
          <h3 className="td-big">{title}</h3>
          <p className="td-lead">{text}</p>
          {Boolean(today?.betplay?.pendingLeagues) && (
            <p className="td-say flush">Quedaron ligas sin revisar para no agotar las consultas del mes.</p>
          )}
          {SPORTS.map(({ id, name }) => {
            const list = todayPicks.filter((p) => sportOf(p.legs[0].eventId) === id);
            return (
              <React.Fragment key={id}>
                <h3 className="td-sec">{name}</h3>
                {list.length === 0 && <p className="td-lead">{noneText(today?.betplay ? today.matchesCompared[id] : null)}</p>}
                {list.map((pick) => <PickCard key={pick.id} pick={pick} stake={base / BASE_PARTS} />)}
              </React.Fragment>
            );
          })}
          <HowMuch base={base} onBase={setBase} />
          <p className="td-say flush">Recomendada no quiere decir segura: varias van a fallar. Todavía estamos comprobando si a la larga ganan.</p>
        </>
      ) : (
        <AccountView picks={picks} base={base} />
      )}
    </section>
  );
};
