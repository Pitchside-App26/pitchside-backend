import test from "node:test";
import assert from "node:assert/strict";
import worker from "../lower-leagues-worker.js";
import { menuIds, pickGames, over15 } from "../spreadex.js";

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
  for (const bad of [null, {}, { do: "games", league: "__proto__" }, { do: "games", league: "x" }, { do: "over15", id: "1/../2" }, { do: "over15", id: -1 }, { do: "over15", id: 1.5 }]) {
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
