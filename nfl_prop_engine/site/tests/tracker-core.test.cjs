// node --test nfl_prop_engine/site/tests/
// (.cjs and loaded by hand: the repo's package.json says "type": "module",
// while tracker-core.js is a plain browser script.)
// Fixtures follow the shape of ESPN's real scoreboard and summary JSON
// (checked against the live feed on 15 Nov 2026).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const T = (() => {
  const mod = { exports: {} };
  new Function("module", fs.readFileSync(path.join(__dirname, "../tracker-core.js"), "utf8"))(mod);
  return mod.exports;
})();
// What My bets says a leg still needs, from its evaluated result.
const need = (leg, r) => {
  const [row] = T.betRows([{ ...r, leg: r.match ? { sport: "soccer", ...leg } : leg }]);
  return T.rowNeed(row).text;
};

function event(id, away, home, as, hs, state, detail = "") {
  return { id, status: { period: 2, displayClock: "8:36", type: { state, completed: state === "post", shortDetail: detail } },
    competitions: [{ competitors: [
      { homeAway: "home", score: String(hs), team: { abbreviation: home } },
      { homeAway: "away", score: String(as), team: { abbreviation: away } }] }] };
}
const SB = { events: [
  event("1", "KC", "ATL", 35, 13, "post", "Final"),
  event("2", "MIN", "GB", 30, 10, "post", "Final"),
  event("3", "SF", "DAL", 7, 3, "in", "2:42 - 1st"),
  event("4", "PIT", "CIN", 0, 0, "pre", "8:20 PM"),
  event("5", "HOU", "CLE", 20, 21, "post", "Final"),
] };

function cat(name, keys, rows) {
  return { name, keys, athletes: rows.map(([n, stats]) => ({ athlete: { displayName: n }, stats })) };
}
const SUMMARY = { boxscore: { players: [
  { team: { abbreviation: "SF" }, statistics: [
    cat("passing", ["completions/passingAttempts", "passingYards", "yardsPerPassAttempt", "passingTouchdowns", "interceptions"],
        [["Brock Purdy", ["4/6", "59", "9.8", "1", "0"]]]),
    cat("rushing", ["rushingAttempts", "rushingYards", "yardsPerRushAttempt", "rushingTouchdowns", "longRushing"],
        [["Christian McCaffrey", ["6", "31", "5.2", "1", "12"]], ["Kaelon Black", ["2", "9", "4.5", "0", "6"]]]),
    cat("receiving", ["receptions", "receivingYards", "yardsPerReception", "receivingTouchdowns", "longReception", "receivingTargets"],
        [["George Kittle", ["3", "41", "13.7", "0", "22", "4"]]]),
  ] },
  { team: { abbreviation: "DAL" }, statistics: [
    cat("rushing", ["rushingAttempts", "rushingYards", "yardsPerRushAttempt", "rushingTouchdowns", "longRushing"],
        [["Javonte Williams", ["7", "27", "3.9", "0", "8"]]]),
    cat("defensive", ["totalTackles", "soloTackles", "sacks"], [["DaRon Bland", ["2", "2", "0"]]]),
  ] },
] } };

const games = T.parseScoreboard(SB);
const boxes = { "3": T.parseBoxscore(SUMMARY) };
const leg = l => T.evaluateLeg(l, games, boxes);

test("scoreboard keys games by away@home with live state", () => {
  assert.equal(games["SF@DAL"].state, "in");
  assert.equal(games["KC@ATL"].final, true);
  assert.deepEqual([games["SF@DAL"].away.score, games["SF@DAL"].home.score], [7, 3]);
});

test("moneyline settles on the final score and shows live leads", () => {
  assert.equal(leg({ type: "moneyline", game: "KC@ATL", team: "KC" }).status, "won");
  assert.equal(leg({ type: "moneyline", game: "SF@DAL", team: "DAL" }).status, "losing");
});

test("game totals: overs lock in once passed, unders once the game ends", () => {
  assert.equal(leg({ type: "total", game: "MIN@GB", side: "over", line: 42 }).status, "lost");   // 40
  assert.equal(leg({ type: "total", game: "HOU@CLE", side: "over", line: 41 }).value, 41);
  assert.equal(leg({ type: "total", game: "HOU@CLE", side: "over", line: 41 }).status, "void"); // exactly 41: push
  assert.equal(leg({ type: "total", game: "SF@DAL", side: "over", line: 9.5 }).status, "won");  // 10 already
  assert.equal(leg({ type: "total", game: "SF@DAL", side: "under", line: 37.5 }).status, "winning");
  assert.equal(leg({ type: "total", game: "PIT@CIN", side: "over", line: 40 }).status, "pending");
});

test("player stats read the box score, initials included", () => {
  const purdy = leg({ type: "player", game: "SF@DAL", player: "Brock Purdy", stat: "passingYards", side: "over", line: 260.5 });
  assert.deepEqual([purdy.value, purdy.status], [59, "losing"]);
  assert.equal(need({ type: "player", side: "over", line: 260.5 }, purdy), "202 more");
  assert.equal(leg({ type: "player", game: "SF@DAL", player: "J. Williams", stat: "rushingYards", side: "over", line: 61.5 }).value, 27);
  assert.equal(leg({ type: "player", game: "SF@DAL", player: "Brock Purdy", stat: "completions", side: "over", line: 3.5 }).status, "won");
  assert.equal(leg({ type: "player", game: "SF@DAL", player: "DaRon Bland", stat: "tackles", side: "under", line: 4.5 }).status, "winning");
});

test("passing attempts are the second half of completions/attempts, and bets saved before they were followed count too", () => {
  const saved = { type: "other", game: "SF@DAL", label: "Brock Purdy Over 32.5 Passing Attempts", note: "can't be followed live" }, now = T.followed(saved);
  assert.deepEqual(now, { type: "player", game: "SF@DAL", player: "Brock Purdy", stat: "passingAttempts", side: "over", line: 32.5 });
  const r = leg(now), done = leg({ ...now, stat: "completions" });
  assert.deepEqual([r.value, r.status, done.value], [6, "losing", 4]);
  assert.equal(T.followed({ ...saved, label: "Brock Purdy 33+ passing attempts" }).line, 32.5);
  for (const label of ["Christian McCaffrey Over 15.5 Rushing Attempts", "Chargers -3.5 spread"]) assert.equal(T.followed({ ...saved, label }).type, "other");
  assert.equal(T.followed({ ...saved, game: undefined }).type, "other");
});

test("a stat this copy doesn't know is left to check, not counted as 0", () => {
  assert.equal(leg({ type: "player", game: "KC@ATL", player: "Anyone", stat: "puntingYards", side: "over", line: 40.5 }).status, "unknown");   // a finished game
});

test("a player with no stats yet is on 0, not missing", () => {
  const r = leg({ type: "player", game: "SF@DAL", player: "Ryan Flournoy", stat: "receivingYards", side: "over", line: 36.5 });
  assert.deepEqual([r.value, r.status, r.note], [0, "losing", "no stats yet"]);
});

