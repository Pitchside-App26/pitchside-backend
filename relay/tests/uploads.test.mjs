// Run with: node --test relay/tests/uploads.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import worker, { Uploads } from "../lower-leagues-worker.js";

// Cloudflare's own stream class; Node has no version of it.
globalThis.FixedLengthStream ||= class extends TransformStream {
  constructor(length) {
    let sent = 0;
    super({ transform(chunk, out) { sent += chunk.byteLength; out.enqueue(chunk); },
      flush() { if (sent !== length) throw new TypeError(`promised ${length} bytes, sent ${sent}`); } });
  }
};

const SITE = "https://pitchside-app26.github.io";
class Storage {
  constructor() { this.map = new Map(); }
  async get(k) { return structuredClone(this.map.get(k)); }
  async put(k, v) { this.map.set(k, structuredClone(v)); }
  async delete(k) { return this.map.delete(k); }
  async list({ prefix }) { return new Map([...this.map].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1))); }
}
function relay(secrets = { ANTHROPIC_API_KEY: "sk-test ", UPLOAD_PASSCODE: "correct horse" }) {
  const env = { ...secrets }, storage = new Storage(), object = new Uploads({ storage }, env);
  env.UPLOADS = { idFromName: n => n, get: () => ({ fetch: (url, init) => object.fetch(new Request(url, init)) }) };
  const waiting = [], ctx = { waitUntil: p => waiting.push(p), passThroughOnException() {} };
  const call = async (query, body, { pass = "correct horse", from = "1.2.3.4", origin = SITE, method = body === undefined ? "GET" : "POST" } = {}) => {
    const raw = typeof body === "string" ? body : JSON.stringify(body);
    const r = await worker.fetch(new Request(`https://relay.test/?${query}`, { method, body: raw, headers: { origin, "cf-connecting-ip": from, authorization: `Bearer ${pass}`,
      ...(raw ? { "content-length": String(new TextEncoder().encode(raw).length) } : {}) } }), env, ctx);
    return r;
  };
  return { env, storage, call, json: async (...a) => { const r = await call(...a); return { ...(await r.json()), status: r.status }; }, settle: () => Promise.all(waiting) };
}
const leg = { type: "goals", sport: "soccer", date: "20261228", home: "Leeds", away: "Hull", side: "over", line: 1.5, price: 1.222 };
const draftLeg = { player: "", player_raw: "", sub_on: false, team: null, game: "Leeds v Hull", competition: null, date: "2026-12-28", market: "match_goals",
  market_text: "Over 1.5", side: "over", book_line: 1.5, odds_text: "2/9", book_price: 1.222, bet_builder_group: null };
const bet = (more = {}) => ({ do: "save", bets: [{ book: "Sky Bet", kind: "Football Single", odds: "2/9", dates: ["20261228"], legs: [leg] }],
  draft: { version: 1, slips: [{ sport: "football", bet_type: "single", bookmaker: "Sky Bet", total_odds_text: "2/9", total_odds_decimal: 1.222, legs: [draftLeg] }] }, ...more });

test("until both secrets are set it says what's missing, and takes nothing", async () => {
  assert.deepEqual((await relay({}).json("uploads=1")).missing, ["key", "passcode"]);
  assert.deepEqual((await relay({ ANTHROPIC_API_KEY: "k", UPLOAD_PASSCODE: "short" }).json("uploads=1")).missing, ["passcode"]);
  assert.deepEqual((await relay().json("uploads=1")).missing, []);
  const r = await relay({ ANTHROPIC_API_KEY: "k" }).json("uploads=1", bet(), { pass: "" });
  assert.deepEqual([r.status, r.why], [503, "setup"]);
});

test("a bet is saved, listed for anyone, changed and removed", async () => {
  const r = relay(), { upload } = await r.json("uploads=1", bet());
  assert.equal(upload.bets[0].id, `app-${upload.n}-1`);
  assert.deepEqual(upload.bets[0].legs, [leg]);
  assert.deepEqual(upload.draft, bet().draft);
  assert.deepEqual((await r.json("uploads=1", undefined, { pass: "" })).uploads, [upload]);
  const second = (await r.json("uploads=1", bet())).upload;
  assert.notEqual(second.n, upload.n);
  const changed = bet({ n: upload.n }); changed.bets[0].legs[0] = { ...leg, line: 2.5 };
  const again = (await r.json("uploads=1", changed)).upload;
  assert.deepEqual([again.n, again.saved, again.bets[0].legs[0].line], [upload.n, upload.saved, 2.5]);
  assert.equal((await r.json("uploads=1", { do: "remove", n: upload.n })).removed, true);
  assert.deepEqual((await r.json("uploads=1")).uploads.map(u => u.n), [second.n]);
  assert.equal((await r.json("uploads=1", changed)).status, 404);
});

