import type { MatchAnalysis } from '../types';
import { mapApiSportsFixture } from './apiService';
import { basketballForecast, type BasketballForecast } from './basketballTopics';
import { calculateMatchAnalysis } from './mathEngine';
import { convertESPNEventToNBAMatch } from './nbaApiService';
import { calculateNBAAnalysis } from './nbaEngine';
import { soccerForecast, type SoccerForecast } from './soccerTopics';

/**
 * Guarda los pronósticos antes de cada partido, en el servidor.
 * El primero que se guarda es el que vale: nunca se cambia ni se crea uno con el partido empezado.
 */

export type SavedForecast = (SoccerForecast | BasketballForecast) & { at: number };

/** Dónde quedan guardados. `insert` no debe pisar lo que ya exista. */
export interface ForecastRows {
  read: (ids: string[]) => Promise<Record<string, SavedForecast>>;
  insert: (rows: Record<string, SavedForecast>) => Promise<void>;
}

/** Se guardan los que empiezan en las próximas 26 horas: la tarea de cada noche alcanza a cubrir todo el día siguiente. */
const AHEAD_MS = 26 * 60 * 60 * 1000;

interface Entry {
  id: string;
  /** Hora de inicio; 0 si no se conoce o si el partido ya empezó. */
  kickoff: number;
  forecast: () => SoccerForecast | BasketballForecast | null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export const soccerEntry = (raw: any): Entry => ({
  id: raw?.espnEventId ? `S:${raw.espnEventId}` : '',
  kickoff: String(raw?.fixture?.status?.short).toUpperCase() === 'NS' ? Number(raw.fixture.timestamp || 0) * 1000 : 0,
  forecast: () => {
    const f = mapApiSportsFixture({ ...raw, forecast: undefined }, '');
    return f.status === 'SCHEDULED' ? soccerForecast(calculateMatchAnalysis(f) as MatchAnalysis) : null;
  }
});

export const basketballEntry = (ev: any): Entry => ({
  id: ev?.id ? `B:${ev.id}` : '',
  kickoff: String(ev?.status?.type?.state).toLowerCase() === 'pre' ? Date.parse(ev.date) || 0 : 0,
  forecast: () => {
    const f = convertESPNEventToNBAMatch({ ...ev, forecast: undefined }, '');
    return f?.status === 'SCHEDULED' ? basketballForecast(f, calculateNBAAnalysis(f)) : null;
  }
});

export function createForecastStore(rows: ForecastRows, now = Date.now) {
  // null: ya empezó y se comprobó que no tiene pronóstico guardado.
  const known = new Map<string, SavedForecast | null>();
  const readInto = async (ids: string[]) => {
    const found = await rows.read(ids);
    ids.forEach((id) => found[id] && known.set(id, found[id]));
  };

  /** Pone en cada partido su pronóstico guardado y guarda los que falten y aún no hayan empezado. */
  return async function attach<T extends { forecast?: SavedForecast }>(list: T[], entryOf: (item: T) => Entry): Promise<T[]> {
    if (known.size > 5000) known.clear();
    const entries = list.map((item) => ({ item, ...entryOf(item) }));
    const missing = entries.filter((e) => e.id && !known.has(e.id));
    try {
      if (missing.length) {
        await readInto(missing.map((e) => e.id));
        const fresh: Record<string, SavedForecast> = {};
        for (const e of missing) {
          if (known.has(e.id)) continue;
          if (e.kickoff <= now()) known.set(e.id, null);
          else if (e.kickoff <= now() + AHEAD_MS) {
            try {
              const forecast = e.forecast();
              if (forecast) fresh[e.id] = { ...forecast, at: now() };
            } catch {
              // Un partido con datos incompletos no impide guardar los demás.
            }
          }
        }
        // El cálculo tarda un poco: se vuelve a mirar la hora justo antes de guardar.
        for (const e of missing) if (fresh[e.id] && e.kickoff <= now()) delete fresh[e.id];
        const ids = Object.keys(fresh);
        if (ids.length) {
          await rows.insert(fresh);
          // Se lee otra vez: si otra visita lo guardó antes, vale el suyo.
          await readInto(ids);
        }
      }
    } catch (err) {
      // Sin acceso a lo guardado no se inventa: esos partidos quedan sin pronóstico guardado.
      console.warn('[Pronósticos] No se pudieron leer o guardar:', err instanceof Error ? err.message : err);
    }
    for (const { item, id } of entries) {
      const saved = known.get(id);
      if (saved) item.forecast = saved;
      else delete item.forecast;
    }
    return list;
  };
}
