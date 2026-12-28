/** Lectura del partido en ESPN: jugadas con su ubicación real, alineaciones y números por jugador. Sin valores inventados. */

export type Side = 'home' | 'away';

export type PlayKind =
  | 'goal' | 'own-goal' | 'penalty-goal' | 'penalty-miss'
  | 'on-target' | 'off-target' | 'blocked' | 'woodwork'
  | 'corner' | 'foul' | 'handball' | 'offside'
  | 'yellow' | 'red' | 'sub' | 'var';

export interface MatchPlay {
  id: string;
  kind: PlayKind;
  /** null cuando ESPN no dice de qué equipo es la jugada. */
  side: Side | null;
  clock: string;
  player?: string;
  other?: string;
  /** Punto del campo visto desde arriba: el local ataca hacia la derecha. De 0 a 1. */
  at?: [number, number];
  to?: [number, number];
}

export interface PlayerNumbers {
  goals: number;
  assists: number;
  shots: number;
  onTarget: number;
  foulsMade: number;
  foulsWon: number;
  offsides: number;
  yellow: number;
  red: number;
  saves: number;
  conceded: number;
}

export interface CenterPlayer {
  id: string;
  name: string;
  shortName: string;
  number: string;
  position: string;
  starter: boolean;
  cameOn: boolean;
  wentOff: boolean;
  /** null si ESPN no publica números de este jugador. */
  stats: PlayerNumbers | null;
}

export interface CenterTeam {
  formation: string;
  /** Titulares por líneas, del arquero al ataque, y cada línea de izquierda a derecha. */
  lines: CenterPlayer[][];
  bench: CenterPlayer[];
}

export interface PenaltyKick { player: string; scored: boolean }

export interface MatchCenter {
  state: 'pre' | 'in' | 'post';
  plays: MatchPlay[];
  hasLocations: boolean;
  teams: Record<Side, CenterTeam> | null;
  /** Filas [nombre, local, visitante, unidad] solo con lo que ESPN publicó. */
  stats: [string, number, number, string][];
  cards: Record<Side, { yellow: number; red: number }> | null;
  shootout: Record<Side, PenaltyKick[]> | null;
}

export interface SeasonRow { competition: string; team: string; values: Record<string, number> }

const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string => String(value ?? '').trim();
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const KINDS: Record<string, PlayKind> = {
  'own-goal': 'own-goal',
  'penalty---scored': 'penalty-goal',
  'penalty---missed': 'penalty-miss',
  'penalty---saved': 'penalty-miss',
  'shot-on-target': 'on-target',
  'shot-off-target': 'off-target',
  'shot-blocked': 'blocked',
  'shot-hit-woodwork': 'woodwork',
  'corner-awarded': 'corner',
  foul: 'foul',
  handball: 'handball',
  offside: 'offside',
  'yellow-card': 'yellow',
  'red-card': 'red',
  substitution: 'sub'
};

function kindOf(type: string): PlayKind | null {
  if (type === 'goal' || type.startsWith('goal---')) return 'goal';
  if (type.startsWith('var---') || type === 'deleted-after-review') return 'var';
  if (type.includes('second-yellow')) return 'red';
  return KINDS[type] || null;
}

/** ESPN mide cada jugada desde el equipo que la hace: x hacia el arco rival, y desde su derecha. */
export function toField(side: Side, x: unknown, y: unknown): [number, number] | undefined {
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  const u = Math.min(1, Math.max(0, x / 100));
  const v = Math.min(1, Math.max(0, y / 100));
  return side === 'home' ? [u, 1 - v] : [1 - u, v];
}

/** Qué tan adelante juega cada posición. El orden arma las líneas de la formación. */
function depth(position: string, place: number): number {
  const p = position.toUpperCase();
  if (p === 'G' || p === 'GK') return 0;
  if (/^(CD|CB|RB|LB|RCB|LCB|RWB|LWB|D)\b/.test(p)) return 1;
  if (/^(SW|DM|CDM)\b/.test(p)) return 2;
  if (/^(AM|CAM)\b/.test(p)) return 4;
  if (/^(CF-|RCF|LCF|SS)/.test(p)) return 4.8;
  if (/^(F|CF|ST|S|RF|LF|RW|LW)\b/.test(p) || (p === 'M' && place >= 9)) return 5;
  return 3;
}