test("anytime TD counts rushing and receiving touchdowns", () => {
  assert.equal(leg({ type: "anytime_td", game: "SF@DAL", player: "C. McCaffrey" }).status, "won");
  assert.equal(leg({ type: "anytime_td", game: "SF@DAL", player: "George Kittle" }).status, "losing");
});

test("a bet is lost on its first lost leg and won when every leg lands", () => {
  const acca = { legs: [{ type: "moneyline", game: "KC@ATL", team: "KC" }, { type: "total", game: "MIN@GB", side: "over", line: 42 }] };
  assert.equal(T.evaluateBet(acca, games, boxes).status, "lost");
  const live = { legs: [{ type: "moneyline", game: "KC@ATL", team: "KC" }, { type: "anytime_td", game: "SF@DAL", player: "Kittle" }] };
  const r = T.evaluateBet(live, games, boxes);
  assert.deepEqual([r.status, r.won, r.total], ["live", 1, 2]);
});

test("legs the tracker can't follow are shown, and a bet waits on them", () => {
  const other = { type: "other", label: "Purdy first TD scorer", note: "can't be followed live" };
  assert.deepEqual([leg(other).status, leg(other).note], ["unknown", "can't be followed live"]);
  const bet = { legs: [{ type: "moneyline", game: "KC@ATL", team: "KC" }, other] };
  assert.equal(T.evaluateBet(bet, games, boxes).status, "check");
  const lost = { legs: [{ type: "total", game: "MIN@GB", side: "over", line: 42 }, other] };
  assert.equal(T.evaluateBet(lost, games, boxes).status, "lost");
});

// ── Football ──  (shapes from ESPN's soccer feed, checked 16 Nov 2026)
function match(id, home, away, hs, as, state, name, period = 2, clock = "67'") {
  return { id, status: { period, displayClock: clock, type: { state, name, shortDetail: state === "post" ? "FT" : clock } },
    competitions: [{ competitors: [
      { homeAway: "home", score: String(hs), team: { displayName: home, abbreviation: home.slice(0, 3).toUpperCase() } },
      { homeAway: "away", score: String(as), team: { displayName: away, abbreviation: away.slice(0, 3).toUpperCase() } }] }] };
}
const L1 = T.parseSoccerBoard({ events: [
  match("a", "AFC Wimbledon", "Blackpool", 1, 0, "post", "STATUS_FULL_TIME"),
  match("b", "Manchester United", "Wolverhampton Wanderers", 1, 1, "in", "STATUS_SECOND_HALF"),
  match("c", "Stockport County", "Bolton Wanderers", 0, 0, "in", "STATUS_HALFTIME", 1, "45'"),
  match("d", "Exeter City", "Reading", 0, 0, "pre", "STATUS_SCHEDULED"),
  match("e", "Barnsley", "Wigan Athletic", 0, 0, "post", "STATUS_POSTPONED"),
] }, "eng.3");
const soccer = (leg, halves) => T.evaluateSoccerLeg(leg, T.findMatch(L1, leg.home, leg.away), halves);

test("matches are found despite different club names, never the wrong way round", () => {
  assert.equal(T.findMatch(L1, "Wimbledon", "Blackpool").id, "a");
  assert.equal(T.findMatch(L1, "Man Utd", "Wolves").id, "b");
  assert.equal(T.findMatch(L1, "Blackpool", "AFC Wimbledon"), null);
  assert.equal(T.findMatch(L1, "Arsenal", "Chelsea"), null);
});

test("match goals, BTTS and result settle on the score", () => {
  assert.equal(soccer({ type: "goals", home: "Wimbledon", away: "Blackpool", side: "over", line: 1.5 }).status, "lost");
  assert.equal(soccer({ type: "goals", home: "Man Utd", away: "Wolves", side: "over", line: 1.5 }).status, "won");
  const live = soccer({ type: "goals", home: "Stockport", away: "Bolton", side: "over", line: 1.5 });
  assert.deepEqual([live.status, need({ type: "goals", side: "over", line: 1.5 }, live)], ["losing", "2 more goals"]);
  assert.equal(soccer({ type: "btts", home: "Man Utd", away: "Wolves", side: "yes" }).status, "won");
  assert.equal(soccer({ type: "result", home: "AFC Wimbledon", away: "Blackpool", pick: "home" }).status, "won");
  assert.equal(soccer({ type: "goals", home: "Exeter", away: "Reading", side: "over", line: 1.5 }).status, "pending");
  assert.equal(soccer({ type: "goals", home: "Barnsley", away: "Wigan", side: "over", line: 1.5 }).status, "void");
});

test("goal in both halves needs the half scores", () => {
  const leg = { type: "gibh", home: "Man Utd", away: "Wolves" };
  assert.equal(soccer(leg, null).status, "unknown");
  assert.equal(soccer(leg, [[1, 0], [0, 1]]).status, "won");
  assert.equal(soccer(leg, [[1, 0], [0, 0]]).status, "winning");  // 2nd half still going
  assert.equal(soccer({ ...leg, home: "Stockport", away: "Bolton" }, [[0, 0], [0, 0]]).status, "lost");  // 0-0 at HT
  assert.equal(soccer({ ...leg, home: "Wimbledon", away: "Blackpool" }, [[1, 0], [0, 0]]).status, "lost");
});

test("half scores come from the summary's line scores", () => {
  const summary = { header: { competitions: [{ competitors: [
    { homeAway: "home", linescores: [{ displayValue: "1" }, { displayValue: "0" }] },
    { homeAway: "away", linescores: [{ displayValue: "0" }, { displayValue: "0" }] }] }] } };
  assert.deepEqual(T.soccerHalves(summary), [[1, 0], [0, 0]]);
});

test("goals-page bets become tracker bets, with unfed leagues marked", () => {
  const [bet] = T.goalsPageBets([{ id: "x1", date: "2026-11-14", mk: "o15", bookie: "SpreadEx", stake: 5, ret: 31.2,
    legs: [{ fx: "AFC Wimbledon v Blackpool", lg: "League One", role: "leg" },
           { fx: "Chorley v Darlington", lg: "National League North", role: "leg" }] }]);
  assert.deepEqual([bet.book, bet.kind, bet.dates], ["SpreadEx", "2-fold Over 1.5 goals", ["20261114"]]);
  assert.deepEqual(bet.legs[0], { sport: "soccer", league: "eng.3", date: "20261114", home: "AFC Wimbledon",
    away: "Blackpool", type: "goals", side: "over", line: 1.5 });
  assert.equal(bet.legs[1].type, "other");
  const r = T.evaluateBet(bet, {}, {}, leg => T.evaluateSoccerLeg(leg, T.findMatch(L1, leg.home, leg.away), null));
  assert.equal(r.status, "lost");
});

