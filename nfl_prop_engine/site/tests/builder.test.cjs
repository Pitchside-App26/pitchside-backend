const test = require("node:test");
const assert = require("node:assert/strict");
require("../prices.js");
require("../builder.js");
const B = globalThis.GoalsBuilder;

const game = (home, away, extra = {}) => ({ key: `2026-12-29|${home}|${away}`, home, away, league: "League One", short: "L1", ko: "15:00", start: 1000,
  form: { H: 0.6, "O2.5": 0.55 }, market: { H: 0.58 }, why: { H: "won 6 of 10", C: "Corners a game: 11, 10" }, ...extra });
const priced = { start: 1000, corners: true, bets: { H: [11, "4/6", 1], D: [12, "3/1", 1], A: [13, "4/1", 1], "O2.5": [14, "8/11", 0], "U2.5": [15, "1/1", 1], "C9.5": [16, "8/11", 1], "c9.5": [17, "1/1", 1] } };
const bet = (key, chance, dec, extra = {}) => ({ id: `${key}#H`, game: { key }, bet: "H", form: null, chance, dec, price: `${dec - 1}/1`, priced: true, ...extra });

test("bets read as they do on a slip", () => {
  const g = game("Reading", "Peterboro");
  assert.deepEqual(["H", "A", "BY", "O2.5", "U3.5", "C9.5"].map(b => B.label(g, b)),
    ["Reading to win", "Peterboro to win", "Both teams to score", "Over 2.5 goals", "Under 3.5 goals", "Over 9.5 corners"]);
});

test("a price's chance has the margin taken off, more of it from the longshot", () => {
  const [short, long] = B.fair([1.25, 4]);
  assert.ok(Math.abs(short + long - 1) < 1e-6);
  assert.ok(1 / 1.25 - short < (1 / 4 - long) * 1.6 && long / (1 / 4) < short / (1 / 1.25));
});

test("a bet uses SpreadEx's price when there is one, and the report's chance until then", () => {
  const g = game("Reading", "Peterboro"), q = B.quote(g, "H", priced, 0);
  assert.deepEqual([q.code, q.price, q.priced, q.why], [11, "4/6", true, "won 6 of 10"]);
  assert.ok(q.chance > 0.5 && q.chance < 0.6);
  assert.deepEqual([B.quote(g, "H", undefined, 0).chance, B.quote(g, "O2.5", undefined, 0).chance], [0.58, 0.55]);
  assert.equal(B.quote(g, "O2.5", priced, 0).priced, false);          // suspended
  assert.equal(B.quote(g, "H", priced, 2000).priced, false);          // kicked off
  assert.equal(B.quote(g, "BY", priced, 0).priced, false);            // not offered
  assert.deepEqual([B.quote(g, "C9.5", priced, 0).priced, B.quote(g, "C9.5", priced, 0).why], [true, "Corners a game: 11, 10"]);
  assert.equal(B.quote(g, "C9.5", { ...priced, corners: false, bets: {} }, 0).checked, false);   // corners not asked for yet
});

test("form well short of the price is flagged and never chosen", () => {
  const g = game("Barnsley", "Burton", { form: { H: 0.36 } });
  assert.equal(B.quote(g, "H", priced, 0).doubt, true);
  assert.equal(B.quote(game("Reading", "Peterboro"), "H", priced, 0).doubt, false);
  assert.deepEqual(B.fill([bet("a", 0.9, 2, { doubt: true }), bet("b", 0.5, 2)], 1, 1.5).picks.map(q => q.game.key), ["b"]);
});

test("no long shots unless the odds asked for need one", () => {
  const pool = [bet("a", 0.75, 1.28), bet("b", 0.74, 1.3), bet("c", 0.36, 2.75), bet("d", 0.5, 1.9), bet("e", 0.52, 1.85)];
  assert.ok(!B.fill(pool, 3, 4.4).picks.some(q => q.chance < 0.45));
  assert.ok(B.fill(pool, 3, 9).picks.some(q => q.chance < 0.45));
});

test("the likeliest set that still pays enough", () => {
  const pool = [bet("a", 0.8, 1.2), bet("b", 0.7, 1.4), bet("c", 0.6, 1.6), bet("d", 0.5, 1.9), bet("e", 0.3, 3.1)];
  const keys = r => r.picks.map(q => q.game.key).sort().join("");
  assert.equal(keys(B.fill(pool, 2, 1.5)), "ab");
  const r = B.fill(pool, 3, 4);                                        // every trio, by hand: b, c, d pays 4.26 and is likeliest
  assert.equal(keys(r), "bcd");
  assert.equal(r.reached, true);
});

test("against trying every combination, on random games", () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let exact = 0, possible = 0;
  for (let t = 0; t < 60; t++) {
    const pool = Array.from({ length: 10 }, (_, i) => { const p = 0.46 + 0.34 * rnd(); return bet(`g${i}`, p, 1 + ((1 / p) * (0.92 + 0.06 * rnd()) - 1)); });
    const target = 6 + 6 * rnd();
    let best = 0;
    for (let a = 0; a < 10; a++) for (let b = a + 1; b < 10; b++) for (let c = b + 1; c < 10; c++) for (let d = c + 1; d < 10; d++) {
      const s = B.sums([pool[a], pool[b], pool[c], pool[d]]); if (s.dec >= target) best = Math.max(best, s.chance);
    }
    const r = B.fill(pool, 4, target), s = B.sums(r.picks);
    assert.equal(r.reached, best > 0);
    if (!best) continue;
    possible++;
    assert.ok(s.dec >= target - 1e-6 && s.chance <= best + 1e-9 && s.chance > best * 0.85, `${s.chance} of ${best}`);
    if (s.chance > best * 0.999) exact++;
  }
  assert.ok(possible > 20 && exact / possible > 0.7, `${exact} exact of ${possible}`);
});

