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
  const list4 = Array.isArray(match?.referees) ? match.referees : [];
  const main = list4.find((r) => String(r?.type || "").toUpperCase() === "REFEREE") || list4[0];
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
var list2 = (value) => Array.isArray(value) ? value : [];
var readableClock = (clock) => /^\d+(\.\d+)?$/.test(clock) ? `0:${String(Math.floor(Number(clock))).padStart(2, "0")}` : clock;
var seconds = (clock) => {
  const [a, b] = clock.split(":");
  return b === void 0 ? Number(a) || 0 : (Number(a) || 0) * 60 + (Number(b) || 0);
};
var periodEnd = (period) => period <= 4 ? period * 720 : 2880 + (period - 4) * 300;
function parseBasketballCenter(summary) {
  const header = summary?.header?.competitions?.[0];
  const eventId = String(summary?.header?.id || header?.id || "");
  const sides = ["home", "away"].map((key) => list2(header?.competitors).find((c) => c?.homeAway === key));
  if (!sides[0]?.team?.id || !sides[1]?.team?.id) throw new Error("Partido sin equipos");
  const ids = sides.map((c) => String(c.team.id));
  const pair = (read) => [read(ids[0], 0), read(ids[1], 1)];
  const ofTeam = (source, id) => list2(source).find((entry) => String(entry?.team?.id) === id);
  const rawState = header?.status?.type?.state;
  const state = rawState === "in" || rawState === "post" ? rawState : "pre";
  const names = /* @__PURE__ */ new Map();
  const players = pair(
    (id) => list2(list2(ofTeam(summary?.boxscore?.players, id)?.statistics)[0]?.athletes).flatMap((entry) => {
      const keys = list2(list2(ofTeam(summary?.boxscore?.players, id)?.statistics)[0]?.names);
      const stats2 = list2(entry?.stats);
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
  for (const play of list2(summary?.plays)) {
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
  const teamStats = pair((id) => new Map(list2(ofTeam(summary?.boxscore?.teams, id)?.statistics).map((s) => [s?.name, parseFloat(s?.displayValue)])));
  const stats = state === "pre" ? [] : STATS.flatMap(([key, label, unit]) => {
    const values = teamStats.map((m) => m.get(key));
    return values.every(Number.isFinite) ? [{ label, unit, values }] : [];
  });
  const startsAt = Date.parse(header?.date || "") || Infinity;
  const seen = /* @__PURE__ */ new Set();
  const series = list2(summary?.seasonseries).flatMap((s) => list2(s?.events)).flatMap((ev) => {
    const id = String(ev?.id || "");
    const host = list2(ev?.competitors).find((c) => c?.homeAway === "home");
    const guest = list2(ev?.competitors).find((c) => c?.homeAway === "away");
    const score = [parseInt(host?.score, 10), parseInt(guest?.score, 10)];
    if (!id || id === eventId || seen.has(id) || ev?.statusType?.completed !== true || !(Date.parse(ev.date) < startsAt)) return [];
    if (!score.every(Number.isFinite) || !ids.includes(String(host?.team?.id)) || !ids.includes(String(guest?.team?.id))) return [];
    seen.add(id);
    return [{ id, date: ev.date, sameHome: String(host.team.id) === ids[0], score }];
  }).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  return {
    state,
    periods: [0, 1].map((i) => list2(sides[i].linescores).map((l) => parseInt(l?.displayValue ?? l?.value, 10) || 0)),
    shots,
    leads,
    stats,
    players: state === "pre" ? [[], []] : players,
    leaders: pair((id) => list2(ofTeam(summary?.leaders, id)?.leaders).flatMap((l) => {
      const top = list2(l?.leaders)[0];
      return LEADERS[l?.name] && top?.athlete?.displayName ? [{ label: LEADERS[l.name], player: top.athlete.displayName, number: String(top.athlete.jersey || ""), value: String(top.displayValue || "") }] : [];
    })),
    form: pair((id) => list2(ofTeam(summary?.lastFiveGames, id)?.events).flatMap((g) => {
      const atHome = String(g?.homeTeamId) === id;
      const [scored, allowed] = (atHome ? [g?.homeTeamScore, g?.awayTeamScore] : [g?.awayTeamScore, g?.homeTeamScore]).map(Number);
      return g?.opponent?.displayName && Number.isFinite(scored) && Number.isFinite(allowed) ? [{ id: String(g.id), date: g.gameDate, won: scored > allowed, opponent: g.opponent.displayName, atHome, scored, allowed }] : [];
    }).sort((a, b) => Date.parse(b.date) - Date.parse(a.date))),
    series,
    absences: pair((id) => list2(ofTeam(summary?.injuries, id)?.injuries).flatMap((i) => i?.athlete?.displayName ? [{ player: i.athlete.displayName, out: i.status === "Out" }] : []))
  };
}

// src/services/liveCourt.ts
var list3 = (value) => Array.isArray(value) ? value : [];
var seconds2 = (play) => Date.parse(play?.wallclock || "") / 1e3;
var ACTIONS = {
  Pass: "Pase",
  Cross: "Centro",
  "Throw In": "Saque de banda",
  "Goal Kick": "Saque de arco",
  "Free Kick": "Cobro de falta",
  Clear: "Despeje",
  Interception: "Recuperaci\xF3n",
  Tackle: "Quite",
  Aerial: "Disputa a\xE9rea",
  "Ball touch": "Toque",
  Save: "Atajada",
  Claim: "Bal\xF3n al arquero",
  Punch: "Despeje de pu\xF1os",
  Out: "Bal\xF3n fuera",
  "Take On": "Regate",
  Dispossessed: "Pierde el bal\xF3n",
  "Blocked Pass": "Pase bloqueado",
  "Keeper Sweeper": "Salida del arquero",
  "Shot On Target": "Remate al arco",
  "Shot Off Target": "Remate desviado",
  "Shot Blocked": "Remate bloqueado",
  "Shot Hit Woodwork": "Remate al palo",
  Foul: "Falta",
  Offside: "Fuera de lugar",
  "Corner Awarded": "Tiro de esquina",
  "Yellow Card": "Tarjeta amarilla",
  "Red Card": "Tarjeta roja",
  Substitution: "Cambio"
};
var KINDS2 = {
  "Yellow Card": "amarilla",
  "Red Card": "roja",
  Substitution: "cambio",
  "Corner Awarded": "corner",
  Offside: "fuera",
  Foul: "falta"
};
function parseSoccerActions(plays, teamIds) {
  const ordered = plays.map((play, n) => ({ play, n, t: seconds2(play) })).filter((x) => Number.isFinite(x.t)).sort((a, b) => a.t - b.t || a.n - b.n);
  const events = [];
  for (const { play, t } of ordered) {
    if (play.shootout === true) continue;
    const type = String(play.type?.text || "");
    const text2 = String(play.text || "");
    const found = teamIds.indexOf(String(play.team?.$ref || "").match(/teams\/(\d+)/)?.[1] || play.team?.id || "");
    const side = found < 0 ? null : found;
    const base = { id: String(play.id), t, period: Number(play.period?.number) || 1, clock: String(play.clock?.displayValue || "") };
    const neutral = (kind, title, more = {}) => events.push({ ...base, side: null, kind, title, ...more });
    const last = events.at(-1)?.kind;
    if (type === "Kickoff") neutral("salto", "Empieza el partido", { at: [0.5, 0.5] });
    else if (/^Start 2nd Half/.test(type)) neutral("salto", "Empieza el segundo tiempo", { at: [0.5, 0.5] });
    else if (type === "Halftime") neutral("fin", "Descanso");
    else if (type === "Start Delay") {
      const hurt = text2.match(/injury (.+?) \(/)?.[1];
      if (last === "pausa") {
        if (hurt) events.at(-1).detail ||= `lesi\xF3n de ${hurt}`;
      } else neutral("pausa", "Partido detenido", hurt ? { detail: `lesi\xF3n de ${hurt}` } : {});
    } else if (type === "End Delay") {
      if (last !== "sigue") neutral("sigue", "Se reanuda el partido");
    } else if (/^VAR/.test(type)) {
      const verdict = /Decision: No Goal/i.test(text2) ? "gol anulado" : /Decision: Goal/i.test(text2) ? "el gol vale" : void 0;
      neutral("pausa", "Revisi\xF3n del VAR", { detail: verdict, key: "VAR" });
    } else if (side !== null) {
      const own = /^Own Goal/i.test(type);
      const penalty = /^Penalty/i.test(type);
      const goal = own || /^Goal( -|$)/i.test(type) || penalty && /Scored/i.test(type);
      if (!goal && !penalty && !ACTIONS[type]) continue;
      const kind = goal ? "gol" : penalty ? "penal" : KINDS2[type] || (/^Shot/.test(type) ? "remate" : "accion");
      const x = play.fieldPositionX;
      const y = play.fieldPositionY;
      const cornerKick = (type === "Cross" || type === "Pass") && x >= 99 && (y <= 1 || y >= 99);
      const name = own ? "Autogol" : goal ? penalty ? "Gol de penal" : "Gol" : penalty ? "Penal fallado" : cornerKick ? "Cobro del c\xF3rner" : ACTIONS[type];
      const who = text2.replace(/^(Own )?Goal!.*?\d\. /, "").replace(/^Own Goal by /, "").match(/^([^(]+?)(?: \(|,)/)?.[1];
      const apart = kind === "amarilla" || kind === "roja" || kind === "cambio";
      const event = { ...base, side, kind, title: who && !apart && kind !== "corner" ? `${name} de ${who}` : name };
      if (who && apart) event.detail = who;
      if (goal) event.made = true;
      if (goal || penalty || kind === "roja") event.key = own ? "Autogol" : goal ? penalty ? "Gol de penal" : "Gol" : penalty ? "Penal" : "Roja";
      const attack = side === 0 ? "home" : "away";
      if (kind !== "corner") {
        event.at = toField(attack, x, y);
        if (event.at) event.to = toField(attack, play.fieldPosition2X, play.fieldPosition2Y);
      }
      if (/^(Cross|Goal Kick|Free Kick)$/.test(type)) event.high = true;
      events.push(event);
    }
  }
  return events;
}
var courtSpot = (side, x, y) => {
  const along = (5.25 + y) / 94;
  return side === 0 ? [1 - along, x / 50] : [along, 1 - x / 50];
};
function parseBasketballActions(summary) {
  const teams = list3(summary?.header?.competitions?.[0]?.competitors);
  const ids = ["home", "away"].map((key) => String(teams.find((c) => c?.homeAway === key)?.team?.id || key));
  const names = /* @__PURE__ */ new Map();
  for (const team of list3(summary?.boxscore?.players)) for (const block of list3(team?.statistics)) for (const { athlete } of list3(block?.athletes)) {
    if (athlete?.id) names.set(String(athlete.id), athlete.shortName || athlete.displayName);
  }
  const events = [];
  for (const play of list3(summary?.plays)) {
    const t = seconds2(play);
    const period = Number(play?.period?.number) || 0;
    if (!Number.isFinite(t) || !period) continue;
    const type = String(play.type?.text || "").replace(/\s+/g, " ");
    const text2 = String(play.text || "").replace(/\s+/g, " ");
    const found = ids.indexOf(String(play.team?.id));
    const side = found < 0 ? null : found;
    const who = names.get(String(play.participants?.[0]?.athlete?.id));
    const by = (title) => who ? `${title} de ${who}` : title;
    const { x, y } = play.coordinate || {};
    const placed = x >= 0 && x <= 50 && y >= -6 && y <= 90;
    const made = play.scoringPlay === true;
    const add = (kind, title, more = {}) => events.push({ id: String(play.id), t, period, clock: readableClock(String(play.clock?.displayValue || "")), side, kind, title, ...more });
    if (/^Free Throw/.test(type) && side !== null) {
      const turn = type.match(/(\d) of (\d)/);
      add("libre", by(made ? "Tiro libre" : "Tiro libre fallado"), { made, points: 1, hoop: side, at: courtSpot(side, 25, 13.75), ...turn && { detail: `${turn[1]} de ${turn[2]}` } });
    } else if (play.shootingPlay && side !== null) {
      const three = Number(play.pointsAttempted) === 3 || /three point/i.test(text2);
      const feet = Number(text2.match(/(\d+)-foot/)?.[1]);
      add("tiro", by(three ? made ? "Triple" : "Triple fallado" : made ? "Canasta" : "Tiro fallado"), {
        made,
        points: three ? 3 : 2,
        ...feet && { detail: `desde ${(Math.round(feet * 3.048) / 10).toLocaleString("es-CO")} metros` },
        ...placed && { at: courtSpot(side, x, y), hoop: side }
      });
    } else if (/Rebound/.test(type)) add("rebote", who ? by("Rebote") : "Rebote del equipo");
    else if (/Offensive Foul Turnover/.test(type)) continue;
    else if (/Turnover|Traveling/.test(type)) {
      const thief = text2.match(/\((.+?) steals\)/)?.[1];
      add("perdida", by("Bal\xF3n perdido"), { ...thief && { detail: `robo de ${thief}` }, ...placed && side !== null && { at: courtSpot(side, x, y) } });
    } else if (/Foul|Charge/.test(type)) {
      const attack = /^Offensive/.test(type);
      const hard = /Flagrant/.test(type);
      const clear = placed && side !== null && /^(Shooting|Personal|Personal Take|Offensive) (Foul|Charge)$/.test(type);
      add("falta", by(hard ? "Falta flagrante" : attack ? "Falta en ataque" : "Falta"), { ...hard && { key: "Flagrante" }, ...clear && { at: courtSpot(attack ? side : side === 0 ? 1 : 0, x, y) } });
    } else if (/Timeout/.test(type)) add("pausa", "Tiempo muerto");
    else if (/Challenge|Review/.test(type)) add("pausa", "Revisi\xF3n en video", { detail: /Challenge/.test(type) ? "la pidi\xF3 el entrenador" : "la pidieron los \xE1rbitros", key: "Revisi\xF3n" });
    else if (/End Period/.test(type)) add("fin", period === 2 ? "Descanso" : period > 4 ? "Fin del tiempo extra" : `Fin del cuarto ${period}`, { side: null });
    else if (/End Game/.test(type)) add("final", "Partido terminado", { side: null });
    else if (/Jump/i.test(type)) add("salto", "Salto entre dos", { side: null, ...period === 1 && !events.length && { at: [0.5, 0.5] } });
  }
  return events;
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
  const list4 = {};
  const rc = req.headers?.cookie;
  if (!rc) return list4;
  rc.split(";").forEach((cookie) => {
    const parts = cookie.split("=");
    const key = parts.shift()?.trim();
    if (key) {
      list4[key] = decodeURIComponent(parts.join("="));
    }
  });
  return list4;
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
  const list4 = Array.from(set).filter(Boolean);
  try {
    fs.writeFileSync(DELETED_USERS_FILE, JSON.stringify(list4, null, 2), "utf8");
  } catch {
  }
  if (syncRemote && isSupabaseConfigured()) {
    setSupabaseKvCache("__deleted_users_v1__", list4).catch(() => {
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
var FORECAST_THEME = "match-forecast";
var forecastRowId = (id) => `forecast_v1:${id}`;
var FORECAST_CHUNK = 100;
async function readForecastRows(ids) {
  const chunks = Array.from({ length: Math.ceil(ids.length / FORECAST_CHUNK) }, (_, i) => ids.slice(i * FORECAST_CHUNK, (i + 1) * FORECAST_CHUNK));
  const found = {};
  await Promise.all(chunks.map(async (chunk) => {
    const { data, error } = await getSupabaseClient().from("sportstats_config").select("id, custom_logo_url").in("id", chunk.map(forecastRowId)).abortSignal(AbortSignal.timeout(4e3));
    if (error) throw new Error(error.message);
    for (const row of data ?? []) found[String(row.id).slice(forecastRowId("").length)] = JSON.parse(row.custom_logo_url);
  }));
  return found;
}
async function insertForecastRows(rows) {
  const { error } = await getSupabaseClient().from("sportstats_config").upsert(
    Object.entries(rows).map(([id, forecast]) => ({
      id: forecastRowId(id),
      admin_pin: "FORECAST_LOCK",
      support_name: "Pron\xF3stico guardado",
      custom_logo_url: JSON.stringify(forecast),
      color_theme: FORECAST_THEME,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    })),
    { onConflict: "id", ignoreDuplicates: true }
  ).abortSignal(AbortSignal.timeout(6e3));
  if (error) throw new Error(error.message);
}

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
  const mean2 = items.reduce((sum, it) => sum + it.value, 0) / n;
  const residuals = /* @__PURE__ */ new Map();
  for (const it of items) residuals.set(it.cluster, (residuals.get(it.cluster) ?? 0) + it.value - mean2);
  const matches = residuals.size;
  if (matches < 2) return { mean: mean2, low: null, high: null, picks: n, matches };
  const squares = Array.from(residuals.values()).reduce((sum, r) => sum + r * r, 0);
  const margin = 1.96 * (Math.sqrt(squares * (matches / (matches - 1))) / n);
  return { mean: mean2, low: mean2 - margin, high: mean2 + margin, picks: n, matches };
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
  const markets = Array.from(groups.entries()).map(([market, list4]) => {
    const summary = calculateBrierScore(list4);
    const rate = list4.filter((r) => Number(r.actual_result) === 1).length / list4.length;
    const baseBrier = rate * (1 - rate);
    return {
      market,
      summary,
      gap: calibrationGap(list4),
      skillVsBaseRate: baseBrier > 0 ? Number((1 - summary.brierScore / baseBrier).toFixed(3)) : null,
      vsClose: compareWithClose(list4)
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
function isBeforeKickoff(fixture, nowMs = Date.now()) {
  return fixture.status === "SCHEDULED" && Number(fixture.startTimestamp) > nowMs;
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
async function fetchMatchClosing(eventId, isBasketball2, fetchJson) {
  const unresolved = { resolved: false, closing: null, kickoffAt: null };
  if (!/^\d+$/.test(eventId)) return { resolved: true, closing: null, kickoffAt: null };
  const sport = isBasketball2 ? "basketball" : "soccer";
  const leagues = isBasketball2 ? BASKETBALL_LEAGUES : ["all"];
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
var BASKETBALL_PREFIX = "B:";
var isBasketball = (eventId) => eventId.startsWith(BASKETBALL_PREFIX);
function selectionLabel(c, m) {
  const unit = isBasketball(m.eventId) ? "puntos" : "goles";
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
      return `M\xE1s de ${c.line} ${unit}`;
    case "under":
      return `Menos de ${c.line} ${unit}`;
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
var sportOf = (eventId) => isBasketball(eventId) ? "B" : "S";
var isRecommended = (pick) => "day" in pick;
var MAX_PER_DAY = 3;
var BASE_PARTS = 20;
var DEFAULT_BASE = 2e4;
var MAX_ODD = 3.5;
var MAX_DISAGREEMENT = 10;
var MAX_PRICE_AGE_MS = 2 * 60 * 60 * 1e3;
var RESULT_WAIT_MS = 2 * 60 * 60 * 1e3;
var colombiaDay = (at) => new Date(at).toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
var NBA_POINTS_SPREAD = 13.5;
function basketballChance(forecast, { selection, line }) {
  if (selection === "home") return forecast.win[0];
  if (selection === "away") return forecast.win[1];
  const points = forecast.trial?.pts;
  if (!points || line === null || selection !== "over" && selection !== "under") return null;
  const [ourLine, overProb] = points;
  const p = Math.min(0.99, Math.max(0.01, overProb / 100));
  const shifted = Math.log(p / (1 - p)) + (ourLine - line) * 1.7 / NBA_POINTS_SPREAD;
  const over = 100 / (1 + Math.exp(-shifted));
  return selection === "over" ? over : 100 - over;
}
function forecastChance(forecast, bet) {
  if ("trial" in forecast) return basketballChance(forecast, bet);
  const { selection, line } = bet;
  const [home, draw, away] = ["win_home", "draw", "win_away"].map(
    (key) => forecast.win.options.find(([k]) => k === key)?.[2] ?? NaN
  );
  const under = forecast.goals.bars?.reduce((acc, p, goals2) => goals2 < (line ?? NaN) ? acc + p : acc, 0) ?? NaN;
  const [bttsKey, , bttsProb] = forecast.btts;
  const bttsYes = bttsKey === "btts_yes" ? bttsProb : 100 - bttsProb;
  const chance = {
    home,
    draw,
    away,
    home_or_draw: home + draw,
    home_or_away: home + away,
    draw_or_away: draw + away,
    over: 100 - under,
    under,
    btts_yes: bttsYes,
    btts_no: 100 - bttsYes
  };
  const result = chance[selection];
  return Number.isFinite(result) ? result : null;
}
var strength = (c) => c.edgePct / (c.odd - 1);
function comparedToday(matches, sport, now) {
  return matches.filter(
    (m) => sportOf(m.eventId) === sport && Date.parse(m.kickoffAt) > now && colombiaDay(m.kickoffAt) === colombiaDay(now) && m.comparisons.some((c) => c.book === "Betplay")
  );
}
function chooseRecommended(options) {
  const { sport, matches, forecasts, now } = options;
  const day = colombiaDay(now);
  const savedToday = options.saved.filter(isRecommended).filter((p) => p.day === day && sportOf(p.legs[0].eventId) === sport);
  const usedIds = new Set(savedToday.map((p) => p.id));
  const usedEvents = new Set(savedToday.map((p) => p.legs[0].eventId));
  const freeIds = Array.from({ length: MAX_PER_DAY }, (_, i) => `rec:${sport}:${day}:${i + 1}`).filter((id) => !usedIds.has(id));
  const isGood = (match, c) => {
    const forecast = forecasts.get(match.eventId);
    const ours = forecast ? forecastChance(forecast, c) : null;
    return c.book === "Betplay" && c.edgePct >= MIN_VALUE_PCT && c.edgePct < SUSPICIOUS_VALUE_PCT && c.odd <= MAX_ODD && now - Date.parse(c.takenAt ?? "") <= MAX_PRICE_AGE_MS && ours !== null && ours >= c.fairProbPct - MAX_DISAGREEMENT;
  };
  return comparedToday(matches, sport, now).filter((m) => !usedEvents.has(m.eventId)).flatMap((match) => {
    const price = match.comparisons.filter((c) => isGood(match, c)).sort((a, b) => strength(b) - strength(a))[0];
    return price ? [{ match, price }] : [];
  }).sort((a, b) => strength(b.price) - strength(a.price)).slice(0, freeIds.length).map(({ match, price }, i) => {
    const { eventId, kickoffAt, league, home, away, homeLogo, awayLogo } = match;
    const needed = Math.ceil((1 + MIN_VALUE_PCT / 100) / (price.fairProbPct / 100) * 100) / 100;
    return {
      id: freeIds[i],
      day,
      legs: [{
        eventId,
        kickoffAt,
        league,
        home,
        away,
        homeLogo,
        awayLogo,
        selection: price.selection,
        line: price.line,
        label: selectionLabel(price, match),
        odd: price.odd,
        fairProbPct: price.fairProbPct,
        result: "pending"
      }],
      odd: price.odd,
      fairProbPct: price.fairProbPct,
      minOdd: Math.min(price.odd, needed),
      stake: DEFAULT_BASE / BASE_PARTS,
      takenAt: price.takenAt,
      betplayUrl: match.betplayUrl ?? null,
      createdAt: new Date(now).toISOString(),
      status: "pending",
      profit: 0
    };
  });
}
function parseFinalScore(payload, sport = "S") {
  const competition = payload?.header?.competitions?.[0];
  const status = competition?.status?.type;
  const name = String(status?.name || "");
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|FORFEIT/.test(name)) return "void";
  if (status?.completed !== true) return null;
  const goalsOf = (side) => {
    const team = (competition.competitors ?? []).find((c) => c?.homeAway === side);
    const score = Number.parseInt(team?.score, 10);
    if (sport === "B") return score > 0 ? score : null;
    const halves = (Array.isArray(team?.linescores) ? team.linescores : []).slice(0, 2).map((l) => Number.parseInt(l?.displayValue ?? l?.value, 10));
    if (halves.length === 2 && halves.every(Number.isInteger)) return halves[0] + halves[1];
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
  "3945": ["40"],
  NBA: ["132"]
};
var PRIORITY_LEAGUES = /* @__PURE__ */ new Set(["650", "8313", "783", "5454", "NBA"]);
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
var BASKETBALL_SPORT_ID = 11;
var NBA_WINNER = { id: "111", line: null, outcomes: [["111", "home"], ["112", "away"]] };
var NBA_TOTALS = Array.from({ length: 80 }, (_, i) => goals(11166 + 2 * i, 180.5 + i));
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
function marketsOf(reference) {
  if (Number(reference?.sportId) !== BASKETBALL_SPORT_ID) return MARKETS;
  const [main] = NBA_TOTALS.flatMap((market) => {
    const [over, under] = activePrices(reference, PINNACLE, market);
    return over && under ? [{ market, gap: Math.abs(over - under) }] : [];
  }).sort((a, b) => a.gap - b.gap);
  return main ? [NBA_WINNER, main.market] : [NBA_WINNER];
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
    const comparisons = marketsOf(reference).flatMap((market) => {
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
function pendingTournaments(fixtures, snapshots, now, maxAgeMs) {
  const score = /* @__PURE__ */ new Map();
  for (const f of fixtures) {
    const kickoff = Date.parse(f.kickoffAt);
    if (!(kickoff > now && kickoff - now <= WINDOW_MS)) continue;
    for (const id of TOURNAMENTS_BY_ESPN_LEAGUE[f.espnLeagueId] ?? []) {
      score.set(id, (score.get(id) ?? 0) + (PRIORITY_LEAGUES.has(f.espnLeagueId) ? 1e3 : 1));
    }
  }
  return Array.from(score.entries()).filter(([id]) => !(now - (snapshots[id]?.takenAt ?? 0) < maxAgeMs)).sort((a, b) => b[1] - a[1]).map(([id]) => id);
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
  const pending = pendingTournaments(fixtures, snapshots, now, options.maxAgeMs ?? SNAPSHOT_TTL_MS);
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
    forecast: raw.forecast || void 0,
    basis: raw.basis || void 0,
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

// src/services/math/regressionModels.ts
function logisticSigmoid(z) {
  if (z < -40) return 0;
  if (z > 40) return 1;
  return 1 / (1 + Math.exp(-z));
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
function factorial(n) {
  let res = 1;
  for (let i = 2; i <= n; i++) res *= i;
  return res;
}
function poissonPMF(lambda, k) {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return Math.pow(lambda, k) * Math.exp(-lambda) / factorial(k);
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
  const home3PA = basePace * (homeTeam.threePointAttemptRate || 0.4);
  const away3PA = basePace * (awayTeam.threePointAttemptRate || 0.4);
  const projHome3PM = Math.round(home3PA * ((homeTeam.threePointPct || 36.5) / 100) * 10) / 10;
  const projAway3PM = Math.round(away3PA * ((awayTeam.threePointPct || 36.5) / 100) * 10) / 10;
  const projTotal3PM = Math.round((projHome3PM + projAway3PM) * 10) / 10;
  const threePointLine = Math.floor(projTotal3PM) - 0.5;
  const over3PMProb = poissonOver(projTotal3PM, threePointLine);
  const under3PMProb = Math.round((100 - over3PMProb) * 10) / 10;
  const threePointersMarket = {
    projectedHome3PM: projHome3PM,
    projectedAway3PM: projAway3PM,
    projectedTotal3PM: projTotal3PM,
    threePointLine,
    over3PMProb,
    under3PMProb
  };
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

// src/services/basketballTopics.ts
var isNBA = (f) => (f.league?.name || "NBA") === "NBA";
var round12 = (n) => Math.round(n * 10) / 10;
function basketballForecast(f, a) {
  const save = (line, overProb, expected) => [line, round12(overProb), Math.round(expected)];
  const period = (key) => {
    const q = a.quarterProjections.find((x) => x.quarter === key);
    return q && save(q.overLine, q.overProb, q.projectedTotal);
  };
  const threes = a.threePointersMarket;
  const q1 = period("Q1");
  const h1 = period("1H");
  let trial = null;
  if (isNBA(f) && threes && q1 && h1) {
    const line = Math.max(16.5, threes.threePointLine - 2);
    trial = {
      pts: save(a.fairTotalLine, a.overTotalProb, a.preMatchTotalPoints ?? a.projectedTotalPoints),
      thr: save(line, poissonOver(threes.projectedTotal3PM, line), threes.projectedTotal3PM),
      q1,
      h1
    };
  }
  return {
    win: [round12(a.pHomeWin), round12(a.pAwayWin)],
    score: [Math.round(a.preMatchHomeScore ?? a.projectedHomeScore), Math.round(a.preMatchAwayScore ?? a.projectedAwayScore)],
    trial
  };
}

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
    restDays: 2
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
    restDays: 1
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
    restDays: 1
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
    restDays: 2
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
    restDays: 1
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
    restDays: 2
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
    restDays: 1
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
    restDays: 2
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
    restDays: 2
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
    restDays: 1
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
    restDays: 2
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
    restDays: 2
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
    restDays: 1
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
    restDays: 1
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
    restDays: 2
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
    restDays: 1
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
    restDays: 1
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
    restDays: 1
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
    restDays: 2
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
    restDays: 1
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
    restDays: 1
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
    restDays: 1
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
    restDays: 1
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
    restDays: 1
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
    restDays: 1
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
    restDays: 1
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
    restDays: 1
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
    restDays: 1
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
    restDays: 1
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
    restDays: 1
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
    nickname: shortTeamName,
    color: team.color,
    alternateColor: team.alternateColor
  };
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
    const statusName = String(ev.status?.type?.name || "");
    const offLabel = /POSTPONED/.test(statusName) ? "Aplazado" : /CANCEL/.test(statusName) ? "Cancelado" : /SUSPENDED|ABANDONED/.test(statusName) ? "Suspendido" : void 0;
    let status = "SCHEDULED";
    if (offLabel) {
      status = "SCHEDULED";
    } else if (state === "in") {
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
      forecast: ev.forecast || void 0,
      homeEspnId: String(homeComp.team?.id || ""),
      awayEspnId: String(awayComp.team?.id || ""),
      date: dateStr,
      time: timeStr,
      startTimestamp: Number.isFinite(matchDate.getTime()) ? matchDate.getTime() : void 0,
      status,
      offLabel,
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
      homeTeam,
      awayTeam,
      arena: {
        name: comp.venue?.fullName || "",
        city: comp.venue?.address?.city || homeTeam.city
      },
      currentOdds,
      actualThrees: homeThrees !== void 0 && awayThrees !== void 0 ? { home: homeThrees, away: awayThrees } : void 0,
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

// src/services/soccerModel.ts
var HALF_LIFE = 120 * 864e5;
var EPOCH = Date.parse("2026-07-01T00:00:00Z");
var weightAt = (t) => 2 ** ((t - EPOCH) / HALF_LIFE);
var L = { w: 0, hg: 1, ag: 2, home: 3, draw: 4, g15: 5, g25: 6, g35: 7, btts: 8, sw: 9, corners: 10, c75: 11, c85: 12, c95: 13, c105: 14, cards: 15, k35: 16, k45: 17 };
var L_SIZE = 18;
var T_SIZE = 8;
var ALL = "*";
var LEAGUE_PRIOR = 30;
var TEAM_PRIOR = 8;
var MIN_TEAM = 3;
var MIN_STATS = 3;
var FIT = { diff: 1, total: 0.4, league: 1, corners: 0.3, cards: 0.7, cornersSpread: 200, cardsSpread: 200 };
var mean = (own, ownWeight, prior, strength2) => (own + prior * strength2) / (ownWeight + strength2);
function leagueNormals(h, league, now) {
  const k = weightAt(now);
  const all = h.leagues[ALL];
  const own = h.leagues[league] || [];
  const at = (i, weight) => {
    const general = all?.[weight] ? all[i] / all[weight] : 0;
    return mean((own[i] || 0) / k, (own[weight] || 0) / k, general, LEAGUE_PRIOR);
  };
  const g = (i) => at(i, L.w);
  const s = (i) => at(i, L.sw);
  const [home, draw] = [g(L.home), g(L.draw)];
  return {
    league: { goals: [g(L.hg), g(L.ag)], corners: s(L.corners), cards: s(L.cards) },
    normal: {
      win_home: home,
      win_away: 1 - home - draw,
      dc_1x: home + draw,
      dc_x2: 1 - home,
      btts_yes: g(L.btts),
      "goals_over1.5": g(L.g15),
      "goals_over2.5": g(L.g25),
      "goals_over3.5": g(L.g35),
      "corners_over7.5": s(L.c75),
      "corners_over8.5": s(L.c85),
      "corners_over9.5": s(L.c95),
      "corners_over10.5": s(L.c105),
      "cards_over3.5": s(L.k35),
      "cards_over4.5": s(L.k45)
    },
    hasStats: (own[L.sw] || 0) / k >= 15
  };
}
function addMatch(h, m) {
  const w = weightAt(m.t);
  const [hg, ag] = m.goals;
  const total = hg + ag;
  const known = h.leagues[ALL]?.[L.w] ? leagueNormals(h, m.league, m.t).league.goals : [1.5, 1.2];
  const stats = m.corners !== null && m.cards !== null;
  const team = (id, gf, ga, xf, xa) => {
    const row = h.teams[`${m.league}:${id}`] ||= Array(T_SIZE).fill(0);
    [1, gf, xf, ga, xa, stats ? 1 : 0, stats ? m.corners : 0, stats ? m.cards : 0].forEach((v, i) => {
      row[i] += v * w;
    });
  };
  team(m.home, hg, ag, known[0], known[1]);
  team(m.away, ag, hg, known[1], known[0]);
  const c = m.corners ?? 0;
  const k = m.cards ?? 0;
  const values = [
    1,
    hg,
    ag,
    hg > ag,
    hg === ag,
    total > 1,
    total > 2,
    total > 3,
    hg > 0 && ag > 0,
    ...stats ? [1, c, c > 7, c > 8, c > 9, c > 10, k, k > 3, k > 4] : Array(9).fill(0)
  ].map(Number);
  for (const key of [m.league, ALL]) {
    const row = h.leagues[key] ||= Array(L_SIZE).fill(0);
    values.forEach((v, i) => {
      row[i] += v * w;
    });
  }
}
var round = (x) => Math.round(x * 1e3) / 1e3;
function basisOf(h, league, home, away, now) {
  if (!h.leagues[ALL]) return void 0;
  const k = weightAt(now);
  const { normal, league: avg, hasStats } = leagueNormals(h, league, now);
  for (const key of Object.keys(normal)) normal[key] = round(normal[key]);
  const H = h.teams[`${league}:${home}`];
  const A = h.teams[`${league}:${away}`];
  const basis = { goals: null, corners: null, cards: null, hasStats, normal, league: avg };
  if (!H || !A) return basis;
  if (H[0] / k >= MIN_TEAM && A[0] / k >= MIN_TEAM) {
    const rate = (row, got, expected) => (row[got] / k + TEAM_PRIOR) / (row[expected] / k + TEAM_PRIOR);
    const rawHome = Math.log(rate(H, 1, 2) * rate(A, 3, 4));
    const rawAway = Math.log(rate(A, 1, 2) * rate(H, 3, 4));
    const both = (rawHome + rawAway) / 2 * FIT.total;
    const gap = (rawHome - rawAway) / 2 * FIT.diff;
    basis.goals = [both + gap, both - gap].map((x, i) => round(Math.min(5, Math.max(0.2, avg.goals[i] * Math.exp(x)))));
  }
  if (hasStats && H[5] / k >= MIN_STATS && A[5] / k >= MIN_STATS) {
    const expected = (i, normalValue, keep) => {
      const ratio = (row) => mean(row[i] / k, row[5] / k, normalValue, TEAM_PRIOR) / normalValue;
      return round(normalValue * (ratio(H) * ratio(A)) ** keep);
    };
    basis.corners = expected(6, avg.corners, FIT.corners);
    basis.cards = expected(7, avg.cards, FIT.cards);
  }
  return basis;
}
var poisson = (mean2, size = 16) => {
  const out = [Math.exp(-mean2)];
  for (let i = 1; i < size; i++) out.push(out[i - 1] * mean2 / i);
  return out;
};
function fromGoals(home, away) {
  const h = poisson(home);
  const a = poisson(away);
  const totals = Array(7).fill(0);
  let [win, draw, lose, both] = [0, 0, 0, 0];
  let [top, score] = [0, [0, 0]];
  h.forEach((x, i) => a.forEach((y, j) => {
    const p = x * y;
    if (i > j) win += p;
    else if (i === j) draw += p;
    else lose += p;
    if (i && j) both += p;
    totals[Math.min(6, i + j)] += p;
    if (p > top) {
      top = p;
      score = [i, j];
    }
  }));
  return { win, draw, lose, both, totals, score: [score[0], score[1], top] };
}
var bisect = (low, high, tooLow) => {
  for (let i = 0; i < 28; i++) {
    const mid = (low + high) / 2;
    if (tooLow(mid)) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
};
var usable = (odds) => odds.every((o) => typeof o === "number" && Number.isFinite(o) && o > 1);
function overLine(expected, line, spread) {
  let p = (spread / (spread + expected)) ** spread;
  let sum = 0;
  for (let k = 0; k <= Math.floor(line); k++) {
    sum += p;
    p *= (k + spread) / (k + 1) * (expected / (spread + expected));
  }
  return 1 - sum;
}
var GENERAL = { goals: [1.5, 1.2], corners: 9.5, cards: 4.2 };
function leagueResult(r, basis) {
  const own = [r.win, r.draw, r.lose];
  if (!basis) return own;
  const { win_home: home, win_away: away } = basis.normal;
  const typical = fromGoals(...basis.league.goals);
  const fixed = [home / typical.win, (1 - home - away) / typical.draw, away / typical.lose].map((ratio, i) => own[i] * ratio ** FIT.league);
  const sum = fixed.reduce((s, x) => s + x, 0);
  return fixed.map((x) => x / sum);
}
function soccerChances(basis, odds) {
  const avg = basis?.league || GENERAL;
  let goals2 = basis?.goals || avg.goals;
  let source = basis?.goals ? "history" : "none";
  let market = null;
  const line = odds?.overUnder;
  const winner = [odds?.homeOdds, odds?.drawOdds, odds?.awayOdds];
  if (usable(winner)) {
    const margin = winner.reduce((s, o) => s + 1 / o, 0);
    if (margin >= 0.97 && margin <= 1.25) {
      market = winner.map((o) => 1 / o / margin);
      let total = goals2[0] + goals2[1];
      const sides = [odds?.overOdds, odds?.underOdds];
      const hasTotal = Boolean(line) && usable(sides);
      if (hasTotal) {
        const [o, u] = sides;
        const over = 1 / o / (1 / o + 1 / u);
        total = bisect(0.5, 7, (mean2) => {
          const p = poisson(mean2, 20);
          const above = p.reduce((s, x, i) => s + (i > line ? x : 0), 0);
          const exact = p.reduce((s, x, i) => s + (i === line ? x : 0), 0);
          return above / (1 - exact) < over;
        });
      }
      const share = bisect(0.03, 0.97, (s) => {
        const r2 = fromGoals(total * s, total * (1 - s));
        return r2.win - r2.lose < market[0] - market[2];
      });
      goals2 = [total * share, total * (1 - share)];
      if (hasTotal || source === "history") source = "odds";
    }
  }
  const r = fromGoals(...goals2);
  const [win, draw, lose] = market || leagueResult(r, basis);
  const from = (n) => r.totals.slice(n).reduce((s, x) => s + x, 0);
  const corners = { expected: basis?.corners ?? avg.corners, own: basis?.corners != null };
  const cards = { expected: basis?.cards ?? avg.cards, own: basis?.cards != null };
  const chance = {
    win_home: win,
    draw,
    win_away: lose,
    dc_1x: win + draw,
    dc_x2: lose + draw,
    btts_yes: r.both,
    "goals_over1.5": from(2),
    "goals_over2.5": from(3),
    "goals_over3.5": from(4)
  };
  for (const x of [7.5, 8.5, 9.5, 10.5]) chance[`corners_over${x}`] = overLine(corners.expected, x, FIT.cornersSpread);
  for (const x of [3.5, 4.5]) chance[`cards_over${x}`] = overLine(cards.expected, x, FIT.cardsSpread);
  return { source, chance, goals: goals2, totals: r.totals, score: r.score, corners, cards };
}
var PICK_RULE = { min: 0.7, max: 0.85, above: 0.05 };
var lastResort = (p) => Number(p.key.startsWith("dc_"));
function recommend(c, basis) {
  if (c.source === "none" || !basis) return null;
  const list4 = [];
  for (const [id, normal] of Object.entries(basis.normal)) {
    if (id.startsWith("corners") && !c.corners.own) continue;
    if (id.startsWith("cards") && !c.cards.own) continue;
    const [, key, line] = id.match(/^(.+?)(\d+\.\d)?$/) || [];
    const value = line ? Number(line) : null;
    list4.push({ key, line: value, prob: c.chance[id], normal });
    if (line) list4.push({ key: key.replace("over", "under"), line: value, prob: 1 - c.chance[id], normal: 1 - normal });
    else if (key === "btts_yes") list4.push({ key: "btts_no", line: null, prob: 1 - c.chance[id], normal: 1 - normal });
  }
  return list4.filter((p) => p.prob >= PICK_RULE.min && p.prob <= PICK_RULE.max && p.prob - p.normal >= PICK_RULE.above).sort((a, b) => lastResort(a) - lastResort(b) || b.prob - b.normal - (a.prob - a.normal))[0] || null;
}

// src/services/soccerTopics.ts
var option = (key, line, prob) => [key, line, Math.round(prob * 10) / 10];
function soccerForecast(f) {
  const c = soccerChances(f.basis, f.externalOdds);
  const rec = recommend(c, f.basis);
  const chanceOf = (key, line) => key.endsWith("_under") ? 1 - c.chance[`${key.replace("under", "over")}${line}`] : c.chance[`${key}${line ?? ""}`];
  const normalOf = (key, line) => {
    const over = f.basis?.normal[`${key.replace("under", "over")}${line}`] ?? 0.5;
    return key.endsWith("_under") ? 1 - over : over;
  };
  const topic = (lines, more) => {
    const gain = lines.map(([key, line]) => chanceOf(key, line) >= 0.55 ? chanceOf(key, line) - normalOf(key, line) : -1);
    return { options: lines.map(([key, line]) => option(key, line, chanceOf(key, line) * 100)), best: gain.indexOf(Math.max(...gain)), ...more };
  };
  const win = ["win_home", "draw", "win_away"].map((key) => option(key, null, c.chance[key] * 100));
  const both = c.chance.btts_yes;
  return {
    v: 2,
    source: c.source,
    score: [c.score[0], c.score[1], Math.round(c.score[2] * 1e3) / 10],
    ...rec && { normal: Math.round(rec.normal * 100) },
    rec: rec && option(rec.key, rec.line, rec.prob * 100),
    win: { options: win, best: win.reduce((best, o, i) => o[2] > win[best][2] ? i : best, 0), average: c.source === "none" && !f.externalOdds },
    goals: {
      ...topic([["goals_over", 1.5], ["goals_over", 2.5], ["goals_under", 3.5]], { average: c.source === "none" }),
      expected: Math.round((c.goals[0] + c.goals[1]) * 10) / 10,
      bars: c.totals.map((x) => Math.round(x * 1e3) / 10)
    },
    corners: topic([["corners_over", 7.5], ["corners_over", 9.5], ["corners_under", 10.5]], { expected: Math.round(c.corners.expected), average: !c.corners.own }),
    cards: topic([["cards_over", 3.5], ["cards_over", 4.5], ["cards_under", 4.5]], { expected: Math.round(c.cards.expected), average: !c.cards.own }),
    btts: both >= 0.5 ? option("btts_yes", null, both * 100) : option("btts_no", null, (1 - both) * 100)
  };
}

// src/services/forecastStore.ts
var AHEAD_MS = 26 * 60 * 60 * 1e3;
var soccerEntry = (raw) => ({
  id: raw?.espnEventId ? `S:${raw.espnEventId}` : "",
  kickoff: String(raw?.fixture?.status?.short).toUpperCase() === "NS" ? Number(raw.fixture.timestamp || 0) * 1e3 : 0,
  forecast: () => {
    const f = mapApiSportsFixture({ ...raw, forecast: void 0 }, "");
    return f.status === "SCHEDULED" ? soccerForecast(f) : null;
  }
});
var basketballEntry = (ev) => ({
  id: ev?.id ? `B:${ev.id}` : "",
  kickoff: String(ev?.status?.type?.state).toLowerCase() === "pre" ? Date.parse(ev.date) || 0 : 0,
  forecast: () => {
    const f = convertESPNEventToNBAMatch({ ...ev, forecast: void 0 }, "");
    return f?.status === "SCHEDULED" ? basketballForecast(f, calculateNBAAnalysis(f)) : null;
  }
});
function createForecastStore(rows, now = Date.now) {
  const known = /* @__PURE__ */ new Map();
  const readInto = async (ids) => {
    const found = await rows.read(ids);
    ids.forEach((id) => found[id] && known.set(id, found[id]));
  };
  return async function attach(list4, entryOf) {
    if (known.size > 5e3) known.clear();
    const entries = list4.map((item) => ({ item, ...entryOf(item) }));
    const missing = entries.filter((e) => e.id && !known.has(e.id));
    try {
      if (missing.length) {
        await readInto(missing.map((e) => e.id));
        const fresh = {};
        for (const e of missing) {
          if (known.has(e.id)) continue;
          if (e.kickoff <= now()) known.set(e.id, null);
          else if (e.kickoff <= now() + AHEAD_MS) {
            try {
              const forecast = e.forecast();
              if (forecast) fresh[e.id] = { ...forecast, at: now() };
            } catch {
            }
          }
        }
        for (const e of missing) if (fresh[e.id] && e.kickoff <= now()) delete fresh[e.id];
        const ids = Object.keys(fresh);
        if (ids.length) {
          await rows.insert(fresh);
          await readInto(ids);
        }
      }
    } catch (err) {
      console.warn("[Pron\xF3sticos] No se pudieron leer o guardar:", err instanceof Error ? err.message : err);
    }
    for (const { item, id } of entries) {
      const saved = known.get(id);
      if (saved) item.forecast = saved;
      else delete item.forecast;
    }
    return list4;
  };
}

// src/services/soccerHistory.ts
function playedMatch(ev) {
  if (ev?.status?.type?.name !== "STATUS_FULL_TIME" || /friendl/i.test(ev?.season?.slug || "")) return null;
  const comp = ev.competitions?.[0];
  const side = (which) => comp?.competitors?.find((c) => c.homeAway === which);
  const [home, away] = [side("home"), side("away")];
  const league = String(ev.uid || "").match(/~l:(\d+)/)?.[1];
  const goals2 = [parseInt(home?.score, 10), parseInt(away?.score, 10)];
  if (!league || !home?.team?.id || !away?.team?.id || !goals2.every(Number.isFinite)) return null;
  const won = (c) => Number(c.statistics?.find((s) => s.name === "wonCorners")?.displayValue);
  const corners = won(home) + won(away);
  const stats = corners > 0;
  const cards = (comp.details || []).filter((d) => d.yellowCard || d.redCard).length;
  return { t: Date.parse(ev.date), league, home: String(home.team.id), away: String(away.team.id), goals: goals2, corners: stats ? corners : null, cards: stats ? cards : null };
}
var DAY = 864e5;
var nextDay = (date, n = 1) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
async function catchUp(history, until, loadDay, maxDays = 12) {
  let next = history;
  for (let i = 0; i < maxDays && next.through < until; i++) {
    const day = nextDay(next.through);
    let events;
    try {
      events = await loadDay(day);
    } catch {
      break;
    }
    const copy = structuredClone(next);
    events.map(playedMatch).filter((m) => Boolean(m)).sort((a, b) => a.t - b.t).forEach((m) => addMatch(copy, m));
    copy.through = day;
    next = copy;
  }
  return next;
}
function attachBasis(list4, history, now = Date.now()) {
  for (const f of list4) {
    const { home, away } = f.teams || {};
    if (f.espnLeagueId && home?.id && away?.id) f.basis = basisOf(history, String(f.espnLeagueId), String(home.id), String(away.id), now);
  }
  return list4;
}

// src/data/soccerHistory.json
var soccerHistory_default = { through: "2027-01-01", teams: { "20221:22287": [3.4153, 8.9068, 4.9369, 4.7511, 4.9372, 0, 0, 0], "20221:2716": [1.088, 0, 1.3056, 5.4401, 1.632, 0, 0, 0], "660:21843": [26.916, 38.692, 39.234, 24.046, 33.072, 26.916, 255, 101.27], "660:9292": [36.727, 40.342, 46.595, 47.83, 51.85, 36.727, 389.04, 207.2], "19874:8089": [3.403, 3.4498, 6.3252, 3.4947, 3.1082, 0, 0, 0], "19874:131794": [1.0888, 0, 0, 1.0888, 3.2658, 0, 0, 0], "19874:131796": [1.089, 1.089, 2.4935, 2.178, 0, 0, 0, 0], "19874:2547": [3.3966, 2.178, 3.1565, 2.2691, 5.5209, 0, 0, 0], "20221:21001": [1.0891, 1.0891, 2.2828, 2.1781, 0.52717, 0, 0, 0], "20221:18283": [3.4163, 3.3658, 3.8234, 6.9312, 5.834, 2.3272, 23.32, 8.1694], "606:448": [2.198, 7.7418, 3.2359, 6.6135, 2.5782, 2.198, 16.475, 4.3568], "606:202": [1.0892, 2.1784, 0.87161, 1.0892, 1.96, 1.0892, 8.7136, 4.3568], "19874:21943": [2.2233, 9.9376, 3.546, 4.4916, 2.386, 0, 0, 0], "19874:19250": [1.0892, 1.0892, 1.0895, 6.5352, 1.7695, 0, 0, 0], "19874:8281": [1.0892, 0, 2.5271, 2.1784, 1.0894, 0, 0, 0], "19874:2528": [4.7167, 2.1784, 5.8039, 3.6275, 7.5857, 1.2718, 16.533, 8.9026], "660:131702": [26.905, 32.895, 35.777, 33.822, 34.489, 26.905, 254.59, 124.03], "660:4812": [36.644, 36.812, 47.505, 38.203, 48.547, 36.644, 374.84, 159.55], "660:9283": [36.731, 44.59, 48.545, 37.313, 47.617, 34.845, 323.18, 132.74], "660:4816": [36.702, 43.88, 47.676, 35.69, 48.603, 31.336, 340.99, 161.11], "620:6051": [37.73, 49.706, 55.381, 32.235, 57.614, 29.02, 274.86, 186.15], "620:22137": [37.729, 35.887, 55.334, 78.328, 57.431, 28.999, 256.69, 117.56], "19915:21821": [28.323, 38.558, 42.87, 37.948, 43.125, 28.323, 300.83, 135.86], "19915:131580": [26.942, 39.956, 41.283, 44.128, 40.668, 26.942, 315.73, 161.97], "8301:18206": [23.76, 28.031, 35.264, 41.234, 34.105, 23.76, 265.02, 50.598], "8301:131562": [23.791, 39.656, 33.464, 48.982, 36.157, 23.791, 186.47, 58.472], "4002:21822": [24.925, 56.423, 34.112, 34.774, 32.746, 24.925, 256.41, 102.9], "4002:19408": [30.086, 56.351, 40.422, 30.728, 40.382, 30.086, 278.95, 166.42], "4002:18159": [24.013, 35.586, 32.561, 42.102, 32.507, 24.013, 217.46, 114.91], "4002:17360": [26.774, 25.532, 35.487, 43.81, 36.532, 26.774, 264.5, 97.389], "19915:20000": [29.512, 40.184, 44.809, 42.62, 44.608, 29.512, 298.04, 152.32], "19915:22526": [23.091, 24.684, 33.309, 44.443, 36.302, 23.091, 226.34, 149.12], "4002:131578": [22.281, 17.658, 30.361, 55.004, 29.434, 22.281, 212.95, 103.57], "4002:17827": [24.359, 26.154, 32.514, 21.558, 32.659, 24.359, 177.47, 63.298], "8301:15364": [29.266, 39.644, 42.622, 26.436, 42.24, 29.266, 215.03, 68.692], "8301:15365": [31.648, 47.209, 47.026, 35.199, 45.153, 31.648, 330.59, 88.668], "19915:19995": [32.045, 49.736, 50.426, 29.293, 46.918, 32.045, 298.49, 179.8], "19915:17545": [26.82, 39.091, 41.298, 59.908, 39.988, 26.82, 290.32, 131.37], "620:2687": [37.749, 81.194, 56.563, 55.671, 56.198, 28.995, 308.23, 150.84], "620:2682": [37.678, 57.939, 55.466, 53.112, 57.044, 28.921, 286.84, 184.51], "660:2686": [37.474, 44.121, 49.63, 43.899, 48.453, 33.776, 313.85, 197.16], "660:11124": [26.924, 34.209, 34.169, 35.133, 35.661, 26.924, 207.16, 133.25], "20221:3726": [8.6737, 12.138, 13.504, 11.621, 12.129, 5.0563, 57.622, 13.523], "20221:551": [1.0945, 1.0945, 0.99672, 2.1889, 2.1101, 0, 0, 0], "20221:19248": [4.759, 4.571, 7.2235, 4.759, 6.6861, 0, 0, 0], "20221:7759": [1.0947, 1.0947, 1.0042, 3.2841, 2.1195, 0, 0, 0], "20221:20718": [5.9369, 6.8468, 9.1897, 8.6895, 8.2003, 2.5154, 18.8, 7.5897], "20221:21945": [1.0947, 0, 1.0107, 3.2841, 2.2017, 0, 0, 0], "20221:2493": [3.4215, 1.0947, 5.7979, 1.1399, 4.1388, 2.3268, 29.297, 8.1203], "20221:2948": [1.0947, 0, 0.94601, 1.0947, 2.2753, 0, 0, 0], "20221:18751": [1.0947, 0, 2.2074, 0, 0.88766, 0, 0, 0], "20221:615": [4.7522, 4.8416, 6.5895, 7.4686, 7.3746, 2.5239, 25.189, 13.856], "20221:612": [1.0947, 0, 2.0819, 3.2841, 0.83488, 0, 0, 0], "20221:18754": [3.4215, 4.4711, 4.3176, 2.3268, 5.272, 0, 0, 0], "20221:2540": [2.2219, 7.7284, 3.1927, 1.1271, 2.8524, 0, 0, 0], "20221:7590": [1.0948, 0, 0.96993, 5.4742, 1.968, 0, 0, 0], "20221:12030": [5.9453, 9.2243, 9.1137, 7.3734, 8.2193, 0, 0, 0], "20221:571": [1.0948, 0, 0.91821, 2.1897, 2.1552, 0, 0, 0], "20221:11440": [1.095, 0, 2.1594, 1.095, 0.871, 0, 0, 0], "20221:8070": [3.4222, 1.095, 4.3469, 4.7016, 5.3311, 0, 0, 0], "20221:542": [3.4159, 6.7867, 5.3013, 10.505, 4.1867, 2.321, 16.165, 4.7232], "20221:20038": [1.095, 0, 0.8811, 3.2849, 2.0559, 0, 0, 0], "20221:13238": [1.095, 2.19, 2.1147, 2.19, 0.83902, 0, 0, 0], "20221:7949": [2.2357, 3.3307, 2.802, 2.19, 3.4533, 0, 0, 0], "20221:523": [5.9464, 12.973, 9.2547, 18.222, 7.9434, 0, 0, 0], "20221:131798": [1.095, 1.095, 0.89905, 2.19, 2.1195, 0, 0, 0], "3960:2791": [31.658, 58.808, 52.61, 73.67, 52.643, 31.658, 397.19, 123.15], "3960:3278": [31.639, 64.46, 51.237, 81.977, 53.644, 31.639, 463.66, 125.13], "19887:2712": [1.0951, 1.0951, 2.1906, 2.1902, 0.9339, 0, 0, 0], "19887:10834": [7.495, 7.1854, 9.7362, 11.771, 11.118, 1.396, 16.751, 5.5838], "20221:7858": [1.0951, 1.0951, 2.1936, 2.1902, 0.93506, 0, 0, 0], "20221:2710": [4.7597, 4.7649, 6.6152, 8.4244, 7.3097, 2.524, 32.558, 1.2874], "19887:131800": [1.0952, 0, 2.0964, 1.0952, 1.0423, 0, 0, 0], "19887:614": [3.4223, 1.0952, 4.2526, 6.8877, 5.2285, 0, 0, 0], "20221:21526": [2.2288, 4.4193, 3.5477, 4.4577, 2.9344, 0, 0, 0], "20221:7591": [1.0952, 2.1905, 0.98741, 3.2857, 2.1112, 0, 0, 0], "20221:8151": [5.9477, 7.0351, 9.4026, 5.9423, 8.1053, 0, 0, 0], "20221:17503": [1.0952, 0, 1.034, 1.0952, 2.1576, 0, 0, 0], "19887:622": [8.6765, 17.383, 12.537, 4.8029, 11.335, 8.6765, 91.91, 32.977], "19887:7825": [1.0953, 0, 1.0506, 3.2859, 1.9826, 1.0953, 8.7625, 5.4765], "19887:2491": [1.0954, 2.1907, 2.0498, 1.0954, 0.99578, 0, 0, 0], "19887:489": [2.2361, 3.3768, 2.6365, 2.1907, 3.5603, 0, 0, 0], "20221:2555": [1.0954, 2.1909, 2.1394, 2.1909, 0.98061, 0, 0, 0], "20221:10376": [3.423, 6.846, 4.4108, 9.081, 5.3904, 0, 0, 0], "20221:22290": [1.0954, 1.0954, 2.1417, 2.1909, 1.0238, 0, 0, 0], "20221:21528": [3.4221, 2.1909, 4.4372, 8.0293, 5.39, 0, 0, 0], "20221:22292": [1.0955, 1.0955, 2.1059, 0, 1.0644, 0, 0, 0], "20221:8284": [3.409, 0, 4.2104, 9.1758, 5.4922, 0, 0, 0], "620:130875": [37.621, 54.552, 56.664, 69.657, 55.717, 28.908, 235.46, 157.11], "620:20889": [37.76, 68.852, 55.969, 74.693, 56.927, 28.979, 241.47, 140.41], "19887:131799": [1.0958, 0, 2.0412, 3.2873, 1.0314, 0, 0, 0], "19887:10414": [2.2357, 3.2873, 2.8139, 0, 3.4804, 0, 0, 0], "660:6017": [36.726, 46.206, 48.296, 43.915, 47.826, 32.617, 276.49, 164.36], "660:17086": [37.385, 67.862, 48.438, 41.542, 49.17, 34.34, 315.09, 154.93], "8107:15": [4.101, 9.0602, 7.1519, 6.1077, 4.8919, 4.101, 41.115, 14.734], "8107:8950": [1.0962, 1.0962, 1.1199, 4.3849, 2.0056, 1.0962, 4.3849, 4.3849], "630:6086": [35.86, 27.859, 49.692, 61.059, 48.016, 35.86, 390.19, 142.32], "630:2674": [34.857, 56.677, 46.473, 40.788, 48.256, 34.857, 395.65, 191.74], "630:3457": [35.572, 43.695, 48.709, 62.331, 47.502, 35.572, 397.19, 177.39], "630:3454": [35.335, 56.574, 47.202, 38.319, 48.838, 35.335, 388.05, 142.51], "23286:131261": [24.77, 37.366, 37.075, 61.514, 36.815, 10.266, 88.651, 24.467], "23286:131260": [20.637, 16.023, 30.574, 20.223, 31.153, 10.264, 97.313, 31.734], "4007:9970": [33.467, 51.574, 42.763, 35.162, 41.71, 29.526, 357.82, 128.95], "4007:7633": [33.352, 29.972, 42.167, 50.359, 42.002, 29.778, 334.61, 140.67], "770:9720": [31.395, 22.713, 48.878, 61.476, 47.612, 31.395, 307.25, 119.57], "770:7318": [31.401, 48.546, 47.234, 63.446, 49.514, 31.401, 305.24, 106.72], "660:20695": [36.796, 54.023, 48.359, 50.712, 47.598, 36.796, 324.53, 182.53], "660:2668": [26.968, 27.004, 34.482, 37.555, 35.416, 26.968, 267.52, 122.01], "770:21812": [43.729, 82.323, 67.91, 64.512, 67.848, 43.729, 430.21, 179.05], "770:186": [31.62, 41.404, 48.362, 69.973, 48.951, 31.62, 325.88, 132.92], "8107:10158": [1.097, 0, 2.0715, 2.194, 1.1166, 1.097, 4.3881, 4.3881], "8107:5": [7.4203, 21.164, 10.043, 3.341, 11.899, 7.4203, 63.277, 40.491], "760:229": [27.826, 30.348, 41.126, 48.288, 40.273, 27.826, 319.83, 113.58], "760:226": [27.706, 24.788, 40.116, 44.732, 41.006, 27.706, 307.32, 112.87], "770:9726": [33.27, 44.442, 51.815, 53.617, 50.832, 33.27, 375.6, 91.85], "770:9723": [33.735, 61.809, 51.716, 58.388, 52.429, 33.735, 327.59, 117.87], "760:10125": [28.296, 43.025, 41.814, 36.726, 41.341, 28.296, 346.58, 135.38], "760:232": [27.777, 28.709, 40.336, 40.177, 40.712, 27.777, 317.78, 130.98], "8376:22198": [17.997, 13.664, 27.323, 24.992, 27.036, 17.997, 152.57, 68.229], "8376:21355": [17.997, 21, 26.809, 32.406, 27.067, 17.997, 164.62, 77.995], "8376:2052": [19.286, 42.57, 28.414, 18.522, 29.238, 19.286, 203.6, 62.578], "8376:131705": [19.533, 28.185, 28.956, 46.817, 29.733, 19.533, 164.94, 77.395], "8376:8240": [19.502, 28.109, 29.525, 38.751, 29.068, 19.502, 186.05, 87.318], "8376:21910": [17.965, 10.878, 27.011, 49.032, 26.789, 17.965, 157.1, 61.512], "8376:22536": [17.986, 35.69, 27.929, 41.616, 26.108, 17.986, 189.92, 46.989], "8376:15515": [19.302, 48.979, 28.935, 18.834, 29.067, 19.302, 183.64, 88.998], "3945:2556": [29.932, 34.742, 41.146, 35.663, 40.364, 29.932, 341.76, 112.71], "3945:8221": [29.923, 36.178, 41.204, 47.084, 40.347, 29.923, 344.87, 90.355], "3945:20301": [30.391, 21.441, 42.041, 46.627, 40.811, 30.391, 304.01, 111.16], "3945:22163": [29.846, 33.641, 40.695, 28.131, 40.753, 29.846, 295.39, 92.71], "3960:2980": [31.393, 85.545, 53, 26.687, 51.4, 31.393, 319.07, 85.142], "3960:3039": [31.651, 43.125, 53.252, 58.252, 52.627, 31.651, 341.92, 110.79], "3903:9740": [26.718, 23.396, 29.015, 26.448, 30.309, 0, 0, 0], "3903:17352": [26.711, 29.064, 29.133, 32.725, 30.313, 0, 0, 0], "3903:11978": [24.512, 24.594, 27.39, 19.099, 27.123, 0, 0, 0], "3903:17814": [24.526, 30.896, 27.107, 33.53, 27.315, 0, 0, 0], "680:21403": [27.901, 32.362, 35.215, 38.928, 34.593, 0, 0, 0], "680:8416": [27.866, 21.677, 34.259, 23.267, 35.886, 0, 0, 0], "670:131655": [27.49, 34.323, 40.279, 69.757, 39.857, 27.49, 226.51, 120.66], "670:22534": [27.374, 43.966, 39.515, 34.177, 40.764, 27.374, 259.46, 138.43], "3903:11990": [24.491, 17.406, 27.701, 23.221, 26.513, 0, 0, 0], "3903:19145": [24.545, 18.804, 27.1, 33.709, 27.157, 0, 0, 0], "670:2673": [27.542, 66.724, 41.058, 31.539, 39.695, 27.542, 295.51, 124.39], "670:21819": [27.466, 51.409, 39.621, 33.925, 40.736, 27.466, 292.41, 151.75], "3903:236": [25.969, 12.061, 28.383, 29.349, 29.275, 0, 0, 0], "3903:13913": [24.513, 25.469, 26.981, 22.771, 27.274, 0, 0, 0], "4007:6154": [33.436, 25.39, 42.682, 43.718, 41.652, 33.436, 381.19, 140.35], "4007:9969": [33.406, 36.259, 41.649, 44.089, 42.578, 33.406, 376.78, 168.41], "4007:6270": [33.417, 56.905, 41.685, 28.721, 42.488, 33.417, 285.66, 166.8], "4007:17313": [33.434, 30.359, 41.665, 35.556, 42.475, 33.434, 356.78, 125.72], "4007:11268": [33.309, 49.699, 41.633, 44.404, 42.122, 33.309, 359.88, 123.17], "4007:9966": [33.411, 29.995, 41.695, 35.979, 42.285, 33.411, 379.11, 149.44], "3903:9743": [26.707, 21.006, 30.663, 26.974, 27.979, 0, 0, 0], "3903:7": [41.621, 46.361, 45.532, 30.329, 44.763, 0, 0, 0], "630:9967": [35.479, 48.173, 47.859, 43.579, 48.027, 35.479, 446.92, 157.97], "630:9318": [36.385, 33.467, 49.23, 67.756, 49.389, 36.385, 386.79, 128.62], "680:2684": [27.893, 37.492, 35.643, 30.813, 33.974, 0, 0, 0], "680:5501": [29.066, 36.804, 35.208, 40.384, 37.504, 0, 0, 0], "3903:21799": [31.339, 23.959, 34.107, 30.778, 34.926, 0, 0, 0], "3903:9786": [24.56, 15.243, 27.224, 15.488, 27.22, 0, 0, 0], "630:3445": [34.331, 50.525, 46.206, 36.698, 46.321, 34.331, 361.79, 154.3], "630:6079": [34.869, 41.807, 47.108, 41.301, 47.124, 34.869, 448.7, 153.88], "630:9169": [35.715, 39.113, 48.061, 40.413, 48.654, 35.715, 332.5, 157.49], "630:6273": [34.776, 38.636, 47.023, 45.177, 47.092, 34.776, 377.62, 174.84], "3903:10162": [26.73, 38.262, 30.727, 26.799, 28.194, 0, 0, 0], "3903:9747": [24.492, 21.65, 26.965, 30.094, 27.103, 0, 0, 0], "8301:20907": [28.332, 59.54, 41.214, 31.337, 40.996, 28.332, 283.06, 84.294], "8301:21423": [24.745, 37.055, 36.1, 25.238, 36.005, 24.745, 209.26, 57.212], "4007:6272": [38.104, 45.109, 48.258, 28.581, 47.273, 33.975, 354.3, 150.46], "4007:18127": [33.362, 63.1, 42.184, 24.881, 41.481, 33.362, 365.27, 177.09], "4007:17333": [33.389, 36.101, 42.34, 55.709, 41.462, 33.389, 331.19, 129.85], "4007:10281": [33.39, 40.714, 42.204, 35.181, 41.571, 31.935, 380.2, 137.99], "660:1011": [35.573, 40.208, 46.88, 54.083, 45.917, 35.573, 356.66, 206.24], "660:18439": [35.599, 52.933, 46.179, 44.099, 46.62, 35.599, 320.83, 143.51], "620:2681": [36.737, 79.4, 55.252, 34.926, 54.638, 27.941, 219.67, 159.29], "620:9497": [36.64, 57.048, 55.266, 54.572, 54.354, 27.847, 296.06, 148.01], "770:18986": [36.114, 64.362, 55.718, 26.135, 55.913, 36.114, 361.89, 117.75], "770:18418": [31.429, 45.98, 48.077, 58.524, 48.647, 31.429, 300.82, 134.82], "8107:16": [1.1034, 1.1034, 1.8453, 3.3101, 1.079, 1.1034, 12.137, 2.2068], "8107:9739": [2.4927, 3.3101, 3.4597, 3.882, 3.5637, 2.4927, 27.42, 7.7641], "760:15720": [27.807, 31.691, 41.065, 38.63, 40.093, 27.807, 275.49, 73.126], "760:218": [40.128, 87.988, 58.43, 55.089, 59.29, 40.128, 400.2, 198], "760:228": [32.666, 46.519, 47.679, 50.954, 48.085, 32.666, 324.4, 146.5], "760:216": [32.526, 55.332, 47.514, 66.328, 47.597, 32.526, 423.3, 125.18], "23286:131257": [21.813, 29.621, 32.492, 37.213, 31.82, 11.429, 124.12, 22.145], "23286:131259": [26.936, 40.447, 39.678, 29.196, 40.665, 10.238, 84.746, 28.26], "670:3372": [27.725, 34.788, 40.128, 45.839, 41.416, 27.725, 254.99, 122.4], "670:7312": [27.495, 44.474, 39.956, 31.487, 40.551, 27.495, 274.26, 134.69], "19915:131581": [28.12, 50.285, 41.853, 34.737, 43.598, 28.12, 259.75, 160.16], "19915:22528": [25.2, 36.726, 38.499, 50.126, 38.101, 25.2, 252.2, 118.45], "770:187": [29.443, 47.278, 45.308, 55.028, 44.828, 29.443, 307.25, 126.36], "770:18966": [36.611, 56.132, 55.907, 50.396, 57.069, 36.611, 422.1, 138.01], "760:17851": [27.754, 29.027, 41.029, 57.753, 40.132, 27.754, 331.53, 128.4], "760:231": [27.847, 32.76, 40.65, 40.126, 40.956, 27.847, 300.44, 69.719], "8376:131704": [18.011, 14.077, 27.111, 21.443, 26.812, 18.011, 188.96, 31.332], "8376:18203": [18.316, 45.854, 27.669, 36.012, 27.524, 18.316, 181.82, 75.22], "8376:22537": [19.317, 37.565, 28.734, 17.871, 29.26, 19.317, 190.61, 71.325], "8376:7521": [17.986, 42.796, 26.963, 27.059, 26.888, 17.986, 157.52, 74.729], "8376:977": [19.317, 50.323, 28.737, 32.076, 29.012, 19.317, 190.52, 57.313], "8376:8239": [19.51, 25.589, 28.721, 25.208, 29.67, 19.51, 175.61, 69.767], "8376:21506": [19.852, 31.895, 30.752, 38.713, 29.086, 19.852, 188.07, 83.991], "8376:22199": [17.965, 24.894, 26.1, 32.717, 27.334, 17.965, 163.14, 60.412], "3960:21380": [32.805, 38.737, 54.546, 72.834, 54.379, 32.805, 310.25, 92.417], "3960:5270": [29.274, 61.33, 48.163, 52.65, 49.977, 29.274, 219.98, 101.99], "3945:994": [30.121, 49.127, 40.99, 63.22, 40.17, 30.121, 274.85, 107.69], "3945:8222": [28.757, 39.55, 39.119, 30.661, 39.272, 28.757, 294.59, 107.03], "5330:2500": [2.2595, 3.3207, 3.9516, 3.4577, 2.6082, 2.2595, 19.228, 6.8241], "5330:7166": [2.2344, 1.1275, 2.6437, 7.8309, 3.4857, 2.2344, 20.131, 5.5964], "5330:248": [3.5547, 9.4145, 5.4756, 5.0382, 5.0595, 3.5547, 38.702, 9.4658], "5330:2832": [2.2344, 2.2551, 2.4564, 2.2138, 3.9998, 2.2344, 19.024, 8.9378], "5330:413": [2.2595, 2.2595, 3.1902, 5.6715, 3.3419, 2.2595, 20.472, 11.343], "5330:405": [2.6295, 2.2138, 4.1574, 5.6746, 3.7084, 1.1069, 6.6414, 4.4276], "5330:17865": [2.2344, 2.2551, 3.1486, 6.7033, 3.113, 2.2344, 15.62, 8.9378], "5330:406": [3.3935, 5.6074, 4.6353, 7.994, 5.4323, 3.3935, 35.05, 10.153], "5330:2613": [3.387, 0, 4.5743, 12.37, 5.2636, 3.387, 31.636, 4.5146], "5330:250": [4.7028, 10.247, 7.2056, 11.087, 6.9011, 4.7028, 47.325, 19.882], "5330:17582": [2.2344, 8.9171, 2.9499, 7.8309, 3.4614, 2.2344, 18.962, 10.107], "5330:415": [2.2595, 5.6259, 3.5165, 5.5345, 3.1037, 2.2595, 22.595, 3.3664], "5330:419": [2.2595, 0, 3.1596, 6.8698, 3.6388, 2.2595, 28.221, 6.7328], "5330:260": [3.5296, 6.12, 5.9058, 2.5904, 4.692, 3.5296, 43.966, 9.4408], "5330:8565": [2.2344, 1.1275, 3.1282, 5.5964, 3.3589, 2.2344, 25.665, 4.5102], "5330:253": [4.6955, 7.1108, 6.3338, 7.8506, 7.8869, 4.6955, 41.286, 7.333], "5330:251": [5.0903, 9.3809, 7.6616, 6.997, 8.0806, 3.5607, 33.736, 14.048], "5330:255": [3.387, 5.6171, 4.5504, 9.0585, 5.3273, 3.387, 32.855, 8.9171], "5330:267": [2.2344, 3.3207, 3.1162, 1.1275, 3.4128, 2.2344, 21.176, 7.7896], "5330:411": [2.2595, 0, 3.6861, 4.4733, 3.0943, 2.2595, 17.893, 6.6871], "5330:417": [2.2595, 0, 3.2528, 3.3664, 3.526, 2.2595, 15.725, 5.6715], "5330:414": [3.387, 4.4689, 5.0918, 2.3052, 4.8895, 3.387, 36.196, 7.8765], "3960:6750": [30.344, 32.633, 51.577, 72.526, 49.989, 30.344, 306.11, 112.98], "3960:438": [31.606, 94.368, 52.016, 37.755, 52.841, 31.606, 381.82, 121.34], "3960:6672": [31.691, 54.134, 53.314, 60.12, 52.353, 31.691, 321.74, 120.39], "3960:5002": [31.689, 38.564, 52.758, 60.789, 53.205, 31.689, 373.62, 112.12], "3960:987": [31.668, 43.213, 53.499, 53.535, 51.965, 31.668, 353.52, 99.683], "3960:22165": [31.675, 47.825, 52.2, 82.538, 53.452, 31.675, 329.59, 126.83], "680:6866": [27.779, 30.845, 34.539, 33.211, 35.021, 0, 0, 0], "680:10000": [27.827, 29.295, 35.023, 21.917, 34.734, 0, 0, 0], "5330:263": [6.7271, 14.113, 10.366, 4.2733, 10.433, 4.6953, 68.565, 10.498], "5330:422": [2.26, 4.5652, 3.6503, 3.3674, 3.0569, 2.26, 19.097, 6.78], "4002:17832": [26.954, 50.031, 35.724, 32.652, 36.319, 26.954, 292.29, 96.525], "3960:2715": [31.642, 91.505, 52.213, 77.973, 52.939, 31.642, 367.04, 150.92], "3960:620": [30.43, 51.979, 51.268, 57.701, 50.942, 30.43, 350.84, 124.46], "3960:510": [32.709, 105.78, 54.502, 44.653, 53.639, 32.709, 417.8, 149.27], "3960:3279": [31.669, 58.385, 52.824, 56.733, 52.986, 31.669, 317.86, 139.23], "3904:10052": [25.856, 25.501, 28.561, 23.435, 28.115, 0, 0, 0], "3904:18662": [37.818, 48.511, 41.923, 35.203, 41.207, 0, 0, 0], "670:131654": [27.464, 19.804, 40.659, 40.168, 39.858, 27.464, 290.79, 124.74], "670:18153": [27.428, 46.322, 40.023, 47.977, 39.874, 27.428, 240.42, 149.96], "5330:264": [3.5376, 7.8341, 6.0548, 5.2083, 4.3918, 3.5376, 46.632, 11.721], "5330:252": [3.3881, 1.1526, 5.3286, 5.579, 4.6203, 3.3881, 30.353, 12.4], "3904:17700": [25.848, 23.751, 28.554, 34.776, 28.46, 0, 0, 0], "3904:10152": [32.726, 24.581, 36.194, 15.705, 35.888, 0, 0, 0], "3904:2635": [35.316, 47.442, 37.972, 23.453, 39.707, 0, 0, 0], "3904:10156": [25.863, 31.696, 28.401, 28.296, 28.554, 0, 0, 0], "3904:17695": [25.846, 35.911, 28.579, 33.861, 28.264, 0, 0, 0], "3904:10105": [25.849, 16.482, 28.31, 41.62, 28.643, 0, 0, 0], "3904:10054": [25.808, 50.136, 28.352, 23.851, 28.266, 0, 0, 0], "3904:17693": [25.875, 12.89, 28.338, 20.416, 28.77, 0, 0, 0], "3904:10107": [25.863, 30.679, 28.763, 27.293, 28.285, 0, 0, 0], "3904:17704": [25.887, 15.653, 28.308, 26.308, 28.463, 0, 0, 0], "3904:18844": [28.021, 28.757, 31.244, 22.378, 30.252, 0, 0, 0], "3904:10103": [25.915, 24.107, 28.353, 43.386, 28.674, 0, 0, 0], "3904:17692": [25.853, 28.528, 28.554, 42.772, 28.079, 0, 0, 0], "3904:17703": [30.32, 33.325, 33.22, 22.901, 33.566, 0, 0, 0], "3904:10161": [32.959, 32.884, 35.838, 31.976, 36.301, 0, 0, 0], "3904:10147": [25.893, 15.217, 28.303, 14.166, 28.696, 0, 0, 0], "3904:17705": [25.911, 27.361, 28.571, 27.184, 28.218, 0, 0, 0], "3904:14074": [30.352, 26.636, 33.277, 26.561, 33.255, 0, 0, 0], "3904:10064": [30.317, 14.939, 33.386, 34.407, 33.108, 0, 0, 0], "3904:17697": [25.847, 22.335, 28.218, 17.373, 28.45, 0, 0, 0], "8301:131563": [25.482, 53.417, 37.769, 36.848, 36.293, 25.482, 227.8, 47.482], "8301:15362": [24.811, 41.49, 36.243, 44.024, 36.08, 24.811, 250.84, 74.783], "670:21314": [27.517, 28.215, 40.039, 44.964, 40.813, 27.517, 262.51, 169.86], "670:2685": [35.033, 66.776, 52.13, 52.447, 51.15, 35.033, 315.72, 156.49], "8301:15363": [27.706, 34.809, 40.271, 25.918, 40.803, 27.706, 238.42, 64.969], "4007:9971": [38.071, 30.782, 47.713, 36.601, 47.645, 35.763, 401.94, 164.21], "4007:9973": [38.045, 51.469, 48.096, 34.014, 47.151, 35.736, 400.03, 180.69], "4007:3459": [33.393, 15.046, 41.8, 75.295, 42.146, 33.393, 345.31, 189.5], "4007:3395": [33.429, 34.016, 42.315, 33.68, 41.57, 33.429, 388.3, 162.6], "4007:7635": [33.311, 51.636, 41.51, 43.246, 42.251, 33.311, 411.22, 151.57], "4007:18187": [33.377, 45.934, 41.593, 49.094, 42.214, 33.377, 348.6, 191.93], "680:2683": [34.456, 53.992, 43.272, 20.862, 42.671, 0, 0, 0], "680:9999": [27.784, 25.877, 34.302, 34.494, 35.341, 0, 0, 0], "620:19425": [36.727, 111.39, 55.016, 30.045, 54.735, 27.946, 257.96, 161.34], "620:21379": [36.637, 43.861, 54.494, 54.161, 55.472, 27.873, 298.64, 133.51], "8301:22187": [25.447, 24.682, 37.441, 43.782, 36.888, 25.447, 256.48, 49.525], "8301:15366": [25.285, 44.877, 36.43, 36.535, 36.925, 25.285, 210.16, 65.778], "23286:131258": [26.442, 49.134, 39.724, 22.434, 38.887, 11.459, 112.02, 24.01], "23286:131256": [23.079, 46.552, 34.035, 48.564, 34.237, 10.246, 92.609, 33.826], "670:20293": [27.391, 33.687, 40.341, 42.378, 40.064, 27.391, 254.76, 131.1], "670:10122": [27.435, 38.588, 40.828, 55.087, 39.318, 27.435, 243.67, 147.66], "606:478": [1.1088, 4.4351, 1.7066, 6.6526, 1.2759, 1.1088, 7.7614, 0], "4007:10357": [38.082, 45.055, 47.432, 33.335, 48.413, 35.772, 439.98, 174.83], "4007:20851": [33.384, 47.896, 41.49, 49.407, 42.382, 33.384, 297.78, 149.76], "8301:15360": [24.025, 13.734, 35.089, 65.951, 35.131, 24.025, 206.6, 41.877], "8301:21422": [25.683, 53.739, 36.642, 26.685, 38.523, 25.683, 252.63, 64.849], "760:233": [27.847, 38.518, 41.156, 46.555, 40.392, 27.847, 267.87, 111.45], "760:234": [32.646, 60.118, 47.718, 44.28, 47.961, 32.646, 304.42, 194.06], "4002:19179": [26.148, 20.963, 36.007, 14.192, 34.362, 26.148, 211.66, 122.08], "4002:19410": [24.257, 33.292, 31.769, 31.15, 33.164, 24.257, 235.09, 89.879], "4002:17361": [22.424, 40.743, 29.761, 19.452, 30.146, 22.424, 207.91, 118.25], "4002:131579": [24.517, 30.744, 33.164, 60.902, 32.67, 24.517, 185.39, 104.24], "19915:17826": [32.949, 82.778, 52.192, 49.527, 48.085, 32.949, 326.61, 159.17], "19915:131582": [27.033, 35.53, 41.077, 51.293, 41.196, 27.033, 253.27, 131.57], "19915:20671": [24.09, 24.274, 36.636, 41.271, 36.422, 24.09, 244.57, 146.45], "19915:20684": [23.635, 40.75, 35.936, 23.382, 36.124, 23.635, 235.19, 131.01], "19915:22524": [25.341, 48.846, 38.28, 42.119, 38.618, 25.341, 251.11, 137.09], "4002:9729": [24.733, 37.518, 33.6, 25.028, 32.577, 24.733, 244.71, 80.618], "4002:17828": [29.545, 46.703, 39.967, 25.398, 39.396, 29.545, 258.08, 108.61], "4002:22164": [25.976, 29.079, 34.587, 23.897, 35.144, 25.976, 237.92, 139.49], "4002:19411": [26.215, 40.466, 35.033, 33.315, 35.06, 26.215, 233.35, 131.7], "19915:19964": [28.297, 34.359, 42.572, 58.658, 42.947, 28.297, 275.93, 150.21], "670:11995": [27.39, 40.574, 40.497, 40.44, 39.917, 27.39, 253, 110.46], "670:5267": [27.412, 46.678, 40.909, 50.049, 39.467, 27.412, 313.51, 131.29], "19915:22130": [28.646, 52.284, 42.41, 41.557, 45.21, 28.646, 202.9, 136.91], "4002:18446": [27.369, 25.298, 36.237, 27.026, 37.059, 27.369, 197.91, 128.91], "4002:19407": [27.715, 39.523, 37.644, 28.197, 36.499, 27.715, 276.95, 122.49], "620:6046": [36.61, 51.684, 55.403, 47.762, 54.279, 27.868, 214.35, 160.55], "8301:19141": [28.155, 34.837, 40.73, 38.863, 41.267, 28.155, 267.33, 78.426], "8301:20905": [25.159, 31.255, 36.693, 55.364, 35.927, 25.159, 245.17, 50.085], "8301:17346": [24.044, 31.667, 34.972, 33.246, 35.477, 24.044, 253, 52.61], "4002:18265": [24.449, 19.271, 32.366, 22.141, 32.931, 24.449, 222.73, 140.22], "4002:18987": [23.707, 30.913, 31.743, 37.526, 31.58, 23.707, 256.49, 117.81], "760:220": [38.282, 54.521, 56.099, 44.091, 56.316, 38.282, 399.08, 191.37], "760:225": [27.884, 41.881, 41.179, 34.012, 40.506, 27.884, 326.9, 104.86], "760:219": [40.15, 61.3, 58.913, 38.723, 59.027, 40.15, 435.47, 172.93], "760:223": [37.574, 70.995, 54.872, 51.631, 55.613, 37.574, 424.91, 167.28], "4002:17850": [24.524, 38.878, 32.586, 41.861, 33.014, 24.524, 222.67, 109.73], "4002:21370": [22.132, 26.343, 29.143, 42.575, 29.479, 22.132, 238.53, 102.77], "760:222": [28.572, 32.109, 41.961, 46.664, 41.782, 28.572, 317.07, 134], "760:227": [33.126, 62.927, 48.418, 47.795, 48.994, 33.126, 377.57, 183.97], "3945:3017": [29.968, 28.507, 40.771, 44.358, 40.778, 29.968, 355.61, 68.536], "3945:7834": [29.917, 45.739, 40.565, 21.807, 40.758, 29.917, 331.88, 97.595], "3945:2495": [28.763, 57.155, 38.502, 19.102, 39.681, 28.763, 297.42, 94.437], "3945:20856": [29.919, 17.225, 40.586, 52.013, 40.967, 29.919, 318.6, 92.256], "3945:529": [28.686, 44.878, 38.67, 35.621, 39.427, 28.686, 305.88, 100.71], "3945:8547": [29.978, 40.943, 40.74, 30.878, 40.706, 29.978, 322.6, 99.577], "620:22174": [36.674, 47.267, 55.122, 95.71, 54.557, 27.924, 266.46, 165.98], "670:22168": [27.508, 29.065, 39.879, 57.89, 41.086, 27.508, 239.9, 135.33], "670:5570": [27.548, 41.446, 39.832, 33.507, 40.885, 27.548, 279.52, 153.83], "660:10307": [35.638, 44.755, 46.162, 75.132, 46.627, 35.638, 344.76, 202.61], "670:2680": [30.11, 51.727, 43.669, 25.069, 44.965, 30.11, 260.95, 138.63], "670:10318": [32.364, 55.309, 48.249, 37.171, 47.199, 32.364, 319.13, 196.08], "620:6047": [36.707, 34.651, 55.339, 58.911, 54.576, 27.962, 248.89, 188.17], "620:20890": [36.563, 28.776, 54.795, 47.691, 55.042, 27.823, 219.71, 160.87], "3945:3052": [30.017, 30.822, 40.898, 44.581, 40.636, 30.017, 266.32, 84.318], "3945:2720": [29.97, 30.507, 40.725, 27.776, 40.715, 29.97, 312.73, 142.71], "3945:131552": [29.945, 41.89, 40.691, 50.645, 40.692, 29.945, 288.9, 108.38], "3945:2339": [31.441, 48.71, 42.226, 22.887, 43.493, 31.441, 261.81, 108.42], "660:17176": [35.686, 51.383, 46.272, 56.943, 46.732, 35.686, 341.05, 192.28], "620:10311": [36.685, 73.333, 56.058, 43.022, 53.394, 27.912, 249.92, 110.8], "620:22523": [36.541, 44.014, 54.484, 89.058, 54.628, 27.812, 236.55, 151.86], "19874:20024": [4.7954, 5.8711, 6.4073, 6.1156, 6.4097, 0, 0, 0], "19874:2564": [2.3009, 2.3483, 3.0577, 3.4277, 3.1325, 0, 0, 0], "19874:20025": [2.3075, 1.1807, 3.0973, 3.4343, 3.1162, 0, 0, 0], "19874:521": [6.1352, 9.7565, 8.6063, 3.7357, 7.7837, 1.3332, 5.3329, 5.3329], "19874:20301": [4.7946, 4.6021, 6.365, 4.989, 6.4689, 0, 0, 0], "19874:17856": [2.3001, 0, 3.1113, 3.3804, 3.1005, 0, 0, 0], "19874:21922": [6.1343, 11.124, 7.8352, 5.1247, 8.5769, 3.8345, 34.18, 13.962], "19874:8169": [2.2998, 0, 3.1094, 3.4728, 3.13, 0, 0, 0], "19874:7853": [3.6283, 3.5853, 5.1017, 10.826, 4.5564, 3.6283, 34.276, 14.47], "19874:2990": [1.1271, 4.5083, 1.2394, 1.1271, 1.7703, 1.1271, 6.7624, 4.5083], "20221:2556": [3.6509, 2.4147, 5.6409, 4.778, 5.0406, 0, 0, 0], "20221:7857": [1.1272, 1.1272, 1.8659, 1.1272, 1.2482, 0, 0, 0], "20221:19243": [4.9921, 15.193, 7.3576, 5.0453, 7.1923, 0, 0, 0], "19874:3024": [1.1273, 1.1273, 1.747, 1.1273, 1.3397, 1.1273, 15.783, 5.6367], "19874:597": [6.3358, 13.823, 8.1593, 9.2156, 8.7988, 3.8411, 44.121, 16.617], "19874:436": [7.524, 10.142, 9.9699, 3.8945, 10.149, 7.524, 75.85, 31.481], "19874:8180": [2.308, 1.1807, 3.0944, 2.308, 3.0583, 2.308, 31.291, 10.626], "20221:131796": [2.3146, 3.442, 3.1779, 7.9516, 3.3294, 2.3146, 18.397, 9.378], "20221:12367": [4.8385, 9.2393, 7.1275, 5.9659, 6.9087, 4.8385, 46.263, 19.525], "19874:3746": [4.8038, 6.858, 6.3834, 3.7316, 6.3943, 4.8038, 53.704, 15.882], "19874:262": [2.3015, 0, 3.078, 6.858, 3.0459, 2.3015, 29.78, 4.5565], "19874:20028": [4.8023, 2.4525, 6.391, 8.6563, 6.3711, 0, 0, 0], "5330:18015": [2.2801, 2.3052, 2.7618, 4.5102, 4.0832, 2.2801, 35.254, 4.5352], "5330:265": [3.588, 8.0982, 5.7375, 2.6024, 5.1993, 3.588, 40.833, 13.114], "5330:421": [1.1275, 3.3826, 1.9577, 1.1275, 1.3723, 1.1275, 11.275, 4.5102], "5330:18018": [2.2801, 3.3826, 3.4154, 5.7128, 3.4999, 2.2801, 21.749, 6.8153], "5330:409": [2.2801, 5.7629, 3.5841, 1.1275, 3.3474, 2.2801, 23.979, 3.4327], "5330:259": [1.1275, 9.0203, 1.9869, 0, 1.3253, 1.1275, 7.8928, 1.1275], "5330:408": [2.2801, 3.4577, 3.57, 10.173, 3.3349, 2.2801, 21.724, 8.043], "5330:249": [1.1275, 1.1275, 2.1431, 0, 1.296, 1.1275, 7.8928, 3.3826], "5330:416": [1.1275, 0, 1.296, 1.1275, 2.1431, 1.1275, 7.8928, 3.3826], "5330:407": [2.2801, 0, 3.5455, 5.7128, 3.5357, 2.2801, 19.343, 6.8153], "19874:20039": [2.3083, 0, 3.1294, 10.414, 2.9833, 0, 0, 0], "19874:2290": [4.8031, 10.414, 6.3823, 3.7676, 6.3853, 0, 0, 0], "19874:8249": [2.3081, 2.2552, 3.0925, 3.4886, 3.0559, 0, 0, 0], "19874:13083": [6.1362, 9.9227, 8.4479, 3.5884, 7.8798, 1.3332, 6.6662, 3.9997], "8313:5264": [7.7963, 16.771, 11.407, 5.8473, 10.809, 0, 0, 0], "8313:9770": [2.3041, 0, 3.1589, 4.6082, 3.1233, 0, 0, 0], "5454:2684": [2.3034, 2.35, 3.2065, 4.5602, 3.1219, 2.3034, 13.914, 12.739], "5454:7767": [4.9197, 5.8952, 6.7484, 6.3013, 6.8851, 4.9197, 33.455, 18.079], "8313:7445": [10.073, 18.326, 14.579, 11.1, 14.47, 0, 0, 0], "8313:22184": [2.3102, 1.1818, 3.0874, 3.492, 3.1627, 0, 0, 0], "630:7632": [34.898, 38.445, 48.066, 39.731, 46.571, 34.898, 418.98, 143.6], "8313:5489": [1.1287, 2.2574, 1.7665, 1.1287, 1.2391, 0, 0, 0], "8313:5487": [1.1287, 1.1287, 1.2391, 2.2574, 1.7665, 0, 0, 0], "8313:5485": [3.8119, 5.0341, 5.5222, 7.1586, 4.9367, 0, 0, 0], "8313:17371": [2.3045, 1.129, 3.1166, 3.5266, 3.0476, 0, 0, 0], "8313:2919": [10.668, 14.71, 15.392, 4.7961, 15.417, 0, 0, 0], "8313:5481": [2.3172, 0, 3.0498, 6.9515, 3.1136, 0, 0, 0], "5454:10094": [2.3048, 3.4805, 3.1579, 9.2192, 3.1637, 2.3048, 20.79, 6.8678], "5454:2674": [6.4417, 14.809, 9.1592, 4.7692, 8.6534, 6.4417, 55.333, 23.781], "8313:8109": [12.78, 26.348, 18.718, 8.2198, 18.207, 0, 0, 0], "8313:5479": [2.3117, 2.3117, 3, 3.4408, 3.1673, 0, 0, 0], "24458:131622": [2.2845, 5.6788, 4.1653, 3.4594, 2.8526, 0, 0, 0], "24458:131816": [2.2826, 0, 2.9208, 6.828, 4.014, 0, 0, 0], "24458:131833": [2.284, 5.7392, 4.1138, 6.8324, 2.8349, 0, 0, 0], "24458:131819": [4.7632, 11.62, 6.8454, 12.196, 9.0432, 0, 0, 0], "24458:131829": [2.2856, 4.6109, 4.1525, 4.5514, 2.9696, 0, 0, 0], "24458:131831": [2.2866, 3.3987, 2.9426, 2.3074, 4.3705, 0, 0, 0], "24458:20108": [4.7609, 16.132, 7.5068, 7.3799, 8.403, 0, 0, 0], "24458:131810": [2.2856, 1.1527, 3.0381, 15.94, 4.0893, 0, 0, 0], "24458:131834": [3.536, 9.3581, 6.1157, 4.8826, 5.8741, 0, 0, 0], "24458:131820": [2.2841, 2.2841, 3.0201, 3.3996, 4.4073, 0, 0, 0], "24458:131812": [6.3702, 19.229, 10.457, 13.229, 11.84, 0, 0, 0], "24458:131832": [2.2845, 3.4357, 3.6518, 7.9332, 3.7355, 0, 0, 0], "24458:131805": [1.1333, 0, 2.3333, 4.5333, 1.4064, 0, 0, 0], "24458:131806": [2.2867, 5.6867, 2.9608, 6.9204, 4.7448, 0, 0, 0], "20221:504": [2.3205, 3.4538, 3.2868, 4.5333, 3.4322, 0, 0, 0], "20221:2539": [4.8444, 4.5333, 7.1803, 4.6905, 7.0565, 0, 0, 0], "19874:617": [1.1336, 1.1336, 1.8115, 0, 1.3449, 0, 0, 0], "19874:490": [7.522, 5.9887, 9.9584, 7.914, 10.102, 3.9856, 33.004, 13.067], "20221:7914": [2.3207, 1.1338, 3.3488, 3.5076, 3.4748, 2.3207, 20.886, 9.336], "24458:131824": [2.2856, 4.5712, 3.8097, 9.1424, 3.7361, 0, 0, 0], "24458:131811": [2.2873, 5.6889, 3.0649, 6.8814, 4.6199, 0, 0, 0], "20221:560": [1.1339, 2.2677, 1.9391, 3.4016, 1.4278, 0, 0, 0], "20221:19246": [6.3938, 8.7167, 9.2074, 4.951, 9.7914, 2.5239, 27.865, 10.147], "20221:3929": [1.134, 0, 1.946, 0, 1.4675, 0, 0, 0], "20221:21947": [2.3635, 1.2295, 2.9167, 1.2295, 4.1816, 1.2295, 18.443, 2.459], "19874:3362": [4.9619, 8.5029, 6.0704, 7.179, 7.1838, 1.3332, 5.3329, 5.3329], "20221:22298": [2.3219, 0, 3.3424, 5.8852, 3.5989, 0, 0, 0], "20221:2994": [7.5828, 9.8038, 11.39, 0, 11.201, 2.7371, 21.841, 9.6625], "5454:2690": [2.3167, 2.2699, 3.2464, 3.4517, 3.4244, 2.3167, 18.487, 8.1789], "5454:3454": [11.749, 15.682, 16.428, 9.3416, 16.149, 11.749, 110.97, 49.826], "630:3456": [34.4, 33.454, 46.727, 51.272, 46.08, 34.4, 411.19, 141.74], "630:2029": [34.294, 58.097, 46.301, 30.325, 46.131, 34.294, 380.62, 184.68], "4002:20687": [22.226, 24.78, 29.256, 26.67, 30.205, 22.226, 218.87, 64.344], "770:183": [37.494, 76.135, 57.675, 49.461, 58.73, 37.494, 335.46, 175.02], "770:17606": [30.29, 37.302, 46.67, 37.9, 46.869, 30.29, 268.38, 137.63], "770:18267": [40.234, 62.189, 62.189, 69.13, 63.146, 40.234, 420.35, 153.98], "770:9727": [44.583, 90.275, 70.454, 39.551, 68.629, 44.583, 460.69, 190.74], "770:20232": [35.012, 65.573, 55.02, 58.219, 53.781, 35.012, 290.02, 153.7], "770:182": [36.78, 65.695, 57.111, 70.996, 57.051, 36.78, 345.62, 153.05], "770:189": [46.497, 70.937, 72.579, 56.912, 72.24, 46.497, 494.83, 147.69], "770:10739": [37.452, 79.753, 58.296, 44.659, 58.071, 37.452, 367.76, 155.38], "770:190": [30.345, 39.343, 47.202, 47.164, 46.762, 30.345, 318.58, 111.22], "770:21300": [40.094, 85.698, 61.445, 58.201, 63.189, 40.094, 451.98, 143.54], "770:6077": [38.759, 48.622, 59.577, 51.38, 60.785, 38.759, 367.69, 156.7], "770:193": [30.751, 27.6, 47.737, 60.291, 47.59, 30.751, 322.44, 109.04], "770:17362": [30.326, 62.763, 47.113, 56.559, 46.655, 30.326, 311.53, 124.22], "5454:12": [2.3181, 2.2713, 3.2346, 4.73, 3.4492, 2.3181, 18.592, 13.862], "5454:3372": [8.0447, 15.499, 11.219, 9.6389, 11.099, 8.0447, 83.114, 50.436], "5454:2673": [2.3181, 0, 3.2138, 1.1825, 3.47, 2.3181, 22.139, 13.956], "5454:6079": [4.9337, 3.8509, 7.1529, 3.9497, 6.9245, 4.9337, 54.966, 20.521], "630:819": [35.853, 75.114, 48.741, 30.483, 48.242, 35.853, 385.78, 152.21], "630:1936": [34.353, 42.001, 46.286, 53.728, 46.975, 34.353, 414.62, 208.35], "630:2022": [34.353, 68.571, 45.977, 41.322, 46.905, 34.353, 386.52, 166.49], "630:2026": [34.847, 37.24, 47.895, 39.231, 46.601, 34.847, 397.33, 176.74], "630:3458": [34.388, 54.869, 46.28, 60.213, 46.587, 34.388, 349.51, 173.44], "8313:4815": [1.1356, 2.2713, 1.8529, 2.2713, 1.2638, 0, 0, 0], "8313:17373": [3.0566, 2.2713, 4.501, 9.9552, 4.3167, 0, 0, 0], "770:20906": [30.33, 36.099, 47.265, 56.878, 46.415, 30.33, 316.75, 103.27], "770:184": [30.32, 36.5, 47.622, 44.934, 46.146, 30.32, 283.44, 137.01], "770:22529": [30.335, 43.577, 46.091, 60.206, 47.459, 30.335, 291.78, 132.52], "4002:17830": [25.896, 29.206, 34.199, 30.503, 35.1, 25.896, 236.92, 113.72], "770:4771": [36.641, 45.023, 56.47, 57.306, 57.089, 36.641, 432.72, 173.7], "770:185": [35.126, 58.483, 54.879, 49.584, 54.019, 35.126, 377.7, 147.38], "770:191": [40.003, 59.473, 62.445, 77.667, 61.846, 40.003, 378.57, 171.84], "770:12011": [32.575, 65.558, 51.04, 63.095, 49.687, 32.575, 333.16, 142.87], "20221:258": [7.5886, 10.017, 11.473, 8.8924, 11.126, 1.3963, 18.152, 5.5852], "20221:17858": [2.3272, 1.1396, 3.3082, 4.7025, 3.5686, 0, 0, 0], "20221:5260": [4.8505, 5.9897, 7.3802, 9.8942, 7.0466, 0, 0, 0], "20221:1382": [6.3007, 8.3148, 9.1904, 5.1059, 9.4658, 6.3007, 53.816, 27.723], "20221:21004": [1.1397, 1.1397, 1.8477, 1.1397, 1.4417, 0, 0, 0], "20221:6748": [3.6631, 2.4263, 5.2009, 7.4233, 5.5571, 0, 0, 0], "20221:532": [4.8425, 2.4194, 6.97, 10.106, 7.2612, 4.8425, 55.646, 15.667], "20221:525": [3.5425, 9.3093, 4.8372, 0, 5.3981, 0, 0, 0], "20221:12146": [3.663, 1.1399, 5.5667, 7.6199, 5.1907, 0, 0, 0], "20221:576": [1.1399, 0, 1.4633, 1.1399, 1.7887, 0, 0, 0], "20221:502": [4.8512, 10.498, 7.003, 3.8112, 7.3601, 0, 0, 0], "20221:2723": [2.3276, 0, 3.6033, 9.2625, 3.193, 0, 0, 0], "20221:4039": [1.14, 0, 1.8317, 1.14, 1.3916, 0, 0, 0], "20221:5218": [2.3764, 2.3764, 3.5396, 2.4727, 3.3604, 1.2363, 8.6544, 9.8907], "20221:19247": [4.8509, 8.5632, 6.9369, 11.281, 7.2037, 2.5237, 34.146, 6.2332], "20221:21005": [6.1917, 12.139, 8.5583, 3.8219, 9.5799, 0, 0, 0], "20221:2698": [2.3274, 1.14, 3.4726, 8.1695, 3.1883, 0, 0, 0], "20221:131799": [2.3275, 2.3275, 3.4894, 5.7476, 3.2475, 0, 0, 0], "19887:440": [2.3276, 2.2803, 3.1956, 5.7953, 3.0784, 2.3276, 12.92, 9.2631], "19887:605": [4.8517, 8.3706, 6.3755, 7.3797, 6.5973, 4.8517, 33.215, 24.459], "19887:2495": [2.3278, 2.3278, 3.1785, 4.7031, 3.1595, 0, 0, 0], "19887:441": [7.5877, 18.01, 10.549, 4.9031, 10.246, 3.9202, 34.256, 23.572], "19887:524": [4.8505, 10.75, 6.4986, 4.9952, 6.6286, 0, 0, 0], "19887:5270": [2.3274, 1.1872, 3.1199, 4.7018, 3.2429, 0, 0, 0], "19887:131860": [4.8508, 4.7018, 6.569, 3.7106, 6.5501, 2.5234, 23.794, 8.7044], "20221:497": [2.3277, 1.1402, 3.2825, 5.8904, 3.4864, 2.3277, 23.325, 6.9832], "20221:3076": [7.5879, 17.807, 11.271, 17.242, 11.177, 7.5879, 65.768, 24.049], "20221:498": [2.3274, 5.7949, 3.2329, 8.3104, 3.4326, 0, 0, 0], "20221:8222": [2.3274, 1.1402, 3.211, 7.1232, 3.3825, 2.3274, 19.524, 8.2634], "20221:3101": [7.5875, 21.561, 11.206, 3.9321, 11.074, 7.5875, 70.304, 31.183], "20221:131794": [3.5646, 5.796, 4.7781, 2.4244, 5.6948, 0, 0, 0], "20221:8281": [2.3279, 1.1878, 3.5035, 5.796, 3.2657, 0, 0, 0], "20221:519": [6.1772, 20.69, 8.6372, 7.4194, 9.3691, 6.1772, 47.033, 17.676], "20221:8091": [2.3274, 3.4675, 3.2398, 5.8419, 3.4082, 0, 0, 0], "20221:620": [6.2926, 11.369, 9.702, 8.8284, 8.7304, 1.3406, 14.746, 6.7028], "20221:540": [2.3271, 2.3271, 3.2543, 3.514, 3.3989, 0, 0, 0], "20221:20712": [4.8506, 7.2734, 7.2118, 7.374, 7.0132, 2.5235, 16.584, 7.5704], "20221:562": [4.8496, 10.744, 6.9686, 5.0459, 7.2323, 0, 0, 0], "20221:484": [2.3273, 3.4677, 3.2799, 8.1688, 3.3808, 0, 0, 0], "20221:21948": [4.8368, 9.3905, 7.1882, 8.6189, 7.0344, 0, 0, 0], "19887:1895": [7.587, 10.059, 10.228, 1.3956, 10.575, 7.587, 71.455, 28.835], "19887:572": [2.3276, 0, 3.272, 3.5148, 3.0775, 2.3276, 15.106, 10.638], "19887:152": [2.3281, 3.5157, 3.0552, 4.6561, 3.2565, 2.3281, 21, 5.9382], "19887:557": [2.3282, 2.2809, 3.0644, 7.0793, 3.294, 2.3282, 25.61, 8.1251], "19887:1929": [7.5897, 23.999, 10.389, 7.5423, 10.353, 7.5897, 76.929, 23.648], "20221:131800": [2.3282, 1.1404, 3.3269, 4.7038, 3.523, 0, 0, 0], "20221:515": [6.1787, 11.196, 9.6022, 3.7031, 8.7477, 0, 0, 0], "20221:11523": [2.3281, 3.5157, 3.2951, 4.6561, 3.5112, 2.3281, 25.703, 9.3595], "20221:443": [4.8984, 8.5672, 8.0706, 7.4268, 6.3634, 3.5576, 44.146, 11.819], "20221:22294": [2.3208, 4.6017, 3.2554, 5.782, 3.359, 2.3208, 24.588, 10.384], "20221:909": [7.5721, 21.47, 11.16, 7.2768, 11.133, 7.5721, 87.674, 22.118], "20221:561": [2.3274, 3.4213, 3.2821, 4.6547, 3.4723, 0, 0, 0], "20221:7922": [6.1912, 9.7006, 8.9143, 6.0492, 9.3208, 1.3409, 8.0453, 6.7044], "20221:7825": [2.3279, 2.3279, 3.3522, 9.3117, 3.4903, 2.3279, 24.42, 5.7963], "20221:139": [7.5888, 27.939, 11.273, 13.009, 11.211, 7.5888, 86.907, 25.491], "20221:20710": [6.3012, 16.43, 9.5258, 6.2984, 9.0612, 0, 0, 0], "20221:19250": [2.3278, 3.5616, 3.5027, 6.9833, 3.2669, 0, 0, 0], "20221:7672": [7.5803, 16.164, 11.038, 6.4904, 11.226, 7.5803, 70.358, 15.362], "20221:21944": [2.3202, 1.1797, 3.4278, 7.0389, 3.2564, 2.3202, 18.484, 5.7029], "20221:1037": [7.5808, 8.4086, 11.226, 6.3299, 11.351, 2.7367, 23.511, 11.002], "20221:13018": [2.3281, 2.375, 3.5312, 4.6561, 3.3476, 0, 0, 0], "20221:131795": [1.1406, 0, 1.9298, 0, 1.3885, 0, 0, 0], "20221:3611": [6.4015, 6.7127, 9.2457, 4.0802, 9.7981, 1.3963, 18.152, 5.5852], "20221:2491": [2.3282, 3.4688, 3.3074, 4.7035, 3.5205, 0, 0, 0], "20221:132427": [4.8442, 7.2624, 7.2999, 7.2212, 7.061, 0, 0, 0], "20221:266": [7.5877, 12.39, 11, 10.84, 11.298, 2.7363, 24.572, 9.495], "20221:566": [2.3278, 0, 3.4487, 5.8429, 3.2409, 0, 0, 0], "20221:22288": [2.3281, 3.4688, 3.3398, 4.7031, 3.4647, 0, 0, 0], "20221:3364": [1.1406, 2.2813, 1.3496, 0, 1.9199, 0, 0, 0], "20221:2988": [7.5881, 6.2478, 11.126, 9.5523, 11.335, 2.7365, 24.629, 10.946], "20221:2712": [2.328, 0, 3.4867, 2.328, 3.2962, 0, 0, 0], "20221:20297": [4.8518, 10.702, 7.0838, 10.94, 7.1323, 2.5242, 36.627, 10.199], "19887:22281": [3.6641, 3.8616, 4.8747, 7.3792, 4.8626, 2.5234, 23.794, 8.7554], "20221:541": [7.5889, 16.167, 11.167, 6.7057, 11.287, 2.7372, 20.723, 15.083], "20221:22291": [2.3283, 0, 3.4963, 5.7504, 3.3494, 0, 0, 0], "20221:6742": [4.8522, 3.516, 7.1371, 11.285, 7.2205, 2.5238, 30.286, 6.3349], "20221:5239": [2.3284, 2.3753, 3.4864, 3.516, 3.3613, 0, 0, 0], "5454:2681": [4.9322, 7.2153, 6.8177, 7.5397, 7.0983, 4.9322, 52.55, 22.444], "5454:6273": [2.3302, 2.2831, 3.4379, 4.6132, 3.1372, 2.3302, 27.962, 10.604], "745:4": [25.074, 26.551, 29.889, 25.585, 30.02, 25.074, 244.96, 106.41], "745:17": [29.841, 55.499, 36.339, 20.416, 35.398, 29.841, 332.33, 162], "745:10158": [25.056, 33.505, 30.068, 36.909, 30.003, 25.056, 255.55, 125.99], "745:3": [27.403, 31.997, 32.579, 26.54, 33.109, 27.403, 275.78, 153.89], "630:874": [34.474, 53.781, 46.192, 42.09, 46.981, 34.474, 336.65, 193.51], "630:4936": [34.343, 35.939, 46.577, 68.221, 46.316, 34.343, 363.43, 147.41], "5454:5": [12.842, 23.652, 17.16, 6.5784, 18.184, 12.842, 112.74, 44.989], "5454:6072": [1.1422, 0, 1.505, 1.1422, 1.8019, 1.1422, 11.422, 1.1422], "5454:5488": [6.7235, 5.8525, 9.4777, 3.1188, 9.34, 6.7235, 51.443, 21.259], "5454:4811": [2.3316, 0, 3.3672, 5.8525, 3.1555, 2.3316, 18.653, 2.3787], "745:8950": [27.295, 32.454, 32.969, 24.811, 32.379, 27.295, 280.64, 135.56], "745:9739": [24.953, 24.642, 29.807, 40.819, 29.988, 24.953, 245.21, 122.71], "4005:862": [30.723, 30.925, 43.083, 41.474, 42.746, 0, 0, 0], "4005:7237": [30.701, 36.892, 42.896, 41.463, 42.889, 0, 0, 0], "5672:5518": [4.7664, 7.1925, 7.2358, 11.846, 6.8771, 4.7664, 46.353, 8.2907], "5672:4384": [7.3701, 9.8114, 10.983, 7.6139, 11.343, 7.3701, 59.595, 27.071], "5672:8664": [4.7161, 0, 7.3279, 17.566, 6.6936, 4.7161, 46.22, 16.55], "5672:7349": [10.175, 26.15, 15.315, 4.0146, 15.738, 10.175, 85.777, 16.577], "3939:1963": [29.203, 48.455, 41.06, 58.068, 40.478, 29.203, 266.01, 154.79], "3939:21949": [29.247, 34.662, 41.131, 25.328, 40.928, 29.247, 283.13, 126.47], "3913:3153": [29.304, 49.726, 43.298, 26.003, 42.738, 29.304, 311.54, 101.97], "3913:11550": [29.35, 41.802, 42.938, 39.542, 43.1, 29.35, 355.03, 117.11], "3934:6097": [37.398, 33.589, 49.834, 49.698, 49.598, 25.226, 237.63, 106.18], "3934:10080": [37.327, 43.823, 49.582, 76.759, 49.553, 25.152, 252.53, 121.93], "745:11972": [27.325, 29.021, 32.638, 34.548, 32.929, 27.325, 248.98, 119.62], "745:11989": [25.113, 19.201, 30.203, 43.299, 29.84, 25.113, 254.78, 95.835], "3934:2671": [37.45, 47.331, 49.796, 46.19, 49.867, 25.258, 254.05, 102.68], "3934:7466": [37.367, 55.472, 49.717, 40.579, 49.739, 25.197, 242.24, 119.45], "745:15": [25.013, 24.748, 30.388, 37.288, 29.486, 25.013, 219.02, 124.02], "745:9": [24.899, 39.809, 29.734, 29.881, 29.824, 24.899, 232.34, 141.05], "745:21": [25.057, 39.733, 29.795, 28.061, 30.105, 25.057, 232.13, 117.75], "745:2975": [29.743, 47.716, 36.194, 30.3, 35.101, 29.743, 247.45, 167], "680:19002": [28.303, 49.541, 36.084, 32.745, 34.915, 0, 0, 0], "680:4817": [27.908, 19.439, 34.907, 35.191, 35.189, 0, 0, 0], "650:7915": [31.035, 33.553, 41.677, 39.499, 41.116, 31.035, 307.26, 183.68], "650:5486": [32.202, 28.806, 43.131, 49.449, 42.59, 32.202, 311.75, 208.81], "3928:7253": [43.645, 62.747, 60.481, 48.696, 61.043, 0, 0, 0], "3928:7252": [37.826, 32.683, 53.028, 46.981, 52.484, 0, 0, 0], "745:10": [27.295, 24.146, 32.365, 30.899, 32.922, 27.295, 254.96, 157.44], "745:235": [25.026, 28.808, 30.077, 39.927, 29.843, 25.026, 226.53, 98.03], "745:7764": [25.04, 29.282, 29.825, 28.885, 29.982, 25.04, 254.06, 107.51], "745:20": [25.069, 37.388, 29.75, 36.433, 29.937, 25.069, 209.24, 131.11], "640:2688": [25.856, 58.456, 37.652, 35.415, 38.337, 25.856, 298.47, 109.27], "640:19195": [26.121, 34.557, 38.769, 37.562, 38.121, 26.121, 249.83, 124.46], "3932:17514": [23.267, 37.023, 35.987, 40.013, 35.657, 11.139, 91.64, 63.955], "3932:8931": [23.227, 28.788, 36.313, 36.046, 35.218, 11.127, 139.39, 65.744], "3932:20721": [23.425, 17.516, 36.506, 68.878, 35.508, 11.136, 110.15, 70.688], "3932:21534": [27.51, 40.544, 42.247, 27.66, 42.76, 15.385, 125.88, 80.428], "650:2672": [45.874, 63.3, 59.722, 46.132, 60.494, 45.874, 384.9, 270.09], "650:10309": [31.645, 27.408, 41.784, 62.82, 42.376, 31.645, 361.13, 195.97], "3943:7229": [46.989, 69.519, 64.179, 49.03, 64.388, 0, 0, 0], "3943:7231": [36.451, 60.157, 49.807, 60.498, 49.716, 0, 0, 0], "4005:858": [36.227, 65.162, 50.037, 33.799, 51.478, 0, 0, 0], "4005:7234": [30.685, 21.945, 42.754, 57.836, 43.058, 0, 0, 0], "3928:7258": [48.915, 65.462, 67.04, 40.149, 67.891, 0, 0, 0], "3928:20036": [48.043, 73.545, 66.002, 62.474, 66.542, 0, 0, 0], "24458:131809": [1.1509, 0, 2.2994, 1.1509, 1.5961, 0, 0, 0], "5672:6770": [4.7923, 14.377, 7.1281, 8.4131, 7.2585, 4.7923, 51.69, 21.532], "5672:2405": [7.4129, 8.242, 11.42, 8.8307, 11.279, 7.4129, 70.84, 20.695], "3939:596": [29.261, 47.172, 40.73, 25.064, 41.144, 29.261, 237.2, 153.94], "3939:3850": [29.189, 35.136, 40.66, 40.208, 40.839, 29.189, 266.09, 156.08], "5672:7348": [4.7437, 3.6389, 7.2028, 23.787, 7.0514, 4.7437, 52.274, 26.09], "5672:4396": [10.188, 19.88, 15.565, 9.4298, 15.728, 10.188, 85.907, 28.714], "3939:22271": [29.192, 29.914, 40.79, 51.607, 40.655, 29.192, 271.08, 136.5], "3939:2533": [29.25, 64.906, 40.408, 36.206, 41.171, 29.25, 268.2, 150.69], "5330:403": [1.1526, 1.1526, 1.4266, 4.6103, 2.1316, 1.1526, 11.526, 1.1526], "5330:261": [2.4538, 4.6103, 3.7253, 3.9036, 3.9189, 2.4538, 35.952, 2.6024], "5330:254": [1.1526, 3.4577, 2.2229, 0, 1.3718, 1.1526, 8.068, 2.3052], "24458:131828": [1.153, 0, 1.5561, 3.459, 2.3593, 0, 0, 0], "3939:21539": [29.218, 23.526, 41.389, 41.728, 40.318, 29.218, 252.1, 148.81], "3939:22300": [29.27, 31.403, 40.647, 53.551, 40.712, 29.27, 279.58, 159.06], "3913:7853": [29.49, 47.397, 43.873, 39.004, 42.804, 29.49, 307.91, 116.38], "3913:575": [29.349, 44.117, 43.038, 45.113, 43.023, 29.349, 318.9, 129.08], "24458:131841": [3.6339, 11.881, 6.9329, 7.387, 5.9948, 0, 0, 0], "3939:1941": [29.326, 48.123, 41.062, 27.056, 41.076, 29.326, 313.11, 179.15], "3939:21927": [29.235, 45.237, 40.942, 54.816, 40.674, 29.235, 247.82, 162.65], "745:19685": [25.012, 16.471, 30.006, 37.37, 29.783, 25.012, 266.01, 103], "745:7767": [25.052, 25.733, 29.781, 25.806, 30.027, 25.052, 233.44, 126.79], "3903:10163": [35.589, 27.278, 38.497, 20.069, 38.819, 0, 0, 0], "3903:6": [24.729, 21.741, 27.568, 20.291, 27.13, 0, 0, 0], "680:131688": [27.866, 15.533, 35.741, 39.666, 34.273, 0, 0, 0], "680:9902": [27.789, 21.863, 34.684, 42.776, 35.074, 0, 0, 0], "3934:22517": [37.385, 44.452, 50.001, 64.645, 49.158, 23.766, 233.69, 74.117], "3934:17671": [37.448, 40.242, 49.676, 62.546, 50.023, 25.259, 233.67, 123.01], "3928:131835": [42.803, 49.149, 59.228, 51.981, 59.323, 0, 0, 0], "3928:7259": [53.663, 86.079, 73.768, 51.569, 73.594, 0, 0, 0], "745:14": [25.077, 24.841, 29.948, 20.489, 29.936, 25.077, 221.91, 115.33], "745:19": [25.064, 26.818, 30.437, 34.539, 29.407, 25.064, 244.21, 115.13], "680:1007": [27.937, 35.786, 35.534, 42.438, 34.097, 0, 0, 0], "680:5492": [32.88, 43.799, 40.803, 25.887, 41.279, 0, 0, 0], "3928:131213": [38.012, 54.794, 52.39, 60.261, 53.395, 0, 0, 0], "3928:17516": [42.703, 55.276, 59.138, 54.518, 58.898, 0, 0, 0], "3943:7369": [36.612, 55.234, 50.16, 53.072, 49.745, 0, 0, 0], "3943:131295": [46.414, 66.58, 63.16, 41.354, 63.646, 0, 0, 0], "3943:22330": [36.63, 37.155, 49.915, 52.654, 50.001, 0, 0, 0], "3943:7224": [41.829, 56.419, 57.275, 48.773, 57.156, 0, 0, 0], "650:2690": [46.216, 61.58, 60.094, 58.441, 60.948, 46.216, 452.58, 279.06], "650:5485": [31.241, 20.563, 41.164, 48.916, 41.567, 31.241, 245.79, 196.76], "640:4134": [26.175, 22.84, 39.092, 32.927, 37.968, 22.118, 214.57, 113.88], "640:4133": [25.818, 39.083, 38.075, 41.67, 37.7, 25.818, 294.03, 116.12], "3934:21313": [37.415, 35.943, 49.952, 59.671, 49.532, 25.218, 225.53, 96.267], "3934:5584": [37.429, 56.695, 49.63, 28.321, 49.993, 25.238, 227.56, 111.11], "3932:20722": [27.515, 52.778, 41.956, 47.33, 42.704, 13.269, 121.05, 95.548], "3932:10129": [32.009, 56.899, 49.035, 37.457, 49.787, 19.832, 178.25, 123.28], "745:16": [32.343, 58.518, 38.983, 25.275, 38.588, 32.343, 274.76, 159.71], "745:10060": [27.399, 31.669, 32.464, 21.136, 32.989, 27.399, 246.69, 114.85], "19915:22525": [25.333, 35.145, 38.006, 37.565, 39.434, 25.333, 273.42, 134.36], "3932:10124": [27.499, 50.687, 41.986, 45.56, 43.018, 15.361, 165.92, 85.87], "3932:17233": [23.202, 24.366, 36.506, 38.099, 35.113, 11.114, 119.13, 58.995], "4005:7239": [41.803, 73.111, 58.952, 40.918, 58.546, 0, 0, 0], "4005:131790": [30.73, 38.487, 42.928, 58.893, 42.955, 0, 0, 0], "650:5484": [45.128, 61.186, 59.078, 36.152, 59.317, 45.128, 386.45, 295.83], "650:6137": [48.843, 84.255, 63.713, 49.403, 64.138, 48.843, 401.83, 323.25], "640:885": [26.137, 45.151, 39.148, 34.342, 38.064, 26.137, 259.17, 141.5], "640:4137": [25.833, 37.986, 37.738, 31.796, 38.651, 25.833, 281.86, 136.66], "3943:132480": [36.52, 24.504, 50.002, 61.134, 49.88, 0, 0, 0], "3943:7225": [38.039, 49.172, 51.865, 54.331, 51.801, 0, 0, 0], "745:12": [27.486, 32.226, 32.471, 25.093, 32.972, 27.486, 290.99, 108.69], "745:18": [25.024, 15.142, 29.866, 26.42, 29.927, 25.024, 221.46, 149.85], "17893:223": [1.1555, 1.1555, 1.854, 3.4665, 1.342, 1.1555, 10.399, 3.4665], "17893:218": [1.1555, 3.4665, 1.342, 1.1555, 1.854, 1.1555, 10.399, 3.4665], "3932:221": [36.623, 60.81, 55.582, 43.928, 57.292, 23.308, 239.77, 140.24], "3932:21533": [36.517, 79.319, 56.666, 49.926, 55.995, 21.17, 212.5, 131.83], "3932:10131": [23.342, 22.928, 35.492, 39.873, 36.794, 11.203, 111.74, 62.304], "3932:131881": [31.913, 53.523, 49.329, 32.735, 49.375, 19.794, 188.39, 88.242], "3928:7870": [37.85, 27.932, 52.638, 51.097, 52.605, 0, 0, 0], "3928:7254": [37.963, 50.796, 53.179, 51.486, 52.701, 0, 0, 0], "650:5489": [31.062, 40.844, 41.399, 38.026, 41.614, 31.062, 279.85, 197], "650:4815": [32.071, 44.236, 42.074, 43.279, 42.799, 32.071, 302.2, 186.52], "4002:18455": [21.324, 20.605, 29.489, 47.769, 27.259, 21.324, 236.38, 89.315], "4005:20705": [33.288, 63.601, 47.21, 46.84, 46.057, 0, 0, 0], "4005:2057": [38.912, 54.789, 54.663, 38.988, 54.71, 0, 0, 0], "3913:8118": [29.384, 35.703, 43.523, 64.79, 42.563, 29.384, 289.32, 101.8], "3913:572": [29.584, 59.442, 42.695, 30.832, 44.379, 29.584, 272.03, 121.35], "3939:442": [29.217, 37.631, 40.762, 42.149, 40.839, 29.217, 279, 118.08], "3939:2991": [29.241, 33.561, 40.643, 39.481, 41.054, 29.241, 247.08, 161.86], "3913:909": [29.579, 48.469, 43.493, 34.422, 43.564, 29.579, 233.49, 103.19], "3913:7860": [29.245, 37.577, 42.447, 60.578, 43.193, 29.245, 263.69, 130.61], "3913:3585": [29.303, 48.25, 43.085, 45.555, 42.809, 29.303, 265.13, 116.19], "3913:3101": [29.561, 58.075, 43.416, 35.566, 43.483, 29.561, 262.37, 126.57], "3939:18285": [29.239, 27.04, 41.223, 33.132, 40.41, 29.239, 274.03, 192.4], "3939:3852": [29.234, 43.322, 40.247, 35.301, 41.342, 29.234, 216.26, 143.86], "3939:3851": [29.248, 34.497, 41.215, 32.653, 40.707, 29.248, 247.21, 119.3], "3939:11336": [29.257, 47.035, 40.595, 35.273, 41.157, 29.257, 206.09, 164.44], "23523:21302": [6.0943, 8.5327, 8.1208, 6.278, 9.353, 6.0943, 37.872, 24.468], "23523:21823": [3.5631, 1.1872, 5.6771, 2.3202, 4.5346, 3.5631, 33.45, 11.962], "745:9785": [25.038, 26.66, 29.839, 29.6, 29.915, 25.038, 255.87, 114.12], "745:9744": [27.441, 33.335, 32.146, 43.323, 33.289, 27.441, 261.46, 146.47], "3903:7845": [26.391, 35.715, 29.659, 26.82, 28.609, 0, 0, 0], "3903:10151": [24.93, 16.533, 27.715, 25.545, 27.267, 0, 0, 0], "3903:13": [24.956, 13.231, 26.54, 27.691, 28.462, 0, 0, 0], "3903:18260": [39.714, 61.628, 43.272, 31.839, 43.033, 0, 0, 0], "680:5490": [27.857, 33.353, 34.64, 34.159, 35.057, 0, 0, 0], "680:9903": [27.877, 38.254, 34.73, 29.174, 34.977, 0, 0, 0], "3903:11963": [24.808, 36.041, 27.406, 18.243, 27.359, 0, 0, 0], "3903:10154": [31.683, 36.852, 34.853, 33.028, 34.234, 0, 0, 0], "3903:10058": [24.788, 15.34, 27.483, 32.646, 27.232, 0, 0, 0], "3903:10145": [24.756, 15.423, 28.129, 16.392, 26.352, 0, 0, 0], "3903:5263": [31.566, 41.652, 34.89, 47.971, 33.846, 0, 0, 0], "3903:18284": [23.549, 15.164, 25.026, 40.031, 26.746, 0, 0, 0], "3903:10109": [27.047, 34.911, 28.236, 23.538, 30.979, 0, 0, 0], "3903:10374": [24.835, 23.212, 27.295, 25.834, 27.152, 0, 0, 0], "3903:10157": [24.788, 21.915, 26.581, 30.538, 27.988, 0, 0, 0], "640:7427": [26.102, 33.443, 38.256, 43.323, 39.127, 23.613, 171.7, 129.45], "640:4422": [25.857, 25.65, 38.071, 40.58, 38.475, 25.857, 274.59, 144.19], "650:7445": [30.73, 35.915, 41.096, 44.053, 40.609, 30.73, 366.32, 154.21], "650:8109": [45.558, 67.508, 59.47, 39.377, 59.446, 45.558, 431.4, 274.11], "3934:2675": [37.455, 78.573, 49.696, 28.831, 49.649, 23.808, 253.32, 105.06], "3934:2670": [37.479, 57.403, 49.363, 38.787, 50.122, 25.291, 247.79, 119.92], "3903:6756": [27.031, 59.351, 29.767, 27.061, 29.283, 0, 0, 0], "3903:11993": [24.824, 16.515, 28.282, 16.859, 26.523, 0, 0, 0], "23523:18221": [4.8163, 8.3347, 7.4332, 1.2515, 6.275, 4.8163, 33.599, 16.963], "23523:131561": [3.564, 0, 4.761, 8.2626, 5.3906, 3.564, 29.697, 7.2115], "745:8": [25.125, 34.432, 29.874, 36.54, 29.649, 25.125, 201.17, 122.48], "745:11": [29.878, 30.646, 35.181, 43.403, 36.122, 29.878, 312.63, 132.55], "3903:10743": [31.545, 31.246, 33.384, 25.904, 35.707, 0, 0, 0], "3943:7226": [41.359, 66.875, 56.371, 52.809, 56.498, 0, 0, 0], "3943:7232": [42.677, 64.692, 58.301, 41.861, 58.179, 0, 0, 0], "3943:21987": [36.63, 36.858, 50.014, 59.104, 50.143, 0, 0, 0], "3943:21092": [41.522, 40.601, 56.687, 53.146, 56.582, 0, 0, 0], "650:9762": [31.939, 35.07, 42.388, 35.657, 42.767, 31.939, 320.75, 209.99], "650:5488": [48.843, 70.152, 64.307, 41.142, 63.236, 48.843, 452.74, 256.7], "640:4138": [26.011, 23.943, 37.94, 32.706, 39.018, 26.011, 255.81, 164.05], "640:4139": [25.903, 61.873, 38.286, 23.294, 38.068, 25.903, 271.08, 120.33], "3934:7385": [37.368, 45.293, 49.57, 34.338, 49.615, 25.242, 219.89, 94.612], "3934:5583": [37.363, 51.876, 49.55, 60.328, 49.516, 25.186, 247.16, 105.52], "3903:2741": [24.619, 22.039, 27.641, 20.728, 26.515, 0, 0, 0], "3903:10149": [27.044, 29.7, 28.988, 19.801, 30.17, 0, 0, 0], "745:17702": [25.058, 15.797, 29.817, 31.451, 29.806, 25.058, 204.89, 113.96], "745:5": [29.89, 43.006, 35.563, 24.753, 35.719, 29.89, 274.13, 168.53], "3932:20720": [23.534, 38.817, 37.072, 45.615, 35.587, 11.195, 104.68, 55.244], "3932:9371": [23.282, 26.601, 35.551, 37.364, 36.287, 11.19, 122.7, 66.098], "4005:859": [30.753, 35.861, 42.806, 37.808, 43.016, 0, 0, 0], "4005:132447": [30.713, 41.805, 42.832, 64.558, 42.706, 0, 0, 0], "3928:7251": [37.812, 37.745, 52.945, 79.472, 51.977, 0, 0, 0], "3928:7257": [37.796, 53.514, 52.848, 51.038, 52.231, 0, 0, 0], "650:9761": [31.345, 29.235, 41.859, 53.29, 41.232, 31.345, 292.72, 190.83], "650:4928": [31.072, 26.299, 40.854, 48.361, 41.364, 31.072, 225.53, 153.21], "640:8110": [25.857, 26.603, 38.349, 26.542, 38.221, 25.857, 240.51, 157.48], "640:6072": [25.882, 30.185, 38.342, 40.168, 38.065, 25.882, 267.33, 143.32], "650:2919": [45.656, 45.97, 59.622, 48.784, 59.956, 45.656, 437.4, 240.08], "650:6101": [31.245, 34.824, 41.697, 40.335, 41.032, 31.245, 297.39, 191.02], "5672:4895": [4.814, 10.648, 7.1725, 6.0498, 7.4135, 4.814, 38.52, 20.607], "23523:13313": [6.1234, 8.6056, 9.0955, 8.5128, 8.2606, 6.1234, 32.016, 19.78], "23523:21911": [3.5846, 4.7514, 4.5801, 6.0025, 5.4491, 3.5846, 23.926, 14.367], "3913:3132": [29.286, 29.153, 43.203, 51.081, 42.588, 29.286, 299.17, 83.854], "3913:607": [29.331, 33.578, 42.497, 60.802, 43.261, 29.331, 273.28, 112.35], "23523:18406": [6.1224, 12.042, 8.6051, 9.8542, 8.7054, 6.1224, 37.987, 22.155], "23523:131657": [3.5855, 3.5575, 5.5493, 7.0884, 4.5336, 3.5855, 21.43, 15.536], "3903:10146": [36.626, 35.977, 39.422, 39.465, 40.051, 0, 0, 0], "3903:2": [24.621, 26.471, 27.118, 34.494, 26.864, 0, 0, 0], "640:10144": [25.868, 26.195, 37.888, 23.699, 38.554, 25.868, 292.84, 131.89], "640:4129": [25.848, 50.096, 37.121, 42.145, 38.846, 25.848, 251.07, 173.01], "5672:7347": [4.8407, 5.9675, 7.4284, 8.3555, 7.3965, 4.8407, 45.857, 20.484], "23523:20795": [3.6054, 9.5013, 4.8328, 2.4318, 5.4904, 3.6054, 32.449, 16.882], "23523:21707": [3.6045, 3.6609, 5.5169, 18.024, 4.6479, 3.6045, 36.013, 16.905], "23523:2761": [6.1522, 12.219, 8.9058, 9.8172, 8.7326, 6.1522, 52.798, 29.503], "23523:22060": [7.4542, 14.713, 9.8652, 12.479, 11.572, 7.4542, 65.448, 28.368], "22947:9943": [5.0245, 1.2829, 6.8906, 17.558, 7.1346, 5.0245, 65.667, 12.704], "22947:7242": [12.103, 16.319, 16.865, 6.6901, 17.26, 12.103, 149.82, 34.958], "22947:884": [12.169, 24.933, 17.29, 9.8976, 17.234, 12.169, 120.94, 55.061], "22947:20036": [5.1853, 8.1383, 7.7208, 7.5129, 6.9651, 5.1853, 60.002, 12.942], "22947:19231": [5.0189, 5.9291, 6.8594, 13.842, 7.2354, 5.0189, 56.004, 26.461], "22947:8317": [5.0655, 12.564, 6.815, 12.65, 7.2224, 5.0655, 63.88, 24.103], "23523:2757": [6.1713, 7.4309, 9.0289, 6.2497, 8.7647, 6.1713, 48.077, 25.786], "23523:21542": [3.6263, 3.6547, 4.6892, 7.2243, 5.7818, 3.6263, 35.224, 16.923], "23523:13310": [6.1944, 9.9963, 9.1735, 2.4183, 8.7472, 6.1944, 51.044, 25.733], "23523:21129": [3.6271, 6.0448, 5.4178, 6.0172, 5.0138, 3.6271, 32.868, 14.453], "4002:19405": [23.605, 36.994, 30.834, 40.826, 32.344, 23.605, 234.21, 87.325], "770:9817": [1.1824, 4.7294, 1.9007, 3.5471, 1.3921, 1.1824, 9.4589, 1.1824], "770:20279": [1.1824, 3.5471, 1.3921, 4.7294, 1.9007, 1.1824, 9.4589, 1.1824], "22947:131783": [5.038, 3.7487, 6.9584, 11.457, 7.3686, 5.038, 48.63, 17.466], "22947:858": [12.086, 20.206, 16.907, 14.935, 17.423, 12.086, 161.3, 51.093], "22947:2057": [17.135, 28.338, 24.178, 13.088, 24.13, 17.135, 187.79, 63.492], "22947:7259": [5.1764, 6.5961, 7.7276, 8.9465, 6.9772, 5.1764, 58.717, 27.355], "22947:7225": [12.004, 8.1185, 16.965, 13.354, 17.25, 12.004, 100.49, 57.127], "22947:7253": [5.0876, 2.573, 7.1063, 11.465, 7.238, 5.0876, 52.508, 29.278], "3932:3432": [23.679, 34.484, 36.79, 53.225, 36.328, 9.9621, 88.021, 53.347], "22947:862": [5.1394, 5.4364, 7.4279, 2.6218, 7.1968, 5.1394, 60.658, 25.91], "22947:7249": [12.199, 16.472, 17.614, 11.013, 17.241, 12.199, 103.74, 65.806], "22947:7258": [5.1472, 5.1472, 7.2929, 3.9086, 7.1732, 5.1472, 78.153, 11.582], "22947:7239": [17.137, 26.701, 24.305, 20.145, 24.034, 17.137, 204.74, 85.095], "3907:4411": [29.314, 68.039, 44.451, 33.68, 44.78, 6.5955, 60.909, 30.77], "3907:21846": [29.163, 27.022, 44.708, 71.242, 43.862, 6.5133, 71.089, 32.104], "735:264": [40.032, 56.005, 59.57, 64.078, 59.712, 40.032, 531.44, 155.06], "735:257": [40.001, 95.947, 59.279, 32.086, 59.821, 40.001, 479.57, 172.74], "3949:6762": [31.594, 32.181, 42.88, 39.848, 43.774, 21.238, 193.51, 124.36], "3949:6037": [39.077, 50.63, 53.281, 30.67, 54.151, 28.738, 292.63, 170.82], "640:5362": [26.313, 22.91, 39.612, 57.801, 37.99, 26.313, 282.48, 130.17], "23541:133982": [22.499, 28.647, 38.361, 40.474, 37.831, 22.499, 187.56, 87.295], "23541:133990": [22.725, 22.308, 38.179, 45.811, 38.33, 22.725, 214.69, 90.298], "3929:7243": [27.701, 31.246, 38.388, 66.096, 38.212, 0, 0, 0], "3929:7245": [37.836, 66.908, 52.053, 61.24, 53.382, 0, 0, 0], "3937:7077": [23.858, 19.894, 30.098, 13.063, 31.125, 23.858, 224.18, 84.304], "3937:11913": [21.159, 12.233, 28.107, 15.088, 26.708, 21.159, 185.13, 67.104], "3937:7085": [18.625, 36.687, 24.355, 3.3098, 23.896, 18.625, 170.73, 64.021], "3937:21990": [25.5, 22.273, 31.803, 17.246, 33.539, 25.5, 213.2, 85.648], "3937:18615": [18.58, 15.024, 24.629, 15.115, 23.436, 18.58, 163.71, 87.662], "3937:7079": [23.988, 29.969, 30.344, 13.998, 31.365, 22.157, 229.37, 80.308], "735:254": [42.294, 54.822, 62.774, 48.398, 62.933, 42.294, 472.36, 180.13], "735:250": [42.224, 49.232, 62.815, 88.583, 62.581, 42.224, 431.99, 194.15], "3940:248": [35.997, 40.456, 46.009, 41.063, 45.672, 18.027, 162.22, 81.373], "3940:252": [38.191, 36.459, 48.623, 59.568, 48.389, 20.457, 194.92, 85.294], "3940:411": [36.36, 39.624, 46.014, 60.041, 46.936, 18.381, 186.97, 76.463], "3940:247": [38.27, 68.864, 49.406, 27.669, 47.907, 18.058, 180.4, 72.555], "3940:253": [38.061, 53.646, 47.601, 43.645, 49.139, 18.02, 203.36, 76.073], "3940:265": [39.092, 57.847, 49.777, 13.65, 49.711, 20.851, 184.78, 73.655], "3940:259": [37.977, 60.752, 48.814, 40.177, 47.317, 18.065, 155.73, 64.206], "3940:422": [38.103, 23.829, 48.677, 77.832, 48.07, 18.07, 196.87, 37.588], "3940:249": [37.977, 45.044, 47.262, 46.518, 48.898, 18.052, 129.73, 58.29], "3940:405": [38.29, 45.304, 48.233, 61.662, 48.378, 18.082, 170.78, 85.227], "24457:22009": [4.0847, 10.859, 7.0568, 4.4142, 6.4523, 0, 0, 0], "24457:20849": [1.2001, 0, 1.3962, 1.2001, 1.9012, 0, 0, 0], "24457:131857": [2.555, 1.2001, 3.5514, 4.0647, 3.9515, 0, 0, 0], "24457:21120": [1.2001, 0, 1.3494, 1.2001, 1.8776, 0, 0, 0], "3907:18794": [29.294, 34.05, 44.722, 50.881, 44.296, 6.6015, 72.657, 25.296], "3907:3746": [29.29, 50.81, 44.874, 39.222, 44.518, 6.5288, 86.758, 30.367], "3937:20814": [21.23, 16.336, 28.187, 21.803, 26.45, 21.23, 177.47, 58.624], "3937:22348": [21.139, 16.529, 27.271, 31.712, 27.245, 19.308, 193.79, 56.886], "735:263": [42.601, 54.582, 63.829, 73.994, 62.956, 42.601, 519.19, 149.81], "735:262": [40.355, 103.67, 59.826, 54.953, 60.256, 40.355, 409.45, 220.73], "3907:2790": [29.352, 78.316, 44.283, 28.415, 45.063, 6.6328, 80.72, 17.201], "3907:6907": [29.197, 58.009, 44.231, 38.966, 44.501, 6.5355, 84.914, 16.003], "3937:22350": [23.844, 17.034, 30.891, 43.075, 29.905, 23.844, 214.32, 77.763], "3937:7081": [23.839, 27.669, 29.253, 23.16, 31.716, 23.839, 182.91, 112.83], "8306:3454": [7.3151, 7.9789, 8.7123, 3.2756, 9.9223, 7.3151, 52.656, 36.639], "8306:3445": [2.4333, 1.2313, 3.1368, 3.6939, 2.9868, 2.4333, 13.398, 15.86], "3949:6041": [31.452, 36.306, 42.722, 45.373, 43.408, 19.108, 176.41, 106.81], "3949:17090": [31.623, 58.184, 43.898, 42.991, 42.733, 19.936, 187.47, 108.86], "3949:5268": [19.094, 20.956, 25.731, 29.356, 26.425, 10.694, 105.74, 53.057], "3949:10094": [19.095, 18.903, 26.567, 21.851, 25.614, 10.72, 95.894, 64.637], "640:8186": [26.333, 42.083, 39.361, 37.084, 38.494, 24.765, 273.9, 140.33], "3929:131282": [27.725, 41.066, 38.117, 43.617, 38.314, 0, 0, 0], "3929:11677": [27.743, 27.168, 38.544, 33.212, 38.187, 0, 0, 0], "8306:7632": [9.41, 7.6008, 12.015, 9.0293, 11.96, 9.41, 98.125, 42.979], "8306:6270": [2.4262, 0, 3.1398, 1.2236, 2.9767, 2.4262, 18.186, 8.4812], "23541:133984": [26.956, 37.355, 45.814, 22.27, 45.84, 26.956, 248.87, 103.48], "23541:22414": [26.938, 55.413, 45.914, 41.198, 45.334, 26.938, 238.6, 78.938], "8306:2674": [5.2648, 1.2242, 6.6539, 4.1703, 6.6214, 5.2648, 51.049, 35.578], "8306:4936": [2.4272, 0, 3.0597, 1.2242, 2.9401, 2.4272, 24.293, 16.991], "3932:20724": [27.952, 49.806, 43.525, 31.182, 43.122, 14.253, 111.51, 64.585], "23541:22413": [26.913, 82.757, 45.44, 34.874, 45.726, 26.913, 293.7, 103.9], "23541:133991": [22.574, 30.914, 38.284, 72.715, 38.183, 22.574, 214.78, 90.88], "23541:22417": [22.529, 28.271, 38.843, 53.84, 38.013, 22.529, 178.01, 116.7], "23541:21537": [37.475, 107.65, 63.273, 51.23, 63.868, 37.475, 401.01, 102.27], "735:267": [39.648, 63.132, 58.443, 78.932, 58.706, 39.648, 448.02, 115.41], "735:260": [42.293, 56.889, 62.944, 82.799, 62.858, 42.293, 467.65, 154.65], "3937:18825": [23.881, 26.923, 30.829, 39.076, 30.112, 23.881, 213.26, 49.057], "3937:7099": [21.136, 13.018, 27.214, 32.666, 27.172, 21.136, 195.04, 58.81], "3907:21540": [29.195, 34.357, 44.188, 84.397, 44.295, 6.5188, 94.947, 26.188], "3907:3759": [29.225, 49.883, 44.338, 53.91, 44.219, 6.527, 59.745, 26.219], "3907:13294": [29.326, 33.652, 44.461, 66.836, 44.578, 6.6139, 80.478, 32.335], "3907:1382": [29.351, 32.576, 43.876, 52.604, 45.384, 6.6389, 70.528, 25.397], "735:258": [40.079, 45.721, 59.985, 61.381, 59.17, 40.079, 424.99, 159.88], "735:266": [42.326, 47.464, 63.12, 58.627, 63.244, 42.326, 459.66, 154.29], "3937:131361": [23.868, 21.908, 29.777, 32.277, 31.326, 23.868, 215.64, 55.173], "3937:19298": [23.861, 14.233, 30.223, 27.845, 30.728, 23.861, 194.39, 96.757], "10749:148": [1.2077, 0, 1.9175, 4.8307, 1.4118, 1.2077, 10.869, 7.246], "10749:140": [1.2077, 4.8307, 1.4118, 0, 1.9175, 1.2077, 10.869, 7.246], "3907:519": [29.287, 89.335, 44.738, 20.983, 44.011, 6.6395, 61.077, 21.576], "3907:4405": [29.174, 37.621, 44.446, 52.533, 43.809, 6.521, 71.246, 20.045], "23541:133981": [32.06, 55.913, 54.305, 62.201, 54.506, 30.379, 303.18, 112.44], "23541:133986": [22.866, 36.324, 38.761, 31.013, 38.691, 22.866, 248.47, 90.977], "8306:2029": [9.824, 17.307, 12.236, 6.1962, 12.716, 9.824, 115.09, 55.728], "8306:6272": [2.4398, 3.6939, 3.0027, 6.0882, 2.9048, 2.4398, 29.232, 4.8569], "650:5264": [47.105, 81.737, 61.945, 48.798, 60.833, 47.105, 458.22, 301.51], "8306:9169": [2.4398, 1.2091, 2.9308, 2.4398, 2.9851, 2.4398, 14.661, 14.661], "8306:6273": [11.958, 15.516, 15.68, 9.7865, 14.528, 11.958, 140.39, 70.753], "3949:6763": [19.113, 17.639, 26.237, 40.735, 25.747, 10.713, 87.621, 49.944], "3949:21850": [19.129, 26.386, 26.402, 43.467, 25.607, 9.3805, 94.912, 57.053], "3929:17939": [27.747, 19.757, 38.129, 69.222, 38.276, 0, 0, 0], "3929:7242": [37.853, 61.398, 52.359, 41.829, 53.072, 0, 0, 0], "8306:9318": [2.4398, 0, 2.9358, 2.4611, 2.9679, 2.4398, 32.948, 8.6139], "8306:2022": [5.2607, 5.282, 6.5172, 4.2598, 6.6142, 5.2607, 57.011, 24.271], "8306:1936": [5.3005, 5.1124, 6.5424, 6.8419, 6.5414, 5.3005, 60.585, 36.785], "8306:874": [2.4475, 2.476, 2.9682, 3.6571, 2.9254, 2.4475, 23.266, 19.552], "3949:13481": [31.651, 57.726, 42.852, 41.99, 44.189, 21.293, 168.1, 104.28], "3949:18995": [31.47, 40.397, 43.481, 34.831, 42.655, 19.145, 165.48, 97.417], "650:5480": [32.022, 25.388, 42.693, 45.914, 42.333, 32.022, 332.95, 150.59], "23541:22416": [32.083, 57.763, 54.379, 33.04, 54.864, 32.083, 312.51, 134.31], "23541:133987": [22.542, 18.685, 37.97, 51.148, 38.662, 22.542, 199.53, 99.877], "3929:132449": [32.661, 51.922, 45.156, 50.943, 45.012, 0, 0, 0], "3929:21583": [27.712, 34.993, 38.432, 27.205, 37.925, 0, 0, 0], "3929:884": [38.237, 92.379, 53.394, 38.961, 53.441, 0, 0, 0], "3929:18809": [32.641, 39.961, 45.424, 36.253, 44.93, 0, 0, 0], "23541:133992": [22.601, 37.033, 38.594, 47.935, 38.596, 22.601, 235.49, 102.93], "23541:133988": [27.005, 47.138, 46.205, 47.608, 45.727, 27.005, 240.31, 93.578], "3920:315": [1.2154, 0, 1.9247, 2.4308, 1.414, 1.2154, 10.939, 8.5078], "3920:2594": [2.465, 2.4308, 2.8169, 1.2497, 3.77, 2.465, 27.184, 14.756], "735:256": [39.736, 93.959, 58.864, 37.768, 58.982, 39.736, 475.48, 131.16], "735:261": [42.401, 48.414, 63.113, 88.243, 63.344, 42.401, 428.11, 154.14], "23541:133989": [22.634, 8.3685, 38.836, 44.618, 38.335, 20.953, 209.44, 66.647], "23541:133983": [22.566, 8.1093, 38.145, 87.401, 38.426, 22.566, 194.06, 78.865], "3949:4811": [31.594, 39.704, 43.057, 41.867, 43.47, 19.242, 166.54, 119.11], "3949:6038": [19.148, 22.45, 26.469, 24.09, 25.936, 10.746, 99.185, 67.097], "8306:3458": [2.455, 2.434, 2.9618, 4.9519, 2.9579, 2.455, 23.417, 18.423], "8306:3457": [5.2925, 4.9519, 6.5937, 6.719, 6.5388, 5.2925, 36.1, 26.935], "3929:7249": [38.285, 65.735, 53.957, 43.851, 53.301, 0, 0, 0], "3929:132448": [27.771, 26.669, 38.189, 46.772, 38.09, 0, 0, 0], "23541:133985": [22.609, 35.684, 38.5, 38.619, 38.427, 22.609, 215.84, 88.643], "23541:22415": [37.601, 147.81, 63.54, 40.148, 63.985, 37.601, 418.65, 137.91], "24458:131645": [1.2191, 0, 2.5728, 3.6572, 1.5675, 0, 0, 0], "24458:20835": [5.2937, 15.736, 9.513, 4.1622, 9.3743, 0, 0, 0], "19874:435": [1.2223, 0, 1.9299, 0, 1.2935, 1.2223, 8.556, 3.6669], "19874:147": [3.9358, 1.3332, 4.922, 8.1405, 5.5335, 3.9358, 28.837, 11.807], "19874:433": [2.4953, 2.4446, 3.256, 5.0414, 3.2728, 2.4953, 28.519, 6.2637], "19874:167": [5.2091, 7.7552, 6.99, 6.5466, 6.8514, 5.2091, 49.154, 15.793], "19874:5807": [1.2223, 3.6669, 1.9068, 3.6669, 1.2711, 0, 0, 0], "19874:2980": [3.9358, 11.807, 4.8747, 5.0001, 5.5352, 2.7135, 20.281, 8.1405], "19887:20039": [1.2226, 0, 1.8883, 0, 1.4512, 0, 0, 0], "19887:20025": [3.9579, 1.3953, 5.4656, 8.1505, 5.5789, 1.3953, 13.953, 5.5811], "19887:2564": [2.5104, 4.9556, 3.3601, 7.6617, 3.4403, 0, 0, 0], "19887:21943": [3.8507, 7.6617, 5.5985, 4.9556, 4.987, 0, 0, 0], "3949:4818": [37.812, 73.224, 51.759, 41.573, 51.881, 25.504, 251.92, 139.16], "8312:7427": [4.5083, 4.5461, 6.5667, 4.9077, 6.1552, 1.6611, 19.933, 11.628], "8312:4135": [1.2239, 0, 1.4148, 1.2239, 1.9342, 0, 0, 0], "8312:5362": [1.2239, 1.2239, 1.9106, 3.6717, 1.3677, 0, 0, 0], "8312:17365": [4.5263, 3.6717, 6.029, 11.094, 6.5393, 1.6697, 13.358, 6.6788], "19425:183": [3.8601, 6.1625, 5.6964, 5.251, 5.3127, 3.8601, 38.935, 12.535], "19425:216": [3.7438, 3.7731, 4.0236, 7.4371, 6.54, 3.7438, 33.745, 13.693], "19425:18267": [3.7441, 7.4377, 6.6084, 3.7731, 3.9882, 3.7441, 36.217, 9.9146], "19425:234": [3.7441, 3.7441, 4.0086, 6.1625, 6.61, 3.7441, 37.492, 17.416], "22947:7232": [12.266, 11.119, 17.431, 17.128, 17.494, 12.266, 151.2, 42.504], "19425:17362": [2.4989, 5.0483, 4.4115, 3.7231, 2.7383, 2.4989, 22.44, 11.27], "19425:17851": [3.7454, 6.187, 3.977, 6.2955, 6.6395, 3.7454, 32.383, 17.532], "19425:21300": [3.7446, 6.164, 6.6342, 1.2748, 4.0612, 3.7446, 38.7, 14.97], "19425:233": [2.47, 0, 2.6971, 6.1645, 4.2576, 2.47, 25.925, 4.919], "22947:9945": [5.218, 6.2748, 7.312, 8.1017, 7.4271, 5.218, 58.973, 36.703], "19425:9727": [2.471, 1.2462, 4.311, 4.9634, 2.634, 2.471, 23.464, 6.2096], "19425:226": [3.7528, 2.4995, 4.1123, 8.8372, 6.6025, 3.7528, 31.218, 13.865], "24458:22093": [5.2916, 12.64, 10.644, 9.6235, 8.3593, 0, 0, 0], "24458:131643": [5.2924, 17.055, 10.61, 5.2119, 8.4601, 0, 0, 0], "24458:131818": [2.4749, 4.9497, 3.1802, 3.6801, 5.4456, 0, 0, 0], "24458:131827": [1.2273, 1.2273, 2.6361, 2.4546, 1.6035, 0, 0, 0], "24458:131814": [1.2273, 2.4546, 1.6035, 1.2273, 2.6361, 0, 0, 0], "24458:131648": [2.476, 7.4496, 5.4316, 4.9306, 3.2274, 0, 0, 0], "24458:20802": [5.3103, 8.8784, 9.7149, 6.5376, 9.4151, 0, 0, 0], "24458:20836": [2.476, 2.4975, 5.4623, 1.2273, 3.2639, 0, 0, 0], "24458:131830": [2.4779, 1.2273, 3.3023, 2.5011, 5.5575, 0, 0, 0], "24458:131639": [1.2277, 6.1387, 2.5541, 0, 1.6551, 0, 0, 0], "24458:131817": [2.4769, 3.7476, 3.235, 7.3879, 5.4072, 0, 0, 0], "24458:20796": [5.3118, 6.403, 10.669, 6.9169, 8.3527, 0, 0, 0], "24458:20109": [1.2279, 0, 1.6231, 2.4558, 2.6247, 0, 0, 0], "24458:131642": [2.4765, 6.2218, 5.4119, 3.7045, 3.2028, 0, 0, 0], "24458:131822": [2.4775, 3.7056, 3.2093, 3.727, 5.4528, 0, 0, 0], "24458:22408": [1.228, 4.9121, 2.5962, 0, 1.6087, 0, 0, 0], "24458:131808": [2.4775, 2.499, 3.2203, 11.16, 5.4224, 0, 0, 0], "24458:20115": [4.0623, 6.3605, 7.7361, 9.2962, 6.7182, 0, 0, 0], "24458:131650": [2.478, 4.9355, 4.4331, 8.6627, 4.2206, 0, 0, 0], "24458:22092": [3.8672, 13.721, 8.8687, 1.3876, 5.1325, 0, 0, 0], "24458:131826": [2.4778, 0, 3.2195, 12.33, 5.5405, 0, 0, 0], "24458:21127": [5.311, 10.248, 10.832, 3.9234, 8.3537, 0, 0, 0], "24458:131823": [2.4778, 1.2488, 4.4542, 7.4531, 4.4078, 0, 0, 0], "24458:131825": [2.4796, 3.7087, 3.2003, 3.7517, 5.7948, 0, 0, 0], "24458:131423": [4.0621, 13.358, 7.8861, 2.8328, 6.7819, 0, 0, 0], "24458:131813": [1.2294, 0, 1.5983, 4.9175, 2.7994, 0, 0, 0], "19887:8180": [2.5166, 1.2872, 3.3998, 2.5166, 3.3476, 2.5166, 27.914, 3.8038], "24458:20117": [1.2295, 1.2295, 2.8347, 2.459, 1.5713, 0, 0, 0], "24458:20092": [4.0632, 8.0692, 7.9465, 2.675, 6.6816, 0, 0, 0], "24458:131815": [2.4792, 7.4772, 4.4124, 4.9583, 4.4199, 0, 0, 0], "8312:3552": [1.2306, 0, 1.9175, 4.9222, 1.4483, 0, 0, 0], "8312:10144": [7.2822, 8.8924, 9.9227, 8.1332, 10.188, 6.0517, 45.884, 16.557], "8312:4130": [1.2306, 0, 1.8576, 1.2306, 1.5568, 0, 0, 0], "8312:4139": [13.458, 25.552, 18.681, 5.2121, 18.756, 12.227, 127.39, 77.316], "19425:20232": [3.7655, 8.7402, 6.6556, 8.8127, 4.084, 3.7655, 41.601, 15.156], "19425:15720": [2.4909, 3.7219, 2.7343, 9.9637, 4.3081, 2.4909, 17.407, 6.2707], "8313:5488": [4.931, 4.1148, 7.285, 5.7472, 6.9329, 0, 0, 0], "8313:17374": [2.8836, 1.6525, 4.178, 4.1148, 3.9163, 0, 0, 0], "19425:185": [3.7668, 4.9981, 4.8607, 3.8477, 6.037, 3.7668, 40.08, 15.054], "19425:222": [2.4898, 0, 2.7906, 6.2383, 4.3005, 2.4898, 23.558, 9.9049], "19425:18986": [3.7732, 6.3216, 5.7596, 5.0551, 5.1156, 3.7732, 36.588, 15.042], "19425:228": [8.076, 13.21, 11.029, 6.711, 12.698, 8.076, 88.378, 50.677], "8312:8186": [14.067, 14.521, 19.636, 18.339, 19.358, 12.835, 114.67, 57.409], "8312:10138": [1.2313, 0, 1.5461, 1.2313, 1.8055, 0, 0, 0], "8312:10142": [4.5337, 6.9963, 6.4064, 9.5398, 6.2108, 3.3024, 37.925, 23.152], "8312:19195": [1.2313, 1.2313, 1.5007, 3.6939, 1.7885, 0, 0, 0], "19425:220": [6.6296, 9.0648, 9.9951, 9.3426, 9.3401, 6.6296, 76.719, 38.295], "19425:12011": [2.4836, 3.715, 3.6379, 3.7358, 3.4096, 2.4836, 23.646, 16.112], "19425:223": [8.0872, 16.181, 14.857, 2.5362, 8.8351, 8.0872, 94.007, 41.788], "19425:9726": [3.773, 5.0584, 6.037, 6.2606, 4.7824, 3.773, 46.653, 3.7998], "22947:21520": [5.2628, 3.864, 7.5163, 9.2898, 7.3844, 5.2628, 59.285, 13.043], "19887:8169": [2.5228, 2.5228, 3.3523, 3.81, 3.3856, 0, 0, 0], "19887:8089": [5.2584, 5.1503, 7.1732, 5.2584, 7.2838, 1.3953, 13.953, 8.3717], "19887:11505": [5.2588, 11.91, 7.0969, 3.9188, 7.454, 1.3953, 13.953, 5.5811], "19887:257": [2.5236, 2.5236, 3.4396, 3.7595, 3.4063, 0, 0, 0], "20221:5270": [5.2597, 8.7546, 7.8248, 6.8717, 7.8883, 2.7364, 32.614, 4.0767], "19887:2990": [5.2674, 19.885, 7.082, 2.7919, 7.4828, 2.7363, 23.286, 11.001], "19887:2547": [2.5312, 0, 3.5377, 7.711, 3.3435, 0, 0, 0], "19887:17856": [2.5234, 1.2362, 3.255, 2.5234, 3.3781, 0, 0, 0], "19887:617": [5.2596, 8.1059, 7.2338, 5.3681, 7.053, 2.7363, 24.736, 12.396], "19887:2790": [5.259, 10.625, 7.2302, 3.8616, 7.1101, 5.259, 44.283, 14.282], "20221:440": [2.5231, 1.2362, 3.7602, 2.5738, 3.7892, 0, 0, 0], "20221:10414": [3.8637, 3.9144, 5.3683, 1.2362, 6.1272, 1.3406, 12.066, 8.0438], "20221:20703": [3.8637, 10.301, 5.3004, 2.6813, 6.1432, 0, 0, 0], "20221:2495": [2.5234, 0, 3.7789, 1.2872, 3.7593, 0, 0, 0], "20221:614": [2.5237, 2.5237, 3.7274, 10.146, 3.7611, 2.5237, 28.894, 6.4375], "20221:557": [5.26, 12.938, 7.8488, 8.0519, 7.8172, 5.26, 49.388, 23.022], "20221:489": [3.865, 14.014, 6.1399, 5.1543, 5.3132, 0, 0, 0], "19887:3024": [5.2601, 9.0761, 7.1584, 16.036, 7.1186, 5.2601, 42.088, 27.533], "19887:8249": [2.5238, 3.8621, 3.3802, 6.2842, 3.2133, 2.5238, 18.802, 16.532], "20221:152": [3.8643, 11.281, 6.0947, 5.2022, 5.3444, 3.8643, 46.212, 14.277], "3920:333": [1.2367, 0, 1.895, 1.2367, 1.4607, 1.2367, 21.024, 3.7101], "3920:401": [1.2367, 1.2367, 1.4607, 0, 1.895, 1.2367, 21.024, 3.7101], "20221:572": [5.2604, 14.6, 7.8134, 3.9706, 7.8653, 5.2604, 49.817, 24.802], "19887:262": [2.5245, 2.5245, 3.3893, 8.7085, 3.3116, 2.5245, 24.059, 8.7085], "20221:8591": [2.5243, 1.2368, 3.7534, 11.385, 3.7442, 0, 0, 0], "3949:13783": [17.895, 11.821, 24.626, 27.867, 24.373, 9.5131, 73.472, 53.033], "19425:17606": [3.7871, 5.0252, 5.8357, 5.098, 5.0056, 3.7871, 23.969, 16.481], "19425:225": [3.7871, 3.838, 4.1144, 6.256, 6.7761, 3.7871, 36.713, 16.481], "19425:218": [3.7877, 5.0475, 6.704, 3.8391, 4.1153, 3.7877, 26.552, 15.142], "19425:10739": [3.7871, 3.7793, 6.0044, 5.0762, 4.8322, 3.7871, 39.232, 16.459], "19425:182": [5.1701, 10.218, 7.3188, 5.3138, 7.6338, 5.1701, 46.531, 26.057], "19425:229": [3.7874, 3.8382, 4.0648, 7.5454, 6.7003, 3.7874, 34.028, 17.699], "19425:20906": [3.8889, 6.2578, 5.9593, 2.7802, 5.2458, 3.8889, 55.705, 23.463], "19425:10125": [3.7892, 1.2901, 4.0388, 7.6081, 6.812, 3.7892, 33.905, 18.895], "19425:227": [5.3707, 10.28, 8.6569, 3.9799, 6.8902, 5.3707, 56.489, 27.035], "19425:22529": [3.782, 6.3473, 6.0196, 6.2819, 4.7634, 3.782, 35.321, 10.019], "19425:9723": [3.7898, 11.326, 5.8037, 7.55, 5.0256, 3.7898, 33.976, 17.723], "19425:231": [3.7819, 5.0433, 3.945, 13.824, 6.8729, 3.7819, 46.642, 8.7792], "22947:7229": [5.2406, 6.4673, 7.4813, 6.6233, 7.2741, 5.2406, 64.239, 19.914], "750:7116": [37.827, 51.285, 54.582, 38.823, 55.417, 37.827, 359.75, 130.66], "750:7115": [38.052, 66.991, 55.796, 61.273, 54.742, 38.052, 349.01, 116.81], "750:7102": [38.121, 38.914, 56.616, 43.742, 54.262, 38.121, 370.04, 129.02], "750:3385": [37.82, 46.202, 54.347, 68.304, 55.772, 37.82, 404.88, 109.43], "24458:131807": [1.2425, 0, 1.5948, 4.9698, 2.8238, 0, 0, 0], "725:3736": [32.229, 63.729, 56.562, 67.27, 55.466, 32.229, 308.65, 121.07], "725:2566": [29.813, 40.184, 52.087, 64.892, 51.549, 29.813, 290.9, 60.359], "3933:4426": [37.776, 48.83, 64.497, 83.435, 63.726, 37.776, 373.35, 160.37], "3933:10597": [37.389, 74.871, 63.606, 81.626, 62.905, 37.389, 428.38, 145.79], "3933:3707": [37.918, 62.624, 64.116, 84.246, 64.48, 37.918, 455.82, 136.92], "3933:149": [37.674, 47.362, 63.059, 47.555, 64.797, 37.674, 377.06, 109.1], "3933:3728": [37.764, 66.735, 64.513, 45.001, 63.652, 37.764, 430.36, 109], "3933:141": [37.642, 82.899, 63.835, 46.596, 63.684, 37.642, 381.61, 140.75], "3933:154": [38.013, 48.567, 64.765, 54.93, 64.434, 38.013, 402.95, 160.19], "3933:155": [37.744, 88.198, 63.566, 45.02, 64.244, 37.744, 384.6, 128.3], "3933:3731": [37.785, 80.716, 63.726, 78.529, 64.197, 37.785, 441.16, 164.05], "3933:3708": [37.666, 125.65, 63.785, 37.094, 63.8, 37.666, 444.22, 118.24], "3927:121": [30.758, 47.723, 47.42, 42.978, 45.072, 29.157, 305.53, 107.39], "3927:129": [30.777, 79.682, 45.248, 26.787, 46.957, 30.777, 347.41, 157.72], "23480:131955": [1.2438, 0, 1.9741, 2.4876, 1.4357, 0, 0, 0], "23480:131956": [2.5987, 2.4876, 3.4731, 10.839, 4.3638, 0, 0, 0], "23480:132119": [1.2438, 0, 1.9087, 1.2438, 1.4705, 0, 0, 0], "23480:132120": [2.5987, 2.5987, 3.5168, 9.4844, 4.2873, 0, 0, 0], "3920:380": [4.1912, 6.492, 6.193, 1.5672, 6.1403, 4.1912, 40.993, 9.9496], "3920:348": [1.2439, 0, 1.4614, 3.7316, 1.8496, 1.2439, 17.414, 2.4878], "3920:344": [1.2439, 1.2439, 1.9081, 2.4878, 1.4159, 1.2439, 8.7071, 7.4633], "3920:285": [2.624, 2.4878, 3.4898, 5.3844, 3.8699, 2.624, 22.509, 12.984], "3901:570": [30.655, 74.713, 47.128, 39.401, 47.175, 30.655, 339.23, 122.31], "3901:5786": [30.857, 17.177, 47.825, 62.704, 47.389, 30.857, 275.39, 132.14], "23480:132167": [1.2439, 1.2439, 1.8503, 2.4878, 1.4606, 0, 0, 0], "23480:132168": [2.5988, 2.4878, 3.5038, 3.9537, 4.258, 0, 0, 0], "23480:131994": [1.2439, 0, 1.8313, 2.4878, 1.4926, 0, 0, 0], "23480:131995": [3.979, 6.5525, 5.9808, 6.8251, 6.2467, 0, 0, 0], "23480:132111": [2.5988, 3.8427, 3.7946, 13.549, 3.8541, 0, 0, 0], "23480:132112": [1.2439, 0, 1.5227, 2.4878, 1.7759, 0, 0, 0], "23480:132264": [1.2439, 0, 1.7966, 1.2439, 1.4781, 0, 0, 0], "23480:132265": [5.6606, 9.7157, 8.522, 4.4167, 9.12, 0, 0, 0], "23480:132246": [1.2439, 0, 1.7453, 2.4878, 1.4714, 0, 0, 0], "23480:132247": [2.5988, 2.4878, 3.5262, 6.7745, 4.1579, 0, 0, 0], "23480:132109": [1.2439, 0, 1.6967, 1.2439, 1.4997, 0, 0, 0], "23480:132110": [2.5988, 1.2439, 3.9091, 4.0647, 3.7481, 0, 0, 0], "23480:132165": [1.2439, 0, 1.6507, 2.4878, 1.4928, 0, 0, 0], "23480:132166": [9.0099, 14.68, 13.567, 11.716, 14.919, 0, 0, 0], "23480:132088": [1.2439, 1.2439, 1.607, 6.2194, 1.519, 0, 0, 0], "23480:638": [5.5642, 8.9292, 8.3401, 10.081, 8.8491, 0, 0, 0], "23480:4149": [5.6538, 10.502, 8.6175, 4.1915, 9.0432, 0, 0, 0], "23480:132413": [1.2439, 1.2439, 1.6397, 4.9755, 1.5974, 0, 0, 0], "23480:131978": [4.0678, 13.33, 6.6579, 7.3451, 5.8956, 0, 0, 0], "23480:131979": [1.2439, 0, 1.6299, 3.7316, 1.6818, 0, 0, 0], "23480:131984": [2.5988, 2.4878, 3.7914, 3.9537, 3.9756, 0, 0, 0], "23480:131985": [1.2439, 1.2439, 1.5902, 2.4878, 1.7317, 0, 0, 0], "23480:132055": [2.5168, 1.2439, 3.6756, 3.7898, 3.7935, 0, 0, 0], "23480:132056": [6.8372, 5.2588, 11.068, 7.2021, 10.58, 0, 0, 0], "23480:132098": [2.5988, 5.3086, 3.7543, 8.1294, 3.9403, 0, 0, 0], "23480:2583": [1.2439, 0, 1.5743, 1.2439, 1.7377, 0, 0, 0], "23480:132190": [3.9727, 5.2166, 6.2436, 4.109, 5.9569, 0, 0, 0], "23480:132191": [1.2439, 0, 1.5384, 2.4878, 1.7263, 0, 0, 0], "3920:369": [4.1205, 5.3842, 5.9143, 5.8693, 5.8538, 4.1205, 33.955, 14.733], "3920:352": [1.244, 0, 1.4491, 1.244, 1.8844, 1.244, 12.44, 6.2198], "23480:132179": [5.5727, 7.9192, 8.969, 8.313, 8.4175, 0, 0, 0], "23480:132180": [1.244, 2.4879, 1.5034, 3.7319, 1.7428, 0, 0, 0], "23480:131992": [1.244, 1.244, 1.7861, 2.4879, 1.5249, 0, 0, 0], "23480:131993": [2.5989, 3.8428, 3.9403, 5.3087, 3.8357, 0, 0, 0], "715:12216": [28.888, 21.239, 41.238, 52.529, 40.057, 28.888, 303.25, 116.97], "715:12698": [30.988, 51.805, 43.143, 57.145, 43.661, 30.988, 311.53, 168.96], "24458:131638": [1.2478, 1.2478, 2.8582, 2.4957, 1.5809, 0, 0, 0], "24458:131644": [1.2482, 0, 2.8334, 2.4963, 1.5959, 0, 0, 0], "750:7107": [37.83, 29.557, 55.759, 64.709, 54.51, 37.83, 308.58, 124.48], "750:7477": [35.445, 61.112, 51.93, 41.561, 51.537, 35.445, 310.52, 96.688], "750:7109": [37.794, 39.943, 55.067, 74.376, 54.879, 37.794, 336.01, 135.09], "750:22522": [37.831, 40.164, 54.1, 56.099, 56.037, 37.831, 398.15, 102.49], "750:3384": [37.792, 80.94, 54.784, 19.963, 55.323, 37.792, 384.42, 109.29], "750:22167": [38.156, 63.227, 55.291, 27.672, 55.354, 38.156, 327.52, 97.614], "750:7476": [38.073, 60.946, 55.318, 50.557, 55.36, 38.073, 384.17, 95.012], "750:131701": [37.816, 31.429, 55.221, 52.23, 55.181, 37.816, 361.49, 86.889], "750:7108": [37.822, 34.454, 55.2, 53.551, 55.224, 37.822, 370.81, 112.97], "750:7104": [37.767, 36.275, 55.023, 60.354, 55.227, 37.767, 409.59, 93.909], "750:7114": [37.82, 81.598, 54.391, 37.764, 55.673, 37.82, 349.95, 98.617], "750:7111": [37.82, 53.04, 55.648, 55.728, 54.687, 37.82, 337.82, 140.14], "3927:6418": [30.804, 54.896, 45.878, 62.293, 46.437, 30.804, 415.02, 111.61], "3927:7013": [30.789, 30.103, 46.001, 41.006, 46.313, 30.789, 345.49, 117.05], "3927:10382": [30.789, 70.766, 46.271, 34.547, 46.667, 30.789, 286.38, 114.51], "3927:3067": [30.771, 46.71, 46.107, 48.929, 46.319, 30.771, 321.34, 154.89], "3927:4471": [30.8, 39.284, 47.149, 74.279, 45.573, 29.339, 295.74, 102.04], "3927:2506": [30.744, 40.212, 46.551, 37.682, 46.178, 30.744, 292.59, 127.44], "3927:3812": [30.758, 31.889, 47.462, 44.268, 45.582, 30.758, 356.31, 133.22], "3927:7884": [30.751, 37.592, 46.377, 31.597, 46.469, 30.751, 350.94, 139.52], "3920:351": [2.6292, 2.4981, 3.9178, 2.6292, 3.309, 2.6292, 18.142, 7.7565], "3920:280": [1.2491, 1.2491, 1.4276, 2.4981, 1.8664, 1.2491, 11.241, 4.9962], "23480:131918": [6.7261, 7.803, 10.473, 5.542, 10.777, 0, 0, 0], "23480:131919": [2.522, 1.2491, 3.7577, 5.0679, 3.6978, 0, 0, 0], "23480:132416": [2.6043, 5.103, 4.1277, 2.7098, 3.5907, 0, 0, 0], "23480:132245": [1.2494, 0, 1.5553, 3.7481, 1.7637, 0, 0, 0], "23480:132012": [1.2494, 3.7481, 1.8044, 8.7455, 1.5234, 0, 0, 0], "23480:132013": [8.889, 20.953, 14.183, 12.248, 13.974, 0, 0, 0], "23480:132210": [1.2494, 0, 1.8435, 6.2468, 1.6688, 0, 0, 0], "23480:132211": [10.52, 27.668, 16.824, 14.334, 16.853, 0, 0, 0], "3920:387": [7.369, 10.961, 11.279, 14.679, 11.27, 7.369, 93.826, 27.013], "3920:303": [1.2497, 0, 1.4335, 2.4993, 1.8875, 1.2497, 14.996, 2.4993], "3920:308": [1.2497, 0, 1.9044, 1.2497, 1.3937, 1.2497, 8.7476, 4.9986], "3920:342": [4.6163, 8.1505, 6.4167, 5.3531, 7.2182, 4.6163, 42.079, 22.27], "3920:2567": [1.2497, 1.2497, 1.8529, 2.4993, 1.3898, 1.2497, 18.745, 3.749], "3920:365": [2.6298, 3.8795, 3.4644, 4.01, 3.6562, 2.6298, 32.546, 3.749], "3920:347": [2.6296, 5.1289, 3.8991, 5.2591, 3.1441, 2.6296, 22.286, 9.2686], "3920:341": [1.2497, 2.4993, 1.4189, 3.749, 1.837, 1.2497, 11.247, 3.749], "3920:396": [2.6298, 5.2596, 3.6724, 5.3902, 3.485, 2.6298, 46.012, 6.5093], "3920:2731": [1.2497, 1.2497, 1.4466, 2.4993, 1.886, 1.2497, 8.7476, 3.749], "3920:374": [1.2497, 1.2497, 1.9013, 2.4993, 1.4417, 1.2497, 11.247, 3.749], "3920:314": [4.1262, 8.02, 5.5786, 8.6155, 6.2678, 4.1262, 28.971, 18.132], "3920:3891": [6.8641, 8.3375, 11.118, 10.668, 9.5797, 6.8641, 66.571, 16.47], "3920:343": [1.2497, 0, 1.4675, 1.2497, 1.8853, 1.2497, 19.994, 6.2483], "3920:389": [1.2497, 0, 1.8701, 3.749, 1.4325, 1.2497, 13.746, 2.4993], "3920:301": [2.6458, 3.749, 3.662, 2.7922, 3.9637, 2.6458, 30.5, 3.8954], "3920:386": [1.2497, 1.2497, 1.8264, 3.749, 1.4865, 1.2497, 21.244, 1.2497], "3920:346": [2.6298, 5.1291, 3.5493, 6.7703, 3.646, 2.6298, 24.004, 8.1505], "3920:375": [2.6298, 2.6298, 3.6561, 4.1405, 3.6123, 2.6298, 26.037, 13.149], "3920:353": [1.2497, 0, 1.5381, 1.2497, 1.8132, 1.2497, 14.996, 6.2483], "3920:309": [2.7461, 3.9957, 4.1841, 4.4892, 3.7582, 2.7461, 41.175, 8.485], "3920:311": [1.2497, 0, 1.5038, 2.4993, 1.8005, 1.2497, 11.247, 2.4993], "3920:381": [4.2057, 7.7585, 5.9997, 10.51, 6.0796, 4.2057, 31.417, 13.344], "3920:390": [1.2497, 1.2497, 1.471, 4.9986, 1.8157, 1.2497, 12.497, 6.2483], "3920:399": [2.6298, 1.2497, 4.001, 2.7603, 3.3596, 2.6298, 24.788, 6.5093], "3920:358": [1.2497, 0, 1.4663, 1.2497, 1.8836, 1.2497, 13.746, 3.749], "3920:336": [1.2497, 2.4993, 1.8703, 0, 1.4356, 1.2497, 7.4979, 3.749], "3920:332": [1.2497, 0, 1.4356, 2.4993, 1.8703, 1.2497, 7.4979, 3.749], "3920:318": [1.2497, 0, 1.8832, 1.2497, 1.4061, 1.2497, 12.497, 2.4993], "3920:392": [2.6299, 2.6299, 3.4394, 8.2815, 3.9497, 2.6299, 27.679, 6.6401], "3920:395": [2.6298, 2.6298, 3.888, 6.9008, 3.3973, 2.6298, 21.766, 7.6284], "3920:371": [4.188, 12.386, 6.2576, 7.3043, 5.821, 4.188, 36.181, 8.0675], "3920:385": [1.2497, 1.2497, 1.3752, 3.749, 1.8334, 1.2497, 12.497, 3.749], "3917:13884": [42.999, 80.433, 66.93, 68.416, 65.331, 0, 0, 0], "3917:3887": [48.325, 70.196, 74.209, 82.173, 74.818, 0, 0, 0], "3917:10167": [48.287, 47.868, 74.377, 83.839, 74.402, 0, 0, 0], "3917:319": [45.827, 65.041, 70.358, 66.842, 70.894, 0, 0, 0], "3917:633": [48.3, 69.939, 74.413, 64.574, 74.398, 0, 0, 0], "3917:310": [48.287, 106.66, 74.026, 72.356, 74.758, 0, 0, 0], "3917:2595": [45.81, 118.45, 70.767, 54.028, 70.413, 0, 0, 0], "3917:645": [46.373, 64.425, 71.463, 107.6, 71.18, 0, 0, 0], "3917:3256": [48.309, 44.995, 74.744, 99.564, 74.241, 0, 0, 0], "3917:632": [48.335, 59.954, 74.559, 80.204, 74.94, 0, 0, 0], "3917:322": [45.842, 97.781, 71.166, 59.759, 69.846, 0, 0, 0], "3917:128663": [48.298, 91.521, 74.529, 74.639, 74.485, 0, 0, 0], "3917:3897": [48.327, 65.082, 74.904, 75.979, 74.337, 0, 0, 0], "3917:3138": [46.373, 41.652, 71.204, 99.497, 71.956, 0, 0, 0], "3917:282": [42.454, 94.611, 66.817, 61.921, 64.354, 0, 0, 0], "3917:312": [45.849, 85.665, 70.412, 54.64, 71.098, 0, 0, 0], "3917:19262": [45.952, 92.93, 70.591, 65.112, 71.207, 0, 0, 0], "3917:13061": [48.336, 66.765, 74.769, 105.27, 74.508, 0, 0, 0], "3917:323": [48.329, 71.27, 74.748, 66.33, 74.693, 0, 0, 0], "3917:642": [41.085, 69.539, 61.955, 42.026, 64.855, 0, 0, 0], "3917:313": [44.103, 62.804, 68.126, 90.092, 67.809, 0, 0, 0], "3917:284": [45.917, 96.663, 71.326, 61.809, 70.574, 0, 0, 0], "3917:290": [46.081, 82.737, 70.9, 79.668, 71.492, 0, 0, 0], "3917:3231": [45.823, 42.659, 70.441, 73.299, 71.144, 0, 0, 0], "23480:131914": [3.9847, 5.1039, 6.2559, 2.7351, 6.2862, 0, 0, 0], "23480:131915": [1.2497, 0, 1.7627, 3.749, 1.8125, 0, 0, 0], "23480:131926": [2.5226, 2.4993, 3.7587, 6.3182, 3.9002, 0, 0, 0], "23480:131927": [6.9262, 10.722, 10.945, 8.8703, 11.116, 0, 0, 0], "23480:132197": [1.2497, 1.2497, 1.8622, 2.4993, 1.7435, 0, 0, 0], "23480:132198": [2.6046, 3.8542, 3.7986, 5.3144, 4.2736, 0, 0, 0], "23480:132019": [2.6046, 1.2497, 3.8823, 2.7098, 4.1545, 0, 0, 0], "23480:132020": [1.2497, 0, 1.7577, 1.2497, 1.8507, 0, 0, 0], "23480:132205": [1.2497, 1.2497, 1.8396, 3.749, 1.7256, 0, 0, 0], "23480:132206": [2.6046, 3.749, 3.7676, 5.3144, 4.1446, 0, 0, 0], "23480:132306": [4.0736, 8.9581, 6.4354, 4.293, 6.3868, 0, 0, 0], "23480:132307": [1.2497, 0, 1.7622, 6.2483, 1.829, 0, 0, 0], "23480:132121": [2.5226, 1.273, 3.8083, 3.8189, 3.9091, 0, 0, 0], "23480:132122": [6.7267, 7.9088, 10.68, 3.9828, 10.846, 0, 0, 0], "23480:132268": [1.2497, 1.2497, 1.8739, 2.4993, 1.7011, 0, 0, 0], "23480:132269": [2.6046, 2.4993, 3.7409, 5.3144, 4.1837, 0, 0, 0], "23480:131897": [2.6046, 5.2091, 4.2318, 4.0647, 3.765, 0, 0, 0], "23480:131898": [1.2497, 0, 1.7149, 2.4993, 1.8632, 0, 0, 0], "23480:132294": [3.9847, 11.563, 6.3981, 10.574, 6.1304, 0, 0, 0], "23480:132295": [1.2497, 3.749, 1.6861, 7.4979, 1.8738, 0, 0, 0], "23480:132071": [3.9847, 6.4588, 6.478, 4.09, 6.2055, 0, 0, 0], "23480:132072": [1.2497, 0, 1.7203, 3.749, 1.9668, 0, 0, 0], "23480:132212": [2.6046, 2.4993, 4.0216, 2.7098, 4.0901, 0, 0, 0], "23480:4227": [1.2497, 0, 1.6924, 2.4993, 1.9958, 0, 0, 0], "23480:131958": [2.5226, 2.4993, 3.9361, 5.0452, 3.8619, 0, 0, 0], "23480:131959": [12.298, 25.434, 19.751, 18.253, 19.957, 0, 0, 0], "23480:132184": [1.2497, 0, 2.0117, 3.749, 1.6786, 0, 0, 0], "23480:132185": [2.6046, 5.1039, 3.7239, 2.7098, 4.3828, 0, 0, 0], "23480:132203": [2.6046, 6.4588, 3.9949, 6.564, 4.0598, 0, 0, 0], "23480:132204": [1.2497, 2.4993, 1.7109, 3.749, 1.9805, 0, 0, 0], "23480:132254": [3.9847, 4.9986, 6.4535, 5.5207, 6.2462, 0, 0, 0], "23480:132255": [1.2497, 0, 1.723, 4.9986, 2.0076, 0, 0, 0], "23480:132087": [1.2497, 0, 2.0527, 1.2497, 1.6971, 0, 0, 0], "23480:4718": [5.57, 6.9523, 8.5433, 7.3406, 9.2093, 0, 0, 0], "23480:131999": [1.2497, 1.2497, 2.0222, 2.4993, 1.6905, 0, 0, 0], "23480:132000": [4.0736, 8.0331, 5.9158, 5.5426, 6.9606, 0, 0, 0], "23480:132208": [1.2497, 0, 2.0109, 3.749, 1.7025, 0, 0, 0], "23480:132209": [4.0736, 6.4588, 5.9222, 7.231, 6.9332, 0, 0, 0], "23480:132073": [1.2497, 0, 1.9819, 1.2497, 1.7321, 0, 0, 0], "23480:132074": [5.763, 9.7215, 9.3283, 6.2027, 9.128, 0, 0, 0], "23480:131891": [1.2497, 2.4993, 1.9536, 3.749, 1.7253, 0, 0, 0], "23480:131892": [4.0814, 9.2905, 5.9998, 3.9761, 6.8704, 0, 0, 0], "23480:132008": [1.2497, 0, 1.9613, 1.2497, 1.7538, 0, 0, 0], "23480:132009": [4.0736, 3.9595, 6.7341, 5.8761, 6.2206, 0, 0, 0], "23480:3163": [4.0736, 5.2091, 6.5322, 2.8239, 6.364, 0, 0, 0], "23480:131911": [1.2497, 0, 1.7469, 2.4993, 1.9341, 0, 0, 0], "23480:132025": [3.9847, 10.233, 6.3711, 12.005, 6.2227, 0, 0, 0], "23480:132026": [1.2497, 3.749, 1.7231, 7.4979, 1.9418, 0, 0, 0], "23480:132308": [1.2497, 1.2497, 2.0168, 2.4993, 1.7505, 0, 0, 0], "23480:132309": [2.6046, 3.8542, 4.0773, 6.6693, 4.0478, 0, 0, 0], "23480:132312": [1.2497, 0, 2.0066, 3.749, 1.7606, 0, 0, 0], "23480:132313": [8.8033, 17.234, 14.168, 12.534, 14.147, 0, 0, 0], "23480:132063": [4.0736, 6.564, 6.8779, 12.888, 5.982, 0, 0, 0], "23480:132064": [1.2497, 1.2497, 1.7868, 2.4993, 1.9802, 0, 0, 0], "23480:132235": [1.2497, 0, 1.9869, 1.2497, 1.7799, 0, 0, 0], "23480:132236": [5.6663, 15.731, 8.3978, 11.895, 9.6917, 0, 0, 0], "23480:132089": [7.1628, 12.76, 11.246, 7.6022, 11.766, 0, 0, 0], "23480:132090": [1.2497, 0, 1.7732, 2.4993, 1.9615, 0, 0, 0], "23480:132310": [1.2497, 0, 1.9683, 7.4979, 1.7509, 0, 0, 0], "23480:132311": [2.6046, 8.8528, 3.8049, 2.7098, 4.3563, 0, 0, 0], "23480:132188": [2.53, 2.53, 3.8739, 3.8103, 4.0577, 0, 0, 0], "23480:132189": [6.9467, 13.989, 11.412, 11.487, 10.919, 0, 0, 0], "23480:3547": [2.5226, 2.4993, 3.8619, 6.3182, 4.0152, 0, 0, 0], "23480:7754": [3.8775, 7.6731, 6.3388, 5.2091, 5.904, 0, 0, 0], "23480:131885": [2.6046, 2.4993, 4.298, 2.7098, 3.8388, 0, 0, 0], "23480:131886": [1.2497, 0, 1.8243, 2.4993, 1.942, 0, 0, 0], "23480:131937": [1.2497, 0, 1.9487, 2.4993, 1.8024, 0, 0, 0], "23480:131938": [5.6663, 6.7923, 8.7998, 11.149, 9.3885, 0, 0, 0], "23480:5389": [2.6046, 7.4979, 3.9632, 2.6046, 4.1711, 0, 0, 0], "23480:131996": [1.2497, 1.2497, 1.8108, 7.4979, 1.9254, 0, 0, 0], "23480:132117": [2.6046, 5.1039, 4.3391, 2.7098, 3.8211, 0, 0, 0], "23480:132118": [1.2497, 0, 1.8042, 3.749, 1.9911, 0, 0, 0], "23480:131935": [2.6046, 7.6032, 4.0522, 4.0647, 4.2211, 0, 0, 0], "23480:131936": [1.2497, 0, 1.7833, 6.2483, 2.0115, 0, 0, 0], "23480:132231": [4.0821, 9.2912, 6.6514, 5.5596, 6.3628, 0, 0, 0], "23480:132232": [1.2497, 1.2497, 1.7629, 3.749, 2.0603, 0, 0, 0], "23480:132107": [3.8775, 5.0452, 6.0249, 9.1099, 6.3294, 0, 0, 0], "23480:132108": [2.5226, 5.0452, 3.9416, 5.0452, 3.9784, 0, 0, 0], "23480:131982": [1.2497, 2.4993, 2.0843, 3.749, 1.7655, 0, 0, 0], "23480:131983": [4.0736, 6.4588, 5.9718, 6.7923, 7.0693, 0, 0, 0], "23480:131887": [3.8849, 5.1652, 6.3665, 5.2398, 6.0444, 0, 0, 0], "23480:131888": [2.53, 2.53, 4.0296, 3.8103, 4.0239, 0, 0, 0], "23480:4229": [2.6046, 8.7476, 4.419, 2.6046, 3.799, 0, 0, 0], "23480:132032": [4.3114, 8.7185, 6.7323, 13.526, 7.0637, 0, 0, 0], "23480:132262": [5.2651, 9.0066, 8.5797, 7.8259, 8.4436, 0, 0, 0], "23480:132263": [2.5301, 5.0909, 4.0123, 7.6517, 4.0806, 0, 0, 0], "23480:132065": [5.3465, 10.465, 8.3164, 13.517, 8.941, 0, 0, 0], "23480:132066": [2.5226, 5.0452, 3.9684, 5.0452, 4.067, 0, 0, 0], "23480:132284": [1.2497, 1.2497, 2.1466, 3.749, 1.7784, 0, 0, 0], "23480:132285": [3.9847, 5.1291, 6.1755, 5.3902, 6.632, 0, 0, 0], "23480:132239": [1.2497, 1.2497, 2.1372, 2.4993, 1.7992, 0, 0, 0], "23480:132240": [2.6039, 3.8536, 3.8433, 6.6667, 4.4955, 0, 0, 0], "23480:131905": [2.6046, 4.9986, 4.4606, 4.0647, 3.833, 0, 0, 0], "23480:131906": [1.2497, 0, 1.8066, 4.9986, 2.1279, 0, 0, 0], "23480:16569": [1.2497, 1.2497, 2.1577, 2.4993, 1.788, 0, 0, 0], "23480:132010": [2.6046, 2.4993, 4.1449, 2.6046, 4.1883, 0, 0, 0], "23480:132227": [2.6046, 3.8542, 4.4733, 3.9595, 3.8285, 0, 0, 0], "23480:132228": [1.2497, 1.2497, 1.7954, 2.4993, 2.1484, 0, 0, 0], "23480:132053": [3.8775, 3.7956, 6.0991, 3.8775, 6.3593, 0, 0, 0], "23480:132054": [2.5226, 2.5226, 4.0219, 3.7956, 4.0805, 0, 0, 0], "23480:132035": [4.0736, 3.9595, 7.029, 4.4071, 5.999, 0, 0, 0], "23480:132417": [1.2497, 0, 1.7846, 1.2497, 2.143, 0, 0, 0], "23480:132298": [4.0736, 3.9595, 6.6994, 5.762, 6.3654, 0, 0, 0], "23480:132299": [1.2497, 0, 1.7669, 1.2497, 2.1341, 0, 0, 0], "23480:18033": [2.6046, 3.8542, 4.4496, 4.0647, 3.776, 0, 0, 0], "23480:132192": [1.2497, 0, 1.7495, 2.4993, 2.1254, 0, 0, 0], "23480:132127": [1.2497, 1.2497, 2.1291, 2.4993, 1.7325, 0, 0, 0], "23480:132128": [5.57, 8.0331, 8.9889, 8.7043, 8.965, 0, 0, 0], "23480:132286": [1.2497, 0, 2.1206, 2.4993, 1.74, 0, 0, 0], "23480:132287": [8.5429, 12.414, 13.377, 13.621, 14.303, 0, 0, 0], "23480:132042": [2.5226, 5.0452, 4.0142, 5.0452, 3.9179, 0, 0, 0], "23480:132043": [3.8775, 6.4001, 5.9471, 7.755, 6.4092, 0, 0, 0], "23480:132266": [2.6046, 1.2497, 4.4196, 4.0647, 3.7878, 0, 0, 0], "23480:132267": [1.2497, 0, 1.7545, 1.2497, 2.1042, 0, 0, 0], "23480:131912": [2.6046, 10.208, 4.1397, 4.0647, 4.1255, 0, 0, 0], "23480:131913": [1.2497, 0, 1.7381, 7.4979, 2.0962, 0, 0, 0], "23480:132080": [2.5226, 0, 4.068, 0, 3.9013, 0, 0, 0], "23480:132081": [3.8775, 0, 6.2982, 4.0647, 6.0973, 0, 0, 0], "23480:132047": [1.2497, 2.4993, 2.1267, 3.749, 1.7061, 0, 0, 0], "23480:132048": [6.9502, 15.123, 11.089, 14.105, 11.416, 0, 0, 0], "23480:132318": [4.0736, 6.8975, 6.7287, 7.231, 6.3103, 0, 0, 0], "23480:132319": [1.2497, 0, 1.7248, 1.2497, 2.1302, 0, 0, 0], "23480:132260": [6.9502, 13.485, 11.452, 6.9612, 10.979, 0, 0, 0], "23480:132261": [1.2497, 2.4993, 1.7093, 4.9986, 2.1222, 0, 0, 0], "23480:132290": [1.2497, 0, 2.1481, 1.2497, 1.7164, 0, 0, 0], "23480:132291": [2.6046, 2.6046, 3.7451, 2.7098, 4.471, 0, 0, 0], "23480:131920": [2.53, 1.2497, 4.0735, 5.0906, 3.9471, 0, 0, 0], "23480:131921": [3.8849, 6.4455, 5.9806, 3.9595, 6.4694, 0, 0, 0], "23480:131922": [5.3465, 6.7014, 8.6436, 9.9497, 8.4601, 0, 0, 0], "23480:131923": [2.5226, 1.2497, 3.9281, 2.5226, 4.0497, 0, 0, 0], "23480:132225": [1.2497, 0, 2.1136, 1.2497, 1.7043, 0, 0, 0], "23480:132226": [2.6046, 2.6046, 4.1026, 4.0647, 4.1563, 0, 0, 0], "23480:132049": [1.2497, 0, 2.0953, 1.2497, 1.7004, 0, 0, 0], "23480:132050": [5.57, 8.1383, 8.9066, 2.9654, 8.9685, 0, 0, 0], "23480:132029": [1.2497, 0, 2.0773, 2.4993, 1.6965, 0, 0, 0], "23480:132030": [2.6046, 2.4993, 4.0882, 2.7098, 4.1128, 0, 0, 0], "23480:132103": [1.2497, 0, 2.0596, 2.4993, 1.7034, 0, 0, 0], "23480:132104": [2.6046, 3.8542, 4.0848, 4.0647, 4.1005, 0, 0, 0], "23480:131971": [1.2497, 0, 2.0422, 3.749, 1.7102, 0, 0, 0], "23480:131972": [7.1628, 11.158, 11.255, 7.7437, 11.683, 0, 0, 0], "23480:132016": [1.2497, 0, 2.0251, 3.749, 1.7274, 0, 0, 0], "23480:132017": [6.9502, 14.97, 11.041, 7.1969, 11.246, 0, 0, 0], "23480:131903": [1.2497, 0, 2.0082, 1.2497, 1.7442, 0, 0, 0], "23480:131904": [4.0736, 6.7834, 6.0142, 10.055, 6.953, 0, 0, 0], "23480:131951": [1.2497, 0, 1.9916, 2.4993, 1.7402, 0, 0, 0], "23480:131952": [5.57, 10.998, 8.6516, 7.2858, 9.2175, 0, 0, 0], "23480:132075": [2.6046, 3.749, 4.3189, 2.6046, 3.7649, 0, 0, 0], "23480:21177": [1.2497, 1.2497, 1.7465, 3.749, 1.9753, 0, 0, 0], "23480:19342": [2.6046, 8.9581, 4.326, 2.7098, 3.7589, 0, 0, 0], "23480:132097": [1.2497, 0, 1.7425, 6.2483, 1.9897, 0, 0, 0], "23480:132061": [5.6663, 11.104, 9.7434, 5.9042, 8.3487, 0, 0, 0], "23480:132062": [1.2497, 1.2497, 1.7285, 3.749, 2.0241, 0, 0, 0], "23480:4243": [1.2497, 0, 2.0379, 1.2497, 1.7247, 0, 0, 0], "23480:132096": [4.0736, 3.9595, 6.2988, 8.5859, 6.5741, 0, 0, 0], "23480:132093": [1.2497, 1.2497, 2.0217, 3.749, 1.721, 0, 0, 0], "23480:10381": [5.6663, 18.002, 9.0215, 13.154, 9.065, 0, 0, 0], "23480:132069": [1.2497, 0, 2.0156, 2.4993, 1.737, 0, 0, 0], "23480:132070": [2.6046, 3.8542, 3.7574, 8.1294, 4.3429, 0, 0, 0], "23480:132252": [3.9847, 3.8542, 6.535, 6.7451, 6.2147, 0, 0, 0], "23480:132253": [1.2497, 1.2497, 1.743, 2.4993, 1.9999, 0, 0, 0], "23480:132045": [1.2497, 0, 2.0038, 2.4993, 1.7392, 0, 0, 0], "23480:132046": [2.6046, 3.8542, 3.7652, 4.0647, 4.3489, 0, 0, 0], "23480:11209": [5.6663, 22.294, 9.3157, 12.028, 8.7675, 0, 0, 0], "23480:132082": [1.2497, 1.2497, 1.7451, 4.9986, 1.9883, 0, 0, 0], "23480:132270": [1.2497, 2.4993, 2.0113, 2.4993, 1.7414, 0, 0, 0], "23480:132271": [5.4538, 6.7034, 8.72, 9.7303, 8.7049, 0, 0, 0], "23480:132182": [1.2497, 1.2497, 2.015, 4.9986, 1.7471, 0, 0, 0], "23480:132183": [2.6046, 7.7084, 3.8013, 3.9595, 4.4013, 0, 0, 0], "23480:2802": [2.6046, 7.8137, 4.4024, 6.6693, 3.7884, 0, 0, 0], "23480:132044": [1.2497, 1.2497, 1.7717, 3.749, 2.0093, 0, 0, 0], "23480:132175": [1.2497, 1.2497, 2.0223, 2.4993, 1.7678, 0, 0, 0], "23480:132176": [2.6046, 3.8542, 3.808, 5.3144, 4.3789, 0, 0, 0], "23480:132300": [1.2497, 1.2497, 2.0166, 4.9986, 1.7733, 0, 0, 0], "23480:132301": [2.6297, 4.9986, 3.8588, 2.6297, 4.5032, 0, 0, 0], "23480:132221": [1.2497, 1.2497, 2.0109, 2.4993, 1.7971, 0, 0, 0], "23480:132222": [2.6046, 3.8542, 4.1956, 6.6693, 4.0308, 0, 0, 0], "23480:132115": [4.0736, 8.2613, 6.2289, 10.283, 6.6998, 0, 0, 0], "23480:132116": [1.2497, 0, 1.8023, 2.4993, 2.0054, 0, 0, 0], "23480:132085": [1.2497, 1.2497, 2.0089, 2.4993, 1.7892, 0, 0, 0], "23480:132086": [4.0736, 5.3232, 6.6758, 5.6567, 6.2324, 0, 0, 0], "23480:132322": [2.6046, 6.3535, 4.048, 2.7098, 4.1919, 0, 0, 0], "23480:132323": [1.2497, 0, 1.7944, 4.9986, 2.0035, 0, 0, 0], "23480:131962": [1.2497, 0, 2.0249, 1.2497, 1.7816, 0, 0, 0], "23480:131963": [2.6046, 3.9595, 4.168, 4.0647, 4.0624, 0, 0, 0], "23480:132244": [2.5226, 3.7956, 3.9269, 8.8874, 3.9765, 0, 0, 0], "23480:22091": [8.6662, 17.483, 13.723, 8.7184, 14.29, 0, 0, 0], "23480:132186": [1.2497, 1.2497, 2.0052, 3.749, 1.7742, 0, 0, 0], "23480:132187": [3.9847, 6.4588, 6.2334, 5.3396, 6.5164, 0, 0, 0], "23480:132006": [1.2497, 0, 1.9999, 0, 1.7881, 0, 0, 0], "23480:132007": [4.0736, 4.1788, 6.0459, 2.9381, 6.9295, 0, 0, 0], "23480:132011": [1.2497, 0, 1.9859, 6.2483, 1.7757, 0, 0, 0], "23480:132415": [9.2656, 23.987, 15.47, 6.5469, 14.383, 0, 0, 0], "23480:132057": [1.2497, 1.2497, 1.9722, 2.4993, 1.8066, 0, 0, 0], "23480:132058": [2.6046, 2.4993, 3.852, 2.6046, 4.3623, 0, 0, 0], "23480:131909": [4.0736, 5.2091, 6.5671, 4.0736, 6.4033, 0, 0, 0], "23480:131910": [1.2497, 1.2497, 1.8114, 2.4993, 1.9673, 0, 0, 0], "23480:131997": [5.5691, 5.3224, 8.8506, 4.2142, 8.9509, 0, 0, 0], "23480:131998": [1.2497, 1.2497, 1.8077, 2.4993, 1.9709, 0, 0, 0], "23480:132215": [1.2497, 0, 1.9745, 7.4979, 1.8039, 0, 0, 0], "23480:132216": [10.646, 27.964, 16.616, 10.012, 17.852, 0, 0, 0], "23480:132288": [4.0736, 11.677, 6.2357, 4.4071, 6.8016, 0, 0, 0], "23480:132289": [1.2497, 0, 1.8423, 7.4979, 1.9612, 0, 0, 0], "23480:132023": [1.2497, 1.2497, 1.9982, 2.4993, 1.83, 0, 0, 0], "23480:132024": [2.6046, 3.8542, 3.8729, 2.6046, 4.3655, 0, 0, 0], "23480:132101": [2.6046, 6.564, 4.043, 8.0242, 4.2345, 0, 0, 0], "23480:132102": [1.2497, 1.2497, 1.8345, 2.4993, 1.9932, 0, 0, 0], "23480:132326": [1.2497, 0, 1.9966, 2.4993, 1.8307, 0, 0, 0], "23480:132327": [2.6046, 3.8542, 3.8662, 4.0647, 4.3071, 0, 0, 0], "23480:131930": [3.9847, 3.8542, 6.4297, 3.9847, 6.3416, 0, 0, 0], "23480:131932": [1.2497, 1.2497, 1.8351, 2.4993, 1.9835, 0, 0, 0], "23480:131916": [2.5983, 4.9986, 4.3515, 2.5983, 3.875, 0, 0, 0], "23480:131917": [1.2497, 1.2497, 1.8314, 4.9986, 1.9868, 0, 0, 0], "23480:132078": [4.0736, 10.752, 6.9632, 9.8356, 6.0748, 0, 0, 0], "23480:132079": [1.2497, 1.2497, 1.8277, 3.749, 2.0063, 0, 0, 0], "23480:132033": [1.2497, 1.2497, 2.0176, 2.4993, 1.824, 0, 0, 0], "23480:132034": [2.6046, 2.4993, 4.1413, 3.9595, 4.0552, 0, 0, 0], "23480:4629": [1.2497, 1.2497, 2.0126, 4.9986, 1.8283, 0, 0, 0], "23480:637": [7.3933, 23.028, 12.582, 9.1202, 11.198, 0, 0, 0], "23480:132001": [3.8775, 1.3549, 6.3294, 2.7098, 6.0822, 0, 0, 0], "23480:132002": [2.5226, 0, 4.0367, 0, 3.9371, 0, 0, 0], "23480:132195": [1.2497, 1.2497, 1.9951, 7.4979, 1.8369, 0, 0, 0], "23480:132196": [2.6046, 10.208, 3.8811, 3.9595, 4.4301, 0, 0, 0], "23480:18393": [2.5226, 7.5678, 3.8918, 8.8408, 4.0584, 0, 0, 0], "23480:132243": [3.8775, 10.196, 6.4691, 14.342, 5.9216, 0, 0, 0], "23480:132217": [2.6124, 3.8621, 4.4519, 4.0883, 3.9309, 0, 0, 0], "23480:132218": [1.2497, 0, 1.8842, 2.4993, 2.0014, 0, 0, 0], "23480:132296": [4.0736, 7.9189, 6.273, 7.231, 6.7661, 0, 0, 0], "23480:132297": [1.2497, 0, 1.8726, 2.4993, 2.0045, 0, 0, 0], "23480:132059": [7.4899, 18.366, 12.554, 3.4538, 11.718, 0, 0, 0], "23480:132060": [1.2497, 0, 1.8611, 7.4979, 2.0076, 0, 0, 0], "23480:131949": [2.6046, 3.749, 4.0888, 3.8542, 4.2862, 0, 0, 0], "23480:131950": [1.2497, 2.4993, 1.8498, 3.749, 2.0412, 0, 0, 0], "23480:132014": [1.2497, 0, 2.0516, 4.9986, 1.8538, 0, 0, 0], "23480:132015": [5.57, 12.143, 8.7237, 5.9309, 9.2968, 0, 0, 0], "23480:131901": [1.2497, 0, 2.0392, 2.4993, 1.8729, 0, 0, 0], "23480:131902": [5.6591, 9.8492, 9.5898, 7.7158, 8.7007, 0, 0, 0], "23480:131986": [5.6663, 11.095, 8.6369, 8.614, 9.6343, 0, 0, 0], "23480:131987": [1.2497, 1.2497, 1.8767, 2.4993, 2.0269, 0, 0, 0], "23480:132123": [2.5226, 5.0452, 3.9461, 5.0452, 4.045, 0, 0, 0], "23480:132124": [3.8775, 5.0452, 6.4562, 6.4001, 5.9816, 0, 0, 0], "23480:131907": [1.2497, 0, 2.0326, 1.2497, 1.8767, 0, 0, 0], "23480:131908": [3.9847, 6.7198, 6.3447, 8.2305, 6.5327, 0, 0, 0], "23480:131939": [6.8427, 7.7552, 11.206, 8.1201, 10.907, 0, 0, 0], "23480:131940": [2.5227, 3.7723, 4.0887, 5.0454, 3.9429, 0, 0, 0], "23480:132076": [2.6046, 7.4979, 4.0676, 1.3549, 4.1972, 0, 0, 0], "23480:132077": [1.2497, 0, 1.8768, 7.4979, 2.0234, 0, 0, 0], "23480:132125": [3.8774, 5.0451, 6.0291, 10.547, 6.4923, 0, 0, 0], "23480:132126": [2.5225, 3.7722, 4.0685, 5.0451, 3.9796, 0, 0, 0], "23480:132099": [2.53, 2.53, 3.9953, 3.8103, 4.1104, 0, 0, 0], "23480:132100": [3.8849, 5.1652, 6.5086, 5.2398, 6.0225, 0, 0, 0], "23480:132233": [8.4441, 10.975, 14.055, 13.557, 13.341, 0, 0, 0], "23480:132234": [2.5225, 2.5225, 4.0648, 3.7954, 3.9802, 0, 0, 0], "23480:4484": [1.2497, 1.2497, 2.0487, 3.749, 1.8626, 0, 0, 0], "23480:132305": [4.0736, 7.8137, 6.748, 5.6567, 6.2704, 0, 0, 0], "23480:131893": [1.2497, 1.2497, 2.0441, 2.4993, 1.8734, 0, 0, 0], "23480:131894": [2.5983, 3.848, 3.9144, 3.9469, 4.3999, 0, 0, 0], "23480:131966": [2.6046, 6.4588, 4.4352, 5.3144, 3.9067, 0, 0, 0], "23480:131967": [1.2497, 1.2497, 1.877, 3.749, 2.0396, 0, 0, 0], "23480:132292": [2.6046, 2.4993, 4.4458, 3.9595, 3.909, 0, 0, 0], "23480:132293": [1.2497, 1.2497, 1.8735, 2.4993, 2.0493, 0, 0, 0], "23480:132207": [5.3465, 14.562, 8.5814, 13.745, 8.752, 0, 0, 0], "23480:132414": [2.5226, 5.0452, 4.1008, 6.3182, 3.973, 0, 0, 0], "23480:132278": [4.0736, 6.6781, 6.2484, 2.9381, 6.8759, 0, 0, 0], "23480:132279": [1.2497, 0, 1.8736, 2.4993, 2.0543, 0, 0, 0], "23480:132219": [3.9847, 5.1039, 6.5271, 4.1152, 6.3612, 0, 0, 0], "23480:132220": [1.2497, 0, 1.8632, 3.749, 2.0568, 0, 0, 0], "23480:131947": [1.2497, 2.4993, 2.0662, 4.9986, 1.853, 0, 0, 0], "23480:131948": [7.1628, 14.994, 11.127, 14.422, 12.131, 0, 0, 0], "23480:132199": [4.0736, 6.8975, 6.709, 4.4071, 6.4871, 0, 0, 0], "23480:132200": [1.2497, 0, 1.8703, 1.2497, 2.0686, 0, 0, 0], "23480:132250": [4.0736, 6.6781, 7.0495, 5.5426, 6.1281, 0, 0, 0], "23480:132251": [1.2497, 1.2497, 1.8601, 2.4993, 2.0641, 0, 0, 0], "23480:132105": [5.4538, 8.0583, 8.765, 8.3665, 8.9193, 0, 0, 0], "23480:132106": [1.2497, 1.2497, 1.8568, 2.4993, 2.0665, 0, 0, 0], "23480:132193": [1.2497, 0, 2.0688, 2.4993, 1.8536, 0, 0, 0], "23480:132194": [5.5614, 6.6969, 9.1173, 7.1732, 8.9653, 0, 0, 0], "23480:131968": [2.6046, 3.749, 4.4612, 1.3549, 3.8926, 0, 0, 0], "23480:131969": [1.2497, 0, 1.8571, 3.749, 2.0577, 0, 0, 0], "23480:132004": [2.6046, 3.8542, 4.4636, 5.4196, 3.8808, 0, 0, 0], "23480:132005": [1.2497, 0, 1.8472, 2.4993, 2.0668, 0, 0, 0], "23480:131953": [3.8776, 6.4003, 6.3838, 9.1101, 6.1004, 0, 0, 0], "23480:131954": [2.5227, 5.0454, 4.0517, 5.0454, 3.989, 0, 0, 0], "23480:132258": [2.6046, 3.749, 4.4633, 5.3144, 3.8952, 0, 0, 0], "23480:132259": [1.2497, 1.2497, 1.8409, 3.749, 2.0714, 0, 0, 0], "23480:132320": [1.2497, 1.2497, 2.0802, 3.749, 1.8379, 0, 0, 0], "23480:132321": [4.0736, 9.3968, 6.7354, 5.6567, 6.2928, 0, 0, 0], "23480:132083": [2.6046, 6.3535, 4.1183, 6.564, 4.2816, 0, 0, 0], "23480:132084": [1.2497, 2.4993, 1.8479, 4.9986, 2.0759, 0, 0, 0], "23480:132282": [2.6046, 0, 4.146, 8.1294, 4.2518, 0, 0, 0], "23480:132283": [1.2497, 0, 1.8514, 0, 2.0911, 0, 0, 0], "23480:132280": [1.2497, 1.2497, 2.0803, 3.749, 1.8418, 0, 0, 0], "23480:132281": [4.0988, 6.5981, 6.9154, 7.1258, 6.3231, 0, 0, 0], "23480:132036": [4.0736, 8.0419, 6.6819, 8.3754, 6.4358, 0, 0, 0], "23480:132037": [1.2497, 2.4993, 1.8517, 3.749, 2.076, 0, 0, 0], "23480:131976": [2.6046, 3.8542, 4.1405, 3.9595, 4.2422, 0, 0, 0], "23480:131977": [1.2497, 1.2497, 1.855, 2.4993, 2.0846, 0, 0, 0], "23480:131895": [5.57, 9.2916, 8.9684, 10.173, 9.1187, 0, 0, 0], "23480:131896": [1.2497, 1.2497, 1.852, 4.9986, 2.0867, 0, 0, 0], "23480:132314": [1.2497, 2.4993, 2.1015, 3.749, 1.849, 0, 0, 0], "23480:132315": [2.6046, 5.1039, 4.2414, 5.2091, 4.1425, 0, 0, 0], "23480:131945": [2.5226, 3.749, 4.0225, 6.2949, 4.0322, 0, 0, 0], "23480:131946": [3.8775, 6.2949, 6.4292, 9.1686, 6.0579, 0, 0, 0], "23480:132021": [1.2497, 0, 2.1119, 2.4993, 1.8682, 0, 0, 0], "23480:132022": [2.6046, 2.4993, 4.2776, 1.3549, 4.1474, 0, 0, 0], "23480:132003": [5.3465, 5.2324, 8.982, 11.223, 8.3435, 0, 0, 0], "23480:4641": [2.5226, 2.5226, 4.0464, 2.5226, 4.0126, 0, 0, 0], "23480:2589": [12.932, 34.797, 21.718, 9.8988, 20.412, 0, 0, 0], "23480:131970": [1.2497, 0, 1.8683, 6.2483, 2.0971, 0, 0, 0], "23480:132272": [1.2497, 3.749, 2.1177, 8.7476, 1.8591, 0, 0, 0], "23480:132273": [4.0736, 12.812, 6.3961, 6.687, 6.7342, 0, 0, 0], "23480:132113": [4.0736, 8.2524, 6.7592, 9.4057, 6.502, 0, 0, 0], "23480:132114": [1.2497, 4.9986, 1.8931, 1.2497, 2.1257, 0, 0, 0], "23480:131964": [1.2497, 1.2497, 2.1214, 2.4993, 1.9084, 0, 0, 0], "23480:131965": [7.0465, 12.262, 11.268, 9.9689, 11.64, 0, 0, 0], "23480:132051": [2.5226, 3.7956, 4.036, 6.3415, 4.131, 0, 0, 0], "23480:132052": [3.8775, 6.3415, 6.1704, 9.2152, 6.4231, 0, 0, 0], "23480:131988": [1.2497, 1.2497, 2.113, 3.749, 1.9082, 0, 0, 0], "23480:131989": [7.3933, 14.071, 11.527, 9.2543, 12.564, 0, 0, 0], "23480:132256": [3.9847, 6.484, 6.5721, 5.3649, 6.4321, 0, 0, 0], "23480:132257": [1.2497, 1.2497, 1.9171, 3.749, 2.1088, 0, 0, 0], "23480:131980": [2.6046, 4.9986, 4.5036, 6.4588, 3.9549, 0, 0, 0], "23480:131981": [1.2497, 3.749, 1.9139, 4.9986, 2.1167, 0, 0, 0], "23480:11199": [7.1541, 13.87, 11.827, 8.8706, 11.474, 0, 0, 0], "23480:132181": [1.2497, 1.2497, 1.9228, 3.749, 2.1306, 0, 0, 0], "23480:131960": [6.843, 7.9744, 11.269, 7.0664, 10.991, 0, 0, 0], "23480:131961": [2.5226, 1.2497, 4.1256, 3.7956, 4.0573, 0, 0, 0], "23480:132276": [12.553, 19.838, 20.803, 13.385, 20.092, 0, 0, 0], "23480:132277": [1.2497, 1.2497, 1.9165, 2.4993, 2.1341, 0, 0, 0], "23480:132324": [2.5299, 0, 4.0733, 2.5605, 4.1443, 0, 0, 0], "23480:132325": [5.3538, 6.7393, 9.1037, 4.293, 8.3745, 0, 0, 0], "23480:131933": [2.6046, 5.2091, 4.1738, 5.3144, 4.2999, 0, 0, 0], "23480:131934": [1.2497, 1.2497, 1.9044, 2.4993, 2.1258, 0, 0, 0], "23480:132201": [2.6046, 6.2483, 4.169, 5.3144, 4.3076, 0, 0, 0], "23480:132202": [1.2497, 1.2497, 1.9014, 6.2483, 2.1276, 0, 0, 0], "23480:132091": [2.6046, 2.4993, 4.1943, 1.3549, 4.2585, 0, 0, 0], "23480:132092": [1.2497, 0, 1.8983, 2.4993, 2.1468, 0, 0, 0], "23480:132223": [2.6046, 3.8542, 4.1859, 3.9595, 4.2981, 0, 0, 0], "23480:132224": [1.2497, 1.2497, 1.8896, 2.4993, 2.1485, 0, 0, 0], "23480:132173": [4.0736, 7.8137, 7.1458, 7.231, 6.1772, 0, 0, 0], "23480:132174": [1.2497, 0, 1.8866, 3.749, 2.1501, 0, 0, 0], "23480:132274": [2.6046, 6.4588, 4.1979, 2.7098, 4.244, 0, 0, 0], "23480:132275": [1.2497, 0, 1.878, 3.749, 2.1575, 0, 0, 0], "23480:18392": [1.2497, 2.4993, 2.1648, 6.2483, 1.8694, 0, 0, 0], "23480:283": [4.0736, 7.6032, 6.1082, 5.4374, 7.113, 0, 0, 0], "23480:131889": [2.5299, 6.3095, 4.1014, 7.5897, 4.1143, 0, 0, 0], "23480:131890": [3.8848, 8.9446, 6.1498, 9.0193, 6.4911, 0, 0, 0], "23480:132241": [4.0736, 11.993, 6.8012, 7.1258, 6.4964, 0, 0, 0], "23480:132242": [1.2497, 1.2497, 1.8979, 3.749, 2.1735, 0, 0, 0], "23480:132316": [2.6046, 11.247, 4.2043, 2.7098, 4.2461, 0, 0, 0], "23480:132317": [1.2497, 0, 1.895, 11.247, 2.1807, 0, 0, 0], "23480:132171": [5.6663, 16.619, 9.2695, 7.497, 9.3391, 0, 0, 0], "23480:132172": [1.2497, 1.2497, 1.8865, 2.4993, 2.2215, 0, 0, 0], "23480:131973": [1.2497, 0, 2.2228, 2.4993, 1.8837, 0, 0, 0], "23480:131974": [5.6663, 6.6781, 8.572, 4.5404, 9.9995, 0, 0, 0], "23480:132067": [3.8775, 6.3182, 6.1607, 5.0452, 6.5257, 0, 0, 0], "23480:132068": [2.5226, 5.0452, 4.0837, 6.3182, 4.1217, 0, 0, 0], "23480:132094": [7.0465, 10.996, 12.092, 11.676, 11.055, 0, 0, 0], "23480:132095": [1.2497, 1.2497, 1.8892, 2.4993, 2.2141, 0, 0, 0], "23480:132038": [2.5983, 2.4993, 4.5725, 2.5983, 3.9249, 0, 0, 0], "23480:132039": [1.2497, 1.2497, 1.8864, 2.4993, 2.2154, 0, 0, 0], "23480:131990": [1.2497, 0, 2.2167, 0, 1.8837, 0, 0, 0], "23480:131991": [2.6046, 1.3549, 4.2559, 4.0647, 4.2595, 0, 0, 0], "23480:132040": [1.2497, 0, 2.207, 2.4993, 1.8754, 0, 0, 0], "23480:132041": [4.0736, 5.2091, 6.4704, 7.231, 6.7922, 0, 0, 0], "23480:131924": [4.0736, 6.564, 6.8332, 13.107, 6.4645, 0, 0, 0], "23480:131925": [1.2497, 0, 1.8782, 2.4993, 2.1974, 0, 0, 0], "23480:131941": [1.2497, 0, 2.1987, 2.4993, 1.8701, 0, 0, 0], "23480:131942": [2.6046, 2.4993, 3.9221, 1.3549, 4.5894, 0, 0, 0], "23480:131883": [2.5226, 3.7723, 4.1201, 2.4993, 4.1011, 0, 0, 0], "23480:131884": [3.8775, 2.4993, 6.5169, 5.1272, 6.1734, 0, 0, 0], "23480:132302": [3.8775, 5.0452, 6.147, 9.1099, 6.3923, 0, 0, 0], "23480:132303": [2.5226, 5.0452, 4.0706, 5.0452, 4.1201, 0, 0, 0], "725:147": [32.363, 53.115, 56.368, 46.164, 56.785, 32.363, 323.19, 136.32], "725:3735": [32.302, 44.996, 56.658, 64.266, 56.172, 32.302, 334.14, 97.184], "715:552": [28.717, 25.561, 40.49, 60.635, 40.286, 28.717, 243.4, 156.01], "715:21581": [30.938, 26.585, 43.306, 48.761, 43.592, 30.938, 328.75, 135.57], "3933:271": [37.673, 57.488, 63.118, 74.987, 64.478, 37.673, 461.22, 100.17], "3933:5291": [37.729, 82.479, 64.453, 55.737, 63.305, 37.729, 417.13, 79.328], "24458:131626": [1.2503, 0, 1.6599, 6.2513, 2.9058, 0, 0, 0], "3901:559": [30.63, 45.378, 48.013, 53.813, 45.941, 30.63, 339.74, 98.688], "3901:3610": [30.606, 43.37, 47.291, 53.607, 47.047, 30.606, 320.42, 135.63], "3920:320": [1.2504, 1.2504, 1.8963, 3.7512, 1.4056, 1.2504, 6.252, 1.2504], "3920:372": [2.6386, 5.1394, 3.589, 8.1912, 3.9341, 2.6386, 29.851, 5.4149], "3920:339": [1.2504, 0, 1.8841, 2.5008, 1.45, 1.2504, 7.5024, 0], "3920:376": [2.6306, 3.881, 3.5346, 5.5207, 3.7908, 2.6306, 17.164, 2.7603], "3920:402": [1.2504, 1.2504, 1.849, 5.0016, 1.4695, 1.2504, 3.7512, 2.5008], "3920:383": [2.6386, 7.7779, 3.6442, 5.4149, 3.8562, 2.6386, 14.857, 10.83], "725:3706": [32.223, 44.853, 55.959, 69.464, 55.887, 32.223, 359.63, 82.295], "725:156": [32.334, 25.245, 56.861, 79.787, 56.312, 32.334, 294.75, 82.703], "715:5309": [28.097, 29.235, 39.264, 26.816, 39.133, 28.097, 290.87, 170.61], "715:15784": [30.86, 32.939, 42.842, 28.097, 43.663, 30.86, 304.74, 168.16], "725:148": [32.21, 103.29, 55.758, 31.74, 55.964, 32.21, 319.19, 139.17], "725:143": [32.186, 39.374, 56.086, 44.545, 56.032, 32.186, 363.91, 113.35], "3956:3346": [2.5605, 5.0626, 3.4438, 6.4892, 4.0015, 1.3095, 13.095, 2.6191], "3956:4002": [1.251, 1.251, 1.5248, 3.753, 2.0075, 0, 0, 0], "24458:131821": [1.251, 1.251, 1.6105, 2.502, 2.956, 0, 0, 0], "3927:138": [30.792, 60.247, 46.438, 39.639, 46.388, 30.792, 366.55, 127.88], "3927:130": [30.77, 36.556, 45.562, 42.099, 47.807, 30.77, 315.81, 111.96], "3901:606": [30.64, 53.646, 47.088, 67.523, 47.236, 30.64, 308.08, 105.69], "3901:5807": [30.786, 81.718, 47.16, 19.783, 47.749, 30.786, 312.45, 115.1], "3901:936": [30.783, 72.79, 47.217, 61.837, 47.48, 30.783, 317.25, 122.25], "3901:22269": [30.631, 41.518, 47.231, 39.291, 47.053, 30.631, 330.83, 101.54], "3926:7869": [26.959, 38.109, 37.032, 30.21, 36.718, 26.959, 243.22, 110.07], "3926:3267": [26.993, 34.663, 37.277, 17.078, 36.986, 26.993, 240.73, 140.34], "3926:3171": [26.934, 26.148, 37.292, 44.286, 36.395, 26.934, 256.81, 112.83], "3926:3243": [27.103, 46.657, 36.81, 29.612, 37.293, 27.103, 245.49, 95.124], "3926:7732": [26.985, 52.002, 36.896, 40.964, 36.663, 26.985, 249.44, 125.5], "3926:6994": [26.976, 24.031, 36.552, 46.251, 37.022, 26.976, 274.1, 138.06], "3926:177": [27.026, 48.433, 37.078, 40.923, 36.937, 27.026, 271.31, 89.957], "3926:171": [26.957, 33.439, 36.9, 41.051, 36.662, 26.957, 224.83, 110.85], "3926:274": [27.057, 34.461, 37.122, 20.3, 37.328, 27.057, 250.07, 130.73], "3926:3170": [26.982, 38.358, 36.629, 33.568, 37.379, 26.982, 229.9, 70.626], "3926:165": [27.05, 32.855, 37.32, 35.182, 36.746, 27.05, 261.03, 147.96], "3926:11884": [27.068, 34.8, 36.831, 39.526, 37.255, 27.068, 255.78, 125.02], "3926:10678": [26.94, 45.236, 36.854, 44.246, 36.683, 26.94, 228.15, 153.95], "3926:18066": [26.962, 43.833, 36.721, 48.42, 36.762, 26.962, 282.65, 102.55], "3926:7719": [27.034, 37.47, 36.813, 48.97, 37.013, 27.034, 291.85, 94.291], "3926:3266": [26.945, 37.341, 36.823, 54.546, 36.469, 26.945, 236.61, 121.87], "3926:272": [27.053, 18.041, 36.949, 33.207, 37.017, 27.053, 281.05, 107.99], "3926:178": [27.072, 48.195, 36.796, 25.732, 37.366, 27.072, 245.9, 132.93], "725:140": [32.219, 61.806, 56.048, 43.287, 56.111, 32.219, 349.61, 140.57], "725:2726": [29.742, 34.863, 51.34, 63.874, 52.043, 29.742, 282.05, 106.13], "715:21610": [31.059, 39.081, 43.582, 60.62, 43.183, 31.059, 275.09, 155.85], "715:2250": [30.881, 66.128, 43.138, 37.978, 43.376, 30.881, 264.51, 161.95], "19915:22542": [22.244, 52.291, 33.992, 36.901, 34.103, 22.244, 219.81, 125.01], "19425:219": [2.5357, 2.5654, 3.5837, 2.5357, 3.829, 2.5357, 35.619, 2.5357], "19425:4771": [3.911, 8.8381, 6.0846, 4.1482, 5.3091, 3.911, 32.908, 19.447], "19425:18966": [1.2536, 1.2536, 1.359, 0, 2.2239, 1.2536, 8.7753, 3.7609], "750:3393": [37.815, 29.09, 54.972, 55.931, 55.691, 37.815, 358.44, 110.76], "750:7112": [37.83, 74.147, 54.807, 50.352, 55.218, 37.83, 375.66, 115.47], "750:19001": [37.831, 37.812, 55.207, 52.081, 55.155, 37.831, 386.94, 98.654], "750:21361": [35.441, 61.817, 52.284, 53.874, 51.092, 35.441, 324.95, 117.64], "725:151": [29.585, 47.53, 51.169, 74.862, 51.298, 29.585, 331.66, 88.857], "725:142": [32.235, 80.875, 55.878, 68.104, 56.355, 32.235, 310.25, 91.23], "3933:3775": [37.807, 73.542, 64.317, 86.453, 63.639, 37.807, 424.15, 119.84], "3933:144": [37.959, 51.733, 65.051, 63.655, 63.77, 37.959, 387.4, 135.2], "3901:3611": [30.819, 53.646, 47.456, 32.798, 47.691, 30.819, 293.82, 124.32], "3901:7879": [30.763, 35.289, 47.315, 65.695, 47.566, 30.763, 296.79, 141.47], "3927:269": [30.723, 56.688, 47.371, 48.62, 45.271, 30.723, 320.81, 122.64], "3927:7017": [30.797, 53.495, 45.283, 46.837, 47.334, 30.797, 304.5, 121.67], "3927:123": [30.76, 37.737, 46.535, 55.795, 46.024, 30.76, 354.3, 129.6], "3927:2428": [30.828, 43.09, 46.629, 52.93, 46.24, 27.765, 298.14, 106.91], "3927:270": [30.823, 35.639, 46.759, 45.745, 46.395, 30.823, 377.92, 164.83], "3927:3070": [30.823, 27.458, 45.606, 53.736, 47.623, 30.823, 365.15, 90.802], "23480:132229": [2.6112, 6.3801, 4.5086, 3.9661, 3.9262, 0, 0, 0], "23480:132230": [1.2563, 1.2563, 1.8864, 5.0252, 2.2006, 0, 0, 0], "725:145": [32.201, 76.527, 55.998, 75.309, 56.052, 32.201, 304.8, 99.844], "725:153": [32.254, 51.852, 56.242, 78.585, 55.959, 32.254, 311.68, 115.39], "725:2565": [32.193, 31.265, 56.364, 49.461, 55.389, 32.193, 382.55, 92.842], "725:139": [32.463, 76.86, 56.239, 30.093, 57.373, 32.463, 347.15, 119.26], "23480:132248": [1.2566, 1.2566, 2.213, 5.0264, 1.8846, 0, 0, 0], "23480:132249": [5.4607, 9.1416, 8.6339, 8.3987, 9.2538, 0, 0, 0], "23480:132027": [4.0805, 3.8681, 6.4931, 5.6637, 6.8765, 0, 0, 0], "23480:132028": [1.2566, 1.2566, 1.8981, 2.5132, 2.2089, 0, 0, 0], "23480:132237": [1.2566, 1.2566, 2.2102, 3.7698, 1.8954, 0, 0, 0], "23480:132238": [4.0805, 9.3035, 6.4561, 6.9045, 6.7801, 0, 0, 0], "23480:131928": [1.2566, 0, 2.2062, 2.5132, 1.9033, 0, 0, 0], "23480:131929": [9.1593, 17.624, 14.19, 14.503, 15.701, 0, 0, 0], "3901:3616": [30.637, 59.473, 47.103, 48.406, 47.176, 30.637, 288.27, 128.55], "3901:5579": [30.695, 31.316, 47.157, 35.419, 47.199, 30.695, 399.22, 131.92], "3901:4691": [30.643, 48.157, 46.115, 59.984, 48.066, 30.643, 309.35, 125.65], "3901:938": [30.649, 49.241, 47.14, 43.58, 46.946, 30.649, 316.97, 121.66], "23480:131957": [2.5372, 0, 4.135, 1.2803, 4.1446, 0, 0, 0], "23480:288": [6.7572, 11.058, 11.234, 9.8581, 10.905, 0, 0, 0], "23480:131943": [1.2569, 0, 2.1885, 3.7707, 1.8982, 0, 0, 0], "23480:131944": [2.6118, 3.7707, 3.9557, 4.0647, 4.5583, 0, 0, 0], "23480:132213": [2.6118, 2.6118, 4.1986, 4.0647, 4.2507, 0, 0, 0], "23480:132214": [1.2569, 0, 1.9061, 1.2569, 2.1793, 0, 0, 0], "23480:132177": [1.2569, 2.5138, 2.1755, 2.5138, 1.8981, 0, 0, 0], "23480:132178": [2.6118, 2.5138, 3.9314, 6.5785, 4.4916, 0, 0, 0], "725:146": [32.192, 66.456, 55.9, 33.649, 56.094, 32.192, 323.95, 81.73], "725:152": [29.828, 75.011, 51.81, 32.473, 52.485, 29.828, 284.12, 116.46], "3933:3730": [37.65, 47.526, 64.446, 93.537, 63.045, 37.65, 366.53, 107.61], "3933:18278": [37.584, 65.683, 63.916, 82.395, 63.892, 37.584, 448.11, 99.856], "3920:304": [1.2572, 0, 1.8382, 3.7716, 1.5376, 1.2572, 10.058, 3.7716], "3920:398": [4.2045, 6.5319, 5.7604, 2.9474, 6.462, 4.2045, 37.964, 8.4731], "3901:441": [30.793, 47.7, 47.627, 26.273, 47.39, 30.793, 283.63, 152.75], "3901:131235": [30.618, 39.796, 47.161, 62.216, 46.977, 30.618, 263.68, 127.26], "715:437": [30.918, 80.936, 43.143, 29.745, 43.212, 30.918, 317.54, 131.98], "715:21613": [30.949, 42.753, 43.597, 41.22, 43.21, 30.949, 285.85, 134.19], "3901:17544": [30.653, 41.188, 47.026, 59.651, 47, 30.653, 308.79, 162.32], "3901:13450": [30.605, 37.273, 46.887, 41.407, 46.86, 30.605, 325.78, 112.91], "3956:3345": [2.5525, 2.5161, 3.6032, 1.2945, 3.8275, 1.2945, 9.0615, 6.4725], "3956:131836": [1.258, 0, 1.5221, 2.5161, 2.0545, 0, 0, 0], "3956:4059": [2.5538, 7.5874, 3.5374, 8.9566, 3.8017, 1.2954, 11.658, 2.5907], "3956:4347": [1.2584, 3.7752, 1.4755, 6.292, 2.0707, 0, 0, 0], "715:1929": [31.208, 96.969, 43.414, 30.091, 43.496, 31.208, 304.98, 164.31], "715:21607": [28.089, 37.548, 39.104, 43.329, 39.408, 28.089, 284.82, 131.94], "715:3699": [31.518, 32.12, 44.534, 31.777, 43.647, 31.518, 274.31, 137.76], "715:3822": [28.093, 30.466, 39.284, 60.553, 39.143, 28.093, 254.55, 114.41], "715:3696": [28.226, 34.549, 39.003, 50.515, 39.542, 28.226, 230.24, 132.4], "715:2994": [31.761, 50.943, 43.947, 38.89, 44.939, 31.761, 291.96, 159.68], "3933:18748": [37.458, 65.163, 62.749, 76.341, 64.229, 37.458, 439.13, 101.69], "3933:3732": [37.902, 47.677, 63.391, 76.677, 65.054, 37.902, 399.08, 148.8], "3933:9983": [37.455, 54.405, 63.159, 69.392, 63.481, 37.455, 434.74, 94.988], "3933:2727": [37.894, 74.474, 64.451, 63.418, 63.703, 37.894, 468.05, 100.92], "3920:307": [2.6459, 5.2917, 3.9203, 5.5207, 3.4221, 2.6459, 23.469, 7.9376], "3920:324": [1.2657, 0, 1.5865, 2.5314, 1.8132, 1.2657, 15.188, 3.7971], "715:12215": [30.909, 49.342, 43.375, 26.55, 43.077, 30.909, 341.39, 180.25], "715:3472": [30.91, 30.134, 43.357, 53.082, 43.138, 30.91, 288.33, 157.71], "24452:5321": [1.2701, 0, 2.0121, 2.5402, 1.5456, 0, 0, 0], "24452:131375": [1.2701, 2.5402, 1.5456, 0, 2.0121, 0, 0, 0], "24452:7123": [1.2718, 3.8154, 1.9475, 0, 1.5801, 0, 0, 0], "24452:22355": [1.2718, 0, 1.5801, 3.8154, 1.9475, 0, 0, 0], "24452:8364": [1.2721, 1.2721, 2.0091, 5.0884, 1.5294, 0, 0, 0], "24452:2276": [1.2721, 5.0884, 1.5294, 1.2721, 2.0091, 0, 0, 0], "3937:13317": [23.967, 22.654, 31.596, 28.532, 29.819, 23.967, 177.08, 82.716], "3937:7084": [19.988, 61.461, 25.871, 15.88, 25.906, 19.988, 192.12, 57.76], "5331:403": [11.331, 17.99, 19.794, 9.7772, 20.179, 2.6531, 33.218, 3.9261], "5331:407": [9.2029, 25.099, 16.922, 23.632, 15.21, 4.0902, 42.011, 13.986], "5331:9980": [9.2622, 12.995, 17.166, 19.98, 15.215, 2.6531, 26.424, 8.1738], "5331:416": [13.666, 21.331, 23.913, 14.882, 24.473, 4.9883, 48.821, 13.374], "5331:412": [11.331, 18.502, 20.324, 30.98, 19.522, 2.6531, 31.623, 7.8521], "5331:19309": [9.2622, 25.846, 14.528, 45.797, 18.091, 2.6531, 37.144, 11.993], "5331:10605": [11.331, 18.096, 20.854, 25.709, 19.248, 2.6531, 23.342, 13.373], "5331:7166": [11.331, 13.685, 21.77, 11.451, 18.718, 2.6531, 31.623, 7.8521], "5331:2831": [9.2622, 16.291, 16.641, 27.999, 16.147, 2.6531, 24.937, 8.0666], "5331:20992": [9.2622, 7.9794, 14.603, 20.721, 18.169, 2.6531, 26.317, 5.3062], "5331:255": [9.2622, 18.526, 17.242, 21.953, 15.424, 2.6531, 20.059, 17.192], "5331:19311": [11.331, 31.476, 18.68, 16.228, 21.519, 2.6531, 18.679, 15.811], "5331:404": [11.331, 28.066, 21.499, 5.8792, 18.846, 2.6531, 22.605, 5.3062], "5331:19306": [9.2622, 6.9443, 14.461, 21.439, 18.071, 2.6531, 22.605, 5.3062], "5331:415": [9.2622, 15.373, 16.575, 29.446, 16.184, 2.6531, 24.937, 6.9008], "5331:2500": [13.666, 50.882, 25.031, 14.693, 23.746, 4.9883, 50.519, 9.7658], "5331:421": [9.1979, 19.356, 16.357, 19.482, 16.11, 2.6531, 22.498, 15.811], "5331:18015": [11.323, 12.929, 21.462, 14.5, 18.89, 2.6531, 30.779, 15.811], "5331:17582": [11.331, 42.98, 21.425, 26.234, 19.096, 2.6531, 23.449, 10.612], "5331:21579": [9.2622, 16.932, 14.591, 24.579, 18.232, 2.6531, 31.73, 9.2323], "5331:2832": [11.331, 8.3179, 21.823, 21.45, 18.931, 2.6531, 21.439, 16.133], "5331:410": [9.2716, 9.4714, 17.557, 23.055, 15.473, 2.6531, 14.539, 10.612], "5331:419": [11.331, 21.034, 20.631, 14.72, 20.075, 2.6531, 23.664, 9.3395], "5331:251": [11.331, 51.687, 21.455, 10.713, 19.084, 2.6531, 26.424, 10.72], "5331:408": [9.5714, 10.024, 17.728, 13.882, 16.927, 1.273, 7.6377, 2.5459], "5331:19302": [9.2622, 16.297, 14.673, 12.431, 18.517, 2.6531, 25.58, 8.0666], "5331:13397": [11.64, 18.101, 21.844, 20.186, 20.476, 1.273, 10.184, 3.8189], "5331:19305": [9.2545, 11.141, 14.877, 22.523, 18.238, 2.6531, 23.985, 6.5792], "5331:664": [9.2622, 4.8134, 17.326, 25.191, 15.833, 2.6531, 30.35, 1.3802], "5331:20993": [9.2642, 16.031, 14.87, 17.346, 18.69, 2.6531, 22.069, 8.281], "5331:18018": [13.666, 24.426, 23.509, 29.779, 25.502, 4.9883, 42.559, 8.9144], "5331:19307": [9.1979, 5.377, 14.644, 30.089, 18.2, 2.6531, 29.399, 5.199], "5331:414": [11.331, 19.742, 20.462, 15.077, 20.422, 2.6531, 27.697, 12.1], "5331:7170": [9.2622, 11.677, 17.349, 32.984, 15.866, 2.6531, 33.218, 9.3395], "5331:406": [11.333, 16.233, 20.159, 10.34, 20.804, 2.6531, 25.151, 5.3062], "5331:18012": [9.2622, 9.983, 17.596, 21.049, 15.597, 2.6531, 27.911, 6.6864], "5331:417": [11.331, 30.188, 20.587, 33.318, 20.275, 2.6531, 29.292, 7.8521], "5331:2613": [11.331, 33.514, 20.759, 10.078, 19.999, 2.6531, 23.771, 7.8521], "783:3445": [6.1758, 6.3994, 8.6262, 6.8085, 7.6622, 6.1758, 59.821, 23.491], "783:9744": [1.2739, 0, 1.5677, 0, 2.0335, 1.2739, 16.561, 3.8218], "5454:22517": [2.6005, 1.2739, 3.7066, 9.1279, 3.5622, 2.6005, 28.71, 9.0228], "783:8": [9.924, 8.3332, 12.902, 5.1718, 12.902, 9.924, 78.574, 61.74], "783:885": [2.602, 1.2747, 3.4146, 5.2566, 3.4785, 2.602, 23.26, 11.735], "5454:2026": [5.6608, 6.817, 7.9373, 5.6608, 7.7834, 5.6608, 41.38, 22.577], "24455:131374": [1.2792, 3.8375, 2.0435, 0, 1.5726, 0, 0, 0], "24455:18003": [1.2792, 0, 1.5726, 3.8375, 2.0435, 0, 0, 0], "5499:20598": [33.284, 18.407, 47.053, 60.986, 50.069, 0, 0, 0], "5499:20647": [31.729, 70.064, 49.161, 38.058, 43.367, 0, 0, 0], "23480:132169": [2.5607, 5.1213, 4.4659, 7.682, 3.8677, 0, 0, 0], "23480:132170": [5.3778, 11.747, 8.8052, 6.5835, 8.6711, 0, 0, 0], "5331:409": [9.2789, 17.537, 16.954, 5.2211, 16.62, 2.6605, 27.885, 14.882], "5331:20991": [11.279, 27.688, 17.827, 25.995, 22.691, 4.0976, 36.679, 20.802], "5462:160": [1.2804, 2.5608, 2.0492, 1.2804, 1.5744, 1.2804, 2.5608, 3.8412], "5462:362": [1.2804, 1.2804, 1.5744, 2.5608, 2.0492, 1.2804, 2.5608, 3.8412], "5499:20484": [31.403, 52.598, 44.259, 45.79, 47.496, 0, 0, 0], "5499:20420": [33.31, 47.281, 48.154, 38.866, 49.175, 0, 0, 0], "5499:20506": [28.4, 32.006, 43.012, 45.894, 40.048, 0, 0, 0], "5499:18849": [27.773, 16.917, 42.343, 40.653, 38.907, 0, 0, 0], "5499:20460": [30.749, 14.946, 44.439, 72.379, 45.799, 0, 0, 0], "5499:20613": [31.418, 53.663, 45.221, 23.266, 46.559, 0, 0, 0], "5499:20416": [29.05, 35.144, 42.521, 59.738, 41.983, 0, 0, 0], "5499:20629": [30.673, 46.354, 43.63, 50.459, 45.366, 0, 0, 0], "5499:20316": [27.887, 58.662, 41.133, 37.485, 40.728, 0, 0, 0], "5499:20487": [33.823, 53.403, 48.192, 25.087, 50.384, 0, 0, 0], "5499:20614": [37.016, 77.764, 54.042, 69.371, 53.212, 0, 0, 0], "5499:20401": [35.012, 65.787, 50.968, 44.801, 51.375, 0, 0, 0], "5499:124510": [30.578, 24.837, 41.92, 58.956, 47.292, 0, 0, 0], "5499:20332": [31.592, 37.399, 46.958, 20.607, 45.381, 0, 0, 0], "5499:20608": [28.253, 29.27, 40.403, 24.72, 42.303, 0, 0, 0], "5499:20378": [29.359, 26.394, 43.833, 42.33, 42.714, 0, 0, 0], "5499:20543": [31.865, 64.424, 47.339, 25.304, 46.749, 0, 0, 0], "5499:20457": [29.559, 19.63, 45.203, 44.339, 41.595, 0, 0, 0], "5499:20623": [27.771, 9.8337, 40.863, 59.668, 40.687, 0, 0, 0], "5499:20633": [33.702, 44.248, 47.585, 37.98, 50.791, 0, 0, 0], "783:2029": [8.3565, 10.201, 11.278, 3.1262, 10.536, 8.3565, 73.244, 54.847], "783:2671": [2.6155, 1.2813, 3.3788, 2.6155, 3.5496, 2.6155, 28.877, 13.025], "783:7764": [4.3383, 4.4001, 5.9306, 5.8359, 5.4826, 4.3383, 53.973, 16.134], "783:8186": [1.2813, 1.2813, 1.5163, 1.2813, 1.9471, 1.2813, 21.783, 3.844], "5454:7632": [10.182, 9.481, 14.209, 14.114, 13.752, 10.182, 100.88, 30.882], "5454:19002": [9.4742, 12.526, 13.013, 9.898, 12.856, 9.4742, 94.247, 42.381], "5499:20326": [31.589, 43.098, 46.387, 44.989, 46.24, 0, 0, 0], "5499:20357": [33.168, 47.385, 48.188, 38.39, 48.254, 0, 0, 0], "5499:20615": [29.285, 35.053, 41.744, 67.775, 44.482, 0, 0, 0], "5499:130919": [28.24, 11.566, 42.398, 63.868, 40.399, 0, 0, 0], "5499:20390": [29.909, 27.492, 44.778, 24.489, 43.019, 0, 0, 0], "5499:20361": [30.241, 37.192, 42.786, 38.223, 45.787, 0, 0, 0], "5499:20347": [27.357, 39.664, 39.719, 31.019, 40.992, 0, 0, 0], "5499:20431": [29.04, 36.124, 42.376, 16.98, 42.254, 0, 0, 0], "5499:20562": [31.602, 60.731, 47.204, 39.016, 45.362, 0, 0, 0], "5499:20482": [29.935, 35.344, 44.617, 45.234, 42.923, 0, 0, 0], "5499:20362": [27.548, 31.594, 39.487, 37.186, 41.571, 0, 0, 0], "5499:20649": [29.29, 42.124, 43.377, 57.683, 42.684, 0, 0, 0], "8107:9785": [1.2814, 5.1256, 2.0592, 0, 1.6598, 1.2814, 20.502, 3.8442], "8107:11": [1.2814, 0, 1.6598, 5.1256, 2.0592, 1.2814, 20.502, 3.8442], "5499:20423": [27.805, 31.963, 38.995, 37.782, 42.639, 0, 0, 0], "5499:20637": [34.818, 35.123, 51.038, 46.535, 50.947, 0, 0, 0], "5499:20426": [31.537, 46.998, 45.912, 37.656, 46.257, 0, 0, 0], "5499:20648": [25.87, 33.366, 36.946, 43.836, 39.11, 0, 0, 0], "22059:17826": [1.2816, 2.5633, 2.0534, 5.1265, 1.5805, 1.2816, 11.535, 6.4082], "22059:19411": [4.5186, 8.1224, 7.115, 5.8002, 6.3227, 4.5186, 49.896, 19.356], "5499:20527": [29.465, 36.184, 43.798, 10.532, 42.646, 0, 0, 0], "5499:20353": [29.808, 44.365, 44.092, 34.113, 43.425, 0, 0, 0], "5499:20449": [29.535, 15.754, 42.257, 25.762, 44.416, 0, 0, 0], "5499:20481": [28.588, 50.715, 40.464, 42.937, 43.035, 0, 0, 0], "5499:20430": [29.335, 29.035, 43.973, 39.026, 42.103, 0, 0, 0], "5499:21551": [28.59, 43.447, 43.708, 20.892, 39.616, 0, 0, 0], "5499:20373": [28.695, 35.296, 42.845, 43.471, 41.65, 0, 0, 0], "5499:20636": [29.47, 46.258, 42.628, 43.452, 43.376, 0, 0, 0], "5499:20609": [32.187, 54.429, 48.519, 29.256, 45.151, 0, 0, 0], "5499:20610": [35.933, 63.234, 52.287, 31.479, 52.332, 0, 0, 0], "5499:20440": [29.24, 46.163, 41.149, 42.62, 44.518, 0, 0, 0], "5499:20576": [31.691, 47.743, 45.658, 41.578, 46.756, 0, 0, 0], "5499:20552": [32.611, 49.18, 46.605, 51.424, 48.254, 0, 0, 0], "5499:20502": [29.49, 37.459, 42.614, 29.742, 43.702, 0, 0, 0], "5499:20556": [30.019, 52.624, 43.174, 35.239, 44.397, 0, 0, 0], "5499:20366": [28.816, 59.967, 41.742, 35.35, 42.912, 0, 0, 0], "5499:20594": [36.658, 44.555, 53.035, 44.353, 53.016, 0, 0, 0], "5499:20587": [26.186, 23.943, 39.515, 42.884, 37.044, 0, 0, 0], "5499:20537": [32.061, 42.746, 49.325, 28.314, 44.157, 0, 0, 0], "5499:20630": [32.198, 45.1, 46.748, 41.762, 46.816, 0, 0, 0], "5499:20328": [42.156, 101.04, 64.475, 39.006, 57.163, 0, 0, 0], "5499:20550": [35.985, 65.302, 54.001, 19.05, 50.41, 0, 0, 0], "5499:20468": [28.839, 37.665, 41.781, 40.443, 42.977, 0, 0, 0], "5499:20643": [34.643, 37.524, 50.432, 47.58, 50.732, 0, 0, 0], "5499:21593": [29.569, 13.849, 43.116, 57.606, 43.302, 0, 0, 0], "5499:20541": [31.177, 61.96, 47.628, 50.659, 43.61, 0, 0, 0], "5499:20470": [33.408, 41.527, 46.331, 40.249, 51.012, 0, 0, 0], "5499:20438": [30.181, 38.955, 44.361, 30.306, 43.632, 0, 0, 0], "5499:20508": [33.408, 60.665, 48.589, 59.368, 48.664, 0, 0, 0], "5499:20491": [27.277, 51.7, 41.009, 58.589, 39.016, 0, 0, 0], "5499:20433": [30.008, 50.448, 43.724, 26.992, 43.717, 0, 0, 0], "5499:20521": [30.274, 52.052, 44.104, 40.748, 43.984, 0, 0, 0], "5499:20359": [29.4, 37.804, 42.408, 45.492, 43.657, 0, 0, 0], "5499:20458": [27.423, 31.442, 41.101, 41.527, 39.448, 0, 0, 0], "5499:20368": [36.088, 70.649, 55.029, 22.756, 49.719, 0, 0, 0], "5499:20398": [31.084, 31.009, 45.383, 63.727, 45.503, 0, 0, 0], "5499:20336": [39.877, 72.416, 59.504, 23.019, 55.473, 0, 0, 0], "5499:20323": [30.828, 26.37, 45.906, 47.838, 44.572, 0, 0, 0], "5499:20405": [30.003, 69.453, 45.521, 42, 42.003, 0, 0, 0], "5499:20498": [29.222, 22.84, 43.926, 24.285, 41.814, 0, 0, 0], "5499:20425": [36.138, 88.608, 55.03, 28.81, 50.197, 0, 0, 0], "5499:20436": [37.104, 75.162, 54.446, 48.292, 53.072, 0, 0, 0], "5499:20495": [30.304, 51.093, 47.628, 40.656, 40.647, 0, 0, 0], "5499:20522": [42.935, 78.986, 63.461, 51.198, 60.704, 0, 0, 0], "5499:20564": [31.32, 44.993, 45.116, 36.635, 46.47, 0, 0, 0], "5499:20320": [35.412, 72.769, 53.229, 16.478, 49.758, 0, 0, 0], "5499:20603": [31.395, 57.686, 44.103, 32.558, 47.66, 0, 0, 0], "5499:20638": [35.35, 35.8, 51.307, 34.231, 51.668, 0, 0, 0], "5499:20392": [29.986, 18.467, 43.333, 30.2, 44.372, 0, 0, 0], "5499:20607": [33.399, 50.278, 50.241, 37.136, 47.2, 0, 0, 0], "5499:20507": [33.522, 38.526, 48.514, 42.743, 49.23, 0, 0, 0], "5499:20339": [29.949, 35.358, 44.357, 40.31, 43.004, 0, 0, 0], "5499:20526": [30.081, 34.114, 45.818, 30.875, 42.032, 0, 0, 0], "5499:132878": [1.2819, 0, 1.6233, 2.5639, 2.1385, 0, 0, 0], "5499:20429": [32.885, 43.787, 47.848, 48.851, 48.393, 0, 0, 0], "5499:20415": [29.545, 37.985, 44.475, 35.431, 41.909, 0, 0, 0], "5499:20572": [31.631, 41.74, 44.243, 21.719, 48.141, 0, 0, 0], "5499:20464": [28.096, 28.193, 40.005, 35.989, 42.104, 0, 0, 0], "5499:20309": [29.316, 25.315, 43.566, 75.437, 42.352, 0, 0, 0], "5499:21548": [31.509, 47.32, 43.419, 67.983, 48.742, 0, 0, 0], "5499:20525": [30.692, 60.727, 45.019, 30.541, 44.998, 0, 0, 0], "5499:19313": [37.619, 73.94, 55.142, 49.23, 54.191, 0, 0, 0], "5499:20494": [35.824, 61.865, 49.499, 39.518, 54.953, 0, 0, 0], "5499:20558": [35.59, 81.047, 52.645, 35.474, 51.26, 0, 0, 0], "5499:20379": [31.504, 32.311, 44.49, 20.553, 47.509, 0, 0, 0], "5499:20601": [29.682, 24.076, 43.799, 49.899, 43.177, 0, 0, 0], "5499:20394": [32.437, 70.035, 48.33, 27.127, 45.949, 0, 0, 0], "5499:20555": [31.063, 32.886, 43.725, 52.08, 47.176, 0, 0, 0], "5499:20490": [33.155, 83.525, 47.317, 46.893, 49.614, 0, 0, 0], "5499:20551": [36.383, 90.139, 50.399, 79.091, 55.117, 0, 0, 0], "5499:20501": [31.299, 54.277, 49.508, 54.941, 42.261, 0, 0, 0], "5499:20567": [29.815, 40.485, 42.842, 45.409, 44.346, 0, 0, 0], "5499:20509": [28.72, 20.605, 43.606, 66.384, 40.887, 0, 0, 0], "5499:20577": [33.722, 35.003, 48.036, 35.239, 50.233, 0, 0, 0], "5499:20625": [31.951, 34.713, 47.268, 66.308, 46.079, 0, 0, 0], "5499:122813": [35.249, 47.81, 50.796, 39.047, 52.128, 0, 0, 0], "5499:20344": [40.456, 84.331, 58.714, 21.199, 58.561, 0, 0, 0], "5499:20524": [37.697, 87.789, 56.181, 34.251, 53.563, 0, 0, 0], "5499:20517": [31.649, 51.848, 44.44, 45.102, 47.906, 0, 0, 0], "5499:20611": [33.375, 52.455, 48.944, 36.174, 48.525, 0, 0, 0], "5499:17579": [31.32, 36.972, 48.499, 43.096, 43.276, 0, 0, 0], "5499:21981": [33.378, 66.232, 48.638, 39.278, 48.815, 0, 0, 0], "5499:20395": [35.912, 48.984, 51.276, 41.769, 53.147, 0, 0, 0], "5499:20443": [31.385, 52.799, 46.339, 29.475, 45.503, 0, 0, 0], "5499:20370": [41.646, 131.13, 65.054, 26.238, 55.55, 0, 0, 0], "5499:20327": [29.025, 52.035, 46.029, 52.774, 39.306, 0, 0, 0], "5499:20337": [37.419, 82.645, 58.088, 37.544, 50.616, 0, 0, 0], "5499:20536": [33.026, 43.623, 47.327, 56.661, 49.337, 0, 0, 0], "5499:20427": [29.642, 69.281, 45.56, 36.375, 41.29, 0, 0, 0], "5499:20571": [29.531, 25.618, 43.259, 41.276, 43.244, 0, 0, 0], "783:2022": [2.6171, 2.6171, 3.516, 3.9521, 3.3159, 2.6171, 19.708, 9.1334], "783:819": [7.567, 8.5623, 9.3856, 4.1955, 10.138, 7.567, 70.597, 32.429], "22059:18265": [1.2821, 2.5642, 2.0868, 1.2821, 1.6882, 1.2821, 10.257, 8.9747], "22059:18159": [1.2821, 1.2821, 1.6882, 2.5642, 2.0868, 1.2821, 10.257, 8.9747], "5499:20624": [31.851, 13.498, 48.294, 27.764, 44.873, 0, 0, 0], "5499:20535": [31.166, 25.015, 47.314, 50.724, 44.044, 0, 0, 0], "5499:20557": [31.851, 40.743, 48.074, 38.548, 44.898, 0, 0, 0], "5499:20644": [29.379, 64.299, 44.064, 44.982, 41.98, 0, 0, 0], "5499:20531": [31.608, 69.599, 46.764, 10.864, 45.688, 0, 0, 0], "5499:20388": [34.995, 54.066, 49.634, 65.652, 52.567, 0, 0, 0], "5499:20475": [33.641, 33.091, 48.702, 35.071, 49.472, 0, 0, 0], "5499:20377": [29.64, 47.507, 42.123, 60.317, 44.536, 0, 0, 0], "5499:20619": [31.225, 23.33, 45.323, 51.919, 46.055, 0, 0, 0], "5499:20529": [31.368, 49.174, 49.92, 32.845, 42.012, 0, 0, 0], "5499:20391": [30.188, 35.481, 44.154, 62.85, 43.994, 0, 0, 0], "5499:21816": [29.339, 40.234, 43.415, 47.43, 42.381, 0, 0, 0], "5499:20511": [29.303, 29.725, 43.235, 48.511, 42.804, 0, 0, 0], "5499:20317": [40.326, 95.615, 58.67, 30.394, 58.115, 0, 0, 0], "5499:20520": [31.334, 31.619, 44.089, 48.535, 47.781, 0, 0, 0], "5499:20544": [35.888, 78.868, 52.669, 48.413, 51.889, 0, 0, 0], "5499:20547": [31.51, 37.693, 44.097, 36.288, 47.996, 0, 0, 0], "5499:20617": [34.678, 67.841, 50.43, 24.406, 50.381, 0, 0, 0], "5499:20493": [27.871, 30.713, 39.91, 32.827, 41.594, 0, 0, 0], "5499:20553": [33.757, 38.606, 47.198, 20.751, 51.159, 0, 0, 0], "5499:20515": [31.062, 14.973, 46.221, 92.917, 44.826, 0, 0, 0], "5499:20469": [31.462, 31.067, 45.567, 39.956, 46.525, 0, 0, 0], "5499:20311": [31.168, 62.516, 44.957, 40.344, 46.378, 0, 0, 0], "5499:20372": [28.19, 29.783, 42.069, 45.071, 40.178, 0, 0, 0], "5499:20534": [32.936, 56.395, 49.105, 43.213, 47.42, 0, 0, 0], "5499:20445": [31.254, 39.977, 46.077, 21.985, 45.48, 0, 0, 0], "5499:20314": [29.982, 27.981, 41.439, 37.567, 46.133, 0, 0, 0], "5499:20340": [35.655, 74.23, 52.592, 45.831, 51.204, 0, 0, 0], "5499:20437": [28.332, 18.972, 41.661, 46.375, 40.997, 0, 0, 0], "5499:20312": [35.724, 59.008, 52.728, 29.837, 51.357, 0, 0, 0], "5499:21815": [35.697, 51.978, 52.273, 26.749, 51.521, 0, 0, 0], "5499:20343": [30.262, 57.185, 44.11, 33.957, 44.115, 0, 0, 0], "5499:20313": [31.571, 56.983, 47.601, 23.727, 44.737, 0, 0, 0], "5499:20516": [34.443, 63.602, 52.488, 39.082, 47.554, 0, 0, 0], "5499:20360": [31.731, 38.26, 46.833, 27.832, 45.958, 0, 0, 0], "5499:20338": [29.927, 21.028, 42.886, 30.06, 44.604, 0, 0, 0], "5499:20528": [40.521, 93.719, 61.079, 33.998, 56.348, 0, 0, 0], "5499:20604": [29.501, 22.783, 42.166, 40.504, 44.146, 0, 0, 0], "5499:20335": [30.057, 28.115, 44.864, 47.712, 42.877, 0, 0, 0], "5499:20573": [34.155, 39.912, 46.631, 34.273, 52.642, 0, 0, 0], "5499:20342": [32.972, 40.912, 47.986, 48.519, 48.462, 0, 0, 0], "5499:20387": [30.64, 22.041, 43.615, 27.098, 45.496, 0, 0, 0], "5499:20646": [31.766, 33.602, 47.709, 25.752, 44.844, 0, 0, 0], "5499:20503": [31.441, 32.542, 46.674, 44.087, 45.203, 0, 0, 0], "5499:20519": [37.821, 122.11, 56.65, 41.504, 53.445, 0, 0, 0], "5499:20406": [23.623, 32.637, 35.557, 41.645, 33.08, 0, 0, 0], "5499:20596": [33.105, 107.38, 47.354, 53.826, 48.478, 0, 0, 0], "5499:20581": [32.989, 41.834, 47.075, 36.567, 49.373, 0, 0, 0], "5499:20593": [30.874, 49.663, 44.58, 60.054, 46.011, 0, 0, 0], "5499:131879": [2.5982, 0, 3.0718, 14.277, 4.5924, 0, 0, 0], "5499:20483": [28.259, 28.673, 40.406, 47.393, 42.147, 0, 0, 0], "5499:127922": [30.859, 28.755, 45.804, 53.83, 44.722, 0, 0, 0], "21231:21833": [33.198, 21.634, 49.541, 42.133, 48.811, 31.658, 279.4, 118.9], "21231:21964": [32.373, 51.922, 47.043, 65.087, 47.735, 32.373, 324.13, 127.18], "5499:20568": [29.773, 31.082, 43.314, 62.661, 43.593, 0, 0, 0], "5499:20318": [28.027, 25.404, 40.707, 78.312, 41.445, 0, 0, 0], "21231:131746": [29.518, 36.453, 43.344, 39.581, 43.386, 5.4354, 51.627, 20.104], "21231:8346": [32.87, 80.848, 48.447, 50.566, 48.493, 32.87, 299.77, 155.39], "21231:793": [30.376, 64.387, 44.824, 44.478, 44.417, 30.376, 312.02, 126.28], "21231:22022": [29.452, 79.013, 42.665, 26.972, 43.155, 27.999, 300.81, 90.961], "5499:20599": [31.801, 25.078, 44.865, 25.209, 48.021, 0, 0, 0], "5499:20444": [35.498, 63.557, 50.57, 76.72, 52.784, 0, 0, 0], "5499:20455": [28, 26.383, 41.457, 37.116, 40.407, 0, 0, 0], "5499:20548": [29.364, 37.343, 43.161, 45.017, 42.81, 0, 0, 0], "5499:126699": [29.265, 61.485, 42.974, 24.765, 42.803, 0, 0, 0], "5499:20410": [25.788, 40.27, 37.853, 50.17, 37.808, 0, 0, 0], "5499:22313": [29.251, 28.503, 41.487, 70.218, 44.365, 0, 0, 0], "5499:20421": [28.16, 10.999, 41.844, 42.036, 40.431, 0, 0, 0], "783:9169": [1.2887, 1.2887, 1.937, 1.2887, 1.5018, 1.2887, 16.754, 3.8662], "783:4816": [2.795, 1.2887, 3.221, 2.795, 4.1689, 2.795, 33.323, 14.41], "5454:18439": [2.6307, 1.2887, 3.6829, 2.5775, 3.6757, 2.6307, 22.494, 16.913], "5454:2675": [2.6307, 1.3419, 3.6914, 5.3677, 3.6208, 2.6307, 27.596, 13.207], "5499:20446": [31.254, 50.459, 43.957, 22.402, 47.493, 0, 0, 0], "5499:20412": [35.445, 77.878, 52.498, 30.096, 50.783, 0, 0, 0], "5499:20358": [27.891, 45.335, 42.186, 13.806, 39.383, 0, 0, 0], "5499:20399": [26.381, 26.392, 38.632, 79.467, 38.622, 0, 0, 0], "5499:20348": [35.727, 62.467, 50.482, 56.885, 53.495, 0, 0, 0], "5499:20380": [27.303, 26.386, 39.904, 38.188, 40.382, 0, 0, 0], "5499:20467": [30.943, 41.094, 45.859, 43.008, 45.042, 0, 0, 0], "5499:20602": [26.074, 33.961, 37.242, 53.893, 39.359, 0, 0, 0], "5499:20480": [33.568, 71.792, 48.856, 57.165, 49.084, 0, 0, 0], "5499:20454": [27.719, 19.277, 40.543, 67.737, 40.745, 0, 0, 0], "5499:20474": [35.447, 60.047, 52.253, 25.561, 50.943, 0, 0, 0], "5499:20479": [29.165, 30.937, 43.081, 49.702, 42.55, 0, 0, 0], "5499:20354": [29.09, 25.613, 43.084, 34.336, 42.39, 0, 0, 0], "5499:20419": [28.696, 41.962, 42.399, 41.487, 42.046, 0, 0, 0], "5499:20513": [31.973, 56.245, 46.43, 37.654, 46.658, 0, 0, 0], "5499:20512": [29.169, 22.58, 43.132, 48.71, 42.455, 0, 0, 0], "5499:20570": [28.062, 33.54, 40.295, 28.211, 41.737, 0, 0, 0], "5499:20329": [30.57, 27.407, 44.606, 28.799, 44.328, 0, 0, 0], "5499:20409": [31.573, 53.589, 45.927, 44.245, 46.198, 0, 0, 0], "5499:20383": [36.546, 57.643, 52.26, 22.433, 53.655, 0, 0, 0], "5499:20545": [33.362, 36.488, 47.388, 73.852, 49.983, 0, 0, 0], "5499:20574": [27.072, 32.167, 40.334, 56.587, 39.295, 0, 0, 0], "5499:20539": [31.601, 64.587, 45.28, 30.439, 46.916, 0, 0, 0], "5499:20403": [33.619, 58.317, 50.237, 18.552, 47.75, 0, 0, 0], "5499:20595": [28.161, 30.994, 39.052, 56.057, 43.032, 0, 0, 0], "5499:20578": [29.967, 42.446, 43.081, 48.351, 44.251, 0, 0, 0], "5499:20352": [32.129, 60.511, 47.353, 38.646, 46.287, 0, 0, 0], "5499:20463": [33.043, 78.4, 50.74, 31.691, 45.941, 0, 0, 0], "5499:20389": [29.509, 58.638, 43.015, 33.016, 43.473, 0, 0, 0], "5499:20333": [29.14, 30.578, 40.545, 75.8, 44.961, 0, 0, 0], "5499:20367": [31.42, 49.223, 47.536, 47.437, 44.397, 0, 0, 0], "5499:20569": [32.754, 15.741, 48.672, 119.6, 47.393, 0, 0, 0], "5499:20583": [27.95, 59.831, 41.407, 46.887, 40.509, 0, 0, 0], "5499:21654": [29.633, 35.694, 43.326, 39.531, 43.383, 0, 0, 0], "5499:20476": [27.808, 50.877, 40.598, 32.52, 40.872, 0, 0, 0], "5499:20351": [33.471, 45.868, 48.702, 39.958, 48.944, 0, 0, 0], "5499:20497": [29.416, 30.745, 43.976, 29.664, 42.172, 0, 0, 0], "5499:20532": [31.516, 43.728, 44.802, 39.32, 47.152, 0, 0, 0], "5499:20616": [31.705, 38.904, 46.559, 46.716, 46.04, 0, 0, 0], "5499:20365": [29.574, 21.687, 41.284, 47.656, 45.208, 0, 0, 0], "5499:20640": [28.199, 26.652, 40.497, 63.316, 41.732, 0, 0, 0], "5499:20589": [30.62, 40.374, 44.348, 45.272, 45.403, 0, 0, 0], "5499:20566": [31.497, 45.458, 44.325, 52.333, 47.725, 0, 0, 0], "5499:20592": [30.807, 23.67, 44.859, 40.202, 45.403, 0, 0, 0], "5499:20496": [28.655, 12.849, 41.965, 56.348, 41.289, 0, 0, 0], "5499:20432": [31.11, 43.497, 45.391, 48.159, 45.766, 0, 0, 0], "5499:20334": [39.125, 107.48, 60.796, 29.18, 52.385, 0, 0, 0], "5499:20439": [33.864, 91.302, 47.415, 45.921, 51.21, 0, 0, 0], "5499:20621": [35.352, 43.303, 53.967, 40.312, 48.91, 0, 0, 0], "5499:20591": [29.458, 42.454, 43.367, 19.448, 42.768, 0, 0, 0], "5499:20477": [31.947, 52.043, 48.037, 55.528, 45.078, 0, 0, 0], "5499:131718": [1.2891, 0, 1.4498, 3.8672, 2.2476, 0, 0, 0], "5499:20628": [34.929, 77.188, 53.352, 32.788, 48.511, 0, 0, 0], "5499:18357": [31.323, 50.077, 45.584, 40.632, 46.007, 0, 0, 0], "5499:20582": [29.756, 22.668, 41.982, 47.186, 45.029, 0, 0, 0], "5499:21101": [34.66, 57.012, 49.193, 31.466, 51.188, 0, 0, 0], "5499:20325": [29.828, 11.389, 43.452, 28.107, 43.8, 0, 0, 0], "5499:20411": [32.024, 50.384, 46.187, 37.688, 47.297, 0, 0, 0], "5499:20488": [28.118, 15.736, 41.781, 55.108, 40.323, 0, 0, 0], "5499:20505": [31.851, 53.323, 45.027, 39.744, 46.853, 0, 0, 0], "5499:20400": [27.357, 17.999, 41.596, 47.252, 38.877, 0, 0, 0], "5499:20424": [36.996, 79.671, 54.624, 21.305, 52.47, 0, 0, 0], "5499:20492": [28.178, 45.884, 43.48, 30.097, 38.881, 0, 0, 0], "5499:20374": [27.992, 36.841, 40.838, 39.481, 41.175, 0, 0, 0], "5499:20453": [30.698, 42.232, 46.37, 33.699, 43.738, 0, 0, 0], "5499:20434": [27.85, 35.011, 40.47, 69.812, 41.185, 0, 0, 0], "5499:20642": [29.899, 41.371, 42.198, 25.267, 45.106, 0, 0, 0], "5499:20575": [25.037, 23.768, 36.167, 45.193, 36.715, 0, 0, 0], "5499:20382": [33.186, 35.579, 49.666, 23.017, 46.796, 0, 0, 0], "5499:20414": [35.846, 49.452, 53.572, 43.737, 50.547, 0, 0, 0], "5499:20369": [28.427, 36.319, 41.994, 36.157, 40.858, 0, 0, 0], "5499:20554": [30.08, 38.41, 39.794, 55.09, 47.954, 0, 0, 0], "5499:18834": [29.638, 30.813, 44.499, 53.307, 42.271, 0, 0, 0], "5499:20639": [29.356, 36.579, 39.673, 65.133, 46.333, 0, 0, 0], "5499:126595": [29.393, 30.564, 43.857, 32.824, 42.138, 0, 0, 0], "5499:21555": [30.598, 44.597, 44.583, 40.447, 44.416, 0, 0, 0], "5499:20618": [29.273, 35.661, 43.48, 72.933, 42.254, 0, 0, 0], "5499:20565": [31.392, 56.518, 45.546, 53.032, 46.059, 0, 0, 0], "5499:20542": [29.327, 46.089, 43.769, 39.523, 42.088, 0, 0, 0], "5499:20620": [28.279, 31.201, 41.926, 36.658, 40.45, 0, 0, 0], "5499:20466": [31.413, 39.418, 45.353, 57.333, 46.443, 0, 0, 0], "5499:20500": [29.969, 21.343, 43.768, 66.159, 43.65, 0, 0, 0], "5499:20627": [29.205, 36.222, 42.711, 37.703, 42.904, 0, 0, 0], "5499:20559": [30.717, 70.614, 44.39, 34.971, 45.698, 0, 0, 0], "5499:20634": [29.576, 61.295, 43.943, 24.831, 42.533, 0, 0, 0], "5499:132486": [1.2894, 0, 1.4883, 7.7362, 2.2589, 0, 0, 0], "5499:126601": [37.484, 26.248, 53.149, 33.311, 55.844, 0, 0, 0], "5499:20386": [35.348, 53.033, 48.703, 55.033, 54.301, 0, 0, 0], "5499:20324": [35.576, 61.839, 53.177, 26.291, 50.386, 0, 0, 0], "5499:20523": [27.241, 33.031, 39.626, 32.629, 40.34, 0, 0, 0], "5499:20310": [34.11, 61.211, 49.188, 32.246, 50.164, 0, 0, 0], "5499:20518": [28.375, 29.626, 40.847, 38.115, 41.889, 0, 0, 0], "5499:20504": [32.894, 60.142, 46.964, 49.378, 48.402, 0, 0, 0], "5499:20499": [29.511, 48.71, 44.426, 42.139, 41.933, 0, 0, 0], "783:17": [2.6323, 0, 3.4906, 1.3427, 3.3617, 2.6323, 30.244, 11.712], "783:874": [5.7088, 2.8499, 7.3071, 3.0765, 7.4814, 5.7088, 50.273, 28.54], "5454:6086": [2.6323, 2.6323, 3.6221, 7.7372, 3.6173, 2.6323, 27.452, 14.664], "5499:20442": [34.54, 68.287, 47.603, 44.08, 52.639, 0, 0, 0], "5499:20363": [31.152, 55.719, 48.658, 39.268, 42.572, 0, 0, 0], "5499:20381": [26.807, 16.628, 39.936, 52.925, 38.285, 0, 0, 0], "5499:20586": [33.238, 19.167, 46.453, 69.401, 50.766, 0, 0, 0], "5499:20530": [28.408, 45.567, 44.773, 26.659, 37.826, 0, 0, 0], "5499:20540": [36.706, 69.765, 55.353, 25.351, 50.972, 0, 0, 0], "5499:20563": [32.607, 47.028, 46.825, 40.143, 48.575, 0, 0, 0], "5499:20590": [29.331, 37.874, 43.304, 61.618, 42.802, 0, 0, 0], "5499:20533": [30.101, 18.955, 43.868, 52.233, 43.757, 0, 0, 0], "5499:20538": [29.221, 33.671, 42.995, 43.66, 42.682, 0, 0, 0], "5499:20641": [39.794, 100.89, 61.436, 38.154, 54.187, 0, 0, 0], "5499:20459": [36.828, 55.26, 51.839, 44.417, 54.902, 0, 0, 0], "3956:115": [2.7305, 2.5887, 5.12, 2.8723, 3.1213, 2.7305, 39.078, 6.7554], "3956:3258": [1.2943, 0, 1.5963, 2.5887, 2.2963, 1.2943, 10.355, 3.883], "3956:2925": [2.7484, 2.7484, 5.1382, 2.9078, 3.1515, 2.7484, 20.693, 10.834], "21231:130899": [32.428, 42.088, 48.126, 42.303, 47.341, 30.409, 230.7, 101.49], "21231:21827": [32.363, 45.677, 47.578, 58.555, 47.599, 29.803, 301.43, 95.836], "21231:8363": [32.432, 44.75, 47.774, 49.981, 47.415, 32.432, 314.77, 137.03], "21231:21965": [30.38, 21.895, 45.017, 73.241, 44.665, 28.474, 304.78, 114.54], "21231:929": [33.339, 85.975, 48.946, 21.982, 49.903, 30.881, 311.26, 118.75], "21231:21446": [29.705, 37.083, 43.707, 57.101, 43.644, 27.344, 255.39, 85.437], "3946:432": [30.886, 73.339, 46.343, 37.17, 44.73, 30.886, 320.45, 128.84], "3946:132334": [30.967, 41.705, 44.933, 70.569, 46.51, 30.967, 271.09, 129.14], "3921:20983": [36.51, 44.07, 50.433, 65.939, 49.545, 36.51, 349.99, 209.7], "3921:4438": [37.057, 68.768, 50.247, 11.154, 50.844, 37.057, 314.25, 214.16], "3956:4007": [2.7324, 5.3228, 3.8418, 0, 4.2729, 2.7324, 30.766, 5.4648], "3956:4055": [1.2952, 0, 1.5098, 3.8856, 2.2817, 1.2952, 7.7712, 2.5904], "3914:380": [51.568, 78.002, 74.161, 56.184, 74.757, 51.568, 564.29, 259.37], "3914:365": [51.156, 64.861, 73.267, 75.514, 74.347, 51.156, 566.73, 225.5], "3956:109": [2.8536, 9.8562, 5.2733, 1.2954, 3.1957, 2.8536, 16.333, 8.8237], "5499:20631": [27.298, 16.728, 38.087, 84.469, 42.247, 0, 0, 0], "3914:358": [51.127, 85.674, 73.505, 91.222, 74.056, 51.127, 557.68, 161.24], "3914:394": [51.161, 66.442, 73.397, 93.709, 74.273, 51.161, 607.73, 203.25], "3915:340": [43.248, 53.899, 60.95, 35.452, 61.969, 43.248, 444.03, 227.09], "3915:375": [44.908, 73.106, 62.881, 51.976, 64.438, 44.908, 481.03, 160.75], "3915:311": [48.373, 70.855, 68.39, 53.474, 68.717, 48.373, 565.07, 239.81], "3915:390": [47.429, 86.919, 66.625, 58.328, 67.854, 47.429, 521.43, 139.81], "3915:338": [46.888, 83.884, 66.98, 57.191, 66.389, 46.888, 492.07, 160.75], "3915:301": [41.762, 87.595, 59.221, 53.627, 59.967, 41.762, 424.5, 154.04], "3916:635": [46.19, 67.859, 63.449, 48.383, 62.277, 46.19, 381.33, 227.44], "3916:303": [46.201, 59.29, 63.572, 77.735, 62.104, 46.201, 458.44, 165.51], "3916:332": [46.543, 59.279, 63, 64.187, 64.213, 46.543, 462.43, 181.39], "3916:348": [47.785, 70.056, 66.048, 57.736, 64.572, 47.785, 447.06, 165.89], "3914:333": [51.216, 41.571, 74.414, 101.62, 73.231, 51.216, 581.13, 153.48], "3914:391": [51.215, 75.1, 74.206, 74.251, 73.642, 51.215, 616.84, 253.75], "3914:372": [51.15, 51.8, 73.495, 74.253, 74.314, 51.15, 575.53, 213.24], "3914:374": [51.16, 50.775, 74.19, 79.788, 73.529, 51.16, 543.98, 174.46], "3914:369": [51.197, 106.52, 74.243, 54.849, 73.612, 51.197, 517.1, 154.99], "3914:314": [51.237, 43.863, 73.654, 84.407, 74.459, 51.237, 524.43, 229.74], "3914:381": [51.175, 100.85, 74.295, 63.594, 73.537, 51.175, 475.74, 202.95], "3914:383": [51.17, 69.57, 74.133, 54.092, 73.492, 51.17, 570.09, 222.98], "3914:385": [51.583, 61.44, 74.081, 73.182, 74.739, 51.583, 505.41, 218.8], "3914:334": [51.157, 70.461, 73.549, 60.72, 74.74, 51.157, 542.62, 185.5], "3914:336": [51.163, 72.197, 73.466, 54.83, 74.325, 51.163, 511.8, 209.27], "3914:318": [51.15, 88.619, 74.365, 71.566, 73.175, 51.15, 517.3, 196.21], "3915:397": [47.784, 62.561, 68.43, 87.06, 67.361, 47.784, 598.47, 261.83], "3915:3129": [44.956, 42.217, 64.23, 97.47, 63.829, 44.956, 456.36, 199.63], "3915:346": [45.171, 42.447, 64.986, 76.4, 63.506, 45.171, 573.84, 163.52], "3915:344": [44.609, 70.452, 63.218, 71.582, 63.646, 44.609, 500.55, 165.11], "3915:387": [44.663, 53.59, 64.064, 36.406, 63.364, 44.663, 535.42, 179.99], "3915:342": [47.393, 55.964, 67.373, 69.111, 67.066, 47.393, 447.78, 190.9], "3915:2567": [43.303, 58.173, 61.832, 81.764, 61.413, 43.303, 394.46, 165.15], "3915:285": [42.922, 38.121, 60.599, 51.621, 61.704, 42.922, 428.41, 183.47], "3915:351": [41.342, 54.23, 58.889, 60.772, 58.999, 41.342, 472.68, 131.84], "3915:350": [46.886, 48.785, 67.143, 62.443, 65.897, 46.886, 468.04, 239.74], "3915:335": [44.384, 79.107, 63.181, 43.771, 63.068, 44.384, 445.88, 173.46], "3915:3802": [44.494, 34.757, 63.795, 84.019, 63.205, 44.494, 489.63, 177.13], "3915:309": [45.097, 60.629, 64.64, 48.577, 63.581, 45.097, 460.59, 183.26], "3915:399": [47.098, 73.958, 66.956, 53.928, 66.79, 47.098, 524.97, 188.12], "3915:304": [42.522, 46.439, 60.658, 71.367, 60.245, 42.522, 418.33, 160.1], "3915:279": [45.214, 56.785, 63.711, 63.86, 64.892, 45.214, 514.52, 197.73], "3915:307": [43.296, 54.852, 61.608, 63.212, 61.847, 43.296, 507.65, 175.21], "3915:400": [43.564, 78.704, 61.728, 34.617, 62.346, 43.564, 448.87, 126.12], "3916:2731": [46.203, 72.474, 63.703, 63.922, 62.255, 46.203, 439.82, 192.52], "3916:339": [44.221, 46.318, 60.477, 56.753, 60.186, 44.221, 422.6, 155.95], "3916:280": [44.938, 73.476, 60.876, 53.948, 61.639, 44.938, 481.34, 187.13], "3916:4703": [46.255, 66.545, 62.518, 46.732, 63.654, 46.255, 546.03, 173.28], "3916:320": [46.199, 65.564, 62.317, 80.447, 63.499, 46.199, 463.94, 197.11], "3916:402": [41.095, 58.5, 55.256, 79.893, 56.678, 41.095, 358.62, 181.7], "3916:343": [46.19, 83.834, 62.234, 51.768, 63.62, 46.19, 427.01, 202.13], "3916:3891": [46.218, 59.301, 62.173, 46.463, 63.67, 46.218, 501.93, 184.09], "3916:2594": [42.53, 44.916, 58.407, 73.836, 57.527, 42.53, 407.36, 195.77], "3916:396": [46.173, 65.682, 63.647, 70.262, 62.267, 46.173, 410.72, 175.21], "3916:389": [43.297, 67.094, 58.823, 62.246, 58.928, 43.297, 445.66, 173.26], "3916:401": [44.784, 75.226, 61.201, 47.654, 61.081, 44.784, 520.31, 183.14], "3916:386": [46.199, 82.086, 63.46, 56.933, 62.226, 46.199, 546.38, 209.63], "3916:324": [43.294, 39.329, 59.014, 35.657, 58.943, 43.294, 418.22, 162.55], "3916:353": [44.314, 35.446, 60.483, 51.766, 60.379, 44.314, 482.74, 154.75], "3916:341": [43.295, 32.445, 59.001, 58.521, 58.565, 43.295, 482.77, 138.06], "3916:345": [46.255, 72.716, 62.08, 54.416, 63.561, 46.255, 500.79, 192.55], "3916:302": [46.202, 51.741, 62.173, 80.503, 63.424, 46.202, 437.39, 198.92], "3916:315": [46.461, 78.148, 63.63, 79.235, 62.365, 46.461, 503.23, 176.6], "3916:308": [43.293, 37.728, 58.775, 66.056, 58.685, 43.293, 380.18, 181.84], "3921:20179": [37.039, 47.07, 51.168, 59.575, 49.646, 37.039, 361.93, 210.92], "3921:5404": [36.585, 31.582, 50.092, 81.403, 49.862, 36.585, 370.42, 239.79], "3946:6870": [30.904, 44.124, 45.807, 30.494, 45.84, 30.904, 303.21, 143.32], "3946:997": [31.085, 59.466, 46.118, 23.512, 45.955, 31.085, 306.7, 128.51], "3946:7648": [30.882, 29.193, 46.433, 42.482, 44.8, 30.882, 239.05, 135.45], "3946:7656": [30.93, 44.278, 45.211, 48.256, 46.276, 30.93, 315.57, 121.38], "5499:20597": [25.139, 15.758, 38.247, 238.35, 35.061, 0, 0, 0], "21231:18459": [32.508, 28.411, 48, 48.097, 47.834, 30.634, 313.65, 109.15], "21231:21829": [29.472, 37.987, 43.241, 62.381, 43.242, 26.794, 281.72, 100.99], "3956:118": [2.7465, 4.191, 5.125, 1.4445, 3.0474, 2.7465, 23.559, 5.3505], "3956:3952": [1.302, 0, 1.4809, 1.302, 2.4076, 1.302, 9.114, 3.906], "3914:398": [51.126, 79.956, 73.362, 67.13, 74.24, 51.126, 487.22, 249.58], "3914:392": [51.16, 91.058, 74.183, 66.454, 73.411, 51.16, 493.13, 217.86], "5330:256": [2.8395, 5.2083, 3.5101, 4.6122, 5.5144, 1.3021, 13.021, 3.9062], "3921:3842": [36.622, 51.529, 50.285, 58.2, 49.83, 36.622, 356.84, 194.64], "3921:131858": [36.687, 44.676, 50.427, 66.264, 49.746, 36.687, 366.25, 215.35], "3921:92": [36.612, 46.373, 49.809, 50.151, 50.23, 36.612, 418.36, 219.41], "3921:3747": [37.056, 45.526, 50.307, 35.08, 50.587, 37.056, 331.95, 206.31], "740:96": [32.42, 53.016, 48.019, 47.805, 48.099, 32.42, 297.61, 177.67], "740:2922": [32.668, 16.724, 49.249, 51.009, 47.954, 32.668, 300.83, 211.99], "21231:2276": [33.287, 66.294, 49.535, 42.063, 48.792, 31.348, 316.66, 123.46], "21231:22028": [33.016, 54.63, 48.312, 68.502, 48.99, 33.016, 353.81, 142.05], "21231:817": [32.867, 68.304, 48.507, 35.74, 48.365, 31.077, 367.09, 142], "21231:13033": [32.421, 27.285, 47.354, 65.872, 48.176, 30.917, 372.72, 158.93], "5499:19286": [30.443, 39.223, 44.38, 32.984, 44.178, 0, 0, 0], "3946:20070": [30.982, 21.576, 45.852, 56.214, 45.755, 30.982, 256.37, 124.29], "3946:9078": [30.936, 26.206, 45.306, 52.536, 46.165, 30.936, 276.8, 164.9], "3946:996": [30.977, 33.472, 46.811, 50.389, 44.779, 30.977, 299.03, 166.39], "3946:436": [30.968, 74.079, 44.727, 28.431, 46.655, 30.968, 343.37, 125.75], "3956:17530": [2.7472, 5.3526, 3.9395, 5.4944, 4.1531, 2.7472, 31.38, 6.6553], "3956:2573": [1.3027, 2.6054, 1.4357, 3.9081, 2.3729, 1.3027, 16.935, 5.2108], "3956:239": [2.7401, 1.3029, 5.1756, 1.4372, 3.0304, 2.7401, 32.115, 5.4801], "3956:3988": [1.3029, 0, 1.4703, 1.3029, 2.4125, 1.3029, 9.12, 2.6057], "740:243": [32.547, 65.376, 48.721, 41.908, 48.196, 32.547, 232.2, 173.15], "740:101": [33.234, 39.623, 49.641, 61.28, 48.899, 33.234, 410, 155.99], "3921:84": [37.052, 39.322, 49.936, 23.966, 51.029, 37.052, 355.58, 211.11], "3921:95": [36.633, 63.031, 49.655, 51.786, 50.282, 36.633, 373.37, 223.98], "5499:20451": [29.784, 35.471, 44.649, 34.62, 42.713, 0, 0, 0], "23633:131450": [27.527, 42.003, 39.028, 25.033, 38.711, 27.527, 230.1, 74.929], "23633:131454": [24.769, 40.029, 34.882, 15.701, 35.431, 24.769, 249.5, 63.827], "23633:131451": [25.894, 45.282, 35.879, 23.666, 37.225, 25.894, 221.11, 50.008], "23633:131452": [25.149, 23.806, 35.782, 52.026, 35.237, 25.149, 219.28, 82.95], "5499:20450": [33.537, 53.01, 50.894, 29.979, 47.075, 0, 0, 0], "23633:131449": [24.992, 11.638, 35.529, 45.895, 35.253, 24.992, 236.1, 61.897], "23633:131453": [27.711, 55.558, 38.53, 35.562, 39.41, 27.711, 271.39, 58.62], "5499:17590": [36.495, 64.469, 54.241, 26.723, 51.731, 0, 0, 0], "5499:132485": [1.3044, 0, 1.5854, 3.9131, 2.3033, 0, 0, 0], "23633:131447": [25.298, 25.745, 35.571, 33.96, 35.887, 25.298, 189.22, 68.728], "23633:131455": [25.744, 21.756, 37.297, 33.973, 35.343, 25.744, 209.49, 94.815], "19945:21978": [21.911, 14.496, 34.972, 48.654, 34.496, 0, 0, 0], "19945:20796": [21.822, 65.466, 34.535, 19.346, 34.688, 0, 0, 0], "3914:395": [51.148, 56.163, 74.391, 90.305, 73.256, 51.148, 505.6, 284.38], "3914:376": [51.17, 83.213, 74.379, 72.271, 73.565, 51.17, 559.01, 253.7], "5330:262": [4.8733, 14.461, 8.2388, 6.7015, 7.2136, 1.3084, 14.393, 3.9253], "5330:258": [7.4835, 12.585, 11.876, 9.8515, 11.832, 3.9115, 37.807, 10.44], "5330:247": [1.3084, 0, 1.6104, 1.3084, 2.5777, 1.3084, 11.776, 5.2338], "5329:359": [1.3088, 3.9263, 2.1274, 0, 1.6009, 1.3088, 7.8525, 5.235], "5329:382": [1.3088, 0, 1.6009, 3.9263, 2.1274, 1.3088, 7.8525, 5.235], "19945:21977": [21.909, 22.148, 34.998, 38.986, 34.371, 0, 0, 0], "19945:20798": [21.901, 23.06, 34.576, 62.42, 34.652, 0, 0, 0], "19945:20114": [21.912, 50.844, 34.276, 12.407, 34.941, 0, 0, 0], "19945:131428": [21.838, 34.288, 34.408, 37.539, 34.63, 0, 0, 0], "19945:20800": [21.927, 35.619, 34.984, 46.88, 34.562, 0, 0, 0], "19945:20984": [21.821, 22.493, 34.658, 42.277, 34.369, 0, 0, 0], "19945:20797": [21.896, 42.492, 34.697, 32.964, 34.564, 0, 0, 0], "19945:20802": [21.818, 48.873, 33.932, 18.305, 34.763, 0, 0, 0], "740:87": [32.486, 46.831, 47.879, 74.567, 48.146, 32.486, 412.9, 153.91], "740:102": [32.528, 57.672, 47.808, 37.711, 48.404, 32.528, 366.57, 201.8], "3914:379": [51.209, 75.534, 74.322, 93.859, 73.286, 51.209, 493.4, 216.46], "3914:371": [51.143, 96.259, 73.404, 57.867, 74.131, 51.143, 547.2, 175.1], "5330:257": [7.4813, 20.998, 12.757, 3.9121, 10.972, 3.9121, 40.43, 9.1333], "3921:3752": [37.019, 50.893, 49.841, 35.769, 50.949, 37.019, 364.56, 202.89], "3921:245": [37.067, 39.397, 50.796, 46.09, 50.085, 37.067, 328.3, 210.54], "5499:20375": [27.635, 24.513, 40.856, 39.921, 40.15, 0, 0, 0], "3956:4057": [1.3094, 5.2375, 2.407, 1.3094, 1.4386, 1.3094, 7.8563, 6.5469], "3956:3975": [1.3094, 1.3094, 1.4386, 5.2375, 2.407, 1.3094, 7.8563, 6.5469], "3946:7914": [31.01, 61.851, 46.272, 48.168, 45.2, 31.01, 300, 119.51], "3946:995": [30.994, 41.934, 44.63, 27.075, 46.651, 30.994, 296.93, 167.2], "5499:20331": [32.418, 75.716, 50.273, 20.043, 44.269, 0, 0, 0], "5499:20341": [29.397, 23.165, 44.319, 46.212, 42.075, 0, 0, 0], "5499:20322": [27.992, 51.945, 42.044, 21.044, 40.133, 0, 0, 0], "22057:22279": [1.3095, 2.6189, 2.1271, 3.9284, 1.6117, 1.3095, 11.785, 10.476], "22057:21964": [1.3095, 3.9284, 1.6117, 2.6189, 2.1271, 1.3095, 11.785, 10.476], "3956:3263": [5.2983, 6.7953, 8.2555, 3.7412, 7.6523, 5.2983, 55.223, 7.4824], "740:88": [32.467, 35.382, 48.019, 30.018, 48.614, 32.467, 355.72, 203.14], "740:1538": [32.918, 41.724, 48.679, 59.839, 48.853, 32.918, 285.33, 150.27], "3921:12597": [36.641, 54.683, 51.203, 49.929, 48.509, 36.641, 344.92, 218.2], "3921:8447": [36.586, 76.559, 49.713, 62.152, 49.87, 36.586, 362.48, 233.09], "3921:9812": [36.569, 57.525, 49.685, 39.179, 50.122, 36.569, 314.56, 234.63], "3921:17534": [36.516, 40.299, 49.661, 67.015, 50.194, 36.516, 361.6, 240.25], "5499:20364": [29.784, 29.817, 41.237, 36.599, 45.924, 0, 0, 0], "5499:20486": [27.848, 30.264, 41.559, 38.881, 40.253, 0, 0, 0], "5499:20413": [28.264, 34.12, 40.776, 19.366, 41.982, 0, 0, 0], "5499:20600": [30.731, 30.258, 45.608, 31.174, 43.889, 0, 0, 0], "5499:20584": [29.701, 30.949, 43.858, 31.1, 43.343, 0, 0, 0], "5499:20418": [29.41, 29.716, 43.417, 39.829, 42.977, 0, 0, 0], "5499:132551": [1.3097, 0, 1.5364, 2.6194, 2.3136, 0, 0, 0], "5499:21102": [25.731, 16.263, 36.575, 38.457, 39.194, 0, 0, 0], "5499:20397": [29.783, 14.796, 42.476, 82.035, 44.805, 0, 0, 0], "5499:20384": [27.906, 25.372, 42.704, 62.415, 39.288, 0, 0, 0], "5499:20330": [30.184, 23.818, 42.965, 75.999, 45.368, 0, 0, 0], "5499:130895": [29.654, 29.991, 43.861, 52.204, 43.112, 0, 0, 0], "5499:20626": [24.602, 25.424, 35.552, 53.745, 36.669, 0, 0, 0], "5499:20489": [27.702, 24.838, 40.439, 38.727, 40.913, 0, 0, 0], "5499:21556": [27.597, 13.449, 39.802, 102.79, 41.398, 0, 0, 0], "5499:20456": [28.373, 32.029, 40.087, 42.838, 42.9, 0, 0, 0], "5499:20345": [29.469, 31.594, 44.115, 22.321, 42.552, 0, 0, 0], "5499:130916": [1.31, 0, 1.548, 14.41, 2.3496, 0, 0, 0], "5499:20417": [26.39, 24.612, 39.976, 51.717, 37.362, 0, 0, 0], "3946:132335": [30.924, 73.761, 46.051, 35.832, 45.279, 30.924, 293.52, 177.45], "3946:19267": [30.907, 25.905, 45.629, 47.358, 45.727, 30.907, 258.82, 102.49], "3946:1895": [31.098, 81.249, 46.472, 34.83, 45.319, 31.098, 282.3, 149.16], "3946:20729": [30.979, 7.2791, 45.767, 79.148, 45.812, 30.979, 277.02, 99.792], "8357:175": [1.3103, 1.3103, 2.1461, 0, 1.6046, 1.3103, 10.482, 9.1718], "8357:160": [1.3103, 0, 1.6046, 1.3103, 2.1461, 1.3103, 10.482, 9.1718], "3956:112": [1.3104, 0, 2.5531, 2.6208, 1.4297, 1.3104, 13.104, 5.2416], "3956:3991": [2.7633, 5.5265, 3.0042, 7.2643, 5.2917, 2.7633, 20.368, 9.6002], "3921:98": [36.618, 54.266, 49.378, 57.867, 50.665, 36.618, 336.6, 218.18], "3921:2737": [36.563, 45.933, 49.402, 52.614, 50.067, 36.563, 388.85, 195.35], "5499:20396": [37.46, 78.507, 54.802, 38.851, 53.97, 0, 0, 0], "5499:20402": [30.246, 28.566, 45.347, 39.254, 43.134, 0, 0, 0], "5499:20472": [30.201, 39.402, 44.294, 33.196, 43.988, 0, 0, 0], "5499:20408": [29.557, 34.375, 42.973, 49.974, 43.832, 0, 0, 0], "5499:20355": [29.569, 21.854, 43.208, 17.114, 42.599, 0, 0, 0], "5499:20315": [28.036, 77.722, 39.898, 15.287, 42.474, 0, 0, 0], "5499:20632": [31.069, 77.25, 45.021, 27.747, 46.279, 0, 0, 0], "5499:131276": [1.3116, 0, 1.5962, 9.1811, 2.3199, 0, 0, 0], "5499:20350": [29.916, 13.156, 43.749, 43.264, 43.779, 0, 0, 0], "5499:20510": [33.319, 43.263, 49.121, 39.572, 48.45, 0, 0, 0], "5499:131242": [6.5213, 0, 7.5261, 51.123, 11.675, 0, 0, 0], "5499:20622": [34.353, 41.763, 52.086, 36.436, 47.748, 0, 0, 0], "5499:20546": [31.709, 54.774, 47.281, 51.397, 45.56, 0, 0, 0], "5499:132488": [2.7316, 0, 3.1082, 6.6673, 5.1912, 0, 0, 0], "5499:20319": [31.298, 51.041, 46.313, 54.967, 45.471, 0, 0, 0], "5499:20606": [30.049, 40.48, 42.916, 29.246, 45.091, 0, 0, 0], "22057:131748": [1.317, 1.317, 2.1774, 2.6339, 1.6866, 1.317, 15.804, 2.6339], "22057:8346": [1.317, 2.6339, 1.6866, 1.317, 2.1774, 1.317, 15.804, 2.6339], "22057:21831": [1.317, 0, 2.1504, 6.5852, 1.7167, 0, 0, 0], "22057:22022": [1.317, 6.5852, 1.7167, 0, 2.1504, 0, 0, 0], "22057:130901": [1.317, 0, 2.0844, 2.6341, 1.8661, 1.317, 1.317, 1.317], "22057:21965": [1.317, 2.6341, 1.8661, 0, 2.0844, 1.317, 1.317, 1.317], "3956:3997": [3.777, 6.4113, 5.3346, 4.9198, 5.8188, 3.777, 33.993, 10.014], "3956:3337": [1.3171, 0, 1.4647, 3.9514, 2.5107, 1.3171, 11.854, 2.6343], "3921:3788": [36.636, 37.068, 50.179, 38.281, 49.821, 36.636, 333.99, 223.19], "3921:11487": [36.588, 32.782, 49.972, 33.618, 50.146, 36.588, 351.37, 201.41], "22057:21830": [1.3176, 0, 2.0226, 2.6352, 1.8882, 1.3176, 6.588, 0], "22057:21827": [1.3176, 2.6352, 1.8882, 0, 2.0226, 1.3176, 6.588, 0], "22057:21834": [1.3176, 0, 1.9641, 2.6352, 1.9099, 1.3176, 13.176, 0], "22057:929": [1.3176, 2.6352, 1.9099, 0, 1.9641, 1.3176, 13.176, 0], "3946:11429": [30.961, 40.551, 45.784, 71.807, 45.459, 30.961, 308.74, 143.84], "3946:789": [31.043, 49.792, 45.218, 45.489, 46.452, 31.043, 294.79, 125.03], "3956:4050": [5.1998, 10.4, 6.8274, 0, 8.6896, 5.1998, 73.317, 18.117], "3956:2734": [1.3178, 0, 1.4354, 2.6357, 2.5443, 1.3178, 7.9071, 7.9071], "740:90": [32.579, 36.364, 48.58, 55.167, 48.069, 32.579, 366.98, 151.28], "740:3751": [32.544, 29.45, 47.929, 50.811, 48.468, 32.544, 290.57, 151.79], "3914:347": [51.185, 95.772, 73.313, 98.352, 74.472, 51.185, 615.59, 204.18], "3914:352": [51.143, 58.959, 74.155, 54.639, 73.344, 51.143, 470.18, 150.66], "3956:2923": [2.7709, 9.9003, 5.2848, 2.9057, 2.9774, 2.7709, 20.444, 6.9946], "3956:113": [1.318, 0, 1.4029, 2.636, 2.5462, 1.318, 13.18, 2.636], "3921:6832": [36.595, 64.957, 50.261, 44.807, 49.273, 36.595, 348.95, 211.78], "3921:7320": [36.64, 46.861, 49.27, 52.332, 50.42, 36.64, 374.79, 221.46], "5499:20452": [29.739, 48.286, 43.748, 29.888, 43.59, 0, 0, 0], "22057:22024": [1.3247, 1.3247, 1.9184, 0, 1.9486, 1.3247, 18.546, 5.2987], "22057:8363": [1.3247, 0, 1.9486, 1.3247, 1.9184, 1.3247, 18.546, 5.2987], "22057:22023": [1.3247, 0, 1.9021, 3.974, 1.8953, 1.3247, 10.597, 5.2987], "22057:2276": [1.3247, 3.974, 1.8953, 0, 1.9021, 1.3247, 10.597, 5.2987], "22057:21966": [1.3247, 2.6494, 1.8513, 0, 1.9508, 1.3247, 13.247, 6.6234], "22057:21829": [1.3247, 0, 1.9508, 2.6494, 1.8513, 1.3247, 13.247, 6.6234], "22057:131746": [1.3252, 1.3252, 1.8728, 5.3009, 1.901, 1.3252, 14.578, 5.3009], "22057:817": [1.3252, 5.3009, 1.901, 1.3252, 1.8728, 1.3252, 14.578, 5.3009], "22057:21446": [1.3252, 1.3252, 1.8588, 3.9757, 1.9872, 1.3252, 6.6262, 5.3009], "22057:130899": [1.3252, 3.9757, 1.9872, 1.3252, 1.8588, 1.3252, 6.6262, 5.3009], "18481:353": [5.2374, 3.9122, 9.6133, 11.8, 8.5124, 5.2374, 39.848, 7.9268], "18481:18774": [5.2246, 9.4698, 7.2435, 19.734, 10.776, 5.2246, 58.924, 12.281], "18481:400": [5.6154, 21.595, 10.227, 6.5071, 9.258, 5.6154, 66.518, 6.9407], "18481:18776": [5.6461, 8.2965, 8.1571, 16.593, 11.712, 5.6461, 76.71, 13.627], "18481:350": [7.6322, 13.149, 14.48, 13.111, 12.811, 7.6322, 97.185, 18.131], "18481:20075": [4.9335, 8.2448, 7.262, 16.423, 9.7026, 4.9335, 55.824, 17.447], "18481:280": [6.2234, 17.985, 13.147, 19.355, 9.032, 6.2234, 52.158, 15.335], "18481:19299": [7.6136, 11.157, 11.167, 18.405, 15.834, 7.6136, 98.183, 22.841], "19874:510": [2.7138, 6.8159, 3.6881, 4.0394, 3.605, 2.7138, 28.338, 10.981], "19874:887": [2.7138, 5.553, 3.6732, 0, 3.6032, 2.7138, 16.471, 4.1647], "23284:22137": [12.687, 23.609, 19.597, 19.846, 20.708, 11.073, 98.87, 46.956], "23284:6046": [16.662, 27.133, 27.065, 21.511, 26.126, 15.067, 132, 69.01], "23284:9497": [12.731, 17.685, 20.184, 23.487, 20.161, 11.117, 93.937, 50.257], "23284:21379": [12.722, 20.98, 20.202, 27.374, 19.939, 11.126, 94.229, 51.125], "5499:132648": [1.3267, 2.6535, 1.5907, 3.9802, 2.4623, 0, 0, 0], "5499:132362": [1.3268, 0, 1.5943, 3.9805, 2.4674, 0, 0, 0], "23284:2687": [16.74, 29.58, 26.464, 30.755, 26.749, 15.135, 133.25, 67.079], "23284:2682": [16.732, 26.739, 26.927, 28.678, 26.441, 15.126, 139.9, 85.215], "783:5489": [2.7094, 1.3821, 3.5545, 5.4735, 3.44, 2.7094, 17.529, 10.838], "783:17086": [5.8037, 7.052, 7.4416, 5.9923, 7.4668, 5.8037, 49.863, 24.856], "5499:20465": [36.438, 70.938, 53.375, 30.288, 52.563, 0, 0, 0], "22057:21828": [1.3324, 0, 1.8568, 3.9971, 2.0458, 1.3324, 15.988, 3.9971], "22057:18459": [1.3324, 3.9971, 2.0458, 0, 1.8568, 1.3324, 15.988, 3.9971], "22057:22021": [1.3324, 0, 1.812, 6.6622, 2.0932, 1.3324, 3.9973, 3.9973], "22057:22028": [1.3324, 6.6622, 2.0932, 0, 1.812, 1.3324, 3.9973, 3.9973], "22057:131747": [1.3329, 3.9987, 1.7694, 0, 2.2008, 1.3329, 6.6646, 3.9987], "22057:13033": [1.3329, 0, 2.2008, 3.9987, 1.7694, 1.3329, 6.6646, 3.9987], "17929:83": [1.3329, 2.6658, 2.1785, 1.3329, 1.6472, 1.3329, 10.663, 1.3329], "17929:10207": [1.3329, 1.3329, 1.6472, 2.6658, 2.1785, 1.3329, 10.663, 1.3329], "18481:304": [5.2451, 7.793, 9.7429, 19.616, 8.8971, 5.2451, 62.335, 14.008], "18481:18779": [4.8769, 10.005, 6.9662, 19.053, 9.7344, 4.8769, 40.578, 12.87], "740:1068": [35.026, 77.007, 50.827, 46.095, 52.792, 35.026, 315.85, 158.15], "740:99": [32.59, 31.228, 48.13, 89.653, 48.772, 32.59, 347.41, 156.8], "19874:256": [1.3332, 3.9997, 2.1105, 0, 1.4074, 1.3332, 14.666, 1.3332], "19874:4411": [1.3332, 0, 1.4074, 3.9997, 2.1105, 1.3332, 14.666, 1.3332], "23284:130875": [12.668, 14.174, 19.243, 20.255, 20.849, 11.073, 110.34, 56.361], "23284:6051": [25.895, 46.008, 42.417, 40.932, 41.049, 22.675, 214.59, 133.17], "5499:132163": [1.3336, 1.3336, 1.5913, 5.3342, 2.4728, 0, 0, 0], "23284:20889": [21.152, 36.533, 33.844, 27.627, 34.209, 19.537, 212.63, 92.118], "23284:6047": [12.772, 17.07, 20.446, 30.985, 20.021, 11.167, 106.88, 43.46], "5499:131327": [2.9943, 3.3202, 3.4688, 9.6653, 5.5082, 0, 0, 0], "8107:4": [1.3343, 0, 1.6782, 1.3343, 2.2772, 1.3343, 13.343, 5.3371], "5499:20612": [27.006, 45.816, 36.97, 68.338, 41.879, 0, 0, 0], "5499:131330": [2.7328, 1.3348, 3.1324, 10.805, 5.1665, 0, 0, 0], "5454:16": [1.335, 0, 1.6766, 0, 2.1463, 1.335, 5.34, 5.34], "5499:132490": [1.3352, 0, 1.5734, 6.6758, 2.5106, 0, 0, 0], "19887:2528": [2.7358, 0, 3.7703, 8.2074, 3.9877, 1.3961, 13.961, 8.3767], "19887:20301": [2.7356, 0, 3.7458, 5.5268, 4.0083, 2.7356, 20.489, 5.5268], "20221:17856": [1.34, 0, 2.415, 2.68, 1.604, 0, 0, 0], "20221:20039": [1.34, 2.68, 1.604, 0, 2.415, 0, 0, 0], "5487:5761": [26.565, 28.857, 38.414, 43.509, 42.92, 0, 0, 0], "5487:5659": [28.367, 60.249, 45.443, 49.969, 41.675, 0, 0, 0], "5487:5700": [28.675, 33.233, 46.316, 54.22, 41.631, 0, 0, 0], "5487:5696": [26.524, 19.491, 40.082, 46.427, 41.432, 0, 0, 0], "19887:20028": [2.7359, 1.3956, 3.9772, 4.0209, 3.7205, 2.7359, 32.555, 9.4928], "19887:987": [1.3403, 0, 1.6269, 0, 2.1582, 0, 0, 0], "19887:997": [2.7364, 0, 3.8289, 6.9248, 3.9504, 2.7364, 34.233, 17.759], "19887:20024": [2.7356, 2.7356, 3.9315, 1.3403, 3.7876, 1.3953, 13.953, 8.3717], "20221:331": [2.7364, 5.5845, 4.0768, 0, 4.0864, 2.7364, 32.614, 4.0767], "5487:5730": [30.73, 30.079, 48.111, 35.665, 46.246, 0, 0, 0], "5487:5650": [28.543, 57.741, 46.005, 29.991, 41.557, 0, 0, 0], "20221:2547": [2.7361, 1.3956, 4.0543, 2.7912, 4.0487, 0, 0, 0], "20221:605": [2.7362, 4.1318, 4.0396, 5.5274, 4.0416, 1.3406, 14.746, 6.7028], "19887:1010": [2.7366, 6.8138, 3.7789, 0, 3.9447, 1.396, 16.751, 5.5838], "19887:2290": [1.3406, 4.0219, 2.2068, 0, 1.5581, 0, 0, 0], "19887:11706": [1.3406, 0, 1.5581, 4.0219, 2.2068, 0, 0, 0], "19887:936": [2.7363, 4.1319, 3.798, 5.5825, 3.8557, 2.7363, 24.736, 12.396], "20221:8180": [2.7362, 4.0768, 4.0285, 9.604, 3.9944, 2.7362, 24.516, 8.1536], "20221:174": [2.7362, 9.604, 3.9944, 4.0768, 4.0285, 2.7362, 24.516, 8.1536], "20221:8249": [2.7368, 2.7368, 4.0461, 8.2103, 4.0676, 0, 0, 0], "5487:21705": [28.079, 28.121, 41.847, 43.535, 44.414, 0, 0, 0], "5487:6822": [28.196, 32.928, 42.947, 57.963, 43.549, 0, 0, 0], "5499:131236": [4.1037, 4.1606, 4.6576, 17.852, 7.7943, 0, 0, 0], "20221:105": [2.7367, 1.396, 4.0402, 0, 4.1243, 2.7367, 23.511, 11.002], "20221:524": [2.7361, 2.7361, 4.0378, 4.0769, 4.0154, 2.7361, 19.316, 8.3717], "20221:126": [2.7363, 9.6045, 4.0391, 2.7363, 4.0022, 2.7363, 24.572, 9.495], "20221:131860": [1.3408, 2.6816, 1.6191, 2.6816, 2.3238, 0, 0, 0], "20221:262": [1.3409, 2.6818, 2.3258, 2.6818, 1.6248, 1.3409, 12.068, 5.3635], "20221:257": [1.3409, 1.3409, 2.3277, 0, 1.6304, 1.3409, 8.0453, 6.7044], "19887:7853": [2.7369, 2.7369, 3.8993, 8.2107, 3.7833, 2.7369, 27.259, 6.8148], "20221:22281": [1.341, 1.341, 1.6134, 1.341, 2.3246, 0, 0, 0], "20221:2922": [2.7372, 5.4192, 4.0315, 4.1335, 4.1085, 2.7372, 20.723, 15.083], "20221:2564": [2.7359, 1.341, 4.0142, 2.7359, 4.0425, 0, 0, 0], "20221:8169": [2.7359, 2.7359, 4.0425, 1.341, 4.0142, 0, 0, 0], "23284:19425": [25.739, 43.722, 41.404, 41.975, 41.563, 24.144, 249.3, 117.26], "23284:22523": [12.723, 17.806, 20.488, 24.226, 19.939, 11.119, 123.92, 53.511], "5487:19333": [30.794, 57, 46.786, 31.261, 47.286, 0, 0, 0], "5487:5695": [26.457, 24.958, 43.048, 61.678, 37.89, 0, 0, 0], "5487:5654": [31.286, 51.131, 47.181, 36.242, 48.373, 0, 0, 0], "5487:5766": [30.636, 29.038, 48.314, 52.221, 45.595, 0, 0, 0], "5499:19344": [26.504, 27.465, 39.698, 45.21, 38.073, 0, 0, 0], "5487:22319": [26.815, 40.43, 40.556, 25.014, 41.374, 0, 0, 0], "5487:5760": [26.969, 30.882, 42.506, 62.58, 39.84, 0, 0, 0], "5487:5733": [30.264, 37.83, 47.105, 31.473, 45.438, 0, 0, 0], "5487:5734": [28.378, 45.043, 41.107, 44.1, 45.478, 0, 0, 0], "5487:5588": [26.341, 27.952, 40.674, 40.418, 39.805, 0, 0, 0], "5487:5641": [35.42, 51.673, 52.044, 47.099, 56.187, 0, 0, 0], "5487:21976": [28.749, 39.336, 42.57, 48.43, 45.257, 0, 0, 0], "5487:5746": [28.171, 57.927, 42.745, 43.701, 43.367, 0, 0, 0], "5499:131275": [1.3413, 4.0238, 1.5761, 6.7064, 2.5538, 0, 0, 0], "5487:5748": [25.161, 24.603, 38.8, 49.516, 38.474, 0, 0, 0], "5487:5740": [28.652, 42.217, 43.593, 38.233, 44.076, 0, 0, 0], "5487:5649": [35.166, 55.956, 50.609, 37.577, 56.886, 0, 0, 0], "5487:5694": [29.259, 45.013, 45.895, 35.584, 43.711, 0, 0, 0], "5487:5599": [26.682, 40.199, 39.408, 37.609, 42.167, 0, 0, 0], "5487:130894": [28.847, 41.249, 40.732, 55.607, 47.488, 0, 0, 0], "5487:5605": [29.936, 52.76, 49.023, 39.468, 42.831, 0, 0, 0], "5487:5676": [32.748, 47.577, 50.844, 44.771, 49.575, 0, 0, 0], "5487:17380": [37.45, 59.089, 60.124, 37.646, 54.547, 0, 0, 0], "5487:5687": [28.408, 37.737, 44.47, 47.334, 42.454, 0, 0, 0], "5487:5602": [30.21, 35.875, 45.741, 52.143, 47.011, 0, 0, 0], "5487:5656": [26.361, 33.491, 39.619, 51.8, 41.095, 0, 0, 0], "5487:6804": [28.626, 39.209, 44.846, 23.076, 42.799, 0, 0, 0], "5487:7012": [26.939, 43.424, 41.815, 27.065, 40.82, 0, 0, 0], "5487:5681": [32.338, 62.433, 53.058, 35.95, 45.986, 0, 0, 0], "5487:5720": [26.733, 23.401, 41.193, 40.111, 40.664, 0, 0, 0], "5487:5666": [30.248, 36.565, 46.126, 53.998, 46.756, 0, 0, 0], "5487:5601": [29.058, 34.601, 44.534, 48.926, 44.494, 0, 0, 0], "5487:5735": [27.348, 30.055, 43.37, 38.493, 40.155, 0, 0, 0], "5487:5663": [25.037, 18.295, 38.687, 33.106, 37.998, 0, 0, 0], "5487:5661": [30.116, 26.515, 46.831, 22.928, 45.551, 0, 0, 0], "5487:21712": [28.791, 40.062, 43.069, 63.523, 44.915, 0, 0, 0], "5487:21667": [34.636, 52.223, 50.258, 73.065, 55.65, 0, 0, 0], "5487:17386": [29.796, 43.298, 46.102, 39.109, 44.99, 0, 0, 0], "5487:6812": [28.411, 67.482, 42.458, 31.523, 44.408, 0, 0, 0], "5487:18358": [28.669, 28.374, 43.644, 67.425, 43.908, 0, 0, 0], "5487:5638": [28.882, 51.098, 43.79, 27.03, 44.612, 0, 0, 0], "5487:5643": [27.209, 36.055, 43.007, 34.658, 40.054, 0, 0, 0], "5487:5637": [28.291, 47.353, 42.042, 49.609, 44.253, 0, 0, 0], "5487:5630": [32.819, 68.487, 46.292, 65.018, 53.957, 0, 0, 0], "5499:20461": [28.478, 41.879, 42.046, 17.84, 41.379, 0, 0, 0], "5499:20428": [26.367, 37.822, 37.606, 36.613, 39.97, 0, 0, 0], "5499:20514": [26.292, 66.304, 38.48, 36.347, 38.813, 0, 0, 0], "5499:132613": [1.3419, 1.3419, 1.5405, 6.7096, 2.5574, 0, 0, 0], "5487:5640": [31.663, 68.437, 49.887, 28.56, 46.915, 0, 0, 0], "5487:5690": [28.543, 61.371, 46.825, 42.197, 40.567, 0, 0, 0], "5487:5639": [25.063, 31.039, 38.791, 46.225, 38.185, 0, 0, 0], "5487:5718": [31.098, 39.145, 46.994, 55.433, 48.236, 0, 0, 0], "5487:20903": [26.811, 40.296, 40.671, 23.101, 41.419, 0, 0, 0], "5487:5682": [31.014, 40.982, 46.921, 44.012, 47.937, 0, 0, 0], "5487:5592": [24.576, 43.391, 39.997, 43.694, 35.489, 0, 0, 0], "5487:20088": [32.984, 33.044, 49.662, 31.473, 51.482, 0, 0, 0], "5487:5689": [32.834, 42.05, 48.428, 37.28, 52.339, 0, 0, 0], "5487:5662": [32.596, 55.545, 48.756, 65.028, 51.234, 0, 0, 0], "5487:5647": [26.711, 39.952, 40.734, 51.628, 41.248, 0, 0, 0], "5487:5678": [27.259, 45.222, 41.016, 55.526, 42.472, 0, 0, 0], "5487:5628": [31.828, 63.533, 49.261, 40.175, 48.281, 0, 0, 0], "5487:5658": [31.527, 62.504, 51.002, 13.908, 45.562, 0, 0, 0], "5487:5838": [28.064, 25.586, 43.529, 48.467, 42.766, 0, 0, 0], "5487:5686": [28.675, 47.33, 42.673, 39.335, 45.347, 0, 0, 0], "5487:5615": [34.035, 83.801, 55.373, 53.956, 49.226, 0, 0, 0], "5487:5691": [26.641, 40.206, 41.089, 34.157, 40.503, 0, 0, 0], "5487:5665": [30.335, 61.253, 48.603, 26.043, 44.302, 0, 0, 0], "5487:6820": [32.938, 48.844, 51.765, 79.961, 49.515, 0, 0, 0], "5487:5716": [29.114, 33.806, 43.971, 56.893, 45.434, 0, 0, 0], "5487:17390": [26.217, 43.699, 38.411, 56.27, 42.148, 0, 0, 0], "5487:5719": [30.107, 28.963, 46.029, 49.852, 46.507, 0, 0, 0], "5487:18391": [32.06, 48.071, 44.411, 76.758, 54.083, 0, 0, 0], "5487:8599": [27.909, 29.392, 41.233, 47.201, 44.734, 0, 0, 0], "5487:5655": [27.648, 32.775, 44.388, 43.762, 40.689, 0, 0, 0], "5487:5763": [29.41, 51.184, 46.325, 38.813, 43.963, 0, 0, 0], "5487:6821": [28.477, 63.446, 43.623, 22.12, 43.856, 0, 0, 0], "5487:5608": [28.158, 60.812, 45.831, 40.849, 40.786, 0, 0, 0], "5487:5697": [26.715, 30.403, 40.31, 49.958, 41.676, 0, 0, 0], "5487:5677": [30.254, 12.09, 43.843, 56.327, 49.103, 0, 0, 0], "5487:5705": [27.09, 49.751, 41.729, 41.371, 41.366, 0, 0, 0], "5487:5701": [30.69, 60.479, 50.063, 43.133, 44.269, 0, 0, 0], "5487:5693": [27.537, 36.645, 42.645, 25.599, 41.965, 0, 0, 0], "5487:5710": [28.611, 24.826, 43.121, 50.555, 44.877, 0, 0, 0], "5487:5634": [28.766, 22.53, 44.057, 44.585, 44.446, 0, 0, 0], "5487:5758": [27.676, 28.864, 39.92, 42.508, 45.036, 0, 0, 0], "5487:5660": [26.604, 22.705, 40.183, 30.636, 41.557, 0, 0, 0], "5487:5598": [25.346, 29.819, 40.352, 52.235, 37.422, 0, 0, 0], "5487:111140": [28.98, 40.677, 45.341, 27.743, 43.795, 0, 0, 0], "5487:5744": [26.483, 35.817, 42.652, 28.451, 38.843, 0, 0, 0], "5487:5617": [33.56, 52.682, 53.477, 48.058, 49.6, 0, 0, 0], "5487:17409": [26.655, 18.528, 39.688, 103.53, 42.088, 0, 0, 0], "5487:131322": [1.3422, 1.3422, 1.8006, 0, 2.2489, 0, 0, 0], "5487:5702": [26.798, 46.309, 42.174, 56.103, 40.458, 0, 0, 0], "5487:5709": [37.216, 49.673, 55.773, 39.633, 58.719, 0, 0, 0], "5487:5648": [28.374, 34.713, 46.033, 68.701, 41.191, 0, 0, 0], "5487:6927": [30.601, 49.78, 44.963, 52.531, 49.052, 0, 0, 0], "5487:5830": [28.932, 61.127, 45.955, 34.128, 43.103, 0, 0, 0], "5487:5624": [26.851, 46.474, 41.891, 22.441, 40.803, 0, 0, 0], "5487:5627": [33.16, 53.114, 52.119, 31.305, 49.865, 0, 0, 0], "5487:5609": [24.531, 21.442, 36.577, 47.68, 38.944, 0, 0, 0], "5487:5612": [28.368, 48.15, 47.223, 51.37, 40.185, 0, 0, 0], "5487:5589": [35.557, 65.101, 57.187, 48.034, 52.003, 0, 0, 0], "5487:5712": [27.169, 56.19, 43.471, 19.635, 39.949, 0, 0, 0], "5487:5673": [28.111, 49.51, 44.726, 29.681, 41.657, 0, 0, 0], "5499:20473": [30.66, 67.88, 44.729, 27.329, 44.731, 0, 0, 0], "5499:131270": [1.3422, 0, 1.5448, 16.107, 2.5597, 0, 0, 0], "5499:131266": [1.3422, 0, 1.5587, 10.738, 2.5831, 0, 0, 0], "5499:20393": [27.08, 40.699, 38.511, 31.75, 40.713, 0, 0, 0], "5499:20435": [26.283, 37.185, 37.45, 49.587, 39.911, 0, 0, 0], "5487:6816": [36.879, 73.659, 59.057, 35.873, 54.159, 0, 0, 0], "5487:5715": [29.635, 50.882, 45.305, 27.018, 45.676, 0, 0, 0], "5487:5708": [35.2, 42.2, 57.277, 55.126, 50.747, 0, 0, 0], "5487:5727": [34.468, 45.646, 53.078, 38.716, 52.899, 0, 0, 0], "5487:5726": [31.83, 56.259, 47.845, 48.695, 50.158, 0, 0, 0], "5487:17393": [30.626, 20.419, 44.103, 68.702, 49.867, 0, 0, 0], "5487:5645": [32.715, 103.39, 52.665, 29.793, 47.825, 0, 0, 0], "5487:5610": [34.108, 77.872, 55.744, 30.483, 48.842, 0, 0, 0], "5487:5753": [30.349, 63.866, 47.591, 36.142, 45.607, 0, 0, 0], "5487:5594": [28.364, 51.682, 41.716, 35.315, 45.389, 0, 0, 0], "5487:5703": [29.221, 32.617, 43.99, 57.401, 45.722, 0, 0, 0], "5487:5741": [34.255, 48.248, 52.947, 48.592, 52.353, 0, 0, 0], "5487:5642": [35.164, 53.151, 53.69, 41.649, 54.39, 0, 0, 0], "5487:5743": [27.103, 34.372, 42.057, 35.128, 41.079, 0, 0, 0], "5487:5613": [32.681, 72.938, 51.448, 29.181, 48.996, 0, 0, 0], "5487:5657": [28.109, 46.23, 42.208, 42.714, 44.317, 0, 0, 0], "5487:5629": [28.269, 77.418, 45.989, 30.27, 41.119, 0, 0, 0], "5487:5739": [28.732, 63.298, 45.175, 41.307, 43.257, 0, 0, 0], "5487:18032": [29.25, 44.597, 46.232, 61.963, 43.478, 0, 0, 0], "5487:18390": [24.836, 29.514, 38.013, 33.127, 38.544, 0, 0, 0], "5487:5585": [37.041, 73.037, 61.817, 28.869, 52.038, 0, 0, 0], "5487:5604": [24.454, 39.226, 39.412, 34.663, 35.82, 0, 0, 0], "5487:21653": [32.289, 51.562, 49.851, 28.597, 49.282, 0, 0, 0], "5487:21165": [26.739, 11.45, 38.128, 127.54, 44.051, 0, 0, 0], "5487:5651": [31.273, 62.754, 52.331, 29.687, 43.583, 0, 0, 0], "5487:5633": [27.684, 50.964, 42.727, 41.945, 42.355, 0, 0, 0], "5487:5607": [26.811, 45.528, 41.928, 31.117, 40.561, 0, 0, 0], "5487:5685": [28.639, 55.475, 46.969, 43.544, 41.122, 0, 0, 0], "5487:17407": [35.277, 84.11, 57.071, 42.553, 51.388, 0, 0, 0], "5487:5731": [33.083, 69.288, 50.294, 63.647, 51.213, 0, 0, 0], "5487:5596": [24.687, 30.284, 37.071, 33.608, 39.054, 0, 0, 0], "5487:5611": [30.554, 43.858, 46.227, 50.604, 47.715, 0, 0, 0], "5487:5742": [28.394, 44.315, 43.849, 66.371, 43.339, 0, 0, 0], "5487:5745": [30.329, 33.213, 44.571, 73.23, 48.84, 0, 0, 0], "5487:5620": [35.349, 53.001, 57.516, 32.181, 51.155, 0, 0, 0], "5487:17411": [27.214, 47.887, 41.015, 53.48, 42.633, 0, 0, 0], "5487:5595": [28.792, 35.623, 44.511, 35.61, 44.162, 0, 0, 0], "5487:5724": [29.28, 35.175, 44.918, 42.502, 45.115, 0, 0, 0], "5487:5671": [25.113, 32.883, 41.245, 35.621, 35.977, 0, 0, 0], "5487:8726": [26.712, 25.561, 39.022, 57.051, 43.137, 0, 0, 0], "5487:5586": [33.218, 69.534, 52.43, 37.069, 49.582, 0, 0, 0], "5487:5721": [29.737, 33.625, 44.962, 78.862, 46.611, 0, 0, 0], "5499:20635": [28.901, 27.916, 42.681, 71.609, 41.614, 0, 0, 0], "5487:7069": [33.796, 49.887, 52.915, 31.237, 51.154, 0, 0, 0], "5487:5644": [37.911, 70.449, 57.358, 50.103, 59.156, 0, 0, 0], "5487:5699": [28.832, 43.502, 45.073, 40.417, 43.698, 0, 0, 0], "5487:5670": [28.775, 70.261, 43.679, 46.869, 44.854, 0, 0, 0], "5487:5679": [28.355, 21.9, 42.917, 27.825, 44.401, 0, 0, 0], "5487:6814": [28.772, 56.165, 44.118, 37.06, 44.429, 0, 0, 0], "5487:17392": [34.77, 55.771, 51.812, 57.137, 55.022, 0, 0, 0], "5487:6800": [26.684, 46.014, 40.224, 34.474, 41.853, 0, 0, 0], "5487:5626": [28.961, 52.673, 44.706, 34.802, 44.33, 0, 0, 0], "5487:17412": [30.951, 42.626, 47.768, 50.502, 47.106, 0, 0, 0], "5487:5755": [34.772, 66.091, 54.678, 52.017, 52.483, 0, 0, 0], "5487:5764": [28.739, 37.242, 42.86, 41.524, 45.689, 0, 0, 0], "5487:131753": [25.199, 37.071, 38.339, 36.927, 39.099, 0, 0, 0], "5487:18023": [25.998, 34.938, 38.193, 47.815, 41.539, 0, 0, 0], "5487:5593": [29.969, 49.082, 50.014, 65.66, 42.17, 0, 0, 0], "5487:5631": [31.134, 33.385, 47.089, 29.611, 48.786, 0, 0, 0], "5487:5732": [28.906, 38.839, 42.663, 50.865, 46.351, 0, 0, 0], "5487:5752": [29.879, 42.075, 46.31, 45.666, 45.702, 0, 0, 0], "5487:5603": [38.272, 103.91, 65.551, 21.694, 52.262, 0, 0, 0], "5487:5765": [32.308, 58.071, 50.782, 48.429, 48.59, 0, 0, 0], "5487:5667": [30.124, 41.853, 48.296, 25.016, 44.316, 0, 0, 0], "5487:5674": [42.545, 99.133, 63.6, 41.909, 67.016, 0, 0, 0], "5487:17425": [27.496, 43.051, 41.985, 28.476, 42.586, 0, 0, 0], "5487:5826": [30.031, 35.483, 45.324, 73.988, 47.197, 0, 0, 0], "5499:20321": [28.693, 51.753, 42.389, 37.626, 41.363, 0, 0, 0], "5499:131284": [1.3429, 1.3429, 1.5298, 4.0287, 2.5731, 0, 0, 0], "5487:8580": [33.541, 52.375, 49.597, 50.989, 53.366, 0, 0, 0], "5487:20910": [30.542, 20.716, 47.955, 53.92, 45.897, 0, 0, 0], "5487:5587": [28.268, 39.187, 43.605, 44.321, 43.459, 0, 0, 0], "5487:6802": [30.933, 51.817, 43.439, 39.321, 51.91, 0, 0, 0], "5487:5619": [35.892, 47.647, 54.153, 54.172, 56.148, 0, 0, 0], "5487:5751": [31.382, 48.695, 43.828, 49.332, 52.676, 0, 0, 0], "5487:21110": [28.581, 48.115, 43.052, 37.781, 44.742, 0, 0, 0], "5487:5869": [28.133, 43.697, 43.127, 66.534, 43.717, 0, 0, 0], "5487:5636": [32.932, 73.425, 52.399, 37.34, 49.086, 0, 0, 0], "5487:5590": [32.841, 70.013, 47.77, 46.522, 53.194, 0, 0, 0], "5499:20580": [30.091, 26.086, 41.786, 73.466, 46.23, 0, 0, 0], "5499:20585": [31.775, 47.288, 44.641, 78.016, 48.193, 0, 0, 0], "5487:5672": [28.561, 47.178, 46.431, 35.95, 41.639, 0, 0, 0], "5487:18010": [37.287, 69.324, 59.33, 49.176, 55.228, 0, 0, 0], "5487:5653": [34.839, 52.759, 52.482, 33.409, 54.706, 0, 0, 0], "5487:5664": [28.492, 50.187, 45.61, 51.509, 42.127, 0, 0, 0], "5499:132330": [3.0852, 0, 4.6004, 11.95, 4.5408, 0, 0, 0], "3954:9867": [1.3478, 1.3478, 2.2398, 2.6955, 1.6512, 1.3478, 14.825, 2.6955], "3954:4471": [3.3342, 2.6955, 6.2648, 5.3206, 4.946, 3.3342, 28.73, 4.682], "3954:131787": [1.3478, 0, 2.2108, 14.825, 1.6853, 1.3478, 13.478, 1.3478], "3954:125": [5.7785, 33.009, 10.335, 6.8763, 9.7845, 5.7785, 61.151, 14.179], "5499:132790": [1.3478, 9.4343, 1.5267, 2.6955, 2.58, 0, 0, 0], "5499:20422": [30.684, 35.536, 43.638, 38.578, 45.98, 0, 0, 0], "3931:120": [39.274, 41.312, 54.106, 74.981, 53.936, 39.274, 379.62, 171.99], "3931:3257": [39.341, 50.307, 54.384, 57.4, 53.804, 39.341, 380.83, 204.44], "710:176": [27.021, 56.319, 39.801, 33.321, 40.212, 27.021, 258, 106.13], "710:180": [26.914, 37.973, 39.063, 50.206, 40.331, 26.914, 232.01, 108.72], "3954:128": [1.3486, 0, 2.1352, 5.3946, 2.1078, 1.3486, 16.184, 2.6973], "3954:134": [5.7752, 12.251, 10.325, 2.4299, 10.059, 5.7752, 75.029, 17.974], "23480:132393": [7.5175, 16.49, 11.64, 9.5023, 12.964, 0, 0, 0], "23480:132386": [4.3141, 1.3486, 6.9208, 2.9928, 7.1795, 0, 0, 0], "700:359": [37.824, 66.485, 53.026, 36.116, 54.511, 37.824, 349.24, 183.27], "700:388": [37.756, 41.59, 54.538, 87.035, 53.039, 37.756, 358.05, 116.51], "740:244": [32.636, 57.033, 48.175, 50.471, 48.12, 32.636, 353.5, 149.16], "740:89": [35.006, 53.548, 51.593, 74.423, 51.749, 35.006, 425.92, 165.56], "24457:131853": [2.8714, 5.5688, 5.5122, 3.0453, 3.5632, 0, 0, 0], "24457:8562": [1.3487, 0, 1.5702, 4.0462, 2.1814, 0, 0, 0], "5487:5623": [23.52, 21.349, 36.064, 38.865, 36.421, 0, 0, 0], "5487:6818": [26.972, 38.678, 40.785, 43.093, 42.319, 0, 0, 0], "5487:5591": [35.478, 59.312, 54.558, 40.413, 54.743, 0, 0, 0], "5487:5606": [27.155, 37.876, 40.889, 38.69, 42.766, 0, 0, 0], "5499:132483": [1.3497, 2.6994, 1.5457, 2.6994, 2.5749, 0, 0, 0], "5499:132441": [1.35, 0, 1.5486, 2.7, 2.5759, 0, 0, 0], "5487:5675": [35.136, 41.962, 52.692, 51.884, 55.423, 0, 0, 0], "5487:5757": [30.423, 60.342, 45.741, 52.492, 47.937, 0, 0, 0], "5499:131279": [1.3503, 0, 1.5449, 0, 2.5803, 0, 0, 0], "5487:5614": [31.579, 88.093, 50.773, 40.517, 46.323, 0, 0, 0], "5487:5706": [27.047, 46.758, 40.872, 36.693, 42.564, 0, 0, 0], "5487:5618": [32.415, 49.369, 51.2, 51.067, 48.592, 0, 0, 0], "5487:18009": [32.728, 45.125, 50.243, 48.889, 50.451, 0, 0, 0], "3954:123": [1.3539, 0, 2.078, 2.7079, 2.2085, 1.3539, 18.955, 6.7696], "3954:3841": [5.7847, 15.54, 11.816, 6.4159, 8.8126, 5.7847, 47.525, 29.844], "3954:3769": [1.3539, 0, 2.0162, 5.4157, 2.2236, 1.3539, 9.4775, 2.7079], "3954:131": [3.3519, 15.405, 5.0288, 3.9959, 6.3444, 3.3519, 41.445, 8.7017], "700:306": [37.762, 48.382, 54.559, 49.604, 53.055, 37.762, 407.4, 165.71], "700:360": [37.833, 53.176, 53.743, 73.274, 53.792, 37.833, 378.87, 175.58], "23480:132398": [4.3809, 6.9752, 7.2591, 6.0287, 6.992, 0, 0, 0], "3954:3849": [1.3547, 0, 1.961, 5.419, 2.3195, 1.3547, 23.031, 1.3547], "3954:7911": [1.3547, 5.419, 2.3195, 0, 1.961, 1.3547, 23.031, 1.3547], "3954:131218": [1.3547, 1.3547, 1.9059, 12.193, 2.4067, 1.3547, 18.966, 1.3547], "3954:2428": [3.3527, 12.193, 5.4779, 5.3507, 6.191, 3.3527, 54.93, 17.338], "3954:18747": [1.3547, 0, 1.8907, 4.0642, 2.6743, 1.3547, 14.902, 1.3547], "3954:137": [3.3412, 8.0371, 7.3001, 5.9593, 4.534, 3.3412, 28.807, 9.3005], "3954:3308": [1.3547, 1.3547, 1.8403, 4.0642, 2.7115, 1.3547, 8.1285, 2.7095], "3954:10388": [3.3412, 4.0642, 5.5728, 5.3276, 6.2855, 3.3412, 47.857, 8.6688], "700:368": [40.708, 38.719, 57.65, 64.267, 58.447, 40.708, 433.85, 173.7], "700:384": [37.808, 49.165, 53.836, 84.465, 53.642, 37.808, 400.91, 165.77], "700:373": [37.704, 32.869, 54.144, 82.999, 53.569, 37.704, 329.65, 160.03], "700:366": [37.806, 34.385, 53.014, 54.769, 54.525, 37.806, 341.95, 181.57], "700:393": [37.748, 41.923, 53.185, 53.817, 54.319, 37.748, 343, 156.66], "700:357": [40.643, 68.635, 57.066, 32.161, 58.499, 40.643, 352.28, 165.47], "23480:132401": [4.4167, 5.6479, 7.3555, 5.7716, 6.9945, 0, 0, 0], "23480:132402": [1.3549, 1.3549, 2.0478, 2.7098, 2.3698, 0, 0, 0], "23480:18036": [1.3549, 1.3549, 2.376, 2.7098, 2.0501, 0, 0, 0], "23480:132341": [1.3549, 1.3549, 2.3638, 2.7098, 2.0451, 0, 0, 0], "23480:16577": [4.3203, 2.8239, 7.1716, 5.9583, 6.8322, 0, 0, 0], "23480:132342": [4.4167, 7.0028, 7.709, 4.4167, 6.6002, 0, 0, 0], "23480:132370": [1.3549, 1.3549, 2.0378, 2.7098, 2.3627, 0, 0, 0], "23480:21176": [1.3549, 1.3549, 2.0168, 2.7098, 2.3548, 0, 0, 0], "23480:132371": [4.4167, 5.6479, 7.0741, 3.1855, 7.3194, 0, 0, 0], "23480:132357": [1.3549, 0, 2.3505, 1.3549, 2.017, 0, 0, 0], "23480:131899": [2.8239, 2.7098, 4.2618, 5.762, 4.9086, 0, 0, 0], "23480:132348": [2.8239, 2.8239, 4.2357, 4.4071, 4.8777, 0, 0, 0], "23480:20773": [1.3549, 2.7098, 2.3314, 5.4196, 2.015, 0, 0, 0], "23480:132395": [4.4344, 8.8689, 7.4416, 6.0364, 6.9892, 0, 0, 0], "23480:132352": [1.3549, 0, 2.0354, 2.7098, 2.3216, 0, 0, 0], "23480:133325": [4.4167, 8.4718, 7.3317, 7.4785, 6.9601, 0, 0, 0], "23480:132333": [1.3549, 1.3549, 2.0332, 4.0647, 2.321, 0, 0, 0], "23480:132394": [2.8239, 4.0647, 4.8734, 5.8761, 4.2242, 0, 0, 0], "23480:132399": [2.8239, 7.1169, 4.6174, 7.231, 4.5398, 0, 0, 0], "23480:132385": [4.4167, 18.784, 7.3533, 9.195, 6.9843, 0, 0, 0], "23480:3899": [1.3549, 1.3549, 2.3344, 4.0647, 2.0123, 0, 0, 0], "23480:21206": [4.3203, 13.549, 7.2065, 4.3477, 6.845, 0, 0, 0], "23480:132388": [1.3549, 0, 2.0229, 5.4196, 2.3838, 0, 0, 0], "23480:132369": [5.7969, 11.292, 9.8848, 8.6557, 9.0678, 0, 0, 0], "23480:648": [5.9131, 7.0302, 9.6643, 3.0618, 9.5888, 0, 0, 0], "23480:132379": [5.7969, 5.6731, 9.4755, 4.5404, 9.4859, 0, 0, 0], "23480:3217": [1.3549, 2.7098, 2.0355, 4.0647, 2.3814, 0, 0, 0], "23480:132378": [4.4167, 13.003, 7.7708, 7.3644, 6.6531, 0, 0, 0], "23480:132381": [1.3549, 0, 2.0475, 8.1294, 2.3893, 0, 0, 0], "23480:132400": [1.3549, 0, 2.4041, 2.7098, 2.0335, 0, 0, 0], "23480:133079": [6.1429, 9.949, 9.6009, 3.1952, 10.433, 0, 0, 0], "23480:132396": [2.8239, 6.8887, 4.6018, 5.762, 4.6264, 0, 0, 0], "23480:132372": [2.8171, 10.839, 4.5598, 1.4622, 4.652, 0, 0, 0], "23480:132383": [2.8239, 5.4196, 4.5959, 5.762, 4.5602, 0, 0, 0], "23480:132373": [1.3549, 2.7098, 2.3939, 4.0647, 2.043, 0, 0, 0], "23480:132382": [2.8171, 4.1721, 4.55, 2.9245, 4.6714, 0, 0, 0], "23480:132384": [2.7351, 2.7098, 4.4678, 5.4702, 4.5221, 0, 0, 0], "23480:132380": [1.3549, 1.3549, 2.0539, 2.7098, 2.3898, 0, 0, 0], "23480:132377": [2.8239, 1.3549, 4.6309, 1.469, 4.6337, 0, 0, 0], "23480:3146": [1.3549, 1.3549, 2.0428, 2.7098, 2.3805, 0, 0, 0], "23480:132391": [6.0391, 15.941, 9.4817, 7.815, 10.21, 0, 0, 0], "23480:132392": [7.7755, 23.565, 13.271, 12.43, 12.154, 0, 0, 0], "23480:132403": [4.4167, 5.6479, 7.464, 4.4167, 7.0227, 0, 0, 0], "23480:2596": [2.8239, 4.0647, 4.9768, 5.6479, 4.2776, 0, 0, 0], "23480:132387": [5.9131, 18.856, 9.5936, 21.118, 9.7104, 0, 0, 0], "23480:132389": [2.8239, 5.5337, 4.2933, 5.8761, 4.984, 0, 0, 0], "23480:132397": [5.7005, 6.9644, 9.3001, 5.8168, 9.4073, 0, 0, 0], "23480:3226": [6.1436, 17.573, 10.016, 10.227, 10.022, 0, 0, 0], "23480:132390": [2.7351, 2.7098, 4.521, 4.09, 4.4991, 0, 0, 0], "24457:21662": [2.8846, 2.7098, 5.5884, 4.4142, 3.5602, 0, 0, 0], "24457:21115": [1.3549, 1.3549, 1.5461, 2.7098, 2.2545, 0, 0, 0], "24457:21119": [2.8846, 18.138, 5.5369, 7.4735, 3.5749, 0, 0, 0], "24457:21121": [1.3549, 1.3549, 1.5403, 13.549, 2.2681, 0, 0, 0], "24457:131394": [2.8846, 10.009, 5.8899, 5.7691, 3.6478, 0, 0, 0], "24457:131856": [1.3549, 2.7098, 1.5349, 5.4196, 2.5957, 0, 0, 0], "24457:131842": [1.3549, 0, 2.6756, 5.4196, 1.568, 0, 0, 0], "24457:652": [2.8844, 10.008, 4.8758, 1.5295, 4.6989, 0, 0, 0], "24457:20846": [2.8846, 7.124, 4.7151, 4.5889, 4.9679, 0, 0, 0], "24457:8559": [1.3549, 1.3549, 2.6414, 5.4196, 1.629, 0, 0, 0], "24457:21113": [1.3549, 5.4196, 1.629, 1.3549, 2.6414, 0, 0, 0], "24457:131843": [1.3549, 0, 2.608, 2.7098, 1.7277, 0, 0, 0], "24457:131854": [2.8846, 8.8284, 3.7623, 4.5889, 5.8768, 0, 0, 0], "24457:21116": [1.3549, 1.3549, 2.5418, 2.7098, 1.7527, 0, 0, 0], "24457:20848": [2.8846, 7.2987, 3.8834, 1.3549, 5.8605, 0, 0, 0], "24457:22367": [2.8844, 13.724, 4.5358, 4.5884, 5.0842, 0, 0, 0], "24457:8561": [1.3549, 0, 1.7764, 12.194, 2.5125, 0, 0, 0], "24457:131844": [1.3549, 1.3549, 2.7466, 6.7745, 1.7335, 0, 0, 0], "24457:18016": [1.3549, 6.7745, 1.7335, 1.3549, 2.7466, 0, 0, 0], "24457:18013": [2.8776, 4.4002, 4.7069, 1.5227, 5.1832, 0, 0, 0], "24457:21117": [1.3549, 0, 1.8525, 1.3549, 2.7139, 0, 0, 0], "24457:131845": [2.8846, 8.4789, 5.94, 1.5296, 3.986, 0, 0, 0], "24457:21112": [1.3549, 0, 1.8098, 5.4196, 2.6826, 0, 0, 0], "24457:20126": [2.8846, 18.313, 5.9983, 7.2987, 3.9335, 0, 0, 0], "24457:8558": [1.3549, 2.7098, 1.769, 12.194, 2.7445, 0, 0, 0], "24457:22363": [2.8846, 4.2395, 5.1293, 3.0593, 5.0471, 0, 0, 0], "24457:20847": [1.3549, 0, 1.7898, 2.7098, 2.953, 0, 0, 0], "24457:18020": [1.3549, 1.3549, 1.7511, 8.1294, 2.9479, 0, 0, 0], "24457:22010": [2.8846, 5.7691, 6.3625, 1.5296, 3.9505, 0, 0, 0], "24457:22364": [1.3549, 0, 1.7428, 2.7098, 3.0576, 0, 0, 0], "24457:2839": [1.3549, 0, 3.0506, 5.4196, 1.7067, 0, 0, 0], "24457:21665": [2.8846, 5.4196, 5.0253, 4.5889, 5.1813, 0, 0, 0], "24457:2611": [2.8846, 7.2987, 5.1533, 7.4735, 5.0359, 0, 0, 0], "24457:8572": [1.3549, 1.3549, 1.782, 2.7098, 2.9888, 0, 0, 0], "740:93": [33.726, 58.941, 50.561, 35.579, 49.489, 33.726, 354.31, 157.96], "710:175": [26.889, 47.503, 39.858, 37.297, 39.293, 26.889, 273.66, 93.975], "710:172": [26.933, 29.141, 39.8, 52.566, 40.282, 26.933, 285.16, 114.56], "3954:7891": [1.3556, 0, 1.8432, 8.1334, 2.7605, 1.3556, 17.622, 2.7111], "3954:11420": [3.3407, 12.104, 7.4222, 1.9851, 4.4435, 3.3407, 41.444, 18.592], "3954:135": [1.3556, 0, 1.7966, 2.7111, 2.8965, 1.3556, 14.911, 6.7778], "3954:7884": [3.7855, 14.861, 6.5971, 4.8598, 6.8229, 3.7855, 46.5, 16.497], "700:337": [37.752, 66.525, 53.588, 38.083, 53.763, 37.752, 344.08, 147.04], "700:367": [37.786, 41.344, 54.462, 35.929, 53.132, 37.786, 399.36, 192.09], "730:110": [31.648, 97.362, 47.545, 51.731, 47.969, 31.648, 318.34, 92.612], "730:4007": [31.706, 51.799, 47.041, 57.698, 48.689, 31.706, 241.38, 120.19], "730:118": [31.689, 34.995, 48.274, 64.112, 47.794, 31.689, 302.93, 99.417], "730:2572": [31.649, 50.36, 47.259, 27.371, 48.268, 31.649, 325.73, 77.778], "3931:3988": [39.315, 54.263, 54.315, 35.05, 54.055, 39.315, 358.68, 197.59], "3931:3991": [39.326, 64.167, 54.448, 41.015, 53.952, 39.326, 372.98, 188.52], "3931:11139": [39.326, 39.371, 54.683, 47.483, 54.08, 39.326, 341.91, 170.34], "3931:11137": [39.32, 30.524, 54.404, 60.277, 53.778, 39.32, 321.19, 209.88], "3955:887": [30.732, 68.976, 42.188, 18.342, 44.78, 30.732, 304.62, 135.68], "3955:2575": [29.699, 36.575, 40.686, 56.448, 43.451, 28.168, 212.71, 125.54], "3955:132429": [29.714, 43.428, 42.286, 47.836, 41.717, 27.753, 245.18, 126.42], "3955:11553": [29.716, 35.835, 41.811, 40.55, 42.455, 29.716, 255.15, 114.76], "5487:131221": [1.3559, 0, 1.7539, 8.1353, 2.4775, 0, 0, 0], "5499:132992": [1.3559, 1.3559, 1.5496, 12.203, 2.5862, 0, 0, 0], "5499:20605": [25.315, 20.011, 35.336, 86.027, 38.878, 0, 0, 0], "740:94": [32.606, 31.202, 48.756, 46.23, 48.033, 32.606, 304.63, 176.07], "740:85": [32.575, 25.964, 48.45, 44.026, 47.982, 32.575, 279.77, 138.91], "8101:124": [1.3564, 1.3564, 2.2642, 2.7128, 1.6942, 1.3564, 17.633, 2.7128], "8101:132": [1.3564, 2.7128, 1.6942, 1.3564, 2.2642, 1.3564, 17.633, 2.7128], "3955:435": [29.976, 66.906, 43.102, 19.168, 41.746, 28.015, 322.74, 156.85], "3955:6790": [30.494, 26.069, 43.193, 55.368, 43.423, 28.963, 247.11, 162.69], "730:3263": [31.695, 29.964, 48.169, 54.394, 47.498, 31.695, 280.46, 115.59], "730:114": [31.679, 41.909, 48.085, 35.307, 47.679, 31.679, 348.38, 91.152], "730:115": [31.693, 24.057, 47.821, 61.484, 48.339, 31.693, 335.66, 120.04], "730:2925": [31.709, 19.955, 47.754, 45.534, 48.233, 31.709, 326.6, 104.86], "710:2697": [26.944, 30.883, 39.155, 44.45, 40.261, 26.944, 240.46, 139.08], "710:6997": [26.943, 43.437, 39.518, 31.902, 39.985, 26.943, 231.4, 113.76], "710:2502": [26.938, 45.151, 41.083, 37.375, 38.953, 26.938, 259.41, 95.962], "710:273": [26.981, 27.966, 39.867, 20.276, 40.034, 26.981, 263.42, 87.073], "710:179": [26.871, 38.253, 39.992, 37.66, 39.715, 26.871, 259.52, 111.17], "710:167": [26.981, 36.838, 39.799, 31.466, 40.049, 26.981, 267.1, 78.061], "710:170": [26.938, 26.045, 40.088, 44.742, 39.414, 26.938, 229.87, 113.04], "710:6851": [26.932, 38.832, 39.552, 25.504, 40.301, 26.932, 217.38, 115.71], "3931:4059": [39.248, 63.63, 54.113, 48.68, 54.106, 39.248, 393.9, 167.17], "3931:2573": [39.323, 67.473, 54.527, 25.046, 53.912, 39.323, 330.82, 204.22], "3931:2574": [39.309, 42.093, 54.102, 70.966, 54.246, 39.309, 421.44, 157.49], "3931:4050": [39.323, 51.704, 54.153, 47.833, 54.154, 39.323, 353.51, 181.86], "3931:4055": [39.366, 73.869, 54.301, 41.45, 53.802, 39.366, 377.16, 148.03], "3931:3345": [39.389, 32.379, 53.973, 58.144, 54.464, 39.389, 375.52, 189.78], "740:86": [35.077, 92.526, 50.844, 25.484, 52.629, 35.077, 379.72, 194.94], "5487:5736": [30.257, 41.047, 45.289, 44.393, 47.874, 0, 0, 0], "5487:131245": [1.3575, 2.715, 1.7415, 4.0726, 2.5245, 0, 0, 0], "3954:3070": [1.3618, 1.3618, 1.7618, 2.7235, 2.9026, 1.3618, 16.341, 5.4471], "3954:121": [5.7925, 9.1394, 9.6644, 6.253, 11.434, 5.7925, 52.851, 30.507], "3954:19233": [3.3584, 6.8089, 4.6027, 6.7168, 7.2282, 3.3584, 47.653, 6.082], "3954:6418": [1.3618, 2.7235, 2.8986, 6.8089, 1.752, 1.3618, 17.703, 4.0853], "700:331": [37.794, 73.063, 53.089, 23.537, 54.541, 37.794, 368.59, 174.98], "700:362": [37.789, 75.782, 54.601, 58.264, 53.015, 37.789, 380.9, 209.54], "700:382": [37.732, 67.719, 53.603, 46.447, 53.657, 37.732, 396.58, 141.91], "700:349": [37.773, 48.961, 53.554, 46.132, 53.87, 37.773, 366.14, 162.64], "710:7868": [26.966, 24.325, 40.35, 59.984, 39.207, 26.966, 292.86, 86.546], "710:166": [26.916, 28.45, 39.567, 26.741, 39.899, 26.916, 253.75, 111.41], "3954:7277": [1.3626, 0, 1.8736, 5.4504, 2.8956, 1.3626, 8.1756, 5.4504], "3954:10382": [3.3605, 7.4483, 7.2184, 11.988, 4.7975, 3.3605, 20.163, 15.44], "3954:9865": [1.3626, 1.3626, 1.8305, 2.7252, 2.9545, 1.3626, 13.626, 2.7252], "3954:3812": [5.7806, 11.561, 12.34, 3.7941, 8.7382, 5.7806, 75.239, 13.548], "3954:21508": [1.3626, 0, 1.8199, 6.813, 2.9496, 1.3626, 12.263, 1.3626], "3954:268": [5.7806, 13.217, 9.7022, 4.863, 11.373, 5.7806, 48.052, 8.2121], "3954:3067": [1.3626, 2.7252, 1.7798, 5.4504, 3.0348, 1.3626, 21.801, 5.4504], "3954:598": [3.349, 5.4504, 7.5626, 12.657, 4.5095, 3.349, 35.707, 13.396], "3954:131786": [1.3626, 0, 1.8001, 12.263, 3.087, 1.3626, 16.351, 1.3626], "3954:2950": [3.3477, 12.263, 7.7999, 3.9703, 4.4152, 3.3477, 38.188, 9.3031], "3954:21957": [1.3626, 0, 1.7621, 8.1756, 3.2805, 1.3626, 16.351, 0], "3954:7017": [5.7891, 14.599, 11.129, 4.8598, 10.064, 5.7891, 67.209, 21.266], "23480:132359": [2.8318, 4.0883, 4.2534, 5.7698, 5.0235, 0, 0, 0], "23480:132351": [2.7509, 5.451, 4.5347, 6.8392, 4.5111, 0, 0, 0], "710:3236": [26.915, 28.204, 40.236, 54.169, 39.035, 26.915, 261.03, 99.735], "710:174": [26.968, 41.252, 39.215, 37.881, 40.675, 26.968, 239.53, 96.101], "700:361": [37.817, 60.054, 54.592, 50.377, 52.754, 37.817, 393.57, 194.4], "700:364": [37.781, 63.211, 53.666, 40.567, 53.935, 37.781, 427.56, 181.71], "3954:22272": [1.3634, 2.7268, 1.7265, 5.4537, 3.3842, 1.3634, 23.178, 4.0902], "3954:3307": [3.36, 5.4537, 6.2844, 4.7235, 6.0966, 3.36, 43.144, 12.077], "3954:9707": [1.3634, 1.3634, 1.7466, 6.8171, 3.4263, 1.3634, 16.361, 2.7268], "3954:126": [5.804, 17.695, 11.231, 7.8007, 10.162, 5.804, 58.771, 27.374], "3954:9705": [3.3485, 4.712, 4.3393, 3.9703, 8.1555, 3.3485, 34.729, 21.335], "3954:270": [1.3634, 0, 3.4938, 2.7268, 1.739, 1.3634, 10.907, 5.4537], "730:4057": [31.609, 75.327, 48.137, 69.66, 47.134, 31.609, 401.85, 146.03], "730:111": [31.756, 55.971, 47.94, 34.274, 47.978, 31.756, 358.61, 102.42], "730:17530": [31.65, 21.642, 48.391, 51.958, 47.389, 31.65, 292.22, 119.44], "730:113": [31.706, 28.547, 48.412, 66.58, 47.139, 31.706, 309.84, 89.459], "3955:1010": [29.748, 38.809, 42.876, 30.788, 41.38, 29.748, 292.74, 134.09], "3955:20043": [29.692, 17.146, 41.634, 56.443, 42.315, 29.692, 266.07, 196.14], "3931:119": [39.328, 60.821, 54.031, 54.052, 54.084, 39.328, 419.84, 158.92], "3931:3346": [39.255, 59.701, 53.844, 51.446, 54.331, 39.255, 426.25, 161.71], "3931:3956": [39.327, 50.071, 53.474, 59.037, 54.752, 39.327, 448.87, 157.74], "3931:3952": [39.309, 39.072, 53.454, 54.922, 54.768, 39.309, 408.79, 179.12], "3955:605": [29.759, 58.469, 42.637, 38.017, 41.414, 29.759, 288.83, 155], "3955:5276": [29.702, 21.036, 41.288, 40.923, 42.613, 29.702, 309, 150.92], "5487:5635": [28.754, 32.622, 44.798, 39.466, 43.65, 0, 0, 0], "5499:130910": [2.7844, 1.4204, 3.076, 8.3533, 5.3589, 0, 0, 0], "5499:131239": [1.3641, 0, 1.5508, 4.0922, 2.619, 0, 0, 0], "3955:11431": [29.707, 21.403, 41.026, 62.018, 42.867, 28.167, 264.69, 124.35], "3955:8354": [29.707, 23.546, 43.819, 50.959, 40.357, 29.707, 285.84, 139.58], "730:105": [31.812, 62.728, 48.482, 58.154, 47.339, 31.812, 318.03, 101.06], "730:3997": [31.665, 42.851, 47.654, 65.331, 47.72, 31.665, 316.48, 128.79], "730:239": [31.679, 44.46, 47.824, 49.443, 47.898, 31.679, 311.01, 88.443], "730:103": [31.724, 62.379, 47.923, 31.237, 47.806, 31.724, 258.15, 99.707], "710:169": [26.993, 63.933, 40.562, 59.343, 39.106, 26.993, 307.14, 123.32], "710:160": [26.906, 60.72, 39.261, 20.346, 40.016, 26.906, 252.76, 73.557], "3931:3337": [39.272, 47.129, 54.451, 47.005, 53.68, 39.272, 389.23, 145.52], "3931:2734": [39.323, 46.601, 54.114, 61.019, 53.947, 39.323, 420.28, 174.92], "3931:2923": [39.364, 91.756, 53.701, 45.283, 54.528, 39.364, 338, 133.3], "3931:3975": [39.269, 46.685, 53.914, 71.841, 54.114, 39.269, 387.87, 174.78], "5487:5847": [28.955, 39.425, 43.839, 34.1, 45.354, 0, 0, 0], "5487:5707": [27.486, 30.915, 42.632, 56.548, 41.923, 0, 0, 0], "5499:128250": [1.3644, 2.7288, 1.5601, 2.7288, 2.6142, 0, 0, 0], "740:83": [35.095, 136.64, 52.039, 34.446, 51.394, 35.095, 327.53, 157.47], "5487:132656": [1.3647, 0, 1.7491, 2.7295, 2.5401, 0, 0, 0], "5487:5729": [23.455, 30.72, 38.201, 47.611, 34.132, 0, 0, 0], "5487:5754": [26.601, 40.86, 39.82, 56.523, 42.082, 0, 0, 0], "5487:5688": [31.486, 51.196, 49.508, 33.324, 47.191, 0, 0, 0], "5499:131277": [1.3657, 1.3657, 1.5129, 1.3657, 2.6304, 0, 0, 0], "5499:22337": [1.366, 0, 2.6225, 5.4642, 1.5118, 0, 0, 0], "5499:131316": [1.3662, 1.3662, 1.5202, 5.4648, 2.6237, 0, 0, 0], "5487:5616": [30.276, 43.165, 45.159, 59.726, 47.84, 0, 0, 0], "3954:6325": [1.3713, 0, 1.7709, 4.1139, 3.4305, 1.3713, 4.1139, 2.7426], "3954:127": [3.3564, 6.0991, 6.0438, 5.9554, 6.4053, 3.3564, 19.995, 10.683], "3954:17491": [1.3713, 1.3713, 1.7369, 2.7426, 3.4439, 1.3713, 13.713, 2.7426], "3954:122": [5.7877, 17.535, 11.2, 13.521, 9.9654, 5.7877, 59.207, 20.408], "730:107": [31.637, 45.71, 47.068, 34.651, 48.492, 31.637, 321.41, 161.21], "730:112": [31.663, 83.061, 47.723, 31.795, 47.417, 31.663, 319.29, 152.26], "740:97": [32.711, 32.726, 48.848, 62.453, 48.084, 32.711, 300.98, 155.21], "730:104": [31.648, 78.157, 47.247, 36.609, 47.899, 31.648, 334.07, 131.07], "730:109": [31.76, 41.558, 47.822, 65.468, 47.892, 31.76, 302.67, 142.74], "700:370": [37.774, 32.077, 53.841, 64.073, 53.828, 37.774, 376.85, 147.49], "700:363": [37.774, 78.243, 53.724, 60.391, 53.587, 37.774, 371.24, 223.38], "5487:131217": [1.3733, 2.7466, 1.6962, 1.3733, 2.5465, 0, 0, 0], "5487:5759": [28.469, 42.419, 43.557, 39.214, 44.221, 0, 0, 0], "5487:5684": [27.665, 73.331, 40.273, 36.217, 44.578, 0, 0, 0], "3920:279": [1.3801, 1.3801, 2.0502, 4.1403, 1.7445, 1.3801, 11.041, 5.5203], "3920:397": [1.3802, 4.1405, 2.0383, 2.7603, 1.7864, 1.3802, 37.265, 2.7603], "3920:391": [2.8767, 1.3802, 4.2426, 1.4965, 4.3069, 2.8767, 30.845, 7.2499], "3920:302": [1.3802, 0, 1.8732, 5.5207, 2.0176, 1.3802, 13.802, 5.5207], "3920:373": [2.9384, 7.257, 4.5988, 7.6132, 4.2344, 2.9384, 18.833, 10.017], "3920:388": [2.9474, 7.088, 4.3722, 7.4622, 4.4966, 2.9474, 25.521, 13.544], "3920:338": [2.9384, 5.6988, 4.5212, 3.1165, 4.5037, 2.9384, 32.501, 5.5207], "3920:337": [4.9365, 15.394, 7.4495, 8.9324, 7.8844, 4.9365, 43.872, 12.133], "3920:393": [1.3803, 0, 2.0238, 2.7605, 2.157, 1.3803, 6.9013, 9.6618], "3920:357": [2.8855, 7.2763, 4.4135, 9.0316, 4.368, 2.8855, 18.943, 12.672], "5499:131247": [1.3809, 0, 1.5426, 5.5237, 2.6437, 0, 0, 0], "24079:132601": [2.8314, 1.4445, 4.3004, 2.7738, 4.2827, 0, 0, 0], "24079:133076": [6.1604, 4.4721, 9.5872, 9.8683, 9.951, 0, 0, 0], "24079:20108": [2.8213, 0, 4.1251, 7.1722, 4.2405, 0, 0, 0], "24079:131827": [6.1491, 10.5, 9.457, 10.054, 9.5611, 0, 0, 0], "24079:133077": [2.8317, 1.4447, 4.0947, 12.887, 4.2247, 0, 0, 0], "24079:20836": [6.1609, 17.914, 9.8654, 9.6675, 9.3644, 0, 0, 0], "24079:131817": [2.8314, 1.3869, 4.0668, 4.3335, 4.2203, 0, 0, 0], "24079:131632": [10.333, 14.764, 16.565, 14.314, 16.105, 4.173, 40.505, 0], "24079:131648": [2.831, 4.218, 4.1025, 5.6049, 4.2496, 0, 0, 0], "24079:133078": [6.1595, 12.194, 9.5627, 12.641, 9.5412, 0, 0, 0], "24079:131818": [2.8316, 1.4445, 4.0763, 4.2186, 4.2606, 0, 0, 0], "24079:20116": [6.1608, 4.2186, 9.8194, 3.0757, 9.4935, 0, 0, 0], "24458:20107": [1.3872, 2.7745, 3.251, 0, 1.8374, 0, 0, 0], "24458:131635": [1.3872, 0, 1.8374, 2.7745, 3.251, 0, 0, 0], "24458:20113": [2.8322, 4.1622, 5.2068, 7.1091, 5.1217, 0, 0, 0], "24458:19258": [1.3876, 1.3876, 1.8747, 1.3876, 3.2331, 0, 0, 0], "24079:20096": [2.8324, 4.22, 3.9596, 5.7221, 4.4508, 0, 0, 0], "24079:20984": [10.312, 13.945, 16.5, 29.686, 16.217, 4.15, 49.8, 10.453], "24079:131649": [6.1591, 11.617, 9.5206, 18.897, 9.6728, 0, 0, 0], "24079:131642": [2.8296, 5.7137, 4.3794, 9.9854, 3.9172, 0, 0, 0], "24458:21128": [2.8329, 5.6659, 5.1191, 1.4452, 5.0888, 0, 0, 0], "24079:20112": [6.1615, 15.808, 9.323, 12.871, 9.9051, 0, 0, 0], "24079:133075": [2.8322, 1.3877, 4.3739, 12.546, 4.0787, 0, 0, 0], "24458:19970": [2.8327, 8.384, 5.0614, 2.7757, 5.1736, 1.4448, 13.003, 4.3345], "24458:21428": [2.8327, 2.7757, 5.1736, 8.384, 5.0614, 1.4448, 13.003, 4.3345], "22902:8346": [2.9803, 2.9803, 4.2622, 3.1848, 4.407, 2.9803, 31.395, 16.698], "22902:22344": [1.3879, 0, 1.7391, 1.3879, 2.316, 1.3879, 13.879, 5.5517], "24079:20094": [2.8324, 1.4445, 4.325, 12.718, 4.2949, 0, 0, 0], "24079:20109": [10.335, 28.977, 16.191, 8.4818, 16.885, 4.173, 40.505, 0], "3920:361": [4.8942, 7.6705, 7.2484, 8.8049, 7.882, 4.8942, 63.183, 28.895], "3920:367": [2.9464, 8.4991, 4.4788, 6.0629, 4.7156, 2.9464, 45.414, 13.514], "3920:394": [1.3882, 0, 2.1063, 5.553, 2.1726, 1.3882, 11.106, 0], "3920:368": [7.6321, 23.817, 11.9, 2.0095, 12.208, 7.6321, 70.447, 20.778], "24079:131815": [10.346, 33.264, 16.367, 10.176, 16.541, 4.1855, 30.63, 20.928], "24079:131631": [2.8324, 2.8324, 4.4743, 12.662, 4.2289, 0, 0, 0], "5487:132653": [1.3886, 1.3886, 1.7215, 2.7772, 2.5736, 0, 0, 0], "8107:9744": [1.3893, 2.7787, 1.7185, 0, 2.3807, 1.3893, 15.283, 5.5573], "5487:131216": [1.3899, 0, 1.7186, 9.7294, 2.5853, 0, 0, 0], "8312:2688": [13.424, 33.607, 18.827, 4.8939, 18.755, 12.034, 123.26, 44.415], "8312:4132": [1.3901, 0, 1.7925, 4.1703, 2.1837, 0, 0, 0], "8312:19197": [1.3901, 1.3901, 2.2388, 4.1703, 1.7428, 0, 0, 0], "8312:6072": [13.153, 22.542, 18.028, 24.625, 18.536, 10.024, 80.368, 43.291], "5499:131725": [1.3901, 0, 1.5517, 6.9504, 2.6691, 0, 0, 0], "5499:131300": [28.006, 38.738, 40.52, 19.434, 40.807, 0, 0, 0], "5487:132658": [1.3956, 1.3956, 1.717, 2.7912, 2.6296, 0, 0, 0], "3920:363": [2.9014, 11.824, 4.4379, 4.5158, 4.4861, 2.9014, 28.796, 4.4067], "3920:370": [4.9524, 8.8633, 7.8009, 5.1143, 7.6821, 4.9524, 51.553, 10.345], "3920:3802": [1.3963, 0, 2.1988, 4.1889, 2.104, 1.3963, 19.548, 2.7926], "5499:131314": [1.397, 1.397, 1.538, 1.397, 2.6676, 0, 0, 0], "8107:8": [3.1086, 4.1919, 4.5738, 3.1086, 4.6869, 3.1086, 26.894, 23.157], "8107:10060": [1.3973, 1.3973, 1.7497, 4.1919, 2.3373, 1.3973, 9.7811, 11.178], "5499:132668": [1.3976, 0, 1.5563, 2.7953, 2.6439, 0, 0, 0], "5487:22020": [2.8463, 1.3982, 3.4246, 18.476, 5.5625, 0, 0, 0], "5487:132409": [1.3986, 1.3986, 1.695, 6.9932, 2.7027, 0, 0, 0], "720:132": [28.206, 62.935, 46.164, 26.646, 46.804, 28.206, 287.93, 75.867], "720:134": [28.227, 44.16, 45.847, 50.179, 47.414, 28.227, 346.37, 115.51], "20922:1423": [2.9991, 4.2131, 5.2842, 7.4025, 4.2116, 0, 0, 0], "20922:131444": [1.4044, 4.2131, 1.7492, 4.2131, 2.3714, 0, 0, 0], "5487:5840": [28.042, 46.009, 42.137, 56.136, 44.149, 0, 0, 0], "5487:5711": [27.837, 32.671, 41.534, 45.468, 44.177, 0, 0, 0], "5487:5737": [25.727, 26.589, 40.217, 27.258, 38.994, 0, 0, 0], "5487:5749": [27.733, 36.437, 43.755, 31.616, 41.602, 0, 0, 0], "5487:5698": [26.19, 30.541, 40.684, 33.407, 39.881, 0, 0, 0], "5487:132661": [1.4057, 0, 1.7096, 7.0286, 2.7367, 0, 0, 0], "5487:5669": [27.032, 32.36, 41.643, 25.397, 41.716, 0, 0, 0], "5499:131243": [2.9359, 0, 3.2368, 23.363, 5.5909, 0, 0, 0], "20956:21145": [27.076, 34.603, 40.434, 40.744, 39.487, 27.076, 221.92, 105.67], "20956:21424": [27.068, 24.321, 39.627, 40.057, 40.491, 27.068, 247.53, 90.364], "20956:21428": [27.066, 32.807, 40.171, 39.025, 39.528, 27.066, 243.69, 113.22], "20956:21175": [27.047, 40.877, 40.148, 37.248, 39.394, 27.047, 237.05, 114.74], "20922:21628": [3.003, 7.2314, 5.4127, 3.1871, 4.2726, 0, 0, 0], "20922:133197": [1.4095, 0, 1.8306, 5.6378, 2.4437, 0, 0, 0], "720:598": [28.239, 24.007, 47.603, 73.955, 45.535, 28.239, 260.36, 128.82], "720:125": [28.233, 45.621, 45.459, 57.098, 48.122, 28.233, 330.59, 137.07], "720:122": [28.222, 46.558, 46.449, 38.581, 47.227, 28.222, 323.71, 124.34], "720:7911": [28.308, 51.78, 46.944, 48.144, 46.817, 28.308, 300.32, 109.85], "720:2950": [28.239, 53.113, 47.687, 62.307, 45.404, 28.239, 303.82, 107.17], "720:3307": [28.211, 41.802, 47.221, 51.693, 46.409, 28.211, 264.24, 87.563], "720:11420": [28.248, 75.218, 46.282, 47.979, 47.294, 28.248, 319.31, 81.462], "720:268": [28.225, 38.307, 45.946, 69.184, 47.65, 28.225, 342.86, 145.32], "720:10388": [28.238, 54.883, 46.342, 56.277, 46.79, 28.238, 336.13, 120.19], "720:131": [28.289, 74.254, 47.17, 38.281, 46.504, 28.289, 302.5, 134.48], "20956:21376": [27.07, 22.551, 40.407, 37.849, 39.148, 27.07, 233.29, 107.36], "20956:21154": [27.013, 38.988, 40.075, 35.517, 39.329, 27.013, 222.88, 89.18], "24079:20102": [6.2121, 3.1024, 9.9941, 8.3324, 10.032, 0, 0, 0], "24079:133074": [2.8551, 0, 4.5403, 1.444, 4.4555, 0, 0, 0], "20922:132839": [1.4115, 0, 2.552, 5.646, 1.7764, 0, 0, 0], "20922:22051": [9.8193, 18.833, 15.595, 20.159, 15.635, 0, 0, 0], "20922:133193": [7.2024, 12.526, 11.93, 5.3192, 11.012, 0, 0, 0], "20922:21626": [1.4115, 1.4115, 1.8946, 4.2345, 2.4741, 0, 0, 0], "20922:21617": [3.0135, 4.425, 5.4787, 3.204, 4.4154, 0, 0, 0], "20922:132843": [1.4115, 0, 1.8803, 2.823, 2.5263, 0, 0, 0], "20922:21611": [3.0043, 8.6502, 5.0468, 4.597, 4.7124, 0, 0, 0], "20922:9810": [1.4115, 1.4115, 1.8262, 7.0575, 2.5349, 0, 0, 0], "5499:132823": [1.4115, 7.0575, 1.5412, 2.823, 2.7106, 0, 0, 0], "720:124": [28.241, 44.78, 46.462, 28.069, 47.121, 28.241, 297.34, 115.55], "720:127": [28.236, 29.048, 45.661, 55.407, 47.574, 28.236, 268.04, 126.65], "20956:21425": [27.031, 40.922, 39.72, 67.895, 39.867, 27.031, 260.89, 108.27], "20956:21140": [27.058, 17.475, 39.832, 46.552, 39.781, 27.058, 278.66, 125.52], "20922:3713": [1.4125, 0, 2.6606, 1.4125, 1.8197, 0, 0, 0], "20922:21616": [4.8958, 7.8127, 7.4461, 1.8832, 8.3167, 0, 0, 0], "23284:22174": [12.859, 17.465, 20.562, 27.388, 20.643, 11.255, 124.57, 48.535], "5487:132921": [1.4135, 0, 1.6713, 12.722, 2.758, 0, 0, 0], "5487:5717": [40.203, 103.95, 61.019, 34.092, 62.326, 0, 0, 0], "5487:132663": [3.2259, 0, 3.878, 23.995, 6.0866, 0, 0, 0], "5499:132491": [1.4139, 0, 1.5536, 8.4832, 2.7135, 0, 0, 0], "5487:132657": [1.4142, 0, 1.6731, 2.8284, 2.7894, 0, 0, 0], "5499:130913": [1.4149, 0, 1.5502, 9.9043, 2.7237, 0, 0, 0], "20956:21372": [27.059, 40.332, 39.821, 40.202, 39.917, 27.059, 238.36, 123.3], "20956:21149": [27.01, 35.582, 38.664, 53.186, 40.762, 27.01, 248.46, 96.738], "20922:132837": [1.4186, 0, 2.6008, 4.2559, 1.8192, 0, 0, 0], "20922:132838": [3.0122, 5.8495, 4.2731, 6.3741, 5.5221, 0, 0, 0], "720:126": [28.312, 59.165, 48.229, 30.695, 45.772, 28.312, 242.5, 99.69], "720:137": [28.225, 48.207, 46.825, 50.48, 46.501, 28.225, 289.96, 94.743], "20956:21378": [27.549, 27.191, 41.006, 46.775, 40.296, 27.549, 290.63, 101.96], "20956:21374": [27.06, 22.25, 39.744, 49.236, 40.282, 27.06, 240.52, 127.46], "720:3841": [28.258, 68.588, 47.839, 55.025, 45.489, 28.258, 286.27, 111.31], "720:133": [28.273, 24.045, 46.878, 46.471, 46.582, 28.273, 257.4, 89.458], "20922:132847": [1.4197, 0, 2.5397, 8.518, 1.886, 0, 0, 0], "20922:132868": [3.0217, 11.722, 4.891, 4.806, 5.058, 0, 0, 0], "20922:132830": [1.4197, 1.4197, 2.4741, 5.6787, 2.0575, 0, 0, 0], "20922:133196": [4.9049, 12.368, 7.7838, 5.1861, 8.182, 0, 0, 0], "20922:132832": [4.8942, 12.904, 8.5957, 5.3472, 7.4648, 0, 0, 0], "20922:132836": [1.4197, 0, 2.1488, 1.4197, 2.4475, 0, 0, 0], "20922:131437": [1.4197, 0, 2.4223, 5.6787, 2.0961, 0, 0, 0], "20922:22394": [4.8855, 9.1445, 7.5177, 3.7276, 8.7108, 0, 0, 0], "20922:132833": [3.0217, 7.0983, 4.841, 4.806, 5.0402, 0, 0, 0], "20922:132845": [1.4197, 0, 2.1821, 7.0983, 2.3641, 0, 0, 0], "20922:22393": [3.0217, 1.4197, 5.3641, 3.204, 4.6294, 0, 0, 0], "20922:21699": [1.4197, 0, 2.131, 1.4197, 2.4751, 0, 0, 0], "20922:132848": [1.4197, 2.8393, 2.4509, 7.0983, 2.0823, 0, 0, 0], "20922:132863": [3.0217, 8.7003, 5.1094, 7.6453, 4.9667, 0, 0, 0], "20922:132864": [1.4197, 0, 2.4596, 1.4197, 2.1947, 0, 0, 0], "20922:21609": [4.8949, 4.6236, 8.0146, 3.4753, 8.1816, 0, 0, 0], "20922:21627": [3.0213, 1.4197, 5.2824, 6.4064, 4.6483, 0, 0, 0], "20922:21599": [1.4197, 0, 2.1777, 1.4197, 2.4057, 0, 0, 0], "20922:131439": [3.0217, 3.0217, 4.9241, 9.6119, 5.0199, 0, 0, 0], "20922:21693": [1.4197, 0, 2.1311, 1.4197, 2.3846, 0, 0, 0], "20922:133251": [3.0217, 4.259, 4.8713, 3.204, 4.9403, 0, 0, 0], "20922:132862": [1.4197, 0, 2.0864, 4.259, 2.3643, 0, 0, 0], "20922:132844": [1.4197, 1.4197, 2.4033, 4.259, 2.0435, 0, 0, 0], "20922:21606": [4.9073, 14.156, 8.118, 3.022, 7.6866, 0, 0, 0], "20922:21600": [1.4197, 1.4197, 2.3835, 4.259, 2.0882, 0, 0, 0], "20922:21595": [3.0217, 4.259, 5.0265, 4.6236, 4.9256, 0, 0, 0], "20922:132867": [1.4197, 0, 2.3644, 4.259, 2.1312, 0, 0, 0], "20922:133190": [3.0217, 4.259, 4.6751, 4.806, 5.3716, 0, 0, 0], "20922:22335": [1.4197, 1.4197, 2.3186, 2.8393, 2.1725, 0, 0, 0], "20922:21596": [3.0143, 6.0287, 4.6349, 1.4197, 5.2313, 0, 0, 0], "20922:133192": [3.0217, 2.8393, 4.8505, 8.0099, 5.0932, 0, 0, 0], "20922:22396": [1.4197, 0, 2.1852, 2.8393, 2.3015, 0, 0, 0], "20922:132860": [1.4197, 0, 2.3115, 11.357, 2.1445, 0, 0, 0], "20922:132859": [3.0217, 11.357, 4.6926, 1.602, 5.2904, 0, 0, 0], "20922:132852": [1.4197, 0, 2.2691, 4.259, 2.3133, 0, 0, 0], "20922:132849": [7.2008, 9.3277, 11.832, 3.8979, 11.309, 0, 0, 0], "20922:21597": [3.0217, 6.2256, 5.1924, 3.204, 4.8692, 0, 0, 0], "20922:132857": [1.4197, 0, 2.3484, 1.4197, 2.2283, 0, 0, 0], "20922:131442": [1.4197, 0, 2.214, 5.6787, 2.307, 0, 0, 0], "20922:21692": [4.8945, 17.163, 7.973, 5.3476, 8.0332, 0, 0, 0], "20922:132861": [1.4197, 0, 2.1755, 1.4197, 2.3656, 0, 0, 0], "20922:22063": [4.8948, 3.0224, 8.1708, 5.6171, 8.0342, 0, 0, 0], "20922:133199": [3.0201, 7.0983, 5.0673, 1.6004, 4.7983, 0, 0, 0], "20922:133191": [1.4197, 0, 2.3495, 7.0983, 2.1383, 0, 0, 0], "20922:132772": [3.0126, 4.4323, 5.1608, 1.4197, 4.7978, 0, 0, 0], "20922:133200": [1.4197, 1.4197, 2.3101, 2.8393, 2.2216, 0, 0, 0], "20922:21701": [7.1975, 14.843, 11.892, 6.209, 11.419, 0, 0, 0], "20922:132842": [1.4197, 0, 2.2955, 4.259, 2.2317, 0, 0, 0], "20922:22397": [3.022, 3.022, 4.8339, 8.0119, 5.1594, 0, 0, 0], "20922:131445": [1.4197, 0, 2.2582, 1.4197, 2.2647, 0, 0, 0], "20922:133243": [1.4197, 0, 2.2511, 1.4197, 2.2222, 0, 0, 0], "20922:21604": [3.0054, 3.0054, 5.2263, 6.3427, 4.6129, 0, 0, 0], "20922:132894": [5.3157, 13.506, 8.0083, 13.982, 8.914, 0, 0, 0], "20922:132870": [1.4197, 0, 2.2096, 7.0983, 2.2157, 0, 0, 0], "20922:132865": [1.4197, 1.4197, 2.2914, 5.6787, 2.1754, 0, 0, 0], "20922:133195": [3.0217, 8.8827, 4.6961, 6.2256, 5.2555, 0, 0, 0], "20922:21700": [7.198, 20.337, 11.908, 1.6008, 11.287, 0, 0, 0], "20922:132851": [1.4197, 0, 2.2289, 11.357, 2.278, 0, 0, 0], "20956:20091": [27.045, 101.99, 39.593, 16.285, 40.007, 27.045, 293.84, 74.651], "20956:131393": [27.602, 34.685, 40.707, 34.336, 40.708, 27.602, 266.25, 102.96], "3955:21969": [29.847, 53.288, 42.876, 50.832, 41.465, 28.333, 260.35, 163.79], "20956:21128": [27.023, 86.241, 39.786, 45.603, 39.453, 27.023, 226.5, 86.344], "20956:20093": [27.045, 53.342, 39.36, 23.647, 40.647, 27.045, 257.25, 114.77], "5499:131209": [1.4207, 1.4207, 1.5196, 2.8414, 2.7313, 0, 0, 0], "5487:132655": [1.4214, 0, 1.666, 5.6855, 2.7702, 0, 0, 0], "23284:2681": [16.906, 31.415, 27.111, 16.927, 27.326, 15.301, 134.23, 80.705], "5499:132443": [1.4221, 1.4221, 1.5281, 0, 2.7553, 0, 0, 0], "5499:130911": [2.8777, 1.4224, 3.0864, 10.121, 5.5588, 0, 0, 0], "5487:132411": [1.4227, 0, 1.6938, 9.9592, 2.8193, 0, 0, 0], "24455:8293": [1.4265, 1.4265, 2.4921, 0, 1.7231, 0, 0, 0], "24455:131862": [1.4265, 0, 1.7231, 1.4265, 2.4921, 0, 0, 0], "3955:443": [29.912, 70.335, 42.46, 14.129, 41.895, 26.859, 252.8, 123.97], "23284:20890": [12.877, 15.437, 20.718, 32.679, 20.62, 11.262, 99.76, 37.829], "5487:132552": [1.4306, 0, 1.7254, 2.8613, 2.8082, 0, 0, 0], "3957:18379": [3.059, 5.7474, 5.1344, 15.851, 4.6414, 0, 0, 0], "3957:131500": [1.4369, 2.8737, 1.7884, 5.7474, 2.4588, 0, 0, 0], "3957:10600": [3.059, 10.614, 5.2873, 7.9255, 4.6486, 0, 0, 0], "3957:133007": [1.4369, 1.4369, 1.8237, 5.7474, 2.5656, 0, 0, 0], "3957:8487": [1.4369, 0, 2.6657, 2.8737, 1.8115, 0, 0, 0], "3957:8491": [3.059, 12.607, 4.4007, 1.6222, 5.6624, 0, 0, 0], "3957:8486": [1.4369, 0, 2.5844, 4.3106, 1.8439, 0, 0, 0], "3957:19318": [5.0566, 7.5549, 8.451, 9.6125, 8.7832, 1.9976, 21.974, 3.9952], "3957:8510": [1.4369, 0, 2.5079, 1.4369, 1.917, 0, 0, 0], "3957:7049": [5.7247, 15.923, 9.6322, 15.529, 9.7474, 2.6657, 23.991, 0], "3957:133106": [1.4369, 0, 2.4358, 5.7474, 1.9032, 0, 0, 0], "3957:132996": [3.059, 5.7474, 4.5348, 1.6222, 5.4551, 0, 0, 0], "3957:17985": [1.4369, 0, 2.3677, 5.7474, 2.0107, 0, 0, 0], "3957:17992": [3.4234, 5.7474, 5.5708, 9.9328, 6.0213, 1.9866, 15.893, 0], "3957:132997": [1.4369, 2.8737, 2.3033, 5.7474, 2.1124, 0, 0, 0], "3957:10397": [5.0451, 18.725, 8.621, 6.8459, 8.5805, 1.9861, 21.847, 15.889], "3957:7046": [7.4877, 16.164, 12.766, 20.832, 13.178, 4.4287, 41.422, 17.281], "3957:8493": [1.4369, 1.4369, 2.2087, 2.8737, 2.3183, 0, 0, 0], "3957:21516": [3.059, 4.3106, 5.3075, 4.6812, 4.8917, 0, 0, 0], "3957:18838": [1.4369, 1.4369, 2.1889, 4.3106, 2.3327, 0, 0, 0], "3957:18377": [1.4369, 5.7474, 2.3824, 2.8737, 2.17, 0, 0, 0], "3957:133005": [1.4369, 2.8737, 2.17, 5.7474, 2.3824, 0, 0, 0], "5499:131332": [1.4369, 1.4369, 1.5341, 7.1843, 2.8005, 0, 0, 0], "3954:131785": [1.4371, 0, 1.866, 7.1856, 3.5456, 1.4371, 27.305, 1.4371], "3954:124": [5.8692, 18.036, 11.149, 16.201, 10.507, 5.8692, 73.003, 14.274], "5487:131341": [3.0624, 0, 3.6611, 12.064, 5.8644, 0, 0, 0], "5487:5704": [30.684, 57.225, 46.596, 43.949, 47.564, 0, 0, 0], "5487:131323": [2.9438, 0, 3.5027, 33.618, 5.8024, 0, 0, 0], "5487:132374": [1.4448, 0, 1.7452, 4.3345, 2.8933, 0, 0, 0], "3957:8489": [3.0673, 11.915, 5.2524, 3.0673, 4.9825, 0, 0, 0], "3957:9992": [1.4452, 1.4452, 2.1985, 8.6711, 2.482, 0, 0, 0], "3957:133105": [1.4452, 1.4452, 2.6305, 2.8904, 2.1805, 0, 0, 0], "3957:15682": [3.0673, 2.8904, 4.9204, 7.9338, 5.4699, 0, 0, 0], "3957:11171": [1.4452, 2.8904, 2.6028, 5.7807, 2.1972, 0, 0, 0], "3957:132995": [3.4428, 7.7783, 5.7245, 8.8831, 6.3657, 1.9976, 21.974, 7.9904], "3957:20121": [1.4452, 0, 2.6094, 2.8904, 2.2793, 0, 0, 0], "3957:8507": [3.0767, 7.785, 5.1214, 0, 5.5436, 0, 0, 0], "3957:18380": [3.0673, 7.2259, 5.4403, 1.6222, 5.0526, 0, 0, 0], "3957:7068": [1.4452, 0, 2.2931, 7.2259, 2.551, 0, 0, 0], "3957:132993": [1.4452, 1.4452, 2.6534, 2.8904, 2.2429, 0, 0, 0], "3957:10411": [1.4452, 2.8904, 2.2429, 1.4452, 2.6534, 0, 0, 0], "3957:132994": [1.4452, 0, 2.6275, 5.7807, 2.2568, 0, 0, 0], "3957:150": [3.0673, 7.4029, 5.0193, 3.2443, 5.4067, 0, 0, 0], "3957:132998": [3.0767, 7.4123, 5.528, 4.3355, 5.3033, 0, 0, 0], "3957:133001": [1.4452, 4.3355, 2.3309, 5.7807, 2.5724, 0, 0, 0], "3957:8511": [3.0673, 4.5125, 5.6351, 11.178, 4.9613, 0, 0, 0], "3957:133102": [1.4452, 1.4452, 2.3722, 2.8904, 2.6384, 0, 0, 0], "3957:133000": [1.4452, 0, 2.6435, 7.2259, 2.3536, 0, 0, 0], "3957:133104": [3.0767, 8.8575, 5.2265, 4.8947, 5.5336, 0, 0, 0], "3957:7048": [5.0859, 11.803, 9.1231, 9.6682, 8.8099, 2.0092, 16.073, 12.055], "3957:11149": [1.4452, 0, 2.4499, 2.8904, 2.5912, 0, 0, 0], "3957:133003": [1.4452, 0, 2.5971, 10.116, 2.4025, 0, 0, 0], "3957:11813": [3.0767, 10.116, 5.3749, 1.6316, 5.5527, 0, 0, 0], "3957:17982": [1.4452, 1.4452, 2.5477, 4.3355, 2.5492, 0, 0, 0], "3957:7065": [5.0649, 9.202, 9.1157, 11.058, 8.8214, 1.9976, 21.974, 9.988], "3957:20177": [1.4452, 0, 2.5271, 1.4452, 2.5827, 0, 0, 0], "3957:8503": [5.0765, 3.0673, 9.2897, 6.0275, 8.6137, 2.0092, 18.082, 4.0183], "3957:8609": [7.496, 12.503, 13.067, 7.2932, 13.455, 4.4287, 51.146, 17.281], "3957:9994": [1.4452, 0, 2.5619, 2.8904, 2.4808, 0, 0, 0], "3954:7013": [1.4454, 1.4454, 1.8451, 5.7818, 3.6319, 1.4454, 11.564, 0], "3954:132": [5.8749, 32.359, 10.423, 5.8749, 11.15, 5.8749, 43.003, 14.853], "5487:131335": [1.4459, 0, 1.7378, 2.8918, 2.8955, 0, 0, 0], "3956:119": [1.4539, 2.9078, 1.6027, 1.4539, 2.8329, 1.4539, 11.631, 4.3617], "5499:132484": [1.4547, 0, 2.8047, 2.9094, 1.5643, 0, 0, 0], "23284:10311": [21.445, 64.006, 34.342, 34.715, 34.671, 18.224, 178.95, 89.173], "5487:131220": [1.4553, 0, 1.727, 7.2765, 2.9317, 0, 0, 0], "18000:132881": [3, 2.9215, 4.3736, 6, 4.0614, 0, 0, 0], "18000:132893": [6.8365, 7.9632, 9.2094, 6.848, 9.5438, 0, 0, 0], "18000:133107": [6.8146, 10.156, 9.575, 12.51, 9.2122, 0, 0, 0], "18000:132896": [2.9915, 2.9915, 4.1761, 4.3822, 4.4555, 0, 0, 0], "18000:133124": [6.8349, 4.8744, 9.6307, 12.991, 9.2161, 0, 0, 0], "18000:21363": [2.9917, 1.4609, 4.1383, 2.9917, 4.4765, 0, 0, 0], "18000:132892": [2.9913, 1.4609, 4.5824, 1.4609, 4.1665, 0, 0, 0], "18000:7979": [6.8156, 5.363, 9.3112, 9.1095, 9.6325, 0, 0, 0], "2391:133210": [2.9924, 1.4616, 3.9283, 9.0462, 3.9269, 0, 0, 0], "2391:8392": [14.363, 25.807, 18.49, 4.1571, 17.329, 7.5567, 49.893, 20.726], "2391:133222": [4.884, 7.9595, 6.5395, 0, 5.9226, 0, 0, 0], "2391:133223": [2.9994, 0, 4.0992, 6.0749, 3.8647, 0, 0, 0], "18000:133123": [1.4616, 2.9232, 2.5056, 1.4616, 1.8257, 0, 0, 0], "18000:133114": [5.2756, 9.2657, 7.0274, 12.326, 7.4874, 0, 0, 0], "8097:21053": [25.778, 64.048, 38.621, 39.596, 39.656, 25.778, 286.79, 77.841], "8097:20061": [25.802, 29.463, 39.54, 25.333, 39.428, 25.802, 227.11, 80.275], "2391:19417": [3.0012, 3.0012, 3.9044, 4.6177, 4.1277, 0, 0, 0], "2391:18822": [12.486, 6.5019, 15.382, 21.293, 15.65, 7.6011, 43.106, 20.009], "23480:132339": [3.055, 9.0345, 5.4018, 7.7028, 4.5581, 0, 0, 0], "23480:132354": [1.4622, 2.9245, 2.17, 5.8489, 2.613, 0, 0, 0], "23480:132819": [4.7819, 6.3747, 8.0375, 5.0466, 7.617, 0, 0, 0], "23480:132949": [3.055, 2.9245, 5.0088, 4.6478, 4.9785, 0, 0, 0], "23480:133368": [1.4622, 0, 2.6124, 1.4622, 2.1628, 0, 0, 0], "20955:21637": [24.311, 53.136, 38.232, 48.166, 38.938, 24.311, 205.24, 72.849], "20955:19256": [24.074, 127.24, 37.552, 15.365, 38.126, 24.074, 240.35, 75.796], "5487:131310": [1.4641, 1.4641, 1.727, 4.3923, 2.9579, 0, 0, 0], "20115:133011": [1.4678, 0, 2.5072, 1.4678, 1.8335, 0, 0, 0], "20115:133031": [3.3855, 1.4678, 5.0787, 3.8355, 6.2817, 0, 0, 0], "20115:133128": [4.869, 10.462, 8.3716, 14.223, 7.6654, 0, 0, 0], "20115:133014": [1.4678, 1.4678, 1.8217, 5.8712, 2.4258, 0, 0, 0], "20115:21396": [7.4553, 11.671, 13.058, 19.26, 12.402, 0, 0, 0], "20115:133024": [1.4678, 0, 1.8105, 1.4678, 2.5341, 0, 0, 0], "23480:649": [10.057, 15.096, 16.327, 6.6528, 16.411, 0, 0, 0], "8097:19970": [25.772, 71.275, 39.332, 14.585, 39.388, 25.772, 277.88, 58.223], "8097:20707": [25.838, 25.157, 39.077, 37.81, 39.636, 25.838, 281.12, 52.513], "23480:10182": [1.4683, 1.4683, 2.6135, 2.9366, 2.1681, 0, 0, 0], "20115:133125": [1.4683, 2.9366, 2.5031, 10.278, 1.7566, 0, 0, 0], "20115:133012": [4.8698, 24.389, 7.8589, 10.082, 8.4518, 0, 0, 0], "23480:132343": [4.6194, 6.2672, 7.3422, 4.7437, 7.733, 0, 0, 0], "20115:21357": [4.8702, 9.3987, 8.3308, 5.2119, 8.4273, 0, 0, 0], "20115:21358": [1.4685, 1.4685, 2.0086, 2.937, 2.5158, 0, 0, 0], "20115:21359": [1.4685, 1.4685, 2.5279, 5.874, 1.9931, 0, 0, 0], "20115:22188": [2.9974, 5.874, 4.5675, 4.5263, 4.9757, 0, 0, 0], "20115:133027": [1.4685, 0, 2.4983, 5.874, 2.1016, 0, 0, 0], "20115:133017": [1.4685, 5.874, 2.1016, 0, 2.4983, 0, 0, 0], "2391:132909": [2.9979, 0, 3.7942, 4.4666, 3.895, 0, 0, 0], "2391:18832": [14.414, 19.812, 17.206, 7.6558, 18.179, 7.571, 63.61, 32.58], "2391:133215": [6.8103, 6.0565, 8.5162, 9.6655, 8.5649, 0, 0, 0], "2391:132934": [2.9979, 0, 3.92, 6.0565, 3.7003, 0, 0, 0], "18000:133108": [2.9992, 0, 4.5364, 1.4687, 4.1164, 0, 0, 0], "18000:22425": [14.435, 22.248, 19.159, 16.511, 20.239, 7.6112, 58.798, 20.025], "18000:132890": [2.9899, 0, 4.6223, 5.9797, 4.1491, 0, 0, 0], "18000:19159": [14.397, 19.355, 20.13, 13.975, 19.268, 7.583, 65.721, 15.166], "18000:132889": [2.9994, 0, 4.3653, 10.529, 4.0984, 0, 0, 0], "18000:18827": [14.371, 43.139, 18.977, 10.176, 20.003, 7.5575, 81.063, 15.231], "18000:8062": [12.648, 13.065, 17.906, 13.056, 16.573, 7.7684, 49.41, 20.821], "18000:133118": [3.0074, 0, 4.17, 6.0147, 4.2199, 0, 0, 0], "20115:21394": [1.4688, 2.9375, 2.4278, 4.4063, 2.2033, 0, 0, 0], "20115:131426": [3.0357, 7.5401, 5.1953, 7.6382, 4.9746, 0, 0, 0], "20115:133127": [1.4688, 0, 2.4413, 2.9375, 2.2617, 0, 0, 0], "20115:133030": [2.9979, 5.9957, 4.7226, 13.762, 4.9612, 0, 0, 0], "20115:22196": [4.9081, 9.1073, 8.1921, 13.561, 8.7779, 0, 0, 0], "20115:133029": [1.4689, 2.9377, 2.2801, 4.4066, 2.3791, 0, 0, 0], "23480:3165": [1.469, 0, 2.5991, 2.9381, 2.1588, 0, 0, 0], "23480:21179": [3.0544, 4.5235, 4.5408, 3.1708, 5.3747, 0, 0, 0], "23480:21711": [8.5683, 22.544, 14.111, 7.0644, 13.72, 0, 0, 0], "23480:132340": [1.469, 0, 2.5934, 2.9381, 2.1554, 0, 0, 0], "23480:132347": [1.469, 1.469, 2.5842, 4.4071, 2.1666, 0, 0, 0], "23480:20769": [2.9741, 1.5051, 4.8409, 3.0102, 4.8091, 0, 0, 0], "23480:7162": [2.9654, 0, 4.8427, 1.4964, 4.7886, 0, 0, 0], "23480:133365": [1.469, 0, 2.5686, 2.9381, 2.1615, 0, 0, 0], "23480:10165": [3.0618, 4.4071, 4.5735, 4.7783, 5.3633, 0, 0, 0], "23480:3604": [4.5582, 7.551, 7.6008, 4.6545, 7.2071, 0, 0, 0], "23480:133367": [1.469, 1.469, 2.1672, 2.9381, 2.5533, 0, 0, 0], "23480:2808": [1.469, 2.9381, 2.5543, 4.4071, 2.1655, 0, 0, 0], "23480:132350": [6.6611, 17.977, 10.334, 6.4032, 11.299, 0, 0, 0], "23480:20213": [3.0618, 9.0616, 5.0102, 6.2473, 4.9216, 0, 0, 0], "23480:132345": [4.7887, 7.8505, 7.9368, 5.0466, 7.6257, 0, 0, 0], "23480:354": [8.5672, 26.948, 14.523, 10.913, 13.347, 0, 0, 0], "23480:20198": [1.469, 1.469, 2.1927, 8.8142, 2.5678, 0, 0, 0], "23480:132353": [8.1489, 12.677, 13.026, 9.8871, 13.512, 0, 0, 0], "23480:3631": [2.9568, 2.9568, 4.7868, 4.4446, 4.8444, 0, 0, 0], "23480:3921": [6.2778, 5.9583, 9.8168, 8.1462, 10.62, 0, 0, 0], "23480:19261": [2.9654, 2.9654, 4.8055, 5.9583, 4.8285, 0, 0, 0], "23480:132356": [1.469, 1.469, 2.5749, 2.9381, 2.1858, 0, 0, 0], "23480:132346": [8.1564, 19.686, 13.025, 13.521, 13.51, 0, 0, 0], "23480:132336": [2.9741, 4.4792, 4.8169, 5.9843, 4.8221, 0, 0, 0], "23480:3652": [4.7887, 12.247, 7.9767, 10.227, 7.6131, 0, 0, 0], "23480:131495": [4.7887, 7.4689, 7.1976, 1.7269, 8.4121, 0, 0, 0], "23480:132975": [3.0618, 5.8761, 5.0227, 6.1236, 4.9428, 0, 0, 0], "23480:644": [4.5582, 6.0546, 7.2076, 9.3365, 7.6296, 0, 0, 0], "23480:132164": [4.7887, 12.381, 7.1848, 11.954, 8.396, 0, 0, 0], "23480:11208": [8.5683, 22.711, 13.777, 14.505, 14.138, 0, 0, 0], "23480:133364": [10.065, 14.094, 15.945, 7.0105, 16.829, 0, 0, 0], "23480:4704": [1.469, 1.469, 2.5468, 4.4071, 2.2186, 0, 0, 0], "23480:132948": [6.6611, 14.791, 10.953, 3.1959, 10.767, 0, 0, 0], "23480:5294": [8.1575, 15.848, 13.577, 8.9368, 13.007, 0, 0, 0], "23480:132982": [6.5478, 11.079, 11.065, 6.7142, 10.308, 0, 0, 0], "23480:132984": [4.7887, 15.433, 7.5485, 3.1959, 8.0559, 0, 0, 0], "23480:132971": [4.5582, 4.4619, 7.2088, 3.0618, 7.6221, 0, 0, 0], "23480:132423": [4.6842, 5.9998, 7.8207, 7.9291, 7.4676, 0, 0, 0], "23480:133360": [1.469, 1.469, 2.2084, 4.4071, 2.5689, 0, 0, 0], "23480:3908": [8.5683, 17.158, 14.131, 15.153, 13.783, 0, 0, 0], "23480:132972": [1.469, 1.469, 2.5771, 5.8761, 2.2018, 0, 0, 0], "23480:626": [2.9654, 2.9381, 4.8287, 4.4345, 4.8415, 0, 0, 0], "23480:20770": [9.7799, 14.453, 15.927, 4.5308, 15.995, 0, 0, 0], "23480:133361": [6.5478, 13.974, 10.28, 16.48, 11.107, 0, 0, 0], "23480:132979": [3.0618, 8.9379, 4.6142, 6.2473, 5.37, 0, 0, 0], "23480:132150": [2.9568, 1.469, 4.8501, 7.4202, 4.8249, 0, 0, 0], "23480:133371": [6.2765, 12.198, 10.676, 4.9229, 9.8539, 0, 0, 0], "23480:132337": [8.5683, 16.115, 13.772, 12.641, 14.137, 0, 0, 0], "23480:3651": [3.0618, 3.0618, 4.9824, 3.1855, 5.0611, 0, 0, 0], "23480:21708": [1.469, 0, 2.2468, 1.469, 2.577, 0, 0, 0], "23480:132349": [4.7887, 14.242, 7.566, 9.9694, 8.1035, 0, 0, 0], "23480:133795": [3.0618, 3.0618, 5.3849, 3.1855, 4.6489, 0, 0, 0], "23480:18035": [6.4112, 15.79, 10.521, 9.7115, 10.429, 0, 0, 0], "23480:4268": [6.2851, 13.702, 10.271, 6.3919, 10.268, 0, 0, 0], "23480:133366": [6.6611, 11.729, 10.888, 1.7269, 10.879, 0, 0, 0], "23480:132756": [3.0618, 8.9379, 4.623, 3.1855, 5.3711, 0, 0, 0], "23480:12271": [6.2851, 11.225, 9.829, 5.1807, 10.723, 0, 0, 0], "23480:3919": [1.469, 0, 2.5729, 1.469, 2.2439, 0, 0, 0], "23480:132959": [2.9654, 1.4964, 4.8199, 4.4892, 4.8669, 0, 0, 0], "23480:21709": [6.1807, 9.2675, 10.121, 11.142, 10.076, 0, 0, 0], "23480:132733": [2.9654, 4.4345, 4.8131, 5.9309, 4.86, 0, 0, 0], "23480:2588": [8.1575, 19.646, 13.079, 6.0272, 13.553, 0, 0, 0], "23480:4248": [3.0618, 7.4689, 4.9724, 6.371, 5.0421, 0, 0, 0], "23480:133369": [8.2835, 16.018, 14.19, 12.402, 12.871, 0, 0, 0], "23480:133280": [3.0618, 4.4071, 5.4001, 3.0618, 4.6423, 0, 0, 0], "23480:13298": [1.469, 1.469, 2.2356, 4.4071, 2.5797, 0, 0, 0], "23480:641": [6.2851, 10.843, 10.702, 9.6152, 9.8362, 0, 0, 0], "23480:4236": [6.2851, 12.56, 10.276, 8.1084, 10.262, 0, 0, 0], "23480:22089": [1.469, 2.9381, 2.5766, 7.3451, 2.2414, 0, 0, 0], "23480:132130": [3.0618, 7.3451, 4.6202, 4.5308, 5.3763, 0, 0, 0], "23480:18034": [1.469, 2.9381, 2.5774, 5.8761, 2.2519, 0, 0, 0], "23480:3222": [6.6611, 12.381, 10.454, 8.5551, 11.316, 0, 0, 0], "23480:133370": [6.6611, 6.9189, 10.875, 3.3197, 10.901, 0, 0, 0], "23480:133363": [9.6667, 13.043, 15.799, 11.946, 15.817, 0, 0, 0], "23480:3137": [3.0618, 5.9998, 4.9464, 7.9638, 5.0365, 0, 0, 0], "23480:21182": [3.0544, 4.4071, 5.3462, 0, 4.6228, 0, 0, 0], "2391:133219": [6.7872, 6.3847, 8.484, 16.684, 8.2678, 0, 0, 0], "2391:133217": [2.9987, 1.5296, 3.8242, 4.4677, 3.7057, 0, 0, 0], "2391:132931": [3.0084, 0, 3.7988, 4.6177, 4.0604, 0, 0, 0], "2391:133224": [6.8531, 4.6177, 8.6617, 7.6892, 8.5932, 0, 0, 0], "2391:132918": [2.9985, 4.4076, 3.6712, 4.5278, 3.7833, 0, 0, 0], "2391:132919": [6.8107, 4.5278, 8.5319, 14.041, 8.3049, 0, 0, 0], "18000:17807": [3.009, 1.4694, 4.1623, 3.0792, 4.1195, 0, 0, 0], "18000:8380": [14.448, 24.733, 18.973, 11.269, 20.259, 7.615, 48.191, 22.321], "18000:133110": [3.0086, 0, 4.2194, 8.8868, 4.0786, 0, 0, 0], "18000:21806": [14.44, 14.617, 19.343, 13.35, 19.937, 7.5853, 72.629, 25.062], "20955:21638": [24.039, 22.577, 38.237, 39.282, 38.197, 19.416, 137.62, 62.461], "20955:131876": [24.264, 18.87, 38.309, 60.493, 38.61, 24.264, 181.62, 110.63], "20955:22329": [24.069, 37.626, 38.119, 45.308, 38.441, 24.069, 193.74, 50.491], "20955:131875": [22.126, 11.208, 35.463, 37.606, 35.285, 22.126, 185.63, 80.787], "20115:133016": [1.4697, 0, 2.4269, 2.9395, 2.3086, 0, 0, 0], "20115:133026": [2.9997, 2.9395, 5.2282, 4.59, 4.8947, 0, 0, 0], "20115:133019": [3.0001, 4.4092, 4.8694, 7.5913, 5.1941, 0, 0, 0], "20115:133013": [1.4697, 1.4697, 2.3242, 4.4092, 2.3673, 0, 0, 0], "20115:133022": [2.9996, 4.4693, 4.9027, 13.708, 5.0332, 0, 0, 0], "20115:131427": [1.4697, 1.4697, 2.3038, 2.9395, 2.4162, 0, 0, 0], "20115:133028": [3.0001, 10.409, 5.3585, 9.0003, 4.7401, 0, 0, 0], "20115:133126": [1.4697, 4.4092, 2.2843, 7.3487, 2.4284, 0, 0, 0], "20115:133032": [1.4697, 0, 2.5409, 5.8789, 2.3329, 0, 0, 0], "20115:133023": [4.8716, 10.47, 8.2214, 25.518, 8.5954, 0, 0, 0], "2391:132933": [3.0093, 0, 3.7568, 3.0093, 4.0749, 0, 0, 0], "2391:20854": [6.8553, 3.0093, 8.6169, 5.7305, 8.5224, 0, 0, 0], "2391:20216": [6.8442, 8.294, 8.2777, 10.345, 8.7517, 0, 0, 0], "2391:17795": [3.0086, 4.5475, 3.9563, 4.5475, 3.7089, 0, 0, 0], "2391:132935": [6.8255, 1.5306, 8.3167, 7.2291, 8.537, 0, 0, 0], "2391:133216": [3.0003, 1.5306, 3.7583, 1.5306, 3.6706, 0, 0, 0], "2391:18628": [3.0093, 1.4697, 3.6383, 1.4697, 3.9892, 0, 0, 0], "2391:20219": [14.46, 9.77, 17.296, 15.434, 18.26, 7.6149, 61.128, 26.074], "18000:133109": [6.8546, 8.6616, 9.3281, 7.2692, 9.4466, 0, 0, 0], "18000:21984": [3.0086, 1.5389, 4.225, 3.0086, 4.1675, 0, 0, 0], "18000:133116": [7.8145, 4.533, 10.455, 17.526, 10.784, 0, 0, 0], "18000:132885": [3.0633, 2.9395, 4.2617, 4.533, 4.1651, 0, 0, 0], "18000:133119": [3.0086, 1.5389, 4.1705, 7.5561, 4.1663, 0, 0, 0], "18000:133120": [6.8527, 11.4, 9.3003, 16.915, 9.2969, 0, 0, 0], "2391:18831": [4.8835, 2.9994, 5.4036, 1.8841, 6.3884, 0, 0, 0], "2391:8054": [2.9994, 0, 3.7051, 2.9994, 3.5596, 0, 0, 0], "2391:132917": [3.0005, 3.0005, 3.5787, 4.5308, 3.6651, 0, 0, 0], "2391:19223": [14.356, 22.38, 16.657, 17.876, 18.276, 7.5675, 78.999, 37.938], "20955:131297": [24.062, 23.144, 38.831, 61.307, 37.954, 24.062, 207.87, 79.135], "20955:19258": [24.062, 37.171, 37.677, 11.277, 39.082, 22.121, 221.78, 74.237], "2391:18816": [14.404, 10.852, 18.259, 10.016, 16.812, 7.5694, 73.405, 25.083], "2391:19220": [3.0008, 3.0608, 3.6489, 4.5312, 3.5385, 0, 0, 0], "5487:132662": [1.4704, 0, 1.7273, 4.4113, 2.9549, 0, 0, 0], "20955:131298": [24.041, 27.275, 38.316, 44.609, 38.195, 21.358, 188.14, 72.664], "20955:21635": [24.054, 21.941, 38.127, 55.083, 38.201, 24.054, 207.56, 84.172], "20115:133025": [3.0056, 2.9512, 4.9955, 4.59, 5.2837, 0, 0, 0], "20115:133020": [1.4756, 0, 2.4213, 2.9512, 2.4861, 0, 0, 0], "20922:22066": [3.07, 13.285, 5.4571, 3.1878, 4.7337, 0, 0, 0], "20922:132850": [1.4761, 0, 2.2812, 13.285, 2.5064, 0, 0, 0], "8097:19976": [25.816, 36.788, 39.704, 37.749, 38.938, 25.816, 232.06, 67.291], "8097:19973": [25.805, 39.248, 38.971, 22.989, 39.493, 25.805, 283.73, 49.435], "8097:20062": [25.81, 55.916, 39.506, 35.094, 39.008, 25.81, 240.92, 81.366], "8097:19975": [25.83, 28.593, 39.649, 42.586, 39.135, 25.83, 190.94, 72.767], "20115:133015": [1.4765, 1.4765, 2.4981, 2.9529, 2.3701, 0, 0, 0], "20115:22195": [3.0068, 4.4833, 5.2657, 6.0676, 4.96, 0, 0, 0], "2391:133218": [3.0059, 1.5293, 3.5161, 4.5878, 3.6, 0, 0, 0], "2391:7085": [14.413, 21.731, 16.811, 6.3287, 18.289, 7.5951, 63.303, 25.666], "23480:132983": [3.0696, 1.4768, 5.4124, 7.8479, 4.6272, 0, 0, 0], "2391:8004": [3.0164, 1.5396, 3.5146, 10.652, 3.8582, 0, 0, 0], "2391:20220": [14.397, 35.274, 18.261, 4.2196, 16.851, 7.5681, 72.729, 22.591], "8097:21035": [25.816, 11.768, 39.575, 67.828, 39.038, 25.816, 258.47, 59.418], "8097:19971": [25.811, 43.652, 38.881, 37.624, 39.667, 25.811, 261.35, 51.312], "8097:21037": [25.836, 31.096, 39.339, 60.123, 39.355, 25.836, 284.3, 80.809], "8097:19972": [25.798, 19.815, 39.738, 44.461, 39.138, 25.798, 233.44, 56.899], "20955:21640": [22.117, 69.996, 35.142, 29.643, 34.928, 22.117, 249.74, 60.821], "20955:22328": [24.041, 33.908, 39.211, 35.958, 37.257, 24.041, 231, 101.97], "2391:132910": [2.9987, 1.4772, 3.4554, 4.5647, 3.6073, 0, 0, 0], "2391:132916": [6.8123, 4.5647, 8.3665, 5.2907, 8.155, 0, 0, 0], "2391:133214": [3.0153, 1.5381, 3.4679, 10.706, 3.7167, 0, 0, 0], "2391:19414": [14.489, 32.878, 17.135, 10.95, 17.995, 7.5977, 49.593, 23.192], "2391:22563": [6.8278, 5.2427, 8.1203, 5.8159, 8.2189, 0, 0, 0], "2391:132915": [3.0065, 0, 3.5993, 1.4772, 3.3938, 0, 0, 0], "2391:19222": [3.0072, 3.06, 3.3708, 4.5372, 3.5744, 0, 0, 0], "2391:19436": [14.412, 23.4, 16.818, 20.054, 17.852, 7.5838, 47.805, 20.169], "18000:22348": [14.417, 18.472, 20.121, 26.548, 18.867, 7.5586, 83.678, 17.506], "18000:132886": [3.0153, 1.5381, 4.243, 4.5534, 4.1191, 0, 0, 0], "18000:132888": [3.0068, 1.4772, 4.2542, 6.0136, 4.2375, 0, 0, 0], "18000:20839": [6.8406, 7.8856, 9.4635, 13.068, 9.35, 0, 0, 0], "8097:19257": [25.812, 68.848, 39.428, 34.456, 39.169, 25.812, 248.85, 74.196], "8097:19968": [25.842, 32.222, 39.194, 57.654, 39.506, 25.842, 272.94, 73.33], "18000:133113": [3.0155, 1.4774, 4.1054, 14.956, 4.2104, 0, 0, 0], "18000:131549": [14.437, 31.431, 19.28, 10.932, 19.741, 7.5776, 53.128, 15.449], "23480:4733": [1.4775, 1.4775, 2.5814, 4.4326, 2.2449, 0, 0, 0], "23480:22469": [3.0703, 4.4326, 4.6376, 3.0703, 5.4144, 0, 0, 0], "18000:133117": [3.0064, 2.9551, 4.2598, 4.484, 4.4538, 0, 0, 0], "18000:8534": [6.8506, 6.4458, 9.5478, 6.7992, 9.438, 0, 0, 0], "2391:132911": [12.925, 8.1198, 16.656, 12.268, 14.562, 7.6009, 56.24, 23.236], "2391:22077": [1.4779, 0, 1.4802, 0, 1.9348, 0, 0, 0], "2391:18601": [3.0075, 1.5296, 3.2925, 6.0668, 3.5113, 0, 0, 0], "2391:10674": [6.8418, 7.9387, 8.1091, 5.3639, 8.097, 0, 0, 0], "2391:17797": [5.3014, 5.2434, 6.5348, 7.3001, 6.1758, 0, 0, 0], "2391:133220": [1.4779, 1.4779, 1.4519, 1.4779, 1.8611, 0, 0, 0], "2391:132914": [14.413, 14.576, 17.89, 14.104, 16.654, 7.5992, 53.616, 35.819], "2391:133213": [2.9903, 0, 3.4689, 7.424, 3.2874, 0, 0, 0], "18000:17796": [6.842, 8.201, 9.1168, 9.189, 9.4716, 0, 0, 0], "18000:133111": [3.0171, 1.5392, 4.4057, 4.4337, 4.027, 0, 0, 0], "2391:132908": [3.0173, 3.0173, 3.3956, 4.5566, 3.7384, 0, 0, 0], "2391:19217": [6.8642, 8.4034, 8.5264, 8.8261, 7.8699, 0, 0, 0], "2391:133221": [3.0096, 0, 3.3314, 7.6574, 3.5819, 0, 0, 0], "2391:7501": [14.388, 18.561, 16.992, 6.2391, 17.895, 7.5551, 82.446, 17.408], "20922:133194": [4.9634, 16.913, 8.7849, 3.7664, 7.5365, 0, 0, 0], "20922:132853": [1.4782, 0, 2.2528, 11.826, 2.6704, 0, 0, 0], "18000:132880": [6.8329, 6.4123, 9.4599, 8.3633, 9.5332, 0, 0, 0], "18000:132882": [3.0086, 4.539, 4.4302, 4.539, 4.2531, 0, 0, 0], "18000:133121": [2.9998, 1.4782, 4.338, 2.9565, 4.4465, 0, 0, 0], "18000:21800": [14.438, 17.687, 20.354, 27.791, 19.145, 7.6148, 82.757, 22.634], "18000:132883": [6.8214, 9.3081, 9.282, 5.3428, 9.4703, 0, 0, 0], "18000:132891": [3.0094, 1.5307, 4.4189, 7.4452, 4.1101, 0, 0, 0], "5499:132667": [1.4786, 0, 1.6196, 26.615, 2.7798, 0, 0, 0], "2391:132912": [14.429, 27.492, 17.685, 15.077, 16.836, 7.5729, 72.002, 29.873], "2391:132913": [3.0093, 1.4793, 3.5133, 5.9173, 3.3181, 0, 0, 0], "5487:132957": [3.3448, 0, 4.0137, 20.069, 6.3437, 0, 0, 0], "5487:132331": [1.48, 1.48, 1.7529, 8.8802, 2.939, 0, 0, 0], "5499:132608": [1.4807, 0, 1.6327, 0, 2.81, 0, 0, 0], "5499:131339": [1.4815, 2.9629, 1.6235, 4.4444, 2.8159, 0, 0, 0], "5499:131719": [1.4875, 1.4875, 1.6295, 7.4376, 2.8238, 0, 0, 0], "5499:132442": [1.4882, 1.4882, 1.6301, 10.418, 2.8294, 0, 0, 0], "5487:132666": [1.4897, 0, 1.7489, 4.469, 2.9412, 0, 0, 0], "8313:2672": [1.4901, 0, 1.8685, 4.4704, 2.3517, 0, 0, 0], "20381:21152": [1.4954, 2.9908, 2.5385, 5.9817, 1.8816, 0, 0, 0], "20381:21151": [5.362, 12.026, 7.8754, 9.5245, 8.0794, 0, 0, 0], "775:887": [12.192, 17, 21.021, 31.234, 21.423, 12.192, 95.717, 57.805], "775:4411": [12.205, 24.647, 21.266, 23.808, 20.987, 12.205, 112.23, 45.338], "775:570": [12.207, 22.767, 20.908, 24.174, 21.216, 12.207, 120.18, 53.253], "775:362": [12.191, 23.829, 21.42, 15.981, 21.184, 12.191, 139.01, 47.399], "20381:21137": [3.194, 3.194, 4.7231, 5.0942, 4.809, 0, 0, 0], "20381:21147": [1.496, 0, 2.0156, 1.496, 2.554, 0, 0, 0], "18481:279": [7.8544, 16.59, 13.055, 6.5565, 15.166, 7.8544, 94.517, 18.5], "18481:335": [7.9397, 29.49, 15.768, 1.4961, 12.486, 7.9397, 65.425, 15.222], "18481:324": [4.0275, 2.9923, 6.6053, 2.5314, 7.6713, 4.0275, 49.366, 10.012], "18481:18787": [3.8309, 2.3347, 5.7605, 7.6618, 7.8776, 3.8309, 37.47, 9.8155], "3920:349": [6.1461, 17.283, 9.3776, 10.607, 9.8747, 6.1461, 54.814, 32.729], "3920:384": [6.1458, 9.1386, 9.8994, 0, 9.4514, 6.1458, 62.925, 22.244], "3920:366": [6.1458, 7.4903, 9.4935, 6.6473, 9.8165, 6.1458, 72.89, 27.235], "3920:306": [1.4964, 0, 2.2844, 1.4964, 2.3716, 1.4964, 28.432, 5.9857], "775:124": [12.208, 19.892, 20.882, 13.704, 21.617, 12.208, 144.91, 44.127], "775:102": [12.182, 26.681, 21.231, 31.423, 20.402, 12.182, 138.32, 56.041], "775:437": [12.209, 19.436, 21.084, 15.055, 21.396, 12.209, 109.99, 70.358], "775:382": [12.194, 29.659, 21.573, 23.173, 20.883, 12.194, 122.86, 32.957], "775:166": [12.21, 14.072, 20.554, 20.003, 21.263, 12.21, 100.77, 42.216], "775:244": [12.218, 18.686, 21.672, 10.839, 21.093, 12.218, 95.605, 67.109], "775:86": [12.219, 46.138, 21.007, 20.53, 21.359, 12.219, 122.93, 45.505], "775:110": [12.211, 22.36, 21.364, 15.414, 20.596, 12.211, 138.38, 53.758], "5487:132510": [1.4976, 2.9952, 1.7557, 14.976, 2.9548, 0, 0, 0], "22059:17830": [1.4979, 1.4979, 1.9878, 2.9959, 2.5707, 1.4979, 20.971, 5.9918], "5487:133324": [1.499, 1.499, 1.7461, 5.9961, 2.9361, 0, 0, 0], "20381:22012": [3.203, 1.5037, 4.6424, 1.6993, 5.081, 0, 0, 0], "20381:21144": [1.5037, 0, 1.9619, 1.5037, 2.5357, 0, 0, 0], "20381:133286": [8.1665, 13.947, 13.678, 5.7046, 10.66, 0, 0, 0], "20381:21158": [1.5039, 3.0078, 1.9023, 6.0156, 2.5045, 0, 0, 0], "20381:21138": [3.2018, 6.2096, 4.8393, 5.0936, 4.6598, 0, 0, 0], "20381:21136": [1.5039, 0, 1.935, 4.5117, 2.6084, 0, 0, 0], "20381:21134": [1.5041, 1.5041, 2.6634, 9.0245, 1.8796, 0, 0, 0], "20381:21426": [5.4563, 14.119, 8.5941, 5.4563, 7.7074, 0, 0, 0], "20381:21143": [3.2022, 4.7064, 4.7899, 13.391, 4.9234, 0, 0, 0], "20381:21373": [1.5042, 1.5042, 2.0793, 3.0084, 2.6312, 0, 0, 0], "20381:22017": [1.5043, 0, 2.6416, 1.5043, 2.0638, 0, 0, 0], "20381:21371": [3.2029, 1.5043, 4.214, 6.7947, 5.6809, 0, 0, 0], "20381:21377": [5.55, 20.434, 9.3634, 11.089, 7.196, 0, 0, 0], "20381:21160": [1.5043, 0, 2.049, 1.5043, 2.5717, 0, 0, 0], "775:83": [12.192, 39.324, 20.532, 15.845, 21.338, 12.192, 100.97, 24.265], "775:142": [12.199, 12.09, 21.449, 29.256, 20.613, 12.199, 103.33, 48.311], "775:134": [12.217, 11.948, 21.102, 14.791, 21.846, 12.217, 146.08, 53.924], "775:510": [12.215, 24.832, 21.372, 27.603, 21.103, 12.215, 153.2, 40.727], "20381:133285": [3.2021, 3.0089, 5.3355, 8.2951, 4.1168, 0, 0, 0], "20381:21658": [1.5044, 1.5044, 1.9961, 3.0089, 2.5453, 0, 0, 0], "20381:22346": [3.2031, 1.505, 4.7769, 3.3961, 4.7638, 0, 0, 0], "20381:21139": [1.505, 0, 1.9842, 1.505, 2.5579, 0, 0, 0], "775:364": [12.229, 35.44, 20.755, 24.083, 21.419, 12.229, 152.39, 35.08], "775:1068": [12.208, 14.321, 21.52, 11.601, 20.699, 12.208, 106.5, 39.696], "775:114": [12.192, 21.276, 20.863, 28.247, 21.343, 12.192, 113.27, 49.407], "775:359": [12.218, 22.427, 21.477, 18.439, 21.135, 12.218, 113.15, 32.823], "775:160": [12.204, 43.671, 20.833, 16.234, 21.599, 12.204, 118.68, 32.266], "775:521": [12.204, 1.5052, 21.433, 42.768, 20.971, 12.204, 97.474, 25.95], "775:2250": [12.203, 18.779, 20.874, 11.958, 21.474, 12.203, 100.78, 64.789], "775:432": [12.188, 25.071, 21.585, 23.274, 20.958, 12.188, 91.851, 76.03], "20381:133287": [5.4599, 4.7096, 9.4916, 6.7665, 6.9061, 0, 0, 0], "20381:131383": [1.5052, 0, 1.9353, 3.0103, 2.5325, 0, 0, 0], "5499:134010": [1.5059, 0, 2.869, 15.059, 1.652, 0, 0, 0], "8313:5486": [1.5066, 1.5066, 1.8445, 6.0265, 2.4323, 0, 0, 0], "8313:21967": [1.5066, 1.5066, 2.5184, 3.0132, 1.8364, 0, 0, 0], "5487:132534": [1.5066, 0, 1.75, 7.5331, 2.9528, 0, 0, 0], "8313:9761": [1.507, 0, 1.8625, 1.507, 2.4964, 0, 0, 0], "8313:2690": [3.3527, 9.7202, 4.1609, 7.0433, 5.4447, 0, 0, 0], "18000:132884": [5.0415, 7.7755, 6.6718, 13.559, 7.2203, 0, 0, 0], "18000:133115": [3.0782, 7.6689, 4.4021, 7.7755, 4.1592, 0, 0, 0], "775:436": [12.237, 19.006, 21.38, 25.632, 21.2, 12.237, 123.22, 50.86], "775:104": [12.212, 23.505, 21.143, 19.786, 21.216, 12.212, 99.049, 66.204], "775:148": [12.215, 10.383, 20.926, 21.729, 21.451, 12.215, 109.97, 52.757], "775:493": [12.235, 14.676, 21.718, 9.6902, 21.313, 12.235, 94.456, 49.58], "775:132": [12.214, 30.984, 20.948, 26.69, 21.324, 12.214, 137.71, 28.759], "775:2980": [12.213, 9.8986, 21.851, 25.386, 21.107, 12.213, 99.506, 23.787], "775:2572": [12.234, 38.468, 21.288, 11.036, 21.422, 12.234, 85.528, 58.101], "775:11420": [12.212, 18.963, 21.256, 24.838, 21.365, 12.212, 126.3, 56.057], "775:360": [12.212, 21.408, 21.029, 22.7, 21.076, 12.212, 73.777, 58.977], "775:21922": [12.21, 15.057, 21.311, 37.703, 21.028, 12.21, 138.79, 45.211], "775:494": [12.211, 21.581, 21.143, 26.121, 21.253, 12.211, 134.72, 42.041], "775:175": [12.226, 19.144, 21.265, 38.175, 21.359, 12.226, 127.12, 35.083], "5499:132645": [1.5157, 0, 1.6529, 15.157, 2.8454, 0, 0, 0], "2391:132932": [7.1226, 9.7246, 8.1772, 17.373, 8.9259, 0, 0, 0], "2391:132930": [3.2469, 0, 4.1361, 7.8094, 3.6106, 0, 0, 0], "20115:22539": [5.9863, 6.7989, 11.083, 17.391, 9.738, 0, 0, 0], "20115:131432": [5.9903, 17.507, 10.802, 16, 10.426, 0, 0, 0], "20115:131425": [1.5295, 1.5295, 2.7538, 3.0589, 2.4733, 0, 0, 0], "20115:21360": [3.4014, 3.0589, 5.7955, 5.2733, 6.2573, 0, 0, 0], "24457:21111": [1.5296, 3.0593, 2.0142, 0, 3.3339, 0, 0, 0], "20115:133137": [3.4127, 6.1215, 6.1041, 15.058, 6.0323, 0, 0, 0], "5487:131840": [1.5307, 0, 1.7646, 9.1845, 3.0099, 0, 0, 0], "18000:133112": [1.5383, 0, 2.2905, 1.5383, 1.8994, 0, 0, 0], "18000:133122": [5.3623, 3.4215, 7.0281, 5.7071, 7.346, 0, 0, 0], "5499:131882": [1.5392, 1.5392, 1.7241, 7.6962, 2.9184, 0, 0, 0], "5499:133062": [1.5411, 0, 2.888, 4.6233, 1.7463, 0, 0, 0], "5499:131859": [1.5418, 1.5418, 1.7445, 6.1674, 2.8785, 0, 0, 0], "3902:7530": [12.23, 16.603, 18.375, 20.671, 19.162, 12.23, 115.79, 40.602], "3902:20912": [12.234, 17.117, 18.584, 34.469, 18.747, 12.234, 120.24, 35.187], "3902:21575": [12.255, 19.494, 18.54, 17.785, 19.124, 12.255, 88.397, 40.038], "3902:2276": [12.243, 19.051, 18.43, 25.466, 18.845, 12.243, 125.4, 20.758], "3902:790": [12.296, 11.513, 18.719, 27.756, 18.955, 12.296, 97.027, 44.87], "3902:15107": [12.229, 13.429, 18.786, 28.743, 18.494, 12.229, 117.17, 27.047], "3902:8346": [12.247, 25.718, 18.543, 12.301, 18.788, 12.247, 85.857, 56.256], "3902:7123": [12.23, 15.016, 19.131, 27.332, 17.951, 12.23, 133.88, 28.177], "3902:22022": [12.246, 36.38, 18.541, 12.705, 18.844, 12.246, 144.57, 42.391], "3902:8365": [13.081, 38.892, 20.247, 24.894, 20.004, 13.081, 137.98, 41.101], "3902:7525": [12.257, 15.191, 18.798, 10.626, 18.81, 12.257, 96.976, 48.56], "3902:7135": [12.259, 19.407, 18.858, 17.467, 18.336, 12.259, 108.96, 54.17], "3902:133171": [12.185, 12.799, 18.514, 19.878, 18.61, 12.185, 108.58, 32.586], "3902:21361": [12.186, 14.066, 18.621, 7.9456, 18.683, 12.186, 111.61, 32.774], "3902:7102": [12.234, 24.606, 18.601, 14.041, 18.896, 12.234, 112.59, 28.917], "3902:131375": [12.187, 14.493, 18.35, 26.472, 18.801, 12.187, 74.034, 44.999], "3902:7115": [12.238, 28.164, 18.717, 3.9961, 18.665, 12.238, 123.27, 32.032], "3902:5323": [12.18, 13.799, 18.419, 41.606, 18.849, 12.18, 129.05, 37.577], "3902:17760": [12.187, 15.105, 18.982, 19.679, 18.736, 12.187, 122.94, 36.434], "3902:15515": [12.184, 32.789, 18.609, 25.3, 18.907, 12.184, 111.38, 46.16], "3902:2052": [12.189, 23.38, 19.27, 29.39, 18.508, 12.189, 94.108, 43.657], "3902:9693": [12.208, 12.634, 19.016, 25.285, 19.036, 12.208, 104.81, 40.112], "3902:17689": [12.187, 20.769, 19.138, 10.441, 18.546, 12.187, 105.96, 40.485], "3902:7138": [12.213, 8.3071, 18.846, 12.371, 19.098, 12.213, 105.98, 34.11], "2466:131374": [12.359, 17.404, 16.424, 13.461, 17.112, 12.359, 108.17, 37.568], "2466:21006": [12.363, 12.368, 16.714, 25.166, 16.818, 12.363, 100.74, 68.647], "2466:132926": [12.359, 0, 16.874, 8.1061, 16.676, 12.359, 99.223, 51.313], "2466:8364": [12.363, 25.338, 17.046, 8.3762, 16.452, 12.363, 94.076, 61.175], "3956:11139": [1.5571, 0, 1.7628, 1.5571, 2.9742, 1.5571, 20.243, 0], "3902:7128": [12.243, 28.001, 18.67, 10.686, 19.087, 12.243, 130.93, 42.388], "3902:817": [13.119, 32.866, 20.37, 22.667, 20.632, 13.119, 128.49, 51.357], "18481:343": [6.2426, 18.556, 11.509, 13.665, 10.742, 6.2426, 71.647, 15.601], "18481:309": [3.7113, 5.8646, 6.1526, 11.729, 7.0636, 3.7113, 35.922, 13.287], "18481:341": [5.3334, 3.7113, 9.7353, 10.667, 9.5007, 5.3334, 43.263, 14.974], "18481:21033": [7.9927, 11.619, 11.887, 25.46, 17.144, 7.9927, 75.468, 21.244], "18481:344": [6.0613, 18.385, 12.763, 6.0613, 9.0519, 6.0613, 73.35, 16.626], "18481:18775": [5.9206, 7.752, 8.7379, 13.241, 12.468, 5.9206, 82.42, 21.267], "18481:315": [3.7115, 1.5579, 6.197, 13.288, 7.0574, 3.7115, 33.999, 4.3073], "18481:18781": [7.7797, 8.364, 11.71, 12.397, 16.352, 7.7797, 50.703, 24.246], "3902:929": [12.277, 20.051, 19.315, 12.152, 18.598, 12.277, 115.96, 55.459], "3902:7129": [12.258, 10.203, 19.219, 33.213, 18.75, 12.258, 121.68, 45.669], "3920:359": [1.5583, 6.233, 2.3915, 3.1165, 2.5246, 1.5583, 7.7913, 3.1165], "3920:364": [4.21, 15.282, 7.0834, 6.8618, 6.2153, 4.21, 45.681, 22.608], "3956:3956": [1.5583, 0, 1.729, 4.6748, 2.9471, 1.5583, 4.6748, 6.233], "5499:20356": [1.5586, 0, 1.7651, 3.1173, 2.9072, 0, 0, 0], "5487:131303": [3.3517, 1.5598, 4.0128, 14.103, 6.2994, 0, 0, 0], "3902:7119": [12.232, 13.661, 19.199, 16.236, 18.708, 12.232, 111.81, 30.6], "3902:7476": [12.203, 31.669, 18.526, 7.2946, 19.262, 12.203, 108.1, 29.742], "2466:6972": [12.256, 23.423, 16.083, 18.989, 17.119, 10.18, 93.033, 37.902], "2466:8293": [12.256, 21.014, 17.158, 4.4189, 16.096, 12.256, 108.26, 41.861], "3902:17757": [12.234, 20.297, 19.199, 33.653, 18.312, 12.234, 118.27, 30.084], "3902:7477": [12.205, 19.736, 18.668, 12.685, 19.058, 12.205, 108.47, 32.734], "2466:20863": [12.256, 1.5647, 16.779, 22.042, 16.453, 10.18, 73.766, 31.454], "2466:5328": [12.253, 14.031, 16.421, 14.582, 16.772, 12.253, 107.2, 27.975], "2466:7134": [12.373, 24.233, 16.312, 16.017, 16.95, 12.373, 104.44, 42.411], "2466:21008": [12.372, 17.154, 16.555, 17.468, 16.678, 10.293, 82.454, 30.335], "2466:22355": [12.31, 15.669, 16.241, 13.649, 17.169, 12.31, 144.44, 35.284], "2466:8897": [12.307, 9.1231, 16.578, 20.34, 16.818, 12.307, 153.42, 38.469], "2466:22354": [12.373, 7.9954, 16.701, 13.942, 16.767, 12.373, 85.135, 35.087], "2466:8217": [12.369, 12.965, 17.124, 14.921, 16.297, 10.291, 82.956, 26.686], "2466:21994": [12.375, 11.195, 16.699, 22.48, 16.555, 12.375, 111.61, 46.563], "2466:18459": [12.376, 23.114, 16.619, 8.0311, 16.788, 12.376, 109.84, 36.387], "776:20024": [12.362, 12.725, 18.671, 38.219, 17.859, 12.362, 118.6, 62.646], "776:433": [12.363, 14.934, 18.324, 23.634, 18.771, 12.363, 116.55, 57.781], "776:617": [12.362, 18.626, 18.322, 31.122, 18.462, 12.362, 124.35, 36.626], "776:85": [12.363, 12.726, 18.281, 18.67, 18.613, 12.363, 122.05, 42.099], "2466:7527": [12.374, 25.142, 16.154, 18.012, 17.04, 12.374, 89.405, 43.392], "2466:21024": [12.377, 15.553, 17.103, 26.481, 16.191, 12.377, 111.68, 41.117], "2466:9655": [12.311, 22.83, 16.781, 10.311, 16.544, 12.311, 128.15, 41.848], "2466:21438": [12.31, 8.797, 17.237, 12.118, 16.306, 12.31, 118.32, 42.78], "776:103": [12.363, 24.537, 18.354, 17.828, 18.448, 12.363, 90.241, 49.27], "776:1929": [12.365, 39.911, 18.325, 17.881, 18.496, 12.365, 122.68, 40.734], "776:441": [12.364, 21.186, 18.209, 17.59, 18.498, 12.364, 119.1, 55.861], "776:167": [12.364, 15.905, 18.644, 18.274, 18.309, 12.364, 155.7, 62.21], "776:131": [12.363, 29.368, 18.082, 2.0926, 18.575, 12.363, 146.75, 40.698], "776:3362": [12.364, 12.697, 18.473, 19.295, 18.339, 12.364, 107.53, 40.271], "776:13083": [12.362, 6.7733, 18.067, 33.126, 18.344, 12.362, 104.94, 54.279], "776:597": [12.363, 12.455, 18.431, 17.556, 18.228, 12.363, 108.98, 51.026], "776:435": [12.349, 14.2, 18.359, 13.572, 18.411, 12.349, 121.19, 55.589], "776:11505": [12.364, 14.609, 18.377, 20.35, 18.274, 12.364, 102.69, 55.288], "776:3746": [12.364, 8.4761, 18.416, 21.484, 18.118, 12.364, 142.42, 58.677], "776:169": [12.35, 15.046, 18.132, 15.357, 18.519, 12.35, 116.58, 54.076], "776:366": [12.364, 9.5624, 18.351, 18.012, 18.266, 12.364, 122.47, 37.285], "776:140": [12.363, 25.521, 17.964, 12.329, 18.119, 12.363, 112.09, 62.25], "3920:362": [3.5652, 4.7018, 5.3957, 7.5611, 5.8362, 3.5652, 33.224, 21.391], "3920:360": [1.5673, 3.1346, 2.5248, 4.7018, 2.4176, 1.5673, 10.971, 6.2691], "3920:331": [1.5673, 4.7018, 2.4176, 3.1346, 2.5248, 1.5673, 10.971, 6.2691], "5499:131880": [1.5684, 1.5684, 1.7818, 3.1368, 2.9234, 0, 0, 0], "5337:183": [1.5688, 3.1376, 2.6612, 1.5688, 1.9716, 1.5688, 18.825, 3.1376], "5337:12011": [1.5688, 1.5688, 1.9716, 3.1376, 2.6612, 1.5688, 18.825, 3.1376], "5499:131317": [1.5688, 0, 1.7821, 0, 2.9243, 0, 0, 0], "18771:20232": [1.5692, 3.1383, 2.6633, 0, 1.9724, 1.5692, 15.692, 6.2767], "18771:218": [1.5692, 0, 1.9724, 3.1383, 2.6633, 1.5692, 15.692, 6.2767], "5337:184": [1.5697, 0, 2.6788, 4.7092, 1.962, 1.5697, 15.697, 9.4184], "5337:21812": [1.5697, 4.7092, 1.962, 0, 2.6788, 1.5697, 15.697, 9.4184], "2466:5321": [12.326, 27.379, 16.747, 23.561, 16.843, 12.326, 131.17, 36.588], "2466:131377": [12.329, 4.4467, 17.086, 44.809, 16.606, 12.329, 113.56, 34.689], "2466:8040": [12.325, 32.303, 16.486, 1.5729, 17.186, 12.325, 109.24, 29.37], "2466:8519": [12.33, 22.703, 16.983, 16.89, 16.666, 12.33, 69.451, 43.483], "2466:22167": [12.329, 16.085, 16.682, 9.2576, 16.889, 12.329, 119.53, 21.744], "2466:133293": [12.329, 18.918, 16.886, 7.6047, 16.745, 12.329, 99.007, 37.888], "2466:17686": [12.329, 15.649, 16.491, 15.02, 16.868, 12.329, 130.58, 41.972], "2466:131373": [12.328, 15.835, 16.899, 12.589, 16.562, 12.328, 133.04, 40.916], "2466:21432": [12.328, 12.945, 16.571, 19.579, 16.771, 12.328, 122.32, 38.108], "2466:21844": [12.329, 14.672, 16.821, 11.913, 16.581, 12.329, 116.18, 43.182], "2466:977": [12.328, 24.186, 16.576, 10.112, 16.827, 12.328, 129.81, 54.968], "2466:7998": [12.328, 8.3894, 16.798, 40.604, 16.481, 12.328, 126.44, 21.955], "776:490": [12.372, 15.488, 18.489, 15.404, 18.172, 12.372, 98.165, 45.043], "776:2790": [12.371, 12.718, 18.403, 15.45, 18.43, 12.371, 95.613, 59.419], "776:1010": [12.374, 14.113, 18.307, 30.019, 18.051, 12.374, 123.91, 56.816], "776:7911": [12.372, 28.914, 18.124, 15.724, 18.234, 12.372, 164.44, 57.114], "3920:382": [4.2126, 21.063, 6.9707, 0, 6.3248, 4.2126, 28.973, 4.2126], "776:1895": [12.374, 24.631, 18.304, 28.026, 17.947, 12.374, 143.49, 56.417], "776:176": [12.372, 8.5901, 17.998, 12.647, 18.31, 12.372, 83.467, 44.286], "776:256": [12.374, 24.042, 18.48, 27.668, 17.866, 12.374, 145.46, 39.207], "776:622": [12.373, 22.894, 18.21, 10.481, 18.477, 12.373, 116.31, 57.77], "776:384": [12.372, 25.805, 18.115, 18.989, 18.317, 12.372, 94.851, 61.122], "776:2990": [12.372, 13.866, 18.548, 29.204, 17.904, 12.372, 114.5, 51.774], "776:111": [12.373, 41.88, 18.418, 12.725, 18.012, 12.373, 98.452, 32.44], "776:147": [12.372, 30.609, 17.943, 23.166, 18.197, 12.372, 72.222, 37.298], "776:987": [12.373, 11.113, 18.637, 26.358, 18.149, 12.373, 131.96, 58.843], "776:21615": [12.373, 20.696, 17.954, 29.589, 18.844, 12.373, 139.93, 71.62], "776:89": [12.373, 27.144, 18.695, 16.944, 18.104, 12.373, 122.68, 69.002], "776:349": [12.373, 30.62, 18.07, 13.713, 18.422, 12.373, 142.22, 66.554], "776:11706": [12.373, 23.003, 18.458, 17.417, 18.231, 12.373, 120.25, 46.477], "776:5807": [12.372, 28.325, 18.041, 13.79, 18.663, 12.372, 102.82, 57.277], "20922:3698": [5.7639, 16.574, 8.9233, 7.6386, 9.6108, 0, 0, 0], "5499:132489": [1.5866, 0, 1.8083, 9.5198, 2.9313, 0, 0, 0], "20922:21694": [1.5912, 1.5912, 2.9921, 7.9561, 2.4294, 0, 0, 0], "20922:12706": [6.5512, 22.086, 9.4319, 11.886, 11.355, 2.6676, 26.676, 13.338], "22781:132407": [1.5914, 4.7743, 2.6992, 1.5914, 2, 1.5914, 17.506, 22.28], "22781:132410": [1.5914, 1.5914, 2, 4.7743, 2.6992, 1.5914, 17.506, 22.28], "23480:305": [3.3187, 6.3672, 4.9849, 8.3643, 5.8172, 0, 0, 0], "22902:7084": [4.2416, 3.1848, 6.0147, 6.8908, 6.3588, 4.2416, 44.008, 13.796], "20922:132776": [1.5924, 0, 2.9722, 3.1848, 2.5147, 0, 0, 0], "20922:21625": [8.6541, 17.718, 13.932, 4.586, 13.603, 0, 0, 0], "20922:21620": [1.5924, 0, 2.9282, 1.5924, 2.5247, 0, 0, 0], "20922:3719": [5.7721, 5.3371, 8.6713, 4.1797, 10.066, 0, 0, 0], "23480:10183": [1.5928, 3.1855, 2.788, 3.1855, 2.3929, 0, 0, 0], "23480:22079": [3.3197, 3.1855, 5.4459, 8.3663, 5.3787, 0, 0, 0], "23480:3857": [1.5928, 0, 2.7888, 3.1855, 2.3945, 0, 0, 0], "23480:133883": [6.9511, 11.917, 11.781, 6.8057, 10.895, 0, 0, 0], "23480:20747": [1.5928, 1.5928, 2.3913, 3.1855, 2.7935, 0, 0, 0], "23480:4473": [1.5928, 1.5928, 2.8014, 4.7783, 2.3881, 0, 0, 0], "23480:3109": [3.3197, 1.5928, 5.8397, 3.4538, 4.993, 0, 0, 0], "23480:5767": [3.3197, 1.5928, 5.8387, 3.4538, 4.9788, 0, 0, 0], "23480:7155": [5.192, 5.0466, 7.7552, 1.8724, 9.1403, 0, 0, 0], "23480:4181": [7.0993, 18.057, 11.977, 17.903, 11.121, 0, 0, 0], "23480:132821": [3.2152, 4.808, 5.2491, 6.4304, 5.2576, 0, 0, 0], "23480:3110": [3.2152, 1.5928, 5.252, 4.8377, 5.2554, 0, 0, 0], "23480:4489": [5.192, 15.419, 8.1965, 1.7269, 8.7189, 0, 0, 0], "23480:293": [5.192, 15.442, 8.7121, 8.6572, 8.2003, 0, 0, 0], "23480:132723": [1.5928, 3.1855, 2.3821, 6.371, 2.8163, 0, 0, 0], "23480:22090": [3.3197, 6.6393, 4.9851, 3.4538, 5.8638, 0, 0, 0], "23480:3535": [5.192, 15.151, 8.2173, 7.344, 8.7247, 0, 0, 0], "23480:8699": [3.2152, 6.4007, 5.2741, 9.6456, 5.2579, 0, 0, 0], "23480:22468": [5.192, 12.391, 9.1681, 5.3262, 7.7843, 0, 0, 0], "23480:132759": [1.5928, 1.5928, 2.826, 6.371, 2.3912, 0, 0, 0], "23480:5543": [1.5928, 0, 2.8237, 1.5928, 2.3987, 0, 0, 0], "23480:3915": [3.2152, 3.2152, 5.2537, 4.8377, 5.2643, 0, 0, 0], "23480:292": [3.3197, 4.9124, 4.9819, 8.5004, 5.8568, 0, 0, 0], "23480:7156": [1.5928, 1.5928, 2.8049, 4.7783, 2.3912, 0, 0, 0], "23480:640": [3.3197, 6.5052, 5.4284, 5.0466, 5.4049, 0, 0, 0], "23480:20771": [5.192, 11.977, 8.6242, 3.1855, 8.3086, 0, 0, 0], "23480:132755": [1.5928, 3.1855, 2.3956, 4.7783, 2.8026, 0, 0, 0], "23480:21710": [3.2152, 1.5928, 5.2459, 4.8377, 5.2635, 0, 0, 0], "23480:9280": [6.8145, 11.745, 11.092, 3.4651, 11.135, 0, 0, 0], "23480:278": [5.192, 10.239, 8.6412, 3.7447, 8.3125, 0, 0, 0], "23480:286": [1.5928, 0, 2.3956, 3.1855, 2.804, 0, 0, 0], "23480:3828": [4.9421, 11.373, 7.8496, 8.2321, 8.3017, 0, 0, 0], "23480:131494": [7.0993, 14.234, 11.567, 6.9189, 11.562, 0, 0, 0], "23480:132144": [5.192, 20.623, 9.1496, 1.5928, 7.7914, 0, 0, 0], "23480:3806": [1.5928, 0, 2.8089, 1.5928, 2.4085, 0, 0, 0], "23480:18312": [5.192, 18.348, 8.1873, 5.6171, 8.7473, 0, 0, 0], "23480:132829": [8.8584, 15.694, 14.651, 13.101, 14.216, 0, 0, 0], "23480:18885": [1.5928, 3.1855, 2.3969, 4.7783, 2.8145, 0, 0, 0], "23480:20768": [3.3197, 3.1855, 5.8638, 3.3197, 4.9916, 0, 0, 0], "23480:321": [5.192, 11.283, 8.7015, 3.4651, 8.2326, 0, 0, 0], "23480:281": [3.2152, 3.1855, 5.2778, 6.4304, 5.2666, 0, 0, 0], "23480:275": [4.9411, 8.186, 7.8694, 6.7704, 8.3129, 0, 0, 0], "23480:132777": [1.5928, 0, 2.8254, 4.7783, 2.4025, 0, 0, 0], "23480:8706": [3.3197, 6.5052, 4.9977, 3.4538, 5.8753, 0, 0, 0], "23480:3829": [7.0993, 10.373, 11.131, 5.5065, 12.022, 0, 0, 0], "23480:2804": [1.5928, 1.5928, 2.8189, 1.5928, 2.401, 0, 0, 0], "20922:22392": [1.593, 1.593, 2.5005, 6.3718, 2.8898, 0, 0, 0], "20922:3717": [1.593, 0, 2.4877, 1.593, 2.9392, 0, 0, 0], "20922:132831": [3.4654, 6.3741, 6.3013, 3.4654, 5.368, 0, 0, 0], "20922:3695": [3.4681, 3.1871, 5.697, 3.4681, 5.7315, 0, 0, 0], "20922:2724": [6.1332, 6.9334, 10.31, 7.2058, 9.4888, 0, 0, 0], "5499:132669": [1.5939, 0, 1.817, 4.7817, 2.9507, 0, 0, 0], "20922:22400": [1.6001, 0, 2.4804, 6.4002, 2.8824, 0, 0, 0], "20922:20740": [5.7785, 9.5232, 9.5675, 0, 9.0837, 0, 0, 0], "20922:133282": [1.6008, 1.6008, 2.8919, 4.8025, 2.4382, 0, 0, 0], "20922:2543": [3.474, 6.4064, 5.2943, 1.8724, 6.199, 0, 0, 0], "20922:132869": [1.602, 1.602, 2.521, 9.6119, 2.8406, 0, 0, 0], "20922:132834": [1.602, 0, 2.925, 1.602, 2.5096, 0, 0, 0], "20922:5308": [1.602, 3.204, 2.4984, 0, 2.889, 0, 0, 0], "20922:22402": [3.4852, 4.806, 6.1057, 1.8832, 5.2629, 0, 0, 0], "20922:21704": [1.602, 4.806, 2.8813, 6.4079, 2.4475, 0, 0, 0], "20922:131438": [1.602, 1.602, 2.9039, 6.4079, 2.494, 0, 0, 0], "20922:132866": [1.602, 1.602, 2.5287, 6.4079, 2.9659, 0, 0, 0], "20922:12705": [3.4658, 8.5336, 5.8817, 5.0678, 5.917, 0, 0, 0], "20922:22055": [8.4408, 13.528, 12.749, 14.087, 13.951, 0, 0, 0], "20922:22056": [1.602, 0, 3.0115, 3.204, 2.5409, 0, 0, 0], "20922:21624": [3.4766, 5.0786, 5.3033, 0, 6.2666, 0, 0, 0], "20922:3712": [3.9071, 3.9071, 6.331, 6.9155, 6.3882, 0, 0, 0], "20922:133198": [1.602, 0, 2.9837, 3.204, 2.528, 0, 0, 0], "20922:22050": [3.4767, 6.9534, 5.2821, 5.6242, 6.2074, 0, 0, 0], "20922:22064": [5.7672, 7.3692, 9.664, 11.462, 8.9675, 0, 0, 0], "20922:22399": [1.602, 8.0099, 2.908, 0, 2.549, 0, 0, 0], "20922:132858": [1.602, 0, 2.9601, 8.0099, 2.523, 0, 0, 0], "20922:130232": [3.4852, 8.0099, 5.7404, 1.8832, 5.7377, 0, 0, 0], "23480:21582": [5.2013, 8.6756, 8.2424, 8.8211, 8.7268, 0, 0, 0], "20922:132856": [1.6024, 0, 2.9304, 1.6024, 2.579, 0, 0, 0], "20922:20995": [3.4747, 1.6024, 5.4825, 1.8724, 6.2745, 0, 0, 0], "20922:132846": [1.6028, 0, 2.5599, 1.6028, 2.9525, 0, 0, 0], "5499:131273": [1.6031, 0, 1.8371, 4.8094, 2.9552, 0, 0, 0], "5487:132670": [1.6055, 0, 1.9011, 4.8164, 2.9734, 0, 0, 0], "19483:20103": [12.391, 36.32, 19.568, 14.695, 18.956, 12.391, 112.59, 37.235], "19483:19257": [12.401, 28.042, 19.332, 9.116, 20.066, 12.401, 86.821, 19.871], "19483:131635": [12.388, 10.39, 19.881, 44.986, 18.931, 12.388, 118.25, 39.632], "19483:21124": [12.388, 2.0086, 19.3, 18.538, 19.974, 12.388, 102.42, 53.706], "3957:22038": [1.6222, 1.6222, 2.784, 3.2443, 2.7704, 0, 0, 0], "3957:131458": [1.6222, 1.6222, 2.7418, 4.8665, 2.7877, 0, 0, 0], "3957:9987": [6.2816, 12.516, 11.208, 7.9509, 10.888, 4.6595, 39.285, 6.6686], "3957:7051": [1.6222, 0, 2.9014, 1.6222, 2.6934, 0, 0, 0], "3957:8490": [1.6222, 1.6222, 2.6934, 0, 2.9014, 0, 0, 0], "3957:10618": [3.6202, 3.2443, 6.2488, 3.9962, 6.7077, 1.9981, 13.987, 7.9923], "3957:11812": [1.6222, 3.2443, 2.9283, 4.8665, 2.7114, 0, 0, 0], "18481:397": [5.5468, 17.455, 10.404, 17.855, 9.2669, 5.5468, 73.724, 16.64], "18481:20728": [5.8018, 12.5, 8.6564, 16.888, 12.267, 5.8018, 65.612, 11.911], "18481:396": [3.7755, 8.642, 7.8045, 5.9289, 5.7695, 3.7755, 61.471, 11.327], "18481:389": [8.1383, 18.317, 14.136, 24.262, 15.4, 8.1383, 74.547, 28.08], "18481:351": [7.9804, 24.946, 16.197, 3.381, 12.693, 7.9804, 95.979, 16.81], "18481:375": [8.2789, 29.522, 14.443, 10.038, 15.645, 8.2789, 83.652, 4.898], "18481:18777": [3.4535, 5.2849, 5.2946, 15.227, 7.1835, 3.4535, 32.285, 3.6627], "18481:301": [6.609, 30.183, 14.162, 2.7446, 10.24, 6.609, 56.619, 21.067], "18481:132922": [3.381, 1.7588, 5.1822, 16.768, 7.0684, 3.381, 39.086, 8.6573], "18481:390": [8.066, 33.233, 15.686, 8.066, 13.676, 8.066, 123.75, 30.351], "18481:2594": [5.5349, 10.812, 11.099, 10.796, 9.169, 5.5349, 64.495, 19.06], "18481:340": [5.6069, 18.861, 10.647, 3.4535, 10.001, 5.6069, 34.812, 10.473], "18481:386": [3.7755, 1.6222, 7.2517, 9.7044, 6.6767, 3.7755, 45.781, 6.4886], "18481:332": [8.1508, 15.811, 14.626, 14.492, 15.328, 8.1508, 77.216, 16.427], "18481:3891": [5.7292, 11.732, 11.207, 5.7292, 9.6543, 5.7292, 60.767, 17.188], "18481:342": [5.6232, 11.902, 10.696, 10.108, 9.9497, 5.6232, 45.048, 23.113], "18481:339": [1.6222, 1.6222, 2.4568, 4.8665, 3.4089, 1.6222, 6.4886, 4.8665], "18481:307": [3.7755, 12.418, 8.1849, 3.7755, 5.7187, 3.7755, 32.358, 10.236], "18481:4703": [3.9569, 8.6264, 8.6498, 7.9138, 5.9615, 3.9569, 31.655, 12.78], "18481:399": [5.5468, 6.7619, 11.058, 10.286, 9.4072, 5.5468, 30.028, 16.774], "18481:635": [3.6902, 5.3124, 7.1773, 4.1361, 6.4509, 3.6902, 39.862, 11.516], "18481:345": [6.4883, 13.886, 12.376, 2.3347, 11.534, 6.4883, 63.776, 23.618], "18481:302": [5.367, 3.9722, 10.738, 7.1258, 8.8751, 5.367, 53.504, 12.22], "18481:401": [5.6069, 9.2696, 10.711, 17.702, 9.7907, 5.6069, 58.126, 5.8161], "18481:285": [5.9123, 23.376, 11.684, 8.4437, 9.6852, 5.9123, 76.997, 17.72], "18481:346": [3.6082, 9.2026, 6.9184, 8.8387, 6.2807, 3.6082, 29.594, 16.419], "18481:387": [8.0665, 29.021, 16.219, 6.6857, 13.435, 8.0665, 72.553, 30.158], "18481:3129": [5.5351, 2.1536, 10.72, 12.966, 9.562, 5.5351, 79.629, 17.97], "18481:132923": [8.0662, 10.22, 12.107, 27.122, 17.272, 8.0662, 111.79, 14.828], "19483:19973": [12.417, 29.102, 19.671, 12.764, 19.151, 12.417, 151.13, 23.962], "19483:21127": [12.425, 20.929, 19.329, 34.064, 19.498, 12.425, 157.25, 37.426], "19483:20092": [12.403, 19.263, 19.302, 20.904, 19.521, 12.403, 108.08, 34.371], "19483:20830": [12.419, 22.275, 18.809, 29.655, 19.994, 12.419, 115.44, 52.209], "19483:21128": [12.388, 36.458, 19.584, 12.232, 19.032, 12.388, 128.47, 37.614], "19483:19258": [12.403, 16.984, 19.364, 10.196, 19.896, 12.403, 126.01, 27.326], "8312:4423": [7.0323, 4.9077, 9.8255, 11.185, 9.8491, 5.409, 70.346, 22.871], "5487:132660": [1.6241, 0, 1.9267, 3.2482, 3.031, 0, 0, 0], "8312:4138": [3.2768, 0, 4.7977, 1.6525, 4.5755, 3.2768, 37.556, 13.135], "8312:2678": [3.395, 3.395, 4.7074, 6.79, 4.6514, 3.395, 35.721, 15.497], "24079:131834": [3.3277, 4.9573, 5.2639, 6.5868, 5.4885, 0, 0, 0], "24079:131841": [7.4896, 8.5835, 12.311, 19.608, 11.914, 4.162, 34.955, 10.152], "23107:4375": [4.9783, 6.6079, 6.8146, 8.3265, 7.697, 0, 0, 0], "23107:2841": [6.7079, 6.6969, 9.9521, 10.028, 9.7397, 0, 0, 0], "24079:131825": [3.3286, 0, 5.3399, 10.053, 5.4796, 0, 0, 0], "24079:22093": [7.4896, 26.865, 12.201, 2.1643, 12.093, 4.1609, 73.068, 14.479], "24079:131812": [7.4902, 13.647, 12.284, 20.073, 11.966, 4.1609, 73.068, 14.479], "24079:131639": [3.33, 5.0291, 5.6538, 9.9215, 5.1711, 0, 0, 0], "24079:22092": [7.4912, 16.748, 12.343, 3.8633, 12.112, 4.1622, 22.976, 6.4952], "24079:20113": [7.5136, 17.328, 12.127, 12.179, 12.353, 4.1855, 30.63, 20.928], "24079:131626": [3.328, 1.6308, 5.6516, 13.312, 5.277, 0, 0, 0], "19483:131423": [12.41, 4.1622, 19.728, 35.814, 18.94, 10.413, 106.34, 19.267], "19483:21685": [12.401, 13.766, 19.158, 36.786, 19.474, 12.401, 90.082, 25.801], "19483:20835": [12.411, 13.847, 19.598, 44.159, 18.894, 10.414, 92.462, 33.51], "19483:19256": [12.415, 47.876, 19.225, 0, 19.528, 12.415, 93.248, 43.857], "24079:20115": [3.3295, 0, 5.2607, 8.3575, 5.5878, 0, 0, 0], "24079:131830": [7.4922, 12.352, 12.291, 6.328, 12.106, 4.1627, 33.133, 1.9974], "24079:22408": [7.492, 23.01, 11.863, 1.9966, 12.484, 4.162, 34.955, 10.152], "24079:131821": [3.33, 0, 5.6617, 8.359, 5.2126, 0, 0, 0], "24079:20802": [7.4914, 3.7962, 12.225, 8.3244, 12.251, 4.1622, 22.976, 6.4952], "24079:20107": [7.4794, 33.622, 11.91, 1.6312, 12.383, 4.15, 49.8, 10.453], "24079:20796": [7.4913, 19.379, 12.313, 5.692, 12.287, 4.1627, 33.133, 1.9974], "24079:131807": [3.3286, 1.6972, 5.584, 13.051, 5.4683, 0, 0, 0], "23390:21037": [9.8971, 22.513, 17.207, 16.395, 15.19, 2.6511, 21.209, 10.604], "23390:21054": [10.786, 8.8093, 17.603, 44.035, 18.713, 4.9574, 44.961, 4.6125], "23390:19972": [12.619, 28.996, 20.713, 11.81, 21.268, 4.9063, 42.298, 14.719], "23390:19968": [10.065, 29.137, 16.983, 12.224, 15.739, 2.6511, 23.86, 0], "23390:19971": [12.321, 42.062, 19.635, 22.371, 20.89, 4.9063, 57.688, 9.8126], "23390:21060": [12.678, 16.961, 21.229, 15.675, 21.258, 4.9563, 51.868, 10.258], "23390:20061": [9.5012, 44.903, 15.593, 11.34, 15.379, 2.2552, 15.786, 6.7656], "23390:21038": [10.627, 15.155, 17.504, 35.262, 18.287, 4.9563, 39.65, 2.3052], "23390:21070": [10.885, 15.033, 18.522, 20.237, 18.654, 7.2115, 76.129, 18.341], "23390:20707": [10.066, 24.967, 16.522, 10.362, 17.149, 2.6511, 21.209, 0], "3957:133103": [1.6316, 1.6316, 2.9543, 8.1578, 2.7598, 0, 0, 0], "3957:7059": [3.6401, 8.1578, 6.2782, 3.6401, 6.709, 2.0086, 30.128, 0], "3957:7044": [1.6316, 0, 2.9342, 4.8947, 2.8421, 0, 0, 0], "3957:133004": [1.6316, 6.5262, 2.9198, 9.7893, 2.8546, 0, 0, 0], "3957:15683": [3.6407, 9.7893, 6.501, 12.554, 6.463, 2.0092, 26.119, 4.0183], "24079:131822": [3.33, 0, 5.4821, 6.7939, 5.4971, 0, 0, 0], "24079:21428": [7.4919, 15.118, 12.237, 0, 12.243, 4.1619, 29.469, 12.486], "23107:655": [6.7393, 13.507, 9.7653, 0, 9.9396, 0, 0, 0], "23107:841": [4.9797, 5.0074, 7.0931, 11.676, 7.3292, 0, 0, 0], "23390:21036": [8.8432, 2.3052, 16.391, 31.614, 13.668, 7.2115, 90.08, 12.118], "23390:21053": [9.5016, 16.789, 15.013, 8.1684, 16.713, 2.2552, 27.063, 13.531], "23390:19976": [12.401, 35.222, 21.167, 3.8654, 20.773, 4.9063, 48.271, 13.531], "23390:21035": [12.064, 15.954, 19.547, 15.62, 20.956, 2.6511, 39.767, 5.3022], "19267:2665": [6.8205, 12.046, 10.744, 10.302, 10.852, 6.8205, 49.397, 29.095], "19267:2655": [11.202, 20.897, 17.216, 10.64, 18.653, 11.202, 86.199, 62.468], "19483:20091": [12.438, 55.521, 18.972, 16.049, 19.807, 12.438, 149.47, 25.61], "19483:21640": [12.411, 15.856, 19.717, 22.291, 19.304, 12.411, 140.26, 40.73], "19483:19970": [12.388, 18.489, 19.64, 0, 19.529, 12.388, 126.88, 19.727], "19483:131643": [12.447, 5.8957, 19.812, 34.937, 19.492, 12.447, 116.79, 56.734], "19267:2640": [6.8213, 5.1688, 10.684, 33.905, 10.855, 6.8213, 62.82, 17.356], "19267:10596": [11.201, 34.41, 17.443, 14.444, 18.435, 11.201, 118.59, 25.287], "8312:8110": [6.7422, 9.8703, 9.3503, 5.1785, 9.3437, 3.3706, 26.965, 11.782], "19267:2642": [11.238, 15.992, 17.905, 10.996, 18.763, 11.238, 99.985, 44.453], "19267:2638": [11.18, 25.318, 18.075, 13.929, 18.062, 11.18, 122.91, 32.401], "8312:6071": [7.1667, 11.85, 9.8697, 11.677, 9.9316, 7.1667, 79.141, 43.598], "8312:885": [1.6337, 1.6337, 2.1518, 1.6337, 2.4906, 1.6337, 14.703, 9.8023], "8315:6725": [7.7302, 1.639, 10.969, 12.722, 10.838, 7.7302, 75.609, 19.325], "8315:4276": [7.7586, 1.6895, 10.895, 5.5708, 10.875, 7.7586, 102.56, 33.825], "23107:4397": [8.4961, 14.997, 13.251, 5.2163, 11.598, 0, 0, 0], "23107:6014": [5.0073, 8.4934, 6.9339, 11.627, 7.5818, 0, 0, 0], "2395:587": [7.2383, 6.023, 10.156, 5.0182, 9.5256, 7.2383, 51.625, 43.855], "2395:453": [7.3167, 8.9569, 9.3737, 5.579, 10.602, 7.3167, 58.306, 31.466], "8315:2850": [7.7362, 15.409, 10.515, 6.096, 10.967, 7.7362, 49.672, 28.316], "8315:8938": [7.7222, 1.6786, 10.887, 9.9603, 10.92, 7.7222, 48.522, 34.898], "8315:2621": [7.7585, 9.8999, 10.819, 7.2093, 10.84, 7.7585, 72.858, 31.635], "8315:4245": [7.7643, 11.084, 9.8224, 11.084, 11.857, 7.7643, 69.906, 31.659], "8315:8940": [7.7614, 8.8524, 10.765, 13.935, 10.714, 7.7614, 63.851, 29.363], "8315:10528": [7.7249, 3.8186, 11.163, 17.54, 10.575, 7.7249, 75.537, 30.422], "20114:11669": [5.0883, 3.3301, 8.214, 0, 7.5183, 3.4472, 25.889, 22.304], "20114:4209": [3.3198, 0, 4.4905, 4.9985, 5.3881, 0, 0, 0], "23107:4398": [5.0082, 6.6492, 7.1803, 1.6987, 7.5668, 0, 0, 0], "23107:4381": [5.0094, 3.3973, 7.4724, 16.784, 7.0112, 0, 0, 0], "20114:20943": [5.1084, 0, 8.3445, 30.655, 7.3999, 1.7088, 20.506, 3.4176], "20114:20926": [5.098, 15.354, 7.8932, 8.7319, 7.7552, 0, 0, 0], "2395:474": [11.204, 19.533, 15.454, 10.709, 14.835, 11.204, 118.47, 36.05], "2395:461": [11.203, 5.6228, 14.846, 13.915, 15.368, 11.203, 94.646, 36.661], "2395:18272": [11.201, 5.0479, 15.51, 13.472, 14.898, 11.201, 89.902, 36.115], "2395:476": [11.206, 16.895, 14.725, 9.0024, 15.434, 11.206, 106.8, 42.609], "2395:589": [7.7688, 2.2282, 10.878, 9.9305, 10.145, 7.7688, 64.826, 29.538], "2395:460": [7.2737, 9.4068, 9.8397, 5.6324, 10.171, 7.2737, 46.447, 34.987], "2395:449": [11.179, 27.215, 15.167, 19.616, 14.757, 11.179, 105.21, 27.693], "2395:481": [11.18, 22.782, 14.723, 5.5027, 15.347, 11.18, 93.246, 47.593], "2395:464": [11.205, 23.378, 15.223, 20.206, 14.75, 11.205, 102.34, 55.986], "2395:479": [11.205, 25.079, 14.765, 20.692, 15.255, 11.205, 105.54, 38.675], "2395:482": [11.206, 24.227, 15.276, 20.129, 14.7, 11.206, 115.27, 46.045], "2395:578": [11.203, 10.106, 14.807, 21.763, 15.366, 11.203, 88.121, 39.97], "2395:6757": [11.179, 7.2405, 15.433, 22.32, 14.58, 11.179, 99.865, 41.43], "2395:455": [11.18, 10.6, 14.663, 20.399, 15.302, 11.18, 104.47, 35.033], "19267:11766": [11.185, 23.441, 17.807, 14.941, 18.299, 11.185, 105.95, 57.113], "19267:2653": [11.168, 49.431, 17.73, 7.9076, 18.122, 11.168, 85.779, 41.512], "8315:656": [7.7354, 17.649, 10.77, 3.3309, 11.059, 7.7354, 69.113, 22.717], "8315:8601": [7.7581, 5.5703, 10.908, 4.9242, 10.771, 7.7581, 96.004, 30.448], "8315:4789": [7.7499, 15.5, 10.884, 6.6596, 10.743, 7.7499, 92.669, 21.023], "8315:4469": [7.7331, 9.9563, 10.632, 10.036, 11.321, 7.7331, 74.706, 25.553], "8315:8600": [7.7374, 7.7002, 10.891, 15.374, 10.716, 7.7374, 44.682, 26.678], "8315:4214": [7.7234, 13.283, 11.067, 6.6399, 10.757, 7.7234, 50.246, 33.26], "8315:659": [7.7512, 7.2416, 11.863, 11.62, 9.8349, 7.7512, 79.609, 29.963], "8315:4211": [7.774, 7.774, 11.043, 6.0857, 11.016, 7.774, 56.62, 30.056], "8312:19198": [3.3139, 3.3139, 4.7243, 8.2995, 4.5227, 3.3139, 31.467, 18.153], "5499:132487": [1.643, 0, 1.8706, 1.643, 3.023, 0, 0, 0], "19267:2649": [6.769, 13.47, 10.35, 13.546, 10.805, 6.769, 57.859, 43.97], "19267:2658": [11.21, 15.581, 18.106, 25.776, 17.807, 11.21, 107.17, 60.649], "19267:2646": [11.186, 0, 18.022, 34.496, 18.061, 11.186, 116.24, 49.935], "19267:13582": [11.198, 19.042, 18.458, 34.57, 17.536, 11.198, 101.76, 41.107], "19267:2654": [11.217, 15.119, 17.828, 26.2, 18.236, 11.217, 90.564, 48.892], "19267:2627": [11.179, 15.473, 18.126, 18.319, 17.816, 11.179, 119.48, 34.226], "19267:214": [6.769, 13.551, 10.603, 9.9201, 10.614, 6.769, 47.919, 28.746], "19267:11678": [11.167, 20.06, 18.159, 12.782, 17.635, 11.167, 90.428, 47.423], "8315:8939": [7.7624, 10.636, 11.762, 5.5234, 10.036, 7.7624, 81.41, 17.23], "8315:654": [7.7401, 20.954, 9.863, 8.2791, 11.954, 7.7401, 78.44, 36.522], "8315:4319": [7.7401, 9.9662, 10.992, 24.366, 10.715, 6.0915, 65.368, 26.592], "8315:5777": [7.7624, 2.1879, 10.958, 5.5746, 10.869, 6.1139, 58.215, 10.674], "8315:5778": [7.7644, 3.8769, 10.841, 11.553, 10.776, 7.7644, 49.864, 16.714], "8315:8602": [7.7542, 15.02, 10.768, 2.1768, 10.882, 7.7542, 62.074, 21.55], "20114:20936": [5.1049, 10.318, 8.1225, 10.144, 7.5901, 0, 0, 0], "20114:4939": [9.5351, 7.7769, 14.588, 7.4057, 15.214, 0, 0, 0], "8315:8937": [7.7731, 5.4902, 10.706, 18.229, 10.932, 7.7731, 75.169, 25.46], "8315:6640": [7.7648, 6.1273, 10.846, 13.291, 10.752, 7.7648, 94.979, 25.986], "20114:4282": [7.2708, 15.781, 11.767, 5.5124, 10.652, 0, 0, 0], "20114:11676": [6.8241, 22.519, 10.331, 6.864, 10.631, 0, 0, 0], "20114:20928": [5.1057, 3.299, 8.1111, 6.8639, 7.5587, 0, 0, 0], "20114:11692": [5.107, 11.963, 7.9814, 3.299, 7.5957, 0, 0, 0], "20114:20933": [7.2955, 15.918, 11.487, 8.683, 11.125, 3.8391, 43.339, 16.466], "20114:4371": [5.1167, 36.173, 7.5909, 5.0574, 8.2027, 5.1167, 54.258, 15.073], "2395:579": [11.186, 8.8339, 15.216, 10.649, 14.57, 11.186, 137.91, 35.828], "2395:456": [11.186, 5.6444, 14.449, 14.588, 15.288, 11.186, 155.79, 50.111], "2395:584": [11.241, 0, 15.209, 10.017, 14.88, 11.241, 131.55, 52.324], "2395:586": [11.244, 11.253, 14.609, 2.2426, 15.355, 11.244, 93.043, 45.607], "8315:7368": [7.757, 16.712, 10.844, 13.864, 10.702, 7.757, 96.209, 26.157], "8315:5776": [7.7427, 1.6497, 11.09, 13.258, 10.684, 7.7427, 61.385, 17.186], "8315:4325": [7.8389, 5.0587, 11.047, 17.882, 10.827, 6.1892, 86.217, 12.762], "8315:14075": [7.7795, 1.6497, 10.814, 18.381, 10.974, 6.1298, 64.981, 14.534], "8315:657": [7.7664, 9.8677, 10.983, 8.904, 10.685, 7.7664, 66.598, 16.681], "8315:5533": [7.7546, 5.514, 10.656, 11.645, 10.905, 7.7546, 58.544, 24.888], "8315:2851": [7.7712, 12.708, 10.764, 14.395, 10.832, 7.7712, 59.322, 32.232], "8315:4205": [7.7709, 10.513, 10.651, 15.396, 10.752, 7.7709, 83.799, 33.339], "8315:4356": [7.7823, 8.3715, 10.893, 5.5803, 10.97, 7.7823, 85.004, 24.407], "8315:5779": [7.7636, 7.801, 10.91, 9.4507, 10.796, 7.7636, 75.947, 27.128], "20114:20927": [5.1066, 5.2152, 8.0814, 8.3461, 7.4671, 0, 0, 0], "20114:19349": [5.1061, 6.7075, 7.4906, 15.705, 8.1965, 1.7584, 12.309, 1.7584], "20114:20934": [5.0964, 1.6497, 7.9534, 11.951, 7.6304, 0, 0, 0], "20114:20944": [5.1061, 3.2994, 8.0294, 6.8645, 7.5433, 0, 0, 0], "20114:18415": [5.127, 3.5167, 7.8105, 5.0578, 8.0495, 3.3687, 31.898, 11.617], "20114:20003": [7.2867, 15.331, 11.224, 9.0152, 11.381, 7.2867, 79.862, 35.186], "20114:11627": [9.5576, 24.958, 15.107, 10.16, 14.791, 9.5576, 84.107, 36.022], "20114:14253": [5.0965, 11.888, 7.9243, 3.4465, 7.5239, 1.6499, 14.849, 0], "20114:4257": [5.0966, 11.698, 7.44, 20.748, 7.7502, 0, 0, 0], "20114:20932": [6.8349, 10.429, 10.259, 13.436, 10.791, 0, 0, 0], "20114:4150": [5.128, 8.3612, 8.031, 8.5765, 7.8575, 5.128, 56.526, 10.188], "20114:20930": [5.0969, 11.883, 7.0882, 18.631, 8.4585, 3.3398, 33.36, 20.154], "2395:480": [11.244, 11.865, 15.199, 5.6424, 14.608, 11.244, 105.69, 57.686], "2395:457": [11.244, 5.6424, 14.901, 10.859, 15.075, 11.244, 95.218, 56.566], "2395:162": [11.194, 22.438, 15.161, 19.495, 14.386, 11.194, 111.06, 50.921], "2395:459": [11.193, 23.43, 14.372, 13.07, 15.143, 11.193, 99.791, 48.279], "2395:6775": [11.189, 24.986, 15.129, 11.118, 14.403, 11.189, 104.41, 61.033], "2395:445": [11.186, 12.973, 14.474, 16.082, 15.007, 11.186, 130.71, 56.95], "2395:471": [11.245, 16.44, 15.19, 13.439, 14.564, 11.245, 101.25, 62.297], "2395:452": [11.245, 19.08, 14.748, 13.933, 14.974, 11.245, 86.01, 46.613], "2395:466": [11.245, 20.663, 14.884, 11.7, 14.79, 11.245, 85.474, 32.156], "2395:473": [11.245, 11.661, 14.506, 28.772, 14.999, 11.245, 88.388, 63.548], "2395:465": [11.193, 7.8229, 14.946, 27.562, 14.547, 11.193, 99.37, 47.194], "2395:478": [11.194, 18.658, 14.511, 12.221, 14.914, 11.194, 107.14, 49.836], "19267:2643": [11.225, 12.907, 17.898, 35.397, 18.165, 11.225, 118.76, 58.764], "19267:7657": [11.206, 22.114, 18.094, 14.146, 17.989, 11.206, 109.65, 54.17], "8315:624": [7.7823, 10.531, 10.97, 11.747, 10.709, 7.7823, 70.004, 21.069], "8315:4277": [7.766, 9.4543, 10.73, 9.3796, 11.028, 7.766, 74.473, 27.174], "8315:2845": [7.7611, 12.246, 10.697, 3.8931, 10.776, 7.7611, 83.837, 26.17], "8315:2844": [7.7465, 15.971, 10.596, 5.5188, 11.155, 7.7465, 75.512, 20.536], "8315:2620": [7.768, 19.39, 10.875, 0, 10.804, 7.768, 93.1, 17.679], "8315:653": [7.8528, 11.924, 10.919, 1.7592, 11.049, 7.8528, 101.02, 16.221], "8315:2849": [7.7736, 17.7, 10.918, 6.0329, 10.564, 7.7736, 64.445, 25.563], "8315:2597": [7.7708, 12.097, 10.554, 17.193, 10.74, 7.7708, 75.389, 33.416], "8315:2869": [7.7723, 19.876, 10.92, 2.1915, 10.564, 7.7723, 75.151, 23.77], "8315:4231": [7.7688, 9.9969, 10.711, 7.7798, 10.935, 7.7688, 95.015, 27.685], "19267:2651": [11.226, 13.488, 17.909, 44.893, 18.063, 11.226, 128.76, 35.183], "19267:2647": [11.21, 52.288, 17.94, 10.838, 18, 11.21, 102.71, 39.854], "5487:131975": [3.4134, 1.6525, 4.0935, 22.35, 6.2768, 0, 0, 0], "19267:2637": [11.226, 17.052, 17.877, 17.851, 18.311, 11.226, 99.341, 37.377], "19267:2661": [11.236, 24.182, 18.433, 8.8604, 17.836, 11.236, 108.37, 52.368], "19267:19314": [11.226, 18.763, 17.924, 35.557, 18.248, 11.226, 114.7, 43.129], "19267:2662": [11.238, 28.119, 18.343, 21.37, 17.805, 11.238, 102.66, 52.267], "19267:1038": [11.262, 16.775, 17.984, 13.4, 18.457, 11.262, 79.683, 37.722], "19267:2652": [11.234, 21.775, 18.424, 20.473, 17.911, 11.234, 80.538, 52.806], "19267:215": [6.8082, 8.4615, 10.554, 10.154, 10.978, 6.8082, 63.269, 32.383], "19267:2664": [6.8057, 8.3219, 10.971, 6.7388, 10.59, 6.8057, 56.205, 22.384], "19267:2650": [11.248, 17.835, 18.088, 19.189, 18.455, 11.248, 77.116, 44.052], "19267:2728": [11.218, 10.76, 18.248, 14.028, 18.26, 11.218, 93.005, 58.139], "2395:472": [11.257, 15.315, 14.788, 5.2169, 14.966, 11.257, 108.31, 45.93], "2395:580": [11.257, 9.5997, 14.456, 19.697, 15.218, 11.257, 109.73, 43.238], "8315:2848": [7.796, 8.2775, 10.943, 12.226, 10.595, 7.796, 60.609, 15.112], "8315:5774": [7.7612, 6.0631, 10.756, 21.186, 10.782, 7.7612, 70.151, 13.255], "8315:467": [7.7862, 20.667, 10.928, 8.2775, 10.505, 7.7862, 74.085, 13.394], "8315:2847": [7.771, 14.404, 10.423, 7.7212, 11.168, 7.771, 59.991, 14.972], "24079:131814": [7.5189, 8.3324, 12.252, 9.9823, 12.278, 4.1619, 29.469, 12.486], "20114:19348": [5.135, 6.735, 8.0492, 3.3767, 8.1738, 0, 0, 0], "20114:20843": [5.1256, 5.0755, 7.6793, 6.6849, 8.3179, 0, 0, 0], "20114:20956": [5.1259, 1.709, 8.076, 10.202, 8.1515, 1.7579, 17.579, 3.5159], "20114:20929": [7.2996, 15.74, 10.809, 5.5902, 12.159, 0, 0, 0], "2395:462": [11.255, 7.4057, 14.856, 23.915, 14.682, 11.255, 90.414, 52.394], "2395:582": [11.255, 3.3186, 14.515, 20.85, 14.998, 11.255, 90.305, 47.662], "2395:447": [11.242, 15.191, 14.927, 12.963, 14.628, 11.242, 135.98, 38.815], "2395:2619": [11.24, 15.224, 14.682, 20.82, 14.692, 11.24, 103.57, 48.873], "2395:470": [11.255, 29.552, 14.916, 1.6593, 14.583, 11.255, 95.915, 37.765], "2395:444": [11.255, 10.035, 14.793, 3.8875, 14.817, 11.255, 91.641, 51.936], "2395:588": [11.23, 6.1899, 14.669, 46.978, 14.518, 11.23, 92.571, 55.16], "2395:458": [11.227, 30.576, 14.309, 12.274, 14.988, 11.227, 80.705, 56.379], "3951:20776": [5.5399, 19.088, 7.7954, 16.373, 9.2446, 2.1529, 15.07, 2.1529], "3951:133838": [3.387, 3.4555, 5.388, 16.935, 4.8445, 0, 0, 0], "3951:131403": [5.3955, 6.7736, 8.1433, 13.78, 8.3479, 2.0087, 16.069, 2.0087], "3951:22372": [3.3868, 1.7275, 5.3593, 6.7736, 4.9851, 0, 0, 0], "3951:133844": [5.3957, 15.769, 8.225, 7.7538, 8.4348, 2.0087, 20.087, 10.043], "3951:133851": [3.387, 1.7277, 5.2606, 11.752, 5.1914, 0, 0, 0], "20114:20938": [5.1247, 6.9309, 8.1826, 13.467, 7.7794, 1.6593, 21.571, 1.6593], "20114:4379": [5.1153, 16.945, 7.6482, 1.6981, 8.1604, 3.4172, 39.15, 5.1752], "20114:4207": [3.3771, 5.0363, 5.5531, 3.3186, 5.0249, 0, 0, 0], "20114:19208": [7.8477, 5.5592, 12.621, 7.7486, 12.204, 0, 0, 0], "3951:133842": [5.4062, 3.3966, 8.17, 5.7562, 8.7024, 2.0097, 18.087, 6.029], "3951:133850": [3.3966, 1.7369, 5.1461, 3.3966, 5.3393, 0, 0, 0], "20114:20939": [5.1157, 1.6981, 8.0828, 16.947, 7.7768, 0, 0, 0], "20114:20941": [5.1267, 8.3477, 8.3514, 3.467, 7.9038, 0, 0, 0], "3951:133832": [5.3834, 20.479, 8.7987, 5.9568, 7.5209, 1.9856, 19.856, 7.9424], "3951:131419": [3.3978, 0, 5.0263, 18.494, 5.238, 0, 0, 0], "2395:585": [11.23, 22.422, 14.907, 5.2121, 14.405, 11.23, 100.62, 56.23], "2395:583": [11.23, 13.028, 14.755, 7.7516, 14.729, 11.23, 91.491, 65.278], "2395:450": [11.233, 5.6061, 14.709, 25.955, 14.772, 11.233, 91.729, 42.345], "2395:477": [11.232, 13.382, 14.902, 30.605, 14.532, 11.232, 94.689, 34.54], "2395:448": [11.232, 35.079, 14.833, 11.594, 14.614, 11.232, 105.19, 32.534], "2395:164": [11.233, 29.235, 14.491, 15.149, 15.017, 11.233, 105.61, 57.651], "2395:463": [11.259, 2.1914, 15.166, 28.167, 14.621, 11.259, 108.66, 36.681], "2395:475": [11.259, 27.703, 15.116, 1.7289, 14.722, 11.259, 117.24, 34.914], "2395:468": [11.246, 24.292, 14.609, 12.245, 15.017, 11.246, 111.37, 49.188], "2395:483": [11.242, 9.5021, 14.864, 18.18, 14.744, 11.242, 114.58, 31.29], "19267:2644": [6.7989, 0, 11.441, 18.687, 10.294, 6.7989, 54.568, 27.029], "23348:8": [1.6605, 1.6605, 2.8188, 4.9814, 2.0933, 1.6605, 11.623, 11.623], "23348:17": [1.6605, 4.9814, 2.0933, 1.6605, 2.8188, 1.6605, 11.623, 11.623], "19267:2645": [6.7998, 13.61, 11.262, 13.716, 10.4, 6.7998, 90.196, 18.769], "19267:13584": [11.295, 21.181, 17.985, 7.3658, 18.897, 11.295, 115.03, 31.057], "19267:10532": [11.294, 21.841, 19.115, 5.5263, 17.84, 11.294, 75.609, 29.877], "19267:8942": [6.8047, 3.4814, 11.152, 22.047, 10.463, 6.8047, 82.066, 22.028], "19267:18243": [11.289, 10.148, 18.024, 30.574, 18.841, 11.289, 95.107, 44.407], "19267:2641": [11.298, 3.9055, 18.741, 13.609, 18.286, 11.298, 99.861, 45.608], "3951:133847": [5.413, 3.333, 8.5184, 7.7659, 8.5971, 2.0097, 28.135, 4.0193], "3951:133836": [3.4034, 1.7369, 5.0767, 3.333, 5.6466, 0, 0, 0], "3951:133831": [3.6761, 1.6665, 6.2118, 6.029, 5.3113, 2.0097, 24.116, 8.0386], "3951:133833": [1.6665, 0, 1.7484, 1.6665, 3.4211, 0, 0, 0], "2395:581": [7.3035, 5.5956, 9.4707, 1.6677, 9.8722, 7.3035, 49.36, 35.676], "3951:133840": [3.4767, 1.6681, 5.6511, 17.383, 4.9272, 0, 0, 0], "3951:18334": [5.4863, 19.393, 7.8117, 13.726, 9.0457, 2.0097, 16.077, 4.0193], "20922:21601": [1.6681, 0, 3.0603, 1.6681, 2.6301, 0, 0, 0], "20922:132854": [3.5405, 3.5405, 5.9589, 3.7447, 5.9335, 0, 0, 0], "3951:133841": [3.4062, 1.6687, 5.4953, 5.0749, 5.089, 0, 0, 0], "3951:133843": [5.3928, 5.0749, 8.3474, 7.6284, 8.2829, 1.9866, 13.906, 11.919], "2395:16721": [7.799, 3.9387, 10.658, 8.3216, 10.061, 7.799, 55.297, 34.98], "3951:131412": [1.6689, 1.6689, 3.2895, 1.6689, 1.9162, 0, 0, 0], "3951:133846": [3.8228, 1.6689, 4.7584, 14.592, 7.2362, 2.1539, 21.539, 6.4617], "8312:4129": [3.3403, 1.6707, 4.6781, 3.3403, 4.6897, 3.3403, 38.412, 21.712], "20114:4366": [9.5863, 11.8, 15.363, 12.771, 14.893, 6.1898, 45.087, 30.949], "20114:20844": [3.4053, 6.8105, 5.5586, 11.934, 5.0618, 1.7178, 18.896, 8.589], "20114:14290": [3.4457, 6.8207, 4.9739, 5.1332, 5.653, 0, 0, 0], "20114:20945": [3.4465, 1.6883, 5.0651, 17.163, 5.6839, 1.7583, 19.341, 5.2748], "20381:22016": [1.6887, 0, 2.8458, 1.6887, 2.1198, 0, 0, 0], "20114:20923": [3.4472, 1.7582, 5.4131, 13.996, 5.3653, 1.6891, 11.824, 13.513], "5487:132614": [1.6911, 0, 2.0068, 10.147, 3.1143, 0, 0, 0], "20381:21156": [1.6977, 6.7906, 2.1207, 0, 2.7901, 0, 0, 0], "20381:133288": [3.9656, 9.629, 6.5202, 3.9656, 5.131, 0, 0, 0], "20114:18414": [3.446, 8.59, 5.4962, 10.488, 5.3624, 0, 0, 0], "20114:4365": [3.4461, 3.4961, 5.465, 5.0942, 5.5075, 0, 0, 0], "20381:21656": [3.8771, 6.7947, 6.9241, 2.1784, 4.9317, 0, 0, 0], "23390:21045": [12.011, 9.8104, 20.043, 58.458, 19.966, 2.3052, 18.441, 2.3052], "23390:19975": [10.521, 36.334, 18.381, 7.5327, 17.37, 4.9063, 53.574, 2.2552], "23390:21039": [8.5731, 7.4528, 14.4, 19.191, 14.692, 4.9563, 48.871, 6.9155], "23390:21076": [9.8458, 11.903, 16.444, 17.467, 16.449, 2.3052, 18.441, 13.831], "23390:21068": [10.852, 10.427, 19.933, 19.151, 17.447, 4.9563, 48.871, 14.869], "20114:19213": [3.4572, 12.012, 5.3874, 3.3982, 5.4827, 0, 0, 0], "23390:20062": [8.6031, 42.727, 13.222, 1.9976, 15.784, 4.9063, 39.251, 12.464], "20114:20924": [3.4563, 0, 5.1008, 12.068, 5.9456, 0, 0, 0], "5487:132654": [1.6997, 1.6997, 2.0237, 1.6997, 3.1262, 0, 0, 0], "20114:18413": [3.4559, 1.7079, 5.7404, 5.204, 5.4345, 0, 0, 0], "20114:20931": [3.4551, 3.4551, 5.3466, 3.4551, 5.7408, 0, 0, 0], "20114:20937": [3.4553, 1.7472, 5.7198, 3.4553, 5.3355, 0, 0, 0], "20114:10343": [3.456, 12.196, 5.3207, 3.4958, 5.7081, 0, 0, 0], "20114:20940": [3.4667, 1.7083, 5.5222, 5.175, 5.6087, 0, 0, 0], "8107:7764": [4.1588, 1.7113, 6.2109, 7.3426, 6.2231, 4.1588, 41.588, 36.454], "20114:19350": [3.4759, 14.025, 5.456, 3.4759, 5.6873, 0, 0, 0], "20114:20922": [3.4768, 1.7584, 5.9265, 3.5167, 5.2931, 0, 0, 0], "20114:20935": [3.4755, 5.2713, 5.7608, 3.5142, 5.5431, 0, 0, 0], "3959:21114": [6.0555, 11.674, 9.5925, 7.161, 9.1805, 2.387, 21.483, 7.161], "3959:10603": [1.7188, 0, 2.1721, 3.4377, 2.8921, 0, 0, 0], "3959:652": [6.1437, 19.749, 10.671, 17.418, 8.7872, 2.387, 31.031, 2.387], "3959:131395": [1.7261, 3.4522, 2.1078, 5.1782, 2.9232, 0, 0, 0], "3959:11177": [1.7269, 0, 2.9946, 5.1807, 2.1511, 0, 0, 0], "3959:2608": [1.7269, 5.1807, 2.1511, 0, 2.9946, 0, 0, 0], "3959:131394": [3.6765, 3.4538, 6.4059, 0, 4.885, 0, 0, 0], "3959:418": [1.7269, 0, 2.2433, 3.4538, 2.9036, 0, 0, 0], "3959:18846": [1.7269, 6.9076, 2.9198, 0, 2.177, 0, 0, 0], "3959:7170": [1.7269, 0, 2.177, 6.9076, 2.9198, 0, 0, 0], "3959:8560": [1.7269, 0, 3.0342, 3.4538, 2.1146, 0, 0, 0], "3959:13397": [3.7575, 3.4538, 4.9868, 2.0306, 6.5951, 0, 0, 0], "3959:2831": [6.0636, 8.2279, 9.431, 0, 9.9196, 2.387, 16.709, 11.935], "3959:10605": [1.7269, 0, 2.1519, 3.4538, 2.9496, 0, 0, 0], "3959:410": [1.7269, 6.9076, 2.9633, 0, 2.0936, 0, 0, 0], "3959:412": [1.7269, 0, 2.0936, 6.9076, 2.9633, 0, 0, 0], "3959:661": [1.7269, 3.4538, 3.0675, 5.1807, 2.0382, 0, 0, 0], "3959:131855": [4.1139, 5.1807, 6.2261, 10.615, 7.0211, 2.387, 19.096, 0], "3959:21118": [3.6765, 10.584, 6.4966, 13.202, 4.6541, 0, 0, 0], "3959:18016": [1.7269, 3.4538, 2.1191, 8.6346, 3.0774, 0, 0, 0], "3959:663": [1.7269, 0, 3.2169, 1.7269, 2.1526, 0, 0, 0], "3959:18019": [3.6765, 3.6765, 5.5472, 3.8992, 5.9278, 0, 0, 0], "3959:664": [1.7269, 0, 3.1382, 1.7269, 2.1422, 0, 0, 0], "3959:131846": [6.0524, 11.475, 8.9364, 9.0771, 9.8441, 2.3758, 23.758, 11.879], "3959:20848": [1.7269, 0, 3.0632, 3.4538, 2.1322, 0, 0, 0], "3959:18012": [6.1445, 19.094, 9.4788, 2.0306, 10.174, 2.387, 14.322, 16.709], "3959:20124": [3.7575, 5.4844, 6.5771, 6.0917, 4.9839, 0, 0, 0], "3959:18013": [1.7269, 0, 2.1631, 3.4538, 2.9917, 0, 0, 0], "3959:2614": [3.6765, 3.4538, 5.5834, 3.6765, 5.5596, 0, 0, 0], "3959:131854": [1.7269, 1.7269, 2.1137, 3.4538, 3.0022, 0, 0, 0], "3959:8565": [1.7269, 0, 3.0123, 1.7269, 2.1051, 0, 0, 0], "3959:404": [6.0636, 5.6262, 9.6576, 11.498, 9.0493, 2.387, 14.322, 4.774], "3959:20125": [3.6765, 7.1304, 6.3571, 7.3531, 4.8005, 0, 0, 0], "3959:18017": [1.7269, 3.4538, 2.0969, 5.1807, 2.9466, 0, 0, 0], "3959:21664": [6.1445, 11.933, 10.064, 8.5315, 9.4576, 2.387, 42.966, 14.322], "3959:5528": [1.7269, 1.7269, 2.1258, 3.4538, 2.9943, 0, 0, 0], "3959:8567": [1.7269, 0, 3.0039, 1.7269, 2.1175, 0, 0, 0], "3959:17580": [3.6765, 1.7269, 5.5868, 5.8489, 5.6533, 0, 0, 0], "3959:20126": [1.7269, 5.1807, 2.9424, 1.7269, 2.1095, 0, 0, 0], "3959:21663": [1.7269, 1.7269, 2.1095, 5.1807, 2.9424, 0, 0, 0], "3959:8571": [3.7575, 8.9382, 5.8151, 13.91, 5.6391, 0, 0, 0], "3959:420": [1.7269, 1.7269, 2.1018, 6.9076, 2.9873, 0, 0, 0], "3959:131851": [6.0636, 9.08, 10.728, 14.952, 8.6199, 2.387, 14.322, 16.709], "3959:20123": [1.7269, 3.4538, 2.0944, 5.1807, 3.0645, 0, 0, 0], "3959:8566": [1.7269, 0, 3.1054, 15.542, 2.1206, 0, 0, 0], "3959:17865": [4.1139, 17.929, 5.9989, 7.161, 7.3255, 2.387, 28.644, 11.935], "3959:17581": [1.7269, 5.1807, 3.0466, 3.4538, 2.3748, 0, 0, 0], "3959:4520": [1.7269, 3.4538, 2.3748, 5.1807, 3.0466, 0, 0, 0], "3959:22010": [3.6765, 7.1304, 5.8163, 5.8489, 5.7662, 0, 0, 0], "3959:651": [1.7269, 0, 2.3949, 5.1807, 3.0863, 0, 0, 0], "5487:132652": [1.7311, 0, 2.087, 6.9243, 3.138, 0, 0, 0], "22059:17832": [1.739, 1.739, 2.2816, 0, 2.9639, 1.739, 17.39, 6.956], "18481:16728": [3.9122, 0, 5.9661, 10.372, 8.231, 3.9122, 46.551, 7.4297], "18481:303": [3.8268, 2.068, 7.337, 17.066, 6.5695, 3.8268, 33.301, 9.7217], "18481:348": [6.2763, 15.979, 12.013, 10.126, 11.074, 6.2763, 54.832, 13.539], "18481:402": [3.8268, 0, 8.5389, 9.1032, 5.5683, 3.8268, 29.996, 11.48], "18481:18785": [4.0935, 4.6695, 6.1323, 10.522, 8.9313, 4.0935, 29.231, 4.6695], "18481:308": [1.7588, 1.7588, 2.5569, 7.0352, 3.7462, 1.7588, 19.347, 5.2764], "5487:132477": [1.7605, 0, 2.1386, 14.084, 3.1949, 0, 0, 0], "5487:132481": [1.7609, 0, 2.1244, 10.565, 3.2169, 0, 0, 0], "5487:132404": [1.7609, 3.5218, 2.1219, 12.326, 3.2211, 0, 0, 0], "5487:131360": [1.7622, 1.7622, 2.1272, 8.8109, 3.2383, 0, 0, 0], "20649:21485": [3.6181, 0, 6.0966, 21.618, 5.6551, 3.6181, 39.844, 3.573], "20649:4178": [8.5347, 29.022, 13.979, 0, 14.442, 8.5347, 81.777, 18.323], "20649:21486": [3.6187, 5.3628, 6.1845, 16.175, 5.816, 3.6187, 32.569, 7.2375], "20649:17641": [8.5348, 18.661, 14.123, 10.279, 14.368, 8.5348, 94.268, 19.5], "20649:7536": [8.5368, 10.855, 14.987, 11.025, 13.886, 3.6185, 32.525, 1.83], "20649:20884": [3.6185, 3.6185, 5.4768, 10.855, 6.6728, 3.6185, 32.525, 1.83], "20649:21030": [3.6201, 0, 6.2593, 7.2831, 6.1851, 3.6201, 37.947, 7.1547], "20649:12634": [8.5375, 9.7143, 14.398, 22.265, 14.391, 8.5375, 74.965, 9.5859], "20649:21479": [3.6192, 1.7887, 6.5413, 10.899, 5.4039, 3.6192, 32.614, 5.4496], "20649:18444": [8.5353, 15.815, 13.588, 4.2743, 14.848, 8.5353, 94.313, 17.712], "20649:20883": [3.6187, 1.7887, 6.5815, 7.1961, 5.4376, 0, 0, 0], "20649:20886": [8.5356, 7.1961, 13.613, 18.969, 14.905, 4.9169, 46.511, 9.7196], "20649:20973": [3.6187, 5.366, 6.6275, 9.0261, 5.4821, 0, 0, 0], "20649:20921": [8.5347, 11.455, 14.009, 22.543, 14.822, 4.916, 56.334, 12.319], "20649:21483": [3.6196, 0, 6.3706, 27.253, 5.8019, 3.6196, 59.576, 0], "20649:2764": [8.5365, 32.115, 14.042, 2.4855, 14.604, 8.5365, 96.534, 2.4855], "20649:20909": [3.6194, 1.8306, 6.3225, 5.4081, 5.9761, 0, 0, 0], "20649:2792": [8.5376, 12.815, 14.385, 1.8306, 14.636, 0, 0, 0], "20649:2976": [3.6205, 1.7889, 5.9609, 14.525, 6.5104, 3.6205, 23.512, 1.8316], "20649:5159": [8.5374, 31.705, 14.834, 1.7889, 14.136, 8.5374, 70.023, 11.551], "20649:18889": [3.6201, 0, 6.127, 16.312, 6.3192, 0, 0, 0], "20649:3683": [8.535, 28.626, 14.398, 4.9148, 14.591, 4.9148, 41.583, 12.205], "20649:6517": [3.6206, 3.6629, 5.9129, 9.0726, 6.5808, 3.6206, 27.133, 7.2411], "20649:12633": [8.5374, 11.558, 14.814, 8.5256, 14.153, 8.5374, 64.091, 9.7267], "20649:18395": [3.6196, 0, 6.1568, 14.561, 5.9756, 3.6196, 43.476, 5.3673], "20649:2762": [8.5369, 36.826, 14.108, 2.4312, 14.37, 8.5369, 80.494, 7.7985], "20649:20919": [3.6212, 0, 5.6337, 19.811, 6.8372, 0, 0, 0], "20649:7151": [8.5373, 36.989, 15.032, 2.4293, 14.16, 4.916, 56.334, 12.319], "20649:20865": [3.621, 1.8315, 5.7508, 12.653, 6.8, 3.621, 27.22, 14.358], "20649:9531": [8.5358, 17.567, 15.264, 14.146, 13.83, 8.5358, 68.804, 26.563], "20649:18736": [1.7896, 1.7896, 2.4867, 0, 3.6937, 1.7896, 17.896, 7.1586], "20649:19345": [6.7063, 0, 12.039, 9.193, 10.811, 6.7063, 59.83, 21.908], "8316:18851": [20.483, 35.386, 29.979, 18.173, 29.277, 20.483, 195.58, 91.638], "8316:131703": [22.329, 34.709, 31.395, 30.05, 33.229, 22.329, 218.68, 82.822], "8316:18003": [22.996, 45.43, 33.562, 32.806, 32.576, 22.996, 212.75, 82.658], "8316:18000": [22.166, 42.452, 31.663, 18.646, 32.478, 22.166, 217.53, 70.441], "5487:132478": [1.8025, 0, 2.1896, 1.8025, 3.3177, 0, 0, 0], "8316:22069": [22.587, 10.82, 34.274, 51.304, 30.951, 22.587, 127.31, 109.48], "8316:17997": [20.461, 25.242, 29.172, 17.384, 30.207, 20.461, 226.12, 52.224], "8316:8896": [22.783, 25.334, 33.763, 52.138, 32.15, 22.783, 186.79, 96.266], "8316:18002": [22.841, 15.833, 32.395, 36.455, 33.736, 22.841, 219.13, 79.306], "8316:18004": [21.883, 37.97, 32.435, 16.023, 30.887, 21.883, 211.61, 104.29], "8316:20774": [24.909, 36.069, 35.107, 30.514, 36.346, 24.909, 295.98, 109.28], "5487:134012": [1.823, 0, 2.2118, 5.469, 3.3497, 0, 0, 0], "18481:21979": [6.5164, 13.355, 9.6154, 19.284, 14.319, 6.5164, 91.87, 9.4264], "18481:338": [1.8314, 0, 4.1497, 3.6627, 2.6535, 1.8314, 23.808, 5.4941], "5487:132664": [1.8336, 0, 2.2216, 3.6671, 3.3708, 0, 0, 0], "5487:131215": [1.8336, 0, 2.2199, 11.001, 3.3721, 0, 0, 0], "8316:18894": [20.257, 18.245, 28.955, 21.247, 29.511, 20.257, 195.73, 67.672], "8316:17998": [18.119, 17.984, 26.11, 32.114, 26.298, 18.119, 179.82, 71.535], "5487:131307": [1.8437, 0, 2.2236, 9.2187, 3.3924, 0, 0, 0], "5499:131288": [1.8442, 0, 3.1651, 11.065, 2.1548, 0, 0, 0], "5487:22411": [1.8517, 3.7035, 2.2277, 3.7035, 3.405, 0, 0, 0], "20296:10834": [13.463, 23.393, 19.618, 19.138, 19.655, 13.463, 135.14, 82.445], "20296:174": [13.464, 41.887, 19.115, 11.697, 19.849, 13.464, 152.77, 53.292], "20296:21943": [13.464, 21.522, 19.805, 23.558, 19.364, 13.464, 133.13, 63.828], "20296:572": [13.461, 18.906, 19.397, 16.33, 19.791, 13.461, 129.38, 46.737], "20296:7672": [13.461, 29.371, 19.221, 14.844, 20.038, 13.461, 131.33, 69.382], "20296:2290": [13.462, 22.001, 19.327, 16.534, 19.954, 13.462, 122.68, 77.377], "20296:489": [13.464, 5.6337, 19.935, 18.914, 19.658, 13.464, 96.197, 68.431], "20296:139": [13.463, 30.372, 19.654, 16.253, 19.438, 13.463, 125.85, 63.032], "20296:3611": [13.464, 17.233, 20.071, 11.344, 19.446, 13.464, 143, 50.152], "20296:7853": [13.463, 13.936, 19.358, 6.1428, 20.162, 13.463, 120.25, 45.493], "20296:8169": [13.463, 6.3713, 19.553, 36.613, 19.902, 13.463, 147.75, 54.225], "20296:997": [13.462, 23.777, 19.229, 13.492, 20.078, 13.462, 125.38, 67.905], "20296:20301": [13.46, 9.8156, 19.409, 17.518, 20.056, 13.46, 131.33, 57.363], "20296:20703": [13.462, 11.305, 20.121, 23.913, 19.516, 13.462, 113.85, 47.901], "20296:443": [13.462, 27.479, 19.322, 20.747, 19.813, 13.462, 134.91, 51.995], "20296:20710": [13.464, 10.436, 20.054, 33.538, 19.305, 13.464, 143.02, 55.54], "20296:19246": [13.461, 24.436, 19.442, 25.956, 19.763, 13.461, 123.53, 47.774], "20296:2528": [13.457, 8.2309, 19.969, 23.924, 19.294, 13.457, 105.07, 56.214], "20296:8089": [13.46, 19.499, 19.307, 21.227, 19.779, 13.46, 110.36, 55.225], "20296:2922": [13.461, 21.283, 19.61, 21.175, 19.475, 13.461, 136.91, 73.464], "20296:105": [13.464, 40.767, 19.464, 15.089, 19.695, 13.464, 144.08, 53.763], "20296:22281": [13.464, 8.4356, 19.9, 23.822, 19.296, 13.464, 144.82, 59.655], "20296:331": [13.464, 26.74, 19.683, 7.79, 19.52, 13.464, 135.41, 49.556], "20296:20028": [13.464, 9.2122, 19.904, 37.09, 19.225, 13.464, 111.73, 54.877], "20296:909": [13.464, 24.163, 19.693, 13.234, 19.63, 13.464, 88.964, 55.902], "20296:2994": [13.464, 23.977, 19.896, 13.454, 19.668, 13.464, 130.99, 45.856], "20296:152": [13.466, 20.879, 19.752, 11.308, 19.509, 13.466, 102.29, 63.71], "20296:3024": [13.464, 14.064, 19.346, 33.671, 20.006, 13.464, 112.02, 43.742], "20296:262": [13.463, 16.562, 20.178, 19.068, 19.321, 13.463, 132, 78.052], "20296:3101": [13.465, 36.379, 19.913, 17.287, 19.434, 13.465, 108.05, 66.834], "20296:126": [13.464, 25.497, 19.841, 14.417, 19.434, 13.464, 113.18, 62.296], "20296:7922": [13.462, 13.188, 19.787, 12.772, 19.496, 13.462, 135.94, 59.234], "20296:936": [13.466, 17.576, 19.543, 7.4268, 19.85, 13.466, 116.67, 64.865], "20296:20025": [13.462, 6.3822, 19.833, 15.047, 19.613, 13.462, 109.17, 89.567], "20296:620": [13.462, 18.434, 19.802, 20.653, 19.326, 13.462, 149.48, 53.932], "20296:17856": [13.462, 8.2352, 19.095, 42.389, 19.788, 13.462, 149.44, 57.919], "8313:7915": [1.8549, 1.8549, 2.3842, 7.4195, 3.0406, 0, 0, 0], "3906:5327": [20.814, 30.089, 31.098, 18.606, 28.575, 20.814, 183.54, 101.76], "3906:13696": [23.691, 53.998, 34.777, 36.761, 33.01, 23.691, 257.05, 98.68], "18000:131551": [11.353, 8.656, 14.538, 9.3046, 16.067, 7.5414, 80.483, 10.013], "20115:21977": [1.8631, 1.8631, 3.4993, 0, 3.0146, 0, 0, 0], "20115:21978": [1.8631, 0, 3.0146, 1.8631, 3.4993, 0, 0, 0], "3906:22344": [23.591, 31.908, 34.006, 40.181, 33.746, 23.591, 211.15, 88.329], "3906:11143": [21.283, 37.528, 29.722, 22.194, 31.249, 21.283, 196.73, 72.604], "18992:20287": [16.367, 12.341, 22.314, 19.265, 22.558, 16.367, 142.22, 29.049], "18992:20282": [20.603, 19.087, 27.615, 2.1108, 29.129, 20.603, 132.05, 40.956], "18992:20283": [16.217, 15.309, 23.238, 27.24, 21.275, 16.217, 129.61, 30.155], "18992:20284": [15.154, 10.744, 20.712, 8.3693, 21.649, 15.154, 91.85, 32.738], "3906:19340": [23.655, 30.886, 33.847, 30.053, 33.876, 23.655, 260.66, 74.451], "3906:5322": [20.838, 27.46, 28.601, 22.992, 31.008, 20.838, 198.65, 87.138], "18992:20281": [20.609, 19.981, 28.744, 36.411, 27.786, 20.609, 192.25, 51.016], "18992:21991": [21.145, 34.076, 29.252, 26.294, 28.592, 21.145, 175.19, 39.886], "3906:5325": [23.638, 26.574, 34.143, 56.131, 33.341, 23.638, 248.23, 69.105], "3906:5323": [18.958, 27.433, 25.622, 40.894, 28.402, 18.958, 234.83, 70.372], "20115:131429": [1.8706, 1.8706, 2.9683, 3.7411, 3.4787, 0, 0, 0], "20115:22197": [4.4715, 13.825, 7.4854, 15.604, 8.3661, 0, 0, 0], "20115:21356": [1.871, 1.871, 3.4206, 3.742, 3.1005, 0, 0, 0], "20115:20799": [4.446, 6.317, 7.3804, 12.171, 8.274, 0, 0, 0], "20115:131433": [1.8711, 3.7423, 3.1122, 5.6134, 3.3928, 0, 0, 0], "23480:19262": [3.7785, 7.5931, 6.1655, 3.7785, 6.1467, 0, 0, 0], "20115:20114": [4.4722, 25.058, 7.6941, 0, 8.3966, 0, 0, 0], "20115:22538": [4.4601, 8.2034, 8.445, 7.0484, 7.9115, 0, 0, 0], "20115:20800": [1.8717, 3.7434, 3.4992, 1.8717, 3.3472, 0, 0, 0], "20922:5309": [4.1674, 1.8719, 6.7912, 4.5909, 6.6945, 0, 0, 0], "20115:20798": [4.4583, 19.262, 8.4728, 0, 7.5913, 0, 0, 0], "18000:10207": [11.447, 34.331, 15.594, 4.583, 15.274, 7.6131, 55.792, 33.572], "18000:7081": [1.8719, 0, 2.358, 1.8719, 2.6619, 0, 0, 0], "20922:3472": [1.8724, 0, 2.8822, 1.8724, 3.3136, 0, 0, 0], "23480:13884": [1.8724, 9.3618, 3.3059, 0, 2.807, 0, 0, 0], "23480:632": [3.7796, 7.5593, 6.1511, 3.7447, 6.1736, 0, 0, 0], "23480:633": [3.7796, 11.444, 6.1465, 3.8145, 6.1545, 0, 0, 0], "23480:642": [3.7796, 3.8145, 6.1507, 0, 6.1611, 0, 0, 0], "23480:2595": [1.8724, 5.6171, 3.3005, 3.7447, 2.7865, 0, 0, 0], "23480:290": [1.8724, 3.7447, 2.7865, 5.6171, 3.3005, 0, 0, 0], "23480:3256": [1.8724, 1.8724, 3.3047, 5.6171, 2.7882, 0, 0, 0], "23480:313": [1.8724, 5.6171, 2.7882, 1.8724, 3.3047, 0, 0, 0], "23480:322": [1.8724, 3.7447, 3.3021, 1.8724, 2.7934, 0, 0, 0], "23480:645": [1.8724, 1.8724, 2.7934, 3.7447, 3.3021, 0, 0, 0], "23480:282": [3.7796, 9.5364, 6.1452, 0, 6.146, 0, 0, 0], "23480:3897": [1.8724, 5.6171, 3.2985, 3.7447, 2.7867, 0, 0, 0], "23480:312": [1.8724, 5.6171, 3.3027, 3.7447, 2.7884, 0, 0, 0], "23480:3138": [3.7796, 1.8724, 6.145, 11.409, 6.1528, 0, 0, 0], "23480:323": [1.8724, 0, 3.3085, 3.7447, 2.7869, 0, 0, 0], "23480:319": [1.8724, 3.7447, 3.3025, 1.8724, 2.7886, 0, 0, 0], "23480:13061": [1.8724, 1.8724, 2.7886, 3.7447, 3.3025, 0, 0, 0], "23480:284": [3.7796, 15.153, 6.152, 9.4316, 6.1333, 0, 0, 0], "23480:310": [1.8724, 1.8724, 3.3047, 3.7447, 2.7806, 0, 0, 0], "23480:3231": [1.8724, 1.8724, 3.3029, 0, 2.784, 0, 0, 0], "23480:10167": [1.8724, 7.4895, 2.7775, 0, 3.2946, 0, 0, 0], "23480:3887": [1.8724, 5.6171, 3.2888, 0, 2.7858, 0, 0, 0], "23480:128663": [1.8724, 0, 2.7858, 5.6171, 3.2888, 0, 0, 0], "20115:131397": [4.4474, 17.79, 8.3592, 2.575, 7.5463, 0, 0, 0], "20922:21610": [7.0655, 6.0526, 10.677, 7.6436, 11.515, 0, 0, 0], "20922:3696": [1.8728, 0, 2.8048, 1.8728, 3.2937, 0, 0, 0], "20865:21562": [7.7157, 15.254, 12.58, 7.6823, 14.523, 7.7157, 69.097, 21.084], "20865:131750": [5.7186, 15.385, 11.583, 5.6859, 7.9717, 5.7186, 57.358, 13.312], "20865:22303": [11.871, 55.405, 23.979, 7.7221, 17.638, 11.871, 121.31, 12.132], "20865:131749": [5.7186, 3.8777, 9.5735, 26.684, 10.032, 5.7186, 51.672, 5.7846], "20115:133018": [1.8728, 0, 3.5716, 3.7456, 3.2135, 0, 0, 0], "20922:3822": [4.1784, 1.8733, 6.1118, 2.3052, 7.1541, 0, 0, 0], "2391:19221": [11.396, 17.953, 14.716, 2.3893, 13.221, 7.5711, 37.334, 25.601], "18000:21801": [11.411, 13.792, 15.637, 9.3284, 15.122, 7.5747, 73.468, 17.329], "20865:21560": [7.7185, 13.251, 13.164, 29.312, 13.976, 7.7185, 86.976, 17.41], "20865:21559": [5.72, 0, 9.5103, 15.188, 10.307, 5.72, 53.489, 5.7547], "20865:22309": [5.7186, 17.287, 8.1497, 17.185, 11.43, 5.7186, 74.177, 7.6261], "20865:21563": [13.967, 28.034, 26.463, 11.89, 23.243, 13.967, 140.55, 30.109], "18992:21133": [20.634, 35.802, 28.139, 17.476, 28.506, 20.634, 160.83, 33.505], "18992:20280": [19.287, 32.693, 25.49, 9.0486, 26.769, 19.287, 117.67, 21.344], "3906:8352": [23.809, 50.834, 34.849, 31.222, 33.369, 23.809, 220.79, 61.76], "3906:5328": [20.89, 25.4, 29.293, 27.545, 30.545, 20.89, 205.13, 94.404], "18992:20285": [18.444, 15.413, 25.471, 46.376, 25.108, 18.444, 124.93, 24.274], "18992:20286": [15.529, 14.154, 22.431, 22.155, 21.248, 15.529, 118.26, 48.154], "8316:8897": [18.345, 41.302, 25.94, 29.922, 27.104, 18.345, 205.37, 62.444], "20115:20797": [4.483, 15.058, 8.4942, 2.6007, 7.8039, 0, 0, 0], "23390:21048": [12.796, 5.6483, 22.522, 29.369, 20.671, 4.9563, 49.217, 7.6074], "20922:552": [4.5337, 14.368, 7.1264, 4.5337, 7.0192, 0, 0, 0], "20922:21581": [4.1734, 1.8832, 6.0504, 2.2902, 7.0808, 0, 0, 0], "20922:21607": [1.8832, 0, 2.7693, 1.8832, 3.1876, 0, 0, 0], "20865:21566": [5.7503, 9.5171, 10.586, 19.035, 9.4212, 5.7503, 68.837, 5.7168], "20865:21561": [11.989, 29.073, 19.59, 30.49, 22.848, 11.989, 127.64, 20.049], "20865:21570": [11.919, 27.339, 22.909, 6.2409, 19.905, 11.919, 113.98, 19.816], "20865:22306": [5.7531, 3.8359, 9.6448, 17.124, 10.618, 5.7531, 61.128, 5.7531], "2391:7084": [3.8239, 1.9403, 4.6579, 1.9403, 4.6897, 0, 0, 0], "18000:8618": [11.411, 12.847, 14.654, 16.873, 16.02, 7.5865, 77.386, 28.407], "18000:22429": [11.41, 20.176, 14.711, 11.692, 16.017, 7.5659, 42.911, 10.05], "2391:8377": [9.4564, 25.397, 11.614, 12.433, 11.178, 7.5718, 50.321, 19.919], "20865:21567": [5.7531, 5.7215, 8.585, 3.8332, 11.736, 5.7531, 48.071, 7.6381], "20865:131752": [9.794, 7.7496, 17.227, 13.553, 17.964, 9.794, 66.699, 23.617], "20865:130906": [5.7517, 9.4883, 8.6146, 11.6, 11.722, 5.7517, 57.675, 9.6835], "20865:132376": [7.7954, 9.6541, 16.537, 13.451, 11.276, 7.7954, 54.542, 6.0026], "20922:12698": [1.8853, 0, 2.7141, 1.8853, 3.1733, 0, 0, 0], "20865:22307": [7.7951, 11.789, 11.432, 23.284, 16.435, 7.7951, 68.443, 7.7951], "20865:21569": [7.8289, 27.11, 16.273, 8.0132, 11.409, 7.8289, 65.307, 13.717], "20865:21572": [7.7923, 17.465, 15.73, 7.9064, 12.143, 7.7923, 60.654, 29.194], "20865:21568": [7.7923, 9.7559, 12.108, 9.7327, 15.795, 7.7923, 56.661, 17.571], "20865:131751": [5.785, 3.8236, 8.6368, 9.6404, 11.786, 5.785, 42.427, 19.118], "20865:21558": [5.7864, 5.7864, 11.854, 13.567, 8.5774, 5.7864, 38.542, 21.183], "20865:21565": [9.8388, 51.749, 16.282, 15.953, 18.86, 9.8388, 116.2, 19.891], "20865:130909": [5.7864, 0, 9.3999, 53.576, 10.796, 5.7864, 71.375, 3.8905], "5487:132659": [1.9092, 3.8184, 2.3243, 5.7277, 3.4957, 0, 0, 0], "20115:131428": [4.5061, 16.777, 8.1678, 0, 8.314, 0, 0, 0], "23390:19974": [8.2639, 13.264, 14.351, 24.518, 13.525, 2.3063, 18.45, 4.6125], "5487:131291": [1.9198, 0, 2.3402, 9.5991, 3.5149, 0, 0, 0], "3906:5326": [19.13, 18.209, 28.063, 22.742, 26.491, 19.13, 177.97, 86.299], "18992:20288": [18.693, 24.063, 25.195, 18.918, 25.982, 18.693, 149.89, 44.74], "3959:20850": [4.3366, 6.2863, 7.6374, 6.7237, 6.0778, 2.387, 19.096, 11.935], "3959:408": [1.9496, 1.9496, 2.6551, 3.8992, 3.4947, 0, 0, 0], "3959:20845": [1.9496, 1.9496, 2.5928, 3.8992, 3.4374, 0, 0, 0], "3959:415": [4.3366, 9.1107, 7.4714, 9.5481, 6.1757, 2.387, 26.257, 9.5481], "3959:2832": [4.3366, 7.7985, 7.1542, 6.7237, 6.8842, 2.387, 23.87, 11.935], "3959:18018": [1.9496, 1.9496, 2.6616, 7.7985, 3.3933, 0, 0, 0], "3959:18015": [4.3366, 6.2863, 6.5248, 11.498, 7.6155, 2.387, 16.709, 9.5481], "3959:417": [1.9496, 1.9496, 2.7236, 3.8992, 3.3862, 0, 0, 0], "3959:419": [4.3366, 6.2863, 6.8651, 11.498, 7.0597, 2.387, 9.5481, 9.5481], "3959:407": [4.3366, 5.8489, 7.6367, 6.7237, 6.5698, 2.387, 16.709, 11.935], "20226:21247": [1.9508, 1.9508, 3.2518, 5.8524, 2.4897, 0, 0, 0], "20226:131477": [4.1641, 5.8524, 5.8482, 17.444, 7.0692, 0, 0, 0], "3906:5321": [24.504, 30.199, 34.819, 41.199, 35.228, 24.504, 272.79, 85.901], "24081:134024": [4.5482, 6.5058, 6.538, 0, 6.8221, 4.5482, 30.513, 5.1811], "24081:131619": [1.9576, 0, 2.4973, 3.9152, 3.2634, 1.9576, 9.7881, 0], "20226:21087": [4.1732, 8.3465, 7.2076, 11.066, 5.9195, 0, 0, 0], "20226:21277": [1.96, 0, 2.6081, 3.9199, 3.2261, 0, 0, 0], "20226:21215": [1.9609, 0, 3.2502, 11.765, 2.5273, 0, 0, 0], "20226:22099": [4.1742, 13.979, 6.0032, 11.066, 7.2497, 0, 0, 0], "20226:22100": [1.9609, 0, 3.1514, 9.8046, 2.8081, 0, 0, 0], "20226:21043": [6.7772, 26.467, 11.252, 0, 12.459, 2.6024, 36.434, 7.8073], "20226:21225": [4.1747, 14.232, 7.2184, 11.069, 6.7295, 0, 0, 0], "20226:22105": [1.9609, 0, 3.0145, 9.8046, 3.0584, 0, 0, 0], "20226:21091": [4.1737, 10.056, 6.6243, 4.4255, 6.7372, 0, 0, 0], "20226:133905": [1.9609, 0, 2.9282, 7.8437, 3.2517, 0, 0, 0], "20226:22120": [6.7766, 12.523, 11.313, 15.225, 11.654, 2.6024, 23.422, 7.8073], "20226:21743": [1.9609, 0, 2.8466, 5.8827, 3.3797, 0, 0, 0], "20226:21210": [4.1747, 8.0966, 7.5623, 17.205, 6.6217, 0, 0, 0], "20226:21073": [1.9609, 3.9218, 2.7695, 5.8827, 3.4475, 0, 0, 0], "20226:21252": [6.7772, 19.554, 11.678, 17.44, 11.834, 2.6024, 20.819, 0], "20226:21079": [1.9609, 0, 2.7999, 5.8827, 3.5118, 0, 0, 0], "20226:133933": [1.9609, 0, 3.5728, 9.8046, 2.7279, 0, 0, 0], "20226:21728": [4.1747, 16.446, 6.537, 2.2138, 7.7362, 0, 0, 0], "20226:21071": [4.1747, 9.8046, 7.5746, 8.8552, 6.8739, 0, 0, 0], "20226:133937": [1.9609, 0, 2.9054, 9.8046, 3.4833, 0, 0, 0], "20226:22112": [1.9609, 1.9609, 3.6379, 3.9218, 2.8344, 0, 0, 0], "20226:21738": [4.1625, 12.728, 6.5534, 4.1625, 7.0083, 0, 0, 0], "20226:22450": [4.1747, 10.057, 7.6707, 14.991, 6.8666, 0, 0, 0], "20226:22115": [1.9609, 3.9218, 2.8604, 7.8437, 3.5979, 0, 0, 0], "20226:21270": [6.7783, 14.875, 12.452, 17.833, 11.963, 2.6031, 15.618, 0], "20226:131483": [1.9609, 0, 2.8851, 7.8437, 3.6969, 0, 0, 0], "20226:22114": [1.9609, 1.9609, 3.7915, 5.8827, 2.8194, 0, 0, 0], "20226:21080": [4.1742, 8.096, 6.5528, 15.241, 7.8313, 0, 0, 0], "20226:133936": [1.9609, 0, 3.7507, 3.9218, 2.8877, 0, 0, 0], "20226:22113": [6.776, 36.073, 11.253, 2.6018, 12.386, 2.6018, 26.018, 5.2036], "20226:21209": [1.9609, 0, 3.669, 5.8827, 2.9103, 0, 0, 0], "20226:21238": [6.7777, 14.74, 12.2, 12.624, 12.168, 2.6024, 31.229, 0], "20226:21089": [4.1747, 5.8827, 7.6459, 11.069, 7.0159, 0, 0, 0], "20226:133927": [1.9609, 0, 2.9737, 5.8827, 3.5907, 0, 0, 0], "20226:21062": [4.5627, 5.8827, 8.5257, 5.2036, 7.5061, 2.6018, 33.823, 0], "20226:22448": [1.9609, 0, 2.9116, 5.8827, 3.6386, 0, 0, 0], "20226:21747": [4.1742, 18.91, 7.684, 4.1742, 6.3279, 0, 0, 0], "20226:22119": [1.9609, 1.9609, 2.852, 7.8437, 3.6846, 0, 0, 0], "20226:21226": [1.9609, 0, 3.768, 7.8437, 2.8342, 0, 0, 0], "20226:21072": [6.776, 23.725, 11.788, 7.4169, 12.089, 2.6018, 20.814, 7.8054], "20226:21264": [6.7748, 16.831, 12.067, 11.337, 11.207, 2.6012, 31.214, 5.2024], "20226:131487": [1.9609, 3.9218, 2.9327, 9.8046, 3.6939, 0, 0, 0], "20226:133921": [1.9609, 3.9218, 3.8118, 9.8046, 2.9518, 0, 0, 0], "20226:21249": [4.1742, 16.444, 6.9394, 8.3484, 7.2307, 0, 0, 0], "20226:22451": [1.9609, 1.9609, 3.8139, 5.8827, 3.0815, 0, 0, 0], "20226:21081": [4.1747, 8.0966, 7.2449, 8.6023, 7.623, 0, 0, 0], "20226:21064": [6.776, 24.114, 11.685, 4.4265, 12.002, 2.6018, 33.823, 0], "20226:21059": [1.9609, 0, 3.1336, 7.8437, 3.7796, 0, 0, 0], "20226:21233": [1.9609, 0, 3.8537, 1.9609, 3.0765, 0, 0, 0], "20226:21050": [6.7772, 8.991, 11.729, 2.2138, 12.544, 2.6024, 13.012, 7.8073], "20226:21726": [1.9609, 0, 3.7847, 1.9609, 3.0565, 0, 0, 0], "20226:21212": [4.5633, 1.9609, 8.3292, 13.012, 8.1686, 2.6024, 36.434, 0], "20226:133943": [1.9609, 0, 3.7181, 3.9218, 3.0373, 0, 0, 0], "20226:21727": [4.1625, 6.1234, 6.4077, 8.8063, 7.4371, 0, 0, 0], "20226:21280": [4.1747, 3.9218, 7.7441, 4.4276, 7.1033, 0, 0, 0], "20226:21066": [1.9609, 0, 3.0526, 3.9218, 3.6539, 0, 0, 0], "20226:22466": [1.9609, 7.8437, 3.6584, 3.9218, 3.0007, 0, 0, 0], "20226:21211": [1.9609, 3.9218, 3.0007, 7.8437, 3.6584, 0, 0, 0], "20226:21058": [1.9609, 0, 3.7284, 1.9609, 3.0161, 0, 0, 0], "20226:22452": [4.1747, 4.1747, 7.0243, 4.4276, 7.8522, 0, 0, 0], "20226:22467": [1.9609, 0, 3.6671, 1.9609, 2.9988, 0, 0, 0], "20226:21078": [6.7772, 8.6023, 12.257, 10.021, 12.171, 2.6024, 36.434, 7.8073], "20226:131476": [4.1757, 6.1371, 7.5972, 8.8573, 7.1106, 0, 0, 0], "20226:21234": [1.9614, 0, 2.9824, 3.9228, 3.6088, 0, 0, 0], "20226:133934": [1.9614, 0, 3.6138, 5.8842, 2.9349, 0, 0, 0], "20226:21218": [6.7776, 16.953, 11.529, 2.6024, 12.477, 2.6024, 13.012, 7.8073], "20226:22104": [6.9641, 28.702, 13.192, 2.6031, 11.781, 2.6031, 15.618, 0], "20226:21262": [1.9614, 0, 2.9812, 5.8842, 3.5572, 0, 0, 0], "20226:133939": [1.9614, 0, 3.5931, 1.9614, 2.9352, 0, 0, 0], "20226:22109": [1.9614, 1.9614, 2.9352, 0, 3.5931, 0, 0, 0], "18000:7517": [9.5782, 21.215, 13.354, 10.424, 12.527, 7.6149, 77.122, 14.92], "3954:6631": [1.9851, 3.9703, 2.5879, 7.9405, 4.6479, 1.9851, 13.896, 5.9554], "3951:22432": [1.9854, 0, 3.6389, 3.9707, 2.4617, 0, 0, 0], "3951:9812": [7.0666, 11.263, 10.486, 12.813, 12.017, 2.6505, 7.9514, 10.602], "3951:3751": [1.9856, 5.9568, 2.4946, 1.9856, 3.5607, 1.9856, 19.856, 7.9424], "3951:133839": [1.9856, 0, 3.5274, 5.9568, 2.5678, 0, 0, 0], "3951:21290": [4.6208, 8.592, 5.9155, 0, 8.7165, 2.6352, 28.987, 13.176], "18481:3802": [1.9856, 1.9856, 4.4087, 3.9712, 2.9028, 1.9856, 19.856, 5.9568], "3951:133834": [1.9861, 0, 3.4551, 1.9861, 2.6387, 0, 0, 0], "3951:9028": [4.6378, 7.2896, 5.8965, 2.6517, 8.7628, 2.6517, 23.866, 15.91], "3951:6825": [1.9861, 0, 3.3849, 1.9861, 2.6255, 0, 0, 0], "3951:10629": [4.4313, 1.9861, 5.7805, 9.7807, 8.1426, 0, 0, 0], "3957:3732": [4.4313, 14.821, 7.9841, 5.9583, 7.6242, 4.4313, 56.538, 21.088], "3957:2727": [1.9861, 5.9583, 3.4946, 9.9304, 3.5187, 1.9861, 19.861, 3.9722], "3957:3775": [1.9861, 5.9583, 3.6195, 7.9444, 3.5334, 1.9861, 5.9583, 9.9304], "3957:156": [1.9861, 7.9444, 3.5334, 5.9583, 3.6195, 1.9861, 5.9583, 9.9304], "3957:3736": [4.4164, 8.8329, 7.8877, 2.4303, 7.9034, 4.4164, 43.72, 23.18], "3957:7043": [1.9861, 5.9583, 3.6, 9.9304, 3.6074, 1.9861, 19.861, 5.9583], "3957:271": [4.446, 14.85, 7.7584, 18.258, 8.0771, 4.446, 51.84, 10.878], "3957:149": [1.9861, 1.9861, 3.6354, 0, 3.7024, 1.9861, 23.833, 9.9304], "3957:144": [1.9861, 0, 3.7024, 1.9861, 3.6354, 1.9861, 23.833, 9.9304], "3957:3735": [1.9861, 0, 3.611, 3.9722, 3.6477, 1.9861, 23.833, 0], "3957:5291": [4.4172, 11.265, 7.8724, 0, 7.9057, 4.4172, 53.006, 7.2932], "3951:22080": [7.0841, 6.4189, 9.7303, 13.259, 12.657, 5.0975, 43.02, 12.229], "3951:3748": [1.9866, 0, 2.6141, 3.9731, 3.3202, 0, 0, 0], "3951:21717": [4.4453, 8.4184, 6.4478, 21.656, 7.3501, 2.4587, 22.129, 17.211], "3951:8447": [1.9866, 1.9866, 2.5631, 5.9597, 3.3329, 0, 0, 0], "3951:12585": [1.9866, 0, 3.3832, 7.9463, 2.5521, 0, 0, 0], "3951:91": [7.083, 20.246, 8.8601, 7.9094, 13.475, 2.6365, 31.638, 18.455], "3951:21713": [1.9866, 0, 3.3197, 9.9328, 2.6534, 1.9866, 19.866, 5.9597], "3951:102": [4.4323, 14.824, 7.4168, 2.4458, 6.4241, 4.4323, 46.769, 30.417], "3951:99": [7.0817, 10.88, 12.904, 2.6352, 9.6742, 7.0817, 60.113, 25.095], "3957:3706": [4.4182, 17.228, 8.0219, 0, 7.7757, 4.4182, 42.641, 0], "3954:133": [1.9966, 0, 4.4553, 3.9933, 2.825, 1.9966, 11.98, 13.976], "3954:138": [1.9966, 3.9933, 4.3766, 5.9899, 2.8456, 1.9966, 17.97, 9.9832], "3954:129": [4.4282, 6.4248, 9.3122, 14.589, 6.7176, 4.4282, 49.402, 6.8597], "5499:132476": [1.9971, 0, 3.2966, 11.983, 2.3335, 0, 0, 0], "3957:141": [4.4287, 18.148, 8.0281, 4.4287, 7.7654, 4.4287, 41.422, 15.284], "3957:3730": [1.9976, 0, 3.5056, 5.9928, 3.7946, 1.9976, 13.983, 1.9976], "3957:2566": [1.9976, 5.9928, 3.7946, 0, 3.5056, 1.9976, 13.983, 1.9976], "3957:2565": [1.9976, 1.9976, 3.4565, 3.9952, 3.8255, 1.9976, 27.966, 1.9976], "3957:3728": [4.4293, 3.9952, 8.041, 9.2926, 7.8248, 4.4293, 54.715, 1.9976], "3957:8497": [4.4428, 7.9904, 7.5659, 4.8903, 8.2933, 4.4428, 58.651, 21.111], "3957:4426": [1.9976, 3.9952, 3.7757, 5.9928, 3.4984, 1.9976, 21.974, 9.988], "3957:3731": [1.9976, 0, 3.5911, 3.9952, 3.7286, 1.9976, 23.971, 21.974], "3957:154": [4.6493, 3.9952, 8.2803, 7.9552, 8.4182, 4.6493, 47.837, 21.974], "23390:21042": [11.251, 11.345, 18.187, 31.053, 20.572, 7.2115, 80.544, 15.165], "5487:131320": [1.9978, 1.9978, 2.4522, 9.9892, 3.6563, 0, 0, 0], "3954:269": [1.998, 3.9959, 4.3282, 9.9898, 2.8052, 1.998, 31.967, 5.9939], "3954:130": [4.4419, 6.4399, 8.3236, 4.888, 8.0297, 4.4419, 60.403, 30.648], "3957:146": [4.4425, 11.329, 8.1604, 0, 7.7269, 4.4425, 45.764, 7.9923], "5487:131878": [1.9995, 1.9995, 2.4566, 3.999, 3.6615, 0, 0, 0], "5487:131311": [1.9995, 1.9995, 3.664, 3.999, 2.4552, 0, 0, 0], "5499:131285": [1.9995, 0, 2.3439, 3.999, 3.3005, 0, 0, 0], "3951:7041": [2.0082, 2.0082, 3.2358, 10.041, 2.8775, 0, 0, 0], "3951:5413": [4.439, 14.903, 6.0641, 9.3006, 7.9221, 0, 0, 0], "3957:153": [4.4672, 14.302, 7.8016, 4.9172, 7.9879, 4.4672, 52.256, 7.3758], "3951:14263": [2.0087, 0, 3.2146, 2.0087, 3.0061, 0, 0, 0], "3951:7320": [4.4538, 4.4538, 6.1244, 4.8903, 8.0307, 0, 0, 0], "3951:97": [7.1204, 22.084, 13.197, 5.3035, 9.5178, 7.1204, 54.695, 25.299], "3951:8961": [2.0087, 0, 3.1036, 4.0174, 3.145, 0, 0, 0], "3951:17565": [4.6439, 4.0174, 6.4849, 7.9056, 8.236, 2.6352, 34.258, 7.9056], "3951:9414": [2.0087, 2.0087, 3.051, 4.0174, 3.1599, 0, 0, 0], "3951:5404": [2.0087, 4.0174, 3.1599, 2.0087, 3.051, 0, 0, 0], "3951:2922": [4.4674, 6.026, 8.1271, 6.4761, 6.1411, 4.4674, 54.509, 24.796], "3951:131466": [2.0089, 0, 3.0499, 6.0268, 3.222, 0, 0, 0], "3951:3747": [7.1212, 10.917, 11.24, 16.003, 11.59, 2.6671, 34.672, 0], "3951:9449": [4.4397, 8.8793, 6.1097, 0, 8.0467, 2.4305, 14.583, 7.2915], "3951:21299": [2.0092, 0, 3.2677, 4.0183, 3.001, 0, 0, 0], "3951:17888": [2.0092, 4.0183, 3.0172, 8.0367, 3.2158, 0, 0, 0], "3951:12597": [4.4691, 8.0367, 8.1432, 16.318, 6.0197, 0, 0, 0], "3951:17569": [2.0092, 0, 3.0328, 6.0275, 3.2912, 0, 0, 0], "3951:20179": [2.0092, 6.0275, 3.2912, 0, 3.0328, 0, 0, 0], "3951:4475": [2.0092, 0, 2.9861, 6.0275, 3.3334, 0, 0, 0], "3951:4438": [7.1048, 23.76, 11.38, 2.6505, 11.36, 2.6505, 37.107, 15.903], "3951:22084": [2.0092, 0, 2.9408, 2.0092, 3.3743, 0, 0, 0], "3951:95": [2.0092, 2.0092, 3.3743, 0, 2.9408, 0, 0, 0], "3951:6858": [2.0092, 2.0092, 2.8968, 6.0275, 3.3539, 0, 0, 0], "3951:3788": [4.4543, 13.363, 8.0809, 2.0092, 6.0894, 0, 0, 0], "3957:7057": [4.4536, 2.0092, 7.6544, 7.3333, 8.1625, 4.4536, 63.924, 16.073], "3957:3708": [2.0092, 0, 3.7349, 2.0092, 3.4735, 2.0092, 32.147, 16.073], "3957:18836": [4.6603, 10.688, 8.3405, 11.972, 8.1483, 4.6603, 37.282, 17.357], "3957:19321": [2.0092, 6.0275, 3.5432, 0, 3.6464, 2.0092, 26.119, 4.0183], "3951:93": [7.1084, 32.924, 13.43, 2.0097, 9.3583, 7.1084, 70.203, 16.178], "3951:90": [7.106, 18.666, 13.578, 7.5409, 9.295, 7.106, 84.402, 27.056], "3951:87": [4.4401, 6.4498, 8.272, 7.2915, 5.9626, 4.4401, 54.544, 20.612], "3951:243": [4.4684, 25.699, 8.3499, 2.4587, 5.9055, 4.4684, 46.244, 25.25], "3951:3835": [2.0097, 2.0097, 2.7519, 6.029, 3.5972, 0, 0, 0], "3951:3842": [2.0097, 6.029, 3.5972, 2.0097, 2.7519, 0, 0, 0], "3957:145": [2.0097, 0, 3.5736, 4.0193, 3.6041, 2.0097, 22.106, 12.058], "3957:3707": [4.4682, 8.9365, 8.0736, 12.293, 7.6206, 4.4682, 44.233, 19.434], "18505:19341": [16.31, 28.56, 24.781, 19.736, 23.996, 0, 0, 0], "18505:134034": [16.387, 32.373, 24.369, 21.349, 24.737, 0, 0, 0], "5487:132553": [2.0213, 0, 2.4851, 8.0852, 3.7052, 0, 0, 0], "5487:132665": [2.0228, 2.0228, 2.4783, 12.137, 3.7037, 0, 0, 0], "5499:132771": [2.0228, 0, 2.3837, 6.0683, 3.3367, 0, 0, 0], "18505:20842": [8.7498, 8.5778, 13.086, 28.914, 12.817, 0, 0, 0], "18505:18898": [21.161, 20.901, 31.498, 31.639, 31.935, 0, 0, 0], "18505:18896": [18.884, 37.404, 28.033, 26.538, 28.431, 0, 0, 0], "18505:134035": [15.955, 23.466, 24.025, 26.309, 23.223, 0, 0, 0], "3959:9980": [2.0306, 2.0306, 2.8336, 6.0917, 3.5447, 0, 0, 0], "3959:131396": [4.4176, 11.579, 7.1555, 7.161, 6.8978, 2.387, 26.257, 9.5481], "5487:132898": [2.034, 0, 2.498, 10.17, 3.7184, 0, 0, 0], "18505:21312": [21.233, 23.706, 32.401, 33.972, 31.319, 0, 0, 0], "18505:21311": [18.678, 28.383, 26.967, 18.368, 28.726, 0, 0, 0], "18505:22473": [18.573, 25.269, 27.853, 28.39, 27.446, 0, 0, 0], "18505:134033": [18.8, 27.117, 28.351, 29.856, 27.392, 0, 0, 0], "20226:21041": [2.0418, 2.0418, 3.6769, 4.0837, 3.0391, 0, 0, 0], "20226:21049": [6.8581, 30.379, 11.275, 4.2556, 13.064, 2.6024, 36.434, 0], "20226:21214": [6.8574, 11.113, 12.643, 10.407, 11.664, 2.6018, 28.62, 0], "20226:22118": [2.0418, 0, 3.0551, 4.0837, 3.6519, 0, 0, 0], "20226:22455": [2.0418, 0, 3.6584, 4.0837, 3.0091, 0, 0, 0], "20226:131493": [4.2551, 8.5102, 6.4279, 6.6398, 7.646, 0, 0, 0], "20226:21279": [2.0418, 0, 3.6042, 6.1255, 3.0251, 0, 0, 0], "20226:131489": [4.2551, 6.1255, 7.1186, 24.346, 7.0633, 0, 0, 0], "20226:21282": [2.0418, 2.0418, 3.5515, 2.0418, 3.0704, 0, 0, 0], "20226:21232": [4.2556, 4.2556, 7.2092, 6.4694, 7.3964, 0, 0, 0], "20226:22125": [2.0418, 2.0418, 3.5297, 8.1673, 3.0556, 0, 0, 0], "20226:21086": [6.8574, 21.838, 11.604, 12.061, 12.509, 2.6018, 26.018, 5.2036], "20226:133924": [2.0418, 0, 3.5086, 4.0837, 3.1282, 0, 0, 0], "20226:22116": [6.8581, 8.5113, 11.684, 36.045, 12.479, 2.6024, 39.036, 2.6024], "5331:248": [4.4036, 8.8072, 7.949, 2.3352, 8.006, 2.3352, 23.352, 2.3352], "5331:252": [4.4036, 4.4036, 8.9977, 7.0055, 6.921, 2.3352, 18.681, 7.0055], "5331:265": [4.4036, 15.279, 7.9294, 4.1368, 7.9413, 2.3352, 18.681, 2.3352], "5331:247": [2.0684, 6.2052, 3.2768, 0, 4.3322, 0, 0, 0], "5331:411": [2.0684, 0, 4.2642, 2.0684, 3.3066, 0, 0, 0], "5331:253": [4.4036, 4.4036, 7.9139, 4.6703, 7.9878, 2.3352, 23.352, 2.3352], "5331:259": [4.4036, 11.142, 7.9557, 0, 7.8562, 2.3352, 21.016, 9.3407], "5331:405": [2.0684, 8.2737, 4.1657, 2.0684, 3.2599, 0, 0, 0], "3952:134140": [2.0815, 0, 3.4584, 2.0815, 2.6741, 0, 0, 0], "3952:134141": [4.468, 4.468, 7.4132, 14.319, 6.0469, 0, 0, 0], "18914:5781": [8.6519, 14.987, 12.09, 10.741, 13.317, 0, 0, 0], "18914:4385": [8.6861, 17.299, 13.274, 8.6125, 12.302, 0, 0, 0], "18914:5784": [6.414, 6.4506, 9.3187, 10.739, 9.7299, 0, 0, 0], "18914:5783": [6.4541, 10.743, 9.8076, 2.2013, 9.3051, 0, 0, 0], "18505:131707": [16.787, 33.485, 24.435, 24.17, 25.778, 0, 0, 0], "3952:134139": [2.1042, 2.1042, 3.3828, 6.3126, 2.6816, 0, 0, 0], "3952:134137": [4.4932, 11.091, 5.6622, 16.438, 7.9992, 0, 0, 0], "3918:308": [4.59, 4.2089, 6.5598, 7.4565, 7.5874, 4.59, 31.749, 13.008], "3918:351": [2.1044, 0, 2.7011, 4.2089, 3.4947, 2.1044, 16.836, 10.522], "3918:4489": [2.1046, 4.2091, 3.5178, 8.4183, 2.6136, 2.1046, 23.15, 4.2091], "3918:375": [4.5914, 20.853, 5.6835, 4.2091, 8.628, 4.5914, 43.045, 14.157], "3918:2731": [2.1143, 0, 3.5526, 4.2287, 2.8061, 2.1143, 23.258, 6.343], "3918:344": [4.5884, 4.2287, 7.7034, 4.948, 6.5779, 4.5884, 50.472, 11.291], "3918:280": [2.1143, 6.343, 3.4447, 0, 2.8493, 2.1143, 25.372, 8.4574], "3918:345": [2.1143, 0, 2.8493, 6.343, 3.4447, 2.1143, 25.372, 8.4574], "3918:397": [4.5999, 17.286, 6.5779, 9.1997, 7.7285, 4.5999, 40.398, 13.428], "3918:632": [2.1143, 4.2287, 2.7653, 14.8, 3.5302, 2.1143, 10.572, 8.4574], "3918:2595": [2.1143, 0, 3.8531, 6.343, 2.8072, 2.1143, 21.143, 0], "3918:350": [4.5999, 11.314, 7.7704, 2.4855, 6.9008, 4.5999, 50.97, 4.971], "3918:387": [4.5882, 19.748, 6.7381, 0, 7.887, 4.5882, 55.418, 15.879], "3918:20771": [2.1143, 0, 2.9057, 14.8, 3.7458, 2.1143, 23.258, 8.4574], "3918:3129": [2.1143, 0, 4.0454, 4.2287, 2.827, 2.1143, 16.915, 2.1143], "3918:402": [4.5999, 11.685, 7.7133, 0, 7.1105, 4.5999, 31.828, 4.5999], "3918:2567": [4.5999, 13.428, 6.9573, 7.4565, 7.7893, 4.5999, 49.485, 25.114], "3918:132415": [2.1143, 0, 2.864, 8.4574, 3.9387, 2.1143, 29.601, 12.686], "3918:322": [4.5999, 7.0854, 7.0944, 14.913, 7.7537, 4.5999, 41.027, 10.943], "3918:4703": [2.1143, 0, 2.7903, 2.1143, 4.0549, 2.1143, 21.143, 8.4574], "3918:320": [4.5999, 6.7142, 7.0783, 7.4565, 7.558, 4.5999, 30.827, 8.8285], "3918:312": [2.1143, 0, 2.7204, 4.2287, 4.0063, 2.1143, 8.4574, 6.343], "3918:343": [4.5999, 15.914, 8.8493, 8.8285, 5.7259, 4.5999, 51.97, 2.4855], "3918:284": [2.1143, 6.343, 2.6539, 8.4574, 4.0118, 2.1143, 29.601, 0], "3918:339": [4.5999, 2.1143, 8.9985, 2.4855, 5.8043, 4.5999, 45.74, 18.771], "3918:649": [2.1143, 0, 2.7419, 2.1143, 4.1179, 2.1143, 8.4574, 6.343], "3918:396": [2.1143, 4.2287, 4.0713, 2.1143, 2.678, 2.1143, 27.486, 16.915], "3918:3802": [2.1143, 2.1143, 2.678, 4.2287, 4.0713, 2.1143, 27.486, 16.915], "3918:293": [4.6012, 4.2287, 9.1851, 12.434, 5.7351, 4.6012, 32.581, 14.176], "3918:3887": [2.1143, 0, 2.6651, 4.2287, 4.0749, 2.1143, 12.686, 4.2287], "3918:3897": [2.1143, 2.1143, 4.0783, 4.2287, 2.6058, 2.1143, 8.4574, 4.2287], "3918:302": [4.5999, 11.685, 7.5311, 7.0854, 7.0969, 4.5999, 28.341, 16.656], "3918:389": [2.1143, 0, 4.0355, 2.1143, 2.6411, 2.1143, 25.372, 4.2287], "3918:642": [2.1143, 2.1143, 2.6411, 0, 4.0355, 2.1143, 25.372, 4.2287], "3918:2588": [4.6315, 7.1486, 8.973, 10.068, 6.0256, 4.6315, 52.255, 15.203], "3918:3231": [2.1143, 0, 2.6299, 2.1143, 3.9495, 2.1143, 29.601, 12.686], "3918:19262": [2.1143, 2.1143, 3.9112, 8.4574, 2.5749, 0, 0, 0], "3918:13884": [4.6139, 13.457, 7.564, 12.113, 7.1913, 2.4996, 24.996, 7.4988], "3918:335": [2.1143, 2.1143, 3.8744, 4.2287, 2.6953, 2.1143, 31.715, 0], "3918:324": [4.5999, 11.685, 7.4971, 4.5999, 6.9275, 4.5999, 59.056, 12.428], "3918:319": [2.1143, 6.343, 3.8391, 0, 2.7261, 2.1143, 12.686, 4.2287], "3918:279": [2.1143, 0, 2.7261, 6.343, 3.8391, 2.1143, 12.686, 4.2287], "3918:309": [2.1143, 10.572, 3.8884, 2.1143, 2.6725, 2.1143, 25.372, 16.915], "3918:22468": [2.1143, 2.1143, 2.6725, 10.572, 3.8884, 2.1143, 25.372, 16.915], "3918:301": [4.6139, 14.227, 7.2974, 4.9992, 7.6508, 4.6139, 58.826, 18.071], "3918:282": [2.1143, 0, 2.6617, 4.2287, 4.0173, 2.1143, 33.829, 10.572], "3918:304": [4.5999, 8.8285, 7.0837, 0, 7.4919, 4.5999, 64.769, 16.656], "3918:131494": [2.1143, 0, 2.6113, 6.343, 4.0213, 2.1143, 27.486, 4.2287], "3918:390": [4.5884, 9.1767, 7.0897, 2.1143, 7.4602, 4.5884, 42.015, 13.405], "3918:341": [2.1143, 2.1143, 2.5628, 4.2287, 4.0644, 2.1143, 14.8, 8.4574], "3918:635": [2.1143, 6.343, 4.0675, 2.1143, 2.5547, 2.1143, 14.8, 8.4574], "3918:401": [2.1143, 2.1143, 2.5547, 6.343, 4.0675, 2.1143, 14.8, 8.4574], "3918:311": [2.1143, 0, 4.1082, 2.1143, 2.5468, 2.1143, 33.829, 10.572], "3918:285": [4.5999, 4.5999, 5.5998, 7.4565, 8.91, 4.5999, 61.17, 22.999], "3918:307": [2.1143, 8.4574, 4.036, 0, 2.5392, 2.1143, 21.143, 8.4574], "3918:21711": [2.1143, 0, 2.5392, 8.4574, 4.036, 2.1143, 21.143, 8.4574], "3918:348": [2.1143, 8.4574, 4.1125, 4.2287, 2.4952, 2.1143, 14.8, 2.1143], "3918:313": [2.1143, 4.2287, 2.4952, 8.4574, 4.1125, 2.1143, 14.8, 2.1143], "3918:132144": [4.6126, 12.686, 9.2434, 7.4948, 5.7424, 2.4983, 32.477, 2.4983], "3918:133366": [2.1143, 0, 2.5247, 12.686, 4.1863, 0, 0, 0], "3918:315": [4.5999, 23.37, 9.2917, 4.971, 5.522, 4.5999, 30.456, 4.5999], "3918:353": [2.1143, 0, 2.4825, 8.4574, 4.3284, 2.1143, 10.572, 2.1143], "3918:342": [2.1169, 0, 4.4006, 10.584, 2.4463, 2.1169, 12.701, 12.701], "3918:338": [4.6024, 15.555, 7.3312, 2.4855, 7.4748, 4.6024, 40.042, 20.158], "18914:4390": [4.2847, 0, 6.4545, 8.5322, 6.2407, 0, 0, 0], "18914:5782": [4.2893, 4.2522, 6.2693, 12.905, 6.32, 0, 0, 0], "3918:133370": [4.6005, 4.2532, 9.3277, 4.9477, 5.5826, 4.6005, 49.173, 22.308], "3918:2594": [2.1266, 0, 2.5903, 4.2532, 4.3464, 2.1266, 17.013, 14.886], "3951:96": [7.235, 25.732, 13.773, 2.1529, 9.5099, 7.235, 42.475, 20.05], "3951:133835": [2.1529, 0, 2.9397, 6.4586, 3.9842, 0, 0, 0], "3951:3752": [4.5974, 6.4586, 8.7657, 7.3337, 6.1199, 0, 0, 0], "3951:12587": [4.6133, 2.1534, 6.0016, 7.3798, 8.9201, 2.4599, 14.76, 7.3798], "3951:7206": [2.1534, 0, 4.0197, 2.1534, 2.8997, 0, 0, 0], "3951:22043": [2.1534, 2.1534, 2.8895, 4.3067, 3.9647, 0, 0, 0], "3951:5401": [4.6133, 4.3067, 6.9997, 7.0732, 7.8169, 2.4599, 22.139, 4.9198], "3951:17573": [2.1534, 0, 2.8795, 2.1534, 3.9694, 0, 0, 0], "3951:17534": [2.1534, 2.1534, 3.9694, 0, 2.8795, 0, 0, 0], "18481:2567": [2.1534, 0, 4.8227, 6.4601, 3.1677, 2.1534, 4.3067, 2.1534], "18481:311": [7.0195, 25.94, 15.268, 4.8661, 10.607, 7.0195, 73.564, 4.8661], "18481:320": [2.1534, 0, 3.3192, 8.6135, 4.6988, 2.1534, 32.301, 0], "3951:94": [7.2656, 23.147, 14.155, 2.6517, 9.1555, 7.2656, 75.499, 11.382], "18481:2731": [4.6972, 8.6634, 8.8094, 7.5942, 8.6292, 4.6972, 31.811, 18.789], "3951:21291": [2.1776, 0, 2.8392, 6.5328, 4.1032, 0, 0, 0], "3951:2737": [7.2592, 14.045, 12.53, 10.382, 10.848, 2.6505, 37.107, 15.903], "3952:134117": [2.1779, 0, 3.4628, 4.3557, 2.8902, 0, 0, 0], "3952:6994": [4.566, 4.3557, 7.5714, 2.3882, 6.4084, 0, 0, 0], "20381:21175": [4.8909, 6.5336, 7.0852, 17.921, 7.7177, 0, 0, 0], "20381:21145": [4.8603, 7.5422, 7.356, 2.6819, 7.4586, 0, 0, 0], "19267:2659": [4.3999, 4.4372, 7.188, 0, 7.4225, 4.3999, 37.38, 21.999], "3952:3170": [2.191, 2.191, 3.3768, 4.382, 2.9514, 0, 0, 0], "3952:17483": [4.5798, 13.937, 7.5198, 2.191, 6.3415, 0, 0, 0], "3952:22476": [2.191, 2.191, 3.3417, 6.573, 2.9937, 0, 0, 0], "3952:16917": [2.191, 6.573, 2.9937, 2.191, 3.3417, 0, 0, 0], "3951:22440": [2.1915, 0, 2.8212, 10.958, 4.1582, 2.1915, 13.149, 8.7662], "3951:85": [4.6373, 10.958, 8.9762, 2.4458, 5.9332, 4.6373, 37.607, 20.995], "19267:206": [4.4272, 15.514, 7.4675, 6.6219, 7.3365, 4.4272, 37.688, 22.098], "3952:134128": [2.2005, 0, 3.3244, 11.003, 3.1094, 0, 0, 0], "3952:274": [7.2835, 26.558, 11.36, 7.7775, 11.535, 2.6945, 16.167, 5.3891], "3952:18906": [2.2005, 8.8021, 3.2315, 0, 3.3299, 0, 0, 0], "3952:21804": [2.2005, 0, 3.3299, 8.8021, 3.2315, 0, 0, 0], "3952:134109": [2.2005, 0, 3.3828, 2.2005, 3.2395, 0, 0, 0], "3952:3243": [4.5861, 6.9717, 8.0747, 0, 6.0288, 0, 0, 0], "3952:10675": [7.2685, 17.034, 11.669, 4.401, 11.159, 2.6824, 13.412, 10.73], "3952:7719": [2.2005, 4.401, 3.212, 6.6016, 3.2933, 0, 0, 0], "3952:134153": [2.2011, 0, 3.3787, 6.6032, 3.2429, 0, 0, 0], "3952:9021": [4.6013, 9.0034, 7.9988, 4.8005, 6.3374, 0, 0, 0], "3952:134147": [2.2016, 0, 3.294, 6.6048, 3.328, 0, 0, 0], "3952:18101": [4.6018, 9.005, 8.102, 4.8005, 6.2386, 0, 0, 0], "3952:134091": [2.2016, 0, 3.2132, 4.4032, 3.4084, 0, 0, 0], "3952:2927": [6.7798, 8.8085, 11.12, 8.9835, 9.7574, 0, 0, 0], "3952:11313": [2.2016, 0, 3.1363, 11.008, 3.4322, 0, 0, 0], "3952:3171": [7.2727, 31.88, 11.518, 2.6824, 11.232, 2.6824, 24.142, 16.094], "3952:16916": [2.2021, 2.2021, 3.0653, 4.4042, 3.61, 0, 0, 0], "3952:21303": [7.2848, 14.57, 11.791, 4.8966, 11.36, 2.6945, 21.556, 18.862], "3952:9024": [4.5903, 11.569, 5.9521, 14.143, 8.2423, 0, 0, 0], "3952:11303": [2.2021, 2.2021, 3.6282, 4.4042, 3.0455, 0, 0, 0], "3952:134146": [2.2021, 2.2021, 3.0758, 11.011, 3.5964, 0, 0, 0], "3952:11895": [7.3017, 18.175, 12.153, 4.9136, 11.318, 2.7114, 24.403, 2.7114], "3952:134152": [2.2021, 0, 3.0567, 4.4042, 3.7585, 0, 0, 0], "3952:134121": [4.5909, 4.4042, 8.3644, 2.3887, 6.0519, 0, 0, 0], "3952:134125": [2.2021, 2.2021, 2.9913, 8.8085, 3.7723, 0, 0, 0], "3952:7718": [7.3029, 23.789, 14.063, 7.3029, 9.5642, 2.7114, 24.403, 16.269], "3952:134088": [2.2024, 2.2024, 2.9751, 6.6071, 3.8782, 0, 0, 0], "3952:18901": [2.2024, 6.6071, 3.8782, 2.2024, 2.9751, 0, 0, 0], "3952:7725": [2.2026, 0, 2.9596, 2.2026, 3.9346, 0, 0, 0], "3952:134097": [4.5902, 4.5902, 8.6551, 11.938, 5.6826, 0, 0, 0], "3952:134090": [2.2026, 0, 2.9001, 4.4053, 3.8999, 0, 0, 0], "3952:9011": [4.5908, 4.4053, 8.5399, 7.1645, 5.8785, 0, 0, 0], "3952:11880": [7.2853, 19.774, 10.414, 4.4053, 12.75, 2.6945, 29.64, 18.862], "3952:7729": [4.8988, 11.013, 6.575, 2.6962, 9.1762, 2.6962, 37.746, 18.873], "3952:134074": [2.2026, 0, 3.9621, 11.013, 2.873, 0, 0, 0], "3952:134080": [2.2026, 0, 3.0273, 8.8106, 3.887, 0, 0, 0], "3952:20275": [4.602, 8.8106, 8.6388, 2.3994, 6.0315, 0, 0, 0], "3952:7732": [2.2026, 0, 2.971, 6.6079, 3.9787, 0, 0, 0], "3952:7721": [7.2853, 16.467, 13.827, 7.7772, 9.5809, 2.6945, 21.556, 18.862], "3952:134127": [2.2026, 4.4053, 2.9167, 8.8106, 4.0268, 0, 0, 0], "3952:134135": [7.3028, 18.366, 12.204, 23.063, 11.444, 2.7114, 27.114, 8.1343], "3952:134126": [2.2026, 4.4053, 2.9433, 6.6079, 4.1127, 0, 0, 0], "3952:9017": [4.5908, 6.6079, 8.7697, 6.7935, 5.8548, 0, 0, 0], "3952:134150": [2.2026, 2.2026, 2.9691, 8.8106, 4.1567, 0, 0, 0], "3952:22138": [4.5902, 13.586, 7.0093, 9.3654, 7.6454, 0, 0, 0], "3952:18064": [4.9141, 16.945, 8.5504, 4.9141, 7.8088, 2.7114, 18.98, 2.7114], "3952:18120": [2.2026, 2.2026, 4.2374, 8.8106, 2.9558, 0, 0, 0], "3952:134082": [2.2026, 0, 3.0554, 2.2026, 4.2028, 0, 0, 0], "3952:7733": [7.2721, 15.024, 10.347, 0, 12.969, 2.6824, 24.142, 10.73], "3952:10689": [7.2837, 6.979, 11.326, 5.0811, 12.351, 2.6929, 29.622, 5.3858], "3952:7869": [2.2026, 0, 4.1694, 2.2026, 3.0043, 0, 0, 0], "3952:21773": [2.2026, 2.2026, 2.991, 4.4053, 4.1007, 0, 0, 0], "3952:134120": [7.2844, 14.003, 12.411, 23.662, 11.094, 2.6824, 34.871, 0], "3952:134142": [2.2026, 0, 2.9782, 6.6079, 4.1057, 0, 0, 0], "3952:10235": [4.5914, 6.6079, 8.7593, 11.944, 5.885, 0, 0, 0], "3952:10232": [2.2026, 2.2026, 2.9307, 4.4053, 4.1457, 0, 0, 0], "3952:134087": [7.2889, 11.57, 10.702, 23.168, 12.871, 2.6981, 21.585, 0], "3952:14381": [4.5916, 4.5916, 5.9198, 4.7769, 8.7547, 0, 0, 0], "3952:134067": [2.2032, 0, 4.1506, 2.2032, 2.9199, 0, 0, 0], "3952:16925": [7.3034, 14.421, 9.4685, 10.338, 14.27, 2.7114, 21.692, 8.1343], "3952:20272": [2.2032, 2.2032, 4.0865, 6.6095, 2.9088, 0, 0, 0], "3952:134149": [2.2032, 0, 2.9651, 6.6095, 4.0579, 0, 0, 0], "3952:7720": [4.6039, 9.0102, 8.7967, 4.8014, 5.938, 0, 0, 0], "3952:134068": [2.2032, 0, 2.9206, 2.2032, 4.0962, 0, 0, 0], "3952:134071": [4.5919, 2.2032, 7.0361, 4.7775, 7.531, 0, 0, 0], "3952:10225": [2.2032, 0, 2.8775, 4.4063, 4.0683, 0, 0, 0], "3952:134113": [4.5787, 6.7819, 6.7054, 4.7511, 7.7471, 0, 0, 0], "3952:134118": [2.2032, 0, 2.8355, 15.422, 4.0733, 0, 0, 0], "3952:12957": [7.301, 27.363, 12.28, 23.422, 11.222, 2.7097, 13.548, 10.839], "3952:134122": [2.2032, 0, 2.7948, 8.8127, 4.2362, 0, 0, 0], "3952:10678": [2.2032, 8.8127, 4.2362, 0, 2.7948, 0, 0, 0], "3952:134132": [2.2032, 0, 2.7553, 4.4063, 4.301, 0, 0, 0], "3952:134103": [4.604, 6.8072, 9.0224, 7.2025, 5.742, 0, 0, 0], "3952:134065": [2.2037, 0, 2.7174, 6.6111, 4.3036, 0, 0, 0], "3952:3335": [4.5901, 6.6111, 9.0903, 4.7729, 5.2839, 0, 0, 0], "19267:660": [4.45, 17.72, 7.7188, 0, 7.2671, 4.45, 31.15, 20.085], "8107:235": [2.2053, 0, 3.6846, 6.6159, 2.8455, 2.2053, 11.026, 6.6159], "19267:203": [4.4532, 6.6601, 7.8096, 6.6207, 7.1783, 4.4532, 33.418, 8.9851], "3952:134076": [2.2085, 0, 2.6861, 0, 4.3434, 0, 0, 0], "3952:10683": [4.5966, 0, 9.0442, 7.1645, 5.5576, 0, 0, 0], "3952:134066": [2.2133, 0, 2.656, 2.2133, 4.2928, 0, 0, 0], "3952:134129": [7.3146, 14.151, 12.667, 7.8151, 10.915, 2.7137, 8.1412, 2.7137], "3952:134131": [2.2133, 0, 2.6203, 11.066, 4.2649, 0, 0, 0], "3952:14439": [7.2823, 28.068, 10.429, 7.7516, 12.647, 2.6826, 26.826, 18.778], "3952:131576": [2.2133, 0, 2.5855, 6.6398, 4.3551, 0, 0, 0], "3952:20876": [4.6009, 9.0274, 7.0814, 9.5504, 7.2588, 0, 0, 0], "3952:16735": [2.2133, 2.2133, 2.5517, 8.8531, 4.385, 0, 0, 0], "3952:134119": [4.602, 8.8531, 7.3751, 6.9908, 7.1183, 0, 0, 0], "3952:134064": [4.5989, 4.4265, 5.1933, 4.7712, 9.2779, 0, 0, 0], "3952:16913": [2.2133, 0, 4.4427, 4.4265, 2.5473, 0, 0, 0], "3952:132434": [2.2133, 0, 2.5712, 4.4265, 4.3862, 0, 0, 0], "3952:11884": [7.2815, 9.4948, 14.352, 16.094, 8.6385, 2.6824, 24.142, 16.094], "3952:134133": [2.2133, 0, 2.5388, 8.8531, 4.3867, 0, 0, 0], "3952:19388": [4.6135, 13.654, 7.3313, 2.4003, 7.3129, 0, 0, 0], "3952:134115": [4.5989, 4.4265, 5.126, 4.5989, 9.2769, 0, 0, 0], "3952:10685": [2.2133, 2.2133, 4.4423, 4.4265, 2.5072, 0, 0, 0], "3952:134114": [2.2133, 2.2133, 2.5307, 0, 4.415, 0, 0, 0], "3952:177": [2.2133, 0, 4.415, 2.2133, 2.5307, 0, 0, 0], "3952:134151": [2.2133, 2.2133, 2.5269, 4.4265, 4.3615, 0, 0, 0], "3952:3266": [2.2133, 4.4265, 4.3615, 2.2133, 2.5269, 0, 0, 0], "3952:168": [4.6009, 6.8141, 7.2213, 7.1628, 7.1736, 0, 0, 0], "3952:18085": [2.2133, 0, 4.3623, 4.4265, 2.5231, 0, 0, 0], "3952:18907": [2.2133, 0, 2.5456, 4.4265, 4.3107, 0, 0, 0], "3952:19386": [4.6014, 11.591, 7.2891, 0, 7.1856, 0, 0, 0], "3952:134072": [2.2133, 0, 2.5157, 4.4265, 4.3121, 0, 0, 0], "3952:7730": [4.6014, 6.8147, 7.2576, 0, 7.1969, 0, 0, 0], "3952:134124": [2.2133, 2.2133, 2.4866, 4.4265, 4.3134, 0, 0, 0], "3952:22139": [7.297, 16.673, 12.634, 9.9932, 10.41, 2.6962, 26.962, 13.481], "3952:134111": [2.2133, 2.2133, 2.4835, 19.919, 4.3148, 0, 0, 0], "3952:165": [7.2965, 27.122, 12.63, 12.661, 10.746, 2.6824, 13.412, 10.73], "3952:134116": [4.6127, 4.4265, 5.447, 9.5976, 9.226, 0, 0, 0], "3952:134110": [2.2133, 0, 4.4913, 4.4265, 2.4804, 0, 0, 0], "3952:134086": [4.5991, 4.4265, 5.0939, 2.3859, 9.2512, 0, 0, 0], "3952:134077": [2.2133, 0, 4.4411, 4.4265, 2.5021, 0, 0, 0], "3952:17623": [7.325, 11.939, 9.023, 4.6135, 14.833, 2.7114, 24.403, 2.7114], "3952:132785": [2.2133, 2.2133, 4.392, 4.4265, 2.5233, 0, 0, 0], "3952:134084": [2.2133, 0, 2.5441, 6.6398, 4.3682, 0, 0, 0], "3952:9010": [7.2942, 11.413, 12.185, 10.778, 10.923, 2.6945, 29.64, 18.862], "3952:134081": [2.2133, 2.2133, 2.5166, 6.6398, 4.3929, 0, 0, 0], "3952:134089": [7.3088, 9.0392, 11.004, 21.086, 12.487, 2.6962, 29.658, 5.3923], "3952:134075": [2.2133, 2.2133, 2.5133, 11.066, 4.4169, 0, 0, 0], "3952:4744": [4.6014, 13.455, 9.0157, 6.9896, 5.529, 0, 0, 0], "3952:134112": [2.2133, 0, 2.5101, 2.2133, 4.4874, 0, 0, 0], "3952:134145": [4.6014, 2.2133, 7.513, 4.7763, 7.112, 0, 0, 0], "20226:21044": [4.8151, 25.9, 8.3364, 2.6018, 8.2992, 2.6018, 28.62, 0], "20226:22117": [2.2133, 2.2133, 4.0239, 6.6398, 3.4326, 0, 0, 0], "3952:134083": [2.2135, 0, 2.4847, 15.495, 4.4649, 0, 0, 0], "3952:7574": [4.6029, 17.884, 7.4603, 9.5573, 7.1799, 0, 0, 0], "3952:134096": [2.2138, 0, 2.4591, 4.4276, 4.5797, 0, 0, 0], "3952:21306": [2.2138, 4.4276, 4.5797, 0, 2.4591, 0, 0, 0], "3952:20871": [2.2138, 2.2138, 2.4339, 4.4276, 4.5782, 0, 0, 0], "3952:178": [7.2851, 21.736, 12.772, 4.8964, 10.663, 2.6826, 26.826, 18.778], "20226:21217": [2.2138, 2.2138, 4.028, 6.6414, 4.0415, 0, 0, 0], "3952:134138": [2.2142, 2.2142, 2.4318, 4.4284, 4.5785, 0, 0, 0], "3952:21769": [7.3094, 14.619, 12.762, 15.393, 10.817, 2.6945, 16.167, 5.3891], "20226:22123": [2.2143, 2.2143, 3.9682, 4.4287, 4.1819, 0, 0, 0], "20381:21376": [4.9626, 4.9626, 7.2908, 10.834, 7.6213, 0, 0, 0], "3951:21723": [2.2547, 0, 2.8698, 6.764, 4.3586, 0, 0, 0], "3951:11487": [4.6998, 6.764, 7.5511, 7.3355, 7.5968, 0, 0, 0], "3951:5535": [2.2552, 4.5104, 2.8332, 11.276, 4.3908, 0, 0, 0], "3951:245": [4.7004, 16.166, 9.2069, 6.9556, 5.9516, 0, 0, 0], "20381:21374": [4.9633, 9.4743, 7.3127, 10.831, 7.3977, 0, 0, 0], "5697:8415": [19.488, 21.244, 31.763, 14.846, 33.26, 19.488, 223.85, 19.571], "5697:20063": [6.9161, 6.9161, 10.918, 20.709, 10.939, 6.9161, 71.945, 18.564], "5697:18765": [6.915, 0, 9.8293, 30.165, 11.957, 6.915, 117.91, 11.605], "5697:17973": [6.9142, 6.9542, 12.107, 7.0338, 9.8422, 6.9142, 66.639, 23.246], "5697:8414": [9.3429, 27.662, 15.835, 11.972, 14.322, 9.3429, 95.452, 23.17], "5697:130890": [9.3435, 14.068, 14.445, 9.2249, 16.01, 9.3435, 121.98, 20.743], "5697:130889": [9.3295, 11.526, 13.206, 13.97, 17.056, 9.3295, 128, 21.005], "5697:16445": [6.9167, 16.021, 12.035, 13.873, 9.7543, 6.9167, 69.125, 18.405], "5697:131745": [9.332, 16.063, 13.368, 21.372, 17.054, 9.332, 105.03, 25.542], "5697:131744": [6.9167, 7.0389, 12.229, 16.103, 10.081, 6.9167, 82.958, 34.744], "5697:130883": [6.9178, 6.8785, 11.321, 13.994, 10.712, 6.9178, 53.355, 34.43], "5697:11399": [6.9164, 4.65, 10.895, 18.524, 11.285, 6.9164, 64.828, 34.503], "5697:8412": [11.79, 31.135, 18.277, 21.206, 20.734, 11.79, 120.1, 56.697], "5697:17972": [9.3445, 9.2259, 15.878, 9.5471, 14.981, 9.3445, 104.97, 30.135], "5697:130886": [9.3468, 18.69, 14.89, 11.736, 15.673, 9.3468, 82.584, 46.733], "5697:131737": [9.3873, 18.525, 17.055, 9.3873, 13.507, 9.3873, 84.469, 37.633], "20381:21425": [2.2677, 0, 2.9608, 4.5355, 3.7799, 0, 0, 0], "20381:21154": [2.2677, 2.2677, 2.9001, 4.5355, 3.7955, 0, 0, 0], "5697:6649": [11.826, 28.132, 18.644, 14.106, 21.461, 11.826, 136.83, 23.668], "5697:131743": [6.9559, 11.514, 12.931, 18.509, 10.185, 6.9559, 78.425, 23.148], "5697:131736": [6.9565, 6.8344, 10.379, 48.776, 12.739, 6.9565, 85.436, 20.789], "5697:8425": [9.3693, 13.751, 16.294, 25.705, 15.137, 9.3693, 128.77, 34.822], "5697:17974": [11.853, 30.84, 22.484, 4.7466, 18.158, 11.853, 89.482, 38.442], "5697:8422": [6.9562, 6.958, 11.129, 27.944, 12.324, 6.9562, 71.835, 16.154], "5697:18767": [14.432, 65.599, 26.906, 10.226, 21.738, 14.432, 138.81, 37.417], "5697:131735": [9.3852, 28.371, 14.427, 25.743, 17.624, 9.3852, 87.206, 7.066], "5697:16218": [16.988, 53.028, 30.001, 7.2815, 28.067, 16.988, 185.35, 48.898], "5697:131738": [6.9562, 6.9949, 10.88, 34.66, 12.345, 6.9562, 102.22, 18.589], "5697:20064": [14.457, 35.43, 24.885, 4.6397, 24.778, 14.457, 119.6, 40.847], "5697:16287": [9.4137, 32.984, 15.791, 12.105, 16.231, 9.4137, 112.5, 35.648], "5697:130885": [6.957, 0, 10.81, 67.32, 12.063, 6.957, 90.631, 0], "5697:16295": [11.83, 27.977, 20.058, 16.686, 20.825, 11.83, 121.44, 31.218], "5697:5351": [6.9576, 13.955, 10.661, 9.2764, 13.162, 6.9576, 65.179, 25.393], "5697:16301": [9.3718, 20.962, 16.261, 25.933, 15.69, 9.3718, 95.506, 42.032], "19968:5043": [4.6761, 2.3853, 6.9232, 14.123, 6.7867, 4.6761, 39.699, 16.224], "19968:6545": [9.6335, 19.08, 14.154, 12.34, 14.273, 9.6335, 94.311, 33.595], "5697:8420": [14.407, 31.122, 26.283, 11.898, 23.257, 14.407, 122.96, 28.4], "5697:18768": [11.896, 16.577, 18.202, 12.035, 22.714, 11.896, 142.42, 45.032], "5697:131741": [11.894, 18.997, 20.713, 7.3269, 20.338, 11.894, 134.02, 28.314], "5697:8419": [6.996, 0, 13.166, 25.853, 10.615, 6.996, 69.8, 27.944], "5697:131742": [6.9965, 6.9553, 10.847, 14.033, 13.035, 6.9965, 51.269, 20.908], "5697:4956": [6.9951, 4.5826, 13.212, 16.363, 10.887, 6.9951, 63.2, 16.2], "5697:20066": [6.9971, 4.6654, 10.843, 21.031, 12.958, 6.9971, 81.549, 25.659], "5697:16306": [11.896, 11.772, 21.616, 7.2316, 19.476, 11.896, 104.17, 54.912], "5697:134172": [9.4249, 9.3839, 16.391, 16.707, 16.066, 9.4249, 46.892, 37.699], "5697:131739": [6.9982, 4.6249, 11.004, 9.331, 12.779, 6.9982, 75.134, 18.662], "20922:21622": [2.2923, 4.5846, 3.8203, 2.2923, 3.2336, 0, 0, 0], "20922:15784": [2.2923, 2.2923, 3.2336, 4.5846, 3.8203, 0, 0, 0], "5697:5377": [11.868, 31.017, 22.767, 2.2924, 18.13, 11.868, 135.5, 33.03], "5697:130891": [9.4538, 14.073, 14.663, 9.4151, 17.984, 9.4538, 65.598, 30.7], "5697:17976": [9.4132, 16.291, 15.732, 18.91, 16.523, 9.4132, 122.62, 42.481], "5697:131734": [9.4278, 11.624, 16.607, 16.362, 15.714, 9.4278, 74.771, 30.809], "5697:5379": [9.4129, 14.034, 17.814, 9.659, 14.458, 9.4129, 91.913, 23.657], "5697:131740": [6.9976, 7.1215, 11.092, 6.9976, 12.915, 6.9976, 56.143, 23.448], "20922:12216": [2.293, 4.586, 3.8135, 6.8789, 3.3075, 0, 0, 0], "20922:2250": [4.9463, 27.742, 8.2377, 2.6522, 7.0967, 0, 0, 0], "20922:2994": [2.2955, 4.5909, 3.3146, 0, 3.877, 0, 0, 0], "19989:602": [4.7043, 4.7043, 6.8158, 4.8, 6.9059, 4.7043, 72.869, 23.617], "19989:22530": [2.3043, 0, 2.975, 2.3043, 3.8103, 2.3043, 36.869, 9.2173], "20226:21251": [2.3046, 0, 4.1057, 6.9138, 4.3351, 0, 0, 0], "20226:21259": [4.7043, 6.9138, 8.5623, 7.1991, 8.6309, 0, 0, 0], "20922:3699": [2.3052, 6.9155, 3.8401, 2.3052, 3.3521, 0, 0, 0], "20922:21615": [2.3089, 2.3089, 3.7979, 6.9267, 3.2459, 0, 0, 0], "20922:1929": [4.9765, 14.929, 7.7809, 4.9765, 7.5762, 2.6676, 26.676, 13.338], "18000:20853": [12.508, 30.313, 17.511, 9.9373, 16.311, 7.7568, 54.1, 15.422], "20381:21149": [2.3477, 9.3908, 2.9883, 7.0431, 3.9476, 0, 0, 0], "3952:6732": [5.0852, 7.4608, 8.4372, 10.505, 8.1936, 2.7097, 18.968, 5.4193], "3952:134101": [5.087, 5.087, 6.2057, 8.1343, 10.463, 2.7114, 18.98, 2.7114], "3959:248": [2.3758, 7.1275, 3.2868, 0, 4.2592, 2.3758, 23.758, 11.879], "18969:2893": [7.3028, 12.057, 11.515, 7.4718, 11.109, 7.3028, 60.857, 12.171], "18969:2894": [2.3773, 0, 3.0693, 7.1318, 3.9384, 2.3773, 19.018, 4.7545], "18969:2765": [7.3027, 26.5, 13.541, 4.9234, 9.0325, 7.3027, 48.851, 9.7912], "18969:21476": [2.3793, 0, 2.9711, 19.034, 4.0458, 2.3793, 9.5171, 2.3793], "21211:7268": [7.3013, 14.627, 10.877, 9.788, 10.475, 7.3013, 60.905, 17.089], "21211:13313": [7.3042, 12.278, 10.728, 0, 11.129, 7.3042, 53.65, 24.388], "3952:17657": [2.387, 0, 4.7168, 4.774, 2.7054, 0, 0, 0], "3959:7166": [2.387, 0, 4.2103, 7.161, 3.3618, 2.387, 21.483, 11.935], "3959:411": [2.387, 7.161, 3.3618, 0, 4.2103, 2.387, 21.483, 11.935], "3959:413": [2.387, 4.774, 3.4227, 2.387, 4.1428, 2.387, 19.096, 11.935], "3959:259": [2.387, 9.5481, 3.4441, 0, 4.115, 2.387, 14.322, 4.774], "3959:252": [2.387, 7.161, 3.539, 2.387, 4.051, 2.387, 21.483, 7.161], "3959:17582": [2.387, 9.5481, 4.0729, 2.387, 3.6843, 2.387, 28.644, 9.5481], "3959:255": [2.387, 2.387, 3.6843, 9.5481, 4.0729, 2.387, 28.644, 9.5481], "3959:247": [2.387, 9.5481, 3.6651, 2.387, 4.1542, 2.387, 9.5481, 9.5481], "3959:253": [2.387, 11.935, 4.1284, 0, 3.7512, 2.387, 33.418, 7.161], "3959:2613": [2.387, 0, 3.7512, 11.935, 4.1284, 2.387, 33.418, 7.161], "3959:414": [2.387, 4.774, 4.241, 7.161, 3.6971, 2.387, 33.418, 14.322], "3959:409": [2.387, 7.161, 3.6971, 4.774, 4.241, 2.387, 33.418, 14.322], "3959:2500": [2.387, 4.774, 3.7464, 2.387, 4.2486, 2.387, 42.966, 14.322], "3959:416": [2.387, 4.774, 4.2225, 0, 3.7609, 2.387, 23.87, 11.935], "3959:406": [2.387, 2.387, 4.2302, 11.935, 3.7089, 2.387, 31.031, 7.161], "3959:265": [2.387, 11.935, 3.7089, 2.387, 4.2302, 2.387, 31.031, 7.161], "3959:422": [2.387, 9.5481, 4.205, 2.387, 3.8211, 2.387, 16.709, 9.5481], "3959:251": [2.387, 7.161, 4.2201, 2.387, 3.8782, 2.387, 28.644, 11.935], "3959:405": [2.387, 4.774, 4.2587, 2.387, 3.8587, 2.387, 21.483, 7.161], "3959:421": [2.387, 2.387, 3.8587, 4.774, 4.2587, 2.387, 21.483, 7.161], "3959:403": [2.387, 11.935, 3.8516, 2.387, 4.2109, 2.387, 31.031, 2.387], "3959:249": [2.387, 7.161, 3.9536, 0, 4.1879, 2.387, 19.096, 0], "3952:134092": [2.3876, 7.1628, 2.8113, 2.3876, 4.6982, 0, 0, 0], "3952:18066": [2.3876, 7.1628, 4.6763, 4.7752, 2.8526, 0, 0, 0], "21211:20908": [7.3042, 7.1636, 11.601, 14.749, 10.113, 7.3042, 67.97, 17.053], "21211:21824": [7.3027, 2.4282, 10.973, 36.711, 10.246, 7.3027, 90.16, 12.02], "3952:19390": [2.3882, 4.7763, 4.6387, 7.1645, 2.9405, 0, 0, 0], "3952:134099": [2.3882, 2.3882, 3.0312, 7.1645, 4.5792, 0, 0, 0], "3952:3267": [2.3887, 4.7775, 4.5666, 0, 2.9901, 0, 0, 0], "3952:134102": [2.3887, 0, 2.9647, 9.555, 4.5685, 0, 0, 0], "3952:134144": [2.3887, 2.3887, 2.9154, 9.555, 4.6117, 0, 0, 0], "3952:10677": [2.3887, 2.3887, 2.911, 4.7775, 4.6525, 0, 0, 0], "3952:9009": [2.3887, 4.7775, 4.6525, 2.3887, 2.911, 0, 0, 0], "18969:2753": [7.3122, 19.46, 12.641, 2.4906, 10.552, 7.3122, 46.554, 14.536], "18969:2895": [4.8354, 0, 7.6131, 24.235, 7.3775, 4.8354, 26.739, 16.895], "3952:18400": [5.1005, 17.046, 8.1938, 10.201, 8.5763, 2.7114, 24.403, 16.269], "21211:2757": [7.3056, 29.474, 10.626, 2.3893, 10.837, 7.3056, 73.349, 14.376], "21211:17637": [7.3071, 7.3627, 9.7289, 9.6964, 11.735, 7.3071, 58.443, 31.562], "18969:2812": [7.3121, 12.052, 10.833, 14.68, 12.371, 7.3121, 58.399, 14.54], "18969:2891": [4.8374, 19.461, 5.6521, 9.563, 9.409, 4.8374, 41.09, 16.903], "3952:134085": [5.0923, 5.0923, 6.5874, 0, 10.058, 2.6929, 29.622, 5.3858], "3952:134078": [2.3994, 0, 2.9993, 7.1982, 4.714, 0, 0, 0], "3952:17621": [5.1108, 15.333, 10.292, 5.4229, 6.5638, 2.7114, 21.692, 8.1343], "3952:134070": [2.3994, 2.3994, 2.9756, 9.5976, 4.7337, 0, 0, 0], "3952:134148": [5.0818, 12.28, 8.2813, 15.811, 8.2402, 2.6824, 29.506, 8.0472], "3952:134063": [2.3994, 0, 4.7718, 2.3994, 2.9711, 0, 0, 0], "19989:2554": [4.9005, 7.3005, 7.0488, 7.401, 7.1262, 4.9005, 91.011, 19.401], "3957:155": [2.4303, 2.4303, 4.2477, 4.8607, 4.286, 2.4303, 21.873, 7.291], "3951:1538": [2.4305, 0, 4.779, 4.861, 3.1087, 2.4305, 14.583, 7.2915], "3951:131470": [5.081, 9.942, 6.4351, 7.7314, 9.936, 5.081, 57.661, 22.534], "3951:98": [2.4311, 2.4311, 4.7205, 4.8622, 3.2086, 0, 0, 0], "3951:22430": [2.4317, 2.4317, 3.2307, 7.295, 4.692, 2.4317, 17.022, 12.158], "3951:244": [5.0669, 15.201, 9.8244, 2.4317, 6.5705, 5.0669, 51.279, 20.064], "3951:17570": [2.4317, 0, 3.2206, 4.8633, 4.7248, 2.4317, 19.453, 7.295], "3951:100": [2.4317, 0, 3.1805, 4.8633, 4.7266, 2.4317, 19.453, 12.158], "3956:110": [2.4317, 2.4317, 4.4532, 0, 2.8047, 2.4317, 21.885, 4.8633], "3951:5464": [2.4446, 4.8891, 3.1591, 7.3337, 4.75, 2.4446, 24.446, 9.7783], "3951:5424": [5.0963, 9.9855, 6.4586, 5.3035, 10.062, 2.6517, 31.821, 0], "3951:6832": [2.4452, 0, 3.231, 4.8903, 4.725, 0, 0, 0], "3951:6856": [2.4458, 2.4458, 3.1044, 4.8915, 4.7634, 2.4458, 26.903, 24.458], "3956:2572": [2.4458, 0, 4.4304, 4.8915, 2.7582, 2.4458, 36.686, 7.3373], "3957:143": [2.4458, 2.4458, 4.4723, 0, 4.0787, 2.4458, 26.903, 22.012], "3957:152": [2.4458, 0, 4.0787, 2.4458, 4.4723, 2.4458, 26.903, 22.012], "3951:22439": [5.1258, 5.1258, 6.3681, 8.0013, 10.368, 5.1258, 74.429, 20.087], "19968:131552": [4.9574, 9.9549, 7.3495, 4.9574, 7.3671, 4.9574, 54.612, 17.371], "3951:20821": [2.4599, 0, 3.0681, 4.9198, 4.9275, 2.4599, 17.219, 0], "3956:111": [2.4599, 4.9198, 4.3541, 2.4599, 2.8239, 2.4599, 22.139, 7.3798], "3957:139": [2.4599, 12.3, 4.4771, 4.9198, 4.151, 2.4599, 31.979, 4.9198], "3918:386": [2.4855, 7.4565, 4.844, 4.971, 3.044, 2.4855, 42.254, 9.942], "3918:332": [2.4855, 4.971, 3.044, 7.4565, 4.844, 2.4855, 42.254, 9.942], "3918:400": [2.4855, 2.4855, 3.0742, 4.971, 4.8849, 2.4855, 27.341, 7.4565], "3918:346": [2.4983, 7.4948, 3.2177, 0, 5.0571, 2.4983, 32.477, 2.4983], "19989:8170": [7.8932, 7.6662, 11.953, 7.8932, 10.923, 7.8932, 130.7, 32.089], "3918:340": [2.5171, 10.068, 3.3958, 5.0342, 5.0236, 2.5171, 22.654, 2.5171], "22902:2029": [2.5448, 5.0897, 4.2141, 2.5448, 3.219, 2.5448, 22.903, 10.179], "22902:223": [2.5448, 2.5448, 3.219, 5.0897, 4.2141, 2.5448, 22.903, 10.179], "20226:21070": [2.5864, 7.7591, 4.4996, 5.1727, 4.8724, 2.5864, 31.036, 0], "20226:21060": [2.5864, 5.1727, 4.8724, 7.7591, 4.4996, 2.5864, 31.036, 0], "20115:20802": [2.5868, 15.521, 4.1953, 0, 5.1563, 0, 0, 0], "20115:20984": [2.5884, 5.1768, 4.5386, 2.5884, 4.9828, 0, 0, 0], "24081:131620": [2.5906, 0, 4.3248, 2.5906, 3.2746, 2.5906, 20.724, 5.1811], "20115:20796": [2.6007, 15.604, 4.8822, 2.6007, 4.5373, 0, 0, 0], "20226:19974": [2.6012, 5.2024, 4.9021, 2.6012, 4.5641, 2.6012, 31.214, 5.2024], "20226:21045": [2.6018, 5.2036, 4.5875, 2.6018, 4.9136, 2.6018, 20.814, 7.8054], "20226:21038": [2.6018, 0, 4.6015, 2.6018, 4.8316, 2.6018, 20.814, 2.6018], "20226:21048": [2.6018, 2.6018, 4.8316, 0, 4.6015, 2.6018, 20.814, 2.6018], "20226:21036": [2.6024, 13.012, 4.7835, 0, 4.501, 2.6024, 23.422, 7.8073], "20226:21054": [2.6024, 13.012, 4.8739, 2.6024, 4.4516, 2.6024, 20.819, 0], "20226:21076": [2.6024, 33.832, 4.9624, 0, 4.4315, 2.6024, 39.036, 2.6024], "20226:21042": [2.6024, 10.41, 4.5107, 0, 5.1619, 2.6024, 31.229, 0], "3951:83": [2.6365, 7.9094, 5.1646, 0, 3.3055, 2.6365, 31.638, 18.455], "22902:160": [2.6492, 5.2984, 4.4126, 0, 3.3468, 2.6492, 26.492, 2.6492], "3957:142": [2.6503, 7.9509, 4.4605, 0, 4.914, 2.6503, 21.203, 2.6503], "3951:89": [2.6505, 5.3009, 5.2203, 2.6505, 3.3032, 2.6505, 21.204, 7.9514], "3957:140": [2.6511, 7.9533, 4.5066, 2.6511, 4.8534, 2.6511, 21.209, 5.3022], "3951:1068": [2.6517, 13.259, 5.2248, 0, 3.2981, 2.6517, 18.562, 0], "3951:4515": [2.6517, 2.6517, 3.2641, 5.3035, 5.3077, 2.6517, 31.821, 13.259], "3957:148": [2.6517, 7.9552, 4.8271, 0, 4.5517, 2.6517, 23.866, 0], "20525:134238": [5.3667, 2.6537, 8.179, 18.754, 7.8944, 0, 0, 0], "20525:130875": [5.3667, 18.754, 7.8944, 2.6537, 8.179, 0, 0, 0], "19989:21380": [5.3927, 5.3927, 7.8054, 2.6652, 7.8326, 5.3927, 75.684, 27.088], "3957:147": [2.6657, 10.663, 4.5177, 7.997, 4.8904, 2.6657, 23.991, 0], "20922:437": [2.6665, 5.3329, 3.7608, 0, 4.578, 0, 0, 0], "3951:86": [2.6671, 8.0013, 5.4155, 2.6671, 3.2606, 2.6671, 40.007, 5.3342], "3952:2502": [2.6806, 8.0419, 3.3985, 2.6806, 5.2139, 2.6806, 26.806, 0], "3952:179": [2.6806, 2.6806, 5.2139, 8.0419, 3.3985, 2.6806, 26.806, 0], "20381:21372": [2.6819, 2.6819, 3.5737, 5.3638, 4.5745, 0, 0, 0], "3952:7868": [2.6824, 0, 5.1971, 8.0472, 3.4386, 2.6824, 24.142, 10.73], "3952:180": [2.6824, 21.459, 5.1358, 0, 3.5758, 2.6824, 34.871, 0], "3952:273": [2.6824, 13.412, 5.2646, 2.6824, 3.5476, 2.6824, 29.506, 8.0472], "3952:6997": [2.6962, 2.6962, 5.2142, 0, 3.702, 2.6962, 37.746, 18.873], "3952:21772": [2.6962, 0, 3.6744, 5.3923, 5.1954, 2.6962, 24.265, 5.3923], "3952:2697": [2.6962, 5.3923, 5.1954, 0, 3.6744, 2.6962, 24.265, 5.3923], "3952:3236": [2.6962, 5.3923, 5.1969, 2.6962, 3.6472, 2.6962, 26.962, 13.481], "3952:170": [2.6962, 18.873, 5.1984, 0, 3.6402, 2.6962, 29.658, 5.3923], "20381:21128": [2.6968, 2.6968, 3.578, 0, 4.6137, 0, 0, 0], "3952:160": [2.6981, 16.189, 5.3019, 0, 3.6161, 2.6981, 21.585, 0], "19705:16": [2.7, 10.8, 4.4763, 0, 3.5247, 0, 0, 0], "19705:4": [2.7, 0, 3.5247, 10.8, 4.4763, 0, 0, 0], "20381:21378": [2.7079, 0, 4.5388, 2.7079, 3.575, 0, 0, 0], "20381:20093": [2.7079, 2.7079, 3.575, 0, 4.5388, 0, 0, 0], "20381:21428": [2.7079, 10.831, 3.5577, 2.7079, 4.4486, 0, 0, 0], "20381:131393": [2.7085, 10.834, 3.7002, 2.7085, 4.4159, 0, 0, 0], "3952:134106": [2.7097, 0, 3.606, 13.548, 5.402, 2.7097, 16.258, 2.7097], "3952:176": [2.7097, 13.548, 5.402, 0, 3.606, 2.7097, 16.258, 2.7097], "3952:6851": [2.7097, 5.4193, 3.58, 8.129, 5.4607, 2.7097, 21.677, 2.7097], "3952:272": [2.7097, 8.129, 5.4607, 5.4193, 3.58, 2.7097, 21.677, 2.7097], "3952:169": [2.7097, 16.258, 5.4798, 0, 3.5932, 2.7097, 13.548, 10.839], "3952:166": [2.7097, 8.129, 5.5565, 2.7097, 3.5676, 2.7097, 18.968, 5.4193], "3952:174": [2.7114, 16.269, 5.6122, 0, 3.5654, 2.7114, 27.114, 8.1343], "20381:20091": [2.7131, 13.565, 3.8437, 0, 4.3901, 0, 0, 0], "3952:175": [2.7137, 5.4275, 3.5382, 0, 5.651, 2.7137, 8.1412, 2.7137], "8103:110": [2.7453, 2.7453, 4.5497, 5.4905, 3.5889, 2.7453, 30.198, 10.981], "8103:112": [2.7453, 5.4905, 3.5889, 2.7453, 4.5497, 2.7453, 30.198, 10.981] }, leagues: { "606": [2.198, 5.5243, 8.831, 0, 0, 2.198, 2.198, 1.1088, 2.198, 2.198, 16.475, 1.0892, 0, 0, 0, 4.3568, 1.0892, 0], "620": [296.39, 529.1, 390.46, 143.54, 60.686, 241.54, 182.07, 106.06, 171.21, 226.37, 2055.9, 150.7, 122.84, 99.187, 75.172, 1238.5, 186.56, 140.82], "630": [349.69, 538.48, 395.55, 173.63, 86.421, 268.8, 183.63, 88.396, 196.53, 349.69, 3885, 281.71, 253.79, 211.6, 181.61, 1634.6, 228.94, 169.08], "640": [207.96, 328.92, 252.14, 101.01, 45.163, 154.01, 113.08, 60.098, 115.58, 203.9, 2089.6, 154.92, 140.66, 110.89, 88.18, 1088.1, 161.59, 128.07], "650": [375.42, 526, 391.83, 169.37, 116.14, 268.63, 169.05, 90.023, 193.65, 375.42, 3524.6, 272.62, 236.4, 173.2, 138.27, 2229.6, 310.08, 257.76], "660": [272.7, 382.56, 317.36, 116.08, 68.522, 201.12, 132.04, 61.042, 145.89, 263.65, 2502.8, 194.78, 155.92, 118.91, 80.588, 1292.4, 180.5, 136.3], "670": [254.85, 467.62, 306.25, 124.65, 62.813, 200.26, 148.4, 104.72, 155.17, 254.85, 2438.5, 184.6, 149.66, 123.09, 100.89, 1268.9, 171.57, 140.79], "680": [229.5, 290.63, 235.28, 100.1, 60.803, 154.19, 91.231, 45.63, 111.07, 0, 0, 0, 0, 0, 0, 0, 0, 0], "700": [380.68, 570.37, 511.94, 154.91, 111.75, 314.46, 197.63, 127.3, 199.49, 380.68, 3760, 289.19, 248.58, 197.8, 135.6, 1709.7, 253.21, 186.34], "710": [242.47, 382.53, 322.69, 110.9, 46.893, 192.53, 125.08, 76.816, 138.89, 242.47, 2312.2, 165.52, 142.76, 118.11, 90.444, 933.95, 132.74, 84.559], "715": [271.5, 395.27, 383.07, 107.94, 69.132, 211.66, 149.14, 103.22, 152.79, 271.5, 2598, 194.46, 161.42, 138.72, 110.35, 1339.4, 195.66, 147.83], "720": [254.22, 521.48, 364.99, 126.92, 54.586, 210.87, 179.02, 129.76, 162.34, 254.22, 2679.8, 212.92, 178.54, 145.94, 121.71, 1002.5, 144.93, 80.692], "725": [285.29, 497.67, 520.16, 103.05, 72.607, 236.56, 191.44, 146.59, 184.05, 285.29, 2911.1, 232.04, 191.19, 148.62, 130.09, 942.38, 114.8, 70.592], "730": [316.89, 532.8, 460, 146.08, 63.428, 260.15, 194.06, 106.99, 173.1, 316.89, 3161.6, 236.12, 208.79, 165.43, 139.71, 1142.1, 155.39, 96.663], "735": [246.99, 388.45, 381.39, 107.53, 47.896, 199.91, 157.51, 88.924, 143.89, 246.99, 2773.9, 220.64, 194.42, 149.25, 139.3, 971.07, 140.93, 87.218], "740": [331.72, 534.89, 484.08, 136.76, 81.815, 265.6, 192.23, 115.63, 185.93, 331.72, 3354.2, 235.5, 200.24, 179.82, 139.95, 1670.6, 251.67, 191.51], "745": [397.04, 516.44, 423.36, 173.63, 107.78, 281.18, 175.21, 78.462, 205.51, 397.04, 3761.8, 285.33, 233.67, 182.62, 144.96, 1928.7, 287.08, 222.12], "750": [376.35, 566.61, 452.34, 168.67, 101.79, 273.66, 198.75, 122.7, 200.88, 376.35, 3604.4, 261.21, 232.36, 185.58, 152.83, 1110.8, 133.69, 60.943], "760": [283.21, 436.65, 395.91, 106.91, 81.973, 225.45, 145.04, 94.188, 166.55, 283.21, 3100.1, 243.6, 214.96, 181.89, 146.33, 1246.8, 167.57, 131.95], "770": [527.53, 947.86, 732, 254.41, 127.66, 435.39, 340.99, 218.98, 333.18, 527.53, 5326.1, 402.43, 338.87, 290.44, 234.27, 2093.9, 290.64, 196.64], "775": [219.77, 439.96, 358.96, 106.5, 39.794, 181.56, 148.52, 110.24, 135.31, 219.77, 2094.4, 147.65, 127.28, 100.51, 72.539, 853.27, 115.31, 85.63], "776": [222.61, 364.07, 349.64, 90.905, 44.92, 186.64, 147.76, 95.966, 135.71, 222.61, 2132.8, 158.01, 135.84, 105.07, 84.541, 942.57, 138.16, 96.11], "783": [33.845, 29.508, 28.705, 11.013, 13.913, 19.956, 7.4486, 1.3821, 15.615, 33.845, 322.19, 22.542, 19.636, 15.522, 13.667, 162.21, 24.309, 14.295], "2391": [202.33, 282.47, 167.13, 97.498, 51.933, 116.92, 76.456, 48.734, 63.882, 60.648, 477.76, 27.734, 22.945, 15.035, 7.2596, 202.94, 32.839, 12.865], "2395": [291.7, 415.6, 364.51, 126.26, 69.798, 220.3, 157.13, 73.313, 145.71, 291.7, 2661.4, 195.48, 160.24, 125.83, 86.85, 1215.1, 174.86, 117.57], "2466": [197.31, 269.98, 252.44, 93.012, 32.849, 144.44, 102.19, 43.987, 83.48, 193.16, 1753.3, 136.54, 116.82, 82.943, 61.674, 631.56, 71.276, 49.759], "3901": [276.23, 488.68, 384.71, 124.22, 67.491, 215.44, 174.48, 112.04, 141.55, 276.23, 2814.8, 219.14, 187.17, 141.85, 109.96, 1131.1, 151.77, 109.89], "3902": [196.48, 378.39, 266.82, 107.69, 40.306, 155.76, 115.54, 79.633, 120.98, 196.48, 1810.1, 128.19, 117.54, 87.209, 73.55, 623.52, 69.106, 36.086], "3903": [493.94, 600.11, 385.99, 229.97, 152.9, 291.42, 171.57, 65.886, 197.96, 0, 0, 0, 0, 0, 0, 0, 0, 0], "3904": [309.97, 361.46, 255.86, 130.71, 99.089, 185.86, 103.2, 45.643, 123.4, 0, 0, 0, 0, 0, 0, 0, 0, 0], "3906": [132.4, 201.08, 189.44, 50.01, 35.52, 103.72, 83.628, 41.471, 87.011, 132.4, 1333.8, 92.591, 87.973, 72.9, 58.073, 495.4, 78.045, 40.465], "3907": [175.58, 325.18, 268.49, 79.799, 31.999, 149.63, 119.59, 71.909, 102.27, 39.433, 447.53, 34.269, 29.204, 25.14, 20.975, 151.75, 17.355, 13.544], "3913": [176.38, 290.42, 242.87, 78.889, 53.014, 145.3, 102.01, 68.13, 105.51, 176.38, 1725.9, 137.53, 112.79, 97.352, 77.52, 680.24, 106.88, 58.736], "3914": [614.44, 983.04, 781.62, 268.26, 170.36, 471.58, 335.53, 202.72, 360.93, 614.44, 6474.9, 498.09, 417.53, 358.2, 306.76, 2508.3, 336.57, 239.17], "3915": [538.65, 780.31, 687.72, 205.28, 159.5, 426.62, 269.67, 145.71, 307.04, 538.65, 5807.3, 445.05, 395.54, 333.53, 252.99, 2172.3, 316.92, 188.02], "3916": [542.07, 850.14, 614.91, 258.49, 156.72, 408.88, 268.55, 163.6, 307.43, 542.07, 5463.2, 411.11, 354.27, 295.87, 230.02, 2178.2, 304.48, 217.46], "3917": [556.81, 965.67, 823.98, 256.56, 102.48, 479.97, 368.97, 212.75, 363.37, 0, 0, 0, 0, 0, 0, 0, 0, 0], "3918": [107.09, 239.19, 155.44, 68.516, 0, 94.03, 74.28, 47.41, 45.663, 102.86, 1032.6, 77.113, 63.31, 58.307, 49.465, 330.32, 46.263, 26.49], "3920": [106.27, 188.41, 169.44, 56.653, 0, 84.137, 70.514, 49.932, 49.347, 106.27, 1057.4, 78.384, 61.123, 47.135, 36.505, 352.83, 44.727, 30.15], "3921": [403.95, 625.26, 457.91, 186.48, 106.19, 300.67, 202.24, 128.95, 210.51, 403.95, 3905, 310.49, 261.05, 209.71, 170.77, 2378.2, 344.28, 296.27], "3926": [243.05, 343.47, 330.61, 96.881, 64.105, 169.62, 123.03, 75.285, 135, 243.05, 2284.5, 170.68, 144.29, 113.28, 88.392, 1055.3, 154.77, 111.64], "3927": [277.03, 490.43, 339.34, 135.37, 74.797, 219.6, 165.4, 94.901, 157.49, 273.97, 3010, 234.57, 200.33, 166.2, 136.12, 1120.8, 159.31, 110.6], "3928": [253.52, 426.45, 223.27, 154.52, 59.499, 198.54, 118.89, 65.323, 130.1, 0, 0, 0, 0, 0, 0, 0, 0, 0], "3929": [191.96, 331.22, 227.98, 102.85, 45.929, 154.08, 108.14, 57.152, 116.43, 0, 0, 0, 0, 0, 0, 0, 0, 0], "3931": [393.15, 599.42, 453.51, 166.04, 121.89, 312.98, 184.97, 106.57, 222.36, 393.15, 3823.4, 292.29, 235.76, 204.14, 156.29, 1738.6, 261.36, 185.34], "3932": [217.25, 402.39, 272.5, 105.59, 53.396, 178.89, 130.73, 86.901, 131.74, 115.22, 1115.4, 85.972, 66.011, 54.037, 44.331, 653.2, 98.259, 85.98], "3933": [377.24, 775.02, 571.6, 195.14, 59.379, 326.45, 259.15, 167.15, 241.21, 377.24, 4182.5, 319.07, 282.22, 234.22, 193.61, 1230.6, 154.65, 95.848], "3934": [224.44, 303.06, 287.63, 86.847, 52.487, 172.37, 119.42, 56.271, 122.25, 149.92, 1437.5, 111.82, 88.176, 74.275, 51.861, 639.94, 97.489, 67.813], "3937": [179.23, 206.82, 167.03, 69.845, 56.507, 108.9, 53.83, 30.548, 69.121, 177.4, 1571.2, 102.64, 86.167, 66.756, 51.607, 587.71, 74.656, 49.456], "3939": [233.91, 328.62, 302.99, 87.943, 72.153, 179.69, 123.17, 65.199, 128.65, 233.91, 2077, 160.47, 116.48, 90.88, 56.718, 1214, 167.37, 126.74], "3940": [189.16, 267.81, 204.01, 92.827, 32.843, 135.67, 78.015, 44.955, 83.119, 93.031, 882.88, 59.41, 55.63, 42.979, 33.106, 355.36, 48.758, 33.23], "3943": [240.84, 353.32, 274.44, 99.884, 81.199, 184.27, 112.27, 69.155, 135.25, 0, 0, 0, 0, 0, 0, 0, 0, 0], "3945": [238.79, 326.18, 274.87, 103.01, 56.084, 167.6, 114.85, 56.806, 104.79, 238.79, 2458.6, 183.77, 163.82, 136.31, 111.7, 809.3, 104.02, 61.208], "3946": [278.72, 457.57, 372.2, 129.1, 53.231, 220.08, 165.13, 91.358, 139.73, 278.72, 2621.9, 199.26, 165.26, 132.62, 97.839, 1226.2, 160.35, 117.24], "3949": [189.87, 257.7, 248.81, 65.879, 54.258, 139.4, 93.473, 54.224, 110.29, 117.98, 1079.5, 74.481, 67.745, 46.669, 36.212, 657.82, 100.68, 76.352], "3951": [191.54, 198.61, 449.73, 50.088, 3.4058, 164.9, 133.51, 68.683, 71.964, 88.102, 861.3, 66.687, 55.155, 45.574, 32.549, 330.07, 45.606, 34.324], "3952": [319.93, 390.24, 723.74, 107.86, 2.2085, 268.58, 217.95, 135.96, 139.63, 70.144, 612.09, 51.213, 40.399, 26.915, 16.145, 218.37, 26.932, 18.858], "3954": [82.421, 140.83, 221.08, 28.396, 0, 80.425, 64.403, 44.497, 46.042, 82.421, 899.61, 62.594, 55.369, 49.578, 41.056, 268.43, 35.393, 17.573], "3955": [209.2, 357.17, 224.65, 101.9, 46.304, 169.66, 116.91, 64.159, 107.01, 202.66, 1903.9, 146.38, 125.68, 94.926, 71.405, 1004.9, 142.95, 108.67], "3956": [38.414, 76.914, 33.086, 30.331, 0, 29.089, 18.708, 9.1793, 14.538, 34.647, 331.7, 23.814, 21.065, 13.561, 8.179, 96.569, 8.0931, 3.9217], "3957": [139.64, 273.29, 274.22, 66.585, 0, 121.81, 102, 66.858, 62.422, 74.536, 780.52, 68.554, 56.826, 44.611, 40.638, 241.08, 26.866, 22.87], "3959": [120.46, 214.08, 228.89, 59.733, 1.9496, 107.62, 92.496, 59.58, 67.601, 47.729, 477.29, 35.794, 31.02, 23.859, 19.096, 190.91, 31.02, 21.472], "3960": [251.77, 542.07, 428.32, 121.5, 50.141, 227.57, 187.61, 125.88, 162.06, 251.77, 2786, 211.61, 187.39, 157.04, 136.44, 947.91, 139.94, 88.747], "4002": [313.08, 468.43, 370.63, 146.29, 73.633, 217.74, 153.06, 94.743, 164.75, 313.08, 2927.9, 214.69, 185.51, 144.77, 114.37, 1358.2, 189.34, 152.71], "4005": [167.27, 256.21, 206.37, 81.134, 36.796, 130.49, 84.301, 47.158, 97.064, 0, 0, 0, 0, 0, 0, 0, 0, 0], "4007": [343.28, 477.02, 339.99, 168.28, 76.737, 247.04, 151.39, 65.032, 156.1, 333.27, 3648, 270.69, 241.4, 223.47, 176.51, 1552, 220.33, 165.48], "5329": [1.3088, 3.9263, 0, 1.3088, 0, 1.3088, 1.3088, 0, 0, 1.3088, 7.8525, 0, 0, 0, 0, 5.235, 1.3088, 0], "5330": [64.438, 132.18, 84.881, 39.49, 0, 53.144, 45.263, 25.928, 23.389, 55.775, 563.78, 42.206, 39.992, 33.062, 22.363, 158.91, 18.16, 5.6532], "5331": [223.74, 478.77, 364.31, 122.6, 28.416, 192.93, 158, 106.05, 130.38, 62.467, 603.92, 53.128, 43.151, 31.312, 20.911, 202.71, 26.485, 13.644], "5337": [3.1385, 3.1376, 6.278, 1.5688, 0, 3.1385, 3.1385, 0, 1.5688, 3.1385, 34.523, 3.1385, 3.1385, 3.1385, 1.5688, 12.556, 1.5697, 1.5697], "5454": [57.549, 81.148, 59.324, 28.563, 11.903, 39.017, 25.106, 15.567, 19.692, 57.549, 527.32, 43.28, 33.282, 28.409, 14.463, 238.02, 31.66, 21.586], "5462": [1.2804, 2.5608, 1.2804, 1.2804, 0, 1.2804, 1.2804, 0, 1.2804, 1.2804, 2.5608, 0, 0, 0, 0, 3.8412, 0, 0], "5487": [3222.3, 5842.3, 4006.5, 1616.7, 647.06, 2530.2, 1899.8, 1135.5, 1745.3, 0, 0, 0, 0, 0, 0, 0, 0, 0], "5499": [5490.1, 9148.1, 6338.1, 2669.5, 1076.7, 4033.8, 2859.3, 1658.5, 2373.2, 0, 0, 0, 0, 0, 0, 0, 0, 0], "5672": [31.91, 48.871, 57.035, 12.208, 3.8213, 28.247, 19.396, 12.156, 13.548, 31.91, 291.52, 22.885, 18.182, 14.49, 7.4335, 103.31, 11.887, 9.5146], "5697": [228.43, 468.19, 334.58, 112.91, 25.537, 185.53, 145.43, 96.189, 100.8, 228.43, 2370.2, 171.94, 150.67, 136.65, 115.26, 694.36, 84.649, 56.669], "8097": [180.68, 283.58, 274.31, 73.017, 43.892, 138.5, 103.41, 64.064, 110.13, 180.68, 1789.9, 142.59, 130.35, 99.964, 71.381, 467.84, 48.35, 24.207], "8101": [1.3564, 1.3564, 2.7128, 0, 0, 1.3564, 1.3564, 0, 1.3564, 1.3564, 17.633, 1.3564, 1.3564, 1.3564, 1.3564, 2.7128, 0, 0], "8103": [2.7453, 2.7453, 5.4905, 0, 0, 2.7453, 2.7453, 0, 2.7453, 2.7453, 30.198, 2.7453, 2.7453, 2.7453, 2.7453, 10.981, 2.7453, 0], "8107": [16.734, 28.535, 22.404, 9.268, 0, 13.688, 11.202, 6.5488, 5.2674, 16.734, 155.82, 10.938, 10.938, 10.938, 5.4446, 84.978, 10.473, 5.5561], "8301": [208.67, 325.25, 290.39, 92.341, 33.374, 161.36, 118.12, 64.571, 121.86, 208.67, 1948.9, 138.84, 114.51, 86.722, 62.313, 499.16, 48.69, 24.718], "8306": [39.567, 50.674, 25.344, 19.568, 12.37, 24.792, 12.934, 5.1559, 13.806, 39.567, 395.2, 26.586, 25.384, 19.456, 15.548, 218.55, 28.429, 24.439], "8312": [60.502, 90.397, 70.417, 29.549, 8.8989, 48.479, 29.86, 14.589, 23.605, 45.355, 448.55, 37.081, 31.374, 23.046, 13.878, 218.5, 28.475, 21.796], "8313": [41.08, 57.208, 56.887, 17.718, 8.3733, 34.676, 21.856, 9.7708, 22.189, 0, 0, 0, 0, 0, 0, 0, 0, 0], "8315": [186.29, 280.78, 200.66, 89.495, 45.436, 139.05, 82.543, 52.013, 94.091, 182.99, 1749.2, 118.76, 106.51, 83.706, 64.978, 582.6, 69.923, 36.701], "8316": [140.08, 187.06, 199.71, 41.958, 43.452, 104.83, 69.91, 43.475, 75.112, 140.08, 1346.2, 103.68, 79.501, 65.159, 48.063, 540.03, 78.31, 48.099], "8357": [1.3103, 1.3103, 0, 1.3103, 0, 0, 0, 0, 0, 1.3103, 10.482, 1.3103, 0, 0, 0, 9.1718, 1.3103, 1.3103], "8376": [149.92, 284.19, 217.88, 63.966, 40.235, 121.92, 88.657, 68.964, 92.776, 149.92, 1419.4, 107.52, 90.267, 67.169, 53.262, 547.55, 76.518, 49.95], "10749": [1.2077, 0, 4.8307, 0, 0, 1.2077, 1.2077, 1.2077, 0, 1.2077, 10.869, 1.2077, 1.2077, 0, 0, 7.246, 1.2077, 1.2077], "17893": [1.1555, 1.1555, 3.4665, 0, 0, 1.1555, 1.1555, 1.1555, 1.1555, 1.1555, 10.399, 1.1555, 1.1555, 0, 0, 3.4665, 0, 0], "17929": [1.3329, 2.6658, 1.3329, 1.3329, 0, 1.3329, 1.3329, 0, 1.3329, 1.3329, 10.663, 1.3329, 0, 0, 0, 1.3329, 0, 0], "18000": [188.47, 279.1, 222.09, 89.616, 41.463, 133.91, 92.086, 67.146, 78.631, 60.862, 528.32, 35.285, 22.618, 19.907, 15.046, 151.96, 10.114, 5.2116], "18481": [170.7, 427.2, 274.46, 111.02, 0, 156.94, 144.19, 92.213, 111.67, 170.7, 1786.9, 132.7, 117.42, 100.8, 76.881, 433.19, 38.427, 17.413], "18505": [95.759, 142.14, 147.1, 35.797, 18.721, 79.746, 63.313, 32.395, 62.38, 0, 0, 0, 0, 0, 0, 0, 0, 0], "18771": [1.5692, 3.1383, 0, 1.5692, 0, 1.5692, 0, 0, 0, 1.5692, 15.692, 1.5692, 1.5692, 1.5692, 0, 6.2767, 1.5692, 0], "18914": [19.39, 28.116, 25.614, 8.7621, 2.1261, 12.938, 12.938, 6.3766, 8.6513, 0, 0, 0, 0, 0, 0, 0, 0, 0], "18969": [21.829, 57.673, 31.857, 14.457, 0, 16.962, 16.962, 14.585, 7.3699, 21.829, 155.51, 14.573, 4.8256, 0, 0, 45.985, 4.7795, 0], "18992": [101.34, 121.11, 112.56, 35.103, 17.163, 61.497, 40.456, 22.204, 38.744, 101.34, 767.38, 45.662, 36.714, 26.814, 18.213, 197.91, 14.062, 7.2203], "19267": [196.6, 367.1, 323.24, 95.681, 22.581, 163.46, 122.37, 84.755, 95.56, 196.6, 1774.9, 123.33, 111.98, 91.941, 63.928, 788.59, 106.36, 75.832], "19425": [67.66, 136.38, 61.842, 47.509, 0, 57.443, 43.007, 20.108, 34.121, 67.66, 677.76, 55.029, 48.822, 35.975, 23.275, 287.2, 42.482, 34.84], "19483": [111.67, 187.35, 209.83, 46.311, 26.853, 93.754, 68.925, 50.527, 53.725, 109.68, 1061, 70.298, 62.726, 58.452, 42.325, 314.29, 32.177, 17.343], "19705": [2.7, 10.8, 0, 2.7, 0, 2.7, 2.7, 2.7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "19874": [69.205, 114.88, 65.192, 36.406, 15.859, 52.577, 34.511, 17.119, 28.227, 31.711, 301.05, 21.435, 18.774, 16.052, 14.878, 108.93, 11.319, 7.47], "19887": [85.586, 149.03, 92.484, 45.665, 16.388, 61.76, 48.034, 26.827, 36.333, 47.543, 443.23, 33.615, 24.879, 23.483, 15.585, 192.04, 26.959, 21.791], "19915": [228.81, 410.57, 314.91, 108.7, 51.474, 190.24, 144.02, 86.685, 145.4, 228.81, 2262.2, 165.5, 155.35, 127.24, 97.31, 1220.4, 181.11, 146.05], "19945": [109.38, 171.62, 188.16, 44.663, 15.695, 82.307, 61.25, 48.858, 53.285, 0, 0, 0, 0, 0, 0, 0, 0, 0], "19968": [9.6335, 19.496, 11.924, 4.884, 2.4587, 9.6335, 4.884, 4.884, 7.3427, 9.6335, 94.311, 9.6335, 7.2482, 2.4987, 2.4987, 33.595, 4.7895, 2.2908], "19989": [12.597, 17.498, 7.5657, 9.9323, 2.6652, 7.5657, 4.9005, 0, 7.5657, 12.597, 203.56, 12.597, 12.597, 12.597, 12.597, 55.706, 7.4318, 5.1275], "20114": [129.43, 228.92, 197.07, 58.712, 28.376, 102.78, 67.413, 44.946, 61.278, 32.195, 315.18, 24.316, 20.839, 17.5, 13.552, 120.43, 14.585, 14.585], "20115": [82.825, 149.11, 211.54, 35.719, 0, 75.425, 63.82, 46.614, 41.033, 0, 0, 0, 0, 0, 0, 0, 0, 0], "20221": [247.78, 447.94, 302.45, 122.6, 60.703, 192.87, 143.95, 97.498, 129.13, 90.11, 888.39, 69.536, 62.977, 43.011, 34.136, 315.23, 42.516, 29.677], "20226": [175.07, 313.06, 406.05, 73.232, 2.0418, 160.06, 137.28, 96.139, 79.329, 39.017, 408.35, 33.811, 26.005, 23.403, 20.801, 46.838, 0, 0], "20296": [242.33, 390.18, 307.2, 125.93, 44.926, 191.63, 121.93, 79.499, 113.17, 242.33, 2273, 179.1, 150.01, 107.89, 75.759, 1073.8, 156.44, 108.8], "20381": [63.576, 95.273, 108.81, 30.938, 0, 42.837, 37.366, 25.649, 27.498, 0, 0, 0, 0, 0, 0, 0, 0, 0], "20525": [5.3667, 10.793, 10.615, 2.7131, 0, 5.3667, 5.3667, 2.6537, 2.6537, 0, 0, 0, 0, 0, 0, 0, 0, 0], "20649": [95.417, 179.8, 159.95, 42.302, 6.1049, 80.233, 59.482, 44.195, 30.316, 72.4, 696.35, 52.894, 42.569, 32.802, 23.121, 127.37, 10.228, 1.7895], "20865": [93.529, 253.58, 124.77, 58.109, 3.8139, 83.535, 66.288, 46.593, 44.884, 93.529, 886.41, 68.398, 58.432, 37.006, 31.025, 171.92, 13.579, 3.8236], "20922": [198.79, 345.54, 285.45, 103.53, 1.4044, 137.7, 114.23, 78.585, 76.224, 2.6676, 26.676, 2.6676, 2.6676, 2.6676, 0, 13.338, 2.6676, 2.6676], "20955": [142.63, 262.97, 221.13, 61.215, 32.338, 111.53, 74.327, 59.939, 74.1, 138.01, 1225.1, 88.299, 70.798, 55.374, 42.022, 463.01, 65.446, 34.6], "20956": [216.91, 355.19, 298.97, 93.825, 52.619, 160.8, 125.04, 89.033, 116.28, 216.91, 2003.9, 167.95, 133.83, 94.066, 61.412, 841.25, 127.45, 77.007], "21211": [21.913, 26.748, 46.586, 9.695, 0, 17.095, 17.095, 4.9149, 7.3042, 21.913, 202.24, 12.163, 12.163, 12.163, 7.3027, 58.245, 4.8204, 4.8204], "21231": [286, 453.54, 441.1, 124.45, 71.071, 225.27, 170.83, 118, 169.25, 261.92, 2645.9, 175.26, 159.19, 133.6, 102.12, 1034.2, 140.93, 91.753], "22057": [18.518, 14.559, 44.962, 3.9823, 0, 17.193, 11.916, 6.6094, 5.2769, 17.201, 138.91, 10.576, 9.251, 7.9415, 5.2992, 54.243, 7.934, 2.6341], "22059": [5.8007, 8.1234, 9.6456, 2.78, 0, 4.0617, 4.0617, 1.2816, 4.0617, 5.8007, 60.153, 5.8007, 4.5186, 3.237, 1.4979, 28.331, 5.8007, 2.5637], "22781": [1.5914, 4.7743, 1.5914, 1.5914, 0, 1.5914, 1.5914, 1.5914, 1.5914, 1.5914, 17.506, 1.5914, 1.5914, 1.5914, 1.5914, 22.28, 1.5914, 1.5914], "22902": [8.1743, 14.961, 4.1372, 8.1743, 0, 6.7864, 4.1372, 0, 4.1372, 8.1743, 80.791, 8.1743, 8.1743, 5.6295, 1.5924, 29.527, 5.5251, 1.5924], "22947": [84.351, 139.33, 80.897, 47.604, 22.658, 62.518, 48.097, 24.773, 42.326, 84.351, 953.37, 76.639, 64.799, 57.772, 46.629, 356.3, 55.38, 36.703], "23107": [23.463, 31.692, 33.664, 10.019, 3.3289, 18.434, 10.017, 6.687, 8.3757, 0, 0, 0, 0, 0, 0, 0, 0, 0], "23284": [131.66, 287.45, 161.92, 77.326, 25.082, 109.49, 80.165, 57.967, 76.933, 117.2, 1123.7, 86.048, 66.103, 53.566, 38.016, 560.88, 79.489, 52.476], "23286": [71.839, 103.14, 116, 23.545, 22.534, 51.22, 42.731, 32.957, 36.627, 31.951, 299.73, 21.636, 17.925, 13.957, 11.382, 82.221, 9.1021, 3.7225], "23348": [1.6605, 1.6605, 4.9814, 0, 0, 1.6605, 1.6605, 1.6605, 1.6605, 1.6605, 11.623, 0, 0, 0, 0, 11.623, 1.6605, 1.6605], "23390": [122.49, 247.05, 220.66, 68.434, 0, 104.5, 88.895, 59.824, 55.027, 48.968, 487.75, 46.713, 26.937, 21.634, 16.332, 100.96, 7.2115, 4.5604], "23480": [1037, 1841.6, 1552, 457.81, 193.77, 876.82, 671.55, 421.23, 586.47, 0, 0, 0, 0, 0, 0, 0, 0, 0], "23523": [38.944, 64.087, 50.145, 19.371, 4.8841, 30.463, 24.432, 10.79, 23.262, 38.944, 301.95, 14.637, 11.053, 7.2801, 7.2801, 153.5, 21.973, 14.619], "23541": [236.59, 444.56, 401.58, 105.41, 33.573, 192.65, 153.33, 111.28, 128.4, 234.91, 2277.4, 174.57, 150.43, 120.35, 84.025, 889.97, 121.29, 79.261], "23633": [103.54, 152.45, 113.37, 48.503, 24.036, 76.594, 48.679, 19.588, 44.42, 103.54, 913.1, 69.27, 55.508, 45.235, 29.112, 277.89, 31.317, 17.462], "24079": [120.6, 244.18, 164.23, 58.845, 16.43, 100.4, 72.563, 51.13, 54.279, 33.318, 314.54, 18.643, 18.643, 14.481, 14.481, 76.99, 8.1788, 4.1855], "24081": [4.5482, 3.9152, 2.5906, 1.9576, 0, 1.9576, 0, 0, 0, 4.5482, 30.513, 2.5906, 0, 0, 0, 5.1811, 0, 0], "24452": [3.814, 5.0875, 7.6287, 1.2718, 0, 3.814, 2.5439, 1.2721, 1.2721, 0, 0, 0, 0, 0, 0, 0, 0, 0], "24455": [2.7057, 5.264, 0, 2.7057, 0, 1.2792, 1.2792, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "24457": [41.897, 111.2, 68.341, 27.656, 0, 38.142, 32.547, 19.667, 22.895, 0, 0, 0, 0, 0, 0, 0, 0, 0], "24458": [81.629, 205.18, 111.04, 49.935, 4.2778, 76.419, 60.856, 41.586, 45.329, 1.4448, 13.003, 1.4448, 1.4448, 0, 0, 4.3345, 0, 0], "*": [33598, 55595, 43976, 15651, 7042.5, 26026, 18814, 11343, 17416, 18352, 181360, 13651, 11632, 9416.7, 7349.5, 74724, 10317, 7198.2] } };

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
var LOCAL_FORECASTS = "__gmetrics_local_forecasts_v1__";
var localForecasts = () => getCacheItem(LOCAL_FORECASTS)?.data || {};
var attachForecasts = createForecastStore({
  read: async (ids) => {
    const remote = isSupabaseConfigured() ? await readForecastRows(ids) : {};
    return IS_VERCEL2 ? remote : { ...localForecasts(), ...remote };
  },
  insert: async (rows) => {
    if (!IS_VERCEL2) setCacheItem(LOCAL_FORECASTS, { ...rows, ...localForecasts() });
    else if (isSupabaseConfigured()) await insertForecastRows(rows);
  }
});
var SOCCER_HISTORY_KEY = "soccer_history_v1";
var loadSoccerDay = async (date) => {
  const res = await fetchWithStrictTimeout(
    `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${date.replace(/-/g, "")}&limit=500`,
    { timeoutMs: 8e3 }
  );
  if (!res.ok) throw new Error(`ESPN ${res.status}`);
  return (await res.json()).events || [];
};
async function soccerHistory(update = !IS_VERCEL2) {
  const yesterday = getColombiaDateStr(-1);
  const local = getCacheItem(SOCCER_HISTORY_KEY);
  if (local && (local.data.through >= yesterday || !update && Date.now() - local.timestamp < 60 * 60 * 1e3)) return local.data;
  return runSingleFlight(SOCCER_HISTORY_KEY, async () => {
    const remote = isSupabaseConfigured() ? (await getSupabaseKvCache(SOCCER_HISTORY_KEY))?.data : void 0;
    const copies = [soccerHistory_default, local?.data, remote].filter((h) => Boolean(h?.through && h.teams && h.leagues));
    const latest = copies.reduce((best, h) => h.through > best.through ? h : best);
    const history = update ? await catchUp(latest, yesterday, loadSoccerDay) : latest;
    setCacheItem(SOCCER_HISTORY_KEY, history);
    if (IS_VERCEL2 && update && history.through > (remote?.through || "")) await setSupabaseKvCache(SOCCER_HISTORY_KEY, history);
    return history;
  });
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
      const mapRosterList = (list4, isStarter, teamName) => (Array.isArray(list4) ? list4 : []).filter((item) => Boolean(item?.starter) === isStarter).map((item, idx) => {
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
      const americanToDecimal2 = (val) => {
        const n = typeof val === "number" ? val : parseFloat(String(val ?? ""));
        if (!isFinite(n) || n === 0) return void 0;
        if (n >= 1.01 && n <= 35 && Math.abs(n) < 100) return Math.round(n * 100) / 100;
        if (n > 0) return Math.round((1 + n / 100) * 100) / 100;
        return Math.round((1 + 100 / Math.abs(n)) * 100) / 100;
      };
      const rawOddsObj = Array.isArray(comp?.odds) && comp.odds.length > 0 ? comp.odds[0] : null;
      const parsedHomeOdds = americanToDecimal2(rawOddsObj?.homeTeamOdds?.moneyLine ?? rawOddsObj?.moneyline?.home?.close?.odds);
      const parsedAwayOdds = americanToDecimal2(rawOddsObj?.awayTeamOdds?.moneyLine ?? rawOddsObj?.moneyline?.away?.close?.odds);
      const parsedDrawOdds = americanToDecimal2(rawOddsObj?.drawOdds?.moneyLine ?? rawOddsObj?.moneyline?.draw?.close?.odds);
      const parsedOverUnder = typeof rawOddsObj?.overUnder === "number" && isFinite(rawOddsObj.overUnder) ? rawOddsObj.overUnder : void 0;
      const externalOdds = parsedHomeOdds && parsedAwayOdds ? {
        homeOdds: parsedHomeOdds,
        drawOdds: parsedDrawOdds,
        awayOdds: parsedAwayOdds,
        overUnder: parsedOverUnder,
        overOdds: americanToDecimal2(rawOddsObj?.overOdds ?? rawOddsObj?.total?.over?.close?.odds),
        underOdds: americanToDecimal2(rawOddsObj?.underOdds ?? rawOddsObj?.total?.under?.close?.odds),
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
function filterActiveUpcomingFixtures(list4, targetDate, clientTz) {
  const now = Date.now();
  const todayLocal = getColombiaDateStr(0, clientTz);
  const isPastDate = targetDate < todayLocal;
  const activeFinishedShorts = isPastDate ? ["AWD", "WO"] : ["FT", "AET", "PEN", "AWD", "WO"];
  return list4.filter((f) => {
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
  attachBasis(fixtures, await soccerHistory());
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
  const cacheKey = `upcoming_v16_${targetDate}`;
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
        await attachForecasts(activeList, soccerEntry);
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
    let filtered = await attachForecasts(resultList, soccerEntry);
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
        fixtures: await attachForecasts(cached.data, soccerEntry)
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
      return res.json({ success: true, date: targetDate, fixtures: await attachForecasts(cached.data, soccerEntry) });
    }
    const fixtures = await runSingleFlight(cacheKey, async () => {
      const [finished, footballData] = await Promise.all([
        fetchEspnSoccerFixtures(targetDate, clientTz, true),
        fetchFootballDataFixtures(targetDate)
      ]);
      const list4 = mergeProviderFixtures([...finished, ...footballData]).filter(
        (f) => f.espnEventId && ["FT", "AET", "PEN"].includes(String(f.fixture?.status?.short || "").toUpperCase()) && !isServerYouthOrLowTierMatch(
          String(f?.league?.name || ""),
          String(f?.league?.country || ""),
          String(f?.teams?.home?.name || ""),
          String(f?.teams?.away?.name || "")
        )
      );
      await restorePrematchOdds(targetDate, list4);
      setCacheItem(cacheKey, list4);
      return list4;
    });
    return res.json({ success: true, date: targetDate, fixtures: await attachForecasts(fixtures, soccerEntry) });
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
    const seconds3 = freshFor[detail.center.state];
    res.setHeader("Cache-Control", `public, s-maxage=${seconds3}, stale-while-revalidate=${seconds3}`);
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
async function upcomingNbaFixtures() {
  const days = await Promise.all(
    [0, 1].map((offset) => fetchEspnBasketballEvents("nba", `dates=${getColombiaDateStr(offset).replace(/-/g, "")}`))
  );
  return days.flatMap((events) => events ?? []).flatMap((ev) => {
    const teams = ev?.competitions?.[0]?.competitors ?? [];
    const home = teams.find((t) => t?.homeAway === "home")?.team;
    const away = teams.find((t) => t?.homeAway === "away")?.team;
    if (!ev?.id || !home || !away || ev.status?.type?.state !== "pre") return [];
    return [{
      eventId: `${BASKETBALL_PREFIX}${ev.id}`,
      espnLeagueId: "NBA",
      kickoffAt: String(ev.date || ""),
      league: "NBA",
      home: String(home.displayName || ""),
      away: String(away.displayName || ""),
      homeLogo: String(home.logo || ""),
      awayLogo: String(away.logo || "")
    }];
  });
}
async function buildAdminValueOdds(maxAgeMs) {
  const deadlineMs = Date.now() + 8e3;
  const [nba, ...days] = await Promise.all([
    upcomingNbaFixtures(),
    ...[0, 1, 2].map((offset) => fetchEspnSoccerFixtures(getColombiaDateStr(offset)))
  ]);
  const byId = new Map(nba.map((f) => [f.eventId, f]));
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
        maxAgeMs,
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
async function getAdminValueOdds(maxAgeMs) {
  const cached = maxAgeMs ? null : getCacheItem(VALUE_ODDS_CACHE_KEY);
  const isFresh = cached && Date.now() - cached.timestamp < 5 * 60 * 1e3;
  const report = isFresh ? cached.data : await runSingleFlight(`${VALUE_ODDS_CACHE_KEY}_${maxAgeMs ?? ""}`, async () => {
    const built = await buildAdminValueOdds(maxAgeMs);
    if (built.complete) setCacheItem(VALUE_ODDS_CACHE_KEY, built.report);
    return built.report;
  });
  return { ...report, matches: report.matches.filter((m) => Date.parse(m.kickoffAt) > Date.now()) };
}
function isCronOrAdmin(req) {
  const cronSecret = (process.env.CRON_SECRET || "").trim();
  if (cronSecret && String(req.headers.authorization || "").trim() === `Bearer ${cronSecret}`) return true;
  if (isValidAdminPin(extractAdminCredential(req), getAdminConfig())) return true;
  const isVercelCron = req.headers["x-vercel-cron"] === "1" || String(req.headers["user-agent"] || "").toLowerCase().startsWith("vercel-cron/");
  return Boolean(process.env.VERCEL && !cronSecret && isVercelCron);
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
var localPractice = () => getCacheItem(PRACTICE_LOCAL_KEY)?.data ?? {};
async function loadPractice() {
  const remote = isSupabaseConfigured() ? await listPracticeRows() : [];
  const local = IS_VERCEL2 ? {} : localPractice();
  const all = { ...local, ...Object.fromEntries(remote.map((p) => [p.id, p])) };
  return Object.values(all).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
async function savePracticeUpdate(pick) {
  if (!IS_VERCEL2 && localPractice()[pick.id]) setCacheItem(PRACTICE_LOCAL_KEY, { ...localPractice(), [pick.id]: pick });
  else if (isSupabaseConfigured()) await updatePracticeRow(pick.id, pick);
}
async function insertPractice(picks) {
  if (!IS_VERCEL2) {
    setCacheItem(PRACTICE_LOCAL_KEY, { ...Object.fromEntries(picks.map((p) => [p.id, p])), ...localPractice() });
  } else if (isSupabaseConfigured()) {
    await Promise.all(picks.map((p) => insertPracticeRow(p.id, p)));
  }
}
async function settlePractice(picks) {
  const scores = /* @__PURE__ */ new Map();
  await Promise.all(
    eventsToSettle(picks, Date.now()).slice(0, 25).map(async (eventId) => {
      const sport = sportOf(eventId);
      const path3 = sport === "B" ? "basketball/nba" : "soccer/all";
      const id = eventId.replace(BASKETBALL_PREFIX, "");
      try {
        const res = await fetchWithStrictTimeout(
          `https://site.api.espn.com/apis/site/v2/sports/${path3}/summary?event=${id}`,
          { timeoutMs: 4500 }
        );
        const score = res.ok ? parseFinalScore(await res.json(), sport) : null;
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
async function checkAllBetplayLeagues(maxAgeMs) {
  let odds = await getAdminValueOdds(maxAgeMs);
  for (let round2 = 1; round2 < 3; round2++) {
    const before = odds.betplay;
    if (!before || before.pendingLeagues === 0 || before.spendableToday < 2) break;
    odds = await getAdminValueOdds(maxAgeMs);
    if (!odds.betplay || odds.betplay.pendingLeagues >= before.pendingLeagues) break;
  }
  return odds;
}
async function forecastsOfToday(sport) {
  const day = getColombiaDateStr(0);
  const list4 = sport === "B" ? await attachForecasts((await loadBasketballDay(day)).events, basketballEntry) : await attachForecasts(await fetchHybridSoccerFixtures(day, "America/Bogota"), soccerEntry);
  return new Map(
    list4.filter((item) => item.forecast).map((item) => [sport === "B" ? `${BASKETBALL_PREFIX}${item.id}` : String(item.espnEventId), item.forecast])
  );
}
async function recommendToday(maxAgeMs) {
  return runSingleFlight("recommend_today", async () => {
    const odds = await checkAllBetplayLeagues(maxAgeMs);
    const choose = async (sport) => {
      const matches = comparedToday(odds.matches, sport, Date.now());
      if (matches.length > 0) {
        const [forecasts, saved] = await Promise.all([forecastsOfToday(sport), loadPractice()]);
        const chosen = chooseRecommended({ sport, matches, forecasts, saved, now: Date.now() });
        if (chosen.length > 0) await insertPractice(chosen);
      }
      return matches.length;
    };
    const [soccer, basketball] = await Promise.all([choose("S").catch(() => null), choose("B").catch(() => null)]);
    return { matchesCompared: { S: soccer, B: basketball }, betplay: odds.betplay };
  });
}
app.get("/api/admin/today", async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const today = await recommendToday().catch(() => null);
  const picks = await loadPractice().then(settlePractice).catch(() => null);
  return res.json({ success: true, today, picks });
});
app.get("/api/cron/recommend-bets", async (req, res) => {
  if (!isCronOrAdmin(req)) return res.status(403).json({ success: false, error: "No autorizado" });
  try {
    const { matchesCompared } = await recommendToday(MAX_PRICE_AGE_MS);
    await settlePractice(await loadPractice());
    return res.json({ success: true, matchesCompared });
  } catch {
    return res.status(500).json({ success: false, error: "No se pudieron elegir las recomendadas" });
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
async function saveComingForecasts() {
  await soccerHistory(true).catch(() => {
  });
  const days = [getColombiaDateStr(0), getColombiaDateStr(1)];
  await Promise.allSettled(days.flatMap((day) => [
    fetchHybridSoccerFixtures(day, "America/Bogota").then((list4) => attachForecasts(list4, soccerEntry)),
    loadBasketballDay(day).then(({ events }) => attachForecasts(events, basketballEntry))
  ]));
}
app.get("/api/cron/settle-model-predictions", async (req, res) => {
  if (!isCronOrAdmin(req)) return res.status(403).json({ success: false, error: "No autorizado" });
  await saveComingForecasts();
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
async function auditBasketball(events) {
  const list4 = await attachForecasts(events, basketballEntry);
  return list4.filter((ev) => ev.forecast || ev._sportstatsLeague?.name === "NBA");
}
app.get("/api/audit-finished", dataRateLimitMiddleware, async (_req, res) => {
  res.setHeader("Cache-Control", "public, s-maxage=1800, stale-while-revalidate=3600");
  const yesterdayStr = getColombiaDateStr(-1);
  const auditCacheKey = `audit_finished_dia_vencido_v9_${yesterdayStr}`;
  const cachedAudit = getCacheItem(auditCacheKey);
  if (cachedAudit && cachedAudit.data && Array.isArray(cachedAudit.data.fixtures) && cachedAudit.data.fixtures.length > 0 && Date.now() - cachedAudit.timestamp < 30 * 60 * 1e3) {
    settlePickLedgerWithFinished(cachedAudit.data.fixtures, cachedAudit.data.nbaEvents || []).catch(() => {
    });
    return res.json({
      success: true,
      source: "audit_cache_dia_vencido",
      fixtures: await attachForecasts(cachedAudit.data.fixtures, soccerEntry),
      nbaEvents: await auditBasketball(cachedAudit.data.nbaEvents || [])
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
            const events = await loadBasketballDay(dStr).then((day) => day.events).catch(() => getCacheItem(`nba_sb_v3_${espnDate}`)?.data || []);
            for (const bev of events) {
              if (wasNotPlayed(bev) || bev?.status?.type?.state !== "post" && bev?.status?.type?.completed !== true) continue;
              nbaFinishedEvents.push({ ...bev, _auditDateStr: dStr });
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
      fixtures: await attachForecasts(auditPayload.fixtures, soccerEntry),
      nbaEvents: await auditBasketball(auditPayload.nbaEvents)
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
function loadBasketballDay(targetDate) {
  const espnDateStr = targetDate.replace(/-/g, "");
  const cacheKey = `nba_sb_v3_${espnDateStr}`;
  return runSingleFlight(cacheKey, async () => {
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
    if (anyFailed && getCacheItem(cacheKey)) throw new Error("ESPN_INCOMPLETO");
    if (responses[0] === null && allEvents.length === 0) throw new Error("ESPN_NO_DISPONIBLE");
    await mergeAndPersistNBAPreMatchSnapshots(espnDateStr, allEvents);
    if (!anyFailed) setCacheItem(cacheKey, allEvents);
    return { events: allEvents, partial: anyFailed };
  });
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
      events: await attachForecasts(cached.data, basketballEntry)
    });
  }
  try {
    const scoreboard = await loadBasketballDay(targetDate);
    if (scoreboard.partial) res.setHeader("Cache-Control", "no-store");
    return res.json({
      success: true,
      source: "espn_official_coalesced",
      date: targetDate,
      events: await attachForecasts(scoreboard.events, basketballEntry)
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
        events: await attachForecasts(cached.data, basketballEntry)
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
    const seconds3 = freshFor[center.state];
    res.setHeader("Cache-Control", `public, s-maxage=${seconds3}, stale-while-revalidate=${seconds3}`);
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
var LIVE_COURT_PAGE = 200;
var liveCourtPages = /* @__PURE__ */ new Map();
async function fetchEspnJson(url) {
  const response = await fetchWithStrictTimeout(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0" }, timeoutMs: 6e3 });
  if (!response.ok) throw new Error(`ESPN respondi\xF3 ${response.status}`);
  return response.json();
}
async function loadSoccerCourt(espnId) {
  const base = `https://sports.core.api.espn.com/v2/sports/soccer/leagues/all/events/${espnId}/competitions/${espnId}`;
  let known = liveCourtPages.get(espnId);
  const [status, competition] = await Promise.all([fetchEspnJson(`${base}/status`), known ? null : fetchEspnJson(base)]);
  if (!known) {
    const id = (side) => String(competition?.competitors?.find((c) => c?.homeAway === side)?.id || "");
    known = { teams: [id("home"), id("away")], pages: [] };
    liveCourtPages.set(espnId, known);
    if (liveCourtPages.size > 40) liveCourtPages.delete(liveCourtPages.keys().next().value);
  }
  const pages = known.pages;
  const page = (n) => fetchEspnJson(`${base}/plays?limit=${LIVE_COURT_PAGE}&page=${n}`);
  const first = Math.max(1, pages.length - 1);
  const head = await page(first);
  const count = Number(head?.pageCount) || 1;
  const rest = await Promise.all(Array.from({ length: Math.max(0, count - first) }, (_, i) => page(first + 1 + i)));
  [head, ...rest].forEach((body, i) => {
    pages[first - 1 + i] = Array.isArray(body?.items) ? body.items : [];
  });
  const state = status?.type?.state;
  const events = parseSoccerActions(pages.flat(), known.teams);
  if (state === "post" && events.length && events.at(-1).kind !== "final") {
    const last = events.at(-1);
    events.push({ id: "final", t: last.t + 5, period: last.period, clock: last.clock, side: null, kind: "final", title: "Partido terminado" });
  }
  return { state: state === "in" || state === "post" ? state : "pre", status: String(status?.type?.name || ""), events: events.some((e) => e.at && e.side !== null) ? events : [] };
}
async function loadBasketballCourt(espnId) {
  const summary = await fetchEspnJson(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${espnId}`);
  const type = summary?.header?.competitions?.[0]?.status?.type;
  return { state: type?.state === "in" || type?.state === "post" ? type.state : "pre", status: String(type?.name || ""), events: parseBasketballActions(summary) };
}
app.get("/api/live-court", dataRateLimitMiddleware, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const espnId = String(req.query.espnId || "").trim();
  const sport = req.query.sport === "b" ? "b" : "f";
  const since = Math.max(0, Math.floor(Number(req.query.desde) || 0));
  if (!/^\d{5,12}$/.test(espnId)) return res.status(400).json({ success: false, error: "Partido no v\xE1lido" });
  const cacheKey = `live_court_v1_${sport}_${espnId}`;
  const freshFor = { in: 6, pre: 60, post: 600 };
  const cached = getCacheItem(cacheKey);
  try {
    const fresh = cached && Date.now() - cached.timestamp < freshFor[cached.data.state] * 1e3;
    const data = fresh ? cached.data : await runSingleFlight(cacheKey, async () => {
      const loaded = await (sport === "b" ? loadBasketballCourt(espnId) : loadSoccerCourt(espnId));
      setCacheItem(cacheKey, loaded);
      return loaded;
    });
    const wait = freshFor[data.state];
    res.setHeader("Cache-Control", `public, s-maxage=${wait}`);
    const from = Math.min(since, data.events.length);
    const feed = { ...data, from, total: data.events.length, events: data.events.slice(from), now: Date.now() / 1e3 };
    return res.json({ success: true, ...feed });
  } catch (err) {
    res.setHeader("Cache-Control", "no-store");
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
function saveLicensesDb(list4) {
  try {
    fs2.writeFileSync(LICENSES_FILE, JSON.stringify(list4, null, 2), "utf8");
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
  const list4 = getLicensesDb();
  const nowMs = Date.now();
  const enriched = list4.map((item) => {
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
    const list4 = await loadUserFeedbackList(true);
    return res.json({ success: true, items: list4 });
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
