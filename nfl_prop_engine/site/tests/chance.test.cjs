const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const load = f => { const m = { exports: {} }; new Function("module", fs.readFileSync(path.join(__dirname, "..", f), "utf8"))(m); return m.exports; };
const C = load("chance.js"), T = load("tracker-core.js");

const near = (got, want, by = 0.01) => assert.ok(Math.abs(got - want) <= by, `${got} is not within ${by} of ${want}`);
const goals = (line = 1.5, side = "over") => ({ sport: "soccer", type: "goals", side, line });
const result = pick => ({ sport: "soccer", type: "result", pick });
let id = 0;
const match = (h, a, detail, o = {}) => ({ id: `m${++id}`, slug: "eng.1", home: { name: "A", score: h }, away: { name: "B", score: a }, state: detail ? "in" : "pre",
  name: detail === "HT" ? "STATUS_HALFTIME" : "", period: detail && detail !== "HT" && parseInt(detail, 10) > 45 ? 2 : 1, detail, reds: [0, 0], ...o });
const row = (leg, m, status = "losing", o = {}) => ({ leg, match: m, status, ...o });
const usual = () => [1.52, 1.24];
const chance = (leg, m, status, o) => C.ofBet([row(leg, m, status, o)], usual).now;

test("every way a match can finish adds up to one, with the goals expected of it", () => {
  for (const xg of [[1.52, 1.24], [2.6, 0.7], [0.5, 0.5]]) {
    const ends = C.finishes(xg, C.START);
    near(ends.reduce((s, e) => s + e.p, 0), 1, 1e-9);
    near(ends.reduce((s, e) => s + e.p * (e.h + e.a), 0) / (xg[0] + xg[1]), 1, 0.025);
  }
});

// What happened in 4,370 matches (Aug 2025 - Dec 2026) the numbers in chance.js weren't fitted to: over 1.5
// goals came in from 0-0 at half-time and so on. An average match should be close to those.
test("an average match is near what really happens", () => {
  near(chance(goals(), match(0, 0, "")), 0.77, 0.03);
  near(chance(goals(), match(1, 0, "HT")), 0.80, 0.03);
  near(chance(goals(), match(0, 0, "HT")), 0.44, 0.03);
  near(chance(result("home"), match(0, 0, "")), 0.43, 0.03);
  near(chance(result("draw"), match(0, 0, "")), 0.26, 0.03);
});

test("it falls as time runs out, and a late goal is still possible in stoppage time", () => {
  const at = ["10'", "30'", "45'+1'", "HT", "60'", "80'", "90'", "90'+3'", "90'+9'"].map(d => chance(goals(), match(1, 0, d)));
  at.slice(1).forEach((p, i) => assert.ok(p < at[i], `${p} after ${at[i]}`));
  assert.ok(at.at(-1) > 0 && at.at(-1) < 0.05);
  assert.ok(chance(result("home"), match(1, 0, "88'")) > 0.85);
});

test("the clock is read the way ESPN and LiveScore write it", () => {
  assert.equal(C.place(match(0, 0, "HT")), 48);
  assert.equal(C.place(match(0, 0, "45'+2'")), C.place(match(0, 0, "45+2'")));
  assert.equal(C.place(match(0, 0, "90'+4'")), C.place(match(0, 0, "90+4'")));
  assert.ok(C.place(match(0, 0, "45'+2'")) < 48 && C.place(match(0, 0, "46'")) > 48);
  assert.equal(C.place(match(0, 0, "")), 0);
  for (const m of [1, 30, 45, 46, 60, 90]) assert.equal(C.place({ ...match(0, 0, "1'"), guess: m }), C.place(match(0, 0, `${m}'`)));
});

test("a red card hurts that side and helps the other", () => {
  const even = chance(result("home"), match(0, 0, "30'"));
  assert.ok(chance(result("home"), match(0, 0, "30'", { reds: [1, 0] })) < even - 0.1);
  assert.ok(chance(result("home"), match(0, 0, "30'", { reds: [0, 1] })) > even + 0.1);
  near(chance(result("home"), match(0, 0, "30'", { reds: [1, 1] })), even, 1e-9);
});

test("the odds before kick-off give back their own chances", () => {
  const odds = { over: 1.571, under: 2.25, line: 2.5, home: 5, draw: 4.5, away: 1.541 }, xg = C.fromOdds(odds), ends = C.finishes(xg, C.START);
  near(C.winning([goals(2.5)], ends), (1 / 1.571) / (1 / 1.571 + 1 / 2.25), 0.02);
  near(C.winning([result("away")], ends) - C.winning([result("home")], ends), (1 / 1.541 - 1 / 5) / (1 / 5 + 1 / 4.5 + 1 / 1.541), 0.02);
  assert.equal(C.fromOdds({ ...odds, draw: null }), null);
  assert.equal(C.fromOdds(null), null);
  assert.ok(C.fromOdds({ ...odds, line: 3, over: 2, under: 1.8 }).every(x => x > 0));   // a whole-number line
});