function flank(position: string): number {
  const p = position.toUpperCase();
  if (/-L$/.test(p) || /^LC/.test(p)) return -1;
  if (/-R$/.test(p) || /^RC/.test(p)) return 1;
  if (/^L/.test(p)) return -2;
  if (/^R/.test(p)) return 2;
  return 0;
}

export function arrangeLines(
  starters: { player: CenterPlayer; place: number }[],
  formation: string
): CenterPlayer[][] {
  const sorted = starters
    .map((s) => ({ ...s, d: depth(s.player.position, s.place), f: flank(s.player.position) }))
    .sort((a, b) => a.d - b.d || a.place - b.place);
  const sizes = formation.split('-').map(Number).filter((n) => n > 0);
  const byFormation =
    sorted.length === 11 && sorted[0].d === 0 && sorted[1].d > 0 && sizes.reduce((s, n) => s + n, 0) === 10;
  const lines: (typeof sorted)[] = [];
  if (byFormation) {
    let from = 1;
    lines.push([sorted[0]]);
    for (const size of sizes) { lines.push(sorted.slice(from, from + size)); from += size; }
  } else {
    for (const s of sorted) {
      const last = lines[lines.length - 1];
      if (last && Math.round(last[0].d) === Math.round(s.d) && last.length < 5) last.push(s);
      else lines.push([s]);
    }
  }
  return lines.map((line) => [...line].sort((a, b) => a.f - b.f).map((s) => s.player));
}

function numbers(stats: any[]): PlayerNumbers | null {
  if (!stats.length) return null;
  const get = (name: string) => Number(stats.find((s) => s?.name === name)?.value) || 0;
  return {
    goals: get('totalGoals'), assists: get('goalAssists'), shots: get('totalShots'), onTarget: get('shotsOnTarget'),
    foulsMade: get('foulsCommitted'), foulsWon: get('foulsSuffered'), offsides: get('offsides'),
    yellow: get('yellowCards'), red: get('redCards'), saves: get('saves'), conceded: get('goalsConceded')
  };
}

function parseTeam(roster: any): CenterTeam | null {
  const all = list(roster?.roster).filter((p) => p?.athlete?.displayName).map((p) => ({
    place: Number(p.formationPlace) || 99,
    player: {
      id: text(p.athlete.id),
      name: text(p.athlete.displayName),
      shortName: text(p.athlete.lastName || p.athlete.shortName || p.athlete.displayName),
      number: text(p.jersey),
      position: text(p.position?.abbreviation),
      starter: p.starter === true,
      cameOn: p.subbedIn === true,
      wentOff: p.subbedOut === true,
      stats: numbers(list(p.stats))
    } as CenterPlayer
  }));
  // Dos «Costa» en el mismo equipo se distinguen por la inicial.
  const surnames = all.map((p) => p.player.shortName);
  for (const { player } of all) {
    if (surnames.filter((n) => n === player.shortName).length > 1 && player.name !== player.shortName) {
      player.shortName = `${player.name[0]}. ${player.shortName}`;
    }
  }
  const starters = all.filter((p) => p.player.starter);
  if (starters.length < 7) return null;
  const formation = text(roster?.formation);
  return { formation, lines: arrangeLines(starters, formation), bench: all.filter((p) => !p.player.starter).map((p) => p.player) };
}

const TEAM_STATS: [string, string, string][] = [
  ['possessionPct', 'Posesión', '%'],
  ['totalShots', 'Remates', ''],
  ['shotsOnTarget', 'Remates al arco', ''],
  ['wonCorners', 'Córners', ''],
  ['foulsCommitted', 'Faltas', ''],
  ['offsides', 'Fueras de lugar', ''],
  ['saves', 'Atajadas', ''],
  ['accuratePasses', 'Pases acertados', '']
];