test("stakes, returns and anything else unexpected are thrown away", async () => {
  const r = relay(), b = bet({ stake: 1234, note: "hi" });
  Object.assign(b.bets[0], { stake: 1234, returns: 1234 }); b.bets[0].legs = [{ ...leg, stake: 1234, home: { x: 1234 } }];
  Object.assign(b.draft.slips[0], { stake: 1234, ret: 1234, stake_gbp: 1234 }); b.draft.slips[0].legs = [{ ...draftLeg, stake: 1234, question: "£1234?" }];
  await r.json("uploads=1", b);
  assert.doesNotMatch(JSON.stringify([...r.storage.map]) + JSON.stringify(await r.json("uploads=1")), /1234/);
});

test("what doesn't make sense is refused", async () => {
  const r = relay();
  for (const b of [bet({ bets: [] }), bet({ draft: null }), bet({ bets: [{ legs: [] }] }), bet({ bets: Array(31).fill(bet().bets[0]) }), { do: "wipe" }, "not json", bet({ bets: [null] })])
    assert.equal((await r.json("uploads=1", b)).status, 400, JSON.stringify(b).slice(0, 60));
  assert.equal((await r.json("uploads=1", bet({ note: "x".repeat(3e5) }))).status, 413);
  assert.equal((await r.json("uploads=1", bet(), { origin: "https://elsewhere.test" })).status, 403);
  assert.deepEqual((await r.json("uploads=1")).uploads, []);
});

test("without the passcode nothing is read or changed, and guessing is cut off", async () => {
  const r = relay(), { upload } = await r.json("uploads=1", bet());
  const claude = fakeClaude();
  try {
    for (const [query, body] of [["uploads=1", bet()], ["uploads=1", { do: "remove", n: upload.n }], ["uploads=1", { do: "check" }], ["read=1", "[]"]]) {
      const said = await r.json(query, body, { pass: "wrong" });
      assert.deepEqual([said.status, said.why], [401, "passcode"]);
    }
    assert.equal(claude.calls.length, 0);
    for (let i = 0; i < 6; i++) await r.json("uploads=1", { do: "check" }, { pass: `guess ${i}` });
    assert.deepEqual([(await r.json("uploads=1", { do: "check" })).status, (await r.json("uploads=1", { do: "check" }, { from: "5.6.7.8" })).status], [429, 200]);
  } finally { claude.restore(); }
  assert.deepEqual((await r.json("uploads=1")).uploads.map(u => u.n), [upload.n]);
});

test("bets are dropped after 60 days", async () => {
  const r = relay(), { upload } = await r.json("uploads=1", bet());
  await r.storage.put(`bet:${upload.n}`, { ...upload, saved: Date.now() - 61 * 86400e3 });
  assert.deepEqual((await r.json("uploads=1")).uploads, []);
  assert.equal([...r.storage.map.keys()].filter(k => k.startsWith("bet:")).length, 0);
});

function fakeClaude(answer = () => new Response("data: {}\n\n", { headers: { "content-type": "text/event-stream" } })) {
  const real = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, headers: init.headers, body: JSON.parse(await new Response(init.body).text()) }); return answer(); };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test("screenshots go to Claude with the reader's own settings, and the answer comes straight back", async () => {
  const r = relay(), claude = fakeClaude(), messages = [{ role: "user", content: [{ type: "text", text: "£ ünïcode" }] }];
  try {
    const answer = await r.call("read=1", messages);
    await r.settle();
    assert.equal(await answer.text(), "data: {}\n\n");
    assert.equal(answer.headers.get("access-control-allow-origin"), SITE);
    const [{ url, headers, body }] = claude.calls;
    assert.equal(url, "https://api.anthropic.com/v1/messages");
    assert.equal(headers["x-api-key"], "sk-test");
    assert.deepEqual(body.messages, messages);
    assert.equal(body.stream, true);
    assert.ok(body.system && body.output_config.format.schema && body.max_tokens > 8000);
    await r.call("read=1", '[],"model":"dearer"');
    assert.equal(claude.calls[1].body.model, body.model);
  } finally { claude.restore(); }
  assert.doesNotMatch(JSON.stringify([...r.storage.map]), /ünïcode/);
});

