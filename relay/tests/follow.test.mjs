// node --test relay/tests/
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Alerts } from "../alerts.js";
import { cleanBets, stateOf } from "../follow.js";
import worker from "../lower-leagues-worker.js";

const SUB = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: {
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" } };
const MINUTE = 60e3, KICKOFF = Date.UTC(2026, 11, 30, 15);

test("the relay's copy of the app's code is up to date (node relay/copy-shared.mjs)", () => {
  for (const file of ["tracker-core.js", "scores.js"]) {
    const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
    assert.ok(read(`../shared/${file}`) === read(`../../nfl_prop_engine/site/${file}`), `${file} differs`);
  }
});

test("only picks are kept: no stakes, returns or prices", () => {
  const [bet] = cleanBets([{ id: "a", kind: "Football Accumulator", stake: 5, ret: 130, odds: "25/1", dates: ["20261230", "nonsense"],
    legs: [{ sport: "soccer", type: "goals", home: "Leeds", away: "Hull", date: "20261230", league: "eng.2", side: "over", line: 1.5, price: 1.2, stake: 5 }] }]);
  assert.deepEqual(bet, { id: "a", kind: "Football Accumulator", dates: ["20261230"],
    legs: [{ sport: "soccer", type: "goals", home: "Leeds", away: "Hull", date: "20261230", league: "eng.2", side: "over", line: 1.5 }] });
  assert.equal(cleanBets("x"), null);
  assert.equal(cleanBets([{ id: "a", legs: [] }]), null);
  assert.equal(cleanBets([null]), null);
  assert.deepEqual(cleanBets([]), []);
});

test("where a bet stands, and when that can't be known", () => {
  const row = (status, more) => ({ status, leg: { type: "goals" }, ...more }), hand = { leg: { type: "other" } };
  assert.equal(stateOf([row("won"), row("lost"), row("unknown", { late: true })]), "lost");
  assert.equal(stateOf([row("won"), row("won"), row("pending")]), "last");
  assert.equal(stateOf([row("won"), row("pending"), row("winning")]), "open");
  assert.equal(stateOf([row("won"), row("void")]), "won");
  assert.equal(stateOf([row("void"), row("void")]), "void");
  assert.equal(stateOf([row("pending")]), "open");            // a single isn't "down to one"
  assert.equal(stateOf([row("won"), row("unknown")]), null);
  assert.equal(stateOf([row("won"), row("unknown", { late: true })]), null);
  assert.equal(stateOf([row("won"), row("unknown", hand)]), "last");
});

// ── An afternoon, through the real thing: storage, alarm, feeds and all ──
const memory = () => {
  const data = new Map(), storage = { alarm: null, get: async k => structuredClone(data.get(k)), put: async (k, v) => { data.set(k, structuredClone(v)); },
    setAlarm: async t => { storage.alarm = t; }, deleteAlarm: async () => { storage.alarm = null; } };
  return storage;
};
const event = (id, home, away, s, t = KICKOFF) => ({ id: String(id), date: new Date(t).toISOString(),
  status: { displayClock: s.clock || "", period: s.period ?? (s.state === "in" ? 2 : 0), type: { name: s.name || "", state: s.state, completed: s.state === "post", detail: s.clock || "", shortDetail: s.clock || "" } },
  competitions: [{ competitors: [["home", home, s.score[0]], ["away", away, s.score[1]]].map(([homeAway, name, score]) => (
    { homeAway, score: String(score), team: { displayName: name, shortDisplayName: name, name } })) }] });
const pre = { state: "pre", score: [0, 0] }, on = (h, a, clock = "60'") => ({ state: "in", score: [h, a], clock }), ft = (h, a) => ({ state: "post", score: [h, a], name: "STATUS_FULL_TIME" });

// `games` is what ESPN says now: { "Leeds v Hull": state }. Returns the pieces a test drives.
function afternoon(t, games, start = KICKOFF - 20 * MINUTE) {
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const storage = memory(), alerts = new Alerts({ storage }), sent = [], asked = [], world = { games, down: false, status: 201 };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    url = String(url);
    if (url.startsWith("https://fcm")) { sent.push(init); return new Response(null, { status: world.status }); }
    asked.push(url);
    if (world.down) throw new Error("no answer");
    if (url.includes("/scoreboard?dates=20261230") && url.includes("/eng.1/")) {
      return Response.json({ events: Object.entries(world.games).map(([name, s], i) => event(i + 1, ...name.split(" v "), s)) });
    }
    return Response.json(url.includes("livescore") ? { Stages: [] } : { events: [] });
  });
  const said = [];
  // The words are encrypted by the time they're sent, so they're read on their way in.
  const check = alerts.follower.check.bind(alerts.follower);
  alerts.follower.check = async (...a) => { const r = await check(...a); said.push(...r.flatMap(x => x.alerts)); return r; };
  const post = async body => (await alerts.fetch(new Request("https://alerts/", { method: "POST", body: JSON.stringify(body) }))).json();
  return { storage, sent, asked, world, said, post,
    follow: bets => post({ do: "follow", subscription: SUB, bets }),
    async tick() { t.mock.timers.setTime(Math.max(Date.now(), storage.alarm)); await alerts.alarm(); return said.splice(0); },
    async run(n) { const all = []; for (let i = 0; i < n && storage.alarm; i++) all.push(...await this.tick()); return all; } };
}
const over15 = (...names) => ({ id: "b1", kind: "Football Accumulator", dates: ["20261230"], legs: names.map(n => {
  const [home, away] = n.split(" v "); return { sport: "soccer", type: "goals", league: "eng.1", date: "20261230", home, away, side: "over", line: 1.5 }; }) });

