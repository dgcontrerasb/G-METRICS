import { buildMatchPicks } from './soccerTopics';
import { useState, useEffect } from 'react';
import { MatchFixture, MatchAnalysis, NBAMatchFixture, BestMarketPick } from '../types';
import { fetchCompletedAuditBundle } from './apiService';
import { calculateMatchAnalysis } from './mathEngine';
import { calculateNBAAnalysis } from './nbaEngine';
import { convertESPNEventToNBAMatch } from './nbaApiService';

export interface AuditPickItem {
  id: string;
  sport: 'SOCCER' | 'NBA';
  league: string;
  match: string;
  homeLogo: string;
  awayLogo: string;
  date: string;
  market: string;
  pick: string;
  odd: number;
  certainty: number;
  status: 'WON' | 'LOST';
  officialResult: string;
}

export interface WeeklyAuditSummary {
  weekNo: number;
  year: number;
  label: string;
  dateRange: string;
  totalPicks: number;
  wonPicks: number;
  accuracyRate: number;
  picks: AuditPickItem[];
}

export interface HistoricalAuditOverview {
  globalAccuracy: number;
  totalPicksAudited: number;
  totalPicksWon: number;
  weeks: WeeklyAuditSummary[];
}

// Cálculo estricto de estadísticas reales a partir del pool oficial de partidos
function computeAuditOverviewFromPicks(picks: AuditPickItem[]): HistoricalAuditOverview {
  const totalAudited = picks.length;
  const totalWon = picks.filter((p) => p.status === 'WON').length;
  const globalAccuracy = totalAudited > 0 ? Math.round((totalWon / totalAudited) * 1000) / 10 : 0;

  // Calcular semana ISO actual y rango de fechas real a partir de los picks evaluados
  const now = new Date();
  const utcDate = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const dayNum = utcDate.getUTCDay() || 7;
  utcDate.setUTCDate(utcDate.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utcDate.getUTCFullYear(), 0, 1));
  const currentIsoWeek = Math.ceil((((utcDate.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  const distinctDates = Array.from(new Set(picks.map((p) => p.date).filter(Boolean))).sort();
  const dynamicDateRange =
    distinctDates.length >= 2
      ? `${distinctDates[0]} a ${distinctDates[distinctDates.length - 1]}`
      : distinctDates[0] || 'Jornada Reciente';

  const weekSummary: WeeklyAuditSummary = {
    weekNo: currentIsoWeek,
    year: utcDate.getUTCFullYear(),
    label: 'Últimos 7 días',
    dateRange: dynamicDateRange,
    totalPicks: totalAudited,
    wonPicks: totalWon,
    accuracyRate: globalAccuracy,
    picks
  };

  return {
    globalAccuracy,
    totalPicksAudited: totalAudited,
    totalPicksWon: totalWon,
    weeks: picks.length > 0 ? [weekSummary] : []
  };
}

// Resumen activo en memoria y persistencia local (v4: 100% datos reales sin colchón histórico fijo)
const STORAGE_KEY = 'gmetrics_live_audit_overview_v6';

const EMPTY_AUDIT_OVERVIEW: HistoricalAuditOverview = {
  globalAccuracy: 0,
  totalPicksAudited: 0,
  totalPicksWon: 0,
  weeks: []
};

function loadStoredAuditOverview(): HistoricalAuditOverview {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.globalAccuracy === 'number' && parsed.totalPicksAudited > 0) {
          return parsed;
        }
      }
    }
  } catch {
    // ignore
  }
  return EMPTY_AUDIT_OVERVIEW;
}

let cachedAuditOverview: HistoricalAuditOverview = loadStoredAuditOverview();

// Sistema reactivo de suscripción para sincronización en tiempo real
type AuditListener = (data: HistoricalAuditOverview) => void;
const auditListeners = new Set<AuditListener>();

export const subscribeHistoricalAudit = (listener: AuditListener): (() => void) => {
  auditListeners.add(listener);
  listener(cachedAuditOverview);
  return () => {
    auditListeners.delete(listener);
  };
};

const notifyAuditListeners = (): void => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cachedAuditOverview));
    }
  } catch {
    // ignore storage error
  }
  auditListeners.forEach((fn) => {
    try {
      fn(cachedAuditOverview);
    } catch (e) {
      console.warn('[AuditService] Error en listener reactivo:', e);
    }
  });
};

export const getHistoricalAuditSummary = (): HistoricalAuditOverview => {
  return cachedAuditOverview;
};

const PICK_MARKETS: Partial<Record<BestMarketPick['category'], string>> = {
  DOUBLE_CHANCE: 'Doble oportunidad', SAFE_GOALS: 'Goles', BTTS: 'Ambos equipos marcan', '1X2': 'Ganador',
  CORNERS: 'Córners', CARDS: 'Tarjetas'
};