export function parseMatchCenter(data: any): MatchCenter {
  const comp = data?.header?.competitions?.[0];
  const competitor = (side: Side) => list(comp?.competitors).find((c) => c?.homeAway === side);
  const ids = { home: text(competitor('home')?.id), away: text(competitor('away')?.id) };
  const names = { home: text(competitor('home')?.team?.displayName), away: text(competitor('away')?.team?.displayName) };
  const rosterOf = (side: Side) => list(data?.rosters).find((r) => r?.homeAway === side);
  const rosterNames = {
    home: new Set(list(rosterOf('home')?.roster).map((p) => text(p?.athlete?.displayName))),
    away: new Set(list(rosterOf('away')?.roster).map((p) => text(p?.athlete?.displayName)))
  };
  const sideOf = (play: any, kind: PlayKind): Side | null => {
    const id = text(play?.team?.id);
    const name = text(play?.team?.displayName);
    for (const side of ['home', 'away'] as const) {
      if ((id && id === ids[side]) || (name && same(name, names[side]))) return side;
    }
    const player = text(play?.participants?.[0]?.athlete?.displayName);
    // En un autogol el jugador es del rival: su nombre no sirve para saber a quién se le suma.
    if (!player || kind === 'own-goal') return null;
    const inHome = rosterNames.home.has(player);
    return inHome === rosterNames.away.has(player) ? null : inHome ? 'home' : 'away';
  };

  const commentary = list(data?.commentary).filter((c) => c?.play).map((c) => c.play);
  const seen = new Set<string>();
  const plays: MatchPlay[] = [];
  for (const play of commentary.length ? commentary : list(data?.keyEvents)) {
    const kind = kindOf(text(play?.type?.type).toLowerCase());
    const id = text(play?.id);
    if (!kind || play?.shootout === true || (id && seen.has(id))) continue;
    seen.add(id);
    const side = sideOf(play, kind);
    const people = list(play?.participants).map((p) => text(p?.athlete?.displayName));
    // En los fueras de lugar ESPN pone primero a quien dio el pase; el nombre correcto está en el texto.
    const caught = kind === 'offside' ? text(play?.text).match(/^Offside, [^.]+\. (.+?) is caught offside/)?.[1] : undefined;
    plays.push({
      id: id || `p${plays.length}`,
      kind,
      side,
      clock: text(play?.clock?.displayValue),
      player: (kind === 'offside' ? caught : people[0]) || undefined,
      other: (kind === 'offside' ? undefined : people[1]) || undefined,
      at: side ? toField(side, play?.fieldPositionX, play?.fieldPositionY) : undefined,
      to: side && kind !== 'offside' ? toField(side, play?.fieldPosition2X, play?.fieldPosition2Y) : undefined
    });
  }

  const boxOf = (side: Side) => list(list(data?.boxscore?.teams).find((t) => t?.homeAway === side)?.statistics);
  const box = { home: boxOf('home'), away: boxOf('away') };
  const boxValue = (side: Side, name: string): number | null => {
    const value = parseFloat(text(box[side].find((s) => s?.name === name)?.displayValue));
    return Number.isFinite(value) ? value : null;
  };
  const stats: MatchCenter['stats'] = [];
  for (const [key, label, unit] of TEAM_STATS) {
    const h = boxValue('home', key);
    const a = boxValue('away', key);
    if (h !== null && a !== null && h + a > 0) stats.push([label, h, a, unit]);
  }
  const card = (side: Side) => ({ yellow: boxValue(side, 'yellowCards'), red: boxValue(side, 'redCards') });
  const cards = { home: card('home'), away: card('away') };

  const home = parseTeam(rosterOf('home'));
  const away = parseTeam(rosterOf('away'));
  const kicks = (side: Side): PenaltyKick[] =>
    list(list(data?.shootout).find((t) => text(t?.id) === ids[side])?.shots)
      .map((s) => ({ player: text(s?.player), scored: s?.didScore === true }));
  const shootout = { home: kicks('home'), away: kicks('away') };
  const state = text(comp?.status?.type?.state);

  return {
    state: state === 'in' || state === 'post' ? state : 'pre',
    plays,
    hasLocations: plays.some((p) => p.at),
    teams: home && away ? { home, away } : null,
    stats,
    cards: cards.home.yellow !== null && cards.away.yellow !== null
      ? {
          home: { yellow: cards.home.yellow, red: cards.home.red || 0 },
          away: { yellow: cards.away.yellow, red: cards.away.red || 0 }
        }
      : null,
    shootout: shootout.home.length + shootout.away.length ? shootout : null
  };
}

