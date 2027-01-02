import { addMatch, basisOf, type PlayedMatch, type SoccerHistory } from './soccerModel';

/** Mantiene al día el historial de equipos y ligas con los resultados de ESPN. Solo lo usa el servidor. */

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Un partido de ESPN terminado en los 90 minutos. null si no sirve: amistosos, prórrogas, suspendidos. */
export function playedMatch(ev: any): PlayedMatch | null {
  if (ev?.status?.type?.name !== 'STATUS_FULL_TIME' || /friendl/i.test(ev?.season?.slug || '')) return null;
  const comp = ev.competitions?.[0];
  const side = (which: string) => comp?.competitors?.find((c: any) => c.homeAway === which);
  const [home, away] = [side('home'), side('away')];
  const league = String(ev.uid || '').match(/~l:(\d+)/)?.[1];
  const goals: [number, number] = [parseInt(home?.score, 10), parseInt(away?.score, 10)];
  if (!league || !home?.team?.id || !away?.team?.id || !goals.every(Number.isFinite)) return null;
  const won = (c: any) => Number(c.statistics?.find((s: any) => s.name === 'wonCorners')?.displayValue);
  const corners = won(home) + won(away);
  const stats = corners > 0;
  const cards = (comp.details || []).filter((d: any) => d.yellowCard || d.redCard).length;
  return { t: Date.parse(ev.date), league, home: String(home.team.id), away: String(away.team.id), goals, corners: stats ? corners : null, cards: stats ? cards : null };
}

const DAY = 86_400_000;
const nextDay = (date: string, n = 1) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/**
 * Suma los días que falten, en orden y hasta `until` inclusive.
 * Si un día no se puede leer se detiene ahí: la próxima vez sigue desde ese mismo día.
 */
export async function catchUp(
  history: SoccerHistory, until: string, loadDay: (date: string) => Promise<any[]>, maxDays = 12
): Promise<SoccerHistory> {
  let next = history;
  for (let i = 0; i < maxDays && next.through < until; i++) {
    const day = nextDay(next.through);
    let events: any[];
    try {
      events = await loadDay(day);
    } catch {
      break;
    }
    const copy: SoccerHistory = structuredClone(next);
    events.map(playedMatch).filter((m): m is PlayedMatch => Boolean(m)).sort((a, b) => a.t - b.t).forEach((m) => addMatch(copy, m));
    copy.through = day;
    next = copy;
  }
  return next;
}

/** Pone en cada partido lo que se sabe de sus equipos. */
export function attachBasis(list: any[], history: SoccerHistory, now = Date.now()): any[] {
  for (const f of list) {
    const { home, away } = f.teams || {};
    if (f.espnLeagueId && home?.id && away?.id) f.basis = basisOf(history, String(f.espnLeagueId), String(home.id), String(away.id), now);
  }
  return list;
}