// ── Lower leagues through the Cloudflare relay ──
// LiveScore event shapes as seen on 14 Nov 2026 (Airdrieonians 2-0 Queen of the South, HT 1-0).
const LIVESCORE = { Stages: [
  { Cnm: "Scotland", Snm: "League 1", Events: [
    { Eid: "1793390", T1: [{ Nm: "Airdrieonians" }], T2: [{ Nm: "Queen of the South" }], Eps: "FT", Esd: 20261114150000,
      Tr1: "2", Tr2: "0", Trh1: "1", Trh2: "0" },
    { Eid: "2", T1: [{ Nm: "Montrose" }], T2: [{ Nm: "Alloa Athletic" }], Eps: "67'", Esd: 20261114150000,
      Tr1: "1", Tr2: "0", Trh1: "1", Trh2: "0" },
    { Eid: "3", T1: [{ Nm: "Kelty Hearts" }], T2: [{ Nm: "Cove Rangers" }], Eps: "23'", Esd: 20261114150000, Tr1: "0", Tr2: "0" }] },
  { Cnm: "England", Snm: "National League: North", Events: [
    { Eid: "4", T1: [{ Nm: "Chorley" }], T2: [{ Nm: "Darlington" }], Eps: "Postp.", Esd: 20261114150000 }] },
  { Cnm: "England", Snm: "Premier League", Events: [{ Eid: "5", T1: [{ Nm: "X" }], T2: [{ Nm: "Y" }], Eps: "FT" }] },
] };

test("the relay keeps only its leagues, in the shape the tracker reads", async () => {
  const { pathToFileURL } = require("node:url");
  const worker = await import(pathToFileURL(path.join(__dirname, "../../../relay/feeds.js")).href);
  const picked = worker.pickMatches(LIVESCORE);
  // The Premier League comes through too (as eng1) since 18 Dec, for legs that need corners per half;
  // only legs that name "ls:eng1" use it, as RELAY_LEAGUES (searched for leagueless legs) leaves it out.
  assert.deepEqual(picked.map(m => m.league), ["sco3", "sco3", "sco3", "north", "eng1"]);
  assert.ok(!Object.values(T.RELAY_LEAGUES).includes("ls:eng1"));
  assert.deepEqual(picked[0], { league: "sco3", id: "1793390", home: "Airdrieonians", away: "Queen of the South",
    status: "FT", kickoff: "20261114150000", homeGoals: 2, awayGoals: 0, homeHT: 1, awayHT: 0, homeFT90: null, awayFT90: null });

  const matches = T.parseRelay({ matches: picked });
  const [ft, live2nd, live1st, postponed] = matches;
  assert.deepEqual([ft.state, ft.final, ft.halves], ["post", true, [[1, 0], [1, 0]]]);
  assert.deepEqual([live2nd.state, live2nd.period, live2nd.halves], ["in", 2, [[1, 0], [0, 0]]]);
  assert.deepEqual([live1st.period, live1st.halves], [1, [[0, 0], [0, 0]]]);
  assert.equal(postponed.off, true);

  const gibh = leg => T.evaluateSoccerLeg(leg, T.findMatch(matches, leg.home, leg.away), T.findMatch(matches, leg.home, leg.away).halves);
  assert.equal(gibh({ type: "gibh", home: "Airdrie", away: "Queen of Sth" }).status, "won");
  assert.equal(gibh({ type: "gibh", home: "Montrose", away: "Alloa" }).status, "winning");
  assert.equal(gibh({ type: "goals", home: "Kelty Hearts", away: "Cove Rangers", side: "over", line: 1.5 }).status, "losing");
  assert.equal(gibh({ type: "goals", home: "Chorley", away: "Darlington", side: "over", line: 1.5 }).status, "void");
});

test("goals-page legs in those leagues are followed once the relay is set up", () => {
  const stored = [{ id: "z", date: "2026-11-14", mk: "o15", bookie: "SpreadEx", stake: 5, ret: 20,
    legs: [{ fx: "Airdrieonians v Queen of the South", lg: "Scottish League One" }] }];
  assert.equal(T.goalsPageBets(stored, false)[0].legs[0].type, "other");
  assert.deepEqual(T.goalsPageBets(stored, true)[0].legs[0], { sport: "soccer", league: "ls:sco3", date: "20261114",
    home: "Airdrieonians", away: "Queen of the South", type: "goals", side: "over", line: 1.5 });
});

test("an acca built in the app is followed as the bets in it, not as over 1.5s", () => {
  require("../prices.js"); require("../builder.js");
  const game = { home: "AFC Wimbledon", away: "Blackpool", lg: "League One" };
  const legs = codes => T.goalsPageBets([{ id: "b", date: "2026-11-14", mk: "build", bookie: "SpreadEx", stake: 5, ret: 120,
    legs: codes.map(bet => ({ ...game, bet, fx: "AFC Wimbledon to win (AFC Wimbledon v Blackpool)" })) }])[0];
  const bet = legs(["H", "A", "BY", "O2.5", "U3.5", "C9.5", "c9.5"]);
  assert.equal(bet.kind, "Football Accumulator");
  assert.deepEqual(bet.legs[0], { sport: "soccer", league: "eng.3", date: "20261114", home: "AFC Wimbledon", away: "Blackpool", type: "result", pick: "home" });
  assert.deepEqual(bet.legs.slice(1).map(({ type, pick, side, line, stat }) => [type, pick || side, line, stat].filter(x => x !== undefined)),
    [["result", "away"], ["btts", "yes"], ["goals", "over", 2.5], ["goals", "under", 3.5], ["match_stat", "over", 9.5, "corners"], ["match_stat", "under", 9.5, "corners"]]);
  // every bet the builder can offer is one that can be followed
  const all = globalThis.GoalsBuilder.TYPES.flatMap(t => t.bets);
  assert.ok(all.length > 8 && legs(all).legs.every(l => l.type !== "other"), all.join());
  // one logged before each pick's bet was kept says so, rather than being followed as something else
  assert.equal(legs([undefined]).legs[0].type, "other");
});

test("bookmaker short names match ESPN's full ones (1 Dec 2026 slip)", () => {
  for (const [slip, espn] of [["Sheff Wed", "Sheffield Wednesday"], ["Sheff Utd", "Sheffield United"],
    ["Inter Milan", "Internazionale"], ["Athletic Bilbao", "Athletic Club"], ["Oxford Utd", "Oxford United"]]) {
    assert.ok(T.clubScore(slip, espn) >= 0.9, `${slip} v ${espn}`);
  }
  assert.ok(T.clubScore("Inter Milan", "AC Milan") < 0.72);
  // Both Sheffield clubs on one board: the leg finds its own match, never the other.
  const board = [{ id: "a", home: { name: "Oxford United" }, away: { name: "Sheffield Wednesday" } },
                 { id: "b", home: { name: "Sheffield United" }, away: { name: "Oxford City" } }];
  assert.equal(T.findMatch(board, "Oxford Utd", "Sheff Wed").id, "a");
  assert.equal(T.findMatch(board, "Sheff Utd", "Oxford City").id, "b");
});

test("slips without a league are also looked for in the domestic cups", () => {
  for (const slug of ["esp.copa_del_rey", "ita.coppa_italia", "sco.tennents", "eng.trophy"]) {
    assert.ok(T.SEARCH_LEAGUES.includes(slug), slug);
  }
});

