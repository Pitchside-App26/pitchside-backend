// Alerts for My bets: sends notifications to Dan's phone by Web Push, the
// browser standard (RFC 8030/8291/8292), so no other service or app is needed.
//
// Two things are sent: news of the bets the phone has left here to be followed
// (follow.js: one pick left, won, lost, a match called off), and a delivery
// test, four alerts over an hour, to see whether they reach a locked phone.
//
// The signing keys are made here on first use and never leave Cloudflare's
// storage. A phone's push address is kept while it has bets here or a test
// running; its picks are never sent to anyone but that phone.

import { Follower, cleanBets, merge, over } from "./follow.js";

export const TEST_MINUTES = [1, 10, 30, 60];
const MAX_WAITING = 40;       // alerts queued at once, whoever is asking
const LOG_KEPT = 40;
const MOST_PHONES = 5;
// Where browsers' push services live. Nothing is ever sent anywhere else.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /\.notify\.windows\.com$/];
// Push services ask for a contact address; this one is deliberately generic.
const CONTACT = "mailto:push@example.com";

const enc = new TextEncoder();
export const toB64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromB64 = text => Uint8Array.from(atob(String(text).replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

// A browser's push subscription, checked and cut down to what's needed; null if it isn't one.
export function cleanSubscription(sub) {
  try {
    const url = new URL(sub.endpoint), { p256dh, auth } = sub.keys;
    if (url.protocol !== "https:" || url.port || url.href.length > 1000 || !PUSH_HOSTS.some(h => h.test(url.hostname))) return null;
    if (fromB64(p256dh).length !== 65 || fromB64(auth).length !== 16) return null;
    return { endpoint: url.href, keys: { p256dh, auth } };
  } catch (e) { return null; }
}

async function hkdf(salt, secret, info, bytes) {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

// RFC 8291: only the phone's browser can read the result. salt and sender are for the tests.
export async function encrypt(sub, text, salt = crypto.getRandomValues(new Uint8Array(16)), sender = null) {
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const mine = sender || await crypto.subtle.generateKey(curve, true, ["deriveBits"]);
  const minePublic = new Uint8Array(await crypto.subtle.exportKey("raw", mine.publicKey));
  const theirPublic = fromB64(sub.keys.p256dh);
  const theirs = await crypto.subtle.importKey("raw", theirPublic, curve, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, mine.privateKey, 256));
  const secret = await hkdf(fromB64(sub.keys.auth), shared, join(enc.encode("WebPush: info\0"), theirPublic, minePublic), 32);
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, secret, enc.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const iv = await hkdf(salt, secret, enc.encode("Content-Encoding: nonce\0"), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, join(enc.encode(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, minePublic.length]), minePublic, body);
}

// RFC 8292: proves to the push service that the alert comes from the site the phone signed up to.
export async function authorization(endpoint, keys, now = Date.now()) {
  const part = value => toB64(enc.encode(JSON.stringify(value)));
  const claim = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: CONTACT })}`;
  const key = await crypto.subtle.importKey("jwk", keys.private, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(claim));
  return `vapid t=${claim}.${toB64(signature)}, k=${keys.public}`;
}

// Sends one alert; returns the push service's status (201 is accepted).
async function send(sub, message, keys) {
  const response = await fetch(sub.endpoint, {
    method: "POST",
    headers: { "authorization": await authorization(sub.endpoint, keys), "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream", "ttl": "3600", "urgency": "high" },
    body: await encrypt(sub, JSON.stringify(message)),
  });
  return response.status;
}

// A push service that's busy or out of reach gets another two goes.
async function deliver(sub, message, keys) {
  let status = 0;
  for (const wait of [0, 1500, 5000]) {
    if (wait) await new Promise(r => setTimeout(r, wait));
    try { status = await send(sub, message, keys); } catch (e) { status = 0; }
    if (status && status !== 429 && status < 500) break;
  }
  return status;
}

// One object holds the keys, the test queue and each phone's bets. Its alarm
// wakes it when a test alert is due or the bets need looking at.
export class Alerts {
  constructor(state) { this.storage = state.storage; this.follower = new Follower(); }

  async keys() {
    let keys = await this.storage.get("keys");
    if (!keys) {
      const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      keys = { public: toB64(await crypto.subtle.exportKey("raw", pair.publicKey)), private: await crypto.subtle.exportKey("jwk", pair.privateKey) };
      await this.storage.put("keys", keys);
    }
    return keys;
  }

  async fetch(request) {
    const ask = await request.json();
    if (ask.do === "key") return Response.json({ key: (await this.keys()).public });
    if (ask.do === "log") {
      const log = (await this.storage.get("log")) || [];
      return Response.json({ sent: log.filter(x => x.endpoint === ask.endpoint).map(({ endpoint, ...entry }) => entry) });
    }
    if (ask.do === "follow") {
      const sub = cleanSubscription(ask.subscription), bets = cleanBets(ask.bets);
      if (!sub || !bets) return Response.json({ error: "those bets don't make sense" }, { status: 400 });
      const phones = (await this.storage.get("phones")) || {}, now = Date.now();
      if (!phones[sub.endpoint] && Object.keys(phones).length >= MOST_PHONES) return Response.json({ error: "too many phones" }, { status: 429 });
      const kept = merge((phones[sub.endpoint] || { bets: [] }).bets, bets, now);
      if (kept.length) phones[sub.endpoint] = { sub, bets: kept }; else delete phones[sub.endpoint];
      await this.storage.put("phones", phones);
      if (kept.length) { await this.storage.put("look", now); await this.wake(); }
      return Response.json({ following: kept.length });
    }
    if (ask.do === "test" || ask.do === "stop") {
      const sub = cleanSubscription(ask.subscription);
      if (!sub) return Response.json({ error: "not a push subscription" }, { status: 400 });
      // A new test replaces this phone's old one.
      const waiting = ((await this.storage.get("waiting")) || []).filter(w => w.sub.endpoint !== sub.endpoint);
      const now = Date.now();
      const mine = ask.do === "stop" ? [] : TEST_MINUTES.map((m, i) => ({ id: `${now}-${i + 1}`, at: now + m * 60e3, n: i + 1, of: TEST_MINUTES.length, sub }));
      if (waiting.length + mine.length > MAX_WAITING) return Response.json({ error: "too many tests at once" }, { status: 429 });
      if (ask.do === "stop") {
        const { [sub.endpoint]: gone, ...phones } = (await this.storage.get("phones")) || {};
        if (gone) await this.storage.put("phones", phones);
      }
      await this.storage.put("waiting", [...waiting, ...mine]);
      await this.wake();
      return Response.json({ due: mine.map(({ id, at }) => ({ id, at })) });
    }
    return Response.json({ error: "unknown request" }, { status: 400 });
  }

  // Sets the alarm for whichever comes first.
  async wake() {
    const waiting = (await this.storage.get("waiting")) || [], look = await this.storage.get("look");
    const next = Math.min(...waiting.map(w => w.at), look || Infinity);
    if (next < Infinity) await this.storage.setAlarm(Math.max(next, Date.now() + 100));
    else await this.storage.deleteAlarm();
  }

  async note(entries) {
    if (entries.length) await this.storage.put("log", [...((await this.storage.get("log")) || []), ...entries].slice(-LOG_KEPT));
  }

  async alarm() {
    const now = Date.now(), waiting = (await this.storage.get("waiting")) || [], look = await this.storage.get("look");
    const due = waiting.filter(w => w.at <= now + 1000), looking = look && look <= now + 1000;
    // Off the queue before sending: an alarm that fails is run again, and an alert must not go twice.
    if (due.length) await this.storage.put("waiting", waiting.filter(w => w.at > now + 1000));
    if (looking) await this.storage.put("look", now + 2 * 60e3);   // moved below, once it's known when; until then, if this fails
    await this.wake();
    await Promise.all([this.test(due), looking ? this.look() : null]);
    await this.wake();
  }

  async test(due) {
    if (!due.length) return;
    const keys = await this.keys();
    await this.note(await Promise.all(due.map(async w => {
      const at = Date.now();
      let status;
      try { status = await send(w.sub, { kind: "test", id: w.id, n: w.n, of: w.of, sent: at }, keys); }
      catch (e) { status = 0; }
      return { id: w.id, at, status, endpoint: w.sub.endpoint };
    })));
  }

  // Looks at every followed bet and sends what's new.
  async look() {
    const before = (await this.storage.get("phones")) || {}, now = Date.now(), all = Object.values(before).flatMap(p => p.bets);
    let found;
    try { found = await this.follower.check(all, now); }
    catch (e) { console.error("couldn't check the bets", e); return; }   // tried again in a couple of minutes
    // The phone may have sent a new list meanwhile: only bets it still has are changed or spoken of.
    const phones = (await this.storage.get("phones")) || {}, out = [];
    let next = Infinity, asked = false;
    for (const [endpoint, phone] of Object.entries(phones)) {
      phone.bets = phone.bets.map(bet => {
        const i = all.findIndex(b => b.id === bet.id && b.sign === bet.sign && (before[endpoint] || { bets: [] }).bets.includes(b));
        if (i < 0) { asked = true; return bet; }
        next = Math.min(next, found[i].next);
        out.push(...found[i].alerts.map(message => ({ sub: phone.sub, message })));
        return all[i];
      }).filter(bet => !over(bet, now));
      if (!phone.bets.length) delete phones[endpoint];
    }
    // Written down as told before sending, for the same reason as the tests.
    await this.storage.put("phones", phones);
    await this.storage.put("look", asked ? Date.now() : next < Infinity ? next : 0);
    if (!out.length) return;
    const keys = await this.keys(), gone = new Set();
    await this.note(await Promise.all(out.map(async ({ sub, message }) => {
      const status = await deliver(sub, message, keys);
      if (status === 404 || status === 410) gone.add(sub.endpoint);   // alerts were turned off on that phone
      return { id: message.id, title: message.title, at: message.sent, status, endpoint: sub.endpoint };
    })));
    if (gone.size) await this.storage.put("phones", Object.fromEntries(Object.entries((await this.storage.get("phones")) || {}).filter(([endpoint]) => !gone.has(endpoint))));
  }
}
