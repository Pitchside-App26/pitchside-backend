import test from "node:test";
import assert from "node:assert/strict";
import worker from "../lower-leagues-worker.js";
import { menuIds, pickGames, over15, bets } from "../spreadex.js";

// Cut down from SpreadEx's own answers, 29 Dec 2026.
const MENU = { model: { items: [{ menuId: 10047, name: "Premier League" }, { menuId: 12532, name: "Championship" }, { menuId: 501691, name: "Scotland - Premiership" },
  { menuId: 6071470, name: "Northern Ireland - Premiership" }, { menuId: 494885, name: "Scotland - Championship" }, { menuId: 12533, name: "League 1" },
  { menuId: 2196691, name: "National League" }, { menuId: 13881, name: "National League North" }, { menuId: 2365539, name: "Denmark - Superliga" }] } };
const GAMES = { model: { panelItems: [
  { name: "Wrexham v Blackburn", pricingPageId: 11662870, startTimeMs: 1798567200000, isGroupOrOutright: false },
  { name: "29th Dec Group (12)", pricingPageId: 5, startTimeMs: 1798567200000, isGroupOrOutright: true },
  { name: "Championship Outrights", pricingPageId: null, startTimeMs: null, isGroupOrOutright: true }] } };
const over = (status = 210002, id = 837864630) => ({ id, selection: { id, name: "1.5 Goals", numerator: 2, denominator: 5, status } });
const page = selections => ({ model: { panels: [{ name: "Match Result", model: { selections: [] } }, { name: "Total Goals - Over/Under", model: { selections } }] } });

test("leagues are found by their exact names", () => {
  assert.deepEqual(menuIds(MENU), { "Premier League": 10047, "Championship": 12532, "League One": 12533, "National League": 2196691,
    "National League North": 13881, "Scottish Premiership": 501691, "Scottish Championship": 494885 });
  assert.deepEqual(menuIds({}), {});
});

test("only matches are listed, not groups or outrights", () => {
  assert.deepEqual(pickGames(GAMES), [{ id: 11662870, home: "Wrexham", away: "Blackburn", start: 1798567200000 }]);
  assert.deepEqual(pickGames(null), []);
});

test("the over 1.5 price and its code, or nothing", () => {
  assert.deepEqual(over15(page([over()])), { code: 837864630, price: "2/5", open: true });
  assert.equal(over15(page([over(210003)])).open, false);                       // suspended
  assert.deepEqual(over15(page([over(), over(210002, 9)])), { code: null });     // two of them: don't guess
  assert.deepEqual(over15(page([])), { code: null });
  assert.deepEqual(over15({}), { code: null });
});

const sel = (id, name, n, d, status = 210002) => ({ id, selection: { id, name, numerator: n, denominator: d, status } });
const BETS = { model: { panels: [
  { name: "Match Result", model: { selections: [sel(1, "Wrexham", 17, 20), sel(2, "Draw", 12, 5), sel(3, "Bla'burn", 7, 2)] } },
  { name: "Match Result \u2013 2 Up", model: { selections: [sel(91, "Wrexham", 4, 5), sel(92, "Draw", 12, 5), sel(93, "Bla'burn", 16, 5)] } },
  { name: "Total Goals - Over/Under", model: { selections: [sel(4, "2.5 Goals", 5, 4), sel(5, "Under 2.5 Goals", 8, 13, 210003)] } },
  { name: "Both Teams To Score", model: { selections: [sel(6, "Yes", 21, 20), sel(7, "No", 8, 11)] } },
  { name: "Draw No Bet", model: null }] } };
const CORNERS = { model: { panels: [
  { name: "Total Corners - Over/Under", model: { selections: [sel(8, "9.5 Corners", 8, 11), sel(9, "Under 9.5 Corners", 1, 1)] } },
  { name: "First Half Corners - Over/Under", model: { selections: [sel(94, "HT: 4.5 Corners", 5, 6)] } }] } };

test("every bet and its other side, and only the full-match ones", () => {
  assert.deepEqual(bets(BETS), { H: [1, "17/20", 1], D: [2, "12/5", 1], A: [3, "7/2", 1], BY: [6, "21/20", 1], BN: [7, "8/11", 1], "O2.5": [4, "5/4", 1], "U2.5": [5, "8/13", 0] });
  assert.deepEqual(bets(CORNERS), { "C9.5": [8, "8/11", 1], "c9.5": [9, "1/1", 1] });
  const odd = { model: { panels: [{ name: "Match Result", model: { selections: [sel(1, "Wrexham", 1, 2), sel(3, "Bla'burn", 7, 2), sel(2, "Draw", 3, 1)] } }] } };
  assert.deepEqual(bets(odd), {});                                             // not home, draw, away: don't guess
  assert.deepEqual(bets(null), {});
});

