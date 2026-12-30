import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import {
  MIN_VALUE_PCT,
  SUSPICIOUS_VALUE_PCT,
  selectionLabel,
  type PriceComparison,
  type ValueMatch,
  type ValueOddsReport
} from '../../services/oddsValue';

interface ValueOddsPanelProps {
  buildAdminHeaders: (pin?: string, includeJson?: boolean, idempotent?: boolean) => Record<string, string>;
}

interface SourceStatus {
  remaining: number;
  spendableToday: number;
  pendingLeagues: number;
}

interface ValueOddsResponse extends ValueOddsReport {
  market: SourceStatus | null;
  betplay: SourceStatus | null;
}

const CLOSEST_SHOWN = 5;

function kickoffLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('es-CO', { weekday: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
}

function sourceStatus(name: string, source: SourceStatus | null, callsNeeded: number): string {
  if (!source) return `${name}: no disponible ahora.`;
  const left = `${name}: ${source.remaining === 1 ? 'queda 1 consulta' : `quedan ${source.remaining} consultas`} del mes`;
  if (source.pendingLeagues === 0) return `${left}.`;
  const leagues = source.pendingLeagues === 1 ? '1 liga sin comparar' : `${source.pendingLeagues} ligas sin comparar`;
  return source.spendableToday < callsNeeded
    ? `${left}. ${leagues} para no agotar el cupo.`
    : `${left}. ${leagues}: toca actualizar para seguir.`;
}

const Crest: React.FC<{ src: string }> = ({ src }) =>
  src ? <img src={src} alt="" loading="lazy" className="w-5 h-5 object-contain shrink-0" /> : null;

const PriceRow: React.FC<{ match: ValueMatch; pick: PriceComparison }> = ({ match, pick }) => {
  const hasValue = pick.edgePct >= MIN_VALUE_PCT;
  return (
    <li className="py-3 flex items-start gap-3">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 text-[13px] text-[var(--gx-ink)]">
          <Crest src={match.homeLogo} />
          <span className="truncate">{match.home} – {match.away}</span>
          <Crest src={match.awayLogo} />
        </div>
        <div className="text-sm font-semibold text-white mt-1">{selectionLabel(pick, match)}</div>
        <div className="text-[13px] text-[var(--gx-mut)] mt-0.5">
          {[match.league, kickoffLabel(match.kickoffAt)].filter(Boolean).join(' · ')}
        </div>
        {pick.takenAt && <div className="text-[13px] text-[var(--gx-mut)]">Cuota vista a las {timeLabel(pick.takenAt)}</div>}
        {pick.book === 'Betplay' && match.betplayUrl && (
          <a
            href={match.betplayUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block py-1 text-[13px] font-semibold text-[var(--gx-gold)] underline"
          >
            Ver en Betplay
          </a>
        )}
        {pick.edgePct >= SUSPICIOUS_VALUE_PCT && (
          <div className="text-[13px] text-rose-300 mt-1">
            Diferencia muy grande: puede ser una cuota atrasada. Compruébala en la casa.
          </div>
        )}
      </div>
      <div className="text-right shrink-0 tabular-nums">
        <div className="text-lg font-black text-[var(--gx-gold)] leading-tight">{pick.odd.toFixed(2)}</div>
        <div className="text-[13px] text-[var(--gx-ink)]">{pick.book}</div>
        <div className="text-[13px] text-[var(--gx-mut)]">Justa: {pick.fairOdd.toFixed(2)}</div>
        <div className="text-[13px] text-[var(--gx-mut)]">según {pick.referenceBook}</div>
        <div className={`text-[13px] font-bold ${hasValue ? 'text-[var(--gx-ok)]' : 'text-[var(--gx-mut)]'}`}>
          {pick.edgePct >= 0 ? 'Paga' : 'Le falta'} {Math.abs(pick.edgePct).toFixed(1)}%{pick.edgePct >= 0 ? ' de más' : ''}
        </div>
      </div>
    </li>
  );
};

/** Compara las casas en los próximos partidos y señala dónde una paga más de lo justo. */
export const ValueOddsPanel: React.FC<ValueOddsPanelProps> = ({ buildAdminHeaders }) => {
  const [report, setReport] = useState<ValueOddsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showClosest, setShowClosest] = useState(false);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/value-odds', { credentials: 'include', headers: buildAdminHeaders() });
      const json = await res.json();
      if (!res.ok || !json?.success) setError(json?.error || 'No se pudieron comparar las cuotas.');
      else setReport(json as ValueOddsResponse);
    } catch {
      setError('No se pudieron comparar las cuotas. Si acabas de actualizar la app, reinicia el servidor.');
    } finally {
      setIsLoading(false);
    }
  }, [buildAdminHeaders]);

  useEffect(() => {
    void load();
  }, [load]);

  const all = (report?.matches ?? [])
    .flatMap((match) => match.comparisons.map((pick) => ({ match, pick })))
    .sort((a, b) => b.pick.edgePct - a.pick.edgePct);
  // Primero Betplay, que es la que se puede usar en Colombia
  const withValue = all
    .filter(({ pick }) => pick.edgePct >= MIN_VALUE_PCT)
    .sort((a, b) => Number(b.pick.book === 'Betplay') - Number(a.pick.book === 'Betplay'));
  const closest = all.filter(({ pick }) => pick.edgePct < MIN_VALUE_PCT).slice(0, CLOSEST_SHOWN);
  const row = ({ match, pick }: (typeof all)[number]) => (
    <PriceRow key={`${match.eventId}-${pick.referenceBook}-${pick.book}-${pick.selection}-${pick.line}`} match={match} pick={pick} />
  );

  return (
    <section className="bg-[var(--gx-sf)] border border-[var(--gx-gold)]/40 rounded-2xl p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h4 className="text-sm font-bold text-white">Cuotas con valor <span className="text-[var(--gx-gold)]">(en prueba)</span></h4>
          <p className="text-[13px] text-[var(--gx-mut)] mt-0.5">
            Hoy y los próximos dos días. Una casa paga al menos {MIN_VALUE_PCT}% más de lo justo, según otra casa de referencia.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={isLoading}
          aria-label="Actualizar cuotas"
          className="p-2 rounded-xl bg-[var(--gx-bg)] hover:bg-[var(--gx-ln)] border border-[var(--gx-ln)] transition cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 text-[var(--gx-gold)] ${isLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {error && <p className="text-sm text-rose-300 mt-3">{error}</p>}
      {isLoading && !report && <p className="text-sm text-[var(--gx-mut)] mt-3">Comparando cuotas...</p>}

      {report && (
        <>
          {withValue.length > 0 ? (
            <ul className="mt-2 divide-y divide-[var(--gx-ln)]/60">{withValue.map(row)}</ul>
          ) : (
            <p className="text-sm text-[var(--gx-ink)] mt-3">
              {report.matchesWithBothBooks > 0
                ? 'Ahora mismo ninguna cuota paga más de lo justo. Es lo normal: aparecen pocas.'
                : 'Ningún partido tiene todavía cuotas de dos casas para comparar.'}
            </p>
          )}

          {closest.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setShowClosest((v) => !v)}
                aria-expanded={showClosest}
                className="mt-3 flex items-center gap-1.5 text-[13px] font-semibold text-[var(--gx-ink)] cursor-pointer"
              >
                <ChevronDown className={`w-4 h-4 transition-transform ${showClosest ? 'rotate-180' : ''}`} />
                {showClosest ? 'Ocultar las que casi llegan' : 'Ver las que casi llegan'}
              </button>
              {showClosest && <ul className="divide-y divide-[var(--gx-ln)]/60">{closest.map(row)}</ul>}
            </>
          )}

          <p className="text-[13px] text-[var(--gx-mut)] mt-3">
            {report.matchesChecked} partidos revisados, {report.matchesWithBothBooks} con cuotas de dos o más casas.
            {report.matchesFailed > 0 && ` ${report.matchesFailed} no respondieron: vuelve a actualizar.`} La cuota puede
            haber cambiado y no todas las casas operan en Colombia: compruébalo antes.
          </p>
          <p className="text-[13px] text-[var(--gx-mut)] mt-1">{sourceStatus('Betplay', report.betplay, 2)}</p>
          <p className="text-[13px] text-[var(--gx-mut)] mt-1">{sourceStatus('Casas de Europa', report.market, 1)}</p>
        </>
      )}
    </section>
  );
};
