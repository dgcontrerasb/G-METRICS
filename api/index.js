// server.ts
import express from "express";
import dotenv from "dotenv";
import path2 from "path";
import fs2 from "fs";
import crypto2 from "node:crypto";

// src/services/matchHistory.ts
var https = (url) => String(url || "").replace(/^http:\/\//i, "https://");
var toScore = (value) => {
  const n = parseInt(String(value?.displayValue ?? value ?? ""), 10);
  return Number.isFinite(n) ? n : null;
};
function extractFootballDataReferee(match) {
  const list3 = Array.isArray(match?.referees) ? match.referees : [];
  const main = list3.find((r) => String(r?.type || "").toUpperCase() === "REFEREE") || list3[0];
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

// src/services/basketballCenter.ts
var STATS = [
  ["fieldGoalPct", "Tiros de campo", "%"],
  ["threePointFieldGoalPct", "Triples", "%"],
  ["freeThrowPct", "Tiros libres", "%"],
  ["totalRebounds", "Rebotes", ""],
  ["assists", "Asistencias", ""],
  ["steals", "Robos", ""],
  ["blocks", "Tapones", ""],
  ["turnovers", "Balones perdidos", ""],
  ["pointsInPaint", "Puntos en la pintura", ""]
];
var LEADERS = { pointsPerGame: "Puntos", reboundsPerGame: "Rebotes", assistsPerGame: "Asistencias" };
var list = (value) => Array.isArray(value) ? value : [];
var readableClock = (clock) => /^\d+(\.\d+)?$/.test(clock) ? `0:${String(Math.floor(Number(clock))).padStart(2, "0")}` : clock;
var seconds = (clock) => {
  const [a, b] = clock.split(":");
  return b === void 0 ? Number(a) || 0 : (Number(a) || 0) * 60 + (Number(b) || 0);
};
var periodEnd = (period) => period <= 4 ? period * 720 : 2880 + (period - 4) * 300;
function parseBasketballCenter(summary) {
  const header = summary?.header?.competitions?.[0];
  const eventId = String(summary?.header?.id || header?.id || "");
  const sides = ["home", "away"].map((key) => list(header?.competitors).find((c) => c?.homeAway === key));
  if (!sides[0]?.team?.id || !sides[1]?.team?.id) throw new Error("Partido sin equipos");
  const ids = sides.map((c) => String(c.team.id));
  const pair = (read) => [read(ids[0], 0), read(ids[1], 1)];
  const ofTeam = (source, id) => list(source).find((entry) => String(entry?.team?.id) === id);
  const rawState = header?.status?.type?.state;
  const state = rawState === "in" || rawState === "post" ? rawState : "pre";
  const names = /* @__PURE__ */ new Map();
  const players = pair(
    (id) => list(list(ofTeam(summary?.boxscore?.players, id)?.statistics)[0]?.athletes).flatMap((entry) => {
      const keys = list(list(ofTeam(summary?.boxscore?.players, id)?.statistics)[0]?.names);
      const stats2 = list(entry?.stats);
      const read = (name) => String(stats2[keys.indexOf(name)] ?? "");
      const athlete = entry?.athlete;
      if (!athlete?.id) return [];
      names.set(String(athlete.id), athlete.shortName || athlete.displayName);
      const minutes = parseInt(read("MIN"), 10);
      if (!minutes) return [];
      const num = (name) => parseInt(read(name), 10) || 0;
      return [{
        id: String(athlete.id),
        name: athlete.displayName,
        number: String(athlete.jersey || ""),
        starter: Boolean(entry.starter),
        minutes,
        points: num("PTS"),
        rebounds: num("REB"),
        assists: num("AST"),
        turnovers: num("TO"),
        steals: num("STL"),
        blocks: num("BLK"),
        shots: read("FG"),
        threes: read("3PT"),
        freeThrows: read("FT")
      }];
    }).sort((a, b) => b.points - a.points || b.minutes - a.minutes)
  );
  const shots = [];
  const leads = [];
  for (const play of list(summary?.plays)) {
    const period = Number(play?.period?.number) || 0;
    const clock = String(play?.clock?.displayValue || "");
    const home = Number(play?.homeScore);
    const away = Number(play?.awayScore);
    if (!period || !Number.isFinite(home) || !Number.isFinite(away)) continue;
    if (play.scoringPlay && home - away !== (leads.at(-1)?.[1] ?? 0)) leads.push([Math.round(periodEnd(period) - seconds(clock)), home - away]);
    const text2 = String(play.text || "");
    const { x, y } = play.coordinate || {};
    const side = ids.indexOf(String(play.team?.id));
    if (!play.shootingPlay || side < 0 || /free throw/i.test(text2) || !(x >= 0 && x <= 50) || !(y >= -6 && y <= 90)) continue;
    const feet = Number(text2.match(/(\d+)-foot/)?.[1]);
    shots.push({
      id: String(play.id),
      period,
      clock: readableClock(clock),
      side,
      x,
      y,
      made: Boolean(play.scoringPlay),
      three: Number(play.pointsAttempted) === 3 || /three point/i.test(text2),
      player: names.get(String(play.participants?.[0]?.athlete?.id)) || "",
      meters: feet ? Math.round(feet * 3.048) / 10 : null,
      score: [home, away]
    });
  }
  const teamStats = pair((id) => new Map(list(ofTeam(summary?.boxscore?.teams, id)?.statistics).map((s) => [s?.name, parseFloat(s?.displayValue)])));
  const stats = state === "pre" ? [] : STATS.flatMap(([key, label, unit]) => {
    const values = teamStats.map((m) => m.get(key));
    return values.every(Number.isFinite) ? [{ label, unit, values }] : [];
  });
  const startsAt = Date.parse(header?.date || "") || Infinity;
  const seen = /* @__PURE__ */ new Set();
  const series = list(summary?.seasonseries).flatMap((s) => list(s?.events)).flatMap((ev) => {
    const id = String(ev?.id || "");
    const host = list(ev?.competitors).find((c) => c?.homeAway === "home");
    const guest = list(ev?.competitors).find((c) => c?.homeAway === "away");
    const score = [parseInt(host?.score, 10), parseInt(guest?.score, 10)];
    if (!id || id === eventId || seen.has(id) || ev?.statusType?.completed !== true || !(Date.parse(ev.date) < startsAt)) return [];
    if (!score.every(Number.isFinite) || !ids.includes(String(host?.team?.id)) || !ids.includes(String(guest?.team?.id))) return [];
    seen.add(id);
    return [{ id, date: ev.date, sameHome: String(host.team.id) === ids[0], score }];
  }).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  return {
    state,
    periods: [0, 1].map((i) => list(sides[i].linescores).map((l) => parseInt(l?.displayValue ?? l?.value, 10) || 0)),
    shots,
    leads,
    stats,
    players: state === "pre" ? [[], []] : players,
    leaders: pair((id) => list(ofTeam(summary?.leaders, id)?.leaders).flatMap((l) => {
      const top = list(l?.leaders)[0];
      return LEADERS[l?.name] && top?.athlete?.displayName ? [{ label: LEADERS[l.name], player: top.athlete.displayName, number: String(top.athlete.jersey || ""), value: String(top.displayValue || "") }] : [];
    })),
    form: pair((id) => list(ofTeam(summary?.lastFiveGames, id)?.events).flatMap((g) => {
      const atHome = String(g?.homeTeamId) === id;
      const [scored, allowed] = (atHome ? [g?.homeTeamScore, g?.awayTeamScore] : [g?.awayTeamScore, g?.homeTeamScore]).map(Number);
      return g?.opponent?.displayName && Number.isFinite(scored) && Number.isFinite(allowed) ? [{ id: String(g.id), date: g.gameDate, won: scored > allowed, opponent: g.opponent.displayName, atHome, scored, allowed }] : [];
    }).sort((a, b) => Date.parse(b.date) - Date.parse(a.date))),
    series,
    absences: pair((id) => list(ofTeam(summary?.injuries, id)?.injuries).flatMap((i) => i?.athlete?.displayName ? [{ player: i.athlete.displayName, out: i.status === "Out" }] : []))
  };
}

// src/services/matchCenter.ts
var list2 = (value) => Array.isArray(value) ? value : [];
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
  const all = list2(roster?.roster).filter((p) => p?.athlete?.displayName).map((p) => ({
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
      stats: numbers(list2(p.stats))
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
  const competitor = (side) => list2(comp?.competitors).find((c) => c?.homeAway === side);
  const ids = { home: text(competitor("home")?.id), away: text(competitor("away")?.id) };
  const names = { home: text(competitor("home")?.team?.displayName), away: text(competitor("away")?.team?.displayName) };
  const rosterOf = (side) => list2(data?.rosters).find((r) => r?.homeAway === side);
  const rosterNames = {
    home: new Set(list2(rosterOf("home")?.roster).map((p) => text(p?.athlete?.displayName))),
    away: new Set(list2(rosterOf("away")?.roster).map((p) => text(p?.athlete?.displayName)))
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
  const commentary = list2(data?.commentary).filter((c) => c?.play).map((c) => c.play);
  const seen = /* @__PURE__ */ new Set();
  const plays = [];
  for (const play of commentary.length ? commentary : list2(data?.keyEvents)) {
    const kind = kindOf(text(play?.type?.type).toLowerCase());
    const id = text(play?.id);
    if (!kind || play?.shootout === true || id && seen.has(id)) continue;
    seen.add(id);
    const side = sideOf(play, kind);
    const people = list2(play?.participants).map((p) => text(p?.athlete?.displayName));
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
  const boxOf = (side) => list2(list2(data?.boxscore?.teams).find((t) => t?.homeAway === side)?.statistics);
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
  const kicks = (side) => list2(list2(data?.shootout).find((t) => text(t?.id) === ids[side])?.shots).map((s) => ({ player: text(s?.player), scored: s?.didScore === true }));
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
  const names = list2(data?.statistics?.names).map(text);
  const teams = list2(list2(data?.statistics?.filters).find((f) => f?.name === "team")?.options);
  return list2(data?.statistics?.splits).map((s) => ({
    competition: text(s?.displayName),
    team: text(teams.find((t) => text(t?.value) === text(s?.teamId))?.displayValue),
    values: Object.fromEntries(names.map((n, i) => [n, Number(list2(s?.stats)[i])]).filter(([, v]) => Number.isFinite(v)))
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

// src/services/supabaseServer.ts
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs";
import path from "node:path";

// src/services/securityShield.ts
import crypto from "node:crypto";
var IS_PROD_ENV = process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
var JWT_SECRET = (process.env.JWT_SECRET_KEY || "").trim() || (IS_PROD_ENV ? crypto.randomBytes(32).toString("hex") : "DEV_ONLY_LOCAL_JWT_HMAC_KEY");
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
    if (decoded.role === "admin" && (decoded.sub !== "admin-owner" || decoded.authProvider !== "google")) {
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
  const list3 = {};
  const rc = req.headers?.cookie;
  if (!rc) return list3;
  rc.split(";").forEach((cookie) => {
    const parts = cookie.split("=");
    const key = parts.shift()?.trim();
    if (key) {
      list3[key] = decodeURIComponent(parts.join("="));
    }
  });
  return list3;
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
  const list3 = Array.from(set).filter(Boolean);
  try {
    fs.writeFileSync(DELETED_USERS_FILE, JSON.stringify(list3, null, 2), "utf8");
  } catch {
  }
  if (syncRemote && isSupabaseConfigured()) {
    setSupabaseKvCache("__deleted_users_v1__", list3).catch(() => {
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
var USERS_BATCH = 1e3;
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
    for (let from = 0; ; from += USERS_BATCH) {
      const { data, error } = await client.from("sportstats_users").select("*").neq("status", "deleted").order("created_at", { ascending: false }).order("id").range(from, from + USERS_BATCH - 1);
      if (error) throw new Error(`[adminListAppUsers] ${error.message}`);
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
          email: row.email || void 0,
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
      if (data.length < USERS_BATCH) break;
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
var OWNER_EMAIL = "dgcontrerasb@gmail.com";
async function loginOrRegisterGoogleUser(rawEmail, rawDisplayName, deviceId, deviceName, deviceFingerprint, accessToken, providerToken, clientSubnetHash, freeAccessMode = false) {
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
  if (email === OWNER_EMAIL) {
    const sessionToken = createSessionJwt({
      userId: "admin-owner",
      username: "admin",
      role: "admin",
      deviceId: cleanDevice,
      authProvider: "google",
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
        role: "client",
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
          role: "client",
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
    const newUserData = {
      username: generatedUsername,
      email,
      display_name: rawDisplayName || generatedUsername,
      pin_hash: "GOOGLE_OAUTH",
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
  const markets = Array.from(groups.entries()).map(([market, list3]) => {
    const summary = calculateBrierScore(list3);
    const rate = list3.filter((r) => Number(r.actual_result) === 1).length / list3.length;
    const baseBrier = rate * (1 - rate);
    return {
      market,
      summary,
      gap: calibrationGap(list3),
      skillVsBaseRate: baseBrier > 0 ? Number((1 - summary.brierScore / baseBrier).toFixed(3)) : null,
      vsClose: compareWithClose(list3)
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

// src/services/matchId.ts
function normalizeMatchId(rawId) {
  if (rawId === void 0 || rawId === null) return "";
  return String(rawId).trim().replace(/^nba-espn-/i, "").replace(/^espn-/i, "").replace(/^soccer-espn-/i, "").trim();
}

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
    const ecdh = crypto2.createECDH("prime256v1");
    const seedHash = crypto2.createHash("sha256").update(vapidSeedMaterial).digest();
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
      const mapRosterList = (list3, isStarter, teamName) => (Array.isArray(list3) ? list3 : []).filter((item) => Boolean(item?.starter) === isStarter).map((item, idx) => {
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
      const americanToDecimal = (val) => {
        const n = typeof val === "number" ? val : parseFloat(String(val ?? ""));
        if (!isFinite(n) || n === 0) return void 0;
        if (n >= 1.01 && n <= 35 && Math.abs(n) < 100) return Math.round(n * 100) / 100;
        if (n > 0) return Math.round((1 + n / 100) * 100) / 100;
        return Math.round((1 + 100 / Math.abs(n)) * 100) / 100;
      };
      const rawOddsObj = Array.isArray(comp?.odds) && comp.odds.length > 0 ? comp.odds[0] : null;
      const parsedHomeOdds = americanToDecimal(rawOddsObj?.homeTeamOdds?.moneyLine ?? rawOddsObj?.moneyline?.home?.close?.odds);
      const parsedAwayOdds = americanToDecimal(rawOddsObj?.awayTeamOdds?.moneyLine ?? rawOddsObj?.moneyline?.away?.close?.odds);
      const parsedDrawOdds = americanToDecimal(rawOddsObj?.drawOdds?.moneyLine ?? rawOddsObj?.moneyline?.draw?.close?.odds);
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
function filterActiveUpcomingFixtures(list3, targetDate, clientTz) {
  const now = Date.now();
  const todayLocal = getColombiaDateStr(0, clientTz);
  const isPastDate = targetDate < todayLocal;
  const activeFinishedShorts = isPastDate ? ["AWD", "WO"] : ["FT", "AET", "PEN", "AWD", "WO"];
  return list3.filter((f) => {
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
      const list3 = mergeProviderFixtures([...finished, ...footballData]).filter(
        (f) => f.espnEventId && ["FT", "AET", "PEN"].includes(String(f.fixture?.status?.short || "").toUpperCase()) && !isServerYouthOrLowTierMatch(
          String(f?.league?.name || ""),
          String(f?.league?.country || ""),
          String(f?.teams?.home?.name || ""),
          String(f?.teams?.away?.name || "")
        )
      );
      await restorePrematchOdds(targetDate, list3);
      setCacheItem(cacheKey, list3);
      return list3;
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
    const seconds2 = freshFor[detail.center.state];
    res.setHeader("Cache-Control", `public, s-maxage=${seconds2}, stale-while-revalidate=${seconds2}`);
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
      return res.json({
        success: true,
        pendingChecked: 0,
        matchedFinished: 0,
        settled: 0,
        skipped: 0,
        purgedOld,
        purgedStalePending,
        closing: await captureSettledClosingOdds(Date.now() + 5e3)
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
    return res.json({
      success: true,
      datesChecked: Array.from(/* @__PURE__ */ new Set([...targetDates, ...nbaDates])),
      pendingChecked: pending.length,
      matchedFinished,
      settled,
      closing,
      skipped,
      purgedOld,
      purgedStalePending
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
      }
      return payload;
    });
    if (auditPayload) {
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
var ESPN_BASKETBALL_HOSTS = [
  { host: "site.api.espn.com", timeoutMs: 4e3 },
  { host: "site.web.api.espn.com", timeoutMs: 3500 }
];
async function fetchEspnBasketballEvents(league, query) {
  for (const { host, timeoutMs } of ESPN_BASKETBALL_HOSTS) {
    try {
      const apiRes = await fetchWithStrictTimeout(
        `https://${host}/apis/site/v2/sports/basketball/${league}/scoreboard?${query}`,
        { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0" }, timeoutMs }
      );
      if (!apiRes.ok) continue;
      const data = await apiRes.json();
      if (Array.isArray(data?.events)) return data.events;
    } catch {
    }
  }
  return null;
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
    const scoreboard = await runSingleFlight(cacheKey, async () => {
      const endpoints = [
        { path: "nba", extra: "", league: "NBA", country: "Estados Unidos" },
        { path: "mens-college-basketball", extra: "&limit=50", league: "NCAA Baloncesto", country: "Estados Unidos" },
        { path: "wnba", extra: "", league: "WNBA", country: "Estados Unidos" },
        { path: "fiba", extra: "", league: "FIBA Internacional", country: "Mundial" },
        { path: "womens-college-basketball", extra: "&limit=50", league: "NCAA Femenil", country: "Estados Unidos" }
      ];
      const targetRefMs = (/* @__PURE__ */ new Date(`${targetDate}T12:00:00-05:00`)).getTime();
      const responses = await Promise.all(
        endpoints.map(async (ep) => {
          const rawList = await fetchEspnBasketballEvents(ep.path, `dates=${espnDateStr}${ep.extra}`);
          if (!rawList) return null;
          const evs = rawList.filter((ev) => {
            const evMs = ev?.date ? new Date(ev.date).getTime() : NaN;
            return Math.abs(evMs - targetRefMs) <= 36 * 60 * 60 * 1e3;
          });
          evs.forEach((ev) => {
            ev._sportstatsLeague = { name: ep.league, country: ep.country };
          });
          return evs;
        })
      );
      const allEvents = responses.flatMap((evs) => evs || []);
      const anyFailed = responses.includes(null);
      if (anyFailed && cached) throw new Error("ESPN_INCOMPLETO");
      if (responses[0] === null && allEvents.length === 0) throw new Error("ESPN_NO_DISPONIBLE");
      await mergeAndPersistNBAPreMatchSnapshots(espnDateStr, allEvents);
      if (!anyFailed) setCacheItem(cacheKey, allEvents);
      return { events: allEvents, partial: anyFailed };
    });
    if (scoreboard.partial) res.setHeader("Cache-Control", "no-store");
    return res.json({
      success: true,
      source: "espn_official_coalesced",
      date: targetDate,
      events: scoreboard.events
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.setHeader("Cache-Control", "no-store");
    if (cached) {
      await mergeAndPersistNBAPreMatchSnapshots(espnDateStr, cached.data);
      return res.json({
        success: true,
        source: "fallback_disk_cache",
        date: targetDate,
        savedAt: cached.timestamp,
        events: cached.data
      });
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
app.get("/api/nba/center", dataRateLimitMiddleware, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const espnId = String(req.query.espnId || "").trim();
  if (!/^\d{5,12}$/.test(espnId)) return res.status(400).json({ success: false, error: "Partido no v\xE1lido" });
  const cacheKey = `nba_center_v1_${espnId}`;
  const freshFor = { in: 15, pre: 120, post: 600 };
  const reply = (center) => {
    const seconds2 = freshFor[center.state];
    res.setHeader("Cache-Control", `public, s-maxage=${seconds2}, stale-while-revalidate=${seconds2}`);
    return res.json({ success: true, center });
  };
  const cached = getCacheItem(cacheKey);
  if (cached && Date.now() - cached.timestamp < freshFor[cached.data.state] * 1e3) {
    serverCacheHits++;
    return reply(cached.data);
  }
  try {
    return reply(await runSingleFlight(cacheKey, async () => {
      const response = await fetchWithStrictTimeout(
        `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${espnId}`,
        { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0" }, timeoutMs: 6e3 }
      );
      if (!response.ok) throw new Error(`ESPN respondi\xF3 ${response.status}`);
      const center = parseBasketballCenter(await response.json());
      setCacheItem(cacheKey, center);
      return center;
    }));
  } catch (err) {
    if (cached) return reply(cached.data);
    return res.status(502).json({ success: false, error: err instanceof Error ? err.message : String(err) });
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
var LICENSE_MASTER_SECRET = process.env.LICENSE_MASTER_SECRET || (process.env.SUPABASE_SERVICE_ROLE_KEY ? crypto2.createHash("sha256").update(`${process.env.SUPABASE_SERVICE_ROLE_KEY}::GMETRICS_LICENSE_V5`).digest("hex") : IS_VERCEL2 || process.env.NODE_ENV === "production" ? crypto2.randomBytes(32).toString("hex") : "DEV_ONLY_LOCAL_LICENSE_HMAC_SALT");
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
function saveLicensesDb(list3) {
  try {
    fs2.writeFileSync(LICENSES_FILE, JSON.stringify(list3, null, 2), "utf8");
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
  const fullHmac = crypto2.createHmac("sha256", LICENSE_MASTER_SECRET).update(message).digest("hex");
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
  const expectedHmac = crypto2.createHmac("sha256", LICENSE_MASTER_SECRET).update(message).digest("hex").substring(0, 8).toUpperCase();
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
  const list3 = getLicensesDb();
  const nowMs = Date.now();
  const enriched = list3.map((item) => {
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
            latestRole = "client";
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
    const { email, displayName, deviceId, deviceName, fingerprint, accessToken, providerToken } = req.body || {};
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
      isFreeMode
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
        role: "client",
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
    const list3 = await loadUserFeedbackList(true);
    return res.json({ success: true, items: list3 });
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