const SITE = "https://pitchside-app26.github.io";
function rig(answer = { ok: true }, status = 200) {
  const asked = [], store = new Map();
  globalThis.caches = { default: { match: async k => store.get(k.url)?.clone(), put: async (k, v) => { store.set(k.url, v); } } };
  globalThis.fetch = async (url, o) => {
    asked.push(url.split("m1.s.m2.")[1]);
    assert.match(o.headers["user-agent"], /pitchside/);                          // says who it is
    return Response.json(url.includes("event-type") ? MENU : url.includes("coupon.panel") ? GAMES
      : url.includes("group-panels:77") ? page([over()]) : { model: { panelSubGroups: [{ id: 12, name: "Players" }, { id: 77, name: "Main" }] } });
  };
  const env = { UPLOAD_PASSCODE: "long-enough", ANTHROPIC_API_KEY: "", UPLOADS: { idFromName: n => n, get: () => ({ fetch: async () => Response.json(answer, { status }) }) } };
  const call = async (body, { origin = SITE, method = "POST", e = env } = {}) => {
    const r = await worker.fetch(new Request("https://relay/?prices=1", { method, headers: { origin, authorization: "Bearer x" },
      body: method === "GET" ? undefined : JSON.stringify(body) }), e, { waitUntil() {} });
    return { status: r.status, cache: r.headers.get("cache-control"), ...(await r.json()) };
  };
  return { call, asked, env };
}

test("games and prices, for the goals page with the passcode", async () => {
  const { call, asked } = rig();
  assert.equal((await call({ do: "games", league: "Championship" })).games.length, 1);
  assert.deepEqual((await call({ do: "games", league: "National League South" })).games, []);   // nothing priced yet
  const said = await call({ do: "over15", id: 11662870 });
  assert.deepEqual([said.code, said.price, said.open, said.cache], [837864630, "2/5", true, "no-store"]);
  const before = asked.length;
  await call({ do: "over15", id: 11662870 });
  assert.equal(asked.length, before);                                            // a second look comes from the cache
});

test("a game's bets and corners, asked for separately", async () => {
  const { call } = rig(), was = globalThis.fetch;
  let cornersTab = true;
  globalThis.fetch = async (url, o) => url.includes("group-panels:77") ? Response.json(BETS) : url.includes("group-panels:78") ? Response.json(CORNERS)
    : url.includes("pricing-page.fo:") ? Response.json({ model: { panelSubGroups: [{ id: 77, name: "Main" }, ...(cornersTab ? [{ id: 78, name: "Corners" }] : [])] } }) : was(url, o);
  assert.deepEqual((await call({ do: "bets", id: 5 })).bets.H, [1, "17/20", 1]);
  assert.deepEqual(Object.keys((await call({ do: "corners", id: 5 })).bets), ["C9.5", "c9.5"]);
  cornersTab = false;
  assert.deepEqual((await call({ do: "corners", id: 6 })).bets, {});            // a league without corners
});

test("no price without the passcode, or for another site", async () => {
  const wrong = rig({ error: "That passcode isn't right.", why: "passcode" }, 401);
  const said = await wrong.call({ do: "over15", id: 11662870 });
  assert.deepEqual([said.status, said.why, said.price], [401, "passcode", undefined]);
  assert.equal(wrong.asked.length, 0);                                           // SpreadEx isn't even asked
  assert.equal((await rig().call({ do: "over15", id: 1 }, { origin: "https://elsewhere.example" })).status, 403);
  const { call, env } = rig();
  assert.equal((await call({ do: "over15", id: 1 }, { e: { ...env, UPLOAD_PASSCODE: "" } })).why, "setup");
  assert.deepEqual(Object.keys(await call(null, { method: "GET" })), ["status", "cache", "ok", "leagues"]);
});

test("nothing but the two questions is passed on", async () => {
  const { call, asked } = rig();
  for (const bad of [null, {}, { do: "games", league: "__proto__" }, { do: "games", league: "x" }, { do: "over15", id: "1/../2" }, { do: "over15", id: -1 }, { do: "over15", id: 1.5 }, { do: "bets" }, { do: "corners", id: "7" }]) {
    assert.equal((await call(bad)).status, 400);
  }
  assert.equal(asked.length, 0);
});

test("SpreadEx failing is said, not hidden", async () => {
  const { call } = rig();
  globalThis.fetch = async () => new Response("no", { status: 503 });
  const said = await call({ do: "games", league: "Championship" });
  assert.deepEqual([said.status, said.error, said.why], [502, "SpreadEx answered 503", "spreadex"]);
});