test("'Dep.' on a slip is Deportivo (Portugalete v Deportivo, 2 Dec 2026)", () => {
  const board = [{ id: "a", home: { name: "Portugalete" }, away: { name: "Deportivo" } },
                 { id: "b", home: { name: "Deportivo Madryn" }, away: { name: "Atlanta" } }];
  assert.equal(T.findMatch(board, "Portugalete", "Dep.La Coruna").id, "a");
  assert.equal(T.findMatch(board, "Dep. Madryn", "Atlanta").id, "b");
});

test("second tiers and ESPN's names for Rennes and Olympiacos (13 Dec 2026 slip)", () => {
  for (const slug of ["ger.2", "esp.2", "ita.2", "gre.1", "nor.1"]) assert.ok(T.SEARCH_LEAGUES.includes(slug), slug);
  assert.equal(T.SEARCH_LEAGUES[T.SEARCH_LEAGUES.length - 1], "all");   // the catch-all is searched last
  const board = [{ id: "a", home: { name: "Stade Rennais" }, away: { name: "AS Monaco" } },
                 { id: "b", home: { name: "Atromitos" }, away: { name: "Olympiacos" } },
                 { id: "c", home: { name: "VfL Bochum" }, away: { name: "1. FC Heidenheim 1846" } }];
  assert.equal(T.findMatch(board, "Rennes", "Monaco").id, "a");
  assert.equal(T.findMatch(board, "Atromitos", "Olympiakos").id, "b");
  assert.equal(T.findMatch(board, "Bochum", "Heidenheim").id, "c");
});

test("leagues ESPN lacks come through the relay as 'other' and are searched last (Cyprus, 13 Dec 2026)", () => {
  const vals = Object.values(T.RELAY_LEAGUES);
  assert.equal(vals[vals.length - 1], "ls:other");
  const boards = T.parseRelay({ matches: [{ league: "other", id: "1", home: "Anorthosis", away: "AEL Limassol",
    status: "NS", kickoff: "20261213140000", homeGoals: null, awayGoals: null }] });
  assert.equal(T.findMatch(boards, "Anorthosis", "AEL Limassol").slug, "ls:other");
});

test("local and English club names, and letters like ø (17 Dec 2026 Conference League)", () => {
  const board = [{ id: "a", home: { name: "Red Star Belgrade" }, away: { name: "Trabzonspor" } },
                 { id: "b", home: { name: "Universitatea Craiova" }, away: { name: "F.C. København" } }];
  assert.equal(T.findMatch(board, "Crvena Zvezda", "Trabzonspor").id, "a");
  assert.equal(T.findMatch(board, "Univ.Craiova", "Copenhagen").id, "b");
  assert.equal(T.findMatch(board, "Craiova", "FC Kobenhavn").id, "b");
});

test("3+ corners in each half, from LiveScore's per-half counts (18 Dec 2026 special)", () => {
  const leg = { sport: "soccer", type: "corners_half", min: 3, home: "NAC Breda", away: "Roda JC Kerkrade" };
  const m = (state, period, final = false, name = "") => ({ state, period, final, name, off: false,
    home: { name: "NAC Breda", score: 0 }, away: { name: "Roda JC Kerkrade", score: 0 } });
  assert.equal(T.evaluateSoccerLeg(leg, m("pre", 0)).status, "pending");
  assert.equal(T.evaluateSoccerLeg(leg, m("in", 1)).note, "corner count loading");
  assert.equal(T.evaluateSoccerLeg(leg, m("in", 1), null, [[1, 1], [0, 0]]).status, "losing");
  assert.equal(T.evaluateSoccerLeg(leg, m("in", 1), null, [[2, 1], [0, 0]]).status, "winning");
  assert.equal(T.evaluateSoccerLeg(leg, m("in", 1, false, "STATUS_HALFTIME"), null, [[1, 1], [0, 0]]).status, "lost");
  assert.equal(T.evaluateSoccerLeg(leg, m("in", 2), null, [[2, 2], [1, 1]]).status, "winning");
  assert.equal(T.evaluateSoccerLeg(leg, m("in", 2), null, [[2, 2], [2, 1]]).status, "won");
  assert.equal(T.evaluateSoccerLeg(leg, m("post", 2, true), null, [[3, 1], [1, 1]]).status, "lost");
  const r = T.evaluateSoccerLeg(leg, m("in", 2), null, [[2, 2], [1, 1]]);
  assert.deepEqual(r.corners, [4, 2]);
  assert.equal(need(leg, r), "1 corner");
});

test("the relay turns LiveScore's per-team, per-half stats into corners per half", async () => {
  const { halfCorners } = await import("../../../relay/feeds.js");
  // Almere City 6-2 VVV-Venlo, 11 Dec 2026: corners 2+3 and 2+0, as LiveScore sends them.
  const json = { PStat: [{ 1: { Tnb: 1, Cos: 2 }, 2: { Tnb: 1, Cos: 3 } }, { 1: { Tnb: 2, Cos: 2 }, 2: { Tnb: 2, Cos: 0 } }] };
  assert.deepEqual(halfCorners(json), [[2, 2], [3, 0]]);
  assert.deepEqual(halfCorners({ PStat: [{ 1: { Cos: 1 } }, { 1: { Cos: 0 } }] }), [[1, 0], [0, 0]]);  // 2nd half not started
  assert.equal(halfCorners({}), null);                                                               // before kick-off
});

test("one half of a match: a goal and 3+ corners in that half (18 Dec 2026 special, split by half)", () => {
  const m = (state, period, final = false, name = "") => ({ state, period, final, name, off: false,
    home: { name: "NAC Breda", score: 0 }, away: { name: "Roda JC Kerkrade", score: 0 } });
  const h1 = { sport: "soccer", type: "half_spec", half: 1, goals: 1, corners: 3 };
  const h2 = { ...h1, half: 2 };
  // 1st half in play: a goal, 2 corners so far
  let r = T.evaluateSoccerLeg(h1, m("in", 1), [[1, 0], [0, 0]], [[1, 1], [0, 0]]);
  assert.equal(r.status, "winning");
  assert.equal(need(h1, r), "1 corner");
  assert.equal(T.evaluateSoccerLeg(h2, m("in", 1), [[1, 0], [0, 0]], [[1, 1], [0, 0]]).note, "starts after half-time");
  // half-time: 1st half done with a goal and 3 corners
  assert.equal(T.evaluateSoccerLeg(h1, m("in", 1, false, "STATUS_HALFTIME"), [[1, 0], [0, 0]], [[2, 1], [0, 0]]).status, "won");
  assert.equal(T.evaluateSoccerLeg(h1, m("in", 1, false, "STATUS_HALFTIME"), [[0, 0], [0, 0]], [[2, 2], [0, 0]]).status, "lost");
  // 2nd half
  assert.equal(T.evaluateSoccerLeg(h2, m("in", 2), [[1, 0], [0, 0]], [[2, 1], [1, 0]]).status, "losing");
  assert.equal(T.evaluateSoccerLeg(h2, m("in", 2), [[1, 0], [1, 0]], [[2, 1], [2, 1]]).status, "won");
  assert.equal(T.evaluateSoccerLeg(h2, m("post", 2, true), [[1, 0], [1, 0]], [[2, 1], [1, 1]]).status, "lost");
});

