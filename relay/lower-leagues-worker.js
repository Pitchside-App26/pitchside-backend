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
export { Alerts, Uploads };

const ALLOWED_ORIGIN = "https://pitchside-app26.github.io";
const CACHE_SECONDS = 8;
const ESPN_SECONDS = 5;   // ESPN's own copy is only a few seconds old
const LEAGUES = {
  "England|National League: North": "north",
  "England|National League: South": "south",
  "Scotland|League 1": "sco3",
  "Scotland|League 2": "sco4",
  "Netherlands|Eerste Divisie": "ned2",  // ESPN has it too, but corners per half come from LiveScore
  // Leagues ESPN covers, also passed on for bets that need corners per half
  // (only legs that name these as their league use them).
  "England|Premier League": "eng1", "England|Championship": "eng2",
  "England|League One": "eng3", "England|League 1": "eng3", "England|League Two": "eng4", "England|League 2": "eng4",
  "Scotland|Premiership": "sco1", "Scotland|Championship": "sco2",
  // ESPN had a National League goal about 4 minutes late (28 Dec 2026): the page shows a goal as soon as either has it.
  "England|National League": "eng5",
};

// European football ESPN doesn't carry at all (13 Dec 2026: Anorthosis v AEL
// Limassol, Cyprus "1st Division"). Every league in these countries goes out as
// "other"; the tracker matches the clubs by name, so the league doesn't matter.
const OTHER_COUNTRIES = new Set([
  "Cyprus", "Israel", "Romania", "Bulgaria", "Croatia", "Serbia", "Poland", "Czech Republic", "Slovakia",
  "Slovenia", "Hungary", "Ukraine", "Malta", "Bosnia and Herzegovina", "Montenegro", "North Macedonia",
  "Albania", "Kosovo", "Georgia", "Armenia", "Azerbaijan", "Kazakhstan", "Moldova", "Belarus", "Lithuania",
  "Latvia", "Estonia", "Finland", "Iceland", "Republic of Ireland", "Northern Ireland", "Wales",
  "Luxembourg", "Faroe Islands", "Gibraltar", "San Marino",
]);

export function pickMatches(feed) {
  const num = v => (/^\d+$/.test(String(v ?? "").trim()) ? Number(v) : null);
  const out = [];
  for (const stage of (feed && feed.Stages) || []) {
    const league = LEAGUES[`${stage.Cnm}|${stage.Snm}`] || (OTHER_COUNTRIES.has(stage.Cnm) ? "other" : null);
    if (!league) continue;
    for (const e of stage.Events || []) {
      out.push({
        league,
        id: String(e.Eid),
        home: ((e.T1 || [])[0] || {}).Nm || "",
        away: ((e.T2 || [])[0] || {}).Nm || "",
        status: String(e.Eps ?? ""),          // "NS", "15:00", "23'", "HT", "FT", "AET", "Postp." ...
        kickoff: String(e.Esd ?? ""),         // YYYYMMDDhhmmss, UTC
        homeGoals: num(e.Tr1), awayGoals: num(e.Tr2),
        homeHT: num(e.Trh1), awayHT: num(e.Trh2),
        homeFT90: num(e.Tr1OR), awayFT90: num(e.Tr2OR),  // 90-minute score, when a match went to extra time
      });
    }
  }
  return out;
}

// ESPN pages the tracker reads. Browsers on the tracker's site get no CORS
// permission from ESPN (seen 18 Dec 2026: every request blocked, though a
// server's requests are answered), so they come through here. Only these three
// pages are passed on (a day's scores or the NFL's current week, one match, one
// club's squad): this is not an open proxy.
const ESPN_PATH = /^(football\/nfl\/scoreboard$|(soccer\/[a-z0-9._]{2,40}|football\/nfl)\/(scoreboard\?dates=\d{8}|summary\?event=\d{1,12}|teams\/\d{1,8}\/roster)$)/;
export const espnAllowed = path => ESPN_PATH.test(path);

// [[home, away] 1st half, [home, away] 2nd half] corners, or null before kick-off.
export function halfCorners(json) {
  const teams = (json && json.PStat) || [];
  if (teams.length < 2) return null;
  const cos = (team, half) => Number(((team || {})[half] || {}).Cos) || 0;
  return [[cos(teams[0], "1"), cos(teams[1], "1")], [cos(teams[0], "2"), cos(teams[1], "2")]];
}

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
    // POST ?alerts=1: alerts to the phone (alerts.js), for the tracker's page only.
    if (request.method === "POST" && new URL(request.url).searchParams.has("alerts")) {
      if (origin !== ALLOWED_ORIGIN) return respond({ error: "not from the tracker" }, 403, origin);
      if (!env.ALERTS) return respond({ error: "alerts aren't set up" }, 503, origin);
      const text = await request.text();
      if (text.length > 4000) return respond({ error: "too long" }, 413, origin);
      try { JSON.parse(text); } catch (e) { return respond({ error: "not JSON" }, 400, origin); }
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
        // ESPN now and then fails a request in a burst: try up to three times.
        let up;
        for (let attempt = 0; attempt < 3; attempt++) {
          up = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${espn}`, {
            headers: { "accept": "application/json", "user-agent": "Mozilla/5.0 (pitchside bet tracker relay)" },
          });
          if (up.ok) break;
          await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
        }
        if (!up.ok) return respond({ error: `ESPN answered ${up.status}` }, 502, origin);
        text = await up.text();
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
        const up = await fetch(`https://prod-public-api.livescore.com/v1/api/app/statistics/soccer/${stats}`, {
          headers: { "accept": "application/json", "user-agent": "Mozilla/5.0 (pitchside bet tracker relay)" },
        });
        if (!up.ok) return respond({ error: `LiveScore answered ${up.status}` }, 502, origin);
        out = { event: stats, corners: halfCorners(await up.json()) };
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
      const upstream = await fetch(`https://prod-public-api.livescore.com/v1/api/app/date/soccer/${date}/0`, {
        headers: { "accept": "application/json", "user-agent": "Mozilla/5.0 (pitchside bet tracker relay)" },
      });
      if (!upstream.ok) return respond({ error: `LiveScore answered ${upstream.status}` }, 502, origin);
      body = { date, fetched: new Date().toISOString(), matches: pickMatches(await upstream.json()) };
      ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(body), {
        headers: { "cache-control": `max-age=${CACHE_SECONDS}` } })));
    }
    return respond(body, 200, origin);
  },
};