/** Solo cuenta el pronóstico principal. Si no se puede comprobar, el partido no entra (no se cambia por otro). */
function evaluateSoccerPreMatchPickForAudit(f: MatchFixture, analysis: MatchAnalysis) {
  const main = analysis.verdict?.topSafePick;
  const { label, prob, hit } = buildMatchPicks(f, analysis).picks.rec;
  if (!main || hit === null) return null;
  return {
    market: PICK_MARKETS[main.category] || 'Otros',
    pick: label,
    odd: Number(Math.max(1.18, main.fairOdd || 1.45).toFixed(2)),
    certainty: Number(prob.toFixed(1)),
    isWon: hit,
  };
}

const AUDIT_SESSION_CACHE_KEY = 'gmetrics_weekly_audit_cache_v4';
const AUDIT_CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutos (partidos finalizados son inmutables)

let lastAuditSyncAt = 0;
let inFlightAuditSync: Promise<HistoricalAuditOverview> | null = null;
const auditSoccerFixtureMap = new Map<string, MatchFixture>();
const auditNBAFixtureMap = new Map<string, NBAMatchFixture>();

export type ResolvedAuditMatch =
  | { type: 'SOCCER'; fixture: MatchFixture }
  | { type: 'NBA'; fixture: NBAMatchFixture };

export async function resolveAuditMatchFixture(
  pick: AuditPickItem
): Promise<ResolvedAuditMatch | null> {
  if (pick.sport === 'SOCCER') {
    const cached = auditSoccerFixtureMap.get(pick.id);
    if (cached) return { type: 'SOCCER', fixture: cached };
  } else {
    const cached = auditNBAFixtureMap.get(pick.id);
    if (cached) return { type: 'NBA', fixture: cached };
  }

  // Si la vista se hidrató desde sessionStorage, cargar el paquete en memoria una sola vez bajo demanda
  if (auditSoccerFixtureMap.size === 0 && auditNBAFixtureMap.size === 0) {
    await syncLatestFinishedAudit(true);
    if (pick.sport === 'SOCCER') {
      const hydrated = auditSoccerFixtureMap.get(pick.id);
      if (hydrated) return { type: 'SOCCER', fixture: hydrated };
    } else {
      const hydrated = auditNBAFixtureMap.get(pick.id);
      if (hydrated) return { type: 'NBA', fixture: hydrated };
    }
  }

  return null;
}

function yieldToBrowserFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function hydrateAuditFromSessionCache(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(AUDIT_SESSION_CACHE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { savedAt?: number; overview?: HistoricalAuditOverview };
    if (
      parsed?.savedAt &&
      parsed?.overview?.weeks?.length &&
      Date.now() - parsed.savedAt < AUDIT_CACHE_TTL_MS
    ) {
      cachedAuditOverview = parsed.overview;
      lastAuditSyncAt = parsed.savedAt;
      return true;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

function saveAuditToSessionCache(overview: HistoricalAuditOverview): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(
      AUDIT_SESSION_CACHE_KEY,
      JSON.stringify({ savedAt: Date.now(), overview })
    );
  } catch {
    // ignore quota errors
  }
}

// Hidratación instantánea (0ms) si ya se calculó en esta sesión
hydrateAuditFromSessionCache();

// Sincronización optimizada por lotes asíncronos (sin congelar el hilo principal)
export const syncLatestFinishedAudit = async (force = false): Promise<HistoricalAuditOverview> => {
  if (!force && lastAuditSyncAt > 0 && Date.now() - lastAuditSyncAt < AUDIT_CACHE_TTL_MS) {
    return cachedAuditOverview;
  }

  if (inFlightAuditSync) {
    return inFlightAuditSync;
  }

  inFlightAuditSync = (async () => {
    try {
      const bundle = await fetchCompletedAuditBundle();
      if (!bundle.soccerFixtures?.length && !bundle.nbaEvents?.length) {
        return cachedAuditOverview;
      }

      const liveAuditedPicks: AuditPickItem[] = [];
      const CHUNK_SIZE = 16;

      // 1. Evaluar partidos de fútbol finalizados reales en lotes asíncronos (evita bloquear UI)
      const soccerList = bundle.soccerFixtures || [];
      for (let i = 0; i < soccerList.length; i++) {
        const f = soccerList[i];
        if (f.currentScore) {
          const hScore = f.currentScore.home;
          const aScore = f.currentScore.away;
          const preMatchClone: MatchFixture = {
            ...f,
            status: 'SCHEDULED',
            currentScore: undefined,
            liveStats: undefined,
            liveEvents: undefined,
            liveRosters: undefined
          };
          const preAnalysis = calculateMatchAnalysis(preMatchClone);
          const evaluated = evaluateSoccerPreMatchPickForAudit(f, preAnalysis);

          const auditItemId = `live-f-${f.id}`;
          auditSoccerFixtureMap.set(auditItemId, f);
          if (!evaluated) continue;

          liveAuditedPicks.push({
            id: auditItemId,
            sport: 'SOCCER',
            league: f.league.name,
            match: `${f.homeTeam.name} vs ${f.awayTeam.name}`,
            homeLogo: f.homeTeam.logo,
            awayLogo: f.awayTeam.logo,
            date: f.date ? f.date.slice(5, 10) : 'Reciente',
            market: evaluated.market,
            pick: evaluated.pick,
            odd: evaluated.odd,
            certainty: evaluated.certainty,
            status: evaluated.isWon ? 'WON' : 'LOST',
            officialResult: `${hScore} - ${aScore} (Final)`,
          });
        }

        if ((i + 1) % CHUNK_SIZE === 0) {
          await yieldToBrowserFrame();
        }
      }

      // 2. Evaluar partidos NBA finalizados reales en lotes asíncronos
      const nbaList = bundle.nbaEvents || [];
      for (let i = 0; i < nbaList.length; i++) {
        const bev = nbaList[i];
        const dStr = bev?._auditDateStr || (bev?.date ? String(bev.date).slice(0, 10) : '2026-11-18');
        const nbaFix = convertESPNEventToNBAMatch(bev, dStr);
        if (nbaFix && nbaFix.currentScore) {
          const hScore = nbaFix.currentScore.home;
          const aScore = nbaFix.currentScore.away;
          const totalPts = hScore + aScore;
          if (totalPts >= 100) {
            const preMatchNbaClone: NBAMatchFixture = {
              ...nbaFix,
              status: 'SCHEDULED',
              currentScore: undefined,
              quarters: undefined
            };
            const preNbaAnalysis = calculateNBAAnalysis(preMatchNbaClone);

            // El mismo pronóstico principal que muestra la app: quién gana.
            const homeFav = preNbaAnalysis.pHomeWin >= preNbaAnalysis.pAwayWin;
            const isWon = homeFav ? hScore > aScore : aScore > hScore;
            const cert = Math.max(preNbaAnalysis.pHomeWin, preNbaAnalysis.pAwayWin);
            const bookOdd = homeFav ? preNbaAnalysis.marketOdds?.bookmakerHomeOdds : preNbaAnalysis.marketOdds?.bookmakerAwayOdds;
            const odd = bookOdd && isFinite(bookOdd) && bookOdd >= 1.04 ? bookOdd : Number((100 / Math.max(15, cert)).toFixed(2));

            const nbaAuditItemId = `live-nba-${bev.id}`;
            auditNBAFixtureMap.set(nbaAuditItemId, nbaFix);

            liveAuditedPicks.push({
              id: nbaAuditItemId,
              sport: 'NBA',
              league: 'NBA',
              match: `${nbaFix.homeTeam.name} vs ${nbaFix.awayTeam.name}`,
              homeLogo: nbaFix.homeTeam.logo,
              awayLogo: nbaFix.awayTeam.logo,
              date: bev.date ? String(bev.date).slice(5, 10) : dStr.slice(5, 10),
              market: 'Ganador',
              pick: `Gana ${homeFav ? nbaFix.homeTeam.name : nbaFix.awayTeam.name}`,
              odd,
              certainty: Number(cert.toFixed(1)),
              status: isWon ? 'WON' : 'LOST',
              officialResult: `${hScore} - ${aScore} (Final · ${totalPts} pts)`,
            });
          }
        }

        if ((i + 1) % CHUNK_SIZE === 0) {
          await yieldToBrowserFrame();
        }
      }

      if (liveAuditedPicks.length > 0) {
        cachedAuditOverview = computeAuditOverviewFromPicks(liveAuditedPicks);
        lastAuditSyncAt = Date.now();
        saveAuditToSessionCache(cachedAuditOverview);
        notifyAuditListeners();
      }
    } catch {
      // Preservar estado en caso de desconexión momentánea
    } finally {
      inFlightAuditSync = null;
    }
    return cachedAuditOverview;
  })();

  return inFlightAuditSync;
};

// Sincronización perezosa con TTL de 20 min (cero recálculos innecesarios en partidos finalizados)
export const startRealtimeAuditSync = (): void => {
  if (typeof window === 'undefined') return;
  syncLatestFinishedAudit(false);
};

// Hook Reactivo para Componentes (autoSync=false evita disparar el cálculo pesado en componentes cerrados)
export const useHistoricalAudit = (autoSync = true): HistoricalAuditOverview => {
  const [data, setData] = useState<HistoricalAuditOverview>(getHistoricalAuditSummary);

  useEffect(() => {
    const unsubscribe = subscribeHistoricalAudit(setData);
    if (autoSync) {
      startRealtimeAuditSync();
    }
    return unsubscribe;
  }, [autoSync]);

  return data;
};