test("the relay passes on only the four ESPN pages the tracker reads", async () => {
  const { pathToFileURL } = require("node:url");
  const { espnAllowed } = await import(pathToFileURL(path.join(__dirname, "../../../relay/feeds.js")).href);
  for (const ok of ["soccer/eng.3/scoreboard?dates=20261219", "soccer/uefa.europa.conf/summary?event=401912257",
    "football/nfl/scoreboard?dates=20261220", "football/nfl/summary?event=401772900", "soccer/all/scoreboard?dates=20261213"]) {
    assert.ok(espnAllowed(ok), ok);
  }
  for (const bad of ["soccer/eng.3/teams", "football/nfl/scoreboard?dates=20261220&x=1", "../../etc", "basketball/nba/scoreboard?dates=20261220",
    "soccer/eng.3/scoreboard?dates=2026121", "https://evil.example/soccer/eng.1/scoreboard?dates=20261219"]) {
    assert.ok(!espnAllowed(bad), bad);
  }
});

test("legs that need corners per half and name no league search every relay league", () => {
  for (const slug of Object.values(T.RELAY_LEAGUES)) assert.ok(T.RELAY_SLUGS.includes(slug), slug);
  for (const slug of ["ls:sco2", "ls:sco3", "ls:sco4", "ls:eng1", "ls:ned2"]) assert.ok(T.RELAY_SLUGS.includes(slug), slug);
  assert.ok(T.RELAY_SLUGS.every(s => s.startsWith("ls:")));
});

test("result and total goals: one leg, both parts must land", () => {
  const at = (hs, as, state, pick, side = "over", line = 1.5) => {
    const leg = { type: "result_goals", home: "Luton", away: "Bromley", pick, side, line };
    const m = T.parseSoccerBoard({ events: [match("x", "Luton Town", "Bromley", hs, as, state,
      state === "post" ? "STATUS_FULL_TIME" : "STATUS_SECOND_HALF")] }, "eng.3")[0];
    const r = T.evaluateSoccerLeg(leg, m);
    return [r.status, need(leg, r)];
  };
  assert.deepEqual(at(1, 0, "in", "home"), ["losing", "1 more goal"]);
  assert.deepEqual(at(1, 1, "in", "home"), ["losing", "Needs to win"]);
  assert.deepEqual(at(2, 0, "in", "home"), ["winning", "On course"]);
  assert.equal(at(0, 0, "in", "home")[1], "Win, 2 goals");
  assert.equal(at(0, 1, "in", "home")[1], "Needs to win");   // 2-1 would be over 1.5 anyway
  assert.equal(at(1, 2, "in", "away")[0], "winning");
  assert.equal(at(2, 0, "post", "home")[0], "won");
  assert.equal(at(1, 0, "post", "home")[0], "lost");    // won the match, too few goals
  assert.equal(at(2, 2, "post", "home")[0], "lost");    // enough goals, no win
  assert.equal(at(1, 0, "in", "home", "under")[0], "winning");
  assert.equal(at(1, 0, "post", "home", "under")[0], "won");
  assert.equal(at(2, 0, "in", "home", "under")[0], "lost");   // gone over: can't come back
  assert.equal(at(1, 1, "post", "draw")[0], "won");
});

test("Boxing Day slip's clubs are found under ESPN's names", () => {
  for (const [h, a, eh, ea] of [["MK Dons", "Leyton Orient", "Milton Keynes Dons", "Leyton Orient"], ["Partick", "Queens Park", "Partick Thistle", "Queen's Park"],
    ["Huddersfield", "Blackpool", "Huddersfield Town", "Blackpool"], ["Tranmere", "Accrington", "Tranmere Rovers", "Accrington Stanley"],
    ["Oldham", "York City", "Oldham Athletic", "York City"], ["Luton", "Bromley", "Luton Town", "Bromley"]]) {
    const board = T.parseSoccerBoard({ events: [match("y", eh, ea, 0, 0, "pre", "STATUS_SCHEDULED")] }, "eng.3");
    assert.ok(T.findMatch(board, h, a), h);
  }
});

// ── How My bets lays a bet out ──
const row = (status, leg = {}, extra = {}) => ({ status, leg: { sport: "soccer", type: "goals", side: "over", line: 1.5, home: "Luton", away: "Bromley", ...leg }, ...extra });
const live = (h, a, period = 2) => ({ value: h + a, match: { state: "in", period, name: "", home: { score: h }, away: { score: a } } });

test("kick-off times come from both feeds, and are left out while there isn't one", () => {
  const event = { ...match("k", "Luton Town", "Bromley", 0, 0, "pre", "STATUS_SCHEDULED"), date: "2026-12-26T15:00Z" };
  assert.equal(T.parseSoccerBoard({ events: [event] }, "eng.3")[0].kickoff, Date.UTC(2026, 11, 26, 15));
  event.competitions[0].timeValid = false;   // ESPN's "time to be confirmed"
  assert.equal(T.parseSoccerBoard({ events: [event] }, "eng.3")[0].kickoff, null);
  const relay = kickoff => T.parseRelay({ matches: [{ league: "north", id: "1", home: "A", away: "B", status: "NS", kickoff }] })[0].kickoff;
  assert.equal(relay("20261226150000"), Date.UTC(2026, 11, 26, 15));
  assert.equal(relay(""), null);
});

test("the two halves of a goal-and-corners game are one row", () => {
  const half = (home, n, status, extra) => row(status, { type: "half_spec", home, half: n, goals: 1, corners: 3 }, extra);
  const status = (a, b) => T.betRows([half("Cardiff", 2, b), half("Cardiff", 1, a)])[0].status;
  assert.equal(status("winning", "pending"), "losing");   // a goal but not the corners: still needs something
  assert.equal(status("won", "pending"), "winning");      // half-time, first half done
  assert.equal(status("won", "losing"), "losing");
  assert.equal(status("won", "won"), "won");
  assert.equal(status("lost", "pending"), "lost");
  assert.equal(status("pending", "pending"), "pending");
  assert.equal(status("void", "void"), "void");
  const rows = T.betRows([half("Cardiff", 1, "won"), half("Cardiff", 2, "losing", { ...live(1, 0), halfGoals: 0, halfCorners: 1 }), half("Celtic", 1, "won")]);
  assert.deepEqual(rows.map(r => r.parts.length), [2, 1]);
  assert.equal(T.rowNeed({ ...rows[0], match: live(1, 0).match }).text, "1 goal, 2 corners");
});

test("the count: landed for good, or on course when a leg is only safe at full time", () => {
  const over = [row("won"), row("losing", {}, live(1, 0)), row("pending"), row("void")];
  assert.deepEqual(T.betCount(over), { n: 1, of: 3, won: 1, course: false });
  assert.deepEqual(T.betSay(over, () => "17:30"), { head: "2 to go", detail: "1 needs one goal, 1 not started" });
  const wins = [row("winning", { type: "result", pick: "home" }, live(1, 0)), row("losing", { type: "result", pick: "home", home: "Derby" }, live(0, 0))];
  assert.deepEqual(T.betCount(wins), { n: 1, of: 2, won: 0, course: true });
  assert.deepEqual(T.betSay(wins, () => ""), { head: "on course", detail: "Waiting on Derby" });
});

