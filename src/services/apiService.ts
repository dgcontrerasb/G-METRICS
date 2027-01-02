import { MatchFixture, CacheMetadata, RealMatchStats, TimelineEventItem, RealMatchRosters } from '../types';
import { resolveTeamStarPlayerName, isContaminatedForeignStar } from './lineupService';
import { isExcludedYouthOrAmateurLeague } from './leagueCategorizer';
import type { MatchHistory } from './matchHistory';
import type { MatchCenter, SeasonRow } from './matchCenter';

export const API_KEY_STORAGE_KEY = 'futbolstats_apikey';
export const CACHE_PREFIX = 'futbolstats_fixtures_v11_';
export const CACHE_META_PREFIX = 'futbolstats_cache_meta_v11_';

export function getStoredApiKey(): string {
  try {
    return localStorage.getItem(API_KEY_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredApiKey(key: string): void {
  try {
    if (key.trim()) {
      localStorage.setItem(API_KEY_STORAGE_KEY, key.trim());
    } else {
      localStorage.removeItem(API_KEY_STORAGE_KEY);
    }
  } catch {
    // ignore local storage errors in private mode
  }
}

interface ClubProfile {
  atk: number;
  def: number;
  rank: number;
  star: string;
  starPos: string;
  shots: number;
}

// Strictly disambiguated club matcher: prevents substring collisions across leagues/continents
function matchKnownClub(name: string, country?: string): ClubProfile | null {
  const raw = (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  const cNorm = (country || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  if (!raw) return null;

  // 1. COLOMBIA (Liga BetPlay Dimayor & Torneo BetPlay)
  if (raw.includes('alianza valledupar') || raw === 'alianza fc' || raw.includes('alianza petrolera') || (raw.includes('alianza') && cNorm.includes('colombia'))) {
    return { atk: 1.15, def: 1.04, rank: 8, star: 'Andrés Rentería', starPos: 'Delantero', shots: 11.6 };
  }
  if (raw.includes('internacional de bogota') || raw.includes('internacional bogota') || raw.includes('internacional fc') || raw.includes('inter palmira') || raw.includes('internacional de palmira')) {
    return { atk: 1.08, def: 1.08, rank: 10, star: 'Brayan Fernández', starPos: 'Delantero', shots: 10.9 };
  }
  if (raw.includes('millonarios')) {
    return { atk: 1.38, def: 0.82, rank: 3, star: 'Leonardo Castro', starPos: 'Delantero', shots: 14.5 };
  }
  if (raw.includes('atletico nacional') || raw === 'nacional medellin') {
    return { atk: 1.42, def: 0.80, rank: 2, star: 'Alfredo Morelos', starPos: 'Delantero', shots: 15.0 };
  }
  if (raw.includes('america de cali') || raw === 'america cali') {
    return { atk: 1.36, def: 0.84, rank: 1, star: 'Duván Vergara', starPos: 'Extremo', shots: 14.2 };
  }
  if (raw.includes('junior barranquilla') || raw.includes('atletico junior') || raw === 'junior' || raw === 'junior fc') {
    return { atk: 1.32, def: 0.88, rank: 5, star: 'Carlos Bacca', starPos: 'Delantero', shots: 13.6 };
  }
  if (raw.includes('santa fe') && !raw.includes('union')) {
    return { atk: 1.34, def: 0.83, rank: 4, star: 'Hugo Rodallega', starPos: 'Delantero', shots: 13.8 };
  }
  if (raw.includes('independiente medellin') || raw === 'medellin' || raw === 'dim') {
    return { atk: 1.26, def: 0.92, rank: 6, star: 'Brayan León', starPos: 'Delantero', shots: 13.1 };
  }
  if (raw.includes('deportes tolima') || raw === 'tolima') {
    return { atk: 1.33, def: 0.82, rank: 3, star: 'Yeison Guzmán', starPos: 'Mediapunta', shots: 13.9 };
  }
  if (raw.includes('once caldas')) {
    return { atk: 1.25, def: 0.88, rank: 5, star: 'Dayro Moreno', starPos: 'Delantero', shots: 13.2 };
  }
  if (raw.includes('bucaramanga')) {
    return { atk: 1.22, def: 0.86, rank: 7, star: 'Fabián Sambueza', starPos: 'Mediapunta', shots: 12.4 };
  }
  if (raw.includes('deportivo cali')) {
    return { atk: 1.12, def: 1.08, rank: 13, star: 'Fredy Montero', starPos: 'Delantero', shots: 11.5 };
  }
  if (raw.includes('deportivo pereira') || raw === 'pereira') {
    return { atk: 1.20, def: 0.94, rank: 8, star: 'Carlos Darwin Quintero', starPos: 'Mediapunta', shots: 12.6 };
  }
  if (raw.includes('deportivo pasto') || raw === 'pasto') {
    return { atk: 1.18, def: 0.96, rank: 9, star: 'Daniel Moreno', starPos: 'Delantero', shots: 12.0 };
  }
  if (raw.includes('fortaleza ceif') || (raw.includes('fortaleza') && cNorm.includes('colombia'))) {
    return { atk: 1.16, def: 1.00, rank: 10, star: 'Adrián Parra', starPos: 'Delantero', shots: 11.4 };
  }
  if (raw.includes('equidad')) {
    return { atk: 1.10, def: 0.98, rank: 11, star: 'Beckham Castro', starPos: 'Extremo', shots: 11.0 };
  }
  if (raw.includes('aguilas doradas') || raw.includes('rionegro aguilas')) {
    return { atk: 1.15, def: 1.02, rank: 11, star: 'Jesús Rivas', starPos: 'Mediapunta', shots: 11.8 };
  }
  if (raw.includes('envigado')) {
    return { atk: 0.98, def: 1.18, rank: 18, star: 'Dorlan Pabón', starPos: 'Delantero', shots: 10.2 };
  }
  if (raw.includes('boyaca chico') || raw.includes('chico fc')) {
    return { atk: 1.00, def: 1.16, rank: 17, star: 'Henry Plazas', starPos: 'Defensa', shots: 10.4 };
  }
  if (raw.includes('llaneros')) {
    return { atk: 1.08, def: 1.10, rank: 12, star: 'Bryan Urueña', starPos: 'Mediapunta', shots: 10.8 };
  }
  if (raw.includes('cucuta')) {
    return { atk: 1.05, def: 1.12, rank: 14, star: 'Jaime Peralta', starPos: 'Delantero', shots: 10.6 };
  }
  if (raw.includes('real cartagena')) {
    return { atk: 1.18, def: 0.98, rank: 4, star: 'Teófilo Gutiérrez', starPos: 'Delantero', shots: 12.2 };
  }

  // 2. SUDAMÉRICA & CONCACAF
  if (raw.includes('inter miami')) {
    return { atk: 1.48, def: 0.92, rank: 1, star: 'Lionel Messi', starPos: 'Delantero', shots: 16.0 };
  }
  if (raw === 'internacional' || raw.includes('sc internacional') || raw.includes('sport club internacional') || (raw.includes('internacional') && cNorm.includes('brasil'))) {
    return { atk: 1.30, def: 0.82, rank: 4, star: 'Rafael Santos Borré', starPos: 'Delantero', shots: 14.2 };
  }
  if (raw.includes('barcelona sc') || raw.includes('barcelona guayaquil') || (raw.includes('barcelona') && cNorm.includes('ecuador'))) {
    return { atk: 1.26, def: 0.88, rank: 3, star: 'Janner Corozo', starPos: 'Extremo', shots: 13.4 };
  }
  if (raw.includes('liverpool montevideo') || (raw.includes('liverpool') && cNorm.includes('uruguay'))) {
    return { atk: 1.14, def: 1.02, rank: 7, star: 'Renzo Machado', starPos: 'Delantero', shots: 11.8 };
  }
  if (raw.includes('arsenal de sarandi') || (raw.includes('arsenal') && cNorm.includes('argentina'))) {
    return { atk: 0.96, def: 1.15, rank: 18, star: 'Tomás Ortiz', starPos: 'Mediapunta', shots: 10.2 };
  }
  if ((raw.includes('river plate') || raw === 'ca river plate') && !raw.includes('boston') && !raw.includes('montevideo') && !raw.includes('asuncion') && !cNorm.includes('uruguay') && !cNorm.includes('paraguay')) {
    return { atk: 1.35, def: 0.74, rank: 1, star: 'Miguel Borja', starPos: 'Delantero', shots: 15.0 };
  }
  if ((raw.includes('boca juniors') || raw === 'ca boca juniors') && !raw.includes('cali') && !cNorm.includes('colombia')) {
    return { atk: 1.20, def: 0.82, rank: 4, star: 'Edinson Cavani', starPos: 'Delantero', shots: 13.5 };
  }
  if (raw.includes('flamengo')) {
    return { atk: 1.32, def: 0.85, rank: 2, star: 'Pedro', starPos: 'Delantero', shots: 14.2 };
  }
  if (raw.includes('palmeiras')) {
    return { atk: 1.34, def: 0.76, rank: 2, star: 'Estêvão', starPos: 'Extremo', shots: 14.8 };
  }

  // 3. EUROPA ELITE
  const isNonEuropeanLeague = /colombia|brasil|brazil|argentina|ecuador|uruguay|paraguay|peru|chile|bolivia|venezuela|mexico|costa rica|nicaragua|honduras|guatemala|salvador|panama|estados unidos|usa/i.test(cNorm);
  if (isNonEuropeanLeague) {
    return null;
  }

  if (raw.includes('real madrid')) {
    return { atk: 1.48, def: 0.78, rank: 1, star: 'Kylian Mbappé', starPos: 'Delantero', shots: 16.5 };
  }
  if ((raw === 'barcelona' || raw === 'fc barcelona' || raw.includes('fc barcelona')) && !raw.includes('sc') && !raw.includes('guayaquil')) {
    return { atk: 1.44, def: 0.82, rank: 2, star: 'Robert Lewandowski', starPos: 'Delantero', shots: 15.8 };
  }
  if (raw.includes('manchester city') || raw === 'man city') {
    return { atk: 1.55, def: 0.80, rank: 2, star: 'Erling Haaland', starPos: 'Delantero', shots: 17.5 };
  }
  if ((raw === 'arsenal' || raw === 'arsenal fc') && !raw.includes('sarandi') && !raw.includes('tula')) {
    return { atk: 1.42, def: 0.72, rank: 1, star: 'Bukayo Saka', starPos: 'Extremo', shots: 15.2 };
  }
  if ((raw === 'liverpool' || raw === 'liverpool fc') && !raw.includes('montevideo')) {
    return { atk: 1.46, def: 0.82, rank: 3, star: 'Mohamed Salah', starPos: 'Extremo', shots: 16.8 };
  }
  if (raw === 'chelsea' || raw === 'chelsea fc') {
    return { atk: 1.25, def: 0.98, rank: 6, star: 'Cole Palmer', starPos: 'Mediapunta', shots: 13.9 };
  }
  if (raw.includes('bayern')) {
    return { atk: 1.58, def: 0.84, rank: 1, star: 'Harry Kane', starPos: 'Delantero', shots: 18.2 };
  }
  if (raw === 'psg' || raw.includes('paris saint-germain') || raw.includes('paris sg')) {
    return { atk: 1.45, def: 0.86, rank: 1, star: 'Ousmane Dembélé', starPos: 'Extremo', shots: 16.0 };
  }
  if (
    raw === 'inter' ||
    raw === 'inter milan' ||
    raw === 'inter milano' ||
    raw.includes('internazionale')
  ) {
    return { atk: 1.42, def: 0.68, rank: 1, star: 'Lautaro Martínez', starPos: 'Delantero', shots: 15.6 };
  }
  if (raw === 'juventus' || raw === 'juventus fc' || raw.includes('juventus turin')) {
    return { atk: 1.18, def: 0.74, rank: 3, star: 'Dušan Vlahović', starPos: 'Delantero', shots: 12.8 };
  }
  if (raw === 'milan' || raw === 'ac milan') {
    return { atk: 1.26, def: 0.88, rank: 4, star: 'Rafael Leão', starPos: 'Extremo', shots: 14.0 };
  }
  if (raw.includes('atletico de madrid') || raw.includes('atletico madrid') || raw === 'club atletico de madrid') {
    return { atk: 1.28, def: 0.76, rank: 3, star: 'Antoine Griezmann', starPos: 'Mediapunta', shots: 14.1 };
  }
  if (raw.includes('borussia dortmund') || raw === 'dortmund') {
    return { atk: 1.38, def: 0.94, rank: 4, star: 'Serhou Guirassy', starPos: 'Delantero', shots: 15.4 };
  }
  if (raw.includes('leverkusen')) {
    return { atk: 1.45, def: 0.81, rank: 2, star: 'Florian Wirtz', starPos: 'Mediapunta', shots: 16.2 };
  }
  if (raw === 'sevilla' || raw === 'sevilla fc') {
    return { atk: 1.05, def: 1.12, rank: 12, star: 'Isaac Romero', starPos: 'Delantero', shots: 11.8 };
  }
  if (raw === 'valencia' || raw === 'valencia cf') {
    return { atk: 0.95, def: 1.15, rank: 17, star: 'Hugo Duro', starPos: 'Delantero', shots: 11.2 };
  }
  if (raw.includes('espanyol')) {
    return { atk: 0.90, def: 1.22, rank: 18, star: 'Javi Puado', starPos: 'Extremo', shots: 10.4 };
  }
  if (raw.includes('aston villa')) {
    return { atk: 1.30, def: 0.92, rank: 5, star: 'Ollie Watkins', starPos: 'Delantero', shots: 14.4 };
  }
  if (raw.includes('tottenham')) {
    return { atk: 1.32, def: 1.02, rank: 7, star: 'Son Heung-min', starPos: 'Delantero', shots: 14.8 };
  }

  return null;
}

function parseEspnFormString(rawForm?: string): ('W' | 'D' | 'L')[] | null {
  if (!rawForm || typeof rawForm !== 'string') return null;
  const cleaned = rawForm.toUpperCase().replace(/[^WDL]/g, '').split('').slice(-5) as ('W' | 'D' | 'L')[];
  return cleaned.length >= 2 ? cleaned : null;
}

function parseEspnSoccerRecord(rawRecord?: string): { wins: number; draws: number; losses: number; total: number; ppg: number } | null {
  if (!rawRecord || typeof rawRecord !== 'string') return null;
  const parts = rawRecord.trim().split('-').map((n) => parseInt(n, 10));
  if (parts.length < 2 || parts.some((n) => isNaN(n) || n < 0)) return null;
  const wins = parts[0] || 0;
  const draws = parts.length >= 3 ? parts[1] || 0 : 0;
  const losses = parts.length >= 3 ? parts[2] || 0 : parts[1] || 0;
  const total = wins + draws + losses;
  if (total < 2) return null;
  return { wins, draws, losses, total, ppg: (wins * 3 + draws) / total };
}

function getTeamRating(name: string, _id: number, isHome: boolean, country?: string, espnForm?: string, espnRecord?: string) {
  const matched = matchKnownClub(name, country);
  const realForm = parseEspnFormString(espnForm);
  const realRecord = parseEspnSoccerRecord(espnRecord);
  const formPpg = realForm ? realForm.reduce((acc, r) => acc + (r === 'W' ? 3 : r === 'D' ? 1 : 0), 0) / realForm.length : null;
  const realSignalPpg = realRecord && formPpg !== null ? realRecord.ppg * 0.65 + formPpg * 0.35 : (realRecord ? realRecord.ppg : formPpg);

  if (matched) {
    let atk = matched.atk;
    let def = matched.def;
    let rank = matched.rank;
    const points = realRecord ? realRecord.wins * 3 + realRecord.draws : Math.max(15, 75 - matched.rank * 3);
    if (realSignalPpg !== null) {
      const delta = (realSignalPpg - 1.5) * 0.14;
      atk = Math.max(0.78, Math.min(1.75, Math.round((atk + delta) * 100) / 100));
      def = Math.max(0.62, Math.min(1.42, Math.round((def - delta * 0.85) * 100) / 100));
      if (realRecord && realRecord.total >= 6) rank = Math.max(1, Math.min(20, Math.round(20 - (realRecord.ppg / 3) * 19)));
    }
    return {
      rank,
      points,
      form: realForm || (['W', 'D', 'W', 'D', 'W'] as ('W' | 'D' | 'L')[]),
      attackStrength: atk,
      defenseStrength: def,
      shots: matched.shots,
      starName: matched.star,
      starPos: matched.starPos
    };
  }

  if (realSignalPpg !== null) {
    const normalized = (realSignalPpg - 1.38) / 1.62;
    return {
      rank: Math.max(1, Math.min(20, Math.round(20 - (realSignalPpg / 3) * 19))),
      points: realRecord ? realRecord.wins * 3 + realRecord.draws : Math.max(12, Math.round(realSignalPpg * 16)),
      form: realForm || (['D', 'W', 'D', 'L', 'D'] as ('W' | 'D' | 'L')[]),
      attackStrength: Math.max(0.78, Math.min(1.52, Math.round((1.05 + normalized * 0.34) * 100) / 100)),
      defenseStrength: Math.max(0.72, Math.min(1.38, Math.round((1.02 - normalized * 0.28) * 100) / 100)),
      shots: Math.max(8.5, Math.min(16.0, Math.round((11.6 + normalized * 2.8) * 10) / 10)),
      starName: resolveTeamStarPlayerName(name),
      starPos: 'Delantero'
    };
  }

  return {
    rank: 10,
    points: 25,
    form: (isHome ? ['D', 'W', 'D', 'L', 'D'] : ['L', 'D', 'W', 'D', 'L']) as ('W' | 'D' | 'L')[],
    attackStrength: 1.02,
    defenseStrength: 1.00,
    shots: 11.4,
    starName: resolveTeamStarPlayerName(name),
    starPos: 'Delantero'
  };
}

export function getUserTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && tz.trim().length > 0) {
      return tz.trim();
    }
  } catch {
    // fallback if Intl is unavailable
  }
  return 'America/Bogota';
}

export function formatToColombiaTime(isoOrTimestamp: string | number | undefined): { date: string; time: string; fullLabel: string } {
  const userTz = getUserTimeZone();
  if (!isoOrTimestamp) {
    return { date: getColombiaDateString(0), time: '19:00', fullLabel: '19:00' };
  }
  const d = typeof isoOrTimestamp === 'number'
    ? new Date(isoOrTimestamp < 1e12 ? isoOrTimestamp * 1000 : isoOrTimestamp)
    : new Date(isoOrTimestamp);

  if (isNaN(d.getTime())) {
    return { date: getColombiaDateString(0), time: '19:00', fullLabel: '19:00' };
  }

  let date = '';
  let time = '19:00';
  try {
    date = new Intl.DateTimeFormat('en-CA', {
      timeZone: userTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(d);

    time = new Intl.DateTimeFormat('es-CO', {
      timeZone: userTz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(d);
  } catch {
    date = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(d);
    time = new Intl.DateTimeFormat('es-CO', {
      timeZone: 'America/Bogota',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(d);
  }

  return { date, time, fullLabel: time };
}

export function getColombiaDateString(offsetDays = 0): string {
  const userTz = getUserTimeZone();
  const d = new Date();
  if (offsetDays !== 0) {
    d.setDate(d.getDate() + offsetDays);
  }
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: userTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(d);
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(d);
  }
}

/**
 * Normaliza y preserva el nombre reconocible del equipo sin mutilar
 * prefijos como 'San', 'St.', 'Real', 'Atlético', 'Deportivo', etc.
 */
export function resolveRecognizableTeamShortName(fullName: string, rawShort?: string): string {
  if (!fullName) return rawShort || 'Equipo';
  const cleanFull = fullName.trim();

  const INVALID_STANDALONE = new Set([
    'san', 'st', 'st.', 'sta', 'sta.', 'santa', 'santo', 'real', 'club', 'cd', 'cf', 'ca', 'cs', 'deportivo',
    'atletico', 'atlético', 'sporting', 'inter', 'racing', 'boca', 'river', 'union', 'unión', 'independiente',
    'estudiantes', 'leones', 'la', 'los', 'el', 'las', 'al'
  ]);

  if (rawShort && typeof rawShort === 'string') {
    const sTrim = rawShort.trim();
    if (sTrim.length >= 4 && !INVALID_STANDALONE.has(sTrim.toLowerCase())) {
      return sTrim;
    }
  }

  // Si el nombre tiene 24 caracteres o menos, usar el nombre completo para garantizar claridad absoluta
  if (cleanFull.length <= 24) {
    return cleanFull;
  }

  const words = cleanFull.split(/\s+/);
  if (words.length <= 2) {
    return cleanFull;
  }

  const firstWordLower = words[0].toLowerCase().replace(/[.,]/g, '');
  if (INVALID_STANDALONE.has(firstWordLower)) {
    return `${words[0]} ${words[1]}`;
  }

  const lastWordLower = words[words.length - 1].toLowerCase().replace(/[.,]/g, '');
  if (['fc', 'cf', 'sc', 'sad', 'cd', 'ca'].includes(lastWordLower)) {
    return words.slice(0, -1).join(' ');
  }

  return cleanFull;
}

// Convert raw ESPN / Football-Data hybrid response item into normalized MatchFixture in local timezone
// eslint-disable-next-line @typescript-eslint/no-explicit-any
/** Estados con los que el proveedor confirma que el partido sigue en juego, alargue y penales incluidos. */
const REPORTED_LIVE = new Set(['1H', '2H', 'HT', 'BT', 'LIVE', 'INT', 'ET', '1ET', '2ET', 'P', 'PEN']);

export function mapApiSportsFixture(raw: any, fallbackTargetDate: string): MatchFixture {
  const fixtureId = String(raw.fixture?.id || Math.random());
  
  const rawDateOrTimestamp = raw.fixture?.timestamp ? raw.fixture.timestamp * 1000 : raw.fixture?.date;
  const localTimeInfo = formatToColombiaTime(rawDateOrTimestamp);
  const kickoff = localTimeInfo.time;
  const matchDate = localTimeInfo.date || fallbackTargetDate;

  const statusShort = String(raw.fixture?.status?.short || '').toUpperCase();
  const elapsed = raw.fixture?.status?.elapsed;

  const hasGoalsReported =
    (raw.goals?.home !== null && raw.goals?.home !== undefined) ||
    (raw.score?.fulltime?.home !== null && raw.score?.fulltime?.home !== undefined);
  const homeGoals = raw.goals?.home ?? raw.score?.fulltime?.home ?? 0;
  const awayGoals = raw.goals?.away ?? raw.score?.fulltime?.away ?? 0;

  const matchTimestampMs = raw.fixture?.timestamp
    ? raw.fixture.timestamp * 1000
    : raw.fixture?.date
    ? new Date(raw.fixture.date).getTime()
    : 0;

  const nowMs = Date.now();
  const minutesSinceKickoff = matchTimestampMs > 0 ? (nowMs - matchTimestampMs) / 60000 : -1;

  let status: MatchFixture['status'] = 'SCHEDULED';

  if (['FT', 'AET', 'AWD', 'WO'].includes(statusShort)) {
    status = 'FINISHED';
  } else if (statusShort === 'PST') {
    status = 'POSTPONED';
  } else if (statusShort === 'CANC') {
    status = 'CANCELLED';
  } else if (statusShort === 'SUSP' || statusShort === 'ABD') {
    status = 'SUSPENDED';
  } else if (matchTimestampMs > 0 && minutesSinceKickoff >= (REPORTED_LIVE.has(statusShort) ? 240 : 130)) {
    status = 'FINISHED';
  } else if (statusShort === 'PEN' || statusShort === 'P') {
    status = 'PENALTY_SHOOTOUT';
  } else if (['ET', '1ET', '2ET'].includes(statusShort)) {
    status = 'EXTRA_TIME';
  } else if (['1H', '2H', 'HT', 'BT', 'LIVE', 'INT'].includes(statusShort)) {
    status = 'IN_PLAY';
  } else if (hasGoalsReported && (elapsed >= 90 || minutesSinceKickoff >= 110)) {
    status = 'FINISHED';
  } else if (hasGoalsReported && minutesSinceKickoff > 0 && minutesSinceKickoff < 115) {
    status = 'IN_PLAY';
  } else {
    status = 'SCHEDULED';
  }

  const isExplicitHT = statusShort === 'HT' || statusShort === 'BT' || statusShort === 'INT';
  const isSimulatedHT =
    status === 'IN_PLAY' &&
    !isExplicitHT &&
    (statusShort === 'NS' || !elapsed) &&
    minutesSinceKickoff >= 48 &&
    minutesSinceKickoff <= 64;
  const isHalfTime = isExplicitHT || isSimulatedHT;

  let resolvedMinute = 90;
  if (status === 'IN_PLAY' || status === 'EXTRA_TIME' || status === 'PENALTY_SHOOTOUT') {
    if (isHalfTime) {
      resolvedMinute = 45;
    } else if (status === 'PENALTY_SHOOTOUT') {
      resolvedMinute = 120;
    } else if (typeof elapsed === 'number' && elapsed > 0 && statusShort !== 'NS') {
      resolvedMinute = Math.min(125, Math.max(1, elapsed));
    } else if (minutesSinceKickoff > 0) {
      resolvedMinute =
        minutesSinceKickoff <= 48
          ? Math.min(45, Math.max(1, Math.floor(minutesSinceKickoff - 1)))
          : Math.min(90, Math.max(46, 45 + Math.floor(minutesSinceKickoff - 66)));
    } else {
      resolvedMinute = 45;
    }

    if (!isHalfTime && Array.isArray(raw.liveEvents)) {
      const maxEventMin = (raw.liveEvents as TimelineEventItem[]).reduce((acc, ev) => {
        if (ev.type === 'PERIOD_HALF' || ev.type === 'PERIOD_END' || ev.type === 'PERIOD_START') {
          return acc;
        }
        return Math.max(acc, Number(ev.minute || 0));
      }, 0);
      if (maxEventMin > resolvedMinute) {
        resolvedMinute = maxEventMin;
      }
    }
  }

  const currentScore =
    status !== 'SCHEDULED' || hasGoalsReported
      ? {
          home: Number(homeGoals),
          away: Number(awayGoals),
          minute: resolvedMinute,
          isHalfTime,
          statusShort: isHalfTime ? 'HT' : statusShort || (status === 'IN_PLAY' ? '2H' : 'FT')
        }
      : undefined;

  const refName = raw.fixture?.referee || 'Por confirmar';
  // Ninguna fuente publica el promedio de tarjetas del árbitro: se usa el valor medio para todos.
  const rigor = 'Moderado' as const;

  const homeTeamName = raw.teams?.home?.name || 'Equipo Local';
  const homeTeamId = raw.teams?.home?.id || 1;
  const awayTeamName = raw.teams?.away?.name || 'Equipo Visitante';
  const awayTeamId = raw.teams?.away?.id || 2;

  const leagueCountry = raw.league?.country || 'Internacional';
  const homeRating = getTeamRating(homeTeamName, homeTeamId, true, leagueCountry, raw.espnForm?.home, raw.espnRecords?.home);
  const awayRating = getTeamRating(awayTeamName, awayTeamId, false, leagueCountry, raw.espnForm?.away, raw.espnRecords?.away);

  return {
    id: fixtureId,
    espnEventId: raw.espnEventId ? String(raw.espnEventId) : undefined,
    sourceProviders: Array.isArray(raw.sourceProviders) ? raw.sourceProviders.map(String) : undefined,
    footballDataCrossCheck: raw.footballDataCrossCheck || undefined,
    externalOdds: raw.externalOdds || undefined,
    forecast: raw.forecast || undefined,
    basis: raw.basis || undefined,
    date: matchDate,
    time: kickoff,
    startTimestamp: matchTimestampMs > 0 ? matchTimestampMs : undefined,
    status,
    currentScore,
    liveStats: raw.liveStats as RealMatchStats | undefined,
    liveEvents: Array.isArray(raw.liveEvents) ? (raw.liveEvents as TimelineEventItem[]) : undefined,
    liveRosters: raw.liveRosters as RealMatchRosters | undefined,
    league: {
      id: raw.league?.id || 1,
      name: raw.league?.name || 'Liga de Primera División',
      country: raw.league?.country || 'Internacional',
      flag: raw.league?.flag || '⚽',
      logo: raw.league?.logo || undefined,
      round: raw.league?.round || 'Jornada Regular',
      avgGoalsPerMatch: 2.75,
      avgCardsPerMatch: 4.5
    },
    homeTeam: {
      id: homeTeamId,
      name: homeTeamName,
      shortName: resolveRecognizableTeamShortName(homeTeamName, raw.teams?.home?.shortName),
      logo: raw.teams?.home?.logo || '',
      color: raw.teams?.home?.color || undefined,
      alternateColor: raw.teams?.home?.alternateColor || undefined,
      rank: homeRating.rank,
      points: homeRating.points,
      form: homeRating.form,
      attackStrength: homeRating.attackStrength,
      defenseStrength: homeRating.defenseStrength,
      avgShotsPerMatch: homeRating.shots,
      avgShotsOnTarget: Math.round(homeRating.shots * 0.42 * 10) / 10,
      restHours: 96,
      starPlayer: {
        name: resolveTeamStarPlayerName(
          homeTeamName,
          homeRating.starName,
          (raw.liveRosters as RealMatchRosters | undefined)?.homeStarters
        ),
        position: homeRating.starPos,
        goalsSeason: Math.max(6, Math.floor(homeRating.attackStrength * 12)),
        expectedShots: Math.round(homeRating.shots * 0.26 * 10) / 10,
        expectedShotsOnTarget: Math.round(homeRating.shots * 0.12 * 10) / 10,
        goalConversionRate: 0.28
      }
    },
    awayTeam: {
      id: awayTeamId,
      name: awayTeamName,
      shortName: resolveRecognizableTeamShortName(awayTeamName, raw.teams?.away?.shortName),
      logo: raw.teams?.away?.logo || '',
      color: raw.teams?.away?.color || undefined,
      alternateColor: raw.teams?.away?.alternateColor || undefined,
      rank: awayRating.rank,
      points: awayRating.points,
      form: awayRating.form,
      attackStrength: awayRating.attackStrength,
      defenseStrength: awayRating.defenseStrength,
      avgShotsPerMatch: awayRating.shots,
      avgShotsOnTarget: Math.round(awayRating.shots * 0.39 * 10) / 10,
      restHours: 72,
      starPlayer: {
        name: resolveTeamStarPlayerName(
          awayTeamName,
          awayRating.starName,
          (raw.liveRosters as RealMatchRosters | undefined)?.awayStarters
        ),
        position: awayRating.starPos,
        goalsSeason: Math.max(5, Math.floor(awayRating.attackStrength * 10)),
        expectedShots: Math.round(awayRating.shots * 0.24 * 10) / 10,
        expectedShotsOnTarget: Math.round(awayRating.shots * 0.11 * 10) / 10,
        goalConversionRate: 0.25
      }
    },
    referee: {
      name: refName,
      nationality: raw.league?.country || 'Internacional',
      rigor,
      avgYellowCards: 4.0,
      avgRedCards: 0.12,
      foulsPerCard: 5.2
    },
    venue: {
      name: raw.fixture?.venue?.name || 'Estadio Principal',
      city: raw.fixture?.venue?.city || 'Sede',
      capacity: 50000
    },
    travel: {
      awayDistanceKm: 420,
      awayFlightHours: 1.2
    },
    derbyOrRivalry: Boolean(homeRating.rank <= 4 && awayRating.rank <= 4)
  };
}

const LIVE_ACTIVE_STATUSES = new Set([
  'IN_PLAY',
  'PAUSED',
  'HALFTIME',
  'EXTRA_TIME',
  'PENALTY_SHOOTOUT'
]);

const BOARD_ACTIVE_STATUSES = new Set([
  'SCHEDULED',
  'TIMED',
  'IN_PLAY',
  'PAUSED',
  'HALFTIME',
  'EXTRA_TIME',
  'PENALTY_SHOOTOUT'
]);

// Se quedan en la lista, marcados: no se jugaron o no terminaron.
const OFF_STATUSES = new Set<MatchFixture['status']>(['POSTPONED', 'CANCELLED', 'SUSPENDED']);
const isOnBoard = (f: MatchFixture) => BOARD_ACTIVE_STATUSES.has(f.status) || OFF_STATUSES.has(f.status);

function sortFixturesByPriority(list: MatchFixture[]): MatchFixture[] {
  return [...list].sort((a, b) => {
    const priority = (s: MatchFixture['status']) =>
      LIVE_ACTIVE_STATUSES.has(s) ? 0 : s === 'SCHEDULED' || s === 'TIMED' ? 1 : 2;
    const diff = priority(a.status) - priority(b.status);
    if (diff !== 0) return diff;
    return a.time.localeCompare(b.time);
  });
}

const UPCOMING_CACHE_PREFIX = 'futbolstats_upcoming_v19_';
const UPCOMING_CACHE_TTL_MS = 5 * 60 * 1000;
const UPCOMING_LIVE_CACHE_TTL_MS = 20 * 1000; // 20 segundos cuando hay partidos en vivo o por iniciar

export function sanitizeFixturePlayers(fix: MatchFixture): MatchFixture {
  const homeContaminated = isContaminatedForeignStar(fix.homeTeam.starPlayer?.name, fix.homeTeam.name);
  const awayContaminated = isContaminatedForeignStar(fix.awayTeam.starPlayer?.name, fix.awayTeam.name);

  const homeRecalc = homeContaminated
    ? getTeamRating(fix.homeTeam.name, fix.homeTeam.id, true, fix.league?.country)
    : null;
  const awayRecalc = awayContaminated
    ? getTeamRating(fix.awayTeam.name, fix.awayTeam.id, false, fix.league?.country)
    : null;

  return {
    ...fix,
    homeTeam: {
      ...fix.homeTeam,
      ...(homeRecalc
        ? {
            rank: homeRecalc.rank,
            points: homeRecalc.points,
            attackStrength: homeRecalc.attackStrength,
            defenseStrength: homeRecalc.defenseStrength,
            avgShotsPerMatch: homeRecalc.shots,
            avgShotsOnTarget: Math.round(homeRecalc.shots * 0.42 * 10) / 10
          }
        : {}),
      starPlayer: {
        ...fix.homeTeam.starPlayer,
        ...(homeRecalc
          ? {
              position: homeRecalc.starPos,
              goalsSeason: Math.max(6, Math.floor(homeRecalc.attackStrength * 12)),
              expectedShots: Math.round(homeRecalc.shots * 0.26 * 10) / 10,
              expectedShotsOnTarget: Math.round(homeRecalc.shots * 0.12 * 10) / 10
            }
          : {}),
        name: resolveTeamStarPlayerName(
          fix.homeTeam.name,
          homeRecalc ? homeRecalc.starName : fix.homeTeam.starPlayer?.name,
          fix.liveRosters?.homeStarters
        )
      }
    },
    awayTeam: {
      ...fix.awayTeam,
      ...(awayRecalc
        ? {
            rank: awayRecalc.rank,
            points: awayRecalc.points,
            attackStrength: awayRecalc.attackStrength,
            defenseStrength: awayRecalc.defenseStrength,
            avgShotsPerMatch: awayRecalc.shots,
            avgShotsOnTarget: Math.round(awayRecalc.shots * 0.39 * 10) / 10
          }
        : {}),
      starPlayer: {
        ...fix.awayTeam.starPlayer,
        ...(awayRecalc
          ? {
              position: awayRecalc.starPos,
              goalsSeason: Math.max(5, Math.floor(awayRecalc.attackStrength * 10)),
              expectedShots: Math.round(awayRecalc.shots * 0.24 * 10) / 10,
              expectedShotsOnTarget: Math.round(awayRecalc.shots * 0.11 * 10) / 10
            }
          : {}),
        name: resolveTeamStarPlayerName(
          fix.awayTeam.name,
          awayRecalc ? awayRecalc.starName : fix.awayTeam.starPlayer?.name,
          fix.liveRosters?.awayStarters
        )
      }
    }
  };
}

export interface UpcomingCachePayload {
  fixtures: MatchFixture[];
  timestamp: number;
  dateStr: string;
}

export function getLocalUpcomingCache(dateStr: string): { fixtures: MatchFixture[]; cachedAt: number } | null {
  try {
    const raw = localStorage.getItem(`${UPCOMING_CACHE_PREFIX}${dateStr}`);
    if (!raw) return null;
    const parsed: UpcomingCachePayload = JSON.parse(raw);
    if (!Array.isArray(parsed.fixtures) || parsed.fixtures.length === 0) {
      localStorage.removeItem(`${UPCOMING_CACHE_PREFIX}${dateStr}`);
      return null;
    }
    const now = Date.now();
    const age = now - parsed.timestamp;
    // Purgar inmediatamente si contiene IDs ficticios antiguos
    const hasMock = parsed.fixtures.some((f) => {
      const idStr = String(f.id);
      return idStr.startsWith('fix-') || idStr === '991001' || idStr === '991002' || idStr === '991003';
    });
    if (hasMock) {
      localStorage.removeItem(`${UPCOMING_CACHE_PREFIX}${dateStr}`);
      return null;
    }

    // Si hay partidos en vivo o partidos cuya hora de inicio ya llegó, el TTL máximo es de 90 segundos
    const hasLiveOrStartedMatch = parsed.fixtures.some((f) => {
      if (LIVE_ACTIVE_STATUSES.has(f.status)) return true;
      if (f.startTimestamp && f.startTimestamp <= now) return true;
      return false;
    });
    const effectiveTtl = hasLiveOrStartedMatch ? UPCOMING_LIVE_CACHE_TTL_MS : UPCOMING_CACHE_TTL_MS;

    if (age < effectiveTtl) {
      const activeOnly = parsed.fixtures
        .filter((f) => {
          if (f.date !== dateStr) return false;
          if (!isOnBoard(f)) return false;
          // Descartar partidos "zombis"; los que están en juego pueden durar más por alargue y penales
          if (!OFF_STATUSES.has(f.status) && f.startTimestamp && (now - f.startTimestamp) / 60000 >= (LIVE_ACTIVE_STATUSES.has(f.status) ? 240 : 125)) return false;
          return !isExcludedYouthOrAmateurLeague(
            f.league?.name,
            f.league?.country,
            f.homeTeam?.name,
            f.awayTeam?.name
          );
        })
        .map(sanitizeFixturePlayers);
      if (activeOnly.length > 0) {
        return { fixtures: activeOnly, cachedAt: parsed.timestamp };
      }
    }
  } catch (e) {
    console.warn('Error reading upcoming cache from localStorage', e);
  }
  return null;
}

export function saveLocalUpcomingCache(dateStr: string, fixtures: MatchFixture[]): void {
  try {
    if (!Array.isArray(fixtures) || fixtures.length === 0) return;
    const isMock = fixtures.some(f => {
      const idStr = String(f.id);
      return idStr.startsWith('fix-') || idStr === '991001' || idStr === '991002' || idStr === '991003';
    });
    if (isMock) return;

    const payload: UpcomingCachePayload = {
      fixtures: fixtures.map(sanitizeFixturePlayers),
      timestamp: Date.now(),
      dateStr
    };
    localStorage.setItem(`${UPCOMING_CACHE_PREFIX}${dateStr}`, JSON.stringify(payload));
  } catch (e) {
    console.warn('Error saving upcoming cache to localStorage', e);
  }
}

const SESSION_CACHE_PREFIX = 'sportstats_session_fixtures_v6_';
const SESSION_CACHE_TTL_MS = 20 * 1000; // 20 segundos para mantener tiempo real en vivo

function getSessionFixturesCache(dateStr: string): MatchFixture[] | null {
  try {
    const raw = sessionStorage.getItem(`${SESSION_CACHE_PREFIX}${dateStr}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const now = Date.now();
    if (parsed && Array.isArray(parsed.fixtures) && now - (parsed.timestamp || 0) < SESSION_CACHE_TTL_MS) {
      return parsed.fixtures.filter((f: MatchFixture) => {
        if (!isOnBoard(f)) return false;
        if (!OFF_STATUSES.has(f.status) && f.startTimestamp && (now - f.startTimestamp) / 60000 >= (LIVE_ACTIVE_STATUSES.has(f.status) ? 240 : 125)) return false;
        return true;
      });
    }
  } catch {
    // fallback
  }
  return null;
}

function saveSessionFixturesCache(dateStr: string, fixtures: MatchFixture[]): void {
  try {
    sessionStorage.setItem(
      `${SESSION_CACHE_PREFIX}${dateStr}`,
      JSON.stringify({ timestamp: Date.now(), fixtures })
    );
  } catch {
    // ignore sessionStorage limits
  }
}

export async function fetchUpcomingFixtures(
  dateStr?: string,
  options: { forceRefresh?: boolean } = {}
): Promise<{
  fixtures: MatchFixture[];
  count: number;
  fromLocalStorage: boolean;
  cachedAt?: number;
  remainingCalls?: number;
  quotaShieldActive?: boolean;
}> {
  const targetDate = dateStr || getColombiaDateString(0);
  const isPastDate = targetDate < getColombiaDateString(0);
  const userTz = getUserTimeZone();

  // Si el usuario solicitó actualización manual (forceRefresh), limpiar cachés locales de esa fecha
  if (options.forceRefresh) {
    try {
      sessionStorage.removeItem(`${SESSION_CACHE_PREFIX}${targetDate}`);
      localStorage.removeItem(`${UPCOMING_CACHE_PREFIX}${targetDate}`);
    } catch {
      // ignore storage errors
    }
  } else {
    // 1. Verificar primero en sessionStorage (90s TTL) para navegación instantánea entre pestañas
    const sessionData = getSessionFixturesCache(targetDate);
    if (sessionData && sessionData.length > 0) {
      return {
        fixtures: sortFixturesByPriority(sessionData),
        count: sessionData.length,
        fromLocalStorage: true,
        cachedAt: Date.now()
      };
    }

    const local = getLocalUpcomingCache(targetDate);
    if (local && Array.isArray(local.fixtures) && local.fixtures.length > 0) {
      saveSessionFixturesCache(targetDate, local.fixtures);
      return {
        fixtures: sortFixturesByPriority(local.fixtures),
        count: local.fixtures.length,
        fromLocalStorage: true,
        cachedAt: local.cachedAt
      };
    }
  }

  // 2. Consultar proxy seguro del servidor (/api/matches) con caché compartida de alto rendimiento (CERO llamadas directas forzadas desde cliente)
  try {
    const matchUrl = `/api/matches?date=${encodeURIComponent(targetDate)}&tz=${encodeURIComponent(userTz)}`;
    let res = await fetch(matchUrl, { credentials: 'include' });
    if (!res.ok) {
      res = await fetch(`/api/upcoming?date=${encodeURIComponent(targetDate)}&tz=${encodeURIComponent(userTz)}`, { credentials: 'include' });
    }
    if (res.ok) {
      const json = await res.json();
      if (json.success && Array.isArray(json.fixtures) && json.fixtures.length > 0) {
        const mapped: MatchFixture[] = sortFixturesByPriority(
          json.fixtures
            .map((f: unknown) => mapApiSportsFixture(f, targetDate))
            .filter((fix: MatchFixture) => {
              const idStr = String(fix.id);
              if (idStr === '991001' || idStr === '991002' || idStr === '991003') return false;
              if (
                isExcludedYouthOrAmateurLeague(
                  fix.league?.name,
                  fix.league?.country,
                  fix.homeTeam?.name,
                  fix.awayTeam?.name
                )
              ) {
                return false;
              }
              return (
                fix.date === targetDate &&
                (isPastDate
                  ? fix.status === 'FINISHED' || isOnBoard(fix)
                  : isOnBoard(fix))
              );
            })
        );

        if (mapped.length > 0) {
          saveLocalUpcomingCache(targetDate, mapped);
          saveSessionFixturesCache(targetDate, mapped);
          return {
            fixtures: mapped,
            count: mapped.length,
            fromLocalStorage: false,
            cachedAt: Date.now(),
            remainingCalls: json.remainingCalls,
            quotaShieldActive: json.quotaShieldActive
          };
        }
      }
    }
  } catch (err) {
    console.warn('FutbolStats Pro: Error al conectar con proxy de partidos', err);
  }

  // 3. Fallback: Lista vacía real (CERO partidos falsos)
  return { fixtures: [], count: 0, fromLocalStorage: false, cachedAt: Date.now() };
}

export async function fetchCompletedAuditBundle(): Promise<{
  soccerFixtures: MatchFixture[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  nbaEvents: any[];
}> {
  try {
    const res = await fetch('/api/audit-finished', { credentials: 'include' });
    if (!res.ok) return { soccerFixtures: [], nbaEvents: [] };
    const json = await res.json();
    const todayStr = getColombiaDateString(0);
    const soccerFixtures: MatchFixture[] =
      json.success && Array.isArray(json.fixtures)
        ? json.fixtures
            .map((f: unknown) => mapApiSportsFixture(f, todayStr))
            .filter((fix: MatchFixture) => fix.status === 'FINISHED' && fix.currentScore)
        : [];
    const nbaEvents = json.success && Array.isArray(json.nbaEvents) ? json.nbaEvents : [];
    return { soccerFixtures, nbaEvents };
  } catch {
    return { soccerFixtures: [], nbaEvents: [] };
  }
}

export async function fetchFixturesForDate(dateStr: string): Promise<{ fixtures: MatchFixture[]; meta: CacheMetadata }> {
  // 1. Verificar primero en sessionStorage (90s TTL) para evitar llamadas redundantes
  const sessionCached = getSessionFixturesCache(dateStr);
  if (sessionCached && sessionCached.length > 0) {
    return {
      fixtures: sortFixturesByPriority(sessionCached),
      meta: {
        date: dateStr,
        cachedAt: new Date().toISOString(),
        source: 'cache',
        callsConsumed: 0,
        remainingCalls: 100,
        totalMatches: sessionCached.length
      }
    };
  }

  const cacheKey = `${CACHE_PREFIX}${dateStr}`;
  const metaKey = `${CACHE_META_PREFIX}${dateStr}`;

  try {
    const cachedData = localStorage.getItem(cacheKey);
    const cachedMeta = localStorage.getItem(metaKey);

    if (cachedData && cachedMeta) {
      const fixtures: MatchFixture[] = JSON.parse(cachedData);
      const meta: CacheMetadata = JSON.parse(cachedMeta);
      if (Array.isArray(fixtures) && fixtures.length > 0) {
        saveSessionFixturesCache(dateStr, fixtures);
        return {
          fixtures: sortFixturesByPriority(fixtures),
          meta: {
            ...meta,
            source: 'cache',
            callsConsumed: 0
          }
        };
      }
    }
  } catch (err) {
    console.warn('FutbolStats Pro: Error al leer cache local', err);
  }

  // 2. Consulta exclusivamente al proxy del servidor (/api/matches o /api/fixtures) — CERO fuga de cuota directa
  try {
    let serverProxyRes = await fetch(`/api/matches?date=${encodeURIComponent(dateStr)}`, { credentials: 'include' });
    if (!serverProxyRes.ok) {
      serverProxyRes = await fetch(`/api/fixtures?date=${encodeURIComponent(dateStr)}`, { credentials: 'include' });
    }

    if (serverProxyRes.ok) {
      const serverJson = await serverProxyRes.json();
      if (serverJson.success && Array.isArray(serverJson.fixtures) && serverJson.fixtures.length > 0) {
        const rawMapped = serverJson.fixtures.slice(0, 30).map((f: unknown) => mapApiSportsFixture(f, dateStr));
        const mappedFixtures = sortFixturesByPriority(rawMapped);
        const meta: CacheMetadata = {
          date: dateStr,
          cachedAt: new Date().toISOString(),
          source: 'api',
          callsConsumed: 0,
          remainingCalls: serverJson.remainingCalls ?? 90,
          totalMatches: mappedFixtures.length
        };

        try {
          localStorage.setItem(cacheKey, JSON.stringify(mappedFixtures));
          localStorage.setItem(metaKey, JSON.stringify(meta));
          saveSessionFixturesCache(dateStr, mappedFixtures);
        } catch {
          // ignore storage error
        }

        return { fixtures: mappedFixtures, meta };
      }
    }
  } catch {
    // server proxy inactive
  }

  // Fallback con lista vacía en vez de datos artificiales (CERO llamadas a APIs externas directas)
  const fallbackMeta: CacheMetadata = {
    date: dateStr,
    cachedAt: new Date().toISOString(),
    source: 'fallback',
    callsConsumed: 0,
    remainingCalls: 100,
    totalMatches: 0
  };

  return { fixtures: [], meta: fallbackMeta };
}

export function clearLocalCache(): void {
  try {
    fetch('/api/clear-cache', { method: 'POST' }).catch(() => {});
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith(CACHE_PREFIX) || key.startsWith(CACHE_META_PREFIX) || key.startsWith(UPCOMING_CACHE_PREFIX))) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach(k => localStorage.removeItem(k));
  } catch (err) {
    console.error('Error al limpiar caché', err);
  }
}

export function getCacheStats(): { datesCached: number; estimatedKb: number } {
  try {
    let datesCached = 0;
    let totalBytes = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(CACHE_PREFIX)) {
        datesCached++;
        const val = localStorage.getItem(key) || '';
        totalBytes += key.length + val.length;
      }
    }
    return { datesCached, estimatedKb: Math.round(totalBytes / 1024) };
  } catch {
    return { datesCached: 0, estimatedKb: 0 };
  }
}

function normalizeClientTeamKey(name: string): string {
  return (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fc|cf|sc|ac|cd|ud|sd|rcd|fk|pfk|sk|bk|if|ik|sv|vfb|tsg|fsv|club|deportivo|atletico|athletic|real|sporting|unidos|united|city|town|rovers|wanderers|al|el|de|del|la|las|los|sad|baku|jeddah|riyadh)\b/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function clientSingleTeamMatch(k1: string, k2: string): boolean {
  if (!k1 || !k2) return false;
  if (k1 === k2 || k1.includes(k2) || k2.includes(k1)) return true;
  if (k1.length >= 5 && k2.length >= 5 && k1.slice(0, 5) === k2.slice(0, 5)) return true;
  return false;
}

export interface LivePulseSyncResult {
  updatedFixtures: MatchFixture[];
  allUpdatedFixtures?: MatchFixture[];
  changedIds: string[];
  scoreChangedIds: string[];
  liveCount: number;
  syncedAt: number;
}

export async function syncLivePulseFixtures(
  dateStr: string,
  currentFixtures: MatchFixture[],
  forceRefresh = false
): Promise<LivePulseSyncResult> {
  if (!Array.isArray(currentFixtures) || currentFixtures.length === 0) {
    return { updatedFixtures: currentFixtures, changedIds: [], scoreChangedIds: [], liveCount: 0, syncedAt: Date.now() };
  }

  try {
    const res = await fetch(`/api/live-pulse?date=${encodeURIComponent(dateStr)}`, { credentials: 'include' });
    if (!res.ok) {
      return { updatedFixtures: currentFixtures, changedIds: [], scoreChangedIds: [], liveCount: 0, syncedAt: Date.now() };
    }
    const json = await res.json();
    const deltas: Array<{
      id?: string;
      espnEventId?: string;
      homeKey: string;
      awayKey: string;
      homeScore: number;
      awayScore: number;
      minute: number;
      isHalfTime?: boolean;
      statusShort?: string;
      status: 'IN_PLAY' | 'FINISHED' | 'SCHEDULED';
      liveStats?: RealMatchStats;
      liveEvents?: TimelineEventItem[];
      liveRosters?: RealMatchRosters;
    }> = Array.isArray(json.deltas) ? json.deltas : [];

    const changedIds: string[] = [];
    const scoreChangedIds: string[] = [];
    let liveCount = 0;

    const updatedFixtures = currentFixtures.map((fix) => {
      const hKey = normalizeClientTeamKey(fix.homeTeam.name);
      const aKey = normalizeClientTeamKey(fix.awayTeam.name);

      const delta = deltas.find(
        (d) =>
          (d.id && String(d.id) === String(fix.id)) ||
          (d.espnEventId && fix.espnEventId && String(d.espnEventId) === String(fix.espnEventId)) ||
          (d.homeKey &&
            d.awayKey &&
            hKey &&
            aKey &&
            clientSingleTeamMatch(d.homeKey, hKey) &&
            clientSingleTeamMatch(d.awayKey, aKey))
      );

      if (delta) {
        const prevHome = fix.currentScore?.home ?? 0;
        const prevAway = fix.currentScore?.away ?? 0;
        const prevMin = fix.currentScore?.minute ?? 0;
        const prevHT = Boolean(fix.currentScore?.isHalfTime);
        const nextHT = Boolean(delta.isHalfTime || delta.statusShort === 'HT');
        const prevStatus = fix.status;

        const prevCorners =
          (fix.liveStats?.home.corners ?? -1) + (fix.liveStats?.away.corners ?? -1);
        const nextCorners =
          (delta.liveStats?.home.corners ?? prevCorners) + (delta.liveStats?.away.corners ?? 0);

        const prevCards =
          (fix.liveStats?.home.yellowCards ?? -1) +
          (fix.liveStats?.away.yellowCards ?? -1) +
          (fix.liveStats?.home.redCards ?? 0) +
          (fix.liveStats?.away.redCards ?? 0);
        const nextCards =
          (delta.liveStats?.home.yellowCards ?? prevCards) +
          (delta.liveStats?.away.yellowCards ?? 0) +
          (delta.liveStats?.home.redCards ?? 0) +
          (delta.liveStats?.away.redCards ?? 0);

        const dShort = String(delta.statusShort || '').toUpperCase();
        const nextStatus: MatchFixture['status'] =
          delta.status === 'FINISHED'
            ? 'FINISHED'
            : dShort === 'PEN' || dShort === 'P'
            ? 'PENALTY_SHOOTOUT'
            : ['ET', '1ET', '2ET'].includes(dShort)
            ? 'EXTRA_TIME'
            : delta.status === 'IN_PLAY'
            ? 'IN_PLAY'
            : fix.status;

        if (LIVE_ACTIVE_STATUSES.has(nextStatus)) liveCount++;

        const mergedEvents =
          Array.isArray(delta.liveEvents) && delta.liveEvents.length > 0 ? delta.liveEvents : fix.liveEvents;
        const maxEventMin = Array.isArray(mergedEvents)
          ? mergedEvents.reduce((acc, ev) => {
              if (ev.type === 'PERIOD_HALF' || ev.type === 'PERIOD_END' || ev.type === 'PERIOD_START') return acc;
              return Math.max(acc, Number(ev.minute || 0));
            }, 0)
          : 0;

        // Calibrar con el minuto oficial reportado por la señal en vivo y los eventos reales
        const officialLiveMin =
          typeof delta.minute === 'number' && delta.minute > 0
            ? Math.max(delta.minute, maxEventMin)
            : Math.max(prevMin, maxEventMin);
        const resolvedMin = nextHT ? 45 : officialLiveMin;

        const statsUpdated =
          (delta.liveStats && !fix.liveStats) ||
          (delta.liveStats && (prevCorners !== nextCorners || prevCards !== nextCards)) ||
          (Array.isArray(delta.liveEvents) && delta.liveEvents.length !== (fix.liveEvents?.length ?? 0));

        const isActualScoreChange = prevHome !== delta.homeScore || prevAway !== delta.awayScore;
        if (isActualScoreChange) {
          scoreChangedIds.push(fix.id);
        }

        if (
          isActualScoreChange ||
          prevMin !== resolvedMin ||
          prevHT !== nextHT ||
          prevStatus !== nextStatus ||
          statsUpdated
        ) {
          changedIds.push(fix.id);
          return sanitizeFixturePlayers({
            ...fix,
            espnEventId: delta.espnEventId || fix.espnEventId,
            status: nextStatus,
            currentScore: {
              home: delta.homeScore,
              away: delta.awayScore,
              minute: resolvedMin,
              isHalfTime: nextHT,
              statusShort: delta.statusShort || (nextHT ? 'HT' : fix.currentScore?.statusShort || '2H')
            },
            liveStats: delta.liveStats || fix.liveStats,
            liveEvents: mergedEvents,
            liveRosters: delta.liveRosters || fix.liveRosters
          });
        }
      } else if (!OFF_STATUSES.has(fix.status) && fix.startTimestamp && (Date.now() - fix.startTimestamp) / 60000 >= 125) {
        changedIds.push(fix.id);
        return {
          ...fix,
          status: 'FINISHED' as const
        };
      } else if (LIVE_ACTIVE_STATUSES.has(fix.status) && fix.currentScore) {
        liveCount++;
      }

      return fix;
    });

    const activeUpdatedFixtures = updatedFixtures.filter(isOnBoard);

    if (changedIds.length > 0 || activeUpdatedFixtures.length !== currentFixtures.length) {
      saveLocalUpcomingCache(dateStr, activeUpdatedFixtures);
      saveSessionFixturesCache(dateStr, activeUpdatedFixtures);
    }

    return {
      updatedFixtures: activeUpdatedFixtures,
      allUpdatedFixtures: updatedFixtures,
      changedIds,
      scoreChangedIds,
      liveCount,
      syncedAt: Date.now()
    };
  } catch {
    return { updatedFixtures: currentFixtures, allUpdatedFixtures: currentFixtures, changedIds: [], scoreChangedIds: [], liveCount: 0, syncedAt: Date.now() };
  }
}

export async function fetchMatchLiveTelemetry(fixture: MatchFixture): Promise<{
  liveStats?: RealMatchStats;
  liveEvents?: TimelineEventItem[];
  liveRosters?: RealMatchRosters;
  espnEventId?: string;
  homeGoals?: number;
  awayGoals?: number;
  minute?: number;
  isHalfTime?: boolean;
  statusShort?: string;
} | null> {
  try {
    const params = new URLSearchParams({
      id: String(fixture.id),
      date: fixture.date,
      home: fixture.homeTeam.name,
      away: fixture.awayTeam.name
    });
    if (fixture.espnEventId) {
      params.set('espnId', fixture.espnEventId);
      params.set('eventId', fixture.espnEventId);
    }
    const res = await fetch(`/api/match-telemetry?${params.toString()}`, { credentials: 'include' });
    if (!res.ok) return null;
    const json = await res.json();
    if (json.success && (json.found || json.liveStats || json.liveEvents || json.liveRosters)) {
      return {
        espnEventId: json.espnEventId,
        liveStats: json.liveStats,
        liveEvents: json.liveEvents,
        liveRosters: json.liveRosters,
        homeGoals: typeof json.homeGoals === 'number' ? json.homeGoals : undefined,
        awayGoals: typeof json.awayGoals === 'number' ? json.awayGoals : undefined,
        minute: typeof json.minute === 'number' ? json.minute : undefined,
        isHalfTime: Boolean(json.isHalfTime || json.statusShort === 'HT'),
        statusShort: json.statusShort
      };
    }
  } catch {
    // ignore network error
  }
  return null;
}

/** Partidos de hoy ya terminados, para contar los pronósticos cumplidos del día. */
export async function fetchFinishedToday(): Promise<MatchFixture[]> {
  try {
    const res = await fetch(`/api/finished-today?tz=${encodeURIComponent(getUserTimeZone())}`, { credentials: 'include' });
    if (!res.ok) return [];
    const json = await res.json();
    if (!json.success || !Array.isArray(json.fixtures)) return [];
    return json.fixtures
      .map((f: unknown) => mapApiSportsFixture(f, json.date))
      .filter(
        (f: MatchFixture) =>
          f.status === 'FINISHED' &&
          f.currentScore &&
          !isExcludedYouthOrAmateurLeague(f.league?.name, f.league?.country, f.homeTeam?.name, f.awayTeam?.name)
      );
  } catch {
    return [];
  }
}

export interface MatchDetailData { center: MatchCenter; history: MatchHistory }

const matchDetailMemory = new Map<string, MatchDetailData>();

/** Lo último que se vio de un partido, para mostrarlo al instante al volver a abrirlo. */
export const knownMatchDetail = (espnEventId?: string): MatchDetailData | undefined =>
  espnEventId ? matchDetailMemory.get(espnEventId) : undefined;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Pide a nuestro servidor y reintenta los fallos pasajeros; null si aun así no hay respuesta. */
export async function fetchWithRetry<T>(url: string): Promise<T | null> {
  for (const wait of [0, 1500, 4000]) {
    if (wait) await pause(wait);
    try {
      const res = await fetch(url, { credentials: 'include' });
      const json = res.ok ? await res.json() : null;
      if (json?.success) return json;
    } catch {
      // Se reintenta en la siguiente vuelta.
    }
  }
  return null;
}

/** Detalle del partido en ESPN; si falla, lo último que se vio de él. */
export async function fetchMatchDetail(espnEventId: string): Promise<MatchDetailData | null> {
  const reply = await fetchWithRetry<MatchDetailData>(`/api/match-center?espnId=${encodeURIComponent(espnEventId)}`);
  if (!reply) return matchDetailMemory.get(espnEventId) || null;
  const detail = { center: reply.center, history: reply.history };
  matchDetailMemory.set(espnEventId, detail);
  return detail;
}

const seasonMemory = new Map<string, SeasonRow[]>();

export async function fetchPlayerSeason(playerId: string): Promise<SeasonRow[] | null> {
  const known = seasonMemory.get(playerId);
  if (known) return known;
  try {
    const res = await fetch(`/api/player-season?id=${encodeURIComponent(playerId)}`, { credentials: 'include' });
    const json = res.ok ? await res.json() : null;
    if (!json?.success) return null;
    seasonMemory.set(playerId, json.rows);
    return json.rows;
  } catch {
    return null;
  }
}
