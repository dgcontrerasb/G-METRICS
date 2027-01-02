import { groupByBasketLeague } from '../components/basket/leagues';
import { groupByLeague } from '../components/soccer/leagueLook';
import type { MatchAnalysis, MatchFixture, NBAAnalysis, NBAMatchFixture } from '../types';
import { fetchMatchDetail, fetchUpcomingFixtures, getColombiaDateString } from './apiService';
import type { BasketballCenter } from './basketballCenter';
import { buildBasketballPicks, gameTeamName, isNBA, type LinePick } from './basketballTopics';
import { isColombianBookmakerPrimeLeague } from './leagueCategorizer';
import { calculateMatchAnalysis } from './mathEngine';
import type { MatchHistory, RecentMatch } from './matchHistory';
import { basketballReasons, recentWins, seasonRecord, seriesWins, soccerReasons, winsOf } from './matchReasons';
import { fetchBasketballCenter, fetchNBAFixtures } from './nbaApiService';
import { calculateNBAAnalysis } from './nbaEngine';
import { buildMatchPicks, soccerForecast, teamColor, teamName, type TopicOption } from './soccerTopics';

/** El partido que se muestra en la entrada. Cambia solo cada día y sale de los mismos cálculos de la app. */

export type EntranceSport = 'futbol' | 'baloncesto';
export type FormLetter = 'G' | 'E' | 'P';

export interface EntranceTeam {
  name: string;
  /** Nombre que cabe en la pizarra acostada. */
  short: string;
  logo: string;
  color: string;
  /** Últimos partidos, del más antiguo al más reciente. */
  last: FormLetter[];
}

export interface EntranceTopic {
  id: string;
  prob: number;
  title: string;
  why: string;
  /** Lugar en la cancha: metros desde el centro, a lo largo y a lo ancho. */
  at: [x: number, z: number];
}

export interface EntranceMatch {
  id: EntranceSport;
  /** «Hoy», «Mañana» o el día de la semana. */
  day: string;
  time: string;
  home: EntranceTeam;
  away: EntranceTeam;
  /** Cuántos partidos hay ese día. */
  count: string;
  /** Cruces anteriores; vacío si no hay datos. */
  past: string;
  topics: EntranceTopic[];
  options: { side: 'home' | 'away' | null; name: string; prob: number }[];
  /** El pronóstico principal, como sale en la app. */
  main: { label: string; prob: number; reasons: string[] };
}

export type EntranceMatches = Partial<Record<EntranceSport, EntranceMatch>>;

const DAYS_AHEAD = 4;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const shortOf = (name: string, short: string) => (name.length > 14 && short.length > 3 ? short : name);

export function dayLabel(date: string, today: string): string {
  const days = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  if (days <= 0) return 'Hoy';
  if (days === 1) return 'Mañana';
  const name = new Date(`${date}T12:00:00Z`).toLocaleDateString('es-CO', { weekday: 'long', timeZone: 'UTC' });
  return name[0].toUpperCase() + name.slice(1);
}

/** «Más de 1.5 goles» se dice «2 goles o más»; «Menos de 5.5 tarjetas», «5 tarjetas o menos». */
export function plainLine(text: string): string {
  const found = text.match(/^(Más|Menos) de (\d+(?:\.\d+)?) (\S+)(.*)$/);
  if (!found) return text;
  const [, side, line, unit, rest] = found;
  const over = side === 'Más';
  const n = over ? Math.floor(Number(line)) + 1 : Math.ceil(Number(line)) - 1;
  return `${n} ${unit} o ${over ? 'más' : 'menos'}${rest}`;
}