test("a bet is named after its legs when they're all the same market", () => {
  const name = (bet, legs) => T.betName(bet, legs);
  const acca = { kind: "Football Accumulator" };
  assert.deepEqual(name(acca, Array(20).fill(row("won"))), { title: "Over 1.5 goals", fold: "20-fold", uniform: true });
  assert.equal(name(acca, [row("won"), row("won", { line: 2.5 })]).title, "Mixed football acca");
  assert.deepEqual(name({ kind: "Bet Builder" }, [{ leg: { type: "player" } }, { leg: { type: "anytime_td" } }]),
    { title: "Bet builder", fold: "2 legs", uniform: false });
});

test("rows: short of the line first, then on course; not started by kick-off", () => {
  const at = t => ({ match: { state: "pre", kickoff: t } });
  const rows = [row("won"), row("pending", { home: "late" }, at(2)), row("winning", { type: "result", pick: "home", home: "ok" }, live(1, 0)),
    row("lost"), row("losing", { home: "short" }, live(0, 0)), row("pending", { home: "early" }, at(1)), row("void"), row("unknown", { home: "lost sight" })];
  const g = T.groupRows(rows);
  assert.deepEqual(g.play.map(r => r.leg.home), ["short", "ok"]);
  assert.deepEqual(g.later.map(r => r.leg.home), ["early", "late"]);
  assert.deepEqual([g.unknown, g.lost, g.won, g.void].map(x => x.length), [1, 1, 1, 1]);
});

test("at half-time a half-by-half bet says how many games are through, not what's missing", () => {
  const part = (home, half, status, x = {}) => row(status, { type: "half_spec", home, half, goals: 1, corners: 3 }, { ...live(1, 0, 1), ...x });
  const ht = r => ({ ...r, match: { ...r.match, name: "STATUS_HALFTIME" } });
  // The engine already counts the second half from half-time, at 0 goals and 0 corners.
  const zero = { halfGoals: 0, halfCorners: 0 };
  const rows = T.betRows([ht(part("Cardiff", 1, "won")), ht(part("Cardiff", 2, "losing", zero)), part("Celtic", 1, "losing", zero), part("Celtic", 2, "pending")]);
  assert.deepEqual(rows.map(r => T.rowNeed(r)), [{ text: "1st half done", ok: true }, { text: "1 goal, 3 corners", ok: false }]);
  assert.equal(T.betSay(rows, () => "").detail, "1 of 2 through the 1st half");
});

// ── Bet builders ──
// ESPN's match summary, cut down (shape checked on Coventry v Chelsea, 27 Dec 2026).
function builderSummary() {
  const player = (name, stats, extra = {}) => ({ starter: true, subbedIn: false, subbedOut: false, athlete: { displayName: name },
    stats: Object.entries({ totalShots: 0, shotsOnTarget: 0, foulsCommitted: 0, foulsSuffered: 0, totalGoals: 0, goalAssists: 0, ...stats }).map(([k, value]) => ({ name: k, value })), ...extra });
  const team = (homeAway, corners, yellows) => ({ homeAway, statistics: [{ name: "wonCorners", displayValue: String(corners) }, { name: "yellowCards", displayValue: String(yellows) }, { name: "redCards", displayValue: "0" }] });
  const off = by => ({ subbedOut: true, subbedOutFor: { athlete: { displayName: by } } });
  return { boxscore: { teams: [team("home", 5, 1), team("away", 1, 0)] }, rosters: [{ homeAway: "home", roster: [
    player("João Pedro", { totalShots: 4, shotsOnTarget: 2, goalAssists: 1 }),
    player("Victor Torp", { foulsCommitted: 1 }, off("Caleb Yirenkyi")),
    player("Caleb Yirenkyi", {}, { starter: false, subbedIn: true, ...off("Third Man") }),
    player("Third Man", { foulsCommitted: 1 }, { starter: false, subbedIn: true }),
    player("Bench Warmer", {}, { starter: false })] }] };
}
const builderMatch = (extra = {}) => ({ id: "1", slug: "eng.1", state: "in", period: 2, name: "", final: false, home: { name: "Coventry", score: 1 }, away: { name: "Chelsea", score: 0 }, ...extra });
const builder = (leg, extra, summary = builderSummary()) => T.evaluateSoccerLeg({ sport: "soccer", side: "over", line: 0.5, home: "Coventry", away: "Chelsea", ...leg },
  builderMatch(extra), null, null, summary && T.soccerStats(summary));
const done = { state: "post", final: true };

test("bet builder: player stats, accents and all", () => {
  const p = (player, stat, line = 0.5, extra = {}) => builder({ type: "player_stat", player, stat, line }, extra);
  assert.deepEqual([p("Joao Pedro", "sot").status, p("Joao Pedro", "sot").value], ["won", 2]);
  assert.equal(p("Joao Pedro", "score_assist").status, "won");
  assert.equal(p("Joao Pedro", "fouls").status, "losing");
  assert.equal(p("Joao Pedro", "fouls", 0.5, done).status, "lost");
  assert.equal(p("Someone Else", "shots").note, "not in the squad");
  assert.equal(p("Bench Warmer", "shots").note, "on the bench");
  assert.equal(p("Bench Warmer", "shots", 0.5, done).status, "void");
  assert.equal(need({ type: "player_stat", stat: "shots", side: "over", line: 5.5 }, p("Joao Pedro", "shots", 5.5)), "2 more shots");
});

test("Sub On Play On carries the bet to the replacement, and the next one; without it the leg is over", () => {
  const torp = sub => builder({ type: "player_stat", player: "Victor Torp", stat: "fouls", line: 1.5, sub });
  assert.deepEqual([torp(true).status, torp(true).value, torp(true).sub], ["won", 2, "Third Man"]);
  assert.deepEqual([torp(false).status, torp(false).value], ["lost", 1]);
});

test("bet builder: match corners and both teams carded", () => {
  const corners = (line, extra) => builder({ type: "match_stat", stat: "corners", line }, extra);
  assert.equal(corners(5.5).status, "won");
  assert.equal(corners(6).status, "losing");
  assert.deepEqual([corners(6, done).status, corners(6, done).note], ["lost", "exactly 6"]);
  const cards = builder({ type: "both_carded" });
  assert.equal(cards.status, "losing");
  assert.equal(need({ type: "both_carded", home: "Coventry", away: "Chelsea" }, cards), "Chelsea card");
});

test("a league whose stats are all zeros is never settled on them (National League, 26 Dec 2026)", () => {
  const empty = builderSummary();
  for (const p of empty.rosters[0].roster) for (const s of p.stats) s.value = 0;
  const leg = { type: "player_stat", player: "Joao Pedro", stat: "shots" };
  assert.deepEqual([builder(leg, done, empty).status, builder(leg, done, empty).note], ["unknown", "no player stats here"]);
  assert.equal(builder(leg, { period: 1 }, empty).status, "losing");   // early on, 0 is just 0
  assert.equal(builder(leg, { slug: "ls:north" }, null).status, "unknown");
});

