const test = require("node:test");
const assert = require("node:assert/strict");
require("../tracker-core.js");
require("../history.js");
const H = globalThis.BetHistory;

const match = { state: "post", final: true };
const row = (status, extra = {}) => ({ status, leg: { sport: "soccer", type: "goals", side: "over", line: 1.5, home: "Reading", away: "Peterboro" }, match, ...extra });
const result = (id, status, rows, day = "20261228") => ({ bet: { id, book: "SpreadEx", dates: [day] }, status, rows, name: { title: "Over 1.5 goals", fold: `${rows.length}-fold` } });

test("a bet is written down once it's settled, and again if the count changes", () => {
  const kept = {};
  assert.equal(H.record(kept, [result("a", "live", [row("won"), row("live")])]), false);
  assert.deepEqual(kept, {});
  assert.equal(H.record(kept, [result("a", "lost", [row("won"), row("lost")])]), true);
  assert.deepEqual(kept.a, { status: "lost", won: 1, of: 2, title: "Over 1.5 goals", fold: "2-fold", book: "SpreadEx", day: "20261228", why: "Lost on Reading v Peterboro" });
  assert.equal(H.record(kept, [result("a", "lost", [row("won"), row("lost")])]), false);
});

test("a result isn't lost because the scores went missing, only if the bet turns out not to be settled", () => {
  const kept = {};
  H.record(kept, [result("a", "won", [row("won")])]);
  H.record(kept, [result("a", "pending", [row("pending", { match: null })])]);      // ESPN has dropped the game
  assert.equal(kept.a.status, "won");
  H.record(kept, [result("a", "live", [row("live")])], false);                       // something failed to load
  assert.equal(kept.a.status, "won");
  H.record(kept, [result("a", "live", [row("live")])]);                              // a goal ruled out
  assert.equal(kept.a, undefined);
});

test("a result marked by hand stays as it was marked", () => {
  const kept = { a: { status: "won", byHand: true, day: "20261219" } };
  assert.equal(H.record(kept, [result("a", "lost", [row("lost")])]), false);
  assert.equal(kept.a.status, "won");
});

test("what a bet made needs its stake, and a winner's return", () => {
  assert.equal(H.made({ status: "lost" }, { stake: 5, ret: 100 }), -5);
  assert.equal(H.made({ status: "won" }, { stake: 5, ret: 100 }), 95);
  assert.equal(H.made({ status: "won" }, { stake: 5, ret: null }), null);
  assert.equal(H.made({ status: "lost" }, null), null);
});

test("months, newest first, with bets that have no stake counted but left out of the money", () => {
  const e = (status, day) => ({ status, day });
  const kept = { a: e("lost", "20261228"), b: e("won", "20261226"), c: e("lost", "20261219"), d: e("lost", "20270102") };
  const money = { a: { stake: 5, ret: 100 }, b: { stake: 5, ret: 31.5 }, d: { stake: 2, ret: null } };
  const m = H.months(kept, id => money[id] || null);
  assert.deepEqual(m.map(x => x.month), ["202701", "202612"]);
  assert.deepEqual(m[1].bets.map(b => b.id), ["a", "b", "c"]);
  assert.deepEqual([m[1].won, m[1].of, m[1].staked, m[1].profit, m[1].back, m[1].unknown], [1, 3, 10, 21.5, 31.5, 1]);
  assert.deepEqual([m[0].profit, m[0].back], [-2, 0]);
});

test("a winner with a void pick pays less than its slip said", () => {
  const legs = [2, 1.5, 1.4], priced = (status, price) => row(status, { leg: { sport: "soccer", type: "goals", side: "over", line: 1.5, home: "A", away: "B", price } });
  const kept = {};
  H.record(kept, [result("a", "won", [priced("won", 2), priced("void", 1.5), priced("won", 1.4)])]);
  assert.deepEqual([kept.a.void.n, kept.a.of, kept.a.void.off], [1, 2, 1.5]);
  const full = 10 * legs.reduce((a, b) => a * b, 1);
  assert.equal(H.paid(kept.a, { stake: 10, ret: full }), 28);           // 10 at 2 x 1.4
  assert.equal(H.made(kept.a, { stake: 10, ret: full }), 18);
  assert.equal(H.made(kept.a, { stake: 10, ret: 50 }), null);           // boosted, so it can't be worked out
  assert.equal(H.made(kept.a, { stake: 10, ret: 33.5, paid: true }), 23.5);   // until he says what it paid
  H.record(kept, [result("b", "won", [priced("won", 2), priced("void", undefined)])]);
  assert.equal(H.made(kept.b, { stake: 10, ret: 30 }), null);           // a price is missing
  H.record(kept, [result("c", "won", [priced("void", 2), priced("void", undefined)])]);
  assert.equal(H.made(kept.c, { stake: 10, ret: 30 }), 0);              // every pick void: the stake back
  const [month] = H.months({ a: kept.a, b: kept.b }, () => ({ stake: 10, ret: full }));
  assert.deepEqual([month.profit, month.unknown], [18, 1]);
});

test("a bet with no void picks is written down as it always was", () => {
  const kept = {};
  H.record(kept, [result("a", "won", [row("won")]), result("b", "lost", [row("lost"), row("void")])]);
  assert.ok(!("void" in kept.a) && !("void" in kept.b));
  assert.equal(H.made(kept.a, { stake: 5, ret: 100 }), 95);
});