function soccerPast(f: MatchFixture, h: MatchHistory | null): string {
  const list = h?.headToHead.slice(0, 5) || [];
  if (!h || !list.length) return '';
  const recent = { ...h, headToHead: list };
  const home = winsOf(recent, h.homeId);
  const away = winsOf(recent, h.awayId);
  const draws = list.length - home - away;
  const parts = [
    home && `${teamName(f, 'home')} ganó ${home}`,
    away && `${teamName(f, 'away')} ganó ${away}`,
    draws && `hubo ${plural(draws, 'empate', 'empates')}`
  ].filter(Boolean);
  const all = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}` : parts[0];
  return `${list.length === 1 ? 'Último cruce' : `Últimos ${list.length} cruces`}: ${all}`;
}

export function soccerEntrance(f: MatchFixture, a: MatchAnalysis, h: MatchHistory | null, count: string, today: string): EntranceMatch {
  // Solo se muestran partidos sin empezar, que siempre tienen pronóstico.
  const data = buildMatchPicks(f, a)!;
  const { picks, topics } = data;
  const names = { home: teamName(f, 'home'), away: teamName(f, 'away') };
  const letters = (list: RecentMatch[] = []): FormLetter[] =>
    list.map((m): FormLetter => (m.result === 'W' ? 'G' : m.result === 'D' ? 'E' : 'P')).reverse();
  const team = (side: 'home' | 'away'): EntranceTeam => {
    const t = side === 'home' ? f.homeTeam : f.awayTeam;
    return { name: names[side], short: shortOf(names[side], t.shortName), logo: t.logo, color: teamColor(t.color, t.alternateColor), last: letters(side === 'home' ? h?.homeRecent : h?.awayRecent) };
  };

  const best = topics.win.best;
  const winWhy = () => {
    const prob = Math.round(topics.win.options[best].prob);
    if (best === 1) return `De cada 100 partidos como este, unos ${prob} terminan empatados.`;
    const [own, rival] = best === 0 ? [h?.homeRecent, h?.awayRecent] : [h?.awayRecent, h?.homeRecent];
    // La racha solo se da como razón cuando de verdad apoya el pronóstico.
    if (own && rival && own.length >= 3 && rival.length >= 3 && recentWins(own) > recentWins(rival)) {
      return `Ganó ${recentWins(own)} de sus últimos ${own.length} partidos. ${best === 0 ? names.away : names.home} ganó ${recentWins(rival)} de ${rival.length}.`;
    }
    return `De cada 100 partidos como este, gana unos ${prob}.`;
  };
  const goalsWhy = () => {
    const list = h?.headToHead.slice(0, 5) || [];
    const average = list.reduce((s, m) => s + m.homeScore + m.awayScore, 0) / (list.length || 1);
    const line = Number(topics.goals.options[topics.goals.best].label.match(/\d+(\.\d+)?/)?.[0]);
    const over = /^Más/.test(topics.goals.options[topics.goals.best].label);
    return list.length > 1 && average > line === over
      ? `En sus últimos ${list.length} cruces hubo ${average.toFixed(1)} goles por partido.`
      : `Se esperan unos ${data.expectedGoals.toFixed(1)} goles en el partido.`;
  };
  const line = (o: TopicOption) => ({ prob: Math.round(o.prob), title: plainLine(o.label) });

  return {
    id: 'futbol', day: dayLabel(f.date, today), time: f.time, home: team('home'), away: team('away'), count, past: soccerPast(f, h),
    topics: [
      { id: 'Ganador', at: [2, -13], ...line(topics.win.options[best]), why: winWhy() },
      { id: 'Goles', at: [43, -4], ...line(topics.goals.options[topics.goals.best]), why: goalsWhy() },
      { id: 'Córners', at: [45, 27], ...line(topics.corners.options[topics.corners.best]), why: topics.corners.note },
      { id: 'Tarjetas', at: [-13, 17], ...line(topics.cards.options[topics.cards.best]), why: topics.cards.note }
    ],
    options: topics.win.options.map((o, i) => ({ side: ([ 'home', null, 'away' ] as const)[i], name: o.short, prob: Math.round(o.prob) })),
    main: picks.rec
      ? { label: picks.rec.label, prob: Math.round(picks.rec.prob), reasons: soccerReasons(f, data, h) }
      : { label: picks.win.label, prob: Math.round(picks.win.prob), reasons: ['Este partido no tiene recomendado: esto es solo lo más probable.', ...soccerReasons(f, data, h)] }
  };
}

function basketballPast(f: NBAMatchFixture, c: BasketballCenter | null): string {
  if (!c?.series.length) return '';
  const total = c.series.length;
  const wins = seriesWins(c);
  const names = [gameTeamName(f, 'home'), gameTeamName(f, 'away')];
  if (total === 1) {
    const [high, low] = [...c.series[0].score].sort((x, y) => y - x);
    return `Esta temporada jugaron una vez: ganó ${names[wins ? 0 : 1]}, ${high} a ${low}`;
  }
  const parts = [wins && `${names[0]} ganó ${wins}`, total - wins && `${names[1]} ganó ${total - wins}`].filter(Boolean);
  return `Esta temporada jugaron ${total} veces: ${parts.join(' y ')}`;
}

export function basketballEntrance(f: NBAMatchFixture, a: NBAAnalysis, c: BasketballCenter | null, count: string, today: string): EntranceMatch {
  const data = buildBasketballPicks(f, a)!;
  const { win, trial } = data;
  const names = { home: gameTeamName(f, 'home'), away: gameTeamName(f, 'away') };
  const team = (side: 'home' | 'away'): EntranceTeam => {
    const t = side === 'home' ? f.homeTeam : f.awayTeam;
    const form = [...(c?.form[side === 'home' ? 0 : 1] || [])].sort((x, y) => x.date.localeCompare(y.date)).slice(-5);
    return { name: names[side], short: shortOf(names[side], t.shortName), logo: t.logo, color: teamColor(t.color, t.alternateColor), last: form.map((g) => (g.won ? 'G' : 'P')) };
  };
  const [own, rival] = win.homeFavorite ? (['home', 'away'] as const) : (['away', 'home'] as const);
  const records = [seasonRecord(f, own), seasonRecord(f, rival)];
  const trialTopic = (id: string, pick: LinePick, at: EntranceTopic['at'], where: string): EntranceTopic => ({
    id, at, prob: Math.round(pick.prob), title: plainLine(pick.short) + (where && ' al descanso'),
    why: `Se esperan ${pick.expected} ${where || 'entre los dos'}. Es un pronóstico de prueba.`
  });
  const homeProb = Math.round(data.chances[0]);

  return {
    id: 'baloncesto', day: dayLabel(f.date, today), time: f.time, home: team('home'), away: team('away'), count, past: basketballPast(f, c),
    topics: [
      {
        id: 'Ganador', at: [2, -14], prob: Math.round(win.prob), title: win.label,
        why: records[0] && records[1] ? `Lleva ${records[0]}. ${names[rival]}, ${records[1]}.` : `De cada 100 partidos como este, gana unos ${Math.round(win.prob)}.`
      },
      ...(trial
        ? [
            trialTopic('Puntos', trial.pts, [45, -3], ''),
            trialTopic('Triples', trial.thr, [29, 22], ''),
            trialTopic('Mitad 1', trial.h1, [-16, 17], 'en la primera mitad')
          ]
        : [])
    ],
    options: [
      { side: 'home', name: names.home, prob: homeProb },
      { side: 'away', name: names.away, prob: 100 - homeProb }
    ],
    main: { label: win.label, prob: Math.round(win.prob), reasons: basketballReasons(f, data, c) }
  };
}

/** Del torneo más importante del día, entre los que tienen recomendado, el de los equipos mejor ubicados; si no se sabe, el primero. */
export function pickSoccer(fixtures: MatchFixture[]): MatchFixture | undefined {
  const ready = fixtures.filter((f) => f.status === 'SCHEDULED' && f.homeTeam.logo && f.awayTeam.logo);
  const prime = ready.filter(isColombianBookmakerPrimeLeague);
  const all = groupByLeague(prime.length ? prime : ready)[0]?.fixtures;
  const clear = all?.filter((f) => (f.forecast ?? soccerForecast(f)).rec);
  const block = clear?.length ? clear : all;
  const rank = (f: MatchFixture) => (f.homeTeam.rank > 0 && f.awayTeam.rank > 0 ? f.homeTeam.rank + f.awayTeam.rank : Infinity);
  return block?.reduce((best, f) => (rank(f) < rank(best) ? f : best));
}

/** Del torneo más importante, el partido entre los equipos con más victorias. */
export function pickBasketball(fixtures: NBAMatchFixture[]): NBAMatchFixture | undefined {
  const ready = fixtures.filter((f) => f.status === 'SCHEDULED' && f.homeTeam.logo && f.awayTeam.logo);
  const wins = (f: NBAMatchFixture) => f.homeTeam.wins + f.awayTeam.wins;
  return groupByBasketLeague(ready)[0]?.fixtures.reduce((best, f) => (wins(f) > wins(best) ? f : best));
}

async function firstDay<T>(load: (date: string) => Promise<T | null>): Promise<T | null> {
  for (let i = 0; i < DAYS_AHEAD; i++) {
    const found = await load(getColombiaDateString(i));
    if (found) return found;
  }
  return null;
}

const loadSoccer = () => firstDay(async (date) => {
  const { fixtures } = await fetchUpcomingFixtures(date);
  const f = pickSoccer(fixtures);
  if (!f) return null;
  const detail = f.espnEventId ? await fetchMatchDetail(f.espnEventId) : null;
  const leagues = groupByLeague(fixtures).length;
  const count = `${plural(fixtures.length, 'partido', 'partidos')} en ${plural(leagues, 'torneo', 'torneos')}`;
  return soccerEntrance(f, calculateMatchAnalysis(f), detail?.history || null, count, getColombiaDateString(0));
});

const loadBasketball = () => firstDay(async (date) => {
  const { fixtures } = await fetchNBAFixtures(date);
  const f = pickBasketball(fixtures);
  if (!f) return null;
  const center = isNBA(f) && f.espnEventId ? await fetchBasketballCenter(f.espnEventId) : null;
  const block = groupByBasketLeague(fixtures).find((b) => b.fixtures.includes(f))!;
  const count = `${plural(block.fixtures.length, 'partido', 'partidos')}${isNBA(f) ? ' de la NBA' : ' de baloncesto'}`;
  return basketballEntrance(f, calculateNBAAnalysis(f), center, count, getColombiaDateString(0));
});

/** Si un deporte no responde a tiempo o no tiene partidos, simplemente no aparece. */
export async function loadMatchesOfDay(patience = 12_000): Promise<EntranceMatches> {
  const guard = (job: Promise<EntranceMatch | null>) =>
    Promise.race([job.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), patience))]);
  const [futbol, baloncesto] = await Promise.all([guard(loadSoccer()), guard(loadBasketball())]);
  return { ...(futbol && { futbol }), ...(baloncesto && { baloncesto }) };
}