test("a bet builder's score is shown once", () => {
  const leg = home => ({ leg: { sport: "soccer", date: "20261227", home, away: "x" } });
  assert.equal(T.oneMatch([leg("a"), leg("a")]), true);
  assert.equal(T.oneMatch([leg("a"), leg("b")]), false);
  assert.equal(T.oneMatch([leg("a")]), false);
  const other = label => ({ leg: { type: "other", label } });
  assert.equal(T.oneMatch([other("Leeds v Hull · 2+ tackles"), { leg: { type: "goals", home: "Leeds", away: "Hull" } }]), true);
  assert.equal(T.oneMatch([other("Leeds v Fulham · 2+ tackles"), { leg: { type: "goals", home: "Leeds", away: "Hull" } }]), false);
  assert.equal(T.oneMatch([other("Special"), other("Special")]), false);
});

test("a cup tie settles on 90 minutes as soon as extra time starts, not at the end of it", () => {
  // 1-1 after 90 minutes, 2-1 in extra time (West Ham v QPR, FA Cup, 11 Jan 2026).
  const match = { id: "1", slug: "eng.fa", home: { score: 2 }, away: { score: 1 }, state: "in", final: false, off: false, name: "STATUS_FIRST_HALF_EXTRA_TIME", period: 3 };
  const halves = T.soccerHalves({ header: { competitions: [{ competitors: [{ homeAway: "home", linescores: ["1", "0", "1"].map(displayValue => ({ displayValue })) },
    { homeAway: "away", linescores: ["0", "1", "0"].map(displayValue => ({ displayValue })) }] }] } });
  const status = leg => T.evaluateSoccerLeg({ sport: "soccer", home: "West Ham", away: "QPR", ...leg }, match, halves).status;
  assert.ok(T.soccerLegNeedsSummary({ type: "goals" }, match));
  assert.deepEqual([status({ type: "result", pick: "home" }), status({ type: "result", pick: "draw" }), status({ type: "goals", side: "over", line: 2.5 }), status({ type: "goals", side: "under", line: 2.5 }),
    status({ type: "btts", side: "yes" }), status({ type: "gibh" })], ["lost", "won", "lost", "won", "won", "won"]);
  assert.equal(T.evaluateSoccerLeg({ type: "goals", side: "over", line: 2.5 }, match, null).status, "unknown");
  assert.equal(status({ type: "player_stat", player: "X", stat: "sot", side: "over", line: 0.5 }), "unknown");
  assert.equal(T.evaluateSoccerLeg({ type: "goals", side: "over", line: 2.5 }, { ...match, period: 2, name: "STATUS_SECOND_HALF" }, halves).status, "won");
  const [relay] = T.parseRelay({ matches: [{ id: 1, league: "other", home: "A", away: "B", status: "ET", homeGoals: 2, awayGoals: 1, homeFT90: 1, awayFT90: 1, homeHT: 1, awayHT: 0 }] });
  assert.deepEqual([relay.period, relay.halves], [2, [[1, 0], [0, 1]]]);
  // LiveScore sends a "90-minute score" for every match, so having one doesn't mean the first half is over.
  const [early] = T.parseRelay({ matches: [{ id: 2, league: "eng3", home: "A", away: "B", status: "23'", homeGoals: 1, awayGoals: 0, homeFT90: 1, awayFT90: 0, homeHT: null, awayHT: null }] });
  assert.deepEqual([early.period, early.state, early.halves], [1, "in", [[1, 0], [0, 0]]]);
});

test("a game whose clock isn't running has its minute worked out from kick-off (AFC Totton and Braintree, 28 Dec 2026)", () => {
  const look = (after, status, clocks) => T.parseRelay({ matches: [{ id: "1824202", league: "south", home: "AFC Totton", away: "Farnborough", kickoff: "20261228150000",
    status, homeGoals: 0, awayGoals: 0, homeHT: 0, awayHT: 0, homeFT90: null, awayFT90: null }] }, Date.UTC(2026, 11, 28, 15, 0, after * 60), clocks)[0];
  assert.deepEqual([1, 5, 6, 45, 50, 63, 64, 80, 108, 125].map(m => look(m, "1'").guess), [null, null, 6, 45, 45, 45, 46, 62, 90, 90]);
  assert.deepEqual([look(13, "9'").guess, look(16, "9'").guess], [null, 16]);        // stuck on the minute of a goal
  assert.deepEqual([look(65, "HT").guess, look(74, "HT").guess], [null, 56]);        // a long half time, then one that never ended
  assert.deepEqual([look(47, "45+2'").guess, look(112, "90+3'").guess], [null, null]);
  assert.deepEqual(["15:00", "NS", "FT", "Postp."].map(s => look(30, s).guess), [null, null, null, null]);
  // Eight minutes late starting: right as soon as the page has seen the clock tick, and for as long as it does.
  const clocks = {};
  assert.deepEqual([[20, "12'"], [20.4, "12'"], [21, "13'"], [22, "14'"], [24, "16'"]].map(([m, s]) => look(m, s, clocks).guess), [20, 20, null, null, null]);
  assert.equal(look(28, "16'", clocks).guess, 28);                                   // and it can stop
  // A goal moves a stopped clock, but that isn't ticking.
  const stopped = {}; look(20, "1'", stopped);
  assert.equal(look(30, "22'", stopped).guess, 30);
  // Only the clock is worked out: which half it's in, and so the half-by-half legs, still go by the feed.
  assert.deepEqual([look(80, "1'").period, look(80, "1'").halves], [1, [[0, 0], [0, 0]]]);
});

test("a goal shows as soon as ESPN or LiveScore has it (Yeovil at Woking, 28 Dec 2026: ESPN was 4 minutes late)", () => {
  const espn = (h, a, more = {}) => [{ id: "9", slug: "eng.5", state: "in", final: false, off: false, period: 2, name: "STATUS_SECOND_HALF", detail: "81'", reds: [0, 0],
    home: { id: "1", name: "Woking", score: h }, away: { id: "2", name: "Yeovil Town", score: a }, ...more }];
  const live = (h, a, status = "81'", more = {}) => T.parseRelay({ matches: [{ id: 5, league: "eng5", home: "Woking", away: "Yeovil Town", status, homeGoals: h, awayGoals: a,
    homeHT: 0, awayHT: 0, homeFT90: h, awayFT90: a, ...more }] });
  const shown = (e, l, seen) => { const [m] = T.fresher(e, l, seen); return `${m.home.score}-${m.away.score} ${m.detail}`; };
  assert.equal(shown(espn(1, 0), live(1, 1)), "1-1 81'");
  assert.equal(shown(espn(1, 1), live(1, 0)), "1-1 81'");                 // ESPN first
  assert.equal(shown(espn(1, 0), []), "1-0 81'");                         // LiveScore down, or without this game
  // Ruled out: LiveScore takes it back, and ESPN's late copy of it isn't believed. A real goal ESPN has first still is.
  const seen = {};
  assert.deepEqual([[[1, 0], [1, 1]], [[1, 0], [1, 0]], [[1, 1], [1, 0]], [[1, 0], [1, 0]], [[2, 0], [1, 0]]].map(([e, l]) => shown(espn(...e), live(...l), seen)),
    ["1-1 81'", "1-0 81'", "1-0 81'", "1-0 81'", "2-0 81'"]);
  // It can also be first with the kick-off, half time and the final whistle, but never takes a match backwards.
  const at = (e, l) => { const [m] = T.fresher(e, l); return [m.state, m.final, m.period, m.detail]; };
  assert.deepEqual(at(espn(0, 0, { state: "pre", period: 0, name: "", detail: "Sat 3pm" }), live(0, 0, "2'")), ["in", false, 1, "2'"]);
  assert.deepEqual(at(espn(1, 1, { period: 1, detail: "45'+2'" }), live(1, 1, "HT")), ["in", false, 1, "HT"]);
  assert.deepEqual(at(espn(1, 1), live(1, 1, "FT")), ["post", true, 2, "FT"]);
  assert.deepEqual(at(espn(1, 1, { state: "post", final: true, detail: "FT" }), live(1, 1, "88'")), ["post", true, 2, "FT"]);
  // Which half its goals came in is LiveScore's to say, unless its clock is behind ESPN's.
  assert.deepEqual(T.fresher(espn(1, 0), live(1, 1))[0].halves, [[0, 0], [1, 1]]);
  assert.equal(T.fresher(espn(1, 0), live(1, 1, "1'"))[0].halves, undefined);
  assert.equal(T.fresher(espn(1, 0), live(0, 0))[0].halves, undefined);
});

