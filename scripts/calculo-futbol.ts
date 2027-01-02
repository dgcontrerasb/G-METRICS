/**
 * Revisa el cálculo de fútbol con partidos reales de ESPN (gratis, sin clave).
 *   npx tsx scripts/calculo-futbol.ts            descarga lo que falte, ajusta y prueba con el último mes
 *   npx tsx scripts/calculo-futbol.ts semilla    además escribe src/data/soccerHistory.json
 * El ajuste solo mira partidos anteriores al mes de prueba. Los valores nuevos se copian a mano en FIT (soccerModel.ts).
 */
import fs from 'node:fs';
import path from 'node:path';
import type { MatchFixture } from '../src/types';
import { playedMatch } from '../src/services/soccerHistory';
import { addMatch, basisOf, emptyHistory, FIT, recommend, soccerChances, type PlayedMatch, type SoccerBasis } from '../src/services/soccerModel';

const DIR = path.resolve('.cache/calculo-futbol');
const DAY = 86_400_000;
const START = '2026-07-15';
const WARM_UP = Date.parse('2026-10-01');
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
/* eslint-disable @typescript-eslint/no-explicit-any */
const read = <T,>(file: string, other: T): T => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : other);

async function loadMatches(): Promise<(PlayedMatch & { id: string })[]> {
  fs.mkdirSync(path.join(DIR, 'dias'), { recursive: true });
  const days: string[] = [];
  for (let t = Date.parse(START); t < Date.now() - 1.5 * DAY; t += DAY) days.push(iso(t));
  const missing = days.filter((d) => !fs.existsSync(path.join(DIR, 'dias', `${d.replace(/-/g, '')}.json`)));
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let d = missing.shift(); d; d = missing.shift()) {
      const day = d.replace(/-/g, '');
      const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${day}&limit=500`);
      if (!res.ok) throw new Error(`ESPN ${d}: ${res.status}`);
      const events = ((await res.json()).events || []).map((ev: any) => ({ id: String(ev.id), played: playedMatch(ev) })).filter((x: any) => x.played);
      fs.writeFileSync(path.join(DIR, 'dias', `${day}.json`), JSON.stringify(events));
    }
  }));
  const all = new Map<string, PlayedMatch & { id: string }>();
  for (const d of days) for (const x of read<any[]>(path.join(DIR, 'dias', `${d.replace(/-/g, '')}.json`), [])) {
    const played: PlayedMatch | null = x.played || fromFirstDownload(x);
    if (played) all.set(x.id, { ...played, id: x.id });
  }
  return [...all.values()].sort((a, b) => a.t - b.t);
}

/** Formato de la primera descarga, más resumido que el de ESPN. */
const fromFirstDownload = (e: any): PlayedMatch | null => {
  if (e.state !== 'STATUS_FULL_TIME' || !e.home?.id || !e.away?.id || /friendl/i.test(e.slug || '') || !Number.isFinite(e.home.score) || !Number.isFinite(e.away.score)) return null;
  const corners = e.home.stats.wonCorners + e.away.stats.wonCorners;
  const stats = corners > 0;
  return { t: Date.parse(e.date), league: e.lg, home: e.home.id, away: e.away.id, goals: [e.home.score, e.away.score], corners: stats ? corners : null, cards: stats ? e.cards : null };
};

const decimal = (american: number) => (american > 0 ? 1 + american / 100 : 1 + 100 / -american);
function oddsFrom(items: any[] | undefined): MatchFixture['externalOdds'] {
  const o = items?.find((x) => x.provider?.id === '100');
  const [h, a] = [o?.homeTeamOdds?.close?.moneyLine?.decimal, o?.awayTeamOdds?.close?.moneyLine?.decimal];
  if (!h || !a || !o.drawOdds?.moneyLine || !o.overOdds || !o.underOdds) return undefined;
  return { homeOdds: h, awayOdds: a, drawOdds: decimal(o.drawOdds.moneyLine), overUnder: o.overUnder, overOdds: decimal(o.overOdds), underOdds: decimal(o.underOdds) };
}

type Row = { m: PlayedMatch; raw: SoccerBasis; odds: MatchFixture['externalOdds'] };
const settle = (key: string, line: number | null, { goals: [h, a], corners, cards }: PlayedMatch): boolean | null => {
  if (key === 'win_home') return h > a;
  if (key === 'win_away') return a > h;
  if (key === 'dc_1x') return h >= a;
  if (key === 'dc_x2') return a >= h;
  if (key.startsWith('btts')) return (h > 0 && a > 0) === (key === 'btts_yes');
  const n = key.startsWith('goals') ? h + a : key.startsWith('corners') ? corners : cards;
  return n === null ? null : key.endsWith('over') ? n > line! : n < line!;
};

/** El historial se recorre una vez sin recortes; aquí se aplican los de FIT. */
function apply(raw: SoccerBasis): SoccerBasis {
  const { goals, corners, cards, league } = raw;
  const keep = (value: number | null, normal: number, k: number) => value && normal * (value / normal) ** k;
  let scaled: SoccerBasis['goals'] = null;
  if (goals) {
    const [x, y] = goals.map((g, i) => Math.log(g / league.goals[i]));
    const [both, gap] = [((x + y) / 2) * FIT.total, ((x - y) / 2) * FIT.diff];
    scaled = [league.goals[0] * Math.exp(both + gap), league.goals[1] * Math.exp(both - gap)];
  }
  return { ...raw, goals: scaled, corners: keep(corners, league.corners, FIT.corners), cards: keep(cards, league.cards, FIT.cards) };
}

const loss = (rows: Row[], ids: string[]) => {
  let [sum, n] = [0, 0];
  for (const { m, raw } of rows) {
    const { chance } = soccerChances(apply(raw), undefined);
    for (const id of ids) {
      const [, key, line] = id.match(/^(.+?)(\d+\.\d)?$/)!;
      const hit = settle(key, line ? Number(line) : null, m);
      if (hit === null) continue;
      sum -= Math.log(Math.max(0.01, hit ? chance[id] : 1 - chance[id]));
      n++;
    }
  }
  return sum / n;
};

function fit(rows: Row[]) {
  const withGoals = rows.filter((r) => r.raw.goals);
  const withStats = rows.filter((r) => r.raw.corners && r.m.corners !== null);
  const plan: [keyof typeof FIT, number[], Row[], string[]][] = [
    ['total', [0, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1], withGoals, ['goals_over1.5', 'goals_over2.5', 'goals_over3.5']],
    ['diff', [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.5], withGoals, ['win_home', 'win_away', 'dc_1x', 'dc_x2']],
    ['league', [0, 0.25, 0.5, 0.75, 1], withGoals, ['win_home', 'win_away', 'dc_1x', 'dc_x2']],
    ['diff', [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3], withGoals, ['win_home', 'win_away', 'dc_1x', 'dc_x2']],
    ['corners', [0, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1], withStats, ['corners_over7.5', 'corners_over8.5', 'corners_over9.5', 'corners_over10.5']],
    ['cornersSpread', [15, 25, 40, 80, 200], withStats, ['corners_over7.5', 'corners_over10.5']],
    ['cards', [0.4, 0.6, 0.7, 0.8, 0.9, 1, 1.2], withStats, ['cards_over3.5', 'cards_over4.5']],
    ['cardsSpread', [8, 12, 18, 25, 50, 200], withStats, ['cards_over3.5', 'cards_over4.5']]
  ];
  for (const [name, values, list, ids] of plan) {
    const scores = values.map((v) => { FIT[name] = v; return loss(list, ids); });
    FIT[name] = values[scores.indexOf(Math.min(...scores))];
  }
}

const TOPIC = (key: string) => key.startsWith('dc') ? 'Gana o empata' : key.startsWith('win') ? 'Ganador' : key.startsWith('btts') ? 'Ambos marcan' : key.startsWith('goals') ? 'Goles' : key.startsWith('corners') ? 'Córners' : 'Tarjetas';
function report(title: string, rows: Row[], useOdds: boolean) {
  const picks = rows.flatMap(({ m, raw, odds }) => {
    const basis = apply(raw);
    const pick = recommend(soccerChances(basis, useOdds ? odds : undefined), basis);
    const hit = pick && settle(pick.key, pick.line, m);
    return pick && hit !== null ? [{ ...pick, hit }] : [];
  });
  const line = (list: typeof picks) => `${list.length} · acierta ${((list.filter((p) => p.hit).length / list.length) * 100).toFixed(1)} % · decía ${((list.reduce((s, p) => s + p.prob, 0) / list.length) * 100).toFixed(1)} %`;
  console.log(`\n${title}: ${rows.length} partidos, recomendados ${picks.length ? line(picks) : 0}`);
  for (const topic of new Set(picks.map((p) => TOPIC(p.key)))) console.log(`  ${topic.padEnd(14)} ${line(picks.filter((p) => TOPIC(p.key) === topic))}`);
}

const matches = await loadMatches();
const odds = read<Record<string, any[]>>(path.join(DIR, 'cuotas.json'), {});
const used = { ...FIT };
Object.assign(FIT, { diff: 1, total: 1, corners: 1, cards: 1 });
const history = emptyHistory();
const rows: Row[] = [];
for (const m of matches) {
  const raw = m.t >= WARM_UP ? basisOf(history, m.league, m.home, m.away, m.t) : undefined;
  if (raw) rows.push({ m, raw, odds: oddsFrom(odds[m.id]) });
  addMatch(history, m);
}
const cut = matches[matches.length - 1].t - 32 * DAY;
fit(rows.filter((r) => r.m.t < cut));
console.log(`${matches.length} partidos. Ajuste hasta ${iso(cut)}.\nEn uso:   ${JSON.stringify(used)}\nAjustado: ${JSON.stringify(FIT)}`);
const test = rows.filter((r) => r.m.t >= cut);
report('Con cuotas', test.filter((r) => r.odds), true);
report('Los mismos, sin mirar las cuotas', test.filter((r) => r.odds), false);
report('Ligas con estadísticas, sin cuotas', test.filter((r) => r.raw.corners && r.m.corners !== null), false);
report('Ligas menores, solo con goles', test.filter((r) => !r.raw.hasStats && r.raw.goals), false);
report('Ligas menores, también octubre y noviembre', rows.filter((r) => !r.raw.hasStats && r.raw.goals), false);
console.log(`\nSin historial suficiente: ${test.filter((r) => !r.raw.goals).length} de ${test.length}`);

if (process.argv[2] === 'semilla') {
  history.through = iso(Math.floor((Date.now() - 1.5 * DAY) / DAY) * DAY);
  const short = (o: Record<string, number[]>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.map((x) => Number(x.toPrecision(5)))]));
  fs.writeFileSync('src/data/soccerHistory.json', JSON.stringify({ ...history, teams: short(history.teams), leagues: short(history.leagues) }));
  console.log(`Semilla hasta ${history.through}: ${Object.keys(history.teams).length} equipos.`);
}
