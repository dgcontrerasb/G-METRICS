import { parseMarketLine } from './math/pickPricing';
import { NBAMatchFixture, NBATeamInfo } from '../types';
import { fetchWithRetry, getColombiaDateString, getUserTimeZone } from './apiService';
import type { BasketballCenter } from './basketballCenter';

export function americanToDecimal(americanStr?: string | number): number | undefined {
  if (americanStr === undefined || americanStr === null || americanStr === '') return undefined;
  if (typeof americanStr === 'string') {
    const clean = americanStr.trim().toUpperCase();
    if (clean === 'EVEN' || clean === 'EV' || clean === 'PK' || clean === 'PICK') {
      return 2.0;
    }
  }
  const num = typeof americanStr === 'number' ? americanStr : parseFloat(String(americanStr).replace('+', ''));
  if (isNaN(num) || num === 0) return undefined;
  const dec =
    num > 0
      ? Math.round((1 + num / 100) * 100) / 100
      : Math.round((1 + 100 / Math.abs(num)) * 100) / 100;
  if (!isFinite(dec) || dec < 1.01 || dec > 35.0) return undefined;
  return dec;
}

function parseWinLossSummary(summary?: string): { wins?: number; losses?: number } {
  if (!summary || typeof summary !== 'string') return {};
  const m = summary.trim().match(/^(\d+)\s*-\s*(\d+)/);
  if (!m) return {};
  const w = parseInt(m[1], 10);
  const l = parseInt(m[2], 10);
  if (isNaN(w) || isNaN(l) || w + l === 0) return {};
  return { wins: w, losses: l };
}

