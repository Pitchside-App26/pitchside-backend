// The slip's rules, through the real screens' code with a stand-in page: nothing
// comes off it unless he takes it off, and what he takes off doesn't come back.
const test = require("node:test");
const assert = require("node:assert/strict");
for (const f of ["tracker-core", "prices", "builder", "suggested"]) require(`../${f}.js`);

const DAY = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
// Midday whatever the time is really: late at night, a game an hour away would be tomorrow's.
const NOON = Date.parse(`${DAY}T12:00:00Z`), START = NOON + 5 * 36e5;
const NAMES = ["Arsenal", "Burnley", "Chelsea", "Derby", "Everton", "Fulham", "Gillingham", "Hull", "Ipswich", "Leeds"];
const BETS = { H: [1, "4/6", 1], D: [2, "3/1", 1], A: [3, "9/2", 1], "O2.5": [4, "8/11", 1], "U2.5": [5, "1/1", 1], "O3.5": [6, "2/1", 1], "U3.5": [7, "2/5", 1], BY: [8, "4/5", 1], BN: [9, "10/11", 1], "O1.5": [10, "1/5", 1], "U1.5": [11, "7/2", 1] };

async function app({ over15 = [], view = "build", change, kept = {} } = {}) {
  const store = { ...kept }, els = {}, on = {}, said = [];
  let now = NOON; const real = Date.now;
  Date.now = () => now;
  const element = id => els[id] = els[id] || { id, innerHTML: "", hidden: false, open: false, dataset: {}, elements: {}, addEventListener() {}, showModal() {}, close() {}, closest() { return this; } };
  const games = NAMES.map(n => ({ key: `${DAY}|${n}|Away ${n}`, home: n, away: `Away ${n}`, league: "Championship", short: "Champ", ko: "", start: START, form: {}, market: {}, why: {} }));
  const day = { date: DAY, games, over15: { size: over15.length, keys: over15.map(i => games[i].key) } };
  if (change) change(day, games);
  const off = new Set();                               // games SpreadEx has suspended
  globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
  store["upload-pass-v1"] = "test-pass-123";
  globalThis.document = { hidden: false, activeElement: null, getElementById: element, addEventListener: (type, fn) => (on[type] = on[type] || []).push(fn) };
  globalThis.window = globalThis; globalThis.scrollTo = () => {};
  globalThis.setInterval = () => 0;
  globalThis.fetch = async () => ({ ok: true, json: async () => JSON.parse(JSON.stringify(day)) });
  const P = globalThis.GoalsPrices;
  P.pass = () => "test-pass-123";
  const at = (i, k, price) => (k === "O1.5" && games[i].at) || price;       // one game's own over 1.5 price
  P.ask = async q => (q.do === "games" ? { games: games.map((g, i) => ({ id: i + 1, home: g.home, away: g.away, start: START })) }
    : { bets: Object.fromEntries(Object.entries(BETS).map(([k, [code, price]]) => [k, [q.id * 100 + code, at(q.id - 1, k, price), off.has(q.id - 1) ? 0 : 1]])) });
  delete require.cache[require.resolve("../acca.js")]; require("../acca.js");
  const settle = async () => { for (let i = 0; i < 60; i++) await new Promise(r => setImmediate(r)); };
  const it = globalThis.Accas({ T: globalThis.TrackerCore, esc: s => String(s), money: x => `£${x}`, clock: () => "12:00", dayName: () => "today", toast: t => said.push(t), go: v => { view = v; it.show(v); }, view: () => view });
  await settle(); it.show(view); await settle();
  const saved = kind => JSON.parse(store[`goals-${kind === "six" ? "build" : "o15"}-${DAY}`] || '{"picks":[]}').picks;
  return { said, off, day, els, saved, store,
    id: (i, bet) => `${games[i].key}#${bet}`,
    tap: async (a, id, quick) => { now += quick ? 100 : 1000; for (const fn of on.click) fn({ target: { closest: s => (s === "[data-a]" ? { dataset: { a, id } } : null) } }); await settle(); },
    reload: async () => { now += 61 * 6e4; for (const fn of on.visibilitychange) fn(); await settle(); },
    later: ms => { now += ms; }, end: () => { Date.now = real; } };
}
const five = async (x, from = 0) => { for (let i = from; i < from + 5; i++) await x.tap("pick", x.id(i, i % 2 ? "O2.5" : "H")); };

