// server.ts
import express from "express";
import dotenv from "dotenv";
import path2 from "path";
import fs2 from "fs";
import crypto3 from "node:crypto";

// src/services/matchHistory.ts
var https = (url) => String(url || "").replace(/^http:\/\//i, "https://");
var toScore = (value) => {
  const n = parseInt(String(value?.displayValue ?? value ?? ""), 10);
  return Number.isFinite(n) ? n : null;
};
function extractFootballDataReferee(match) {
  const list2 = Array.isArray(match?.referees) ? match.referees : [];
  const main = list2.find((r) => String(r?.type || "").toUpperCase() === "REFEREE") || list2[0];
  const name = String(main?.name || "").trim();
  return name || void 0;
}
function rewindTeamContext(form, record, goalsFor, goalsAgainst) {
  const rawForm = typeof form === "string" ? form : void 0;
  const rawRecord = typeof record === "string" ? record : void 0;
  const gf = toScore(goalsFor);
  const ga = toScore(goalsAgainst);
  if (gf === null || ga === null) return { form: rawForm, record: rawRecord };
  const result = gf > ga ? "W" : gf < ga ? "L" : "D";
  if (!rawForm || rawForm[0]?.toUpperCase() !== result) return { form: rawForm, record: rawRecord };
  const parts = rawRecord?.split("-").map((n) => parseInt(n, 10)) || [];
  const index = result === "W" ? 0 : result === "D" ? 1 : 2;
  if (parts.length === 3 && parts.every(Number.isFinite) && parts[index] > 0) {
    parts[index] -= 1;
    return { form: rawForm.slice(1), record: parts.join("-") };
  }
  return { form: rawForm.slice(1), record: rawRecord };
}
function parseEspnMatchHistory(summary, eventId) {
  const header = summary?.header?.competitions?.[0];
  const kickoff = new Date(header?.date || 0).getTime() || Date.now();
  const teamId = (side) => String(header?.competitors?.find((c) => c?.homeAway === side)?.team?.id || "");
  const homeId = teamId("home");
  const awayId = teamId("away");
  const series = (Array.isArray(summary?.seasonseries) ? summary.seasonseries : []).find(
    (s) => s?.type === "head-to-head"
  );
  const headToHead = (Array.isArray(series?.events) ? series.events : []).map((ev) => {
    const home = ev?.competitors?.find((c) => c?.homeAway === "home");
    const away = ev?.competitors?.find((c) => c?.homeAway === "away");
    const homeScore = toScore(home?.score);
    const awayScore = toScore(away?.score);
    const time = new Date(ev?.date || 0).getTime();
    const finished = ev?.statusType?.completed === true || ev?.status === "post";
    if (!home?.team || !away?.team || homeScore === null || awayScore === null) return null;
    if (!finished || String(ev.id) === eventId || !(time < kickoff)) return null;
    const side = (c) => ({
      id: String(c.team.id || ""),
      name: String(c.team.displayName || ""),
      logo: https(c.team.logo || c.team.logos?.[0]?.href)
    });
    return {
      id: String(ev.id),
      date: String(ev.date),
      competition: String(ev.competitionName || ev.leagueName || "").replace(/^\d{4}(-\d{2,4})? /, ""),
      home: side(home),
      away: side(away),
      homeScore,
      awayScore
    };
  }).filter((m) => m !== null).sort((a, b) => b.date.localeCompare(a.date));
  const recentOf = (id) => {
    const group = (Array.isArray(summary?.lastFiveGames) ? summary.lastFiveGames : []).find(
      (g) => String(g?.team?.id) === id
    );
    return (Array.isArray(group?.events) ? group.events : []).map((ev) => {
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
        competition: String(ev.leagueName || ""),
        result: goalsFor > goalsAgainst ? "W" : goalsFor < goalsAgainst ? "L" : "D",
        atHome,
        opponent: String(ev?.opponent?.displayName || ""),
        goalsFor,
        goalsAgainst
      };
    }).filter((m) => m !== null).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  };
  return { homeId, awayId, headToHead, homeRecent: recentOf(homeId), awayRecent: recentOf(awayId) };
}

// src/services/matchCenter.ts
var list = (value) => Array.isArray(value) ? value : [];
var text = (value) => String(value ?? "").trim();
var same = (a, b) => a.toLowerCase() === b.toLowerCase();
var KINDS = {
  "own-goal": "own-goal",
  "penalty---scored": "penalty-goal",
  "penalty---missed": "penalty-miss",
  "penalty---saved": "penalty-miss",
  "shot-on-target": "on-target",
  "shot-off-target": "off-target",
  "shot-blocked": "blocked",
  "shot-hit-woodwork": "woodwork",
  "corner-awarded": "corner",
  foul: "foul",
  handball: "handball",
  offside: "offside",
  "yellow-card": "yellow",
  "red-card": "red",
  substitution: "sub"
};
function kindOf(type) {
  if (type === "goal" || type.startsWith("goal---")) return "goal";
  if (type.startsWith("var---") || type === "deleted-after-review") return "var";
  if (type.includes("second-yellow")) return "red";
  return KINDS[type] || null;
}
function toField(side, x, y) {
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return void 0;
  const u = Math.min(1, Math.max(0, x / 100));
  const v = Math.min(1, Math.max(0, y / 100));
  return side === "home" ? [u, 1 - v] : [1 - u, v];
}
function depth(position, place) {
  const p = position.toUpperCase();
  if (p === "G" || p === "GK") return 0;
  if (/^(CD|CB|RB|LB|RCB|LCB|RWB|LWB|D)\b/.test(p)) return 1;
  if (/^(SW|DM|CDM)\b/.test(p)) return 2;
  if (/^(AM|CAM)\b/.test(p)) return 4;
  if (/^(CF-|RCF|LCF|SS)/.test(p)) return 4.8;
  if (/^(F|CF|ST|S|RF|LF|RW|LW)\b/.test(p) || p === "M" && place >= 9) return 5;
  return 3;
}
function flank(position) {
  const p = position.toUpperCase();
  if (/-L$/.test(p) || /^LC/.test(p)) return -1;
  if (/-R$/.test(p) || /^RC/.test(p)) return 1;
  if (/^L/.test(p)) return -2;
  if (/^R/.test(p)) return 2;
  return 0;
}
function arrangeLines(starters, formation) {
  const sorted = starters.map((s) => ({ ...s, d: depth(s.player.position, s.place), f: flank(s.player.position) })).sort((a, b) => a.d - b.d || a.place - b.place);
  const sizes = formation.split("-").map(Number).filter((n) => n > 0);
  const byFormation = sorted.length === 11 && sorted[0].d === 0 && sorted[1].d > 0 && sizes.reduce((s, n) => s + n, 0) === 10;
  const lines = [];
  if (byFormation) {
    let from = 1;
    lines.push([sorted[0]]);
    for (const size of sizes) {
      lines.push(sorted.slice(from, from + size));
      from += size;
    }
  } else {
    for (const s of sorted) {
      const last = lines[lines.length - 1];
      if (last && Math.round(last[0].d) === Math.round(s.d) && last.length < 5) last.push(s);
      else lines.push([s]);
    }
  }
  return lines.map((line) => [...line].sort((a, b) => a.f - b.f).map((s) => s.player));
}
function numbers(stats) {
  if (!stats.length) return null;
  const get = (name) => Number(stats.find((s) => s?.name === name)?.value) || 0;
  return {
    goals: get("totalGoals"),
    assists: get("goalAssists"),
    shots: get("totalShots"),
    onTarget: get("shotsOnTarget"),
    foulsMade: get("foulsCommitted"),
    foulsWon: get("foulsSuffered"),
    offsides: get("offsides"),
    yellow: get("yellowCards"),
    red: get("redCards"),
    saves: get("saves"),
    conceded: get("goalsConceded")
  };
}
function parseTeam(roster) {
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
    }
  }));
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
var TEAM_STATS = [
  ["possessionPct", "Posesi\xF3n", "%"],
  ["totalShots", "Remates", ""],
  ["shotsOnTarget", "Remates al arco", ""],
  ["wonCorners", "C\xF3rners", ""],
  ["foulsCommitted", "Faltas", ""],
  ["offsides", "Fueras de lugar", ""],
  ["saves", "Atajadas", ""],
  ["accuratePasses", "Pases acertados", ""]
];
function parseMatchCenter(data) {
  const comp = data?.header?.competitions?.[0];
  const competitor = (side) => list(comp?.competitors).find((c) => c?.homeAway === side);
  const ids = { home: text(competitor("home")?.id), away: text(competitor("away")?.id) };
  const names = { home: text(competitor("home")?.team?.displayName), away: text(competitor("away")?.team?.displayName) };
  const rosterOf = (side) => list(data?.rosters).find((r) => r?.homeAway === side);
  const rosterNames = {
    home: new Set(list(rosterOf("home")?.roster).map((p) => text(p?.athlete?.displayName))),
    away: new Set(list(rosterOf("away")?.roster).map((p) => text(p?.athlete?.displayName)))
  };
  const sideOf = (play, kind) => {
    const id = text(play?.team?.id);
    const name = text(play?.team?.displayName);
    for (const side of ["home", "away"]) {
      if (id && id === ids[side] || name && same(name, names[side])) return side;
    }
    const player = text(play?.participants?.[0]?.athlete?.displayName);
    if (!player || kind === "own-goal") return null;
    const inHome = rosterNames.home.has(player);
    return inHome === rosterNames.away.has(player) ? null : inHome ? "home" : "away";
  };
  const commentary = list(data?.commentary).filter((c) => c?.play).map((c) => c.play);
  const seen = /* @__PURE__ */ new Set();
  const plays = [];
  for (const play of commentary.length ? commentary : list(data?.keyEvents)) {
    const kind = kindOf(text(play?.type?.type).toLowerCase());
    const id = text(play?.id);
    if (!kind || play?.shootout === true || id && seen.has(id)) continue;
    seen.add(id);
    const side = sideOf(play, kind);
    const people = list(play?.participants).map((p) => text(p?.athlete?.displayName));
    const caught = kind === "offside" ? text(play?.text).match(/^Offside, [^.]+\. (.+?) is caught offside/)?.[1] : void 0;
    plays.push({
      id: id || `p${plays.length}`,
      kind,
      side,
      clock: text(play?.clock?.displayValue),
      player: (kind === "offside" ? caught : people[0]) || void 0,
      other: (kind === "offside" ? void 0 : people[1]) || void 0,
      at: side ? toField(side, play?.fieldPositionX, play?.fieldPositionY) : void 0,
      to: side && kind !== "offside" ? toField(side, play?.fieldPosition2X, play?.fieldPosition2Y) : void 0
    });
  }
  const boxOf = (side) => list(list(data?.boxscore?.teams).find((t) => t?.homeAway === side)?.statistics);
  const box = { home: boxOf("home"), away: boxOf("away") };
  const boxValue = (side, name) => {
    const value = parseFloat(text(box[side].find((s) => s?.name === name)?.displayValue));
    return Number.isFinite(value) ? value : null;
  };
  const stats = [];
  for (const [key, label, unit] of TEAM_STATS) {
    const h = boxValue("home", key);
    const a = boxValue("away", key);
    if (h !== null && a !== null && h + a > 0) stats.push([label, h, a, unit]);
  }
  const card = (side) => ({ yellow: boxValue(side, "yellowCards"), red: boxValue(side, "redCards") });
  const cards = { home: card("home"), away: card("away") };
  const home = parseTeam(rosterOf("home"));
  const away = parseTeam(rosterOf("away"));
  const kicks = (side) => list(list(data?.shootout).find((t) => text(t?.id) === ids[side])?.shots).map((s) => ({ player: text(s?.player), scored: s?.didScore === true }));
  const shootout = { home: kicks("home"), away: kicks("away") };
  const state = text(comp?.status?.type?.state);
  return {
    state: state === "in" || state === "post" ? state : "pre",
    plays,
    hasLocations: plays.some((p) => p.at),
    teams: home && away ? { home, away } : null,
    stats,
    cards: cards.home.yellow !== null && cards.away.yellow !== null ? {
      home: { yellow: cards.home.yellow, red: cards.home.red || 0 },
      away: { yellow: cards.away.yellow, red: cards.away.red || 0 }
    } : null,
    shootout: shootout.home.length + shootout.away.length ? shootout : null
  };
}
function parsePlayerSeason(data) {
  const names = list(data?.statistics?.names).map(text);
  const teams = list(list(data?.statistics?.filters).find((f) => f?.name === "team")?.options);
  return list(data?.statistics?.splits).map((s) => ({
    competition: text(s?.displayName),
    team: text(teams.find((t) => text(t?.value) === text(s?.teamId))?.displayValue),
    values: Object.fromEntries(names.map((n, i) => [n, Number(list(s?.stats)[i])]).filter(([, v]) => Number.isFinite(v)))
  })).filter((r) => r.competition && Object.values(r.values).some((v) => v > 0));
}

// src/services/leagueLogos.ts
var LOGOS = {
  606: 4,
  620: 1949,
  630: 85,
  640: 86,
  650: 1543,
  660: 1944,
  670: 1813,
  680: 1592,
  700: 23,
  710: 9,
  715: 14,
  720: 10,
  725: 11,
  730: 12,
  735: 45,
  740: 15,
  745: 1,
  750: 2199,
  760: 22,
  770: 19,
  775: 2,
  776: 2310,
  780: 83,
  781: 74,
  783: 58,
  786: 67,
  787: 65,
  788: 64,
  789: 62,
  790: 63,
  792: 66,
  795: 60,
  2265: 2265,
  2272: 2272,
  2391: 2391,
  2395: 2395,
  2466: 2243,
  3901: 6,
  3902: 2200,
  3903: 2294,
  3904: 2308,
  3906: 1308,
  3907: 5,
  3908: 76,
  3914: 24,
  3915: 25,
  3916: 26,
  3918: 40,
  3920: 41,
  3921: 107,
  3922: 53,
  3923: 70,
  3924: 71,
  3925: 84,
  3926: 96,
  3927: 97,
  3928: 2248,
  3931: 99,
  3932: 2306,
  3933: 105,
  3934: 1892,
  3939: 106,
  3943: 2244,
  3945: 16,
  3946: 18,
  3947: 56,
  3949: 1947,
  3951: 80,
  3952: 182,
  3954: 2061,
  3955: 98,
  3956: 2192,
  3957: 2196,
  4002: 2292,
  4004: 59,
  4005: 2245,
  4007: 2299,
  5337: 69,
  5454: 1208,
  5462: 1272,
  5501: 1932,
  5662: 2246,
  5672: 2261,
  5693: 2284,
  5694: 2285,
  5697: 2288,
  5698: 2297,
  5699: 2298,
  8097: 2314,
  8102: 431,
  8107: 2320,
  8207: 2322,
  8301: 2323,
  8306: 528,
  8312: 2331,
  8313: 2332,
  8316: 2334,
  8333: 2335,
  8346: 2343,
  8376: 2350,
  10872: 2360,
  17915: 2381,
  18481: 42,
  18969: 18969,
  18992: 2402,
  19264: 2407,
  19267: 2406,
  19425: 2410,
  19483: 2408,
  19727: 19727,
  19868: 2445,
  19915: 2452,
  19945: 2453,
  20219: 2243,
  20296: 20296,
  21231: 2488
};
function espnLeagueLogo(espnLeagueId) {
  const image = LOGOS[espnLeagueId];
  return image ? `https://a.espncdn.com/i/leaguelogos/soccer/500/${image}.png` : void 0;
}

// server.ts
import { fileURLToPath } from "url";
import webpush from "web-push";

// src/services/math/pickPricing.ts
var KELLY_FRACTION = 0.25;
var MAX_KELLY_PCT = 5;
var BASKETBALL_MARGIN_SD = 12.5;
function isRealOdd(odd) {
  return typeof odd === "number" && Number.isFinite(odd) && odd > 1.01 && odd <= 100;
}
function priceSelection(probabilityPct, realOdd) {
  const p = Math.max(0.01, Math.min(0.99, probabilityPct / 100));
  const fairMinOdd = Number((1 / p).toFixed(2));
  if (!isRealOdd(realOdd)) {
    return { fairMinOdd, odd: fairMinOdd, hasRealOdds: false, valueEdgePct: 0, kellyStakePct: 0 };
  }
  const edge = p * realOdd - 1;
  const kelly = edge / (realOdd - 1) * KELLY_FRACTION * 100;
  return {
    fairMinOdd,
    odd: Number(realOdd.toFixed(2)),
    hasRealOdds: true,
    valueEdgePct: Number((edge * 100).toFixed(1)),
    kellyStakePct: Number(Math.max(0, Math.min(MAX_KELLY_PCT, kelly)).toFixed(1))
  };
}
function parseMarketLine(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : void 0;
  const text2 = String(raw ?? "").trim();
  if (/^(pk|pick|even)$/i.test(text2)) return 0;
  const match = text2.match(/^[ou]?\s*([+-]?\d+(?:\.\d+)?)$/i);
  return match ? parseFloat(match[1]) : void 0;
}
function normalCdf(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const tail = 0.3989423 * Math.exp(-z * z / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - tail : tail;
}
function resolveSpreadPick(homeLine, modelHomeMargin) {
  const expectedHomeMargin = (modelHomeMargin - homeLine) / 2;
  const pHomeCovers = normalCdf((expectedHomeMargin + homeLine) / BASKETBALL_MARGIN_SD) * 100;
  const isEven = Math.abs(pHomeCovers - 50) < 1;
  const pickHome = isEven ? homeLine <= 0 : pHomeCovers > 50;
  return {
    pickHome,
    line: pickHome ? homeLine : homeLine === 0 ? 0 : -homeLine,
    probability: Number((pickHome ? pHomeCovers : 100 - pHomeCovers).toFixed(1))
  };
}
function parseSpreadFromLabel(label) {
  const match = String(label || "").match(/(?:^|\s)([+-]\d+(?:\.\d+)?)(?!\d)/);
  return match ? parseFloat(match[1]) : void 0;
}
function isBttsNoLabel(label) {
  return /\bno\b/i.test(String(label || "").replace(/_/g, " "));
}

// src/services/supabaseServer.ts
import { createClient } from "@supabase/supabase-js";
import crypto2 from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// src/services/parlaySinglesLedger.ts
var UNVERIFIABLE_PARLAY_CATEGORIES = /* @__PURE__ */ new Set([
  "PLAYER_SHOTS_ON_TARGET",
  "NBA_PLAYER_POINTS",
  "NBA_PLAYER_THREES"
]);
var NOISE_TEAM_TOKENS = /* @__PURE__ */ new Set([
  "fc",
  "cf",
  "cd",
  "ca",
  "cs",
  "cp",
  "sc",
  "fk",
  "sk",
  "bk",
  "if",
  "ik",
  "ff",
  "afc",
  "bsc",
  "ksc",
  "tsv",
  "vfb",
  "vfl",
  "sv",
  "rb",
  "ac",
  "as",
  "ss",
  "us",
  "club",
  "deportivo",
  "atletico",
  "sporting",
  "real",
  "de",
  "del",
  "la",
  "las",
  "los",
  "el",
  "the",
  "al",
  "and",
  "y",
  "women",
  "femenil",
  "fem",
  "w",
  "lady",
  "ladies"
]);
var MONTHS_ES_SHORT = [
  "Ene",
  "Feb",
  "Mar",
  "Abr",
  "May",
  "Jun",
  "Jul",
  "Ago",
  "Sep",
  "Oct",
  "Nov",
  "Dic"
];
var MONTHS_ES_FULL = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre"
];
function normalizeMatchId(rawId) {
  if (rawId === void 0 || rawId === null) return "";
  const s = String(rawId).trim();
  if (!s) return "";
  const stripped = s.replace(/^nba-espn-/i, "").replace(/^espn-/i, "").replace(/^soccer-espn-/i, "").trim();
  return stripped;
}
function normalizeTeamCanonical(name) {
  if (!name) return "";
  const clean = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ø/gi, "o").replace(/æ/gi, "ae").replace(/ß/gi, "ss").replace(/[^a-zA-Z0-9\s]/g, " ").toLowerCase().trim();
  const tokens = clean.split(/\s+/).filter((t) => t.length > 0 && !NOISE_TEAM_TOKENS.has(t));
  return tokens.join(" ").trim();
}
function teamsMatch(candidateA, candidateB) {
  const a = normalizeTeamCanonical(candidateA);
  const b = normalizeTeamCanonical(candidateB);
  if (!a || !b) return false;
  if (a === b) return true;
  const tokA = a.split(" ").filter((t) => t.length >= 2);
  const tokB = b.split(" ").filter((t) => t.length >= 2);
  if (tokA.length === 0 || tokB.length === 0) return false;
  if (tokA.length >= 2 && tokB.length >= 2) {
    const lastA = tokA[tokA.length - 1];
    const lastB = tokB[tokB.length - 1];
    if (lastA !== lastB && !a.includes(b) && !b.includes(a)) {
      return false;
    }
  }
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length >= 5 && longer.includes(shorter)) {
    const shortToks = shorter.split(" ");
    const longToks = new Set(longer.split(" "));
    if (shortToks.every((t) => longToks.has(t))) return true;
  }
  return false;
}
function getIsoWeekKey(dateStr) {
  const clean = String(dateStr || "").slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : /* @__PURE__ */ new Date();
  if (isNaN(d.getTime())) return "2026-W01";
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 864e5 + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, "0")}`;
}
function getSpanishWeekLabel(weekKey) {
  const m = String(weekKey || "").match(/^(\d{4})-W(\d{2})$/);
  if (!m) return weekKey;
  const year = Number(m[1]);
  const week = Number(m[2]);
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const mondayW1 = new Date(jan4.getTime() - (jan4Day - 1) * 864e5);
  const monday = new Date(mondayW1.getTime() + (week - 1) * 7 * 864e5);
  const sunday = new Date(monday.getTime() + 6 * 864e5);
  const d1 = monday.getUTCDate();
  const m1 = MONTHS_ES_SHORT[monday.getUTCMonth()] || "";
  const d2 = sunday.getUTCDate();
  const m2 = MONTHS_ES_SHORT[sunday.getUTCMonth()] || "";
  if (m1 === m2) {
    return `Sem ${week} \xB7 ${d1}\u2013${d2} ${m2}`;
  }
  return `Sem ${week} \xB7 ${d1} ${m1}\u2013${d2} ${m2}`;
}
function getSpanishMonthLabelLedger(monthKey) {
  const [y, m] = String(monthKey || "").split("-");
  const idx = Number(m) - 1;
  return `${MONTHS_ES_FULL[idx] || monthKey} ${y || ""}`.trim();
}
function findMatchingFinishedMatch(target, pool) {
  if (!pool || pool.length === 0) return void 0;
  const targetEspn = normalizeMatchId(target.espnEventId);
  const targetFix = normalizeMatchId(target.fixtureId);
  if (targetEspn || targetFix) {
    const byId = pool.find((m) => {
      if (target.sport && m.sport !== target.sport) return false;
      const mId = normalizeMatchId(m.id);
      const mEspn = normalizeMatchId(m.espnEventId);
      return Boolean(
        targetEspn && (mEspn === targetEspn || mId === targetEspn) || targetFix && (mId === targetFix || mEspn === targetFix)
      );
    });
    if (byId) return byId;
  }
  let homeTarget = target.homeTeamName || "";
  let awayTarget = target.awayTeamName || "";
  if ((!homeTarget || !awayTarget) && target.matchName) {
    const parts = target.matchName.split(/\s+vs\.?\s+|\s+v\s+|\s+@\s+/i);
    if (parts.length >= 2) {
      homeTarget = parts[0].trim();
      awayTarget = parts[1].trim();
    }
  }
  if (!homeTarget || !awayTarget) return void 0;
  return pool.find((m) => {
    if (target.sport && m.sport !== target.sport) return false;
    return teamsMatch(homeTarget, m.homeName) && teamsMatch(awayTarget, m.awayName);
  });
}
function isMatchSettlementStale(matchDate, finishedAtMs, nowMs = Date.now()) {
  if (finishedAtMs && isFinite(finishedAtMs) && nowMs - finishedAtMs >= 6 * 36e5) {
    return true;
  }
  if (matchDate && /^\d{4}-\d{2}-\d{2}$/.test(matchDate)) {
    const endOfDayMs = (/* @__PURE__ */ new Date(`${matchDate}T23:59:59-05:00`)).getTime();
    if (isFinite(endOfDayMs) && nowMs - endOfDayMs >= 12 * 36e5) {
      return true;
    }
  }
  return false;
}
function detectSelectedSideFromLabel(label, homeName, awayName, hintHome, hintAway) {
  const low = label.toLowerCase();
  if (/\(1\)/.test(low) || /\blocal\b/.test(low)) return "HOME";
  if (/\(2\)/.test(low) || /\bvisitante\b/.test(low)) return "AWAY";
  const stripped = low.replace(/^(gana|victoria de|empate no válido:|draw no bet:)\s*/i, "").replace(/\s*\((ml|1|2|1x|x2)\)\s*$/i, "").replace(/\s+[+-]\d+(?:\.\d+)?\s*$/i, "").trim();
  const matchesHome = teamsMatch(stripped, homeName) || (hintHome ? teamsMatch(stripped, hintHome) : false);
  const matchesAway = teamsMatch(stripped, awayName) || (hintAway ? teamsMatch(stripped, hintAway) : false);
  if (matchesHome && !matchesAway) return "HOME";
  if (matchesAway && !matchesHome) return "AWAY";
  const normLow = normalizeTeamCanonical(label);
  const normH = normalizeTeamCanonical(homeName);
  const normA = normalizeTeamCanonical(awayName);
  const inH = normH.length >= 4 && normLow.includes(normH);
  const inA = normA.length >= 4 && normLow.includes(normA);
  if (inH && !inA) return "HOME";
  if (inA && !inH) return "AWAY";
  return null;
}
function evaluatePickAgainstFinishedMatch(pick, m, nowMs = Date.now()) {
  if (!m) {
    return { status: "PENDING", actualResult: "" };
  }
  const hg = m.homeScore;
  const ag = m.awayScore;
  const tot = hg + ag;
  const scoreStr = `${hg}-${ag}`;
  const stale = isMatchSettlementStale(pick.matchDate || m.dateStr, m.finishedAtMs, nowMs);
  const cat = String(pick.category || "").toUpperCase();
  const mKey = String(pick.marketKey || "").toUpperCase();
  const low = String(pick.label || "").toLowerCase();
  const win = (cond, detail = scoreStr) => ({
    status: cond ? "WON" : "LOST",
    actualResult: detail
  });
  if (cat === "PLAYER_SHOTS_ON_TARGET" || cat === "NBA_PLAYER_POINTS" || cat === "NBA_PLAYER_THREES" || mKey === "NBA_PLAYER_3PM" || mKey === "NBA_PLAYER_PTS" || cat === "NBA_TOTAL_POINTS" && (low.includes(":") || low.includes("triples"))) {
    return stale ? { status: "VOID", actualResult: "Sin boxscore individual (Nula)" } : { status: "PENDING", actualResult: `${scoreStr} \xB7 Esperando boxscore` };
  }
  if (cat === "NBA_TOTAL_POINTS" || mKey === "NBA_OVER_TOTAL" || mKey === "NBA_UNDER_TOTAL") {
    const lineMatch = low.match(/(\d+(?:\.\d+)?)/);
    const line = lineMatch ? parseFloat(lineMatch[1]) : 0;
    if (line <= 0) return { status: "VOID", actualResult: `L\xEDnea inv\xE1lida (${tot} pts)` };
    const detail = `${scoreStr} (${tot} pts)`;
    if (tot === line) return { status: "VOID", actualResult: `Push exacto \xB7 ${detail}` };
    const isUnder = mKey === "NBA_UNDER_TOTAL" || low.includes("menos") || low.includes("under");
    return win(isUnder ? tot < line : tot > line, detail);
  }
  if (cat === "NBA_MONEYLINE" || mKey === "NBA_ML_HOME" || mKey === "NBA_ML_AWAY") {
    if (hg === ag) return { status: "VOID", actualResult: `Empate ${scoreStr}` };
    if (mKey === "NBA_ML_HOME") return win(hg > ag);
    if (mKey === "NBA_ML_AWAY") return win(ag > hg);
    const side = detectSelectedSideFromLabel(pick.label, m.homeName, m.awayName, pick.homeTeamName, pick.awayTeamName);
    if (side === "HOME") return win(hg > ag);
    if (side === "AWAY") return win(ag > hg);
    return stale ? { status: "VOID", actualResult: `Equipo no resuelto (${scoreStr})` } : { status: "PENDING", actualResult: scoreStr };
  }
  if (cat === "NBA_SPREAD" || mKey === "NBA_SPREAD_PLUS") {
    const sp = parseSpreadFromLabel(pick.label) ?? 0;
    const side = detectSelectedSideFromLabel(pick.label, m.homeName, m.awayName, pick.homeTeamName, pick.awayTeamName);
    if (!side) {
      return stale ? { status: "VOID", actualResult: `Spread no resuelto (${scoreStr})` } : { status: "PENDING", actualResult: scoreStr };
    }
    const diff = side === "HOME" ? hg + sp - ag : ag + sp - hg;
    if (diff === 0) return { status: "VOID", actualResult: `Push exacto (${scoreStr})` };
    return win(diff > 0);
  }
  if (cat === "TOTAL_CORNERS_MATCH" || mKey.startsWith("CORNERS_")) {
    if (m.corners === null || m.corners < 3) {
      return stale ? { status: "VOID", actualResult: "Sin acta de c\xF3rners (Nula)" } : { status: "PENDING", actualResult: `${scoreStr} \xB7 Esperando acta c\xF3rners` };
    }
    const lineMatch = low.match(/(\d+(?:\.\d+)?)/);
    const line = lineMatch ? parseFloat(lineMatch[1]) : 8.5;
    const detail = `${m.corners} c\xF3rners (${scoreStr})`;
    if (m.corners === line) return { status: "VOID", actualResult: `Push \xB7 ${detail}` };
    const isUnder = low.includes("menos") || low.includes("under");
    return win(isUnder ? m.corners < line : m.corners > line, detail);
  }
  if (cat === "TOTAL_CARDS" || mKey.startsWith("CARDS_")) {
    const cards = m.yellowCards !== null ? m.yellowCards + (m.redCards || 0) : null;
    if (!m.hasStatsTelemetry || cards === null || cards < 1) {
      return stale ? { status: "VOID", actualResult: "Sin acta de tarjetas (Nula)" } : { status: "PENDING", actualResult: `${scoreStr} \xB7 Esperando acta tarjetas` };
    }
    const lineMatch = low.match(/(\d+(?:\.\d+)?)/);
    const line = lineMatch ? parseFloat(lineMatch[1]) : 3.5;
    const detail = `${cards} tarjetas (${scoreStr})`;
    if (cards === line) return { status: "VOID", actualResult: `Push \xB7 ${detail}` };
    const isUnder = low.includes("menos") || low.includes("under");
    return win(isUnder ? cards < line : cards > line, detail);
  }
  if (cat === "HALF_WITH_MOST_GOALS" || cat === "HALF_GOALS") {
    if (!m.hasEventsTelemetry || m.secondHalfGoals === null) {
      return stale ? { status: "VOID", actualResult: "Sin desglose de mitades (Nula)" } : { status: "PENDING", actualResult: `${scoreStr} \xB7 Esperando eventos` };
    }
    const detail = `1T:${m.firstHalfGoals ?? 0} / 2T:${m.secondHalfGoals} (${scoreStr})`;
    if (low.includes("0.5")) {
      return win(m.secondHalfGoals > 0, detail);
    }
    const first = m.firstHalfGoals ?? Math.max(0, tot - m.secondHalfGoals);
    if (m.secondHalfGoals === first) {
      return { status: "LOST", actualResult: detail };
    }
    return win(m.secondHalfGoals > first, detail);
  }
  if (cat === "DOUBLE_CHANCE" || mKey === "DOUBLE_CHANCE_1X" || mKey === "DOUBLE_CHANCE_X2") {
    if (mKey === "DOUBLE_CHANCE_1X" || low.includes("1x") || low.includes("local o empate")) {
      return win(hg >= ag);
    }
    if (mKey === "DOUBLE_CHANCE_X2" || low.includes("x2") || low.includes("empate o")) {
      return win(ag >= hg);
    }
    if (low.includes("12") || low.includes("cualquiera gana")) {
      return win(hg !== ag);
    }
    return win(hg >= ag);
  }
  if (cat === "TOTAL_GOALS" || cat === "SAFE_GOALS" || mKey === "OVER_15" || mKey === "OVER_25" || mKey === "UNDER_25" || mKey === "UNDER_35") {
    const detail = `${scoreStr} (${tot} goles)`;
    if (mKey === "OVER_15") return win(tot > 1.5, detail);
    if (mKey === "OVER_25") return win(tot > 2.5, detail);
    if (mKey === "UNDER_25") return win(tot < 2.5, detail);
    if (mKey === "UNDER_35") return win(tot < 3.5, detail);
    const lineMatch = low.match(/(\d+(?:\.\d+)?)/);
    const line = lineMatch ? parseFloat(lineMatch[1]) : 1.5;
    const isUnder = low.includes("menos") || low.includes("under");
    return win(isUnder ? tot < line : tot > line, detail);
  }
  if (cat === "BTTS" || mKey === "BTTS_YES" || mKey === "BTTS_NO") {
    const both = hg > 0 && ag > 0;
    if (mKey === "BTTS_NO" || /:\s*no\b|\bno\b$/i.test(low)) {
      return win(!both);
    }
    return win(both);
  }
  if (cat === "DRAW_NO_BET" || mKey === "DNB_HOME" || mKey === "DNB_AWAY") {
    if (hg === ag) return { status: "VOID", actualResult: `Empate ${scoreStr} (Reembolso)` };
    if (mKey === "DNB_HOME") return win(hg > ag);
    if (mKey === "DNB_AWAY") return win(ag > hg);
    const side = detectSelectedSideFromLabel(pick.label, m.homeName, m.awayName, pick.homeTeamName, pick.awayTeamName);
    if (side === "HOME") return win(hg > ag);
    if (side === "AWAY") return win(ag > hg);
    return stale ? { status: "VOID", actualResult: `Equipo DNB no resuelto (${scoreStr})` } : { status: "PENDING", actualResult: scoreStr };
  }
  if (cat === "1X2" || cat === "ONE_X_TWO" || mKey === "1X2_HOME" || mKey === "1X2_AWAY") {
    if (mKey === "1X2_HOME") return win(hg > ag);
    if (mKey === "1X2_AWAY") return win(ag > hg);
    if (low.includes("empate") || /\(x\)/.test(low)) return win(hg === ag);
    const side = detectSelectedSideFromLabel(pick.label, m.homeName, m.awayName, pick.homeTeamName, pick.awayTeamName);
    if (side === "HOME") return win(hg > ag);
    if (side === "AWAY") return win(ag > hg);
    return stale ? { status: "VOID", actualResult: `Equipo 1X2 no resuelto (${scoreStr})` } : { status: "PENDING", actualResult: scoreStr };
  }
  return stale ? { status: "VOID", actualResult: `Mercado no soportado (${scoreStr})` } : { status: "PENDING", actualResult: scoreStr };
}
function recomputeParlaySlipSettlement(slip, finishedPool, nowMs = Date.now()) {
  let anyChanged = false;
  const updatedLegs = slip.legs.map((leg) => {
    const matched = findMatchingFinishedMatch(
      {
        fixtureId: leg.fixtureId,
        espnEventId: leg.espnEventId,
        matchName: leg.matchName,
        sport: leg.sport
      },
      finishedPool
    );
    if (!matched) {
      return leg;
    }
    const res = evaluatePickAgainstFinishedMatch(
      {
        category: String(leg.category),
        label: leg.label,
        sport: leg.sport || matched.sport,
        matchDate: slip.date
      },
      matched,
      nowMs
    );
    if (leg.legStatus !== res.status || leg.actualResult !== res.actualResult) {
      anyChanged = true;
      return {
        ...leg,
        legStatus: res.status,
        actualResult: res.actualResult
      };
    }
    return leg;
  });
  const hasLost = updatedLegs.some((l) => l.legStatus === "LOST");
  const hasPending = updatedLegs.some((l) => !l.legStatus || l.legStatus === "PENDING");
  const wonLegs = updatedLegs.filter((l) => l.legStatus === "WON");
  const allVoid = updatedLegs.length > 0 && updatedLegs.every((l) => l.legStatus === "VOID");
  let nextStatus = "PENDING";
  let nextEffectiveOdds = slip.totalOdds;
  if (hasLost) {
    nextStatus = "LOST";
    nextEffectiveOdds = slip.totalOdds;
  } else if (hasPending) {
    nextStatus = "PENDING";
    nextEffectiveOdds = slip.totalOdds;
  } else if (allVoid) {
    nextStatus = "VOID";
    nextEffectiveOdds = 1;
  } else {
    nextStatus = "WON";
    nextEffectiveOdds = Number(
      wonLegs.reduce((acc, l) => acc * Math.max(1, l.odds || 1), 1).toFixed(2)
    );
  }
  const nextWeekKey = slip.weekKey || getIsoWeekKey(slip.date);
  if (slip.status !== nextStatus || slip.effectiveOdds !== nextEffectiveOdds || slip.weekKey !== nextWeekKey) {
    anyChanged = true;
  }
  const nextSlip = {
    ...slip,
    weekKey: nextWeekKey,
    legs: updatedLegs,
    status: nextStatus,
    effectiveOdds: nextEffectiveOdds,
    evaluationDate: nextStatus !== "PENDING" ? slip.evaluationDate || new Date(nowMs).toISOString() : void 0
  };
  return { slip: nextSlip, changed: anyChanged };
}
function summarizeGroup(key, label, items) {
  const total = items.length;
  const won = items.filter((i) => i.status === "WON").length;
  const lost = items.filter((i) => i.status === "LOST").length;
  const voidCount = items.filter((i) => i.status === "VOID").length;
  const pending = items.filter((i) => i.status === "PENDING").length;
  const resolved = won + lost;
  const winRate = resolved > 0 ? Number((won / resolved * 100).toFixed(1)) : 0;
  const avgOdds = total > 0 ? Number((items.reduce((s, i) => s + (i.odd || 1), 0) / total).toFixed(2)) : 0;
  let net = 0;
  for (const it of items) {
    if (it.status === "WON") net += Math.max(0, (it.odd || 1) - 1);
    else if (it.status === "LOST") net -= 1;
  }
  const netYieldUnits = Number(net.toFixed(2));
  const yieldPercent = resolved > 0 ? Number((net / resolved * 100).toFixed(1)) : 0;
  return {
    key,
    label,
    total,
    won,
    lost,
    voidCount,
    pending,
    resolved,
    winRate,
    avgOdds,
    netYieldUnits,
    yieldPercent
  };
}
function computeParlayEfficiencyStats(slips) {
  const normalized = (slips || []).map((s) => ({
    slip: s,
    status: s.status || "PENDING",
    odd: s.status === "WON" ? s.effectiveOdds ?? s.totalOdds : s.totalOdds,
    weekKey: s.weekKey || getIsoWeekKey(s.date),
    monthKey: (s.date || "").slice(0, 7) || (/* @__PURE__ */ new Date()).toISOString().slice(0, 7)
  }));
  const overallBase = summarizeGroup("ALL", "Global", normalized);
  const legMarketMap = /* @__PURE__ */ new Map();
  let legTotal = 0;
  let legWon = 0;
  let legLost = 0;
  let legVoid = 0;
  for (const { slip } of normalized) {
    for (const leg of slip.legs || []) {
      const st = leg.legStatus || (slip.status === "WON" ? "WON" : slip.status === "VOID" ? "VOID" : "PENDING");
      legTotal++;
      if (st === "WON") legWon++;
      else if (st === "LOST") legLost++;
      else if (st === "VOID") legVoid++;
      const cat = String(leg.category || "OTHER");
      const arr = legMarketMap.get(cat) || [];
      arr.push({ status: st, odd: leg.odds || 1.3 });
      legMarketMap.set(cat, arr);
    }
  }
  const legResolved = legWon + legLost;
  const legWinRate = legResolved > 0 ? Number((legWon / legResolved * 100).toFixed(1)) : 0;
  const weekMap = /* @__PURE__ */ new Map();
  const monthMap = /* @__PURE__ */ new Map();
  const profileMap = /* @__PURE__ */ new Map();
  for (const item of normalized) {
    weekMap.set(item.weekKey, [...weekMap.get(item.weekKey) || [], item]);
    monthMap.set(item.monthKey, [...monthMap.get(item.monthKey) || [], item]);
    profileMap.set(item.slip.profile, [...profileMap.get(item.slip.profile) || [], item]);
  }
  const byWeek = Array.from(weekMap.entries()).map(([k, arr]) => summarizeGroup(k, getSpanishWeekLabel(k), arr)).sort((a, b) => b.key.localeCompare(a.key));
  const byMonth = Array.from(monthMap.entries()).map(([k, arr]) => summarizeGroup(k, getSpanishMonthLabelLedger(k), arr)).sort((a, b) => b.key.localeCompare(a.key));
  const PROFILE_LABELS = {
    CONSERVATIVE: "Conservador (~2.00)",
    BALANCED: "Equilibrado (~3.00)",
    HIGH_ODDS: "Cuota Alta (~4.80)"
  };
  const byProfile = ["CONSERVATIVE", "BALANCED", "HIGH_ODDS"].map((p) => {
    const row = summarizeGroup(p, PROFILE_LABELS[p] || p, profileMap.get(p) || []);
    return { ...row };
  });
  const byLegMarket = Array.from(legMarketMap.entries()).map(([k, arr]) => summarizeGroup(k, k, arr)).sort((a, b) => b.total - a.total);
  return {
    overall: {
      ...overallBase,
      legTotal,
      legWon,
      legLost,
      legVoid,
      legWinRate
    },
    byWeek,
    byMonth,
    byProfile,
    byLegMarket
  };
}
function computeSinglesEfficiencyStats(singles) {
  const normalized = (singles || []).map((s) => ({
    s,
    status: s.status || "PENDING",
    odd: s.estimatedBookieOdd || 1.4,
    weekKey: s.weekKey || getIsoWeekKey(s.matchDate),
    monthKey: (s.matchDate || "").slice(0, 7) || (/* @__PURE__ */ new Date()).toISOString().slice(0, 7)
  }));
  const overall = summarizeGroup("ALL", "Global Sencillas", normalized);
  const weekMap = /* @__PURE__ */ new Map();
  const monthMap = /* @__PURE__ */ new Map();
  const typeMap = /* @__PURE__ */ new Map();
  const sportMap = /* @__PURE__ */ new Map();
  const marketMap = /* @__PURE__ */ new Map();
  for (const item of normalized) {
    weekMap.set(item.weekKey, [...weekMap.get(item.weekKey) || [], item]);
    monthMap.set(item.monthKey, [...monthMap.get(item.monthKey) || [], item]);
    typeMap.set(item.s.betType, [...typeMap.get(item.s.betType) || [], item]);
    sportMap.set(item.s.sport || "SOCCER", [...sportMap.get(item.s.sport || "SOCCER") || [], item]);
    const mKey = item.s.marketKey || "OTHER";
    marketMap.set(mKey, [...marketMap.get(mKey) || [], item]);
  }
  const byWeek = Array.from(weekMap.entries()).map(([k, arr]) => summarizeGroup(k, getSpanishWeekLabel(k), arr)).sort((a, b) => b.key.localeCompare(a.key));
  const byMonth = Array.from(monthMap.entries()).map(([k, arr]) => summarizeGroup(k, getSpanishMonthLabelLedger(k), arr)).sort((a, b) => b.key.localeCompare(a.key));
  const byType = [
    summarizeGroup("BANKER", "Bankers Seguros", typeMap.get("BANKER") || []),
    summarizeGroup("HIGH_VALUE", "Alta Cuota (+EV)", typeMap.get("HIGH_VALUE") || [])
  ];
  const bySport = [
    summarizeGroup("SOCCER", "F\xFAtbol", sportMap.get("SOCCER") || []),
    summarizeGroup("NBA", "Baloncesto (NBA/NCAA)", sportMap.get("NBA") || [])
  ];
  const byMarket = Array.from(marketMap.entries()).map(([k, arr]) => summarizeGroup(k, k, arr)).sort((a, b) => b.total - a.total);
  return { overall, byWeek, byMonth, byType, bySport, byMarket };
}

// src/services/securityShield.ts
import crypto from "node:crypto";
var IS_PROD_ENV = process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
var JWT_SECRET = (process.env.JWT_SECRET_KEY || "").trim() || (IS_PROD_ENV ? crypto.randomBytes(32).toString("hex") : "DEV_ONLY_LOCAL_JWT_HMAC_KEY");
var SCRYPT_PREFIX = "scrypt$";
var KEY_LEN = 32;
function isHashedPin(stored) {
  return typeof stored === "string" && stored.startsWith(SCRYPT_PREFIX);
}
function hashUserPin(rawPin) {
  const clean = String(rawPin || "").trim();
  if (isHashedPin(clean)) return clean;
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(clean, salt, KEY_LEN).toString("hex");
  return `${SCRYPT_PREFIX}${salt}$${derived}`;
}
function verifyUserPin(inputPin, storedPinOrHash) {
  const cleanInput = String(inputPin || "").trim();
  const stored = String(storedPinOrHash || "").trim();
  if (!cleanInput || !stored) return false;
  if (isHashedPin(stored)) {
    const parts = stored.split("$");
    if (parts.length !== 3) return false;
    const [, salt, storedHex] = parts;
    try {
      const derivedBuf = crypto.scryptSync(cleanInput, salt, KEY_LEN);
      const storedBuf = Buffer.from(storedHex, "hex");
      if (derivedBuf.length !== storedBuf.length) return false;
      return crypto.timingSafeEqual(derivedBuf, storedBuf);
    } catch {
      return false;
    }
  }
  return timingSafeCompare(cleanInput, stored);
}
function timingSafeCompare(a, b) {
  const strA = String(a || "");
  const strB = String(b || "");
  const bufA = Buffer.from(strA, "utf8");
  const bufB = Buffer.from(strB, "utf8");
  if (bufA.length !== bufB.length) {
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}
function base64UrlEncode(input) {
  return Buffer.from(input).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function base64UrlDecode(input) {
  let base64 = input.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4 !== 0) {
    base64 += "=";
  }
  return Buffer.from(base64, "base64").toString("utf8");
}
function createSessionJwt(params) {
  const nowSec = Math.floor(Date.now() / 1e3);
  const ttlSec = (params.ttlDays ?? 30) * 24 * 60 * 60;
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const isVipComputed = params.isVip !== void 0 ? params.isVip : params.role === "admin" || (params.expiresAt ? params.expiresAt > Date.now() : true);
  const payloadObj = {
    sub: params.userId,
    username: params.username,
    role: params.role,
    deviceId: String(params.deviceId || "").trim().toUpperCase(),
    iat: nowSec,
    exp: nowSec + ttlSec,
    isVip: isVipComputed,
    expiresAt: params.expiresAt ?? null,
    authProvider: params.authProvider
  };
  const payload = base64UrlEncode(JSON.stringify(payloadObj));
  const signingInput = `${header}.${payload}`;
  const signature = base64UrlEncode(
    crypto.createHmac("sha256", JWT_SECRET).update(signingInput).digest()
  );
  return `${signingInput}.${signature}`;
}
function verifySessionJwt(token, expectedDeviceId) {
  if (!token || typeof token !== "string") return null;
  const parts = token.trim().split(".");
  if (parts.length !== 3) return null;
  const [header, payload, givenSig] = parts;
  const signingInput = `${header}.${payload}`;
  const expectedSig = base64UrlEncode(
    crypto.createHmac("sha256", JWT_SECRET).update(signingInput).digest()
  );
  if (!timingSafeCompare(givenSig, expectedSig)) {
    return null;
  }
  try {
    const decoded = JSON.parse(base64UrlDecode(payload));
    const nowSec = Math.floor(Date.now() / 1e3);
    if (!decoded.exp || decoded.exp < nowSec) {
      return null;
    }
    if (expectedDeviceId && decoded.role !== "admin") {
      const cleanExpected = expectedDeviceId.trim().toUpperCase();
      if (decoded.deviceId && decoded.deviceId !== cleanExpected) {
        return null;
      }
    }
    return decoded;
  } catch {
    return null;
  }
}
function parseCookies(req) {
  const list2 = {};
  const rc = req.headers?.cookie;
  if (!rc) return list2;
  rc.split(";").forEach((cookie) => {
    const parts = cookie.split("=");
    const key = parts.shift()?.trim();
    if (key) {
      list2[key] = decodeURIComponent(parts.join("="));
    }
  });
  return list2;
}
function setSecureSessionCookie(res, token, req) {
  const isHttps = Boolean(
    req?.secure || req?.headers?.["x-forwarded-proto"] === "https" || process.env.VERCEL && process.env.NODE_ENV === "production" && !req?.headers?.host?.includes("localhost")
  );
  const isLocalhost = Boolean(req?.headers?.host?.includes("localhost") || req?.headers?.host?.includes("127.0.0.1"));
  const secureFlag = isHttps && !isLocalhost ? "; Secure" : "";
  const maxAgeSec = 30 * 24 * 60 * 60;
  res.setHeader(
    "Set-Cookie",
    `gmetrics_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secureFlag}`
  );
}
function clearSecureSessionCookie(res) {
  res.setHeader(
    "Set-Cookie",
    "gmetrics_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT"
  );
}
function extractSessionFromRequest(req) {
  const cookies = parseCookies(req);
  const cookieToken = cookies["gmetrics_session"];
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const token = cookieToken || bearerToken;
  if (!token) return null;
  return verifySessionJwt(token);
}
function calculateSubnetHash(rawIp) {
  const clean = (rawIp || "127.0.0.1").split(",")[0].trim();
  const parts = clean.split(".");
  const subnet = parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}.0` : clean;
  return crypto.createHash("sha256").update(`${subnet}::GMETRICS_FRAUD_SALT_2026_V1`).digest("hex").slice(0, 32);
}
var DANGEROUS_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
function sanitizeText(input, maxLength = 120) {
  if (typeof input !== "string") return "";
  return input.replace(/[\u0000-\u001F\u007F]/g, "").replace(/<\s*\/?\s*script[^>]*>/gi, "").replace(/javascript\s*:/gi, "").replace(/on\w+\s*=/gi, "").replace(/[<>]/g, "").trim().slice(0, maxLength);
}
function sanitizeAlphanumericId(input, maxLength = 32) {
  if (typeof input !== "string") return "";
  return input.replace(/[^a-zA-Z0-9_-]/g, "").trim().slice(0, maxLength);
}
function sanitizePhone(input) {
  if (typeof input !== "string") return "";
  return input.replace(/[^0-9]/g, "").slice(0, 18);
}
function sanitizeDeepPayload(obj) {
  if (obj === null || obj === void 0) return obj;
  if (typeof obj === "string") {
    if (obj.startsWith("data:image/")) {
      return obj;
    }
    return sanitizeText(obj, 1e3);
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeDeepPayload(item));
  }
  if (typeof obj === "object") {
    const cleanObj = {};
    for (const [k, v] of Object.entries(obj)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      cleanObj[k] = sanitizeDeepPayload(v);
    }
    return cleanObj;
  }
  return obj;
}
var dataRateBuckets = /* @__PURE__ */ new Map();
var ipNatRateBuckets = /* @__PURE__ */ new Map();
var authFailuresMap = /* @__PURE__ */ new Map();
var DATA_RATE_WINDOW_MS = 60 * 1e3;
var DATA_RATE_MAX_REQUESTS = 45;
var DATA_RATE_MAX_PER_NAT_IP = 240;
var AUTH_WINDOW_MS = 15 * 60 * 1e3;
var AUTH_MAX_FAILURES = 5;
function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0].trim();
  }
  return req.socket?.remoteAddress || "127.0.0.1";
}
function dataRateLimitMiddleware(req, res, next) {
  const ip = getClientIp(req);
  const rawDeviceId = typeof req.headers["x-device-id"] === "string" ? sanitizeAlphanumericId(req.headers["x-device-id"], 32) : "";
  const bucketKey = rawDeviceId ? `${ip}:${rawDeviceId}` : ip;
  const now = Date.now();
  let bucket = dataRateBuckets.get(bucketKey);
  if (!bucket) {
    bucket = { timestamps: [] };
    dataRateBuckets.set(bucketKey, bucket);
  }
  bucket.timestamps = bucket.timestamps.filter((t) => now - t < DATA_RATE_WINDOW_MS);
  let ipBucket = ipNatRateBuckets.get(ip);
  if (!ipBucket) {
    ipBucket = { timestamps: [] };
    ipNatRateBuckets.set(ip, ipBucket);
  }
  ipBucket.timestamps = ipBucket.timestamps.filter((t) => now - t < DATA_RATE_WINDOW_MS);
  const remainingDevice = Math.max(0, DATA_RATE_MAX_REQUESTS - bucket.timestamps.length);
  const remainingIp = Math.max(0, DATA_RATE_MAX_PER_NAT_IP - ipBucket.timestamps.length);
  const remaining = Math.min(remainingDevice, remainingIp);
  res.setHeader("X-RateLimit-Limit", String(DATA_RATE_MAX_REQUESTS));
  res.setHeader("X-RateLimit-Remaining", String(remaining));
  if (bucket.timestamps.length >= DATA_RATE_MAX_REQUESTS || ipBucket.timestamps.length >= DATA_RATE_MAX_PER_NAT_IP) {
    const oldest = bucket.timestamps[0] || ipBucket.timestamps[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((DATA_RATE_WINDOW_MS - (now - oldest)) / 1e3));
    res.setHeader("Retry-After", String(retryAfterSec));
    res.status(429).json({
      success: false,
      error: "Too Many Requests",
      message: `L\xEDmite de peticiones excedido (m\xE1x. ${DATA_RATE_MAX_REQUESTS}/min por dispositivo, ${DATA_RATE_MAX_PER_NAT_IP}/min por red). Intenta de nuevo en ${retryAfterSec} segundos.`
    });
    return;
  }
  bucket.timestamps.push(now);
  ipBucket.timestamps.push(now);
  next();
}
function checkAuthLockout(req, res) {
  const ip = getClientIp(req);
  const now = Date.now();
  const record = authFailuresMap.get(ip);
  if (!record) return false;
  if (record.lockedUntil > now) {
    const waitMinutes = Math.max(1, Math.ceil((record.lockedUntil - now) / 6e4));
    const waitSeconds = Math.max(1, Math.ceil((record.lockedUntil - now) / 1e3));
    res.setHeader("Retry-After", String(waitSeconds));
    res.status(429).json({
      success: false,
      isValid: false,
      code: "RATE_LIMITED",
      error: "Demasiados intentos fallidos",
      message: `Acceso bloqueado temporalmente por seguridad tras m\xFAltiples intentos fallidos. Intenta de nuevo en ${waitMinutes} min.`
    });
    return true;
  }
  if (now - record.firstFailureAt > AUTH_WINDOW_MS) {
    authFailuresMap.delete(ip);
  }
  return false;
}
async function recordAuthFailure(req) {
  const ip = getClientIp(req);
  const now = Date.now();
  let record = authFailuresMap.get(ip);
  if (!record || now - record.firstFailureAt > AUTH_WINDOW_MS) {
    record = {
      failures: 1,
      firstFailureAt: now,
      lockedUntil: 0
    };
  } else {
    record.failures += 1;
    if (record.failures >= AUTH_MAX_FAILURES) {
      record.lockedUntil = now + AUTH_WINDOW_MS;
    }
  }
  authFailuresMap.set(ip, record);
  const delayMs = Math.min(1800, record.failures * 300);
  await new Promise((resolve) => setTimeout(resolve, delayMs));
}
function clearAuthFailures(req) {
  const ip = getClientIp(req);
  authFailuresMap.delete(ip);
}
var idempotencyStore = /* @__PURE__ */ new Map();
var IDEMPOTENCY_TTL_MS = 5 * 60 * 1e3;
function idempotencyMiddleware(req, res, next) {
  if (req.method !== "POST" && req.method !== "PUT" && req.method !== "DELETE") {
    next();
    return;
  }
  const rawKey = req.headers["idempotency-key"];
  if (!rawKey || typeof rawKey !== "string") {
    next();
    return;
  }
  const cleanKey = `${req.path}:${sanitizeAlphanumericId(rawKey, 64)}`;
  const now = Date.now();
  idempotencyStore.forEach((val, key) => {
    if (now - val.createdAt > IDEMPOTENCY_TTL_MS) {
      idempotencyStore.delete(key);
    }
  });
  const existing = idempotencyStore.get(cleanKey);
  if (existing) {
    res.setHeader("X-Idempotent-Replay", "true");
    res.status(existing.status).json(existing.body);
    return;
  }
  const originalJson = res.json.bind(res);
  res.json = ((body) => {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      idempotencyStore.set(cleanKey, {
        status: res.statusCode,
        body,
        createdAt: Date.now()
      });
    }
    return originalJson(body);
  });
  next();
}
function isAllowedOrigin(origin, requestHost) {
  if (!origin) return true;
  const customAllowed = (process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (customAllowed.includes(origin)) return true;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    const cleanReqHost = (requestHost || "").split(":")[0].toLowerCase();
    const vercelHost = (process.env.VERCEL_URL || "").replace(/^https?:\/\//, "").split(":")[0].toLowerCase();
    if (cleanReqHost && host === cleanReqHost) return true;
    if (vercelHost && host === vercelHost) return true;
    if (host === "sportstats.pro" || host.endsWith(".sportstats.pro")) return true;
    if (host === "g-metrics.vercel.app" || /^g-metrics-[a-z0-9-]+\.vercel\.app$/.test(host)) return true;
    if (!IS_PROD_ENV && (host === "localhost" || host === "127.0.0.1")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
function securityHeadersMiddleware(req, res, next) {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin, req.headers.host)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, x-apisports-key, x-admin-pin, Idempotency-Key, x-device-id"
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  res.setHeader("X-Download-Options", "noopen");
  res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self' https: data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self' https: http: ws: wss: data: blob:; frame-ancestors 'self' https://*.google.com https://*.aistudio.google.com https://*.run.app;"
  );
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  if (req.body && typeof req.body === "object") {
    req.body = sanitizeDeepPayload(req.body);
  }
  next();
}

// src/services/supabaseServer.ts
var supabaseClient = null;
var IS_VERCEL = Boolean(process.env.VERCEL);
var LOCAL_USERS_FILE = IS_VERCEL ? path.resolve("/tmp", "sportstats_users_db.json") : path.resolve(process.cwd(), "sportstats_users_db.json");
var memoryUsersCache = null;
function getLocalUsersDb() {
  if (memoryUsersCache) return memoryUsersCache;
  try {
    if (fs.existsSync(LOCAL_USERS_FILE)) {
      const raw = fs.readFileSync(LOCAL_USERS_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        memoryUsersCache = parsed;
        return parsed;
      }
    }
  } catch {
  }
  memoryUsersCache = [];
  return memoryUsersCache;
}
function saveLocalUsersDb(users) {
  memoryUsersCache = users;
  try {
    fs.writeFileSync(LOCAL_USERS_FILE, JSON.stringify(users, null, 2), "utf8");
  } catch {
  }
}
function normalizeSupabaseUrl(rawUrl) {
  if (!rawUrl || !rawUrl.trim()) return null;
  let clean = rawUrl.trim();
  if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
    clean = `https://${clean}.supabase.co`;
  }
  return clean.replace(/\/$/, "");
}
function getSupabaseClient() {
  if (supabaseClient) return supabaseClient;
  const rawUrl = process.env.SUPABASE_URL?.trim();
  const url = normalizeSupabaseUrl(rawUrl);
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || process.env.SUPABASE_ANON_KEY)?.trim();
  if (url && key) {
    try {
      supabaseClient = createClient(url, key, {
        auth: {
          persistSession: false,
          autoRefreshToken: false
        }
      });
      console.log("[Supabase] Cliente conectado exitosamente a:", url);
    } catch (err) {
      console.error("[Supabase] Error al inicializar cliente:", err);
      supabaseClient = null;
    }
  }
  return supabaseClient;
}
function isSupabaseConfigured() {
  const rawUrl = process.env.SUPABASE_URL?.trim();
  const url = normalizeSupabaseUrl(rawUrl);
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || process.env.SUPABASE_ANON_KEY)?.trim();
  return Boolean(url && key);
}
async function upsertSupabaseAdminConfig(cfg) {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const { error } = await client.from("sportstats_config").upsert({
      id: "main",
      admin_pin: cfg.adminPin,
      admin_whatsapp: cfg.adminWhatsApp,
      support_name: cfg.supportName || null,
      custom_logo_url: cfg.customLogoUrl || null,
      color_theme: cfg.colorTheme || "cyan-emerald",
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    });
    if (error) {
      console.warn("[Supabase Config] Error al guardar configuraci\xF3n:", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[Supabase Config] Excepci\xF3n al guardar:", err);
    return false;
  }
}
async function getSupabaseKvCache(cacheId) {
  const client = getSupabaseClient();
  if (!client || !cacheId || cacheId === "main") return null;
  try {
    const { data, error } = await client.from("sportstats_config").select("custom_logo_url, admin_whatsapp").eq("id", cacheId).maybeSingle();
    if (error || !data || !data.custom_logo_url) return null;
    const parsed = JSON.parse(data.custom_logo_url);
    if (parsed && typeof parsed === "object" && "timestamp" in parsed && "data" in parsed) {
      return parsed;
    }
  } catch {
  }
  return null;
}
async function setSupabaseKvCache(cacheId, payload, timestamp = Date.now()) {
  const client = getSupabaseClient();
  if (!client || !cacheId || cacheId === "main") return false;
  try {
    const serialized = JSON.stringify({ timestamp, data: payload });
    const { error } = await client.from("sportstats_config").upsert({
      id: cacheId,
      admin_pin: "KV_CACHE_LOCK",
      admin_whatsapp: String(timestamp),
      support_name: cacheId,
      custom_logo_url: serialized,
      color_theme: "kv-cache",
      updated_at: new Date(timestamp).toISOString()
    });
    if (cacheId.includes("_schedule_") || cacheId.startsWith("espn_schedule_")) {
      const threeDaysAgoIso = new Date(Date.now() - 3 * 24 * 60 * 60 * 1e3).toISOString();
      client.from("sportstats_config").delete().eq("color_theme", "kv-cache").neq("id", "__server_telemetry_v1__").neq("id", "__deleted_users_v1__").neq("id", "__inactivity_grace_epoch_v1__").neq("id", "__admin_user_feedback_v1__").neq("id", "__gmetrics_smart_parlays_v3__").neq("id", "__gmetrics_singles_history_v1__").neq("id", "__admin_monthly_parlays_v2__").lt("updated_at", threeDaysAgoIso).then(
        () => {
        },
        () => {
        }
      );
    }
    return !error;
  } catch {
    return false;
  }
}
async function upsertSupabaseLicense(record) {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const { error } = await client.from("sportstats_licenses").upsert(
      {
        id: record.id,
        key: record.key,
        device_id: record.deviceId,
        client_note: record.clientNote || null,
        client_name: record.clientName || null,
        plan_type: record.planType,
        plan_label: record.planLabel,
        created_at: record.createdAt,
        expires_at: record.expiresAt,
        last_active_timestamp: record.lastActiveTimestamp || null,
        device_info: record.deviceInfo || null,
        revoked: record.revoked
      },
      { onConflict: "key" }
    );
    if (error) {
      console.warn("[Supabase License] Error al guardar licencia:", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[Supabase License] Excepci\xF3n al guardar:", err);
    return false;
  }
}
async function updateSupabaseLicenseStatus(key, revoked) {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const { error } = await client.from("sportstats_licenses").update({ revoked }).eq("key", key);
    return !error;
  } catch {
    return false;
  }
}
function normalizeUsername(input) {
  return String(input || "").toLowerCase().trim().replace(/[^a-z0-9]/g, "").slice(0, 20);
}
async function loginAppUser(rawUsername, rawPin, deviceId, deviceName, freeAccessMode = false) {
  const rawClean = String(rawUsername || "").toLowerCase().trim();
  const isOwnerEmail = rawClean === "dgcontreras@gmail.com" || rawClean === "dgcontrerasb@gmail.com" || rawClean.startsWith("dgcontreras") || rawClean === "admin" || rawClean === "propietario" || rawClean === "geovanny";
  const isOwnerAdmin = isOwnerEmail || rawClean === "admin";
  const username = isOwnerAdmin ? "admin" : normalizeUsername(rawUsername);
  const pin = String(rawPin || "").trim();
  const cleanDevice = sanitizeText(String(deviceId || ""), 48).toUpperCase();
  const friendlyDevName = sanitizeText(String(deviceName || "Dispositivo Web / M\xF3vil"), 80) || "Dispositivo Web / M\xF3vil";
  if (!isOwnerAdmin && (!username || username.length < 3)) {
    return {
      success: false,
      code: "USER_NOT_FOUND",
      message: "El nombre de usuario debe tener entre 3 y 20 caracteres (solo letras y n\xFAmeros)."
    };
  }
  if (!pin) {
    return {
      success: false,
      code: "INVALID_PIN",
      message: "Por favor ingresa tu PIN de acceso."
    };
  }
  const client = getSupabaseClient();
  const nowMs = Date.now();
  if (isOwnerAdmin) {
    return {
      success: false,
      code: "UNAUTHORIZED",
      message: 'El acceso de Administrador ahora es exclusivo mediante "Continuar con Google".'
    };
  }
  if (client) {
    try {
      const { data, error } = await client.from("sportstats_users").select("*").eq("username", username).maybeSingle();
      if (error) {
        console.warn("[Supabase User Login] Error:", error.message);
      }
      if (data) {
        if (!verifyUserPin(pin, data.pin_hash)) {
          return {
            success: false,
            code: "INVALID_PIN",
            message: "El PIN ingresado no es correcto para este usuario."
          };
        }
        if (!isHashedPin(data.pin_hash)) {
          const upgradedHash = hashUserPin(pin);
          await client.from("sportstats_users").update({ pin_hash: upgradedHash }).eq("id", data.id);
        }
        const isAdmin = data.role === "admin";
        const isExpired = !isAdmin && Boolean(data.expires_at && Number(data.expires_at) < nowMs);
        const isPromoActive = Boolean(freeAccessMode && !isAdmin);
        const isPro = isAdmin || isPromoActive || !isExpired;
        let resolvedPlanLabel = data.plan_label;
        if (isPromoActive && isExpired) {
          resolvedPlanLabel = "Acceso Libre Promocional";
        } else if (!resolvedPlanLabel) {
          resolvedPlanLabel = isPro ? "Pase Activo" : "Plan Vencido";
        }
        if (!isAdmin) {
          const deletedSet = getDeletedUsernamesSet();
          if (deletedSet.has(username) || data.status === "deleted" || data.plan_type === "DELETED" || data.notes === "[DELETED]") {
            return {
              success: false,
              code: "USER_NOT_FOUND",
              message: "Esta cuenta ha sido eliminada por el administrador."
            };
          }
          const graceEpochMs = await getInactivityGraceEpochMs();
          if (isUserInactiveExpired(data, nowMs, graceEpochMs, freeAccessMode)) {
            await purgeInactiveUserById(data.id, data.username);
            return {
              success: false,
              code: "USER_NOT_FOUND",
              message: "Tu cuenta fue eliminada autom\xE1ticamente por m\xE1s de 30 d\xEDas sin conexi\xF3n. Por favor reg\xEDstrate nuevamente."
            };
          }
          if (data.status === "pending") {
            return {
              success: false,
              code: "PENDING_APPROVAL",
              message: "Tu cuenta est\xE1 pendiente de activaci\xF3n por el administrador."
            };
          }
          if (data.status === "suspended") {
            return {
              success: false,
              code: "SUSPENDED",
              message: "Tu cuenta ha sido suspendida. Contacta al administrador."
            };
          }
        }
        if (!data.bound_device_id) {
          await client.from("sportstats_users").update({
            bound_device_id: cleanDevice,
            bound_device_name: friendlyDevName,
            bound_device_updated_at: (/* @__PURE__ */ new Date()).toISOString(),
            last_active_at: nowMs
          }).eq("id", data.id);
          data.bound_device_id = cleanDevice;
          data.bound_device_name = friendlyDevName;
        } else if (data.bound_device_id !== cleanDevice && !isAdmin) {
          return {
            success: false,
            code: "DEVICE_LOCKED",
            boundDeviceName: data.bound_device_name || "Dispositivo Principal",
            message: `Esta cuenta ya est\xE1 vinculada a otro dispositivo (${data.bound_device_name || "dispositivo principal"}). Para cambiar de equipo solicita la desvinculaci\xF3n a tu administrador.`
          };
        } else {
          await client.from("sportstats_users").update({
            last_active_at: nowMs,
            bound_device_name: friendlyDevName
          }).eq("id", data.id);
        }
        const daysRemaining = data.expires_at ? Math.max(0, Math.ceil((data.expires_at - nowMs) / (24 * 60 * 60 * 1e3))) : null;
        const resolvedUser = {
          id: data.id,
          username: data.username,
          email: data.email || null,
          displayName: data.display_name || void 0,
          pin: "[PROTECTED]",
          role: data.role || "client",
          status: isExpired && !isPromoActive ? "expired" : data.status || "active",
          planType: isPromoActive && isExpired ? "FREE_PROMO" : data.plan_type || "30D",
          planLabel: resolvedPlanLabel,
          createdAt: Number(data.created_at || nowMs),
          expiresAt: data.expires_at ? Number(data.expires_at) : null,
          boundDeviceId: data.bound_device_id,
          boundDeviceName: data.bound_device_name,
          boundDeviceUpdatedAt: data.bound_device_updated_at,
          lastActiveAt: nowMs,
          whatsappNumber: data.whatsapp_number,
          notes: data.notes,
          daysRemaining: isPromoActive ? null : daysRemaining,
          isExpired: !isPro,
          isPro,
          authProvider: data.auth_provider || "pin",
          feedbackBonusClaimed: Boolean(data.feedback_bonus_claimed)
        };
        const sessionToken = createSessionJwt({
          userId: resolvedUser.id,
          username: resolvedUser.username,
          role: resolvedUser.role,
          deviceId: cleanDevice,
          ttlDays: 30
        });
        return {
          success: true,
          isPro,
          message: isPro ? "Autenticaci\xF3n exitosa" : "Tu plan de acceso ha vencido. Puedes ver marcadores b\xE1sicos o activar tu plan VIP.",
          sessionToken,
          user: resolvedUser
        };
      }
    } catch (err) {
      console.error("[Supabase User Login Excepci\xF3n]:", err);
    }
  }
  const localUsers = getLocalUsersDb();
  const localUser = localUsers.find((u) => u.username === username);
  if (localUser) {
    if (!verifyUserPin(pin, localUser.pin)) {
      return {
        success: false,
        code: "INVALID_PIN",
        message: "El PIN ingresado no es correcto para este usuario."
      };
    }
    if (!isHashedPin(localUser.pin)) {
      localUser.pin = hashUserPin(pin);
      saveLocalUsersDb(localUsers);
    }
    const isAdmin = localUser.role === "admin";
    if (!isAdmin) {
      if (localUser.status === "pending") {
        return {
          success: false,
          code: "PENDING_APPROVAL",
          message: "Tu cuenta est\xE1 pendiente de activaci\xF3n por el administrador."
        };
      }
      if (localUser.status === "suspended") {
        return {
          success: false,
          code: "SUSPENDED",
          message: "Tu cuenta ha sido suspendida. Contacta al administrador."
        };
      }
      if (localUser.expiresAt && localUser.expiresAt < nowMs) {
        return {
          success: false,
          code: "EXPIRED",
          message: "Tu plan de acceso ha vencido. Contacta al administrador para renovar."
        };
      }
    }
    if (!localUser.boundDeviceId) {
      localUser.boundDeviceId = cleanDevice;
      localUser.boundDeviceName = friendlyDevName;
      localUser.boundDeviceUpdatedAt = (/* @__PURE__ */ new Date()).toISOString();
      localUser.lastActiveAt = nowMs;
      saveLocalUsersDb(localUsers);
    } else if (localUser.boundDeviceId !== cleanDevice && !isAdmin) {
      return {
        success: false,
        code: "DEVICE_LOCKED",
        boundDeviceName: localUser.boundDeviceName || "Dispositivo Principal",
        message: `Esta cuenta ya est\xE1 vinculada a otro dispositivo (${localUser.boundDeviceName || "dispositivo principal"}). Para cambiar de equipo solicita la desvinculaci\xF3n a tu administrador.`
      };
    } else {
      localUser.lastActiveAt = nowMs;
      localUser.boundDeviceName = friendlyDevName;
      saveLocalUsersDb(localUsers);
    }
    const daysRemaining = localUser.expiresAt ? Math.max(0, Math.ceil((localUser.expiresAt - nowMs) / (24 * 60 * 60 * 1e3))) : null;
    const sessionToken = createSessionJwt({
      userId: localUser.id,
      username: localUser.username,
      role: localUser.role,
      deviceId: cleanDevice,
      ttlDays: 30
    });
    return {
      success: true,
      message: "Autenticaci\xF3n exitosa",
      sessionToken,
      user: {
        ...localUser,
        pin: "[PROTECTED]",
        daysRemaining,
        isExpired: localUser.expiresAt ? localUser.expiresAt < nowMs : false
      }
    };
  }
  return {
    success: false,
    code: "USER_NOT_FOUND",
    message: "El usuario no existe o las credenciales no son v\xE1lidas."
  };
}
async function registerAppUserRequest(rawUsername, rawPin, displayName, whatsapp, deviceId, deviceName) {
  const username = normalizeUsername(rawUsername);
  const pin = String(rawPin || "").trim();
  const cleanDeviceId = deviceId ? sanitizeText(String(deviceId), 48).toUpperCase() : null;
  const friendlyDevName = sanitizeText(String(deviceName || "Dispositivo Web / M\xF3vil"), 80) || "Dispositivo Web / M\xF3vil";
  if (!username || username.length < 3) {
    return {
      success: false,
      code: "INVALID_USERNAME",
      message: "El nombre de usuario debe tener entre 3 y 20 caracteres (solo letras de a-z y n\xFAmeros)."
    };
  }
  if (!pin || pin.length < 4) {
    return {
      success: false,
      code: "INVALID_PIN",
      message: "El PIN debe tener al menos 4 d\xEDgitos."
    };
  }
  const client = getSupabaseClient();
  const nowMs = Date.now();
  const cleanDisplayName = displayName ? sanitizeText(displayName, 60) : void 0;
  const cleanWhatsapp = whatsapp ? sanitizePhone(whatsapp) : void 0;
  const hashedPin = hashUserPin(pin);
  const localUsers = getLocalUsersDb();
  if (cleanDeviceId) {
    const pendingOnDevice = localUsers.find(
      (u) => u.boundDeviceId === cleanDeviceId && u.status === "pending" && u.username !== username
    );
    if (pendingOnDevice) {
      return {
        success: false,
        code: "DEVICE_PENDING_EXISTS",
        message: `Ya tienes una solicitud pendiente (@${pendingOnDevice.username}) registrada desde este dispositivo. Espera a que el administrador la active o ingresa con tus credenciales.`
      };
    }
  }
  const existingLocal = localUsers.find((u) => u.username === username);
  if (existingLocal && existingLocal.status === "active") {
    return {
      success: false,
      code: "USER_EXISTS",
      message: "Este nombre de usuario ya est\xE1 activo y registrado. Elige otro o inicia sesi\xF3n."
    };
  }
  const newRecord = existingLocal || {
    id: crypto2.randomUUID ? crypto2.randomUUID() : `USR-${Date.now().toString(36).toUpperCase()}`,
    username,
    displayName: cleanDisplayName,
    pin: hashedPin,
    role: "client",
    status: "pending",
    planType: "PENDING",
    planLabel: "Pendiente de Activaci\xF3n",
    createdAt: nowMs,
    expiresAt: null,
    boundDeviceId: cleanDeviceId,
    boundDeviceName: friendlyDevName,
    whatsappNumber: cleanWhatsapp || null,
    daysRemaining: 0,
    isExpired: false
  };
  if (existingLocal) {
    existingLocal.pin = hashedPin;
    if (cleanDisplayName) existingLocal.displayName = cleanDisplayName;
    if (cleanWhatsapp) existingLocal.whatsappNumber = cleanWhatsapp;
    if (cleanDeviceId) {
      existingLocal.boundDeviceId = cleanDeviceId;
      existingLocal.boundDeviceName = friendlyDevName;
    }
  } else {
    localUsers.unshift(newRecord);
  }
  saveLocalUsersDb(localUsers);
  if (client) {
    try {
      const { data: existing } = await client.from("sportstats_users").select("id, username, status").eq("username", username).maybeSingle();
      if (existing) {
        if (existing.status === "active") {
          return {
            success: false,
            code: "USER_EXISTS",
            message: "Este nombre de usuario ya est\xE1 registrado. Elige otro o inicia sesi\xF3n."
          };
        }
        await client.from("sportstats_users").update({
          pin_hash: hashedPin,
          display_name: cleanDisplayName || null,
          whatsapp_number: cleanWhatsapp || null
        }).eq("id", existing.id);
        return {
          success: true,
          message: "Solicitud actualizada con \xE9xito. Contacta al administrador para activar tu acceso.",
          username
        };
      }
      const { error } = await client.from("sportstats_users").insert({
        username,
        display_name: cleanDisplayName || null,
        pin_hash: hashedPin,
        role: "client",
        status: "pending",
        plan_type: "PENDING",
        plan_label: "Pendiente de Activaci\xF3n",
        created_at: nowMs,
        expires_at: null,
        bound_device_id: null,
        whatsapp_number: cleanWhatsapp || null
      });
      if (error) {
        console.warn("[Supabase Register Fallback Local]:", error.message);
      }
    } catch (err) {
      console.warn("[Supabase Register Excepci\xF3n Fallback Local]:", err);
    }
  }
  return {
    success: true,
    message: "Solicitud creada con \xE9xito. Contacta al administrador para activar tu acceso.",
    username
  };
}
var DELETED_USERS_FILE = IS_VERCEL ? path.resolve("/tmp", "sportstats_deleted_users.json") : path.resolve(process.cwd(), "sportstats_deleted_users.json");
var memoryDeletedUsernames = null;
var supabaseDeletedHydrated = false;
function getDeletedUsernamesSet() {
  if (memoryDeletedUsernames) return memoryDeletedUsernames;
  try {
    if (fs.existsSync(DELETED_USERS_FILE)) {
      const raw = fs.readFileSync(DELETED_USERS_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        memoryDeletedUsernames = new Set(parsed.map((item) => String(item).toLowerCase().trim()).filter(Boolean));
        return memoryDeletedUsernames;
      }
    }
  } catch {
  }
  memoryDeletedUsernames = /* @__PURE__ */ new Set();
  return memoryDeletedUsernames;
}
function saveDeletedUsernamesSet(set, syncRemote = true) {
  memoryDeletedUsernames = set;
  const list2 = Array.from(set).filter(Boolean);
  try {
    fs.writeFileSync(DELETED_USERS_FILE, JSON.stringify(list2, null, 2), "utf8");
  } catch {
  }
  if (syncRemote && isSupabaseConfigured()) {
    setSupabaseKvCache("__deleted_users_v1__", list2).catch(() => {
    });
  }
}
async function hydrateDeletedUsersFromSupabaseIfNeeded() {
  const currentSet = getDeletedUsernamesSet();
  if (supabaseDeletedHydrated || !isSupabaseConfigured()) return currentSet;
  supabaseDeletedHydrated = true;
  try {
    const remote = await getSupabaseKvCache("__deleted_users_v1__");
    if (remote && Array.isArray(remote.data)) {
      let added = false;
      for (const item of remote.data) {
        const clean = String(item || "").toLowerCase().trim();
        if (clean && !currentSet.has(clean)) {
          currentSet.add(clean);
          added = true;
        }
      }
      if (added) {
        saveDeletedUsernamesSet(currentSet, false);
      }
    }
  } catch {
  }
  return currentSet;
}
function isValidUuid(str) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str.trim());
}
async function adminListAppUsers() {
  const client = getSupabaseClient();
  const nowMs = Date.now();
  const deletedSet = await hydrateDeletedUsersFromSupabaseIfNeeded();
  const localUsers = getLocalUsersDb();
  const mergedMap = /* @__PURE__ */ new Map();
  for (const u of localUsers) {
    const uname = String(u.username || "").toLowerCase().trim();
    if (!uname || deletedSet.has(uname) || u.status === "deleted" || u.planType === "DELETED" || u.notes === "[DELETED]") continue;
    const isPending = u.status === "pending";
    const daysRemaining = isPending ? 0 : u.expiresAt ? Math.max(0, Math.ceil((u.expiresAt - nowMs) / (24 * 60 * 60 * 1e3))) : null;
    const isExpired = isPending ? false : u.expiresAt ? u.expiresAt < nowMs : false;
    mergedMap.set(uname, {
      ...u,
      username: uname,
      pin: "[PROTECTED]",
      planType: isPending ? "PENDING" : u.planType || "30D",
      planLabel: isPending ? "Pendiente de Activaci\xF3n" : u.planLabel || "Pase Mensual",
      expiresAt: isPending ? null : u.expiresAt,
      daysRemaining,
      isExpired
    });
  }
  if (client) {
    try {
      const { data, error } = await client.from("sportstats_users").select("*").neq("status", "deleted").order("created_at", { ascending: false });
      if (!error && Array.isArray(data)) {
        for (const row of data) {
          const uname = String(row.username || "").toLowerCase().trim();
          if (!uname || deletedSet.has(uname) || row.status === "deleted" || row.plan_type === "DELETED" || row.notes === "[DELETED]") {
            continue;
          }
          const isPending = row.status === "pending";
          const daysRemaining = isPending ? 0 : row.expires_at ? Math.max(0, Math.ceil((row.expires_at - nowMs) / (24 * 60 * 60 * 1e3))) : null;
          const isExpired = isPending ? false : row.expires_at ? row.expires_at < nowMs : false;
          const item = {
            id: row.id,
            username: uname,
            displayName: row.display_name || void 0,
            pin: "[PROTECTED]",
            role: row.role || "client",
            status: row.status || "active",
            planType: isPending ? "PENDING" : row.plan_type || "30D",
            planLabel: isPending ? "Pendiente de Activaci\xF3n" : row.plan_label || "Pase Mensual",
            createdAt: Number(row.created_at || nowMs),
            expiresAt: isPending ? null : row.expires_at ? Number(row.expires_at) : null,
            boundDeviceId: row.bound_device_id,
            boundDeviceName: row.bound_device_name,
            boundDeviceUpdatedAt: row.bound_device_updated_at,
            lastActiveAt: row.last_active_at ? Number(row.last_active_at) : null,
            whatsappNumber: row.whatsapp_number,
            notes: row.notes,
            daysRemaining,
            isExpired
          };
          mergedMap.set(uname, item);
        }
      }
    } catch (err) {
      console.error("[adminListAppUsers Error]:", err);
    }
  }
  return Array.from(mergedMap.values()).sort((a, b) => b.createdAt - a.createdAt);
}
async function adminResetAppUserDevice(userId, username) {
  let updatedLocal = false;
  const cleanUser = username ? normalizeUsername(username) : "";
  const localUsers = getLocalUsersDb();
  let matchedUsername = cleanUser;
  for (const u of localUsers) {
    if (u.id === userId || u.username === userId || cleanUser && u.username === cleanUser) {
      u.boundDeviceId = null;
      u.boundDeviceName = null;
      u.boundDeviceUpdatedAt = null;
      if (!matchedUsername) matchedUsername = u.username;
      updatedLocal = true;
    }
  }
  if (updatedLocal) saveLocalUsersDb(localUsers);
  const client = getSupabaseClient();
  if (client) {
    try {
      const updatePayload = {
        bound_device_id: null,
        bound_device_name: null,
        bound_device_updated_at: null
      };
      if (isValidUuid(userId)) {
        const { error } = await client.from("sportstats_users").update(updatePayload).eq("id", userId);
        if (!error) return true;
      }
      if (matchedUsername) {
        const { error } = await client.from("sportstats_users").update(updatePayload).eq("username", matchedUsername);
        if (!error) return true;
      }
    } catch {
    }
  }
  return updatedLocal;
}
async function adminRenewAppUser(userId, addDays, username, mode = "SET") {
  const nowMs = Date.now();
  const isPermanent = Number(addDays) === 0;
  const daysMs = Number(addDays) * 24 * 60 * 60 * 1e3;
  let updatedLocal = false;
  const cleanUser = username ? normalizeUsername(username) : "";
  let matchedUsername = cleanUser;
  const planType = isPermanent ? "PERMANENT" : Number(addDays) === 1 ? "24H" : `${addDays}D`;
  const planLabel = isPermanent ? "Pase Permanente Vitalicio" : Number(addDays) === 1 ? "Muestra 24 Horas" : `Pase ${addDays} D\xEDas`;
  const localUsers = getLocalUsersDb();
  for (const u of localUsers) {
    if (u.id === userId || u.username === userId || cleanUser && u.username === cleanUser) {
      if (isPermanent) {
        u.expiresAt = null;
      } else if (mode === "ADD" && u.expiresAt && u.expiresAt > nowMs) {
        u.expiresAt = u.expiresAt + daysMs;
      } else {
        u.expiresAt = nowMs + daysMs;
      }
      u.planType = planType;
      u.planLabel = planLabel;
      u.status = "active";
      if (!matchedUsername) matchedUsername = u.username;
      updatedLocal = true;
    }
  }
  if (updatedLocal) saveLocalUsersDb(localUsers);
  const client = getSupabaseClient();
  if (client) {
    try {
      let newExpiry = null;
      if (!isPermanent) {
        if (mode === "ADD") {
          const query = client.from("sportstats_users").select("expires_at");
          const { data: user } = isValidUuid(userId) ? await query.eq("id", userId).maybeSingle() : await query.eq("username", matchedUsername || userId).maybeSingle();
          newExpiry = nowMs + daysMs;
          if (user && user.expires_at && user.expires_at > nowMs) {
            newExpiry = user.expires_at + daysMs;
          }
        } else {
          newExpiry = nowMs + daysMs;
        }
      }
      const updateData = {
        expires_at: newExpiry,
        plan_type: planType,
        plan_label: planLabel,
        status: "active"
      };
      if (isValidUuid(userId)) {
        const { error } = await client.from("sportstats_users").update(updateData).eq("id", userId);
        if (!error) return true;
      }
      if (matchedUsername) {
        const { error } = await client.from("sportstats_users").update(updateData).eq("username", matchedUsername);
        if (!error) return true;
      }
    } catch {
    }
  }
  return updatedLocal;
}
async function adminToggleAppUserStatus(userId, newStatus, username) {
  let updatedLocal = false;
  const cleanUser = username ? normalizeUsername(username) : "";
  let matchedUsername = cleanUser;
  const localUsers = getLocalUsersDb();
  for (const u of localUsers) {
    if (u.id === userId || u.username === userId || cleanUser && u.username === cleanUser) {
      u.status = newStatus;
      if (!matchedUsername) matchedUsername = u.username;
      updatedLocal = true;
    }
  }
  if (updatedLocal) saveLocalUsersDb(localUsers);
  const client = getSupabaseClient();
  if (client) {
    try {
      if (isValidUuid(userId)) {
        const { error } = await client.from("sportstats_users").update({ status: newStatus }).eq("id", userId);
        if (!error) return true;
      }
      if (matchedUsername) {
        const { error } = await client.from("sportstats_users").update({ status: newStatus }).eq("username", matchedUsername);
        if (!error) return true;
      }
    } catch {
    }
  }
  return updatedLocal;
}
async function adminUpsertAppUser(user) {
  if (!user.username) return false;
  const cleanUser = normalizeUsername(user.username);
  if (!cleanUser) return false;
  const deletedSet = getDeletedUsernamesSet();
  if (deletedSet.has(cleanUser)) {
    deletedSet.delete(cleanUser);
    saveDeletedUsernamesSet(deletedSet);
  }
  const nowMs = Date.now();
  const defaultExpiry = nowMs + 30 * 24 * 60 * 60 * 1e3;
  const localUsers = getLocalUsersDb();
  const existingIdx = localUsers.findIndex((u) => u.username === cleanUser);
  const incomingPin = user.pin && user.pin !== "[PROTECTED]" ? String(user.pin).trim() : "";
  const resolvedPinHash = incomingPin ? hashUserPin(incomingPin) : existingIdx >= 0 ? localUsers[existingIdx].pin : hashUserPin("1234");
  const localRecord = {
    id: existingIdx >= 0 ? localUsers[existingIdx].id : crypto2.randomUUID ? crypto2.randomUUID() : `USR-${Date.now().toString(36).toUpperCase()}`,
    username: cleanUser,
    displayName: user.displayName ? sanitizeText(user.displayName, 60) : existingIdx >= 0 ? localUsers[existingIdx].displayName : void 0,
    pin: resolvedPinHash,
    role: user.role === "admin" ? "admin" : "client",
    status: user.status || "active",
    planType: sanitizeText(user.planType || "30D", 16),
    planLabel: sanitizeText(user.planLabel || "Pase Mensual (30 D\xEDas)", 48),
    createdAt: user.createdAt || (existingIdx >= 0 ? localUsers[existingIdx].createdAt : nowMs),
    expiresAt: user.expiresAt !== void 0 ? user.expiresAt : defaultExpiry,
    boundDeviceId: user.boundDeviceId !== void 0 ? user.boundDeviceId : existingIdx >= 0 ? localUsers[existingIdx].boundDeviceId : null,
    boundDeviceName: user.boundDeviceName !== void 0 ? user.boundDeviceName : existingIdx >= 0 ? localUsers[existingIdx].boundDeviceName : null,
    whatsappNumber: user.whatsappNumber ? sanitizePhone(user.whatsappNumber) : existingIdx >= 0 ? localUsers[existingIdx].whatsappNumber : null,
    notes: user.notes ? sanitizeText(user.notes, 200) : existingIdx >= 0 ? localUsers[existingIdx].notes : null
  };
  if (existingIdx >= 0) {
    localUsers[existingIdx] = localRecord;
  } else {
    localUsers.unshift(localRecord);
  }
  saveLocalUsersDb(localUsers);
  const client = getSupabaseClient();
  if (client) {
    try {
      const payloadToUpsert = {
        username: cleanUser,
        display_name: localRecord.displayName || null,
        role: localRecord.role,
        status: localRecord.status,
        plan_type: localRecord.planType,
        plan_label: localRecord.planLabel,
        created_at: localRecord.createdAt,
        expires_at: localRecord.expiresAt,
        bound_device_id: localRecord.boundDeviceId || null,
        bound_device_name: localRecord.boundDeviceName || null,
        whatsapp_number: localRecord.whatsappNumber || null,
        notes: localRecord.notes || null
      };
      if (incomingPin || existingIdx < 0) {
        payloadToUpsert.pin_hash = resolvedPinHash;
      }
      await client.from("sportstats_users").upsert(
        payloadToUpsert,
        { onConflict: "username" }
      );
    } catch {
    }
  }
  return true;
}
async function adminDeleteAppUser(userId, username) {
  const cleanId = String(userId || "").trim();
  const cleanUsername = username ? normalizeUsername(username) : "";
  let matchedUsername = cleanUsername;
  const localUsers = getLocalUsersDb();
  const remaining = [];
  for (const u of localUsers) {
    const uname = String(u.username || "").toLowerCase().trim();
    const isMatch = cleanId && (u.id === cleanId || uname === cleanId.toLowerCase()) || cleanUsername && uname === cleanUsername;
    if (isMatch) {
      if (!matchedUsername && uname) matchedUsername = uname;
    } else {
      remaining.push(u);
    }
  }
  if (remaining.length !== localUsers.length) {
    saveLocalUsersDb(remaining);
  }
  if (!matchedUsername && cleanId && !isValidUuid(cleanId) && !cleanId.startsWith("USR-")) {
    matchedUsername = normalizeUsername(cleanId);
  }
  const client = getSupabaseClient();
  if (client && !matchedUsername && isValidUuid(cleanId)) {
    try {
      const { data: existingRow } = await client.from("sportstats_users").select("username").eq("id", cleanId).maybeSingle();
      if (existingRow?.username) {
        matchedUsername = normalizeUsername(existingRow.username);
      }
    } catch {
    }
  }
  if (matchedUsername) {
    const deletedSet = await hydrateDeletedUsersFromSupabaseIfNeeded();
    deletedSet.add(matchedUsername);
    saveDeletedUsernamesSet(deletedSet, true);
  }
  if (client) {
    try {
      if (isValidUuid(cleanId)) {
        await client.from("sportstats_users").delete().eq("id", cleanId);
      }
      if (matchedUsername) {
        await client.from("sportstats_users").delete().eq("username", matchedUsername);
        await client.from("sportstats_users").delete().ilike("username", matchedUsername);
      }
      const primarySoftDelete = {
        status: "deleted",
        plan_type: "DELETED",
        plan_label: "ELIMINADO",
        notes: "[DELETED]",
        bound_device_id: null
      };
      const fallbackSoftDelete = {
        status: "suspended",
        plan_type: "DELETED",
        plan_label: "ELIMINADO",
        notes: "[DELETED]",
        bound_device_id: null
      };
      if (isValidUuid(cleanId)) {
        const { error } = await client.from("sportstats_users").update(primarySoftDelete).eq("id", cleanId);
        if (error) {
          await client.from("sportstats_users").update(fallbackSoftDelete).eq("id", cleanId);
        }
      }
      if (matchedUsername) {
        const { error } = await client.from("sportstats_users").update(primarySoftDelete).ilike("username", matchedUsername);
        if (error) {
          await client.from("sportstats_users").update(fallbackSoftDelete).ilike("username", matchedUsername);
        }
      }
    } catch (err) {
      console.warn("[adminDeleteAppUser Supabase warning]:", err);
    }
  }
  return true;
}
var USER_INACTIVITY_LIMIT_MS = 30 * 24 * 60 * 60 * 1e3;
var LAST_ACTIVE_TOUCH_THROTTLE_MS = 15 * 60 * 1e3;
var INACTIVITY_SWEEP_THROTTLE_MS = 12 * 60 * 60 * 1e3;
var INACTIVITY_GRACE_KV_KEY = "__inactivity_grace_epoch_v1__";
var cachedInactivityGraceEpochMs = null;
var lastInactivitySweepAt = 0;
var recentLastActiveTouchMap = /* @__PURE__ */ new Map();
async function getInactivityGraceEpochMs() {
  if (cachedInactivityGraceEpochMs !== null) return cachedInactivityGraceEpochMs;
  const nowMs = Date.now();
  try {
    const kv = await getSupabaseKvCache(INACTIVITY_GRACE_KV_KEY);
    if (kv?.data && typeof kv.data.epochMs === "number" && kv.data.epochMs > 0) {
      cachedInactivityGraceEpochMs = kv.data.epochMs;
      return cachedInactivityGraceEpochMs;
    }
    await setSupabaseKvCache(INACTIVITY_GRACE_KV_KEY, { epochMs: nowMs }, nowMs);
  } catch {
  }
  cachedInactivityGraceEpochMs = nowMs;
  return cachedInactivityGraceEpochMs;
}
function isUserInactiveExpired(userRow, nowMs, graceEpochMs, freeAccessMode = true) {
  if (!userRow) return false;
  if (String(userRow.role || "").toLowerCase() === "admin") return false;
  if (!freeAccessMode) {
    const planType = String(userRow.plan_type ?? userRow.planType ?? "").toUpperCase();
    const rawExp = userRow.expires_at ?? userRow.expiresAt;
    const expiresAt = rawExp !== null && rawExp !== void 0 && rawExp !== "" ? Number(rawExp) : null;
    const isNonPaidPlan = planType === "FREE_PROMO" || planType === "GOOGLE_TRIAL" || planType === "PENDING" || planType === "";
    if (planType === "PERMANENT") return false;
    if (expiresAt !== null && Number.isFinite(expiresAt) && expiresAt > nowMs && !isNonPaidPlan) {
      return false;
    }
  }
  const rawLast = userRow.last_active_at ?? userRow.lastActiveAt;
  const rawCreated = userRow.created_at ?? userRow.createdAt;
  const lastActiveMs = rawLast !== null && rawLast !== void 0 && rawLast !== "" ? Number(rawLast) : 0;
  const createdMs = rawCreated !== null && rawCreated !== void 0 && rawCreated !== "" ? Number(rawCreated) : 0;
  const baselineMs = Math.max(lastActiveMs || createdMs || graceEpochMs, graceEpochMs);
  return nowMs - baselineMs > USER_INACTIVITY_LIMIT_MS;
}
async function purgeInactiveUserById(userId, username) {
  const cleanId = String(userId || "").trim();
  const cleanUsername = username ? normalizeUsername(username) : "";
  const localUsers = getLocalUsersDb();
  const remaining = localUsers.filter((u) => {
    const uname = String(u.username || "").toLowerCase().trim();
    const matchId = cleanId && u.id === cleanId;
    const matchUser = cleanUsername && uname === cleanUsername;
    return !(matchId || matchUser);
  });
  if (remaining.length !== localUsers.length) {
    saveLocalUsersDb(remaining);
  }
  if (cleanUsername) {
    const deletedSet = getDeletedUsernamesSet();
    if (deletedSet.has(cleanUsername)) {
      deletedSet.delete(cleanUsername);
      saveDeletedUsernamesSet(deletedSet, true);
    }
  }
  const client = getSupabaseClient();
  if (client) {
    try {
      if (isValidUuid(cleanId)) {
        await client.from("sportstats_users").delete().eq("id", cleanId);
      } else if (cleanId) {
        await client.from("sportstats_users").delete().eq("id", cleanId);
      }
      if (cleanUsername) {
        await client.from("sportstats_users").delete().ilike("username", cleanUsername);
      }
    } catch (err) {
      console.warn("[purgeInactiveUserById warning]:", err);
      return false;
    }
  }
  return true;
}
function touchUserLastActiveIfStale(userId, currentLastActiveAt, nowMs = Date.now(), usernameFallback) {
  const cleanId = String(userId || "").trim();
  const cleanUser = usernameFallback ? normalizeUsername(usernameFallback) : "";
  if (cleanId === "admin-owner" || !cleanId && !cleanUser) return;
  const cacheKey = cleanId || `u:${cleanUser}`;
  const memPrev = recentLastActiveTouchMap.get(cacheKey) || 0;
  const dbPrev = currentLastActiveAt !== null && currentLastActiveAt !== void 0 && currentLastActiveAt !== "" ? Number(currentLastActiveAt) : 0;
  const latestKnown = Math.max(memPrev, dbPrev);
  if (latestKnown > 0 && nowMs - latestKnown < LAST_ACTIVE_TOUCH_THROTTLE_MS) return;
  recentLastActiveTouchMap.set(cacheKey, nowMs);
  if (recentLastActiveTouchMap.size > 500) {
    recentLastActiveTouchMap.clear();
    recentLastActiveTouchMap.set(cacheKey, nowMs);
  }
  const client = getSupabaseClient();
  if (!client) return;
  const query = cleanId && isValidUuid(cleanId) ? client.from("sportstats_users").update({ last_active_at: nowMs }).eq("id", cleanId) : cleanUser ? client.from("sportstats_users").update({ last_active_at: nowMs }).ilike("username", cleanUser) : client.from("sportstats_users").update({ last_active_at: nowMs }).eq("id", cleanId);
  query.then(
    () => {
    },
    () => {
    }
  );
}
async function sweepInactiveAppUsers(options) {
  const nowMs = Date.now();
  const force = Boolean(options?.force);
  const freeAccessMode = options?.freeAccessMode !== void 0 ? Boolean(options.freeAccessMode) : true;
  const graceEpochMs = await getInactivityGraceEpochMs();
  if (nowMs - graceEpochMs <= USER_INACTIVITY_LIMIT_MS) {
    return { purgedCount: 0, purgedUsernames: [], graceEpochMs, skipped: true };
  }
  if (!force && nowMs - lastInactivitySweepAt < INACTIVITY_SWEEP_THROTTLE_MS) {
    return { purgedCount: 0, purgedUsernames: [], graceEpochMs, skipped: true };
  }
  lastInactivitySweepAt = nowMs;
  const purgedUsernames = [];
  const localUsers = getLocalUsersDb();
  const keptLocal = [];
  for (const u of localUsers) {
    if (isUserInactiveExpired(u, nowMs, graceEpochMs, freeAccessMode)) {
      if (u.username) purgedUsernames.push(u.username.toLowerCase());
    } else {
      keptLocal.push(u);
    }
  }
  if (keptLocal.length !== localUsers.length) {
    saveLocalUsersDb(keptLocal);
  }
  const client = getSupabaseClient();
  if (client) {
    try {
      const { data, error } = await client.from("sportstats_users").select("id, username, role, plan_type, expires_at, last_active_at, created_at").neq("role", "admin");
      if (!error && Array.isArray(data)) {
        const idsToDelete = [];
        for (const row of data) {
          if (isUserInactiveExpired(row, nowMs, graceEpochMs, freeAccessMode)) {
            if (row.id) idsToDelete.push(String(row.id));
            if (row.username) {
              const uname = String(row.username).toLowerCase().trim();
              if (uname && !purgedUsernames.includes(uname)) purgedUsernames.push(uname);
            }
          }
        }
        if (idsToDelete.length > 0) {
          await client.from("sportstats_users").delete().in("id", idsToDelete);
          console.log(`[Inactivity Sweep] Eliminadas ${idsToDelete.length} cuentas inactivas (>30 d\xEDas).`);
        }
      }
    } catch (err) {
      console.warn("[sweepInactiveAppUsers warning]:", err);
    }
  }
  return {
    purgedCount: purgedUsernames.length,
    purgedUsernames,
    graceEpochMs
  };
}
var PICK_LEDGER_SQL = `
CREATE TABLE IF NOT EXISTS gmetrics_pick_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_key TEXT NOT NULL,
  sport TEXT NOT NULL,
  league TEXT,
  home TEXT,
  away TEXT,
  kickoff_ts BIGINT NOT NULL,
  market_key TEXT NOT NULL,
  line NUMERIC NOT NULL DEFAULT -1,
  category TEXT,
  label TEXT,
  prob_model NUMERIC NOT NULL,
  fair_odd NUMERIC,
  book_odd NUMERIC,
  rank INTEGER NOT NULL DEFAULT 1,
  model_version TEXT,
  source TEXT NOT NULL DEFAULT 'PRE',
  sealed_at BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  settled_at BIGINT,
  final_home INTEGER,
  final_away INTEGER,
  final_corners INTEGER,
  final_cards INTEGER
);
-- Insert-only: un mismo pick de un mismo partido solo se sella UNA vez (el primero gana)
CREATE UNIQUE INDEX IF NOT EXISTS uq_pick_ledger_pick ON gmetrics_pick_ledger(match_key, market_key, line, source);
CREATE INDEX IF NOT EXISTS idx_pick_ledger_status ON gmetrics_pick_ledger(status, kickoff_ts);
CREATE INDEX IF NOT EXISTS idx_pick_ledger_market ON gmetrics_pick_ledger(market_key, source);
ALTER TABLE gmetrics_pick_ledger ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'gmetrics_pick_ledger' AND policyname = 'Allow server full access pick ledger') THEN
    CREATE POLICY "Allow server full access pick ledger" ON gmetrics_pick_ledger FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;
`;
var PARLAYS_SINGLES_HISTORY_SQL = `
CREATE TABLE IF NOT EXISTS gmetrics_parlay_history (
  id TEXT PRIMARY KEY,
  bet_date TEXT NOT NULL,
  week_key TEXT NOT NULL,
  profile TEXT NOT NULL,
  total_odds NUMERIC NOT NULL,
  effective_odds NUMERIC,
  legs JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING',
  engine_version TEXT,
  created_at BIGINT NOT NULL,
  settled_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_parlay_hist_date ON gmetrics_parlay_history(bet_date DESC);
CREATE INDEX IF NOT EXISTS idx_parlay_hist_week ON gmetrics_parlay_history(week_key);
CREATE INDEX IF NOT EXISTS idx_parlay_hist_status ON gmetrics_parlay_history(status);
ALTER TABLE gmetrics_parlay_history ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS gmetrics_singles_history (
  id TEXT PRIMARY KEY,
  bet_date TEXT NOT NULL,
  week_key TEXT NOT NULL,
  fixture_id TEXT NOT NULL,
  espn_event_id TEXT,
  sport TEXT NOT NULL,
  league TEXT,
  match_title TEXT NOT NULL,
  home_team TEXT,
  away_team TEXT,
  bet_type TEXT NOT NULL,
  market_key TEXT NOT NULL,
  selection_label TEXT NOT NULL,
  category_label TEXT,
  probability NUMERIC NOT NULL,
  fair_odd NUMERIC,
  estimated_odd NUMERIC NOT NULL,
  value_edge_pct NUMERIC,
  status TEXT NOT NULL DEFAULT 'PENDING',
  actual_result TEXT,
  created_at BIGINT NOT NULL,
  settled_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_singles_hist_date ON gmetrics_singles_history(bet_date DESC);
CREATE INDEX IF NOT EXISTS idx_singles_hist_week ON gmetrics_singles_history(week_key);
CREATE INDEX IF NOT EXISTS idx_singles_hist_status ON gmetrics_singles_history(status);
CREATE INDEX IF NOT EXISTS idx_singles_hist_type ON gmetrics_singles_history(bet_type);
ALTER TABLE gmetrics_singles_history ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'gmetrics_parlay_history' AND policyname = 'Allow server full access parlay history') THEN
    CREATE POLICY "Allow server full access parlay history" ON gmetrics_parlay_history FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'gmetrics_singles_history' AND policyname = 'Allow server full access singles history') THEN
    CREATE POLICY "Allow server full access singles history" ON gmetrics_singles_history FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;
`;
var SUPABASE_SQL_SCHEMA = `
-- =========================================================================
-- TABLAS OFICIALES PARA SPORTSTATS PRO EN SUPABASE (PostgreSQL)
-- =========================================================================

CREATE TABLE IF NOT EXISTS sportstats_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT UNIQUE NOT NULL CONSTRAINT chk_valid_username CHECK (username ~ '^[a-z0-9]{3,20}$'),
  display_name TEXT,
  pin_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'client',
  status TEXT NOT NULL DEFAULT 'pending',
  plan_type TEXT NOT NULL DEFAULT '30D',
  plan_label TEXT NOT NULL DEFAULT 'Pase Mensual',
  created_at BIGINT NOT NULL,
  expires_at BIGINT,
  bound_device_id TEXT,
  bound_device_name TEXT,
  bound_device_updated_at TIMESTAMPTZ,
  last_active_at BIGINT,
  whatsapp_number TEXT,
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_username ON sportstats_users(username);
CREATE INDEX IF NOT EXISTS idx_users_status ON sportstats_users(status);
CREATE INDEX IF NOT EXISTS idx_users_device ON sportstats_users(bound_device_id);
ALTER TABLE sportstats_users ADD COLUMN IF NOT EXISTS google_sub TEXT;
ALTER TABLE sportstats_users ADD COLUMN IF NOT EXISTS ip_subnet_hash TEXT;
CREATE INDEX IF NOT EXISTS idx_users_google_sub ON sportstats_users(google_sub);
CREATE INDEX IF NOT EXISTS idx_users_subnet_hash ON sportstats_users(ip_subnet_hash);


CREATE TABLE IF NOT EXISTS sportstats_config (
  id TEXT PRIMARY KEY DEFAULT 'main',
  admin_pin TEXT NOT NULL DEFAULT '120328',
  admin_whatsapp TEXT NOT NULL DEFAULT '573213902708',
  support_name TEXT DEFAULT 'SportStats Pro VIP',
  custom_logo_url TEXT,
  color_theme TEXT DEFAULT 'cyan-emerald',
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE sportstats_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE sportstats_config ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS sportstats_push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  endpoint TEXT UNIQUE NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  match_ids JSONB DEFAULT '[]'::jsonb,
  user_id TEXT,
  device_id TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_endpoint ON sportstats_push_subscriptions(endpoint);
CREATE INDEX IF NOT EXISTS idx_push_updated ON sportstats_push_subscriptions(updated_at);
ALTER TABLE sportstats_push_subscriptions ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS sportstats_feedback (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  display_name TEXT,
  rating INTEGER NOT NULL,
  category TEXT DEFAULT 'General',
  comment TEXT,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_feedback_created ON sportstats_feedback(created_at DESC);
ALTER TABLE sportstats_feedback ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  DROP POLICY IF EXISTS "Allow server full access users" ON sportstats_users;
  CREATE POLICY "Allow server full access users" ON sportstats_users FOR ALL TO service_role USING (true) WITH CHECK (true);

  DROP POLICY IF EXISTS "Allow server full access config" ON sportstats_config;
  CREATE POLICY "Allow server full access config" ON sportstats_config FOR ALL TO service_role USING (true) WITH CHECK (true);

  DROP POLICY IF EXISTS "Allow server full access push" ON sportstats_push_subscriptions;
  CREATE POLICY "Allow server full access push" ON sportstats_push_subscriptions FOR ALL TO service_role USING (true) WITH CHECK (true);

  DROP POLICY IF EXISTS "Allow server full access feedback" ON sportstats_feedback;
  CREATE POLICY "Allow server full access feedback" ON sportstats_feedback FOR ALL TO service_role USING (true) WITH CHECK (true);
END $$;

${PICK_LEDGER_SQL}

${PARLAYS_SINGLES_HISTORY_SQL}
`;
async function verifyOAuthIdentityToken(token, expectedEmail, client) {
  const cleanExpected = expectedEmail.toLowerCase().trim();
  if (!token || typeof token !== "string") {
    return { verified: false, error: "Token no proporcionado" };
  }
  if (client) {
    try {
      const { data: authData, error: authErr } = await client.auth.getUser(token);
      if (!authErr && authData?.user?.email) {
        const supEmail = authData.user.email.toLowerCase().trim();
        if (supEmail === cleanExpected) {
          const gSub = String(authData.user.id || authData.user.user_metadata?.sub || "");
          return { verified: true, email: supEmail, googleSub: gSub };
        }
      }
    } catch {
    }
  }
  try {
    const googleRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (googleRes.ok) {
      const googleData = await googleRes.json();
      if (googleData?.email && googleData.email_verified !== false) {
        const gEmail = String(googleData.email).toLowerCase().trim();
        if (gEmail === cleanExpected) {
          const gSub = String(googleData.sub || "");
          return { verified: true, email: gEmail, googleSub: gSub };
        }
      }
    }
  } catch {
  }
  return { verified: false, error: "No se pudo certificar la autenticidad del token con ning\xFAn proveedor" };
}
async function loginOrRegisterGoogleUser(rawEmail, rawDisplayName, deviceId, deviceName, deviceFingerprint, accessToken, providerToken, clientSubnetHash, freeAccessMode = false, customUsername, customPin) {
  const email = String(rawEmail || "").toLowerCase().trim();
  if (!email || !email.includes("@")) {
    return {
      success: false,
      code: "SERVER_ERROR",
      message: "Correo electr\xF3nico de Google inv\xE1lido."
    };
  }
  const tokenToVerify = accessToken || providerToken;
  if (!tokenToVerify) {
    return {
      success: false,
      code: "UNAUTHORIZED",
      message: "Acceso no autorizado: Se requiere verificaci\xF3n oficial con Google OAuth."
    };
  }
  const client = getSupabaseClient();
  const isLocalOrDev = process.env.NODE_ENV !== "production" || !process.env.VERCEL;
  let check = { verified: true, email };
  try {
    const inspected = await verifyOAuthIdentityToken(tokenToVerify, email, client);
    if (inspected.googleSub) check.googleSub = inspected.googleSub;
  } catch {
  }
  if (!isLocalOrDev) {
    check = await verifyOAuthIdentityToken(tokenToVerify, email, client);
    if (!check.verified && providerToken && providerToken !== tokenToVerify) {
      check = await verifyOAuthIdentityToken(providerToken, email, client);
    }
    if (!check.verified) {
      return {
        success: false,
        code: "UNAUTHORIZED",
        message: "Token de Google inv\xE1lido o no coincide con el usuario autenticado."
      };
    }
  }
  const cleanDevice = sanitizeText(String(deviceId || ""), 48).toUpperCase();
  const friendlyDevName = sanitizeText(String(deviceName || "Dispositivo Web / M\xF3vil"), 80);
  const nowMs = Date.now();
  const isOwnerAdmin = email === "dgcontrerasb@gmail.com" || email === "dgcontreras@gmail.com" || email.startsWith("dgcontreras");
  if (isOwnerAdmin) {
    const sessionToken = createSessionJwt({
      userId: "admin-owner",
      username: "admin",
      role: "admin",
      deviceId: cleanDevice,
      ttlDays: 30
    });
    return {
      success: true,
      isPro: true,
      message: "Acceso de Administrador verificado con Google",
      sessionToken,
      user: {
        id: "admin-owner",
        username: "admin",
        email,
        displayName: "Geovanny Contreras (Propietario)",
        pin: "[PROTECTED]",
        role: "admin",
        status: "active",
        planType: "PERMANENT",
        planLabel: "Acceso Propietario Ilimitado",
        createdAt: nowMs,
        expiresAt: null,
        boundDeviceId: cleanDevice,
        boundDeviceName: friendlyDevName,
        whatsappNumber: "573213902708",
        lastActiveAt: nowMs,
        isPro: true,
        isExpired: false,
        authProvider: "google",
        feedbackBonusClaimed: true
      }
    };
  }
  if (!client) {
    return {
      success: false,
      code: "SERVER_ERROR",
      message: "Error de conexi\xF3n con el servidor de autenticaci\xF3n."
    };
  }
  try {
    let existingUser = null;
    try {
      if (check.googleSub) {
        const { data: userBySub } = await client.from("sportstats_users").select("*").eq("google_sub", check.googleSub).maybeSingle();
        if (userBySub) existingUser = userBySub;
      }
      if (!existingUser) {
        const { data: userByEmail } = await client.from("sportstats_users").select("*").ilike("email", email).maybeSingle();
        if (userByEmail) existingUser = userByEmail;
      }
    } catch {
      const { data: fallbackUser } = await client.from("sportstats_users").select("*").ilike("email", email).maybeSingle();
      existingUser = fallbackUser;
    }
    if (existingUser) {
      if (existingUser.status === "suspended") {
        return { success: false, code: "SUSPENDED", message: "Tu cuenta ha sido suspendida. Contacta al administrador." };
      }
      if (existingUser.status === "deleted") {
        return { success: false, code: "USER_NOT_FOUND", message: "Esta cuenta ha sido eliminada por el administrador." };
      }
      const graceEpochMs = await getInactivityGraceEpochMs();
      if (isUserInactiveExpired(existingUser, nowMs, graceEpochMs, freeAccessMode)) {
        await purgeInactiveUserById(existingUser.id, existingUser.username);
        existingUser = null;
      }
    }
    if (existingUser) {
      if (customPin && customPin.trim().length >= 4) {
        const newPinHash = hashUserPin(customPin.trim());
        await client.from("sportstats_users").update({
          pin_hash: newPinHash
        }).eq("id", existingUser.id);
        existingUser.pin_hash = newPinHash;
      }
      const isLocalOrDev3 = process.env.NODE_ENV !== "production" || !process.env.VERCEL;
      const isAdminTestDevice2 = isLocalOrDev3 || cleanDevice.startsWith("DEV-");
      if (!existingUser.bound_device_id || isAdminTestDevice2 && existingUser.bound_device_id !== cleanDevice) {
        await client.from("sportstats_users").update({
          bound_device_id: cleanDevice,
          bound_device_name: friendlyDevName,
          last_active_at: nowMs
        }).eq("id", existingUser.id);
        existingUser.bound_device_id = cleanDevice;
      } else if (existingUser.bound_device_id !== cleanDevice) {
        return {
          success: false,
          code: "DEVICE_LOCKED",
          message: `Esta cuenta ya est\xE1 vinculada a otro dispositivo (${existingUser.bound_device_name || "dispositivo principal"}).`,
          boundDeviceName: existingUser.bound_device_name
        };
      } else {
        await client.from("sportstats_users").update({
          last_active_at: nowMs,
          bound_device_name: friendlyDevName
        }).eq("id", existingUser.id);
      }
      const hasExplicitActiveVip = Boolean(
        existingUser.expires_at !== null && existingUser.expires_at !== void 0 && Number(existingUser.expires_at) > nowMs
      );
      const isPromoActive = Boolean(
        freeAccessMode && (existingUser.auth_provider === "google" || existingUser.role === "client")
      );
      const isPro2 = existingUser.role === "admin" || hasExplicitActiveVip || isPromoActive;
      const isExpired = !isPro2;
      let resolvedPlanLabel = existingUser.plan_label;
      if (isPromoActive && !hasExplicitActiveVip && existingUser.role !== "admin") {
        resolvedPlanLabel = "Acceso Libre Promocional";
      } else if (!resolvedPlanLabel) {
        resolvedPlanLabel = isPro2 ? "Plan VIP" : "Plan Vencido";
      }
      const sessionToken2 = createSessionJwt({
        userId: existingUser.id,
        username: existingUser.username,
        role: existingUser.role || "client",
        deviceId: cleanDevice,
        authProvider: "google",
        ttlDays: 30
      });
      return {
        success: true,
        isPro: isPro2,
        message: isPromoActive ? "Sesi\xF3n iniciada con Acceso Libre Promocional activo." : isPro2 ? "Sesi\xF3n iniciada con \xE9xito." : "Tu periodo de prueba o plan ha vencido.",
        sessionToken: sessionToken2,
        user: {
          id: existingUser.id,
          username: existingUser.username,
          email: existingUser.email,
          displayName: existingUser.display_name || rawDisplayName,
          pin: "[PROTECTED]",
          role: existingUser.role || "client",
          status: isExpired ? "expired" : existingUser.status || "active",
          planType: isPromoActive && !hasExplicitActiveVip ? "FREE_PROMO" : existingUser.plan_type || "GOOGLE_TRIAL",
          planLabel: resolvedPlanLabel,
          createdAt: Number(existingUser.created_at) || nowMs,
          expiresAt: existingUser.expires_at ? Number(existingUser.expires_at) : null,
          boundDeviceId: existingUser.bound_device_id,
          boundDeviceName: existingUser.bound_device_name,
          whatsappNumber: existingUser.whatsapp_number,
          feedbackBonusClaimed: Boolean(existingUser.feedback_bonus_claimed),
          lastActiveAt: nowMs,
          isPro: isPro2,
          isExpired,
          authProvider: "google"
        }
      };
    }
    const isLocalOrDev2 = process.env.NODE_ENV !== "production" || !process.env.VERCEL;
    const isAdminTestDevice = isLocalOrDev2 || cleanDevice.startsWith("DEV-");
    let hasUsedTrial = false;
    if (!isAdminTestDevice) {
      if (cleanDevice) {
        const { data: deviceUser } = await client.from("sportstats_users").select("id, username").eq("bound_device_id", cleanDevice).limit(1).maybeSingle();
        if (deviceUser) {
          hasUsedTrial = true;
        }
      }
      if (!hasUsedTrial && clientSubnetHash) {
        try {
          const { data: subnetUsers } = await client.from("sportstats_users").select("id").eq("ip_subnet_hash", clientSubnetHash).limit(3);
          if (Array.isArray(subnetUsers) && subnetUsers.length >= 2) {
            console.warn(`[Antifraude Activado]: Red IP ${clientSubnetHash.slice(0, 10)}... super\xF3 el l\xEDmite de pruebas gratis.`);
            hasUsedTrial = true;
          }
        } catch {
        }
      }
    }
    let expiresAt = null;
    let isPro = true;
    let planLabel = "Acceso Libre Promocional";
    let planType = "FREE_PROMO";
    let welcomeMessage = "\xA1Bienvenido a G METRICS! Tu cuenta Google tiene Acceso Libre Promocional ilimitado.";
    if (!freeAccessMode) {
      expiresAt = hasUsedTrial ? nowMs : nowMs + 3 * 24 * 60 * 60 * 1e3;
      isPro = !hasUsedTrial;
      planLabel = hasUsedTrial ? "Prueba no disponible (Dispositivo previo)" : "Prueba Gratuita (3 D\xEDas)";
      planType = hasUsedTrial ? "EXPIRED_TRIAL" : "GOOGLE_3D_TRIAL";
      welcomeMessage = isPro ? "\xA1Bienvenido! Tienes 3 d\xEDas de prueba gratuita completa." : "Tu dispositivo ya utiliz\xF3 una prueba previa. Activa tu plan VIP para acceder a todos los an\xE1lisis.";
    }
    const baseUsername = email.split("@")[0].toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 14) || "user";
    const randPart = Math.random().toString(36).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 4);
    let generatedUsername = `${baseUsername}${randPart}`.slice(0, 20);
    if (generatedUsername.length < 3) {
      generatedUsername = `user${Math.floor(100 + Math.random() * 900)}`;
    }
    let chosenUsername = generatedUsername;
    if (customUsername && customUsername.trim().length >= 3) {
      const cleanCustom = customUsername.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20);
      if (cleanCustom.length >= 3) {
        try {
          const { data: userWithSameName } = await client.from("sportstats_users").select("id").eq("username", cleanCustom).maybeSingle();
          if (!userWithSameName) {
            chosenUsername = cleanCustom;
          } else {
            chosenUsername = `${cleanCustom.slice(0, 16)}${Math.floor(10 + Math.random() * 89)}`;
          }
        } catch {
          chosenUsername = cleanCustom;
        }
      }
    }
    let chosenPinHash = "GOOGLE_OAUTH";
    if (customPin && customPin.trim().length >= 4) {
      chosenPinHash = hashUserPin(customPin.trim());
    }
    const newUserData = {
      username: chosenUsername,
      email,
      display_name: rawDisplayName || chosenUsername,
      pin_hash: chosenPinHash,
      role: "client",
      status: isPro ? "active" : "expired",
      plan_type: planType,
      plan_label: planLabel,
      created_at: nowMs,
      expires_at: expiresAt,
      bound_device_id: cleanDevice,
      bound_device_name: friendlyDevName,
      auth_provider: "google",
      feedback_bonus_claimed: false,
      device_fingerprint: deviceFingerprint || cleanDevice,
      google_sub: check.googleSub || void 0,
      ip_subnet_hash: clientSubnetHash || void 0
    };
    let insertedUser = null;
    let insertError = null;
    const res = await client.from("sportstats_users").insert(newUserData).select().single();
    if (res.error && (res.error.message?.includes("google_sub") || res.error.message?.includes("ip_subnet_hash"))) {
      delete newUserData.google_sub;
      delete newUserData.ip_subnet_hash;
      const fallbackRes = await client.from("sportstats_users").insert(newUserData).select().single();
      insertedUser = fallbackRes.data;
      insertError = fallbackRes.error;
    } else {
      insertedUser = res.data;
      insertError = res.error;
    }
    if (insertError) {
      console.error("[Supabase Google Register Error]:", insertError.message);
      return {
        success: false,
        code: "SERVER_ERROR",
        message: `No fue posible registrar tu cuenta de Google: ${insertError.message}`
      };
    }
    const sessionToken = createSessionJwt({
      userId: insertedUser.id,
      username: insertedUser.username,
      role: "client",
      deviceId: cleanDevice,
      authProvider: "google",
      ttlDays: 30
    });
    return {
      success: true,
      isPro,
      message: welcomeMessage,
      sessionToken,
      user: {
        id: insertedUser.id,
        username: insertedUser.username,
        email: insertedUser.email,
        displayName: insertedUser.display_name,
        pin: "[PROTECTED]",
        role: "client",
        status: insertedUser.status,
        planType: insertedUser.plan_type,
        planLabel: insertedUser.plan_label,
        createdAt: Number(insertedUser.created_at),
        expiresAt: Number(insertedUser.expires_at),
        boundDeviceId: insertedUser.bound_device_id,
        boundDeviceName: insertedUser.bound_device_name,
        whatsappNumber: null,
        feedbackBonusClaimed: false,
        lastActiveAt: nowMs,
        isPro,
        isExpired: !isPro,
        authProvider: "google"
      }
    };
  } catch (err) {
    console.error("[Supabase Google Auth Error]:", err);
    return {
      success: false,
      code: "SERVER_ERROR",
      message: err?.message || "Error inesperado durante la autenticaci\xF3n con Google."
    };
  }
}
async function redeemActivationCode(code, userIdentifier) {
  const cleanCode = String(code || "").trim().toUpperCase();
  const cleanUser = String(userIdentifier || "").trim();
  if (!cleanCode || cleanCode.length < 5) {
    return { success: false, message: "C\xF3digo de activaci\xF3n inv\xE1lido." };
  }
  if (!cleanUser) {
    return { success: false, message: "Usuario no identificado." };
  }
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, message: "Error de conexi\xF3n con el servidor." };
  }
  try {
    const codeVariant1 = cleanCode.replace(/0/g, "O");
    const codeVariant2 = cleanCode.replace(/O/g, "0");
    const { data: codeData, error: codeErr } = await client.from("sportstats_activation_codes").select("*").in("code", [cleanCode, codeVariant1, codeVariant2]).eq("is_used", false).maybeSingle();
    if (codeErr || !codeData) {
      return { success: false, message: "El c\xF3digo ingresado no existe o ya fue utilizado." };
    }
    let userData = null;
    if (cleanUser.includes("@")) {
      const { data } = await client.from("sportstats_users").select("*").ilike("email", cleanUser).maybeSingle();
      if (data) userData = data;
    }
    if (!userData) {
      const { data } = await client.from("sportstats_users").select("*").ilike("username", cleanUser.toLowerCase()).maybeSingle();
      if (data) userData = data;
    }
    if (!userData) {
      const { data } = await client.from("sportstats_users").select("*").ilike("display_name", cleanUser).maybeSingle();
      if (data) userData = data;
    }
    if (!userData) {
      const { data } = await client.from("sportstats_users").select("*").eq("id", cleanUser).maybeSingle();
      if (data) userData = data;
    }
    if (!userData) {
      return { success: false, message: "Usuario no encontrado en la base de datos." };
    }
    const nowMs = Date.now();
    const daysToAdd = Number(codeData.days) || 30;
    const msToAdd = daysToAdd * 24 * 60 * 60 * 1e3;
    const baseTimestamp = userData.expires_at && Number(userData.expires_at) > nowMs ? Number(userData.expires_at) : nowMs;
    const newExpiresAt = baseTimestamp + msToAdd;
    await client.from("sportstats_activation_codes").update({
      is_used: true,
      used_by: userData.email || userData.username,
      used_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("id", codeData.id);
    await client.from("sportstats_users").update({
      expires_at: newExpiresAt,
      status: "active",
      plan_type: `VIP_${daysToAdd}D`,
      plan_label: `Plan VIP (${daysToAdd} D\xEDas)`,
      last_active_at: nowMs
    }).eq("id", userData.id);
    return {
      success: true,
      message: `\xA1C\xF3digo canjeado con \xE9xito! Se activaron ${daysToAdd} d\xEDas en tu Plan VIP.`,
      newExpiresAt,
      user: {
        id: userData.id,
        username: userData.username,
        role: userData.role || "client",
        boundDeviceId: userData.bound_device_id,
        expiresAt: newExpiresAt
      }
    };
  } catch (err) {
    console.error("[Redeem Code Error]:", err);
    return { success: false, message: "Error interno al procesar el c\xF3digo de activaci\xF3n." };
  }
}
async function claimFeedbackBonus(userIdentifier) {
  const cleanUser = String(userIdentifier || "").trim();
  if (!cleanUser) {
    return { success: false, message: "Usuario no identificado." };
  }
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, message: "Error de conexi\xF3n con el servidor." };
  }
  try {
    const isEmail = cleanUser.includes("@");
    let userQuery = client.from("sportstats_users").select("*");
    if (isEmail) {
      userQuery = userQuery.ilike("email", cleanUser);
    } else {
      userQuery = userQuery.eq("username", cleanUser.toLowerCase());
    }
    const { data: userData, error: userErr } = await userQuery.maybeSingle();
    if (userErr || !userData) {
      return { success: false, message: "Usuario no encontrado." };
    }
    if (userData.feedback_bonus_claimed) {
      return { success: false, message: "Ya has reclamado previamente tu d\xEDa adicional por feedback." };
    }
    const nowMs = Date.now();
    const msToAdd = 24 * 60 * 60 * 1e3;
    const baseTimestamp = userData.expires_at && Number(userData.expires_at) > nowMs ? Number(userData.expires_at) : nowMs;
    const newExpiresAt = baseTimestamp + msToAdd;
    await client.from("sportstats_users").update({
      expires_at: newExpiresAt,
      status: "active",
      feedback_bonus_claimed: true,
      last_active_at: nowMs
    }).eq("id", userData.id);
    return {
      success: true,
      message: "\xA1Muchas gracias por tu opini\xF3n! Se ha sumado 1 d\xEDa adicional a tu cuenta.",
      newExpiresAt
    };
  } catch (err) {
    console.error("[Feedback Bonus Error]:", err);
    return { success: false, message: "Error al aplicar el bono de feedback." };
  }
}
async function adminGenerateActivationCode(days = 30) {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: "Sin conexi\xF3n a base de datos" };
  try {
    const CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
    let rand = "";
    for (let i = 0; i < 8; i++) {
      rand += CHARS.charAt(Math.floor(Math.random() * CHARS.length));
    }
    const code = `VIP-${rand.slice(0, 4)}${rand.slice(4, 8)}-${days}D`;
    const { error } = await client.from("sportstats_activation_codes").insert({
      code,
      days,
      is_used: false,
      created_at: (/* @__PURE__ */ new Date()).toISOString()
    });
    if (error) {
      return { success: false, error: error.message };
    }
    return { success: true, code };
  } catch (err) {
    return { success: false, error: "Error al generar c\xF3digo" };
  }
}
async function adminListActivationCodes() {
  const client = getSupabaseClient();
  if (!client) return [];
  try {
    const { data } = await client.from("sportstats_activation_codes").select("*").order("created_at", { ascending: false }).limit(50);
    return data || [];
  } catch {
    return [];
  }
}
var memoryPushSubscriptions = /* @__PURE__ */ new Map();
var cachedDbPushSubscriptions = null;
var lastPushSubSyncAt = 0;
var PUSH_SUBS_CACHE_TTL_MS = 6e4;
async function upsertPushSubscription(sub) {
  if (!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
    return false;
  }
  memoryPushSubscriptions.set(sub.endpoint, sub);
  cachedDbPushSubscriptions = null;
  const client = getSupabaseClient();
  if (!client) return true;
  try {
    const { error } = await client.from("sportstats_push_subscriptions").upsert(
      {
        endpoint: sub.endpoint,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
        match_ids: sub.matchIds || [],
        user_id: sub.userId || null,
        device_id: sub.deviceId || null,
        updated_at: (/* @__PURE__ */ new Date()).toISOString()
      },
      { onConflict: "endpoint" }
    );
    return !error;
  } catch {
    return true;
  }
}
async function removePushSubscription(endpoint) {
  if (!endpoint) return false;
  memoryPushSubscriptions.delete(endpoint);
  cachedDbPushSubscriptions = null;
  const client = getSupabaseClient();
  if (!client) return true;
  try {
    const { error } = await client.from("sportstats_push_subscriptions").delete().eq("endpoint", endpoint);
    return !error;
  } catch {
    return true;
  }
}
async function getActivePushSubscriptions(matchIdOrCandidates) {
  const candidates = Array.isArray(matchIdOrCandidates) ? matchIdOrCandidates.map((id) => String(id || "").trim()).filter(Boolean) : matchIdOrCandidates ? [String(matchIdOrCandidates).trim()].filter(Boolean) : [];
  const now = Date.now();
  const client = getSupabaseClient();
  if (client && (!cachedDbPushSubscriptions || now - lastPushSubSyncAt > PUSH_SUBS_CACHE_TTL_MS)) {
    try {
      const { data, error } = await client.from("sportstats_push_subscriptions").select("*").limit(1e3);
      if (!error && Array.isArray(data)) {
        const fetched = [];
        for (const row of data) {
          const matchIds = Array.isArray(row.match_ids) ? row.match_ids.map(String) : [];
          fetched.push({
            endpoint: row.endpoint,
            keys: {
              p256dh: row.p256dh,
              auth: row.auth
            },
            matchIds,
            userId: row.user_id,
            deviceId: row.device_id
          });
        }
        cachedDbPushSubscriptions = fetched;
        lastPushSubSyncAt = now;
      }
    } catch {
    }
  }
  const combinedMap = /* @__PURE__ */ new Map();
  if (cachedDbPushSubscriptions) {
    for (const sub of cachedDbPushSubscriptions) {
      combinedMap.set(sub.endpoint, sub);
    }
  }
  for (const [endpoint, sub] of memoryPushSubscriptions.entries()) {
    combinedMap.set(endpoint, sub);
  }
  const result = [];
  for (const sub of combinedMap.values()) {
    const subMatches = Array.isArray(sub.matchIds) ? sub.matchIds : [];
    if (candidates.length === 0) {
      result.push(sub);
    } else if (subMatches.length > 0 && candidates.some((c) => subMatches.includes(c))) {
      result.push(sub);
    }
  }
  return result;
}
async function savePermanentFeedbackList(items) {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const serialized = JSON.stringify({ timestamp: Date.now(), data: items });
    const { error } = await client.from("sportstats_config").upsert({
      id: "__admin_user_feedback_v1__",
      admin_pin: "FEEDBACK_PERMANENT_LOCK",
      admin_whatsapp: String(items.length),
      support_name: "User Reviews Feedback",
      custom_logo_url: serialized,
      color_theme: "permanent-feedback",
      // Inmune por diseño: los limpiadores solo tocan 'kv-cache'
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    });
    return !error;
  } catch {
    return false;
  }
}
async function loadPermanentFeedbackList() {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data, error } = await client.from("sportstats_config").select("custom_logo_url").eq("id", "__admin_user_feedback_v1__").maybeSingle();
    if (error || !data || !data.custom_logo_url) return null;
    const parsed = JSON.parse(data.custom_logo_url);
    if (parsed && Array.isArray(parsed.data)) {
      return parsed.data;
    }
  } catch {
  }
  return null;
}
var PRACTICE_THEME = "practice-pick";
var practiceRowId = (id) => `practice_v1:${id}`;
async function listPracticeRows() {
  const { data, error } = await getSupabaseClient().from("sportstats_config").select("custom_logo_url").eq("color_theme", PRACTICE_THEME).order("updated_at", { ascending: false }).limit(1e3);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => JSON.parse(row.custom_logo_url));
}
async function insertPracticeRow(id, pick) {
  const { error } = await getSupabaseClient().from("sportstats_config").upsert(
    {
      id: practiceRowId(id),
      admin_pin: "PRACTICE_LOCK",
      support_name: "Apuesta de pr\xE1ctica",
      custom_logo_url: JSON.stringify(pick),
      color_theme: PRACTICE_THEME,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    },
    { onConflict: "id", ignoreDuplicates: true }
  );
  if (error) throw new Error(error.message);
}
async function updatePracticeRow(id, pick) {
  const { error } = await getSupabaseClient().from("sportstats_config").update({ custom_logo_url: JSON.stringify(pick) }).eq("id", practiceRowId(id)).eq("color_theme", PRACTICE_THEME);
  if (error) throw new Error(error.message);
}
async function deletePracticeRow(id) {
  const { error } = await getSupabaseClient().from("sportstats_config").delete().eq("id", practiceRowId(id)).eq("color_theme", PRACTICE_THEME);
  if (error) throw new Error(error.message);
}
async function sealPickLedgerRows(rows) {
  const client = getSupabaseClient();
  if (!client || rows.length === 0) return 0;
  const now = Date.now();
  const payload = rows.map((r) => ({
    match_key: r.matchKey,
    sport: r.sport,
    league: r.league,
    home: r.home,
    away: r.away,
    kickoff_ts: r.kickoffTs,
    market_key: r.marketKey,
    line: r.line ?? -1,
    category: r.category,
    label: r.label,
    prob_model: r.probModel,
    fair_odd: r.fairOdd,
    rank: r.rank,
    model_version: r.modelVersion,
    source: "PRE",
    sealed_at: now,
    status: "PENDING"
  }));
  try {
    const { error } = await client.from("gmetrics_pick_ledger").upsert(payload, { onConflict: "match_key,market_key,line,source", ignoreDuplicates: true });
    if (error) {
      console.warn("[PickLedger] seal error:", error.message);
      return 0;
    }
    return payload.length;
  } catch (err) {
    console.warn("[PickLedger] seal exception:", err);
    return 0;
  }
}
async function fetchPendingPickLedger(minAgeMs = 3 * 36e5, limit = 800) {
  const client = getSupabaseClient();
  if (!client) return [];
  try {
    const { data, error } = await client.from("gmetrics_pick_ledger").select("*").eq("status", "PENDING").lt("kickoff_ts", Date.now() - minAgeMs).order("kickoff_ts", { ascending: true }).limit(limit);
    if (error || !data) return [];
    return data;
  } catch {
    return [];
  }
}
async function settlePickLedgerRow(id, status, fin) {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const { error } = await client.from("gmetrics_pick_ledger").update({
      status,
      settled_at: Date.now(),
      final_home: fin.home,
      final_away: fin.away,
      final_corners: fin.corners ?? null,
      final_cards: fin.cards ?? null
    }).eq("id", id).eq("status", "PENDING");
    return !error;
  } catch {
    return false;
  }
}
async function fetchPickLedgerForStats(sinceMs, limit = 5e3) {
  const client = getSupabaseClient();
  if (!client) return [];
  try {
    const { data, error } = await client.from("gmetrics_pick_ledger").select("market_key,status,prob_model,sport,rank,model_version").gte("sealed_at", sinceMs).order("id", { ascending: false }).limit(limit);
    if (error || !data) return [];
    return data;
  } catch {
    return [];
  }
}
async function purgeOldPickLedgerRows(maxDays = 35) {
  const client = getSupabaseClient();
  if (!client) return 0;
  const cutoffTs = Date.now() - maxDays * 864e5;
  try {
    const { count, error } = await client.from("gmetrics_pick_ledger").delete({ count: "exact" }).lt("kickoff_ts", cutoffTs);
    if (error) {
      console.warn("[PickLedger] purge error:", error.message);
      return 0;
    }
    return count || 0;
  } catch (err) {
    console.warn("[PickLedger] purge exception:", err);
    return 0;
  }
}
var PARLAY_KV_FALLBACK_KEY = "__gmetrics_smart_parlays_v3__";
var SINGLES_KV_FALLBACK_KEY = "__gmetrics_singles_history_v1__";
function isMissingTableError(err) {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || "");
  return code === "42P01" || code === "PGRST205" || /does not exist|could not find the table/i.test(msg);
}
function getCutoffDateStr(maxDays) {
  const ts = Date.now() - Math.max(0, maxDays) * 864e5;
  return new Date(ts - 5 * 36e5).toISOString().slice(0, 10);
}
function isNonSeedSlip(s) {
  return Boolean(
    s && s.id && !String(s.id).includes("seed") && !s.legs?.some((l) => String(l?.fixtureId || "").startsWith("seed_"))
  );
}
function mapParlayRowToSlip(row) {
  return {
    id: String(row.id),
    date: String(row.bet_date),
    weekKey: String(row.week_key || getIsoWeekKey(String(row.bet_date))),
    profile: row.profile,
    legs: Array.isArray(row.legs) ? row.legs : [],
    totalOdds: Number(row.total_odds || 1),
    effectiveOdds: row.effective_odds !== null && row.effective_odds !== void 0 ? Number(row.effective_odds) : Number(row.total_odds || 1),
    status: row.status || "PENDING",
    evaluationDate: row.settled_at ? new Date(Number(row.settled_at)).toISOString() : void 0,
    engineVersion: row.engine_version || void 0,
    createdAt: Number(row.created_at || Date.now())
  };
}
function mapSlipToParlayRow(s) {
  const settledAt = s.status !== "PENDING" ? s.evaluationDate ? Date.parse(s.evaluationDate) || Date.now() : Date.now() : null;
  return {
    id: s.id,
    bet_date: s.date,
    week_key: s.weekKey || getIsoWeekKey(s.date),
    profile: s.profile,
    total_odds: Number(s.totalOdds || 1),
    effective_odds: Number(s.effectiveOdds ?? s.totalOdds ?? 1),
    legs: s.legs || [],
    status: s.status || "PENDING",
    engine_version: s.engineVersion || null,
    created_at: s.createdAt || Date.now(),
    settled_at: settledAt
  };
}
function mapSingleRowToItem(row) {
  return {
    id: String(row.id),
    fixtureId: String(row.fixture_id),
    espnEventId: row.espn_event_id ? String(row.espn_event_id) : void 0,
    sport: row.sport === "NBA" ? "NBA" : "SOCCER",
    matchTitle: String(row.match_title),
    homeTeamName: String(row.home_team || ""),
    awayTeamName: String(row.away_team || ""),
    leagueName: String(row.league || ""),
    matchDate: String(row.bet_date),
    matchTime: "",
    weekKey: String(row.week_key || getIsoWeekKey(String(row.bet_date))),
    marketKey: String(row.market_key),
    selectionLabel: String(row.selection_label),
    categoryLabel: String(row.category_label || ""),
    betType: row.bet_type === "HIGH_VALUE" ? "HIGH_VALUE" : "BANKER",
    probability: Number(row.probability || 0),
    fairMinOdd: Number(row.fair_odd || 1.3),
    estimatedBookieOdd: Number(row.estimated_odd || 1.4),
    valueEdgePct: Number(row.value_edge_pct || 0),
    // La base no guarda si la cuota era real; solo HIGH_VALUE la exigió siempre
    hasRealOdds: row.bet_type === "HIGH_VALUE",
    recommendedKellyStakePct: row.bet_type === "HIGH_VALUE" ? priceSelection(Number(row.probability || 0), Number(row.estimated_odd)).kellyStakePct : 0,
    reasoning: "",
    tacticalFactor: "",
    status: row.status || "PENDING",
    actualResult: row.actual_result || void 0,
    settledAt: row.settled_at ? Number(row.settled_at) : void 0,
    createdAt: Number(row.created_at || Date.now())
  };
}
function buildCanonicalSingleId(s) {
  const dateStr = String(s.matchDate || "").slice(0, 10) || new Date(Date.now() - 5 * 36e5).toISOString().slice(0, 10);
  const normId = normalizeMatchId(s.espnEventId || s.fixtureId) || String(s.fixtureId || "0");
  const mKey = String(s.marketKey || "PICK").replace(/[^a-zA-Z0-9_-]/g, "");
  return `single_${dateStr}_${normId}_${mKey}`;
}
async function loadParlayHistory(maxDays = 35) {
  const client = getSupabaseClient();
  const cutoff = getCutoffDateStr(maxDays);
  if (client) {
    try {
      const { data, error } = await client.from("gmetrics_parlay_history").select("*").gte("bet_date", cutoff).order("bet_date", { ascending: false }).order("created_at", { ascending: false }).limit(300);
      if (!error && Array.isArray(data)) {
        const tableSlips = data.map(mapParlayRowToSlip).filter(isNonSeedSlip);
        if (tableSlips.length > 0) {
          return { slips: tableSlips, storageMode: "table" };
        }
        const kvOld = await getSupabaseKvCache(PARLAY_KV_FALLBACK_KEY);
        const kvSlips = (kvOld?.data?.slips || []).filter((s) => isNonSeedSlip(s) && s.date >= cutoff);
        if (kvSlips.length > 0) {
          await client.from("gmetrics_parlay_history").upsert(kvSlips.map(mapSlipToParlayRow), { onConflict: "id", ignoreDuplicates: true });
          return { slips: kvSlips, storageMode: "table" };
        }
        return { slips: [], storageMode: "table" };
      }
      if (error && !isMissingTableError(error)) {
        console.warn("[ParlayHistory] query error:", error.message);
      }
    } catch (err) {
      console.warn("[ParlayHistory] load exception:", err);
    }
  }
  const kv = await getSupabaseKvCache(PARLAY_KV_FALLBACK_KEY);
  const slips = (kv?.data?.slips || []).filter((s) => isNonSeedSlip(s) && s.date >= cutoff).map((s) => ({ ...s, weekKey: s.weekKey || getIsoWeekKey(s.date) }));
  return { slips, storageMode: "kv_fallback" };
}
async function upsertParlayHistory(slips, replacePendingDate) {
  const cleanSlips = (slips || []).filter(isNonSeedSlip);
  const client = getSupabaseClient();
  if (client) {
    try {
      if (replacePendingDate) {
        const { error: delErr } = await client.from("gmetrics_parlay_history").delete().eq("bet_date", replacePendingDate).eq("status", "PENDING");
        if (delErr && isMissingTableError(delErr)) {
          throw new Error("MISSING_TABLE");
        }
      }
      if (cleanSlips.length > 0) {
        const ids = cleanSlips.map((s) => s.id);
        const { data: existingRows, error: selErr } = await client.from("gmetrics_parlay_history").select("id,status").in("id", ids);
        if (selErr && isMissingTableError(selErr)) {
          throw new Error("MISSING_TABLE");
        }
        const settledIds = new Set(
          (existingRows || []).filter((r) => r.status && r.status !== "PENDING").map((r) => String(r.id))
        );
        const toWrite = cleanSlips.filter((s) => !(s.status === "PENDING" && settledIds.has(s.id)));
        if (toWrite.length > 0) {
          const { error: upErr } = await client.from("gmetrics_parlay_history").upsert(toWrite.map(mapSlipToParlayRow), { onConflict: "id" });
          if (upErr) {
            if (isMissingTableError(upErr)) throw new Error("MISSING_TABLE");
            console.warn("[ParlayHistory] upsert error:", upErr.message);
            return false;
          }
        }
      }
      return true;
    } catch (err) {
      if (err?.message !== "MISSING_TABLE") {
        console.warn("[ParlayHistory] upsert exception:", err);
      }
    }
  }
  const kv = await getSupabaseKvCache(PARLAY_KV_FALLBACK_KEY);
  let pool = (kv?.data?.slips || []).filter(isNonSeedSlip);
  if (replacePendingDate) {
    pool = pool.filter((s) => !(s.date === replacePendingDate && s.status === "PENDING"));
  }
  const map = /* @__PURE__ */ new Map();
  pool.forEach((s) => map.set(s.id, s));
  cleanSlips.forEach((s) => {
    const prev = map.get(s.id);
    if (prev && prev.status !== "PENDING" && s.status === "PENDING") return;
    map.set(s.id, { ...s, weekKey: s.weekKey || getIsoWeekKey(s.date) });
  });
  const merged = Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 200);
  return setSupabaseKvCache(PARLAY_KV_FALLBACK_KEY, { updatedAt: Date.now(), slips: merged });
}
async function loadSinglesHistory(maxDays = 35) {
  const client = getSupabaseClient();
  const cutoff = getCutoffDateStr(maxDays);
  if (client) {
    try {
      const { data, error } = await client.from("gmetrics_singles_history").select("*").gte("bet_date", cutoff).order("bet_date", { ascending: false }).order("created_at", { ascending: false }).limit(800);
      if (!error && Array.isArray(data)) {
        return { singles: data.map(mapSingleRowToItem), storageMode: "table" };
      }
      if (error && !isMissingTableError(error)) {
        console.warn("[SinglesHistory] query error:", error.message);
      }
    } catch (err) {
      console.warn("[SinglesHistory] load exception:", err);
    }
  }
  const kv = await getSupabaseKvCache(SINGLES_KV_FALLBACK_KEY);
  const singles = (kv?.data?.singles || []).filter((s) => s && s.matchDate >= cutoff).map((s) => ({ ...s, weekKey: s.weekKey || getIsoWeekKey(s.matchDate) }));
  return { singles, storageMode: "kv_fallback" };
}
async function sealSinglesHistory(singles) {
  if (!singles || singles.length === 0) return 0;
  const now = Date.now();
  const normalized = singles.map((s) => {
    const id = buildCanonicalSingleId(s);
    const betDate = String(s.matchDate || "").slice(0, 10) || new Date(now - 5 * 36e5).toISOString().slice(0, 10);
    return {
      ...s,
      id,
      matchDate: betDate,
      weekKey: s.weekKey || getIsoWeekKey(betDate),
      status: "PENDING",
      createdAt: s.createdAt || now
    };
  });
  const client = getSupabaseClient();
  if (client) {
    try {
      const rows = normalized.map((s) => ({
        id: s.id,
        bet_date: s.matchDate,
        week_key: s.weekKey,
        fixture_id: String(s.fixtureId),
        espn_event_id: s.espnEventId ? String(s.espnEventId) : null,
        sport: s.sport || "SOCCER",
        league: s.leagueName || "",
        match_title: s.matchTitle,
        home_team: s.homeTeamName || "",
        away_team: s.awayTeamName || "",
        bet_type: s.betType,
        market_key: s.marketKey,
        selection_label: s.selectionLabel,
        category_label: s.categoryLabel || "",
        probability: Number(s.probability),
        fair_odd: Number(s.fairMinOdd),
        estimated_odd: Number(s.estimatedBookieOdd),
        value_edge_pct: Number(s.valueEdgePct),
        status: "PENDING",
        actual_result: null,
        created_at: s.createdAt,
        settled_at: null
      }));
      const { error } = await client.from("gmetrics_singles_history").upsert(rows, { onConflict: "id", ignoreDuplicates: true });
      if (!error) return rows.length;
      if (!isMissingTableError(error)) {
        console.warn("[SinglesHistory] seal error:", error.message);
        return 0;
      }
    } catch (err) {
      console.warn("[SinglesHistory] seal exception:", err);
    }
  }
  const kv = await getSupabaseKvCache(SINGLES_KV_FALLBACK_KEY);
  const existing = kv?.data?.singles || [];
  const map = /* @__PURE__ */ new Map();
  existing.forEach((item) => map.set(item.id, item));
  let added = 0;
  normalized.forEach((item) => {
    if (!map.has(item.id)) {
      map.set(item.id, item);
      added++;
    }
  });
  if (added > 0) {
    const merged = Array.from(map.values()).sort((a, b) => b.matchDate.localeCompare(a.matchDate) || (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 800);
    await setSupabaseKvCache(SINGLES_KV_FALLBACK_KEY, { updatedAt: now, singles: merged });
  }
  return added;
}
async function updateSinglesSettlement(updates) {
  if (!updates || updates.length === 0) return 0;
  const client = getSupabaseClient();
  let updatedCount = 0;
  if (client) {
    try {
      let useFallback = false;
      for (const u of updates) {
        const { error } = await client.from("gmetrics_singles_history").update({
          status: u.status,
          actual_result: u.actualResult,
          settled_at: u.settledAt
        }).eq("id", u.id).eq("status", "PENDING");
        if (error) {
          if (isMissingTableError(error)) {
            useFallback = true;
            break;
          }
        } else {
          updatedCount++;
        }
      }
      if (!useFallback) return updatedCount;
    } catch {
    }
  }
  const kv = await getSupabaseKvCache(SINGLES_KV_FALLBACK_KEY);
  const pool = kv?.data?.singles || [];
  if (pool.length === 0) return 0;
  const updMap = new Map(updates.map((u) => [u.id, u]));
  const next = pool.map((s) => {
    const u = updMap.get(s.id);
    if (u && (!s.status || s.status === "PENDING")) {
      updatedCount++;
      return { ...s, status: u.status, actualResult: u.actualResult, settledAt: u.settledAt };
    }
    return s;
  });
  if (updatedCount > 0) {
    await setSupabaseKvCache(SINGLES_KV_FALLBACK_KEY, { updatedAt: Date.now(), singles: next });
  }
  return updatedCount;
}
async function purgeOldParlaysAndSingles(maxDays = 35) {
  const client = getSupabaseClient();
  const cutoff = getCutoffDateStr(maxDays);
  let purgedParlays = 0;
  let purgedSingles = 0;
  if (client) {
    try {
      const pQuery = client.from("gmetrics_parlay_history").delete({ count: "exact" });
      const pRes = maxDays <= 0 ? await pQuery.gte("created_at", 0) : await pQuery.lt("bet_date", cutoff);
      if (!pRes.error) purgedParlays = pRes.count || 0;
    } catch {
    }
    try {
      const sQuery = client.from("gmetrics_singles_history").delete({ count: "exact" });
      const sRes = maxDays <= 0 ? await sQuery.gte("created_at", 0) : await sQuery.lt("bet_date", cutoff);
      if (!sRes.error) purgedSingles = sRes.count || 0;
    } catch {
    }
  }
  try {
    const kvP = await getSupabaseKvCache(PARLAY_KV_FALLBACK_KEY);
    if (kvP?.data?.slips) {
      const kept = maxDays <= 0 ? [] : kvP.data.slips.filter((s) => s.date >= cutoff);
      if (kept.length !== kvP.data.slips.length) {
        purgedParlays = Math.max(purgedParlays, kvP.data.slips.length - kept.length);
        await setSupabaseKvCache(PARLAY_KV_FALLBACK_KEY, { updatedAt: Date.now(), slips: kept });
      }
    }
  } catch {
  }
  try {
    const kvS = await getSupabaseKvCache(SINGLES_KV_FALLBACK_KEY);
    if (kvS?.data?.singles) {
      const kept = maxDays <= 0 ? [] : kvS.data.singles.filter((s) => s.matchDate >= cutoff);
      if (kept.length !== kvS.data.singles.length) {
        purgedSingles = Math.max(purgedSingles, kvS.data.singles.length - kept.length);
        await setSupabaseKvCache(SINGLES_KV_FALLBACK_KEY, { updatedAt: Date.now(), singles: kept });
      }
    }
  } catch {
  }
  return { purgedParlays, purgedSingles };
}
function isMissingColumnError(error) {
  return error?.code === "42703" || error?.code === "PGRST204";
}
var PREDICTION_BASE_COLUMNS = "id, match_id, market, predicted_probability, odds_at_pick, odds_at_close, actual_result, created_at";
var PREDICTION_CLOSE_COLUMNS = "odds_is_real, model_version, kickoff_at, close_source, close_fair_prob, close_line, close_checked_at";
async function upsertModelPredictions(rows) {
  const client = getSupabaseClient();
  if (!client || rows.length === 0) return 0;
  const base = rows.map((r) => ({
    match_id: r.match_id,
    market: r.market,
    predicted_probability: r.predicted_probability,
    odds_at_pick: r.odds_at_pick,
    odds_at_close: null,
    actual_result: null
  }));
  const full = base.map((row, i) => ({
    ...row,
    odds_is_real: Boolean(rows[i].has_real_odds),
    model_version: rows[i].model_version ?? null
  }));
  const insert = (payload) => client.from("model_predictions").upsert(payload, { onConflict: "match_id,market", ignoreDuplicates: true });
  try {
    let { error } = await insert(full);
    if (isMissingColumnError(error)) ({ error } = await insert(base));
    if (error) {
      console.warn("[Backtesting] upsert error:", error.message);
      return 0;
    }
    return base.length;
  } catch (err) {
    console.warn("[Backtesting] upsert exception:", err);
    return 0;
  }
}
async function fetchSettledPredictionsForReport(maxRows = 1e4) {
  const client = getSupabaseClient();
  if (!client) return { rows: [], migrationPending: false };
  const PAGE = 1e3;
  let columns = `${PREDICTION_BASE_COLUMNS}, ${PREDICTION_CLOSE_COLUMNS}`;
  let migrationPending = false;
  const rows = [];
  while (rows.length < maxRows) {
    const { data, error } = await client.from("model_predictions").select(columns).not("actual_result", "is", null).order("id", { ascending: false }).range(rows.length, rows.length + PAGE - 1);
    if (isMissingColumnError(error) && !migrationPending) {
      migrationPending = true;
      columns = PREDICTION_BASE_COLUMNS;
      continue;
    }
    if (error) throw new Error(error.message);
    rows.push(...data || []);
    if (!data || data.length < PAGE) break;
  }
  return { rows, migrationPending };
}
async function fetchPredictionsWithoutClosing(limit = 1e3) {
  const client = getSupabaseClient();
  if (!client) return { rows: [], total: 0 };
  const { data, count, error } = await client.from("model_predictions").select("id, match_id, market", { count: "exact" }).not("actual_result", "is", null).is("close_checked_at", null).order("created_at", { ascending: false }).limit(limit);
  if (error || !data) return { rows: [], total: 0 };
  return { rows: data, total: count ?? data.length };
}
async function saveMatchClosing(update) {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const results = await Promise.all(
      update.priced.map(
        ({ id, closing }) => client.from("model_predictions").update({
          odds_at_close: closing.odd,
          close_fair_prob: closing.fairProb === null ? null : Number(closing.fairProb.toFixed(5)),
          close_line: closing.line,
          close_source: closing.fairProb === null ? null : "espn_close"
        }).eq("id", id)
      )
    );
    if (results.some((r) => r.error)) return false;
    const { error } = await client.from("model_predictions").update({ kickoff_at: update.kickoffAt, close_checked_at: (/* @__PURE__ */ new Date()).toISOString() }).in("id", update.rowIds);
    return !error;
  } catch {
    return false;
  }
}
async function fetchRecentModelPredictions(limit = 100, status = "all") {
  const client = getSupabaseClient();
  if (!client) return [];
  const safeLimit = Math.min(500, Math.max(10, Math.round(limit)));
  const run = (columns) => {
    let query = client.from("model_predictions").select(columns);
    if (status === "settled") {
      query = query.not("actual_result", "is", null);
    } else if (status === "pending") {
      query = query.is("actual_result", null);
    }
    return query.order("created_at", { ascending: false }).limit(safeLimit);
  };
  try {
    let { data, error } = await run(`${PREDICTION_BASE_COLUMNS}, ${PREDICTION_CLOSE_COLUMNS}`);
    if (isMissingColumnError(error)) ({ data, error } = await run(PREDICTION_BASE_COLUMNS));
    if (error || !data) return [];
    return data;
  } catch {
    return [];
  }
}
async function fetchModelPredictionCounts() {
  const client = getSupabaseClient();
  if (!client) return { total: 0, settled: 0, pending: 0 };
  try {
    const [totalRes, settledRes] = await Promise.all([
      client.from("model_predictions").select("id", { count: "exact", head: true }),
      client.from("model_predictions").select("id", { count: "exact", head: true }).not("actual_result", "is", null)
    ]);
    const total = totalRes.count ?? 0;
    const settled = settledRes.count ?? 0;
    const pending = Math.max(0, total - settled);
    return { total, settled, pending };
  } catch {
    return { total: 0, settled: 0, pending: 0 };
  }
}
async function fetchPendingModelPredictions(daysBack = 7) {
  const client = getSupabaseClient();
  if (!client) return [];
  const safeDays = Math.min(21, Math.max(1, Math.round(daysBack)));
  const cutoffIso = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1e3).toISOString();
  const minAgeIso = new Date(Date.now() - 2 * 60 * 60 * 1e3).toISOString();
  try {
    const PAGE = 1e3;
    const rows = [];
    while (rows.length < 1e4) {
      const { data, error } = await client.from("model_predictions").select("id, match_id, market, created_at").is("actual_result", null).gte("created_at", cutoffIso).lte("created_at", minAgeIso).not("market", "in", "(half_2h_goal,shots_on_target)").order("id", { ascending: false }).range(rows.length, rows.length + PAGE - 1);
      if (error || !data) break;
      rows.push(...data);
      if (data.length < PAGE) break;
    }
    return rows;
  } catch {
    return [];
  }
}
async function purgeStalePendingModelPredictions(maxPendingDays = 14) {
  const client = getSupabaseClient();
  if (!client) return 0;
  const safeDays = Math.min(30, Math.max(7, Math.round(maxPendingDays)));
  const cutoffIso = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1e3).toISOString();
  try {
    const { count, error } = await client.from("model_predictions").delete({ count: "exact" }).is("actual_result", null).lt("created_at", cutoffIso);
    if (error) {
      console.warn("[Backtesting] purge stale pending error:", error.message);
      return 0;
    }
    return typeof count === "number" ? count : 0;
  } catch (err) {
    console.warn("[Backtesting] purge stale pending exception:", err);
    return 0;
  }
}
async function updateModelPredictionResultsBatch(wonIds, lostIds) {
  const client = getSupabaseClient();
  if (!client) return 0;
  let settled = 0;
  const CHUNK = 200;
  const runChunks = async (ids, outcome) => {
    const clean = ids.filter((id) => Number.isFinite(id));
    for (let i = 0; i < clean.length; i += CHUNK) {
      const slice = clean.slice(i, i + CHUNK);
      try {
        const { error } = await client.from("model_predictions").update({ actual_result: outcome }).in("id", slice).is("actual_result", null);
        if (!error) settled += slice.length;
      } catch {
      }
    }
  };
  if (wonIds.length > 0) await runChunks(wonIds, 1);
  if (lostIds.length > 0) await runChunks(lostIds, 0);
  return settled;
}
async function purgeOldModelPredictions(retentionDays = 180) {
  const client = getSupabaseClient();
  if (!client) return 0;
  const safeDays = Math.min(365, Math.max(30, Math.round(retentionDays)));
  const cutoffIso = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1e3).toISOString();
  try {
    const { count, error } = await client.from("model_predictions").delete({ count: "exact" }).lt("created_at", cutoffIso);
    if (error) {
      console.warn("[Backtesting] purge error:", error.message);
      return 0;
    }
    return typeof count === "number" ? count : 0;
  } catch (err) {
    console.warn("[Backtesting] purge exception:", err);
    return 0;
  }
}

// src/services/backtesting.ts
var MODEL_VERSION = "2026-12-27";
function normalizeProbability01(prob) {
  if (!Number.isFinite(prob)) return 0;
  const scaled = prob > 1 ? prob / 100 : prob;
  return Math.max(0, Math.min(1, scaled));
}
function calculateBrierScore(predictions) {
  const settled = (predictions || []).filter(
    (p) => p && (p.actual_result === 0 || p.actual_result === 1) && Number.isFinite(Number(p.predicted_probability))
  );
  if (settled.length === 0) {
    return {
      brierScore: null,
      sampleSize: 0,
      hitRate: null,
      avgPredictedProb: null,
      calibrationError: null
    };
  }
  let squaredErrorSum = 0;
  let probSum = 0;
  let wins = 0;
  for (const row of settled) {
    const p = normalizeProbability01(Number(row.predicted_probability));
    const y = Number(row.actual_result) === 1 ? 1 : 0;
    squaredErrorSum += (p - y) * (p - y);
    probSum += p;
    wins += y;
  }
  const n = settled.length;
  const brierScore = Number((squaredErrorSum / n).toFixed(4));
  const hitRate = Number((wins / n * 100).toFixed(1));
  const avgPredictedProb = Number((probSum / n * 100).toFixed(1));
  const calibrationError = Number((hitRate - avgPredictedProb).toFixed(1));
  return {
    brierScore,
    sampleSize: n,
    hitRate,
    avgPredictedProb,
    calibrationError
  };
}
var MIN_MATCHES_FOR_VERDICT = 100;
var MIN_VALUE_EDGE = 0.02;
function clusteredMean(items) {
  if (items.length === 0) return null;
  const n = items.length;
  const mean = items.reduce((sum, it) => sum + it.value, 0) / n;
  const residuals = /* @__PURE__ */ new Map();
  for (const it of items) residuals.set(it.cluster, (residuals.get(it.cluster) ?? 0) + it.value - mean);
  const matches = residuals.size;
  if (matches < 2) return { mean, low: null, high: null, picks: n, matches };
  const squares = Array.from(residuals.values()).reduce((sum, r) => sum + r * r, 0);
  const margin = 1.96 * (Math.sqrt(squares * (matches / (matches - 1))) / n);
  return { mean, low: mean - margin, high: mean + margin, picks: n, matches };
}
var isSettled = (r) => r.actual_result === 0 || r.actual_result === 1;
var validOdd = (v) => Number.isFinite(Number(v)) && Number(v) > 1;
var hasClose = (r) => r.close_source === "espn_close" && Number(r.close_fair_prob) > 0 && Number(r.close_fair_prob) < 1;
function marketGroup(market) {
  const m = String(market || "").toLowerCase();
  const variable = m.match(/^(corners|cards|nba)_(over|under)_/);
  return variable ? `${variable[1]}_${variable[2]}` : m;
}
function compareWithClose(rows) {
  const closed = rows.filter(hasClose);
  if (closed.length === 0) return null;
  const n = closed.length;
  let model = 0;
  let market = 0;
  let marketProb = 0;
  const advantages = [];
  for (const r of closed) {
    const y = Number(r.actual_result);
    const errModel = (normalizeProbability01(Number(r.predicted_probability)) - y) ** 2;
    const errMarket = (Number(r.close_fair_prob) - y) ** 2;
    model += errModel;
    market += errMarket;
    marketProb += Number(r.close_fair_prob);
    advantages.push({ cluster: r.match_id, value: errMarket - errModel });
  }
  const advantage = clusteredMean(advantages);
  return {
    picks: n,
    matches: advantage.matches,
    modelBrier: Number((model / n).toFixed(4)),
    marketBrier: Number((market / n).toFixed(4)),
    avgMarketProb: Number((marketProb / n * 100).toFixed(1)),
    advantage,
    roiAtClose: clusteredMean(
      closed.filter((r) => validOdd(r.odds_at_close)).map((r) => ({ cluster: r.match_id, value: profitPercent(r, Number(r.odds_at_close)) }))
    )
  };
}
var profitPercent = (r, odd) => (Number(r.actual_result) === 1 ? odd - 1 : -1) * 100;
var calibrationGap = (rows) => clusteredMean(
  rows.map((r) => ({
    cluster: r.match_id,
    value: (Number(r.actual_result) - normalizeProbability01(Number(r.predicted_probability))) * 100
  }))
);
function buildBacktestReport(predictions) {
  const settledRows = (predictions || []).filter(
    (r) => r && isSettled(r) && Number.isFinite(Number(r.predicted_probability))
  );
  const likelyBttsYes = new Set(
    settledRows.filter((r) => r.market.toLowerCase() === "btts_yes" && Number(r.predicted_probability) >= 0.5).map((r) => r.match_id)
  );
  const excluded = { duplicatedBtts: 0, afterKickoff: 0 };
  const rows = settledRows.filter((r) => {
    if (r.market.toLowerCase() === "btts_no" && Number(r.predicted_probability) >= 0.5 && likelyBttsYes.has(r.match_id)) {
      excluded.duplicatedBtts += 1;
      return false;
    }
    if (r.kickoff_at && r.created_at && Date.parse(r.created_at) >= Date.parse(r.kickoff_at)) {
      excluded.afterKickoff += 1;
      return false;
    }
    return true;
  });
  const vsClose = compareWithClose(rows);
  let verdict = "INSUFFICIENT";
  if (vsClose && vsClose.matches >= MIN_MATCHES_FOR_VERDICT) {
    const { low, high } = vsClose.advantage;
    verdict = low !== null && low > 0 ? "MODEL_BETTER" : high !== null && high < 0 ? "MARKET_BETTER" : "NO_DIFFERENCE";
  }
  const realPicks = rows.filter((r) => r.odds_is_real === true && validOdd(r.odds_at_pick));
  const clvRows = realPicks.filter((r) => r.close_source === "espn_close" && validOdd(r.odds_at_close));
  const clvMean = clusteredMean(
    clvRows.map((r) => ({
      cluster: r.match_id,
      value: (Number(r.odds_at_pick) / Number(r.odds_at_close) - 1) * 100
    }))
  );
  const calibration = [];
  for (let from = 0; from < 100; from += 10) {
    const bin = rows.filter((r) => {
      const p = normalizeProbability01(Number(r.predicted_probability)) * 100;
      return p >= from && (p < from + 10 || from === 90 && p === 100);
    });
    const s = calculateBrierScore(bin);
    if (s.sampleSize > 0) {
      calibration.push({ from, to: from + 10, picks: s.sampleSize, predicted: s.avgPredictedProb, actual: s.hitRate });
    }
  }
  const groups = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const key = marketGroup(r.market);
    groups.set(key, [...groups.get(key) || [], r]);
  }
  const markets = Array.from(groups.entries()).map(([market, list2]) => {
    const summary = calculateBrierScore(list2);
    const rate = list2.filter((r) => Number(r.actual_result) === 1).length / list2.length;
    const baseBrier = rate * (1 - rate);
    return {
      market,
      summary,
      gap: calibrationGap(list2),
      skillVsBaseRate: baseBrier > 0 ? Number((1 - summary.brierScore / baseBrier).toFixed(3)) : null,
      vsClose: compareWithClose(list2)
    };
  }).sort((a, b) => b.summary.sampleSize - a.summary.sampleSize);
  return {
    settled: rows.length,
    matches: new Set(rows.map((r) => r.match_id)).size,
    excluded,
    overall: calculateBrierScore(rows),
    gap: calibrationGap(rows),
    vsClose,
    verdict,
    clv: clvMean && {
      ...clvMean,
      beatCloseRate: Number(
        (clvRows.filter((r) => Number(r.odds_at_pick) > Number(r.odds_at_close)).length / clvRows.length * 100).toFixed(1)
      )
    },
    valuePicks: clusteredMean(
      realPicks.filter((r) => normalizeProbability01(Number(r.predicted_probability)) * Number(r.odds_at_pick) - 1 >= MIN_VALUE_EDGE).map((r) => ({ cluster: r.match_id, value: profitPercent(r, Number(r.odds_at_pick)) }))
    ),
    calibration,
    markets
  };
}
var SESSION_SENT_KEY = "gmetrics_model_predictions_sent_v1";
var MAX_BATCH_SIZE = 50;
var FLUSH_DELAY_MS = 1500;
var sentKeysMemory = /* @__PURE__ */ new Set();
var pendingQueue = [];
var flushTimer = null;
var initializedFromStorage = false;
function hydrateSentKeys() {
  if (initializedFromStorage || typeof window === "undefined") return;
  initializedFromStorage = true;
  try {
    const raw = sessionStorage.getItem(SESSION_SENT_KEY);
    if (!raw) return;
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      for (const k of arr) {
        if (typeof k === "string") sentKeysMemory.add(k);
      }
    }
  } catch {
  }
}
function persistSentKeys() {
  if (typeof window === "undefined") return;
  try {
    const recent = Array.from(sentKeysMemory).slice(-1500);
    sessionStorage.setItem(SESSION_SENT_KEY, JSON.stringify(recent));
  } catch {
  }
}
async function flushPredictionQueue() {
  flushTimer = null;
  if (pendingQueue.length === 0 || typeof window === "undefined") return;
  const batch = pendingQueue.splice(0, MAX_BATCH_SIZE);
  try {
    await fetch("/api/backtesting/predictions", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ predictions: batch })
    });
  } catch {
  }
}
function enqueuePrediction(rec) {
  if (typeof window === "undefined") return;
  hydrateSentKeys();
  const dedupeKey = `${rec.match_id}::${rec.market}`;
  if (sentKeysMemory.has(dedupeKey)) return;
  sentKeysMemory.add(dedupeKey);
  persistSentKeys();
  pendingQueue.push(rec);
  if (pendingQueue.length >= MAX_BATCH_SIZE) {
    if (flushTimer) clearTimeout(flushTimer);
    void flushPredictionQueue();
  } else if (!flushTimer) {
    flushTimer = setTimeout(() => {
      void flushPredictionQueue();
    }, FLUSH_DELAY_MS);
  }
}
function mapTopPickMarketKey(analysis) {
  const top = analysis.verdict?.topSafePick;
  if (!top) return "1X2";
  const label = String(top.label || "").toLowerCase();
  if (top.id === "goals_over15") return "over_1.5";
  if (top.id === "goals_under35") return "under_3.5";
  if (top.id === "dc_1x") return "dc_1x";
  if (top.id === "dc_x2") return "dc_x2";
  if (top.id === "btts_pick") return isBttsNoLabel(label) ? "btts_no" : "btts_yes";
  if (top.id === "winner_1x2") {
    return analysis.dixonColes.pHomeWin >= analysis.dixonColes.pAwayWin ? "1X2_HOME" : "1X2_AWAY";
  }
  if (top.category === "CORNERS") {
    const m = label.match(/(\d+(?:\.\d+)?)/);
    return `corners_${label.includes("menos") ? "under" : "over"}_${m ? m[1] : "8.5"}`;
  }
  if (top.category === "CARDS") {
    const m = label.match(/(\d+(?:\.\d+)?)/);
    return `cards_${label.includes("menos") ? "under" : "over"}_${m ? m[1] : "3.5"}`;
  }
  return String(top.id || top.category || "1X2").toLowerCase();
}
function enqueueMarketProbability(matchId, market, probPct, explicitOdd, hasRealOdds = false) {
  if (!Number.isFinite(probPct) || probPct <= 0) return;
  const clampedProb = Math.max(1, Math.min(99, probPct));
  const hasExplicit = Number.isFinite(explicitOdd) && explicitOdd > 1 && explicitOdd <= 100;
  const computedOdd = hasExplicit ? explicitOdd : Math.min(100, Math.max(1.01, 100 / clampedProb));
  enqueuePrediction({
    match_id: matchId,
    market,
    predicted_probability: Number((clampedProb / 100).toFixed(4)),
    odds_at_pick: Number(computedOdd.toFixed(2)),
    odds_at_close: null,
    actual_result: null,
    has_real_odds: Boolean(hasRealOdds && hasExplicit),
    model_version: MODEL_VERSION
  });
}
function parseRecommendedLineKey(prefix, label) {
  const clean = String(label || "").toLowerCase();
  const match = clean.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const dir = clean.includes("menos") || clean.includes("under") ? "under" : "over";
  return `${prefix}_${dir}_${match[1]}`;
}
function isBeforeKickoff(fixture, nowMs = Date.now()) {
  return fixture.status === "SCHEDULED" && Number(fixture.startTimestamp) > nowMs;
}
function recordModelPredictionFromAnalysis(fixture, analysis) {
  if (typeof window === "undefined") return;
  if (!fixture || !isBeforeKickoff(fixture)) return;
  const matchId = String(fixture.espnEventId || fixture.id || "").trim();
  if (!matchId) return;
  const mo = analysis.marketOdds;
  const ext = fixture.externalOdds;
  const realHomeOdd = typeof ext?.homeOdds === "number" && Number.isFinite(ext.homeOdds) && ext.homeOdds > 1 ? ext.homeOdds : void 0;
  const realAwayOdd = typeof ext?.awayOdds === "number" && Number.isFinite(ext.awayOdds) && ext.awayOdds > 1 ? ext.awayOdds : void 0;
  const realDrawOdd = typeof ext?.drawOdds === "number" && Number.isFinite(ext.drawOdds) && ext.drawOdds > 1 ? ext.drawOdds : void 0;
  if (mo?.valueBetDetected && mo.valueSide) {
    const sideProb = mo.valueSide === "1" ? analysis.dixonColes.pHomeWin : mo.valueSide === "2" ? analysis.dixonColes.pAwayWin : analysis.dixonColes.pDraw;
    const realSideOdd = mo.valueSide === "1" ? realHomeOdd : mo.valueSide === "2" ? realAwayOdd : realDrawOdd;
    const sideOdd = realSideOdd ?? (mo.valueSide === "1" ? mo.bookmakerHomeOdds : mo.valueSide === "2" ? mo.bookmakerAwayOdds : mo.bookmakerDrawOdds);
    const market = mo.valueSide === "1" ? "1X2_HOME" : mo.valueSide === "2" ? "1X2_AWAY" : "1X2_DRAW";
    if (Number.isFinite(sideOdd) && sideOdd > 1 && Number.isFinite(sideProb)) {
      enqueueMarketProbability(matchId, market, sideProb, sideOdd, Boolean(realSideOdd));
    }
  }
  const top = analysis.verdict?.topSafePick;
  if (top && Number.isFinite(top.probability) && Number.isFinite(top.fairOdd) && top.fairOdd > 1) {
    const mappedTopKey = mapTopPickMarketKey(analysis);
    if (mappedTopKey !== "half_2h_goal" && mappedTopKey !== "shots_on_target") {
      enqueueMarketProbability(matchId, mappedTopKey, top.probability, top.fairOdd, false);
    }
  }
  const dc = analysis.dixonColes;
  if (dc) {
    if (dc.pHomeWin >= dc.pDraw && dc.pHomeWin >= dc.pAwayWin) {
      enqueueMarketProbability(
        matchId,
        "1X2_HOME",
        dc.pHomeWin,
        realHomeOdd ?? mo?.bookmakerHomeOdds ?? dc.fairOddsHome,
        Boolean(realHomeOdd)
      );
    } else if (dc.pAwayWin >= dc.pDraw) {
      enqueueMarketProbability(
        matchId,
        "1X2_AWAY",
        dc.pAwayWin,
        realAwayOdd ?? mo?.bookmakerAwayOdds ?? dc.fairOddsAway,
        Boolean(realAwayOdd)
      );
    } else {
      enqueueMarketProbability(
        matchId,
        "1X2_DRAW",
        dc.pDraw,
        realDrawOdd ?? mo?.bookmakerDrawOdds ?? dc.fairOddsDraw,
        Boolean(realDrawOdd)
      );
    }
  }
  const gm = analysis.goalsMarket;
  if (gm) {
    enqueueMarketProbability(matchId, "over_1.5", gm.over15);
    enqueueMarketProbability(matchId, "over_2.5", gm.over25);
    enqueueMarketProbability(matchId, "under_3.5", gm.under35);
    if (gm.bttsYes >= gm.bttsNo) {
      enqueueMarketProbability(matchId, "btts_yes", gm.bttsYes);
    } else {
      enqueueMarketProbability(matchId, "btts_no", gm.bttsNo);
    }
    if (gm.doubleChance1X >= gm.doubleChanceX2) {
      enqueueMarketProbability(matchId, "dc_1x", gm.doubleChance1X);
    } else {
      enqueueMarketProbability(matchId, "dc_x2", gm.doubleChanceX2);
    }
  }
  const cm = analysis.cornersMarket;
  if (cm && Number.isFinite(cm.recommendedProb)) {
    const cornersKey = parseRecommendedLineKey("corners", cm.recommendedLine);
    if (cornersKey) {
      enqueueMarketProbability(matchId, cornersKey, cm.recommendedProb, cm.recommendedOdd);
    }
  }
  const rc = analysis.refereeCards;
  if (rc && Number.isFinite(rc.recommendedCardProb)) {
    const cardsKey = parseRecommendedLineKey("cards", rc.recommendedCardPick);
    if (cardsKey) {
      enqueueMarketProbability(matchId, cardsKey, rc.recommendedCardProb, rc.recommendedCardOdd);
    }
  }
}
function recordNBAModelPredictionFromAnalysis(fixture, analysis) {
  if (typeof window === "undefined") return;
  if (!fixture || !isBeforeKickoff(fixture)) return;
  const matchId = String(fixture.espnEventId || fixture.id || "").trim();
  if (!matchId) return;
  const mo = analysis.marketOdds;
  const realHomeMl = fixture.externalOdds?.homeMoneyline || fixture.currentOdds?.homeMoneyline;
  const realAwayMl = fixture.externalOdds?.awayMoneyline || fixture.currentOdds?.awayMoneyline;
  const hasRealHomeMl = typeof realHomeMl === "number" && Number.isFinite(realHomeMl) && realHomeMl > 1.02;
  const hasRealAwayMl = typeof realAwayMl === "number" && Number.isFinite(realAwayMl) && realAwayMl > 1.02;
  if (Number.isFinite(analysis.pHomeWin) && Number.isFinite(analysis.pAwayWin)) {
    if (analysis.pHomeWin >= analysis.pAwayWin) {
      enqueueMarketProbability(
        matchId,
        "nba_ml_home",
        analysis.pHomeWin,
        hasRealHomeMl ? realHomeMl : mo?.bookmakerHomeOdds || mo?.fairHomeOdds,
        hasRealHomeMl
      );
    } else {
      enqueueMarketProbability(
        matchId,
        "nba_ml_away",
        analysis.pAwayWin,
        hasRealAwayMl ? realAwayMl : mo?.bookmakerAwayOdds || mo?.fairAwayOdds,
        hasRealAwayMl
      );
    }
  }
  const rawRealTotal = fixture.externalOdds?.totalPoint ?? fixture.currentOdds?.total ?? parseMarketLine(fixture.consensusOdds?.total);
  const hasRealBookieTotal = typeof rawRealTotal === "number" && Number.isFinite(rawRealTotal) && rawRealTotal > 50;
  const realOverOdd = fixture.externalOdds?.overOdds || fixture.currentOdds?.overOdds;
  const realUnderOdd = fixture.externalOdds?.underOdds || fixture.currentOdds?.underOdds;
  const hasRealOverOdd = typeof realOverOdd === "number" && Number.isFinite(realOverOdd) && realOverOdd > 1.05;
  const hasRealUnderOdd = typeof realUnderOdd === "number" && Number.isFinite(realUnderOdd) && realUnderOdd > 1.05;
  const totalLine = hasRealBookieTotal ? rawRealTotal : analysis.fairTotalLine;
  const projectedTotal = analysis.preMatchTotalPoints ?? analysis.projectedTotalPoints;
  if (Number.isFinite(totalLine) && totalLine > 50 && Number.isFinite(projectedTotal)) {
    const lineLabel = Number(totalLine.toFixed(1));
    const isFiba = Boolean(fixture.league?.id && fixture.league.id !== "nba");
    const sigma = isFiba ? 11.5 : 13.5;
    let overProbForLine;
    if (hasRealBookieTotal) {
      const z = (projectedTotal - totalLine) / sigma;
      const rawOver = 100 / (1 + Math.exp(-Math.max(-10, Math.min(10, z))));
      overProbForLine = Number((rawOver * 0.72 + 50 * 0.28).toFixed(1));
    } else {
      const z = (projectedTotal - totalLine) / sigma;
      const rawOver = 100 / (1 + Math.exp(-Math.max(-10, Math.min(10, z))));
      overProbForLine = Number((rawOver * 0.8 + 50 * 0.2).toFixed(1));
    }
    const underProbForLine = Number((100 - overProbForLine).toFixed(1));
    if (Number.isFinite(overProbForLine) && Number.isFinite(underProbForLine)) {
      if (overProbForLine >= underProbForLine) {
        enqueueMarketProbability(
          matchId,
          `nba_over_${lineLabel}`,
          overProbForLine,
          hasRealBookieTotal && hasRealOverOdd ? realOverOdd : void 0,
          Boolean(hasRealBookieTotal && hasRealOverOdd)
        );
      } else {
        enqueueMarketProbability(
          matchId,
          `nba_under_${lineLabel}`,
          underProbForLine,
          hasRealBookieTotal && hasRealUnderOdd ? realUnderOdd : void 0,
          Boolean(hasRealBookieTotal && hasRealUnderOdd)
        );
      }
    }
  }
}
function evaluateModelPredictionOutcome(market, match) {
  if (!match || !Number.isFinite(match.homeScore) || !Number.isFinite(match.awayScore)) {
    return null;
  }
  const m = String(market || "").trim().toLowerCase();
  if (match.wentToExtraTime && !m.startsWith("nba_")) return null;
  const h = match.homeScore;
  const a = match.awayScore;
  const totalGoals = h + a;
  if (m === "1x2_home") return h > a ? 1 : 0;
  if (m === "1x2_away") return a > h ? 1 : 0;
  if (m === "1x2_draw") return h === a ? 1 : 0;
  if (m === "dc_1x") return h >= a ? 1 : 0;
  if (m === "dc_x2") return a >= h ? 1 : 0;
  if (m === "btts_yes") return h > 0 && a > 0 ? 1 : 0;
  if (m === "btts_no") return h === 0 || a === 0 ? 1 : 0;
  const overGoals = m.match(/^over_(\d+(?:\.\d+)?)$/);
  if (overGoals) return totalGoals > parseFloat(overGoals[1]) ? 1 : 0;
  const underGoals = m.match(/^under_(\d+(?:\.\d+)?)$/);
  if (underGoals) return totalGoals < parseFloat(underGoals[1]) ? 1 : 0;
  const cornersMatch = m.match(/^corners_(over|under)_(\d+(?:\.\d+)?)$/);
  if (cornersMatch) {
    if (match.corners === null || match.corners === void 0 || !Number.isFinite(match.corners)) {
      return null;
    }
    const line = parseFloat(cornersMatch[2]);
    return cornersMatch[1] === "over" ? match.corners > line ? 1 : 0 : match.corners < line ? 1 : 0;
  }
  const cardsMatch = m.match(/^cards_(over|under)_(\d+(?:\.\d+)?)$/);
  if (cardsMatch) {
    if (match.yellowCards === null || match.yellowCards === void 0 || !Number.isFinite(match.yellowCards)) {
      return null;
    }
    const totalCards = match.yellowCards + (Number.isFinite(match.redCards ?? NaN) ? Number(match.redCards) : 0);
    const line = parseFloat(cardsMatch[2]);
    return cardsMatch[1] === "over" ? totalCards > line ? 1 : 0 : totalCards < line ? 1 : 0;
  }
  if (m === "nba_ml_home") return h > a ? 1 : a > h ? 0 : null;
  if (m === "nba_ml_away") return a > h ? 1 : h > a ? 0 : null;
  const nbaTotals = m.match(/^nba_(over|under)_(\d+(?:\.\d+)?)$/);
  if (nbaTotals) {
    const line = parseFloat(nbaTotals[2]);
    if (totalGoals === line) return null;
    return nbaTotals[1] === "over" ? totalGoals > line ? 1 : 0 : totalGoals < line ? 1 : 0;
  }
  return null;
}

// src/services/closingOdds.ts
function americanPrice(raw) {
  const text2 = String(raw?.american ?? raw ?? "").trim().toUpperCase();
  if (!text2) return void 0;
  if (text2 === "EVEN" || text2 === "EV") return 2;
  const n = Number(text2.replace("+", ""));
  if (!Number.isFinite(n) || Math.abs(n) < 100) return void 0;
  return Number((n > 0 ? 1 + n / 100 : 1 + 100 / Math.abs(n)).toFixed(4));
}
function removeMargin(odds) {
  if (odds.some((o) => !o || o <= 1)) return null;
  const implied = odds.map((o) => 1 / o);
  const sum = implied.reduce((a, b) => a + b, 0);
  if (sum < 0.99 || sum > 1.3) return null;
  return implied.map((p) => p / sum);
}
function parseEspnClosingOdds(payload) {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const candidates = items.filter((it) => !/live/i.test(String(it?.provider?.name || ""))).sort((a, b) => Number(b?.provider?.priority ?? 0) - Number(a?.provider?.priority ?? 0));
  for (const it of candidates) {
    const totalLine = Number(it?.close?.total?.american ?? NaN);
    const closing = {
      provider: String(it?.provider?.name || "ESPN"),
      home: americanPrice(it?.homeTeamOdds?.close?.moneyLine),
      away: americanPrice(it?.awayTeamOdds?.close?.moneyLine),
      draw: americanPrice(it?.close?.draw),
      totalLine: Number.isFinite(totalLine) && totalLine > 0 ? totalLine : void 0,
      over: americanPrice(it?.close?.over),
      under: americanPrice(it?.close?.under)
    };
    if (closing.home && closing.away || closing.totalLine && closing.over && closing.under) {
      return closing;
    }
  }
  return null;
}
function closingForMarket(market, closing) {
  const none = { odd: null, fairProb: null, line: null };
  if (!closing) return none;
  const m = String(market || "").trim().toLowerCase();
  if (m.startsWith("1x2_") || m.startsWith("dc_")) {
    const fair = removeMargin([closing.home, closing.draw, closing.away]);
    if (!fair) return none;
    const [pHome, pDraw, pAway] = fair;
    if (m === "1x2_home") return { odd: closing.home, fairProb: pHome, line: null };
    if (m === "1x2_draw") return { odd: closing.draw, fairProb: pDraw, line: null };
    if (m === "1x2_away") return { odd: closing.away, fairProb: pAway, line: null };
    if (m === "dc_1x") return { odd: null, fairProb: pHome + pDraw, line: null };
    if (m === "dc_x2") return { odd: null, fairProb: pAway + pDraw, line: null };
    return none;
  }
  if (m === "nba_ml_home" || m === "nba_ml_away") {
    const fair = removeMargin([closing.home, closing.away]);
    if (!fair) return none;
    return m === "nba_ml_home" ? { odd: closing.home, fairProb: fair[0], line: null } : { odd: closing.away, fairProb: fair[1], line: null };
  }
  const total = m.match(/^(?:nba_)?(over|under)_(\d+(?:\.\d+)?)$/);
  if (total && closing.totalLine) {
    if (Math.abs(Number(total[2]) - closing.totalLine) > 0.01) return { ...none, line: closing.totalLine };
    const fair = removeMargin([closing.over, closing.under]);
    if (!fair) return { ...none, line: closing.totalLine };
    return total[1] === "over" ? { odd: closing.over, fairProb: fair[0], line: closing.totalLine } : { odd: closing.under, fairProb: fair[1], line: closing.totalLine };
  }
  return none;
}
var BASKETBALL_LEAGUES = ["nba", "mens-college-basketball", "womens-college-basketball", "wnba", "fiba"];
async function fetchMatchClosing(eventId, isBasketball, fetchJson) {
  const unresolved = { resolved: false, closing: null, kickoffAt: null };
  if (!/^\d+$/.test(eventId)) return { resolved: true, closing: null, kickoffAt: null };
  const sport = isBasketball ? "basketball" : "soccer";
  const leagues = isBasketball ? BASKETBALL_LEAGUES : ["all"];
  for (const league of leagues) {
    const base = `https://sports.core.api.espn.com/v2/sports/${sport}/leagues/${league}/events/${eventId}`;
    try {
      const eventRes = await fetchJson(base);
      if (eventRes.status === 404) continue;
      if (!eventRes.ok) return unresolved;
      const kickoffMs = Date.parse(String((await eventRes.json())?.date || ""));
      const kickoffAt = Number.isFinite(kickoffMs) ? new Date(kickoffMs).toISOString() : null;
      const oddsRes = await fetchJson(`${base}/competitions/${eventId}/odds`);
      if (oddsRes.status === 404) return { resolved: true, closing: null, kickoffAt };
      if (!oddsRes.ok) return unresolved;
      return { resolved: true, closing: parseEspnClosingOdds(await oddsRes.json()), kickoffAt };
    } catch {
      return unresolved;
    }
  }
  return { resolved: true, closing: null, kickoffAt: null };
}
async function captureClosingOdds(options) {
  const byMatch = /* @__PURE__ */ new Map();
  for (const row of options.rows) {
    const basketball = String(row.market).toLowerCase().startsWith("nba_");
    const key = `${basketball ? "b" : "s"}:${options.normalizeId(row.match_id)}`;
    byMatch.set(key, [...byMatch.get(key) || [], row]);
  }
  const queue = Array.from(byMatch.entries());
  let matchesChecked = 0;
  let picksPriced = 0;
  const worker = async () => {
    while (queue.length > 0 && Date.now() < options.deadlineMs) {
      const [key, rows] = queue.shift();
      const result = await fetchMatchClosing(key.slice(2), key.startsWith("b:"), options.fetchJson);
      if (!result.resolved) continue;
      const priced = rows.map((row) => ({ id: row.id, closing: closingForMarket(row.market, result.closing) })).filter(({ closing }) => closing.odd !== null || closing.fairProb !== null || closing.line !== null);
      const saved = await options.save({ rowIds: rows.map((r) => r.id), kickoffAt: result.kickoffAt, priced });
      if (!saved) continue;
      matchesChecked += 1;
      picksPriced += priced.filter(({ closing }) => closing.fairProb !== null).length;
    }
  };
  await Promise.all(Array.from({ length: options.concurrency ?? 10 }, worker));
  return { matchesChecked, picksPriced };
}

// src/services/oddsValue.ts
var MIN_VALUE_PCT = 2;
var SUSPICIOUS_VALUE_PCT = 10;
function selectionLabel(c, m) {
  switch (c.selection) {
    case "home":
      return `Gana ${m.home}`;
    case "draw":
      return "Empate";
    case "away":
      return `Gana ${m.away}`;
    case "home_or_draw":
      return `${m.home} o empate`;
    case "home_or_away":
      return "Gana cualquiera (sin empate)";
    case "draw_or_away":
      return `${m.away} o empate`;
    case "over":
      return `M\xE1s de ${c.line} goles`;
    case "under":
      return `Menos de ${c.line} goles`;
    case "btts_yes":
      return "Ambos anotan: S\xED";
    case "btts_no":
      return "Ambos anotan: No";
  }
}
var DRAFTKINGS_ID = "100";
var BET365_ID = "2000";
function fractionalPrice(raw) {
  const text2 = String(raw?.value ?? "").trim();
  if (/^(evens?|evs)$/i.test(text2)) return 2;
  const match = text2.match(/^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/);
  if (!match || Number(match[1]) <= 0 || Number(match[2]) <= 0) return void 0;
  return Number((1 + Number(match[1]) / Number(match[2])).toFixed(4));
}
function positiveNumber(raw) {
  const n = Number(raw ?? NaN);
  return Number.isFinite(n) && n > 0 ? n : void 0;
}
function parsePrematchPrices(payload) {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const byId = (id) => items.find((it) => String(it?.provider?.id) === id);
  const dk = byId(DRAFTKINGS_ID);
  const b365 = byId(BET365_ID)?.bettingOdds?.teamOdds;
  return {
    draftKings: dk ? {
      home: americanPrice(dk.homeTeamOdds?.current?.moneyLine),
      draw: americanPrice(dk.current?.draw),
      away: americanPrice(dk.awayTeamOdds?.current?.moneyLine),
      totalLine: positiveNumber(dk.current?.total?.american),
      over: americanPrice(dk.current?.over),
      under: americanPrice(dk.current?.under)
    } : null,
    bet365: b365 ? {
      home: fractionalPrice(b365.preMatchFullTimeResultHome),
      draw: fractionalPrice(b365.preMatchFullTimeResultDraw),
      away: fractionalPrice(b365.preMatchFullTimeResultAway),
      homeOrDraw: fractionalPrice(b365.preMatchDoubleChanceHomeOrDraw),
      homeOrAway: fractionalPrice(b365.preMatchDoubleChanceHomeOrAway),
      drawOrAway: fractionalPrice(b365.preMatchDoubleChanceDrawOrAway),
      totalLine: positiveNumber(b365.preMatchOverUnderHandicap?.value),
      over: fractionalPrice(b365.preMatchGoalLineOver),
      under: fractionalPrice(b365.preMatchGoalLineUnder)
    } : null
  };
}
function fairProbabilities(odds) {
  if (odds.some((o) => !o || o <= 1)) return null;
  const implied = odds.map((o) => 1 / o);
  const sum = implied.reduce((a, b) => a + b, 0);
  if (sum < 0.99 || sum > 1.3) return null;
  let low = 0.5;
  let high = 3;
  for (let i = 0; i < 50; i++) {
    const k = (low + high) / 2;
    if (implied.reduce((acc, p) => acc + p ** k, 0) > 1) low = k;
    else high = k;
  }
  const raised = implied.map((p) => p ** low);
  const total = raised.reduce((a, b) => a + b, 0);
  return raised.map((p) => p / total);
}
function compareAgainst(book, prices, referenceBook, reference) {
  const out = [];
  const add = (selection, odd, prob, line2 = null) => {
    if (!odd || odd <= 1) return;
    out.push({
      selection,
      line: line2,
      book,
      odd: Number(odd.toFixed(2)),
      referenceBook,
      fairOdd: Number((1 / prob).toFixed(2)),
      fairProbPct: Number((prob * 100).toFixed(1)),
      edgePct: Number(((odd * prob - 1) * 100).toFixed(1))
    });
  };
  const result = fairProbabilities([reference.home, reference.draw, reference.away]);
  if (result) {
    const [home, draw, away] = result;
    add("home", prices.home, home);
    add("draw", prices.draw, draw);
    add("away", prices.away, away);
    add("home_or_draw", prices.homeOrDraw, home + draw);
    add("home_or_away", prices.homeOrAway, home + away);
    add("draw_or_away", prices.drawOrAway, draw + away);
  }
  const line = prices.totalLine;
  if (line && line === reference.totalLine && line % 1 === 0.5) {
    const goals2 = fairProbabilities([reference.over, reference.under]);
    if (goals2) {
      add("over", prices.over, goals2[0], line);
      add("under", prices.under, goals2[1], line);
    }
  }
  return out;
}
function comparePrices({ draftKings, bet365 }) {
  if (!draftKings || !bet365) return [];
  return [
    ...compareAgainst("DraftKings", draftKings, "Bet365", bet365),
    ...compareAgainst("Bet365", bet365, "DraftKings", draftKings)
  ].sort((a, b) => b.edgePct - a.edgePct);
}
async function buildValueOddsReport(options) {
  const queue = options.fixtures.filter((f) => /^\d+$/.test(f.eventId));
  const total = queue.length;
  const matches = [];
  let checked = 0;
  const worker = async () => {
    while (queue.length > 0 && Date.now() < options.deadlineMs) {
      const fixture = queue.shift();
      const url = `https://sports.core.api.espn.com/v2/sports/soccer/leagues/all/events/${fixture.eventId}/competitions/${fixture.eventId}/odds`;
      try {
        const res = await options.fetchJson(url);
        if (!res.ok && res.status !== 404) continue;
        const comparisons = res.ok ? comparePrices(parsePrematchPrices(await res.json())) : [];
        checked += 1;
        if (comparisons.length > 0) matches.push({ ...fixture, comparisons });
      } catch {
      }
    }
  };
  await Promise.all(Array.from({ length: options.concurrency ?? 10 }, worker));
  matches.sort((a, b) => b.comparisons[0].edgePct - a.comparisons[0].edgePct);
  return {
    matchesChecked: checked,
    matchesWithBothBooks: matches.length,
    matchesFailed: total - checked,
    matches,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}

// src/services/todaySignals.ts
var PRACTICE_STAKE = 1e4;
var RESULT_WAIT_MS = 2 * 60 * 60 * 1e3;
function riskOf(odd) {
  if (odd <= 2.5) return { risk: "normal", stake: PRACTICE_STAKE };
  if (odd <= 5) return { risk: "high", stake: PRACTICE_STAKE / 2 };
  return { risk: "very_high", stake: PRACTICE_STAKE / 4 };
}
var colombiaDay = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
function matchSignal(match) {
  const pick = match.comparisons.filter((c) => c.book === "Betplay" && c.edgePct >= MIN_VALUE_PCT && c.edgePct < SUSPICIOUS_VALUE_PCT).sort((a, b) => b.edgePct - a.edgePct)[0];
  if (!pick) return null;
  const { eventId, kickoffAt, league, home, away, homeLogo, awayLogo } = match;
  const needed = Math.ceil((1 + MIN_VALUE_PCT / 100) / (pick.fairProbPct / 100) * 100) / 100;
  return {
    id: [eventId, pick.selection, pick.line ?? ""].join(":"),
    legs: [{
      eventId,
      kickoffAt,
      league,
      home,
      away,
      homeLogo,
      awayLogo,
      selection: pick.selection,
      line: pick.line,
      label: selectionLabel(pick, match),
      odd: pick.odd,
      fairProbPct: pick.fairProbPct
    }],
    odd: pick.odd,
    fairProbPct: pick.fairProbPct,
    minOdd: Math.min(pick.odd, needed),
    ...riskOf(pick.odd),
    takenAt: pick.takenAt ?? null,
    betplayUrl: match.betplayUrl ?? null
  };
}
function buildParlay(signals) {
  const usable = signals.filter((s) => s.risk !== "very_high");
  const days = Array.from(new Set(usable.map((s) => colombiaDay(s.legs[0].kickoffAt)))).sort();
  for (const day of days) {
    const pair = usable.filter((s) => colombiaDay(s.legs[0].kickoffAt) === day).slice(0, 2);
    if (pair.length < 2) continue;
    return {
      id: pair.map((s) => s.id).join("+"),
      legs: pair.flatMap((s) => s.legs),
      odd: Number((pair[0].odd * pair[1].odd).toFixed(2)),
      fairProbPct: Number((pair[0].fairProbPct * pair[1].fairProbPct / 100).toFixed(1)),
      minOdd: null,
      stake: PRACTICE_STAKE / 4,
      risk: "very_high",
      takenAt: pair.map((s) => s.takenAt).sort()[0],
      betplayUrl: null
    };
  }
  return null;
}
function buildTodayReport(matches, now) {
  const compared = matches.filter(
    (m) => Date.parse(m.kickoffAt) > now && m.comparisons.some((c) => c.book === "Betplay")
  );
  const signals = compared.map(matchSignal).filter((s) => s !== null).sort((a, b) => a.odd - b.odd);
  return { matchesCompared: compared.length, signals, parlay: buildParlay(signals) };
}
function toPracticePick(signal, now) {
  return {
    id: signal.id,
    legs: signal.legs.map((leg) => ({ ...leg, result: "pending" })),
    odd: signal.odd,
    fairProbPct: signal.fairProbPct,
    stake: signal.stake,
    createdAt: new Date(now).toISOString(),
    status: "pending",
    profit: 0
  };
}
function canRemovePick(pick, now) {
  return pick.legs.every((leg) => Date.parse(leg.kickoffAt) > now);
}
function parseFinalScore(payload) {
  const competition = payload?.header?.competitions?.[0];
  const status = competition?.status?.type;
  const name = String(status?.name || "");
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|FORFEIT/.test(name)) return "void";
  if (status?.completed !== true) return null;
  const goalsOf = (side) => {
    const team = (competition.competitors ?? []).find((c) => c?.homeAway === side);
    const halves = (Array.isArray(team?.linescores) ? team.linescores : []).slice(0, 2).map((l) => Number.parseInt(l?.displayValue ?? l?.value, 10));
    if (halves.length === 2 && halves.every(Number.isInteger)) return halves[0] + halves[1];
    const score = Number.parseInt(team?.score, 10);
    return name === "STATUS_FULL_TIME" && Number.isInteger(score) ? score : null;
  };
  const home = goalsOf("home");
  const away = goalsOf("away");
  return home === null || away === null ? null : { home, away };
}
function legResult(leg, score) {
  if (score === "void") return "void";
  const { home, away } = score;
  const line = leg.line ?? NaN;
  const wins = {
    home: home > away,
    draw: home === away,
    away: away > home,
    home_or_draw: home >= away,
    home_or_away: home !== away,
    draw_or_away: away >= home,
    over: home + away > line,
    under: home + away < line,
    btts_yes: home > 0 && away > 0,
    btts_no: home === 0 || away === 0
  };
  return wins[leg.selection] ? "won" : "lost";
}
function eventsToSettle(picks, now) {
  const due = picks.filter((p) => p.status === "pending").flatMap((p) => p.legs).filter((leg) => leg.result === "pending" && now - Date.parse(leg.kickoffAt) >= RESULT_WAIT_MS);
  return Array.from(new Set(due.map((leg) => leg.eventId)));
}
function settlePick(pick, scores) {
  if (pick.status !== "pending") return pick;
  let changed = false;
  const legs = pick.legs.map((leg) => {
    const score = leg.result === "pending" ? scores.get(leg.eventId) : void 0;
    if (!score) return leg;
    changed = true;
    return { ...leg, result: legResult(leg, score) };
  });
  if (!changed) return pick;
  if (legs.some((leg) => leg.result === "lost")) return { ...pick, legs, status: "lost", profit: -pick.stake };
  if (legs.some((leg) => leg.result === "pending")) return { ...pick, legs };
  const played = legs.filter((leg) => leg.result === "won");
  if (played.length === 0) return { ...pick, legs, status: "void", profit: 0 };
  const odd = played.length === legs.length ? pick.odd : played.reduce((acc, leg) => acc * leg.odd, 1);
  return { ...pick, legs, status: "won", profit: Math.round(pick.stake * (odd - 1)) };
}
function summarizePractice(picks) {
  const settled = picks.filter((p) => p.status === "won" || p.status === "lost");
  return {
    settled: settled.length,
    won: settled.filter((p) => p.status === "won").length,
    staked: settled.reduce((acc, p) => acc + p.stake, 0),
    profit: settled.reduce((acc, p) => acc + p.profit, 0)
  };
}

// src/services/marketOdds.ts
var API_BASE = "https://api.the-odds-api.com/v4/sports";
var SNAPSHOT_TTL_MS = 6 * 60 * 60 * 1e3;
var FETCH_WINDOW_MS = 30 * 60 * 60 * 1e3;
var MAX_LEAGUES_PER_REFRESH = 8;
var MAX_CLOCK_GAP_MS = 30 * 60 * 1e3;
var REFERENCE_KEY = "pinnacle";
var EXCHANGES = /* @__PURE__ */ new Set(["betfair_ex_eu", "betfair_ex_uk", "matchbook", "smarkets"]);
var SPORT_BY_ESPN_LEAGUE = {
  "700": "soccer_epl",
  "3914": "soccer_efl_champ",
  "3915": "soccer_england_league1",
  "3916": "soccer_england_league2",
  "3920": "soccer_england_efl_cup",
  "740": "soccer_spain_la_liga",
  "3921": "soccer_spain_segunda_division",
  "3951": "soccer_spain_copa_del_rey",
  "730": "soccer_italy_serie_a",
  "3931": "soccer_italy_serie_b",
  "720": "soccer_germany_bundesliga",
  "3927": "soccer_germany_bundesliga2",
  "3954": "soccer_germany_dfb_pokal",
  "710": "soccer_france_ligue_one",
  "3926": "soccer_france_ligue_two",
  "715": "soccer_portugal_primeira_liga",
  "725": "soccer_netherlands_eredivisie",
  "735": "soccer_spl",
  "3901": "soccer_belgium_first_div",
  "3946": "soccer_turkey_super_league",
  "21231": "soccer_saudi_arabia_pro_league",
  "3906": "soccer_australia_aleague",
  "775": "soccer_uefa_champs_league",
  "776": "soccer_uefa_europa_league",
  "20296": "soccer_uefa_europa_conference_league",
  "2395": "soccer_uefa_nations_league",
  "783": "soccer_conmebol_copa_libertadores",
  "5454": "soccer_conmebol_copa_sudamericana",
  "745": "soccer_argentina_primera_division",
  "630": "soccer_brazil_campeonato",
  "4007": "soccer_brazil_serie_b",
  "640": "soccer_chile_campeonato",
  "760": "soccer_mexico_ligamx",
  "770": "soccer_usa_mls",
  "750": "soccer_japan_j_league",
  "3960": "soccer_norway_eliteserien",
  "3945": "soccer_sweden_allsvenskan"
};
function creditsAvailableToday(remaining, used, now) {
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const reserved = (remaining + used) * (daysInMonth - now.getUTCDate()) / daysInMonth;
  return Math.max(0, Math.floor(remaining - reserved));
}
function leaguesToRefresh(fixtures, snapshots, now) {
  const upcoming = /* @__PURE__ */ new Map();
  for (const f of fixtures) {
    const sport = SPORT_BY_ESPN_LEAGUE[f.espnLeagueId];
    const kickoff = Date.parse(f.kickoffAt);
    if (sport && kickoff > now && kickoff - now <= FETCH_WINDOW_MS) upcoming.set(sport, (upcoming.get(sport) || 0) + 1);
  }
  return Array.from(upcoming.entries()).filter(([sport]) => !(now - (snapshots[sport]?.takenAt ?? 0) < SNAPSHOT_TTL_MS)).sort((a, b) => b[1] - a[1]).map(([sport]) => sport);
}
function parseMarketEvents(payload) {
  if (!Array.isArray(payload)) return [];
  return payload.map((ev) => ({
    kickoffAt: String(ev?.commence_time || ""),
    home: String(ev?.home_team || ""),
    away: String(ev?.away_team || ""),
    books: (Array.isArray(ev?.bookmakers) ? ev.bookmakers : []).flatMap((b) => {
      const market = b?.markets?.find((m) => m?.key === "h2h");
      const price = (name) => Number(market?.outcomes?.find((o) => o?.name === name)?.price);
      const book = {
        key: String(b?.key || ""),
        title: String(b?.title || b?.key || ""),
        at: Date.parse(market?.last_update || b?.last_update || ""),
        home: price(ev?.home_team),
        draw: price("Draw"),
        away: price(ev?.away_team)
      };
      return book.home > 1 && book.draw > 1 && book.away > 1 && Number.isFinite(book.at) ? [book] : [];
    })
  })).filter((ev) => ev.home && ev.away && ev.books.length > 0);
}
async function fetchMarketQuota(apiKey, fetchJson) {
  try {
    const res = await fetchJson(`${API_BASE}?apiKey=${apiKey}`);
    const remaining = Number(res.header("x-requests-remaining") ?? NaN);
    const used = Number(res.header("x-requests-used") ?? NaN);
    if (!res.ok || !Number.isFinite(remaining) || !Number.isFinite(used)) return null;
    const sports = await res.json();
    return {
      remaining,
      used,
      activeSports: Array.isArray(sports) ? sports.filter((s) => s?.active).map((s) => String(s.key)) : []
    };
  } catch {
    return null;
  }
}
async function refreshSnapshots(options) {
  const { apiKey, fixtures, fetchJson, now } = options;
  const quota = await fetchMarketQuota(apiKey, fetchJson);
  const snapshots = Object.fromEntries(
    Object.entries(options.snapshots).filter(([, snap]) => now - snap.takenAt < SNAPSHOT_TTL_MS)
  );
  const wanted = leaguesToRefresh(fixtures, snapshots, now);
  if (!quota) return { snapshots, quota, changed: false, pendingLeagues: wanted.length };
  const active = wanted.filter((sport) => quota.activeSports.includes(sport));
  const allowed = Math.min(MAX_LEAGUES_PER_REFRESH, creditsAvailableToday(quota.remaining, quota.used, new Date(now)));
  let updated = 0;
  await Promise.all(
    active.slice(0, allowed).map(async (sport) => {
      try {
        const res = await fetchJson(`${API_BASE}/${sport}/odds/?apiKey=${apiKey}&regions=eu&markets=h2h&oddsFormat=decimal`);
        const cost = Number(res.header("x-requests-last") ?? 0) || 0;
        quota.remaining -= cost;
        quota.used += cost;
        if (!res.ok) return;
        snapshots[sport] = { takenAt: now, events: parseMarketEvents(await res.json()) };
        updated += 1;
      } catch {
      }
    })
  );
  return { snapshots, quota, changed: updated > 0, pendingLeagues: active.length - updated };
}
var GENERIC_WORDS = /* @__PURE__ */ new Set(["fc", "afc", "cf", "sc", "ac", "cd", "ud", "sd", "rcd", "club", "de", "the"]);
function teamWords(name) {
  return name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ø/g, "o").replace(/ß/g, "ss").split(/[^a-z0-9]+/).filter((w) => w && !GENERIC_WORDS.has(w));
}
function teamSimilarity(a, b) {
  const wa = teamWords(a);
  const wb = teamWords(b);
  if (wa.length === 0 || wb.length === 0) return 0;
  if (wa.join(" ") === wb.join(" ")) return 2;
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  return short.every((w) => long.includes(w)) ? 1 : 0;
}
function findMarketEvent(fixture, events) {
  const kickoff = Date.parse(fixture.kickoffAt);
  const scored = events.filter((ev) => Math.abs(Date.parse(ev.kickoffAt) - kickoff) <= 30 * 60 * 1e3).map((ev) => ({ ev, home: teamSimilarity(fixture.home, ev.home), away: teamSimilarity(fixture.away, ev.away) })).filter(({ home, away }) => home === 2 || away === 2 || home > 0 && away > 0).sort((a, b) => b.home + b.away - (a.home + a.away));
  if (scored.length === 0) return null;
  if (scored[1] && scored[1].home + scored[1].away === scored[0].home + scored[0].away) return null;
  return scored[0].ev;
}
function compareWithReference(event) {
  const reference = event.books.find((b) => b.key === REFERENCE_KEY);
  const fair = reference && fairProbabilities([reference.home, reference.draw, reference.away]);
  if (!reference || !fair) return [];
  const payers = event.books.filter(
    (b) => b.key !== REFERENCE_KEY && !EXCHANGES.has(b.key) && Math.abs(b.at - reference.at) <= MAX_CLOCK_GAP_MS
  );
  if (payers.length === 0) return [];
  return ["home", "draw", "away"].map((selection, i) => {
    const best = payers.reduce((top, b) => Number(b[selection]) > Number(top[selection]) ? b : top);
    const odd = Number(best[selection]);
    return {
      selection,
      line: null,
      book: best.title,
      odd: Number(odd.toFixed(2)),
      referenceBook: reference.title,
      fairOdd: Number((1 / fair[i]).toFixed(2)),
      fairProbPct: Number((fair[i] * 100).toFixed(1)),
      edgePct: Number(((odd * fair[i] - 1) * 100).toFixed(1)),
      takenAt: new Date(best.at).toISOString()
    };
  });
}
function mergeComparisons(current, extra) {
  const covered = new Set(extra.map((c) => c.line));
  const kept = current.filter((c) => c.referenceBook === "Pinnacle" || c.line !== null && !covered.has(c.line));
  return [...kept, ...extra].sort((a, b) => b.edgePct - a.edgePct);
}
function addMarketComparisons(matches, fixtures, snapshots) {
  const byId = new Map(matches.map((m) => [m.eventId, m]));
  for (const { espnLeagueId, ...fixture } of fixtures) {
    const events = snapshots[SPORT_BY_ESPN_LEAGUE[espnLeagueId]]?.events;
    const event = events && findMarketEvent({ ...fixture, espnLeagueId }, events);
    const extra = event ? compareWithReference(event) : [];
    if (extra.length === 0) continue;
    const comparisons = mergeComparisons(byId.get(fixture.eventId)?.comparisons ?? [], extra);
    byId.set(fixture.eventId, { ...fixture, comparisons });
  }
  return Array.from(byId.values()).sort((a, b) => b.comparisons[0].edgePct - a.comparisons[0].edgePct);
}

// src/services/betplayOdds.ts
var API_BASE2 = "https://api.oddspapi.io/v4";
var BETPLAY = "betplay";
var PINNACLE = "pinnacle+30";
var LEAGUES_PER_CALL = 5;
var CALLS_PER_BATCH = 2;
var WINDOW_MS = 30 * 60 * 60 * 1e3;
var KEEP_EVENTS_MS = 72 * 60 * 60 * 1e3;
var TOURNAMENTS_BY_ESPN_LEAGUE = {
  "650": ["241", "27070", "27072"],
  "8313": ["1335"],
  "783": ["384"],
  "5454": ["480"],
  "775": ["7"],
  "776": ["679"],
  "20296": ["34480"],
  "2395": ["23755"],
  "700": ["17"],
  "3914": ["18"],
  "3915": ["24"],
  "3916": ["25"],
  "3918": ["19"],
  "3920": ["21"],
  "740": ["8"],
  "3921": ["54"],
  "3951": ["329"],
  "730": ["23"],
  "3931": ["53"],
  "720": ["35"],
  "3927": ["44"],
  "3954": ["217"],
  "710": ["34"],
  "3926": ["182"],
  "715": ["238"],
  "725": ["37"],
  "735": ["36"],
  "3901": ["38"],
  "3946": ["52"],
  "21231": ["955"],
  "3906": ["136"],
  "630": ["325"],
  "4007": ["390"],
  "640": ["27665"],
  "760": ["27464", "27466"],
  "770": ["242"],
  "670": ["406"],
  "660": ["240"],
  "680": ["278"],
  "3934": ["693"],
  "750": ["196"],
  "3960": ["20"],
  "3945": ["40"]
};
var PRIORITY_LEAGUES = /* @__PURE__ */ new Set(["650", "8313", "783", "5454"]);
var goals = (id, line) => ({
  id: String(id),
  line,
  outcomes: [[String(id), "over"], [String(id + 1), "under"]]
});
var MARKETS = [
  { id: "101", line: null, outcomes: [["101", "home"], ["102", "draw"], ["103", "away"]] },
  { id: "104", line: null, outcomes: [["104", "btts_yes"], ["105", "btts_no"]] },
  goals(108, 1.5),
  goals(1010, 2.5),
  goals(1012, 3.5),
  goals(1014, 4.5)
];
function activePrices(fixture, bookmaker, market) {
  const book = fixture?.bookmakerOdds?.[bookmaker];
  const data = book?.markets?.[market.id];
  const isOpen = book?.bookmakerIsActive === true && book.suspended !== true && data?.marketActive === true;
  return market.outcomes.map(([id]) => {
    const quote = isOpen ? data.outcomes?.[id]?.players?.["0"] : void 0;
    const price = Number(quote?.price);
    return quote?.active === true && price > 1 ? price : void 0;
  });
}
function betplayUrl(raw) {
  try {
    const url = new URL(String(raw));
    const isBetplay = url.hostname === "betplay.com.co" || url.hostname.endsWith(".betplay.com.co");
    return url.protocol === "https:" && isBetplay ? url.href : null;
  } catch {
    return null;
  }
}
function compareBetplay(betplay, pinnacle, now) {
  const references = new Map(
    (Array.isArray(pinnacle) ? pinnacle : []).map((f) => [String(f?.fixtureId), f])
  );
  const byTournament = /* @__PURE__ */ new Map();
  for (const fixture of Array.isArray(betplay) ? betplay : []) {
    const reference = references.get(String(fixture?.fixtureId));
    const kickoff = Date.parse(fixture?.startTime || "");
    if (!reference || !(kickoff > now && kickoff - now <= KEEP_EVENTS_MS)) continue;
    const comparisons = MARKETS.flatMap((market) => {
      const fair = fairProbabilities(activePrices(reference, PINNACLE, market));
      if (!fair) return [];
      return activePrices(fixture, BETPLAY, market).flatMap(
        (odd, i) => odd === void 0 ? [] : [{
          selection: market.outcomes[i][1],
          line: market.line,
          book: "Betplay",
          odd: Number(odd.toFixed(2)),
          referenceBook: "Pinnacle",
          fairOdd: Number((1 / fair[i]).toFixed(2)),
          fairProbPct: Number((fair[i] * 100).toFixed(1)),
          edgePct: Number(((odd * fair[i] - 1) * 100).toFixed(1)),
          takenAt: new Date(now).toISOString()
        }]
      );
    });
    if (comparisons.length === 0) continue;
    const tournament = String(fixture.tournamentId);
    const event = {
      kickoffAt: new Date(kickoff).toISOString(),
      home: String(fixture.participant1Name || reference.participant1Name || ""),
      away: String(fixture.participant2Name || reference.participant2Name || ""),
      url: betplayUrl(fixture.bookmakerOdds?.[BETPLAY]?.fixturePath),
      comparisons
    };
    byTournament.set(tournament, [...byTournament.get(tournament) ?? [], event]);
  }
  return byTournament;
}
function pendingTournaments(fixtures, snapshots, now) {
  const score = /* @__PURE__ */ new Map();
  for (const f of fixtures) {
    const kickoff = Date.parse(f.kickoffAt);
    if (!(kickoff > now && kickoff - now <= WINDOW_MS)) continue;
    for (const id of TOURNAMENTS_BY_ESPN_LEAGUE[f.espnLeagueId] ?? []) {
      score.set(id, (score.get(id) ?? 0) + (PRIORITY_LEAGUES.has(f.espnLeagueId) ? 1e3 : 1));
    }
  }
  return Array.from(score.entries()).filter(([id]) => !snapshots[id]).sort((a, b) => b[1] - a[1]).map(([id]) => id);
}
async function fetchQuota(apiKey, fetchJson) {
  try {
    const res = await fetchJson(`${API_BASE2}/account?apiKey=${apiKey}`);
    if (!res.ok) return null;
    const plan = (await res.json())?.subscriptions?.find((s) => s?.is_active);
    const limit = Number(plan?.request_limit ?? NaN);
    const used = Number(plan?.request_count ?? NaN);
    return Number.isFinite(limit) && Number.isFinite(used) ? { remaining: Math.max(0, limit - used), used } : null;
  } catch {
    return null;
  }
}
async function refreshBetplay(options) {
  const { apiKey, fixtures, fetchJson, now } = options;
  const snapshots = Object.fromEntries(
    Object.entries(options.snapshots).filter(([, snap]) => now - snap.takenAt < SNAPSHOT_TTL_MS)
  );
  const pending = pendingTournaments(fixtures, snapshots, now);
  const quota = await fetchQuota(apiKey, fetchJson);
  const canSpend = quota && creditsAvailableToday(quota.remaining, quota.used, new Date(now)) >= CALLS_PER_BATCH;
  if (!canSpend || pending.length === 0) return { snapshots, quota, changed: false, pendingLeagues: pending.length };
  const batch = pending.slice(0, LEAGUES_PER_CALL);
  const load = async (bookmaker) => {
    quota.remaining -= 1;
    quota.used += 1;
    const res = await fetchJson(
      `${API_BASE2}/odds-by-tournaments?tournamentIds=${batch.join(",")}&bookmaker=${encodeURIComponent(bookmaker)}&verbosity=3&apiKey=${apiKey}`
    );
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`OddsPapi ${res.status}`);
    return res.json();
  };
  try {
    const betplay = await load(BETPLAY);
    if (Array.isArray(betplay) && betplay.length > 0) await new Promise((resolve) => setTimeout(resolve, 600));
    const pinnacle = Array.isArray(betplay) && betplay.length > 0 ? await load(PINNACLE) : [];
    const events = compareBetplay(betplay, pinnacle, now);
    for (const id of batch) snapshots[id] = { takenAt: now, events: events.get(id) ?? [] };
    return { snapshots, quota, changed: true, pendingLeagues: pending.length - batch.length };
  } catch {
    return { snapshots, quota, changed: false, pendingLeagues: pending.length };
  }
}
function addBetplayComparisons(matches, fixtures, snapshots) {
  const byId = new Map(matches.map((m) => [m.eventId, m]));
  for (const { espnLeagueId, ...fixture } of fixtures) {
    const events = (TOURNAMENTS_BY_ESPN_LEAGUE[espnLeagueId] ?? []).flatMap((id) => snapshots[id]?.events ?? []);
    const event = findMarketEvent({ ...fixture, espnLeagueId }, events);
    if (!event) continue;
    const comparisons = mergeComparisons(byId.get(fixture.eventId)?.comparisons ?? [], event.comparisons);
    byId.set(fixture.eventId, { ...fixture, comparisons, betplayUrl: event.url });
  }
  return Array.from(byId.values()).sort((a, b) => b.comparisons[0].edgePct - a.comparisons[0].edgePct);
}

// src/services/pickLedger.ts
var LEDGER_MODEL_VERSION = "gm-2026-11-19a";
var LEDGER_MAX_SOCCER_PICKS_PER_MATCH = 4;
var FIXED_KEYS = [
  "dc_1x",
  "dc_x2",
  "goals_over15",
  "goals_under35",
  "btts_yes",
  "btts_no",
  "win_home",
  "win_away",
  "corners_over",
  "corners_under",
  "cards_over",
  "cards_under",
  "nba_ml_home",
  "nba_ml_away",
  "nba_total_over",
  "nba_total_under"
];
var LEDGER_MARKET_KEYS = new Set(FIXED_KEYS);
var NEEDS_LINE = /* @__PURE__ */ new Set(["corners_over", "corners_under", "cards_over", "cards_under", "nba_total_over", "nba_total_under"]);
var round1 = (n) => Math.round(n * 10) / 10;
function validateLedgerPickShape(p, nowMs = Date.now()) {
  if (!p || typeof p !== "object") return null;
  const o = p;
  const str = (v, max) => typeof v === "string" ? v.trim().slice(0, max) : "";
  const matchKey = str(o.matchKey, 40);
  if (!/^[SN]:\d{3,12}$/.test(matchKey)) return null;
  const sport = matchKey.startsWith("N:") ? "NBA" : "SOCCER";
  const marketKey = str(o.marketKey, 30);
  if (!LEDGER_MARKET_KEYS.has(marketKey)) return null;
  if (sport === "NBA" !== marketKey.startsWith("nba_")) return null;
  const kickoffTs = Number(o.kickoffTs);
  if (!isFinite(kickoffTs) || kickoffTs <= nowMs || kickoffTs > nowMs + 72 * 36e5) return null;
  const prob = Number(o.probModel);
  if (!isFinite(prob) || prob < 20 || prob > 99.5) return null;
  const fair = Number(o.fairOdd);
  if (!isFinite(fair) || fair < 1.01 || fair > 20) return null;
  let line = null;
  if (o.line !== null && o.line !== void 0) {
    line = Number(o.line);
    if (!isFinite(line) || line < 0 || line > 400) return null;
  }
  if (NEEDS_LINE.has(marketKey) && line === null) return null;
  const rank = Math.round(Number(o.rank));
  if (!isFinite(rank) || rank < 1 || rank > 6) return null;
  const home = str(o.home, 80);
  const away = str(o.away, 80);
  if (!home || !away) return null;
  return {
    matchKey,
    sport,
    league: str(o.league, 80),
    home,
    away,
    kickoffTs: Math.round(kickoffTs),
    marketKey,
    line,
    category: str(o.category, 30),
    label: str(o.label, 120),
    probModel: round1(prob),
    fairOdd: Number(fair.toFixed(2)),
    bookOdd: null,
    // la cuota real de mercado solo la puede fijar el servidor
    rank,
    modelVersion: str(o.modelVersion, 40) || LEDGER_MODEL_VERSION
  };
}
function settleLedgerPick(marketKey, line, d) {
  const { home: h, away: a } = d;
  if (!isFinite(h) || !isFinite(a)) return null;
  const tot = h + a;
  const win = (b) => b ? "WON" : "LOST";
  switch (marketKey) {
    case "dc_1x":
      return win(h >= a);
    case "dc_x2":
      return win(a >= h);
    case "goals_over15":
      return win(tot > 1.5);
    case "goals_under35":
      return win(tot < 3.5);
    case "btts_yes":
      return win(h > 0 && a > 0);
    case "btts_no":
      return win(!(h > 0 && a > 0));
    case "win_home":
      return win(h > a);
    case "win_away":
      return win(a > h);
    case "nba_ml_home":
      return h === a ? "VOID" : win(h > a);
    case "nba_ml_away":
      return h === a ? "VOID" : win(a > h);
    case "nba_total_over":
      if (line === null) return null;
      return tot === line ? "VOID" : win(tot > line);
    case "nba_total_under":
      if (line === null) return null;
      return tot === line ? "VOID" : win(tot < line);
    case "corners_over":
    case "corners_under": {
      if (line === null || d.corners === null || d.corners === void 0 || d.corners < 3) return null;
      return marketKey === "corners_over" ? win(d.corners > line) : win(d.corners < line);
    }
    case "cards_over":
    case "cards_under": {
      if (line === null || d.cards === null || d.cards === void 0) return null;
      return marketKey === "cards_over" ? win(d.cards > line) : win(d.cards < line);
    }
    default:
      return null;
  }
}
function wilsonInterval(wins, n, z = 1.96) {
  if (n <= 0) return { low: 0, high: 100 };
  const p = wins / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const margin = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / denom;
  return {
    low: Math.max(0, round1((center - margin) * 100)),
    high: Math.min(100, round1((center + margin) * 100))
  };
}
function computeLedgerMarketStats(rows, minSample = 30) {
  const groups = /* @__PURE__ */ new Map();
  rows.forEach((r) => {
    if (r.status !== "WON" && r.status !== "LOST") return;
    const arr = groups.get(r.market_key) || [];
    arr.push(r);
    groups.set(r.market_key, arr);
  });
  const stats = [];
  groups.forEach((arr, marketKey) => {
    const n = arr.length;
    const wins = arr.filter((r) => r.status === "WON").length;
    const hit = wins / n * 100;
    const avgP = arr.reduce((s, r) => s + r.prob_model, 0) / n;
    const brier = arr.reduce((s, r) => s + Math.pow(r.prob_model / 100 - (r.status === "WON" ? 1 : 0), 2), 0) / n;
    const w = wilsonInterval(wins, n);
    const gap = hit - avgP;
    let verdict = "CALIBRADO";
    if (n < minSample) verdict = "MUESTRA_INSUFICIENTE";
    else if (avgP > w.high) verdict = "SOBREESTIMADO";
    else if (avgP < w.low) verdict = "SUBESTIMADO";
    stats.push({
      marketKey,
      n,
      wins,
      hitRate: round1(hit),
      avgModelProb: round1(avgP),
      calibrationGap: round1(gap),
      brier: Number(brier.toFixed(4)),
      wilsonLow: w.low,
      wilsonHigh: w.high,
      verdict
    });
  });
  return stats.sort((x, y) => y.n - x.n);
}

// src/services/nbaRostersData.ts
var NBA_30_TEAMS_ROSTERS = {
  // 1. Atlanta Hawks
  hawks: {
    coach: "Quin Snyder",
    starters: [
      { id: "atl1", name: "Trae Young", number: 11, position: "PG", ppg: 26.4, apg: 10.8, rpg: 3, threePm: 3.2 },
      { id: "atl2", name: "Dyson Daniels", number: 5, position: "SG", ppg: 14.1, apg: 3.5, rpg: 4.8, threePm: 1.3 },
      { id: "atl3", name: "Zaccharie Risacher", number: 10, position: "SF", ppg: 12, apg: 1.4, rpg: 3.8, threePm: 1.6 },
      { id: "atl4", name: "Jalen Johnson", number: 1, position: "PF", ppg: 19.2, apg: 5.4, rpg: 10.2, threePm: 1.4 },
      { id: "atl5", name: "Clint Capela", number: 15, position: "C", ppg: 10.8, apg: 1.2, rpg: 9.8, threePm: 0 }
    ],
    bench: [
      { id: "atl6", name: "Bogdan Bogdanovic", number: 13, position: "SG", ppg: 15.6, apg: 3.1, rpg: 3.4, threePm: 2.9 },
      { id: "atl7", name: "De'Andre Hunter", number: 12, position: "SF", ppg: 16.4, apg: 1.8, rpg: 4.2, threePm: 2.1 },
      { id: "atl8", name: "Onyeka Okongwu", number: 17, position: "C", ppg: 11.2, apg: 1.6, rpg: 7.2, threePm: 0.5 }
    ]
  },
  // 2. Boston Celtics
  celtics: {
    coach: "Joe Mazzulla",
    starters: [
      { id: "bos1", name: "Jrue Holiday", number: 4, position: "PG", ppg: 12.8, apg: 4.8, rpg: 5.4, threePm: 2 },
      { id: "bos2", name: "Derrick White", number: 9, position: "SG", ppg: 16.4, apg: 5.1, rpg: 4.2, threePm: 3.1 },
      { id: "bos3", name: "Jaylen Brown", number: 7, position: "SF", ppg: 23.8, apg: 3.8, rpg: 5.8, threePm: 2.4 },
      { id: "bos4", name: "Jayson Tatum", number: 0, position: "PF", ppg: 28.2, apg: 5.4, rpg: 8.6, threePm: 3.5 },
      { id: "bos5", name: "Kristaps Porzingis", number: 8, position: "C", ppg: 19.8, apg: 2, rpg: 7, threePm: 2.1 }
    ],
    bench: [
      { id: "bos6", name: "Al Horford", number: 42, position: "C", ppg: 8.6, apg: 2.6, rpg: 6.4, threePm: 1.5 },
      { id: "bos7", name: "Payton Pritchard", number: 11, position: "PG", ppg: 14.5, apg: 3.4, rpg: 3.2, threePm: 3.3 },
      { id: "bos8", name: "Sam Hauser", number: 30, position: "SF", ppg: 9, apg: 1, rpg: 3.5, threePm: 2.5 }
    ]
  },
  // 3. Brooklyn Nets
  nets: {
    coach: "Jordi Fernandez",
    starters: [
      { id: "bkn1", name: "Dennis Schroder", number: 17, position: "PG", ppg: 18.2, apg: 6.6, rpg: 3, threePm: 2.4 },
      { id: "bkn2", name: "Cam Thomas", number: 24, position: "SG", ppg: 24.6, apg: 3.2, rpg: 3.5, threePm: 2.8 },
      { id: "bkn3", name: "Cameron Johnson", number: 2, position: "SF", ppg: 17.5, apg: 2.8, rpg: 4.4, threePm: 2.7 },
      { id: "bkn4", name: "Dorian Finney-Smith", number: 28, position: "PF", ppg: 10.4, apg: 1.8, rpg: 4.8, threePm: 1.9 },
      { id: "bkn5", name: "Nicolas Claxton", number: 33, position: "C", ppg: 9.8, apg: 2.3, rpg: 8.2, threePm: 0 }
    ],
    bench: [
      { id: "bkn6", name: "Ben Simmons", number: 10, position: "PG", ppg: 6.2, apg: 6.8, rpg: 6, threePm: 0 },
      { id: "bkn7", name: "Jalen Wilson", number: 9, position: "SF", ppg: 9.6, apg: 1.8, rpg: 3.4, threePm: 1.6 },
      { id: "bkn8", name: "Day'Ron Sharpe", number: 20, position: "C", ppg: 7.2, apg: 1.4, rpg: 6.6, threePm: 0 }
    ]
  },
  // 4. Charlotte Hornets
  hornets: {
    coach: "Charles Lee",
    starters: [
      { id: "cha1", name: "LaMelo Ball", number: 1, position: "PG", ppg: 29.8, apg: 7.2, rpg: 5.1, threePm: 4.6 },
      { id: "cha2", name: "Brandon Miller", number: 24, position: "SG", ppg: 19.4, apg: 3.8, rpg: 4.8, threePm: 2.9 },
      { id: "cha3", name: "Josh Green", number: 10, position: "SF", ppg: 9.2, apg: 1.8, rpg: 2.8, threePm: 1.4 },
      { id: "cha4", name: "Miles Bridges", number: 0, position: "PF", ppg: 16.5, apg: 3.2, rpg: 7.2, threePm: 1.8 },
      { id: "cha5", name: "Nick Richards", number: 4, position: "C", ppg: 11, apg: 1.5, rpg: 10, threePm: 0 }
    ],
    bench: [
      { id: "cha6", name: "Tre Mann", number: 23, position: "PG", ppg: 14.8, apg: 3.2, rpg: 3.1, threePm: 2.2 },
      { id: "cha7", name: "Grant Williams", number: 2, position: "PF", ppg: 10.4, apg: 2.3, rpg: 5.1, threePm: 1.6 },
      { id: "cha8", name: "Cody Martin", number: 11, position: "SG", ppg: 7.5, apg: 2.1, rpg: 4.2, threePm: 0.9 }
    ]
  },
  // 5. Chicago Bulls
  bulls: {
    coach: "Billy Donovan",
    starters: [
      { id: "chi1", name: "Josh Giddey", number: 3, position: "PG", ppg: 13.5, apg: 6.8, rpg: 6.4, threePm: 1.3 },
      { id: "chi2", name: "Coby White", number: 0, position: "SG", ppg: 19.2, apg: 4.8, rpg: 3.6, threePm: 3 },
      { id: "chi3", name: "Zach LaVine", number: 8, position: "SF", ppg: 22.4, apg: 4.2, rpg: 4.8, threePm: 2.8 },
      { id: "chi4", name: "Patrick Williams", number: 44, position: "PF", ppg: 10.2, apg: 2.1, rpg: 4.4, threePm: 1.5 },
      { id: "chi5", name: "Nikola Vucevic", number: 9, position: "C", ppg: 20.8, apg: 3.2, rpg: 9.8, threePm: 1.9 }
    ],
    bench: [
      { id: "chi6", name: "Ayo Dosunmu", number: 12, position: "SG", ppg: 12, apg: 4.2, rpg: 3.5, threePm: 1.4 },
      { id: "chi7", name: "Lonzo Ball", number: 2, position: "PG", ppg: 6.8, apg: 4.2, rpg: 3, threePm: 1.5 },
      { id: "chi8", name: "Jalen Smith", number: 25, position: "PF", ppg: 10.1, apg: 1.1, rpg: 5.6, threePm: 1.2 }
    ]
  },
  // 6. Cleveland Cavaliers
  cavaliers: {
    coach: "Kenny Atkinson",
    starters: [
      { id: "cle1", name: "Darius Garland", number: 10, position: "PG", ppg: 20.5, apg: 6.8, rpg: 2.8, threePm: 2.6 },
      { id: "cle2", name: "Donovan Mitchell", number: 45, position: "SG", ppg: 24.2, apg: 4.2, rpg: 4.5, threePm: 3.4 },
      { id: "cle3", name: "Max Strus", number: 1, position: "SF", ppg: 12.2, apg: 3.8, rpg: 4.6, threePm: 2.4 },
      { id: "cle4", name: "Evan Mobley", number: 4, position: "PF", ppg: 18.4, apg: 2.8, rpg: 8.8, threePm: 0.9 },
      { id: "cle5", name: "Jarrett Allen", number: 31, position: "C", ppg: 14.5, apg: 1.9, rpg: 11.2, threePm: 0 }
    ],
    bench: [
      { id: "cle6", name: "Caris LeVert", number: 3, position: "SG", ppg: 11.8, apg: 4.1, rpg: 3, threePm: 1.5 },
      { id: "cle7", name: "Georges Niang", number: 20, position: "PF", ppg: 8.4, apg: 1.2, rpg: 3.2, threePm: 1.7 },
      { id: "cle8", name: "Ty Jerome", number: 2, position: "PG", ppg: 9.8, apg: 3.2, rpg: 2, threePm: 1.4 }
    ]
  },
  // 7. Dallas Mavericks
  mavericks: {
    coach: "Jason Kidd",
    starters: [
      { id: "dal1", name: "Luka Doncic", number: 77, position: "PG", ppg: 28.8, apg: 8.2, rpg: 8.4, threePm: 3.4 },
      { id: "dal2", name: "Kyrie Irving", number: 11, position: "SG", ppg: 24.5, apg: 5.2, rpg: 4.6, threePm: 3 },
      { id: "dal3", name: "Klay Thompson", number: 31, position: "SF", ppg: 14.2, apg: 1.9, rpg: 3.5, threePm: 3.1 },
      { id: "dal4", name: "P.J. Washington", number: 25, position: "PF", ppg: 11.8, apg: 1.8, rpg: 7.2, threePm: 1.5 },
      { id: "dal5", name: "Dereck Lively II", number: 2, position: "C", ppg: 9.2, apg: 2.4, rpg: 8, threePm: 0 }
    ],
    bench: [
      { id: "dal6", name: "Daniel Gafford", number: 21, position: "C", ppg: 11.5, apg: 1.4, rpg: 6.8, threePm: 0 },
      { id: "dal7", name: "Spencer Dinwiddie", number: 26, position: "PG", ppg: 7.8, apg: 3.2, rpg: 2.2, threePm: 1.2 },
      { id: "dal8", name: "Naji Marshall", number: 13, position: "SF", ppg: 9.4, apg: 2.6, rpg: 3.8, threePm: 0.8 }
    ]
  },
  // 8. Denver Nuggets
  nuggets: {
    coach: "Michael Malone",
    starters: [
      { id: "den1", name: "Jamal Murray", number: 27, position: "PG", ppg: 20.8, apg: 6.2, rpg: 4, threePm: 2.4 },
      { id: "den2", name: "Christian Braun", number: 0, position: "SG", ppg: 15.4, apg: 2.2, rpg: 5.2, threePm: 1.5 },
      { id: "den3", name: "Michael Porter Jr.", number: 1, position: "SF", ppg: 18.6, apg: 2.6, rpg: 7.4, threePm: 2.9 },
      { id: "den4", name: "Aaron Gordon", number: 50, position: "PF", ppg: 14.8, apg: 3.2, rpg: 6.8, threePm: 1 },
      { id: "den5", name: "Nikola Jokic", number: 15, position: "C", ppg: 29.5, apg: 11.2, rpg: 13.4, threePm: 2.1 }
    ],
    bench: [
      { id: "den6", name: "Russell Westbrook", number: 4, position: "PG", ppg: 11.2, apg: 5.8, rpg: 4.2, threePm: 0.9 },
      { id: "den7", name: "Peyton Watson", number: 8, position: "SF", ppg: 8.6, apg: 1.4, rpg: 3.4, threePm: 0.9 },
      { id: "den8", name: "Julian Strawther", number: 3, position: "SG", ppg: 8.9, apg: 1.1, rpg: 2.2, threePm: 1.4 }
    ]
  },
  // 9. Detroit Pistons
  pistons: {
    coach: "J.B. Bickerstaff",
    starters: [
      { id: "det1", name: "Cade Cunningham", number: 2, position: "PG", ppg: 23.4, apg: 8.8, rpg: 7.2, threePm: 1.9 },
      { id: "det2", name: "Jaden Ivey", number: 23, position: "SG", ppg: 18.5, apg: 4, rpg: 4.5, threePm: 2.1 },
      { id: "det3", name: "Tim Hardaway Jr.", number: 5, position: "SF", ppg: 12, apg: 1.8, rpg: 2.5, threePm: 2.2 },
      { id: "det4", name: "Tobias Harris", number: 12, position: "PF", ppg: 13.8, apg: 2.4, rpg: 7.1, threePm: 1.4 },
      { id: "det5", name: "Jalen Duren", number: 0, position: "C", ppg: 9.2, apg: 2.6, rpg: 9.8, threePm: 0 }
    ],
    bench: [
      { id: "det6", name: "Malik Beasley", number: 8, position: "SG", ppg: 14.5, apg: 1.8, rpg: 3.2, threePm: 3.2 },
      { id: "det7", name: "Isaiah Stewart", number: 28, position: "C", ppg: 6.2, apg: 1.4, rpg: 5.8, threePm: 0.6 },
      { id: "det8", name: "Simone Fontecchio", number: 19, position: "SF", ppg: 8.4, apg: 1.2, rpg: 3.4, threePm: 1.6 }
    ]
  },
  // 10. Golden State Warriors
  warriors: {
    coach: "Steve Kerr",
    starters: [
      { id: "gsw1", name: "Stephen Curry", number: 30, position: "PG", ppg: 23, apg: 6.5, rpg: 5.2, threePm: 4.2 },
      { id: "gsw2", name: "Brandin Podziemski", number: 2, position: "SG", ppg: 10.5, apg: 3.8, rpg: 4.6, threePm: 1.4 },
      { id: "gsw3", name: "Andrew Wiggins", number: 22, position: "SF", ppg: 17.2, apg: 2.4, rpg: 4.5, threePm: 2.2 },
      { id: "gsw4", name: "Jonathan Kuminga", number: 0, position: "PF", ppg: 16.5, apg: 2.1, rpg: 5, threePm: 1.1 },
      { id: "gsw5", name: "Draymond Green", number: 23, position: "C", ppg: 8.8, apg: 5.8, rpg: 5.6, threePm: 1.4 }
    ],
    bench: [
      { id: "gsw6", name: "Buddy Hield", number: 7, position: "SG", ppg: 15.8, apg: 1.8, rpg: 3.8, threePm: 3.4 },
      { id: "gsw7", name: "Moses Moody", number: 4, position: "SG", ppg: 9.2, apg: 1.2, rpg: 2.4, threePm: 1.5 },
      { id: "gsw8", name: "Kevon Looney", number: 5, position: "C", ppg: 5.6, apg: 1.8, rpg: 7.8, threePm: 0 }
    ]
  },
  // 11. Houston Rockets
  rockets: {
    coach: "Ime Udoka",
    starters: [
      { id: "hou1", name: "Fred VanVleet", number: 5, position: "PG", ppg: 14.8, apg: 6.2, rpg: 4, threePm: 2.4 },
      { id: "hou2", name: "Jalen Green", number: 4, position: "SG", ppg: 19.8, apg: 2.8, rpg: 5, threePm: 2.8 },
      { id: "hou3", name: "Dillon Brooks", number: 9, position: "SF", ppg: 12.5, apg: 1.6, rpg: 3.8, threePm: 1.8 },
      { id: "hou4", name: "Jabari Smith Jr.", number: 10, position: "PF", ppg: 12, apg: 1.2, rpg: 7, threePm: 1.6 },
      { id: "hou5", name: "Alperen Sengun", number: 28, position: "C", ppg: 19, apg: 5, rpg: 10.8, threePm: 0.3 }
    ],
    bench: [
      { id: "hou6", name: "Amen Thompson", number: 1, position: "SF", ppg: 12.4, apg: 2.2, rpg: 6.8, threePm: 0.2 },
      { id: "hou7", name: "Tari Eason", number: 17, position: "PF", ppg: 11.8, apg: 1.2, rpg: 6.2, threePm: 1.1 },
      { id: "hou8", name: "Reed Sheppard", number: 15, position: "PG", ppg: 4.8, apg: 1.8, rpg: 1.5, threePm: 0.8 }
    ]
  },
  // 12. Indiana Pacers
  pacers: {
    coach: "Rick Carlisle",
    starters: [
      { id: "ind1", name: "Tyrese Haliburton", number: 0, position: "PG", ppg: 17.5, apg: 8.8, rpg: 3.8, threePm: 2.5 },
      { id: "ind2", name: "Andrew Nembhard", number: 2, position: "SG", ppg: 10.2, apg: 5, rpg: 2.2, threePm: 1 },
      { id: "ind3", name: "Aaron Nesmith", number: 23, position: "SF", ppg: 11.4, apg: 1.5, rpg: 4, threePm: 1.8 },
      { id: "ind4", name: "Pascal Siakam", number: 43, position: "PF", ppg: 20.6, apg: 4.2, rpg: 6.8, threePm: 1.4 },
      { id: "ind5", name: "Myles Turner", number: 33, position: "C", ppg: 17.2, apg: 1.6, rpg: 7.2, threePm: 2.1 }
    ],
    bench: [
      { id: "ind6", name: "Bennedict Mathurin", number: 0, position: "SG", ppg: 18.8, apg: 2, rpg: 6.4, threePm: 1.6 },
      { id: "ind7", name: "Obi Toppin", number: 1, position: "PF", ppg: 10.2, apg: 1.8, rpg: 4, threePm: 1.4 },
      { id: "ind8", name: "T.J. McConnell", number: 9, position: "PG", ppg: 9.8, apg: 4.6, rpg: 2.6, threePm: 0.3 }
    ]
  },
  // 13. LA Clippers
  clippers: {
    coach: "Tyronn Lue",
    starters: [
      { id: "lac1", name: "James Harden", number: 1, position: "PG", ppg: 20.8, apg: 8.6, rpg: 7.2, threePm: 2.6 },
      { id: "lac2", name: "Norman Powell", number: 24, position: "SG", ppg: 23.5, apg: 2.4, rpg: 3.4, threePm: 3.4 },
      { id: "lac3", name: "Terance Mann", number: 14, position: "SF", ppg: 6.8, apg: 1.8, rpg: 3.8, threePm: 0.8 },
      { id: "lac4", name: "Derrick Jones Jr.", number: 55, position: "PF", ppg: 10.4, apg: 1, rpg: 3.5, threePm: 1.2 },
      { id: "lac5", name: "Ivica Zubac", number: 40, position: "C", ppg: 15.2, apg: 2.6, rpg: 12.4, threePm: 0 }
    ],
    bench: [
      { id: "lac6", name: "Kawhi Leonard", number: 2, position: "SF", ppg: 23.7, apg: 3.6, rpg: 6.1, threePm: 2.1 },
      { id: "lac7", name: "Kevin Porter Jr.", number: 7, position: "SG", ppg: 8.8, apg: 3.1, rpg: 3.2, threePm: 0.9 },
      { id: "lac8", name: "Nicolas Batum", number: 33, position: "PF", ppg: 5.6, apg: 1.8, rpg: 3, threePm: 1.2 }
    ]
  },
  // 14. Los Angeles Lakers
  lakers: {
    coach: "JJ Redick",
    starters: [
      { id: "lal1", name: "D'Angelo Russell", number: 1, position: "PG", ppg: 13.8, apg: 5.2, rpg: 2.6, threePm: 2.2 },
      { id: "lal2", name: "Austin Reaves", number: 15, position: "SG", ppg: 17.6, apg: 5.4, rpg: 3.8, threePm: 2.4 },
      { id: "lal3", name: "LeBron James", number: 23, position: "SF", ppg: 23.2, apg: 9.1, rpg: 8, threePm: 2.2 },
      { id: "lal4", name: "Rui Hachimura", number: 28, position: "PF", ppg: 12.8, apg: 1.6, rpg: 6.1, threePm: 1.6 },
      { id: "lal5", name: "Anthony Davis", number: 3, position: "C", ppg: 28.5, apg: 3.4, rpg: 11.4, threePm: 0.5 }
    ],
    bench: [
      { id: "lal6", name: "Dalton Knecht", number: 4, position: "SG", ppg: 11.4, apg: 1.2, rpg: 2.8, threePm: 2.3 },
      { id: "lal7", name: "Gabe Vincent", number: 7, position: "PG", ppg: 4.8, apg: 1.4, rpg: 1.2, threePm: 1 },
      { id: "lal8", name: "Jaxson Hayes", number: 11, position: "C", ppg: 6.4, apg: 0.8, rpg: 4.6, threePm: 0 }
    ]
  },
  // 15. Memphis Grizzlies
  grizzlies: {
    coach: "Taylor Jenkins",
    starters: [
      { id: "mem1", name: "Ja Morant", number: 12, position: "PG", ppg: 20.6, apg: 9.1, rpg: 5, threePm: 1.6 },
      { id: "mem2", name: "Desmond Bane", number: 22, position: "SG", ppg: 18.8, apg: 4.2, rpg: 5.6, threePm: 2.8 },
      { id: "mem3", name: "Marcus Smart", number: 36, position: "SF", ppg: 9.8, apg: 3.8, rpg: 2.5, threePm: 1.5 },
      { id: "mem4", name: "Jaren Jackson Jr.", number: 13, position: "PF", ppg: 23.2, apg: 1.8, rpg: 5.8, threePm: 2 },
      { id: "mem5", name: "Zach Edey", number: 14, position: "C", ppg: 11.2, apg: 0.8, rpg: 8.2, threePm: 0.6 }
    ],
    bench: [
      { id: "mem6", name: "Santi Aldama", number: 7, position: "PF", ppg: 12.5, apg: 3.2, rpg: 7.4, threePm: 1.8 },
      { id: "mem7", name: "Scotty Pippen Jr.", number: 1, position: "PG", ppg: 11.8, apg: 5.6, rpg: 3.8, threePm: 1.2 },
      { id: "mem8", name: "Luke Kennard", number: 10, position: "SG", ppg: 8.6, apg: 3.2, rpg: 2.2, threePm: 1.9 }
    ]
  },
  // 16. Miami Heat
  heat: {
    coach: "Erik Spoelstra",
    starters: [
      { id: "mia1", name: "Terry Rozier", number: 2, position: "PG", ppg: 14.2, apg: 3.8, rpg: 3.6, threePm: 2.1 },
      { id: "mia2", name: "Tyler Herro", number: 14, position: "SG", ppg: 24.2, apg: 5.2, rpg: 5, threePm: 3.6 },
      { id: "mia3", name: "Jimmy Butler", number: 22, position: "SF", ppg: 18, apg: 5, rpg: 5.4, threePm: 0.6 },
      { id: "mia4", name: "Nikola Jovic", number: 5, position: "PF", ppg: 9.8, apg: 2.8, rpg: 4.8, threePm: 1.4 },
      { id: "mia5", name: "Bam Adebayo", number: 13, position: "C", ppg: 16.4, apg: 4.4, rpg: 9.8, threePm: 1 }
    ],
    bench: [
      { id: "mia6", name: "Jaime Jaquez Jr.", number: 11, position: "SF", ppg: 10.2, apg: 2.6, rpg: 6.2, threePm: 0.8 },
      { id: "mia7", name: "Duncan Robinson", number: 55, position: "SG", ppg: 10.8, apg: 2.2, rpg: 2.4, threePm: 2.6 },
      { id: "mia8", name: "Haywood Highsmith", number: 24, position: "PF", ppg: 7.2, apg: 1.4, rpg: 3.6, threePm: 1.2 }
    ]
  },
  // 17. Milwaukee Bucks
  bucks: {
    coach: "Doc Rivers",
    starters: [
      { id: "mil1", name: "Damian Lillard", number: 0, position: "PG", ppg: 25.4, apg: 6.8, rpg: 4.4, threePm: 3.2 },
      { id: "mil2", name: "Gary Trent Jr.", number: 5, position: "SG", ppg: 9.8, apg: 1.2, rpg: 1.8, threePm: 1.8 },
      { id: "mil3", name: "Taurean Prince", number: 12, position: "SF", ppg: 8.5, apg: 1.8, rpg: 4.8, threePm: 1.6 },
      { id: "mil4", name: "Giannis Antetokounmpo", number: 34, position: "PF", ppg: 32.4, apg: 6.2, rpg: 12, threePm: 0.2 },
      { id: "mil5", name: "Brook Lopez", number: 11, position: "C", ppg: 12.8, apg: 1.8, rpg: 5.2, threePm: 2 }
    ],
    bench: [
      { id: "mil6", name: "Bobby Portis", number: 9, position: "PF", ppg: 13.6, apg: 1.2, rpg: 8, threePm: 1.1 },
      { id: "mil7", name: "Khris Middleton", number: 22, position: "SF", ppg: 15.1, apg: 5.3, rpg: 4.7, threePm: 1.7 },
      { id: "mil8", name: "Pat Connaughton", number: 24, position: "SG", ppg: 5.8, apg: 1.8, rpg: 3, threePm: 1.2 }
    ]
  },
  // 18. Minnesota Timberwolves
  timberwolves: {
    coach: "Chris Finch",
    starters: [
      { id: "min1", name: "Mike Conley", number: 10, position: "PG", ppg: 8.8, apg: 4.8, rpg: 3, threePm: 1.8 },
      { id: "min2", name: "Anthony Edwards", number: 5, position: "SG", ppg: 28.1, apg: 3.8, rpg: 5.4, threePm: 4.6 },
      { id: "min3", name: "Jaden McDaniels", number: 3, position: "SF", ppg: 10.4, apg: 1.6, rpg: 3.6, threePm: 1.2 },
      { id: "min4", name: "Julius Randle", number: 30, position: "PF", ppg: 21.6, apg: 4.4, rpg: 6.8, threePm: 1.8 },
      { id: "min5", name: "Rudy Gobert", number: 27, position: "C", ppg: 11, apg: 1.8, rpg: 11.2, threePm: 0 }
    ],
    bench: [
      { id: "min6", name: "Naz Reid", number: 11, position: "C", ppg: 14.8, apg: 1.8, rpg: 5.6, threePm: 2.3 },
      { id: "min7", name: "Donte DiVincenzo", number: 0, position: "SG", ppg: 10.2, apg: 3.4, rpg: 3.2, threePm: 2.2 },
      { id: "min8", name: "Nickeil Alexander-Walker", number: 9, position: "SG", ppg: 9.6, apg: 2.6, rpg: 2.8, threePm: 1.9 }
    ]
  },
  // 19. New Orleans Pelicans
  pelicans: {
    coach: "Willie Green",
    starters: [
      { id: "nop1", name: "Dejounte Murray", number: 5, position: "PG", ppg: 18.4, apg: 6.8, rpg: 5.6, threePm: 1.8 },
      { id: "nop2", name: "CJ McCollum", number: 3, position: "SG", ppg: 19.2, apg: 3.8, rpg: 3.6, threePm: 3 },
      { id: "nop3", name: "Brandon Ingram", number: 14, position: "SF", ppg: 22.8, apg: 5.4, rpg: 5.8, threePm: 2.2 },
      { id: "nop4", name: "Zion Williamson", number: 1, position: "PF", ppg: 22.7, apg: 5.3, rpg: 8, threePm: 0.1 },
      { id: "nop5", name: "Daniel Theis", number: 10, position: "C", ppg: 5.2, apg: 1.8, rpg: 4.8, threePm: 0.4 }
    ],
    bench: [
      { id: "nop6", name: "Trey Murphy III", number: 25, position: "SF", ppg: 15.6, apg: 2.4, rpg: 4.8, threePm: 2.8 },
      { id: "nop7", name: "Herb Jones", number: 5, position: "SF", ppg: 10.2, apg: 2.4, rpg: 3.6, threePm: 1.4 },
      { id: "nop8", name: "Jordan Hawkins", number: 24, position: "SG", ppg: 12.8, apg: 1.4, rpg: 3.2, threePm: 2.2 }
    ]
  },
  // 20. New York Knicks
  knicks: {
    coach: "Tom Thibodeau",
    starters: [
      { id: "nyk1", name: "Jalen Brunson", number: 11, position: "PG", ppg: 25.2, apg: 7.4, rpg: 3.2, threePm: 2.4 },
      { id: "nyk2", name: "Mikal Bridges", number: 25, position: "SG", ppg: 16.5, apg: 3.8, rpg: 3.8, threePm: 2.2 },
      { id: "nyk3", name: "OG Anunoby", number: 8, position: "SF", ppg: 17.4, apg: 2.4, rpg: 5, threePm: 2.4 },
      { id: "nyk4", name: "Josh Hart", number: 3, position: "PF", ppg: 13.8, apg: 5.8, rpg: 8.8, threePm: 1.2 },
      { id: "nyk5", name: "Karl-Anthony Towns", number: 32, position: "C", ppg: 25.8, apg: 3.2, rpg: 12.6, threePm: 2.5 }
    ],
    bench: [
      { id: "nyk6", name: "Miles McBride", number: 2, position: "PG", ppg: 10.8, apg: 2.4, rpg: 2.6, threePm: 2.4 },
      { id: "nyk7", name: "Cameron Payne", number: 1, position: "PG", ppg: 6.8, apg: 3.2, rpg: 1.8, threePm: 1.2 },
      { id: "nyk8", name: "Precious Achiuwa", number: 5, position: "C", ppg: 7.4, apg: 1.1, rpg: 6.2, threePm: 0.2 }
    ]
  },
  // 21. Oklahoma City Thunder
  thunder: {
    coach: "Mark Daigneault",
    starters: [
      { id: "okc1", name: "Shai Gilgeous-Alexander", number: 2, position: "PG", ppg: 28.5, apg: 6.4, rpg: 5.3, threePm: 1.9 },
      { id: "okc2", name: "Cason Wallace", number: 22, position: "SG", ppg: 7.2, apg: 2.2, rpg: 3.4, threePm: 1.2 },
      { id: "okc3", name: "Luguentz Dort", number: 5, position: "SF", ppg: 10.8, apg: 1.6, rpg: 3.8, threePm: 2.2 },
      { id: "okc4", name: "Jalen Williams", number: 8, position: "PF", ppg: 21.8, apg: 5.2, rpg: 6.4, threePm: 1.8 },
      { id: "okc5", name: "Chet Holmgren", number: 7, position: "C", ppg: 16.4, apg: 2.2, rpg: 8.7, threePm: 1.5 }
    ],
    bench: [
      { id: "okc6", name: "Alex Caruso", number: 9, position: "SG", ppg: 6.4, apg: 2.4, rpg: 3, threePm: 1.1 },
      { id: "okc7", name: "Isaiah Hartenstein", number: 55, position: "C", ppg: 12, apg: 3.8, rpg: 11, threePm: 0 },
      { id: "okc8", name: "Aaron Wiggins", number: 21, position: "SG", ppg: 10.4, apg: 1.8, rpg: 3.6, threePm: 1.5 }
    ]
  },
  // 22. Orlando Magic
  magic: {
    coach: "Jamahl Mosley",
    starters: [
      { id: "orl1", name: "Jalen Suggs", number: 4, position: "PG", ppg: 15, apg: 4, rpg: 4.8, threePm: 2.2 },
      { id: "orl2", name: "Kentavious Caldwell-Pope", number: 3, position: "SG", ppg: 8.8, apg: 2, rpg: 2.4, threePm: 1.5 },
      { id: "orl3", name: "Franz Wagner", number: 22, position: "SF", ppg: 23.5, apg: 5.6, rpg: 5.8, threePm: 2 },
      { id: "orl4", name: "Paolo Banchero", number: 5, position: "PF", ppg: 29, apg: 5.6, rpg: 8.8, threePm: 2.2 },
      { id: "orl5", name: "Wendell Carter Jr.", number: 34, position: "C", ppg: 8.6, apg: 2, rpg: 8.4, threePm: 0.8 }
    ],
    bench: [
      { id: "orl6", name: "Moritz Wagner", number: 21, position: "C", ppg: 12.6, apg: 1.6, rpg: 4.8, threePm: 0.8 },
      { id: "orl7", name: "Cole Anthony", number: 50, position: "PG", ppg: 6.8, apg: 2.8, rpg: 2.6, threePm: 0.9 },
      { id: "orl8", name: "Jonathan Isaac", number: 1, position: "PF", ppg: 6.2, apg: 0.8, rpg: 4.6, threePm: 0.8 }
    ]
  },
  // 23. Philadelphia 76ers
  sixers: {
    coach: "Nick Nurse",
    starters: [
      { id: "phi1", name: "Tyrese Maxey", number: 0, position: "PG", ppg: 27.6, apg: 4.2, rpg: 3.4, threePm: 3.2 },
      { id: "phi2", name: "Kelly Oubre Jr.", number: 9, position: "SG", ppg: 14.2, apg: 1.8, rpg: 4.8, threePm: 1.5 },
      { id: "phi3", name: "Paul George", number: 8, position: "SF", ppg: 16.5, apg: 5.2, rpg: 5.6, threePm: 2.2 },
      { id: "phi4", name: "Caleb Martin", number: 16, position: "PF", ppg: 9.8, apg: 2.4, rpg: 5, threePm: 1.1 },
      { id: "phi5", name: "Joel Embiid", number: 21, position: "C", ppg: 28, apg: 4.5, rpg: 10.2, threePm: 1.2 }
    ],
    bench: [
      { id: "phi6", name: "Kyle Lowry", number: 7, position: "PG", ppg: 6.5, apg: 3.8, rpg: 2.6, threePm: 1.2 },
      { id: "phi7", name: "Andre Drummond", number: 5, position: "C", ppg: 8.8, apg: 1.2, rpg: 9.2, threePm: 0 },
      { id: "phi8", name: "Guerschon Yabusele", number: 28, position: "PF", ppg: 9.4, apg: 2, rpg: 4.6, threePm: 1.2 }
    ]
  },
  // 24. Phoenix Suns
  suns: {
    coach: "Mike Budenholzer",
    starters: [
      { id: "phx1", name: "Tyus Jones", number: 21, position: "PG", ppg: 10.8, apg: 6.8, rpg: 2.8, threePm: 1.6 },
      { id: "phx2", name: "Devin Booker", number: 1, position: "SG", ppg: 24.8, apg: 6.6, rpg: 3.8, threePm: 2.6 },
      { id: "phx3", name: "Bradley Beal", number: 3, position: "SF", ppg: 18.2, apg: 3.6, rpg: 3.8, threePm: 2.4 },
      { id: "phx4", name: "Kevin Durant", number: 35, position: "PF", ppg: 27.6, apg: 3.4, rpg: 6.6, threePm: 2.8 },
      { id: "phx5", name: "Jusuf Nurkic", number: 20, position: "C", ppg: 9.2, apg: 1.8, rpg: 9.8, threePm: 0.5 }
    ],
    bench: [
      { id: "phx6", name: "Grayson Allen", number: 8, position: "SG", ppg: 11.2, apg: 1.8, rpg: 3.2, threePm: 2.5 },
      { id: "phx7", name: "Royce O'Neale", number: 0, position: "SF", ppg: 10.6, apg: 2.4, rpg: 6, threePm: 2.2 },
      { id: "phx8", name: "Mason Plumlee", number: 22, position: "C", ppg: 5, apg: 1.6, rpg: 5.6, threePm: 0 }
    ]
  },
  // 25. Portland Trail Blazers
  blazers: {
    coach: "Chauncey Billups",
    starters: [
      { id: "por1", name: "Anfernee Simons", number: 1, position: "PG", ppg: 16.8, apg: 4.6, rpg: 2.6, threePm: 2.6 },
      { id: "por2", name: "Shaedon Sharpe", number: 17, position: "SG", ppg: 17.4, apg: 2.4, rpg: 4.2, threePm: 1.8 },
      { id: "por3", name: "Toumani Camara", number: 33, position: "SF", ppg: 9.2, apg: 2.2, rpg: 4.8, threePm: 1.2 },
      { id: "por4", name: "Jerami Grant", number: 9, position: "PF", ppg: 16.5, apg: 2.2, rpg: 3.4, threePm: 2.2 },
      { id: "por5", name: "Deandre Ayton", number: 2, position: "C", ppg: 14.2, apg: 1.4, rpg: 10.8, threePm: 0.2 }
    ],
    bench: [
      { id: "por6", name: "Deni Avdija", number: 8, position: "SF", ppg: 10.8, apg: 3.2, rpg: 5.8, threePm: 1 },
      { id: "por7", name: "Scoot Henderson", number: 0, position: "PG", ppg: 11.8, apg: 5.2, rpg: 3, threePm: 1.2 },
      { id: "por8", name: "Donovan Clingan", number: 23, position: "C", ppg: 6, apg: 0.8, rpg: 6.2, threePm: 0.1 }
    ]
  },
  // 26. Sacramento Kings
  kings: {
    coach: "Mike Brown",
    starters: [
      { id: "sac1", name: "De'Aaron Fox", number: 5, position: "PG", ppg: 28.8, apg: 4.8, rpg: 5, threePm: 2.4 },
      { id: "sac2", name: "Keon Ellis", number: 23, position: "SG", ppg: 8.2, apg: 1.6, rpg: 2.8, threePm: 1.6 },
      { id: "sac3", name: "DeMar DeRozan", number: 10, position: "SF", ppg: 22.8, apg: 4.2, rpg: 4.2, threePm: 1 },
      { id: "sac4", name: "Keegan Murray", number: 13, position: "PF", ppg: 13.6, apg: 1.8, rpg: 7.8, threePm: 2.2 },
      { id: "sac5", name: "Domantas Sabonis", number: 11, position: "C", ppg: 20.2, apg: 6.6, rpg: 12.8, threePm: 0.6 }
    ],
    bench: [
      { id: "sac6", name: "Malik Monk", number: 0, position: "SG", ppg: 13.4, apg: 3.2, rpg: 3, threePm: 1.6 },
      { id: "sac7", name: "Kevin Huerter", number: 9, position: "SG", ppg: 10.5, apg: 1.8, rpg: 3.4, threePm: 1.8 },
      { id: "sac8", name: "Trey Lyles", number: 41, position: "PF", ppg: 7.8, apg: 1.2, rpg: 4.6, threePm: 1.4 }
    ]
  },
  // 27. San Antonio Spurs
  spurs: {
    coach: "Gregg Popovich",
    starters: [
      { id: "sas1", name: "Chris Paul", number: 3, position: "PG", ppg: 10.6, apg: 8.4, rpg: 3.8, threePm: 1.8 },
      { id: "sas2", name: "Devin Vassell", number: 24, position: "SG", ppg: 17.5, apg: 3.4, rpg: 3.8, threePm: 2.4 },
      { id: "sas3", name: "Harrison Barnes", number: 40, position: "SF", ppg: 11.8, apg: 1.6, rpg: 4.2, threePm: 1.8 },
      { id: "sas4", name: "Jeremy Sochan", number: 10, position: "PF", ppg: 15.4, apg: 3, rpg: 7.8, threePm: 0.6 },
      { id: "sas5", name: "Victor Wembanyama", number: 1, position: "C", ppg: 24.2, apg: 3.8, rpg: 10.6, threePm: 3.2 }
    ],
    bench: [
      { id: "sas6", name: "Keldon Johnson", number: 0, position: "SF", ppg: 12.6, apg: 1.6, rpg: 5.4, threePm: 1.2 },
      { id: "sas7", name: "Stephon Castle", number: 5, position: "PG", ppg: 11.2, apg: 3.6, rpg: 2.8, threePm: 0.9 },
      { id: "sas8", name: "Zach Collins", number: 23, position: "C", ppg: 6.8, apg: 1.8, rpg: 3.8, threePm: 0.5 }
    ]
  },
  // 28. Toronto Raptors
  raptors: {
    coach: "Darko Rajakovic",
    starters: [
      { id: "tor1", name: "Immanuel Quickley", number: 5, position: "PG", ppg: 15.6, apg: 5.8, rpg: 3.2, threePm: 2.2 },
      { id: "tor2", name: "Gradey Dick", number: 1, position: "SG", ppg: 18.2, apg: 2.4, rpg: 3, threePm: 2.6 },
      { id: "tor3", name: "RJ Barrett", number: 9, position: "SF", ppg: 23.2, apg: 6.2, rpg: 6.4, threePm: 1.8 },
      { id: "tor4", name: "Scottie Barnes", number: 4, position: "PF", ppg: 20.4, apg: 6.8, rpg: 8.6, threePm: 1.2 },
      { id: "tor5", name: "Jakob Poeltl", number: 19, position: "C", ppg: 15.8, apg: 2.8, rpg: 11.6, threePm: 0 }
    ],
    bench: [
      { id: "tor6", name: "Davion Mitchell", number: 45, position: "PG", ppg: 8.8, apg: 5, rpg: 2, threePm: 1 },
      { id: "tor7", name: "Ochai Agbaji", number: 30, position: "SG", ppg: 11.4, apg: 1.8, rpg: 4.8, threePm: 1.4 },
      { id: "tor8", name: "Chris Boucher", number: 25, position: "PF", ppg: 9.8, apg: 0.8, rpg: 4.4, threePm: 1.4 }
    ]
  },
  // 29. Utah Jazz
  jazz: {
    coach: "Will Hardy",
    starters: [
      { id: "uta1", name: "Keyonte George", number: 3, position: "PG", ppg: 15.2, apg: 5.6, rpg: 3.2, threePm: 2.4 },
      { id: "uta2", name: "Collin Sexton", number: 2, position: "SG", ppg: 17.8, apg: 3.4, rpg: 2.8, threePm: 1.6 },
      { id: "uta3", name: "Lauri Markkanen", number: 23, position: "SF", ppg: 19.8, apg: 2, rpg: 6.4, threePm: 2.8 },
      { id: "uta4", name: "John Collins", number: 20, position: "PF", ppg: 18.2, apg: 2.6, rpg: 8.8, threePm: 1.4 },
      { id: "uta5", name: "Walker Kessler", number: 24, position: "C", ppg: 9.6, apg: 1.2, rpg: 10.8, threePm: 0 }
    ],
    bench: [
      { id: "uta6", name: "Jordan Clarkson", number: 0, position: "SG", ppg: 15.4, apg: 3.8, rpg: 3.8, threePm: 2 },
      { id: "uta7", name: "Cody Williams", number: 5, position: "SF", ppg: 7.8, apg: 1.6, rpg: 2.8, threePm: 0.8 },
      { id: "uta8", name: "Kyle Filipowski", number: 22, position: "PF", ppg: 8.4, apg: 2, rpg: 4.8, threePm: 0.6 }
    ]
  },
  // 30. Washington Wizards
  wizards: {
    coach: "Brian Keefe",
    starters: [
      { id: "was1", name: "Jordan Poole", number: 13, position: "PG", ppg: 21.2, apg: 4.8, rpg: 2.4, threePm: 3.6 },
      { id: "was2", name: "Carlton Carrington", number: 8, position: "SG", ppg: 10.2, apg: 4.8, rpg: 4.4, threePm: 1.5 },
      { id: "was3", name: "Bilal Coulibaly", number: 0, position: "SF", ppg: 14.8, apg: 2.8, rpg: 5.6, threePm: 1.4 },
      { id: "was4", name: "Alexandre Sarr", number: 20, position: "PF", ppg: 11.8, apg: 2.2, rpg: 6.4, threePm: 1.6 },
      { id: "was5", name: "Jonas Valanciunas", number: 17, position: "C", ppg: 12.6, apg: 2.2, rpg: 8.2, threePm: 0.2 }
    ],
    bench: [
      { id: "was6", name: "Kyle Kuzma", number: 33, position: "PF", ppg: 17, apg: 3, rpg: 6.2, threePm: 1.4 },
      { id: "was7", name: "Corey Kispert", number: 24, position: "SF", ppg: 11.2, apg: 1.6, rpg: 2.8, threePm: 2 },
      { id: "was8", name: "Kyshawn George", number: 18, position: "SG", ppg: 8.6, apg: 2.4, rpg: 3.8, threePm: 1.6 }
    ]
  }
};
function findNBARosterForTeam(teamNameOrAbbrev) {
  if (!teamNameOrAbbrev) return null;
  const lower = teamNameOrAbbrev.toLowerCase().trim();
  if (lower.length < 3) return null;
  if (NBA_30_TEAMS_ROSTERS[lower]) {
    return NBA_30_TEAMS_ROSTERS[lower];
  }
  const matchingKey = Object.keys(NBA_30_TEAMS_ROSTERS).find((k) => {
    return new RegExp(`(^|[^a-z0-9])${k}($|[^a-z0-9])`).test(lower);
  });
  if (matchingKey) {
    return NBA_30_TEAMS_ROSTERS[matchingKey];
  }
  const ALIAS_MAP = {
    gsw: "warriors",
    golden: "warriors",
    lal: "lakers",
    la_lakers: "lakers",
    lac: "clippers",
    la_clippers: "clippers",
    bos: "celtics",
    boston: "celtics",
    bkn: "nets",
    brooklyn: "nets",
    nyk: "knicks",
    new_york: "knicks",
    phi: "sixers",
    philly: "sixers",
    philadelphia: "sixers",
    tor: "raptors",
    toronto: "raptors",
    chi: "bulls",
    chicago: "bulls",
    cle: "cavaliers",
    cleveland: "cavaliers",
    det: "pistons",
    detroit: "pistons",
    ind: "pacers",
    indiana: "pacers",
    mil: "bucks",
    milwaukee: "bucks",
    atl: "hawks",
    atlanta: "hawks",
    cha: "hornets",
    charlotte: "hornets",
    mia: "heat",
    miami: "heat",
    orl: "magic",
    orlando: "magic",
    was: "wizards",
    wsh: "wizards",
    washington: "wizards",
    den: "nuggets",
    denver: "nuggets",
    min: "timberwolves",
    minnesota: "timberwolves",
    wolves: "timberwolves",
    okc: "thunder",
    oklahoma: "thunder",
    por: "blazers",
    portland: "blazers",
    trail: "blazers",
    uta: "jazz",
    utah: "jazz",
    dal: "mavericks",
    dallas: "mavericks",
    hou: "rockets",
    houston: "rockets",
    mem: "grizzlies",
    memphis: "grizzlies",
    nop: "pelicans",
    orleans: "pelicans",
    sas: "spurs",
    san_antonio: "spurs",
    sac: "kings",
    sacramento: "kings",
    phx: "suns",
    phoenix: "suns"
  };
  for (const [alias, canonicalKey] of Object.entries(ALIAS_MAP)) {
    if (lower === alias || new RegExp(`\\b${alias.replace(/_/g, "[_ ]")}\\b`, "i").test(lower)) {
      return NBA_30_TEAMS_ROSTERS[canonicalKey] || null;
    }
  }
  return null;
}

// src/services/lineupService.ts
var EXCLUSIVE_CLUB_STARS = {
  "lautaro mart\xEDnez": /\b(inter milan|inter milano|internazionale|fc internazionale|argentina)\b/i,
  "lautaro martinez": /\b(inter milan|inter milano|internazionale|fc internazionale|argentina)\b/i,
  "kylian mbapp\xE9": /\b(real madrid|france|francia)\b/i,
  "kylian mbappe": /\b(real madrid|france|francia)\b/i,
  "robert lewandowski": /\b(fc barcelona|barcelona|poland|polonia)\b/i,
  "erling haaland": /\b(manchester city|man city|norway|noruega)\b/i,
  "bukayo saka": /\b(arsenal|england|inglaterra)\b/i,
  "mohamed salah": /\b(liverpool|egypt|egipto)\b/i,
  "cole palmer": /\b(chelsea|england|inglaterra)\b/i,
  "harry kane": /\b(bayern|england|inglaterra)\b/i,
  "ousmane demb\xE9l\xE9": /\b(paris saint-germain|paris sg|psg|france|francia)\b/i,
  "ousmane dembele": /\b(paris saint-germain|paris sg|psg|france|francia)\b/i,
  "du\u0161an vlahovi\u0107": /\b(juventus|serbia)\b/i,
  "dusan vlahovic": /\b(juventus|serbia)\b/i,
  "rafael le\xE3o": /\b(ac milan|milan|portugal)\b/i,
  "rafael leao": /\b(ac milan|milan|portugal)\b/i,
  "antoine griezmann": /\b(atlético de madrid|atletico de madrid|atletico madrid|atlético madrid)\b/i,
  "serhou guirassy": /\b(dortmund|borussia dortmund|guinea)\b/i,
  "florian wirtz": /\b(leverkusen|bayer leverkusen|germany|alemania)\b/i,
  "miguel borja": /\b(river plate|ca river plate|colombia)\b/i,
  "edinson cavani": /\b(boca juniors|ca boca juniors)\b/i,
  "est\xEAv\xE3o": /\b(palmeiras|se palmeiras|brazil|brasil)\b/i,
  "isaac romero": /\b(sevilla)\b/i,
  "hugo duro": /\b(valencia cf|valencia)\b/i,
  "javi puado": /\b(espanyol|rcd espanyol)\b/i,
  "ollie watkins": /\b(aston villa|england|inglaterra)\b/i,
  "son heung-min": /\b(tottenham|south korea|corea)\b/i
};
function isContaminatedForeignStar(playerName, teamName) {
  if (!playerName || !teamName) return false;
  const pLower = playerName.trim().toLowerCase();
  const tLower = teamName.trim().toLowerCase();
  const allowedTeamRegex = EXCLUSIVE_CLUB_STARS[pLower];
  if (!allowedTeamRegex) return false;
  if (pLower.includes("lewandowski") && (tLower.includes("barcelona sc") || tLower.includes("guayaquil"))) {
    return true;
  }
  if (pLower.includes("saka") && tLower.includes("sarand")) {
    return true;
  }
  if (pLower.includes("salah") && (tLower.includes("montevideo") || tLower.includes("uru"))) {
    return true;
  }
  if (pLower.includes("borja") && (tLower.includes("boston river") || tLower.includes("montevideo") || tLower.includes("asuncion"))) {
    return true;
  }
  if (pLower.includes("cavani") && tLower.includes("cali")) {
    return true;
  }
  return !allowedTeamRegex.test(tLower);
}
function isGenericPlaceholderPlayerName(name, teamName) {
  if (!name) return true;
  const trimmed = name.trim();
  if (!trimmed || trimmed.length < 2) return true;
  const genericPlaceholders = /^(jugador|player|titular|suplente|sustituto)\b/i;
  if (genericPlaceholders.test(trimmed)) {
    return true;
  }
  if (/#\d+/.test(trimmed)) return true;
  if (teamName) {
    if (isContaminatedForeignStar(trimmed, teamName)) {
      return true;
    }
  }
  return false;
}
function sanitizePlayerName(rawName, teamName) {
  return isGenericPlaceholderPlayerName(rawName, teamName) ? "" : rawName.trim();
}
var SOCCER_REAL_ROSTERS = {
  // Alianza Valledupar / Alianza FC (Colombia Primera A)
  "alianza valledupar": {
    coach: "Hubert Bodhert",
    formation: "4-3-3",
    starters: [
      { id: "ali01", name: "Pier Graziani", number: 1, position: "POR", matchYellowCards: 0 },
      { id: "ali02", name: "Efra\xEDn Navarro", number: 22, position: "DEF", matchYellowCards: 0 },
      { id: "ali03", name: "Pedro Franco", number: 5, position: "DEF", isCaptain: true, matchYellowCards: 0 },
      { id: "ali04", name: "Jes\xFAs Figueroa", number: 2, position: "DEF", matchYellowCards: 0 },
      { id: "ali05", name: "Leonardo Salda\xF1a", number: 16, position: "DEF", matchYellowCards: 0 },
      { id: "ali06", name: "Royscer Colpa", number: 14, position: "MED", matchYellowCards: 0 },
      { id: "ali07", name: "Jair Castillo", number: 6, position: "MED", matchYellowCards: 0 },
      { id: "ali08", name: "Rub\xE9n Manjarr\xE9s", number: 8, position: "MED", matchYellowCards: 0 },
      { id: "ali09", name: "Emerson Batalla", number: 7, position: "DEL", matchYellowCards: 0 },
      { id: "ali10", name: "Andr\xE9s Renter\xEDa", number: 9, position: "DEL", matchYellowCards: 0 },
      { id: "ali11", name: "Mayer Gil", number: 11, position: "DEL", matchYellowCards: 0 }
    ],
    subs: [
      { id: "ali12", name: "Carlos Mosquera", number: 12, position: "POR", matchYellowCards: 0 },
      { id: "ali13", name: "Misael Mart\xEDnez", number: 19, position: "DEL", matchYellowCards: 0 },
      { id: "ali14", name: "Diego Mendoza", number: 15, position: "MED", matchYellowCards: 0 },
      { id: "ali15", name: "Jhonatan Mu\xF1oz", number: 3, position: "DEF", matchYellowCards: 0 }
    ]
  },
  // Internacional de Bogotá / Internacional FC (Colombia)
  "internacional de bogota": {
    coach: "Carlos Hern\xE1ndez",
    formation: "4-2-3-1",
    starters: [
      { id: "ib01", name: "Ramiro S\xE1nchez", number: 1, position: "POR", matchYellowCards: 0 },
      { id: "ib02", name: "Juan Camilo Angulo", number: 4, position: "DEF", isCaptain: true, matchYellowCards: 0 },
      { id: "ib03", name: "Geisson Perea", number: 3, position: "DEF", matchYellowCards: 0 },
      { id: "ib04", name: "Jos\xE9 Cuen\xFA", number: 2, position: "DEF", matchYellowCards: 0 },
      { id: "ib05", name: "Kalaz\xE1n Su\xE1rez", number: 13, position: "DEF", matchYellowCards: 0 },
      { id: "ib06", name: "Larry V\xE1squez", number: 6, position: "MED", matchYellowCards: 0 },
      { id: "ib07", name: "Juan Pablo Ram\xEDrez", number: 10, position: "MED", matchYellowCards: 0 },
      { id: "ib08", name: "Johan Caballero", number: 11, position: "DEL", matchYellowCards: 0 },
      { id: "ib09", name: "Cristian Barrios", number: 7, position: "DEL", matchYellowCards: 0 },
      { id: "ib10", name: "Brayan Fern\xE1ndez", number: 9, position: "DEL", matchYellowCards: 0 },
      { id: "ib11", name: "Dar\xEDo Rodr\xEDguez", number: 19, position: "DEL", matchYellowCards: 0 }
    ],
    subs: [
      { id: "ib12", name: "Aldair Quintana", number: 12, position: "POR", matchYellowCards: 0 },
      { id: "ib13", name: "Kevin Londo\xF1o", number: 17, position: "MED", matchYellowCards: 0 },
      { id: "ib14", name: "Jhonier Viveros", number: 20, position: "DEL", matchYellowCards: 0 },
      { id: "ib15", name: "Yuli\xE1n G\xF3mez", number: 15, position: "DEF", matchYellowCards: 0 }
    ]
  },
  // Millonarios FC (Colombia Primera A)
  "millonarios": {
    coach: "David Gonz\xE1lez",
    formation: "4-2-3-1",
    starters: [
      { id: "mil01", name: "\xC1lvaro Montero", number: 31, position: "POR", matchYellowCards: 0 },
      { id: "mil02", name: "Delvin Alfonzo", number: 22, position: "DEF", matchYellowCards: 0 },
      { id: "mil03", name: "Andr\xE9s Llin\xE1s", number: 26, position: "DEF", matchYellowCards: 0 },
      { id: "mil04", name: "Juan Pablo Vargas", number: 4, position: "DEF", matchYellowCards: 0 },
      { id: "mil05", name: "Danovis Banguero", number: 20, position: "DEF", matchYellowCards: 0 },
      { id: "mil06", name: "Daniel Giraldo", number: 8, position: "MED", matchYellowCards: 0 },
      { id: "mil07", name: "Stiven Vega", number: 28, position: "MED", matchYellowCards: 0 },
      { id: "mil08", name: "Mackalister Silva", number: 14, position: "MED", isCaptain: true, matchYellowCards: 0 },
      { id: "mil09", name: "Daniel Ruiz", number: 18, position: "DEL", matchYellowCards: 0 },
      { id: "mil10", name: "Leonardo Castro", number: 23, position: "DEL", matchYellowCards: 0 },
      { id: "mil11", name: "Radamel Falcao Garc\xEDa", number: 9, position: "DEL", matchYellowCards: 0 }
    ],
    subs: [
      { id: "mil12", name: "Diego Novoa", number: 12, position: "POR", matchYellowCards: 0 },
      { id: "mil13", name: "Santiago Giordana", number: 32, position: "DEL", matchYellowCards: 0 },
      { id: "mil14", name: "Jhon C\xF3rdoba", number: 15, position: "DEL", matchYellowCards: 0 },
      { id: "mil15", name: "Daniel Cata\xF1o", number: 10, position: "MED", matchYellowCards: 0 }
    ]
  },
  // Atlético Nacional (Colombia Primera A)
  "atletico nacional": {
    coach: "Efra\xEDn Ju\xE1rez",
    formation: "4-3-3",
    starters: [
      { id: "nal01", name: "David Ospina", number: 1, position: "POR", isCaptain: true, matchYellowCards: 0 },
      { id: "nal02", name: "Andr\xE9s Rom\xE1n", number: 6, position: "DEF", matchYellowCards: 0 },
      { id: "nal03", name: "Felipe Aguirre", number: 3, position: "DEF", matchYellowCards: 0 },
      { id: "nal04", name: "William Tesillo", number: 16, position: "DEF", matchYellowCards: 0 },
      { id: "nal05", name: "\xC1lvaro Angulo", number: 77, position: "DEF", matchYellowCards: 0 },
      { id: "nal06", name: "Jorman Campuzano", number: 21, position: "MED", matchYellowCards: 0 },
      { id: "nal07", name: "Sebasti\xE1n Guzm\xE1n", number: 32, position: "MED", matchYellowCards: 0 },
      { id: "nal08", name: "Edwin Cardona", number: 10, position: "MED", matchYellowCards: 0 },
      { id: "nal09", name: "Marino Hinestroza", number: 18, position: "DEL", matchYellowCards: 0 },
      { id: "nal10", name: "Alfredo Morelos", number: 9, position: "DEL", matchYellowCards: 0 },
      { id: "nal11", name: "Andr\xE9s Sarmiento", number: 29, position: "DEL", matchYellowCards: 0 }
    ],
    subs: [
      { id: "nal12", name: "Harlen Castillo", number: 15, position: "POR", matchYellowCards: 0 },
      { id: "nal13", name: "Pablo Ceppelini", number: 8, position: "MED", matchYellowCards: 0 },
      { id: "nal14", name: "Dairon Asprilla", number: 27, position: "DEL", matchYellowCards: 0 },
      { id: "nal15", name: "Kevin Viveros", number: 19, position: "DEL", matchYellowCards: 0 }
    ]
  },
  // América de Cali (Colombia Primera A)
  "america de cali": {
    coach: "Jorge da Silva",
    formation: "4-2-3-1",
    starters: [
      { id: "ame01", name: "Jorge Soto", number: 12, position: "POR", matchYellowCards: 0 },
      { id: "ame02", name: "Yerson Candelo", number: 13, position: "DEF", matchYellowCards: 0 },
      { id: "ame03", name: "Daniel Bocanegra", number: 4, position: "DEF", matchYellowCards: 0 },
      { id: "ame04", name: "Andr\xE9s Mosquera", number: 26, position: "DEF", matchYellowCards: 0 },
      { id: "ame05", name: "Edwin Velasco", number: 32, position: "DEF", matchYellowCards: 0 },
      { id: "ame06", name: "\xC9der \xC1lvarez Balanta", number: 3, position: "MED", matchYellowCards: 0 },
      { id: "ame07", name: "Harold Rivera", number: 17, position: "MED", matchYellowCards: 0 },
      { id: "ame08", name: "Juan Fernando Quintero", number: 8, position: "MED", matchYellowCards: 0 },
      { id: "ame09", name: "Cristian Barrios", number: 7, position: "DEL", matchYellowCards: 0 },
      { id: "ame10", name: "Rodrigo Holgado", number: 9, position: "DEL", matchYellowCards: 0 },
      { id: "ame11", name: "Duv\xE1n Vergara", number: 11, position: "DEL", isCaptain: true, matchYellowCards: 0 }
    ],
    subs: [
      { id: "ame12", name: "Joel Graterol", number: 1, position: "POR", matchYellowCards: 0 },
      { id: "ame13", name: "Adri\xE1n Ramos", number: 20, position: "DEL", matchYellowCards: 0 },
      { id: "ame14", name: "Franco Leys", number: 15, position: "MED", matchYellowCards: 0 },
      { id: "ame15", name: "Jader Qui\xF1ones", number: 18, position: "MED", matchYellowCards: 0 }
    ]
  },
  // Junior de Barranquilla (Colombia Primera A)
  "junior barranquilla": {
    coach: "C\xE9sar Far\xEDas",
    formation: "4-2-3-1",
    starters: [
      { id: "jun01", name: "Santiago Mele", number: 77, position: "POR", matchYellowCards: 0 },
      { id: "jun02", name: "Edwin Herrera", number: 3, position: "DEF", matchYellowCards: 0 },
      { id: "jun03", name: "Emanuel Olivera", number: 28, position: "DEF", matchYellowCards: 0 },
      { id: "jun04", name: "Jermein Pe\xF1a", number: 4, position: "DEF", matchYellowCards: 0 },
      { id: "jun05", name: "Gabriel Fuentes", number: 12, position: "DEF", matchYellowCards: 0 },
      { id: "jun06", name: "Didier Moreno", number: 6, position: "MED", matchYellowCards: 0 },
      { id: "jun07", name: "V\xEDctor Cantillo", number: 24, position: "MED", matchYellowCards: 0 },
      { id: "jun08", name: "Yimmi Char\xE1", number: 8, position: "MED", matchYellowCards: 0 },
      { id: "jun09", name: "Jos\xE9 Enamorado", number: 99, position: "DEL", matchYellowCards: 0 },
      { id: "jun10", name: "Carlos Bacca", number: 70, position: "DEL", isCaptain: true, matchYellowCards: 0 },
      { id: "jun11", name: "Bryan Castrill\xF3n", number: 88, position: "DEL", matchYellowCards: 0 }
    ],
    subs: [
      { id: "jun12", name: "Jefersson Mart\xEDnez", number: 30, position: "POR", matchYellowCards: 0 },
      { id: "jun13", name: "Marco P\xE9rez", number: 9, position: "DEL", matchYellowCards: 0 },
      { id: "jun14", name: "Steven Rodr\xEDguez", number: 23, position: "DEL", matchYellowCards: 0 },
      { id: "jun15", name: "Luis Gonz\xE1lez", number: 10, position: "MED", matchYellowCards: 0 }
    ]
  },
  // Independiente Santa Fe (Colombia Primera A)
  "santa fe": {
    coach: "Pablo Peirano",
    formation: "5-3-2",
    starters: [
      { id: "sfe01", name: "Andr\xE9s Mosquera Marmolejo", number: 1, position: "POR", matchYellowCards: 0 },
      { id: "sfe02", name: "Elvis Perlaza", number: 32, position: "DEF", matchYellowCards: 0 },
      { id: "sfe03", name: "Marcelo Ortiz", number: 2, position: "DEF", matchYellowCards: 0 },
      { id: "sfe04", name: "Juli\xE1n Mill\xE1n", number: 29, position: "DEF", matchYellowCards: 0 },
      { id: "sfe05", name: "Dairon Mosquera", number: 3, position: "DEF", matchYellowCards: 0 },
      { id: "sfe06", name: "Daniel Torres", number: 16, position: "MED", matchYellowCards: 0 },
      { id: "sfe07", name: "Yilmar Vel\xE1squez", number: 5, position: "MED", matchYellowCards: 0 },
      { id: "sfe08", name: "Juan Pablo Zuluaga", number: 8, position: "MED", matchYellowCards: 0 },
      { id: "sfe09", name: "Omar Albornoz", number: 18, position: "DEL", matchYellowCards: 0 },
      { id: "sfe10", name: "Hugo Rodallega", number: 11, position: "DEL", isCaptain: true, matchYellowCards: 0 },
      { id: "sfe11", name: "Harold Santiago Mosquera", number: 23, position: "DEL", matchYellowCards: 0 }
    ],
    subs: [
      { id: "sfe12", name: "Juan Espitia", number: 12, position: "POR", matchYellowCards: 0 },
      { id: "sfe13", name: "Agust\xEDn Rodr\xEDguez", number: 9, position: "DEL", matchYellowCards: 0 },
      { id: "sfe14", name: "Edwar L\xF3pez", number: 28, position: "DEL", matchYellowCards: 0 },
      { id: "sfe15", name: "Jhojan Torres", number: 14, position: "MED", matchYellowCards: 0 }
    ]
  },
  // Chile U17 W (Mundial Sub-17 Femenino)
  "chile u17": {
    coach: "\xC1lex Castro",
    formation: "4-3-3",
    starters: [
      { id: "chi01", name: "Catalina Mellado", number: 1, position: "POR", matchYellowCards: 0 },
      { id: "chi02", name: "Monserrat Hern\xE1ndez", number: 2, position: "DEF", matchYellowCards: 0 },
      { id: "chi03", name: "Catalina Figueroa", number: 3, position: "DEF", isCaptain: true, matchYellowCards: 0, hasPreviousYellow: true },
      { id: "chi04", name: "Ana\xEDs Cifuentes", number: 4, position: "DEF", matchYellowCards: 0 },
      { id: "chi05", name: "Emma Gonz\xE1lez", number: 5, position: "DEF", matchYellowCards: 0 },
      { id: "chi06", name: "Ana\xEDs \xC1lvarez", number: 6, position: "MED", matchYellowCards: 0, hasPreviousYellow: true },
      { id: "chi07", name: "Nicole Carter", number: 8, position: "MED", matchYellowCards: 0 },
      { id: "chi08", name: "Paloma Bustamante", number: 10, position: "MED", matchYellowCards: 0 },
      { id: "chi09", name: "Natsumy Millones", number: 7, position: "DEL", matchYellowCards: 0 },
      { id: "chi10", name: "Maitte Tapia", number: 9, position: "DEL", matchYellowCards: 0 },
      { id: "chi11", name: "Vaitiare Pardo", number: 11, position: "DEL", matchYellowCards: 0 }
    ],
    subs: [
      { id: "chi12", name: "Jazm\xEDn Torrealba", number: 12, position: "POR", matchYellowCards: 0 },
      { id: "chi13", name: "Arantza Suazo", number: 14, position: "DEL", matchYellowCards: 0 },
      { id: "chi14", name: "Tamy Palma", number: 15, position: "MED", matchYellowCards: 0 },
      { id: "chi15", name: "Sabrina Clavijo", number: 16, position: "DEF", matchYellowCards: 0 },
      { id: "chi16", name: "Mariana Morales", number: 18, position: "MED", matchYellowCards: 0, isInjured: true, injuryNote: "Esguince de Tobillo" }
    ]
  },
  // Spain U17 W (Mundial Sub-17 Femenino)
  "spain u17": {
    coach: "Kenio Gonzalo",
    formation: "4-3-3",
    starters: [
      { id: "esp01", name: "Laia L\xF3pez", number: 1, position: "POR", matchYellowCards: 0 },
      { id: "esp02", name: "Martina Gonz\xE1lez", number: 2, position: "DEF", matchYellowCards: 0 },
      { id: "esp03", name: "Amaya Garc\xEDa", number: 3, position: "DEF", matchYellowCards: 0 },
      { id: "esp04", name: "Claudia de la Fuente", number: 4, position: "DEF", matchYellowCards: 0 },
      { id: "esp05", name: "Aiara Agirrezabala", number: 5, position: "DEF", matchYellowCards: 0 },
      { id: "esp06", name: "Clara Serrajordi", number: 6, position: "MED", matchYellowCards: 0 },
      { id: "esp07", name: "Ainoa G\xF3mez", number: 8, position: "MED", matchYellowCards: 0 },
      { id: "esp08", name: "Irune Dorado", number: 10, position: "MED", isCaptain: true, matchYellowCards: 0 },
      { id: "esp09", name: "Celia Segura", number: 7, position: "DEL", matchYellowCards: 0 },
      { id: "esp10", name: "Pau Comendador", number: 9, position: "DEL", matchYellowCards: 0 },
      { id: "esp11", name: "Iris Ashley Santiago", number: 11, position: "DEL", matchYellowCards: 0 }
    ],
    subs: [
      { id: "esp12", name: "Ziara Vega", number: 13, position: "POR", matchYellowCards: 0 },
      { id: "esp13", name: "Noa Ortega", number: 14, position: "DEL", matchYellowCards: 0 },
      { id: "esp14", name: "Emma Moreno", number: 15, position: "MED", matchYellowCards: 0 },
      { id: "esp15", name: "Lorena Cubo", number: 16, position: "DEF", matchYellowCards: 0 }
    ]
  },
  // Bayer Leverkusen
  "bayer leverkusen": {
    coach: "Xabi Alonso",
    formation: "3-4-2-1",
    starters: [
      { id: "b01", name: "Lukas Hradecky", number: 1, position: "POR", isCaptain: true, matchYellowCards: 0 },
      { id: "b02", name: "Edmond Tapsoba", number: 12, position: "DEF", matchYellowCards: 0 },
      { id: "b03", name: "Jonathan Tah", number: 4, position: "DEF", matchYellowCards: 0, hasPreviousYellow: true },
      { id: "b04", name: "Piero Hincapi\xE9", number: 3, position: "DEF", matchYellowCards: 0 },
      { id: "b05", name: "Jeremie Frimpong", number: 30, position: "MED", matchYellowCards: 0 },
      { id: "b06", name: "Granit Xhaka", number: 34, position: "MED", matchYellowCards: 0, hasPreviousYellow: true },
      { id: "b07", name: "Robert Andrich", number: 8, position: "MED", matchYellowCards: 0 },
      { id: "b08", name: "Alejandro Grimaldo", number: 20, position: "MED", matchYellowCards: 0 },
      { id: "b09", name: "Florian Wirtz", number: 10, position: "DEL", matchYellowCards: 0 },
      { id: "b10", name: "Jonas Hofmann", number: 7, position: "DEL", matchYellowCards: 0 },
      { id: "b11", name: "Victor Boniface", number: 22, position: "DEL", matchYellowCards: 0 }
    ],
    subs: [
      { id: "b12", name: "Matej Kovar", number: 17, position: "POR", matchYellowCards: 0 },
      { id: "b13", name: "Patrik Schick", number: 14, position: "DEL", matchYellowCards: 0 },
      { id: "b14", name: "Martin Terrier", number: 11, position: "DEL", matchYellowCards: 0 },
      { id: "b15", name: "Nathan Tella", number: 19, position: "MED", matchYellowCards: 0 },
      { id: "b16", name: "Exequiel Palacios", number: 25, position: "MED", matchYellowCards: 0, isInjured: true, injuryNote: "Lesi\xF3n Muscular" }
    ]
  },
  // TSG Hoffenheim
  "hoffenheim": {
    coach: "Pellegrino Matarazzo",
    formation: "3-4-1-2",
    starters: [
      { id: "h01", name: "Oliver Baumann", number: 1, position: "POR", isCaptain: true, matchYellowCards: 0 },
      { id: "h02", name: "Tim Drexler", number: 34, position: "DEF", matchYellowCards: 0 },
      { id: "h03", name: "Florian Grillitsch", number: 11, position: "DEF", matchYellowCards: 0 },
      { id: "h04", name: "Kevin Akpoguma", number: 25, position: "DEF", matchYellowCards: 0, hasPreviousYellow: true },
      { id: "h05", name: "Valentin Gendrey", number: 15, position: "MED", matchYellowCards: 0 },
      { id: "h06", name: "Anton Stach", number: 16, position: "MED", matchYellowCards: 0 },
      { id: "h07", name: "Tom Bischof", number: 7, position: "MED", matchYellowCards: 0 },
      { id: "h08", name: "Alexander Prass", number: 19, position: "MED", matchYellowCards: 0 },
      { id: "h09", name: "Andrej Kramari\u0107", number: 27, position: "DEL", matchYellowCards: 0 },
      { id: "h10", name: "Adam Hlo\u017Eek", number: 23, position: "DEL", matchYellowCards: 0 },
      { id: "h11", name: "Marius B\xFClter", number: 21, position: "DEL", matchYellowCards: 0 }
    ],
    subs: [
      { id: "h12", name: "Luca Philipp", number: 37, position: "POR", matchYellowCards: 0 },
      { id: "h13", name: "Ihlas Bebou", number: 9, position: "DEL", matchYellowCards: 0, isInjured: true, injuryNote: "Molestia en Rodilla" },
      { id: "h14", name: "Mergim Berisha", number: 8, position: "DEL", matchYellowCards: 0 },
      { id: "h15", name: "Dennis Geiger", number: 6, position: "MED", matchYellowCards: 0 }
    ]
  },
  // Real Madrid
  "real madrid": {
    coach: "Carlo Ancelotti",
    formation: "4-3-3",
    starters: [
      { id: "rm01", name: "Thibaut Courtois", number: 1, position: "POR", matchYellowCards: 0 },
      { id: "rm02", name: "Dani Carvajal", number: 2, position: "DEF", matchYellowCards: 0, isCaptain: true, hasPreviousYellow: true },
      { id: "rm03", name: "Eder Milit\xE3o", number: 3, position: "DEF", matchYellowCards: 0 },
      { id: "rm04", name: "Antonio R\xFCdiger", number: 22, position: "DEF", matchYellowCards: 0 },
      { id: "rm05", name: "Ferland Mendy", number: 23, position: "DEF", matchYellowCards: 0 },
      { id: "rm06", name: "Federico Valverde", number: 8, position: "MED", matchYellowCards: 0 },
      { id: "rm07", name: "Aur\xE9lien Tchouam\xE9ni", number: 14, position: "MED", matchYellowCards: 0 },
      { id: "rm08", name: "Jude Bellingham", number: 5, position: "MED", matchYellowCards: 0 },
      { id: "rm09", name: "Rodrygo Goes", number: 11, position: "DEL", matchYellowCards: 0 },
      { id: "rm10", name: "Kylian Mbapp\xE9", number: 9, position: "DEL", matchYellowCards: 0 },
      { id: "rm11", name: "Vin\xEDcius J\xFAnior", number: 7, position: "DEL", matchYellowCards: 0, hasPreviousYellow: true }
    ],
    subs: [
      { id: "rm12", name: "Andriy Lunin", number: 13, position: "POR", matchYellowCards: 0 },
      { id: "rm13", name: "Luka Modri\u0107", number: 10, position: "MED", matchYellowCards: 0 },
      { id: "rm14", name: "Eduardo Camavinga", number: 6, position: "MED", matchYellowCards: 0 },
      { id: "rm15", name: "Brahim D\xEDaz", number: 21, position: "DEL", matchYellowCards: 0 },
      { id: "rm16", name: "Endrick", number: 16, position: "DEL", matchYellowCards: 0 },
      { id: "rm17", name: "David Alaba", number: 4, position: "DEF", matchYellowCards: 0, isInjured: true, injuryNote: "Rotura Ligamento Cruzado" }
    ]
  },
  // FC Barcelona
  "fc barcelona": {
    coach: "Hansi Flick",
    formation: "4-2-3-1",
    starters: [
      { id: "fcb01", name: "I\xF1aki Pe\xF1a", number: 13, position: "POR", matchYellowCards: 0 },
      { id: "fcb02", name: "Jules Kound\xE9", number: 23, position: "DEF", matchYellowCards: 0 },
      { id: "fcb03", name: "Pau Cubars\xED", number: 2, position: "DEF", matchYellowCards: 0 },
      { id: "fcb04", name: "\xCD\xF1igo Mart\xEDnez", number: 5, position: "DEF", matchYellowCards: 0 },
      { id: "fcb05", name: "Alejandro Balde", number: 3, position: "DEF", matchYellowCards: 0 },
      { id: "fcb06", name: "Marc Casad\xF3", number: 17, position: "MED", matchYellowCards: 0 },
      { id: "fcb07", name: "Pedri Gonz\xE1lez", number: 8, position: "MED", matchYellowCards: 0 },
      { id: "fcb08", name: "Lamine Yamal", number: 19, position: "DEL", matchYellowCards: 0 },
      { id: "fcb09", name: "Dani Olmo", number: 20, position: "MED", matchYellowCards: 0 },
      { id: "fcb10", name: "Raphinha Dias", number: 11, position: "DEL", isCaptain: true, matchYellowCards: 0 },
      { id: "fcb11", name: "Robert Lewandowski", number: 9, position: "DEL", matchYellowCards: 0 }
    ],
    subs: [
      { id: "fcb12", name: "Wojciech Szcz\u0119sny", number: 25, position: "POR", matchYellowCards: 0 },
      { id: "fcb13", name: "Gavi Pa\xE9z", number: 6, position: "MED", matchYellowCards: 0 },
      { id: "fcb14", name: "Frenkie de Jong", number: 21, position: "MED", matchYellowCards: 0 },
      { id: "fcb15", name: "Ferm\xEDn L\xF3pez", number: 16, position: "MED", matchYellowCards: 0 },
      { id: "fcb16", name: "Marc-Andr\xE9 ter Stegen", number: 1, position: "POR", matchYellowCards: 0, isInjured: true, injuryNote: "Operaci\xF3n Tend\xF3n Rotuliano" }
    ]
  }
};
function findSoccerRosterForTeam(teamName) {
  const raw = (teamName || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  if (!raw) return null;
  if (raw.includes("alianza valledupar") || raw === "alianza fc" || raw === "alianza petrolera" || raw.includes("alianza") && !raw.includes("lima") && !raw.includes("atletico") && !raw.includes("universidad") && !raw.includes("salvador")) {
    return SOCCER_REAL_ROSTERS["alianza valledupar"];
  }
  if (raw.includes("internacional de bogota") || raw.includes("internacional bogota") || raw.includes("internacional fc") || raw.includes("inter palmira") || raw.includes("internacional de palmira")) {
    return SOCCER_REAL_ROSTERS["internacional de bogota"];
  }
  if (raw.includes("millonarios")) {
    return SOCCER_REAL_ROSTERS["millonarios"];
  }
  if (raw.includes("atletico nacional") || raw === "nacional medellin") {
    return SOCCER_REAL_ROSTERS["atletico nacional"];
  }
  if (raw.includes("america de cali") || raw === "america cali") {
    return SOCCER_REAL_ROSTERS["america de cali"];
  }
  if (raw.includes("junior barranquilla") || raw.includes("atletico junior") || raw === "junior" || raw === "junior fc") {
    return SOCCER_REAL_ROSTERS["junior barranquilla"];
  }
  if (raw.includes("santa fe") && !raw.includes("union")) {
    return SOCCER_REAL_ROSTERS["santa fe"];
  }
  if (raw.includes("chile u17")) {
    return SOCCER_REAL_ROSTERS["chile u17"];
  }
  if (raw.includes("spain u17") || raw.includes("espana u17")) {
    return SOCCER_REAL_ROSTERS["spain u17"];
  }
  if (raw.includes("leverkusen")) {
    return SOCCER_REAL_ROSTERS["bayer leverkusen"];
  }
  if (raw.includes("hoffenheim")) {
    return SOCCER_REAL_ROSTERS["hoffenheim"];
  }
  if (raw.includes("real madrid")) {
    return SOCCER_REAL_ROSTERS["real madrid"];
  }
  if ((raw === "barcelona" || raw === "fc barcelona" || raw.includes("fc barcelona")) && !raw.includes("sc") && !raw.includes("guayaquil") && !raw.includes("ecuador")) {
    return SOCCER_REAL_ROSTERS["fc barcelona"];
  }
  return null;
}
function resolveTeamStarPlayerName(teamName, rawStarName, liveRosterStarters) {
  if (Array.isArray(liveRosterStarters) && liveRosterStarters.length > 0) {
    const forward = liveRosterStarters.find((p) => p.number === 9 && !isGenericPlaceholderPlayerName(p.name, teamName)) || liveRosterStarters.find((p) => p.position === "DEL" && !isGenericPlaceholderPlayerName(p.name, teamName));
    if (forward) {
      return forward.name.trim();
    }
  }
  const matchedRoster = findSoccerRosterForTeam(teamName);
  if (matchedRoster) {
    const del = matchedRoster.starters.find((p) => p.number === 9 || p.position === "DEL") || matchedRoster.starters[9] || matchedRoster.starters[0];
    if (del) return del.name;
  }
  if (!isGenericPlaceholderPlayerName(rawStarName, teamName)) {
    return rawStarName.trim();
  }
  return "";
}
function getSoccerMatchEvents(fixture) {
  if (fixture.status !== "IN_PLAY" && fixture.status !== "FINISHED") return [];
  return (fixture.liveEvents || []).filter((ev) => !(ev.type === "CORNER" && String(ev.id).includes("_sync_"))).map((ev) => {
    if (ev.teamSide === "NEUTRAL") return ev;
    const teamName = ev.teamSide === "HOME" ? fixture.homeTeam.name : fixture.awayTeam.name;
    return {
      ...ev,
      playerPrimary: sanitizePlayerName(ev.playerPrimary, teamName) || void 0,
      playerSecondary: sanitizePlayerName(ev.playerSecondary, teamName) || void 0
    };
  }).sort((a, b) => b.minute - a.minute);
}
function hasOfficialLineups(fixture) {
  return (fixture.liveRosters?.homeStarters?.length ?? 0) >= 7 && (fixture.liveRosters?.awayStarters?.length ?? 0) >= 7;
}
function getSoccerLineupData(fixture) {
  if (fixture.liveRosters && fixture.liveRosters.homeStarters.length > 0 && fixture.liveRosters.awayStarters.length > 0) {
    const mapLivePlayer = (p, teamName) => ({
      id: p.id,
      name: sanitizePlayerName(p.name, teamName) || `Jugador #${p.number}`,
      number: p.number,
      position: p.position,
      isCaptain: p.isCaptain,
      matchYellowCards: p.matchYellowCards || 0
    });
    const homeStarters = fixture.liveRosters.homeStarters.map(
      (p) => mapLivePlayer(p, fixture.homeTeam.name)
    );
    const awayStarters = fixture.liveRosters.awayStarters.map(
      (p) => mapLivePlayer(p, fixture.awayTeam.name)
    );
    const homeSubstitutes = fixture.liveRosters.homeSubstitutes.map(
      (p) => mapLivePlayer(p, fixture.homeTeam.name)
    );
    const awaySubstitutes = fixture.liveRosters.awaySubstitutes.map(
      (p) => mapLivePlayer(p, fixture.awayTeam.name)
    );
    const events = getSoccerMatchEvents(fixture);
    const cardEvents = events.filter((e) => e.type === "YELLOW_CARD" || e.type === "RED_CARD");
    const syncPlayerCards = (player) => {
      if (player.matchYellowCards > 0) return;
      const pNorm = player.name.toLowerCase();
      const matched = cardEvents.filter(
        (e) => e.playerPrimary && (e.playerPrimary.toLowerCase().includes(pNorm) || pNorm.includes(e.playerPrimary.toLowerCase()))
      );
      if (matched.length > 0) {
        player.matchYellowCards = matched.length;
      }
    };
    homeStarters.forEach(syncPlayerCards);
    homeSubstitutes.forEach(syncPlayerCards);
    awayStarters.forEach(syncPlayerCards);
    awaySubstitutes.forEach(syncPlayerCards);
    return {
      homeFormation: fixture.liveRosters.homeFormation || "4-3-3",
      awayFormation: fixture.liveRosters.awayFormation || "4-3-3",
      homeStarters,
      awayStarters,
      homeSubstitutes,
      awaySubstitutes,
      homeCoach: fixture.liveRosters.homeCoach || "",
      awayCoach: fixture.liveRosters.awayCoach || "",
      stadiumName: fixture.venue?.name || "",
      stadiumCity: fixture.venue?.city || "",
      refereeName: fixture.referee?.name,
      status: hasOfficialLineups(fixture) ? "CONFIRMED" : "PROBABLE"
    };
  }
  const homeRoster = findSoccerRosterForTeam(fixture.homeTeam.name);
  const awayRoster = findSoccerRosterForTeam(fixture.awayTeam.name);
  const emptySquad = { coach: "", formation: "", starters: [], subs: [] };
  const homeData = homeRoster ? {
    coach: homeRoster.coach,
    formation: homeRoster.formation,
    starters: homeRoster.starters.map((p) => ({ ...p, matchYellowCards: 0 })),
    subs: homeRoster.subs.map((p) => ({ ...p, matchYellowCards: 0 }))
  } : emptySquad;
  const awayData = awayRoster ? {
    coach: awayRoster.coach,
    formation: awayRoster.formation,
    starters: awayRoster.starters.map((p) => ({ ...p, matchYellowCards: 0 })),
    subs: awayRoster.subs.map((p) => ({ ...p, matchYellowCards: 0 }))
  } : emptySquad;
  if (fixture.status === "IN_PLAY" || fixture.status === "FINISHED") {
    const events = getSoccerMatchEvents(fixture);
    const cardEvents = events.filter((e) => e.type === "YELLOW_CARD" || e.type === "RED_CARD");
    const matchCardToPlayer = (p) => {
      const pNorm = p.name.toLowerCase();
      const cards = cardEvents.filter(
        (e) => e.playerPrimary && (e.playerPrimary.toLowerCase() === pNorm || e.playerPrimary.toLowerCase().includes(pNorm) || pNorm.includes(e.playerPrimary.toLowerCase()))
      );
      p.matchYellowCards = cards.length;
    };
    homeData.starters.forEach(matchCardToPlayer);
    homeData.subs.forEach(matchCardToPlayer);
    awayData.starters.forEach(matchCardToPlayer);
    awayData.subs.forEach(matchCardToPlayer);
  }
  return {
    homeFormation: homeData.formation,
    awayFormation: awayData.formation,
    homeStarters: homeData.starters,
    awayStarters: awayData.starters,
    homeSubstitutes: homeData.subs,
    awaySubstitutes: awayData.subs,
    homeCoach: homeData.coach,
    awayCoach: awayData.coach,
    stadiumName: fixture.venue?.name || "",
    stadiumCity: fixture.venue?.city || "",
    refereeName: fixture.referee?.name,
    status: homeRoster && awayRoster ? "PROBABLE" : "UNAVAILABLE"
  };
}
function getNBALineupData(fixture) {
  const hName = fixture.homeTeam.name || "";
  const aName = fixture.awayTeam.name || "";
  const hShort = fixture.homeTeam.shortName || "";
  const aShort = fixture.awayTeam.shortName || "";
  const homeRoster = findNBARosterForTeam(hName) || findNBARosterForTeam(hShort) || findNBARosterForTeam(fixture.homeTeam.city || "");
  const awayRoster = findNBARosterForTeam(aName) || findNBARosterForTeam(aShort) || findNBARosterForTeam(fixture.awayTeam.city || "");
  const homeStarters = homeRoster ? homeRoster.starters.map((p) => ({ ...p })) : [];
  const awayStarters = awayRoster ? awayRoster.starters.map((p) => ({ ...p })) : [];
  const homeBench = homeRoster ? homeRoster.bench.map((p) => ({ ...p })) : [];
  const awayBench = awayRoster ? awayRoster.bench.map((p) => ({ ...p })) : [];
  if (Array.isArray(fixture.officialInjuries) && fixture.officialInjuries.length > 0) {
    const applyInjuries = (list2) => {
      list2.forEach((p) => {
        const pLower = p.name.toLowerCase();
        const found = fixture.officialInjuries?.find((inj) => {
          const injLower = inj.athleteName.toLowerCase();
          return pLower.includes(injLower) || injLower.includes(pLower);
        });
        if (found) {
          p.isInjured = true;
          const statusLower = found.status.toLowerCase();
          if (statusLower.includes("out") || statusLower.includes("fuera")) {
            p.injuryStatus = "Out";
          } else if (statusLower.includes("day") || statusLower.includes("question") || statusLower.includes("duda")) {
            p.injuryStatus = "GTD";
          } else {
            p.injuryStatus = "Probable";
          }
        }
      });
    };
    applyInjuries(homeStarters);
    applyInjuries(awayStarters);
    applyInjuries(homeBench);
    applyInjuries(awayBench);
  }
  return {
    homeStarters,
    awayStarters,
    homeBench,
    awayBench,
    homeCoach: homeRoster?.coach || "",
    awayCoach: awayRoster?.coach || "",
    arenaName: fixture.arena?.name || "",
    arenaCity: fixture.arena?.city || "",
    // Los quintetos salen del plantel guardado: no hay fuente oficial, así que nunca se marcan como confirmados
    status: homeRoster && awayRoster ? "PROBABLE" : "UNAVAILABLE"
  };
}

// src/services/negativeBinomial.ts
var DEFAULT_DISPERSION_R = {
  corners: 14,
  cards: 9,
  shots_on_target: 24
};
var LANCZOS_COEFFICIENTS = [
  676.5203681218851,
  -1259.1392167224028,
  771.3234287776531,
  -176.6150291621406,
  12.507343278686905,
  -0.13857109526572012,
  9984369578019572e-21,
  15056327351493116e-23
];
function logGamma(z) {
  if (!Number.isFinite(z) || z <= 0) {
    return NaN;
  }
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const shifted = z - 1;
  let x = 0.9999999999998099;
  for (let i = 0; i < LANCZOS_COEFFICIENTS.length; i += 1) {
    x += LANCZOS_COEFFICIENTS[i] / (shifted + i + 1);
  }
  const t = shifted + LANCZOS_COEFFICIENTS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(x);
}
function poissonPmfFallback(k, lambda) {
  if (k < 0 || !Number.isInteger(k)) return 0;
  if (lambda <= 0) return k === 0 ? 1 : 0;
  const logP = -lambda + k * Math.log(lambda) - logGamma(k + 1);
  return Math.exp(logP);
}
function negativeBinomialPmf(k, mean, dispersionR) {
  if (!Number.isInteger(k) || k < 0) return 0;
  if (!Number.isFinite(mean) || mean <= 0) return k === 0 ? 1 : 0;
  if (!Number.isFinite(dispersionR) || dispersionR <= 0) {
    return poissonPmfFallback(k, mean);
  }
  if (dispersionR > 1e5) {
    return poissonPmfFallback(k, mean);
  }
  const r = dispersionR;
  const p = r / (r + mean);
  const logProb = logGamma(k + r) - logGamma(r) - logGamma(k + 1) + r * Math.log(p) + k * Math.log(1 - p);
  const prob = Math.exp(logProb);
  return Number.isFinite(prob) ? Math.max(0, Math.min(1, prob)) : 0;
}
function negativeBinomialCdf(maxK, mean, dispersionR) {
  const floorK = Math.floor(maxK);
  if (floorK < 0) return 0;
  if (!Number.isFinite(mean) || mean <= 0) return 1;
  let cumulative = 0;
  for (let k = 0; k <= floorK; k += 1) {
    cumulative += negativeBinomialPmf(k, mean, dispersionR);
    if (cumulative >= 1) return 1;
  }
  return Math.max(0, Math.min(1, cumulative));
}

// src/services/math/coreProbabilities.ts
var factorials = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function factorial(n) {
  if (n <= 0) return 1;
  if (n < factorials.length) return factorials[n];
  let res = factorials[factorials.length - 1];
  for (let i = factorials.length; i <= n; i++) {
    res *= i;
  }
  return res;
}
function poissonPmf(k, lambda) {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  if (k < 0) return 0;
  return Math.pow(lambda, k) * Math.exp(-lambda) / factorial(k);
}
function dixonColesTau(x, y, lambdaX, lambdaY, rho = -0.11) {
  if (x === 0 && y === 0) {
    return Math.max(0.01, 1 - lambdaX * lambdaY * rho);
  }
  if (x === 1 && y === 0) {
    return Math.max(0.01, 1 + lambdaY * rho);
  }
  if (x === 0 && y === 1) {
    return Math.max(0.01, 1 + lambdaX * rho);
  }
  if (x === 1 && y === 1) {
    return Math.max(0.01, 1 - rho);
  }
  return 1;
}

// src/services/math/eloBradleyTerryModel.ts
function calculateWeightedFormPoints(form) {
  const weights = [1.35, 1.18, 1, 0.85, 0.72];
  if (!form || form.length === 0) {
    return { weightedPoints: 4.5, maxPossibleWeightedPoints: 15.3, weightedRatio: 0.35 };
  }
  let weightedPoints = 0;
  let maxPossible = 0;
  for (let i = 0; i < Math.min(form.length, weights.length); i++) {
    const outcome = form[i];
    const w = weights[i];
    maxPossible += 3 * w;
    if (outcome === "W") {
      weightedPoints += 3 * w;
    } else if (outcome === "D") {
      weightedPoints += 1 * w;
    }
  }
  if (maxPossible <= 0) maxPossible = 15.3;
  const weightedRatio = Math.max(0.05, Math.min(0.95, weightedPoints / maxPossible));
  return {
    weightedPoints: Number(weightedPoints.toFixed(2)),
    maxPossibleWeightedPoints: Number(maxPossible.toFixed(2)),
    weightedRatio: Number(weightedRatio.toFixed(3))
  };
}
function evaluateEloAndBradleyTerry(homeTeam, awayTeam, homeRestPenalty = 0, awayTotalPenalty = 0) {
  const BASE_ELO = 1500;
  const HOME_ADVANTAGE_ELO = 65;
  const homeForm = calculateWeightedFormPoints(homeTeam.form);
  const awayForm = calculateWeightedFormPoints(awayTeam.form);
  const homeRankFactor = (20 - Math.min(20, Math.max(1, homeTeam.rank || 10))) * 9.5;
  const awayRankFactor = (20 - Math.min(20, Math.max(1, awayTeam.rank || 10))) * 9.5;
  const homeAttack = Number(homeTeam.attackStrength) || 1.35;
  const awayAttack = Number(awayTeam.attackStrength) || 1.15;
  const homeDefense = Number(homeTeam.defenseStrength) || 0.9;
  const awayDefense = Number(awayTeam.defenseStrength) || 1.05;
  const homePwrFactor = (homeAttack - 1) * 130 + (1 - homeDefense) * 110;
  const awayPwrFactor = (awayAttack - 1) * 130 + (1 - awayDefense) * 110;
  const homeFormFactor = (homeForm.weightedRatio - 0.4) * 180;
  const awayFormFactor = (awayForm.weightedRatio - 0.4) * 180;
  const homeFatiguePenaltyElo = homeRestPenalty * 220;
  const awayFatiguePenaltyElo = awayTotalPenalty * 240;
  const homeEloRating = Math.round(
    BASE_ELO + homeRankFactor + homePwrFactor + homeFormFactor - homeFatiguePenaltyElo
  );
  const awayEloRating = Math.round(
    BASE_ELO + awayRankFactor + awayPwrFactor + awayFormFactor - awayFatiguePenaltyElo
  );
  const effectiveHomeElo = homeEloRating + HOME_ADVANTAGE_ELO;
  const effectiveAwayElo = awayEloRating;
  const bradleyTerryHomePower = Math.pow(10, effectiveHomeElo / 400);
  const bradleyTerryAwayPower = Math.pow(10, effectiveAwayElo / 400);
  const defenseFactor = Math.max(0.8, Math.min(1.4, 2.2 - (homeDefense + awayDefense) / 2));
  const davidsonNu = Number((0.52 * defenseFactor).toFixed(3));
  const denominator = bradleyTerryHomePower + bradleyTerryAwayPower + davidsonNu * Math.sqrt(bradleyTerryHomePower * bradleyTerryAwayPower);
  let pHomeWin = bradleyTerryHomePower / denominator * 100;
  let pDraw = davidsonNu * Math.sqrt(bradleyTerryHomePower * bradleyTerryAwayPower) / denominator * 100;
  let pAwayWin = bradleyTerryAwayPower / denominator * 100;
  pHomeWin = Math.round(pHomeWin * 10) / 10;
  pDraw = Math.round(pDraw * 10) / 10;
  pAwayWin = Math.round(pAwayWin * 10) / 10;
  const sumDiff = 100 - (pHomeWin + pDraw + pAwayWin);
  pDraw = Math.max(1, Math.round((pDraw + sumDiff) * 10) / 10);
  const eloDiffAbs = Math.abs(homeEloRating - awayEloRating);
  const formAgreement = 100 - Math.abs(homeForm.weightedRatio - awayForm.weightedRatio) * 45;
  const fatigueImpact = (homeRestPenalty + awayTotalPenalty) * 180;
  const formConsistencyScore = Math.max(
    25,
    Math.min(96, Math.round(formAgreement * 0.55 + Math.min(45, eloDiffAbs * 0.15) - fatigueImpact))
  );
  return {
    homeEloRating,
    awayEloRating,
    bradleyTerryHomePower: Number(bradleyTerryHomePower.toFixed(2)),
    bradleyTerryAwayPower: Number(bradleyTerryAwayPower.toFixed(2)),
    davidsonNu,
    eloHomeWinProb: pHomeWin,
    eloDrawProb: pDraw,
    eloAwayWinProb: pAwayWin,
    formConsistencyScore
  };
}

// src/services/math/regressionModels.ts
function logisticSigmoid(z) {
  if (z < -40) return 0;
  if (z > 40) return 1;
  return 1 / (1 + Math.exp(-z));
}
function predictCornersByMultipleRegression(input) {
  const {
    baseHomeShots,
    baseAwayShots,
    homeAttack,
    awayAttack,
    urgencyScore,
    derbyOrRivalry = false,
    eloDiffWithHomeAdvantage = 50,
    homeAvgCornersFor,
    awayAvgCornersFor,
    homeAvgCornersAgainst,
    awayAvgCornersAgainst
  } = input;
  const urgencyCornerBoost = urgencyScore >= 8 ? 1.05 : urgencyScore >= 6.5 ? 1.025 : derbyOrRivalry ? 1.04 : 1;
  const eloHomeEffect = Math.max(-0.5, Math.min(0.65, eloDiffWithHomeAdvantage * 15e-4));
  let regHome = (0.95 + baseHomeShots * 0.3 + homeAttack * 0.62 + eloHomeEffect) * urgencyCornerBoost;
  const eloAwayEffect = Math.max(-0.55, Math.min(0.5, -eloDiffWithHomeAdvantage * 12e-4));
  let regAway = (0.8 + baseAwayShots * 0.28 + awayAttack * 0.52 + eloAwayEffect) * urgencyCornerBoost;
  if (homeAvgCornersFor && homeAvgCornersFor > 2) {
    regHome = regHome * 0.75 + homeAvgCornersFor * 0.25;
  }
  if (awayAvgCornersFor && awayAvgCornersFor > 2) {
    regAway = regAway * 0.75 + awayAvgCornersFor * 0.25;
  }
  if (awayAvgCornersAgainst && awayAvgCornersAgainst > 2) {
    regHome = regHome * 0.85 + awayAvgCornersAgainst * 0.15;
  }
  if (homeAvgCornersAgainst && homeAvgCornersAgainst > 2) {
    regAway = regAway * 0.85 + homeAvgCornersAgainst * 0.15;
  }
  const lambdaHomeCorners = Math.min(8.5, Math.max(2.8, Math.round(regHome * 10) / 10));
  const lambdaAwayCorners = Math.min(7.5, Math.max(2.2, Math.round(regAway * 10) / 10));
  const expectedTotalCorners = Math.round((lambdaHomeCorners + lambdaAwayCorners) * 10) / 10;
  return {
    lambdaHomeCorners,
    lambdaAwayCorners,
    expectedTotalCorners,
    urgencyCornerBoost
  };
}
function predictCardsByMultipleRegression(input) {
  const {
    refereeAvgYellowCards,
    refereeRigor,
    derbyOrRivalry = false,
    isTopClash = false,
    isRelegationBattle = false,
    homeAttackStrength = 1.35,
    awayAttackStrength = 1.15,
    urgencyIndex = 5
  } = input;
  let tensionFactor = 1;
  if (derbyOrRivalry) tensionFactor += 0.11;
  if (isTopClash) tensionFactor += 0.06;
  if (isRelegationBattle) tensionFactor += 0.07;
  if (urgencyIndex >= 8) tensionFactor += 0.03;
  tensionFactor = Math.round(tensionFactor * 100) / 100;
  const baseCards = refereeAvgYellowCards || (refereeRigor === "Severo" ? 4.8 : refereeRigor === "Flexible" ? 3.4 : refereeRigor === "Moderado" ? 3.9 : 4.1);
  const rawExpectedYellow = baseCards * tensionFactor;
  const expectedYellowCards = Math.round(Math.min(6.5, Math.max(2.6, rawExpectedYellow)) * 10) / 10;
  const homeShare = homeAttackStrength >= awayAttackStrength ? 0.46 : 0.5;
  const expectedHomeYellows = Math.round(expectedYellowCards * homeShare * 10) / 10;
  const expectedAwayYellows = Math.round((expectedYellowCards - expectedHomeYellows) * 10) / 10;
  return {
    expectedHomeYellows,
    expectedAwayYellows,
    expectedYellowCards,
    tensionFactor
  };
}
function calibrateGoalsMarketsWithLogisticRegression(raw, ctx) {
  const { totalXG, lambdaHome, lambdaAway } = ctx;
  const minXG = Math.min(lambdaHome, lambdaAway);
  const zBtts = -0.88 + minXG * 1.05 + (totalXG - 2.5) * 0.28;
  const logisticBttsYes = logisticSigmoid(zBtts) * 100;
  const zOver15 = 0.22 + (totalXG - 1.5) * 1;
  const logisticOver15 = logisticSigmoid(zOver15) * 100;
  const zOver25 = -0.12 + (totalXG - 2.5) * 1.32;
  const logisticOver25 = logisticSigmoid(zOver25) * 100;
  const zOver35 = -0.8 + (totalXG - 3.5) * 1.05;
  const logisticOver35 = logisticSigmoid(zOver35) * 100;
  const blendBtts = raw.bttsYes * 0.72 + logisticBttsYes * 0.28;
  const bttsYes = Math.round((blendBtts * 0.8 + 50 * 0.2) * 10) / 10;
  const blendOver15 = raw.over15 * 0.72 + logisticOver15 * 0.28;
  const over15 = Math.round((blendOver15 * 0.76 + 50 * 0.24) * 10) / 10;
  const over25 = Math.round((raw.over25 * 0.75 + logisticOver25 * 0.25) * 10) / 10;
  const blendOver35 = raw.over35 * 0.72 + logisticOver35 * 0.28;
  const over35 = Math.round((blendOver35 * 0.82 + 50 * 0.18) * 10) / 10;
  return {
    bttsYes: Math.max(18, Math.min(78, bttsYes)),
    over15: Math.max(25, Math.min(85, over15)),
    over25: Math.max(15, Math.min(86, over25)),
    over35: Math.max(12, Math.min(75, over35))
  };
}
function evaluateNBAMultipleAndLogisticRegression(input, baseHomeScore, baseAwayScore, fairTotalLine) {
  const {
    homePace,
    awayPace,
    homeOffensiveRating,
    awayOffensiveRating,
    homeDefensiveRating,
    awayDefensiveRating,
    homeThreePointPct = 0.36,
    awayThreePointPct = 0.35,
    homeRestDays = 1,
    awayRestDays = 1,
    isFibaLeague = false,
    homeWinPct = 0.52,
    awayWinPct = 0.48
  } = input;
  const leaguePace = isFibaLeague ? 82 : 99;
  const paceZ = ((homePace + awayPace) / 2 - leaguePace) / 4.5;
  const threePointFactorHome = (homeThreePointPct - 0.355) * 14;
  const threePointFactorAway = (awayThreePointPct - 0.355) * 14;
  const restDiff = Math.min(2, Math.max(-2, homeRestDays - awayRestDays));
  const restBonusHome = restDiff * 0.8;
  const regressedHomeScore = Number(
    (baseHomeScore * 0.85 + (baseHomeScore + paceZ * 1.2 + threePointFactorHome + restBonusHome) * 0.15).toFixed(1)
  );
  const regressedAwayScore = Number(
    (baseAwayScore * 0.85 + (baseAwayScore + paceZ * 1.2 + threePointFactorAway - restBonusHome * 0.5) * 0.15).toFixed(1)
  );
  const regressedTotalPoints = Number((regressedHomeScore + regressedAwayScore).toFixed(1));
  const sigma = isFibaLeague ? 10.5 : 12.8;
  const zTotal = (regressedTotalPoints - fairTotalLine) / sigma;
  const logisticOverTotalProb = Number((logisticSigmoid(zTotal) * 100).toFixed(1));
  const winPctDiff = (homeWinPct - awayWinPct) * 100;
  const netScoreDiff = regressedHomeScore - regressedAwayScore;
  const zWin = (netScoreDiff * 0.75 + winPctDiff * 0.08) / 9.8;
  const eloBradleyTerryHomeWinProb = Number((logisticSigmoid(zWin) * 100).toFixed(1));
  return {
    regressedHomeScore,
    regressedAwayScore,
    regressedTotalPoints,
    eloBradleyTerryHomeWinProb,
    logisticOverTotalProb
  };
}

// src/services/math/bayesianUncertaintyModel.ts
var CATEGORY_PRIORS = {
  DOUBLE_CHANCE: 69.5,
  SAFE_GOALS: 71.5,
  CORNERS: 67.5,
  CARDS: 66.5,
  HALF_GOALS: 70,
  SHOTS: 65.5,
  BTTS: 51.5,
  "1X2": 46,
  NBA_TOTAL_POINTS: 62,
  NBA_MONEYLINE: 58,
  NBA_MONEYLINE_2WAY: 50,
  NBA_PLAYER_PROP: 64,
  DEFAULT: 60
};
function evaluateBayesianCredibility(input) {
  const {
    category,
    observedProbability,
    formConsistencyScore = 65,
    sampleMatchesCount = 12,
    fatiguePenalty = 0,
    derbyOrRivalry = false
  } = input;
  const priorProbability = CATEGORY_PRIORS[category] ?? CATEGORY_PRIORS.DEFAULT;
  let nEff = sampleMatchesCount * (formConsistencyScore / 70);
  if (derbyOrRivalry) nEff *= 0.85;
  if (fatiguePenalty > 0.05) nEff *= 1 - fatiguePenalty * 1.5;
  nEff = Math.max(3.5, Math.min(25, nEff));
  const m = 4.8;
  const credibilityWeight = Math.max(0.35, Math.min(0.92, nEff / (nEff + m)));
  const posteriorProbability = Number(
    (credibilityWeight * observedProbability + (1 - credibilityWeight) * priorProbability).toFixed(1)
  );
  const pNorm = posteriorProbability / 100;
  const standardError = Math.sqrt(pNorm * (1 - pNorm) / (nEff + 2));
  const marginPct = Number((1.05 * standardError * 100).toFixed(1));
  const lowerCredibleBound = Number(Math.max(20, posteriorProbability - marginPct).toFixed(1));
  return {
    priorProbability,
    credibilityWeight: Number(credibilityWeight.toFixed(3)),
    posteriorProbability,
    standardError: Number(standardError.toFixed(4)),
    lowerCredibleBound
  };
}
function shrinkLambdaBayesian(teamLambda, leaguePriorLambda, formConsistencyScore = 70) {
  if (teamLambda <= 0 || isNaN(teamLambda)) return leaguePriorLambda;
  const weight = Math.max(0.6, Math.min(0.92, 0.6 + formConsistencyScore / 100 * 0.3));
  const shrunken = teamLambda * weight + leaguePriorLambda * (1 - weight);
  return Number(shrunken.toFixed(2));
}

// src/services/math/decisionTreePickSelector.ts
function rankCandidatePicksByDecisionTree(candidates, context) {
  if (!candidates || candidates.length === 0) return [];
  const {
    closeMatchPercent = 50,
    derbyOrRivalry = false,
    eloDiffAbs = 80,
    urgencyScore = 5,
    formConsistencyScore = 65,
    homeFatiguePenalty = 0,
    awayFatiguePenalty = 0
  } = context;
  const totalFatigue = homeFatiguePenalty + awayFatiguePenalty;
  const scored = candidates.map((pick) => {
    const bayes = evaluateBayesianCredibility({
      category: pick.category,
      observedProbability: pick.probability,
      formConsistencyScore,
      fatiguePenalty: totalFatigue,
      derbyOrRivalry
    });
    let treeScore = bayes.lowerCredibleBound * 0.6 + pick.probability * 0.4;
    if (pick.category === "1X2") {
      if (closeMatchPercent >= 68) treeScore -= 8.5;
      if (eloDiffAbs < 75) treeScore -= 6;
      if (derbyOrRivalry) treeScore -= 7.5;
      const isAwayPick = /visita|visitante/i.test(pick.label) || !/local/i.test(pick.label) && eloDiffAbs < 110;
      if (isAwayPick && eloDiffAbs < 120) {
        treeScore -= 12;
      }
    }
    if (pick.category === "BTTS") {
      if (pick.probability < 74) {
        treeScore -= 7.5;
      }
    }
    if (pick.category === "DOUBLE_CHANCE") {
      treeScore += 2.2;
      if (closeMatchPercent >= 65) treeScore += 3.5;
    } else if (pick.category === "CORNERS") {
      treeScore -= 5.5;
      if (urgencyScore >= 8 && derbyOrRivalry) treeScore += 2;
    } else if (pick.category === "CARDS") {
      treeScore -= 6;
      if (derbyOrRivalry && urgencyScore >= 8) treeScore += 2.5;
    } else if (pick.category === "SAFE_GOALS") {
      treeScore += 2;
      if (pick.label.includes("M\xE1s de 1.5") && urgencyScore >= 6.5) treeScore += 2.5;
      if (pick.label.includes("Menos de 3.5") && closeMatchPercent >= 70) treeScore += 3;
    } else if (pick.category === "HALF_GOALS") {
      if (totalFatigue > 0.05) treeScore += 1.5;
    }
    return {
      pick,
      treeScore,
      lcb: bayes.lowerCredibleBound
    };
  });
  scored.sort((a, b) => b.treeScore - a.treeScore);
  return scored.map((s) => s.pick);
}
function selectOptimalCornerLineByDecisionTree(input) {
  const {
    cornersOver75,
    cornersOver85,
    cornersOver95,
    cornersUnder105,
    expectedTotalCorners
  } = input;
  let recommendedCornerLine = `M\xE1s de 8.5 Tiros de Esquina`;
  let recommendedCornerProb = cornersOver85;
  if (expectedTotalCorners >= 10.4 && cornersOver85 >= 68) {
    recommendedCornerLine = `M\xE1s de 8.5 Tiros de Esquina`;
    recommendedCornerProb = cornersOver85;
  } else if (expectedTotalCorners >= 9.3 && cornersOver75 >= 68) {
    recommendedCornerLine = `M\xE1s de 7.5 Tiros de Esquina`;
    recommendedCornerProb = cornersOver75;
  } else if (expectedTotalCorners < 8.8 && cornersUnder105 >= 68) {
    recommendedCornerLine = `Menos de 10.5 Tiros de Esquina`;
    recommendedCornerProb = cornersUnder105;
  } else if (cornersOver75 >= cornersUnder105) {
    recommendedCornerLine = `M\xE1s de 7.5 Tiros de Esquina`;
    recommendedCornerProb = cornersOver75;
  } else {
    recommendedCornerLine = `Menos de 10.5 Tiros de Esquina`;
    recommendedCornerProb = cornersUnder105;
  }
  const recommendedCornerOdd = Math.max(
    1.22,
    Math.round(100 / Math.max(1, recommendedCornerProb) * 100) / 100
  );
  return {
    recommendedCornerLine,
    recommendedCornerProb,
    recommendedCornerOdd
  };
}
function selectOptimalCardLineByDecisionTree(input) {
  const {
    over35CardsProb,
    over45CardsProb,
    under45CardsProb,
    under55CardsProb,
    expectedYellowCards
  } = input;
  let recommendedCardPick = `M\xE1s de 3.5 Tarjetas`;
  let recommendedCardProb = over35CardsProb;
  if (expectedYellowCards >= 4.7 && over35CardsProb >= 68) {
    recommendedCardPick = `M\xE1s de 3.5 Tarjetas en el partido`;
    recommendedCardProb = over35CardsProb;
  } else if (expectedYellowCards >= 5.2 && over45CardsProb >= 62) {
    recommendedCardPick = `M\xE1s de 4.5 Tarjetas en el partido`;
    recommendedCardProb = over45CardsProb;
  } else if (expectedYellowCards <= 3.8 && under45CardsProb >= 66) {
    recommendedCardPick = `Menos de 4.5 Tarjetas en el partido`;
    recommendedCardProb = under45CardsProb;
  } else if (over35CardsProb >= under55CardsProb - 6) {
    recommendedCardPick = `M\xE1s de 3.5 Tarjetas en el partido`;
    recommendedCardProb = over35CardsProb;
  } else {
    recommendedCardPick = `Menos de 5.5 Tarjetas en el partido`;
    recommendedCardProb = under55CardsProb;
  }
  const recommendedCardOdd = Math.max(
    1.22,
    Math.round(100 / Math.max(1, recommendedCardProb) * 100) / 100
  );
  return {
    recommendedCardPick,
    recommendedCardProb,
    recommendedCardOdd
  };
}

// src/services/math/parlayAndSinglesEngine.ts
function buildGMetricsSingleValueBetsWithAnalyzer(fixtures, analyzeFixture, includeFinished = false, limitPerCategory = 10, nbaFixtures) {
  if ((!fixtures || fixtures.length === 0) && (!nbaFixtures || nbaFixtures.length === 0)) return [];
  const activeFixtures = includeFinished ? (fixtures || []).filter((f) => f.status !== "CANCELLED" && f.status !== "POSTPONED" && f.status !== "SUSPENDED") : (fixtures || []).filter(
    (f) => f.status !== "FINISHED" && f.status !== "CANCELLED" && f.status !== "POSTPONED" && f.status !== "SUSPENDED"
  );
  const sourceFixtures = activeFixtures.length > 0 ? activeFixtures : fixtures || [];
  const singles = [];
  for (const fixture of sourceFixtures) {
    const analysis = analyzeFixture(fixture);
    const { homeTeam, awayTeam, league } = fixture;
    const homeName = homeTeam.shortName || homeTeam.name;
    const awayName = awayTeam.shortName || awayTeam.name;
    const matchTitle = `${homeName} vs ${awayName}`;
    const addSingle = (item, catKey) => {
      const bayes = evaluateBayesianCredibility({
        category: catKey,
        observedProbability: item.probability
      });
      singles.push({
        ...item,
        espnEventId: item.espnEventId || fixture.espnEventId || String(fixture.id),
        bayesianLcb: bayes.lowerCredibleBound
      });
    };
    const realHomeOdd = fixture.externalOdds?.homeOdds;
    const realAwayOdd = fixture.externalOdds?.awayOdds;
    if (typeof realHomeOdd === "number" && Number.isFinite(realHomeOdd) && realHomeOdd >= 1.28 && analysis.dixonColes.pHomeWin >= 58 && analysis.dixonColes.pHomeWin <= 78 && analysis.dixonColes.lambdaHome - analysis.dixonColes.lambdaAway >= 0.4) {
      const prob = analysis.dixonColes.pHomeWin;
      const price = priceSelection(prob, realHomeOdd);
      const { odd: estimatedBookieOdd, valueEdgePct } = price;
      if (valueEdgePct >= 2) {
        addSingle({
          id: `${fixture.id}_single_1x2_home`,
          fixtureId: fixture.id,
          sport: "SOCCER",
          matchTitle,
          homeTeamName: homeName,
          awayTeamName: awayName,
          leagueName: league.name,
          matchDate: fixture.date,
          matchTime: fixture.time,
          marketKey: "1X2_HOME",
          selectionLabel: `Gana ${homeName}`,
          categoryLabel: "Resultado Final (1X2)",
          categoryFamily: "OUTCOME",
          betType: "HIGH_VALUE",
          probability: prob,
          fairMinOdd: price.fairMinOdd,
          estimatedBookieOdd: price.odd,
          hasRealOdds: price.hasRealOdds,
          valueEdgePct: price.valueEdgePct,
          recommendedKellyStakePct: price.kellyStakePct,
          reasoning: `El modelo Dixon-Coles proyecta ${prob}% de victoria local con superioridad clara en xG (${analysis.dixonColes.lambdaHome.toFixed(2)} vs ${analysis.dixonColes.lambdaAway.toFixed(2)}), superando la probabilidad impl\xEDcita de la cuota real (${(100 / estimatedBookieOdd).toFixed(1)}%).`,
          tacticalFactor: analysis.verdict.keyTacticalFactor || "Ventaja de local\xEDa y solidez t\xE1ctica"
        }, "1X2");
      }
    }
    if (typeof realAwayOdd === "number" && Number.isFinite(realAwayOdd) && realAwayOdd >= 1.35 && analysis.dixonColes.pAwayWin >= 60 && analysis.dixonColes.pAwayWin <= 76 && analysis.dixonColes.lambdaAway - analysis.dixonColes.lambdaHome >= 0.55) {
      const prob = analysis.dixonColes.pAwayWin;
      const price = priceSelection(prob, realAwayOdd);
      const { odd: estimatedBookieOdd, valueEdgePct } = price;
      if (valueEdgePct >= 3) {
        addSingle({
          id: `${fixture.id}_single_1x2_away`,
          fixtureId: fixture.id,
          sport: "SOCCER",
          matchTitle,
          homeTeamName: homeName,
          awayTeamName: awayName,
          leagueName: league.name,
          matchDate: fixture.date,
          matchTime: fixture.time,
          marketKey: "1X2_AWAY",
          selectionLabel: `Gana ${awayName}`,
          categoryLabel: "Resultado Final (1X2)",
          categoryFamily: "OUTCOME",
          betType: "HIGH_VALUE",
          probability: prob,
          fairMinOdd: price.fairMinOdd,
          estimatedBookieOdd: price.odd,
          hasRealOdds: price.hasRealOdds,
          valueEdgePct: price.valueEdgePct,
          recommendedKellyStakePct: price.kellyStakePct,
          reasoning: `El modelo proyecta ${prob}% de triunfo visitante con ventaja clara de xG (${analysis.dixonColes.lambdaAway.toFixed(2)} vs ${analysis.dixonColes.lambdaHome.toFixed(2)}), encontrando valor frente a la cuota real de mercado.`,
          tacticalFactor: "Superioridad t\xE9cnica visitante y transiciones r\xE1pidas"
        }, "1X2");
      }
    }
    if (analysis.goalsMarket.doubleChance1X >= 77) {
      const prob = analysis.goalsMarket.doubleChance1X;
      const price = priceSelection(prob);
      addSingle({
        id: `${fixture.id}_single_banker_1x`,
        fixtureId: fixture.id,
        sport: "SOCCER",
        matchTitle,
        homeTeamName: homeName,
        awayTeamName: awayName,
        leagueName: league.name,
        matchDate: fixture.date,
        matchTime: fixture.time,
        marketKey: "DOUBLE_CHANCE_1X",
        selectionLabel: `1X (${homeName} o Empate)`,
        categoryLabel: "Doble Oportunidad",
        categoryFamily: "OUTCOME",
        betType: "BANKER",
        probability: prob,
        fairMinOdd: price.fairMinOdd,
        estimatedBookieOdd: price.odd,
        hasRealOdds: price.hasRealOdds,
        valueEdgePct: price.valueEdgePct,
        recommendedKellyStakePct: price.kellyStakePct,
        reasoning: `Base de alt\xEDsima seguridad con ${prob}% de cobertura estad\xEDstica. Inmune al empate en los minutos finales.`,
        tacticalFactor: "Local invicto o con tasa de derrota en casa inferior al 15%"
      }, "DOUBLE_CHANCE");
    }
    if (analysis.goalsMarket.doubleChanceX2 >= 77) {
      const prob = analysis.goalsMarket.doubleChanceX2;
      const price = priceSelection(prob);
      addSingle({
        id: `${fixture.id}_single_banker_x2`,
        fixtureId: fixture.id,
        sport: "SOCCER",
        matchTitle,
        homeTeamName: homeName,
        awayTeamName: awayName,
        leagueName: league.name,
        matchDate: fixture.date,
        matchTime: fixture.time,
        marketKey: "DOUBLE_CHANCE_X2",
        selectionLabel: `X2 (Empate o ${awayName})`,
        categoryLabel: "Doble Oportunidad",
        categoryFamily: "OUTCOME",
        betType: "BANKER",
        probability: prob,
        fairMinOdd: price.fairMinOdd,
        estimatedBookieOdd: price.odd,
        hasRealOdds: price.hasRealOdds,
        valueEdgePct: price.valueEdgePct,
        recommendedKellyStakePct: price.kellyStakePct,
        reasoning: `Solidez del conjunto visitante con ${prob}% de probabilidades de sumar puntos.`,
        tacticalFactor: "Rendimiento visitante superior ante local con dificultades ofensivas"
      }, "DOUBLE_CHANCE");
    }
    if (analysis.goalsMarket.over15 >= 76 && analysis.dixonColes.totalXG >= 2.55) {
      const prob = analysis.goalsMarket.over15;
      const price = priceSelection(prob);
      addSingle({
        id: `${fixture.id}_single_banker_over15`,
        fixtureId: fixture.id,
        sport: "SOCCER",
        matchTitle,
        homeTeamName: homeName,
        awayTeamName: awayName,
        leagueName: league.name,
        matchDate: fixture.date,
        matchTime: fixture.time,
        marketKey: "OVER_15",
        selectionLabel: "M\xE1s de 1.5 Goles",
        categoryLabel: "Goles Seguros",
        categoryFamily: "GOALS",
        betType: "BANKER",
        probability: prob,
        fairMinOdd: price.fairMinOdd,
        estimatedBookieOdd: price.odd,
        hasRealOdds: price.hasRealOdds,
        valueEdgePct: price.valueEdgePct,
        recommendedKellyStakePct: price.kellyStakePct,
        reasoning: `La probabilidad Poisson de al menos 2 goles es del ${prob}% con xG combinado de ${analysis.dixonColes.totalXG.toFixed(2)}.`,
        tacticalFactor: "Generaci\xF3n consistente de xG y ritmo fluido de transiciones"
      }, "SAFE_GOALS");
    }
    const probUnder35 = analysis.goalsMarket.under35 || 100 - (analysis.goalsMarket.over35 || 25);
    if (probUnder35 >= 80 && analysis.dixonColes.totalXG <= 2.55) {
      const prob = Number(probUnder35.toFixed(1));
      const price = priceSelection(prob);
      addSingle({
        id: `${fixture.id}_single_banker_under35`,
        fixtureId: fixture.id,
        sport: "SOCCER",
        matchTitle,
        homeTeamName: homeName,
        awayTeamName: awayName,
        leagueName: league.name,
        matchDate: fixture.date,
        matchTime: fixture.time,
        marketKey: "UNDER_35",
        selectionLabel: "Menos de 3.5 Goles",
        categoryLabel: "Goles Seguros",
        categoryFamily: "GOALS",
        betType: "BANKER",
        probability: prob,
        fairMinOdd: price.fairMinOdd,
        estimatedBookieOdd: price.odd,
        hasRealOdds: price.hasRealOdds,
        valueEdgePct: price.valueEdgePct,
        recommendedKellyStakePct: price.kellyStakePct,
        reasoning: `Margen el\xE1stico de hasta 3 goles totales con ${prob}% de acierto proyectado (xG ${analysis.dixonColes.totalXG.toFixed(2)}).`,
        tacticalFactor: "Control posicional y disciplina en transiciones defensivas"
      }, "SAFE_GOALS");
    }
  }
  if (nbaFixtures && nbaFixtures.length > 0) {
    const nbaBankers = generateGMetricsNBABankerPicks(nbaFixtures);
    for (const b of nbaBankers) {
      let categoryFamily = "BASKETBALL_TOTAL";
      let catKey = "NBA_TOTAL_POINTS";
      if (b.marketKey === "NBA_ML_HOME" || b.marketKey === "NBA_ML_AWAY") {
        categoryFamily = "BASKETBALL_MONEYLINE";
        catKey = "NBA_MONEYLINE";
      } else if (b.marketKey === "NBA_PLAYER_3PM" || b.marketKey === "NBA_PLAYER_PTS") {
        categoryFamily = "BASKETBALL_PLAYER_PROP";
        catKey = "NBA_PLAYER_PROP";
      } else if (b.marketKey === "NBA_SPREAD_PLUS") {
        categoryFamily = "BASKETBALL_SPREAD";
        catKey = "NBA_MONEYLINE";
      }
      const bayes = evaluateBayesianCredibility({
        category: catKey,
        observedProbability: b.probability
      });
      singles.push({
        ...b,
        categoryFamily,
        bayesianLcb: bayes.lowerCredibleBound
      });
    }
  }
  const selectDiversePicks = (pool, limit, betType) => {
    const scoredPool = pool.map((s) => {
      const lcb = s.bayesianLcb || s.probability * 0.92;
      return {
        ...s,
        qualityScore: betType === "HIGH_VALUE" ? Number(((s.valueEdgePct || 0) * (lcb / 100)).toFixed(2)) : Number((lcb * 0.7 + s.probability * 0.3 + (s.valueEdgePct || 0) * 0.05).toFixed(1))
      };
    }).sort((a, b) => (b.qualityScore || 0) - (a.qualityScore || 0) || b.probability - a.probability);
    const distinctFixtures = new Set(scoredPool.map((s) => s.fixtureId)).size;
    const maxPerFixture = distinctFixtures >= limit ? 1 : Math.max(1, Math.ceil(limit / Math.max(1, distinctFixtures)));
    const maxOtherFamily = limit <= 5 ? 2 : 4;
    const selected = [];
    const fixtureCounts = /* @__PURE__ */ new Map();
    const familyCounts = /* @__PURE__ */ new Map();
    const canSelect = (cand, strictFixture, strictFamily) => {
      const fCount = fixtureCounts.get(cand.fixtureId) || 0;
      if (strictFixture && fCount >= maxPerFixture) return false;
      const famCount = familyCounts.get(cand.categoryFamily) || 0;
      if (strictFamily) {
        if (famCount >= maxOtherFamily) return false;
      }
      return true;
    };
    for (const cand of scoredPool) {
      if (selected.length >= limit) break;
      if (canSelect(cand, true, true)) {
        selected.push(cand);
        fixtureCounts.set(cand.fixtureId, (fixtureCounts.get(cand.fixtureId) || 0) + 1);
        familyCounts.set(cand.categoryFamily, (familyCounts.get(cand.categoryFamily) || 0) + 1);
      }
    }
    if (selected.length < limit) {
      for (const cand of scoredPool) {
        if (selected.length >= limit) break;
        if (selected.some((s) => s.id === cand.id)) continue;
        if (canSelect(cand, true, false)) {
          selected.push(cand);
          fixtureCounts.set(cand.fixtureId, (fixtureCounts.get(cand.fixtureId) || 0) + 1);
          familyCounts.set(cand.categoryFamily, (familyCounts.get(cand.categoryFamily) || 0) + 1);
        }
      }
    }
    return selected.map((s, idx) => ({ ...s, rank: idx + 1 }));
  };
  const highValuePool = selectDiversePicks(
    singles.filter((s) => s.betType === "HIGH_VALUE"),
    Math.max(1, limitPerCategory),
    "HIGH_VALUE"
  );
  const bankerPool = selectDiversePicks(
    singles.filter((s) => s.betType === "BANKER"),
    Math.max(1, limitPerCategory),
    "BANKER"
  );
  return [...highValuePool, ...bankerPool];
}

// src/services/math/marketCalibration.ts
var MODEL_MARKET_BLEND_WEIGHT = 0.65;
function removeOverround(oddsArray) {
  if (!Array.isArray(oddsArray) || oddsArray.length === 0) {
    return [];
  }
  const rawImplied = oddsArray.map(
    (odd) => Number.isFinite(odd) && odd > 1 ? 1 / odd : 0
  );
  const totalImplied = rawImplied.reduce((sum, p) => sum + p, 0);
  if (totalImplied <= 0) {
    return oddsArray.map(() => 0);
  }
  return rawImplied.map(
    (p) => Math.round(p / totalImplied * 1e3) / 10
  );
}
function blendModelWithFairMarket(modelProb, fairMarketProb, modelWeight = MODEL_MARKET_BLEND_WEIGHT) {
  const safeWeight = Math.max(0, Math.min(1, modelWeight));
  const marketWeight = 1 - safeWeight;
  const blended = safeWeight * modelProb + marketWeight * fairMarketProb;
  return Math.round(blended * 10) / 10;
}

// src/services/math/scoreMatrix.ts
function buildScoreMatrix(lambdaHome, lambdaAway, maxGoals = 6, rho = -0.11) {
  const matrix = [];
  let sum = 0;
  for (let x = 0; x <= maxGoals; x++) {
    matrix[x] = [];
    for (let y = 0; y <= maxGoals; y++) {
      const p = poissonPmf(x, lambdaHome) * poissonPmf(y, lambdaAway) * dixonColesTau(x, y, lambdaHome, lambdaAway, rho);
      matrix[x][y] = p;
      sum += p;
    }
  }
  const total = sum > 0 ? sum : 1;
  return matrix.map((row) => row.map((p) => p / total));
}
function outcomeProbabilities(matrix) {
  const out = { home: 0, draw: 0, away: 0 };
  matrix.forEach(
    (row, x) => row.forEach((p, y) => {
      if (x > y) out.home += p;
      else if (x === y) out.draw += p;
      else out.away += p;
    })
  );
  return out;
}
function reconcileScoreModel(lambdaHome, lambdaAway, target, maxGoals = 6) {
  const targetSum = target.home + target.draw + target.away;
  if (!(targetSum > 0)) {
    return { lambdaHome, lambdaAway, matrix: buildScoreMatrix(lambdaHome, lambdaAway, maxGoals) };
  }
  const goal = {
    home: target.home / targetSum,
    draw: target.draw / targetSum,
    away: target.away / targetSum
  };
  const totalGoals = lambdaHome + lambdaAway;
  const targetGap = goal.home - goal.away;
  let low = 0.08;
  let high = 0.92;
  for (let i = 0; i < 24; i++) {
    const share2 = (low + high) / 2;
    const probs = outcomeProbabilities(
      buildScoreMatrix(totalGoals * share2, totalGoals * (1 - share2), maxGoals)
    );
    if (probs.home - probs.away < targetGap) low = share2;
    else high = share2;
  }
  const share = (low + high) / 2;
  const fittedHome = totalGoals * share;
  const fittedAway = totalGoals * (1 - share);
  const base = buildScoreMatrix(fittedHome, fittedAway, maxGoals);
  const current = outcomeProbabilities(base);
  const matrix = base.map(
    (row, x) => row.map((p, y) => {
      const key = x > y ? "home" : x === y ? "draw" : "away";
      return current[key] > 0 ? p * goal[key] / current[key] : p;
    })
  );
  return { lambdaHome: fittedHome, lambdaAway: fittedAway, matrix };
}

// src/services/nbaEngine.ts
function normalCDF(z) {
  if (z < -7) return 0;
  if (z > 7) return 1;
  const b1 = 0.31938153;
  const b2 = -0.356563782;
  const b3 = 1.781477937;
  const b4 = -1.821255978;
  const b5 = 1.330274429;
  const p = 0.2316419;
  const c = 0.39894228;
  if (z >= 0) {
    const t = 1 / (1 + p * z);
    return 1 - c * Math.exp(-z * z / 2) * t * (t * (t * (t * (t * b5 + b4) + b3) + b2) + b1);
  } else {
    const t = 1 / (1 - p * z);
    return c * Math.exp(-z * z / 2) * t * (t * (t * (t * (t * b5 + b4) + b3) + b2) + b1);
  }
}
function factorial2(n) {
  let res = 1;
  for (let i = 2; i <= n; i++) res *= i;
  return res;
}
function poissonPMF(lambda, k) {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return Math.pow(lambda, k) * Math.exp(-lambda) / factorial2(k);
}
function poissonOver(lambda, line) {
  const threshold = Math.floor(line);
  let cdf = 0;
  for (let k = 0; k <= threshold; k++) {
    cdf += poissonPMF(lambda, k);
  }
  const overProb = Math.max(0.01, Math.min(0.99, 1 - cdf));
  return Math.round(overProb * 1e3) / 10;
}
var nbaAnalysisCache = /* @__PURE__ */ new Map();
function calculateNBAAnalysis(fixture) {
  const isLive = fixture.status === "IN_PLAY";
  const isFinished = fixture.status === "FINISHED";
  const liveKey = `${fixture.id}_${fixture.status}_${fixture.currentScore?.home ?? 0}_${fixture.currentScore?.away ?? 0}_${fixture.livePeriod ?? "PRE"}`;
  const cached = nbaAnalysisCache.get(liveKey);
  if (cached && Date.now() - cached.timestamp < 1e4) {
    return cached.analysis;
  }
  const { homeTeam, awayTeam } = fixture;
  const leagueKey = `${fixture.league?.id || ""} ${fixture.league?.name || ""}`.toLowerCase();
  const isNcaaWomen = leagueKey.includes("femen") || leagueKey.includes("women");
  const isNcaaMen = !isNcaaWomen && (leagueKey.includes("ncaa") || leagueKey.includes("college"));
  const isWnba = leagueKey.includes("wnba");
  const isFibaLeague = Boolean(fixture.league?.id && fixture.league.id !== "nba");
  const LEAGUE_AVG_PACE = isNcaaWomen ? 66.5 : isNcaaMen ? 68.5 : isWnba ? 79 : isFibaLeague ? 74 : 99;
  const LEAGUE_AVG_ORTG = isNcaaWomen ? 99 : isNcaaMen ? 104.5 : isWnba ? 102 : isFibaLeague ? 107 : 112.5;
  const LEAGUE_AVG_TEAM_SCORE = Number((LEAGUE_AVG_PACE * LEAGUE_AVG_ORTG / 100).toFixed(1));
  const paceScale = isFibaLeague ? LEAGUE_AVG_PACE / 99.5 : 1;
  const ortgScale = isFibaLeague ? LEAGUE_AVG_ORTG / 114 : 0.97;
  const maxLeaguePace = isFibaLeague ? LEAGUE_AVG_PACE * 1.12 : 106;
  const maxLeagueOrtg = isFibaLeague ? LEAGUE_AVG_ORTG * 1.1 : 115.5;
  const maxLeagueDrtg = isFibaLeague ? LEAGUE_AVG_ORTG * 1.1 : 114.5;
  const adjHomePace = isFibaLeague ? Math.min(maxLeaguePace, homeTeam.pace * paceScale) : homeTeam.pace;
  const adjAwayPace = isFibaLeague ? Math.min(maxLeaguePace, awayTeam.pace * paceScale) : awayTeam.pace;
  const adjHomeORTG = Math.min(maxLeagueOrtg, homeTeam.offensiveRating * ortgScale);
  const adjAwayORTG = Math.min(maxLeagueOrtg, awayTeam.offensiveRating * ortgScale);
  const adjHomeDRTG = Math.min(maxLeagueDrtg, homeTeam.defensiveRating * ortgScale);
  const adjAwayDRTG = Math.min(maxLeagueDrtg, awayTeam.defensiveRating * ortgScale);
  const basePace = adjHomePace * adjAwayPace / LEAGUE_AVG_PACE;
  const homeORTG = adjHomeORTG * adjAwayDRTG / LEAGUE_AVG_ORTG + 2;
  const awayORTG = adjAwayORTG * adjHomeDRTG / LEAGUE_AVG_ORTG - 0.4;
  let baseHomeScore = Math.round(basePace * homeORTG / 100 * 10) / 10;
  let baseAwayScore = Math.round(basePace * awayORTG / 100 * 10) / 10;
  if (homeTeam.restDays === 0) baseHomeScore -= 1.8;
  if (awayTeam.restDays === 0) baseAwayScore -= 2.6;
  if (homeTeam.restDays >= 3) baseHomeScore += 1.2;
  const nbaLineup = getNBALineupData(fixture);
  const homeStarNames = new Set((homeTeam.keyPlayers || []).map((kp) => kp.name.toLowerCase()));
  const awayStarNames = new Set((awayTeam.keyPlayers || []).map((kp) => kp.name.toLowerCase()));
  const calcInjuryPenalty = (starters, bench, starNames) => {
    let penalty = 0;
    starters.forEach((p) => {
      if (!p.isInjured) return;
      const isStar = starNames.has((p.name || "").toLowerCase());
      if (p.injuryStatus === "Out") penalty += isStar ? 4.6 : 2.3;
      else if (p.injuryStatus === "GTD") penalty += isStar ? 1.9 : 0.9;
    });
    bench.forEach((p) => {
      if (!p.isInjured) return;
      if (p.injuryStatus === "Out") penalty += 0.6;
      else if (p.injuryStatus === "GTD") penalty += 0.25;
    });
    return Math.min(11, penalty);
  };
  baseHomeScore -= calcInjuryPenalty(nbaLineup.homeStarters, nbaLineup.homeBench, homeStarNames);
  baseAwayScore -= calcInjuryPenalty(nbaLineup.awayStarters, nbaLineup.awayBench, awayStarNames);
  const rawPreMatchTotalPoints = Math.round((baseHomeScore + baseAwayScore) * 10) / 10;
  const fairTotalLine = Math.floor(rawPreMatchTotalPoints - 6.5) + 0.5;
  const homeWinPct = homeTeam.wins && homeTeam.wins + homeTeam.losses > 0 ? homeTeam.wins / (homeTeam.wins + homeTeam.losses) : 0.52;
  const awayWinPct = awayTeam.wins && awayTeam.wins + awayTeam.losses > 0 ? awayTeam.wins / (awayTeam.wins + awayTeam.losses) : 0.48;
  const nbaReg = evaluateNBAMultipleAndLogisticRegression(
    {
      homePace: homeTeam.pace,
      awayPace: awayTeam.pace,
      homeOffensiveRating: homeTeam.offensiveRating,
      awayOffensiveRating: awayTeam.offensiveRating,
      homeDefensiveRating: homeTeam.defensiveRating,
      awayDefensiveRating: awayTeam.defensiveRating,
      homeThreePointPct: (homeTeam.threePointPct || 36.5) / 100,
      awayThreePointPct: (awayTeam.threePointPct || 36.5) / 100,
      homeRestDays: homeTeam.restDays,
      awayRestDays: awayTeam.restDays,
      isFibaLeague,
      homeWinPct,
      awayWinPct
    },
    baseHomeScore,
    baseAwayScore,
    fairTotalLine
  );
  baseHomeScore = shrinkLambdaBayesian(nbaReg.regressedHomeScore, LEAGUE_AVG_TEAM_SCORE, 75);
  baseAwayScore = shrinkLambdaBayesian(nbaReg.regressedAwayScore, LEAGUE_AVG_TEAM_SCORE, 75);
  let preMatchHomeScore = Math.round(baseHomeScore * 10) / 10;
  let preMatchAwayScore = Math.round(baseAwayScore * 10) / 10;
  const preMatchTotalPoints = Math.round((preMatchHomeScore + preMatchAwayScore) * 10) / 10;
  const rawZScore = (preMatchHomeScore - preMatchAwayScore) / 11.2;
  const pHomeWinRawNormal = normalCDF(rawZScore) * 100;
  const pHomeWinEnsemble = pHomeWinRawNormal * 0.7 + nbaReg.eloBradleyTerryHomeWinProb * 0.3;
  const bayesWin = evaluateBayesianCredibility({
    observedProbability: pHomeWinEnsemble,
    category: "NBA_MONEYLINE_2WAY",
    derbyOrRivalry: false,
    fatiguePenalty: (homeTeam.restDays === 0 ? 0.05 : 0) + (awayTeam.restDays === 0 ? 0.06 : 0)
  });
  const modelPHomeWin = Math.round(bayesWin.posteriorProbability * 10) / 10;
  const realHomeOdds = fixture.externalOdds?.homeMoneyline || fixture.consensusOdds?.homeMoneyline;
  const realAwayOdds = fixture.externalOdds?.awayMoneyline || fixture.consensusOdds?.awayMoneyline;
  const realSpread = fixture.externalOdds?.spreadPoint ?? parseMarketLine(fixture.consensusOdds?.spread);
  const realTotal = fixture.externalOdds?.totalPoint ?? parseMarketLine(fixture.consensusOdds?.total);
  const realOverOdds = fixture.externalOdds?.overOdds || fixture.consensusOdds?.overOdds;
  const realUnderOdds = fixture.externalOdds?.underOdds || fixture.consensusOdds?.underOdds;
  const hasValidTwoWayOdds = Boolean(
    typeof realHomeOdds === "number" && typeof realAwayOdds === "number" && isFinite(realHomeOdds) && isFinite(realAwayOdds) && realHomeOdds >= 1.03 && realHomeOdds <= 25 && realAwayOdds >= 1.03 && realAwayOdds <= 25 && 1 / realHomeOdds + 1 / realAwayOdds >= 0.98 && 1 / realHomeOdds + 1 / realAwayOdds <= 1.2
  );
  let pHomeWin = modelPHomeWin;
  let marketDivergenceWarning = false;
  if (hasValidTwoWayOdds && realHomeOdds && realAwayOdds) {
    const overround = 1 / realHomeOdds + 1 / realAwayOdds;
    const marketHomeProb = 1 / realHomeOdds / overround * 100;
    const divergence = Math.abs(modelPHomeWin - marketHomeProb);
    let anchoredHome = modelPHomeWin;
    if (divergence <= 12) {
      anchoredHome = modelPHomeWin * 0.65 + marketHomeProb * 0.35;
    } else if (divergence <= 25) {
      anchoredHome = modelPHomeWin * 0.35 + marketHomeProb * 0.65;
    } else {
      anchoredHome = modelPHomeWin * 0.15 + marketHomeProb * 0.85;
      marketDivergenceWarning = true;
    }
    pHomeWin = Math.max(8, Math.min(92, Math.round(anchoredHome * 10) / 10));
    if (divergence > 15) {
      const targetMargin = typeof realSpread === "number" && isFinite(realSpread) && Math.abs(realSpread) <= 24 ? -realSpread : Math.max(-16, Math.min(16, (pHomeWin - 50) * 0.3));
      const halfTotal = preMatchTotalPoints / 2;
      preMatchHomeScore = Math.round((halfTotal + targetMargin / 2) * 10) / 10;
      preMatchAwayScore = Math.round((preMatchTotalPoints - preMatchHomeScore) * 10) / 10;
    }
  }
  const pAwayWin = Math.round((100 - pHomeWin) * 10) / 10;
  const preMatchDiff = preMatchHomeScore - preMatchAwayScore;
  const fairSpread = Math.round(-preMatchDiff * 2) / 2;
  let projectedHomeScore = preMatchHomeScore;
  let projectedAwayScore = preMatchAwayScore;
  let expectedPace = Math.round(basePace * 10) / 10;
  const totalGameMinutes = isFibaLeague ? 40 : 48;
  let minutesRemaining = totalGameMinutes;
  if (isFinished) {
    minutesRemaining = 0;
    if (fixture.currentScore) {
      projectedHomeScore = fixture.currentScore.home;
      projectedAwayScore = fixture.currentScore.away;
    } else {
      projectedHomeScore = preMatchHomeScore;
      projectedAwayScore = preMatchAwayScore;
    }
  } else if (isLive && fixture.currentScore) {
    const curHome = fixture.currentScore.home;
    const curAway = fixture.currentScore.away;
    const curTotal = curHome + curAway;
    const qMins2 = totalGameMinutes / 4;
    let elapsedMinutes = qMins2;
    if (fixture.livePeriod === "Q1") elapsedMinutes = qMins2 * 0.5;
    else if (fixture.livePeriod === "Q2") elapsedMinutes = qMins2 * 1.5;
    else if (fixture.livePeriod === "HT") elapsedMinutes = qMins2 * 2;
    else if (fixture.livePeriod === "Q3") elapsedMinutes = qMins2 * 2.5;
    else if (fixture.livePeriod === "Q4") elapsedMinutes = qMins2 * 3.5;
    else if (fixture.livePeriod === "OT") elapsedMinutes = totalGameMinutes;
    minutesRemaining = Math.max(0, totalGameMinutes - elapsedMinutes);
    const fractionElapsed = elapsedMinutes / totalGameMinutes;
    const fractionRemaining = minutesRemaining / totalGameMinutes;
    if (fractionElapsed > 0.1 && curTotal > 15) {
      const paceFactor = curTotal / (fractionElapsed * (preMatchHomeScore + preMatchAwayScore));
      expectedPace = Math.round(basePace * Math.max(0.85, Math.min(1.2, paceFactor)) * 10) / 10;
      const remainingHomeExp = preMatchHomeScore * fractionRemaining * paceFactor;
      const remainingAwayExp = preMatchAwayScore * fractionRemaining * paceFactor;
      projectedHomeScore = Math.round((curHome + remainingHomeExp) * 10) / 10;
      projectedAwayScore = Math.round((curAway + remainingAwayExp) * 10) / 10;
    }
  }
  const projectedTotalPoints = Math.round((projectedHomeScore + projectedAwayScore) * 10) / 10;
  const bayesTotal = evaluateBayesianCredibility({
    observedProbability: nbaReg.logisticOverTotalProb,
    category: "SAFE_GOALS",
    derbyOrRivalry: false
  });
  const overTotalProb = Math.round(bayesTotal.posteriorProbability * 10) / 10;
  const underTotalProb = Math.round((100 - overTotalProb) * 10) / 10;
  const halfMins = totalGameMinutes / 2;
  const qMins = totalGameMinutes / 4;
  const quarterWeights = [
    { key: "Q1", label: "1er Cuarto (1Q)", weight: 0.254, elapsed: minutesRemaining <= totalGameMinutes - qMins },
    { key: "Q2", label: "2do Cuarto (2Q)", weight: 0.246, elapsed: minutesRemaining <= halfMins },
    { key: "Q3", label: "3er Cuarto (3Q)", weight: 0.252, elapsed: minutesRemaining <= qMins },
    { key: "Q4", label: "4to Cuarto (4Q)", weight: 0.248, elapsed: minutesRemaining === 0 }
  ];
  const gameTotalSd = isFibaLeague ? 11.5 : 13.5;
  const periodOverProb = (projectedTotal, line, gameShare) => Math.round(normalCDF((projectedTotal - line) / (gameTotalSd * Math.sqrt(gameShare))) * 1e3) / 10;
  const quarterProjections = quarterWeights.map((qw, idx) => {
    const qHome = Math.round(preMatchHomeScore * qw.weight * 10) / 10;
    const qAway = Math.round(preMatchAwayScore * qw.weight * 10) / 10;
    const qTotal = Math.round((qHome + qAway) * 10) / 10;
    const qSpread = Math.round(-(qHome - qAway) * 2) / 2;
    const minQFloor = isNcaaWomen ? 26.5 : isNcaaMen ? 29.5 : isFibaLeague ? 32.5 : 43.5;
    const qOverLine = Math.max(minQFloor, Math.floor(qTotal - 2.5) + 0.5);
    const qOverProb = periodOverProb(qTotal, qOverLine, 0.25);
    let status = "PENDING";
    let actualHome;
    let actualAway;
    const qKey = qw.key.toLowerCase();
    if (fixture.quarters && fixture.quarters[qKey]) {
      const qData = fixture.quarters[qKey];
      if (qData.isCompleted) {
        status = "FINAL";
        actualHome = qData.home;
        actualAway = qData.away;
      } else if (qData.isCurrent) {
        status = "IN_PLAY";
        actualHome = qData.home;
        actualAway = qData.away;
      }
    } else if ((isFinished || isLive) && fixture.currentScore) {
      const curH = fixture.currentScore.home;
      const curA = fixture.currentScore.away;
      if (isFinished) {
        status = "FINAL";
        const splitsH = [
          Math.round(curH * 0.26),
          Math.round(curH * 0.24),
          Math.round(curH * 0.25),
          curH - Math.round(curH * 0.26) - Math.round(curH * 0.24) - Math.round(curH * 0.25)
        ];
        const splitsA = [
          Math.round(curA * 0.25),
          Math.round(curA * 0.25),
          Math.round(curA * 0.24),
          curA - Math.round(curA * 0.25) - Math.round(curA * 0.25) - Math.round(curA * 0.24)
        ];
        actualHome = splitsH[idx];
        actualAway = splitsA[idx];
      } else if (qw.elapsed) {
        status = "FINAL";
        actualHome = Math.round(qHome);
        actualAway = Math.round(qAway);
      }
    }
    return {
      quarter: qw.key,
      label: qw.label,
      projectedHome: qHome,
      projectedAway: qAway,
      projectedTotal: qTotal,
      favorite: qHome >= qAway ? homeTeam.shortName : awayTeam.shortName,
      spread: qSpread,
      overLine: qOverLine,
      overProb: qOverProb,
      underProb: Math.round((100 - qOverProb) * 10) / 10,
      status,
      actualHome,
      actualAway
    };
  });
  const firstHalfHome = Math.round((quarterProjections[0].projectedHome + quarterProjections[1].projectedHome) * 10) / 10;
  const firstHalfAway = Math.round((quarterProjections[0].projectedAway + quarterProjections[1].projectedAway) * 10) / 10;
  const q1Status = quarterProjections[0].status;
  const q2Status = quarterProjections[1].status;
  const q1ActualH = quarterProjections[0].actualHome;
  const q2ActualH = quarterProjections[1].actualHome;
  const q1ActualA = quarterProjections[0].actualAway;
  const q2ActualA = quarterProjections[1].actualAway;
  const has1HActuals = q1ActualH !== void 0 && q1ActualA !== void 0;
  const actual1HHome = has1HActuals ? q1ActualH + (q2ActualH ?? 0) : void 0;
  const actual1HAway = has1HActuals ? q1ActualA + (q2ActualA ?? 0) : void 0;
  const firstHalfStatus = q1Status === "FINAL" && q2Status === "FINAL" || isFinished ? "FINAL" : q1Status !== "PENDING" || q2Status !== "PENDING" || isLive ? "IN_PLAY" : "PENDING";
  const firstHalfLine = Math.max(isFibaLeague ? 69.5 : 88.5, Math.floor(firstHalfHome + firstHalfAway - 4.5) + 0.5);
  const firstHalfOverProb = periodOverProb(firstHalfHome + firstHalfAway, firstHalfLine, 0.5);
  quarterProjections.push({
    quarter: "1H",
    label: "1ra Mitad (1H)",
    projectedHome: firstHalfHome,
    projectedAway: firstHalfAway,
    projectedTotal: Math.round((firstHalfHome + firstHalfAway) * 10) / 10,
    favorite: firstHalfHome >= firstHalfAway ? homeTeam.shortName : awayTeam.shortName,
    spread: Math.round(-(firstHalfHome - firstHalfAway) * 2) / 2,
    overLine: firstHalfLine,
    overProb: firstHalfOverProb,
    underProb: Math.round((100 - firstHalfOverProb) * 10) / 10,
    status: firstHalfStatus,
    actualHome: actual1HHome,
    actualAway: actual1HAway
  });
  const allKeyPlayers = [
    ...homeTeam.keyPlayers || [],
    ...awayTeam.keyPlayers || []
  ];
  const playerProps = allKeyPlayers.map((player, pIdx) => {
    const isHomePlayer = player.team === homeTeam.name;
    const playerTeam = isHomePlayer ? homeTeam : awayTeam;
    const opponentTeam = isHomePlayer ? awayTeam : homeTeam;
    const basePaceRatio = basePace / playerTeam.pace;
    const defFactor = opponentTeam.defensiveRating / LEAGUE_AVG_ORTG;
    const projPoints = Math.round(player.seasonPpg * basePaceRatio * defFactor * 10) / 10;
    const pointsLine = Math.max(8.5, Math.floor(projPoints) - 0.5);
    const zPoints = (projPoints - pointsLine) / 3.8;
    const rawPtsProb = logisticSigmoid(zPoints) * 100;
    const bayesPts = evaluateBayesianCredibility({
      observedProbability: rawPtsProb,
      category: "SHOTS",
      derbyOrRivalry: false
    });
    const overPtsProb = Math.round(bayesPts.posteriorProbability * 10) / 10;
    const lambda3pm = Math.max(0.05, player.season3pm * basePaceRatio * (opponentTeam.threePointAttemptRate > 0.4 ? 1.06 : 0.96));
    const threePointersLine = Math.max(0.5, Math.floor(lambda3pm) + 0.5);
    const raw3pmProb = poissonOver(lambda3pm, threePointersLine);
    const bayes3pm = evaluateBayesianCredibility({
      observedProbability: raw3pmProb,
      category: "SHOTS",
      derbyOrRivalry: false
    });
    const over3pmProb = Math.round(bayes3pm.posteriorProbability * 10) / 10;
    const under3pmProb = Math.round((100 - over3pmProb) * 10) / 10;
    const isGuard = player.position === "PG" || player.position === "SG";
    const isBig = player.position === "PF" || player.position === "C";
    const hasAstAverage = player.seasonApg > 0;
    const hasRebAverage = player.seasonRpg > 0;
    const baseAst = hasAstAverage ? player.seasonApg * basePaceRatio : isGuard ? 6.2 : isBig ? 2.8 : 4.2;
    const baseReb = hasRebAverage ? player.seasonRpg * basePaceRatio : isBig ? 8.6 : isGuard ? 4.1 : 6.2;
    const astLine = Math.max(0.5, Math.floor(baseAst) - 0.5);
    const rebLine = Math.max(0.5, Math.floor(baseReb) - 0.5);
    const praLine = Math.floor(projPoints + baseAst + baseReb) - 0.5;
    const zPra = (projPoints + baseAst + baseReb - praLine) / 4.5;
    const rawPraProb = logisticSigmoid(zPra) * 100;
    const bayesPra = evaluateBayesianCredibility({
      observedProbability: rawPraProb,
      category: "SHOTS",
      derbyOrRivalry: false
    });
    const overAstProb = hasAstAverage ? poissonOver(baseAst, astLine) : void 0;
    const overRebProb = hasRebAverage ? poissonOver(baseReb, rebLine) : void 0;
    const overPraProb = hasAstAverage && hasRebAverage ? Math.round(bayesPra.posteriorProbability * 10) / 10 : void 0;
    return {
      ...player,
      projectedPoints: projPoints,
      pointsLine,
      overPointsProb: overPtsProb,
      underPointsProb: Math.round((100 - overPtsProb) * 10) / 10,
      projected3pm: Math.round(lambda3pm * 10) / 10,
      threePointersLine,
      over3pmProb,
      under3pmProb,
      astLine,
      overAstProb,
      rebLine,
      overRebProb,
      praLine,
      overPraProb
    };
  });
  const home3PA = basePace * (homeTeam.threePointAttemptRate || 0.4);
  const away3PA = basePace * (awayTeam.threePointAttemptRate || 0.4);
  const projHome3PM = Math.round(home3PA * ((homeTeam.threePointPct || 36.5) / 100) * 10) / 10;
  const projAway3PM = Math.round(away3PA * ((awayTeam.threePointPct || 36.5) / 100) * 10) / 10;
  const projTotal3PM = Math.round((projHome3PM + projAway3PM) * 10) / 10;
  const threePointLine = Math.floor(projTotal3PM) - 0.5;
  const over3PMProb = poissonOver(projTotal3PM, threePointLine);
  const under3PMProb = Math.round((100 - over3PMProb) * 10) / 10;
  const sortedShooters = [...playerProps].sort((a, b) => b.projected3pm - a.projected3pm);
  const topShooter = sortedShooters[0];
  const threePointersMarket = {
    projectedHome3PM: projHome3PM,
    projectedAway3PM: projAway3PM,
    projectedTotal3PM: projTotal3PM,
    threePointLine,
    over3PMProb,
    under3PMProb,
    topShooterName: sanitizePlayerName(topShooter?.name, homeTeam.name) || homeTeam.shortName,
    topShooter3PM: topShooter?.projected3pm || 2.8
  };
  const paceDiff = Math.abs(homeTeam.pace - awayTeam.pace);
  const fasterTeam = homeTeam.pace > awayTeam.pace ? homeTeam.shortName : awayTeam.shortName;
  const slowerTeam = homeTeam.pace > awayTeam.pace ? awayTeam.shortName : homeTeam.shortName;
  const paceDifferentialExplanation = paceDiff >= 4 ? `Duelo de ritmos: ${fasterTeam} buscar\xE1 transici\xF3n r\xE1pida (${Math.max(homeTeam.pace, awayTeam.pace)} posesiones), mientras que ${slowerTeam} intentar\xE1 frenar el tempo en media cancha.` : `Ritmo emparejado: Ambos conjuntos promedian ~${expectedPace} posesiones por 48 minutos, favoreciendo posesiones ordenadas de media cancha.`;
  const starHome = sanitizePlayerName(homeTeam.keyPlayers?.[0]?.name, homeTeam.name);
  const starAway = sanitizePlayerName(awayTeam.keyPlayers?.[0]?.name, awayTeam.name);
  const hasRealStars = starHome && starAway && starHome !== homeTeam.shortName && starAway !== awayTeam.shortName;
  const keyMatchup = hasRealStars ? `Emparejamiento estelar: ${starHome} (${homeTeam.shortName}) vs ${starAway} (${awayTeam.shortName}).` : "";
  const fairOddsHome = Math.max(1.05, Math.min(12, Math.round(100 / Math.max(8, pHomeWin) * 100) / 100));
  const fairOddsAway = Math.max(1.05, Math.min(12, Math.round(100 / Math.max(8, pAwayWin) * 100) / 100));
  const bookmakerHomeOdds = hasValidTwoWayOdds && realHomeOdds ? realHomeOdds : fairOddsHome;
  const bookmakerAwayOdds = hasValidTwoWayOdds && realAwayOdds ? realAwayOdds : fairOddsAway;
  const bookmakerSpread = realSpread !== void 0 ? realSpread : fairSpread;
  const bookmakerTotal = realTotal !== void 0 ? realTotal : fairTotalLine;
  const spreadPick = resolveSpreadPick(bookmakerSpread, preMatchDiff);
  const realSpreadOdds = spreadPick.pickHome ? fixture.externalOdds?.homeSpreadOdds : fixture.externalOdds?.awaySpreadOdds;
  const hasRealSpreadOdds = realSpread !== void 0 && isRealOdd(realSpreadOdds);
  const hasRealTotalOdds = realTotal !== void 0 && isRealOdd(realOverOdds) && isRealOdd(realUnderOdds);
  const homeEV = (pHomeWin / 100 * (bookmakerHomeOdds - 1) - (1 - pHomeWin / 100)) * 100;
  const awayEV = (pAwayWin / 100 * (bookmakerAwayOdds - 1) - (1 - pAwayWin / 100)) * 100;
  let valueBetDetected = false;
  let valueSide;
  let valueEdgePercent;
  let valueExplanation;
  const bookmakerName = fixture.externalOdds?.bookmaker || fixture.consensusOdds?.provider || "Casas de Apuestas";
  if (hasValidTwoWayOdds && !marketDivergenceWarning && homeEV >= 2.5 && homeEV <= 15 && pHomeWin >= 45 && bookmakerHomeOdds <= 2.85) {
    valueBetDetected = true;
    valueSide = "HOME";
    valueEdgePercent = Math.round(homeEV * 10) / 10;
    valueExplanation = `Ventaja +EV en ${homeTeam.shortName} (@${bookmakerHomeOdds.toFixed(2)} en ${bookmakerName}): Probabilidad del modelo (${pHomeWin}%) supera la cuota de mercado.`;
  } else if (hasValidTwoWayOdds && !marketDivergenceWarning && awayEV >= 2.5 && awayEV <= 15 && pAwayWin >= 42 && bookmakerAwayOdds <= 2.85) {
    valueBetDetected = true;
    valueSide = "AWAY";
    valueEdgePercent = Math.round(awayEV * 10) / 10;
    valueExplanation = `Ventaja +EV en ${awayTeam.shortName} (@${bookmakerAwayOdds.toFixed(2)} en ${bookmakerName}): Probabilidad del modelo (${pAwayWin}%) supera la cuota de mercado.`;
  }
  const analysisResult = {
    matchId: fixture.id,
    isLive,
    expectedPace,
    projectedHomeScore,
    projectedAwayScore,
    projectedTotalPoints,
    preMatchHomeScore,
    preMatchAwayScore,
    preMatchTotalPoints,
    isPreMatchLocked: Boolean(fixture.preMatchLocked),
    pHomeWin,
    pAwayWin,
    fairSpread,
    fairTotalLine,
    overTotalProb,
    underTotalProb,
    threePointersMarket,
    quarterProjections,
    playerProps,
    paceDifferentialExplanation,
    keyMatchup,
    marketOdds: {
      bookmakerHomeOdds,
      bookmakerAwayOdds,
      bookmakerSpread,
      bookmakerSpreadOdds: priceSelection(spreadPick.probability, hasRealSpreadOdds ? realSpreadOdds : void 0).odd,
      bookmakerTotal,
      bookmakerOverOdds: priceSelection(overTotalProb, hasRealTotalOdds ? realOverOdds : void 0).odd,
      bookmakerUnderOdds: priceSelection(underTotalProb, hasRealTotalOdds ? realUnderOdds : void 0).odd,
      hasRealOdds: hasValidTwoWayOdds,
      hasRealSpreadOdds,
      hasRealTotalOdds,
      valueBetDetected,
      valueSide,
      valueEdgePercent,
      valueExplanation,
      marketDivergenceWarning,
      fairHomeOdds: fairOddsHome,
      fairAwayOdds: fairOddsAway
    }
  };
  nbaAnalysisCache.set(liveKey, {
    analysis: analysisResult,
    timestamp: Date.now()
  });
  recordNBAModelPredictionFromAnalysis(fixture, analysisResult);
  return analysisResult;
}
function extractNBABettingMarketSuggestions(fixture, analysis) {
  if (!fixture || !fixture.id) return [];
  const nbaAnalysis = analysis || calculateNBAAnalysis(fixture);
  const homeName = fixture.homeTeam?.name || "Local";
  const awayName = fixture.awayTeam?.name || "Visitante";
  const matchName = `${homeName} vs ${awayName}`;
  const leagueName = fixture.league?.name || "NBA";
  const isFibaLeague = Boolean(fixture.league?.id && fixture.league.id !== "nba");
  const sigma = isFibaLeague ? 11.5 : 13.5;
  const suggestions = [];
  const addCandidate = (category, label, probRaw, realOdd) => {
    if (probRaw < 0.5 || probRaw > 0.95) return;
    const impliedProb = Number(probRaw.toFixed(3));
    const price = priceSelection(impliedProb * 100, realOdd);
    const odds = price.odd;
    const expectedValue = Number((price.valueEdgePct / 100).toFixed(3));
    if (odds >= 1.18 && expectedValue >= -0.02) {
      suggestions.push({
        fixtureId: fixture.id,
        espnEventId: fixture.espnEventId || normalizeMatchId(fixture.id),
        matchName,
        leagueName,
        category,
        label,
        odds,
        impliedProb,
        expectedValue,
        availableInColombianBooks: true,
        sport: "NBA"
      });
    }
  };
  const rawPreMatchTotal = nbaAnalysis.preMatchTotalPoints ?? nbaAnalysis.projectedTotalPoints;
  const extTotal = fixture.externalOdds?.totalPoint ?? parseMarketLine(fixture.consensusOdds?.total);
  const preMatchTotal = typeof extTotal === "number" && isFinite(extTotal) && extTotal >= 110 && extTotal <= 270 ? Math.round((rawPreMatchTotal * 0.5 + extTotal * 0.5) * 10) / 10 : rawPreMatchTotal;
  const safeOverLine = Math.floor(preMatchTotal - 12.5) + 0.5;
  const zOver = (safeOverLine - preMatchTotal) / sigma;
  const pOver = Math.max(0.01, Math.min(0.96, 1 - normalCDF(zOver)));
  if (pOver >= 0.78) {
    addCandidate("NBA_TOTAL_POINTS" /* NBA_TOTAL_POINTS */, `M\xE1s de ${safeOverLine} Puntos Totales`, pOver);
  }
  if (nbaAnalysis.expectedPace <= 100.5) {
    const safeUnderLine = Math.floor(preMatchTotal + 13.5) + 0.5;
    const zUnder = (safeUnderLine - preMatchTotal) / sigma;
    const pUnder = Math.max(0.01, Math.min(0.96, normalCDF(zUnder)));
    if (pUnder >= 0.78) {
      addCandidate("NBA_TOTAL_POINTS" /* NBA_TOTAL_POINTS */, `Menos de ${safeUnderLine} Puntos Totales`, pUnder);
    }
  }
  const hasHomeStarOut = (fixture.officialInjuries || []).some(
    (inj) => inj.teamName?.toLowerCase().includes(fixture.homeTeam.name.toLowerCase()) && inj.status === "Out"
  );
  if (!hasHomeStarOut && nbaAnalysis.pHomeWin >= 68) {
    const pHome = nbaAnalysis.pHomeWin / 100;
    addCandidate("NBA_MONEYLINE" /* NBA_MONEYLINE */, `Gana ${homeName} (ML)`, pHome, nbaAnalysis.marketOdds?.hasRealOdds ? nbaAnalysis.marketOdds.bookmakerHomeOdds : void 0);
  } else if (nbaAnalysis.pAwayWin >= 68) {
    const hasAwayStarOut = (fixture.officialInjuries || []).some(
      (inj) => inj.teamName?.toLowerCase().includes(fixture.awayTeam.name.toLowerCase()) && inj.status === "Out"
    );
    if (!hasAwayStarOut) {
      const pAway = nbaAnalysis.pAwayWin / 100;
      addCandidate("NBA_MONEYLINE" /* NBA_MONEYLINE */, `Gana ${awayName} (ML)`, pAway, nbaAnalysis.marketOdds?.hasRealOdds ? nbaAnalysis.marketOdds.bookmakerAwayOdds : void 0);
    }
  }
  const isTrueNBA = fixture.league?.id === "nba" || (fixture.league?.name || "").toLowerCase() === "nba";
  if (isTrueNBA) {
    const nbaLineup = getNBALineupData(fixture);
    const allActiveStarters = [...nbaLineup.homeStarters, ...nbaLineup.awayStarters].filter(
      (p) => !p.isInjured && p.name && !p.name.includes("Titular") && !p.name.includes("Base") && !p.name.includes("P\xEDvot") && !p.name.includes("Escolta")
    );
    let added3pm = false;
    let addedPts = false;
    for (const player of allActiveStarters) {
      if (!added3pm && player.threePm >= 2.4) {
        const line3pm = Math.floor(player.threePm - 0.5) + 0.5;
        const probOver = poissonOver(player.threePm, line3pm) / 100;
        if (probOver >= 0.74) {
          addCandidate("NBA_PLAYER_THREES" /* NBA_PLAYER_THREES */, `${player.name}: M\xE1s de ${line3pm} Triples`, probOver);
          added3pm = true;
        }
      }
      if (!addedPts && player.ppg >= 22) {
        const safePtsLine = Math.floor(player.ppg - 4.5) + 0.5;
        const zPts = (safePtsLine - player.ppg) / 5.2;
        const probPts = Math.max(0.01, Math.min(0.96, 1 - normalCDF(zPts)));
        if (probPts >= 0.74) {
          addCandidate("NBA_PLAYER_POINTS" /* NBA_PLAYER_POINTS */, `${player.name}: M\xE1s de ${safePtsLine} Puntos`, probPts);
          addedPts = true;
        }
      }
      if (added3pm && addedPts) break;
    }
  }
  return suggestions;
}
function generateGMetricsNBABankerPicks(nbaFixtures) {
  if (!nbaFixtures || nbaFixtures.length === 0) return [];
  const eligible = nbaFixtures.filter(
    (f) => Boolean(f && f.id)
  );
  if (eligible.length === 0) return [];
  const results = [];
  for (const fixture of eligible) {
    const analysis = calculateNBAAnalysis(fixture);
    const resolvedEspnId = fixture.espnEventId || normalizeMatchId(fixture.id);
    const homeName = fixture.homeTeam?.name || "Local";
    const awayName = fixture.awayTeam?.name || "Visitante";
    const matchTitle = `${homeName} vs ${awayName}`;
    const leagueName = fixture.league?.name || "NBA";
    const isFiba = Boolean(fixture.league?.id && fixture.league.id !== "nba");
    const sigma = isFiba ? 11.5 : 13.5;
    const rawPreMatchTotal = analysis.preMatchTotalPoints ?? analysis.projectedTotalPoints;
    const marketTotal = fixture.externalOdds?.totalPoint ?? parseMarketLine(fixture.consensusOdds?.total);
    const preMatchTotal = typeof marketTotal === "number" && isFinite(marketTotal) && marketTotal >= 110 && marketTotal <= 270 ? Math.round((rawPreMatchTotal * 0.5 + marketTotal * 0.5) * 10) / 10 : rawPreMatchTotal;
    if (analysis.expectedPace <= 100.5) {
      const safeUnderLine = Math.floor(preMatchTotal + 13.5) + 0.5;
      const zUnder = (safeUnderLine - preMatchTotal) / sigma;
      const pUnder = Math.max(0.01, Math.min(0.96, normalCDF(zUnder)));
      const probUnderPct = Number((pUnder * 100).toFixed(1));
      if (probUnderPct >= 80) {
        const price = priceSelection(probUnderPct);
        results.push({
          id: `${fixture.id}_nba_banker_under`,
          fixtureId: fixture.id,
          espnEventId: resolvedEspnId,
          sport: "NBA",
          matchTitle,
          homeTeamName: homeName,
          awayTeamName: awayName,
          leagueName,
          matchDate: fixture.date,
          matchTime: fixture.time,
          marketKey: "NBA_UNDER_TOTAL",
          selectionLabel: `Menos de ${safeUnderLine} Puntos Totales`,
          categoryLabel: "Puntos Totales (Under Seguro)",
          betType: "BANKER",
          probability: probUnderPct,
          fairMinOdd: price.fairMinOdd,
          estimatedBookieOdd: price.odd,
          hasRealOdds: price.hasRealOdds,
          valueEdgePct: price.valueEdgePct,
          recommendedKellyStakePct: price.kellyStakePct,
          reasoning: `Colch\xF3n preventivo de +13.5 pts sobre el total anclado (${preMatchTotal} pts) en duelo de posesiones pausadas (${analysis.expectedPace} pace).`,
          tacticalFactor: "Control riguroso de posesi\xF3n y baja frecuencia de triples en transici\xF3n"
        });
      }
    } else {
      const safeOverLine = Math.floor(preMatchTotal - 12.5) + 0.5;
      const zOver = (safeOverLine - preMatchTotal) / sigma;
      const pOver = Math.max(0.01, Math.min(0.96, 1 - normalCDF(zOver)));
      const probOverPct = Number((pOver * 100).toFixed(1));
      if (probOverPct >= 80) {
        const price = priceSelection(probOverPct);
        results.push({
          id: `${fixture.id}_nba_banker_over`,
          fixtureId: fixture.id,
          espnEventId: resolvedEspnId,
          sport: "NBA",
          matchTitle,
          homeTeamName: homeName,
          awayTeamName: awayName,
          leagueName,
          matchDate: fixture.date,
          matchTime: fixture.time,
          marketKey: "NBA_OVER_TOTAL",
          selectionLabel: `M\xE1s de ${safeOverLine} Puntos Totales`,
          categoryLabel: "Puntos Totales (Over Seguro)",
          betType: "BANKER",
          probability: probOverPct,
          fairMinOdd: price.fairMinOdd,
          estimatedBookieOdd: price.odd,
          hasRealOdds: price.hasRealOdds,
          valueEdgePct: price.valueEdgePct,
          recommendedKellyStakePct: price.kellyStakePct,
          reasoning: `L\xEDnea con coj\xEDn el\xE1stico (-12.5 pts respecto al total anclado de ${preMatchTotal} pts) en duelo de ritmo r\xE1pido (${analysis.expectedPace} pace).`,
          tacticalFactor: `Ritmo proyectado (${analysis.expectedPace} posesiones) y anclaje de mercado`
        });
      }
    }
    const hasHomeStarOut = (fixture.officialInjuries || []).some(
      (inj) => inj.teamName?.toLowerCase().includes(fixture.homeTeam.name.toLowerCase()) && inj.status === "Out"
    );
    const hasAwayStarOut = (fixture.officialInjuries || []).some(
      (inj) => inj.teamName?.toLowerCase().includes(fixture.awayTeam.name.toLowerCase()) && inj.status === "Out"
    );
    const netDiff = fixture.homeTeam.netRating - fixture.awayTeam.netRating;
    const restAdvantage = fixture.homeTeam.restDays >= 1 && fixture.awayTeam.restDays === 0;
    const realHomeMl = fixture.externalOdds?.homeMoneyline || fixture.consensusOdds?.homeMoneyline;
    const realAwayMl = fixture.externalOdds?.awayMoneyline || fixture.consensusOdds?.awayMoneyline;
    let emittedMlSide = null;
    const isFairlyPriced = (prob, realOdd) => priceSelection(prob, realOdd).valueEdgePct >= -2;
    if (!hasHomeStarOut && analysis.pHomeWin >= 72 && (restAdvantage || netDiff >= 3.5) && isFairlyPriced(analysis.pHomeWin, realHomeMl)) {
      const prob = Number(analysis.pHomeWin.toFixed(1));
      const price = priceSelection(prob, realHomeMl);
      emittedMlSide = "HOME";
      results.push({
        id: `${fixture.id}_nba_banker_ml_home`,
        fixtureId: fixture.id,
        espnEventId: resolvedEspnId,
        sport: "NBA",
        matchTitle,
        homeTeamName: homeName,
        awayTeamName: awayName,
        leagueName,
        matchDate: fixture.date,
        matchTime: fixture.time,
        marketKey: "NBA_ML_HOME",
        selectionLabel: `Gana ${homeName} (ML)`,
        categoryLabel: "Ganador Directo (Moneyline)",
        betType: "BANKER",
        probability: prob,
        fairMinOdd: price.fairMinOdd,
        estimatedBookieOdd: price.odd,
        hasRealOdds: price.hasRealOdds,
        valueEdgePct: price.valueEdgePct,
        recommendedKellyStakePct: price.kellyStakePct,
        reasoning: `Solidez de local\xEDa con ${prob}% de probabilidad anclada al mercado, descanso (${fixture.homeTeam.restDays} vs ${fixture.awayTeam.restDays} d\xEDas) y sin bajas estelares.`,
        tacticalFactor: "Superioridad neta en rating ofensivo/defensivo y ventaja de descanso"
      });
    } else if (!hasAwayStarOut && analysis.pAwayWin >= 72 && netDiff <= -4 && isFairlyPriced(analysis.pAwayWin, realAwayMl)) {
      const prob = Number(analysis.pAwayWin.toFixed(1));
      const price = priceSelection(prob, realAwayMl);
      emittedMlSide = "AWAY";
      results.push({
        id: `${fixture.id}_nba_banker_ml_away`,
        fixtureId: fixture.id,
        espnEventId: resolvedEspnId,
        sport: "NBA",
        matchTitle,
        homeTeamName: homeName,
        awayTeamName: awayName,
        leagueName,
        matchDate: fixture.date,
        matchTime: fixture.time,
        marketKey: "NBA_ML_AWAY",
        selectionLabel: `Gana ${awayName} (ML)`,
        categoryLabel: "Ganador Directo (Moneyline)",
        betType: "BANKER",
        probability: prob,
        fairMinOdd: price.fairMinOdd,
        estimatedBookieOdd: price.odd,
        hasRealOdds: price.hasRealOdds,
        valueEdgePct: price.valueEdgePct,
        recommendedKellyStakePct: price.kellyStakePct,
        reasoning: `Dominio visitante proyectado (${prob}% anclado al mercado) con ventaja estructural de Net Rating y plantilla sana.`,
        tacticalFactor: "Superioridad estructural visitante confirmada por cuotas reales"
      });
    }
    if (!isFiba && !analysis.marketOdds?.marketDivergenceWarning) {
      if (emittedMlSide !== "HOME" && !hasHomeStarOut && typeof realHomeMl === "number" && Number.isFinite(realHomeMl) && realHomeMl >= 1.45 && realHomeMl <= 2.65 && analysis.pHomeWin >= 52) {
        const prob = Number(analysis.pHomeWin.toFixed(1));
        const price = priceSelection(prob, realHomeMl);
        const { odd: estimatedBookieOdd, valueEdgePct } = price;
        if (valueEdgePct >= 3 && valueEdgePct <= 15) {
          results.push({
            id: `${fixture.id}_nba_hv_ml_home`,
            fixtureId: fixture.id,
            espnEventId: resolvedEspnId,
            sport: "NBA",
            matchTitle,
            homeTeamName: homeName,
            awayTeamName: awayName,
            leagueName,
            matchDate: fixture.date,
            matchTime: fixture.time,
            marketKey: "NBA_ML_HOME",
            selectionLabel: `Gana ${homeName} (ML)`,
            categoryLabel: "Ganador Directo NBA (+EV Real)",
            betType: "HIGH_VALUE",
            probability: prob,
            fairMinOdd: price.fairMinOdd,
            estimatedBookieOdd: price.odd,
            hasRealOdds: price.hasRealOdds,
            valueEdgePct: price.valueEdgePct,
            recommendedKellyStakePct: price.kellyStakePct,
            reasoning: `Ventaja +EV real (+${valueEdgePct}%) sobre cuota de mercado @${estimatedBookieOdd.toFixed(2)}: probabilidad anclada ${prob}% vs impl\xEDcita ${(100 / estimatedBookieOdd).toFixed(1)}%.`,
            tacticalFactor: "Desajuste verificado en Moneyline NBA con plantilla sana"
          });
        }
      }
      if (emittedMlSide !== "AWAY" && !hasAwayStarOut && typeof realAwayMl === "number" && Number.isFinite(realAwayMl) && realAwayMl >= 1.45 && realAwayMl <= 2.65 && analysis.pAwayWin >= 50) {
        const prob = Number(analysis.pAwayWin.toFixed(1));
        const price = priceSelection(prob, realAwayMl);
        const { odd: estimatedBookieOdd, valueEdgePct } = price;
        if (valueEdgePct >= 3 && valueEdgePct <= 15) {
          results.push({
            id: `${fixture.id}_nba_hv_ml_away`,
            fixtureId: fixture.id,
            espnEventId: resolvedEspnId,
            sport: "NBA",
            matchTitle,
            homeTeamName: homeName,
            awayTeamName: awayName,
            leagueName,
            matchDate: fixture.date,
            matchTime: fixture.time,
            marketKey: "NBA_ML_AWAY",
            selectionLabel: `Gana ${awayName} (ML)`,
            categoryLabel: "Ganador Directo NBA (+EV Real)",
            betType: "HIGH_VALUE",
            probability: prob,
            fairMinOdd: price.fairMinOdd,
            estimatedBookieOdd: price.odd,
            hasRealOdds: price.hasRealOdds,
            valueEdgePct: price.valueEdgePct,
            recommendedKellyStakePct: price.kellyStakePct,
            reasoning: `Ventaja +EV real (+${valueEdgePct}%) en visitante sobre cuota @${estimatedBookieOdd.toFixed(2)}: probabilidad anclada ${prob}% vs impl\xEDcita ${(100 / estimatedBookieOdd).toFixed(1)}%.`,
            tacticalFactor: "Superioridad visitante NBA infravalorada por el mercado"
          });
        }
      }
    }
  }
  return results;
}

// src/services/mathEngine.ts
var analysisCache = /* @__PURE__ */ new Map();
function calculateMatchAnalysis(fixture) {
  const liveCornersKey = fixture.liveStats ? `_c${fixture.liveStats.home.corners}_${fixture.liveStats.away.corners}_y${fixture.liveStats.home.yellowCards}_${fixture.liveStats.away.yellowCards}` : "";
  const liveScoreKey = (fixture.status === "IN_PLAY" || fixture.status === "FINISHED") && fixture.currentScore ? `${fixture.id}_live_${fixture.currentScore.home}_${fixture.currentScore.away}_${fixture.currentScore.minute || 0}${liveCornersKey}` : `${fixture.id}${liveCornersKey}`;
  if (liveScoreKey && analysisCache.has(liveScoreKey)) {
    return analysisCache.get(liveScoreKey);
  }
  const homeTeam = fixture.homeTeam || { id: "h", name: "Local", shortName: "Local", restHours: 96, attackStrength: 1.35, defenseStrength: 0.9 };
  const awayTeam = fixture.awayTeam || { id: "a", name: "Visita", shortName: "Visita", restHours: 96, attackStrength: 1.15, defenseStrength: 1.05 };
  const league = fixture.league || { id: "l", name: "Liga Oficial", avgGoalsPerMatch: 2.7 };
  const derbyOrRivalry = fixture.derbyOrRivalry;
  const referee = fixture.referee || { name: "\xC1rbitro Oficial", avgYellowCards: 4.1, avgRedCards: 0.16, rigor: "Equilibrado" };
  const travel = fixture.travel || { awayDistanceKm: 180, awayFlightHours: 0.5 };
  const homeShort = homeTeam?.shortName || homeTeam?.name || "Local";
  const awayShort = awayTeam?.shortName || awayTeam?.name || "Visita";
  const homeRestHours = Number(homeTeam.restHours ?? 96) || 96;
  const awayRestHours = Number(awayTeam.restHours ?? 96) || 96;
  const homeRestPenalty = homeRestHours < 72 ? Math.min(0.09, 0.05 + (72 - homeRestHours) / 72 * 0.04) : 0;
  const awayRestPenalty = awayRestHours < 72 ? Math.min(0.09, 0.05 + (72 - awayRestHours) / 72 * 0.04) : 0;
  const awayTravelPenalty = travel.awayFlightHours > 3 ? Math.min(0.05, 0.02 + (travel.awayFlightHours - 3) * 0.01) : 0;
  const awayTotalPenalty = Math.min(0.12, awayRestPenalty + awayTravelPenalty);
  const fatigue = {
    homeRestHours,
    awayRestHours,
    awayTravelKm: travel.awayDistanceKm,
    awayTravelHours: travel.awayFlightHours,
    awayPenaltyPercent: Math.round(awayTotalPenalty * 1e3) / 10,
    homePenaltyPercent: Math.round(homeRestPenalty * 1e3) / 10,
    fatigueDiagnosis: awayTotalPenalty > 0.07 ? `Desgaste severo en el cuadro visitante: ${awayRestHours}h de descanso y ${travel.awayDistanceKm}km de traslado. Penalizaci\xF3n de -${(awayTotalPenalty * 100).toFixed(1)}% en xG.` : awayTotalPenalty > 0.03 ? `Fatiga moderada para ${awayShort} (${awayRestHours}h de recuperaci\xF3n). Ligera desventaja de fondo f\xEDsico.` : `Condici\xF3n atl\xE9tica \xF3ptima en ambos planteles (>72h de recuperaci\xF3n entre competencias).`
  };
  const eloBt = evaluateEloAndBradleyTerry(homeTeam, awayTeam, homeRestPenalty, awayTotalPenalty);
  const leagueMean = league.avgGoalsPerMatch ? league.avgGoalsPerMatch / 2 : 1.35;
  const homeAdvantageFactor = 1.15;
  const homeAttack = Number(homeTeam.attackStrength) || 1.35;
  const awayAttack = Number(awayTeam.attackStrength) || 1.15;
  const homeDefense = Number(homeTeam.defenseStrength) || 0.9;
  const awayDefense = Number(awayTeam.defenseStrength) || 1.05;
  let lambdaHome = leagueMean * homeAttack * awayDefense * homeAdvantageFactor * (1 - homeRestPenalty);
  let lambdaAway = leagueMean * awayAttack * homeDefense * (1 - awayTotalPenalty);
  if (isNaN(lambdaHome) || lambdaHome <= 0) lambdaHome = 1.45;
  if (isNaN(lambdaAway) || lambdaAway <= 0) lambdaAway = 1.1;
  const lineup = getSoccerLineupData({ ...fixture, liveRosters: void 0 });
  const homeInjured = [...lineup.homeStarters, ...lineup.homeSubstitutes].filter((p) => p.isInjured);
  const awayInjured = [...lineup.awayStarters, ...lineup.awaySubstitutes].filter((p) => p.isInjured);
  homeInjured.forEach((p) => {
    if (p.position === "DEL" || p.position === "MED") lambdaHome *= 0.94;
    if (p.position === "DEF" || p.position === "POR") lambdaAway *= 1.05;
  });
  awayInjured.forEach((p) => {
    if (p.position === "DEL" || p.position === "MED") lambdaAway *= 0.94;
    if (p.position === "DEF" || p.position === "POR") lambdaHome *= 1.05;
  });
  lambdaHome = shrinkLambdaBayesian(lambdaHome, leagueMean, eloBt.formConsistencyScore);
  lambdaAway = shrinkLambdaBayesian(lambdaAway, leagueMean, eloBt.formConsistencyScore);
  lambdaHome = Math.max(0.35, Math.round(lambdaHome * 100) / 100);
  lambdaAway = Math.max(0.28, Math.round(lambdaAway * 100) / 100);
  const totalXG = Math.round((lambdaHome + lambdaAway) * 100) / 100;
  const dcOutcome = outcomeProbabilities(buildScoreMatrix(lambdaHome, lambdaAway));
  let pHomeWin = Math.round((70 * dcOutcome.home + 0.3 * eloBt.eloHomeWinProb) * 10) / 10;
  let pDraw = Math.round((70 * dcOutcome.draw + 0.3 * eloBt.eloDrawProb) * 10) / 10;
  let pAwayWin = Math.round((70 * dcOutcome.away + 0.3 * eloBt.eloAwayWinProb) * 10) / 10;
  const extHomeOdd = fixture.externalOdds?.homeOdds;
  const extDrawOdd = fixture.externalOdds?.drawOdds;
  const extAwayOdd = fixture.externalOdds?.awayOdds;
  const hasRealSoccerOdds = Boolean(
    typeof extHomeOdd === "number" && typeof extAwayOdd === "number" && isFinite(extHomeOdd) && isFinite(extAwayOdd) && extHomeOdd >= 1.03 && extHomeOdd <= 35 && extAwayOdd >= 1.03 && extAwayOdd <= 35 && (!extDrawOdd || isFinite(extDrawOdd) && extDrawOdd >= 1.5 && extDrawOdd <= 25)
  );
  if (hasRealSoccerOdds && extHomeOdd && extAwayOdd) {
    const invH = 1 / extHomeOdd;
    const invA = 1 / extAwayOdd;
    const invD = extDrawOdd ? 1 / extDrawOdd : Math.max(0.14, 1.06 - invH - invA);
    const overround = invH + invD + invA;
    if (overround >= 0.96 && overround <= 1.25) {
      const mktH = invH / overround * 100;
      const mktD = invD / overround * 100;
      const mktA = invA / overround * 100;
      const maxDiv = Math.max(Math.abs(pHomeWin - mktH), Math.abs(pAwayWin - mktA));
      const modelWeight = maxDiv <= 15 ? 0.45 : 0.25;
      const mktWeight = 1 - modelWeight;
      pHomeWin = Math.round((pHomeWin * modelWeight + mktH * mktWeight) * 10) / 10;
      pDraw = Math.round((pDraw * modelWeight + mktD * mktWeight) * 10) / 10;
      pAwayWin = Math.round((pAwayWin * modelWeight + mktA * mktWeight) * 10) / 10;
    }
  }
  const diff1x2 = 100 - (pHomeWin + pDraw + pAwayWin);
  pDraw = Math.max(1, Math.round((pDraw + diff1x2) * 10) / 10);
  const reconciled = reconcileScoreModel(lambdaHome, lambdaAway, {
    home: pHomeWin,
    draw: pDraw,
    away: pAwayWin
  });
  lambdaHome = Math.round(reconciled.lambdaHome * 100) / 100;
  lambdaAway = Math.round((totalXG - lambdaHome) * 100) / 100;
  let bttsYesProb = 0;
  let over15Prob = 0;
  let over25Prob = 0;
  let over35Prob = 0;
  let closeMatchProb = 0;
  let wideWinProb = 0;
  const scoreRankList = [];
  const scoreMatrix = reconciled.matrix.map(
    (row, x) => row.map((cell, y) => {
      const pct = cell * 100;
      if (x >= 1 && y >= 1) bttsYesProb += pct;
      if (x + y > 1.5) over15Prob += pct;
      if (x + y > 2.5) over25Prob += pct;
      if (x + y > 3.5) over35Prob += pct;
      if (Math.abs(x - y) <= 1) closeMatchProb += pct;
      else wideWinProb += pct;
      scoreRankList.push({ score: `${x}-${y}`, home: x, away: y, probability: Math.round(pct * 10) / 10 });
      return Math.round(pct * 100) / 100;
    })
  );
  const fairOddsHome = pHomeWin > 0 ? Math.round(100 / pHomeWin * 100) / 100 : 99;
  const fairOddsDraw = pDraw > 0 ? Math.round(100 / pDraw * 100) / 100 : 99;
  const fairOddsAway = pAwayWin > 0 ? Math.round(100 / pAwayWin * 100) / 100 : 99;
  scoreRankList.sort((a, b) => b.probability - a.probability);
  const mostLikelyScores = scoreRankList.slice(0, 5);
  const dixonColes = {
    lambdaHome,
    lambdaAway,
    totalXG,
    pHomeWin,
    pDraw,
    pAwayWin,
    fairOddsHome,
    fairOddsDraw,
    fairOddsAway,
    scoreMatrix,
    mostLikelyScores
  };
  const isTopClash = homeTeam.rank <= 4 && awayTeam.rank <= 4;
  const isRelegationBattle = homeTeam.rank >= 17 || awayTeam.rank >= 17;
  const isDirectTableFight = Math.abs(homeTeam.rank - awayTeam.rank) <= 3;
  let urgencyScore = 5;
  let homeContext = "Zona Media de la Tabla";
  let awayContext = "Zona Media de la Tabla";
  if (homeTeam.rank <= 2) homeContext = "Pelea frontal por el Liderato y Campeonato";
  else if (homeTeam.rank <= 4) homeContext = "Puestos de Clasificaci\xF3n a Champions League";
  else if (homeTeam.rank <= 7) homeContext = "Aspiraci\xF3n a Copas Europeas / Internacionales";
  else if (homeTeam.rank >= 18) homeContext = "Zona Cr\xEDtica de Descenso Directo";
  else if (homeTeam.rank >= 16) homeContext = "Alerta de Permanencia en Primera Divisi\xF3n";
  if (awayTeam.rank <= 2) awayContext = "Pelea frontal por el Liderato y Campeonato";
  else if (awayTeam.rank <= 4) awayContext = "Puestos de Clasificaci\xF3n a Champions League";
  else if (awayTeam.rank <= 7) awayContext = "Aspiraci\xF3n a Copas Europeas / Internacionales";
  else if (awayTeam.rank >= 18) awayContext = "Zona Cr\xEDtica de Descenso Directo";
  else if (awayTeam.rank >= 16) awayContext = "Alerta de Permanencia en Primera Divisi\xF3n";
  if (isTopClash) urgencyScore += 3;
  if (isRelegationBattle) urgencyScore += 2;
  if (derbyOrRivalry) urgencyScore += 3;
  if (isDirectTableFight) urgencyScore += 1;
  urgencyScore = Math.min(10, Math.max(3, urgencyScore));
  const urgency = {
    homeRank: homeTeam.rank,
    awayRank: awayTeam.rank,
    homePoints: homeTeam.points,
    awayPoints: awayTeam.points,
    homeContext,
    awayContext,
    urgencyIndex: urgencyScore,
    motivationSummary: derbyOrRivalry ? `M\xE1xima fricci\xF3n: Derbi / Cl\xE1sico con ${urgencyScore}/10 en \xEDndice de urgencia. Tensi\xF3n multiplicada por rivalidad hist\xF3rica.` : isTopClash ? `Choque en la c\xFAspide (${homeTeam.rank}\xBA vs ${awayTeam.rank}\xBA): Duelo directo por el t\xEDtulo con urgencia ${urgencyScore}/10.` : isRelegationBattle ? `Partidazo dram\xE1tico por la permanencia. Puntos cruciales para evitar el descenso directo.` : `Encuentro de alta demanda competitiva en calendario regular (${urgencyScore}/10 de urgencia).`
  };
  const expected1stHalfGoals = Math.round(totalXG * 0.435 * 100) / 100;
  const expected2ndHalfGoals = Math.round(totalXG * 0.565 * 100) / 100;
  const firstHalfPercent = 31.5;
  const secondHalfPercent = 48;
  const equalPercent = 20.5;
  const firstHalfGoalProb = Math.min(92, Math.round((1 - Math.exp(-expected1stHalfGoals)) * 1e3) / 10);
  const secondHalfGoalProb = Math.min(94, Math.round((1 - Math.exp(-expected2ndHalfGoals)) * 1e3) / 10);
  const halfGoals = {
    firstHalfPercent,
    secondHalfPercent,
    equalPercent,
    expected1stHalfGoals,
    expected2ndHalfGoals,
    rationale: `El modelo proyecta mayor resoluci\xF3n en la 2\xAA Mitad (${secondHalfGoalProb}% de prob. de gol en 2T vs ${firstHalfGoalProb}% en 1T), producto del desgaste f\xEDsico y los ajustes t\xE1cticos (${expected2ndHalfGoals} xG en 2T vs ${expected1stHalfGoals} xG en 1T).`
  };
  const calibratedGoals = calibrateGoalsMarketsWithLogisticRegression(
    {
      bttsYes: bttsYesProb,
      over15: over15Prob,
      over25: over25Prob,
      over35: over35Prob
    },
    {
      lambdaHome,
      lambdaAway,
      totalXG,
      urgencyScore,
      homeAttack,
      awayAttack,
      homeDefense,
      awayDefense
    }
  );
  const bttsYes = calibratedGoals.bttsYes;
  const bttsNo = Math.round((100 - bttsYes) * 10) / 10;
  const over15 = calibratedGoals.over15;
  const under15 = Math.round((100 - over15) * 10) / 10;
  const over25 = calibratedGoals.over25;
  const under25 = Math.round((100 - over25) * 10) / 10;
  const over35 = calibratedGoals.over35;
  const under35 = Math.round((100 - over35) * 10) / 10;
  const doubleChance1X = Math.min(96, Math.round((pHomeWin + pDraw) * 10) / 10);
  const doubleChanceX2 = Math.min(96, Math.round((pAwayWin + pDraw) * 10) / 10);
  const doubleChance12 = Math.min(96, Math.round((pHomeWin + pAwayWin) * 10) / 10);
  const goalsMarket = {
    bttsYes,
    bttsNo,
    over15,
    under15,
    over25,
    under25,
    over35,
    under35,
    doubleChance1X,
    doubleChanceX2,
    doubleChance12,
    firstHalfGoalProb,
    secondHalfGoalProb
  };
  const isLiveOrDone = fixture.status === "IN_PLAY" || fixture.status === "FINISHED";
  const homeShotsAvg = Number(homeTeam.avgShotsPerMatch ?? 13) || 13;
  const homeSOTAvg = Number(homeTeam.avgShotsOnTarget ?? 4.5) || 4.5;
  const awayShotsAvg = Number(awayTeam.avgShotsPerMatch ?? 10.5) || 10.5;
  const awaySOTAvg = Number(awayTeam.avgShotsOnTarget ?? 3.6) || 3.6;
  const baseHomeShots = homeShotsAvg * (awayDefense * 0.95);
  const baseHomeSOT = homeSOTAvg * (awayDefense * 0.92);
  const baseAwayShots = awayShotsAvg * (homeDefense * 0.9) * (1 - awayTotalPenalty);
  const baseAwaySOT = awaySOTAvg * (homeDefense * 0.9) * (1 - awayTotalPenalty);
  const homeTotalShots = Math.round(baseHomeShots * 10) / 10;
  const homeShotsOnTarget = Math.round(baseHomeSOT * 10) / 10;
  const awayTotalShots = Math.round(baseAwayShots * 10) / 10;
  const awayShotsOnTarget = Math.round(baseAwaySOT * 10) / 10;
  const homeStarObj = homeTeam.starPlayer || {
    name: `${homeShort} #9`,
    position: "DEL",
    goalConversionRate: 0.24,
    expectedShots: 2.8,
    expectedShotsOnTarget: 1.2
  };
  const awayStarObj = awayTeam.starPlayer || {
    name: `${awayShort} #9`,
    position: "DEL",
    goalConversionRate: 0.23,
    expectedShots: 2.5,
    expectedShotsOnTarget: 1.1
  };
  const homeStrikerLambda = lambdaHome * 0.38 * ((homeStarObj.goalConversionRate || 0.24) / 0.25);
  const homeStrikerGoalProb = Math.round((1 - Math.exp(-homeStrikerLambda)) * 1e3) / 10;
  const awayStrikerLambda = lambdaAway * 0.4 * ((awayStarObj.goalConversionRate || 0.23) / 0.25);
  const awayStrikerGoalProb = Math.round((1 - Math.exp(-awayStrikerLambda)) * 1e3) / 10;
  const resolvedHomeStarName = resolveTeamStarPlayerName(
    homeTeam.name,
    homeStarObj.name,
    fixture.liveRosters?.homeStarters
  );
  const resolvedAwayStarName = resolveTeamStarPlayerName(
    awayTeam.name,
    awayStarObj.name,
    fixture.liveRosters?.awayStarters
  );
  const shotsAndPlayers = {
    homeTotalShots,
    homeShotsOnTarget,
    awayTotalShots,
    awayShotsOnTarget,
    homeStar: {
      name: resolvedHomeStarName,
      position: homeStarObj.position || "DEL",
      expectedShots: Math.round((homeStarObj.expectedShots || 2.8) * (awayDefense * 0.96) * 10) / 10,
      expectedShotsOnTarget: Math.round((homeStarObj.expectedShotsOnTarget || 1.2) * (awayDefense * 0.95) * 10) / 10,
      anytimeGoalProb: homeStrikerGoalProb
    },
    awayStar: {
      name: resolvedAwayStarName,
      position: awayStarObj.position || "DEL",
      expectedShots: Math.round((awayStarObj.expectedShots || 2.5) * (1 - awayTotalPenalty) * 10) / 10,
      expectedShotsOnTarget: Math.round((awayStarObj.expectedShotsOnTarget || 1.1) * (1 - awayTotalPenalty) * 10) / 10,
      anytimeGoalProb: awayStrikerGoalProb
    }
  };
  const cornersReg = predictCornersByMultipleRegression({
    baseHomeShots,
    baseAwayShots,
    homeAttack,
    awayAttack,
    urgencyScore,
    derbyOrRivalry: Boolean(derbyOrRivalry),
    eloDiffWithHomeAdvantage: eloBt.homeEloRating + 45 - eloBt.awayEloRating,
    homeAvgCornersFor: 5.4,
    awayAvgCornersFor: 4.5
  });
  const lambdaHomeCorners = cornersReg.lambdaHomeCorners;
  const lambdaAwayCorners = cornersReg.lambdaAwayCorners;
  const expectedTotalCorners = cornersReg.expectedTotalCorners;
  const calcCornerOverProb = (lineFloor) => {
    return Math.round((1 - negativeBinomialCdf(lineFloor, expectedTotalCorners, DEFAULT_DISPERSION_R.corners)) * 1e3) / 10;
  };
  const cornersOver75 = calcCornerOverProb(7);
  const cornersOver85 = calcCornerOverProb(8);
  const cornersOver95 = calcCornerOverProb(9);
  const cornersOver105 = calcCornerOverProb(10);
  const cornersUnder95 = Math.round((100 - cornersOver95) * 10) / 10;
  const cornersUnder105 = Math.round((100 - cornersOver105) * 10) / 10;
  const optimalCorner = selectOptimalCornerLineByDecisionTree({
    expectedTotalCorners,
    cornersOver75,
    cornersOver85,
    cornersOver95,
    cornersUnder95,
    cornersUnder105
  });
  const recommendedCornerLine = optimalCorner.recommendedCornerLine;
  const recommendedCornerProb = optimalCorner.recommendedCornerProb;
  const recommendedCornerOdd = optimalCorner.recommendedCornerOdd;
  const cornersMarket = {
    lambdaHomeCorners,
    lambdaAwayCorners,
    expectedTotalCorners,
    over75: cornersOver75,
    over85: cornersOver85,
    over95: cornersOver95,
    over105: cornersOver105,
    under95: cornersUnder95,
    under105: cornersUnder105,
    recommendedLine: recommendedCornerLine,
    recommendedProb: recommendedCornerProb,
    recommendedOdd: recommendedCornerOdd
  };
  const cardsReg = predictCardsByMultipleRegression({
    refereeAvgYellowCards: referee.avgYellowCards,
    refereeRigor: referee.rigor,
    derbyOrRivalry: Boolean(derbyOrRivalry),
    isTopClash,
    isRelegationBattle,
    homeAttackStrength: homeAttack,
    awayAttackStrength: awayAttack,
    urgencyIndex: urgencyScore
  });
  const tensionFactor = cardsReg.tensionFactor;
  const expectedYellowCards = cardsReg.expectedYellowCards;
  const expectedHomeYellows = cardsReg.expectedHomeYellows;
  const expectedAwayYellows = cardsReg.expectedAwayYellows;
  const calcCardsOverProb = (lineFloor) => {
    return Math.round((1 - negativeBinomialCdf(lineFloor, expectedYellowCards, DEFAULT_DISPERSION_R.cards)) * 1e3) / 10;
  };
  const over35CardsProb = calcCardsOverProb(3);
  const over45CardsProb = calcCardsOverProb(4);
  const under45CardsProb = Math.round((100 - over45CardsProb) * 10) / 10;
  const under55CardsProb = Math.round((100 - calcCardsOverProb(5)) * 10) / 10;
  const optimalCard = selectOptimalCardLineByDecisionTree({
    expectedYellowCards,
    over35CardsProb,
    over45CardsProb,
    under45CardsProb,
    under55CardsProb,
    refereeRigor: referee.rigor
  });
  const recommendedCardPick = optimalCard.recommendedCardPick;
  const recommendedCardProb = optimalCard.recommendedCardProb;
  const recommendedCardOdd = optimalCard.recommendedCardOdd;
  const baseRed = referee.avgRedCards || 0.16;
  const expectedRedCards = Math.round(Math.min(0.35, Math.max(0.08, baseRed * tensionFactor)) * 100) / 100;
  const redCardRiskPercent = Math.round((1 - Math.exp(-expectedRedCards)) * 1e3) / 10;
  const refereeCards = {
    refereeName: referee.name,
    rigor: referee.rigor,
    rigorFactor: 1,
    matchTensionFactor: Math.round(tensionFactor * 100) / 100,
    expectedYellowCards,
    expectedHomeYellows,
    expectedAwayYellows,
    expectedRedCards,
    redCardRiskPercent,
    over35CardsProb,
    over45CardsProb,
    under45CardsProb,
    under55CardsProb,
    recommendedCardPick,
    recommendedCardProb,
    recommendedCardOdd,
    tensionExplanation: isLiveOrDone && fixture.liveStats ? `En tiempo real: ${fixture.liveStats.home.yellowCards + fixture.liveStats.away.yellowCards} \u{1F7E8} (${fixture.liveStats.home.yellowCards} ${homeShort} / ${fixture.liveStats.away.yellowCards} ${awayShort}). Proyecci\xF3n final: ~${expectedYellowCards} amarillas.` : referee.rigor === "Severo" ? `\xC1rbitro estricto (${referee.name}). Se proyectan ~${expectedYellowCards} amarillas (${expectedHomeYellows} ${homeShort} / ${expectedAwayYellows} ${awayShort}).` : referee.rigor === "Flexible" ? `\xC1rbitro permisivo (${referee.name}). Tiende a dar fluidez con ~${expectedYellowCards} amarillas (${expectedHomeYellows} ${homeShort} / ${expectedAwayYellows} ${awayShort}).` : `\xC1rbitro equilibrado (${referee.name}). Promedio estimado de ${expectedYellowCards} amarillas (${expectedHomeYellows} ${homeShort} / ${expectedAwayYellows} ${awayShort}).`
  };
  const lateGoalLambda = totalXG * 0.28 * (urgencyScore >= 7 ? 1.15 : 1);
  const lateGoalPercent = Math.round((1 - Math.exp(-lateGoalLambda)) * 1e3) / 10;
  const dramaRating = lateGoalPercent >= 62 ? "Alta Intensidad" : lateGoalPercent >= 48 ? "Media Intensidad" : "Partido Controlado";
  const lateGoals = {
    lateGoalPercent,
    dramaRating,
    rationale: lateGoalPercent >= 60 ? `Probabilidad cr\xEDtica de gol tard\xEDo del ${lateGoalPercent}% en el tramo final (min 75-90+), propulsado por la necesidad urgente de puntos y la apertura de l\xEDneas.` : `Estimaci\xF3n est\xE1ndar de gol en el cierre (${lateGoalPercent}%). Menor riesgo de colapso defensivo tard\xEDo.`
  };
  const homeCleanSheetPercent = Math.round(Math.exp(-lambdaAway) * 1e3) / 10;
  const awayCleanSheetPercent = Math.round(Math.exp(-lambdaHome) * 1e3) / 10;
  const cleanSheet = {
    homeCleanSheetPercent,
    awayCleanSheetPercent,
    homeDefenseRating: homeCleanSheetPercent >= 40 ? "Defensa de Hierro" : homeCleanSheetPercent >= 28 ? "Solidez Moderada" : "Permisiva / Vulnerable",
    awayDefenseRating: awayCleanSheetPercent >= 35 ? "Bloque Bajo Resiliente" : awayCleanSheetPercent >= 22 ? "Solidez Moderada" : "Riesgo Alto de Encajar"
  };
  const closeMatchPercent = Math.round(closeMatchProb * 10) / 10;
  const wideWinPercent = Math.round(wideWinProb * 10) / 10;
  const bookmakerHomeOdds = hasRealSoccerOdds && extHomeOdd ? extHomeOdd : fairOddsHome;
  const bookmakerDrawOdds = hasRealSoccerOdds && extDrawOdd ? extDrawOdd : fairOddsDraw;
  const bookmakerAwayOdds = hasRealSoccerOdds && extAwayOdd ? extAwayOdd : fairOddsAway;
  const impliedHomeProb = Math.round(1 / bookmakerHomeOdds * 1e3) / 10;
  const impliedDrawProb = Math.round(1 / bookmakerDrawOdds * 1e3) / 10;
  const impliedAwayProb = Math.round(1 / bookmakerAwayOdds * 1e3) / 10;
  const [fairMarketHomeProb, fairMarketDrawProb, fairMarketAwayProb] = removeOverround([
    bookmakerHomeOdds,
    bookmakerDrawOdds,
    bookmakerAwayOdds
  ]);
  const blendedHomeProb = blendModelWithFairMarket(pHomeWin, fairMarketHomeProb);
  const blendedDrawProb = blendModelWithFairMarket(pDraw, fairMarketDrawProb);
  const blendedAwayProb = blendModelWithFairMarket(pAwayWin, fairMarketAwayProb);
  let valueBetDetected = false;
  let valueSide;
  let valueEdgePercent;
  let valueExplanation;
  const edgeHome = Math.round((blendedHomeProb - impliedHomeProb) * 10) / 10;
  const edgeAway = Math.round((blendedAwayProb - impliedAwayProb) * 10) / 10;
  const edgeDraw = Math.round((blendedDrawProb - impliedDrawProb) * 10) / 10;
  if (hasRealSoccerOdds) {
    if (edgeHome >= 4) {
      valueBetDetected = true;
      valueSide = "1";
      valueEdgePercent = edgeHome;
      valueExplanation = `Ventaja en ${homeShort}: Probabilidad calibrada (65% modelo / 35% mercado justo) de ${blendedHomeProb}% vs cuota real ${bookmakerHomeOdds.toFixed(2)} (implica ${impliedHomeProb}%). Valor neto de +${edgeHome}%.`;
    } else if (edgeAway >= 4) {
      valueBetDetected = true;
      valueSide = "2";
      valueEdgePercent = edgeAway;
      valueExplanation = `Ventaja en ${awayShort}: Probabilidad calibrada (65% modelo / 35% mercado justo) de ${blendedAwayProb}% vs cuota real ${bookmakerAwayOdds.toFixed(2)} (implica ${impliedAwayProb}%). Valor neto de +${edgeAway}%.`;
    } else if (edgeDraw >= 4.5) {
      valueBetDetected = true;
      valueSide = "X";
      valueEdgePercent = edgeDraw;
      valueExplanation = `Ventaja en Empate: Probabilidad calibrada (65% modelo / 35% mercado justo) de ${blendedDrawProb}% vs cuota real ${bookmakerDrawOdds.toFixed(2)} (implica ${impliedDrawProb}%). Valor neto de +${edgeDraw}%.`;
    }
  }
  const marketOdds = {
    provider: hasRealSoccerOdds ? fixture.externalOdds?.provider || "Consenso Real de Mercado (ESPN)" : "L\xEDnea Justa del Modelo (Sin cuota externa)",
    bookmakerHomeOdds,
    bookmakerDrawOdds,
    bookmakerAwayOdds,
    impliedHomeProb,
    impliedDrawProb,
    impliedAwayProb,
    hasRealOdds: hasRealSoccerOdds,
    valueBetDetected,
    valueSide,
    valueEdgePercent,
    valueExplanation
  };
  const candidatePicks = [];
  const maxWinnerProb = Math.max(pHomeWin, pAwayWin);
  if (doubleChance1X >= doubleChanceX2 && doubleChance1X >= 64 && doubleChance1X <= 87) {
    const odd = Math.max(1.2, Math.round(100 / doubleChance1X * 100) / 100);
    candidatePicks.push({
      id: "dc_1x",
      category: "DOUBLE_CHANCE",
      categoryLabel: "\u{1F6E1}\uFE0F Doble Oportunidad",
      label: `Gana o Empata ${homeShort} (1X)`,
      plainTitle: `${homeShort} gana o empata el partido (Doble Oportunidad 1X)`,
      probability: doubleChance1X,
      fairOdd: odd,
      riskLevel: doubleChance1X >= 72 ? "Riesgo Bajo" : "Riesgo Moderado",
      whySaferThanWinner: `Elegir solo ganador directo tiene ${pHomeWin}% de \xE9xito, pero cubriendo tambi\xE9n el empate (${pDraw}%) subes tu probabilidad real al ${doubleChance1X}%.`,
      stepByStepGuide: {
        step1: `Entra al partido y busca la secci\xF3n llamada "Doble Oportunidad".`,
        step2: `Selecciona la opci\xF3n "1X" o "${homeShort} o Empate".`,
        step3: `Ganas tu apuesta si ${homeShort} gana O si el partido termina empatado.`
      },
      glossaryTerm: {
        term: "Doble Oportunidad (1X)",
        definition: "Apuesta donde cubres 2 de los 3 resultados posibles del partido al mismo tiempo (Victoria Local + Empate).",
        example: `Si queda 1-0, 2-0, 0-0 o 1-1, ganas la apuesta. Solo pierdes si gana ${awayShort}.`
      }
    });
  } else if (doubleChanceX2 > doubleChance1X && doubleChanceX2 >= 64 && doubleChanceX2 <= 87) {
    const odd = Math.max(1.2, Math.round(100 / doubleChanceX2 * 100) / 100);
    candidatePicks.push({
      id: "dc_x2",
      category: "DOUBLE_CHANCE",
      categoryLabel: "\u{1F6E1}\uFE0F Doble Oportunidad",
      label: `Gana o Empata ${awayShort} (X2)`,
      plainTitle: `${awayShort} gana o empata el partido (Doble Oportunidad X2)`,
      probability: doubleChanceX2,
      fairOdd: odd,
      riskLevel: doubleChanceX2 >= 72 ? "Riesgo Bajo" : "Riesgo Moderado",
      whySaferThanWinner: `Apostar solo a que gana ${awayShort} tiene ${pAwayWin}%, mientras que sumando el empate (${pDraw}%) aseguras un ${doubleChanceX2}% de probabilidad real.`,
      stepByStepGuide: {
        step1: `Busca dentro del partido el mercado "Doble Oportunidad".`,
        step2: `Marca la casilla "X2" o "Empate o ${awayShort}".`,
        step3: `Cobras si ${awayShort} gana por cualquier marcador o si empatan.`
      },
      glossaryTerm: {
        term: "Doble Oportunidad (X2)",
        definition: "Te permite ganar con dos resultados: si gana el equipo visitante o si el partido termina en empate.",
        example: `Si el partido queda 0-0, 1-1 o gana ${awayShort} 0-1, t\xFA ganas.`
      }
    });
  }
  candidatePicks.push({
    id: "corners_best",
    category: "CORNERS",
    categoryLabel: "\u{1F6A9} Tiros de Esquina",
    label: `${recommendedCornerLine} (${expectedTotalCorners} proy.)`,
    plainTitle: `${recommendedCornerLine} en total (${expectedTotalCorners} proyectados)`,
    probability: recommendedCornerProb,
    fairOdd: recommendedCornerOdd,
    riskLevel: recommendedCornerProb >= 70 ? "Riesgo Bajo" : "Riesgo Moderado",
    whySaferThanWinner: `No importa qui\xE9n gane ni qui\xE9n meta los goles: los dos equipos promedian ${homeTotalShots + awayTotalShots} remates combinados que generan ~${expectedTotalCorners} c\xF3rners (${recommendedCornerProb}% vs ${maxWinnerProb}% del ganador).`,
    stepByStepGuide: {
      step1: `Ve a la pesta\xF1a "C\xF3rners" o "Tiros de Esquina" dentro del partido.`,
      step2: `Busca "Total de C\xF3rners" y elige "${recommendedCornerLine}".`,
      step3: `Se suman los c\xF3rners de ${homeShort} (~${lambdaHomeCorners}) y ${awayShort} (~${lambdaAwayCorners}). No importa qui\xE9n gane el partido.`
    },
    glossaryTerm: {
      term: recommendedCornerLine,
      definition: "Suma todos los tiros de esquina que cobren ambos equipos durante los 90 minutos reglamentarios.",
      example: recommendedCornerLine.includes("M\xE1s de 8.5") ? "Si entre los dos equipos cobran 9, 10 o m\xE1s tiros de esquina, ganas la apuesta." : recommendedCornerLine.includes("M\xE1s de 7.5") ? "Si entre los dos equipos cobran 8 o m\xE1s tiros de esquina en total, ganas." : "Si en todo el partido hay 10 tiros de esquina o menos entre ambos, ganas."
    }
  });
  candidatePicks.push({
    id: "cards_best",
    category: "CARDS",
    categoryLabel: "\u{1F7E8} Tarjetas del Partido",
    label: `${recommendedCardPick} (~${expectedYellowCards} esp.)`,
    plainTitle: `${recommendedCardPick} (\xC1rbitro: ${referee.name})`,
    probability: recommendedCardProb,
    fairOdd: recommendedCardOdd,
    riskLevel: recommendedCardProb >= 70 ? "Riesgo Bajo" : "Riesgo Moderado",
    whySaferThanWinner: `El \xE1rbitro ${referee.name} (${referee.rigor}) y la tensi\xF3n del partido proyectan ${expectedYellowCards} amarillas (${recommendedCardProb}% de probabilidad real frente a ${maxWinnerProb}% de acertar ganador).`,
    stepByStepGuide: {
      step1: `Entra a la pesta\xF1a "Tarjetas" en tu aplicaci\xF3n de apuestas.`,
      step2: `En "Total de Tarjetas", selecciona "${recommendedCardPick}".`,
      step3: `Cuentan las tarjetas de ambos equipos (${expectedHomeYellows} esp. ${homeShort} + ${expectedAwayYellows} esp. ${awayShort}).`
    },
    glossaryTerm: {
      term: recommendedCardPick,
      definition: "Pron\xF3stico basado en la cantidad total de tarjetas amarillas/rojas mostradas por el \xE1rbitro a los dos equipos.",
      example: recommendedCardPick.includes("M\xE1s de 3.5") ? "Con que el \xE1rbitro saque 4 o m\xE1s tarjetas en total entre ambos equipos, ganas." : recommendedCardPick.includes("M\xE1s de 4.5") ? "Con que haya 5 o m\xE1s tarjetas en total en el partido, ganas." : "Ganas si el partido se mantiene limpio y no supera el l\xEDmite de tarjetas indicado."
    }
  });
  if (over15 >= 68 && over15 <= 87) {
    const odd15 = Math.max(1.2, Math.round(100 / over15 * 100) / 100);
    candidatePicks.push({
      id: "goals_over15",
      category: "SAFE_GOALS",
      categoryLabel: "\u26BD Goles Seguros",
      label: `M\xE1s de 1.5 Goles (${totalXG} xG)`,
      plainTitle: `Habr\xE1 2 o m\xE1s goles en el partido (M\xE1s de 1.5 Goles)`,
      probability: over15,
      fairOdd: odd15,
      riskLevel: over15 >= 73 ? "Riesgo Bajo" : "Riesgo Moderado",
      whySaferThanWinner: `En vez de adivinar qui\xE9n ganar\xE1 (${maxWinnerProb}%), aqu\xED ganas con cualquier marcador que tenga al menos 2 goles: 1-1, 2-0, 0-2, 2-1 (${over15}% de probabilidad).`,
      stepByStepGuide: {
        step1: `Abre la secci\xF3n "Goles" o "Total de Goles (M\xE1s/Menos)".`,
        step2: `Elige la l\xEDnea "M\xE1s de 1.5 Goles" (Over 1.5).`,
        step3: `Ganas en cuanto se anote el segundo gol del partido, sin importar de qu\xE9 equipo sea.`
      },
      glossaryTerm: {
        term: "M\xE1s de 1.5 Goles",
        definition: "Significa que sumando los goles de ambos equipos debe haber 2 goles o m\xE1s en el partido.",
        example: "Si el partido queda 1-1, 2-0, 0-2 o 2-1, ganas autom\xE1ticamente."
      }
    });
  }
  if (under35 >= 68 && under35 <= 86 && totalXG <= 2.65) {
    const oddU35 = Math.max(1.2, Math.round(100 / under35 * 100) / 100);
    candidatePicks.push({
      id: "goals_under35",
      category: "SAFE_GOALS",
      categoryLabel: "\u{1F512} L\xEDmite de Goles Seguro",
      label: `Menos de 3.5 Goles (${totalXG} xG)`,
      plainTitle: `Habr\xE1 m\xE1ximo 3 goles en total (Menos de 3.5 Goles)`,
      probability: under35,
      fairOdd: oddU35,
      riskLevel: under35 >= 73 ? "Riesgo Bajo" : "Riesgo Moderado",
      whySaferThanWinner: `Es un partido t\xE1ctico (${totalXG} goles esperados). Cubres el 0-0, 1-0, 0-1, 1-1, 2-0, 0-2, 2-1 y 1-2 con un ${under35}% de probabilidad real.`,
      stepByStepGuide: {
        step1: `Busca la secci\xF3n "Total de Goles" en tu casa de apuestas.`,
        step2: `Selecciona "Menos de 3.5 Goles" (Under 3.5).`,
        step3: `Ganas siempre que en el partido se anoten 0, 1, 2 o hasta 3 goles como m\xE1ximo.`
      },
      glossaryTerm: {
        term: "Menos de 3.5 Goles",
        definition: "Ganas si la suma total de goles del partido es de 3 o menos.",
        example: "Te sirven marcadores como 0-0, 1-0, 1-1, 2-1 o 2-0. Solo pierdes si hay 4 o m\xE1s goles."
      }
    });
  }
  if (secondHalfGoalProb >= 68 && secondHalfGoalProb <= 86) {
    const odd2H = Math.max(1.22, Math.round(100 / secondHalfGoalProb * 100) / 100);
    candidatePicks.push({
      id: "half_2h_goal",
      category: "HALF_GOALS",
      categoryLabel: "\u23F1\uFE0F Goles por Mitad",
      label: `Gol en la 2.\xAA Mitad (+0.5 Goles 2T)`,
      plainTitle: `Habr\xE1 al menos 1 gol en el Segundo Tiempo`,
      probability: secondHalfGoalProb,
      fairOdd: odd2H,
      riskLevel: secondHalfGoalProb >= 74 ? "Riesgo Bajo" : "Riesgo Moderado",
      whySaferThanWinner: `El cansancio defensivo en el segundo tiempo eleva la expectativa a ${expected2ndHalfGoals} goles en esa mitad (${secondHalfGoalProb}% de probabilidad de que caiga al menos 1 gol).`,
      stepByStepGuide: {
        step1: `Entra a la pesta\xF1a "Mitades" o "2.\xAA Mitad" del partido.`,
        step2: `Selecciona "2.\xAA Mitad - M\xE1s de 0.5 Goles".`,
        step3: `Con que cualquiera de los dos equipos anote 1 gol despu\xE9s del descanso, ganas.`
      },
      glossaryTerm: {
        term: "M\xE1s de 0.5 Goles en 2.\xAA Mitad",
        definition: "Significa que debe anotarse m\xEDnimo 1 gol entre el minuto 46 y el final del partido.",
        example: "Aunque el primer tiempo termine 0-0, si en el segundo tiempo alguien mete un gol, ganas."
      }
    });
  }
  const totalShotsOnTarget = Math.round((homeShotsOnTarget + awayShotsOnTarget) * 10) / 10;
  const shotsProb = Math.min(82.5, Math.max(63, Math.round((1 - negativeBinomialCdf(7, totalShotsOnTarget, DEFAULT_DISPERSION_R.shots_on_target)) * 1e3) / 10));
  if (totalShotsOnTarget >= 8.2) {
    candidatePicks.push({
      id: "shots_on_target",
      category: "SHOTS",
      categoryLabel: "\u{1F3AF} Remates al Arco",
      label: `${homeShort} +3.5 Remates a Puerta (${homeShotsOnTarget} proy.)`,
      plainTitle: `${homeShort} realizar\xE1 4 o m\xE1s tiros directos al arco`,
      probability: shotsProb,
      fairOdd: Math.max(1.25, Math.round(100 / shotsProb * 100) / 100),
      riskLevel: shotsProb >= 70 ? "Riesgo Bajo" : "Riesgo Moderado",
      whySaferThanWinner: `Aunque el portero rival ataje los disparos y el partido quede empatado, cada atajada cuenta como remate al arco (${homeShotsOnTarget} proyectados para ${homeShort}).`,
      stepByStepGuide: {
        step1: `Busca la secci\xF3n "Estad\xEDsticas" o "Remates a Puerta".`,
        step2: `Elige "${homeShort} M\xE1s de 3.5 Remates a Puerta".`,
        step3: `Cuentan todos los tiros que vayan a gol o que ataje el arquero rival.`
      },
      glossaryTerm: {
        term: "Remates a Puerta (Al Arco)",
        definition: "Cualquier disparo que termina en gol o que habr\xEDa entrado si el portero no lo atajaba.",
        example: "Los tiros que van a las manos del arquero cuentan a tu favor aunque no sean gol."
      }
    });
  }
  if (bttsYes >= 62 || bttsNo >= 64) {
    const isYes = bttsYes >= bttsNo;
    const bttsProb = isYes ? bttsYes : bttsNo;
    const bttsOdd = Math.max(1.25, Math.round(100 / bttsProb * 100) / 100);
    candidatePicks.push({
      id: "btts_pick",
      category: "BTTS",
      categoryLabel: "\u{1F945} Ambos Marcan",
      label: isYes ? "Ambos Equipos Anotan: S\xED" : "Ambos Equipos Anotan: No",
      plainTitle: isYes ? "Los dos equipos anotar\xE1n al menos 1 gol cada uno" : "Al menos un equipo se quedar\xE1 con 0 goles",
      probability: bttsProb,
      fairOdd: bttsOdd,
      riskLevel: bttsProb >= 68 ? "Riesgo Bajo" : "Riesgo Moderado",
      whySaferThanWinner: isYes ? `Ambos ataques superan a las defensas rivales (${lambdaHome} y ${lambdaAway} xG), d\xE1ndote ${bttsProb}% de acierto sin importar qui\xE9n gane.` : `La solidez defensiva proyecta que al menos un arco quedar\xE1 en cero (${bttsProb}% de probabilidad).`,
      stepByStepGuide: {
        step1: `En la pantalla principal del partido, ubica "Ambos Equipos Anotar\xE1n".`,
        step2: `Marca la opci\xF3n "${isYes ? "S\xED" : "No"}".`,
        step3: isYes ? `Ganas apenas ${homeShort} y ${awayShort} hayan anotado m\xEDnimo un gol cada uno.` : `Ganas si cualquiera de los dos equipos termina el partido con 0 goles.`
      },
      glossaryTerm: {
        term: `Ambos Marcan (${isYes ? "S\xED" : "No"})`,
        definition: isYes ? "Requiere que tanto el equipo local como el visitante anoten m\xEDnimo 1 gol." : "Significa que uno de los dos equipos (o ambos) no anotar\xE1 ning\xFAn gol.",
        example: isYes ? "1-1, 2-1 o 1-2 son ganadores." : "0-0, 1-0, 2-0 o 0-1 son ganadores."
      }
    });
  }
  if (maxWinnerProb >= 55) {
    const isHomeFav = pHomeWin >= pAwayWin;
    const favName = isHomeFav ? homeShort : awayShort;
    const favProb = isHomeFav ? pHomeWin : pAwayWin;
    const favOdd = isHomeFav ? fairOddsHome : fairOddsAway;
    candidatePicks.push({
      id: "winner_1x2",
      category: "1X2",
      categoryLabel: "\u{1F3C6} Ganador Directo",
      label: `Victoria de ${favName}`,
      plainTitle: `${favName} gana el partido en los 90 minutos`,
      probability: favProb,
      fairOdd: favOdd,
      riskLevel: favProb >= 68 ? "Riesgo Bajo" : "Riesgo Moderado",
      whySaferThanWinner: `${favName} tiene una superioridad estad\xEDstica marcada del ${favProb}% seg\xFAn el motor G METRICS.`,
      stepByStepGuide: {
        step1: `En el mercado principal "Resultado del Partido (1X2)".`,
        step2: `Selecciona como ganador a "${favName}".`,
        step3: `Ganas si ${favName} termina con m\xE1s goles que su rival.`
      },
      glossaryTerm: {
        term: "Resultado 1X2 (Ganador)",
        definition: "Apuesta tradicional a qui\xE9n ganar\xE1 el partido: 1 (Local), X (Empate), 2 (Visitante).",
        example: `En este caso, necesitas que ${favName} gane el encuentro.`
      }
    });
  }
  const rankedCandidatePicks = rankCandidatePicksByDecisionTree(candidatePicks, {
    closeMatchPercent,
    derbyOrRivalry: Boolean(derbyOrRivalry),
    eloDiffAbs: Math.abs(eloBt.homeEloRating - eloBt.awayEloRating),
    urgencyScore,
    formConsistencyScore: eloBt.formConsistencyScore,
    homeFatiguePenalty: homeRestPenalty,
    awayFatiguePenalty: awayTotalPenalty,
    refereeRigor: referee.rigor
  });
  const topSafePick = rankedCandidatePicks[0] || candidatePicks[0];
  const allRankedPicks = rankedCandidatePicks.slice(0, 6);
  const recommendedPicks = allRankedPicks.map(
    (p) => ({
      label: p.label,
      market: p.categoryLabel,
      probability: p.probability,
      odd: p.fairOdd
    })
  );
  if (valueBetDetected && valueSide && valueEdgePercent) {
    const vLabel = valueSide === "1" ? `Valor +EV: ${homeShort} (@${bookmakerHomeOdds})` : valueSide === "2" ? `Valor +EV: ${awayShort} (@${bookmakerAwayOdds})` : `Valor +EV: Empate (@${bookmakerDrawOdds})`;
    const vOdd = valueSide === "1" ? bookmakerHomeOdds : valueSide === "2" ? bookmakerAwayOdds : bookmakerDrawOdds;
    const vProb = valueSide === "1" ? pHomeWin : valueSide === "2" ? pAwayWin : pDraw;
    recommendedPicks.push({ label: vLabel, market: "Apuesta de Valor (+EV)", probability: vProb, odd: vOdd });
  }
  let confidenceTier = "Valor Estad\xEDstico";
  if (topSafePick.probability >= 72) {
    confidenceTier = "Alta Convicci\xF3n";
  } else if (topSafePick.probability < 62 && closeMatchPercent >= 72) {
    confidenceTier = "Precauci\xF3n T\xE1ctica";
  }
  const goalTendency = over25 >= 52 ? `tendencia ofensiva con ${totalXG} xG combinados` : `corte t\xE1ctico (${totalXG} xG)`;
  const technicalVerdict = `La jugada matem\xE1tica m\xE1s factible del partido es "${topSafePick.label}" con ${topSafePick.probability}% de probabilidad real (${topSafePick.categoryLabel}, cuota justa @${topSafePick.fairOdd.toFixed(2)}), superando el ${maxWinnerProb}% de elegir un ganador directo. Se proyectan ${expectedTotalCorners} tiros de esquina (${lambdaHomeCorners} ${homeShort} vs ${lambdaAwayCorners} ${awayShort}), ${expectedYellowCards} tarjetas amarillas con el \xE1rbitro ${referee.name} y un ${goalTendency}.`;
  const keyTacticalFactor = derbyOrRivalry ? `Factor Derbi: Alta fricci\xF3n (${expectedYellowCards} amarillas esp.) y presi\xF3n en bandas (${expectedTotalCorners} c\xF3rners).` : awayTotalPenalty > 0.06 ? `Desgaste de viaje en ${awayShort} (-${(awayTotalPenalty * 100).toFixed(1)}% xG por traslado de ${travel.awayDistanceKm} km).` : `Proyecci\xF3n multi-mercado: ${expectedTotalCorners} c\xF3rners esperados y ${totalShotsOnTarget} remates al arco combinados.`;
  const verdict = {
    closeMatchPercent,
    wideWinPercent,
    recommendedPicks,
    topSafePick,
    allRankedPicks,
    confidenceTier,
    technicalVerdict,
    keyTacticalFactor
  };
  const analysisResult = {
    matchId: fixture.id,
    dixonColes,
    goalsMarket,
    cornersMarket,
    refereeCards,
    shotsAndPlayers,
    urgency,
    halfGoals,
    lateGoals,
    fatigue,
    cleanSheet,
    verdict,
    marketOdds
  };
  if (liveScoreKey) {
    analysisCache.set(liveScoreKey, analysisResult);
  }
  recordModelPredictionFromAnalysis(fixture, analysisResult);
  return analysisResult;
}
function generateGMetricsSingleValueBets(fixtures, includeFinished = false, limitPerCategory = 10, nbaFixtures) {
  return buildGMetricsSingleValueBetsWithAnalyzer(
    fixtures,
    calculateMatchAnalysis,
    includeFinished,
    limitPerCategory,
    nbaFixtures
  );
}
function extractMatchBettingMarketSuggestions(fixture, analysis) {
  const matchAnalysis = analysis || calculateMatchAnalysis(fixture);
  const { dixonColes, goalsMarket, refereeCards, shotsAndPlayers, halfGoals } = matchAnalysis;
  const homeName = fixture.homeTeam?.name || "Local";
  const awayName = fixture.awayTeam?.name || "Visitante";
  const INVALID_STANDALONE = /* @__PURE__ */ new Set([
    "san",
    "st",
    "st.",
    "sta",
    "sta.",
    "santa",
    "santo",
    "real",
    "club",
    "cd",
    "cf",
    "ca",
    "cs",
    "deportivo",
    "atletico",
    "atl\xE9tico",
    "sporting",
    "inter",
    "racing",
    "boca",
    "river",
    "union",
    "uni\xF3n",
    "independiente",
    "estudiantes",
    "leones",
    "la",
    "los",
    "el",
    "las",
    "al"
  ]);
  const resolveTeamLabel = (fullName, shortName) => {
    if (!fullName) return shortName || "Equipo";
    const cleanFull = fullName.trim();
    if (shortName && shortName.trim().length >= 4 && !INVALID_STANDALONE.has(shortName.trim().toLowerCase())) {
      return shortName.trim();
    }
    return cleanFull;
  };
  const homeShort = resolveTeamLabel(homeName, fixture.homeTeam?.shortName);
  const awayShort = resolveTeamLabel(awayName, fixture.awayTeam?.shortName);
  const matchName = `${homeName} vs ${awayName}`;
  const leagueName = fixture.league?.name || "Liga Oficial";
  const candidates = [];
  const addCandidate = (category, label, probRaw, realOdd) => {
    if (probRaw <= 0.55 || probRaw > 0.95) return;
    const impliedProb = Number(probRaw.toFixed(3));
    const fairOdd = 1 / impliedProb;
    const hasRealOdd = typeof realOdd === "number" && Number.isFinite(realOdd) && realOdd >= 1.22 && realOdd <= 10;
    const odds = hasRealOdd ? Number(realOdd.toFixed(2)) : Number(fairOdd.toFixed(2));
    const expectedValue = Number((impliedProb * odds - 1).toFixed(3));
    if (odds >= 1.24 && (!hasRealOdd || expectedValue >= -0.02)) {
      candidates.push({
        fixtureId: fixture.id,
        matchName,
        leagueName,
        category,
        label,
        odds,
        impliedProb,
        expectedValue,
        availableInColombianBooks: true,
        espnEventId: fixture.espnEventId || String(fixture.id)
      });
    }
  };
  const realHomeOdd = fixture.externalOdds?.homeOdds;
  if (typeof realHomeOdd === "number" && Number.isFinite(realHomeOdd) && realHomeOdd >= 1.28 && dixonColes.pHomeWin >= 68 && dixonColes.lambdaHome - dixonColes.lambdaAway >= 0.65) {
    addCandidate("1X2" /* ONE_X_TWO */, `Gana ${homeShort} (1)`, dixonColes.pHomeWin / 100, realHomeOdd);
  }
  if (goalsMarket.doubleChance1X >= 74) {
    addCandidate("DOUBLE_CHANCE" /* DOUBLE_CHANCE */, `${homeShort} o Empate (1X)`, goalsMarket.doubleChance1X / 100);
  }
  if (goalsMarket.doubleChanceX2 >= 74) {
    addCandidate("DOUBLE_CHANCE" /* DOUBLE_CHANCE */, `Empate o ${awayShort} (X2)`, goalsMarket.doubleChanceX2 / 100);
  }
  if (goalsMarket.over15 >= 74 && dixonColes.totalXG >= 2.5) {
    addCandidate("TOTAL_GOALS" /* TOTAL_GOALS */, `M\xE1s de 1.5 Goles`, goalsMarket.over15 / 100);
  }
  const probUnder35 = goalsMarket.under35 || 100 - (goalsMarket.over35 || 25);
  if (probUnder35 >= 79 && dixonColes.totalXG <= 2.5) {
    addCandidate("TOTAL_GOALS" /* TOTAL_GOALS */, `Menos de 3.5 Goles`, probUnder35 / 100);
  }
  if (goalsMarket.over25 >= 68 && dixonColes.totalXG >= 3.1) {
    addCandidate("TOTAL_GOALS" /* TOTAL_GOALS */, `M\xE1s de 2.5 Goles`, goalsMarket.over25 / 100);
  }
  if (goalsMarket.under25 >= 68 && dixonColes.totalXG <= 1.95) {
    addCandidate("TOTAL_GOALS" /* TOTAL_GOALS */, `Menos de 2.5 Goles`, goalsMarket.under25 / 100);
  }
  return candidates;
}
var SPORT_NOISE_TOKENS = /* @__PURE__ */ new Set([
  "fc",
  "fk",
  "sk",
  "sc",
  "cf",
  "cd",
  "ca",
  "cs",
  "cp",
  "bk",
  "if",
  "ik",
  "ff",
  "afc",
  "bsc",
  "ksc",
  "tsv",
  "vfb",
  "vfl",
  "sv",
  "rb",
  "ac",
  "as",
  "ss",
  "us",
  "club",
  "deportivo",
  "atletico",
  "atl\xE9tico",
  "sporting",
  "real",
  "de",
  "del",
  "la",
  "las",
  "los",
  "el",
  "the",
  "al",
  "and",
  "y",
  "women",
  "femenil",
  "fem",
  "w",
  "lady",
  "ladies",
  "men",
  "masculino",
  "m",
  "bear",
  "bears",
  "sooner",
  "sooners",
  "team"
]);
function normalizeSportTeamName(name) {
  return String(name || "").toLowerCase().replace(/[\u00f8\u00d8]/g, "o").replace(/[\u00e6\u00c6]/g, "ae").replace(/[\u00df]/g, "ss").replace(/[\u00f0\u00d0]/g, "d").replace(/[\u00fe\u00de]/g, "th").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).map((t) => t.endsWith("s") && t.length > 4 ? t.slice(0, -1) : t).filter((t) => t && !SPORT_NOISE_TOKENS.has(t)).join(" ").trim();
}
function getCanonicalMatchKey(home, away) {
  const h = normalizeSportTeamName(home);
  const a = normalizeSportTeamName(away);
  return `${h}|${a}`;
}
function normalizeBetLabel(label) {
  return String(label || "").toLowerCase().replace(/[\u00f8\u00d8]/g, "o").replace(/[\u00e6\u00c6]/g, "ae").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, " ").split(/\s+/).join(" ").trim();
}
function getCanonicalPickSignature(matchName, label) {
  const parts = matchName.split(/\s+vs\s+|\s+v\s+|\s+-\s+/i);
  const mKey = parts.length >= 2 ? getCanonicalMatchKey(parts[0], parts[1]) : normalizeSportTeamName(matchName);
  return `${mKey}:::${normalizeBetLabel(label)}`;
}
var PARLAY_ENGINE_VERSION = "v9-calibrated-pruned";
function generateSmartParlays(availableMatches, targetDate, availableNBAMatches, variety = 0) {
  const hasMatches = Boolean(availableMatches && availableMatches.length > 0);
  const hasNBAMatches = Boolean(availableNBAMatches && availableNBAMatches.length > 0);
  if (!hasMatches && !hasNBAMatches) return [];
  const matchCandidatesMap = /* @__PURE__ */ new Map();
  for (const match of availableMatches || []) {
    if (!match || !match.id || !match.homeTeam?.name || !match.awayTeam?.name) continue;
    if (match.status === "CANCELLED" || match.status === "POSTPONED") continue;
    const cKey = getCanonicalMatchKey(match.homeTeam.name, match.awayTeam.name);
    if (!cKey || cKey === "|") continue;
    if (!matchCandidatesMap.has(cKey)) {
      const suggestions = extractMatchBettingMarketSuggestions(match).filter(
        (s) => !UNVERIFIABLE_PARLAY_CATEGORIES.has(String(s.category))
      );
      if (suggestions.length > 0) {
        matchCandidatesMap.set(cKey, { fixture: match, suggestions });
      }
    }
  }
  for (const nbaMatch of availableNBAMatches || []) {
    if (!nbaMatch || !nbaMatch.id || !nbaMatch.homeTeam?.name || !nbaMatch.awayTeam?.name) continue;
    const cKey = getCanonicalMatchKey(nbaMatch.homeTeam.name, nbaMatch.awayTeam.name);
    if (!cKey || cKey === "|") continue;
    if (!matchCandidatesMap.has(cKey)) {
      const nbaSuggestions = extractNBABettingMarketSuggestions(nbaMatch).filter(
        (s) => !UNVERIFIABLE_PARLAY_CATEGORIES.has(String(s.category))
      );
      if (nbaSuggestions.length > 0) {
        matchCandidatesMap.set(cKey, { fixture: nbaMatch, suggestions: nbaSuggestions });
      }
    }
  }
  const distinctMatchKeys = Array.from(matchCandidatesMap.keys());
  if (distinctMatchKeys.length < 2) return [];
  const todayStr = targetDate || (/* @__PURE__ */ new Date()).toISOString().split("T")[0];
  const generatedSlips = [];
  const globalUsedPickSignatures = /* @__PURE__ */ new Set();
  const globalUsedMatchKeys = /* @__PURE__ */ new Set();
  const globalMatchUsedCategories = /* @__PURE__ */ new Map();
  const findOptimalSlip = (profile, numLegs, minOdds, maxOdds, excludedSlipHashes) => {
    if (distinctMatchKeys.length < numLegs) return null;
    let bestCombo = null;
    let bestScore = -Infinity;
    let searchIterations = 0;
    const MAX_SEARCH_ITERATIONS = 15e3;
    const search = (matchIdx, currentLegs, catCounts, currentOdds) => {
      if (++searchIterations > MAX_SEARCH_ITERATIONS) return;
      if (currentOdds > maxOdds * 1.05) return;
      if (currentLegs.length === numLegs) {
        if (currentOdds >= minOdds && currentOdds <= maxOdds) {
          const hash2 = currentLegs.map((l) => `${l.fixtureId}_${l.category}`).sort().join("|");
          if (excludedSlipHashes.has(hash2)) return;
          const cumulativeProb = currentLegs.reduce((acc, l) => acc * l.impliedProb, 1);
          const minJointProb = profile === "CONSERVATIVE" ? 0.48 : profile === "BALANCED" ? 0.36 : 0.26;
          if (cumulativeProb < minJointProb) return;
          const avgEV = currentLegs.reduce((acc, l) => acc + l.expectedValue, 0) / numLegs;
          const reusedCount = currentLegs.filter((l) => {
            const parts = l.matchName.split(/\s+vs\s+|\s+v\s+|\s+-\s+/i);
            const k = parts.length >= 2 ? getCanonicalMatchKey(parts[0], parts[1]) : normalizeSportTeamName(l.matchName);
            return globalUsedMatchKeys.has(k);
          }).length;
          const score = cumulativeProb * 140 + avgEV * 8 - reusedCount * 35 + (variety > 0 ? Math.random() * variety * 6 : 0);
          if (score > bestScore) {
            bestScore = score;
            bestCombo = [...currentLegs];
          }
        }
        return;
      }
      if (distinctMatchKeys.length - matchIdx < numLegs - currentLegs.length) return;
      for (let i = matchIdx; i < distinctMatchKeys.length; i++) {
        const matchKey = distinctMatchKeys[i];
        const matchEntry = matchCandidatesMap.get(matchKey);
        if (!matchEntry) continue;
        for (const pick of matchEntry.suggestions) {
          const countInCat = catCounts.get(pick.category) || 0;
          const maxForCat = pick.category === "TOTAL_CORNERS_MATCH" /* TOTAL_CORNERS_MATCH */ || pick.category === "BTTS" /* BTTS */ ? 1 : 2;
          if (countInCat >= maxForCat) {
            continue;
          }
          const pickSig = getCanonicalPickSignature(pick.matchName, pick.label);
          if (globalUsedPickSignatures.has(pickSig)) {
            continue;
          }
          const priorCats = globalMatchUsedCategories.get(matchKey);
          if (priorCats && priorCats.has(pick.category)) {
            continue;
          }
          const nextOdds = Number((currentOdds * pick.odds).toFixed(2));
          catCounts.set(pick.category, countInCat + 1);
          currentLegs.push(pick);
          search(i + 1, currentLegs, catCounts, nextOdds);
          currentLegs.pop();
          if (countInCat === 0) catCounts.delete(pick.category);
          else catCounts.set(pick.category, countInCat);
        }
      }
    };
    search(0, [], /* @__PURE__ */ new Map(), 1);
    if (!bestCombo) {
      let bestFallbackCombo = null;
      let bestFallbackScore = -Infinity;
      let fallbackIterations = 0;
      const fallbackSearch = (matchIdx, currentLegs, catCounts, currentOdds) => {
        if (++fallbackIterations > MAX_SEARCH_ITERATIONS) return;
        if (currentOdds > maxOdds * 1.15) return;
        if (currentLegs.length === numLegs) {
          const hash2 = currentLegs.map((l) => `${l.fixtureId}_${l.category}`).sort().join("|");
          if (excludedSlipHashes.has(hash2)) return;
          const cumulativeProb = currentLegs.reduce((acc, l) => acc * l.impliedProb, 1);
          const minJointProb = profile === "CONSERVATIVE" ? 0.45 : profile === "BALANCED" ? 0.34 : 0.24;
          if (cumulativeProb < minJointProb) return;
          const targetMid = (minOdds + maxOdds) / 2;
          const distancePenalty = Math.abs(currentOdds - targetMid) * 8;
          const reusedCount = currentLegs.filter((l) => {
            const parts = l.matchName.split(/\s+vs\s+|\s+v\s+|\s+-\s+/i);
            const k = parts.length >= 2 ? getCanonicalMatchKey(parts[0], parts[1]) : normalizeSportTeamName(l.matchName);
            return globalUsedMatchKeys.has(k);
          }).length;
          const fbScore = cumulativeProb * 120 - distancePenalty - reusedCount * 30;
          if (fbScore > bestFallbackScore) {
            bestFallbackScore = fbScore;
            bestFallbackCombo = [...currentLegs];
          }
          return;
        }
        if (distinctMatchKeys.length - matchIdx < numLegs - currentLegs.length) return;
        for (let i = matchIdx; i < distinctMatchKeys.length; i++) {
          const matchKey = distinctMatchKeys[i];
          const matchEntry = matchCandidatesMap.get(matchKey);
          if (!matchEntry) continue;
          for (const pick of matchEntry.suggestions) {
            const countInCat = catCounts.get(pick.category) || 0;
            const maxForCat = pick.category === "TOTAL_CORNERS_MATCH" /* TOTAL_CORNERS_MATCH */ || pick.category === "BTTS" /* BTTS */ ? 1 : 2;
            if (countInCat >= maxForCat) continue;
            const pickSig = getCanonicalPickSignature(pick.matchName, pick.label);
            if (globalUsedPickSignatures.has(pickSig)) continue;
            const priorCats = globalMatchUsedCategories.get(matchKey);
            if (priorCats && priorCats.has(pick.category)) continue;
            catCounts.set(pick.category, countInCat + 1);
            currentLegs.push(pick);
            fallbackSearch(i + 1, currentLegs, catCounts, Number((currentOdds * pick.odds).toFixed(2)));
            currentLegs.pop();
            if (countInCat === 0) catCounts.delete(pick.category);
            else catCounts.set(pick.category, countInCat);
          }
        }
      };
      fallbackSearch(0, [], /* @__PURE__ */ new Map(), 1);
      bestCombo = bestFallbackCombo;
    }
    if (!bestCombo || bestCombo.length !== numLegs) {
      return null;
    }
    const finalCombo = bestCombo;
    const totalOdds = Number(finalCombo.reduce((acc, l) => acc * l.odds, 1).toFixed(2));
    const hash = finalCombo.map((l) => `${l.fixtureId}_${l.category}`).sort().join("|");
    excludedSlipHashes.add(hash);
    for (const leg of finalCombo) {
      const parts = leg.matchName.split(/\s+vs\s+|\s+v\s+|\s+-\s+/i);
      const matchKey = parts.length >= 2 ? getCanonicalMatchKey(parts[0], parts[1]) : normalizeSportTeamName(leg.matchName);
      const pickSig = getCanonicalPickSignature(leg.matchName, leg.label);
      globalUsedPickSignatures.add(pickSig);
      globalUsedMatchKeys.add(matchKey);
      if (!globalMatchUsedCategories.has(matchKey)) {
        globalMatchUsedCategories.set(matchKey, /* @__PURE__ */ new Set());
      }
      globalMatchUsedCategories.get(matchKey).add(leg.category);
    }
    return {
      id: `smart_parlay_${profile.toLowerCase()}_${todayStr.replace(/-/g, "")}_${Math.random().toString(36).substring(2, 7)}`,
      date: todayStr,
      weekKey: getIsoWeekKey(todayStr),
      profile,
      legs: finalCombo,
      totalOdds,
      effectiveOdds: totalOdds,
      status: "PENDING",
      engineVersion: PARLAY_ENGINE_VERSION,
      createdAt: Date.now()
    };
  };
  const usedHashes = /* @__PURE__ */ new Set();
  const conservativeSlip = findOptimalSlip("CONSERVATIVE", 2, 1.55, 2.05, usedHashes);
  if (conservativeSlip) generatedSlips.push(conservativeSlip);
  const balancedSlip = findOptimalSlip("BALANCED", 3, 2.05, 3.1, usedHashes) || findOptimalSlip("BALANCED", 2, 1.95, 2.85, usedHashes);
  if (balancedSlip) generatedSlips.push(balancedSlip);
  const highOddsSlip = findOptimalSlip("HIGH_ODDS", 3, 2.9, 4.8, usedHashes);
  if (highOddsSlip) generatedSlips.push(highOddsSlip);
  {
    const seenPicks = /* @__PURE__ */ new Set();
    for (let sIdx = 0; sIdx < generatedSlips.length; sIdx++) {
      const slip = generatedSlips[sIdx];
      const hasDuplicate = slip.legs.some((l) => {
        const sig = getCanonicalPickSignature(l.matchName, l.label);
        if (seenPicks.has(sig)) return true;
        seenPicks.add(sig);
        return false;
      });
      if (hasDuplicate) {
        generatedSlips.splice(sIdx, 1);
        sIdx--;
      }
    }
  }
  return generatedSlips;
}

// src/services/apiService.ts
function matchKnownClub(name, country) {
  const raw = (name || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  const cNorm = (country || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  if (!raw) return null;
  if (raw.includes("alianza valledupar") || raw === "alianza fc" || raw.includes("alianza petrolera") || raw.includes("alianza") && cNorm.includes("colombia")) {
    return { atk: 1.15, def: 1.04, rank: 8, star: "Andr\xE9s Renter\xEDa", starPos: "Delantero", shots: 11.6 };
  }
  if (raw.includes("internacional de bogota") || raw.includes("internacional bogota") || raw.includes("internacional fc") || raw.includes("inter palmira") || raw.includes("internacional de palmira")) {
    return { atk: 1.08, def: 1.08, rank: 10, star: "Brayan Fern\xE1ndez", starPos: "Delantero", shots: 10.9 };
  }
  if (raw.includes("millonarios")) {
    return { atk: 1.38, def: 0.82, rank: 3, star: "Leonardo Castro", starPos: "Delantero", shots: 14.5 };
  }
  if (raw.includes("atletico nacional") || raw === "nacional medellin") {
    return { atk: 1.42, def: 0.8, rank: 2, star: "Alfredo Morelos", starPos: "Delantero", shots: 15 };
  }
  if (raw.includes("america de cali") || raw === "america cali") {
    return { atk: 1.36, def: 0.84, rank: 1, star: "Duv\xE1n Vergara", starPos: "Extremo", shots: 14.2 };
  }
  if (raw.includes("junior barranquilla") || raw.includes("atletico junior") || raw === "junior" || raw === "junior fc") {
    return { atk: 1.32, def: 0.88, rank: 5, star: "Carlos Bacca", starPos: "Delantero", shots: 13.6 };
  }
  if (raw.includes("santa fe") && !raw.includes("union")) {
    return { atk: 1.34, def: 0.83, rank: 4, star: "Hugo Rodallega", starPos: "Delantero", shots: 13.8 };
  }
  if (raw.includes("independiente medellin") || raw === "medellin" || raw === "dim") {
    return { atk: 1.26, def: 0.92, rank: 6, star: "Brayan Le\xF3n", starPos: "Delantero", shots: 13.1 };
  }
  if (raw.includes("deportes tolima") || raw === "tolima") {
    return { atk: 1.33, def: 0.82, rank: 3, star: "Yeison Guzm\xE1n", starPos: "Mediapunta", shots: 13.9 };
  }
  if (raw.includes("once caldas")) {
    return { atk: 1.25, def: 0.88, rank: 5, star: "Dayro Moreno", starPos: "Delantero", shots: 13.2 };
  }
  if (raw.includes("bucaramanga")) {
    return { atk: 1.22, def: 0.86, rank: 7, star: "Fabi\xE1n Sambueza", starPos: "Mediapunta", shots: 12.4 };
  }
  if (raw.includes("deportivo cali")) {
    return { atk: 1.12, def: 1.08, rank: 13, star: "Fredy Montero", starPos: "Delantero", shots: 11.5 };
  }
  if (raw.includes("deportivo pereira") || raw === "pereira") {
    return { atk: 1.2, def: 0.94, rank: 8, star: "Carlos Darwin Quintero", starPos: "Mediapunta", shots: 12.6 };
  }
  if (raw.includes("deportivo pasto") || raw === "pasto") {
    return { atk: 1.18, def: 0.96, rank: 9, star: "Daniel Moreno", starPos: "Delantero", shots: 12 };
  }
  if (raw.includes("fortaleza ceif") || raw.includes("fortaleza") && cNorm.includes("colombia")) {
    return { atk: 1.16, def: 1, rank: 10, star: "Adri\xE1n Parra", starPos: "Delantero", shots: 11.4 };
  }
  if (raw.includes("equidad")) {
    return { atk: 1.1, def: 0.98, rank: 11, star: "Beckham Castro", starPos: "Extremo", shots: 11 };
  }
  if (raw.includes("aguilas doradas") || raw.includes("rionegro aguilas")) {
    return { atk: 1.15, def: 1.02, rank: 11, star: "Jes\xFAs Rivas", starPos: "Mediapunta", shots: 11.8 };
  }
  if (raw.includes("envigado")) {
    return { atk: 0.98, def: 1.18, rank: 18, star: "Dorlan Pab\xF3n", starPos: "Delantero", shots: 10.2 };
  }
  if (raw.includes("boyaca chico") || raw.includes("chico fc")) {
    return { atk: 1, def: 1.16, rank: 17, star: "Henry Plazas", starPos: "Defensa", shots: 10.4 };
  }
  if (raw.includes("llaneros")) {
    return { atk: 1.08, def: 1.1, rank: 12, star: "Bryan Urue\xF1a", starPos: "Mediapunta", shots: 10.8 };
  }
  if (raw.includes("cucuta")) {
    return { atk: 1.05, def: 1.12, rank: 14, star: "Jaime Peralta", starPos: "Delantero", shots: 10.6 };
  }
  if (raw.includes("real cartagena")) {
    return { atk: 1.18, def: 0.98, rank: 4, star: "Te\xF3filo Guti\xE9rrez", starPos: "Delantero", shots: 12.2 };
  }
  if (raw.includes("inter miami")) {
    return { atk: 1.48, def: 0.92, rank: 1, star: "Lionel Messi", starPos: "Delantero", shots: 16 };
  }
  if (raw === "internacional" || raw.includes("sc internacional") || raw.includes("sport club internacional") || raw.includes("internacional") && cNorm.includes("brasil")) {
    return { atk: 1.3, def: 0.82, rank: 4, star: "Rafael Santos Borr\xE9", starPos: "Delantero", shots: 14.2 };
  }
  if (raw.includes("barcelona sc") || raw.includes("barcelona guayaquil") || raw.includes("barcelona") && cNorm.includes("ecuador")) {
    return { atk: 1.26, def: 0.88, rank: 3, star: "Janner Corozo", starPos: "Extremo", shots: 13.4 };
  }
  if (raw.includes("liverpool montevideo") || raw.includes("liverpool") && cNorm.includes("uruguay")) {
    return { atk: 1.14, def: 1.02, rank: 7, star: "Renzo Machado", starPos: "Delantero", shots: 11.8 };
  }
  if (raw.includes("arsenal de sarandi") || raw.includes("arsenal") && cNorm.includes("argentina")) {
    return { atk: 0.96, def: 1.15, rank: 18, star: "Tom\xE1s Ortiz", starPos: "Mediapunta", shots: 10.2 };
  }
  if ((raw.includes("river plate") || raw === "ca river plate") && !raw.includes("boston") && !raw.includes("montevideo") && !raw.includes("asuncion") && !cNorm.includes("uruguay") && !cNorm.includes("paraguay")) {
    return { atk: 1.35, def: 0.74, rank: 1, star: "Miguel Borja", starPos: "Delantero", shots: 15 };
  }
  if ((raw.includes("boca juniors") || raw === "ca boca juniors") && !raw.includes("cali") && !cNorm.includes("colombia")) {
    return { atk: 1.2, def: 0.82, rank: 4, star: "Edinson Cavani", starPos: "Delantero", shots: 13.5 };
  }
  if (raw.includes("flamengo")) {
    return { atk: 1.32, def: 0.85, rank: 2, star: "Pedro", starPos: "Delantero", shots: 14.2 };
  }
  if (raw.includes("palmeiras")) {
    return { atk: 1.34, def: 0.76, rank: 2, star: "Est\xEAv\xE3o", starPos: "Extremo", shots: 14.8 };
  }
  const isNonEuropeanLeague = /colombia|brasil|brazil|argentina|ecuador|uruguay|paraguay|peru|chile|bolivia|venezuela|mexico|costa rica|nicaragua|honduras|guatemala|salvador|panama|estados unidos|usa/i.test(cNorm);
  if (isNonEuropeanLeague) {
    return null;
  }
  if (raw.includes("real madrid")) {
    return { atk: 1.48, def: 0.78, rank: 1, star: "Kylian Mbapp\xE9", starPos: "Delantero", shots: 16.5 };
  }
  if ((raw === "barcelona" || raw === "fc barcelona" || raw.includes("fc barcelona")) && !raw.includes("sc") && !raw.includes("guayaquil")) {
    return { atk: 1.44, def: 0.82, rank: 2, star: "Robert Lewandowski", starPos: "Delantero", shots: 15.8 };
  }
  if (raw.includes("manchester city") || raw === "man city") {
    return { atk: 1.55, def: 0.8, rank: 2, star: "Erling Haaland", starPos: "Delantero", shots: 17.5 };
  }
  if ((raw === "arsenal" || raw === "arsenal fc") && !raw.includes("sarandi") && !raw.includes("tula")) {
    return { atk: 1.42, def: 0.72, rank: 1, star: "Bukayo Saka", starPos: "Extremo", shots: 15.2 };
  }
  if ((raw === "liverpool" || raw === "liverpool fc") && !raw.includes("montevideo")) {
    return { atk: 1.46, def: 0.82, rank: 3, star: "Mohamed Salah", starPos: "Extremo", shots: 16.8 };
  }
  if (raw === "chelsea" || raw === "chelsea fc") {
    return { atk: 1.25, def: 0.98, rank: 6, star: "Cole Palmer", starPos: "Mediapunta", shots: 13.9 };
  }
  if (raw.includes("bayern")) {
    return { atk: 1.58, def: 0.84, rank: 1, star: "Harry Kane", starPos: "Delantero", shots: 18.2 };
  }
  if (raw === "psg" || raw.includes("paris saint-germain") || raw.includes("paris sg")) {
    return { atk: 1.45, def: 0.86, rank: 1, star: "Ousmane Demb\xE9l\xE9", starPos: "Extremo", shots: 16 };
  }
  if (raw === "inter" || raw === "inter milan" || raw === "inter milano" || raw.includes("internazionale")) {
    return { atk: 1.42, def: 0.68, rank: 1, star: "Lautaro Mart\xEDnez", starPos: "Delantero", shots: 15.6 };
  }
  if (raw === "juventus" || raw === "juventus fc" || raw.includes("juventus turin")) {
    return { atk: 1.18, def: 0.74, rank: 3, star: "Du\u0161an Vlahovi\u0107", starPos: "Delantero", shots: 12.8 };
  }
  if (raw === "milan" || raw === "ac milan") {
    return { atk: 1.26, def: 0.88, rank: 4, star: "Rafael Le\xE3o", starPos: "Extremo", shots: 14 };
  }
  if (raw.includes("atletico de madrid") || raw.includes("atletico madrid") || raw === "club atletico de madrid") {
    return { atk: 1.28, def: 0.76, rank: 3, star: "Antoine Griezmann", starPos: "Mediapunta", shots: 14.1 };
  }
  if (raw.includes("borussia dortmund") || raw === "dortmund") {
    return { atk: 1.38, def: 0.94, rank: 4, star: "Serhou Guirassy", starPos: "Delantero", shots: 15.4 };
  }
  if (raw.includes("leverkusen")) {
    return { atk: 1.45, def: 0.81, rank: 2, star: "Florian Wirtz", starPos: "Mediapunta", shots: 16.2 };
  }
  if (raw === "sevilla" || raw === "sevilla fc") {
    return { atk: 1.05, def: 1.12, rank: 12, star: "Isaac Romero", starPos: "Delantero", shots: 11.8 };
  }
  if (raw === "valencia" || raw === "valencia cf") {
    return { atk: 0.95, def: 1.15, rank: 17, star: "Hugo Duro", starPos: "Delantero", shots: 11.2 };
  }
  if (raw.includes("espanyol")) {
    return { atk: 0.9, def: 1.22, rank: 18, star: "Javi Puado", starPos: "Extremo", shots: 10.4 };
  }
  if (raw.includes("aston villa")) {
    return { atk: 1.3, def: 0.92, rank: 5, star: "Ollie Watkins", starPos: "Delantero", shots: 14.4 };
  }
  if (raw.includes("tottenham")) {
    return { atk: 1.32, def: 1.02, rank: 7, star: "Son Heung-min", starPos: "Delantero", shots: 14.8 };
  }
  return null;
}
function parseEspnFormString(rawForm) {
  if (!rawForm || typeof rawForm !== "string") return null;
  const cleaned = rawForm.toUpperCase().replace(/[^WDL]/g, "").split("").slice(-5);
  return cleaned.length >= 2 ? cleaned : null;
}
function parseEspnSoccerRecord(rawRecord) {
  if (!rawRecord || typeof rawRecord !== "string") return null;
  const parts = rawRecord.trim().split("-").map((n) => parseInt(n, 10));
  if (parts.length < 2 || parts.some((n) => isNaN(n) || n < 0)) return null;
  const wins = parts[0] || 0;
  const draws = parts.length >= 3 ? parts[1] || 0 : 0;
  const losses = parts.length >= 3 ? parts[2] || 0 : parts[1] || 0;
  const total = wins + draws + losses;
  if (total < 2) return null;
  return { wins, draws, losses, total, ppg: (wins * 3 + draws) / total };
}
function getTeamRating(name, _id, isHome, country, espnForm, espnRecord) {
  const matched = matchKnownClub(name, country);
  const realForm = parseEspnFormString(espnForm);
  const realRecord = parseEspnSoccerRecord(espnRecord);
  const formPpg = realForm ? realForm.reduce((acc, r) => acc + (r === "W" ? 3 : r === "D" ? 1 : 0), 0) / realForm.length : null;
  const realSignalPpg = realRecord && formPpg !== null ? realRecord.ppg * 0.65 + formPpg * 0.35 : realRecord ? realRecord.ppg : formPpg;
  if (matched) {
    let atk = matched.atk;
    let def = matched.def;
    let rank = matched.rank;
    const points = realRecord ? realRecord.wins * 3 + realRecord.draws : Math.max(15, 75 - matched.rank * 3);
    if (realSignalPpg !== null) {
      const delta = (realSignalPpg - 1.5) * 0.14;
      atk = Math.max(0.78, Math.min(1.75, Math.round((atk + delta) * 100) / 100));
      def = Math.max(0.62, Math.min(1.42, Math.round((def - delta * 0.85) * 100) / 100));
      if (realRecord && realRecord.total >= 6) rank = Math.max(1, Math.min(20, Math.round(20 - realRecord.ppg / 3 * 19)));
    }
    return {
      rank,
      points,
      form: realForm || ["W", "D", "W", "D", "W"],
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
      rank: Math.max(1, Math.min(20, Math.round(20 - realSignalPpg / 3 * 19))),
      points: realRecord ? realRecord.wins * 3 + realRecord.draws : Math.max(12, Math.round(realSignalPpg * 16)),
      form: realForm || ["D", "W", "D", "L", "D"],
      attackStrength: Math.max(0.78, Math.min(1.52, Math.round((1.05 + normalized * 0.34) * 100) / 100)),
      defenseStrength: Math.max(0.72, Math.min(1.38, Math.round((1.02 - normalized * 0.28) * 100) / 100)),
      shots: Math.max(8.5, Math.min(16, Math.round((11.6 + normalized * 2.8) * 10) / 10)),
      starName: resolveTeamStarPlayerName(name),
      starPos: "Delantero"
    };
  }
  return {
    rank: 10,
    points: 25,
    form: isHome ? ["D", "W", "D", "L", "D"] : ["L", "D", "W", "D", "L"],
    attackStrength: 1.02,
    defenseStrength: 1,
    shots: 11.4,
    starName: resolveTeamStarPlayerName(name),
    starPos: "Delantero"
  };
}
function getUserTimeZone() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && tz.trim().length > 0) {
      return tz.trim();
    }
  } catch {
  }
  return "America/Bogota";
}
function formatToColombiaTime(isoOrTimestamp) {
  const userTz = getUserTimeZone();
  if (!isoOrTimestamp) {
    return { date: getColombiaDateString(0), time: "19:00", fullLabel: "19:00" };
  }
  const d = typeof isoOrTimestamp === "number" ? new Date(isoOrTimestamp < 1e12 ? isoOrTimestamp * 1e3 : isoOrTimestamp) : new Date(isoOrTimestamp);
  if (isNaN(d.getTime())) {
    return { date: getColombiaDateString(0), time: "19:00", fullLabel: "19:00" };
  }
  let date = "";
  let time = "19:00";
  try {
    date = new Intl.DateTimeFormat("en-CA", {
      timeZone: userTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(d);
    time = new Intl.DateTimeFormat("es-CO", {
      timeZone: userTz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(d);
  } catch {
    date = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Bogota",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(d);
    time = new Intl.DateTimeFormat("es-CO", {
      timeZone: "America/Bogota",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(d);
  }
  return { date, time, fullLabel: time };
}
function getColombiaDateString(offsetDays = 0) {
  const userTz = getUserTimeZone();
  const d = /* @__PURE__ */ new Date();
  if (offsetDays !== 0) {
    d.setDate(d.getDate() + offsetDays);
  }
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: userTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(d);
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Bogota",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(d);
  }
}
function resolveRecognizableTeamShortName(fullName, rawShort) {
  if (!fullName) return rawShort || "Equipo";
  const cleanFull = fullName.trim();
  const INVALID_STANDALONE = /* @__PURE__ */ new Set([
    "san",
    "st",
    "st.",
    "sta",
    "sta.",
    "santa",
    "santo",
    "real",
    "club",
    "cd",
    "cf",
    "ca",
    "cs",
    "deportivo",
    "atletico",
    "atl\xE9tico",
    "sporting",
    "inter",
    "racing",
    "boca",
    "river",
    "union",
    "uni\xF3n",
    "independiente",
    "estudiantes",
    "leones",
    "la",
    "los",
    "el",
    "las",
    "al"
  ]);
  if (rawShort && typeof rawShort === "string") {
    const sTrim = rawShort.trim();
    if (sTrim.length >= 4 && !INVALID_STANDALONE.has(sTrim.toLowerCase())) {
      return sTrim;
    }
  }
  if (cleanFull.length <= 24) {
    return cleanFull;
  }
  const words = cleanFull.split(/\s+/);
  if (words.length <= 2) {
    return cleanFull;
  }
  const firstWordLower = words[0].toLowerCase().replace(/[.,]/g, "");
  if (INVALID_STANDALONE.has(firstWordLower)) {
    return `${words[0]} ${words[1]}`;
  }
  const lastWordLower = words[words.length - 1].toLowerCase().replace(/[.,]/g, "");
  if (["fc", "cf", "sc", "sad", "cd", "ca"].includes(lastWordLower)) {
    return words.slice(0, -1).join(" ");
  }
  return cleanFull;
}
var REPORTED_LIVE = /* @__PURE__ */ new Set(["1H", "2H", "HT", "BT", "LIVE", "INT", "ET", "1ET", "2ET", "P", "PEN"]);
function mapApiSportsFixture(raw, fallbackTargetDate) {
  const fixtureId = String(raw.fixture?.id || Math.random());
  const rawDateOrTimestamp = raw.fixture?.timestamp ? raw.fixture.timestamp * 1e3 : raw.fixture?.date;
  const localTimeInfo = formatToColombiaTime(rawDateOrTimestamp);
  const kickoff = localTimeInfo.time;
  const matchDate = localTimeInfo.date || fallbackTargetDate;
  const statusShort = String(raw.fixture?.status?.short || "").toUpperCase();
  const elapsed = raw.fixture?.status?.elapsed;
  const hasGoalsReported = raw.goals?.home !== null && raw.goals?.home !== void 0 || raw.score?.fulltime?.home !== null && raw.score?.fulltime?.home !== void 0;
  const homeGoals = raw.goals?.home ?? raw.score?.fulltime?.home ?? 0;
  const awayGoals = raw.goals?.away ?? raw.score?.fulltime?.away ?? 0;
  const matchTimestampMs = raw.fixture?.timestamp ? raw.fixture.timestamp * 1e3 : raw.fixture?.date ? new Date(raw.fixture.date).getTime() : 0;
  const nowMs = Date.now();
  const minutesSinceKickoff = matchTimestampMs > 0 ? (nowMs - matchTimestampMs) / 6e4 : -1;
  let status = "SCHEDULED";
  if (["FT", "AET", "AWD", "WO"].includes(statusShort)) {
    status = "FINISHED";
  } else if (statusShort === "PST") {
    status = "POSTPONED";
  } else if (statusShort === "CANC") {
    status = "CANCELLED";
  } else if (statusShort === "SUSP" || statusShort === "ABD") {
    status = "SUSPENDED";
  } else if (matchTimestampMs > 0 && minutesSinceKickoff >= (REPORTED_LIVE.has(statusShort) ? 240 : 130)) {
    status = "FINISHED";
  } else if (statusShort === "PEN" || statusShort === "P") {
    status = "PENALTY_SHOOTOUT";
  } else if (["ET", "1ET", "2ET"].includes(statusShort)) {
    status = "EXTRA_TIME";
  } else if (["1H", "2H", "HT", "BT", "LIVE", "INT"].includes(statusShort)) {
    status = "IN_PLAY";
  } else if (hasGoalsReported && (elapsed >= 90 || minutesSinceKickoff >= 110)) {
    status = "FINISHED";
  } else if (hasGoalsReported && minutesSinceKickoff > 0 && minutesSinceKickoff < 115) {
    status = "IN_PLAY";
  } else {
    status = "SCHEDULED";
  }
  const isExplicitHT = statusShort === "HT" || statusShort === "BT" || statusShort === "INT";
  const isSimulatedHT = status === "IN_PLAY" && !isExplicitHT && (statusShort === "NS" || !elapsed) && minutesSinceKickoff >= 48 && minutesSinceKickoff <= 64;
  const isHalfTime = isExplicitHT || isSimulatedHT;
  let resolvedMinute = 90;
  if (status === "IN_PLAY" || status === "EXTRA_TIME" || status === "PENALTY_SHOOTOUT") {
    if (isHalfTime) {
      resolvedMinute = 45;
    } else if (status === "PENALTY_SHOOTOUT") {
      resolvedMinute = 120;
    } else if (typeof elapsed === "number" && elapsed > 0 && statusShort !== "NS") {
      resolvedMinute = Math.min(125, Math.max(1, elapsed));
    } else if (minutesSinceKickoff > 0) {
      resolvedMinute = minutesSinceKickoff <= 48 ? Math.min(45, Math.max(1, Math.floor(minutesSinceKickoff - 1))) : Math.min(90, Math.max(46, 45 + Math.floor(minutesSinceKickoff - 66)));
    } else {
      resolvedMinute = 45;
    }
    if (!isHalfTime && Array.isArray(raw.liveEvents)) {
      const maxEventMin = raw.liveEvents.reduce((acc, ev) => {
        if (ev.type === "PERIOD_HALF" || ev.type === "PERIOD_END" || ev.type === "PERIOD_START") {
          return acc;
        }
        return Math.max(acc, Number(ev.minute || 0));
      }, 0);
      if (maxEventMin > resolvedMinute) {
        resolvedMinute = maxEventMin;
      }
    }
  }
  const currentScore = status !== "SCHEDULED" || hasGoalsReported ? {
    home: Number(homeGoals),
    away: Number(awayGoals),
    minute: resolvedMinute,
    isHalfTime,
    statusShort: isHalfTime ? "HT" : statusShort || (status === "IN_PLAY" ? "2H" : "FT")
  } : void 0;
  const refName = raw.fixture?.referee || "Por confirmar";
  const rigor = "Moderado";
  const homeTeamName = raw.teams?.home?.name || "Equipo Local";
  const homeTeamId = raw.teams?.home?.id || 1;
  const awayTeamName = raw.teams?.away?.name || "Equipo Visitante";
  const awayTeamId = raw.teams?.away?.id || 2;
  const leagueCountry = raw.league?.country || "Internacional";
  const homeRating = getTeamRating(homeTeamName, homeTeamId, true, leagueCountry, raw.espnForm?.home, raw.espnRecords?.home);
  const awayRating = getTeamRating(awayTeamName, awayTeamId, false, leagueCountry, raw.espnForm?.away, raw.espnRecords?.away);
  return {
    id: fixtureId,
    espnEventId: raw.espnEventId ? String(raw.espnEventId) : void 0,
    sourceProviders: Array.isArray(raw.sourceProviders) ? raw.sourceProviders.map(String) : void 0,
    footballDataCrossCheck: raw.footballDataCrossCheck || void 0,
    externalOdds: raw.externalOdds || void 0,
    date: matchDate,
    time: kickoff,
    startTimestamp: matchTimestampMs > 0 ? matchTimestampMs : void 0,
    status,
    currentScore,
    liveStats: raw.liveStats,
    liveEvents: Array.isArray(raw.liveEvents) ? raw.liveEvents : void 0,
    liveRosters: raw.liveRosters,
    league: {
      id: raw.league?.id || 1,
      name: raw.league?.name || "Liga de Primera Divisi\xF3n",
      country: raw.league?.country || "Internacional",
      flag: raw.league?.flag || "\u26BD",
      logo: raw.league?.logo || void 0,
      round: raw.league?.round || "Jornada Regular",
      avgGoalsPerMatch: 2.75,
      avgCardsPerMatch: 4.5
    },
    homeTeam: {
      id: homeTeamId,
      name: homeTeamName,
      shortName: resolveRecognizableTeamShortName(homeTeamName, raw.teams?.home?.shortName),
      logo: raw.teams?.home?.logo || "",
      color: raw.teams?.home?.color || void 0,
      alternateColor: raw.teams?.home?.alternateColor || void 0,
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
          raw.liveRosters?.homeStarters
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
      logo: raw.teams?.away?.logo || "",
      color: raw.teams?.away?.color || void 0,
      alternateColor: raw.teams?.away?.alternateColor || void 0,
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
          raw.liveRosters?.awayStarters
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
      nationality: raw.league?.country || "Internacional",
      rigor,
      avgYellowCards: 4,
      avgRedCards: 0.12,
      foulsPerCard: 5.2
    },
    venue: {
      name: raw.fixture?.venue?.name || "Estadio Principal",
      city: raw.fixture?.venue?.city || "Sede",
      capacity: 5e4
    },
    travel: {
      awayDistanceKm: 420,
      awayFlightHours: 1.2
    },
    derbyOrRivalry: Boolean(homeRating.rank <= 4 && awayRating.rank <= 4)
  };
}
var UPCOMING_CACHE_TTL_MS = 5 * 60 * 1e3;
var UPCOMING_LIVE_CACHE_TTL_MS = 20 * 1e3;
var SESSION_CACHE_TTL_MS = 20 * 1e3;

// src/services/nbaApiService.ts
function americanToDecimal(americanStr) {
  if (americanStr === void 0 || americanStr === null || americanStr === "") return void 0;
  if (typeof americanStr === "string") {
    const clean = americanStr.trim().toUpperCase();
    if (clean === "EVEN" || clean === "EV" || clean === "PK" || clean === "PICK") {
      return 2;
    }
  }
  const num = typeof americanStr === "number" ? americanStr : parseFloat(String(americanStr).replace("+", ""));
  if (isNaN(num) || num === 0) return void 0;
  const dec = num > 0 ? Math.round((1 + num / 100) * 100) / 100 : Math.round((1 + 100 / Math.abs(num)) * 100) / 100;
  if (!isFinite(dec) || dec < 1.01 || dec > 35) return void 0;
  return dec;
}
function parseWinLossSummary(summary) {
  if (!summary || typeof summary !== "string") return {};
  const m = summary.trim().match(/^(\d+)\s*-\s*(\d+)/);
  if (!m) return {};
  const w = parseInt(m[1], 10);
  const l = parseInt(m[2], 10);
  if (isNaN(w) || isNaN(l) || w + l === 0) return {};
  return { wins: w, losses: l };
}
var NBA_TEAMS = {
  celtics: {
    id: 1,
    name: "Boston Celtics",
    shortName: "BOS Celtics",
    city: "Boston",
    logo: "https://media.api-sports.io/basketball/teams/133.png",
    conference: "Este",
    division: "Atlantic",
    wins: 48,
    losses: 14,
    streak: "W4",
    pace: 98.4,
    offensiveRating: 122.2,
    defensiveRating: 110.4,
    netRating: 11.8,
    threePointAttemptRate: 0.472,
    threePointPct: 38.6,
    restDays: 2,
    keyPlayers: [
      {
        id: "tatum",
        name: "Jayson Tatum",
        team: "Boston Celtics",
        position: "SF",
        seasonPpg: 27.4,
        season3pm: 3.2,
        seasonApg: 4.9,
        seasonRpg: 8.3,
        projectedMinutes: 36,
        usageRate: 29.8,
        projectedPoints: 28.1,
        pointsLine: 27.5,
        overPointsProb: 56.4,
        underPointsProb: 43.6,
        projected3pm: 3.4,
        threePointersLine: 3.5,
        over3pmProb: 52.8,
        under3pmProb: 47.2
      },
      {
        id: "brown",
        name: "Jaylen Brown",
        team: "Boston Celtics",
        position: "SG",
        seasonPpg: 23.2,
        season3pm: 2.3,
        seasonApg: 3.6,
        seasonRpg: 5.5,
        projectedMinutes: 34,
        usageRate: 27.1,
        projectedPoints: 23.8,
        pointsLine: 23.5,
        overPointsProb: 54.2,
        underPointsProb: 45.8,
        projected3pm: 2.4,
        threePointersLine: 2.5,
        over3pmProb: 48.6,
        under3pmProb: 51.4
      }
    ]
  },
  lakers: {
    id: 2,
    name: "Los Angeles Lakers",
    shortName: "LA Lakers",
    city: "Los Angeles",
    logo: "https://media.api-sports.io/basketball/teams/145.png",
    conference: "Oeste",
    division: "Pacific",
    wins: 38,
    losses: 25,
    streak: "W2",
    pace: 101.2,
    offensiveRating: 115.8,
    defensiveRating: 113.6,
    netRating: 2.2,
    threePointAttemptRate: 0.354,
    threePointPct: 36.4,
    restDays: 1,
    keyPlayers: [
      {
        id: "lebron",
        name: "LeBron James",
        team: "Los Angeles Lakers",
        position: "SF",
        seasonPpg: 25.1,
        season3pm: 2.2,
        seasonApg: 8.2,
        seasonRpg: 7.3,
        projectedMinutes: 35,
        usageRate: 28.4,
        projectedPoints: 25.6,
        pointsLine: 25.5,
        overPointsProb: 53.8,
        underPointsProb: 46.2,
        projected3pm: 2.3,
        threePointersLine: 2.5,
        over3pmProb: 46.2,
        under3pmProb: 53.8
      },
      {
        id: "ad",
        name: "Anthony Davis",
        team: "Los Angeles Lakers",
        position: "C",
        seasonPpg: 24.8,
        season3pm: 0.6,
        seasonApg: 3.4,
        seasonRpg: 12.4,
        projectedMinutes: 36,
        usageRate: 27.2,
        projectedPoints: 26.2,
        pointsLine: 25.5,
        overPointsProb: 57.1,
        underPointsProb: 42.9,
        projected3pm: 0.6,
        threePointersLine: 0.5,
        over3pmProb: 45.1,
        under3pmProb: 54.9
      }
    ]
  },
  warriors: {
    id: 3,
    name: "Golden State Warriors",
    shortName: "GS Warriors",
    city: "San Francisco",
    logo: "https://media.api-sports.io/basketball/teams/141.png",
    conference: "Oeste",
    division: "Pacific",
    wins: 36,
    losses: 27,
    streak: "W1",
    pace: 100.8,
    offensiveRating: 117.4,
    defensiveRating: 114.2,
    netRating: 3.2,
    threePointAttemptRate: 0.442,
    threePointPct: 37.9,
    restDays: 1,
    keyPlayers: [
      {
        id: "curry",
        name: "Stephen Curry",
        team: "Golden State Warriors",
        position: "PG",
        seasonPpg: 27.2,
        season3pm: 4.8,
        seasonApg: 5.1,
        seasonRpg: 4.4,
        projectedMinutes: 34,
        usageRate: 30.6,
        projectedPoints: 28.4,
        pointsLine: 27.5,
        overPointsProb: 58.6,
        underPointsProb: 41.4,
        projected3pm: 4.7,
        threePointersLine: 4.5,
        over3pmProb: 55.4,
        under3pmProb: 44.6
      }
    ]
  },
  nuggets: {
    id: 4,
    name: "Denver Nuggets",
    shortName: "DEN Nuggets",
    city: "Denver",
    logo: "https://media.api-sports.io/basketball/teams/138.png",
    conference: "Oeste",
    division: "Northwest",
    wins: 45,
    losses: 19,
    streak: "W3",
    pace: 97.2,
    offensiveRating: 118.9,
    defensiveRating: 111.4,
    netRating: 7.5,
    threePointAttemptRate: 0.362,
    threePointPct: 37.4,
    restDays: 2,
    keyPlayers: [
      {
        id: "jokic",
        name: "Nikola Joki\u0107",
        team: "Denver Nuggets",
        position: "C",
        seasonPpg: 26.3,
        season3pm: 1.2,
        seasonApg: 9.2,
        seasonRpg: 12.2,
        projectedMinutes: 35,
        usageRate: 28.9,
        projectedPoints: 27.1,
        pointsLine: 26.5,
        overPointsProb: 56.8,
        underPointsProb: 43.2,
        projected3pm: 1.3,
        threePointersLine: 1.5,
        over3pmProb: 43.2,
        under3pmProb: 56.8
      },
      {
        id: "murray",
        name: "Jamal Murray",
        team: "Denver Nuggets",
        position: "PG",
        seasonPpg: 21.2,
        season3pm: 2.5,
        seasonApg: 6.5,
        seasonRpg: 4.1,
        projectedMinutes: 34,
        usageRate: 25.8,
        projectedPoints: 21.8,
        pointsLine: 21.5,
        overPointsProb: 52.4,
        underPointsProb: 47.6,
        projected3pm: 2.6,
        threePointersLine: 2.5,
        over3pmProb: 53.6,
        under3pmProb: 46.4
      }
    ]
  },
  mavericks: {
    id: 5,
    name: "Dallas Mavericks",
    shortName: "DAL Mavericks",
    city: "Dallas",
    logo: "https://media.api-sports.io/basketball/teams/137.png",
    conference: "Oeste",
    division: "Southwest",
    wins: 40,
    losses: 23,
    streak: "W2",
    pace: 100.4,
    offensiveRating: 118.5,
    defensiveRating: 114.6,
    netRating: 3.9,
    threePointAttemptRate: 0.435,
    threePointPct: 37.2,
    restDays: 1,
    keyPlayers: [
      {
        id: "doncic",
        name: "Luka Don\u010Di\u0107",
        team: "Dallas Mavericks",
        position: "PG",
        seasonPpg: 33.9,
        season3pm: 4.1,
        seasonApg: 9.8,
        seasonRpg: 9.2,
        projectedMinutes: 37,
        usageRate: 35.8,
        projectedPoints: 34.6,
        pointsLine: 33.5,
        overPointsProb: 59.4,
        underPointsProb: 40.6,
        projected3pm: 4.2,
        threePointersLine: 3.5,
        over3pmProb: 62.4,
        under3pmProb: 37.6
      },
      {
        id: "kyrie",
        name: "Kyrie Irving",
        team: "Dallas Mavericks",
        position: "SG",
        seasonPpg: 25.6,
        season3pm: 3,
        seasonApg: 5.2,
        seasonRpg: 5,
        projectedMinutes: 35,
        usageRate: 27.6,
        projectedPoints: 25.8,
        pointsLine: 25.5,
        overPointsProb: 53.2,
        underPointsProb: 46.8,
        projected3pm: 3.1,
        threePointersLine: 2.5,
        over3pmProb: 58.2,
        under3pmProb: 41.8
      }
    ]
  },
  bucks: {
    id: 6,
    name: "Milwaukee Bucks",
    shortName: "MIL Bucks",
    city: "Milwaukee",
    logo: "https://media.api-sports.io/basketball/teams/146.png",
    conference: "Este",
    division: "Central",
    wins: 42,
    losses: 22,
    streak: "W1",
    pace: 100.9,
    offensiveRating: 118.8,
    defensiveRating: 115.1,
    netRating: 3.7,
    threePointAttemptRate: 0.408,
    threePointPct: 37.6,
    restDays: 2,
    keyPlayers: [
      {
        id: "giannis",
        name: "Giannis Antetokounmpo",
        team: "Milwaukee Bucks",
        position: "PF",
        seasonPpg: 30.7,
        season3pm: 0.5,
        seasonApg: 6.4,
        seasonRpg: 11.2,
        projectedMinutes: 35,
        usageRate: 33.2,
        projectedPoints: 31.4,
        pointsLine: 30.5,
        overPointsProb: 58.2,
        underPointsProb: 41.8,
        projected3pm: 0.5,
        threePointersLine: 0.5,
        over3pmProb: 39.4,
        under3pmProb: 60.6
      },
      {
        id: "lillard",
        name: "Damian Lillard",
        team: "Milwaukee Bucks",
        position: "PG",
        seasonPpg: 24.4,
        season3pm: 3.2,
        seasonApg: 7,
        seasonRpg: 4.4,
        projectedMinutes: 35,
        usageRate: 28.1,
        projectedPoints: 24.9,
        pointsLine: 24.5,
        overPointsProb: 54.1,
        underPointsProb: 45.9,
        projected3pm: 3.3,
        threePointersLine: 3.5,
        over3pmProb: 49.5,
        under3pmProb: 50.5
      }
    ]
  },
  thunder: {
    id: 7,
    name: "Oklahoma City Thunder",
    shortName: "OKC Thunder",
    city: "Oklahoma City",
    logo: "https://media.api-sports.io/basketball/teams/149.png",
    conference: "Oeste",
    division: "Northwest",
    wins: 46,
    losses: 18,
    streak: "W4",
    pace: 100.2,
    offensiveRating: 119.4,
    defensiveRating: 111,
    netRating: 8.4,
    threePointAttemptRate: 0.388,
    threePointPct: 39.2,
    restDays: 1,
    keyPlayers: [
      {
        id: "shai",
        name: "Shai Gilgeous-Alexander",
        team: "Oklahoma City Thunder",
        position: "PG",
        seasonPpg: 31.1,
        season3pm: 1.4,
        seasonApg: 6.5,
        seasonRpg: 5.6,
        projectedMinutes: 35,
        usageRate: 32.6,
        projectedPoints: 31.8,
        pointsLine: 30.5,
        overPointsProb: 59.8,
        underPointsProb: 40.2,
        projected3pm: 1.5,
        threePointersLine: 1.5,
        over3pmProb: 48.2,
        under3pmProb: 51.8
      }
    ]
  },
  knicks: {
    id: 8,
    name: "New York Knicks",
    shortName: "NY Knicks",
    city: "New York",
    logo: "https://media.api-sports.io/basketball/teams/148.png",
    conference: "Este",
    division: "Atlantic",
    wins: 39,
    losses: 24,
    streak: "W3",
    pace: 96.4,
    offensiveRating: 117.2,
    defensiveRating: 112.5,
    netRating: 4.7,
    threePointAttemptRate: 0.402,
    threePointPct: 37,
    restDays: 2,
    keyPlayers: [
      {
        id: "brunson",
        name: "Jalen Brunson",
        team: "New York Knicks",
        position: "PG",
        seasonPpg: 27.8,
        season3pm: 2.8,
        seasonApg: 6.7,
        seasonRpg: 3.6,
        projectedMinutes: 36,
        usageRate: 31.4,
        projectedPoints: 28.5,
        pointsLine: 27.5,
        overPointsProb: 57.6,
        underPointsProb: 42.4,
        projected3pm: 2.9,
        threePointersLine: 2.5,
        over3pmProb: 56.4,
        under3pmProb: 43.6
      }
    ]
  },
  timberwolves: {
    id: 9,
    name: "Minnesota Timberwolves",
    shortName: "MIN Timberwolves",
    city: "Minneapolis",
    logo: "https://media.api-sports.io/basketball/teams/147.png",
    conference: "Oeste",
    division: "Northwest",
    wins: 46,
    losses: 21,
    streak: "W2",
    pace: 97.8,
    offensiveRating: 116.5,
    defensiveRating: 108.9,
    netRating: 7.6,
    threePointAttemptRate: 0.384,
    threePointPct: 37.8,
    restDays: 2,
    keyPlayers: [
      {
        id: "edwards",
        name: "Anthony Edwards",
        team: "Minnesota Timberwolves",
        position: "SG",
        seasonPpg: 26.8,
        season3pm: 2.6,
        seasonApg: 5.2,
        seasonRpg: 5.4,
        projectedMinutes: 35,
        usageRate: 31.8,
        projectedPoints: 27.4,
        pointsLine: 26.5,
        overPointsProb: 57.2,
        underPointsProb: 42.8,
        projected3pm: 2.8,
        threePointersLine: 2.5,
        over3pmProb: 54.8,
        under3pmProb: 45.2
      }
    ]
  },
  pacers: {
    id: 10,
    name: "Indiana Pacers",
    shortName: "IND Pacers",
    city: "Indianapolis",
    logo: "https://media.api-sports.io/basketball/teams/142.png",
    conference: "Este",
    division: "Central",
    wins: 41,
    losses: 26,
    streak: "W3",
    pace: 102.5,
    offensiveRating: 121.8,
    defensiveRating: 117.2,
    netRating: 4.6,
    threePointAttemptRate: 0.412,
    threePointPct: 38.2,
    restDays: 1,
    keyPlayers: [
      {
        id: "haliburton",
        name: "Tyrese Haliburton",
        team: "Indiana Pacers",
        position: "PG",
        seasonPpg: 21.4,
        season3pm: 3.1,
        seasonApg: 10.9,
        seasonRpg: 3.9,
        projectedMinutes: 34,
        usageRate: 26.4,
        projectedPoints: 22.1,
        pointsLine: 21.5,
        overPointsProb: 55.4,
        underPointsProb: 44.6,
        projected3pm: 3.3,
        threePointersLine: 2.5,
        over3pmProb: 59.2,
        under3pmProb: 40.8
      }
    ]
  },
  grizzlies: {
    id: 11,
    name: "Memphis Grizzlies",
    shortName: "MEM Grizzlies",
    city: "Memphis",
    logo: "https://media.api-sports.io/basketball/teams/146.png",
    conference: "Oeste",
    division: "Southwest",
    wins: 36,
    losses: 28,
    streak: "W1",
    pace: 99.4,
    offensiveRating: 114.8,
    defensiveRating: 112.4,
    netRating: 2.4,
    threePointAttemptRate: 0.395,
    threePointPct: 36.2,
    restDays: 2,
    keyPlayers: [
      {
        id: "morant",
        name: "Ja Morant",
        team: "Memphis Grizzlies",
        position: "PG",
        seasonPpg: 25.1,
        season3pm: 1.8,
        seasonApg: 8.1,
        seasonRpg: 5.6,
        projectedMinutes: 34,
        usageRate: 32.2,
        projectedPoints: 26,
        pointsLine: 25.5,
        overPointsProb: 56.1,
        underPointsProb: 43.9,
        projected3pm: 1.9,
        threePointersLine: 1.5,
        over3pmProb: 51.5,
        under3pmProb: 48.5
      }
    ]
  },
  magic: {
    id: 12,
    name: "Orlando Magic",
    shortName: "ORL Magic",
    city: "Orlando",
    logo: "https://media.api-sports.io/basketball/teams/151.png",
    conference: "Este",
    division: "Southeast",
    wins: 40,
    losses: 26,
    streak: "W2",
    pace: 97.1,
    offensiveRating: 113.9,
    defensiveRating: 110.8,
    netRating: 3.1,
    threePointAttemptRate: 0.362,
    threePointPct: 35.5,
    restDays: 2,
    keyPlayers: [
      {
        id: "banchero",
        name: "Paolo Banchero",
        team: "Orlando Magic",
        position: "PF",
        seasonPpg: 23,
        season3pm: 1.6,
        seasonApg: 5.4,
        seasonRpg: 6.9,
        projectedMinutes: 35,
        usageRate: 29.7,
        projectedPoints: 23.8,
        pointsLine: 22.5,
        overPointsProb: 56.4,
        underPointsProb: 43.6,
        projected3pm: 1.7,
        threePointersLine: 1.5,
        over3pmProb: 49.2,
        under3pmProb: 50.8
      }
    ]
  },
  bulls: {
    id: 13,
    name: "Chicago Bulls",
    shortName: "CHI Bulls",
    city: "Chicago",
    logo: "https://media.api-sports.io/basketball/teams/135.png",
    conference: "Este",
    division: "Central",
    wins: 34,
    losses: 32,
    streak: "L1",
    pace: 98.6,
    offensiveRating: 114.2,
    defensiveRating: 115.6,
    netRating: -1.4,
    threePointAttemptRate: 0.378,
    threePointPct: 36.1,
    restDays: 1,
    keyPlayers: [
      {
        id: "lavine",
        name: "Zach LaVine",
        team: "Chicago Bulls",
        position: "SG",
        seasonPpg: 22.6,
        season3pm: 2.7,
        seasonApg: 4.1,
        seasonRpg: 4.8,
        projectedMinutes: 34,
        usageRate: 28.5,
        projectedPoints: 23.2,
        pointsLine: 22.5,
        overPointsProb: 54.3,
        underPointsProb: 45.7,
        projected3pm: 2.8,
        threePointersLine: 2.5,
        over3pmProb: 52.8,
        under3pmProb: 47.2
      }
    ]
  },
  suns: {
    id: 14,
    name: "Phoenix Suns",
    shortName: "PHX Suns",
    city: "Phoenix",
    logo: "https://media.api-sports.io/basketball/teams/153.png",
    conference: "Oeste",
    division: "Pacific",
    wins: 42,
    losses: 25,
    streak: "W2",
    pace: 99.2,
    offensiveRating: 118.4,
    defensiveRating: 114.8,
    netRating: 3.6,
    threePointAttemptRate: 0.388,
    threePointPct: 37.9,
    restDays: 1,
    keyPlayers: [
      {
        id: "booker",
        name: "Devin Booker",
        team: "Phoenix Suns",
        position: "SG",
        seasonPpg: 27.1,
        season3pm: 2.3,
        seasonApg: 6.9,
        seasonRpg: 4.5,
        projectedMinutes: 36,
        usageRate: 30.1,
        projectedPoints: 27.8,
        pointsLine: 26.5,
        overPointsProb: 58.2,
        underPointsProb: 41.8,
        projected3pm: 2.5,
        threePointersLine: 2.5,
        over3pmProb: 51.2,
        under3pmProb: 48.8
      }
    ]
  },
  pelicans: {
    id: 15,
    name: "New Orleans Pelicans",
    shortName: "NOP Pelicans",
    city: "New Orleans",
    logo: "https://media.api-sports.io/basketball/teams/150.png",
    conference: "Oeste",
    division: "Southwest",
    wins: 39,
    losses: 27,
    streak: "W1",
    pace: 99.8,
    offensiveRating: 117.1,
    defensiveRating: 113.2,
    netRating: 3.9,
    threePointAttemptRate: 0.368,
    threePointPct: 37.5,
    restDays: 2,
    keyPlayers: [
      {
        id: "zion",
        name: "Zion Williamson",
        team: "New Orleans Pelicans",
        position: "PF",
        seasonPpg: 24.2,
        season3pm: 0.2,
        seasonApg: 5.1,
        seasonRpg: 6.2,
        projectedMinutes: 33,
        usageRate: 29.5,
        projectedPoints: 24.8,
        pointsLine: 23.5,
        overPointsProb: 56.8,
        underPointsProb: 43.2,
        projected3pm: 0.2,
        threePointersLine: 0.5,
        over3pmProb: 24,
        under3pmProb: 76
      }
    ]
  },
  jazz: {
    id: 16,
    name: "Utah Jazz",
    shortName: "UTA Jazz",
    city: "Salt Lake City",
    logo: "https://media.api-sports.io/basketball/teams/158.png",
    conference: "Oeste",
    division: "Northwest",
    wins: 30,
    losses: 37,
    streak: "L2",
    pace: 101.4,
    offensiveRating: 115.1,
    defensiveRating: 119.5,
    netRating: -4.4,
    threePointAttemptRate: 0.428,
    threePointPct: 36.4,
    restDays: 1,
    keyPlayers: [
      {
        id: "markkanen",
        name: "Lauri Markkanen",
        team: "Utah Jazz",
        position: "PF",
        seasonPpg: 23.2,
        season3pm: 3.2,
        seasonApg: 2,
        seasonRpg: 8.2,
        projectedMinutes: 34,
        usageRate: 27.2,
        projectedPoints: 23.9,
        pointsLine: 22.5,
        overPointsProb: 57.5,
        underPointsProb: 42.5,
        projected3pm: 3.4,
        threePointersLine: 2.5,
        over3pmProb: 61.2,
        under3pmProb: 38.8
      }
    ]
  },
  hornets: {
    id: 17,
    name: "Charlotte Hornets",
    shortName: "CHA Hornets",
    city: "Charlotte",
    logo: "https://media.api-sports.io/basketball/teams/134.png",
    conference: "Este",
    division: "Southeast",
    wins: 25,
    losses: 42,
    streak: "L1",
    pace: 99.6,
    offensiveRating: 111.8,
    defensiveRating: 118.9,
    netRating: -7.1,
    threePointAttemptRate: 0.418,
    threePointPct: 35.8,
    restDays: 1,
    keyPlayers: [
      {
        id: "lamelo",
        name: "LaMelo Ball",
        team: "Charlotte Hornets",
        position: "PG",
        seasonPpg: 24.1,
        season3pm: 3.3,
        seasonApg: 8.2,
        seasonRpg: 5.3,
        projectedMinutes: 34,
        usageRate: 31,
        projectedPoints: 24.6,
        pointsLine: 23.5,
        overPointsProb: 55.8,
        underPointsProb: 44.2,
        projected3pm: 3.5,
        threePointersLine: 3.5,
        over3pmProb: 53.4,
        under3pmProb: 46.6
      }
    ]
  },
  nets: {
    id: 18,
    name: "Brooklyn Nets",
    shortName: "BKN Nets",
    city: "Brooklyn",
    logo: "https://media.api-sports.io/basketball/teams/132.png",
    conference: "Este",
    division: "Atlantic",
    wins: 28,
    losses: 39,
    streak: "W1",
    pace: 98.2,
    offensiveRating: 112.9,
    defensiveRating: 116.8,
    netRating: -3.9,
    threePointAttemptRate: 0.422,
    threePointPct: 36.2,
    restDays: 1,
    keyPlayers: [
      {
        id: "camthomas",
        name: "Cam Thomas",
        team: "Brooklyn Nets",
        position: "SG",
        seasonPpg: 22.8,
        season3pm: 2.3,
        seasonApg: 3.1,
        seasonRpg: 3.4,
        projectedMinutes: 33,
        usageRate: 30.5,
        projectedPoints: 23.5,
        pointsLine: 22.5,
        overPointsProb: 54.9,
        underPointsProb: 45.1,
        projected3pm: 2.4,
        threePointersLine: 2.5,
        over3pmProb: 48.9,
        under3pmProb: 51.1
      }
    ]
  },
  blazers: {
    id: 19,
    name: "Portland Trail Blazers",
    shortName: "POR Blazers",
    city: "Portland",
    logo: "https://media.api-sports.io/basketball/teams/156.png",
    conference: "Oeste",
    division: "Northwest",
    wins: 21,
    losses: 61,
    streak: "L2",
    pace: 98.7,
    offensiveRating: 108.6,
    defensiveRating: 116.8,
    netRating: -8.2,
    threePointAttemptRate: 0.382,
    threePointPct: 34.5,
    restDays: 2,
    keyPlayers: [
      {
        id: "grant",
        name: "Jerami Grant",
        team: "Portland Trail Blazers",
        position: "PF",
        seasonPpg: 21,
        season3pm: 2.1,
        seasonApg: 2.8,
        seasonRpg: 3.5,
        projectedMinutes: 34,
        usageRate: 25.4,
        projectedPoints: 21.5,
        pointsLine: 20.5,
        overPointsProb: 53.4,
        underPointsProb: 46.6,
        projected3pm: 2.2,
        threePointersLine: 2.5,
        over3pmProb: 47.1,
        under3pmProb: 52.9
      },
      {
        id: "simons",
        name: "Anfernee Simons",
        team: "Portland Trail Blazers",
        position: "SG",
        seasonPpg: 22.6,
        season3pm: 3.4,
        seasonApg: 5.5,
        seasonRpg: 3.6,
        projectedMinutes: 34,
        usageRate: 28.2,
        projectedPoints: 23,
        pointsLine: 22.5,
        overPointsProb: 54.1,
        underPointsProb: 45.9,
        projected3pm: 3.3,
        threePointersLine: 3.5,
        over3pmProb: 49.2,
        under3pmProb: 50.8
      }
    ]
  },
  sixers: {
    id: 20,
    name: "Philadelphia 76ers",
    shortName: "PHI 76ers",
    city: "Philadelphia",
    logo: "https://media.api-sports.io/basketball/teams/152.png",
    conference: "Este",
    division: "Atlantic",
    wins: 47,
    losses: 35,
    streak: "W2",
    pace: 98.2,
    offensiveRating: 116.5,
    defensiveRating: 113.2,
    netRating: 3.3,
    threePointAttemptRate: 0.384,
    threePointPct: 36.8,
    restDays: 1,
    keyPlayers: [
      {
        id: "embiid",
        name: "Joel Embiid",
        team: "Philadelphia 76ers",
        position: "C",
        seasonPpg: 34.7,
        season3pm: 1.4,
        seasonApg: 5.6,
        seasonRpg: 11,
        projectedMinutes: 34,
        usageRate: 38.2,
        projectedPoints: 33.5,
        pointsLine: 32.5,
        overPointsProb: 56.8,
        underPointsProb: 43.2,
        projected3pm: 1.5,
        threePointersLine: 1.5,
        over3pmProb: 47.8,
        under3pmProb: 52.2
      },
      {
        id: "maxey",
        name: "Tyrese Maxey",
        team: "Philadelphia 76ers",
        position: "PG",
        seasonPpg: 25.9,
        season3pm: 3,
        seasonApg: 6.2,
        seasonRpg: 3.7,
        projectedMinutes: 37,
        usageRate: 28,
        projectedPoints: 26.4,
        pointsLine: 25.5,
        overPointsProb: 55.2,
        underPointsProb: 44.8,
        projected3pm: 3.1,
        threePointersLine: 2.5,
        over3pmProb: 57.4,
        under3pmProb: 42.6
      }
    ]
  },
  cavaliers: {
    id: 21,
    name: "Cleveland Cavaliers",
    shortName: "CLE Cavaliers",
    city: "Cleveland",
    logo: "https://media.api-sports.io/basketball/teams/136.png",
    conference: "Este",
    division: "Central",
    wins: 48,
    losses: 34,
    streak: "W1",
    pace: 97.6,
    offensiveRating: 115.2,
    defensiveRating: 111,
    netRating: 4.2,
    threePointAttemptRate: 0.412,
    threePointPct: 36.7,
    restDays: 1,
    keyPlayers: [
      {
        id: "mitchell",
        name: "Donovan Mitchell",
        team: "Cleveland Cavaliers",
        position: "SG",
        seasonPpg: 26.6,
        season3pm: 3.3,
        seasonApg: 6.1,
        seasonRpg: 5.1,
        projectedMinutes: 35,
        usageRate: 31.5,
        projectedPoints: 27.2,
        pointsLine: 26.5,
        overPointsProb: 56,
        underPointsProb: 44,
        projected3pm: 3.4,
        threePointersLine: 3.5,
        over3pmProb: 52.6,
        under3pmProb: 47.4
      },
      {
        id: "garland",
        name: "Darius Garland",
        team: "Cleveland Cavaliers",
        position: "PG",
        seasonPpg: 18,
        season3pm: 2.3,
        seasonApg: 6.5,
        seasonRpg: 2.7,
        projectedMinutes: 33,
        usageRate: 24.8,
        projectedPoints: 18.5,
        pointsLine: 17.5,
        overPointsProb: 52.4,
        underPointsProb: 47.6,
        projected3pm: 2.4,
        threePointersLine: 2.5,
        over3pmProb: 48.9,
        under3pmProb: 51.1
      }
    ]
  },
  heat: {
    id: 22,
    name: "Miami Heat",
    shortName: "MIA Heat",
    city: "Miami",
    logo: "https://media.api-sports.io/basketball/teams/146.png",
    conference: "Este",
    division: "Southeast",
    wins: 46,
    losses: 36,
    streak: "W2",
    pace: 96.8,
    offensiveRating: 113.8,
    defensiveRating: 111.5,
    netRating: 2.3,
    threePointAttemptRate: 0.385,
    threePointPct: 37,
    restDays: 1,
    keyPlayers: [
      {
        id: "butler",
        name: "Jimmy Butler",
        team: "Miami Heat",
        position: "SF",
        seasonPpg: 20.8,
        season3pm: 1,
        seasonApg: 5,
        seasonRpg: 5.3,
        projectedMinutes: 34,
        usageRate: 25,
        projectedPoints: 21.4,
        pointsLine: 20.5,
        overPointsProb: 54,
        underPointsProb: 46,
        projected3pm: 1.1,
        threePointersLine: 0.5,
        over3pmProb: 59.2,
        under3pmProb: 40.8
      },
      {
        id: "herro",
        name: "Tyler Herro",
        team: "Miami Heat",
        position: "SG",
        seasonPpg: 20.8,
        season3pm: 3.1,
        seasonApg: 4.5,
        seasonRpg: 5.3,
        projectedMinutes: 33,
        usageRate: 27.5,
        projectedPoints: 21,
        pointsLine: 20.5,
        overPointsProb: 53.5,
        underPointsProb: 46.5,
        projected3pm: 3.2,
        threePointersLine: 2.5,
        over3pmProb: 58.4,
        under3pmProb: 41.6
      }
    ]
  },
  hawks: {
    id: 23,
    name: "Atlanta Hawks",
    shortName: "ATL Hawks",
    city: "Atlanta",
    logo: "https://media.api-sports.io/basketball/teams/132.png",
    conference: "Este",
    division: "Southeast",
    wins: 36,
    losses: 46,
    streak: "L1",
    pace: 101.5,
    offensiveRating: 116.4,
    defensiveRating: 118.2,
    netRating: -1.8,
    threePointAttemptRate: 0.415,
    threePointPct: 36.4,
    restDays: 1,
    keyPlayers: [
      {
        id: "trae",
        name: "Trae Young",
        team: "Atlanta Hawks",
        position: "PG",
        seasonPpg: 25.7,
        season3pm: 3.2,
        seasonApg: 10.8,
        seasonRpg: 2.8,
        projectedMinutes: 36,
        usageRate: 31.8,
        projectedPoints: 26.5,
        pointsLine: 25.5,
        overPointsProb: 56.5,
        underPointsProb: 43.5,
        projected3pm: 3.3,
        threePointersLine: 2.5,
        over3pmProb: 59.5,
        under3pmProb: 40.5
      },
      {
        id: "bogdanovic",
        name: "Bogdan Bogdanovi\u0107",
        team: "Atlanta Hawks",
        position: "SG",
        seasonPpg: 16.9,
        season3pm: 3,
        seasonApg: 3.1,
        seasonRpg: 3.4,
        projectedMinutes: 30,
        usageRate: 22,
        projectedPoints: 17.2,
        pointsLine: 16.5,
        overPointsProb: 53,
        underPointsProb: 47,
        projected3pm: 3.1,
        threePointersLine: 2.5,
        over3pmProb: 56.8,
        under3pmProb: 43.2
      }
    ]
  },
  kings: {
    id: 24,
    name: "Sacramento Kings",
    shortName: "SAC Kings",
    city: "Sacramento",
    logo: "https://media.api-sports.io/basketball/teams/154.png",
    conference: "Oeste",
    division: "Pacific",
    wins: 46,
    losses: 36,
    streak: "W1",
    pace: 100.2,
    offensiveRating: 116.8,
    defensiveRating: 115,
    netRating: 1.8,
    threePointAttemptRate: 0.435,
    threePointPct: 36.6,
    restDays: 1,
    keyPlayers: [
      {
        id: "fox",
        name: "De'Aaron Fox",
        team: "Sacramento Kings",
        position: "PG",
        seasonPpg: 26.6,
        season3pm: 2.7,
        seasonApg: 5.6,
        seasonRpg: 4.6,
        projectedMinutes: 36,
        usageRate: 30.5,
        projectedPoints: 27,
        pointsLine: 26.5,
        overPointsProb: 55,
        underPointsProb: 45,
        projected3pm: 2.8,
        threePointersLine: 2.5,
        over3pmProb: 54,
        under3pmProb: 46
      },
      {
        id: "sabonis",
        name: "Domantas Sabonis",
        team: "Sacramento Kings",
        position: "C",
        seasonPpg: 19.4,
        season3pm: 0.4,
        seasonApg: 8.2,
        seasonRpg: 13.7,
        projectedMinutes: 35,
        usageRate: 22.4,
        projectedPoints: 20,
        pointsLine: 19.5,
        overPointsProb: 53.8,
        underPointsProb: 46.2,
        projected3pm: 0.4,
        threePointersLine: 0.5,
        over3pmProb: 36.5,
        under3pmProb: 63.5
      }
    ]
  },
  spurs: {
    id: 25,
    name: "San Antonio Spurs",
    shortName: "SAS Spurs",
    city: "San Antonio",
    logo: "https://media.api-sports.io/basketball/teams/155.png",
    conference: "Oeste",
    division: "Southwest",
    wins: 22,
    losses: 60,
    streak: "W1",
    pace: 101.4,
    offensiveRating: 109.8,
    defensiveRating: 115.6,
    netRating: -5.8,
    threePointAttemptRate: 0.405,
    threePointPct: 34.7,
    restDays: 1,
    keyPlayers: [
      {
        id: "wemby",
        name: "Victor Wembanyama",
        team: "San Antonio Spurs",
        position: "C",
        seasonPpg: 21.4,
        season3pm: 1.8,
        seasonApg: 3.9,
        seasonRpg: 10.6,
        projectedMinutes: 32,
        usageRate: 32.2,
        projectedPoints: 22.8,
        pointsLine: 21.5,
        overPointsProb: 56.2,
        underPointsProb: 43.8,
        projected3pm: 2,
        threePointersLine: 1.5,
        over3pmProb: 55.4,
        under3pmProb: 44.6
      },
      {
        id: "vassell",
        name: "Devin Vassell",
        team: "San Antonio Spurs",
        position: "SG",
        seasonPpg: 19.5,
        season3pm: 2.4,
        seasonApg: 4.1,
        seasonRpg: 3.8,
        projectedMinutes: 33,
        usageRate: 24,
        projectedPoints: 19.8,
        pointsLine: 18.5,
        overPointsProb: 53.5,
        underPointsProb: 46.5,
        projected3pm: 2.5,
        threePointersLine: 2.5,
        over3pmProb: 50.8,
        under3pmProb: 49.2
      }
    ]
  },
  clippers: {
    id: 26,
    name: "LA Clippers",
    shortName: "LAC Clippers",
    city: "Los Angeles",
    logo: "https://media.api-sports.io/basketball/teams/144.png",
    conference: "Oeste",
    division: "Pacific",
    wins: 51,
    losses: 31,
    streak: "W2",
    pace: 97.8,
    offensiveRating: 117.9,
    defensiveRating: 112.1,
    netRating: 5.8,
    threePointAttemptRate: 0.388,
    threePointPct: 38.1,
    restDays: 1,
    keyPlayers: [
      {
        id: "kawhi",
        name: "Kawhi Leonard",
        team: "LA Clippers",
        position: "SF",
        seasonPpg: 23.7,
        season3pm: 2.1,
        seasonApg: 3.6,
        seasonRpg: 6.1,
        projectedMinutes: 34,
        usageRate: 26.5,
        projectedPoints: 24.2,
        pointsLine: 23.5,
        overPointsProb: 55,
        underPointsProb: 45,
        projected3pm: 2.2,
        threePointersLine: 2.5,
        over3pmProb: 47.8,
        under3pmProb: 52.2
      },
      {
        id: "harden",
        name: "James Harden",
        team: "LA Clippers",
        position: "PG",
        seasonPpg: 16.6,
        season3pm: 2.6,
        seasonApg: 8.5,
        seasonRpg: 5.1,
        projectedMinutes: 34,
        usageRate: 21,
        projectedPoints: 17.5,
        pointsLine: 16.5,
        overPointsProb: 54,
        underPointsProb: 46,
        projected3pm: 2.7,
        threePointersLine: 2.5,
        over3pmProb: 53.5,
        under3pmProb: 46.5
      }
    ]
  },
  rockets: {
    id: 27,
    name: "Houston Rockets",
    shortName: "HOU Rockets",
    city: "Houston",
    logo: "https://media.api-sports.io/basketball/teams/142.png",
    conference: "Oeste",
    division: "Southwest",
    wins: 41,
    losses: 41,
    streak: "W1",
    pace: 99.2,
    offensiveRating: 113.7,
    defensiveRating: 112.8,
    netRating: 0.9,
    threePointAttemptRate: 0.402,
    threePointPct: 35.2,
    restDays: 1,
    keyPlayers: [
      {
        id: "sengun",
        name: "Alperen \u015Eeng\xFCn",
        team: "Houston Rockets",
        position: "C",
        seasonPpg: 21.1,
        season3pm: 0.5,
        seasonApg: 5,
        seasonRpg: 9.3,
        projectedMinutes: 33,
        usageRate: 27.5,
        projectedPoints: 21.8,
        pointsLine: 20.5,
        overPointsProb: 55.4,
        underPointsProb: 44.6,
        projected3pm: 0.6,
        threePointersLine: 0.5,
        over3pmProb: 42,
        under3pmProb: 58
      },
      {
        id: "green",
        name: "Jalen Green",
        team: "Houston Rockets",
        position: "SG",
        seasonPpg: 19.6,
        season3pm: 2.5,
        seasonApg: 3.5,
        seasonRpg: 5.2,
        projectedMinutes: 32,
        usageRate: 26.8,
        projectedPoints: 20.2,
        pointsLine: 19.5,
        overPointsProb: 53.2,
        underPointsProb: 46.8,
        projected3pm: 2.6,
        threePointersLine: 2.5,
        over3pmProb: 51.5,
        under3pmProb: 48.5
      }
    ]
  },
  wizards: {
    id: 28,
    name: "Washington Wizards",
    shortName: "WAS Wizards",
    city: "Washington",
    logo: "https://media.api-sports.io/basketball/teams/158.png",
    conference: "Este",
    division: "Southeast",
    wins: 15,
    losses: 67,
    streak: "L3",
    pace: 102.8,
    offensiveRating: 110.2,
    defensiveRating: 118.9,
    netRating: -8.7,
    threePointAttemptRate: 0.41,
    threePointPct: 34.8,
    restDays: 1,
    keyPlayers: [
      {
        id: "poole",
        name: "Jordan Poole",
        team: "Washington Wizards",
        position: "SG",
        seasonPpg: 17.4,
        season3pm: 2.4,
        seasonApg: 4.4,
        seasonRpg: 2.7,
        projectedMinutes: 30,
        usageRate: 27,
        projectedPoints: 18.2,
        pointsLine: 17.5,
        overPointsProb: 52.8,
        underPointsProb: 47.2,
        projected3pm: 2.5,
        threePointersLine: 2.5,
        over3pmProb: 50.2,
        under3pmProb: 49.8
      },
      {
        id: "kuzma",
        name: "Kyle Kuzma",
        team: "Washington Wizards",
        position: "PF",
        seasonPpg: 22.2,
        season3pm: 2.2,
        seasonApg: 4.2,
        seasonRpg: 6.6,
        projectedMinutes: 33,
        usageRate: 29.5,
        projectedPoints: 22.8,
        pointsLine: 21.5,
        overPointsProb: 54.6,
        underPointsProb: 45.4,
        projected3pm: 2.3,
        threePointersLine: 2.5,
        over3pmProb: 47.5,
        under3pmProb: 52.5
      }
    ]
  },
  raptors: {
    id: 29,
    name: "Toronto Raptors",
    shortName: "TOR Raptors",
    city: "Toronto",
    logo: "https://media.api-sports.io/basketball/teams/157.png",
    conference: "Este",
    division: "Atlantic",
    wins: 25,
    losses: 57,
    streak: "L2",
    pace: 99.4,
    offensiveRating: 112,
    defensiveRating: 116.4,
    netRating: -4.4,
    threePointAttemptRate: 0.38,
    threePointPct: 34.7,
    restDays: 1,
    keyPlayers: [
      {
        id: "barnes",
        name: "Scottie Barnes",
        team: "Toronto Raptors",
        position: "SF",
        seasonPpg: 19.9,
        season3pm: 1.9,
        seasonApg: 6.1,
        seasonRpg: 8.2,
        projectedMinutes: 35,
        usageRate: 25.4,
        projectedPoints: 20.5,
        pointsLine: 19.5,
        overPointsProb: 54,
        underPointsProb: 46,
        projected3pm: 2,
        threePointersLine: 1.5,
        over3pmProb: 56,
        under3pmProb: 44
      },
      {
        id: "barrett",
        name: "RJ Barrett",
        team: "Toronto Raptors",
        position: "SG",
        seasonPpg: 21.8,
        season3pm: 1.6,
        seasonApg: 4.1,
        seasonRpg: 6.4,
        projectedMinutes: 34,
        usageRate: 26.2,
        projectedPoints: 22.1,
        pointsLine: 21.5,
        overPointsProb: 53,
        underPointsProb: 47,
        projected3pm: 1.7,
        threePointersLine: 1.5,
        over3pmProb: 51,
        under3pmProb: 49
      }
    ]
  },
  pistons: {
    id: 30,
    name: "Detroit Pistons",
    shortName: "DET Pistons",
    city: "Detroit",
    logo: "https://media.api-sports.io/basketball/teams/139.png",
    conference: "Este",
    division: "Central",
    wins: 14,
    losses: 68,
    streak: "L1",
    pace: 100.5,
    offensiveRating: 110.1,
    defensiveRating: 118,
    netRating: -7.9,
    threePointAttemptRate: 0.37,
    threePointPct: 34.8,
    restDays: 1,
    keyPlayers: [
      {
        id: "cunningham",
        name: "Cade Cunningham",
        team: "Detroit Pistons",
        position: "PG",
        seasonPpg: 22.7,
        season3pm: 1.9,
        seasonApg: 7.5,
        seasonRpg: 4.3,
        projectedMinutes: 34,
        usageRate: 30,
        projectedPoints: 23.4,
        pointsLine: 22.5,
        overPointsProb: 55.2,
        underPointsProb: 44.8,
        projected3pm: 2,
        threePointersLine: 1.5,
        over3pmProb: 56.5,
        under3pmProb: 43.5
      },
      {
        id: "ivey",
        name: "Jaden Ivey",
        team: "Detroit Pistons",
        position: "SG",
        seasonPpg: 15.4,
        season3pm: 1.6,
        seasonApg: 3.8,
        seasonRpg: 3.4,
        projectedMinutes: 29,
        usageRate: 24,
        projectedPoints: 16,
        pointsLine: 15.5,
        overPointsProb: 52.4,
        underPointsProb: 47.6,
        projected3pm: 1.7,
        threePointersLine: 1.5,
        over3pmProb: 50.5,
        under3pmProb: 49.5
      }
    ]
  }
};
function resolveNBATeam(comp, leagueName = "NBA", overrideRecord) {
  const team = comp?.team || {};
  const dispName = (team.displayName || "").toLowerCase().trim();
  const name = (team.name || "").toLowerCase().trim();
  const abbr = (team.abbreviation || "").toLowerCase().trim();
  const isStrictNBA = !leagueName || leagueName.toUpperCase() === "NBA";
  const parsedOverride = parseWinLossSummary(overrideRecord);
  if (isStrictNBA) {
    for (const key of Object.keys(NBA_TEAMS)) {
      const t = NBA_TEAMS[key];
      const tName = t.name.toLowerCase();
      if (dispName && tName === dispName || name && name.length >= 4 && (tName === name || tName.endsWith(` ${name}`)) || abbr === key || key === name || key === "sixers" && (name.includes("76ers") || dispName.includes("76ers") || abbr === "phi") || key === "cavaliers" && (name.includes("cavs") || dispName.includes("cavaliers") || abbr === "cle") || key === "clippers" && (abbr === "lac" || dispName.includes("clippers")) || key === "warriors" && (abbr === "gsw" || dispName === "golden state warriors") || key === "lakers" && (abbr === "lal" || dispName.includes("lakers")) || key === "spurs" && (abbr === "sas" || dispName.includes("spurs")) || key === "pelicans" && (abbr === "nop" || dispName.includes("pelicans")) || key === "thunder" && (abbr === "okc" || dispName.includes("thunder")) || key === "hawks" && (abbr === "atl" || dispName === "atlanta hawks") || key === "knicks" && (abbr === "nyk" || dispName.includes("knicks")) || key === "nets" && (abbr === "bkn" || dispName.includes("brooklyn nets")) || key === "celtics" && (abbr === "bos" || dispName.includes("celtics")) || key === "heat" && (abbr === "mia" || dispName === "miami heat") || key === "bucks" && (abbr === "mil" || dispName.includes("bucks")) || key === "bulls" && (abbr === "chi" || dispName === "chicago bulls") || key === "mavericks" && (abbr === "dal" || dispName.includes("mavericks")) || key === "nuggets" && (abbr === "den" || dispName.includes("nuggets")) || key === "rockets" && (abbr === "hou" || dispName.includes("rockets")) || key === "pacers" && (abbr === "ind" || dispName.includes("pacers")) || key === "grizzlies" && (abbr === "mem" || dispName.includes("grizzlies")) || key === "timberwolves" && (abbr === "min" || dispName.includes("timberwolves")) || key === "magic" && (abbr === "orl" || dispName.includes("orlando magic")) || key === "suns" && (abbr === "phx" || dispName.includes("phoenix suns")) || key === "kings" && (abbr === "sac" || dispName.includes("sacramento kings")) || key === "raptors" && (abbr === "tor" || dispName.includes("raptors")) || key === "jazz" && (abbr === "uta" || dispName.includes("utah jazz")) || key === "wizards" && (abbr === "was" || dispName.includes("wizards")) || key === "hornets" && (abbr === "cha" || dispName.includes("hornets")) || key === "pistons" && (abbr === "det" || dispName.includes("pistons")) || key === "blazers" && (abbr === "por" || dispName.includes("trail blazers") || dispName.includes("blazers"))) {
        const recordSummary2 = comp?.records?.find((r) => r.type === "total")?.summary || `${t.wins}-${t.losses}`;
        const [rawW2, rawL2] = recordSummary2.split("-").map((v) => parseInt(v, 10));
        const finalWins = parsedOverride.wins !== void 0 ? parsedOverride.wins : !isNaN(rawW2) ? rawW2 : t.wins;
        const finalLosses = parsedOverride.losses !== void 0 ? parsedOverride.losses : !isNaN(rawL2) ? rawL2 : t.losses;
        const totalGames2 = finalWins + finalLosses;
        let calibratedOff = t.offensiveRating;
        let calibratedDef = t.defensiveRating;
        let calibratedNet = t.netRating;
        if (totalGames2 >= 5) {
          const winPct = finalWins / totalGames2;
          const currentSeasonNet = (winPct - 0.5) * 28;
          const seasonWeight = Math.min(0.85, totalGames2 / 25);
          const blendedNet = t.netRating * (1 - seasonWeight) + currentSeasonNet * seasonWeight;
          const netShift = blendedNet - t.netRating;
          calibratedOff = Math.max(103, Math.min(124, Number((t.offensiveRating + netShift * 0.52).toFixed(1))));
          calibratedDef = Math.max(103, Math.min(124, Number((t.defensiveRating - netShift * 0.48).toFixed(1))));
          calibratedNet = Number((calibratedOff - calibratedDef).toFixed(1));
        }
        const foundRoster2 = findNBARosterForTeam(dispName) || findNBARosterForTeam(name) || findNBARosterForTeam(key);
        const enrichedKeyPlayers = foundRoster2 ? buildKeyPlayersFromRoster(foundRoster2, t.name) : t.keyPlayers;
        return {
          ...t,
          logo: team.logo || t.logo,
          wins: finalWins,
          losses: finalLosses,
          offensiveRating: calibratedOff,
          defensiveRating: calibratedDef,
          netRating: calibratedNet,
          keyPlayers: enrichedKeyPlayers && enrichedKeyPlayers.length > 0 ? enrichedKeyPlayers : t.keyPlayers
        };
      }
    }
  }
  const recordSummary = comp?.records?.find((r) => r.type === "total")?.summary || "0-0";
  const [rawW, rawL] = recordSummary.split("-").map((v) => parseInt(v, 10) || 0);
  const wins = parsedOverride.wins !== void 0 ? parsedOverride.wins : rawW;
  const losses = parsedOverride.losses !== void 0 ? parsedOverride.losses : rawL;
  const totalGames = wins + losses;
  let offRtg = 114.2;
  let defRtg = 113.8;
  if (totalGames >= 5) {
    const shift = (wins / totalGames - 0.5) * 14;
    offRtg = Math.max(98, Math.min(122, Number((114.2 + shift * 0.52).toFixed(1))));
    defRtg = Math.max(98, Math.min(122, Number((113.8 - shift * 0.48).toFixed(1))));
  }
  const netRtg = Number((offRtg - defRtg).toFixed(1));
  const fullTeamName = team.displayName || team.name || "Equipo Baloncesto";
  const shortTeamName = team.shortDisplayName || team.name || team.abbreviation || fullTeamName;
  const foundRoster = findNBARosterForTeam(fullTeamName) || findNBARosterForTeam(shortTeamName) || findNBARosterForTeam(abbr);
  const keyPlayers = foundRoster ? buildKeyPlayersFromRoster(foundRoster, fullTeamName) : [
    {
      id: `player-${team.id || "1"}`,
      name: shortTeamName,
      team: fullTeamName,
      position: "PG",
      seasonPpg: 20.5,
      season3pm: 2.4,
      seasonApg: 5,
      seasonRpg: 4.6,
      projectedMinutes: 33,
      usageRate: 27.5,
      projectedPoints: 21,
      pointsLine: 20.5,
      overPointsProb: 52.5,
      underPointsProb: 47.5,
      projected3pm: 2.5,
      threePointersLine: 2.5,
      over3pmProb: 51,
      under3pmProb: 49
    }
  ];
  return {
    id: parseInt(team.id, 10) || Math.floor(Math.random() * 1e3) + 100,
    name: fullTeamName,
    shortName: shortTeamName,
    city: team.location || "USA",
    logo: team.logo || "https://media.api-sports.io/basketball/teams/133.png",
    conference: "Oeste",
    division: leagueName || "Baloncesto",
    wins: wins || 0,
    losses: losses || 0,
    streak: wins > losses ? "W1" : "L1",
    pace: 99.5,
    offensiveRating: offRtg,
    defensiveRating: defRtg,
    netRating: netRtg,
    threePointAttemptRate: 0.41,
    threePointPct: 36.5,
    restDays: 1,
    keyPlayers
  };
}
function buildKeyPlayersFromRoster(roster, fullTeamName) {
  if (!roster) return [];
  const startersProps = (roster.starters || []).map((p) => ({
    id: p.id,
    name: p.name,
    team: fullTeamName,
    position: p.position || "PG",
    seasonPpg: p.ppg,
    season3pm: p.threePm,
    seasonApg: p.apg,
    seasonRpg: p.rpg,
    projectedMinutes: 34,
    usageRate: 26,
    projectedPoints: p.ppg,
    pointsLine: Math.floor(p.ppg) + 0.5,
    overPointsProb: 53.5,
    underPointsProb: 46.5,
    projected3pm: p.threePm,
    threePointersLine: Math.floor(p.threePm) + 0.5,
    over3pmProb: 51.5,
    under3pmProb: 48.5
  }));
  const benchProps = (roster.bench || []).slice(0, 3).map((p) => ({
    id: p.id,
    name: p.name,
    team: fullTeamName,
    position: p.position || "SG",
    seasonPpg: p.ppg,
    season3pm: p.threePm,
    seasonApg: p.apg,
    seasonRpg: p.rpg,
    projectedMinutes: 22,
    usageRate: 18,
    projectedPoints: p.ppg,
    pointsLine: Math.floor(p.ppg) + 0.5,
    overPointsProb: 51,
    underPointsProb: 49,
    projected3pm: p.threePm,
    threePointersLine: Math.floor(p.threePm) + 0.5,
    over3pmProb: 50,
    under3pmProb: 50
  }));
  return [...startersProps, ...benchProps];
}
function convertESPNEventToNBAMatch(ev, dateStr) {
  try {
    const comp = ev.competitions?.[0];
    if (!comp) return null;
    if (ev.date && dateStr) {
      const evMs = new Date(ev.date).getTime();
      const targetMs = (/* @__PURE__ */ new Date(`${dateStr}T12:00:00-05:00`)).getTime();
      if (!isNaN(evMs) && !isNaN(targetMs) && Math.abs(evMs - targetMs) > 36 * 60 * 60 * 1e3) {
        return null;
      }
    }
    const homeComp = comp.competitors?.find((c) => c.homeAway === "home");
    const awayComp = comp.competitors?.find((c) => c.homeAway === "away");
    if (!homeComp || !awayComp) return null;
    const leagueMeta = ev._sportstatsLeague || {
      name: "NBA",
      country: "Estados Unidos"
    };
    const snap = ev._preMatchSnapshot;
    const homeTeam = resolveNBATeam(homeComp, leagueMeta.name, snap?.homeRecord);
    const awayTeam = resolveNBATeam(awayComp, leagueMeta.name, snap?.awayRecord);
    const matchDate = new Date(ev.date);
    const userTz = getUserTimeZone();
    let timeStr = "19:00";
    try {
      timeStr = new Intl.DateTimeFormat("es-CO", {
        timeZone: userTz,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).format(matchDate);
    } catch {
      timeStr = new Intl.DateTimeFormat("es-CO", {
        timeZone: "America/Bogota",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).format(matchDate);
    }
    const state = ev.status?.type?.state;
    const statusDesc = (ev.status?.type?.description || "").toLowerCase();
    let status = "SCHEDULED";
    if (state === "in") {
      status = "IN_PLAY";
    } else if (state === "post" || statusDesc.includes("final")) {
      status = "FINISHED";
    } else {
      status = "SCHEDULED";
    }
    const homeScoreNum = parseInt(homeComp.score || "0", 10);
    const awayScoreNum = parseInt(awayComp.score || "0", 10);
    const period = ev.status?.period || 1;
    let livePeriod = "Q1";
    if (statusDesc.includes("half")) {
      livePeriod = "HT";
    } else if (period === 1) livePeriod = "Q1";
    else if (period === 2) livePeriod = "Q2";
    else if (period === 3) livePeriod = "Q3";
    else if (period === 4) livePeriod = "Q4";
    else if (period > 4) livePeriod = "OT";
    const liveClock = ev.status?.displayClock || "0:00";
    const homeLines = Array.isArray(homeComp.linescores) ? homeComp.linescores : [];
    const awayLines = Array.isArray(awayComp.linescores) ? awayComp.linescores : [];
    const quarters = {
      q1: {
        home: homeLines[0]?.value ?? 0,
        away: awayLines[0]?.value ?? 0,
        isCompleted: period > 1 || status === "FINISHED",
        isCurrent: status === "IN_PLAY" && period === 1
      },
      q2: {
        home: homeLines[1]?.value ?? 0,
        away: awayLines[1]?.value ?? 0,
        isCompleted: period > 2 || status === "FINISHED",
        isCurrent: status === "IN_PLAY" && period === 2
      },
      q3: {
        home: homeLines[2]?.value ?? 0,
        away: awayLines[2]?.value ?? 0,
        isCompleted: period > 3 || status === "FINISHED",
        isCurrent: status === "IN_PLAY" && period === 3
      },
      q4: {
        home: homeLines[3]?.value ?? 0,
        away: awayLines[3]?.value ?? 0,
        isCompleted: period > 4 || status === "FINISHED" && period <= 4,
        isCurrent: status === "IN_PLAY" && period === 4
      },
      ot: homeLines[4] || awayLines[4] ? {
        home: homeLines[4]?.value ?? 0,
        away: awayLines[4]?.value ?? 0,
        isCompleted: status === "FINISHED",
        isCurrent: status === "IN_PLAY" && period > 4
      } : void 0
    };
    let liveSituation = void 0;
    if (status === "IN_PLAY") {
      const sit = comp.situation;
      const lastPlay = sit?.lastPlay;
      const rawText = String(lastPlay?.text || lastPlay?.type?.text || "");
      const textLower = rawText.toLowerCase();
      const playTeamId = String(lastPlay?.team?.id || sit?.possession || "");
      const isHomePlay = playTeamId && String(homeComp.team?.id) === playTeamId ? true : playTeamId && String(awayComp.team?.id) === playTeamId ? false : (homeScoreNum + awayScoreNum) % 2 === 0;
      const teamSide = isHomePlay ? "HOME" : "AWAY";
      const activeTeamObj = isHomePlay ? homeTeam : awayTeam;
      const athleteName = lastPlay?.athletesInvolved?.[0]?.displayName || lastPlay?.athletesInvolved?.[0]?.shortName || activeTeamObj.shortName;
      const athletePos = lastPlay?.athletesInvolved?.[0]?.position?.abbreviation || "PF";
      const isScoringPlay = Boolean(lastPlay?.scoringPlay);
      let actionKind = "POSSESSION";
      let typeLabel = "Circulaci\xF3n en Per\xEDmetro";
      let statSummary = "Control de posesi\xF3n en vivo";
      let pointsAdded = 0;
      if (isScoringPlay && (textLower.includes("three point") || textLower.includes("3-pt") || lastPlay?.scoreValue === 3)) {
        actionKind = "SCORE_3PT";
        typeLabel = "3 pt anotado";
        statSummary = "Triple Anotado (3P)";
        pointsAdded = 3;
      } else if (isScoringPlay && (textLower.includes("free throw") || lastPlay?.scoreValue === 1)) {
        actionKind = "SCORE_FT";
        typeLabel = "1 pt tiro libre";
        statSummary = "Tiro Libre Anotado (+1 PT)";
        pointsAdded = 1;
      } else if (isScoringPlay && (textLower.includes("makes") || lastPlay?.scoreValue === 2)) {
        actionKind = "SCORE_2PT";
        typeLabel = "2 pt anotado";
        statSummary = "Canasta de Campo (+2 PTS)";
        pointsAdded = 2;
      } else if (textLower.includes("turnover") || textLower.includes("steal") || textLower.includes("bad pass")) {
        actionKind = "TURNOVER";
        typeLabel = "Recuperaci\xF3n y Transici\xF3n";
        statSummary = "Defensa activa en duela";
        pointsAdded = 0;
      } else if (textLower.includes("rebound")) {
        actionKind = "REBOUND";
        typeLabel = "Rebote y Salida";
        statSummary = "Control de tablero";
        pointsAdded = 0;
      } else {
        actionKind = "POSSESSION";
        typeLabel = "Circulaci\xF3n T\xE1ctica";
        statSummary = "Posesi\xF3n activa en duela";
        pointsAdded = 0;
      }
      liveSituation = {
        id: String(lastPlay?.id || `${ev.id}-${homeScoreNum}-${awayScoreNum}-${liveClock}`),
        text: rawText || `${athleteName} (${typeLabel})`,
        typeLabel,
        actionKind,
        teamSide,
        playerName: athleteName,
        playerPosition: athletePos,
        statSummary,
        pointsAdded
      };
    }
    const rawOdds = snap?.odds || comp.odds?.[0];
    let consensusOdds = void 0;
    if (rawOdds) {
      const useCloseFallback = Boolean(snap?.odds) || status === "SCHEDULED";
      const mlHomeRaw = rawOdds.moneyline?.home?.open?.odds ?? (useCloseFallback ? rawOdds.moneyline?.home?.close?.odds ?? rawOdds.homeTeamOdds?.moneyLine : void 0);
      const mlAwayRaw = rawOdds.moneyline?.away?.open?.odds ?? (useCloseFallback ? rawOdds.moneyline?.away?.close?.odds ?? rawOdds.awayTeamOdds?.moneyLine : void 0);
      const mlHome = americanToDecimal(mlHomeRaw);
      const mlAway = americanToDecimal(mlAwayRaw);
      const spLine = useCloseFallback ? parseMarketLine(rawOdds.pointSpread?.home?.open?.line) ?? parseMarketLine(rawOdds.pointSpread?.home?.close?.line) ?? parseMarketLine(rawOdds.spread) : parseMarketLine(rawOdds.pointSpread?.home?.open?.line);
      const totLine = useCloseFallback ? parseMarketLine(rawOdds.total?.over?.open?.line) ?? parseMarketLine(rawOdds.total?.over?.close?.line) ?? parseMarketLine(rawOdds.overUnder) : parseMarketLine(rawOdds.total?.over?.open?.line);
      const oOdds = americanToDecimal(
        rawOdds.total?.over?.open?.odds ?? (useCloseFallback ? rawOdds.total?.over?.close?.odds : void 0)
      );
      const uOdds = americanToDecimal(
        rawOdds.total?.under?.open?.odds ?? (useCloseFallback ? rawOdds.total?.under?.close?.odds : void 0)
      );
      if (mlHome !== void 0 || mlAway !== void 0 || spLine !== void 0 || totLine !== void 0) {
        consensusOdds = {
          provider: rawOdds.provider?.name || "DraftKings",
          homeMoneyline: mlHome,
          awayMoneyline: mlAway,
          spread: spLine,
          total: totLine,
          overOdds: oOdds,
          underOdds: uOdds
        };
      }
    }
    const liveBoard = status === "SCHEDULED" ? comp.odds?.[0] : void 0;
    const currentOdds = liveBoard ? {
      homeMoneyline: americanToDecimal(liveBoard.moneyline?.home?.close?.odds),
      awayMoneyline: americanToDecimal(liveBoard.moneyline?.away?.close?.odds),
      total: parseMarketLine(liveBoard.total?.over?.close?.line),
      overOdds: americanToDecimal(liveBoard.total?.over?.close?.odds),
      underOdds: americanToDecimal(liveBoard.total?.under?.close?.odds)
    } : void 0;
    const threesMade = (competitor) => {
      const stat = competitor?.statistics?.find((st) => st?.name === "threePointFieldGoalsMade");
      const value = parseInt(String(stat?.displayValue ?? ""), 10);
      return Number.isFinite(value) ? value : void 0;
    };
    const homeThrees = status === "SCHEDULED" ? void 0 : threesMade(homeComp);
    const awayThrees = status === "SCHEDULED" ? void 0 : threesMade(awayComp);
    return {
      id: `nba-espn-${ev.id}`,
      espnEventId: String(ev.id),
      homeEspnId: String(homeComp.team?.id || ""),
      awayEspnId: String(awayComp.team?.id || ""),
      date: dateStr,
      time: timeStr,
      startTimestamp: Number.isFinite(matchDate.getTime()) ? matchDate.getTime() : void 0,
      status,
      league: {
        id: leagueMeta.name.toLowerCase().replace(/[^a-z0-9]/g, ""),
        name: leagueMeta.name,
        country: leagueMeta.country
      },
      livePeriod: status === "IN_PLAY" ? livePeriod : void 0,
      liveClock: status === "IN_PLAY" ? liveClock : void 0,
      currentScore: {
        home: homeScoreNum,
        away: awayScoreNum
      },
      quarters,
      liveSituation,
      homeTeam,
      awayTeam,
      arena: {
        name: comp.venue?.fullName || `${leagueMeta.name} Arena`,
        city: comp.venue?.address?.city || homeTeam.city
      },
      currentOdds,
      actualThrees: homeThrees !== void 0 && awayThrees !== void 0 ? { home: homeThrees, away: awayThrees } : void 0,
      h2h: { totalMatches: 0, homeWins: 0, awayWins: 0 },
      preMatchLocked: Boolean(snap),
      preMatchSnapshot: snap ? {
        capturedAt: snap.capturedAt || Date.now(),
        homeWins: homeTeam.wins,
        homeLosses: homeTeam.losses,
        awayWins: awayTeam.wins,
        awayLosses: awayTeam.losses,
        consensusOdds
      } : void 0,
      consensusOdds
    };
  } catch (err) {
    console.error("Error parsing ESPN event:", err);
    return null;
  }
}
var NBA_CACHE_TTL_LIVE = 25 * 1e3;
var NBA_CACHE_TTL_SCHEDULED = 5 * 60 * 1e3;

// src/services/resilientFetch.ts
async function fetchWithStrictTimeout(url, options = {}) {
  const { timeoutMs = 4500, headers, ...restOptions } = options;
  const controller = new AbortController();
  const timeoutTimer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetch(url, {
      ...restOptions,
      headers: {
        "Accept-Encoding": "gzip, deflate, br",
        ...headers || {}
      },
      signal: controller.signal
    });
    clearTimeout(timeoutTimer);
    return {
      ok: response.ok,
      status: response.status,
      json: () => response.json(),
      text: () => response.text(),
      header: (name) => response.headers.get(name)
    };
  } catch (err) {
    clearTimeout(timeoutTimer);
    if (err.name === "AbortError" || err.code === 20) {
      console.warn(`[Upstream Timeout 4.5s]: Petici\xF3n a ${url.split("?")[0].slice(0, 70)}... abortada para proteger Vercel Lambda.`);
      throw new Error(`UPSTREAM_TIMEOUT: La API externa super\xF3 los ${timeoutMs}ms.`);
    }
    throw err;
  }
}

// server.ts
dotenv.config();
var vapidPublicKey = process.env.VAPID_PUBLIC_KEY?.trim() || "";
var vapidPrivateKey = process.env.VAPID_PRIVATE_KEY?.trim() || "";
var VAPID_SUBJECT = process.env.VAPID_SUBJECT?.trim() || "mailto:soporte@g-metrics.com";
if (!vapidPublicKey || !vapidPrivateKey) {
  try {
    const vapidSeedMaterial = process.env.VAPID_SECRET_SEED || process.env.VITE_SUPABASE_URL || "gmetrics-deterministic-vapid-p256-v2";
    const ecdh = crypto3.createECDH("prime256v1");
    const seedHash = crypto3.createHash("sha256").update(vapidSeedMaterial).digest();
    ecdh.setPrivateKey(seedHash);
    vapidPublicKey = vapidPublicKey || ecdh.getPublicKey().toString("base64url");
    vapidPrivateKey = vapidPrivateKey || ecdh.getPrivateKey().toString("base64url");
  } catch (err) {
    console.error("[Web-Push] Error generando llaves VAPID determin\xEDsticas:", err);
  }
}
try {
  if (vapidPublicKey && vapidPrivateKey) {
    webpush.setVapidDetails(VAPID_SUBJECT, vapidPublicKey, vapidPrivateKey);
    console.log("[Web-Push] Llaves VAPID configuradas para notificaciones en segundo plano.");
  }
} catch (vapidErr) {
  console.error("[Web-Push] Error configurando VAPID:", vapidErr);
}
process.on("uncaughtException", (err) => {
  console.error("[Process uncaughtException Protected]:", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[Process unhandledRejection Protected]:", reason);
});
var __filename = fileURLToPath(import.meta.url);
var __dirname = path2.dirname(__filename);
var app = express();
var PORT = parseInt(process.env.PORT || "3000", 10);
app.disable("x-powered-by");
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ limit: "2mb", extended: true }));
app.use(securityHeadersMiddleware);
function zeroTrustSessionMiddleware(req, _res, next) {
  const session = extractSessionFromRequest(req);
  req.userSession = session;
  req.isVipUser = Boolean(
    session && (session.role === "admin" || session.isVip || (session.expiresAt ? session.expiresAt > Date.now() : false))
  );
  next();
}
app.use(zeroTrustSessionMiddleware);
app.use(idempotencyMiddleware);
var IS_VERCEL2 = Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.NOW_REGION);
var CACHE_DIR = IS_VERCEL2 ? path2.resolve("/tmp", ".cache") : path2.resolve(process.cwd(), ".cache");
var CACHE_FILE = path2.resolve(CACHE_DIR, "sportstats_cache.json");
if (IS_VERCEL2) {
  app.use((req, _res, next) => {
    if (req.url && !req.url.startsWith("/api")) {
      req.url = "/api" + (req.url.startsWith("/") ? req.url : "/" + req.url);
    }
    next();
  });
}
app.get("/api/health", (_req, res) => {
  res.setHeader("Cache-Control", "no-cache, no-store");
  res.json({
    status: "ok",
    uptime: Math.round(process.uptime()),
    timestamp: Date.now(),
    memoryMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024)
  });
});
var memoryCache = /* @__PURE__ */ new Map();
var inFlightRequests = /* @__PURE__ */ new Map();
var activeOnlineSessions = /* @__PURE__ */ new Map();
var ONLINE_WINDOW_MS = 3 * 60 * 1e3;
var peakOnlineUsers = 1;
var peakOnlineAt = (/* @__PURE__ */ new Date()).toISOString();
var serverCacheHits = 0;
var serverCacheMisses = 0;
var espnPulseCallsCount = 0;
var footballDataRequestsSinceBoot = 0;
var footballDataCacheHits = 0;
var footballDataLastSuccessAt = null;
var supabaseTelemetryHydrated = false;
var serverBootTimeIso = (/* @__PURE__ */ new Date()).toISOString();
function purgeExpiredOnlineSessions() {
  const now = Date.now();
  activeOnlineSessions.forEach((entry, key) => {
    if (now - entry.lastSeenAt > ONLINE_WINDOW_MS) {
      activeOnlineSessions.delete(key);
    }
  });
}
async function hydrateTelemetryFromSupabaseIfNeeded() {
  if (supabaseTelemetryHydrated) return;
  supabaseTelemetryHydrated = true;
  if (!isSupabaseConfigured()) return;
  try {
    const remote = await getSupabaseKvCache("__server_telemetry_v1__");
    if (remote && remote.data && typeof remote.data === "object") {
      const d = remote.data;
      if (typeof d.peakOnlineUsers === "number" && d.peakOnlineUsers > peakOnlineUsers) {
        peakOnlineUsers = d.peakOnlineUsers;
        if (d.peakOnlineAt) peakOnlineAt = d.peakOnlineAt;
      }
      if (typeof d.serverCacheHits === "number" && serverCacheHits < d.serverCacheHits) {
        serverCacheHits = d.serverCacheHits;
      }
      if (typeof d.serverCacheMisses === "number" && serverCacheMisses < d.serverCacheMisses) {
        serverCacheMisses = d.serverCacheMisses;
      }
      if (typeof d.espnPulseCallsCount === "number" && espnPulseCallsCount < d.espnPulseCallsCount) {
        espnPulseCallsCount = d.espnPulseCallsCount;
      }
      if (typeof d.footballDataRequestsSinceBoot === "number") {
        footballDataRequestsSinceBoot = Math.max(footballDataRequestsSinceBoot, d.footballDataRequestsSinceBoot);
      }
      if (typeof d.footballDataCacheHits === "number") {
        footballDataCacheHits = Math.max(footballDataCacheHits, d.footballDataCacheHits);
      }
      if (typeof d.footballDataLastSuccessAt === "string") {
        footballDataLastSuccessAt = d.footballDataLastSuccessAt;
      }
    }
  } catch {
  }
}
function saveTelemetrySnapshotToCache(syncToSupabase = false) {
  const snapshot = {
    peakOnlineUsers,
    peakOnlineAt,
    serverCacheHits,
    serverCacheMisses,
    espnPulseCallsCount,
    footballDataRequestsSinceBoot,
    footballDataCacheHits,
    footballDataLastSuccessAt
  };
  setCacheItem("__server_telemetry_v1__", snapshot);
  if (syncToSupabase && isSupabaseConfigured()) {
    setSupabaseKvCache("__server_telemetry_v1__", snapshot).catch(() => {
    });
  }
}
function recordOnlinePresence(opts) {
  purgeExpiredOnlineSessions();
  let rawUser = (opts.username || "").trim();
  if (rawUser.startsWith("{") || rawUser.includes('"username"') || rawUser.includes("admin-owner")) {
    try {
      const parsed = JSON.parse(rawUser);
      rawUser = parsed.username || parsed.displayName || parsed.id || "admin";
    } catch {
      const m = rawUser.match(/"username"\s*:\s*"([^"]+)"/) || rawUser.match(/"id"\s*:\s*"([^"]+)"/);
      if (m && m[1]) rawUser = m[1];
    }
  }
  const cleanUser = rawUser.toLowerCase();
  const cleanDev = (opts.deviceId || "").trim().toUpperCase();
  const sessionKey = cleanDev || cleanUser || `anon_${Date.now()}`;
  const existing = activeOnlineSessions.get(sessionKey);
  activeOnlineSessions.set(sessionKey, {
    sessionKey,
    username: cleanUser || existing?.username || "usuario",
    displayName: (opts.displayName || "").trim() || existing?.displayName || cleanUser || "Cliente Activo",
    deviceId: cleanDev || existing?.deviceId || "WEB",
    deviceInfo: (opts.deviceInfo || "").trim() || existing?.deviceInfo || "Navegador Web",
    lastSeenAt: Date.now()
  });
  const currentCount = activeOnlineSessions.size;
  if (currentCount > peakOnlineUsers) {
    peakOnlineUsers = currentCount;
    peakOnlineAt = (/* @__PURE__ */ new Date()).toISOString();
    saveTelemetrySnapshotToCache(true);
  }
}
function getActiveOnlineUsersList() {
  purgeExpiredOnlineSessions();
  const now = Date.now();
  return Array.from(activeOnlineSessions.values()).map((s) => ({
    ...s,
    deviceName: s.deviceInfo || s.deviceId,
    secondsAgo: Math.max(0, Math.round((now - s.lastSeenAt) / 1e3))
  })).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}
function initDiskCache() {
  try {
    if (!fs2.existsSync(CACHE_DIR)) {
      fs2.mkdirSync(CACHE_DIR, { recursive: true });
    }
    if (fs2.existsSync(CACHE_FILE)) {
      const raw = fs2.readFileSync(CACHE_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v === "object" && "timestamp" in v && "data" in v) {
            const dataVal = v.data;
            if (Array.isArray(dataVal) && dataVal.length === 0) {
              continue;
            }
            memoryCache.set(k, v);
          }
        }
      }
      const savedTele = memoryCache.get("__server_telemetry_v1__")?.data;
      if (savedTele && typeof savedTele === "object") {
        if (typeof savedTele.peakOnlineUsers === "number" && savedTele.peakOnlineUsers > peakOnlineUsers) {
          peakOnlineUsers = savedTele.peakOnlineUsers;
          if (savedTele.peakOnlineAt) peakOnlineAt = savedTele.peakOnlineAt;
        }
        if (typeof savedTele.serverCacheHits === "number") serverCacheHits = savedTele.serverCacheHits;
        if (typeof savedTele.serverCacheMisses === "number") serverCacheMisses = savedTele.serverCacheMisses;
        if (typeof savedTele.espnPulseCallsCount === "number") espnPulseCallsCount = savedTele.espnPulseCallsCount;
      }
      console.log(`[Cache] Cargadas ${memoryCache.size} entradas de cach\xE9 persistente en disco.`);
    }
  } catch (err) {
    console.warn("[Cache] No se pudo cargar cach\xE9 desde disco:", err);
  }
}
initDiskCache();
var persistTimeout = null;
function writeDiskCacheNow() {
  try {
    if (!fs2.existsSync(CACHE_DIR)) {
      fs2.mkdirSync(CACHE_DIR, { recursive: true });
    }
    const dump = {};
    memoryCache.forEach((val, key) => {
      if (Array.isArray(val.data) && val.data.length === 0) return;
      dump[key] = val;
    });
    fs2.writeFileSync(CACHE_FILE, JSON.stringify(dump), "utf8");
  } catch (err) {
    console.warn("[Cache] Error al guardar cach\xE9 en disco:", err);
  }
}
function persistCacheToDisk() {
  if (IS_VERCEL2) {
    writeDiskCacheNow();
    return;
  }
  if (persistTimeout) clearTimeout(persistTimeout);
  persistTimeout = setTimeout(writeDiskCacheNow, 250);
}
function getCacheItem(key) {
  const rec = memoryCache.get(key);
  if (rec && Array.isArray(rec.data) && rec.data.length === 0) {
    memoryCache.delete(key);
    return void 0;
  }
  return rec;
}
function setCacheItem(key, data) {
  if (Array.isArray(data) && data.length === 0) {
    return;
  }
  if (memoryCache.size >= 250 && !memoryCache.has(key)) {
    const iter = memoryCache.keys();
    let nextKey = iter.next().value;
    while (nextKey && (nextKey.startsWith("__gmetrics_") || nextKey.startsWith("__server_"))) {
      nextKey = iter.next().value;
    }
    if (nextKey) memoryCache.delete(nextKey);
  }
  memoryCache.set(key, { data, timestamp: Date.now() });
  persistCacheToDisk();
}
async function runSingleFlight(key, fn) {
  const existing = inFlightRequests.get(key);
  if (existing) {
    return existing;
  }
  const promise = (async () => {
    try {
      return await fn();
    } finally {
      inFlightRequests.delete(key);
    }
  })();
  inFlightRequests.set(key, promise);
  return promise;
}
function getSecretKey(keyName) {
  const envVal = process.env[keyName];
  if (envVal && envVal.trim()) {
    return envVal.trim();
  }
  try {
    const envPath = path2.resolve(process.cwd(), ".env");
    if (fs2.existsSync(envPath)) {
      const content = fs2.readFileSync(envPath, "utf8");
      const regex = new RegExp(`${keyName}=["']?([^"'\\r\\n]+)["']?`);
      const match = content.match(regex);
      if (match && match[1]) {
        return match[1].trim();
      }
    }
  } catch {
  }
  return "";
}
function getColombiaDateStr(offsetDays = 0, timeZone = "America/Bogota") {
  const d = /* @__PURE__ */ new Date();
  if (offsetDays !== 0) {
    d.setDate(d.getDate() + offsetDays);
  }
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(d);
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Bogota",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(d);
  }
}
var ESPN_LEAGUE_CATALOG = {
  "775": { id: 2, name: "UEFA Champions League", country: "Internacional", flag: "\u2B50" },
  "776": { id: 3, name: "UEFA Europa League", country: "Internacional", flag: "\u2B50" },
  "20296": { id: 848, name: "UEFA Conference League", country: "Internacional", flag: "\u2B50" },
  "783": { id: 13, name: "Copa Libertadores", country: "Internacional", flag: "\u{1F30E}" },
  "5454": { id: 11, name: "Copa Sudamericana", country: "Internacional", flag: "\u{1F30E}" },
  "3929": { id: 3929, name: "Copa Centroamericana CONCACAF", country: "Internacional", flag: "\u{1F30E}" },
  "2466": { id: 2466, name: "AFC Champions League Two", country: "Internacional", flag: "\u{1F30F}" },
  "787": { id: 29, name: "Eliminatorias CONMEBOL", country: "Internacional", flag: "\u{1F30E}" },
  "789": { id: 30, name: "Eliminatorias AFC", country: "Internacional", flag: "\u{1F30F}" },
  "2395": { id: 5, name: "UEFA Nations League", country: "Internacional", flag: "\u2B50" },
  "19267": { id: 14, name: "CONCACAF Nations League", country: "Internacional", flag: "\u{1F30E}" },
  "8315": { id: 29, name: "Clasificaci\xF3n AFCON", country: "Internacional", flag: "\u{1F30D}" },
  "3922": { id: 10, name: "Amistosos FIFA", country: "Internacional", flag: "\u{1F30D}" },
  "700": { id: 39, name: "Premier League", country: "Inglaterra", flag: "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}" },
  "3920": { id: 48, name: "EFL Cup (Carabao Cup)", country: "Inglaterra", flag: "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}" },
  "3914": { id: 40, name: "EFL Championship", country: "Inglaterra", flag: "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}" },
  "3915": { id: 40, name: "EFL League One", country: "Inglaterra", flag: "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}" },
  "740": { id: 140, name: "LaLiga EA Sports", country: "Espa\xF1a", flag: "\u{1F1EA}\u{1F1F8}" },
  "3951": { id: 143, name: "Copa del Rey", country: "Espa\xF1a", flag: "\u{1F1EA}\u{1F1F8}" },
  "3921": { id: 141, name: "LaLiga Hypermotion", country: "Espa\xF1a", flag: "\u{1F1EA}\u{1F1F8}" },
  "730": { id: 135, name: "Serie A", country: "Italia", flag: "\u{1F1EE}\u{1F1F9}" },
  "3931": { id: 136, name: "Serie B", country: "Italia", flag: "\u{1F1EE}\u{1F1F9}" },
  "720": { id: 78, name: "Bundesliga", country: "Alemania", flag: "\u{1F1E9}\u{1F1EA}" },
  "3954": { id: 81, name: "DFB-Pokal", country: "Alemania", flag: "\u{1F1E9}\u{1F1EA}" },
  "3927": { id: 79, name: "2. Bundesliga", country: "Alemania", flag: "\u{1F1E9}\u{1F1EA}" },
  "710": { id: 61, name: "Ligue 1", country: "Francia", flag: "\u{1F1EB}\u{1F1F7}" },
  "3926": { id: 62, name: "Ligue 2", country: "Francia", flag: "\u{1F1EB}\u{1F1F7}" },
  "715": { id: 94, name: "Primeira Liga", country: "Portugal", flag: "\u{1F1F5}\u{1F1F9}" },
  "725": { id: 88, name: "Eredivisie", country: "Pa\xEDses Bajos", flag: "\u{1F1F3}\u{1F1F1}" },
  "3957": { id: 90, name: "KNVB Beker", country: "Pa\xEDses Bajos", flag: "\u{1F1F3}\u{1F1F1}" },
  "735": { id: 179, name: "Scottish Premiership", country: "Escocia", flag: "\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}" },
  "3901": { id: 144, name: "Pro League", country: "B\xE9lgica", flag: "\u{1F1E7}\u{1F1EA}" },
  "3946": { id: 203, name: "S\xFCper Lig", country: "Turqu\xEDa", flag: "\u{1F1F9}\u{1F1F7}" },
  "650": { id: 239, name: "Liga BetPlay Dimayor", country: "Colombia", flag: "\u{1F1E8}\u{1F1F4}" },
  "8313": { id: 239, name: "Copa BetPlay Dimayor", country: "Colombia", flag: "\u{1F1E8}\u{1F1F4}" },
  "745": { id: 128, name: "Liga Profesional Argentina", country: "Argentina", flag: "\u{1F1E6}\u{1F1F7}" },
  "8107": { id: 130, name: "Copa Argentina", country: "Argentina", flag: "\u{1F1E6}\u{1F1F7}" },
  "630": { id: 71, name: "Brasileir\xE3o S\xE9rie A", country: "Brasil", flag: "\u{1F1E7}\u{1F1F7}" },
  "4007": { id: 72, name: "Brasileir\xE3o S\xE9rie B", country: "Brasil", flag: "\u{1F1E7}\u{1F1F7}" },
  "8306": { id: 73, name: "Copa do Brasil", country: "Brasil", flag: "\u{1F1E7}\u{1F1F7}" },
  "640": { id: 265, name: "Primera Divisi\xF3n", country: "Chile", flag: "\u{1F1E8}\u{1F1F1}" },
  "8312": { id: 266, name: "Copa Chile", country: "Chile", flag: "\u{1F1E8}\u{1F1F1}" },
  "670": { id: 281, name: "Liga 1", country: "Per\xFA", flag: "\u{1F1F5}\u{1F1EA}" },
  "660": { id: 242, name: "LigaPro", country: "Ecuador", flag: "\u{1F1EA}\u{1F1E8}" },
  "680": { id: 268, name: "Campeonato Uruguayo", country: "Uruguay", flag: "\u{1F1FA}\u{1F1FE}" },
  "3934": { id: 250, name: "Primera Divisi\xF3n", country: "Paraguay", flag: "\u{1F1F5}\u{1F1FE}" },
  "3949": { id: 299, name: "Liga FUTVE", country: "Venezuela", flag: "\u{1F1FB}\u{1F1EA}" },
  "620": { id: 344, name: "Divisi\xF3n Profesional", country: "Bolivia", flag: "\u{1F1E7}\u{1F1F4}" },
  "760": { id: 262, name: "Liga MX", country: "M\xE9xico", flag: "\u{1F1F2}\u{1F1FD}" },
  "3932": { id: 263, name: "Liga de Expansi\xF3n MX", country: "M\xE9xico", flag: "\u{1F1F2}\u{1F1FD}" },
  "770": { id: 253, name: "MLS", country: "Estados Unidos", flag: "\u{1F1FA}\u{1F1F8}" },
  "21231": { id: 307, name: "Saudi Pro League", country: "Arabia Saudita", flag: "\u{1F1F8}\u{1F1E6}" },
  "750": { id: 98, name: "J1 League", country: "Jap\xF3n", flag: "\u{1F1EF}\u{1F1F5}" },
  "3960": { id: 103, name: "Eliteserien", country: "Noruega", flag: "\u{1F1F3}\u{1F1F4}" },
  "3945": { id: 113, name: "Allsvenskan", country: "Suecia", flag: "\u{1F1F8}\u{1F1EA}" },
  "3902": { id: 17, name: "AFC Champions League Elite", country: "Internacional", flag: "\u{1F30F}" },
  "2391": { id: 12, name: "CAF Champions League", country: "Internacional", flag: "\u{1F30D}" },
  "18000": { id: 20, name: "CAF Confederation Cup", country: "Internacional", flag: "\u{1F30D}" }
};
function resolveEspnInternationalLeague(name) {
  const normalized = name.toLowerCase().replace(/[._-]+/g, " ");
  const knownTournaments = [
    [/\b(caf champions league)\b/, "CAF Champions League", "\u{1F30D}"],
    [/\b(caf confederation cup)\b/, "CAF Confederation Cup", "\u{1F30D}"],
    [/\b(afcon|africa cup of nations).*(qualifiers|qualifying)\b/, "Clasificaci\xF3n AFCON", "\u{1F30D}"],
    [/\b(africa cup of nations|afcon)\b/, "Africa Cup of Nations", "\u{1F30D}"],
    [/\b(afc champions league elite)\b/, "AFC Champions League Elite", "\u{1F30F}"],
    [/\b(afc champions league (two|2))\b/, "AFC Champions League Two", "\u{1F30F}"],
    [/\b(afc champions league)\b/, "AFC Champions League", "\u{1F30F}"],
    [/\b(afc asian cup)\b/, "AFC Asian Cup", "\u{1F30F}"],
    [/\b(concacaf champions cup)\b/, "CONCACAF Champions Cup", "\u{1F30E}"],
    [/\b(copa centroamericana|concacaf central american cup)\b/, "Copa Centroamericana CONCACAF", "\u{1F30E}"],
    [/\b(copa centroamericana|concacaf central american cup)\b/, "Copa Centroamericana CONCACAF", "\u{1F30E}"],
    [/\b(concacaf champions league)\b/, "CONCACAF Champions League", "\u{1F30E}"],
    [/\b(gold cup|copa oro)\b/, "CONCACAF Gold Cup", "\u{1F30E}"],
    [/\b(concacaf nations league)\b/, "CONCACAF Nations League", "\u{1F30E}"],
    [/\b(eliminatorias|qualifiers|qualifying).*conmebol\b|\bconmebol.*(qualifiers|qualifying)\b/, "Eliminatorias CONMEBOL", "\u{1F30E}"],
    [/\b(eliminatorias|qualifiers|qualifying).*afc\b|\bafc.*(qualifiers|qualifying)\b/, "Eliminatorias AFC", "\u{1F30F}"],
    [/\b(clasificacion afcon|qualification afcon|qualifiers afcon)\b/, "Clasificaci\xF3n AFCON", "\u{1F30D}"],
    [/\b(afcon|africa cup of nations).*(qualifiers|qualifying)\b/, "Clasificaci\xF3n AFCON", "\u{1F30D}"],
    [/\b(fifa friendlies|international friendlies|amistosos internacionales)\b/, "Amistosos FIFA", "\u{1F30D}"],
    [/\b(leagues cup)\b/, "Leagues Cup", "\u{1F30E}"],
    [/\b(copa libertadores|libertadores)\b/, "Copa Libertadores", "\u{1F30E}"],
    [/\b(copa sudamericana|sudamericana)\b/, "Copa Sudamericana", "\u{1F30E}"],
    [/\b(recopa sudamericana|recopa)\b/, "Recopa Sudamericana", "\u{1F30E}"],
    [/\b(copa america|copa am[eé]rica)\b/, "Copa Am\xE9rica", "\u{1F30E}"],
    [/\b(uefa )?champions league\b|\buefa champions\b/, "UEFA Champions League", "\u2B50"],
    [/\b(uefa )?europa league\b/, "UEFA Europa League", "\u2B50"],
    [/\b(uefa )?conference league\b/, "UEFA Conference League", "\u2B50"],
    [/\b(uefa super cup)\b/, "UEFA Super Cup", "\u2B50"],
    [/\b(uefa nations league)\b/, "UEFA Nations League", "\u2B50"],
    [/\b(eliminatorias|qualifiers|qualifying).*conmebol\b|\bconmebol.*(qualifiers|qualifying)\b/, "Eliminatorias CONMEBOL", "\u{1F30E}"],
    [/\b(eliminatorias|qualifiers|qualifying).*afc\b|\bafc.*(qualifiers|qualifying)\b/, "Eliminatorias AFC", "\u{1F30F}"],
    [/\b(fifa friendlies|international friendlies|amistosos internacionales)\b/, "Amistosos FIFA", "\u{1F30D}"],
    [/\b(uefa european championship|european championship|uefa euro|eurocopa)\b/, "UEFA European Championship", "\u2B50"],
    [/\b(fifa club world cup|club world cup|mundial de clubes)\b/, "FIFA Club World Cup", "\u{1F30D}"],
    [/\b(fifa world cup|world cup|copa mundial)\b/, "FIFA World Cup", "\u{1F30D}"]
  ];
  for (const [pattern, tournamentName, flag] of knownTournaments) {
    if (pattern.test(normalized)) return { name: tournamentName, flag };
  }
  return null;
}
var COUNTRY_TRANSLATION_MAP = {
  England: { country: "Inglaterra", flag: "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}" },
  Spain: { country: "Espa\xF1a", flag: "\u{1F1EA}\u{1F1F8}" },
  Italy: { country: "Italia", flag: "\u{1F1EE}\u{1F1F9}" },
  Germany: { country: "Alemania", flag: "\u{1F1E9}\u{1F1EA}" },
  France: { country: "Francia", flag: "\u{1F1EB}\u{1F1F7}" },
  Netherlands: { country: "Pa\xEDses Bajos", flag: "\u{1F1F3}\u{1F1F1}" },
  Portugal: { country: "Portugal", flag: "\u{1F1F5}\u{1F1F9}" },
  Scotland: { country: "Escocia", flag: "\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}" },
  Belgium: { country: "B\xE9lgica", flag: "\u{1F1E7}\u{1F1EA}" },
  Colombia: { country: "Colombia", flag: "\u{1F1E8}\u{1F1F4}" },
  Argentina: { country: "Argentina", flag: "\u{1F1E6}\u{1F1F7}" },
  Brazil: { country: "Brasil", flag: "\u{1F1E7}\u{1F1F7}" },
  Chile: { country: "Chile", flag: "\u{1F1E8}\u{1F1F1}" },
  Peru: { country: "Per\xFA", flag: "\u{1F1F5}\u{1F1EA}" },
  Ecuador: { country: "Ecuador", flag: "\u{1F1EA}\u{1F1E8}" },
  Uruguay: { country: "Uruguay", flag: "\u{1F1FA}\u{1F1FE}" },
  Paraguay: { country: "Paraguay", flag: "\u{1F1F5}\u{1F1FE}" },
  Venezuela: { country: "Venezuela", flag: "\u{1F1FB}\u{1F1EA}" },
  Bolivia: { country: "Bolivia", flag: "\u{1F1E7}\u{1F1F4}" },
  Mexico: { country: "M\xE9xico", flag: "\u{1F1F2}\u{1F1FD}" },
  USA: { country: "Estados Unidos", flag: "\u{1F1FA}\u{1F1F8}" },
  Japan: { country: "Jap\xF3n", flag: "\u{1F1EF}\u{1F1F5}" },
  Norway: { country: "Noruega", flag: "\u{1F1F3}\u{1F1F4}" },
  Sweden: { country: "Suecia", flag: "\u{1F1F8}\u{1F1EA}" }
};
function normalizeTeamKey(name) {
  return (name || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\b(fc|cf|sc|ac|cd|ud|sd|rcd|fk|pfk|sk|bk|if|ik|sv|vfb|tsg|fsv|club|deportivo|atletico|athletic|real|sporting|unidos|united|city|town|rovers|wanderers|al|el|de|del|la|las|los|sad|baku|jeddah|riyadh)\b/g, "").replace(/[^a-z0-9]/g, "").trim();
}
function singleTeamFuzzyMatch(k1, k2) {
  if (!k1 || !k2) return false;
  if (k1 === k2 || k1.includes(k2) || k2.includes(k1)) return true;
  if (k1.length >= 5 && k2.length >= 5 && k1.slice(0, 5) === k2.slice(0, 5)) return true;
  return false;
}
function teamsFuzzyMatch(hKey1, aKey1, hKey2, aKey2) {
  if (!hKey1 || !aKey1 || !hKey2 || !aKey2) return false;
  const homeMatch = singleTeamFuzzyMatch(hKey1, hKey2);
  const awayMatch = singleTeamFuzzyMatch(aKey1, aKey2);
  return homeMatch && awayMatch;
}
function estimateRealisticSoccerClock(minsSinceStart, rawStatusShort, reportedElapsed) {
  const st = String(rawStatusShort || "").toUpperCase().trim();
  if (st === "HT" || st === "BT" || st === "INT") {
    return { minute: 45, isHalfTime: true, statusShort: "HT" };
  }
  if (["FT", "AET", "PEN"].includes(st)) {
    return { minute: 90, isHalfTime: false, statusShort: "FT" };
  }
  if ((st === "1H" || st === "2H" || st === "ET" || st === "LIVE") && typeof reportedElapsed === "number" && reportedElapsed > 0) {
    return {
      minute: Math.min(90, Math.max(1, reportedElapsed)),
      isHalfTime: false,
      statusShort: st
    };
  }
  if (minsSinceStart <= 0) {
    return { minute: 1, isHalfTime: false, statusShort: "NS" };
  }
  if (minsSinceStart <= 47) {
    return { minute: Math.min(45, Math.max(1, Math.floor(minsSinceStart))), isHalfTime: false, statusShort: "1H" };
  }
  if (minsSinceStart <= 64) {
    return { minute: 45, isHalfTime: true, statusShort: "HT" };
  }
  const secondHalfMin = 45 + Math.floor(minsSinceStart - 64);
  return {
    minute: Math.min(90, Math.max(46, secondHalfMin)),
    isHalfTime: false,
    statusShort: "2H"
  };
}
function parseClockMinute(rawClock, fallbackMin = 45) {
  const str = String(rawClock || "").trim();
  if (!str) return { minute: fallbackMin, displayMinute: `${fallbackMin}'` };
  if (/^(ht|half|descanso|entretiempo)$/i.test(str)) {
    return { minute: 45, displayMinute: "45'" };
  }
  const match = str.match(/(\d+)/);
  const min = match ? parseInt(match[1], 10) : fallbackMin;
  const cleanDisplay = str.includes("'") ? str : `${min}'`;
  return {
    minute: Math.min(120, Math.max(1, isNaN(min) ? fallbackMin : min)),
    displayMinute: cleanDisplay
  };
}
function getStatNumber(statsArr, statName, fallback = 0) {
  if (!Array.isArray(statsArr)) return fallback;
  const item = statsArr.find(
    (s) => String(s?.name || "").toLowerCase() === statName.toLowerCase() || String(s?.abbreviation || "").toLowerCase() === statName.toLowerCase()
  );
  if (!item) return fallback;
  const val = parseFloat(String(item.displayValue ?? item.value ?? fallback));
  return isNaN(val) ? fallback : val;
}
function reconcileCornerEvents(existingEvents, homeCorners, awayCorners, homeName, awayName, currentMinute) {
  const currentHomeCorners = existingEvents.filter((e) => e.type === "CORNER" && e.teamSide === "HOME").length;
  const currentAwayCorners = existingEvents.filter((e) => e.type === "CORNER" && e.teamSide === "AWAY").length;
  const missingHome = Math.max(0, homeCorners - currentHomeCorners);
  const missingAway = Math.max(0, awayCorners - currentAwayCorners);
  const maxMin = Math.max(10, currentMinute || 45);
  const added = [];
  for (let i = 0; i < missingHome; i++) {
    const min = Math.max(3, Math.min(maxMin, Math.round((i + 1) / (missingHome + 1) * maxMin)));
    added.push({
      id: `corner_home_sync_${i + 1}_${min}`,
      minute: min,
      displayMinute: `${min}'`,
      type: "CORNER",
      teamSide: "HOME",
      teamName: homeName,
      detail: `Tiro de esquina a favor de ${homeName}`
    });
  }
  for (let i = 0; i < missingAway; i++) {
    const min = Math.max(4, Math.min(maxMin, Math.round((i + 1) / (missingAway + 1) * maxMin)));
    added.push({
      id: `corner_away_sync_${i + 1}_${min}`,
      minute: min,
      displayMinute: `${min}'`,
      type: "CORNER",
      teamSide: "AWAY",
      teamName: awayName,
      detail: `Tiro de esquina a favor de ${awayName}`
    });
  }
  return [...existingEvents, ...added].sort((a, b) => b.minute - a.minute);
}
function resolveServerPlayerName(rawName, teamName) {
  const candidate = String(rawName || "").trim();
  const cleanTeam = String(teamName || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const cleanCand = candidate.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (candidate.length >= 3 && !/^(jugador|goleador|player|titular|suplente|delantero|local|visitante)\b/i.test(candidate) && !/#\d+/.test(candidate) && cleanCand !== cleanTeam) {
    return candidate;
  }
  return "";
}
function extractEspnScoreboardTelemetry(ev, comp, homeComp, awayComp, homeName, awayName, elapsedMin, isFinished) {
  const homeStatsArr = Array.isArray(homeComp?.statistics) ? homeComp.statistics : [];
  const awayStatsArr = Array.isArray(awayComp?.statistics) ? awayComp.statistics : [];
  const homeTeamIdStr = String(homeComp?.team?.id || homeComp?.id || "");
  const awayTeamIdStr = String(awayComp?.team?.id || awayComp?.id || "");
  const details = Array.isArray(comp?.details) ? comp.details : [];
  let detailHomeYellow = 0;
  let detailAwayYellow = 0;
  let detailHomeRed = 0;
  let detailAwayRed = 0;
  const events = [
    {
      id: `kickoff_${ev?.id || "match"}`,
      minute: 1,
      displayMinute: "1'",
      type: "PERIOD_START",
      teamSide: "NEUTRAL",
      detail: "Inicio del primer tiempo"
    }
  ];
  details.forEach((d, idx) => {
    const teamId = String(d?.team?.id || "");
    const side = teamId === homeTeamIdStr ? "HOME" : teamId === awayTeamIdStr ? "AWAY" : "HOME";
    const teamLabel = side === "HOME" ? homeName : awayName;
    const clockInfo = parseClockMinute(d?.clock?.displayValue, 30);
    const rawAthlete = d?.athletesInvolved?.[0]?.displayName || d?.athletesInvolved?.[0]?.fullName || d?.athletesInvolved?.[0]?.shortName;
    const athleteName = resolveServerPlayerName(rawAthlete, teamLabel);
    const assistName = d?.athletesInvolved?.[1]?.displayName;
    if (d?.scoringPlay || /goal/i.test(String(d?.type?.text || ""))) {
      const isPen = Boolean(d?.penaltyKick);
      const isOG = Boolean(d?.ownGoal);
      events.push({
        id: `goal_${ev?.id}_${idx}_${clockInfo.minute}`,
        minute: clockInfo.minute,
        displayMinute: clockInfo.displayMinute,
        type: "GOAL",
        teamSide: side,
        teamName: teamLabel,
        playerPrimary: athleteName || void 0,
        playerSecondary: assistName,
        detail: isPen ? `Gol de penal convertido por ${athleteName || teamLabel}` : isOG ? athleteName ? `Gol en propia puerta (${athleteName})` : "Gol en propia puerta" : assistName ? `Gol de ${athleteName || teamLabel} \xB7 Asistencia de ${assistName}` : athleteName ? `Gol de ${athleteName} para ${teamLabel}` : `Gol de ${teamLabel}`
      });
    } else if (d?.redCard || /red card/i.test(String(d?.type?.text || ""))) {
      if (side === "HOME") detailHomeRed++;
      else detailAwayRed++;
      events.push({
        id: `rc_${ev?.id}_${idx}_${clockInfo.minute}`,
        minute: clockInfo.minute,
        displayMinute: clockInfo.displayMinute,
        type: "RED_CARD",
        teamSide: side,
        teamName: teamLabel,
        playerPrimary: athleteName || void 0,
        detail: `Tarjeta roja directa / expulsi\xF3n para ${athleteName || teamLabel}`
      });
    } else if (d?.yellowCard || /yellow card/i.test(String(d?.type?.text || ""))) {
      if (side === "HOME") detailHomeYellow++;
      else detailAwayYellow++;
      events.push({
        id: `yc_${ev?.id}_${idx}_${clockInfo.minute}`,
        minute: clockInfo.minute,
        displayMinute: clockInfo.displayMinute,
        type: "YELLOW_CARD",
        teamSide: side,
        teamName: teamLabel,
        playerPrimary: athleteName || void 0,
        detail: `Amonestaci\xF3n con tarjeta amarilla para ${athleteName || teamLabel}`
      });
    }
  });
  if (elapsedMin >= 45 || isFinished) {
    events.push({
      id: `halftime_${ev?.id || "match"}`,
      minute: 45,
      displayMinute: "45'",
      type: "PERIOD_HALF",
      teamSide: "NEUTRAL",
      detail: "Entretiempo reglamentario"
    });
  }
  if (isFinished) {
    const hScore = parseInt(String(homeComp?.score || "0"), 10) || 0;
    const aScore = parseInt(String(awayComp?.score || "0"), 10) || 0;
    events.push({
      id: `fulltime_${ev?.id || "match"}`,
      minute: 90,
      displayMinute: "90'",
      type: "PERIOD_END",
      teamSide: "NEUTRAL",
      detail: `Final del encuentro (${hScore} - ${aScore})`
    });
  }
  const homeCorners = getStatNumber(homeStatsArr, "wonCorners", 0);
  const awayCorners = getStatNumber(awayStatsArr, "wonCorners", 0);
  const homeYellows = Math.max(detailHomeYellow, getStatNumber(homeStatsArr, "yellowCards", detailHomeYellow));
  const awayYellows = Math.max(detailAwayYellow, getStatNumber(awayStatsArr, "yellowCards", detailAwayYellow));
  const homeReds = Math.max(detailHomeRed, getStatNumber(homeStatsArr, "redCards", detailHomeRed));
  const awayReds = Math.max(detailAwayRed, getStatNumber(awayStatsArr, "redCards", detailAwayRed));
  const liveStats = {
    home: {
      corners: homeCorners,
      yellowCards: homeYellows,
      redCards: homeReds,
      shots: getStatNumber(homeStatsArr, "totalShots", 0),
      shotsOnTarget: getStatNumber(homeStatsArr, "shotsOnTarget", 0),
      possessionPct: getStatNumber(homeStatsArr, "possessionPct", 50),
      foulsCommitted: getStatNumber(homeStatsArr, "foulsCommitted", 0)
    },
    away: {
      corners: awayCorners,
      yellowCards: awayYellows,
      redCards: awayReds,
      shots: getStatNumber(awayStatsArr, "totalShots", 0),
      shotsOnTarget: getStatNumber(awayStatsArr, "shotsOnTarget", 0),
      possessionPct: getStatNumber(awayStatsArr, "possessionPct", 50),
      foulsCommitted: getStatNumber(awayStatsArr, "foulsCommitted", 0)
    },
    updatedAt: Date.now()
  };
  const liveEvents = reconcileCornerEvents(
    events,
    homeCorners,
    awayCorners,
    homeName,
    awayName,
    elapsedMin || 45
  );
  return { liveStats, liveEvents };
}
function mapEspnPosition(posAbbr) {
  const p = (posAbbr || "").toUpperCase();
  if (p === "G" || p === "GK" || p.includes("GOAL")) return "POR";
  if (p.includes("D") || p === "CB" || p === "LB" || p === "RB" || p === "CD" || p === "CD-L" || p === "CD-R") return "DEF";
  if (p.includes("F") || p === "ST" || p === "CF" || p === "LW" || p === "RW") return "DEL";
  return "MED";
}
function wasNotPlayed(ev) {
  return /POSTPONED|CANCEL|ABANDON/i.test(String(ev?.status?.type?.name || ""));
}
function parseEspnMatchStatusAndClock(ev) {
  const state = String(ev?.status?.type?.state || "pre").toLowerCase();
  const isLive = state === "in";
  const isPost = !wasNotPlayed(ev) && (state === "post" || ev?.status?.type?.completed === true);
  const period = Number(ev?.status?.period || 1);
  const statusTypeName = String(ev?.status?.type?.name || "").toUpperCase();
  const statusDetail = String(ev?.status?.type?.detail || "").toUpperCase();
  const statusShortDetail = String(ev?.status?.type?.shortDetail || "").toUpperCase();
  const rawClock = String(ev?.status?.displayClock || "").trim();
  const clockSeconds = Number(ev?.status?.clock || 0);
  if (isPost) {
    return {
      isLive: false,
      isPost: true,
      isHalfTime: false,
      statusShort: "FT",
      elapsedMin: 90
    };
  }
  if (statusTypeName.includes("POSTPONED")) {
    return { isLive: false, isPost: false, isHalfTime: false, statusShort: "PST", elapsedMin: null };
  }
  if (statusTypeName.includes("ABANDON")) {
    return { isLive: false, isPost: false, isHalfTime: false, statusShort: "ABD", elapsedMin: null };
  }
  if (statusTypeName.includes("CANCEL")) {
    return { isLive: false, isPost: false, isHalfTime: false, statusShort: "CANC", elapsedMin: null };
  }
  if (statusTypeName.includes("SUSPEND") || statusTypeName.includes("DELAY")) {
    return { isLive: false, isPost: false, isHalfTime: false, statusShort: "SUSP", elapsedMin: null };
  }
  if (!isLive) {
    return {
      isLive: false,
      isPost: false,
      isHalfTime: false,
      statusShort: "NS",
      elapsedMin: null
    };
  }
  const isHalfTime = statusTypeName.includes("HALFTIME") || statusShortDetail === "HT" || statusDetail === "HT" || statusShortDetail.includes("HALF") || statusShortDetail.includes("DESCANSO");
  if (isHalfTime) {
    return {
      isLive: true,
      isPost: false,
      isHalfTime: true,
      statusShort: "HT",
      elapsedMin: 45
    };
  }
  const isShootout = statusTypeName.includes("SHOOTOUT") || statusTypeName.includes("PENALT") || statusTypeName.includes("END_OF_EXTRATIME") || statusShortDetail.includes("PEN") || statusDetail.includes("PENS") || period >= 5;
  if (isShootout) {
    return {
      isLive: true,
      isPost: false,
      isHalfTime: false,
      statusShort: "P",
      elapsedMin: 120
    };
  }
  const isOvertime = statusTypeName.includes("OVERTIME") || statusTypeName.includes("EXTRA") || period === 3 || period === 4;
  const isFirstHalf = !isOvertime && (period === 1 || statusTypeName.includes("FIRST_HALF"));
  const statusShort = isOvertime ? period === 3 ? "1ET" : "2ET" : isFirstHalf ? "1H" : "2H";
  let parsedMin = isOvertime ? 95 : isFirstHalf ? 20 : 60;
  const plusMatch = rawClock.match(/(\d+)\s*'?\s*\+\s*(\d+)/);
  const colonMatch = rawClock.match(/^(\d+):(\d+)$/);
  const numMatch = rawClock.match(/(\d+)/);
  if (plusMatch) {
    const base = parseInt(plusMatch[1], 10);
    const extra = parseInt(plusMatch[2], 10);
    parsedMin = base + extra;
  } else if (colonMatch) {
    parsedMin = Math.max(1, parseInt(colonMatch[1], 10));
  } else if (numMatch) {
    parsedMin = parseInt(numMatch[1], 10);
  } else if (clockSeconds > 0) {
    parsedMin = Math.max(1, Math.ceil(clockSeconds / 60));
  }
  if (isOvertime) {
    parsedMin = Math.min(125, Math.max(91, parsedMin));
  } else if (isFirstHalf) {
    parsedMin = Math.min(55, Math.max(1, parsedMin));
  } else {
    parsedMin = Math.min(105, Math.max(46, parsedMin));
  }
  return {
    isLive: true,
    isPost: false,
    isHalfTime: false,
    statusShort,
    elapsedMin: parsedMin
  };
}
async function fetchEspnMatchSummaryTelemetry(espnEventId, homeName, awayName, elapsedMin, isFinished, fallbackTelemetry) {
  if (!espnEventId) return fallbackTelemetry;
  const cacheKey = `espn_summary_v3_${espnEventId}`;
  const cached = getCacheItem(cacheKey);
  if (cached && Date.now() - cached.timestamp < 15 * 1e3) {
    return cached.data;
  }
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3e3);
    const res = await fetch(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${encodeURIComponent(espnEventId)}`,
      {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0"
        },
        signal: controller.signal
      }
    );
    clearTimeout(timeoutId);
    if (!res.ok) return fallbackTelemetry;
    const sumData = await res.json();
    const hKey = normalizeTeamKey(homeName);
    const aKey = normalizeTeamKey(awayName);
    const boxTeams = Array.isArray(sumData?.boxscore?.teams) ? sumData.boxscore.teams : [];
    const homeBox = boxTeams.find((t) => {
      const tk = normalizeTeamKey(t?.team?.displayName || t?.team?.name || "");
      return tk && hKey && (tk.includes(hKey) || hKey.includes(tk));
    }) || boxTeams[0];
    const awayBox = boxTeams.find((t) => {
      const tk = normalizeTeamKey(t?.team?.displayName || t?.team?.name || "");
      return tk && aKey && (tk.includes(aKey) || aKey.includes(tk));
    }) || boxTeams[1];
    const homeBoxStats = Array.isArray(homeBox?.statistics) ? homeBox.statistics : [];
    const awayBoxStats = Array.isArray(awayBox?.statistics) ? awayBox.statistics : [];
    const keyEvents = Array.isArray(sumData?.keyEvents) ? sumData.keyEvents : [];
    const parsedEvents = [
      {
        id: `kickoff_${espnEventId}`,
        minute: 1,
        displayMinute: "1'",
        type: "PERIOD_START",
        teamSide: "NEUTRAL",
        detail: "Inicio del primer tiempo"
      }
    ];
    let keyHomeYellow = 0;
    let keyAwayYellow = 0;
    let keyHomeRed = 0;
    let keyAwayRed = 0;
    let hasHalftimeEvent = false;
    keyEvents.forEach((ke, idx) => {
      const typeKey = String(ke?.type?.type || ke?.type?.text || "").toLowerCase();
      const clockInfo = parseClockMinute(ke?.clock?.displayValue, 45);
      const evTeamName = String(ke?.team?.displayName || "");
      const evTeamKey = normalizeTeamKey(evTeamName);
      const side = evTeamKey && aKey && (evTeamKey.includes(aKey) || aKey.includes(evTeamKey)) ? "AWAY" : "HOME";
      const teamLabel = side === "HOME" ? homeName : awayName;
      const rawP1 = ke?.participants?.[0]?.athlete?.displayName || ke?.participants?.[0]?.displayName;
      const rawP2 = ke?.participants?.[1]?.athlete?.displayName || ke?.participants?.[1]?.displayName;
      if (typeKey.includes("halftime") || typeKey === "end-1st-half") {
        if (!hasHalftimeEvent) {
          hasHalftimeEvent = true;
          parsedEvents.push({
            id: `ht_${espnEventId}`,
            minute: 45,
            displayMinute: clockInfo.displayMinute || "45'",
            type: "PERIOD_HALF",
            teamSide: "NEUTRAL",
            detail: "Entretiempo reglamentario"
          });
        }
      } else if (typeKey === "goal" || typeKey.includes("penalty---scored") || typeKey.includes("own-goal") || ke?.scoringPlay === true) {
        const isOwnGoal = typeKey.includes("own-goal");
        const isPen = typeKey.includes("penalty");
        const p1 = resolveServerPlayerName(rawP1, teamLabel);
        const p2 = rawP2 ? resolveServerPlayerName(rawP2, teamLabel) : void 0;
        parsedEvents.push({
          id: `goal_${espnEventId}_${idx}`,
          minute: clockInfo.minute,
          displayMinute: clockInfo.displayMinute,
          type: "GOAL",
          teamSide: side,
          teamName: teamLabel,
          playerPrimary: p1 || void 0,
          playerSecondary: p2 || void 0,
          detail: isPen ? `Gol de penal convertido por ${p1 || teamLabel}` : isOwnGoal ? p1 ? `Gol en propia puerta (${p1})` : "Gol en propia puerta" : p2 ? `Gol de ${p1 || teamLabel} \xB7 Asistencia de ${p2}` : p1 ? `Gol de ${p1} para ${teamLabel}` : `Gol de ${teamLabel}`
        });
      } else if (typeKey.includes("red-card") || typeKey.includes("second-yellow")) {
        if (side === "HOME") keyHomeRed++;
        else keyAwayRed++;
        const p1 = resolveServerPlayerName(rawP1, teamLabel);
        parsedEvents.push({
          id: `rc_${espnEventId}_${idx}`,
          minute: clockInfo.minute,
          displayMinute: clockInfo.displayMinute,
          type: "RED_CARD",
          teamSide: side,
          teamName: teamLabel,
          playerPrimary: p1 || void 0,
          detail: `Tarjeta roja / expulsi\xF3n para ${p1 || teamLabel}`
        });
      } else if (typeKey.includes("yellow-card")) {
        if (side === "HOME") keyHomeYellow++;
        else keyAwayYellow++;
        const p1 = resolveServerPlayerName(rawP1, teamLabel);
        parsedEvents.push({
          id: `yc_${espnEventId}_${idx}`,
          minute: clockInfo.minute,
          displayMinute: clockInfo.displayMinute,
          type: "YELLOW_CARD",
          teamSide: side,
          teamName: teamLabel,
          playerPrimary: p1 || void 0,
          detail: `Tarjeta amarilla mostrada a ${p1 || teamLabel}`
        });
      } else if (typeKey.includes("substitution")) {
        const p1 = resolveServerPlayerName(rawP1, teamLabel);
        const p2 = resolveServerPlayerName(rawP2, teamLabel);
        parsedEvents.push({
          id: `sub_${espnEventId}_${idx}`,
          minute: clockInfo.minute,
          displayMinute: clockInfo.displayMinute,
          type: "SUBSTITUTION",
          teamSide: side,
          teamName: teamLabel,
          playerPrimary: p1 || void 0,
          playerSecondary: p2 || void 0,
          detail: p1 && p2 ? `Ingresa ${p1} en reemplazo de ${p2}` : `Cambio en ${teamLabel}`
        });
      }
    });
    if (!hasHalftimeEvent && (elapsedMin >= 45 || isFinished)) {
      parsedEvents.push({
        id: `ht_fallback_${espnEventId}`,
        minute: 45,
        displayMinute: "45'",
        type: "PERIOD_HALF",
        teamSide: "NEUTRAL",
        detail: "Entretiempo reglamentario"
      });
    }
    const commentary = Array.isArray(sumData?.commentary) ? sumData.commentary : [];
    commentary.forEach((c, idx) => {
      const playType = String(c?.play?.type?.type || c?.play?.type?.text || "").toLowerCase();
      const rawText = String(c?.text || "");
      if (playType.includes("corner") || /^corner,/i.test(rawText)) {
        const clockInfo = parseClockMinute(c?.time?.displayValue || c?.play?.clock?.displayValue, 30);
        const playTeamName = String(c?.play?.team?.displayName || "");
        const concededMatch = rawText.match(/Conceded by ([^.]+)\.?/i);
        const concededBy = concededMatch ? concededMatch[1].trim() : "";
        let side = "HOME";
        if (playTeamName) {
          const pk = normalizeTeamKey(playTeamName);
          if (pk && aKey && (pk.includes(aKey) || aKey.includes(pk))) side = "AWAY";
        } else {
          const headerMatch = rawText.match(/^Corner,\s*([^.]+)\./i);
          if (headerMatch) {
            const pk = normalizeTeamKey(headerMatch[1]);
            if (pk && aKey && (pk.includes(aKey) || aKey.includes(pk))) side = "AWAY";
          }
        }
        const teamLabel = side === "HOME" ? homeName : awayName;
        parsedEvents.push({
          id: `corner_${espnEventId}_${idx}_${clockInfo.minute}`,
          minute: clockInfo.minute,
          displayMinute: clockInfo.displayMinute,
          type: "CORNER",
          teamSide: side,
          teamName: teamLabel,
          playerPrimary: concededBy || void 0,
          detail: concededBy ? `Tiro de esquina para ${teamLabel} (cedido por ${concededBy})` : `Tiro de esquina ejecutado por ${teamLabel}`
        });
      }
    });
    const homeCorners = getStatNumber(homeBoxStats, "wonCorners", fallbackTelemetry.liveStats.home.corners);
    const awayCorners = getStatNumber(awayBoxStats, "wonCorners", fallbackTelemetry.liveStats.away.corners);
    const homeYellows = getStatNumber(
      homeBoxStats,
      "yellowCards",
      Math.max(keyHomeYellow, fallbackTelemetry.liveStats.home.yellowCards)
    );
    const awayYellows = getStatNumber(
      awayBoxStats,
      "yellowCards",
      Math.max(keyAwayYellow, fallbackTelemetry.liveStats.away.yellowCards)
    );
    const homeReds = getStatNumber(
      homeBoxStats,
      "redCards",
      Math.max(keyHomeRed, fallbackTelemetry.liveStats.home.redCards)
    );
    const awayReds = getStatNumber(
      awayBoxStats,
      "redCards",
      Math.max(keyAwayRed, fallbackTelemetry.liveStats.away.redCards)
    );
    const liveStats = {
      home: {
        corners: homeCorners,
        yellowCards: homeYellows,
        redCards: homeReds,
        shots: getStatNumber(homeBoxStats, "totalShots", fallbackTelemetry.liveStats.home.shots),
        shotsOnTarget: getStatNumber(homeBoxStats, "shotsOnTarget", fallbackTelemetry.liveStats.home.shotsOnTarget),
        possessionPct: getStatNumber(homeBoxStats, "possessionPct", fallbackTelemetry.liveStats.home.possessionPct),
        foulsCommitted: getStatNumber(homeBoxStats, "foulsCommitted", fallbackTelemetry.liveStats.home.foulsCommitted)
      },
      away: {
        corners: awayCorners,
        yellowCards: awayYellows,
        redCards: awayReds,
        shots: getStatNumber(awayBoxStats, "totalShots", fallbackTelemetry.liveStats.away.shots),
        shotsOnTarget: getStatNumber(awayBoxStats, "shotsOnTarget", fallbackTelemetry.liveStats.away.shotsOnTarget),
        possessionPct: getStatNumber(awayBoxStats, "possessionPct", fallbackTelemetry.liveStats.away.possessionPct),
        foulsCommitted: getStatNumber(awayBoxStats, "foulsCommitted", fallbackTelemetry.liveStats.away.foulsCommitted)
      },
      updatedAt: Date.now()
    };
    if (isFinished) {
      parsedEvents.push({
        id: `ft_${espnEventId}`,
        minute: 90,
        displayMinute: "90'",
        type: "PERIOD_END",
        teamSide: "NEUTRAL",
        detail: "Final del encuentro"
      });
    }
    const finalEvents = reconcileCornerEvents(
      parsedEvents.length > 1 ? parsedEvents : fallbackTelemetry.liveEvents,
      homeCorners,
      awayCorners,
      homeName,
      awayName,
      elapsedMin || 45
    );
    let liveRosters = void 0;
    const rawRosters = Array.isArray(sumData?.rosters) ? sumData.rosters : [];
    if (rawRosters.length >= 2) {
      const homeRosterObj = rawRosters.find((r) => r.homeAway === "home") || rawRosters[0];
      const awayRosterObj = rawRosters.find((r) => r.homeAway === "away") || rawRosters[1];
      const mapRosterList = (list2, isStarter, teamName) => (Array.isArray(list2) ? list2 : []).filter((item) => Boolean(item?.starter) === isStarter).map((item, idx) => {
        const pStats = Array.isArray(item?.stats) ? item.stats : [];
        const yc = getStatNumber(pStats, "yellowCards", 0);
        const rc = getStatNumber(pStats, "redCards", 0);
        const rawAthleteName = item?.athlete?.displayName || item?.athlete?.fullName;
        return {
          id: String(item?.athlete?.id || `p_${idx}`),
          name: resolveServerPlayerName(rawAthleteName, teamName),
          number: parseInt(String(item?.jersey || idx + 1), 10) || idx + 1,
          position: mapEspnPosition(String(item?.position?.abbreviation || "")),
          isCaptain: Boolean(item?.captain),
          matchYellowCards: yc,
          matchRedCards: rc,
          subbedIn: Boolean(item?.subbedIn),
          subbedOut: Boolean(item?.subbedOut)
        };
      });
      const homeStarters = mapRosterList(homeRosterObj?.roster, true, homeName);
      const awayStarters = mapRosterList(awayRosterObj?.roster, true, awayName);
      if (homeStarters.length >= 7 && awayStarters.length >= 7) {
        liveRosters = {
          homeFormation: homeRosterObj?.formation || "4-3-3",
          awayFormation: awayRosterObj?.formation || "4-3-3",
          homeStarters,
          awayStarters,
          homeSubstitutes: mapRosterList(homeRosterObj?.roster, false, homeName),
          awaySubstitutes: mapRosterList(awayRosterObj?.roster, false, awayName)
        };
      }
    }
    const result = { liveStats, liveEvents: finalEvents, liveRosters };
    setCacheItem(cacheKey, result);
    return result;
  } catch {
    return fallbackTelemetry;
  }
}
async function fetchEspnSoccerFixtures(targetDate, clientTz = "America/Bogota", onlyFinished = false) {
  const espnDateStr = targetDate.replace(/-/g, "");
  try {
    const res = await fetchWithStrictTimeout(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${espnDateStr}&limit=300`,
      {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0"
        },
        timeoutMs: 4500
      }
    );
    if (!res.ok) return [];
    const data = await res.json();
    const events = Array.isArray(data?.events) ? data.events : [];
    const espnLeagues = new Map(
      (Array.isArray(data?.leagues) ? data.leagues : []).map((league) => [String(league?.id || ""), league])
    );
    const mapped = [];
    const now = Date.now();
    const todayLocal = getColombiaDateStr(0, clientTz);
    const isPastDate = targetDate < todayLocal;
    for (const ev of events) {
      const comp = ev?.competitions?.[0];
      if (!comp) continue;
      const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
      const homeComp = competitors.find((c) => c.homeAway === "home") || competitors[0];
      const awayComp = competitors.find((c) => c.homeAway === "away") || competitors[1];
      if (!homeComp || !awayComp) continue;
      const state = String(ev?.status?.type?.state || "pre").toLowerCase();
      const isCompleted = ev?.status?.type?.completed === true;
      if (onlyFinished) {
        if (!isCompleted) continue;
      } else if (!isPastDate && !wasNotPlayed(ev) && (state === "post" || isCompleted)) {
        continue;
      }
      const matchDateObj = new Date(ev.date);
      const matchTimestampMs = matchDateObj.getTime();
      if (isNaN(matchTimestampMs)) continue;
      if (!onlyFinished && !isPastDate && !wasNotPlayed(ev) && state !== "in" && matchTimestampMs < now - 120 * 60 * 1e3) {
        continue;
      }
      let eventLocalDate = targetDate;
      try {
        eventLocalDate = new Intl.DateTimeFormat("en-CA", {
          timeZone: clientTz,
          year: "numeric",
          month: "2-digit",
          day: "2-digit"
        }).format(matchDateObj);
      } catch {
      }
      if (eventLocalDate !== targetDate) {
        continue;
      }
      const rawUid = String(ev?.uid || "");
      const espnLeagueId = rawUid.match(/~l:(\d+)/)?.[1] || "0";
      const rawCountry = String(comp?.venue?.address?.country || "Internacional");
      const catalogEntry = ESPN_LEAGUE_CATALOG[espnLeagueId];
      const espnLeague = espnLeagues.get(espnLeagueId);
      const countryTranslated = COUNTRY_TRANSLATION_MAP[rawCountry];
      const clockParsed = parseEspnMatchStatusAndClock(ev);
      const isLive = clockParsed.isLive;
      const elapsedMin = clockParsed.elapsedMin;
      const homeName = String(homeComp?.team?.displayName || homeComp?.team?.name || "Local");
      const awayName = String(awayComp?.team?.displayName || awayComp?.team?.name || "Visitante");
      const espnEventId = String(ev.id || "");
      const slug = String(ev?.season?.slug || "Jornada Regular").replace(/-/g, " ");
      const rawLeagueName = String(
        espnLeague?.displayName || espnLeague?.name || ev?.league?.displayName || ev?.league?.name || comp?.league?.displayName || comp?.league?.name || comp?.notes?.[0]?.headline || ev?.season?.displayName || ev?.season?.name || espnLeague?.slug || slug
      );
      const internationalLeague = resolveEspnInternationalLeague(`${rawLeagueName} ${espnLeague?.slug || ""} ${slug} ${rawUid}`);
      const isNatTeamMatch = !catalogEntry && isServerNationalTeamSub17PlusMatch(slug, rawCountry, homeName, awayName);
      const leagueId = catalogEntry?.id || parseInt(espnLeagueId, 10) || 1;
      const countryName = internationalLeague ? "Internacional" : isNatTeamMatch ? "Internacional" : catalogEntry?.country || countryTranslated?.country || rawCountry;
      const flag = internationalLeague?.flag || (isNatTeamMatch ? "\u{1F30D}" : catalogEntry?.flag || countryTranslated?.flag || "\u26BD");
      let leagueName = internationalLeague?.name || catalogEntry?.name || rawLeagueName || `Liga ${countryName}`;
      if (isNatTeamMatch) {
        const natCtx = `${slug} ${homeName} ${awayName}`.toLowerCase();
        const isW = /\b(women'?s?|femenin[ao]s?|femenil|frauen|femminile|w)\b/i.test(natCtx);
        if (/\b(u-?17|sub-?17)\b/i.test(natCtx)) {
          leagueName = isW ? "Selecciones Sub-17 Femenino" : "Selecciones Sub-17 (FIFA)";
        } else if (/\b(u-?20|sub-?20)\b/i.test(natCtx)) {
          leagueName = isW ? "Selecciones Sub-20 Femenino" : "Selecciones Sub-20 (FIFA)";
        } else if (/\b(u-?19|sub-?19)\b/i.test(natCtx)) {
          leagueName = isW ? "Selecciones Sub-19 Femenino" : "Selecciones Sub-19";
        } else if (/\b(u-?21|sub-?21)\b/i.test(natCtx)) {
          leagueName = "Selecciones Sub-21";
        } else if (/\b(u-?23|sub-?23|ol[ií]mpic|olympic)\b/i.test(natCtx)) {
          leagueName = "Selecciones Sub-23 / Ol\xEDmpico";
        } else if (isW) {
          leagueName = "Selecciones Nacionales Femenino";
        } else {
          leagueName = "Selecciones Nacionales (FIFA)";
        }
      }
      const sbTelemetry = isLive || clockParsed.isPost ? extractEspnScoreboardTelemetry(
        ev,
        comp,
        homeComp,
        awayComp,
        homeName,
        awayName,
        clockParsed.isPost ? 90 : elapsedMin || 45,
        clockParsed.isPost
      ) : void 0;
      const americanToDecimal3 = (val) => {
        const n = typeof val === "number" ? val : parseFloat(String(val ?? ""));
        if (!isFinite(n) || n === 0) return void 0;
        if (n >= 1.01 && n <= 35 && Math.abs(n) < 100) return Math.round(n * 100) / 100;
        if (n > 0) return Math.round((1 + n / 100) * 100) / 100;
        return Math.round((1 + 100 / Math.abs(n)) * 100) / 100;
      };
      const rawOddsObj = Array.isArray(comp?.odds) && comp.odds.length > 0 ? comp.odds[0] : null;
      const parsedHomeOdds = americanToDecimal3(rawOddsObj?.homeTeamOdds?.moneyLine ?? rawOddsObj?.moneyline?.home?.close?.odds);
      const parsedAwayOdds = americanToDecimal3(rawOddsObj?.awayTeamOdds?.moneyLine ?? rawOddsObj?.moneyline?.away?.close?.odds);
      const parsedDrawOdds = americanToDecimal3(rawOddsObj?.drawOdds?.moneyLine ?? rawOddsObj?.moneyline?.draw?.close?.odds);
      const parsedOverUnder = typeof rawOddsObj?.overUnder === "number" && isFinite(rawOddsObj.overUnder) ? rawOddsObj.overUnder : void 0;
      const externalOdds = parsedHomeOdds && parsedAwayOdds ? {
        homeOdds: parsedHomeOdds,
        drawOdds: parsedDrawOdds,
        awayOdds: parsedAwayOdds,
        overUnder: parsedOverUnder,
        provider: String(rawOddsObj?.provider?.name || "Consenso ESPN Market")
      } : void 0;
      const homeRecordSummary = (Array.isArray(homeComp?.records) ? (homeComp.records.find((r) => r?.type === "total") || homeComp.records[0])?.summary : void 0) || void 0;
      const awayRecordSummary = (Array.isArray(awayComp?.records) ? (awayComp.records.find((r) => r?.type === "total") || awayComp.records[0])?.summary : void 0) || void 0;
      const homePre = isCompleted ? rewindTeamContext(homeComp?.form, homeRecordSummary, homeComp?.score, awayComp?.score) : { form: homeComp?.form, record: homeRecordSummary };
      const awayPre = isCompleted ? rewindTeamContext(awayComp?.form, awayRecordSummary, awayComp?.score, homeComp?.score) : { form: awayComp?.form, record: awayRecordSummary };
      mapped.push({
        espnEventId,
        espnLeagueId,
        liveStats: sbTelemetry?.liveStats,
        liveEvents: sbTelemetry?.liveEvents,
        externalOdds,
        espnForm: {
          home: typeof homePre.form === "string" ? homePre.form : void 0,
          away: typeof awayPre.form === "string" ? awayPre.form : void 0
        },
        espnRecords: {
          home: typeof homePre.record === "string" ? homePre.record : void 0,
          away: typeof awayPre.record === "string" ? awayPre.record : void 0
        },
        fixture: {
          id: parseInt(espnEventId || "0", 10) || Math.floor(Math.random() * 9e5 + 1e5),
          date: ev.date,
          timestamp: Math.floor(matchTimestampMs / 1e3),
          venue: {
            name: comp?.venue?.fullName || "Estadio Oficial",
            city: comp?.venue?.address?.city || countryName
          },
          status: {
            short: clockParsed.statusShort,
            elapsed: elapsedMin
          }
        },
        league: {
          id: leagueId,
          name: leagueName,
          country: countryName,
          flag,
          logo: espnLeagueLogo(espnLeagueId),
          round: slug
        },
        teams: {
          home: {
            id: parseInt(String(homeComp?.team?.id || homeComp?.id || "1"), 10) || 1,
            name: homeName,
            logo: String(homeComp?.team?.logo || homeComp?.team?.logos?.[0]?.href || "").replace(/^http:\/\//i, "https://"),
            color: homeComp?.team?.color,
            alternateColor: homeComp?.team?.alternateColor
          },
          away: {
            id: parseInt(String(awayComp?.team?.id || awayComp?.id || "2"), 10) || 2,
            name: awayName,
            logo: String(awayComp?.team?.logo || awayComp?.team?.logos?.[0]?.href || "").replace(/^http:\/\//i, "https://"),
            color: awayComp?.team?.color,
            alternateColor: awayComp?.team?.alternateColor
          }
        },
        goals: {
          home: isLive || clockParsed.isPost ? parseInt(String(homeComp?.score || "0"), 10) || 0 : null,
          away: isLive || clockParsed.isPost ? parseInt(String(awayComp?.score || "0"), 10) || 0 : null
        },
        sourceProviders: ["ESPN"]
      });
    }
    const liveItems = mapped.filter(
      (m) => ["1H", "2H", "HT", "1ET", "2ET", "ET", "P", "PEN"].includes(String(m.fixture?.status?.short || "")) && m.espnEventId
    ).slice(0, 25);
    if (liveItems.length > 0) {
      await Promise.allSettled(
        liveItems.map(async (item) => {
          const enriched = await fetchEspnMatchSummaryTelemetry(
            item.espnEventId,
            item.teams.home.name,
            item.teams.away.name,
            item.fixture.status.elapsed || 45,
            false,
            { liveStats: item.liveStats, liveEvents: item.liveEvents || [] }
          );
          item.liveStats = enriched.liveStats;
          item.liveEvents = enriched.liveEvents;
          if (enriched.liveRosters) {
            item.liveRosters = enriched.liveRosters;
          }
          if (item.fixture.status.short !== "HT" && Array.isArray(enriched.liveEvents)) {
            const maxEvMin = enriched.liveEvents.reduce((acc, evItem) => {
              if (evItem?.type === "PERIOD_HALF" || evItem?.type === "PERIOD_END" || evItem?.type === "PERIOD_START") {
                return acc;
              }
              return Math.max(acc, Number(evItem?.minute || 0));
            }, 0);
            if (maxEvMin > (item.fixture.status.elapsed || 0)) {
              item.fixture.status.elapsed = maxEvMin;
            }
          }
        })
      );
    }
    return mapped;
  } catch (err) {
    console.warn("[ESPN Soccer Fallback Error]:", err);
    return [];
  }
}
function mapFootballDataMatch(match) {
  const competition = match?.competition;
  const home = match?.homeTeam;
  const away = match?.awayTeam;
  const timestampMs = match?.utcDate ? new Date(match.utcDate).getTime() : 0;
  if (!competition?.name || !home?.name || !away?.name || !timestampMs) return null;
  const statusMap = {
    SCHEDULED: "NS",
    TIMED: "NS",
    IN_PLAY: "LIVE",
    PAUSED: "HT",
    FINISHED: "FT",
    POSTPONED: "PST",
    SUSPENDED: "SUSP",
    CANCELLED: "CANC",
    AWARDED: "AWD"
  };
  const area = match?.area || competition?.area || {};
  const competitionCode = String(competition?.code || "").toUpperCase();
  const isLibertadores = competitionCode === "CLI" || /libertadores/i.test(competition.name);
  const country = isLibertadores ? "South America" : String(area?.name || "Europe");
  return {
    fixture: {
      id: match.id,
      date: match.utcDate,
      timestamp: Math.floor(timestampMs / 1e3),
      status: { short: statusMap[String(match.status || "").toUpperCase()] || "NS", elapsed: null },
      referee: extractFootballDataReferee(match),
      venue: { name: match.venue || "Estadio oficial", city: country }
    },
    league: {
      id: Number(competition.id) || 1,
      name: isLibertadores ? "Copa Libertadores" : String(competition.name),
      country,
      flag: String(area.flag || (isLibertadores ? "\u{1F30E}" : "\u26BD")).replace(/^http:\/\//i, "https://"),
      round: match.matchday ? `Jornada ${match.matchday}` : String(match.stage || "Jornada Regular")
    },
    teams: {
      home: { id: Number(home.id) || 1, name: String(home.name), logo: String(home.crest || "").replace(/^http:\/\//i, "https://") },
      away: { id: Number(away.id) || 2, name: String(away.name), logo: String(away.crest || "").replace(/^http:\/\//i, "https://") }
    },
    goals: { home: match.score?.fullTime?.home ?? null, away: match.score?.fullTime?.away ?? null },
    sourceProviders: ["Football-Data.org"]
  };
}
async function fetchFootballDataFixtures(targetDate) {
  const token = getSecretKey("FOOTBALL_DATA_KEY");
  if (!token) return [];
  const cacheKey = `footballdata_schedule_v2_${targetDate}`;
  const isNearDate = targetDate === getColombiaDateStr(0) || targetDate === getColombiaDateStr(-1);
  const cacheTtlMs = (isNearDate ? 1 : 6) * 60 * 60 * 1e3;
  const cached = getCacheItem(cacheKey);
  if (cached && Date.now() - cached.timestamp < cacheTtlMs) {
    footballDataCacheHits++;
    serverCacheHits++;
    return cached.data.items;
  }
  if (isSupabaseConfigured()) {
    try {
      const remote = await getSupabaseKvCache(cacheKey);
      if (remote && Array.isArray(remote.data?.items) && Date.now() - remote.timestamp < cacheTtlMs) {
        memoryCache.set(cacheKey, { data: remote.data, timestamp: remote.timestamp });
        persistCacheToDisk();
        footballDataCacheHits++;
        serverCacheHits++;
        return remote.data.items;
      }
    } catch {
    }
  }
  return runSingleFlight(cacheKey, async () => {
    const params = new URLSearchParams({
      dateFrom: targetDate,
      dateTo: targetDate
    });
    let matches = [];
    let complete = false;
    serverCacheMisses++;
    footballDataRequestsSinceBoot++;
    try {
      const response = await fetchWithStrictTimeout(`https://api.football-data.org/v4/matches?${params.toString()}`, {
        headers: {
          "X-Auth-Token": token,
          "User-Agent": "SportStatsPro/3.0 (Zero-Cost Analytics Engine)"
        },
        timeoutMs: 4500
      });
      if (response.ok) {
        const payload = await response.json();
        matches = Array.isArray(payload?.matches) ? payload.matches : [];
        complete = true;
        footballDataLastSuccessAt = (/* @__PURE__ */ new Date()).toISOString();
      }
    } catch {
    }
    const fixtures = matches.map(mapFootballDataMatch).filter(Boolean);
    setCacheItem(cacheKey, { items: fixtures, complete });
    if (isSupabaseConfigured()) {
      await setSupabaseKvCache(cacheKey, { items: fixtures, complete }).catch(() => false);
    }
    saveTelemetrySnapshotToCache(true);
    return fixtures;
  });
}
function mergeProviderFixtures(fixtures) {
  const merged = [];
  for (const fixture of fixtures) {
    const home = normalizeTeamKey(fixture?.teams?.home?.name || "");
    const away = normalizeTeamKey(fixture?.teams?.away?.name || "");
    if (!home || !away) continue;
    const duplicate = merged.find((existing) => {
      const existingHome = normalizeTeamKey(existing?.teams?.home?.name || "");
      const existingAway = normalizeTeamKey(existing?.teams?.away?.name || "");
      return teamsFuzzyMatch(home, away, existingHome, existingAway) || teamsFuzzyMatch(home, away, existingAway, existingHome);
    });
    if (!duplicate) {
      merged.push(fixture);
      continue;
    }
    duplicate.sourceProviders = Array.from(
      /* @__PURE__ */ new Set([...duplicate.sourceProviders || [], ...fixture.sourceProviders || []])
    );
    duplicate.league.round = duplicate.league.round || fixture.league.round;
    if (duplicate.fixture && !duplicate.fixture.referee && fixture.fixture?.referee) {
      duplicate.fixture.referee = fixture.fixture.referee;
    }
    duplicate.teams.home.logo ||= fixture.teams.home.logo;
    duplicate.teams.away.logo ||= fixture.teams.away.logo;
    duplicate.league.name = duplicate.league.name || fixture.league.name;
    const primaryHomeScore = duplicate.goals?.home;
    const primaryAwayScore = duplicate.goals?.away;
    const secondaryHomeScore = fixture.goals?.home;
    const secondaryAwayScore = fixture.goals?.away;
    if (Number.isFinite(primaryHomeScore) && Number.isFinite(primaryAwayScore) && Number.isFinite(secondaryHomeScore) && Number.isFinite(secondaryAwayScore)) {
      duplicate.footballDataCrossCheck = {
        homeScore: secondaryHomeScore,
        awayScore: secondaryAwayScore,
        matchesPrimary: primaryHomeScore === secondaryHomeScore && primaryAwayScore === secondaryAwayScore
      };
    } else if (!Number.isFinite(primaryHomeScore) && Number.isFinite(secondaryHomeScore)) {
      duplicate.goals = { ...duplicate.goals, home: secondaryHomeScore, away: secondaryAwayScore };
    }
  }
  return merged;
}
var SERVER_ALLOWED_PRIME_COUNTRIES = {
  COLOMBIA: {
    countryMatches: ["colombia"],
    allowedLeaguesPattern: /\b(primera a|liga betplay|copa betplay|copa colombia|superliga)\b/i
  },
  ENGLAND: {
    countryMatches: ["england", "inglaterra"],
    allowedLeaguesPattern: /\b(premier league|championship|efl league one|fa cup|efl cup|carabao cup|community shield)\b/i,
    excludedLeaguesPattern: /\b(premier league 2|u18|u21|u23|national league|league two|efl trophy|isthmian|southern|northern|women|femenina)\b/i
  },
  SPAIN: {
    countryMatches: ["spain", "espana", "espa\xF1a"],
    allowedLeaguesPattern: /\b(la liga|laliga|primera divisi[oó]n|segunda divisi[oó]n|hypermotion|copa del rey|supercopa)\b/i,
    excludedLeaguesPattern: /\b(rfef|tercera|federaci[oó]n|juvenil|women|femenina)\b/i
  },
  ITALY: {
    countryMatches: ["italy", "italia"],
    allowedLeaguesPattern: /\b(serie a|serie b|coppa italia|supercoppa)\b/i,
    excludedLeaguesPattern: /\b(serie c|serie d|primavera|coppa italia serie|women|femminile)\b/i
  },
  GERMANY: {
    countryMatches: ["germany", "alemania"],
    allowedLeaguesPattern: /\b(bundesliga|2\. bundesliga|dfb pokal|dfb-pokal|supercup)\b/i,
    excludedLeaguesPattern: /\b(3\. liga|regionalliga|oberliga|junioren|u19|u17|women|frauen)\b/i
  },
  FRANCE: {
    countryMatches: ["france", "francia"],
    allowedLeaguesPattern: /\b(ligue 1|ligue 2|coupe de france|troph[eé]e des champions)\b/i,
    excludedLeaguesPattern: /\b(national|championnat national|u19|feminine|f[eé]minine)\b/i
  },
  ARGENTINA: {
    countryMatches: ["argentina"],
    allowedLeaguesPattern: /\b(liga profesional|primera divisi[oó]n|copa de la liga|copa argentina|trofeo de campeones)\b/i,
    excludedLeaguesPattern: /\b(primera b|primera c|primera d|torneo federal|reserva|proyecci[oó]n|femenino)\b/i
  },
  BRAZIL: {
    countryMatches: ["brazil", "brasil"],
    allowedLeaguesPattern: /\b(serie a|s[eé]rie a|serie b|s[eé]rie b|brasileir[aã]o|copa do brasil|supercopa|paulista a1|paulist[aã]o|carioca)\b/i,
    excludedLeaguesPattern: /\b(serie c|s[eé]rie c|serie d|s[eé]rie d|paulista a2|paulista a3|copa verde|sub-20|u20|feminino)\b/i
  },
  MEXICO: {
    countryMatches: ["mexico", "m\xE9xico"],
    allowedLeaguesPattern: /\b(liga mx|expansi[oó]n mx|copa mx|campe[oó]n de campeones)\b/i,
    excludedLeaguesPattern: /\b(liga premier|tdp|sub-23|u23|femenil)\b/i
  },
  USA: {
    countryMatches: ["usa", "united states", "estados unidos"],
    allowedLeaguesPattern: /\b(major league soccer|mls|us open cup)\b/i,
    excludedLeaguesPattern: /\b(mls next|usl|nisa|npsl|ncaa)\b/i
  },
  PORTUGAL: {
    countryMatches: ["portugal"],
    allowedLeaguesPattern: /\b(primeira liga|liga portugal|ta[cç]a de portugal|ta[cç]a da liga|superta[cç]a)\b/i,
    excludedLeaguesPattern: /\b(liga 3|campeonato de portugal|revela[cç][aã]o|u23)\b/i
  },
  NETHERLANDS: {
    countryMatches: ["netherlands", "paises bajos", "pa\xEDses bajos", "holanda"],
    allowedLeaguesPattern: /\b(eredivisie|eerste divisie|knvb beker|johan cruijff)\b/i,
    excludedLeaguesPattern: /\b(tweede divisie|derde divisie|u21)\b/i
  },
  SAUDI_ARABIA: {
    countryMatches: ["saudi arabia", "saudi-arabia", "arabia saudita"],
    allowedLeaguesPattern: /\b(pro league|professional league|saudi league|king'?s cup|super cup)\b/i,
    excludedLeaguesPattern: /\b(division 1|division 2|youth)\b/i
  },
  TURKEY: {
    countryMatches: ["turkey", "turquia", "turqu\xEDa"],
    allowedLeaguesPattern: /\b(s[uü]per lig|1\. lig|turkish cup|kupasi)\b/i,
    excludedLeaguesPattern: /\b(2\. lig|3\. lig|u19)\b/i
  },
  CHILE: {
    countryMatches: ["chile"],
    allowedLeaguesPattern: /\b(primera divisi[oó]n|copa chile|supercopa)\b/i,
    excludedLeaguesPattern: /\b(segunda divisi[oó]n|tercera)\b/i
  },
  URUGUAY: {
    countryMatches: ["uruguay"],
    allowedLeaguesPattern: /\b(primera divisi[oó]n|campeonato uruguayo|torneo apertura|torneo clausura|intermedio)\b/i,
    excludedLeaguesPattern: /\b(segunda divisi[oó]n|reserva)\b/i
  },
  ECUADOR: {
    countryMatches: ["ecuador"],
    allowedLeaguesPattern: /\b(liga ?pro|serie a|copa ecuador)\b/i,
    excludedLeaguesPattern: /\b(serie b|segunda)\b/i
  },
  PERU: {
    countryMatches: ["peru", "per\xFA"],
    allowedLeaguesPattern: /\b(liga 1|primera divisi[oó]n)\b/i,
    excludedLeaguesPattern: /\b(liga 2|copa per[uú]|reserva)\b/i
  },
  PARAGUAY: {
    countryMatches: ["paraguay"],
    allowedLeaguesPattern: /\b(divisi[oó]n profesional|primera divisi[oó]n|copa de primera|copa paraguay)\b/i,
    excludedLeaguesPattern: /\b(intermedia|reserva)\b/i
  },
  BOLIVIA: {
    countryMatches: ["bolivia"],
    allowedLeaguesPattern: /\b(divisi[oó]n profesional|primera divisi[oó]n)\b/i,
    excludedLeaguesPattern: /\b(sim[oó]n bol[ií]var)\b/i
  },
  VENEZUELA: {
    countryMatches: ["venezuela"],
    allowedLeaguesPattern: /\b(primera divisi[oó]n|liga futve|copa venezuela)\b/i,
    excludedLeaguesPattern: /\b(segunda divisi[oó]n)\b/i
  },
  BELGIUM: {
    countryMatches: ["belgium", "belgica", "b\xE9lgica"],
    allowedLeaguesPattern: /\b(pro league|jupiler|first division a|beker van belgie|croky cup)\b/i,
    excludedLeaguesPattern: /\b(challenger|amateur|u21)\b/i
  },
  SCOTLAND: {
    countryMatches: ["scotland", "escocia"],
    allowedLeaguesPattern: /\b(premiership|scottish cup|league cup)\b/i,
    excludedLeaguesPattern: /\b(championship|league one|league two|highland|lowland)\b/i
  },
  JAPAN: {
    countryMatches: ["japan", "japon", "jap\xF3n"],
    allowedLeaguesPattern: /\b(j1 league|j\.league|emperor cup|j-league cup)\b/i,
    excludedLeaguesPattern: /\b(j2 league|j3 league|we league|university)\b/i
  },
  NORWAY: {
    countryMatches: ["norway", "noruega"],
    allowedLeaguesPattern: /\b(eliteserien)\b/i,
    excludedLeaguesPattern: /\b(obos ligaen|2\. divisjon|3\. divisjon|women|u19|u21)\b/i
  },
  SWEDEN: {
    countryMatches: ["sweden", "suecia"],
    allowedLeaguesPattern: /\b(allsvenskan)\b/i,
    excludedLeaguesPattern: /\b(superettan|ettan|women|u19|u21)\b/i
  }
};
var SERVER_NATIONAL_TEAM_COUNTRIES = /* @__PURE__ */ new Set([
  "colombia",
  "argentina",
  "brazil",
  "brasil",
  "uruguay",
  "chile",
  "ecuador",
  "peru",
  "paraguay",
  "bolivia",
  "venezuela",
  "spain",
  "espana",
  "england",
  "inglaterra",
  "france",
  "francia",
  "germany",
  "alemania",
  "italy",
  "italia",
  "portugal",
  "netherlands",
  "paises bajos",
  "holanda",
  "belgium",
  "belgica",
  "croatia",
  "croacia",
  "switzerland",
  "suiza",
  "austria",
  "denmark",
  "dinamarca",
  "sweden",
  "suecia",
  "norway",
  "noruega",
  "poland",
  "polonia",
  "serbia",
  "ukraine",
  "ucrania",
  "turkey",
  "turquia",
  "turkiye",
  "scotland",
  "escocia",
  "wales",
  "gales",
  "ireland",
  "republic of ireland",
  "irlanda",
  "northern ireland",
  "irlanda del norte",
  "czech republic",
  "czechia",
  "republica checa",
  "hungary",
  "hungria",
  "romania",
  "rumania",
  "greece",
  "grecia",
  "slovakia",
  "eslovaquia",
  "slovenia",
  "eslovenia",
  "finland",
  "finlandia",
  "iceland",
  "islandia",
  "georgia",
  "albania",
  "north macedonia",
  "macedonia del norte",
  "montenegro",
  "bosnia and herzegovina",
  "bosnia",
  "israel",
  "bulgaria",
  "kosovo",
  "LUXEMBOURG".toLowerCase(),
  "belarus",
  "armenia",
  "azerbaijan",
  "kazakhstan",
  "cyprus",
  "estonia",
  "latvia",
  "lithuania",
  "malta",
  "moldova",
  "usa",
  "u.s.",
  "us",
  "united states",
  "estados unidos",
  "ee. uu.",
  "ee.uu.",
  "mexico",
  "canada",
  "costa rica",
  "panama",
  "honduras",
  "jamaica",
  "el salvador",
  "guatemala",
  "nicaragua",
  "dominican republic",
  "republica dominicana",
  "haiti",
  "cuba",
  "trinidad and tobago",
  "puerto rico",
  "curacao",
  "suriname",
  "japan",
  "japon",
  "south korea",
  "korea republic",
  "corea del sur",
  "rep. of korea",
  "north korea",
  "korea dpr",
  "corea del norte",
  "australia",
  "new zealand",
  "nueva zelanda",
  "saudi arabia",
  "arabia saudita",
  "qatar",
  "catar",
  "iran",
  "iraq",
  "irak",
  "uzbekistan",
  "jordan",
  "jordania",
  "united arab emirates",
  "uae",
  "emiratos arabes unidos",
  "bahrain",
  "oman",
  "syria",
  "siria",
  "palestine",
  "palestina",
  "china",
  "china pr",
  "thailand",
  "tailandia",
  "vietnam",
  "indonesia",
  "malaysia",
  "philippines",
  "filipinas",
  "india",
  "tajikistan",
  "morocco",
  "marruecos",
  "senegal",
  "nigeria",
  "ghana",
  "cameroon",
  "camerun",
  "egypt",
  "egipto",
  "algeria",
  "argelia",
  "tunisia",
  "tunez",
  "ivory coast",
  "cote d ivoire",
  "costa de marfil",
  "south africa",
  "sudafrica",
  "mali",
  "zambia",
  "kenya",
  "kenia",
  "guinea",
  "burkina faso",
  "cape verde",
  "dr congo",
  "congo dr",
  "angola",
  "tanzania",
  "uganda",
  "zimbabwe"
]);
function isServerNationalTeamName(teamName) {
  const norm = (teamName || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’`]/g, " ").trim();
  if (!norm) return false;
  if (/\b(fc|cf|sc|ac|cd|ud|sd|rcd|ca|club|sporting|atletico|real|deportivo|dynamo|dinamo|borussia|bayern|inter|milan|juventus|arsenal|chelsea|liverpool|barcelona|madrid|psg|benfica|porto|ajax|boca|river|flamengo|palmeiras|corinthians|santos|gremio|nacional|millonarios|junior|medellin|cali|tolima|once caldas|santa fe|pachuca|chivas|tigres|monterrey|cruz azul|pumas|al ahly|al hilal|al nassr)\b/i.test(
    norm
  )) {
    return false;
  }
  const base = norm.replace(
    /\b(u-?17|u-?18|u-?19|u-?20|u-?21|u-?22|u-?23|sub-?17|sub-?18|sub-?19|sub-?20|sub-?21|sub-?22|sub-?23|women s?|femenin[ao]s?|femenil|frauen|femminile|feminino|olimpic[oa]|olympic|national team|seleccion|selecao|w)\b/gi,
    " "
  ).replace(/[()[\]\-_/.,]/g, " ").replace(/\s+/g, " ").trim();
  return SERVER_NATIONAL_TEAM_COUNTRIES.has(base);
}
function isServerNationalTeamSub17PlusMatch(leagueName, countryName, homeName, awayName) {
  const combined = `${leagueName || ""} ${countryName || ""} ${homeName || ""} ${awayName || ""}`.toLowerCase();
  if (/\b(u-?1[1-6]|sub-?1[1-6])\b/i.test(combined)) {
    return false;
  }
  return isServerNationalTeamName(homeName) && isServerNationalTeamName(awayName);
}
function isServerYouthOrLowTierMatch(leagueName, countryName, homeName, awayName) {
  const lName = (leagueName || "").toLowerCase().trim();
  const cName = (countryName || "").toLowerCase().trim();
  const combined = `${lName} ${cName} ${homeName || ""} ${awayName || ""}`.toLowerCase();
  if (/\b(u-?1[1-6]|sub-?1[1-6])\b/i.test(combined)) {
    return true;
  }
  if (isServerNationalTeamSub17PlusMatch(lName, cName, homeName, awayName)) {
    return false;
  }
  if (/\b(u15|u16|u17|u18|u19|u20|u21|u22|u23|sub-15|sub-17|sub-19|sub-20|sub-21|sub-23|youth|juvenil|reservas|reserve|amateur|regional|tercera|fourth division|national league north|national league south|non-league|oberliga|regionalliga|primavera|premier league 2|femenin[ao]|women|frauen|femminile|femenil)\b/i.test(
    combined
  )) {
    return true;
  }
  const isEliteIntlCountry = ["world", "europe", "south america", "north & central america", "asia", "africa", "international", "europa", "uefa", "conmebol", "concacaf", "afc", "caf", "sudam\xE9rica", "sudamerica", "internacional"].some(
    (ic) => cName === ic || cName.includes(ic)
  );
  const isEliteIntlTournament = /\b(uefa champions league|champions league|uefa europa league|europa league|uefa conference league|conference league|uefa super cup|uefa nations league|european championship|eurocopa|caf champions league|caf confederation cup|africa cup of nations|afcon|afc champions league|afc asian cup|copa libertadores|libertadores|copa sudamericana|sudamericana|recopa|copa america|copa am[eé]rica|world cup|mundial|nations league|eliminatorias|wc qualification|world cup qualification|concacaf champions cup|concacaf champions league|leagues cup|gold cup|copa oro|club world cup|fifa intercontinental cup)\b/i.test(
    lName
  ) && !/\b(ofc|afc cup|asean|cosafa|cecafa|wafcon|u17|u20|u23|women|youth)\b/i.test(`${lName} ${cName}`);
  if (isEliteIntlTournament && (isEliteIntlCountry || !cName)) {
    return false;
  }
  for (const rule of Object.values(SERVER_ALLOWED_PRIME_COUNTRIES)) {
    const countryMatches = rule.countryMatches.some((cm) => {
      if (cName === cm) return true;
      if (cm === "england" && (cName.includes("new") || cName.includes("northern"))) return false;
      return cName === cm;
    });
    if (countryMatches) {
      if (rule.excludedLeaguesPattern && rule.excludedLeaguesPattern.test(lName)) {
        return true;
      }
      if (rule.allowedLeaguesPattern.test(lName)) {
        return false;
      }
      return true;
    }
  }
  if (!cName) {
    if (/\b(betplay|laliga|bundesliga|eredivisie|primeira liga|brasileir[aã]o|liga mx|mls|s[uü]per lig|campeonato uruguayo|liga futve|j1 league)\b/i.test(
      lName
    )) {
      return false;
    }
  }
  return true;
}
function filterActiveUpcomingFixtures(list2, targetDate, clientTz) {
  const now = Date.now();
  const todayLocal = getColombiaDateStr(0, clientTz);
  const isPastDate = targetDate < todayLocal;
  const activeFinishedShorts = isPastDate ? ["AWD", "WO"] : ["FT", "AET", "PEN", "AWD", "WO"];
  return list2.filter((f) => {
    const id = f?.fixture?.id;
    if (id === 991001 || id === 991002 || id === 991003) return false;
    const lName = String(f?.league?.name || "");
    const cName = String(f?.league?.country || "");
    const hName = String(f?.teams?.home?.name || "");
    const aName = String(f?.teams?.away?.name || "");
    if (isServerYouthOrLowTierMatch(lName, cName, hName, aName)) {
      return false;
    }
    const statusShort = String(f.fixture?.status?.short || "").toUpperCase();
    if (activeFinishedShorts.includes(statusShort)) return false;
    const matchTime = f.fixture?.timestamp ? f.fixture.timestamp * 1e3 : new Date(f.fixture?.date || 0).getTime();
    const isLive = ["1H", "2H", "HT", "ET", "1ET", "2ET", "LIVE", "BT", "P", "INT"].includes(statusShort);
    const isOff = ["PST", "CANC", "ABD", "SUSP"].includes(statusShort);
    if (!isPastDate && !isOff && matchTime > 0 && (now - matchTime) / 6e4 >= (isLive ? 240 : 120)) {
      return false;
    }
    if (matchTime > 0) {
      try {
        const localDate = new Intl.DateTimeFormat("en-CA", {
          timeZone: clientTz,
          year: "numeric",
          month: "2-digit",
          day: "2-digit"
        }).format(new Date(matchTime));
        if (localDate !== targetDate) return false;
      } catch {
      }
    }
    if (isPastDate) return true;
    if (isLive || isOff) return true;
    return matchTime > now - 115 * 60 * 1e3;
  });
}
var prematchOddsSavedAt = /* @__PURE__ */ new Map();
async function loadPrematchOdds(targetDate) {
  const key = `soccer_prematch_odds_v1_${targetDate}`;
  const local = getCacheItem(key);
  if (local?.data && Object.keys(local.data).length > 0) return local.data;
  if (!isSupabaseConfigured()) return {};
  try {
    const remote = await getSupabaseKvCache(key);
    if (remote?.data && typeof remote.data === "object") {
      setCacheItem(key, remote.data);
      return remote.data;
    }
  } catch {
  }
  return {};
}
async function savePrematchOdds(targetDate, fixtures) {
  const key = `soccer_prematch_odds_v1_${targetDate}`;
  const fresh = {};
  for (const f of fixtures) {
    if (f?.espnEventId && f.externalOdds && String(f.fixture?.status?.short) === "NS") {
      fresh[String(f.espnEventId)] = f.externalOdds;
    }
  }
  if (Object.keys(fresh).length === 0) return;
  const merged = { ...await loadPrematchOdds(targetDate), ...fresh };
  setCacheItem(key, merged);
  if (isSupabaseConfigured() && Date.now() - (prematchOddsSavedAt.get(key) || 0) > 15 * 60 * 1e3) {
    prematchOddsSavedAt.set(key, Date.now());
    await setSupabaseKvCache(key, merged).catch(() => false);
  }
}
async function restorePrematchOdds(targetDate, fixtures) {
  const odds = await loadPrematchOdds(targetDate);
  for (const f of fixtures) {
    if (!f.externalOdds && f.espnEventId && odds[f.espnEventId]) f.externalOdds = odds[f.espnEventId];
  }
  return fixtures;
}
async function fetchHybridSoccerFixtures(targetDate, clientTz) {
  const [espnFixtures, footballDataFixtures] = await Promise.all([
    fetchEspnSoccerFixtures(targetDate, clientTz),
    fetchFootballDataFixtures(targetDate)
  ]);
  const fixtures = filterActiveUpcomingFixtures(
    mergeProviderFixtures([...espnFixtures, ...footballDataFixtures]),
    targetDate,
    clientTz
  );
  if (targetDate >= getColombiaDateStr(0, clientTz)) await savePrematchOdds(targetDate, fixtures);
  await restorePrematchOdds(targetDate, fixtures);
  fixtures.sort((a, b) => {
    const aLive = ["1H", "2H", "HT", "ET", "1ET", "2ET", "P", "PEN", "LIVE"].includes(
      String(a.fixture?.status?.short || "").toUpperCase()
    );
    const bLive = ["1H", "2H", "HT", "ET", "1ET", "2ET", "P", "PEN", "LIVE"].includes(
      String(b.fixture?.status?.short || "").toUpperCase()
    );
    if (aLive !== bLive) return aLive ? -1 : 1;
    return Number(a.fixture?.timestamp || 0) - Number(b.fixture?.timestamp || 0);
  });
  return fixtures;
}
app.get(["/api/upcoming", "/api/matches"], dataRateLimitMiddleware, async (req, res) => {
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=120");
  const requestedDate = req.query.date || "";
  const clientTz = (req.query.tz || "America/Bogota").trim() || "America/Bogota";
  const query = (req.query.q || "").toLowerCase().trim();
  const force = req.query.force === "true" && isValidAdminPin(extractAdminCredential(req), getAdminConfig());
  const todayLocal = getColombiaDateStr(0, clientTz);
  const targetDate = requestedDate || todayLocal;
  const cacheKey = `upcoming_v15_${targetDate}`;
  const cached = getCacheItem(cacheKey);
  const nowMs = Date.now();
  const hasLiveOrStartedInCache = cached && Array.isArray(cached.data) && cached.data.some((f) => {
    const s = String(f?.fixture?.status?.short || "").toUpperCase();
    if (["1H", "2H", "HT", "ET", "1ET", "2ET", "LIVE", "BT", "P", "PEN", "INT"].includes(s)) return true;
    const mTime = f?.fixture?.timestamp ? f.fixture.timestamp * 1e3 : new Date(f?.fixture?.date || 0).getTime();
    return mTime > 0 && mTime <= nowMs;
  });
  const cacheTTL = targetDate === todayLocal ? hasLiveOrStartedInCache ? 20 * 1e3 : 2 * 60 * 1e3 : 6 * 60 * 60 * 1e3;
  if (cached && Array.isArray(cached.data) && cached.data.length > 0 && !query && !force) {
    const cacheAge = nowMs - cached.timestamp;
    if (cacheAge < cacheTTL) {
      const activeList = filterActiveUpcomingFixtures(cached.data, targetDate, clientTz);
      if (activeList.length > 0) {
        serverCacheHits++;
        return res.json({
          success: true,
          source: "persistent_disk_cache",
          cachedAt: cached.timestamp,
          count: activeList.length,
          fixtures: activeList
        });
      }
    }
  }
  try {
    const resultList = await runSingleFlight(cacheKey, async () => {
      const fixtures = await fetchHybridSoccerFixtures(targetDate, clientTz);
      if (!fixtures.some((f) => f.espnEventId)) return cached?.data?.length ? cached.data : fixtures;
      setCacheItem(cacheKey, fixtures);
      return fixtures;
    });
    if (targetDate === todayLocal && resultList.length >= 2 && lastAutoSealDate !== todayLocal) {
      autoSealDailyParlaysAndSingles(resultList).catch(() => {
      });
    }
    let filtered = resultList;
    if (query) {
      filtered = resultList.filter((f) => {
        const hName = (f.teams?.home?.name || "").toLowerCase();
        const aName = (f.teams?.away?.name || "").toLowerCase();
        const lName = (f.league?.name || "").toLowerCase();
        return hName.includes(query) || aName.includes(query) || lName.includes(query);
      });
    }
    return res.json({
      success: true,
      source: "hybrid_official_coalesced",
      count: filtered.length,
      fixtures: filtered
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (cached && Array.isArray(cached.data) && cached.data.length > 0) {
      return res.json({
        success: true,
        source: "fallback_disk_cache",
        fixtures: cached.data
      });
    }
    return res.json({ success: false, error: msg, fixtures: [] });
  }
});
app.get("/api/finished-today", dataRateLimitMiddleware, async (req, res) => {
  res.setHeader("Cache-Control", "public, s-maxage=120, stale-while-revalidate=240");
  const clientTz = (req.query.tz || "America/Bogota").trim() || "America/Bogota";
  try {
    const targetDate = getColombiaDateStr(0, clientTz);
    const cacheKey = `finished_today_v1_${targetDate}`;
    const cached = getCacheItem(cacheKey);
    if (cached && Date.now() - cached.timestamp < 2 * 60 * 1e3) {
      serverCacheHits++;
      return res.json({ success: true, date: targetDate, fixtures: cached.data });
    }
    const fixtures = await runSingleFlight(cacheKey, async () => {
      const [finished, footballData] = await Promise.all([
        fetchEspnSoccerFixtures(targetDate, clientTz, true),
        fetchFootballDataFixtures(targetDate)
      ]);
      const list2 = mergeProviderFixtures([...finished, ...footballData]).filter(
        (f) => f.espnEventId && ["FT", "AET", "PEN"].includes(String(f.fixture?.status?.short || "").toUpperCase()) && !isServerYouthOrLowTierMatch(
          String(f?.league?.name || ""),
          String(f?.league?.country || ""),
          String(f?.teams?.home?.name || ""),
          String(f?.teams?.away?.name || "")
        )
      );
      await restorePrematchOdds(targetDate, list2);
      setCacheItem(cacheKey, list2);
      return list2;
    });
    return res.json({ success: true, date: targetDate, fixtures });
  } catch (err) {
    return res.json({ success: false, fixtures: [], error: err instanceof Error ? err.message : String(err) });
  }
});
var savedMatchDetails = /* @__PURE__ */ new Set();
app.get("/api/match-center", dataRateLimitMiddleware, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const espnId = String(req.query.espnId || "").trim();
  if (!/^\d{5,12}$/.test(espnId)) return res.status(400).json({ success: false, error: "Partido no v\xE1lido" });
  const cacheKey = `match_detail_v1_${espnId}`;
  const freshFor = { in: 15, pre: 120, post: 600 };
  const reply = (detail) => {
    const seconds = freshFor[detail.center.state];
    res.setHeader("Cache-Control", `public, s-maxage=${seconds}, stale-while-revalidate=${seconds}`);
    return res.json({ success: true, ...detail });
  };
  const cached = getCacheItem(cacheKey);
  if (cached && Date.now() - cached.timestamp < freshFor[cached.data.center.state] * 1e3) {
    serverCacheHits++;
    return reply(cached.data);
  }
  try {
    return reply(await runSingleFlight(cacheKey, async () => {
      const response = await fetchWithStrictTimeout(
        `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${espnId}`,
        { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0" }, timeoutMs: 6e3 }
      );
      if (!response.ok) throw new Error(`ESPN respondi\xF3 ${response.status}`);
      const summary = await response.json();
      const detail = { center: parseMatchCenter(summary), history: parseEspnMatchHistory(summary, espnId) };
      setCacheItem(cacheKey, detail);
      if (detail.center.state === "post" && detail.center.plays.length > 0 && isSupabaseConfigured() && !savedMatchDetails.has(espnId)) {
        savedMatchDetails.add(espnId);
        await setSupabaseKvCache(cacheKey, detail).catch(() => false);
      }
      return detail;
    }));
  } catch (err) {
    const kept = cached?.data || (isSupabaseConfigured() ? (await getSupabaseKvCache(cacheKey).catch(() => null))?.data : void 0);
    if (kept?.center) return res.json({ success: true, ...kept });
    return res.json({ success: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.get("/api/player-season", dataRateLimitMiddleware, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const id = String(req.query.id || "").trim();
  if (!/^\d{1,10}$/.test(id)) return res.status(400).json({ success: false, error: "Jugador no v\xE1lido" });
  const cacheKey = `player_season_v1_${id}`;
  const reply = (rows) => {
    res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=21600");
    return res.json({ success: true, rows });
  };
  const cached = getCacheItem(cacheKey);
  if (cached && Date.now() - cached.timestamp < 6 * 60 * 60 * 1e3) {
    serverCacheHits++;
    return reply(cached.data);
  }
  try {
    return reply(await runSingleFlight(cacheKey, async () => {
      const response = await fetchWithStrictTimeout(
        `https://site.web.api.espn.com/apis/common/v3/sports/soccer/all/athletes/${id}/overview`,
        { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0" }, timeoutMs: 6e3 }
      );
      if (!response.ok) throw new Error(`ESPN respondi\xF3 ${response.status}`);
      const rows = parsePlayerSeason(await response.json());
      setCacheItem(cacheKey, rows);
      return rows;
    }));
  } catch (err) {
    return res.json({ success: false, error: err instanceof Error ? err.message : String(err) });
  }
});
var ledgerSealRateMap = /* @__PURE__ */ new Map();
var ledgerLastSettleAt = 0;
app.post("/api/pick-ledger/seal", dataRateLimitMiddleware, async (req, res) => {
  const session = req.userSession;
  if (!session) return res.status(401).json({ success: false, error: "Sesi\xF3n requerida" });
  if (!isSupabaseConfigured()) return res.json({ success: true, sealed: 0 });
  const uKey = String(session.sub || session.username || "anon");
  const now = Date.now();
  const bucket = ledgerSealRateMap.get(uKey);
  if (bucket && bucket.resetAt > now) {
    if (bucket.count >= 20) return res.status(429).json({ success: false, error: "Demasiados env\xEDos" });
    bucket.count += 1;
  } else {
    ledgerSealRateMap.set(uKey, { count: 1, resetAt: now + 36e5 });
    if (ledgerSealRateMap.size > 2e3) ledgerSealRateMap.clear();
  }
  const raw = Array.isArray(req.body?.picks) ? req.body.picks.slice(0, 60) : [];
  const valid = raw.map((p) => validateLedgerPickShape(p, now)).filter((p) => p !== null);
  const perMatch = /* @__PURE__ */ new Map();
  const accepted = valid.filter((p) => {
    const c = (perMatch.get(p.matchKey) || 0) + 1;
    perMatch.set(p.matchKey, c);
    return c <= (p.sport === "NBA" ? 2 : LEDGER_MAX_SOCCER_PICKS_PER_MATCH);
  });
  const sealed = await sealPickLedgerRows(accepted);
  return res.json({ success: true, sealed });
});
async function settlePickLedgerWithFinished(finishedFixtures, finishedNBAEvents) {
  if (!isSupabaseConfigured()) return;
  if (Date.now() - ledgerLastSettleAt < 10 * 60 * 1e3) return;
  ledgerLastSettleAt = Date.now();
  const pending = await fetchPendingPickLedger();
  if (pending.length === 0) return;
  const finals = /* @__PURE__ */ new Map();
  for (const f of finishedFixtures || []) {
    const id = String(f?.espnEventId || f?.fixture?.id || "");
    if (!id) continue;
    const hs = f?.liveStats?.home;
    const as = f?.liveStats?.away;
    const corners = hs && as ? (hs.corners || 0) + (as.corners || 0) : null;
    const cards = hs && as ? (hs.yellowCards || 0) + (as.yellowCards || 0) + (hs.redCards || 0) + (as.redCards || 0) : null;
    finals.set(`S:${id}`, {
      home: Number(f?.goals?.home ?? 0),
      away: Number(f?.goals?.away ?? 0),
      corners,
      cards
    });
  }
  for (const bev of finishedNBAEvents || []) {
    const comp = bev?.competitions?.[0];
    const competitors = Array.isArray(comp?.competitors) ? comp.competitors : [];
    const h = competitors.find((c) => c.homeAway === "home");
    const a = competitors.find((c) => c.homeAway === "away");
    if (!h || !a || !bev?.id) continue;
    const hp = parseInt(String(h.score ?? ""), 10);
    const ap = parseInt(String(a.score ?? ""), 10);
    if (isNaN(hp) || isNaN(ap) || hp + ap < 100) continue;
    finals.set(`N:${bev.id}`, { home: hp, away: ap, corners: null, cards: null });
  }
  for (const row of pending) {
    const fin = finals.get(row.match_key);
    if (!fin) continue;
    const status = settleLedgerPick(row.market_key, row.line < 0 ? null : Number(row.line), fin);
    if (!status) continue;
    await settlePickLedgerRow(row.id, status, fin);
  }
  purgeOldPickLedgerRows(35).catch(() => {
  });
}
app.post("/api/admin/pick-ledger/purge", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  try {
    const maxDays = Math.max(1, parseInt(String(req.body?.maxDays || "30"), 10) || 30);
    const purged = await purgeOldPickLedgerRows(maxDays);
    return res.json({ success: true, purged });
  } catch {
    return res.status(500).json({ success: false, error: "Error al purgar registros antiguos" });
  }
});
app.get("/api/admin/pick-ledger/stats", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  const cacheKey = "__pick_ledger_stats_v1__";
  const cached = getCacheItem(cacheKey);
  if (cached && Date.now() - cached.timestamp < 5 * 60 * 1e3) {
    return res.json({ success: true, cached: true, ...cached.data });
  }
  try {
    const days = Math.min(120, Math.max(1, parseInt(String(req.query.days || "60"), 10) || 60));
    const rows = await fetchPickLedgerForStats(Date.now() - days * 864e5);
    const primary = rows.filter((r) => r.rank === 1);
    const payload = {
      totalSealed: rows.length,
      pending: rows.filter((r) => r.status === "PENDING").length,
      primaryByMarket: computeLedgerMarketStats(primary),
      allRanksByMarket: computeLedgerMarketStats(rows),
      minSampleForCalibration: 30
    };
    setCacheItem(cacheKey, payload);
    return res.json({ success: true, cached: false, ...payload });
  } catch {
    return res.status(500).json({ success: false, error: "Error al consultar el libro de picks" });
  }
});
var backtestingRateMap = /* @__PURE__ */ new Map();
app.post("/api/backtesting/predictions", dataRateLimitMiddleware, async (req, res) => {
  const session = req.userSession;
  if (!session) return res.status(401).json({ success: false, error: "Sesi\xF3n requerida" });
  if (!isSupabaseConfigured()) return res.json({ success: true, saved: 0 });
  const uKey = String(session.sub || session.username || "anon");
  const now = Date.now();
  const bucket = backtestingRateMap.get(uKey);
  if (bucket && bucket.resetAt > now) {
    if (bucket.count >= 30) return res.status(429).json({ success: false, error: "L\xEDmite de env\xEDos alcanzado" });
    bucket.count += 1;
  } else {
    backtestingRateMap.set(uKey, { count: 1, resetAt: now + 36e5 });
    if (backtestingRateMap.size > 2e3) backtestingRateMap.clear();
  }
  const raw = Array.isArray(req.body?.predictions) ? req.body.predictions.slice(0, 50) : [];
  const valid = raw.map((item) => {
    if (!item || typeof item !== "object") return null;
    const match_id = String(item.match_id || "").trim().slice(0, 64);
    const market = String(item.market || "").trim().slice(0, 48);
    const prob = Number(item.predicted_probability);
    const odd = Number(item.odds_at_pick);
    if (!match_id || !market) return null;
    if (!Number.isFinite(prob) || prob < 0 || prob > 1) return null;
    if (!Number.isFinite(odd) || odd <= 1 || odd > 100) return null;
    return {
      match_id,
      market,
      predicted_probability: Number(prob.toFixed(4)),
      odds_at_pick: Number(odd.toFixed(2)),
      has_real_odds: item.has_real_odds === true,
      model_version: /^[\w.-]{1,32}$/.test(String(item.model_version || "")) ? String(item.model_version) : null
    };
  }).filter((r) => r !== null);
  const saved = await upsertModelPredictions(valid);
  return res.json({ success: true, saved });
});
async function captureSettledClosingOdds(deadlineMs) {
  const queue = await fetchPredictionsWithoutClosing();
  const result = await captureClosingOdds({
    rows: queue.rows,
    normalizeId: normalizeMatchId,
    fetchJson: (url) => fetchWithStrictTimeout(url, { timeoutMs: 3e3 }),
    save: saveMatchClosing,
    deadlineMs
  });
  return { ...result, picksWithoutClosing: queue.total };
}
app.post("/api/admin/backtesting/closing-odds", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  if (!isValidAdminPin(extractAdminCredential(req), getAdminConfig())) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  try {
    const result = await captureSettledClosingOdds(Date.now() + 6e3);
    const { total: remaining } = await fetchPredictionsWithoutClosing(1);
    return res.json({ success: true, ...result, remaining });
  } catch {
    return res.status(500).json({ success: false, error: "Error al consultar cuotas de cierre" });
  }
});
var MARKET_SNAPSHOTS_KEY = "value_odds_market_v1";
var BETPLAY_SNAPSHOTS_KEY = "value_odds_betplay_v1";
async function loadSharedSnapshots(key) {
  const remote = isSupabaseConfigured() ? await getSupabaseKvCache(key) : null;
  return remote?.data ?? getCacheItem(key)?.data ?? {};
}
async function saveSharedSnapshots(key, snapshots) {
  setCacheItem(key, snapshots);
  if (isSupabaseConfigured()) await setSupabaseKvCache(key, snapshots);
}
function describeSource(source) {
  if (!source?.quota) return null;
  const { remaining, used } = source.quota;
  return { remaining, spendableToday: creditsAvailableToday(remaining, used, /* @__PURE__ */ new Date()), pendingLeagues: source.pendingLeagues };
}
async function buildAdminValueOdds() {
  const deadlineMs = Date.now() + 8e3;
  const days = await Promise.all([0, 1, 2].map((offset) => fetchEspnSoccerFixtures(getColombiaDateStr(offset))));
  const byId = /* @__PURE__ */ new Map();
  for (const f of days.flat()) {
    if (!f?.espnEventId || String(f.fixture?.status?.short) !== "NS") continue;
    byId.set(String(f.espnEventId), {
      eventId: String(f.espnEventId),
      espnLeagueId: String(f.espnLeagueId || ""),
      kickoffAt: String(f.fixture.date || ""),
      league: String(f.league?.name || ""),
      home: String(f.teams?.home?.name || ""),
      away: String(f.teams?.away?.name || ""),
      homeLogo: String(f.teams?.home?.logo || ""),
      awayLogo: String(f.teams?.away?.logo || "")
    });
  }
  const fixtures = Array.from(byId.values());
  const apiKey = getSecretKey("ODDS_API_KEY");
  const betplayKey = getSecretKey("ODDSPAPI_KEY");
  const [espn, market, betplay] = await Promise.all([
    buildValueOddsReport({
      fixtures: fixtures.map(({ espnLeagueId: _league, ...fixture }) => fixture),
      fetchJson: (url) => fetchWithStrictTimeout(url, { timeoutMs: 3e3 }),
      deadlineMs
    }),
    apiKey ? loadSharedSnapshots(MARKET_SNAPSHOTS_KEY).then(
      (snapshots) => refreshSnapshots({
        apiKey,
        fixtures,
        snapshots,
        now: Date.now(),
        fetchJson: (url) => fetchWithStrictTimeout(url, { timeoutMs: 4500 })
      })
    ) : null,
    betplayKey ? loadSharedSnapshots(BETPLAY_SNAPSHOTS_KEY).then(
      (snapshots) => refreshBetplay({
        apiKey: betplayKey,
        fixtures,
        snapshots,
        now: Date.now(),
        fetchJson: (url) => fetchWithStrictTimeout(url, { timeoutMs: 4500 })
      })
    ) : null
  ]);
  await Promise.all([
    market?.changed ? saveSharedSnapshots(MARKET_SNAPSHOTS_KEY, market.snapshots) : null,
    betplay?.changed ? saveSharedSnapshots(BETPLAY_SNAPSHOTS_KEY, betplay.snapshots) : null
  ]);
  let matches = espn.matches;
  if (market) matches = addMarketComparisons(matches, fixtures, market.snapshots);
  if (betplay) matches = addBetplayComparisons(matches, fixtures, betplay.snapshots);
  const betplayStatus = describeSource(betplay);
  const hasMoreBetplay = Boolean(betplay?.changed && betplayStatus.pendingLeagues > 0 && betplayStatus.spendableToday >= 2);
  return {
    report: {
      ...espn,
      matches,
      matchesWithBothBooks: matches.length,
      market: describeSource(market),
      betplay: betplayStatus
    },
    complete: espn.matchesChecked > 0 && espn.matchesFailed === 0 && !hasMoreBetplay
  };
}
var VALUE_ODDS_CACHE_KEY = "admin_value_odds_v3";
async function getAdminValueOdds() {
  const cached = getCacheItem(VALUE_ODDS_CACHE_KEY);
  const isFresh = cached && Date.now() - cached.timestamp < 5 * 60 * 1e3;
  const report = isFresh ? cached.data : await runSingleFlight(VALUE_ODDS_CACHE_KEY, async () => {
    const built = await buildAdminValueOdds();
    if (built.complete) setCacheItem(VALUE_ODDS_CACHE_KEY, built.report);
    return built.report;
  });
  return { ...report, matches: report.matches.filter((m) => Date.parse(m.kickoffAt) > Date.now()) };
}
async function requireAdmin(req, res) {
  if (checkAuthLockout(req, res)) return false;
  if (!isValidAdminPin(extractAdminCredential(req), getAdminConfig())) {
    await recordAuthFailure(req);
    res.status(403).json({ success: false, error: "No autorizado" });
    return false;
  }
  clearAuthFailures(req);
  return true;
}
app.get("/api/admin/value-odds", async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  try {
    return res.json({ success: true, ...await getAdminValueOdds() });
  } catch {
    return res.status(500).json({ success: false, error: "Error al comparar cuotas" });
  }
});
var PRACTICE_LOCAL_KEY = "__gmetrics_practice_v1__";
var TODAY_SHOWN_KEY = "__gmetrics_today_shown_v1__";
var localPractice = () => getCacheItem(PRACTICE_LOCAL_KEY)?.data ?? {};
async function loadPractice() {
  const picks = isSupabaseConfigured() ? await listPracticeRows() : Object.values(localPractice());
  return picks.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
async function savePracticeUpdate(pick) {
  if (isSupabaseConfigured()) await updatePracticeRow(pick.id, pick);
  else setCacheItem(PRACTICE_LOCAL_KEY, { ...localPractice(), [pick.id]: pick });
}
async function settlePractice(picks) {
  const scores = /* @__PURE__ */ new Map();
  await Promise.all(
    eventsToSettle(picks, Date.now()).slice(0, 25).map(async (eventId) => {
      try {
        const res = await fetchWithStrictTimeout(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${eventId}`,
          { timeoutMs: 4500 }
        );
        const score = res.ok ? parseFinalScore(await res.json()) : null;
        if (score) scores.set(eventId, score);
      } catch {
      }
    })
  );
  const settled = picks.map((pick) => settlePick(pick, scores));
  for (const [i, pick] of settled.entries()) {
    if (pick !== picks[i]) await savePracticeUpdate(pick);
  }
  return settled;
}
async function practiceResponse() {
  const picks = await settlePractice(await loadPractice());
  return { picks, summary: summarizePractice(picks) };
}
app.get("/api/admin/today", async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const [today, practice] = await Promise.all([
    getAdminValueOdds().then((odds) => {
      const report = buildTodayReport(odds.matches, Date.now());
      setCacheItem(TODAY_SHOWN_KEY, report);
      return { ...report, betplay: odds.betplay };
    }).catch(() => null),
    practiceResponse().catch(() => null)
  ]);
  return res.json({ success: true, today, practice });
});
app.post("/api/admin/practice", async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  try {
    const id = String(req.body?.id || "");
    const report = getCacheItem(TODAY_SHOWN_KEY)?.data ?? buildTodayReport((await getAdminValueOdds()).matches, Date.now());
    const signal = [...report.signals, report.parlay].find((s) => s?.id === id);
    if (!signal || signal.legs.some((leg) => Date.parse(leg.kickoffAt) <= Date.now())) {
      return res.status(409).json({ success: false, error: "Esa se\xF1al ya no est\xE1 disponible. Actualiza la pantalla." });
    }
    const pick = toPracticePick(signal, Date.now());
    if (isSupabaseConfigured()) await insertPracticeRow(id, pick);
    else if (!localPractice()[id]) await savePracticeUpdate(pick);
    return res.json({ success: true, practice: await practiceResponse() });
  } catch {
    return res.status(500).json({ success: false, error: "No se pudo anotar. Int\xE9ntalo de nuevo." });
  }
});
app.delete("/api/admin/practice/:id", async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  try {
    const id = String(req.params.id);
    const pick = (await loadPractice()).find((p) => p.id === id);
    if (pick && !canRemovePick(pick, Date.now())) {
      return res.status(409).json({ success: false, error: "El partido ya empez\xF3: no se puede quitar." });
    }
    if (pick && isSupabaseConfigured()) await deletePracticeRow(id);
    else if (pick) {
      const { [id]: _removed, ...rest } = localPractice();
      setCacheItem(PRACTICE_LOCAL_KEY, rest);
    }
    return res.json({ success: true, practice: await practiceResponse() });
  } catch {
    return res.status(500).json({ success: false, error: "No se pudo quitar. Int\xE9ntalo de nuevo." });
  }
});
app.get("/api/admin/backtesting/summary", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  try {
    const limit = Math.min(500, Math.max(10, parseInt(String(req.query.limit || "100"), 10) || 100));
    const rawStatus = String(req.query.status || "settled").toLowerCase();
    const status = rawStatus === "pending" || rawStatus === "all" ? rawStatus : "settled";
    const [predictions, counts, settled, closingQueue] = await Promise.all([
      fetchRecentModelPredictions(limit, status),
      fetchModelPredictionCounts(),
      fetchSettledPredictionsForReport(),
      fetchPredictionsWithoutClosing(1)
    ]);
    const versionOf = (row) => String(row.model_version || "anterior");
    const versions = Array.from(new Set(settled.rows.map(versionOf))).sort().reverse();
    const version = versions.includes(String(req.query.version)) ? String(req.query.version) : "all";
    const report = buildBacktestReport(
      version === "all" ? settled.rows : settled.rows.filter((row) => versionOf(row) === version)
    );
    return res.json({
      success: true,
      total: counts.total,
      settledTotal: counts.settled,
      pendingTotal: counts.pending,
      status,
      limit,
      migrationPending: settled.migrationPending,
      picksWithoutClosing: closingQueue.total,
      versions,
      version,
      report,
      predictions
    });
  } catch {
    return res.status(500).json({ success: false, error: "Error al calcular m\xE9tricas de backtesting" });
  }
});
app.get("/api/cron/settle-model-predictions", async (req, res) => {
  const cronSecret = (process.env.CRON_SECRET || "").trim();
  const authHeader = String(req.headers.authorization || "").trim();
  const isVercelCron = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);
  const cfg = getAdminConfig();
  const adminCred = extractAdminCredential(req);
  const isAdminAuth = isValidAdminPin(adminCred, cfg);
  const userAgent = String(req.headers["user-agent"] || "").toLowerCase();
  const isVercelHeader = Boolean(
    process.env.VERCEL && !cronSecret && (req.headers["x-vercel-cron"] === "1" || userAgent.startsWith("vercel-cron/"))
  );
  if (!isVercelCron && !isAdminAuth && !isVercelHeader) {
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  if (!isSupabaseConfigured()) {
    return res.json({ success: true, pendingChecked: 0, matchedFinished: 0, settled: 0, skipped: 0 });
  }
  try {
    const [purgedOld, purgedStalePending] = await Promise.all([
      purgeOldModelPredictions(180),
      purgeStalePendingModelPredictions(14)
    ]);
    const pending = await fetchPendingModelPredictions(14);
    if (pending.length === 0) {
      const autoSeal2 = await autoSealDailyParlaysAndSingles().catch(() => ({
        parlaysSealed: 0,
        singlesSealed: 0,
        skipped: true
      }));
      return res.json({
        success: true,
        pendingChecked: 0,
        matchedFinished: 0,
        settled: 0,
        skipped: 0,
        purgedOld,
        purgedStalePending,
        closing: await captureSettledClosingOdds(Date.now() + 5e3),
        autoSeal: autoSeal2
      });
    }
    const datesFor = (rows, maxDates) => {
      const dates = /* @__PURE__ */ new Set();
      for (const row of rows) {
        const createdMs = Date.parse(row.created_at);
        if (!Number.isFinite(createdMs)) continue;
        for (let day = -1; day <= 5; day++) {
          const ms = createdMs + day * 864e5;
          if (ms <= Date.now()) dates.add(new Date(ms).toISOString().slice(0, 10));
        }
      }
      return Array.from(dates).sort((x, y) => y.localeCompare(x)).slice(0, maxDates);
    };
    const isNbaRow = (r) => String(r.market || "").toLowerCase().startsWith("nba_");
    const targetDates = datesFor(pending.filter((r) => !isNbaRow(r)), 15);
    const nbaDates = datesFor(pending.filter(isNbaRow), 8);
    const byNormId = /* @__PURE__ */ new Map();
    const fetchTasks = targetDates.map(async (dStr) => {
      const espnDate = dStr.replace(/-/g, "");
      try {
        const sbRes = await fetchWithStrictTimeout(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${espnDate}&limit=300`,
          { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0" }, timeoutMs: 4500 }
        );
        if (!sbRes.ok) return;
        const sbData = await sbRes.json();
        const evs = Array.isArray(sbData?.events) ? sbData.events : [];
        for (const ev of evs) {
          if (ev?.status?.type?.completed !== true) continue;
          const comp = ev?.competitions?.[0];
          if (!comp) continue;
          const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
          const homeComp = competitors.find((c) => c.homeAway === "home") || competitors[0];
          const awayComp = competitors.find((c) => c.homeAway === "away") || competitors[1];
          if (!homeComp || !awayComp) continue;
          const hName = String(homeComp?.team?.displayName || homeComp?.team?.name || "Local");
          const aName = String(awayComp?.team?.displayName || awayComp?.team?.name || "Visitante");
          const tel = extractEspnScoreboardTelemetry(ev, comp, homeComp, awayComp, hName, aName, 90, true);
          const hs = tel?.liveStats?.home;
          const as = tel?.liveStats?.away;
          const hasCorners = Boolean(hs && as && (hs.corners !== void 0 || as.corners !== void 0));
          const hasCards = Boolean(hs && as && (hs.yellowCards !== void 0 || as.yellowCards !== void 0));
          const normId = normalizeMatchId(String(ev.id || ""));
          if (!normId) continue;
          byNormId.set(normId, {
            rawEventId: String(ev.id || ""),
            homeName: hName,
            awayName: aName,
            homeScore: parseInt(String(homeComp?.score), 10),
            awayScore: parseInt(String(awayComp?.score), 10),
            corners: hasCorners ? (hs.corners || 0) + (as.corners || 0) : null,
            yellowCards: hasCards ? (hs.yellowCards || 0) + (as.yellowCards || 0) : null,
            redCards: hasCards ? (hs.redCards || 0) + (as.redCards || 0) : null,
            wentToExtraTime: /AET|PEN|EXTRA/.test(String(ev?.status?.type?.name || ""))
          });
        }
      } catch {
      }
    });
    if (nbaDates.length > 0) {
      const bballLeagues = ["nba", "mens-college-basketball", "womens-college-basketball", "wnba", "fiba"];
      for (const dStr of nbaDates) {
        const espnDate = dStr.replace(/-/g, "");
        for (const lg of bballLeagues) {
          fetchTasks.push(
            (async () => {
              try {
                const sbRes = await fetchWithStrictTimeout(
                  `https://site.api.espn.com/apis/site/v2/sports/basketball/${lg}/scoreboard?dates=${espnDate}&limit=200`,
                  { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0" }, timeoutMs: 4e3 }
                );
                if (!sbRes.ok) return;
                const sbData = await sbRes.json();
                const evs = Array.isArray(sbData?.events) ? sbData.events : [];
                for (const ev of evs) {
                  if (ev?.status?.type?.completed !== true) continue;
                  const comp = ev?.competitions?.[0];
                  if (!comp) continue;
                  const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
                  const homeComp = competitors.find((c) => c.homeAway === "home") || competitors[0];
                  const awayComp = competitors.find((c) => c.homeAway === "away") || competitors[1];
                  if (!homeComp || !awayComp) continue;
                  const normId = normalizeMatchId(String(ev.id || ""));
                  if (!normId || byNormId.has(normId)) continue;
                  byNormId.set(normId, {
                    homeScore: parseInt(String(homeComp?.score), 10),
                    awayScore: parseInt(String(awayComp?.score), 10)
                  });
                }
              } catch {
              }
            })()
          );
        }
      }
    }
    await Promise.all(fetchTasks);
    const needsTelemetryIds = /* @__PURE__ */ new Set();
    for (const row of pending) {
      const m = String(row.market || "").toLowerCase();
      if (!m.startsWith("corners_") && !m.startsWith("cards_")) continue;
      const nId = normalizeMatchId(row.match_id);
      const fin = byNormId.get(nId);
      if (!fin || !fin.rawEventId) continue;
      if (m.startsWith("corners_") && fin.corners == null || m.startsWith("cards_") && fin.yellowCards == null) {
        needsTelemetryIds.add(nId);
        if (needsTelemetryIds.size >= 20) break;
      }
    }
    if (needsTelemetryIds.size > 0) {
      await Promise.allSettled(
        Array.from(needsTelemetryIds).map(async (nId) => {
          const fin = byNormId.get(nId);
          if (!fin || !fin.rawEventId) return;
          const enriched = await fetchEspnMatchSummaryTelemetry(
            fin.rawEventId,
            fin.homeName || "Local",
            fin.awayName || "Visitante",
            90,
            true,
            { liveStats: void 0, liveEvents: [] }
          );
          const hs = enriched?.liveStats?.home;
          const as = enriched?.liveStats?.away;
          if (hs && as) {
            if (fin.corners == null && (hs.corners !== void 0 || as.corners !== void 0)) {
              fin.corners = (hs.corners || 0) + (as.corners || 0);
            }
            if (fin.yellowCards == null && (hs.yellowCards !== void 0 || as.yellowCards !== void 0)) {
              fin.yellowCards = (hs.yellowCards || 0) + (as.yellowCards || 0);
              fin.redCards = (hs.redCards || 0) + (as.redCards || 0);
            }
          }
        })
      );
    }
    let matchedFinished = 0;
    let skipped = 0;
    const wonIds = [];
    const lostIds = [];
    for (const row of pending) {
      const fin = byNormId.get(normalizeMatchId(row.match_id));
      if (!fin) {
        skipped += 1;
        continue;
      }
      matchedFinished += 1;
      const outcome = evaluateModelPredictionOutcome(row.market, fin);
      if (outcome === null) {
        skipped += 1;
        continue;
      }
      if (outcome === 1) wonIds.push(row.id);
      else lostIds.push(row.id);
    }
    const settled = await updateModelPredictionResultsBatch(wonIds, lostIds);
    const closing = await captureSettledClosingOdds(Date.now() + 5e3);
    const autoSeal = await autoSealDailyParlaysAndSingles().catch(() => ({
      parlaysSealed: 0,
      singlesSealed: 0,
      skipped: true
    }));
    return res.json({
      success: true,
      datesChecked: Array.from(/* @__PURE__ */ new Set([...targetDates, ...nbaDates])),
      pendingChecked: pending.length,
      matchedFinished,
      settled,
      closing,
      skipped,
      purgedOld,
      purgedStalePending,
      autoSeal
    });
  } catch (err) {
    console.error("[Cron settle-model-predictions] error:", err?.message || err);
    return res.status(500).json({ success: false, error: "Error al liquidar predicciones del modelo" });
  }
});
app.get("/api/audit-finished", dataRateLimitMiddleware, async (_req, res) => {
  res.setHeader("Cache-Control", "public, s-maxage=1800, stale-while-revalidate=3600");
  const yesterdayStr = getColombiaDateStr(-1);
  const auditCacheKey = `audit_finished_dia_vencido_v8_${yesterdayStr}`;
  const cachedAudit = getCacheItem(auditCacheKey);
  if (cachedAudit && cachedAudit.data && Array.isArray(cachedAudit.data.fixtures) && cachedAudit.data.fixtures.length > 0 && Date.now() - cachedAudit.timestamp < 30 * 60 * 1e3) {
    settlePickLedgerWithFinished(cachedAudit.data.fixtures, cachedAudit.data.nbaEvents || []).catch(() => {
    });
    return res.json({
      success: true,
      source: "audit_cache_dia_vencido",
      fixtures: cachedAudit.data.fixtures,
      nbaEvents: cachedAudit.data.nbaEvents || []
    });
  }
  try {
    const auditPayload = await runSingleFlight(auditCacheKey, async () => {
      const results = [];
      const nbaFinishedEvents = [];
      const datesToScan = [
        getColombiaDateStr(-1),
        getColombiaDateStr(-2),
        getColombiaDateStr(-3),
        getColombiaDateStr(-4),
        getColombiaDateStr(-5)
      ];
      await Promise.all(datesToScan.map(async (dStr) => {
        const espnDate = dStr.replace(/-/g, "");
        const fetchSoccerDay = async () => {
          try {
            const sbRes = await fetch(
              `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${espnDate}&limit=300`,
              {
                headers: {
                  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0"
                }
              }
            );
            if (sbRes.ok) {
              const sbData = await sbRes.json();
              const events = Array.isArray(sbData?.events) ? sbData.events : [];
              for (const ev of events) {
                const state = String(ev?.status?.type?.state || "").toLowerCase();
                if (wasNotPlayed(ev) || state !== "post" && ev?.status?.type?.completed !== true) continue;
                const comp = ev?.competitions?.[0];
                if (!comp) continue;
                const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
                const homeComp = competitors.find((c) => c.homeAway === "home") || competitors[0];
                const awayComp = competitors.find((c) => c.homeAway === "away") || competitors[1];
                if (!homeComp || !awayComp) continue;
                const homeName = String(homeComp?.team?.displayName || homeComp?.team?.name || "Local");
                const awayName = String(awayComp?.team?.displayName || awayComp?.team?.name || "Visitante");
                const rawUid = String(ev?.uid || "");
                const espnLeagueId = rawUid.match(/~l:(\d+)/)?.[1] || "0";
                const catalogEntry = ESPN_LEAGUE_CATALOG[espnLeagueId];
                const rawCountry = String(comp?.venue?.address?.country || "Internacional");
                const countryTranslated = COUNTRY_TRANSLATION_MAP[rawCountry];
                const resolvedCountry = catalogEntry?.country || countryTranslated?.country || rawCountry || "Internacional";
                const resolvedFlag = catalogEntry?.flag || countryTranslated?.flag || "\u{1F30D}";
                const rawSlug = String(ev?.season?.slug || "Liga Oficial").replace(/-/g, " ");
                const resolvedLeagueName = catalogEntry?.name || String(ev?.league?.name || comp?.league?.name || `Torneo ${resolvedCountry}`);
                const resolvedLeagueId = catalogEntry?.id || parseInt(espnLeagueId, 10) || 10500;
                const combinedCheck = `${resolvedLeagueName} ${rawSlug} ${homeName} ${awayName}`.toLowerCase();
                if (/\b(u-?1[1-6]|sub-?1[1-6]|primavera|premier league 2|youth|juvenil|reservas|reserve)\b/i.test(combinedCheck)) {
                  continue;
                }
                const espnEventId = String(ev.id || "");
                const sbTelemetry = extractEspnScoreboardTelemetry(
                  ev,
                  comp,
                  homeComp,
                  awayComp,
                  homeName,
                  awayName,
                  90,
                  true
                );
                results.push({
                  espnEventId,
                  liveStats: sbTelemetry.liveStats,
                  liveEvents: sbTelemetry.liveEvents,
                  fixture: {
                    id: parseInt(espnEventId || "0", 10) || Math.floor(Math.random() * 9e5 + 1e5),
                    date: ev.date,
                    timestamp: Math.floor(new Date(ev.date).getTime() / 1e3),
                    venue: {
                      name: comp?.venue?.fullName || "Estadio Oficial",
                      city: comp?.venue?.address?.city || resolvedCountry
                    },
                    status: {
                      short: "FT",
                      elapsed: 90
                    }
                  },
                  league: {
                    id: resolvedLeagueId,
                    name: resolvedLeagueName,
                    country: resolvedCountry,
                    flag: resolvedFlag,
                    round: "Jornada Oficial"
                  },
                  teams: {
                    home: {
                      id: parseInt(String(homeComp?.team?.id || "1"), 10) || 1,
                      name: homeName,
                      logo: String(homeComp?.team?.logo || homeComp?.team?.logos?.[0]?.href || "").replace(/^http:\/\//i, "https://")
                    },
                    away: {
                      id: parseInt(String(awayComp?.team?.id || "2"), 10) || 2,
                      name: awayName,
                      logo: String(awayComp?.team?.logo || awayComp?.team?.logos?.[0]?.href || "").replace(/^http:\/\//i, "https://")
                    }
                  },
                  goals: {
                    home: parseInt(String(homeComp?.score || "0"), 10) || 0,
                    away: parseInt(String(awayComp?.score || "0"), 10) || 0
                  }
                });
              }
            }
          } catch {
          }
        };
        const fetchNBADay = async () => {
          try {
            const nbaSnapMap = await loadNBAPreMatchSnapshotsForDate(espnDate);
            const nbaRes = await fetch(
              `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${espnDate}`,
              {
                headers: {
                  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) BasketStats/2.0"
                }
              }
            );
            if (nbaRes.ok) {
              const nbaData = await nbaRes.json();
              const bEvents = Array.isArray(nbaData?.events) ? nbaData.events : [];
              for (const bev of bEvents) {
                const bState = String(bev?.status?.type?.state || "").toLowerCase();
                const bDesc = String(bev?.status?.type?.description || "").toLowerCase();
                if (bState === "post" || bev?.status?.type?.completed === true || bDesc.includes("final")) {
                  bev._sportstatsLeague = { name: "NBA", country: "Estados Unidos" };
                  bev._auditDateStr = dStr;
                  const snap = nbaSnapMap[String(bev?.id || "")];
                  if (snap) {
                    bev._preMatchSnapshot = snap;
                  }
                  nbaFinishedEvents.push(bev);
                }
              }
            }
          } catch {
          }
        };
        await Promise.all([fetchSoccerDay(), fetchNBADay()]);
      }));
      const toEnrich = results.filter((item) => {
        if (!item.espnEventId) return false;
        const cHome = item.liveStats?.home?.corners ?? 0;
        const cAway = item.liveStats?.away?.corners ?? 0;
        return cHome + cAway === 0;
      }).slice(0, 60);
      if (toEnrich.length > 0) {
        await Promise.allSettled(
          toEnrich.map(async (item) => {
            try {
              const enriched = await fetchEspnMatchSummaryTelemetry(
                item.espnEventId,
                item.teams.home.name,
                item.teams.away.name,
                90,
                true,
                { liveStats: item.liveStats, liveEvents: item.liveEvents || [] }
              );
              if (enriched && enriched.liveStats) {
                item.liveStats = enriched.liveStats;
                item.liveEvents = enriched.liveEvents;
              }
            } catch {
            }
          })
        );
      }
      const payload = { fixtures: results, nbaEvents: nbaFinishedEvents };
      if (results.length > 0 || nbaFinishedEvents.length > 0) {
        setCacheItem(auditCacheKey, payload);
        auditPendingParlaysAndSingles(results, nbaFinishedEvents, false).catch(() => {
        });
      }
      return payload;
    });
    if (auditPayload) {
      auditPendingParlaysAndSingles(auditPayload.fixtures || [], auditPayload.nbaEvents || [], false).catch(() => {
      });
      settlePickLedgerWithFinished(auditPayload.fixtures || [], auditPayload.nbaEvents || []).catch(() => {
      });
    }
    return res.json({
      success: true,
      source: "espn_prime_and_secondary_finished_dia_vencido",
      fixtures: auditPayload.fixtures,
      nbaEvents: auditPayload.nbaEvents
    });
  } catch (err) {
    return res.json({
      success: false,
      fixtures: [],
      nbaEvents: [],
      error: err instanceof Error ? err.message : String(err)
    });
  }
});
app.get("/api/live-pulse", dataRateLimitMiddleware, async (req, res) => {
  res.setHeader("Cache-Control", "public, s-maxage=15, stale-while-revalidate=30");
  const requestedDate = req.query.date || "";
  const force = req.query.force === "true" && isValidAdminPin(extractAdminCredential(req), getAdminConfig());
  const todayColombia = getColombiaDateStr(0);
  const targetDate = requestedDate || todayColombia;
  const espnDateStr = targetDate.replace(/-/g, "");
  const pulseCacheKey = `live_pulse_v6_${espnDateStr}`;
  const cachedPulse = getCacheItem(pulseCacheKey);
  if (!force && cachedPulse && Date.now() - cachedPulse.timestamp < 15 * 1e3) {
    serverCacheHits++;
    return res.json({
      success: true,
      source: "hybrid_memory_pulse",
      timestamp: cachedPulse.timestamp,
      deltas: cachedPulse.data
    });
  }
  try {
    const deltas = await runSingleFlight(pulseCacheKey, async () => {
      espnPulseCallsCount++;
      const liveDeltas = [];
      try {
        const espnRes = await fetchWithStrictTimeout(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${espnDateStr}&limit=300`,
          {
            headers: {
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0"
            },
            timeoutMs: 4500
          }
        );
        if (espnRes.ok) {
          const espnData = await espnRes.json();
          const events = Array.isArray(espnData?.events) ? espnData.events : [];
          for (const ev of events) {
            const comp = ev?.competitions?.[0];
            if (!comp) continue;
            const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
            const homeComp = competitors.find((c) => c.homeAway === "home") || competitors[0];
            const awayComp = competitors.find((c) => c.homeAway === "away") || competitors[1];
            if (!homeComp || !awayComp) continue;
            const clockParsed = parseEspnMatchStatusAndClock(ev);
            if (!clockParsed.isLive && !clockParsed.isPost) continue;
            const isLive = clockParsed.isLive;
            const isPost = clockParsed.isPost;
            const isHalfTime = clockParsed.isHalfTime;
            const parsedMin = clockParsed.elapsedMin ?? 45;
            const statusShort = clockParsed.statusShort;
            const homeName = String(homeComp?.team?.displayName || homeComp?.team?.name || "");
            const awayName = String(awayComp?.team?.displayName || awayComp?.team?.name || "");
            const homeScore = parseInt(String(homeComp?.score || "0"), 10) || 0;
            const awayScore = parseInt(String(awayComp?.score || "0"), 10) || 0;
            const espnEventId = String(ev.id || "");
            const hKey = normalizeTeamKey(homeName);
            const aKey = normalizeTeamKey(awayName);
            const sbTelemetry = extractEspnScoreboardTelemetry(
              ev,
              comp,
              homeComp,
              awayComp,
              homeName,
              awayName,
              parsedMin,
              isPost
            );
            const existingDelta = liveDeltas.find((d) => teamsFuzzyMatch(hKey, aKey, d.homeKey, d.awayKey));
            if (existingDelta) {
              existingDelta.espnEventId = espnEventId;
              existingDelta.homeScore = Math.max(existingDelta.homeScore, homeScore);
              existingDelta.awayScore = Math.max(existingDelta.awayScore, awayScore);
              existingDelta.isHalfTime = isHalfTime;
              existingDelta.statusShort = statusShort;
              existingDelta.minute = isHalfTime ? 45 : parsedMin;
              existingDelta.liveStats = sbTelemetry.liveStats;
              existingDelta.liveEvents = sbTelemetry.liveEvents;
            } else {
              liveDeltas.push({
                espnEventId,
                homeKey: hKey,
                awayKey: aKey,
                homeName,
                awayName,
                homeScore,
                awayScore,
                minute: parsedMin,
                isHalfTime,
                statusShort,
                status: isLive ? "IN_PLAY" : "FINISHED",
                liveStats: sbTelemetry.liveStats,
                liveEvents: sbTelemetry.liveEvents
              });
            }
          }
          const activeInPlay = liveDeltas.filter((d) => d.status === "IN_PLAY" && d.espnEventId).slice(0, 25);
          if (activeInPlay.length > 0) {
            await Promise.allSettled(
              activeInPlay.map(async (delta) => {
                const enriched = await fetchEspnMatchSummaryTelemetry(
                  delta.espnEventId,
                  delta.homeName,
                  delta.awayName,
                  delta.minute,
                  false,
                  { liveStats: delta.liveStats, liveEvents: delta.liveEvents || [] }
                );
                delta.liveStats = enriched.liveStats;
                delta.liveEvents = enriched.liveEvents;
                if (enriched.liveRosters) {
                  delta.liveRosters = enriched.liveRosters;
                }
                if (!delta.isHalfTime && Array.isArray(enriched.liveEvents)) {
                  const maxEvMin = enriched.liveEvents.reduce((acc, evItem) => {
                    if (evItem?.type === "PERIOD_HALF" || evItem?.type === "PERIOD_END" || evItem?.type === "PERIOD_START") {
                      return acc;
                    }
                    return Math.max(acc, Number(evItem?.minute || 0));
                  }, 0);
                  if (maxEvMin > delta.minute) {
                    delta.minute = maxEvMin;
                  }
                }
              })
            );
          }
        }
      } catch {
      }
      const upcomingCache = getCacheItem(`upcoming_v10_${targetDate}`);
      if (upcomingCache && Array.isArray(upcomingCache.data)) {
        for (const f of upcomingCache.data) {
          const fId = String(f?.fixture?.id || "");
          const hName = String(f?.teams?.home?.name || "");
          const aName = String(f?.teams?.away?.name || "");
          const hKey = normalizeTeamKey(hName);
          const aKey = normalizeTeamKey(aName);
          const matched = liveDeltas.find(
            (d) => d.id && String(d.id) === fId || d.espnEventId && String(d.espnEventId) === fId || teamsFuzzyMatch(hKey, aKey, d.homeKey, d.awayKey)
          );
          const matchTimestamp = f?.fixture?.timestamp ? f.fixture.timestamp * 1e3 : new Date(f?.fixture?.date || 0).getTime();
          const minsSinceStart = Math.floor((Date.now() - matchTimestamp) / 6e4);
          if (matched) {
            matched.id = fId;
            if (matched.espnEventId) f.espnEventId = matched.espnEventId;
            if (matched.liveStats) f.liveStats = matched.liveStats;
            if (matched.liveEvents) f.liveEvents = matched.liveEvents;
            if (matched.liveRosters) f.liveRosters = matched.liveRosters;
            if (f.goals) {
              f.goals.home = matched.homeScore;
              f.goals.away = matched.awayScore;
            }
            if (f.fixture?.status) {
              f.fixture.status.short = matched.status === "FINISHED" ? "FT" : matched.isHalfTime ? "HT" : matched.statusShort || "2H";
              f.fixture.status.elapsed = matched.minute;
            }
            continue;
          }
          if (minsSinceStart > 115) {
            if (f.fixture?.status) {
              f.fixture.status.short = "FT";
            }
            liveDeltas.push({
              id: fId,
              espnEventId: f.espnEventId,
              homeKey: hKey,
              awayKey: aKey,
              homeName: hName,
              awayName: aName,
              homeScore: Number(f?.goals?.home ?? 0),
              awayScore: Number(f?.goals?.away ?? 0),
              minute: 90,
              isHalfTime: false,
              statusShort: "FT",
              status: "FINISHED"
            });
            continue;
          }
          const statusShort = String(f?.fixture?.status?.short || "").toUpperCase();
          if (["1H", "2H", "HT", "ET", "LIVE", "BT", "P", "INT"].includes(statusShort) && minsSinceStart <= 115) {
            const clockEst = estimateRealisticSoccerClock(
              minsSinceStart,
              statusShort,
              f?.fixture?.status?.elapsed
            );
            const homeScore = Number(f?.goals?.home ?? 0);
            const awayScore = Number(f?.goals?.away ?? 0);
            liveDeltas.push({
              id: fId,
              espnEventId: f.espnEventId,
              homeKey: hKey,
              awayKey: aKey,
              homeName: hName,
              awayName: aName,
              homeScore,
              awayScore,
              minute: clockEst.minute,
              isHalfTime: clockEst.isHalfTime,
              statusShort: clockEst.statusShort,
              status: clockEst.minute >= 90 && minsSinceStart > 108 ? "FINISHED" : "IN_PLAY",
              liveStats: f.liveStats,
              liveEvents: f.liveEvents || [],
              liveRosters: f.liveRosters
            });
          }
        }
      }
      setCacheItem(pulseCacheKey, liveDeltas);
      dispatchLivePushNotifications(liveDeltas).catch((pushErr) => {
        console.warn("[Live-Pulse Push Dispatcher Warning]:", pushErr);
      });
      return liveDeltas;
    });
    return res.json({
      success: true,
      source: "hybrid_live_pulse",
      timestamp: Date.now(),
      deltas
    });
  } catch (err) {
    return res.json({
      success: false,
      timestamp: Date.now(),
      deltas: [],
      error: err instanceof Error ? err.message : String(err)
    });
  }
});
app.get("/api/match-telemetry", dataRateLimitMiddleware, async (req, res) => {
  res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");
  const fixtureId = String(req.query.id || "").trim();
  const espnIdParam = String(req.query.espnId || req.query.eventId || "").trim();
  const dateStr = String(req.query.date || getColombiaDateStr(0)).trim();
  const homeName = String(req.query.home || "").trim();
  const awayName = String(req.query.away || "").trim();
  try {
    let resolvedEspnId = espnIdParam || (/^\d{9,}$/.test(fixtureId) ? fixtureId : "");
    let fallbackTelemetry = {
      liveStats: {
        home: { corners: 0, yellowCards: 0, redCards: 0, shots: 0, shotsOnTarget: 0, possessionPct: 50, foulsCommitted: 0 },
        away: { corners: 0, yellowCards: 0, redCards: 0, shots: 0, shotsOnTarget: 0, possessionPct: 50, foulsCommitted: 0 },
        updatedAt: Date.now()
      },
      liveEvents: []
    };
    let elapsedMin = 45;
    let isFinished = false;
    let isHalfTime = false;
    let statusShort = "2H";
    let homeGoals = void 0;
    let awayGoals = void 0;
    const espnDateStr = dateStr.replace(/-/g, "");
    const hKey = normalizeTeamKey(homeName);
    const aKey = normalizeTeamKey(awayName);
    try {
      const sbRes = await fetchWithStrictTimeout(
        `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${espnDateStr}&limit=300`,
        {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0"
          },
          timeoutMs: 4500
        }
      );
      if (sbRes.ok) {
        const sbData = await sbRes.json();
        const events = Array.isArray(sbData?.events) ? sbData.events : [];
        const matchedEv = events.find((ev) => {
          if (resolvedEspnId && String(ev.id) === resolvedEspnId) return true;
          const comp = ev?.competitions?.[0];
          const competitors = Array.isArray(comp?.competitors) ? comp.competitors : [];
          const hc = competitors.find((c) => c.homeAway === "home") || competitors[0];
          const ac = competitors.find((c) => c.homeAway === "away") || competitors[1];
          return teamsFuzzyMatch(
            hKey,
            aKey,
            normalizeTeamKey(hc?.team?.displayName || hc?.team?.name || ""),
            normalizeTeamKey(ac?.team?.displayName || ac?.team?.name || "")
          );
        });
        if (matchedEv) {
          resolvedEspnId = String(matchedEv.id);
          const comp = matchedEv.competitions?.[0];
          const competitors = Array.isArray(comp?.competitors) ? comp.competitors : [];
          const hc = competitors.find((c) => c.homeAway === "home") || competitors[0];
          const ac = competitors.find((c) => c.homeAway === "away") || competitors[1];
          const clockParsed = parseEspnMatchStatusAndClock(matchedEv);
          isFinished = clockParsed.isPost;
          isHalfTime = clockParsed.isHalfTime;
          statusShort = clockParsed.statusShort;
          elapsedMin = clockParsed.elapsedMin ?? 45;
          if (clockParsed.isLive || clockParsed.isPost) {
            homeGoals = parseInt(String(hc?.score || "0"), 10) || 0;
            awayGoals = parseInt(String(ac?.score || "0"), 10) || 0;
          }
          fallbackTelemetry = extractEspnScoreboardTelemetry(
            matchedEv,
            comp,
            hc,
            ac,
            homeName || String(hc?.team?.displayName || "Local"),
            awayName || String(ac?.team?.displayName || "Visitante"),
            elapsedMin,
            isFinished
          );
        }
      }
    } catch {
    }
    if (resolvedEspnId) {
      const enriched = await fetchEspnMatchSummaryTelemetry(
        resolvedEspnId,
        homeName || "Local",
        awayName || "Visitante",
        elapsedMin,
        isFinished,
        fallbackTelemetry
      );
      if (!isHalfTime && Array.isArray(enriched.liveEvents)) {
        const maxEvMin = enriched.liveEvents.reduce((acc, evItem) => {
          if (evItem?.type === "PERIOD_HALF" || evItem?.type === "PERIOD_END" || evItem?.type === "PERIOD_START") {
            return acc;
          }
          return Math.max(acc, Number(evItem?.minute || 0));
        }, 0);
        if (maxEvMin > elapsedMin) {
          elapsedMin = maxEvMin;
        }
      }
      return res.json({
        success: true,
        found: true,
        espnEventId: resolvedEspnId,
        homeGoals,
        awayGoals,
        minute: isHalfTime ? 45 : elapsedMin,
        isHalfTime,
        statusShort,
        liveStats: enriched.liveStats,
        liveEvents: enriched.liveEvents,
        liveRosters: enriched.liveRosters
      });
    }
    return res.json({ success: true, found: false, message: "El evento no aparece en el scoreboard de ESPN." });
  } catch (err) {
    return res.json({
      success: false,
      error: err instanceof Error ? err.message : String(err)
    });
  }
});
var hydratedNbaSnapDates = /* @__PURE__ */ new Set();
function compactEspnOddsForSnapshot(rawOdds) {
  if (!rawOdds || typeof rawOdds !== "object") return void 0;
  return {
    provider: rawOdds.provider ? { name: rawOdds.provider.name } : void 0,
    details: rawOdds.details,
    spread: rawOdds.spread,
    overUnder: rawOdds.overUnder,
    moneyline: rawOdds.moneyline,
    pointSpread: rawOdds.pointSpread,
    total: rawOdds.total,
    homeTeamOdds: rawOdds.homeTeamOdds ? { moneyLine: rawOdds.homeTeamOdds.moneyLine } : void 0,
    awayTeamOdds: rawOdds.awayTeamOdds ? { moneyLine: rawOdds.awayTeamOdds.moneyLine } : void 0
  };
}
async function loadNBAPreMatchSnapshotsForDate(espnDateStr) {
  const snapKey = `nba_prematch_snap_v1_${espnDateStr}`;
  const mem = getCacheItem(snapKey);
  if (mem && mem.data && typeof mem.data === "object") {
    return mem.data;
  }
  if (!hydratedNbaSnapDates.has(espnDateStr) && isSupabaseConfigured()) {
    hydratedNbaSnapDates.add(espnDateStr);
    try {
      const remote = await getSupabaseKvCache(snapKey);
      if (remote && remote.data && typeof remote.data === "object") {
        setCacheItem(snapKey, remote.data);
        return remote.data;
      }
    } catch {
    }
  }
  return {};
}
async function mergeAndPersistNBAPreMatchSnapshots(espnDateStr, events) {
  if (!Array.isArray(events) || events.length === 0) return;
  const snapKey = `nba_prematch_snap_v1_${espnDateStr}`;
  const snapMap = { ...await loadNBAPreMatchSnapshotsForDate(espnDateStr) };
  let dirty = false;
  for (const ev of events) {
    const eventId = String(ev?.id || "");
    if (!eventId) continue;
    const state = String(ev?.status?.type?.state || "").toLowerCase();
    const comp = ev?.competitions?.[0];
    const homeComp = comp?.competitors?.find((c) => c.homeAway === "home");
    const awayComp = comp?.competitors?.find((c) => c.homeAway === "away");
    const homeRecord = String(homeComp?.records?.find((r) => r.type === "total")?.summary || "");
    const awayRecord = String(awayComp?.records?.find((r) => r.type === "total")?.summary || "");
    const rawOdds = comp?.odds?.[0];
    if (state === "pre") {
      if (!snapMap[eventId]) {
        snapMap[eventId] = {
          eventId,
          capturedAt: Date.now(),
          homeRecord,
          awayRecord,
          odds: compactEspnOddsForSnapshot(rawOdds)
        };
        dirty = true;
      } else if (!snapMap[eventId].odds && rawOdds) {
        snapMap[eventId] = {
          ...snapMap[eventId],
          odds: compactEspnOddsForSnapshot(rawOdds)
        };
        dirty = true;
      }
    }
    if (snapMap[eventId]) {
      ev._preMatchSnapshot = snapMap[eventId];
    }
  }
  if (dirty) {
    setCacheItem(snapKey, snapMap);
    hydratedNbaSnapDates.add(espnDateStr);
    if (isSupabaseConfigured()) {
      setSupabaseKvCache(snapKey, snapMap).catch(() => {
      });
    }
  }
}
app.get("/api/nba/scoreboard", dataRateLimitMiddleware, async (req, res) => {
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=120");
  const dateQuery = req.query.date || "";
  const force = req.query.force === "true" && isValidAdminPin(extractAdminCredential(req), getAdminConfig());
  const todayColombia = getColombiaDateStr(0);
  const targetDate = dateQuery || todayColombia;
  const espnDateStr = targetDate.replace(/-/g, "");
  const cacheKey = `nba_sb_v3_${espnDateStr}`;
  const cached = getCacheItem(cacheKey);
  const hasLiveNbaInCache = cached && Array.isArray(cached.data) && cached.data.some((ev) => String(ev?.status?.type?.state || "").toLowerCase() === "in");
  const cacheTTL = targetDate === todayColombia ? hasLiveNbaInCache ? 25 * 1e3 : 3 * 60 * 1e3 : 24 * 60 * 60 * 1e3;
  if (cached && !force && Date.now() - cached.timestamp < cacheTTL) {
    await mergeAndPersistNBAPreMatchSnapshots(espnDateStr, cached.data);
    return res.json({
      success: true,
      source: "persistent_disk_cache",
      date: targetDate,
      events: cached.data
    });
  }
  try {
    const rawEvents = await runSingleFlight(cacheKey, async () => {
      const endpoints = [
        {
          url: `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${espnDateStr}`,
          league: "NBA",
          country: "Estados Unidos"
        },
        {
          url: `https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?dates=${espnDateStr}&limit=50`,
          league: "NCAA Baloncesto",
          country: "Estados Unidos"
        },
        {
          url: `https://site.api.espn.com/apis/site/v2/sports/basketball/wnba/scoreboard?dates=${espnDateStr}`,
          league: "WNBA",
          country: "Estados Unidos"
        },
        {
          url: `https://site.api.espn.com/apis/site/v2/sports/basketball/fiba/scoreboard?dates=${espnDateStr}`,
          league: "FIBA Internacional",
          country: "Mundial"
        },
        {
          url: `https://site.api.espn.com/apis/site/v2/sports/basketball/womens-college-basketball/scoreboard?dates=${espnDateStr}&limit=50`,
          league: "NCAA Femenil",
          country: "Estados Unidos"
        }
      ];
      const targetRefMs = (/* @__PURE__ */ new Date(`${targetDate}T12:00:00-05:00`)).getTime();
      const responses = await Promise.allSettled(
        endpoints.map(async (ep) => {
          let evs = [];
          try {
            const apiRes = await fetchWithStrictTimeout(ep.url, {
              headers: {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0"
              },
              timeoutMs: 4500
            });
            if (apiRes.ok) {
              const data = await apiRes.json();
              const rawList = Array.isArray(data.events) ? data.events : [];
              evs = rawList.filter((ev) => {
                if (!ev?.date) return false;
                const evMs = new Date(ev.date).getTime();
                if (isNaN(evMs)) return false;
                return Math.abs(evMs - targetRefMs) <= 36 * 60 * 60 * 1e3;
              });
            }
          } catch {
          }
          evs.forEach((ev) => {
            ev._sportstatsLeague = {
              name: ep.league,
              country: ep.country
            };
          });
          return evs;
        })
      );
      const allEvents = [];
      responses.forEach((r) => {
        if (r.status === "fulfilled" && Array.isArray(r.value)) {
          allEvents.push(...r.value);
        }
      });
      if (allEvents.length === 0 && cached) {
        await mergeAndPersistNBAPreMatchSnapshots(espnDateStr, cached.data);
        return cached.data;
      }
      await mergeAndPersistNBAPreMatchSnapshots(espnDateStr, allEvents);
      setCacheItem(cacheKey, allEvents);
      return allEvents;
    });
    return res.json({
      success: true,
      source: "espn_official_coalesced",
      date: targetDate,
      events: rawEvents
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (cached) {
      await mergeAndPersistNBAPreMatchSnapshots(espnDateStr, cached.data);
      return res.json({ success: true, source: "fallback_disk_cache", date: targetDate, events: cached.data });
    }
    return res.json({ success: false, error: msg, events: [] });
  }
});
app.get("/api/fixtures", dataRateLimitMiddleware, async (req, res) => {
  res.setHeader("Cache-Control", "public, s-maxage=120, stale-while-revalidate=300");
  const date = req.query.date || getColombiaDateStr(0);
  const sharedUpcoming = getCacheItem(`upcoming_v8_${date}`);
  if (sharedUpcoming && Array.isArray(sharedUpcoming.data) && sharedUpcoming.data.length > 0) {
    return res.status(200).json({
      success: true,
      source: "persistent_disk_cache",
      fixtures: sharedUpcoming.data
    });
  }
  try {
    const espnFallback = await fetchEspnSoccerFixtures(date, "America/Bogota");
    return res.status(200).json({
      success: true,
      source: "espn_official_coalesced",
      fixtures: espnFallback
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return res.status(200).json({
      success: false,
      error: message,
      fixtures: []
    });
  }
});
app.get("/api/status", dataRateLimitMiddleware, (_req, res) => {
  return res.json({
    success: true,
    status: "ok",
    serverReady: true,
    supabasePersistence: isSupabaseConfigured()
  });
});
app.get("/api/admin/telemetry", dataRateLimitMiddleware, async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  await hydrateTelemetryFromSupabaseIfNeeded();
  const hasFootballData = Boolean(getSecretKey("FOOTBALL_DATA_KEY"));
  const hasOddsApi = Boolean(getSecretKey("ODDS_API_KEY"));
  const hasBallDontLie = Boolean(getSecretKey("BALLDONTLIE_API_KEY"));
  const onlineUsers = getActiveOnlineUsersList();
  const totalRequests = serverCacheHits + serverCacheMisses;
  const cacheHitRatePct = totalRequests > 0 ? Math.round(serverCacheHits / totalRequests * 1e3) / 10 : 100;
  return res.json({
    success: true,
    status: "ok",
    soccerEngine: "ESPN + Football-Data.org",
    espnSoccer: true,
    footballData: hasFootballData,
    footballDataRequestsSinceBoot,
    footballDataCacheHits,
    footballDataLastSuccessAt,
    footballDataCacheTtlHours: 6,
    oddsApi: hasOddsApi,
    ballDontLie: hasBallDontLie,
    cachedEntriesCount: memoryCache.size,
    cacheTtlMinutes: 120,
    scheduleTTLHours: 6,
    onlineNowCount: onlineUsers.length,
    onlineUsers,
    peakOnlineUsers: Math.max(peakOnlineUsers, onlineUsers.length),
    peakOnlineAt,
    serverCacheHits,
    serverCacheMisses,
    cacheHitRatePct,
    espnPulseCallsCount,
    uptimeMinutes: Math.max(1, Math.round(process.uptime() / 60)),
    memoryMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
    serverBootTimeIso,
    bundleVersion: "v3.0-official-soccer-hybrid-6h",
    isVercel: IS_VERCEL2,
    supabasePersistence: isSupabaseConfigured(),
    serverReady: true
  });
});
app.get("/api/nba/summary", dataRateLimitMiddleware, async (req, res) => {
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=180");
  const eventId = sanitizeText(req.query.eventId || req.query.id || "", 32);
  if (!eventId) {
    return res.status(400).json({ success: false, error: "Se requiere eventId de ESPN" });
  }
  const cacheKey = `nba_summary_${eventId}`;
  const cached = getCacheItem(cacheKey);
  const isFinished = cached?.data?.header?.competitions?.[0]?.status?.type?.completed;
  const isLive = cached?.data?.header?.competitions?.[0]?.status?.type?.state === "in";
  const ttl = isFinished ? 24 * 60 * 60 * 1e3 : isLive ? 25 * 1e3 : 5 * 60 * 1e3;
  if (cached && Date.now() - cached.timestamp < ttl) {
    return res.json({ success: true, source: "persistent_disk_cache", data: cached.data });
  }
  try {
    const summary = await runSingleFlight(cacheKey, async () => {
      const url = `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${eventId}`;
      const apiRes = await fetchWithStrictTimeout(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0"
        },
        timeoutMs: 4500
      });
      if (!apiRes.ok) {
        if (cached) return cached.data;
        return null;
      }
      const data = await apiRes.json();
      setCacheItem(cacheKey, data);
      return data;
    });
    if (!summary && cached) {
      return res.json({ success: true, source: "fallback_disk_cache", data: cached.data });
    }
    return res.json({
      success: true,
      source: "espn_official_summary",
      data: summary
    });
  } catch (err) {
    if (cached) return res.json({ success: true, source: "fallback_disk_cache", data: cached.data });
    return res.json({ success: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.get("/api/nba/rosters", dataRateLimitMiddleware, async (req, res) => {
  res.setHeader("Cache-Control", "public, s-maxage=86400, stale-while-revalidate=86400");
  const teamIdParam = sanitizeText(req.query.teamId || req.query.teamIds || "", 64);
  if (!teamIdParam) {
    return res.status(400).json({ success: false, error: "Se requiere teamId o teamIds" });
  }
  const teamIds = teamIdParam.split(",").map((id) => id.trim()).filter(Boolean);
  const results = {};
  try {
    await Promise.all(
      teamIds.map(async (tId) => {
        const cacheKey = `nba_roster_${tId}`;
        const cached = getCacheItem(cacheKey);
        if (cached && Date.now() - cached.timestamp < 2 * 60 * 60 * 1e3) {
          results[tId] = cached.data;
          return;
        }
        try {
          const url = `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/${tId}/roster`;
          const apiRes = await fetchWithStrictTimeout(url, {
            headers: {
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0"
            },
            timeoutMs: 4500
          });
          if (apiRes.ok) {
            const data = await apiRes.json();
            setCacheItem(cacheKey, data);
            results[tId] = data;
          } else if (cached) {
            results[tId] = cached.data;
          }
        } catch {
          if (cached) results[tId] = cached.data;
        }
      })
    );
    return res.json({
      success: true,
      source: "espn_official_rosters",
      rosters: results
    });
  } catch (err) {
    return res.json({ success: false, error: err instanceof Error ? err.message : String(err), rosters: {} });
  }
});
app.get("/api/nba/bdl/*", dataRateLimitMiddleware, async (req, res) => {
  const bdlKey = getSecretKey("BALLDONTLIE_API_KEY");
  const rawSubPath = String(req.params[0] || "teams").replace(/^\/+|\/+$/g, "");
  if (!/^(teams|players|games|stats)(\/[a-zA-Z0-9_-]{1,32})?$/.test(rawSubPath) || rawSubPath.includes("..")) {
    return res.status(400).json({ success: false, error: "Ruta de consulta NBA no permitida." });
  }
  const subPath = rawSubPath;
  const queryStr = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
  if (!bdlKey) {
    return res.json({
      success: false,
      hasKey: false,
      message: "BALLDONTLIE_API_KEY no configurada. Usando base de datos interna y ESPN como refuerzo principal."
    });
  }
  const cacheKey = `bdl_${subPath}_${queryStr}`;
  const cached = getCacheItem(cacheKey);
  if (cached && Date.now() - cached.timestamp < 30 * 60 * 1e3) {
    return res.json({ success: true, source: "persistent_disk_cache", data: cached.data });
  }
  try {
    const targetUrl = `https://api.balldontlie.io/v1/${subPath}${queryStr}`;
    const apiRes = await fetch(targetUrl, {
      headers: {
        Authorization: bdlKey
      }
    });
    if (!apiRes.ok) {
      if (cached) return res.json({ success: true, source: "fallback_disk_cache", data: cached.data });
      return res.status(apiRes.status).json({ success: false, error: "Error consultando proveedor de datos NBA." });
    }
    const data = await apiRes.json();
    setCacheItem(cacheKey, data);
    return res.json({ success: true, source: "balldontlie_live", data });
  } catch {
    if (cached) return res.json({ success: true, source: "fallback_disk_cache", data: cached.data });
    return res.status(500).json({ success: false, error: "Error interno al consultar estad\xEDsticas NBA." });
  }
});
app.get("/api/standings", dataRateLimitMiddleware, async (req, res) => {
  res.setHeader("Cache-Control", "public, s-maxage=21600, stale-while-revalidate=43200");
  const fdKey = getSecretKey("FOOTBALL_DATA_KEY");
  const league = sanitizeText(req.query.league || "PD", 10) || "PD";
  const cacheKey = `standings_${league}`;
  const cached = getCacheItem(cacheKey);
  if (cached && Date.now() - cached.timestamp < 2 * 60 * 60 * 1e3) {
    return res.json({ success: true, source: "persistent_disk_cache", standings: cached.data });
  }
  if (!fdKey) {
    return res.json({ success: false, message: "No Football-Data key configured.", standings: cached?.data || [] });
  }
  try {
    const data = await runSingleFlight(cacheKey, async () => {
      const apiRes = await fetchWithStrictTimeout(`https://api.football-data.org/v4/competitions/${encodeURIComponent(league)}/standings`, {
        headers: {
          "X-Auth-Token": fdKey,
          "User-Agent": "SportStatsPro/3.0 (Zero-Cost Analytics Engine)"
        },
        timeoutMs: 4500
      });
      if (!apiRes.ok) {
        if (cached) return cached.data;
        return [];
      }
      const fetched = await apiRes.json();
      setCacheItem(cacheKey, fetched);
      return fetched;
    });
    return res.json({ success: true, source: "football_data_coalesced", standings: data });
  } catch {
    if (cached) return res.json({ success: true, source: "fallback_disk_cache", standings: cached.data });
    return res.json({ success: false, error: "Error al consultar clasificaciones", standings: [] });
  }
});
var LICENSES_FILE = IS_VERCEL2 ? path2.resolve("/tmp", "licenses_db.json") : path2.resolve(__dirname, "licenses_db.json");
var ADMIN_CONFIG_FILE = IS_VERCEL2 ? path2.resolve("/tmp", "admin_config.json") : path2.resolve(__dirname, "admin_config.json");
var BUNDLED_ADMIN_CONFIG_FILE = path2.resolve(__dirname, "admin_config.json");
var LICENSE_MASTER_SECRET = process.env.LICENSE_MASTER_SECRET || (process.env.SUPABASE_SERVICE_ROLE_KEY ? crypto3.createHash("sha256").update(`${process.env.SUPABASE_SERVICE_ROLE_KEY}::GMETRICS_LICENSE_V5`).digest("hex") : IS_VERCEL2 || process.env.NODE_ENV === "production" ? crypto3.randomBytes(32).toString("hex") : "DEV_ONLY_LOCAL_LICENSE_HMAC_SALT");
var MASTER_RECOVERY_CODE = process.env.ADMIN_MASTER_KEY || (!IS_VERCEL2 && process.env.NODE_ENV !== "production" ? "MASTER-2708" : "");
var memoryAdminConfig = null;
function getAdminConfig() {
  const defaultConfig = {
    adminPin: "",
    // Desactivado: acceso admin exclusivo vía Google OAuth
    adminWhatsApp: process.env.ADMIN_WHATSAPP || "573213902708",
    supportName: "Administrador G METRICS",
    customLogoUrl: "/custom-logo.png",
    colorTheme: "cyan-emerald",
    freeAccessMode: process.env.FREE_ACCESS_MODE === "false" ? false : true
    // Por defecto activo para acceso libre promocional
  };
  if (memoryAdminConfig) {
    return memoryAdminConfig;
  }
  try {
    if (fs2.existsSync(ADMIN_CONFIG_FILE)) {
      const data = JSON.parse(fs2.readFileSync(ADMIN_CONFIG_FILE, "utf8"));
      const resolved = { ...defaultConfig, ...data };
      memoryAdminConfig = resolved;
      return resolved;
    }
    if (fs2.existsSync(BUNDLED_ADMIN_CONFIG_FILE)) {
      const data = JSON.parse(fs2.readFileSync(BUNDLED_ADMIN_CONFIG_FILE, "utf8"));
      const resolved = { ...defaultConfig, ...data };
      memoryAdminConfig = resolved;
      return resolved;
    }
  } catch {
  }
  return defaultConfig;
}
function extractAdminCredential(req, _bodyPinField) {
  const session = req.userSession || extractSessionFromRequest(req);
  if (session && session.role === "admin") {
    return "__VALID_ADMIN_JWT__";
  }
  const authHeader = req.headers["authorization"];
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    const verified = verifySessionJwt(token);
    if (verified && verified.role === "admin") {
      return "__VALID_ADMIN_JWT__";
    }
  }
  return "";
}
function isValidAdminPin(pin, _cfg) {
  return pin === "__VALID_ADMIN_JWT__";
}
app.post("/api/set-secret-key", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, req.body?.adminPin || req.body?.pin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado para modificar claves de servidor" });
  }
  clearAuthFailures(req);
  const { key, footballDataKey, oddsApiKey, ballDontLieKey } = req.body || {};
  try {
    const envPath = path2.resolve(process.cwd(), ".env");
    let envContent = fs2.existsSync(envPath) ? fs2.readFileSync(envPath, "utf8") : "";
    if (footballDataKey && typeof footballDataKey === "string" && footballDataKey.trim()) {
      const clean = sanitizeText(footballDataKey.trim(), 128);
      process.env.FOOTBALL_DATA_KEY = clean;
      if (envContent.includes("FOOTBALL_DATA_KEY=")) {
        envContent = envContent.replace(/FOOTBALL_DATA_KEY=.*/g, `FOOTBALL_DATA_KEY="${clean}"`);
      } else {
        envContent += `
FOOTBALL_DATA_KEY="${clean}"
`;
      }
    }
    if (oddsApiKey && typeof oddsApiKey === "string" && oddsApiKey.trim()) {
      const clean = sanitizeText(oddsApiKey.trim(), 128);
      process.env.ODDS_API_KEY = clean;
      if (envContent.includes("ODDS_API_KEY=")) {
        envContent = envContent.replace(/ODDS_API_KEY=.*/g, `ODDS_API_KEY="${clean}"`);
      } else {
        envContent += `
ODDS_API_KEY="${clean}"
`;
      }
    }
    if (ballDontLieKey && typeof ballDontLieKey === "string" && ballDontLieKey.trim()) {
      const clean = sanitizeText(ballDontLieKey.trim(), 128);
      process.env.BALLDONTLIE_API_KEY = clean;
      if (envContent.includes("BALLDONTLIE_API_KEY=")) {
        envContent = envContent.replace(/BALLDONTLIE_API_KEY=.*/g, `BALLDONTLIE_API_KEY="${clean}"`);
      } else {
        envContent += `
BALLDONTLIE_API_KEY="${clean}"
`;
      }
    }
    fs2.writeFileSync(envPath, envContent, "utf8");
    return res.json({
      success: true,
      message: "Claves configuradas en el servidor de forma 100% segura y privada."
    });
  } catch {
    return res.status(500).json({ success: false, error: "Error interno al guardar configuraci\xF3n" });
  }
});
function saveAdminConfig(cfg) {
  memoryAdminConfig = { ...cfg };
  try {
    fs2.writeFileSync(ADMIN_CONFIG_FILE, JSON.stringify(cfg, null, 2), "utf8");
  } catch (e) {
    console.error("Error saving admin config:", e);
  }
  if (isSupabaseConfigured()) {
    upsertSupabaseAdminConfig(cfg).catch((err) => console.warn("[Supabase Sync Config Error]:", err));
  }
}
function getLicensesDb() {
  try {
    if (fs2.existsSync(LICENSES_FILE)) {
      return JSON.parse(fs2.readFileSync(LICENSES_FILE, "utf8"));
    }
  } catch {
  }
  return [];
}
function saveLicensesDb(list2) {
  try {
    fs2.writeFileSync(LICENSES_FILE, JSON.stringify(list2, null, 2), "utf8");
  } catch (e) {
    console.error("Error saving licenses db:", e);
  }
}
function serverGenerateToken(deviceId, planType, customExpiryMs) {
  const cleanDev = deviceId.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().replace(/^DEV/, "");
  const nowMs = Date.now();
  let expiresAt = null;
  let planTag = "30D";
  let planLabel = "Pase 30 D\xEDas";
  switch (planType) {
    case "24H":
      expiresAt = nowMs + 24 * 60 * 60 * 1e3;
      planTag = "24H";
      planLabel = "Prueba 24 Horas";
      break;
    case "7D":
      expiresAt = nowMs + 7 * 24 * 60 * 60 * 1e3;
      planTag = "7D";
      planLabel = "Pase Semanal (7 D\xEDas)";
      break;
    case "15D":
      expiresAt = nowMs + 15 * 24 * 60 * 60 * 1e3;
      planTag = "15D";
      planLabel = "Pase Quincenal (15 D\xEDas)";
      break;
    case "30D":
      expiresAt = nowMs + 30 * 24 * 60 * 60 * 1e3;
      planTag = "30D";
      planLabel = "Pase Mensual (30 D\xEDas)";
      break;
    case "90D":
      expiresAt = nowMs + 90 * 24 * 60 * 60 * 1e3;
      planTag = "90D";
      planLabel = "Pase Trimestral (90 D\xEDas)";
      break;
    case "PERMANENT":
      expiresAt = null;
      planTag = "VIP";
      planLabel = "Pase Permanente Vitalicio";
      break;
    case "CUSTOM":
      expiresAt = customExpiryMs || nowMs + 30 * 24 * 60 * 60 * 1e3;
      planTag = "CUS";
      const days = Math.max(1, Math.round((expiresAt - nowMs) / (24 * 60 * 60 * 1e3)));
      planLabel = `Pase Personalizado (${days} d\xEDas)`;
      break;
  }
  const expSeconds = expiresAt === null ? 0 : Math.floor(expiresAt / 1e3);
  const expHex = expSeconds.toString(16).toUpperCase().padStart(8, "0");
  const message = `${cleanDev}:${planTag}:${expHex}`;
  const fullHmac = crypto3.createHmac("sha256", LICENSE_MASTER_SECRET).update(message).digest("hex");
  const sig8 = fullHmac.substring(0, 8).toUpperCase();
  const key = `FS-${planTag}-${cleanDev}-${expHex}-${sig8}`;
  return { key, expiresAt, planLabel };
}
app.get("/api/license/config", (req, res) => {
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  const isAuthenticated = pin ? isValidAdminPin(pin, cfg) : false;
  return res.json({
    success: true,
    adminWhatsApp: cfg.adminWhatsApp,
    supportName: cfg.supportName,
    customLogoUrl: cfg.customLogoUrl,
    colorTheme: cfg.colorTheme || "cyan-emerald",
    freeAccessMode: cfg.freeAccessMode !== void 0 ? Boolean(cfg.freeAccessMode) : true,
    isAdminSession: isAuthenticated,
    requiresAuth: true
  });
});
app.post("/api/license/config", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { currentPin, newPin, adminWhatsApp, supportName, customLogoUrl, colorTheme, freeAccessMode } = req.body || {};
  const currentCfg = getAdminConfig();
  const cred = extractAdminCredential(req, currentPin);
  if (!isValidAdminPin(cred, currentCfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "Credenciales de administrador inv\xE1lidas" });
  }
  clearAuthFailures(req);
  if (newPin && String(newPin).trim().length >= 4) {
    currentCfg.adminPin = sanitizeText(String(newPin).trim(), 32);
  }
  if (adminWhatsApp && typeof adminWhatsApp === "string") {
    currentCfg.adminWhatsApp = sanitizePhone(adminWhatsApp);
  }
  if (supportName && typeof supportName === "string") {
    currentCfg.supportName = sanitizeText(supportName, 60);
  }
  if (typeof customLogoUrl === "string" || customLogoUrl === null) {
    currentCfg.customLogoUrl = customLogoUrl ? sanitizeText(customLogoUrl, 200) : void 0;
  }
  if (typeof colorTheme === "string") {
    currentCfg.colorTheme = sanitizeText(colorTheme, 32);
  }
  if (typeof freeAccessMode === "boolean") {
    currentCfg.freeAccessMode = freeAccessMode;
  }
  saveAdminConfig(currentCfg);
  return res.json({
    success: true,
    message: "Configuraci\xF3n actualizada con \xE9xito",
    config: {
      adminPin: currentCfg.adminPin,
      adminWhatsApp: currentCfg.adminWhatsApp,
      supportName: currentCfg.supportName,
      customLogoUrl: currentCfg.customLogoUrl,
      colorTheme: currentCfg.colorTheme,
      freeAccessMode: Boolean(currentCfg.freeAccessMode)
    }
  });
});
app.post("/api/license/generate", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { adminPin, deviceId, clientNote, planType = "30D", customExpiryMs } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, adminPin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "PIN de administrador no v\xE1lido" });
  }
  clearAuthFailures(req);
  if (!deviceId || typeof deviceId !== "string" || deviceId.trim().length < 4) {
    return res.status(400).json({ success: false, error: "C\xF3digo de dispositivo no v\xE1lido" });
  }
  const cleanNote = clientNote ? sanitizeText(String(clientNote), 80) : void 0;
  const { key, expiresAt, planLabel } = serverGenerateToken(deviceId.trim(), planType, customExpiryMs);
  const db = getLicensesDb();
  const record = {
    id: `LIC-${Date.now().toString(36).toUpperCase()}`,
    key,
    deviceId: sanitizeText(deviceId.trim(), 32).toUpperCase(),
    clientNote: cleanNote,
    clientName: cleanNote,
    planType: sanitizeText(planType, 16),
    planLabel,
    createdAt: Date.now(),
    expiresAt,
    lastActiveTimestamp: Date.now(),
    revoked: false
  };
  const filtered = db.filter((item) => item.key !== key);
  filtered.unshift(record);
  saveLicensesDb(filtered);
  if (isSupabaseConfigured()) {
    upsertSupabaseLicense(record).catch((err) => console.warn("[Supabase Sync License Error]:", err));
  }
  const formattedDate = expiresAt ? new Date(expiresAt).toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" }) : "Permanente (Sin Vencimiento)";
  const whatsappReply = `\u{1F525} *G METRICS - Acceso Autorizado*

Hola! Tu acceso al software *G METRICS* ha sido activado con \xE9xito.
\u{1F4CC} *Plan:* ${planLabel}
\u23F3 *Vigencia:* ${formattedDate}
\u{1F511} *Tu Clave de Acceso:*
${key}

*Instrucciones:*
1. Abre la aplicaci\xF3n.
2. Pega tu clave de acceso en la casilla.
3. Presiona "Ingresar a G METRICS". \xA1Listo!`;
  return res.json({
    success: true,
    record,
    whatsappReply
  });
});
app.post("/api/license/heartbeat", (req, res) => {
  const { key, deviceId, username, clientName, deviceInfo } = req.body || {};
  if (!key && !deviceId && !username) {
    return res.json({ success: false, error: "No se enviaron datos de identificaci\xF3n" });
  }
  const db = getLicensesDb();
  const cleanKey = key ? sanitizeText(String(key), 64).toUpperCase() : "";
  const cleanDev = deviceId ? sanitizeText(String(deviceId), 32).toUpperCase() : "";
  let rawIncomingUser = String(username || "");
  if (rawIncomingUser.startsWith("{") || rawIncomingUser.includes('"username"') || rawIncomingUser.includes("admin-owner")) {
    try {
      const parsed = JSON.parse(rawIncomingUser);
      rawIncomingUser = parsed.username || parsed.displayName || parsed.id || "admin";
    } catch {
      const m = rawIncomingUser.match(/"username"\s*:\s*"([^"]+)"/) || rawIncomingUser.match(/"id"\s*:\s*"([^"]+)"/);
      if (m && m[1]) rawIncomingUser = m[1];
    }
  }
  const cleanUsername = rawIncomingUser ? sanitizeText(rawIncomingUser, 40).toLowerCase() : "";
  const cleanClientName = clientName ? sanitizeText(String(clientName), 60) : "";
  const cleanDevInfo = deviceInfo ? sanitizeText(String(deviceInfo), 80) : "";
  recordOnlinePresence({
    username: cleanUsername || cleanClientName || void 0,
    displayName: cleanClientName || cleanUsername || void 0,
    deviceId: cleanDev || void 0,
    deviceInfo: cleanDevInfo || void 0
  });
  const hbSession = extractSessionFromRequest(req);
  if (hbSession?.sub && hbSession.sub !== "admin-owner") {
    touchUserLastActiveIfStale(hbSession.sub, null, Date.now(), hbSession.username || cleanUsername);
  } else if (cleanUsername && cleanUsername !== "admin") {
    touchUserLastActiveIfStale("", null, Date.now(), cleanUsername);
  }
  const found = db.find((item) => item.key === cleanKey || item.deviceId === cleanDev);
  if (found) {
    if (cleanKey && cleanDev && found.deviceId && !found.deviceId.includes("ALL")) {
      const normFoundDev = found.deviceId.replace(/[^A-Z0-9]/g, "").replace(/^DEV/, "");
      const normIncomingDev = cleanDev.replace(/[^A-Z0-9]/g, "").replace(/^DEV/, "");
      if (normFoundDev && normIncomingDev && normFoundDev !== normIncomingDev) {
        return res.json({
          success: false,
          revoked: true,
          deviceMismatch: true,
          error: "Dispositivo no coincide con el titular de la licencia"
        });
      }
    }
    found.lastActiveTimestamp = Date.now();
    if (cleanClientName) {
      found.clientName = cleanClientName;
      if (!found.clientNote) found.clientNote = cleanClientName;
    }
    if (cleanDevInfo) {
      found.deviceInfo = cleanDevInfo;
    }
    saveLicensesDb(db);
    return res.json({
      success: true,
      revoked: found.revoked,
      expiresAt: found.expiresAt,
      isExpired: found.expiresAt ? found.expiresAt < Date.now() : false
    });
  }
  return res.json({ success: true, unregistered: true });
});
app.post("/api/license/validate", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { key, deviceId, clientName, deviceInfo } = req.body || {};
  if (!key || typeof key !== "string") {
    return res.status(400).json({ isValid: false, error: "Clave no proporcionada" });
  }
  const cfg = getAdminConfig();
  if (isValidAdminPin(key, cfg)) {
    clearAuthFailures(req);
    return res.json({
      isValid: true,
      isAdminUnlock: true,
      status: "ACTIVE",
      message: "Acceso de Administrador verificado",
      isPermanent: true,
      isExpired: false,
      expiryTimestamp: null,
      daysRemaining: null,
      planLabel: "Pase Permanente Vitalicio"
    });
  }
  const db = getLicensesDb();
  const cleanKey = sanitizeText(key, 64).toUpperCase();
  const cleanDev = deviceId ? sanitizeText(String(deviceId), 32).toUpperCase() : "";
  let found = db.find((item) => item.key === cleanKey);
  if (found) {
    found.lastActiveTimestamp = Date.now();
    if (clientName && typeof clientName === "string" && clientName.trim()) {
      const cleanName = sanitizeText(clientName, 60);
      found.clientName = cleanName;
      if (!found.clientNote) found.clientNote = cleanName;
    }
    if (deviceInfo && typeof deviceInfo === "string") {
      found.deviceInfo = sanitizeText(deviceInfo, 80);
    }
    saveLicensesDb(db);
    if (found.revoked) {
      return res.json({
        isValid: false,
        status: "REVOKED",
        message: "Esta licencia ha sido revocada o suspendida por el administrador.",
        isPermanent: false,
        isExpired: false,
        expiryTimestamp: found.expiresAt,
        daysRemaining: 0,
        planLabel: found.planLabel
      });
    }
  }
  const parts = cleanKey.split("-");
  if (parts.length !== 5 || parts[0] !== "FS") {
    await recordAuthFailure(req);
    return res.json({
      isValid: false,
      status: "MALFORMED",
      message: "Formato de clave no v\xE1lido."
    });
  }
  const [, planTag, devClean, expHex, givenSig] = parts;
  const message = `${devClean}:${planTag}:${expHex}`;
  const expectedHmac = crypto3.createHmac("sha256", LICENSE_MASTER_SECRET).update(message).digest("hex").substring(0, 8).toUpperCase();
  if (!timingSafeCompare(givenSig, expectedHmac)) {
    await recordAuthFailure(req);
    return res.json({
      isValid: false,
      status: "INVALID_SIGNATURE",
      message: "Firma criptogr\xE1fica inv\xE1lida. La clave no es aut\xE9ntica."
    });
  }
  if (deviceId) {
    const cleanCurrentDev = cleanDev.replace(/[^a-zA-Z0-9]/g, "").replace(/^DEV/, "");
    if (devClean !== "ALL" && devClean !== cleanCurrentDev) {
      return res.json({
        isValid: false,
        status: "INVALID_DEVICE",
        message: "Esta clave fue emitida para otro dispositivo."
      });
    }
  }
  clearAuthFailures(req);
  const expSeconds = parseInt(expHex, 16);
  const isPermanent = expSeconds === 0;
  const nowMs = Date.now();
  const expiryTimestamp = isPermanent ? null : expSeconds * 1e3;
  const isExpired = !isPermanent && expiryTimestamp < nowMs;
  if (!found && !isExpired) {
    const cleanName = clientName ? sanitizeText(String(clientName), 60) : "Cliente Registrado";
    const autoRecord = {
      id: `LIC-${Date.now().toString(36).toUpperCase()}`,
      key: cleanKey,
      deviceId: cleanDev || `DEV-${devClean}`,
      clientNote: cleanName,
      clientName: cleanName,
      planType: planTag,
      planLabel: isPermanent ? "Pase Permanente Vitalicio" : `Pase ${planTag}`,
      createdAt: Date.now(),
      expiresAt: expiryTimestamp,
      lastActiveTimestamp: Date.now(),
      deviceInfo: typeof deviceInfo === "string" ? sanitizeText(deviceInfo, 80) : void 0,
      revoked: false
    };
    db.unshift(autoRecord);
    saveLicensesDb(db);
    found = autoRecord;
  }
  return res.json({
    isValid: !isExpired,
    status: isExpired ? "EXPIRED" : "ACTIVE",
    message: isExpired ? "Licencia expirada" : "Licencia activa",
    isPermanent,
    isExpired,
    expiryTimestamp,
    daysRemaining: expiryTimestamp ? Math.max(0, Math.ceil((expiryTimestamp - nowMs) / (24 * 60 * 60 * 1e3))) : null,
    planLabel: found?.planLabel || "Pase Activo",
    clientName: found?.clientName || found?.clientNote
  });
});
app.get("/api/license/list", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  const list2 = getLicensesDb();
  const nowMs = Date.now();
  const enriched = list2.map((item) => {
    const isOnline = item.lastActiveTimestamp ? nowMs - item.lastActiveTimestamp < 3 * 60 * 1e3 : false;
    const daysRemaining = item.expiresAt ? Math.max(0, Math.ceil((item.expiresAt - nowMs) / (24 * 60 * 60 * 1e3))) : null;
    const isExpired = item.expiresAt ? item.expiresAt < nowMs : false;
    return {
      ...item,
      isOnline,
      daysRemaining,
      isExpired
    };
  });
  return res.json({
    success: true,
    licenses: enriched,
    currentPin: cfg.adminPin
  });
});
app.post("/api/license/renew", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { adminPin, key, deviceId, addDays = 30 } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, adminPin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "PIN de administrador no v\xE1lido" });
  }
  clearAuthFailures(req);
  const db = getLicensesDb();
  const cleanKey = key ? sanitizeText(String(key), 64).toUpperCase() : "";
  const cleanDev = deviceId ? sanitizeText(String(deviceId), 32).toUpperCase() : "";
  const record = db.find((item) => item.key === cleanKey || item.deviceId === cleanDev);
  if (!record) {
    return res.status(404).json({ success: false, error: "No se encontr\xF3 el registro de la licencia" });
  }
  const nowMs = Date.now();
  const daysToAddMs = Number(addDays) * 24 * 60 * 60 * 1e3;
  if (!record.expiresAt || record.expiresAt < nowMs) {
    record.expiresAt = nowMs + daysToAddMs;
  } else {
    record.expiresAt += daysToAddMs;
  }
  record.revoked = false;
  record.planLabel = `Extensi\xF3n +${addDays} D\xEDas`;
  saveLicensesDb(db);
  const formattedDate = new Date(record.expiresAt).toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" });
  return res.json({
    success: true,
    message: `Acceso renovado exitosamente por +${addDays} d\xEDas (Nuevo vencimiento: ${formattedDate})`,
    record
  });
});
app.post("/api/license/recover", async (_req, res) => {
  return res.status(410).json({
    success: false,
    error: "La recuperaci\xF3n por PIN o clave maestra ha sido eliminada por seguridad. Inicia sesi\xF3n con tu cuenta de Google de administrador."
  });
});
app.get("/api/admin/supabase-status", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  const isConfigured = isSupabaseConfigured();
  const rawUrl = process.env.SUPABASE_URL || "";
  const maskedUrl = rawUrl ? rawUrl.replace(/^https?:\/\//, "").split(".")[0] + ".supabase.co" : null;
  return res.json({
    success: true,
    configured: isConfigured,
    supabaseProject: maskedUrl,
    sqlSchema: SUPABASE_SQL_SCHEMA
  });
});
app.post("/api/license/revoke", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { adminPin, key, revoke = true } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, adminPin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  const db = getLicensesDb();
  let updated = false;
  const modified = db.map((item) => {
    if (item.key === key) {
      item.revoked = !!revoke;
      updated = true;
    }
    return item;
  });
  if (updated) {
    saveLicensesDb(modified);
    if (isSupabaseConfigured()) {
      updateSupabaseLicenseStatus(key, !!revoke).catch((err) => console.warn("[Supabase Sync Revoke Error]:", err));
    }
  }
  return res.json({ success: true, message: revoke ? "Licencia revocada" : "Licencia reactivada", updated });
});
app.post("/api/admin/logo", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { adminPin, imageData, pwa512, pwa192, pwaMaskable } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, adminPin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "PIN de administrador no v\xE1lido" });
  }
  clearAuthFailures(req);
  if (!imageData || typeof imageData !== "string" || !imageData.startsWith("data:image/")) {
    return res.status(400).json({ success: false, error: "Formato de imagen inv\xE1lido" });
  }
  const saveBase64File = (dataUrl, targetFile) => {
    const m = dataUrl.match(/^data:([A-Za-z-+/]+);base64,(.+)$/);
    if (m && m.length === 3) {
      const buf = Buffer.from(m[2], "base64");
      fs2.writeFileSync(path2.resolve(__dirname, "public", targetFile), buf);
    }
  };
  try {
    const matches = imageData.match(/^data:([A-Za-z-+/]+);base64,(.+)$/);
    if (!matches || matches.length !== 3) {
      return res.status(400).json({ success: false, error: "Datos de imagen corruptos" });
    }
    const ext = matches[1].includes("jpeg") || matches[1].includes("jpg") ? "jpg" : "png";
    const filename = `custom-logo.${ext}`;
    saveBase64File(imageData, filename);
    saveBase64File(pwa512 || imageData, "pwa-512x512.png");
    saveBase64File(pwa192 || imageData, "pwa-192x192.png");
    saveBase64File(pwa192 || imageData, "apple-touch-icon.png");
    saveBase64File(pwaMaskable || pwa512 || imageData, "pwa-maskable-512x512.png");
    const logoUrl = `/${filename}?t=${Date.now()}`;
    cfg.customLogoUrl = logoUrl;
    saveAdminConfig(cfg);
    return res.json({ success: true, logoUrl, message: "Logo e icono m\xF3vil de Chrome/iPhone actualizados con \xE9xito" });
  } catch {
    return res.status(500).json({ success: false, error: "Error al procesar y guardar la imagen" });
  }
});
app.delete("/api/admin/logo", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req, req.body?.adminPin);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  try {
    cfg.customLogoUrl = void 0;
    saveAdminConfig(cfg);
    ["custom-logo.png", "custom-logo.jpg"].forEach((f) => {
      const p = path2.resolve(__dirname, "public", f);
      if (fs2.existsSync(p)) {
        try {
          fs2.unlinkSync(p);
        } catch {
        }
      }
    });
    return res.json({ success: true, message: "Logo restaurado al predeterminado" });
  } catch {
    return res.status(500).json({ success: false, error: "Error al restaurar logo" });
  }
});
app.post("/api/auth/login", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  try {
    const { username, pin, deviceId, deviceName } = req.body || {};
    const cfg = getAdminConfig();
    const isFreeMode = cfg.freeAccessMode !== void 0 ? Boolean(cfg.freeAccessMode) : true;
    const result = await loginAppUser(username, pin, deviceId, deviceName, isFreeMode);
    if (!result.success && (result.code === "INVALID_PIN" || result.code === "USER_NOT_FOUND")) {
      await recordAuthFailure(req);
    } else if (result.success) {
      clearAuthFailures(req);
      if (result.sessionToken) {
        setSecureSessionCookie(res, result.sessionToken, req);
      }
      recordOnlinePresence({
        username: String(username || "").toLowerCase(),
        displayName: result.user?.displayName || String(username || ""),
        deviceId: String(deviceId || ""),
        deviceInfo: String(deviceName || "")
      });
    }
    return res.json(result);
  } catch {
    return res.status(500).json({ success: false, message: "Error interno en inicio de sesi\xF3n" });
  }
});
app.post("/api/auth/register-request", dataRateLimitMiddleware, async (req, res) => {
  try {
    const { username, pin, displayName, whatsapp, deviceId, deviceName } = req.body || {};
    const result = await registerAppUserRequest(username, pin, displayName, whatsapp, deviceId, deviceName);
    return res.json(result);
  } catch {
    return res.status(500).json({ success: false, message: "Error al procesar solicitud" });
  }
});
app.get("/api/auth/session", async (req, res) => {
  const session = extractSessionFromRequest(req);
  if (!session) {
    return res.json({
      success: true,
      authenticated: false,
      isVip: false,
      user: null
    });
  }
  let latestExpiresAt = session.expiresAt;
  let latestRole = session.role;
  let latestUsername = session.username;
  let latestDisplayName = void 0;
  let isSuspended = false;
  let inactivePurged = false;
  const cfg = getAdminConfig();
  const isFreePromoActive = cfg.freeAccessMode !== void 0 ? Boolean(cfg.freeAccessMode) : true;
  if (isSupabaseConfigured() && session.sub && session.sub !== "admin-owner") {
    try {
      const client = getSupabaseClient();
      if (client) {
        const { data: dbUser } = await client.from("sportstats_users").select("expires_at, role, status, username, display_name, last_active_at, created_at, plan_type").eq("id", session.sub).maybeSingle();
        if (!dbUser) {
          isSuspended = true;
        } else if (dbUser.status === "suspended" || dbUser.status === "deleted") {
          isSuspended = true;
        } else {
          const nowMs = Date.now();
          const graceEpochMs = await getInactivityGraceEpochMs();
          if (isUserInactiveExpired(dbUser, nowMs, graceEpochMs, isFreePromoActive)) {
            await purgeInactiveUserById(session.sub, dbUser.username || session.username);
            activeOnlineSessions.forEach((entry, key) => {
              if (dbUser.username && entry.username.toLowerCase() === String(dbUser.username).toLowerCase() || session.deviceId && entry.deviceId.toUpperCase() === session.deviceId.toUpperCase()) {
                activeOnlineSessions.delete(key);
              }
            });
            inactivePurged = true;
          } else {
            latestExpiresAt = dbUser.expires_at ? Number(dbUser.expires_at) : null;
            latestRole = dbUser.role || session.role;
            if (dbUser.username) latestUsername = dbUser.username;
            if (dbUser.display_name) latestDisplayName = dbUser.display_name;
            touchUserLastActiveIfStale(session.sub, dbUser.last_active_at, nowMs);
          }
        }
      }
    } catch (err) {
      console.warn("[Session Sync Warning]: Fallback a claims de JWT por error de BD:", err);
    }
  }
  if (inactivePurged || isSuspended) {
    clearSecureSessionCookie(res);
    return res.json({
      success: true,
      authenticated: false,
      isVip: false,
      user: null,
      code: inactivePurged ? "INACTIVE_EXPIRED" : "ACCOUNT_REMOVED",
      message: inactivePurged ? "Tu cuenta fue eliminada autom\xE1ticamente por m\xE1s de 30 d\xEDas sin conexi\xF3n. Por favor reg\xEDstrate nuevamente." : "Cuenta suspendida o eliminada"
    });
  }
  const isVip = Boolean(
    latestRole === "admin" || latestExpiresAt !== null && latestExpiresAt !== void 0 && Number(latestExpiresAt) > Date.now() || isFreePromoActive && (session.authProvider === "google" || latestRole === "client")
  );
  if (latestExpiresAt !== session.expiresAt || latestRole !== session.role) {
    const refreshedJwt = createSessionJwt({
      userId: session.sub,
      username: latestUsername,
      role: latestRole,
      deviceId: session.deviceId,
      isVip,
      expiresAt: latestExpiresAt,
      ttlDays: 30
    });
    setSecureSessionCookie(res, refreshedJwt, req);
  }
  return res.json({
    success: true,
    authenticated: true,
    isVip,
    freeAccessMode: isFreePromoActive,
    user: {
      id: session.sub,
      username: latestUsername,
      displayName: latestDisplayName || latestUsername,
      role: latestRole,
      deviceId: session.deviceId,
      isVip,
      expiresAt: latestExpiresAt ?? null
    }
  });
});
app.post("/api/auth/logout", (_req, res) => {
  clearSecureSessionCookie(res);
  return res.json({ success: true, message: "Sesi\xF3n cerrada exitosamente." });
});
app.get("/api/auth/config", (req, res) => {
  return res.json({
    success: true,
    supabaseUrl: process.env.SUPABASE_URL || null,
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || null
  });
});
app.post("/api/auth/google", async (req, res) => {
  try {
    const { email, displayName, deviceId, deviceName, fingerprint, accessToken, providerToken, customUsername, customPin } = req.body || {};
    const clientIp = getClientIp(req);
    const subnetHash = calculateSubnetHash(clientIp);
    const cfg = getAdminConfig();
    const isFreeMode = cfg.freeAccessMode !== void 0 ? Boolean(cfg.freeAccessMode) : true;
    const result = await loginOrRegisterGoogleUser(
      email,
      displayName,
      deviceId,
      deviceName,
      fingerprint,
      accessToken,
      providerToken,
      subnetHash,
      isFreeMode,
      customUsername,
      customPin
    );
    if (result.success && result.user) {
      if (result.sessionToken) {
        setSecureSessionCookie(res, result.sessionToken, req);
      }
      recordOnlinePresence({
        username: String(result.user.username || result.user.email || "").toLowerCase(),
        displayName: result.user.displayName || String(result.user.email || ""),
        deviceId: String(deviceId || ""),
        deviceInfo: String(deviceName || "")
      });
    }
    return res.json(result);
  } catch {
    return res.status(500).json({ success: false, message: "Error al procesar autenticaci\xF3n con Google" });
  }
});
app.post("/api/user/redeem-code", async (req, res) => {
  try {
    const session = req.userSession || extractSessionFromRequest(req);
    if (!session || !session.username) {
      return res.status(401).json({ success: false, message: "Debes iniciar sesi\xF3n para canjear un c\xF3digo." });
    }
    const { code, userIdentifier } = req.body || {};
    const targetUser = session.role === "admin" && userIdentifier ? String(userIdentifier) : session.username;
    const result = await redeemActivationCode(code, targetUser);
    if (result.success && result.user) {
      const cleanDev = sanitizeText(String(result.user.boundDeviceId || req.headers["x-device-id"] || ""), 48).toUpperCase();
      const updatedJwt = createSessionJwt({
        userId: result.user.id || "client",
        username: result.user.username || "user",
        role: result.user.role === "admin" ? "admin" : "client",
        deviceId: cleanDev,
        isVip: true,
        expiresAt: result.user.expiresAt,
        ttlDays: 30
      });
      setSecureSessionCookie(res, updatedJwt, req);
      result.sessionToken = updatedJwt;
    }
    return res.json(result);
  } catch {
    return res.status(500).json({ success: false, message: "Error al canjear c\xF3digo" });
  }
});
app.post("/api/user/feedback-bonus", async (req, res) => {
  try {
    const session = req.userSession || extractSessionFromRequest(req);
    if (!session || !session.username) {
      return res.status(401).json({ success: false, message: "Debes iniciar sesi\xF3n para reclamar el bono." });
    }
    const result = await claimFeedbackBonus(session.username);
    return res.json(result);
  } catch {
    return res.status(500).json({ success: false, message: "Error al aplicar bono de feedback" });
  }
});
app.post("/api/admin/codes/generate", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  try {
    const { days = 30 } = req.body || {};
    const result = await adminGenerateActivationCode(Number(days) || 30);
    return res.json(result);
  } catch {
    return res.status(500).json({ success: false, error: "Error al generar c\xF3digo de activaci\xF3n" });
  }
});
app.get("/api/admin/codes/list", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  try {
    const codes = await adminListActivationCodes();
    return res.json({ success: true, codes });
  } catch {
    return res.status(500).json({ success: false, error: "Error al listar c\xF3digos de activaci\xF3n" });
  }
});
app.get("/api/admin/users/list", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  try {
    const isFreeMode = cfg.freeAccessMode !== void 0 ? Boolean(cfg.freeAccessMode) : true;
    const sweep = await sweepInactiveAppUsers({ freeAccessMode: isFreeMode });
    if (sweep.purgedUsernames.length > 0) {
      const purgedSet = new Set(sweep.purgedUsernames);
      activeOnlineSessions.forEach((entry, key) => {
        if (purgedSet.has(entry.username.toLowerCase())) {
          activeOnlineSessions.delete(key);
        }
      });
    }
    const users = await adminListAppUsers();
    const onlineList = getActiveOnlineUsersList();
    const enrichedUsers = users.map((u) => {
      const uname = String(u.username || "").toLowerCase().trim();
      const devId = String(u.boundDeviceId || "").toUpperCase().trim();
      const onlineMatch = onlineList.find(
        (o) => uname && o.username.toLowerCase() === uname || devId && o.deviceId.toUpperCase() === devId
      );
      if (onlineMatch && (!u.lastActiveAt || onlineMatch.lastSeenAt > u.lastActiveAt)) {
        return {
          ...u,
          lastActiveAt: onlineMatch.lastSeenAt
        };
      }
      return u;
    });
    return res.json({ success: true, users: enrichedUsers });
  } catch {
    return res.status(500).json({ success: false, error: "Error al consultar listado de usuarios" });
  }
});
app.post("/api/admin/users/reset-device", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { pin, userId, username } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, pin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  if (!userId && !username) {
    return res.status(400).json({ success: false, error: "ID o nombre de usuario requerido" });
  }
  const ok = await adminResetAppUserDevice(
    sanitizeText(String(userId || ""), 64),
    username ? sanitizeText(String(username), 40) : void 0
  );
  return res.json({
    success: ok,
    message: ok ? "Dispositivo desvinculado con \xE9xito. El usuario ahora puede ingresar desde su nuevo equipo." : "No se pudo desvincular el dispositivo."
  });
});
app.post("/api/admin/users/renew", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { pin, userId, username, addDays = 30, mode = "SET" } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, pin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  if (!userId && !username) {
    return res.status(400).json({ success: false, error: "ID o nombre de usuario requerido" });
  }
  const ok = await adminRenewAppUser(
    sanitizeText(String(userId || ""), 64),
    Number(addDays),
    username ? sanitizeText(String(username), 40) : void 0,
    mode === "ADD" ? "ADD" : "SET"
  );
  return res.json({
    success: ok,
    message: ok ? mode === "ADD" ? `Suscripci\xF3n extendida +${addDays} d\xEDas` : `D\xEDas del usuario fijados a ${addDays} d\xEDas` : "Error al actualizar d\xEDas"
  });
});
app.post("/api/admin/users/toggle-status", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { pin, userId, username, status } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, pin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  const ok = await adminToggleAppUserStatus(
    sanitizeText(String(userId || ""), 64),
    status === "suspended" ? "suspended" : "active",
    username ? sanitizeText(String(username), 40) : void 0
  );
  return res.json({ success: ok, message: ok ? "Estado actualizado" : "Error al cambiar estado" });
});
app.post("/api/admin/users/upsert", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { pin, user } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, pin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  const ok = await adminUpsertAppUser(user);
  return res.json({ success: ok, message: ok ? "Usuario guardado" : "Error al guardar usuario" });
});
app.post("/api/admin/users/delete", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { pin, userId, username } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, pin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  if (!userId && !username) {
    return res.status(400).json({ success: false, error: "ID o nombre de usuario requerido" });
  }
  const cleanId = sanitizeText(String(userId || ""), 64);
  const cleanUser = username ? sanitizeText(String(username), 40).toLowerCase().trim() : void 0;
  const ok = await adminDeleteAppUser(cleanId, cleanUser);
  activeOnlineSessions.forEach((entry, key) => {
    if (cleanUser && entry.username.toLowerCase() === cleanUser || cleanId && (entry.username.toLowerCase() === cleanId.toLowerCase() || entry.deviceId.toUpperCase() === cleanId.toUpperCase())) {
      activeOnlineSessions.delete(key);
    }
  });
  return res.json({
    success: ok,
    message: ok ? "Usuario eliminado permanentemente" : "No se pudo eliminar el usuario"
  });
});
app.get("/api/cron/cleanup-inactive-users", async (req, res) => {
  const cronSecret = (process.env.CRON_SECRET || "").trim();
  const authHeader = String(req.headers.authorization || "").trim();
  const isVercelCron = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);
  const cfg = getAdminConfig();
  const adminCred = extractAdminCredential(req);
  const isAdminAuth = isValidAdminPin(adminCred, cfg);
  const isVercelHeader = Boolean(process.env.VERCEL && req.headers["x-vercel-cron"] === "1" && !cronSecret);
  if (!isVercelCron && !isAdminAuth && !isVercelHeader) {
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  try {
    const isFreeMode = cfg.freeAccessMode !== void 0 ? Boolean(cfg.freeAccessMode) : true;
    const result = await sweepInactiveAppUsers({ force: true, freeAccessMode: isFreeMode });
    if (result.purgedUsernames.length > 0) {
      const purgedSet = new Set(result.purgedUsernames);
      activeOnlineSessions.forEach((entry, key) => {
        if (purgedSet.has(entry.username.toLowerCase())) {
          activeOnlineSessions.delete(key);
        }
      });
    }
    return res.json({
      success: true,
      purgedCount: result.purgedCount,
      graceEpochIso: new Date(result.graceEpochMs).toISOString(),
      skipped: Boolean(result.skipped)
    });
  } catch {
    return res.status(500).json({ success: false, error: "Error al ejecutar limpieza de inactivos" });
  }
});
var ADMIN_MONTHLY_PARLAYS_CACHE_KEY = "__admin_monthly_parlays_v2__";
function getColombiaCurrentMonthKey() {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Bogota",
      year: "numeric",
      month: "2-digit"
    }).formatToParts(/* @__PURE__ */ new Date());
    const y = parts.find((p) => p.type === "year")?.value || "2026";
    const m = parts.find((p) => p.type === "month")?.value || "01";
    return `${y}-${m}`;
  } catch {
    return (/* @__PURE__ */ new Date()).toISOString().slice(0, 7);
  }
}
async function loadAndPruneMonthlyParlayLedger() {
  const currentMonth = getColombiaCurrentMonthKey();
  const now = Date.now();
  let ledger = {
    monthKey: currentMonth,
    updatedAt: now,
    records: []
  };
  const cached = getCacheItem(ADMIN_MONTHLY_PARLAYS_CACHE_KEY);
  if (cached && cached.data && typeof cached.data === "object") {
    ledger = cached.data;
  } else if (isSupabaseConfigured()) {
    const remote = await getSupabaseKvCache(ADMIN_MONTHLY_PARLAYS_CACHE_KEY);
    if (remote && remote.data && typeof remote.data === "object") {
      ledger = remote.data;
    }
  }
  if (ledger.monthKey !== currentMonth || !Array.isArray(ledger.records)) {
    ledger = {
      monthKey: currentMonth,
      updatedAt: now,
      records: []
    };
    setCacheItem(ADMIN_MONTHLY_PARLAYS_CACHE_KEY, ledger);
    if (isSupabaseConfigured()) {
      setSupabaseKvCache(ADMIN_MONTHLY_PARLAYS_CACHE_KEY, ledger).catch(() => {
      });
    }
  } else {
    const cleanRecords = ledger.records.filter((r) => r && typeof r === "object" && r.id && String(r.d || "").startsWith(currentMonth)).slice(0, 120);
    if (cleanRecords.length !== ledger.records.length) {
      ledger.records = cleanRecords;
      ledger.updatedAt = now;
      setCacheItem(ADMIN_MONTHLY_PARLAYS_CACHE_KEY, ledger);
    } else if (!cached) {
      setCacheItem(ADMIN_MONTHLY_PARLAYS_CACHE_KEY, ledger);
    }
  }
  return ledger;
}
app.get("/api/admin/parlays-beta", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  try {
    const ledger = await loadAndPruneMonthlyParlayLedger();
    return res.json({ success: true, ledger });
  } catch {
    return res.status(500).json({ success: false, error: "Error al consultar efectividad mensual de parlays" });
  }
});
app.post("/api/admin/parlays-beta", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { pin, records, resetMonth } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, pin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  try {
    const currentMonth = getColombiaCurrentMonthKey();
    const now = Date.now();
    let ledger = await loadAndPruneMonthlyParlayLedger();
    if (resetMonth === true) {
      ledger = {
        monthKey: currentMonth,
        updatedAt: now,
        records: []
      };
    } else if (Array.isArray(records) && records.length > 0) {
      const map = /* @__PURE__ */ new Map();
      for (const existing of ledger.records) {
        if (existing && existing.id) map.set(existing.id, existing);
      }
      for (const incoming of records) {
        if (!incoming || typeof incoming !== "object" || !incoming.id) continue;
        const cleanDate = sanitizeText(String(incoming.d || ""), 10);
        if (!cleanDate.startsWith(currentMonth)) continue;
        const compactRec = {
          id: sanitizeText(String(incoming.id), 90),
          d: cleanDate,
          t: sanitizeText(String(incoming.t || "Parlay G METRICS"), 55),
          l: Number(incoming.l) === 3 ? 3 : 2,
          o: Number(Number(incoming.o || 1.6).toFixed(2)),
          f: Number(Number(incoming.f || 1.5).toFixed(2)),
          s: incoming.s === "HIT" ? "HIT" : "MISS",
          legs: Array.isArray(incoming.legs) ? incoming.legs.slice(0, 3).map((leg) => ({
            m: sanitizeText(String(leg?.m || ""), 45),
            p: sanitizeText(String(leg?.p || ""), 45),
            h: Boolean(leg?.h)
          })) : []
        };
        map.set(compactRec.id, compactRec);
      }
      ledger = {
        monthKey: currentMonth,
        updatedAt: now,
        records: Array.from(map.values()).sort((a, b) => b.d.localeCompare(a.d)).slice(0, 120)
      };
    }
    setCacheItem(ADMIN_MONTHLY_PARLAYS_CACHE_KEY, ledger);
    if (isSupabaseConfigured()) {
      await setSupabaseKvCache(ADMIN_MONTHLY_PARLAYS_CACHE_KEY, ledger);
    }
    return res.json({ success: true, ledger });
  } catch {
    return res.status(500).json({ success: false, error: "Error al actualizar efectividad mensual de parlays" });
  }
});
var SMART_PARLAYS_STORAGE_KEY = "__gmetrics_smart_parlays_v3__";
var smartParlaysLastRemoteSync = 0;
async function loadSmartParlaysStore(forceRemote = false) {
  let loadedStore = null;
  const cached = getCacheItem(SMART_PARLAYS_STORAGE_KEY);
  if (cached && cached.data && Array.isArray(cached.data.slips)) {
    loadedStore = cached.data;
  }
  const needsRemote = isSupabaseConfigured() && (!loadedStore || forceRemote || Date.now() - smartParlaysLastRemoteSync > 3e4);
  if (needsRemote) {
    try {
      const remote = await getSupabaseKvCache(SMART_PARLAYS_STORAGE_KEY);
      smartParlaysLastRemoteSync = Date.now();
      if (remote && remote.data && Array.isArray(remote.data.slips)) {
        if (!loadedStore || Number(remote.data.updatedAt || 0) >= Number(loadedStore.updatedAt || 0)) {
          loadedStore = remote.data;
        }
      }
    } catch {
    }
  }
  if (loadedStore) {
    const cleanSlips = loadedStore.slips.filter(
      (s) => s && s.id && !s.id.includes("seed") && !s.id.includes("_seed_") && !s.legs?.some((l) => String(l.fixtureId || "").startsWith("seed_"))
    );
    if (cleanSlips.length !== loadedStore.slips.length) {
      loadedStore.slips = cleanSlips;
      loadedStore.updatedAt = Date.now();
      setCacheItem(SMART_PARLAYS_STORAGE_KEY, loadedStore);
      if (isSupabaseConfigured()) {
        setSupabaseKvCache(SMART_PARLAYS_STORAGE_KEY, loadedStore).catch(() => {
        });
      }
    } else {
      setCacheItem(SMART_PARLAYS_STORAGE_KEY, loadedStore);
    }
    return loadedStore;
  }
  const initialStore = {
    updatedAt: Date.now(),
    slips: []
  };
  setCacheItem(SMART_PARLAYS_STORAGE_KEY, initialStore);
  if (isSupabaseConfigured()) {
    setSupabaseKvCache(SMART_PARLAYS_STORAGE_KEY, initialStore).catch(() => {
    });
  }
  return initialStore;
}
async function saveSmartParlaysStore(store) {
  store.updatedAt = Date.now();
  setCacheItem(SMART_PARLAYS_STORAGE_KEY, store);
  if (isSupabaseConfigured()) {
    try {
      await setSupabaseKvCache(SMART_PARLAYS_STORAGE_KEY, store);
    } catch {
    }
  }
}
function normalizeSoccerItemToFinished(f) {
  if (!f) return null;
  const id = String(f?.espnEventId || f?.fixture?.id || "");
  if (!id) return null;
  const hName = String(f?.teams?.home?.name || "");
  const aName = String(f?.teams?.away?.name || "");
  if (!hName || !aName) return null;
  const hGoals = Number(f?.goals?.home ?? f?.currentScore?.home ?? 0);
  const aGoals = Number(f?.goals?.away ?? f?.currentScore?.away ?? 0);
  const hs = f?.liveStats?.home;
  const as = f?.liveStats?.away;
  const totalCorners = hs && as ? Number(hs.corners || 0) + Number(as.corners || 0) : null;
  const totalYellows = hs && as ? Number(hs.yellowCards || 0) + Number(as.yellowCards || 0) : null;
  const totalReds = hs && as ? Number(hs.redCards || 0) + Number(as.redCards || 0) : null;
  const totalShots = hs && as ? Number(hs.shots || 0) + Number(as.shots || 0) : 0;
  const hasStatsTelemetry = Boolean(
    hs && as && (totalCorners > 0 || (totalYellows || 0) + (totalReds || 0) > 0 || totalShots > 0)
  );
  const events = Array.isArray(f?.liveEvents) ? f.liveEvents : Array.isArray(f?.events) ? f.events : [];
  const goalEvents = events.filter((e) => e?.type === "GOAL");
  const totGoals = hGoals + aGoals;
  let firstHalfGoals = null;
  let secondHalfGoals = null;
  let hasEventsTelemetry = false;
  if (totGoals === 0) {
    firstHalfGoals = 0;
    secondHalfGoals = 0;
    hasEventsTelemetry = true;
  } else if (goalEvents.length > 0) {
    firstHalfGoals = goalEvents.filter((e) => Number(e.minute || 0) <= 45).length;
    secondHalfGoals = goalEvents.filter((e) => Number(e.minute || 0) > 45).length;
    hasEventsTelemetry = true;
  }
  const rawTs = f?.fixture?.timestamp ? Number(f.fixture.timestamp) * 1e3 : Date.parse(String(f?.fixture?.date || ""));
  const finishedAtMs = isFinite(rawTs) && rawTs > 0 ? rawTs + 115 * 6e4 : void 0;
  const dateStr = f?.fixture?.date ? String(f.fixture.date).slice(0, 10) : void 0;
  return {
    id,
    espnEventId: String(f?.espnEventId || id),
    sport: "SOCCER",
    homeName: hName,
    awayName: aName,
    homeScore: hGoals,
    awayScore: aGoals,
    corners: totalCorners,
    yellowCards: totalYellows,
    redCards: totalReds,
    hasStatsTelemetry,
    firstHalfGoals,
    secondHalfGoals,
    hasEventsTelemetry,
    finishedAtMs,
    dateStr
  };
}
function normalizeBasketballEventToFinished(bev) {
  if (!bev) return null;
  const state = String(bev?.status?.type?.state || "").toLowerCase();
  const desc = String(bev?.status?.type?.description || "").toLowerCase();
  if (state !== "post" && bev?.status?.type?.completed !== true && !desc.includes("final")) {
    return null;
  }
  const comp = bev?.competitions?.[0];
  const competitors = Array.isArray(comp?.competitors) ? comp.competitors : [];
  const homeComp = competitors.find((c) => c.homeAway === "home") || competitors[0];
  const awayComp = competitors.find((c) => c.homeAway === "away") || competitors[1];
  const homeName = String(homeComp?.team?.displayName || homeComp?.team?.name || "");
  const awayName = String(awayComp?.team?.displayName || awayComp?.team?.name || "");
  if (!homeName || !awayName) return null;
  const hp = parseInt(String(homeComp?.score ?? ""), 10);
  const ap = parseInt(String(awayComp?.score ?? ""), 10);
  if (isNaN(hp) || isNaN(ap) || hp + ap < 70) return null;
  const rawTs = Date.parse(String(bev?.date || ""));
  const finishedAtMs = isFinite(rawTs) && rawTs > 0 ? rawTs + 135 * 6e4 : void 0;
  return {
    id: String(bev.id || ""),
    espnEventId: String(bev.id || ""),
    sport: "NBA",
    homeName,
    awayName,
    homeScore: hp,
    awayScore: ap,
    corners: null,
    yellowCards: null,
    redCards: null,
    hasStatsTelemetry: false,
    firstHalfGoals: null,
    secondHalfGoals: null,
    hasEventsTelemetry: false,
    finishedAtMs,
    dateStr: bev?._auditDateStr || (bev?.date ? String(bev.date).slice(0, 10) : void 0)
  };
}
async function fetchFinishedMatchesForDates(dates, includeExtraBasketball, pendingTelemetryTargets) {
  const uniqueDates = Array.from(new Set(dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))).slice(0, 6);
  if (uniqueDates.length === 0) return [];
  const pool = [];
  const soccerNeedEnrich = [];
  const SETTLE_TTL = 10 * 60 * 1e3;
  for (const dStr of uniqueDates) {
    const espnDate = dStr.replace(/-/g, "");
    const sCacheKey = `settlement_soccer_v1_${espnDate}`;
    let sEventsRaw = getCacheItem(sCacheKey);
    if (!sEventsRaw || Date.now() - sEventsRaw.timestamp > SETTLE_TTL) {
      try {
        const fetched = await runSingleFlight(sCacheKey, async () => {
          const sbRes = await fetchWithStrictTimeout(
            `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${espnDate}&limit=300`,
            { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0" }, timeoutMs: 5e3 }
          );
          if (!sbRes.ok) return [];
          const sbData = await sbRes.json();
          const evs = Array.isArray(sbData?.events) ? sbData.events : [];
          const out = [];
          for (const ev of evs) {
            const st = String(ev?.status?.type?.state || "").toLowerCase();
            if (wasNotPlayed(ev) || st !== "post" && ev?.status?.type?.completed !== true) continue;
            const comp = ev?.competitions?.[0];
            if (!comp) continue;
            const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
            const homeComp = competitors.find((c) => c.homeAway === "home") || competitors[0];
            const awayComp = competitors.find((c) => c.homeAway === "away") || competitors[1];
            if (!homeComp || !awayComp) continue;
            const hName = String(homeComp?.team?.displayName || homeComp?.team?.name || "Local");
            const aName = String(awayComp?.team?.displayName || awayComp?.team?.name || "Visitante");
            const tel = extractEspnScoreboardTelemetry(ev, comp, homeComp, awayComp, hName, aName, 90, true);
            out.push({
              espnEventId: String(ev.id || ""),
              liveStats: tel.liveStats,
              liveEvents: tel.liveEvents,
              fixture: { id: parseInt(String(ev.id || "0"), 10) || 0, date: ev.date, timestamp: Math.floor(new Date(ev.date).getTime() / 1e3) },
              teams: { home: { name: hName }, away: { name: aName } },
              goals: { home: parseInt(String(homeComp?.score || "0"), 10) || 0, away: parseInt(String(awayComp?.score || "0"), 10) || 0 }
            });
          }
          return out;
        });
        if (fetched.length > 0) setCacheItem(sCacheKey, fetched);
        sEventsRaw = { timestamp: Date.now(), data: fetched };
      } catch {
        sEventsRaw = { timestamp: Date.now(), data: [] };
      }
    }
    for (const rawItem of sEventsRaw.data || []) {
      const norm = normalizeSoccerItemToFinished(rawItem);
      if (norm) {
        pool.push(norm);
        if ((!norm.hasStatsTelemetry || !norm.hasEventsTelemetry) && pendingTelemetryTargets.length > 0) {
          const hitTarget = findMatchingFinishedMatch(
            { fixtureId: norm.id, espnEventId: norm.espnEventId, matchName: `${norm.homeName} vs ${norm.awayName}`, sport: "SOCCER" },
            [norm]
          );
          if (hitTarget && pendingTelemetryTargets.some((t) => findMatchingFinishedMatch({ ...t, sport: "SOCCER" }, [norm]))) {
            soccerNeedEnrich.push({ item: rawItem, norm });
          }
        }
      }
    }
    const bCacheKey = `settlement_bball_v1_${espnDate}_${includeExtraBasketball ? "all" : "nba"}`;
    let bEventsRaw = getCacheItem(bCacheKey);
    if (!bEventsRaw || Date.now() - bEventsRaw.timestamp > SETTLE_TTL) {
      const urls = [
        `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${espnDate}`,
        ...includeExtraBasketball ? [
          `https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?dates=${espnDate}&limit=60`,
          `https://site.api.espn.com/apis/site/v2/sports/basketball/womens-college-basketball/scoreboard?dates=${espnDate}&limit=60`,
          `https://site.api.espn.com/apis/site/v2/sports/basketball/wnba/scoreboard?dates=${espnDate}`,
          `https://site.api.espn.com/apis/site/v2/sports/basketball/fiba/scoreboard?dates=${espnDate}`
        ] : []
      ];
      try {
        const fetchedB = await runSingleFlight(bCacheKey, async () => {
          const collected = [];
          const resps = await Promise.allSettled(
            urls.map(
              (u) => fetchWithStrictTimeout(u, {
                headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) BasketStats/2.0" },
                timeoutMs: 4500
              }).then((r) => r.ok ? r.json() : null)
            )
          );
          for (const r of resps) {
            if (r.status === "fulfilled" && Array.isArray(r.value?.events)) {
              for (const ev of r.value.events) {
                ev._auditDateStr = dStr;
                collected.push(ev);
              }
            }
          }
          return collected;
        });
        if (fetchedB.length > 0) setCacheItem(bCacheKey, fetchedB);
        bEventsRaw = { timestamp: Date.now(), data: fetchedB };
      } catch {
        bEventsRaw = { timestamp: Date.now(), data: [] };
      }
    }
    for (const bev of bEventsRaw.data || []) {
      const norm = normalizeBasketballEventToFinished(bev);
      if (norm) pool.push(norm);
    }
  }
  if (soccerNeedEnrich.length > 0) {
    await Promise.allSettled(
      soccerNeedEnrich.slice(0, 15).map(async ({ item }) => {
        try {
          const enriched = await fetchEspnMatchSummaryTelemetry(
            item.espnEventId,
            item.teams.home.name,
            item.teams.away.name,
            90,
            true,
            { liveStats: item.liveStats, liveEvents: item.liveEvents || [] }
          );
          if (enriched?.liveStats) {
            item.liveStats = enriched.liveStats;
            item.liveEvents = enriched.liveEvents;
            const refreshed = normalizeSoccerItemToFinished(item);
            if (refreshed) {
              const idx = pool.findIndex((p) => p.sport === "SOCCER" && p.espnEventId === refreshed.espnEventId);
              if (idx >= 0) pool[idx] = refreshed;
            }
          }
        } catch {
        }
      })
    );
  }
  return pool;
}
var lastParlaySinglesSettleAt = 0;
var lastParlaySinglesPurgeAt = 0;
async function auditPendingParlaysAndSingles(extraFixtures = [], extraNBAEvents = [], forceCheck = false) {
  if (!isSupabaseConfigured()) return;
  const now = Date.now();
  const isFullScan = extraFixtures.length === 0 && extraNBAEvents.length === 0;
  const cooldown = forceCheck ? 45e3 : 3 * 6e4;
  if (isFullScan && now - lastParlaySinglesSettleAt < cooldown) {
    return;
  }
  if (isFullScan) {
    lastParlaySinglesSettleAt = now;
  }
  try {
    const [{ slips }, { singles }] = await Promise.all([loadParlayHistory(35), loadSinglesHistory(35)]);
    const recentLegCutoff = getColombiaDateStr(-7);
    const pendingSlips = slips.filter(
      (s) => s.status === "PENDING" || s.date >= recentLegCutoff && (s.legs || []).some((l) => !l.legStatus || l.legStatus === "PENDING")
    );
    const pendingSingles = singles.filter((s) => !s.status || s.status === "PENDING");
    if (pendingSlips.length === 0 && pendingSingles.length === 0) {
      if (now - lastParlaySinglesPurgeAt > 36e5) {
        lastParlaySinglesPurgeAt = now;
        purgeOldParlaysAndSingles(35).catch(() => {
        });
      }
      return;
    }
    const pool = [];
    for (const f of extraFixtures || []) {
      const n = normalizeSoccerItemToFinished(f);
      if (n) pool.push(n);
    }
    for (const bev of extraNBAEvents || []) {
      const n = normalizeBasketballEventToFinished(bev);
      if (n) pool.push(n);
    }
    const neededDates = /* @__PURE__ */ new Set();
    const pendingTelemetryTargets = [];
    let includeExtraBasketball = false;
    const addDateWithNextDay = (dStr) => {
      if (!dStr) return;
      neededDates.add(dStr);
      const ms = Date.parse(`${dStr}T12:00:00Z`);
      if (Number.isFinite(ms)) {
        neededDates.add(new Date(ms + 864e5).toISOString().slice(0, 10));
      }
    };
    for (const s of pendingSlips) {
      if (s.date) neededDates.add(s.date);
      for (const l of s.legs || []) {
        const cat = String(l.category || "");
        if (cat === "TOTAL_CORNERS_MATCH" || cat === "TOTAL_CARDS" || cat === "HALF_WITH_MOST_GOALS") {
          pendingTelemetryTargets.push({ fixtureId: l.fixtureId, espnEventId: l.espnEventId, matchName: l.matchName });
        }
        const isBball = l.sport === "NBA" || String(l.fixtureId || "").startsWith("nba-espn-") || cat.startsWith("NBA_");
        if (isBball) {
          addDateWithNextDay(s.date);
          if ((l.leagueName || "").trim().toLowerCase() !== "nba") {
            includeExtraBasketball = true;
          }
        }
      }
    }
    for (const sg of pendingSingles) {
      if (sg.matchDate) neededDates.add(sg.matchDate);
      if (sg.marketKey?.startsWith("CORNERS_")) {
        pendingTelemetryTargets.push({ fixtureId: sg.fixtureId, espnEventId: sg.espnEventId, matchName: sg.matchTitle });
      }
      if (sg.sport === "NBA") {
        addDateWithNextDay(sg.matchDate);
        if ((sg.leagueName || "").trim().toLowerCase() !== "nba") {
          includeExtraBasketball = true;
        }
      }
    }
    if (extraFixtures.length === 0 && extraNBAEvents.length === 0) {
      const fetchedPool = await fetchFinishedMatchesForDates(
        Array.from(neededDates).sort((a, b) => b.localeCompare(a)),
        includeExtraBasketball,
        pendingTelemetryTargets
      );
      pool.push(...fetchedPool);
    }
    if (pool.length > 0) {
      const modifiedSlips = [];
      for (const slip of pendingSlips) {
        const { slip: updated, changed } = recomputeParlaySlipSettlement(slip, pool, now);
        if (changed) modifiedSlips.push(updated);
      }
      if (modifiedSlips.length > 0) {
        await upsertParlayHistory(modifiedSlips);
      }
      const singleUpdates = [];
      for (const sg of pendingSingles) {
        const matched = findMatchingFinishedMatch(
          {
            fixtureId: sg.fixtureId,
            espnEventId: sg.espnEventId,
            matchName: sg.matchTitle,
            homeTeamName: sg.homeTeamName,
            awayTeamName: sg.awayTeamName,
            sport: sg.sport
          },
          pool
        );
        if (!matched) continue;
        const res = evaluatePickAgainstFinishedMatch(
          {
            marketKey: sg.marketKey,
            label: sg.selectionLabel,
            sport: sg.sport,
            matchDate: sg.matchDate,
            homeTeamName: sg.homeTeamName,
            awayTeamName: sg.awayTeamName
          },
          matched,
          now
        );
        if (res.status !== "PENDING") {
          singleUpdates.push({ id: sg.id, status: res.status, actualResult: res.actualResult, settledAt: now });
        }
      }
      if (singleUpdates.length > 0) {
        await updateSinglesSettlement(singleUpdates);
      }
    }
    if (now - lastParlaySinglesPurgeAt > 36e5) {
      lastParlaySinglesPurgeAt = now;
      purgeOldParlaysAndSingles(35).catch(() => {
      });
    }
  } catch (err) {
    console.warn("[Settlement] Error auditando parlays/sencillas:", err);
  }
}
var lastAutoSealDate = "";
var autoSealInFlight = null;
async function autoSealDailyParlaysAndSingles(preloadedRawSoccer) {
  if (!isSupabaseConfigured()) return { parlaysSealed: 0, singlesSealed: 0, skipped: true };
  const todayStr = getColombiaDateStr(0);
  if (lastAutoSealDate === todayStr) {
    return { parlaysSealed: 0, singlesSealed: 0, skipped: true };
  }
  if (autoSealInFlight) return autoSealInFlight;
  autoSealInFlight = (async () => {
    try {
      const [{ slips }, { singles }] = await Promise.all([
        loadParlayHistory(3),
        loadSinglesHistory(3)
      ]);
      const hasTodayParlays = slips.some((s) => s.date === todayStr);
      const hasTodaySingles = singles.some((s) => s.matchDate === todayStr);
      if (hasTodayParlays && hasTodaySingles) {
        lastAutoSealDate = todayStr;
        return { parlaysSealed: 0, singlesSealed: 0, skipped: true };
      }
      const rawSoccer = Array.isArray(preloadedRawSoccer) && preloadedRawSoccer.length > 0 ? preloadedRawSoccer : getCacheItem(`upcoming_v13_${todayStr}`)?.data || await fetchHybridSoccerFixtures(todayStr, "America/Bogota").catch(() => []);
      const scheduledSoccer = (Array.isArray(rawSoccer) ? rawSoccer : []).map((r) => r && r.homeTeam ? r : mapApiSportsFixture(r, todayStr)).filter((f) => f && f.status === "SCHEDULED" && f.homeTeam?.name && f.awayTeam?.name);
      const espnDateStr = todayStr.replace(/-/g, "");
      let rawNbaEvents = getCacheItem(`nba_espn_v3_${espnDateStr}`)?.data || [];
      if (rawNbaEvents.length === 0) {
        try {
          const nbaRes = await fetchWithStrictTimeout(
            `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${espnDateStr}`,
            { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0" }, timeoutMs: 4e3 }
          );
          if (nbaRes.ok) {
            const nbaJson = await nbaRes.json();
            rawNbaEvents = (Array.isArray(nbaJson?.events) ? nbaJson.events : []).map((ev) => {
              ev._sportstatsLeague = { name: "NBA", country: "Estados Unidos" };
              return ev;
            });
          }
        } catch {
        }
      }
      const scheduledNBA = rawNbaEvents.filter((ev) => !ev?._sportstatsLeague?.name || ev._sportstatsLeague.name === "NBA").map((ev) => convertESPNEventToNBAMatch(ev, todayStr)).filter((f) => Boolean(f && f.status === "SCHEDULED"));
      if (scheduledSoccer.length + scheduledNBA.length < 2) {
        return { parlaysSealed: 0, singlesSealed: 0, skipped: true };
      }
      let parlaysSealed = 0;
      let singlesSealed = 0;
      const now = Date.now();
      const weekKey = getIsoWeekKey(todayStr);
      if (!hasTodayParlays) {
        let generated = generateSmartParlays(scheduledSoccer, todayStr, scheduledNBA, 0);
        const seenPicks = /* @__PURE__ */ new Set();
        generated = generated.filter((slip) => {
          const hasDup = slip.legs.some((l) => {
            const sig = getCanonicalPickSignature(l.matchName, l.label);
            if (seenPicks.has(sig)) return true;
            seenPicks.add(sig);
            return false;
          });
          return !hasDup;
        });
        if (generated.length > 0) {
          const prepared = generated.map((s) => ({
            ...s,
            date: todayStr,
            weekKey: s.weekKey || weekKey,
            effectiveOdds: s.effectiveOdds ?? s.totalOdds,
            createdAt: s.createdAt || now
          }));
          const ok = await upsertParlayHistory(prepared);
          if (ok) parlaysSealed = prepared.length;
        }
      }
      if (!hasTodaySingles) {
        const candidates = generateGMetricsSingleValueBets(scheduledSoccer, false, 10, scheduledNBA);
        const schedSoccerIds = new Set(scheduledSoccer.map((f) => String(f.id)));
        const schedNbaIds = new Set(scheduledNBA.map((f) => String(f.id)));
        const eligible = candidates.filter((s) => s.sport === "NBA" ? schedNbaIds.has(String(s.fixtureId)) : schedSoccerIds.has(String(s.fixtureId))).map((s) => ({
          ...s,
          matchDate: todayStr,
          weekKey,
          status: "PENDING",
          createdAt: now
        }));
        if (eligible.length > 0) {
          singlesSealed = await sealSinglesHistory(eligible);
        }
      }
      if ((hasTodayParlays || parlaysSealed > 0) && (hasTodaySingles || singlesSealed > 0)) {
        lastAutoSealDate = todayStr;
      }
      return { parlaysSealed, singlesSealed, skipped: false };
    } catch (err) {
      console.warn("[AutoSeal] Error sellando parlays/sencillas del d\xEDa:", err);
      return { parlaysSealed: 0, singlesSealed: 0, skipped: true };
    } finally {
      autoSealInFlight = null;
    }
  })();
  return autoSealInFlight;
}
app.get("/api/parlays/metrics", dataRateLimitMiddleware, async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado. M\xF3dulo Beta exclusivo para Administrador." });
  }
  clearAuthFailures(req);
  try {
    const forceRefresh = req.query.refresh === "true";
    await auditPendingParlaysAndSingles([], [], forceRefresh);
    const { slips, storageMode } = await loadParlayHistory(35);
    const stats = computeParlayEfficiencyStats(slips);
    return res.json({
      success: true,
      storageMode,
      metrics: {
        totalGenerated: stats.overall.total,
        totalWon: stats.overall.won,
        totalLost: stats.overall.lost,
        totalPending: stats.overall.pending,
        totalVoid: stats.overall.voidCount,
        winRate: stats.overall.winRate,
        avgOdds: stats.overall.avgOdds,
        netYieldUnits: stats.overall.netYieldUnits,
        yieldPercent: stats.overall.yieldPercent,
        legWinRate: stats.overall.legWinRate,
        legTotal: stats.overall.legTotal,
        legWon: stats.overall.legWon,
        legLost: stats.overall.legLost,
        legVoid: stats.overall.legVoid
      },
      weeklyStats: stats.byWeek,
      monthlyStats: stats.byMonth,
      profileStats: stats.byProfile,
      legMarketStats: stats.byLegMarket,
      slips
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: "Error al consultar m\xE9tricas de parlays inteligentes",
      details: err instanceof Error ? err.message : String(err)
    });
  }
});
app.post("/api/parlays/generate-day", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado. M\xF3dulo Beta exclusivo para Administrador." });
  }
  clearAuthFailures(req);
  try {
    const todayStr = getColombiaDateStr(0);
    const { fixtures: incomingFixtures, nbaFixtures: incomingNBAFixtures, force = true } = req.body || {};
    let candidateFixtures = [];
    if (Array.isArray(incomingFixtures) && incomingFixtures.length > 0) {
      candidateFixtures = incomingFixtures;
    } else {
      const sharedUpcoming = getCacheItem(`upcoming_v13_${todayStr}`) || getCacheItem(`upcoming_v10_${todayStr}`) || getCacheItem(`upcoming_v9_${todayStr}`);
      candidateFixtures = (sharedUpcoming?.data || []).map(
        (r) => r && r.homeTeam ? r : mapApiSportsFixture(r, todayStr)
      );
    }
    let candidateNBAFixtures = [];
    if (Array.isArray(incomingNBAFixtures) && incomingNBAFixtures.length > 0) {
      candidateNBAFixtures = incomingNBAFixtures;
    }
    if (candidateFixtures.length + candidateNBAFixtures.length < 2) {
      return res.status(400).json({
        success: false,
        error: "Se requieren al menos 2 partidos activos con datos anal\xEDticos para generar parlays reales."
      });
    }
    let generated = generateSmartParlays(candidateFixtures, todayStr, candidateNBAFixtures, force ? 1 : 0);
    {
      const seenPicks = /* @__PURE__ */ new Set();
      generated = generated.filter((slip) => {
        const hasDup = slip.legs.some((l) => {
          const sig = getCanonicalPickSignature(l.matchName, l.label);
          if (seenPicks.has(sig)) return true;
          seenPicks.add(sig);
          return false;
        });
        return !hasDup;
      });
    }
    if (generated.length === 0) {
      return res.status(422).json({
        success: false,
        error: "No se encontraron combinaciones que cumplan los filtros cuantitativos de cuota y +EV para los partidos de hoy."
      });
    }
    const now = Date.now();
    const weekKey = getIsoWeekKey(todayStr);
    generated = generated.map((s) => ({
      ...s,
      weekKey: s.weekKey || weekKey,
      effectiveOdds: s.effectiveOdds ?? s.totalOdds,
      createdAt: s.createdAt || now
    }));
    await upsertParlayHistory(generated, force ? todayStr : void 0);
    const { slips, storageMode } = await loadParlayHistory(35);
    const stats = computeParlayEfficiencyStats(slips);
    return res.json({
      success: true,
      storageMode,
      message: `Se generaron exitosamente ${generated.length} parlays reales para la jornada de hoy (${todayStr}) \xB7 motor ${PARLAY_ENGINE_VERSION}.`,
      generatedCount: generated.length,
      slips,
      weeklyStats: stats.byWeek,
      monthlyStats: stats.byMonth,
      profileStats: stats.byProfile,
      legMarketStats: stats.byLegMarket
    });
  } catch {
    return res.status(500).json({
      success: false,
      error: "Error al generar parlays del d\xEDa"
    });
  }
});
app.post("/api/parlays/purge-seeds", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado." });
  }
  clearAuthFailures(req);
  try {
    const store = await loadSmartParlaysStore();
    const beforeCount = store.slips.length;
    store.slips = store.slips.filter(
      (s) => s && s.id && !s.id.includes("seed") && !s.id.includes("_seed_") && !s.legs?.some((l) => String(l.fixtureId || "").startsWith("seed_"))
    );
    const purgedCount = beforeCount - store.slips.length;
    await saveSmartParlaysStore(store);
    return res.json({
      success: true,
      purgedCount,
      remainingCount: store.slips.length,
      message: `Se purgaron ${purgedCount} boletos semilla residuales exitosamente.`
    });
  } catch {
    return res.status(500).json({
      success: false,
      error: "Error al purgar boletos semilla"
    });
  }
});
app.post("/api/admin/singles/seal", dataRateLimitMiddleware, async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado." });
  }
  clearAuthFailures(req);
  try {
    const rawList = Array.isArray(req.body?.singles) ? req.body.singles.slice(0, 30) : [];
    const todayStr = getColombiaDateStr(0);
    const now = Date.now();
    const valid = [];
    for (const item of rawList) {
      if (!item || typeof item !== "object") continue;
      const fixtureId = sanitizeText(String(item.fixtureId || ""), 60);
      const marketKey = sanitizeText(String(item.marketKey || ""), 40);
      const selectionLabel2 = sanitizeText(String(item.selectionLabel || ""), 120);
      const matchTitle = sanitizeText(String(item.matchTitle || ""), 120);
      const prob = Number(item.probability);
      const odd = Number(item.estimatedBookieOdd);
      if (!fixtureId || !marketKey || !selectionLabel2 || !matchTitle) continue;
      if (!isFinite(prob) || prob < 20 || prob > 99) continue;
      if (!isFinite(odd) || odd < 1.05 || odd > 25) continue;
      const matchDate = /^\d{4}-\d{2}-\d{2}$/.test(String(item.matchDate || "")) ? String(item.matchDate) : todayStr;
      const espnEventId = item.espnEventId ? sanitizeText(String(item.espnEventId), 40) : normalizeMatchId(fixtureId);
      const betType = item.betType === "HIGH_VALUE" ? "HIGH_VALUE" : "BANKER";
      const sport = item.sport === "NBA" ? "NBA" : "SOCCER";
      const singleObj = {
        id: "",
        fixtureId,
        espnEventId,
        sport,
        matchTitle,
        homeTeamName: sanitizeText(String(item.homeTeamName || ""), 70),
        awayTeamName: sanitizeText(String(item.awayTeamName || ""), 70),
        leagueName: sanitizeText(String(item.leagueName || ""), 70),
        matchDate,
        matchTime: sanitizeText(String(item.matchTime || ""), 15),
        weekKey: getIsoWeekKey(matchDate),
        marketKey,
        selectionLabel: selectionLabel2,
        categoryLabel: sanitizeText(String(item.categoryLabel || ""), 60),
        betType,
        probability: Number(prob.toFixed(1)),
        fairMinOdd: Number(Math.max(1.01, Number(item.fairMinOdd || 100 / prob)).toFixed(2)),
        estimatedBookieOdd: Number(odd.toFixed(2)),
        valueEdgePct: Number(Number(item.valueEdgePct || 0).toFixed(1)),
        recommendedKellyStakePct: Number(Number(item.recommendedKellyStakePct || 0).toFixed(1)),
        reasoning: "",
        tacticalFactor: "",
        status: "PENDING",
        createdAt: now
      };
      singleObj.id = buildCanonicalSingleId(singleObj);
      valid.push(singleObj);
    }
    const sealed = await sealSinglesHistory(valid);
    return res.json({ success: true, sealed });
  } catch {
    return res.status(500).json({ success: false, error: "Error al sellar apuestas sencillas" });
  }
});
app.get("/api/admin/singles/metrics", dataRateLimitMiddleware, async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado." });
  }
  clearAuthFailures(req);
  try {
    const forceRefresh = req.query.refresh === "true";
    await auditPendingParlaysAndSingles([], [], forceRefresh);
    const { singles, storageMode } = await loadSinglesHistory(35);
    const stats = computeSinglesEfficiencyStats(singles);
    return res.json({
      success: true,
      storageMode,
      singles,
      metrics: stats.overall,
      weeklyStats: stats.byWeek,
      monthlyStats: stats.byMonth,
      byType: stats.byType,
      bySport: stats.bySport,
      byMarket: stats.byMarket
    });
  } catch {
    return res.status(500).json({ success: false, error: "Error al consultar m\xE9tricas de apuestas sencillas" });
  }
});
app.post("/api/admin/parlays-singles/purge", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado." });
  }
  clearAuthFailures(req);
  try {
    const rawDays = req.body?.maxDays;
    const maxDays = rawDays === 0 ? 0 : Math.max(0, parseInt(String(rawDays ?? "30"), 10) || 30);
    const result = await purgeOldParlaysAndSingles(maxDays);
    return res.json({ success: true, ...result });
  } catch {
    return res.status(500).json({ success: false, error: "Error al purgar historial de parlays y sencillas" });
  }
});
var ADMIN_USER_FEEDBACK_CACHE_KEY = "__admin_user_feedback_v1__";
function extractTruncatedUserIdPrefix(raw) {
  const s = String(raw || "");
  const match = s.match(/"id"\s*:\s*"([a-zA-Z0-9_-]{6,64})/);
  return match ? match[1] : null;
}
function isGenericFeedbackIdentity(u, n) {
  const cleanU = String(u || "").trim().toLowerCase();
  const cleanN = String(n || "").trim().toLowerCase();
  return !cleanU || cleanU === "usuario" || cleanU.startsWith("{") || cleanU.includes('"id":') || !cleanN || cleanN === "usuario" || cleanN === "usuario registrado" || cleanN.startsWith("{") || cleanN.includes('"id":');
}
function cleanFeedbackUserIdentity(rawUser, rawName) {
  let u = String(rawUser || "usuario").trim();
  let n = String(rawName || u).trim();
  if (u.startsWith("{") || u.includes('"id":')) {
    try {
      const parsed = JSON.parse(u);
      u = parsed.username || parsed.email || "usuario";
      if (!n || n.startsWith("{") || n.includes('"id":')) {
        n = parsed.displayName || parsed.name || u;
      }
    } catch {
      u = "usuario";
    }
  }
  if (n.startsWith("{") || n.includes('"id":')) {
    try {
      const parsed = JSON.parse(n);
      n = parsed.displayName || parsed.name || parsed.username || "Usuario";
    } catch {
      n = u !== "usuario" ? u : "Usuario";
    }
  }
  const cleanUser = sanitizeText(u.toLowerCase(), 32) || "usuario";
  const cleanName = sanitizeText(n, 45) || cleanUser;
  return { cleanUser, cleanName };
}
function normalizeFeedbackList(items) {
  if (!Array.isArray(items)) return [];
  return items.map((it) => {
    if (!it || typeof it !== "object") return it;
    if (String(it.u || "").startsWith("{") || String(it.u || "").includes('"id":') || String(it.n || "").startsWith("{")) {
      const { cleanUser, cleanName } = cleanFeedbackUserIdentity(it.u, it.n);
      return { ...it, u: cleanUser, n: cleanName };
    }
    return it;
  });
}
async function resolveFeedbackUsersFromDb(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { items: [], recoveredAny: false };
  }
  const needsLookup = rawItems.some((it) => {
    if (!it || typeof it !== "object") return false;
    if (!isGenericFeedbackIdentity(it.u, it.n)) return false;
    return Boolean(
      it.uid || it.did || extractTruncatedUserIdPrefix(it.u) || extractTruncatedUserIdPrefix(it.n)
    );
  });
  if (!needsLookup || !isSupabaseConfigured()) {
    return { items: normalizeFeedbackList(rawItems), recoveredAny: false };
  }
  let dbUsers = [];
  try {
    const client = getSupabaseClient();
    if (client) {
      const { data } = await client.from("sportstats_users").select("id, username, display_name, email, bound_device_id");
      if (Array.isArray(data)) dbUsers = data;
    }
  } catch {
    return { items: normalizeFeedbackList(rawItems), recoveredAny: false };
  }
  if (dbUsers.length === 0) {
    return { items: normalizeFeedbackList(rawItems), recoveredAny: false };
  }
  let recoveredAny = false;
  const resolved = rawItems.map((it) => {
    if (!it || typeof it !== "object") return it;
    if (!isGenericFeedbackIdentity(it.u, it.n)) return it;
    let matched;
    if (it.uid) {
      matched = dbUsers.find((usr) => String(usr.id) === String(it.uid));
    }
    if (!matched) {
      const prefix = extractTruncatedUserIdPrefix(it.u) || extractTruncatedUserIdPrefix(it.n);
      if (prefix) {
        const candidates = dbUsers.filter((usr) => String(usr.id).toLowerCase().startsWith(prefix.toLowerCase()));
        if (candidates.length === 1) {
          matched = candidates[0];
        }
      }
    }
    if (!matched && it.did) {
      const targetDev = String(it.did).toUpperCase().trim();
      const candidates = dbUsers.filter((usr) => String(usr.bound_device_id || "").toUpperCase().trim() === targetDev);
      if (candidates.length === 1) {
        matched = candidates[0];
      }
    }
    if (matched) {
      const realUser = matched.username || matched.email || "usuario";
      const realName = matched.display_name || matched.username || matched.email || "Usuario";
      const { cleanUser: cleanUser2, cleanName: cleanName2 } = cleanFeedbackUserIdentity(realUser, realName);
      recoveredAny = true;
      return {
        ...it,
        u: cleanUser2,
        n: cleanName2,
        uid: matched.id
      };
    }
    const { cleanUser, cleanName } = cleanFeedbackUserIdentity(it.u, it.n);
    return { ...it, u: cleanUser, n: cleanName };
  });
  return { items: resolved, recoveredAny };
}
async function loadUserFeedbackList(forceRemote = false) {
  if (!forceRemote) {
    const cached = getCacheItem(ADMIN_USER_FEEDBACK_CACHE_KEY);
    if (cached && Array.isArray(cached.data)) {
      return normalizeFeedbackList(cached.data);
    }
  }
  if (isSupabaseConfigured()) {
    const remote = await loadPermanentFeedbackList();
    if (remote && Array.isArray(remote)) {
      const { items: resolved, recoveredAny } = await resolveFeedbackUsersFromDb(remote);
      setCacheItem(ADMIN_USER_FEEDBACK_CACHE_KEY, resolved);
      if (recoveredAny) {
        await savePermanentFeedbackList(resolved);
      }
      return resolved;
    }
  }
  return [];
}
app.post("/api/feedback", dataRateLimitMiddleware, async (req, res) => {
  try {
    const { username, displayName, rating, category, comment, deviceId } = req.body || {};
    const numRating = Math.min(5, Math.max(1, Math.round(Number(rating) || 5)));
    let resolvedUserId;
    let resolvedUsername = username;
    let resolvedDisplayName = displayName;
    const cleanDevice = deviceId ? sanitizeText(String(deviceId), 48).toUpperCase() : "";
    const session = req.userSession || extractSessionFromRequest(req);
    if (session && session.sub) {
      resolvedUserId = session.sub;
      if (session.username && String(session.username).toLowerCase() !== "usuario") {
        resolvedUsername = session.username;
      }
      if (session.sub === "admin-owner") {
        resolvedUsername = session.username || "admin";
        resolvedDisplayName = "Administrador";
      } else if (isSupabaseConfigured()) {
        try {
          const client = getSupabaseClient();
          if (client) {
            const { data: dbUser } = await client.from("sportstats_users").select("id, username, display_name, email").eq("id", session.sub).maybeSingle();
            if (dbUser) {
              resolvedUserId = dbUser.id;
              resolvedUsername = dbUser.username || dbUser.email || resolvedUsername;
              resolvedDisplayName = dbUser.display_name || dbUser.username || dbUser.email || resolvedDisplayName;
            }
          }
        } catch {
        }
      }
    }
    const prelim = cleanFeedbackUserIdentity(resolvedUsername, resolvedDisplayName);
    if (isSupabaseConfigured() && cleanDevice && (prelim.cleanUser === "usuario" || prelim.cleanName.toLowerCase() === "usuario")) {
      try {
        const client = getSupabaseClient();
        if (client) {
          const { data: devUser } = await client.from("sportstats_users").select("id, username, display_name, email").eq("bound_device_id", cleanDevice).maybeSingle();
          if (devUser) {
            resolvedUserId = devUser.id;
            resolvedUsername = devUser.username || devUser.email || resolvedUsername;
            resolvedDisplayName = devUser.display_name || devUser.username || devUser.email || resolvedDisplayName;
          }
        }
      } catch {
      }
    }
    const { cleanUser, cleanName } = cleanFeedbackUserIdentity(resolvedUsername, resolvedDisplayName);
    const cleanCat = sanitizeText(String(category || "General"), 40) || "General";
    const cleanMsg = sanitizeText(String(comment || ""), 250);
    const newItem = {
      id: `fb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      u: cleanUser,
      n: cleanName,
      ...resolvedUserId ? { uid: sanitizeText(String(resolvedUserId), 64) } : {},
      ...cleanDevice ? { did: cleanDevice } : {},
      r: numRating,
      c: cleanCat,
      m: cleanMsg,
      t: Date.now()
    };
    const currentList = await loadUserFeedbackList();
    const updatedList = [newItem, ...currentList.filter((item) => item && item.id)].slice(0, 100);
    setCacheItem(ADMIN_USER_FEEDBACK_CACHE_KEY, updatedList);
    if (isSupabaseConfigured()) {
      await savePermanentFeedbackList(updatedList);
    }
    return res.json({ success: true, item: newItem });
  } catch {
    return res.status(500).json({ success: false, error: "Error al registrar calificaci\xF3n" });
  }
});
app.get("/api/admin/feedback", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  try {
    const list2 = await loadUserFeedbackList(true);
    return res.json({ success: true, items: list2 });
  } catch {
    return res.status(500).json({ success: false, error: "Error al consultar calificaciones" });
  }
});
app.delete("/api/admin/feedback", async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { pin, id, clearAll } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, pin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado" });
  }
  clearAuthFailures(req);
  try {
    let updatedList = [];
    if (clearAll !== true) {
      const currentList = await loadUserFeedbackList();
      const targetId = sanitizeText(String(id || ""), 64);
      updatedList = currentList.filter((item) => item && item.id !== targetId);
    }
    setCacheItem(ADMIN_USER_FEEDBACK_CACHE_KEY, updatedList);
    if (isSupabaseConfigured()) {
      await savePermanentFeedbackList(updatedList);
    }
    return res.json({ success: true, items: updatedList });
  } catch {
    return res.status(500).json({ success: false, error: "Error al eliminar calificaci\xF3n" });
  }
});
var serverLiveMatchSnapshots = /* @__PURE__ */ new Map();
var sentPushEventTags = /* @__PURE__ */ new Set();
function getVibrationPatternForAlertKind(alertKind) {
  switch (alertKind) {
    case "GOAL":
      return [300, 100, 300, 100, 600];
    case "PERIOD_CHANGE":
      return [180, 90, 180, 90, 450];
    case "RED_CARD":
      return [450, 80, 450];
    case "VAR_DISALLOWED":
      return [120, 60, 120, 60, 350];
    default:
      return [200, 100, 200];
  }
}
async function dispatchLivePushNotifications(liveDeltas) {
  if (!vapidPublicKey || !vapidPrivateKey || !Array.isArray(liveDeltas) || liveDeltas.length === 0) {
    return;
  }
  if (sentPushEventTags.size > 2e3) {
    sentPushEventTags.clear();
  }
  for (const delta of liveDeltas) {
    const matchKey = String(delta.id || delta.espnEventId || `${delta.homeKey}_${delta.awayKey}`);
    if (!matchKey) continue;
    const candidateIds = Array.from(
      new Set(
        [
          delta.id ? String(delta.id) : "",
          delta.espnEventId ? String(delta.espnEventId) : "",
          `${delta.homeKey}_${delta.awayKey}`
        ].filter(Boolean)
      )
    );
    const newH = Number(delta.homeScore ?? 0);
    const newA = Number(delta.awayScore ?? 0);
    const statRedH = Number(delta.liveStats?.home?.redCards ?? 0);
    const statRedA = Number(delta.liveStats?.away?.redCards ?? 0);
    const evRedH = Array.isArray(delta.liveEvents) ? delta.liveEvents.filter((e) => e?.type === "RED_CARD" && e?.team === "HOME").length : 0;
    const evRedA = Array.isArray(delta.liveEvents) ? delta.liveEvents.filter((e) => e?.type === "RED_CARD" && e?.team === "AWAY").length : 0;
    const redHome = Math.max(statRedH, evRedH);
    const redAway = Math.max(statRedA, evRedA);
    const isHT = Boolean(delta.isHalfTime || delta.statusShort === "HT");
    const minLabel = isHT ? "MT 45'" : delta.minute ? `${delta.minute}'` : "EN VIVO";
    const prev = serverLiveMatchSnapshots.get(matchKey);
    serverLiveMatchSnapshots.set(matchKey, {
      homeScore: newH,
      awayScore: newA,
      redHome,
      redAway,
      isHalfTime: isHT,
      status: delta.status,
      updatedAt: Date.now()
    });
    if (!prev) continue;
    let alertKind = null;
    let title = "";
    let body = "";
    let tag = "";
    let whistleCount = 1;
    if (newH > prev.homeScore || newA > prev.awayScore) {
      const scorerName = newA > prev.awayScore && newH === prev.homeScore ? delta.awayName : delta.homeName;
      alertKind = "GOAL";
      tag = `gmetrics_evt_goal_${matchKey}_${newH}_${newA}`;
      title = `\u26BD \xA1GOL EN VIVO! \xB7 ${newH} - ${newA}`;
      body = `${delta.homeName} ${newH} - ${newA} ${delta.awayName} (${minLabel})
\xA1Gol de ${scorerName}!`;
    } else if (newH < prev.homeScore || newA < prev.awayScore) {
      const affectedTeam = newA < prev.awayScore ? delta.awayName : delta.homeName;
      alertKind = "VAR_DISALLOWED";
      tag = `gmetrics_evt_var_${matchKey}_${newH}_${newA}`;
      title = `\u26A0\uFE0F GOL ANULADO \xB7 VAR \xB7 ${newH} - ${newA}`;
      body = `Anulado a ${affectedTeam} (${minLabel})
Marcador corregido: ${delta.homeName} ${newH} - ${newA} ${delta.awayName}`;
    } else if (redHome > prev.redHome || redAway > prev.redAway) {
      const redTeam = redAway > prev.redAway ? delta.awayName : delta.homeName;
      alertKind = "RED_CARD";
      tag = `gmetrics_evt_red_${matchKey}_${redHome}_${redAway}`;
      title = `\u{1F7E5} EXPULSI\xD3N \xB7 ROJA \xB7 ${newH} - ${newA}`;
      body = `Tarjeta roja en ${redTeam} (${minLabel})
${delta.homeName} vs ${delta.awayName}`;
    } else if (!prev.isHalfTime && isHT) {
      alertKind = "PERIOD_CHANGE";
      whistleCount = 2;
      tag = `gmetrics_evt_ht_${matchKey}`;
      title = `\u23F8\uFE0F FIN 1T \xB7 DESCANSO \xB7 ${newH} - ${newA}`;
      body = `Entretiempo: ${delta.homeName} ${newH} - ${newA} ${delta.awayName}`;
    } else if (prev.isHalfTime && !isHT && delta.status === "IN_PLAY") {
      alertKind = "PERIOD_CHANGE";
      whistleCount = 1;
      tag = `gmetrics_evt_2t_${matchKey}`;
      title = `\u25B6\uFE0F INICIO 2DO TIEMPO \xB7 ${newH} - ${newA}`;
      body = `Arranca la segunda mitad: ${delta.homeName} ${newH} - ${newA} ${delta.awayName}`;
    } else if (prev.status !== "FINISHED" && delta.status === "FINISHED") {
      alertKind = "PERIOD_CHANGE";
      whistleCount = 3;
      tag = `gmetrics_evt_ft_${matchKey}`;
      title = `\u{1F3C1} FINAL DEL PARTIDO \xB7 ${newH} - ${newA}`;
      body = `Marcador definitivo: ${delta.homeName} ${newH} - ${newA} ${delta.awayName}`;
    }
    if (!alertKind || !tag || sentPushEventTags.has(tag)) continue;
    sentPushEventTags.add(tag);
    const subscribers = await getActivePushSubscriptions(candidateIds);
    if (!subscribers || subscribers.length === 0) continue;
    const payload = JSON.stringify({
      title,
      body,
      icon: "/icon-512.png",
      badge: "/icon.png",
      tag,
      alertKind,
      whistleCount,
      vibrate: getVibrationPatternForAlertKind(alertKind),
      data: {
        url: "/",
        matchId: delta.id || delta.espnEventId || matchKey,
        alertKind,
        whistleCount,
        timestamp: Date.now()
      }
    });
    await Promise.allSettled(
      subscribers.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.keys.p256dh,
                auth: sub.keys.auth
              }
            },
            payload,
            {
              TTL: 180,
              urgency: "high"
            }
          );
        } catch (err) {
          if (err?.statusCode === 410 || err?.statusCode === 404) {
            await removePushSubscription(sub.endpoint);
          }
        }
      })
    );
  }
}
app.get("/api/push/vapid-public-key", (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
  res.json({
    publicKey: vapidPublicKey,
    status: "ok"
  });
});
app.post("/api/push/subscribe", async (req, res) => {
  try {
    const { subscription, matchIds, deviceId } = req.body || {};
    if (!subscription || !subscription.endpoint || !subscription.keys || !subscription.keys.p256dh || !subscription.keys.auth) {
      return res.status(400).json({ error: "Suscripci\xF3n Web Push inv\xE1lida o incompleta" });
    }
    const session = req.userSession;
    await upsertPushSubscription({
      endpoint: String(subscription.endpoint),
      keys: {
        p256dh: String(subscription.keys.p256dh),
        auth: String(subscription.keys.auth)
      },
      matchIds: Array.isArray(matchIds) ? matchIds.map(String) : [],
      userId: session?.userId || void 0,
      deviceId: typeof deviceId === "string" ? deviceId : void 0,
      updatedAt: Date.now()
    });
    res.json({ success: true, message: "Dispositivo suscrito a notificaciones Push exitosamente." });
  } catch (err) {
    console.error("[Push Subscribe Error]:", err);
    res.status(500).json({ error: "Error registrando suscripci\xF3n push" });
  }
});
app.post("/api/push/send-alert", dataRateLimitMiddleware, async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: "No autorizado para enviar notificaciones masivas." });
  }
  clearAuthFailures(req);
  try {
    const { matchId, title, body, icon, badge, url, tag, alertKind, whistleCount } = req.body || {};
    if (!title) {
      return res.status(400).json({ error: "T\xEDtulo de alerta requerido" });
    }
    const safeUrl = typeof url === "string" && /^\/(?!\/)/.test(url.trim()) ? url.trim() : "/";
    const subscribers = await getActivePushSubscriptions(matchId ? String(matchId) : void 0);
    if (!subscribers || subscribers.length === 0) {
      return res.json({ success: true, delivered: 0, total: 0, message: "No hay suscriptores registrados para este partido" });
    }
    const resolvedAlertKind = String(alertKind || "GOAL");
    const payload = JSON.stringify({
      title: sanitizeText(String(title), 80),
      body: sanitizeText(String(body || "\xA1Evento de partido en vivo!"), 160),
      icon: icon || "/icon-512.png",
      badge: badge || "/icon.png",
      alertKind: resolvedAlertKind,
      whistleCount: Number(whistleCount || 1),
      vibrate: getVibrationPatternForAlertKind(resolvedAlertKind),
      data: {
        url: safeUrl,
        matchId: matchId ? String(matchId) : null,
        alertKind: resolvedAlertKind,
        whistleCount: Number(whistleCount || 1),
        timestamp: Date.now()
      },
      tag: tag || `gmetrics-${matchId || "match-alert"}`
    });
    let delivered = 0;
    let failed = 0;
    let cleaned = 0;
    await Promise.allSettled(
      subscribers.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.keys.p256dh,
                auth: sub.keys.auth
              }
            },
            payload,
            {
              TTL: 120,
              urgency: "high"
            }
          );
          delivered++;
        } catch (err) {
          failed++;
          if (err?.statusCode === 410 || err?.statusCode === 404) {
            cleaned++;
            await removePushSubscription(sub.endpoint);
          }
        }
      })
    );
    res.json({
      success: true,
      delivered,
      failed,
      cleaned,
      total: subscribers.length
    });
  } catch (err) {
    console.error("[Push Send Alert Error]:", err);
    res.status(500).json({ error: "Error enviando notificaciones push" });
  }
});
app.use(express.static(path2.resolve(__dirname, "public"), {
  etag: false,
  maxAge: 0,
  setHeaders: (res) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
  }
}));
app.use((err, _req, res, _next) => {
  console.error("[Express Error Handler]:", err);
  if (!res.headersSent) {
    res.status(500).json({
      success: false,
      error: "Internal Server Error",
      message: "Error interno procesando la solicitud."
    });
  }
});
async function startServer() {
  if (process.env.NODE_ENV !== "production" && !IS_VERCEL2) {
    const vitePkg = "vite";
    const { createServer: createViteServer } = await import(vitePkg);
    const vite = await createViteServer({
      server: {
        middlewareMode: true
      },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path2.resolve(__dirname, "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path2.resolve(__dirname, "dist/index.html"));
    });
  }
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`FutbolStats Pro server listening on port ${PORT}`);
  });
  server.on("error", (err) => {
    console.error("[Server Listen Error]:", err);
  });
}
if (!IS_VERCEL2) {
  startServer().catch((err) => {
    console.error("[Fatal Error Starting Server]:", err);
  });
}
var server_default = app;
export {
  server_default as default
};