test("down to one, then won: each said once, after two checks agree", async t => {
  const day = afternoon(t, { "Leeds v Hull": pre, "Everton v Fulham": pre, "Arsenal v Spurs": pre });
  assert.deepEqual(await day.follow([over15("Leeds v Hull", "Everton v Fulham", "Arsenal v Spurs")]), { following: 1 });
  assert.deepEqual(await day.tick(), []);
  assert.equal(day.storage.alarm, KICKOFF + 30e3);               // nothing to see until kick-off
  day.world.games = { "Leeds v Hull": on(1, 1), "Everton v Fulham": on(1, 0), "Arsenal v Spurs": on(0, 0) };
  assert.deepEqual(await day.run(3), []);
  assert.equal(day.storage.alarm - Date.now(), 30e3);
  day.world.games["Everton v Fulham"] = on(2, 0);
  assert.deepEqual(await day.tick(), []);                        // seen once: might be ruled out
  const [one, ...more] = await day.tick();
  assert.equal(one.title, "One left: Over 1.5 goals treble");
  assert.equal(one.body, "2 landed. Last one: Arsenal v Spurs, over 1.5 goals. 2 more goals (0–0, 60').");
  assert.deepEqual(more, []);
  assert.deepEqual(await day.run(5), []);
  day.world.games["Arsenal v Spurs"] = on(1, 1, "88'");
  const won = await day.run(4);
  assert.deepEqual(won.map(a => [a.title, a.body, a.id]), [["Won: Over 1.5 goals treble", "All 3 landed.", "bet-b1"]]);
  assert.equal(day.sent.length, 2);
  assert.deepEqual(await day.run(40), []);
  assert.equal(day.storage.alarm, null);                         // and then it sleeps
  await day.follow([over15("Leeds v Hull", "Everton v Fulham", "Arsenal v Spurs")]);   // the phone sends it again tomorrow
  assert.deepEqual(await day.run(5), []);
  const { sent } = await day.post({ do: "log", endpoint: SUB.endpoint });
  assert.deepEqual(sent.map(s => [s.title, s.status]), [["One left: Over 1.5 goals treble", 201], ["Won: Over 1.5 goals treble", 201]]);
});

test("a goal ruled out between checks says nothing; one ruled out after the alert is owned up to", async t => {
  const day = afternoon(t, { "Leeds v Hull": on(1, 0), "Everton v Fulham": on(2, 0) }, KICKOFF + 70 * MINUTE), bet = over15("Leeds v Hull", "Everton v Fulham");
  await day.follow([bet]);
  assert.deepEqual(await day.run(2), []);                        // already down to one when it was added: he can see that
  day.world.games["Leeds v Hull"] = on(2, 0);
  await day.tick();
  day.world.games["Leeds v Hull"] = on(1, 0);
  assert.deepEqual(await day.run(3), []);
  day.world.games["Leeds v Hull"] = on(2, 0);
  assert.deepEqual((await day.run(2)).map(a => a.title), ["Won: Over 1.5 goals double"]);
  day.world.games["Leeds v Hull"] = on(1, 0, "80'");
  const [sorry] = await day.run(2);
  assert.equal(sorry.title, "Not over yet: Over 1.5 goals double");
  assert.match(sorry.body, /^Ignore the last alert: the scores have been corrected\. 1 landed\. Last one: Leeds v Hull/);
  day.world.games = { "Leeds v Hull": ft(1, 0), "Everton v Fulham": ft(2, 0) };
  const [lost] = await day.run(2);
  assert.deepEqual([lost.title, lost.body], ["Lost: Over 1.5 goals double", "Leeds v Hull, over 1.5 goals (1–0) missed. 1 of 2 had landed."]);
});