test("adding a sixth keeps the other five", async t => {
  const x = await app(); t.after(x.end);
  await five(x); const before = x.saved("six");
  await x.tap("pick", x.id(7, "BY"));
  assert.deepEqual(x.saved("six"), before.concat(x.id(7, "BY")));
});

test("another bet in a game he has is a swap: marked as one, in its place, and he's told", async t => {
  const x = await app(); t.after(x.end);
  await five(x); await x.tap("type", "btts");
  assert.match(x.els.build.innerHTML, /Games already on your slip[\s\S]*You have: Arsenal to win/);
  assert.ok(x.els.build.innerHTML.indexOf(x.id(7, "BY")) < x.els.build.innerHTML.indexOf("Games already on your slip"));
  await x.tap("pick", x.id(0, "BY"));
  assert.equal(x.saved("six").length, 5); assert.equal(x.saved("six")[0], x.id(0, "BY"));
  assert.match(x.said.at(-1), /Both teams to score is on, Arsenal to win is off/);
});

test("filling up again keeps his picks and doesn't bring back the one he took off", async t => {
  const x = await app(); t.after(x.end);
  await x.tap("build"); const six = x.saved("six"); assert.equal(six.length, 6);
  await x.tap("drop", six[2]);
  const mine = x.saved("six"); await x.tap("fill");
  assert.equal(x.saved("six").length, 6); assert.deepEqual(x.saved("six").slice(0, 5), mine);
  assert.ok(!x.saved("six").includes(six[2]));
  await x.tap("drop", x.saved("six")[5]); await x.tap("pick", six[2]);                    // unless he picks it again himself
  assert.ok(x.saved("six").includes(six[2]));
});

test("a suspended pick stays on through a fill and through a swap of another", async t => {
  const x = await app(); t.after(x.end);
  await five(x); x.off.add(1); x.later(20 * 6e4);
  await x.tap("fill");
  assert.equal(x.saved("six").length, 6); assert.ok(x.saved("six").includes(x.id(1, "O2.5")));
  const was = x.saved("six"); await x.tap("swap", was[3]);
  assert.equal(x.saved("six").length, 6); assert.deepEqual(x.saved("six").filter((p, i) => p !== was[i]).length, 1);
});

test("a double tap on remove takes one pick off, not the next one too", async t => {
  const x = await app(); t.after(x.end);
  await five(x); const was = x.saved("six");
  await x.tap("drop", was[0]); await x.tap("drop", was[1], true);
  assert.deepEqual(x.saved("six"), was.slice(1));
});

test("the over 1.5 slip follows the same rules", async t => {
  const x = await app({ over15: [0, 1, 2, 3, 4, 5] }); t.after(x.end);
  await x.tap("making", "o15"); await x.tap("pick", x.id(2, "O1.5"));                     // it was on, so that's off
  assert.deepEqual(x.saved("o15"), [0, 1, 3, 4, 5].map(i => x.id(i, "O1.5")));
  await x.tap("fill15");
  assert.equal(x.saved("o15").length, 6); assert.ok(!x.saved("o15").includes(x.id(2, "O1.5")));
  await x.tap("clear15"); await x.tap("fill15");                                          // starting again forgets that
  assert.ok(x.saved("o15").includes(x.id(2, "O1.5")));
});

