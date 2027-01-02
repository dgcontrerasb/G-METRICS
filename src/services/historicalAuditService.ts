import { useEffect, useState } from 'react';
import type { MatchFixture, NBAMatchFixture } from '../types';
import { fetchCompletedAuditBundle, fetchFinishedToday, getColombiaDateString } from './apiService';
import { BASKETBALL_TOPICS, buildBasketballPicks, gameTeamName, isFinishedGame, topicPick } from './basketballTopics';
import { isColombianBookmakerPrimeLeague } from './leagueCategorizer';
import { calculateMatchAnalysis } from './mathEngine';
import { convertESPNEventToNBAMatch, fetchNBAFixtures } from './nbaApiService';
import { calculateNBAAnalysis } from './nbaEngine';
import { buildMatchPicks, isFinishedMatch, teamName, type TopicPick } from './soccerTopics';

/** Resultado de los pronósticos guardados antes de cada partido, en los últimos 5 días, contando hoy. */

export interface AuditPickItem {
  id: string;
  sport: 'SOCCER' | 'NBA';
  /** Torneo de los principales. */
  prime: boolean;
  league: string;
  home: string;
  away: string;
  homeLogo: string;
  awayLogo: string;
  score: [home: number, away: number];
  date: string;
  /** El pronóstico principal, el único que suma en los aciertos. */
  main: boolean;
  market: string;
  pick: string;
  prob: number;
  hit: boolean;
  /** Fútbol guardado con el cálculo anterior a enero de 2027: se cuenta aparte. */
  old?: boolean;
}

type AuditMatch = { type: 'SOCCER'; fixture: MatchFixture } | { type: 'NBA'; fixture: NBAMatchFixture };

/** Poco tiempo: los partidos de hoy van terminando. */
const KEEP_MS = 3 * 60 * 1000;
let saved: { at: number; picks: AuditPickItem[] } | null = null;
let loading: Promise<AuditPickItem[]> | null = null;
const matches = new Map<string, AuditMatch>();

export const resolveAuditMatchFixture = (pick: AuditPickItem): AuditMatch | null => matches.get(pick.id) || null;

type Named = TopicPick & { topic: string };
/** Solo entra lo que ya se pudo comprobar con el resultado real. */
const checked = (base: Omit<AuditPickItem, 'main' | 'market' | 'pick' | 'prob' | 'hit'>, main: Named | null, others: Named[]): AuditPickItem[] =>
  [main, ...others].flatMap((p) => (!p || p.hit === null ? [] : [{ ...base, main: p === main, market: p.topic, pick: p.label, prob: p.prob, hit: p.hit }]));

export function soccerResults(f: MatchFixture): AuditPickItem[] {
  if (!f.forecast || !isFinishedMatch(f)) return [];
  const data = buildMatchPicks(f, calculateMatchAnalysis(f))!;
  return checked({
    id: `S:${f.id}`, sport: 'SOCCER', prime: isColombianBookmakerPrimeLeague(f), league: f.league.name,
    home: teamName(f, 'home'), away: teamName(f, 'away'), homeLogo: f.homeTeam.logo, awayLogo: f.awayTeam.logo,
    score: [f.currentScore!.home, f.currentScore!.away], date: f.date, old: f.forecast.v !== 2
  }, data.picks.rec && { ...data.picks.rec, topic: data.recKind }, data.list);
}

export function basketballResults(f: NBAMatchFixture): AuditPickItem[] {
  if (!f.forecast || !isFinishedGame(f)) return [];
  const data = buildBasketballPicks(f, calculateNBAAnalysis(f))!;
  const trials = BASKETBALL_TOPICS.flatMap(({ key, name }) => {
    const pick = key === 'win' ? null : topicPick(data, key);
    return pick ? [{ ...pick, topic: name }] : [];
  });
  return checked({
    id: `B:${f.id}`, sport: 'NBA', prime: true, league: f.league?.name || 'NBA',
    home: gameTeamName(f, 'home'), away: gameTeamName(f, 'away'), homeLogo: f.homeTeam.logo, awayLogo: f.awayTeam.logo,
    score: [f.currentScore!.home, f.currentScore!.away], date: f.date
  }, { ...data.win, topic: 'Ganador' }, trials);
}

/** Junta los días anteriores con hoy, sin repetir partidos y solo desde la fecha indicada. */
export function mergeDays<T extends { id: string; date: string }>(past: T[], today: T[], since: string): T[] {
  return [...new Map([...past, ...today].map((f) => [f.id, f])).values()].filter((f) => f.date >= since);
}

async function load(): Promise<AuditPickItem[]> {
  const [{ soccerFixtures, nbaEvents }, soccerToday, gamesToday] = await Promise.all([
    fetchCompletedAuditBundle(),
    fetchFinishedToday(),
    fetchNBAFixtures(getColombiaDateString(0)).then((r) => r.fixtures, () => [])
  ]);
  const since = getColombiaDateString(-4);
  const soccer = mergeDays(soccerFixtures, soccerToday, since).filter((f) => f.forecast);
  const pastGames = nbaEvents
    .map((ev) => convertESPNEventToNBAMatch(ev, ev._auditDateStr || String(ev.date).slice(0, 10)))
    .filter((f): f is NBAMatchFixture => Boolean(f));
  const games = mergeDays(pastGames, gamesToday, since).filter((f) => f.forecast && isFinishedGame(f));
  soccer.forEach((fixture) => matches.set(`S:${fixture.id}`, { type: 'SOCCER', fixture }));
  games.forEach((fixture) => matches.set(`B:${fixture.id}`, { type: 'NBA', fixture }));
  const picks = [...soccer.flatMap(soccerResults), ...games.flatMap(basketballResults)];
  if (soccerFixtures.length || nbaEvents.length) saved = { at: Date.now(), picks };
  return picks;
}

/** null mientras se cargan; lista vacía si todavía no hay ninguno para contar. */
export function useSavedResults(): AuditPickItem[] | null {
  const [picks, setPicks] = useState(saved?.picks || null);
  useEffect(() => {
    if (saved && Date.now() - saved.at < KEEP_MS) return;
    let alive = true;
    loading ||= load().finally(() => { loading = null; });
    loading.then((list) => alive && setPicks(list), () => alive && setPicks((old) => old || []));
    return () => { alive = false; };
  }, []);
  return picks;
}
