const test = require("node:test");
const assert = require("node:assert/strict");
require("../prices.js");
require("../tracker-core.js");
const P = globalThis.GoalsPrices, T = globalThis.TrackerCore;

const at = (d, t) => Date.parse(`${d}T${t}:00Z`);
const game = (home, away, start = at("2026-12-29", "19:45")) => ({ id: 1, home, away, start });
const pick = (home, away, date = "2026-12-29") => ({ key: `${date}|${home}|${away}`, date, home, away, fx: `${home} v ${away}` });

test("a price shorter than 1/10 cancels the boost; 1/10 itself doesn't", () => {
  assert.deepEqual(["1/12", "1/11", "1/10", "1/9", "2/13"].map(P.tooShort), [true, true, false, false, false]);
});

test("the total matches the slip SpreadEx showed (18 picks, 29 Dec 2026)", () => {
  assert.equal(P.total(["1/8", "2/11", "1/5", "2/11", "1/8", "2/11", "1/7", "1/5", "2/13", "1/7", "2/13", "2/13", "1/5", "1/7", "1/8", "2/13", "2/13", "1/5"]), "13.88/1");
});

test("SpreadEx's club names are matched to the report's", () => {
  const names = [["Boston Utd", "Harrogate", "Boston United", "Harrogate"], ["Plymouth", "Milton Keynes Dons", "Plymouth", "MK Dons"], ["AFC Wimbledon", "Luton", "Wimbledon", "Luton"],
    ["Reading", "Peterboro", "Reading", "Peterborough"], ["Bromley", "Oxford", "Bromley", "Oxford Utd"], ["York", "Fleetwood Town", "York City", "Fleetwood"],
    ["Sheffield Weds", "Mansfield", "Sheff Wed", "Mansfield"], ["Derby", "Sheffield United", "Derby", "Sheff Utd"], ["Wycombe", "Stevenage", "Wycombe", "Stevenage"], ["Port Vale", "Bristol Rvs", "Port Vale", "Bristol Rovers"]];
  const games = names.map(([, , h, a]) => game(h, a));
  names.forEach(([h, a], i) => assert.equal(P.findGame(games, pick(h, a), T), games[i], `${h} v ${a}`));
});

test("not the reverse fixture, another day's, or a different game", () => {
  assert.equal(P.findGame([game("Luton", "Wimbledon")], pick("AFC Wimbledon", "Luton"), T), null);
  assert.equal(P.findGame([game("Wimbledon", "Luton", at("2027-01-01", "15:00"))], pick("AFC Wimbledon", "Luton"), T), null);
  assert.equal(P.findGame([game("Sheff Utd", "Derby")], pick("Sheffield Weds", "Mansfield"), T), null);
  // One club's name inside another's: both sides have to match, so each finds its own game.
  const dundee = [game("Dundee Utd", "Hibernian"), game("Dundee", "Motherwell")];
  assert.equal(P.findGame(dundee, pick("Dundee", "Motherwell"), T), dundee[1]);
  assert.equal(P.findGame(dundee, pick("Dundee United", "Hibernian"), T), dundee[0]);
  assert.equal(P.findGame([dundee[0]], pick("Dundee", "Motherwell"), T), null);
});

test("a UK evening game in summer still counts as that day", () => {
  assert.ok(P.findGame([game("Luton", "Barnet", at("2026-08-11", "18:45"))], pick("Luton", "Barnet", "2026-08-11"), T));
});

test("only open prices for games still to start go on the link", () => {
  const now = at("2026-12-29", "19:30"), later = at("2026-12-29", "19:45"), a = pick("A", "B"), b = pick("C", "D"), c = pick("E", "F"), d = pick("G", "H"), e = pick("I", "J");
  const plan = P.plan([a, b, c, d, e], { [a.key]: { code: 1, price: "1/5", open: true, start: later }, [b.key]: { code: 2, price: "1/12", open: true, start: later },
    [c.key]: { code: 3, price: "1/5", open: false, start: later }, [d.key]: { code: 4, price: "1/5", open: true, start: at("2026-12-29", "19:00") } }, now);
  assert.deepEqual([plan.ready.map(p => p.code), plan.short.map(p => p.code), plan.missing.map(p => p.why), plan.waiting.length], [[1, 2], [2], ["suspended", "kicked off"], 1]);
  const link = P.slipLink([1, 2]);
  assert.equal(link, "https://www.spreadex.com/sports/mobile/sportsinapplink/homepage?sel=1,2");
  // SpreadEx's app does nothing with a link it already has open, so no two taps are the same.
  assert.equal(P.newLink(link, 5), `${link}&t=5`);
  assert.equal(P.newLink(P.newLink(link, 5), 6), `${link}&t=6`);
});