test("Claude's own refusals aren't mistaken for a wrong passcode", async () => {
  const r = relay(), claude = fakeClaude(() => Response.json({ error: { type: "authentication_error", message: "invalid x-api-key" } }, { status: 401 }));
  try {
    const said = await r.json("read=1", "[]");
    assert.deepEqual([said.status, said.why, said.error], [502, "claude", "invalid x-api-key"]);
  } finally { claude.restore(); }
});

test("a day's readings are capped", async () => {
  const r = relay(), claude = fakeClaude();
  try {
    await r.storage.put("reads", { day: new Date().toISOString().slice(0, 10), n: 59 });
    assert.equal((await r.call("read=1", "[]")).status, 200);
    const said = await r.json("read=1", "[]");
    assert.deepEqual([said.status, said.why, claude.calls.length], [429, "limit", 1]);
  } finally { claude.restore(); }
});

test("only the ESPN pages the site uses are passed on", async () => {
  const r = relay(), claude = fakeClaude(() => Response.json({ ok: 1 }));
  const real = globalThis.fetch, asked = [];
  globalThis.fetch = async url => { asked.push(String(url)); return Response.json({ events: [] }); };
  globalThis.caches ||= { default: { match: async () => undefined, put: async () => {} } };
  try {
    for (const [path, ok] of [["football/nfl/scoreboard", 1], ["football/nfl/scoreboard?dates=20261227", 1], ["football/nfl/teams/25/roster", 1], ["soccer/eng.1/teams/360/roster", 1],
      ["soccer/eng.1/scoreboard?dates=20261227", 1], ["soccer/eng.1/summary?event=1", 1], ["soccer/eng.1/scoreboard", 0], ["football/nfl/scoreboard?limit=9", 0], ["football/nfl/news", 0], ["../../x", 0]]) {
      const before = asked.length;
      await r.call(`espn=${encodeURIComponent(path)}`);
      assert.equal(asked.length > before, !!ok, path);
    }
  } finally { globalThis.fetch = real; claude.restore(); }
});

test("the same save arriving twice is one bet, and a retry can carry a correction", async () => {
  const r = relay(), one = bet({ key: "a1b2-c3" });
  const [first, second] = await Promise.all([r.json("uploads=1", one), r.json("uploads=1", one)]);
  assert.equal(first.upload.n, second.upload.n);
  const fixed = bet({ key: "a1b2-c3" }); fixed.bets[0].legs[0] = { ...leg, line: 2.5 };
  assert.equal((await r.json("uploads=1", fixed)).upload.n, first.upload.n);
  const { uploads } = await r.json("uploads=1");
  assert.deepEqual(uploads.map(u => u.bets[0].legs[0].line), [2.5]);
  assert.doesNotMatch(JSON.stringify(uploads), /a1b2/);
  assert.notEqual((await r.json("uploads=1", bet({ key: "d4e5-f6" }))).upload.n, first.upload.n);
  // Removed, then saved again: it's a new bet.
  await r.json("uploads=1", { do: "remove", n: first.upload.n });
  assert.equal((await r.json("uploads=1", one)).status, 200);
  assert.equal((await r.json("uploads=1")).uploads.length, 2);
});

test("wrong passcodes are counted per IPv6 connection, not per address", async () => {
  const r = relay();
  for (let i = 0; i < 10; i++) assert.equal((await r.json("uploads=1", { do: "check" }, { pass: "nope nope", from: `2a00:23c5:1:2:${i}::1` })).status, 401);
  assert.equal((await r.json("uploads=1", { do: "check" }, { from: "2a00:23c5:1:2:ffff::1" })).why, "locked");
  assert.equal((await r.json("uploads=1", { do: "check" }, { from: "2a00:23c5:1:3::1" })).ok, true);
});