test("without them, the leg's price on the slip does, less the bookmaker's margin", () => {
  for (const leg of [goals(), goals(2.5, "under"), result("home"), result("away"), { sport: "soccer", type: "btts", side: "yes" }, { sport: "soccer", type: "gibh" },
    { sport: "soccer", type: "result_goals", pick: "home", side: "over", line: 1.5 }]) near(C.winning([leg], C.finishes(C.fromPrice(leg, 1.8), C.START)), 0.95 / 1.8, 0.005);
  assert.equal(C.fromPrice(goals(), null), null);
  assert.equal(C.fromPrice(result("draw"), 3.4), null);   // says nothing about which side is better
});

test("an acca multiplies its matches, counts landed legs as done and leaves out void ones", () => {
  const a = row(goals(), match(1, 0, "HT")), b = row(goals(), match(0, 0, "HT")), won = row(goals(), match(2, 1, "HT"), "won"), off = row(goals(), match(0, 0, ""), "void");
  const bet = C.ofBet([a, won, b, off], usual), [one, two] = [a, b].map(r => C.ofBet([r], usual).now);
  near(bet.now, one * two, 1e-9);
  near(bet.start, chance(goals(), match(0, 0, "")) ** 3, 1e-9);
  assert.deepEqual(bet.legs.map(l => l.row), [b, a]);   // the least likely first
  assert.equal(bet.rough, 0);
  assert.equal(C.ofBet([a, won, b], () => null).rough, 2);
});

test("two legs on one match are judged on the same scores, not multiplied", () => {
  const m = match(0, 0, ""), btts = row({ sport: "soccer", type: "btts", side: "yes" }, m), over = row(goals(), m), win = row(result("home"), m);
  near(C.ofBet([btts, over], usual).now, C.ofBet([btts], usual).now, 1e-9);   // both scoring is always two goals
  near(C.ofBet([win, over], usual).now, chance({ sport: "soccer", type: "result_goals", pick: "home", side: "over", line: 1.5 }, m), 1e-9);
});

test("goal in both halves needs one in each", () => {
  const leg = { sport: "soccer", type: "gibh" };
  near(chance(leg, match(1, 0, "HT"), "winning", { halves: [1, 0] }), 0.80, 0.03);
  assert.ok(chance(leg, match(1, 0, "20'"), "winning", { halves: [1, 0] }) < chance(leg, match(1, 0, "HT"), "winning", { halves: [1, 0] }) + 0.01);
  assert.ok(chance(leg, match(0, 0, "40'"), "losing", { halves: [0, 0] }) < 0.25);
});

test("no figure for a bet that's settled, or has a leg that doesn't go by goals or can't be followed", () => {
  const ok = row(goals(), match(1, 0, "HT"));
  assert.equal(C.ofBet([ok, row({ sport: "soccer", type: "player_stat" }, match(0, 0, "HT"))], usual), null);
  assert.equal(C.ofBet([ok, { leg: goals(), status: "unknown" }], usual), null);
  assert.equal(C.ofBet([ok, row(goals(), match(1, 0, "90'"), "lost")], usual), null);
  assert.equal(C.ofBet([row(goals(), match(2, 0, "60'"), "won")], usual), null);
  assert.equal(C.ofBet([{ leg: { type: "player", game: "SF@KC" }, status: "losing" }], usual), null);
  // A landed leg of another kind doesn't stop it, but the chance at kick-off isn't known.
  assert.equal(C.ofBet([ok, row({ sport: "soccer", type: "player_stat" }, match(0, 0, "HT"), "won")], usual).start, null);
});

test("ESPN's odds are read from its scoreboard and from a match's own page, and its red cards counted", () => {
  const side = odds => ({ open: { odds: "+999" }, close: { odds } });
  const board = [{ overUnder: 2.5, total: { over: { close: { line: "o2.5", odds: "-175" } }, under: { close: { line: "u2.5", odds: "+125" } } },
    moneyline: { home: side("+400"), away: side("-185"), draw: side("EVEN") } }];
  const want = { over: 1.571, under: 2.25, line: 2.5, home: 5, draw: 2, away: 1.541 };
  assert.deepEqual(T.matchOdds(board), want);
  assert.deepEqual(T.matchOdds([{ overUnder: 2.5, overOdds: -175, underOdds: 125, homeTeamOdds: { moneyLine: 400 }, awayTeamOdds: { moneyLine: -185 }, drawOdds: { moneyLine: 100 } }]), want);
  for (const none of [undefined, [], [null], [{ overUnder: 2.5 }]]) assert.equal(T.matchOdds(none), null);
  const event = (state, details) => ({ events: [{ id: "1", status: { type: { state } }, competitions: [{ odds: board, details,
    competitors: [{ homeAway: "home", score: "0", team: { id: "7", displayName: "A" } }, { homeAway: "away", score: "0", team: { id: "8", displayName: "B" } }] }] }] });
  const [before] = T.parseSoccerBoard(event("pre"), "eng.1"), [during] = T.parseSoccerBoard(event("in", [{ redCard: true, team: { id: "8" } }, { redCard: false, team: { id: "7" } }]), "eng.1");
  assert.deepEqual([before.odds, before.reds], [want, [0, 0]]);
  assert.deepEqual([during.odds, during.reds], [null, [0, 1]]);   // never prices from during the match
});