test("a match called off is said once, before kick-off, and the bet carries on without it", async t => {
  const day = afternoon(t, { "Leeds v Hull": pre, "Everton v Fulham": pre, "Arsenal v Spurs": pre }, KICKOFF - 6 * 60 * MINUTE);
  await day.follow([over15("Leeds v Hull", "Everton v Fulham", "Arsenal v Spurs")]);
  await day.tick();
  assert.equal(day.storage.alarm - Date.now(), 30 * MINUTE);
  day.world.games["Leeds v Hull"] = { state: "post", score: [0, 0], name: "STATUS_POSTPONED" };
  const [off, ...more] = await day.run(4);
  assert.deepEqual([off.title, off.body], ["Called off: Leeds v Hull", "Over 1.5 goals treble: that pick is usually void, so the other 2 carry on."]);
  assert.deepEqual(more, []);
  day.world.games = { "Leeds v Hull": day.world.games["Leeds v Hull"], "Everton v Fulham": ft(2, 0), "Arsenal v Spurs": ft(1, 1) };
  t.mock.timers.setTime(KICKOFF + 120 * MINUTE);
  assert.deepEqual((await day.run(3)).map(a => a.body), ["2 landed, 1 void."]);
});

test("while the scores are down nothing is said, and old ones prove nothing", async t => {
  const day = afternoon(t, { "Leeds v Hull": on(2, 0), "Everton v Fulham": on(1, 0), "Arsenal v Spurs": on(0, 0) }, KICKOFF + 50 * MINUTE);
  await day.follow([over15("Leeds v Hull", "Everton v Fulham", "Arsenal v Spurs")]);
  await day.run(2);
  day.world.games["Everton v Fulham"] = on(2, 0);
  await day.tick();                                              // seen once...
  day.world.down = true;
  t.mock.method(globalThis, "setTimeout", (fn) => { queueMicrotask(fn); return 0; });   // the feeds' own retries, without the wait
  assert.deepEqual(await day.run(3), []);                        // ...and the copy kept from then isn't a second look
  assert.ok(day.storage.alarm);
  day.world.down = false;
  assert.deepEqual((await day.run(3)).map(a => a.title), ["One left: Over 1.5 goals treble"]);
});

test("a match no feed has isn't searched for on every check, and a found one only in its own league", async t => {
  const day = afternoon(t, { "Leeds v Hull": on(1, 0), "Everton v Fulham": on(1, 0) }, KICKOFF + 30 * MINUTE), bet = over15("Leeds v Hull", "Everton v Fulham", "Nowhere v Nobody");
  for (const l of bet.legs) l.league = null;
  await day.follow([bet]);
  await day.tick();
  assert.ok(day.asked.length <= 40, `${day.asked.length} requests`);
  day.asked.length = 0;
  await day.run(4);
  assert.ok(day.asked.length <= 12, `${day.asked.length} requests in four checks`);
  day.world.games = { "Leeds v Hull": ft(1, 0), "Everton v Fulham": ft(2, 0) };
  assert.deepEqual((await day.run(4)).map(a => a.title), ["Lost: Over 1.5 goals treble"]);
});

test("a bet taken off the phone's list is forgotten, turning alerts off forgets them all, and a dead address is dropped", async t => {
  const day = afternoon(t, { "Leeds v Hull": on(2, 0), "Everton v Fulham": on(1, 0) }, KICKOFF + 30 * MINUTE), bet = over15("Leeds v Hull", "Everton v Fulham");
  await day.follow([bet, { ...bet, id: "b2" }]);
  await day.run(2);
  await day.follow([bet]);
  assert.equal((await day.storage.get("phones"))[SUB.endpoint].bets.length, 1);
  assert.ok((await day.storage.get("phones"))[SUB.endpoint].bets[0].told);      // what was known about it is kept
  await day.post({ do: "stop", subscription: SUB });
  assert.deepEqual(await day.storage.get("phones"), {});
  await day.follow([bet]);
  await day.run(2);
  day.world.status = 410;
  day.world.games["Everton v Fulham"] = on(2, 0);
  await day.run(3);
  assert.equal(day.sent.length, 1);
  assert.deepEqual(await day.storage.get("phones"), {});
});

test("leaving bets with the relay needs the passcode", async t => {
  const alerts = new Alerts({ storage: memory() }), seen = [];
  const env = { ANTHROPIC_API_KEY: "x", UPLOAD_PASSCODE: "long enough",
    ALERTS: { idFromName: n => n, get: () => ({ fetch: (url, init) => alerts.fetch(new Request(url, init)) }) },
    UPLOADS: { idFromName: n => n, get: () => ({ fetch: async (url, init) => { const { pass } = JSON.parse(init.body); seen.push(pass); return pass === "long enough" ? Response.json({ ok: true }) : Response.json({ error: "no", why: "passcode" }, { status: 401 }); } }) } };
  const post = pass => worker.fetch(new Request("https://relay.test/?alerts=1", { method: "POST", headers: { origin: "https://pitchside-app26.github.io", authorization: `Bearer ${pass}` },
    body: JSON.stringify({ do: "follow", subscription: SUB, bets: [over15("Leeds v Hull")] }) }), env, {});
  assert.equal((await post("wrong")).status, 401);
  assert.equal(await alerts.storage.get("phones"), undefined);
  assert.deepEqual(await (await post("long enough")).json(), { following: 1 });
  assert.deepEqual(seen, ["wrong", "long enough"]);
});
