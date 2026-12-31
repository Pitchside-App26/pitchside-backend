// Pitchside live relay: a Cloudflare Worker (free plan) that passes LiveScore's
// live scores for the leagues ESPN doesn't cover to the bet tracker.
//
//   GET https://<your-worker>.workers.dev/?date=20261114
//   -> { "date": "20261114", "matches": [ { league, id, home, away, status, kickoff,
//        homeGoals, awayGoals, homeHT, awayHT, homeFT90, awayFT90 } ] }
//
// LiveScore refuses requests made from a web page, so the tracker can't call
// it directly; this Worker calls it from Cloudflare's servers instead, keeps
// only those leagues, and lets the tracker's site (and nobody else's) read
// the answer. Each date is cached for 8 seconds, so however often the page
// refreshes, LiveScore sees at most eight requests a minute.
//
// Setup: see relay/README.md. Cloudflare rebuilds the Worker from this folder
// whenever it changes on main; no pasting needed.

import { Alerts } from "./alerts.js";
import { Uploads, uploads, passcode } from "./uploads.js";
import { prices } from "./spreadex.js";
import { espnAllowed, espnText, liveScoreCorners, liveScoreDay } from "./feeds.js";
export { Alerts, Uploads };

const ALLOWED_ORIGIN = "https://pitchside-app26.github.io";
const CACHE_SECONDS = 8;
const ESPN_SECONDS = 5;   // ESPN's own copy is only a few seconds old
function respond(body, status, origin, cache = `max-age=${CACHE_SECONDS}`) {
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": cache };
  if (origin === ALLOWED_ORIGIN) {
    headers["access-control-allow-origin"] = ALLOWED_ORIGIN;
    headers["vary"] = "Origin";
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin");
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: origin === ALLOWED_ORIGIN ? {
        "access-control-allow-origin": ALLOWED_ORIGIN, "access-control-allow-methods": "GET, POST",
        "access-control-allow-headers": "content-type, authorization", "access-control-max-age": "86400", "vary": "Origin" } : {} });
    }
    // GET ?version=1: when this copy went live, as Cloudflare's build check on GitHub can't be relied on.
    if (request.method === "GET" && new URL(request.url).searchParams.has("version")) return respond({ updated: (env.VERSION || {}).timestamp || null }, 200, origin, "no-store");
    // POST ?alerts=1: alerts to the phone (alerts.js), for the tracker's page only.
    if (request.method === "POST" && new URL(request.url).searchParams.has("alerts")) {
      if (origin !== ALLOWED_ORIGIN) return respond({ error: "not from the tracker" }, 403, origin);
      if (!env.ALERTS) return respond({ error: "alerts aren't set up" }, 503, origin);
      const text = await request.text();
      if (text.length > 150e3) return respond({ error: "too long" }, 413, origin);
      let ask;
      try { ask = JSON.parse(text); } catch (e) { return respond({ error: "not JSON" }, 400, origin); }
      if (ask && ask.do === "follow") {   // leaving bets here needs the passcode, like everything else that's only for Dan
        const allowed = await passcode(env, request);
        if (!allowed.ok) return respond(await allowed.json(), allowed.status, origin, "no-store");
      } else if (text.length > 4000) return respond({ error: "too long" }, 413, origin);
      const answer = await env.ALERTS.get(env.ALERTS.idFromName("alerts")).fetch("https://alerts/", { method: "POST", body: text });
      return respond(await answer.json(), answer.status, origin, "no-store");
    }
    // ?uploads and ?read: bet slips uploaded on My bets (uploads.js).
    const query = new URL(request.url).searchParams;
    if (query.has("uploads") || (query.has("read") && request.method === "POST")) {
      if (request.method === "POST" && origin !== ALLOWED_ORIGIN) return respond({ error: "not from the tracker" }, 403, origin);
      return uploads(request, env, ctx, origin === ALLOWED_ORIGIN ? { "access-control-allow-origin": ALLOWED_ORIGIN, "vary": "Origin" } : {});
    }
    // ?prices: SpreadEx's over 1.5 prices for the goals page (spreadex.js). Never cached by the browser.
    if (query.has("prices")) {
      if (request.method === "POST" && origin !== ALLOWED_ORIGIN) return respond({ error: "not from the tracker" }, 403, origin);
      return prices(request, ctx, (body, status = 200) => respond(body, status, origin, "no-store"), async () => {
        const answer = await passcode(env, request);
        return answer.ok ? null : respond(await answer.json(), answer.status, origin, "no-store");
      });
    }
    if (request.method !== "GET") return respond({ error: "GET only" }, 405, origin);

    // ?espn=<path after /apis/site/v2/sports/>: ESPN's scoreboard or match summary, cached 5 s.
    const espn = new URL(request.url).searchParams.get("espn") || "";
    if (espn) {
      if (!espnAllowed(espn)) return respond({ error: "not an ESPN page the tracker reads" }, 400, origin);
      const key = new Request(`https://relay.cache/espn/${espn}`);
      let text = await (await caches.default.match(key))?.text?.();
      if (!text) {
        try { text = await espnText(espn); } catch (e) { return respond({ error: e.message }, 502, origin); }
        ctx.waitUntil(caches.default.put(key, new Response(text, { headers: { "cache-control": `max-age=${ESPN_SECONDS}` } })));
      }
      const headers = { "content-type": "application/json; charset=utf-8", "cache-control": `max-age=${ESPN_SECONDS}` };
      if (origin === ALLOWED_ORIGIN) { headers["access-control-allow-origin"] = ALLOWED_ORIGIN; headers["vary"] = "Origin"; }
      return new Response(text, { status: 200, headers });
    }

    // ?stats=<LiveScore event id>: corners in each half, as [[home, away] 1st half, [home, away] 2nd half].
    // LiveScore's PStat lists each team's stats by half ("1", "2"); Cos is corners. Empty before kick-off.
    const stats = new URL(request.url).searchParams.get("stats") || "";
    if (stats) {
      if (!/^\d{1,12}$/.test(stats)) return respond({ error: "stats must be a LiveScore event id" }, 400, origin);
      const key = new Request(`https://relay.cache/stats-${stats}`);
      let out = await (await caches.default.match(key))?.json?.();
      if (!out) {
        try { out = await liveScoreCorners(stats); } catch (e) { return respond({ error: e.message }, 502, origin); }
        ctx.waitUntil(caches.default.put(key, new Response(JSON.stringify(out), {
          headers: { "cache-control": `max-age=${CACHE_SECONDS}` } })));
      }
      return respond(out, 200, origin);
    }

    const date = new URL(request.url).searchParams.get("date") || "";
    if (!/^\d{8}$/.test(date)) return respond({ error: "add ?date=YYYYMMDD" }, 400, origin);

    // One LiveScore request per date per 8 seconds, whoever is asking.
    const cacheKey = new Request(`https://relay.cache/${date}`);
    const cache = caches.default;
    let body = await (await cache.match(cacheKey))?.json?.();
    if (!body) {
      try { body = await liveScoreDay(date); } catch (e) { return respond({ error: e.message }, 502, origin); }
      ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(body), {
        headers: { "cache-control": `max-age=${CACHE_SECONDS}` } })));
    }
    return respond(body, 200, origin);
  },
};