// Database of elite NBA franchises with accurate tactical metrics and pace
export const NBA_TEAMS: Record<string, NBATeamInfo> = {
  celtics: {
    id: 1,
    name: 'Boston Celtics',
    shortName: 'BOS Celtics',
    city: 'Boston',
    logo: 'https://media.api-sports.io/basketball/teams/133.png',
    conference: 'Este',
    division: 'Atlantic',
    wins: 48,
    losses: 14,
    streak: 'W4',
    pace: 98.4,
    offensiveRating: 122.2,
    defensiveRating: 110.4,
    netRating: 11.8,
    threePointAttemptRate: 0.472,
    threePointPct: 38.6,
    restDays: 2
  },
  lakers: {
    id: 2,
    name: 'Los Angeles Lakers',
    shortName: 'LA Lakers',
    city: 'Los Angeles',
    logo: 'https://media.api-sports.io/basketball/teams/145.png',
    conference: 'Oeste',
    division: 'Pacific',
    wins: 38,
    losses: 25,
    streak: 'W2',
    pace: 101.2,
    offensiveRating: 115.8,
    defensiveRating: 113.6,
    netRating: 2.2,
    threePointAttemptRate: 0.354,
    threePointPct: 36.4,
    restDays: 1
  },
  warriors: {
    id: 3,
    name: 'Golden State Warriors',
    shortName: 'GS Warriors',
    city: 'San Francisco',
    logo: 'https://media.api-sports.io/basketball/teams/141.png',
    conference: 'Oeste',
    division: 'Pacific',
    wins: 36,
    losses: 27,
    streak: 'W1',
    pace: 100.8,
    offensiveRating: 117.4,
    defensiveRating: 114.2,
    netRating: 3.2,
    threePointAttemptRate: 0.442,
    threePointPct: 37.9,
    restDays: 1
  },
  nuggets: {
    id: 4,
    name: 'Denver Nuggets',
    shortName: 'DEN Nuggets',
    city: 'Denver',
    logo: 'https://media.api-sports.io/basketball/teams/138.png',
    conference: 'Oeste',
    division: 'Northwest',
    wins: 45,
    losses: 19,
    streak: 'W3',
    pace: 97.2,
    offensiveRating: 118.9,
    defensiveRating: 111.4,
    netRating: 7.5,
    threePointAttemptRate: 0.362,
    threePointPct: 37.4,
    restDays: 2
  },
  mavericks: {
    id: 5,
    name: 'Dallas Mavericks',
    shortName: 'DAL Mavericks',
    city: 'Dallas',
    logo: 'https://media.api-sports.io/basketball/teams/137.png',
    conference: 'Oeste',
    division: 'Southwest',
    wins: 40,
    losses: 23,
    streak: 'W2',
    pace: 100.4,
    offensiveRating: 118.5,
    defensiveRating: 114.6,
    netRating: 3.9,
    threePointAttemptRate: 0.435,
    threePointPct: 37.2,
    restDays: 1
  },
  bucks: {
    id: 6,
    name: 'Milwaukee Bucks',
    shortName: 'MIL Bucks',
    city: 'Milwaukee',
    logo: 'https://media.api-sports.io/basketball/teams/146.png',
    conference: 'Este',
    division: 'Central',
    wins: 42,
    losses: 22,
    streak: 'W1',
    pace: 100.9,
    offensiveRating: 118.8,
    defensiveRating: 115.1,
    netRating: 3.7,
    threePointAttemptRate: 0.408,
    threePointPct: 37.6,
    restDays: 2
  },
  thunder: {
    id: 7,
    name: 'Oklahoma City Thunder',
    shortName: 'OKC Thunder',
    city: 'Oklahoma City',
    logo: 'https://media.api-sports.io/basketball/teams/149.png',
    conference: 'Oeste',
    division: 'Northwest',
    wins: 46,
    losses: 18,
    streak: 'W4',
    pace: 100.2,
    offensiveRating: 119.4,
    defensiveRating: 111.0,
    netRating: 8.4,
    threePointAttemptRate: 0.388,
    threePointPct: 39.2,
    restDays: 1
  },
  knicks: {
    id: 8,
    name: 'New York Knicks',
    shortName: 'NY Knicks',
    city: 'New York',
    logo: 'https://media.api-sports.io/basketball/teams/148.png',
    conference: 'Este',
    division: 'Atlantic',
    wins: 39,
    losses: 24,
    streak: 'W3',
    pace: 96.4,
    offensiveRating: 117.2,
    defensiveRating: 112.5,
    netRating: 4.7,
    threePointAttemptRate: 0.402,
    threePointPct: 37.0,
    restDays: 2
  },
  timberwolves: {
    id: 9,
    name: 'Minnesota Timberwolves',
    shortName: 'MIN Timberwolves',
    city: 'Minneapolis',
    logo: 'https://media.api-sports.io/basketball/teams/147.png',
    conference: 'Oeste',
    division: 'Northwest',
    wins: 46,
    losses: 21,
    streak: 'W2',
    pace: 97.8,
    offensiveRating: 116.5,
    defensiveRating: 108.9,
    netRating: 7.6,
    threePointAttemptRate: 0.384,
    threePointPct: 37.8,
    restDays: 2
  },
  pacers: {
    id: 10,
    name: 'Indiana Pacers',
    shortName: 'IND Pacers',
    city: 'Indianapolis',
    logo: 'https://media.api-sports.io/basketball/teams/142.png',
    conference: 'Este',
    division: 'Central',
    wins: 41,
    losses: 26,
    streak: 'W3',
    pace: 102.5,
    offensiveRating: 121.8,
    defensiveRating: 117.2,
    netRating: 4.6,
    threePointAttemptRate: 0.412,
    threePointPct: 38.2,
    restDays: 1
  },
  grizzlies: {
    id: 11,
    name: 'Memphis Grizzlies',
    shortName: 'MEM Grizzlies',
    city: 'Memphis',
    logo: 'https://media.api-sports.io/basketball/teams/146.png',
    conference: 'Oeste',
    division: 'Southwest',
    wins: 36,
    losses: 28,
    streak: 'W1',
    pace: 99.4,
    offensiveRating: 114.8,
    defensiveRating: 112.4,
    netRating: 2.4,
    threePointAttemptRate: 0.395,
    threePointPct: 36.2,
    restDays: 2
  },
  magic: {
    id: 12,
    name: 'Orlando Magic',
    shortName: 'ORL Magic',
    city: 'Orlando',
    logo: 'https://media.api-sports.io/basketball/teams/151.png',
    conference: 'Este',
    division: 'Southeast',
    wins: 40,
    losses: 26,
    streak: 'W2',
    pace: 97.1,
    offensiveRating: 113.9,
    defensiveRating: 110.8,
    netRating: 3.1,
    threePointAttemptRate: 0.362,
    threePointPct: 35.5,
    restDays: 2
  },
  bulls: {
    id: 13,
    name: 'Chicago Bulls',
    shortName: 'CHI Bulls',
    city: 'Chicago',
    logo: 'https://media.api-sports.io/basketball/teams/135.png',
    conference: 'Este',
    division: 'Central',
    wins: 34,
    losses: 32,
    streak: 'L1',
    pace: 98.6,
    offensiveRating: 114.2,
    defensiveRating: 115.6,
    netRating: -1.4,
    threePointAttemptRate: 0.378,
    threePointPct: 36.1,
    restDays: 1
  },
  suns: {
    id: 14,
    name: 'Phoenix Suns',
    shortName: 'PHX Suns',
    city: 'Phoenix',
    logo: 'https://media.api-sports.io/basketball/teams/153.png',
    conference: 'Oeste',
    division: 'Pacific',
    wins: 42,
    losses: 25,
    streak: 'W2',
    pace: 99.2,
    offensiveRating: 118.4,
    defensiveRating: 114.8,
    netRating: 3.6,
    threePointAttemptRate: 0.388,
    threePointPct: 37.9,
    restDays: 1
  },
  pelicans: {
    id: 15,
    name: 'New Orleans Pelicans',
    shortName: 'NOP Pelicans',
    city: 'New Orleans',
    logo: 'https://media.api-sports.io/basketball/teams/150.png',
    conference: 'Oeste',
    division: 'Southwest',
    wins: 39,
    losses: 27,
    streak: 'W1',
    pace: 99.8,
    offensiveRating: 117.1,
    defensiveRating: 113.2,
    netRating: 3.9,
    threePointAttemptRate: 0.368,
    threePointPct: 37.5,
    restDays: 2
  },
  jazz: {
    id: 16,
    name: 'Utah Jazz',
    shortName: 'UTA Jazz',
    city: 'Salt Lake City',
    logo: 'https://media.api-sports.io/basketball/teams/158.png',
    conference: 'Oeste',
    division: 'Northwest',
    wins: 30,
    losses: 37,
    streak: 'L2',
    pace: 101.4,
    offensiveRating: 115.1,
    defensiveRating: 119.5,
    netRating: -4.4,
    threePointAttemptRate: 0.428,
    threePointPct: 36.4,
    restDays: 1
  },
  hornets: {
    id: 17,
    name: 'Charlotte Hornets',
    shortName: 'CHA Hornets',
    city: 'Charlotte',
    logo: 'https://media.api-sports.io/basketball/teams/134.png',
    conference: 'Este',
    division: 'Southeast',
    wins: 25,
    losses: 42,
    streak: 'L1',
    pace: 99.6,
    offensiveRating: 111.8,
    defensiveRating: 118.9,
    netRating: -7.1,
    threePointAttemptRate: 0.418,
    threePointPct: 35.8,
    restDays: 1
  },
  nets: {
    id: 18,
    name: 'Brooklyn Nets',
    shortName: 'BKN Nets',
    city: 'Brooklyn',
    logo: 'https://media.api-sports.io/basketball/teams/132.png',
    conference: 'Este',
    division: 'Atlantic',
    wins: 28,
    losses: 39,
    streak: 'W1',
    pace: 98.2,
    offensiveRating: 112.9,
    defensiveRating: 116.8,
    netRating: -3.9,
    threePointAttemptRate: 0.422,
    threePointPct: 36.2,
    restDays: 1
  },
  blazers: {
    id: 19,
    name: 'Portland Trail Blazers',
    shortName: 'POR Blazers',
    city: 'Portland',
    logo: 'https://media.api-sports.io/basketball/teams/156.png',
    conference: 'Oeste',
    division: 'Northwest',
    wins: 21,
    losses: 61,
    streak: 'L2',
    pace: 98.7,
    offensiveRating: 108.6,
    defensiveRating: 116.8,
    netRating: -8.2,
    threePointAttemptRate: 0.382,
    threePointPct: 34.5,
    restDays: 2
  },
  sixers: {
    id: 20,
    name: 'Philadelphia 76ers',
    shortName: 'PHI 76ers',
    city: 'Philadelphia',
    logo: 'https://media.api-sports.io/basketball/teams/152.png',
    conference: 'Este',
    division: 'Atlantic',
    wins: 47,
    losses: 35,
    streak: 'W2',
    pace: 98.2,
    offensiveRating: 116.5,
    defensiveRating: 113.2,
    netRating: 3.3,
    threePointAttemptRate: 0.384,
    threePointPct: 36.8,
    restDays: 1
  },
  cavaliers: {
    id: 21,
    name: 'Cleveland Cavaliers',
    shortName: 'CLE Cavaliers',
    city: 'Cleveland',
    logo: 'https://media.api-sports.io/basketball/teams/136.png',
    conference: 'Este',
    division: 'Central',
    wins: 48,
    losses: 34,
    streak: 'W1',
    pace: 97.6,
    offensiveRating: 115.2,
    defensiveRating: 111.0,
    netRating: 4.2,
    threePointAttemptRate: 0.412,
    threePointPct: 36.7,
    restDays: 1
  },
  heat: {
    id: 22,
    name: 'Miami Heat',
    shortName: 'MIA Heat',
    city: 'Miami',
    logo: 'https://media.api-sports.io/basketball/teams/146.png',
    conference: 'Este',
    division: 'Southeast',
    wins: 46,
    losses: 36,
    streak: 'W2',
    pace: 96.8,
    offensiveRating: 113.8,
    defensiveRating: 111.5,
    netRating: 2.3,
    threePointAttemptRate: 0.385,
    threePointPct: 37.0,
    restDays: 1
  },
  hawks: {
    id: 23,
    name: 'Atlanta Hawks',
    shortName: 'ATL Hawks',
    city: 'Atlanta',
    logo: 'https://media.api-sports.io/basketball/teams/132.png',
    conference: 'Este',
    division: 'Southeast',
    wins: 36,
    losses: 46,
    streak: 'L1',
    pace: 101.5,
    offensiveRating: 116.4,
    defensiveRating: 118.2,
    netRating: -1.8,
    threePointAttemptRate: 0.415,
    threePointPct: 36.4,
    restDays: 1
  },
  kings: {
    id: 24,
    name: 'Sacramento Kings',
    shortName: 'SAC Kings',
    city: 'Sacramento',
    logo: 'https://media.api-sports.io/basketball/teams/154.png',
    conference: 'Oeste',
    division: 'Pacific',
    wins: 46,
    losses: 36,
    streak: 'W1',
    pace: 100.2,
    offensiveRating: 116.8,
    defensiveRating: 115.0,
    netRating: 1.8,
    threePointAttemptRate: 0.435,
    threePointPct: 36.6,
    restDays: 1
  },
  spurs: {
    id: 25,
    name: 'San Antonio Spurs',
    shortName: 'SAS Spurs',
    city: 'San Antonio',
    logo: 'https://media.api-sports.io/basketball/teams/155.png',
    conference: 'Oeste',
    division: 'Southwest',
    wins: 22,
    losses: 60,
    streak: 'W1',
    pace: 101.4,
    offensiveRating: 109.8,
    defensiveRating: 115.6,
    netRating: -5.8,
    threePointAttemptRate: 0.405,
    threePointPct: 34.7,
    restDays: 1
  },
  clippers: {
    id: 26,
    name: 'LA Clippers',
    shortName: 'LAC Clippers',
    city: 'Los Angeles',
    logo: 'https://media.api-sports.io/basketball/teams/144.png',
    conference: 'Oeste',
    division: 'Pacific',
    wins: 51,
    losses: 31,
    streak: 'W2',
    pace: 97.8,
    offensiveRating: 117.9,
    defensiveRating: 112.1,
    netRating: 5.8,
    threePointAttemptRate: 0.388,
    threePointPct: 38.1,
    restDays: 1
  },
  rockets: {
    id: 27,
    name: 'Houston Rockets',
    shortName: 'HOU Rockets',
    city: 'Houston',
    logo: 'https://media.api-sports.io/basketball/teams/142.png',
    conference: 'Oeste',
    division: 'Southwest',
    wins: 41,
    losses: 41,
    streak: 'W1',
    pace: 99.2,
    offensiveRating: 113.7,
    defensiveRating: 112.8,
    netRating: 0.9,
    threePointAttemptRate: 0.402,
    threePointPct: 35.2,
    restDays: 1
  },
  wizards: {
    id: 28,
    name: 'Washington Wizards',
    shortName: 'WAS Wizards',
    city: 'Washington',
    logo: 'https://media.api-sports.io/basketball/teams/158.png',
    conference: 'Este',
    division: 'Southeast',
    wins: 15,
    losses: 67,
    streak: 'L3',
    pace: 102.8,
    offensiveRating: 110.2,
    defensiveRating: 118.9,
    netRating: -8.7,
    threePointAttemptRate: 0.410,
    threePointPct: 34.8,
    restDays: 1
  },
  raptors: {
    id: 29,
    name: 'Toronto Raptors',
    shortName: 'TOR Raptors',
    city: 'Toronto',
    logo: 'https://media.api-sports.io/basketball/teams/157.png',
    conference: 'Este',
    division: 'Atlantic',
    wins: 25,
    losses: 57,
    streak: 'L2',
    pace: 99.4,
    offensiveRating: 112.0,
    defensiveRating: 116.4,
    netRating: -4.4,
    threePointAttemptRate: 0.380,
    threePointPct: 34.7,
    restDays: 1
  },
  pistons: {
    id: 30,
    name: 'Detroit Pistons',
    shortName: 'DET Pistons',
    city: 'Detroit',
    logo: 'https://media.api-sports.io/basketball/teams/139.png',
    conference: 'Este',
    division: 'Central',
    wins: 14,
    losses: 68,
    streak: 'L1',
    pace: 100.5,
    offensiveRating: 110.1,
    defensiveRating: 118.0,
    netRating: -7.9,
    threePointAttemptRate: 0.370,
    threePointPct: 34.8,
    restDays: 1
  }
};