test("one bet per game, kept picks stay, and too few games is said", () => {
  const two = [bet("a", 0.7, 1.5), { ...bet("a", 0.72, 1.5), id: "a#BY", bet: "BY" }, bet("b", 0.5, 2)];
  assert.equal(B.fill(two, 3, 2).picks.length, 2);
  const kept = [bet("z", 0.2, 5)], r = B.fill([bet("z", 0.9, 2), bet("a", 0.7, 1.5)], 2, 7, kept);
  assert.deepEqual([r.picks[0], r.picks[1].game.key], [kept[0], "a"]);
  assert.equal(B.fill(two, 2, 50).reached, false);
  assert.deepEqual(B.fill([], 6, 21).picks, []);
  assert.equal(B.fill([bet("a", 0.95, 1.05), bet("b", 0.5, 2)], 1, 1).picks[0].game.key, "b");   // under 1/10 would cancel the boost
});

test("topping up his own picks keeps every one of them", () => {
  const mine = [bet("a", 0.6, 1.6), bet("b", 0.6, 1.6, { priced: false }), bet("c", 0.3, 3.4, { doubt: true })];
  const pool = [bet("a", 0.9, 1.5, { id: "a#BY" }), bet("d", 0.6, 1.6), bet("e", 0.55, 1.7), bet("f", 0.5, 1.9)];
  const r = B.topUp(pool, mine, 5, 2);
  assert.deepEqual([r.add.map(q => q.game.key), r.short], [["d", "e"], 0]);          // nothing from a game he has, and only what's missing
  assert.deepEqual([B.topUp(pool, mine, 8, 2).add.length, B.topUp(pool, mine, 8, 2).short], [3, 2]);
  assert.deepEqual(B.topUp(pool, mine, 3, 2).add, []);
});

test("the boost: six picks 20%, on winnings only, lost to a short price or corners", () => {
  const six = Array.from({ length: 6 }, (_, i) => bet(`g${i}`, 0.6, 1.66)), s = B.sums(six);
  assert.equal(s.boost, 20);
  assert.ok(Math.abs(s.boosted - (1 + (1.66 ** 6 - 1) * 1.2)) < 1e-9);
  assert.equal(B.sums(six.slice(0, 2)).boost, 0);
  const corner = B.sums([...six.slice(1), { ...six[0], bet: "C9.5" }]), short = B.sums([...six.slice(1), bet("s", 0.95, 1.05)]);
  assert.deepEqual([corner.boost, corner.lost, corner.boosted === corner.dec], [0, 20, true]);
  assert.deepEqual([short.boost, short.lost, short.short.length], [0, 20, 1]);
  assert.deepEqual([21, 21.96, 6.97, 4.44, 4, 3.3, 1.15].map(B.toOne), ["20/1", "20/1", "5.9/1", "3.4/1", "3/1", "2.3/1", "0.15/1"]);   // never rounded up past what it pays at big odds
});

test("a set is only called good when it needs no long shot and pays what was asked", () => {
  const pool = [bet("a", 0.75, 1.28), bet("b", 0.74, 1.3), bet("c", 0.36, 2.75), bet("d", 0.5, 1.9), bet("e", 0.52, 1.85)];
  assert.equal(B.fill(pool, 3, 4.4).good, true);
  assert.equal(B.fill(pool, 3, 9).good, false);                          // needs the 36% one
  assert.equal(B.fill(pool, 3, 90).good, false);                         // can't get there at all
  assert.equal(B.fill(pool, 6, 4.4).good, false);                        // not enough games
});

test("a cup game, with no form behind it, is only chosen if the others can't do it", () => {
  const formed = ["a", "b", "c"].map(k => ({ ...bet(k, 0.6, 1.6), form: 0.6 })), cup = bet("cup", 0.75, 1.7);
  assert.deepEqual(B.fill([cup, ...formed], 3, 4).picks.map(q => q.game.key).sort(), ["a", "b", "c"]);
  assert.ok(B.fill([cup, ...formed], 4, 4).picks.includes(cup));         // four wanted, and only three have form
});

test("the over 1.5 acca takes the best ones that can be bet and keep the boost", () => {
  const q = (key, price, priced = true) => ({ ...bet(key, 0.8, 1.2), price, priced });
  const r = B.long([q("a", "1/6"), q("b", "1/12"), q("c", "1/5", false), q("d", "1/10"), q("e", "1/4")], 2);
  assert.deepEqual([r.picks, r.short, r.gone].map(l => l.map(x => x.game.key).join("")), ["ad", "b", "c"]);
  assert.equal(B.long([q("a", "1/6")], 5).picks.length, 1);
});
