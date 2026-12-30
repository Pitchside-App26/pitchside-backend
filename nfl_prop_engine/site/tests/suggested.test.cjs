const test = require("node:test");
const assert = require("node:assert/strict");
require("../prices.js");
require("../builder.js");
require("../tracker-core.js");
require("../suggested.js");
const S = globalThis.Suggested;

const HOUR = 36e5, start = Date.parse("2026-12-30T15:00Z");
const q = (home, bet, price, chance) => ({ game: { home, away: `${home} away`, league: "League One" }, bet, price, chance, start });
const two = () => { const all = {}; S.note(all, "2026-12-30", [q("Reading", "H", "1/2", 0.62), q("Exeter", "O2.5", "1/1", 0.48)]); return all; };

test("only the day's first acca is written down", () => {
  const all = two();
  assert.equal(S.note(all, "2026-12-30", [q("Bolton", "H", "2/1", 0.3)]), false);
  assert.equal(S.note(all, "2026-12-31", []), false);
  assert.deepEqual(all["2026-12-30"].picks.map(p => [p.home, p.bet, p.price, p.chance, p.start]), [["Reading", "H", "1/2", 0.62, start], ["Exeter", "O2.5", "1/1", 0.48, start]]);
});

test("its picks are looked up once their games should be over, and marked once", () => {
  const all = two();
  assert.equal(S.due(all, start + HOUR).length, 0);
  const [{ date, bet }] = S.due(all, start + 3 * HOUR);
  assert.equal(date, "2026-12-30");
  assert.deepEqual(bet.legs.map(l => [l.type, l.home, l.league, l.date, l.pick || l.side]), [["result", "Reading", "eng.3", "20261230", "home"], ["goals", "Exeter", "eng.3", "20261230", "over"]]);
  const entry = all[date];
  assert.equal(S.mark(entry, [{ status: "winning" }, { status: "unknown" }], start + 3 * HOUR, true), false);
  assert.equal(S.mark(entry, [{ status: "won" }, { status: "unknown" }], start + 3 * HOUR, true), true);
  assert.equal(S.mark(entry, [{ status: "lost" }, { status: "lost" }], start + 3 * HOUR, true), true);
  assert.deepEqual(entry.picks.map(p => p.result), ["won", "lost"]);
  assert.equal(S.due(all, start + 9 * HOUR).length, 0);
});

test("a score that never comes is given up on, but not while the feed is down", () => {
  const entry = two()["2026-12-30"];
  assert.equal(S.mark(entry, [], start + 100 * HOUR, false), false);
  assert.equal(S.mark(entry, [], start + 100 * HOUR, true), true);
  assert.deepEqual(entry.picks.map(p => p.result), ["unknown", "unknown"]);
  assert.equal(S.summary({ d: entry }).of, 0);
});

test("the count so far beside what the prices said and what breaks even", () => {
  const all = two(), entry = all["2026-12-30"];
  S.mark(entry, [{ status: "won" }, { status: "lost" }], start + 3 * HOUR, true);
  let s = S.summary(all);                                       // 1.5 x 2 = 3, no boost on two
  assert.deepEqual([s.landed, s.of, s.accas, s.won, s.back], [1, 2, 1, 0, 0]);
  assert.ok(Math.abs(s.expected - 1.1) < 1e-9 && Math.abs(s.even - 2 / Math.sqrt(3)) < 1e-9);
  assert.deepEqual(s.days[0].lost, ["Exeter v Exeter away"]);
  entry.picks[1].result = "void";                               // it lands at the other pick's price
  s = S.summary(all);
  assert.deepEqual([s.landed, s.of, s.won, s.back], [1, 1, 1, 1.5]);
  entry.picks[1].result = undefined;                            // still to come: not counted as an acca yet
  assert.deepEqual([S.summary(all).accas, S.summary(all).days[0].status], [0, "open"]);
});

test("it only judges the picks once there are enough", () => {
  assert.match(S.verdict({ of: 12, landed: 2, expected: 7, luck: 3 }), /Too few/);
  assert.match(S.verdict({ of: 60, landed: 34, expected: 36, luck: 7.6 }), /about what/);
  assert.match(S.verdict({ of: 60, landed: 27, expected: 36, luck: 7.6 }), /aren't working/);
  assert.match(S.verdict({ of: 60, landed: 45, expected: 36, luck: 7.6 }), /well ahead/);
});