test("a pick that lands while its game is still going counts once, not twice", () => {
  const match = { state: "in", period: 2, name: "STATUS_SECOND_HALF", home: { score: 2 }, away: { score: 1 } };
  const base = { sport: "soccer", date: "20261229", home: "Reading", away: "Peterboro" };
  const rows = [{ status: "won", value: 3, match, leg: { ...base, type: "goals", side: "over", line: 2.5 } },
    { status: "won", value: 2, match, leg: { ...base, type: "btts", side: "yes" } },
    { status: "live", ahead: true, value: 1, match, leg: { ...base, type: "result", pick: "home" } }];
  const c = T.betCount(rows);
  assert.ok(c.course && c.n <= c.of, JSON.stringify(c));
  assert.deepEqual([c.n, c.of, c.won], [2 + (T.rowNeed(rows[2]).ok ? 1 : 0), 3, 2]);
});

test("a game whose scores haven't come yet is loading, not one to check by hand", () => {
  const leg = home => ({ type: "goals", home, away: "Away", date: "20261229", over: 1.5 });
  const late = { leg: leg("Forest Green"), status: "unknown", late: true, note: "Not loaded yet" };
  const lost = { leg: leg("Nowhere"), status: "unknown", note: "match not found on the live feed" };
  assert.equal(T.betSay([late], () => "").detail, "1 still loading");
  assert.equal(T.betSay([late, lost], () => "").detail, "1 still loading, 1 to check yourself");
});

test("a player with no stats when it's over is left to check, not marked won or lost", () => {
  const games = T.parseScoreboard(SB), box = { "1": { "josh allen": { name: "Josh Allen", cats: { rushing: { rushingYards: "0" } } } }, "2": {} };
  const over = { type: "player", game: "KC@ATL", player: "Nobody Here", stat: "receptions", side: "over", line: 2.5 };
  const leg = l => T.evaluateLeg(l, games, box);
  for (const l of [over, { ...over, side: "under" }, { type: "anytime_td", game: "KC@ATL", player: "Nobody Here" }]) {
    const r = leg(l);
    assert.deepEqual([r.status, r.check], ["unknown", true]);
    assert.match(r.note, /void if he didn't play/);
  }
  assert.equal(leg({ ...over, player: "Josh Allen" }).status, "lost");    // he played, without catching one
  const won = { type: "moneyline", game: "KC@ATL", team: "KC" };
  assert.equal(T.evaluateBet({ legs: [won, over] }, games, box).status, "check");
  assert.equal(T.evaluateBet({ legs: [{ ...won, team: "ATL" }, over] }, games, box).status, "lost");
});

test("a match stopped part-way may carry on, and isn't void", () => {
  const HOUR = 3600e3, start = Date.UTC(2026, 11, 28, 15), over15 = { sport: "soccer", type: "goals", side: "over", line: 1.5 };
  const relay = (status, now, home = 1, away = 0) => T.parseRelay({ matches: [{ id: 1, league: "north", home: "A", away: "B", homeGoals: home, awayGoals: away, homeHT: 1, awayHT: 0, status, kickoff: "20261228150000" }] }, now)[0];
  const espn = now => T.parseSoccerBoard({ events: [{ id: "9", date: "2026-12-28T15:00Z", status: { period: 1, type: { name: "STATUS_SUSPENDED", state: "post", completed: false } },
    competitions: [{ competitors: [{ homeAway: "home", score: "1", team: { displayName: "A" } }, { homeAway: "away", score: "0", team: { displayName: "B" } }] }] }] }, "eng.3", now)[0];
  for (const m of [relay("Int.", start + 2 * HOUR), relay("Susp.", start + 2 * HOUR), espn(start + 2 * HOUR)]) {
    assert.deepEqual([m.state, m.final, m.off, m.detail], ["in", false, false, "On hold"]);
    assert.equal(T.evaluateSoccerLeg(over15, m).status, "losing");
  }
  for (const m of [relay("Int.", start + 30 * HOUR), espn(start + 30 * HOUR)]) {   // the next day: called off for good
    assert.deepEqual([m.state, m.final], ["post", false]);
    const r = T.evaluateSoccerLeg(over15, m);
    assert.deepEqual([r.status, r.check], ["unknown", true]);
    assert.equal(T.evaluateBet({ legs: [over15] }, {}, {}, () => r).status, "check");
  }
  assert.equal(T.evaluateSoccerLeg(over15, relay("Int.", start + 30 * HOUR, 2, 1)).status, "won");   // already decided
  assert.equal(T.evaluateSoccerLeg(over15, relay("Postp.", start)).status, "void");
  assert.equal(T.evaluateSoccerLeg(over15, relay("Aband.", start)).status, "void");
  const [back] = T.fresher([espn(start + 30 * HOUR)], [relay("FT", start + 30 * HOUR, 1, 1)]);      // ESPN never caught up
  assert.deepEqual([back.final, !!back.stopped], [true, false]);
});

test("a logged pick keeps its price", () => {
  const [bet] = T.goalsPageBets([{ id: "x", date: "2026-12-29", mk: "o15", stake: 5, ret: 80, paid: true, legs: [{ fx: "A v B", lg: "League One", price: 1.125 }, { fx: "C v D", lg: "League One" }] }]);
  assert.deepEqual([bet.legs[0].price, "price" in bet.legs[1], bet.paid], [1.125, false, true]);
});

test("the pinned bet comes first and the rest keep their order", () => {
  const results = ["a", "b", "c"].map(id => ({ bet: { id } })), ids = pin => T.pinFirst(results, pin).map(r => r.bet.id).join("");
  assert.deepEqual([ids("c"), ids("a"), ids(null), ids("settled")], ["cab", "abc", "abc", "abc"]);
});
