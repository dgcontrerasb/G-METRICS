/** Lectura de datos reales de historial: enfrentamientos, últimos partidos y árbitro. Sin valores inventados. */

export interface PastMatch {
  id: string;
  date: string;
  competition: string;
  home: { id: string; name: string; logo: string };
  away: { id: string; name: string; logo: string };
  homeScore: number;
  awayScore: number;
}

export interface RecentMatch {
  id: string;
  date: string;
  competition: string;
  result: 'W' | 'D' | 'L';
  atHome: boolean;
  opponent: string;
  goalsFor: number;
  goalsAgainst: number;
}

export interface MatchHistory {
  homeId: string;
  awayId: string;
  headToHead: PastMatch[];
  homeRecent: RecentMatch[];
  awayRecent: RecentMatch[];
}

const https = (url: unknown): string => String(url || '').replace(/^http:\/\//i, 'https://');
const toScore = (value: unknown): number | null => {
  const n = parseInt(String((value as any)?.displayValue ?? value ?? ''), 10);
  return Number.isFinite(n) ? n : null;
};

export function extractFootballDataReferee(match: any): string | undefined {
  const list = Array.isArray(match?.referees) ? match.referees : [];
  const main = list.find((r: any) => String(r?.type || '').toUpperCase() === 'REFEREE') || list[0];
  const name = String(main?.name || '').trim();
  return name || undefined;
}

/**
 * En un partido terminado ESPN ya incluye ese resultado en la forma ("WDL", el más reciente primero)
 * y en el récord (ganados-empatados-perdidos). Devuelve ambos como estaban antes de jugarse.
 */
export function rewindTeamContext(
  form: unknown,
  record: unknown,
  goalsFor: unknown,
  goalsAgainst: unknown
): { form?: string; record?: string } {
  const rawForm = typeof form === 'string' ? form : undefined;
  const rawRecord = typeof record === 'string' ? record : undefined;
  const gf = toScore(goalsFor);
  const ga = toScore(goalsAgainst);
  if (gf === null || ga === null) return { form: rawForm, record: rawRecord };
  const result = gf > ga ? 'W' : gf < ga ? 'L' : 'D';
  // Si la forma aún no refleja este resultado, ESPN tampoco ha actualizado el récord.
  if (!rawForm || rawForm[0]?.toUpperCase() !== result) return { form: rawForm, record: rawRecord };

  const parts = rawRecord?.split('-').map((n) => parseInt(n, 10)) || [];
  const index = result === 'W' ? 0 : result === 'D' ? 1 : 2;
  if (parts.length === 3 && parts.every(Number.isFinite) && parts[index] > 0) {
    parts[index] -= 1;
    return { form: rawForm.slice(1), record: parts.join('-') };
  }
  return { form: rawForm.slice(1), record: rawRecord };
}

export function parseEspnMatchHistory(summary: any, eventId: string): MatchHistory {
  const header = summary?.header?.competitions?.[0];
  const kickoff = new Date(header?.date || 0).getTime() || Date.now();
  const teamId = (side: 'home' | 'away') =>
    String(header?.competitors?.find((c: any) => c?.homeAway === side)?.team?.id || '');
  const homeId = teamId('home');
  const awayId = teamId('away');

  const series = (Array.isArray(summary?.seasonseries) ? summary.seasonseries : []).find(
    (s: any) => s?.type === 'head-to-head'
  );
  const headToHead: PastMatch[] = (Array.isArray(series?.events) ? series.events : [])
    .map((ev: any): PastMatch | null => {
      const home = ev?.competitors?.find((c: any) => c?.homeAway === 'home');
      const away = ev?.competitors?.find((c: any) => c?.homeAway === 'away');
      const homeScore = toScore(home?.score);
      const awayScore = toScore(away?.score);
      const time = new Date(ev?.date || 0).getTime();
      const finished = ev?.statusType?.completed === true || ev?.status === 'post';
      if (!home?.team || !away?.team || homeScore === null || awayScore === null) return null;
      if (!finished || String(ev.id) === eventId || !(time < kickoff)) return null;
      const side = (c: any) => ({
        id: String(c.team.id || ''),
        name: String(c.team.displayName || ''),
        logo: https(c.team.logo || c.team.logos?.[0]?.href)
      });
      return {
        id: String(ev.id),
        date: String(ev.date),
        competition: String(ev.competitionName || ev.leagueName || '').replace(/^\d{4}(-\d{2,4})? /, ''),
        home: side(home),
        away: side(away),
        homeScore,
        awayScore
      };
    })
    .filter((m: PastMatch | null): m is PastMatch => m !== null)
    .sort((a: PastMatch, b: PastMatch) => b.date.localeCompare(a.date));

  const recentOf = (id: string): RecentMatch[] => {
    const group = (Array.isArray(summary?.lastFiveGames) ? summary.lastFiveGames : []).find(
      (g: any) => String(g?.team?.id) === id
    );
    return (Array.isArray(group?.events) ? group.events : [])
      .map((ev: any): RecentMatch | null => {
        const homeScore = toScore(ev?.homeTeamScore);
        const awayScore = toScore(ev?.awayTeamScore);
        const time = new Date(ev?.gameDate || 0).getTime();
        if (homeScore === null || awayScore === null || String(ev.id) === eventId || !(time < kickoff)) return null;
        const atHome = String(ev.homeTeamId) === id;
        const goalsFor = atHome ? homeScore : awayScore;
        const goalsAgainst = atHome ? awayScore : homeScore;
        return {
          id: String(ev.id),
          date: String(ev.gameDate),
          competition: String(ev.leagueName || ''),
          result: goalsFor > goalsAgainst ? 'W' : goalsFor < goalsAgainst ? 'L' : 'D',
          atHome,
          opponent: String(ev?.opponent?.displayName || ''),
          goalsFor,
          goalsAgainst
        };
      })
      .filter((m: RecentMatch | null): m is RecentMatch => m !== null)
      .sort((a: RecentMatch, b: RecentMatch) => b.date.localeCompare(a.date))
      .slice(0, 5);
  };

  return { homeId, awayId, headToHead, homeRecent: recentOf(homeId), awayRecent: recentOf(awayId) };
}