/**
 * Resolves or creates an NBATeamInfo object from an official ESPN competitor feed
 */
export function resolveNBATeam(comp: any, leagueName = 'NBA', overrideRecord?: string): NBATeamInfo {
  const team = comp?.team || {};
  const dispName = (team.displayName || '').toLowerCase().trim();
  const name = (team.name || '').toLowerCase().trim();
  const abbr = (team.abbreviation || '').toLowerCase().trim();
  const isStrictNBA = !leagueName || leagueName.toUpperCase() === 'NBA';
  const parsedOverride = parseWinLossSummary(overrideRecord);

  // Only match against the 30 NBA franchises when the event actually belongs to the NBA
  if (isStrictNBA) {
    for (const key of Object.keys(NBA_TEAMS)) {
      const t = NBA_TEAMS[key];
      const tName = t.name.toLowerCase();
      if (
        (dispName && tName === dispName) ||
        (name && name.length >= 4 && (tName === name || tName.endsWith(` ${name}`))) ||
        abbr === key ||
        key === name ||
        (key === 'sixers' && (name.includes('76ers') || dispName.includes('76ers') || abbr === 'phi')) ||
        (key === 'cavaliers' && (name.includes('cavs') || dispName.includes('cavaliers') || abbr === 'cle')) ||
        (key === 'clippers' && (abbr === 'lac' || dispName.includes('clippers'))) ||
        (key === 'warriors' && (abbr === 'gsw' || dispName === 'golden state warriors')) ||
        (key === 'lakers' && (abbr === 'lal' || dispName.includes('lakers'))) ||
        (key === 'spurs' && (abbr === 'sas' || dispName.includes('spurs'))) ||
        (key === 'pelicans' && (abbr === 'nop' || dispName.includes('pelicans'))) ||
        (key === 'thunder' && (abbr === 'okc' || dispName.includes('thunder'))) ||
        (key === 'hawks' && (abbr === 'atl' || dispName === 'atlanta hawks')) ||
        (key === 'knicks' && (abbr === 'nyk' || dispName.includes('knicks'))) ||
        (key === 'nets' && (abbr === 'bkn' || dispName.includes('brooklyn nets'))) ||
        (key === 'celtics' && (abbr === 'bos' || dispName.includes('celtics'))) ||
        (key === 'heat' && (abbr === 'mia' || dispName === 'miami heat')) ||
        (key === 'bucks' && (abbr === 'mil' || dispName.includes('bucks'))) ||
        (key === 'bulls' && (abbr === 'chi' || dispName === 'chicago bulls')) ||
        (key === 'mavericks' && (abbr === 'dal' || dispName.includes('mavericks'))) ||
        (key === 'nuggets' && (abbr === 'den' || dispName.includes('nuggets'))) ||
        (key === 'rockets' && (abbr === 'hou' || dispName.includes('rockets'))) ||
        (key === 'pacers' && (abbr === 'ind' || dispName.includes('pacers'))) ||
        (key === 'grizzlies' && (abbr === 'mem' || dispName.includes('grizzlies'))) ||
        (key === 'timberwolves' && (abbr === 'min' || dispName.includes('timberwolves'))) ||
        (key === 'magic' && (abbr === 'orl' || dispName.includes('orlando magic'))) ||
        (key === 'suns' && (abbr === 'phx' || dispName.includes('phoenix suns'))) ||
        (key === 'kings' && (abbr === 'sac' || dispName.includes('sacramento kings'))) ||
        (key === 'raptors' && (abbr === 'tor' || dispName.includes('raptors'))) ||
        (key === 'jazz' && (abbr === 'uta' || dispName.includes('utah jazz'))) ||
        (key === 'wizards' && (abbr === 'was' || dispName.includes('wizards'))) ||
        (key === 'hornets' && (abbr === 'cha' || dispName.includes('hornets'))) ||
        (key === 'pistons' && (abbr === 'det' || dispName.includes('pistons'))) ||
        (key === 'blazers' && (abbr === 'por' || dispName.includes('trail blazers') || dispName.includes('blazers')))
      ) {
        const recordSummary = comp?.records?.find((r: any) => r.type === 'total')?.summary || `${t.wins}-${t.losses}`;
        const [rawW, rawL] = recordSummary.split('-').map((v: string) => parseInt(v, 10));
        const finalWins = parsedOverride.wins !== undefined ? parsedOverride.wins : (!isNaN(rawW) ? rawW : t.wins);
        const finalLosses = parsedOverride.losses !== undefined ? parsedOverride.losses : (!isNaN(rawL) ? rawL : t.losses);

        // Calibración dinámica hacia el rendimiento real de la temporada vigente
        const totalGames = finalWins + finalLosses;
        let calibratedOff = t.offensiveRating;
        let calibratedDef = t.defensiveRating;
        let calibratedNet = t.netRating;
        if (totalGames >= 5) {
          const winPct = finalWins / totalGames;
          const currentSeasonNet = (winPct - 0.5) * 28.0;
          const seasonWeight = Math.min(0.85, totalGames / 25);
          const blendedNet = t.netRating * (1 - seasonWeight) + currentSeasonNet * seasonWeight;
          const netShift = blendedNet - t.netRating;
          calibratedOff = Math.max(103.0, Math.min(124.0, Number((t.offensiveRating + netShift * 0.52).toFixed(1))));
          calibratedDef = Math.max(103.0, Math.min(124.0, Number((t.defensiveRating - netShift * 0.48).toFixed(1))));
          calibratedNet = Number((calibratedOff - calibratedDef).toFixed(1));
        }

        return {
          ...t,
          logo: team.logo || t.logo,
          wins: finalWins,
          losses: finalLosses,
          offensiveRating: calibratedOff,
          defensiveRating: calibratedDef,
          netRating: calibratedNet,
          nickname: team.shortDisplayName || team.name,
          color: team.color,
          alternateColor: team.alternateColor
        };
      }
    }
  }

  // Authentic team profile for NCAA, WNBA, FIBA, EuroLeague, or unmatched basketball clubs
  const recordSummary = comp?.records?.find((r: any) => r.type === 'total')?.summary || '0-0';
  const [rawW, rawL] = recordSummary.split('-').map((v: string) => parseInt(v, 10) || 0);
  const wins = parsedOverride.wins !== undefined ? parsedOverride.wins : rawW;
  const losses = parsedOverride.losses !== undefined ? parsedOverride.losses : rawL;
  const totalGames = wins + losses;
  let offRtg = 114.2;
  let defRtg = 113.8;
  if (totalGames >= 5) {
    const shift = ((wins / totalGames) - 0.5) * 14;
    offRtg = Math.max(98, Math.min(122, Number((114.2 + shift * 0.52).toFixed(1))));
    defRtg = Math.max(98, Math.min(122, Number((113.8 - shift * 0.48).toFixed(1))));
  }
  const netRtg = Number((offRtg - defRtg).toFixed(1));
  const fullTeamName = team.displayName || team.name || 'Equipo Baloncesto';
  const shortTeamName = team.shortDisplayName || team.name || team.abbreviation || fullTeamName;

  return {
    id: parseInt(team.id, 10) || Math.floor(Math.random() * 1000) + 100,
    name: fullTeamName,
    shortName: shortTeamName,
    city: team.location || 'USA',
    logo: team.logo || 'https://media.api-sports.io/basketball/teams/133.png',
    conference: 'Oeste',
    division: leagueName || 'Baloncesto',
    wins: wins || 0,
    losses: losses || 0,
    streak: wins > losses ? 'W1' : 'L1',
    pace: 99.5,
    offensiveRating: offRtg,
    defensiveRating: defRtg,
    netRating: netRtg,
    threePointAttemptRate: 0.41,
    threePointPct: 36.5,
    restDays: 1,
    nickname: shortTeamName,
    color: team.color,
    alternateColor: team.alternateColor
  };
}