/** Números de temporada del jugador, un renglón por torneo. */
export function parsePlayerSeason(data: any): SeasonRow[] {
  const names = list(data?.statistics?.names).map(text);
  const teams = list(list(data?.statistics?.filters).find((f) => f?.name === 'team')?.options);
  return list(data?.statistics?.splits)
    .map((s) => ({
      competition: text(s?.displayName),
      team: text(teams.find((t) => text(t?.value) === text(s?.teamId))?.displayValue),
      values: Object.fromEntries(names.map((n, i) => [n, Number(list(s?.stats)[i])]).filter(([, v]) => Number.isFinite(v)))
    }))
    .filter((r) => r.competition && Object.values(r.values).some((v) => (v as number) > 0));
}

const who = (name: string | undefined, fallback: string) => name || fallback;

/** Frase corta en español para una jugada. */
export function describePlay(p: MatchPlay): { title: string; detail?: string } {
  const by = (title: string) => (p.player ? `${title} de ${p.player}` : title);
  const pass = p.other ? `Pase de ${p.other}` : undefined;
  switch (p.kind) {
    case 'goal': return { title: by('Gol'), detail: p.other ? `Asistencia de ${p.other}` : undefined };
    case 'own-goal': return { title: by('Autogol') };
    case 'penalty-goal': return { title: by('Gol de penal') };
    case 'penalty-miss': return { title: by('Penal fallado') };
    case 'on-target': return { title: by('Remate al arco'), detail: pass };
    case 'off-target': return { title: by('Remate desviado'), detail: pass };
    case 'blocked': return { title: by('Remate bloqueado'), detail: pass };
    case 'woodwork': return { title: by('Remate al palo'), detail: pass };
    case 'corner': return { title: 'Tiro de esquina' };
    case 'foul': return { title: by('Falta'), detail: p.other ? `Sobre ${p.other}` : undefined };
    case 'handball': return { title: by('Mano') };
    case 'offside': return { title: by('Fuera de lugar') };
    case 'yellow': return { title: who(p.player, 'Tarjeta amarilla'), detail: p.player ? 'Tarjeta amarilla' : undefined };
    case 'red': return { title: who(p.player, 'Tarjeta roja'), detail: p.player ? 'Tarjeta roja' : undefined };
    case 'sub': return { title: p.player ? `Entra ${p.player}` : 'Cambio', detail: p.other ? `Sale ${p.other}` : undefined };
    case 'var': return { title: 'Jugada revisada por el VAR' };
  }
}

const POSITIONS: [RegExp, string][] = [
  [/^GK?$/, 'Arquero'],
  [/^(RB|RWB)/, 'Lateral derecho'],
  [/^(LB|LWB)/, 'Lateral izquierdo'],
  [/^(CD|CB|RCB|LCB)/, 'Defensa central'],
  [/^D/, 'Defensa'],
  [/^(SW|CDM)/, 'Volante de marca'],
  [/^(AM|CAM)/, 'Volante ofensivo'],
  [/^RM/, 'Volante derecho'],
  [/^LM/, 'Volante izquierdo'],
  [/^(CM|M)/, 'Volante'],
  [/^(CF|F|RF|LF|RCF|LCF|ST|S$|RW|LW|SS)/, 'Delantero']
];

export function positionName(position: string): string {
  const p = position.toUpperCase();
  if (p === 'DM') return 'Volante de marca';
  return POSITIONS.find(([re]) => re.test(p))?.[1] || '';
}