test("a game that leaves the day's list comes off, and he's told", async t => {
  const x = await app(); t.after(x.end);
  await five(x); x.day.games.splice(1, 1);
  await x.reload();
  assert.equal(x.saved("six").length, 4);
  assert.ok(x.said.some(s => /Burnley v Away Burnley has left today's games, so it's off your slip/.test(s)));
});

// Scores run against prices on purpose: Leeds is SpreadEx's likeliest and has the worst form.
const formed = (day, games) => games.forEach((g, i) => { g.score = 90 - i; g.why = { "O1.5": `3.${i} and 2.8 goals a game` }; g.at = i === 9 ? "1/10" : i === 1 ? "1/12" : `1/${10 - i}`; });
const order = html => NAMES.filter(n => html.includes(`<b>${n} v `)).sort((a, b) => html.indexOf(`<b>${a} v `) - html.indexOf(`<b>${b} v `));

test("over 1.5s are listed by form, not by price, and show the form and not SpreadEx's chance", async t => {
  const x = await app({ over15: [0, 1, 2, 3], change: formed }); t.after(x.end);
  await x.tap("making", "o15");
  const html = x.els.build.innerHTML;
  assert.deepEqual(order(html), NAMES);
  assert.match(html, /Form 90%<\/b> 3.0 and 2.8 goals a game/);
  assert.ok(!/\d%<\/span>/.test(html), "a price's % is still on show");
});

test("the slip says which picks were left out for their price", async t => {
  const x = await app({ over15: [0, 1, 2, 3, 4], change: day => { formed(day, day.games); day.over15.size = 3; } }); t.after(x.end);
  await x.tap("o15");
  const html = x.els.slip.innerHTML, [picks, rest] = html.split("Left out, shorter than 1/10"), [short, spare] = rest.split("Spares, best form first");
  assert.deepEqual(order(picks), ["Arsenal", "Chelsea", "Derby"]);
  assert.deepEqual(order(short), ["Burnley"]); assert.deepEqual(order(spare), ["Everton"]);
  assert.match(picks, /The 3 games with the best form/);
});

test("filling up takes the best form left, never a game the report doesn't cover", async t => {
  const x = await app({ over15: [0, 2, 3], change: day => { formed(day, day.games); day.over15.size = 3; day.games[4].off = 1; } }); t.after(x.end);
  await x.tap("making", "o15"); await x.tap("pick", x.id(0, "O1.5")); await x.tap("fill15");
  assert.deepEqual(x.saved("o15"), [2, 3, 5].map(i => x.id(i, "O1.5")));                 // not Burnley (1/12) or Everton (not at 3pm)
  assert.match(x.els.build.innerHTML, /Not a 3pm kick-off/);
});

test("an over 1.5 slip he's emptied goes back to the report's picks, however he emptied it", async t => {
  const over15 = [0, 2, 3], ids = x => over15.map(i => x.id(i, "O1.5")), change = day => formed(day, day.games);
  const x = await app({ over15, change }); t.after(x.end);
  await x.tap("o15"); for (const id of ids(x)) await x.tap("drop", id);
  assert.deepEqual(x.saved("o15"), []); assert.match(x.els.slip.innerHTML, /No picks on here yet/);
  const kept = { ...x.store };
  await x.tap("fill15"); assert.deepEqual(x.saved("o15"), ids(x));                         // the button
  const y = await app({ over15, change, kept, view: "over15" }); t.after(y.end);           // or just opening the app again
  assert.deepEqual(order(y.els.slip.innerHTML.split("Left out")[0].split("Spares")[0]), over15.map(i => NAMES[i]));
  // One he only took a pick off stays as he left it.
  await y.tap("drop", ids(y)[1]);
  const z = await app({ over15, change, kept: { ...y.store }, view: "over15" }); t.after(z.end);
  assert.deepEqual(order(z.els.slip.innerHTML.split("Left out")[0].split("Spares")[0]), ["Arsenal", "Derby"]);
});