/** Cuota vigente del marcador de ESPN (`close` es la actual mientras el partido no empieza). */
export function parseEspnCurrentOdds(board: any): NBAMatchFixture['externalOdds'] {
  const homeMoneyline = americanToDecimal(board?.moneyline?.home?.close?.odds);
  const awayMoneyline = americanToDecimal(board?.moneyline?.away?.close?.odds);
  if (homeMoneyline === undefined || awayMoneyline === undefined) return undefined;
  return {
    bookmaker: board.provider?.name || 'DraftKings',
    homeMoneyline,
    awayMoneyline,
    spreadPoint: parseMarketLine(board.pointSpread?.home?.close?.line),
    homeSpreadOdds: americanToDecimal(board.pointSpread?.home?.close?.odds),
    awaySpreadOdds: americanToDecimal(board.pointSpread?.away?.close?.odds),
    totalPoint: parseMarketLine(board.total?.over?.close?.line),
    overOdds: americanToDecimal(board.total?.over?.close?.odds),
    underOdds: americanToDecimal(board.total?.under?.close?.odds)
  };
}

/**
 * Converts a raw ESPN scoreboard event into a validated NBAMatchFixture
 */
export function convertESPNEventToNBAMatch(ev: any, dateStr: string): NBAMatchFixture | null {
  try {
    const comp = ev.competitions?.[0];
    if (!comp) return null;

    // Validate that the event date actually belongs to the requested date window (+/- 36h)
    if (ev.date && dateStr) {
      const evMs = new Date(ev.date).getTime();
      const targetMs = new Date(`${dateStr}T12:00:00-05:00`).getTime();
      if (!isNaN(evMs) && !isNaN(targetMs) && Math.abs(evMs - targetMs) > 36 * 60 * 60 * 1000) {
        return null;
      }
    }

    const homeComp = comp.competitors?.find((c: any) => c.homeAway === 'home');
    const awayComp = comp.competitors?.find((c: any) => c.homeAway === 'away');
    if (!homeComp || !awayComp) return null;

    const leagueMeta = ev._sportstatsLeague || {
      name: 'NBA',
      country: 'Estados Unidos'
    };

    const snap = ev._preMatchSnapshot;
    const homeTeam = resolveNBATeam(homeComp, leagueMeta.name, snap?.homeRecord);
    const awayTeam = resolveNBATeam(awayComp, leagueMeta.name, snap?.awayRecord);

    // Compute local time in user's country timezone
    const matchDate = new Date(ev.date);
    const userTz = getUserTimeZone();
    let timeStr = '19:00';
    try {
      timeStr = new Intl.DateTimeFormat('es-CO', {
        timeZone: userTz,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).format(matchDate);
    } catch {
      timeStr = new Intl.DateTimeFormat('es-CO', {
        timeZone: 'America/Bogota',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).format(matchDate);
    }

    const state = ev.status?.type?.state; // 'pre', 'in', 'post'
    const statusDesc = (ev.status?.type?.description || '').toLowerCase();

    // ESPN pone los aplazados y cancelados junto a los terminados.
    const statusName = String(ev.status?.type?.name || '');
    const offLabel = /POSTPONED/.test(statusName) ? 'Aplazado' : /CANCEL/.test(statusName) ? 'Cancelado' : /SUSPENDED|ABANDONED/.test(statusName) ? 'Suspendido' : undefined;

    let status: 'SCHEDULED' | 'IN_PLAY' | 'FINISHED' = 'SCHEDULED';
    if (offLabel) {
      status = 'SCHEDULED';
    } else if (state === 'in') {
      status = 'IN_PLAY';
    } else if (state === 'post' || statusDesc.includes('final')) {
      status = 'FINISHED';
    } else {
      status = 'SCHEDULED';
    }

    const homeScoreNum = parseInt(homeComp.score || '0', 10);
    const awayScoreNum = parseInt(awayComp.score || '0', 10);

    const period = ev.status?.period || 1;
    let livePeriod: 'Q1' | 'Q2' | 'HT' | 'Q3' | 'Q4' | 'OT' = 'Q1';
    if (statusDesc.includes('half')) {
      livePeriod = 'HT';
    } else if (period === 1) livePeriod = 'Q1';
    else if (period === 2) livePeriod = 'Q2';
    else if (period === 3) livePeriod = 'Q3';
    else if (period === 4) livePeriod = 'Q4';
    else if (period > 4) livePeriod = 'OT';

    const liveClock = ev.status?.displayClock || '0:00';

    // Linescores per quarter
    const homeLines = Array.isArray(homeComp.linescores) ? homeComp.linescores : [];
    const awayLines = Array.isArray(awayComp.linescores) ? awayComp.linescores : [];

    const quarters = {
      q1: {
        home: homeLines[0]?.value ?? 0,
        away: awayLines[0]?.value ?? 0,
        isCompleted: period > 1 || status === 'FINISHED',
        isCurrent: status === 'IN_PLAY' && period === 1
      },
      q2: {
        home: homeLines[1]?.value ?? 0,
        away: awayLines[1]?.value ?? 0,
        isCompleted: period > 2 || status === 'FINISHED',
        isCurrent: status === 'IN_PLAY' && period === 2
      },
      q3: {
        home: homeLines[2]?.value ?? 0,
        away: awayLines[2]?.value ?? 0,
        isCompleted: period > 3 || status === 'FINISHED',
        isCurrent: status === 'IN_PLAY' && period === 3
      },
      q4: {
        home: homeLines[3]?.value ?? 0,
        away: awayLines[3]?.value ?? 0,
        isCompleted: period > 4 || (status === 'FINISHED' && period <= 4),
        isCurrent: status === 'IN_PLAY' && period === 4
      },
      ot: (homeLines[4] || awayLines[4]) ? {
        home: homeLines[4]?.value ?? 0,
        away: awayLines[4]?.value ?? 0,
        isCompleted: status === 'FINISHED',
        isCurrent: status === 'IN_PLAY' && period > 4
      } : undefined
    };

    // Extract official sportsbook pre-match lines from immutable server snapshot or ESPN pickcenter open odds
    const rawOdds = snap?.odds || comp.odds?.[0];
    let consensusOdds: NBAMatchFixture['consensusOdds'] = undefined;
    if (rawOdds) {
      const useCloseFallback = Boolean(snap?.odds) || status === 'SCHEDULED';
      const mlHomeRaw =
        rawOdds.moneyline?.home?.open?.odds ??
        (useCloseFallback ? (rawOdds.moneyline?.home?.close?.odds ?? rawOdds.homeTeamOdds?.moneyLine) : undefined);
      const mlAwayRaw =
        rawOdds.moneyline?.away?.open?.odds ??
        (useCloseFallback ? (rawOdds.moneyline?.away?.close?.odds ?? rawOdds.awayTeamOdds?.moneyLine) : undefined);

      const mlHome = americanToDecimal(mlHomeRaw);
      const mlAway = americanToDecimal(mlAwayRaw);
      const spLine = useCloseFallback
        ? (parseMarketLine(rawOdds.pointSpread?.home?.open?.line) ??
          parseMarketLine(rawOdds.pointSpread?.home?.close?.line) ??
          parseMarketLine(rawOdds.spread))
        : parseMarketLine(rawOdds.pointSpread?.home?.open?.line);
      const totLine = useCloseFallback
        ? (parseMarketLine(rawOdds.total?.over?.open?.line) ??
          parseMarketLine(rawOdds.total?.over?.close?.line) ??
          parseMarketLine(rawOdds.overUnder))
        : parseMarketLine(rawOdds.total?.over?.open?.line);
      const oOdds = americanToDecimal(
        rawOdds.total?.over?.open?.odds ?? (useCloseFallback ? rawOdds.total?.over?.close?.odds : undefined)
      );
      const uOdds = americanToDecimal(
        rawOdds.total?.under?.open?.odds ?? (useCloseFallback ? rawOdds.total?.under?.close?.odds : undefined)
      );
      if (mlHome !== undefined || mlAway !== undefined || spLine !== undefined || totLine !== undefined) {
        consensusOdds = {
          provider: rawOdds.provider?.name || 'DraftKings',
          homeMoneyline: mlHome,
          awayMoneyline: mlAway,
          spread: spLine,
          total: totLine,
          overOdds: oOdds,
          underOdds: uOdds
        };
      }
    }

    // Cuota vigente (ESPN la llama `close` también antes del partido)
    const liveBoard = status === 'SCHEDULED' ? comp.odds?.[0] : undefined;
    const currentOdds: NBAMatchFixture['currentOdds'] = liveBoard
      ? {
          homeMoneyline: americanToDecimal(liveBoard.moneyline?.home?.close?.odds),
          awayMoneyline: americanToDecimal(liveBoard.moneyline?.away?.close?.odds),
          total: parseMarketLine(liveBoard.total?.over?.close?.line),
          overOdds: americanToDecimal(liveBoard.total?.over?.close?.odds),
          underOdds: americanToDecimal(liveBoard.total?.under?.close?.odds)
        }
      : undefined;

    const threesMade = (competitor: any): number | undefined => {
      const stat = competitor?.statistics?.find((st: any) => st?.name === 'threePointFieldGoalsMade');
      const value = parseInt(String(stat?.displayValue ?? ''), 10);
      return Number.isFinite(value) ? value : undefined;
    };
    const homeThrees = status === 'SCHEDULED' ? undefined : threesMade(homeComp);
    const awayThrees = status === 'SCHEDULED' ? undefined : threesMade(awayComp);

    return {
      id: `nba-espn-${ev.id}`,
      espnEventId: String(ev.id),
      forecast: ev.forecast || undefined,
      homeEspnId: String(homeComp.team?.id || ''),
      awayEspnId: String(awayComp.team?.id || ''),
      date: dateStr,
      time: timeStr,
      startTimestamp: Number.isFinite(matchDate.getTime()) ? matchDate.getTime() : undefined,
      status,
      offLabel,
      league: {
        id: leagueMeta.name.toLowerCase().replace(/[^a-z0-9]/g, ''),
        name: leagueMeta.name,
        country: leagueMeta.country
      },
      livePeriod: status === 'IN_PLAY' ? livePeriod : undefined,
      liveClock: status === 'IN_PLAY' ? liveClock : undefined,
      currentScore: {
        home: homeScoreNum,
        away: awayScoreNum
      },
      quarters,
      homeTeam,
      awayTeam,
      arena: {
        name: comp.venue?.fullName || '',
        city: comp.venue?.address?.city || homeTeam.city
      },
      currentOdds,
      actualThrees:
        homeThrees !== undefined && awayThrees !== undefined ? { home: homeThrees, away: awayThrees } : undefined,
      preMatchLocked: Boolean(snap),
      preMatchSnapshot: snap
        ? {
            capturedAt: snap.capturedAt || Date.now(),
            homeWins: homeTeam.wins,
            homeLosses: homeTeam.losses,
            awayWins: awayTeam.wins,
            awayLosses: awayTeam.losses,
            consensusOdds
          }
        : undefined,
      consensusOdds
    };
  } catch (err) {
    console.error('Error parsing ESPN event:', err);
    return null;
  }
}

const NBA_CACHE_PREFIX = 'basketstats_nba_v10_';
const NBA_PREMATCH_LOCK_PREFIX = 'gmetrics_nba_prematch_lock_v1_';
const NBA_CACHE_TTL_LIVE = 25 * 1000; // 25 seconds for live matches
const NBA_CACHE_TTL_SCHEDULED = 5 * 60 * 1000; // 5 minutes for scheduled/completed

interface LocalNBAPreMatchLockItem {
  capturedAt: number;
  homeWins: number;
  homeLosses: number;
  homeOff: number;
  homeDef: number;
  homeNet: number;
  awayWins: number;
  awayLosses: number;
  awayOff: number;
  awayDef: number;
  awayNet: number;
  consensusOdds?: NBAMatchFixture['consensusOdds'];
  externalOdds?: NBAMatchFixture['externalOdds'];
}

function loadLocalNBAPreMatchLocks(dateStr: string): Record<string, LocalNBAPreMatchLockItem> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(`${NBA_PREMATCH_LOCK_PREFIX}${dateStr}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveLocalNBAPreMatchLocks(dateStr: string, map: Record<string, LocalNBAPreMatchLockItem>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    // Limpiar locks mayores a 4 días para evitar saturación en móvil
    const cutoff = Date.now() - 4 * 24 * 60 * 60 * 1000;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(NBA_PREMATCH_LOCK_PREFIX) && k !== `${NBA_PREMATCH_LOCK_PREFIX}${dateStr}`) {
        const dPart = k.replace(NBA_PREMATCH_LOCK_PREFIX, '');
        const dMs = new Date(`${dPart}T12:00:00Z`).getTime();
        if (!isNaN(dMs) && dMs < cutoff) {
          localStorage.removeItem(k);
        }
      }
    }
    localStorage.setItem(`${NBA_PREMATCH_LOCK_PREFIX}${dateStr}`, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

function applyPreMatchLockToFixture(
  match: NBAMatchFixture,
  lockMap: Record<string, LocalNBAPreMatchLockItem>
): boolean {
  const existing = lockMap[match.id];

  if (match.status === 'SCHEDULED') {
    if (!existing) {
      lockMap[match.id] = {
        capturedAt: match.preMatchSnapshot?.capturedAt || Date.now(),
        homeWins: match.homeTeam.wins,
        homeLosses: match.homeTeam.losses,
        homeOff: match.homeTeam.offensiveRating,
        homeDef: match.homeTeam.defensiveRating,
        homeNet: match.homeTeam.netRating,
        awayWins: match.awayTeam.wins,
        awayLosses: match.awayTeam.losses,
        awayOff: match.awayTeam.offensiveRating,
        awayDef: match.awayTeam.defensiveRating,
        awayNet: match.awayTeam.netRating,
        consensusOdds: match.consensusOdds,
        externalOdds: match.externalOdds
      };
      match.preMatchLocked = true;
      return true;
    }

    let updated = false;
    if (!existing.consensusOdds && match.consensusOdds) {
      existing.consensusOdds = match.consensusOdds;
      updated = true;
    }
    if (!existing.externalOdds && match.externalOdds) {
      existing.externalOdds = match.externalOdds;
      updated = true;
    }

    match.homeTeam = {
      ...match.homeTeam,
      wins: existing.homeWins,
      losses: existing.homeLosses,
      offensiveRating: existing.homeOff,
      defensiveRating: existing.homeDef,
      netRating: existing.homeNet
    };
    match.awayTeam = {
      ...match.awayTeam,
      wins: existing.awayWins,
      losses: existing.awayLosses,
      offensiveRating: existing.awayOff,
      defensiveRating: existing.awayDef,
      netRating: existing.awayNet
    };
    if (existing.consensusOdds) match.consensusOdds = existing.consensusOdds;
    if (existing.externalOdds) match.externalOdds = existing.externalOdds;
    match.preMatchLocked = true;
    return updated;
  }

  if (existing) {
    match.homeTeam = {
      ...match.homeTeam,
      wins: existing.homeWins,
      losses: existing.homeLosses,
      offensiveRating: existing.homeOff,
      defensiveRating: existing.homeDef,
      netRating: existing.homeNet
    };
    match.awayTeam = {
      ...match.awayTeam,
      wins: existing.awayWins,
      losses: existing.awayLosses,
      offensiveRating: existing.awayOff,
      defensiveRating: existing.awayDef,
      netRating: existing.awayNet
    };
    if (existing.consensusOdds) match.consensusOdds = existing.consensusOdds;
    if (existing.externalOdds) match.externalOdds = existing.externalOdds;
    match.preMatchLocked = true;
    if (!match.preMatchSnapshot) {
      match.preMatchSnapshot = {
        capturedAt: existing.capturedAt,
        homeWins: existing.homeWins,
        homeLosses: existing.homeLosses,
        awayWins: existing.awayWins,
        awayLosses: existing.awayLosses,
        consensusOdds: existing.consensusOdds,
        externalOdds: existing.externalOdds
      };
    }
  }
  return false;
}

export interface NBAFixturesResult {
  fixtures: NBAMatchFixture[];
  allFixtures?: NBAMatchFixture[];
  count: number;
  isLiveMatchActive: boolean;
  /** No respondió ninguna fuente y tampoco hay copia guardada */
  loadFailed?: boolean;
  /** Hora de la copia guardada, cuando no se pudo actualizar */
  savedAt?: number;
}

/** Última copia real de ese día guardada en este dispositivo, aunque ya haya vencido. */
function readSavedNBAFixtures(targetDate: string): NBAFixturesResult | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(`${NBA_CACHE_PREFIX}${targetDate}`) || 'null');
    if (!Array.isArray(parsed?.fixtures) || parsed.fixtures.length === 0) return null;
    return {
      fixtures: parsed.fixtures,
      allFixtures: Array.isArray(parsed.allFixtures) ? parsed.allFixtures : parsed.fixtures,
      count: parsed.fixtures.length,
      isLiveMatchActive: parsed.fixtures.some((f: NBAMatchFixture) => f.status === 'IN_PLAY'),
      savedAt: parsed.timestamp
    };
  } catch {
    return null;
  }
}

export async function fetchNBAFixtures(
  dateStr?: string,
  options: { forceRefresh?: boolean } = {}
): Promise<NBAFixturesResult> {
  const targetDate = dateStr || getColombiaDateString(0);

  // 1. Check local cache if not forcing refresh
  if (!options.forceRefresh) {
    try {
      const raw = localStorage.getItem(`${NBA_CACHE_PREFIX}${targetDate}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        const activeCached = Array.isArray(parsed.fixtures) ? parsed.fixtures : [];
        const hasLive = activeCached.some((f: NBAMatchFixture) => f.status === 'IN_PLAY');
        const ttl = hasLive ? NBA_CACHE_TTL_LIVE : NBA_CACHE_TTL_SCHEDULED;
        if (Date.now() - parsed.timestamp < ttl && activeCached.length > 0) {
          return {
            fixtures: activeCached,
            allFixtures: Array.isArray(parsed.allFixtures) ? parsed.allFixtures : activeCached,
            count: activeCached.length,
            isLiveMatchActive: hasLive
          };
        }
      }
    } catch {
      // ignore
    }
  }

  // 2. Fetch official NBA live & scheduled scoreboard (includes current DraftKings odds)
  try {
    const [sbRes] = await Promise.allSettled([fetch(`/api/nba/scoreboard?date=${encodeURIComponent(targetDate)}`)]);

    if (sbRes.status === 'fulfilled' && sbRes.value.ok) {
      const json = await sbRes.value.json();
      if (json.success && Array.isArray(json.events)) {
        const parsedList: NBAMatchFixture[] = [];
        const allParsedList: NBAMatchFixture[] = [];
        const lockMap = loadLocalNBAPreMatchLocks(targetDate);
        let lockDirty = false;

        for (const ev of json.events) {
          const match = convertESPNEventToNBAMatch(ev, targetDate);
          if (match) {
            // Cuota vigente de DraftKings, solo antes de empezar el partido
            if (match.status === 'SCHEDULED' && match.league?.id === 'nba') {
              match.externalOdds = parseEspnCurrentOdds(ev?.competitions?.[0]?.odds?.[0]);
            }

            if (applyPreMatchLockToFixture(match, lockMap)) {
              lockDirty = true;
            }

            allParsedList.push(match);
            parsedList.push(match);
          }
        }

        if (lockDirty) {
          saveLocalNBAPreMatchLocks(targetDate, lockMap);
        }

        // Sort: Live first, then scheduled by time, then finished
        parsedList.sort((a, b) => {
          const liveScoreA = a.status === 'IN_PLAY' ? 0 : a.status === 'SCHEDULED' ? 1 : 2;
          const liveScoreB = b.status === 'IN_PLAY' ? 0 : b.status === 'SCHEDULED' ? 1 : 2;
          if (liveScoreA !== liveScoreB) return liveScoreA - liveScoreB;
          return a.time.localeCompare(b.time);
        });

        const isLiveMatchActive = parsedList.some(f => f.status === 'IN_PLAY');
        const savedAt: number | undefined = json.savedAt;

        // Una copia vieja del servidor no se guarda como si fuera reciente
        if (!savedAt) {
          try {
            localStorage.setItem(
              `${NBA_CACHE_PREFIX}${targetDate}`,
              JSON.stringify({
                fixtures: parsedList,
                allFixtures: allParsedList,
                timestamp: Date.now(),
                targetDate
              })
            );
          } catch {
            // ignore
          }
        }

        return {
          fixtures: parsedList,
          allFixtures: allParsedList,
          count: parsedList.length,
          isLiveMatchActive,
          savedAt
        };
      }
    }
  } catch (err) {
    console.warn('No se pudieron actualizar los partidos de baloncesto:', err);
  }

  // 3. Sin conexión: la última copia real; si no hay, se avisa. Nunca partidos inventados.
  return (
    readSavedNBAFixtures(targetDate) || { fixtures: [], count: 0, isLiveMatchActive: false, loadFailed: true }
  );
}

const centerMemory = new Map<string, BasketballCenter>();

/** Lo último que se vio de un partido de la NBA, para mostrarlo al instante al volver a abrirlo. */
export const knownBasketballCenter = (espnEventId?: string): BasketballCenter | undefined =>
  espnEventId ? centerMemory.get(espnEventId) : undefined;

export async function fetchBasketballCenter(espnEventId: string): Promise<BasketballCenter | null> {
  const reply = await fetchWithRetry<{ center: BasketballCenter }>(`/api/nba/center?espnId=${encodeURIComponent(espnEventId)}`);
  if (!reply) return centerMemory.get(espnEventId) || null;
  centerMemory.set(espnEventId, reply.center);
  return reply.center;
}
