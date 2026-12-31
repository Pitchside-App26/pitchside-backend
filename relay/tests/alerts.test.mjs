// node --test relay/tests/
import test from "node:test";
import assert from "node:assert/strict";
import { Alerts, TEST_MINUTES, cleanSubscription, encrypt, fromB64, toB64 } from "../alerts.js";
import worker from "../lower-leagues-worker.js";

// The worked example in RFC 8291 (section 5 and appendix A).
const RFC = {
  text: "When I grow up, I want to be a watermelon",
  senderPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  senderPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  sub: { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: {
    p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" } },
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

test("alerts are encrypted exactly as the standard's own example", async () => {
  const point = fromB64(RFC.senderPublic), curve = { name: "ECDH", namedCurve: "P-256" };
  const jwk = { kty: "EC", crv: "P-256", x: toB64(point.slice(1, 33)), y: toB64(point.slice(33)) };
  const sender = {
    publicKey: await crypto.subtle.importKey("jwk", jwk, curve, true, []),
    privateKey: await crypto.subtle.importKey("jwk", { ...jwk, d: RFC.senderPrivate }, curve, true, ["deriveBits"]),
  };
  assert.equal(toB64(await encrypt(RFC.sub, RFC.text, fromB64(RFC.salt), sender)), RFC.body);
});

test("only real push subscriptions are accepted, so nothing can be sent anywhere else", () => {
  assert.deepEqual(cleanSubscription({ ...RFC.sub, expirationTime: null }), RFC.sub);
  const at = endpoint => cleanSubscription({ ...RFC.sub, endpoint });
  for (const bad of ["http://fcm.googleapis.com/x", "https://evil.example/x", "https://fcm.googleapis.com.evil.example/x", "https://fcm.googleapis.com:8443/x", "nonsense"]) {
    assert.equal(at(bad), null, bad);
  }
  assert.equal(cleanSubscription({ ...RFC.sub, keys: { p256dh: "abc", auth: "abc" } }), null);
  assert.equal(cleanSubscription(null), null);
});

// Cloudflare's storage, in memory.
function memory() {
  const data = new Map();
  const storage = { alarm: null, get: async k => structuredClone(data.get(k)), put: async (k, v) => { data.set(k, structuredClone(v)); },
    setAlarm: async t => { storage.alarm = t; }, deleteAlarm: async () => { storage.alarm = null; } };
  return storage;
}
const ask = async (object, body) => (await object.fetch(new Request("https://alerts/", { method: "POST", body: JSON.stringify(body) }))).json();

test("a test queues its alerts, sends each once when due, signed with the key the phone was given", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 27, 12) });
  const storage = memory(), alerts = new Alerts({ storage }), calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { calls.push({ url, ...init }); return new Response(null, { status: 201 }); });
  const { key } = await ask(alerts, { do: "key" });
  assert.equal((await ask(new Alerts({ storage }), { do: "key" })).key, key);   // kept, not remade
  const { due } = await ask(alerts, { do: "test", subscription: RFC.sub });
  assert.deepEqual(due.map(d => (d.at - Date.now()) / 60e3), TEST_MINUTES);
  await ask(alerts, { do: "test", subscription: RFC.sub });                      // tapping twice doesn't double up
  for (let sent = 1; sent <= TEST_MINUTES.length; sent++) {
    t.mock.timers.setTime(storage.alarm);
    await alerts.alarm();
    assert.equal(calls.length, sent);
  }
  assert.equal(storage.alarm, null);
  await alerts.alarm();
  assert.equal(calls.length, TEST_MINUTES.length);
  const [, token, given] = /^vapid t=(.+), k=(.+)$/.exec(calls[0].headers.authorization);
  assert.equal(given, key);
  const [head, claim, signature] = token.split(".");
  const publicKey = await crypto.subtle.importKey("raw", fromB64(key), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, fromB64(signature), new TextEncoder().encode(`${head}.${claim}`)));
  assert.equal(JSON.parse(new TextDecoder().decode(fromB64(claim))).aud, "https://fcm.googleapis.com");
  assert.equal(calls[0].headers.urgency, "high");
  const { sent } = await ask(alerts, { do: "log", endpoint: RFC.sub.endpoint });
  assert.deepEqual(sent.map(s => s.status), [201, 201, 201, 201]);
});

test("stopping clears the queue", async () => {
  const storage = memory(), alerts = new Alerts({ storage });
  await ask(alerts, { do: "test", subscription: RFC.sub });
  assert.ok(storage.alarm);
  await ask(alerts, { do: "stop", subscription: RFC.sub });
  assert.equal(storage.alarm, null);
});

test("the relay takes alert requests from the tracker's page only, and scores still need GET", async () => {
  const alerts = new Alerts({ storage: memory() });
  const env = { ALERTS: { idFromName: name => name, get: () => ({ fetch: (url, init) => alerts.fetch(new Request(url, init)) }) } };
  const post = (origin, path = "/?alerts=1", body = '{"do":"key"}') => worker.fetch(new Request(`https://relay.test${path}`, { method: "POST", headers: { origin }, body }), env, {});
  const ok = await post("https://pitchside-app26.github.io");
  assert.equal(ok.status, 200);
  assert.equal(fromB64((await ok.json()).key).length, 65);
  assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.equal((await post("https://evil.example")).status, 403);
  assert.equal((await post("https://pitchside-app26.github.io", "/?alerts=1", "nonsense")).status, 400);
  assert.equal((await post("https://pitchside-app26.github.io", "/?date=20261227")).status, 405);
});

test("the relay says when it was last updated", async () => {
  const ask = env => worker.fetch(new Request("https://relay/?version=1"), env, {}).then(r => r.json());
  assert.deepEqual(await ask({ VERSION: { id: "x", tag: "", timestamp: "2026-12-31T17:30:00Z" } }), { updated: "2026-12-31T17:30:00Z" });
  assert.deepEqual(await ask({}), { updated: null });
});
