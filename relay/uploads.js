// Bet-slip uploads from My bets.
//
//   POST ?read=1      screenshots in, Claude's reading streamed straight back
//   POST ?uploads=1   { do: "check" | "save" | "remove" }
//   GET  ?uploads=1   the saved bets, for My bets and the weekly reports
//
// The first two need Dan's passcode, so nobody else can spend his Claude
// credit or change his bets. Screenshots are passed on, never kept. Bets can
// be read by anyone, like the ones in bets.json, so stakes and returns are
// never accepted: anything not listed in clean() below is thrown away.
//
// Two secrets, set in Cloudflare (relay/README.md): ANTHROPIC_API_KEY and
// UPLOAD_PASSCODE. Until both are there, My bets offers the GitHub upload.

import READER from "./slip-prompt.js";

const CLAUDE = "https://api.anthropic.com/v1/messages";
const MAX_BYTES = 25e6;             // Claude takes 32 MB; phones send a tenth of this
const SHORTEST_PASSCODE = 8;
const WRONG_TRIES = 10;             // per address per hour
const READS_A_DAY = 60;             // a stop on runaway spending, far above real use
const KEEP_DAYS = 60;
const HOUR = 3600e3, DAY = 24 * HOUR;

const enc = new TextEncoder();
const secret = value => String(value || "").trim();   // a pasted key often brings a space with it
export function missing(env) {
  return [secret(env.ANTHROPIC_API_KEY) ? null : "key", secret(env.UPLOAD_PASSCODE).length >= SHORTEST_PASSCODE ? null : "passcode"].filter(Boolean);
}

// ── What a saved bet may hold ──
const text = max => v => (typeof v === "string" ? v.slice(0, max) : null);
const number = v => (typeof v === "number" && Number.isFinite(v) ? v : null);
const LEG = { sport: text(10), type: text(20), date: text(8), home: text(80), away: text(80), league: text(40), side: text(10), line: number,
  pick: text(10), player: text(80), stat: text(30), sub: v => (v === true ? true : null), half: number, goals: number, corners: number, price: number,
  game: text(12), team: text(80), label: text(200), note: text(80) };
const DRAFT_LEG = { player: text(80), player_raw: text(80), sub_on: v => v === true, team: text(80), game: text(170), competition: text(80), date: text(10),
  market: text(40), market_text: text(200), side: text(10), book_line: number, odds_text: text(20), book_price: number, bet_builder_group: text(20) };
const DRAFT_SLIP = { sport: text(10), bet_type: text(20), bookmaker: text(40), total_odds_text: text(20), total_odds_decimal: number };

// Only the named fields, each checked; empty ones are dropped, or kept as null.
function only(fields, from, keepNull) {
  const out = {};
  for (const [name, check] of Object.entries(fields)) {
    const value = from && typeof from === "object" ? check(from[name]) : null;
    if (value !== null || keepNull) out[name] = value;
  }
  return out;
}
// A pick to follow for the alerts (follow.js): what it is, not what it paid.
export function cleanLeg(leg) {
  const { price, note, ...pick } = only({ ...LEG, min: number }, leg);
  return pick;
}
const list = (v, most) => (Array.isArray(v) && v.length && v.length <= most ? v : null);

// { bets, draft } as they'll be stored, or null if they don't make sense.
export function clean(ask) {
  const bets = list(ask.bets, 30), slips = list((ask.draft || {}).slips, 30);
  if (!bets || !slips || slips.length !== bets.length || ![...bets, ...slips].every(b => b && list(b.legs, 60))) return null;
  return {
    bets: bets.map(b => ({
      book: text(40)(b.book) || "Bookmaker", kind: text(40)(b.kind) || "Bet", odds: text(20)(b.odds) || "",
      dates: (Array.isArray(b.dates) ? b.dates : []).filter(d => /^\d{8}$/.test(d)).slice(0, 14),
      legs: b.legs.map(l => only(LEG, l)),
    })),
    draft: { version: 1, slips: slips.map(s => ({ ...only(DRAFT_SLIP, s, true), legs: s.legs.map(l => only(DRAFT_LEG, l, true)) })) },
  };
}

// ── Storage and the passcode ──
async function same(a, b) {   // takes as long whether they differ at the start or the end
  const [x, y] = await Promise.all([a, b].map(async v => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(v)))));
  return x.reduce((d, v, i) => d | (v ^ y[i]), 0) === 0;
}
const say = (body, status = 200) => Response.json(body, { status });

export class Uploads {
  constructor(state, env) { this.storage = state.storage; this.env = env; }

  // null if the passcode is right, otherwise the refusal.
  async refuse(pass, from) {
    const now = Date.now(), all = (await this.storage.get("wrong")) || {};
    const wrong = Object.fromEntries(Object.entries(all).filter(([, w]) => now - w.since < HOUR).slice(-300));
    from = from.includes(":") ? from.split(":").slice(0, 4).join(":") : from;   // one IPv6 connection has billions of addresses
    const mine = wrong[from] || { n: 0, since: now };
    if (mine.n >= WRONG_TRIES) return say({ error: "Too many wrong passcodes. Try again in an hour.", why: "locked" }, 429);
    if (await same(String(pass || "").trim(), secret(this.env.UPLOAD_PASSCODE))) return null;
    await this.storage.put("wrong", { ...wrong, [from]: { n: mine.n + 1, since: mine.since } });
    return say({ error: "That passcode isn't right.", why: "passcode" }, 401);
  }

  async all() {
    const kept = [];
    for (const [key, upload] of await this.storage.list({ prefix: "bet:" })) {
      if (Date.now() - upload.saved > KEEP_DAYS * DAY) await this.storage.delete(key);
      else kept.push(upload);
    }
    return kept.sort((a, b) => b.n - a.n);
  }

  async fetch(request) {
    const { ask, pass, from } = await request.json();
    if (ask.do === "list") return say({ uploads: await this.all() });
    const refusal = await this.refuse(pass, from);
    if (refusal) return refusal;
    if (ask.do === "check") return say({ ok: true });
    if (ask.do === "read") {
      const today = new Date().toISOString().slice(0, 10), was = await this.storage.get("reads");
      const n = was && was.day === today ? was.n + 1 : 1;
      if (n > READS_A_DAY) return say({ error: `That's ${READS_A_DAY} slips read today, which is the limit. It resets at midnight.`, why: "limit" }, 429);
      await this.storage.put("reads", { day: today, n });
      return say({ ok: true });
    }
    if (ask.do === "save") {
      const bet = clean(ask);
      if (!bet) return say({ error: "That bet couldn't be saved: something in it doesn't add up." }, 400);
      // A save with a key seen before is the same one again (its answer got lost, or the browser resent it).
      const key = text(40)(ask.key), sent = (await this.storage.get("sent")) || {}, was = Number.isInteger(ask.n) ? ask.n : key && sent[key];
      const old = was ? await this.storage.get(`bet:${was}`) : null;
      if (ask.n && !old) return say({ error: "That bet isn't here any more." }, 404);
      // Numbered by the second it was saved, so the results log can tell uploads from GitHub issues.
      let n = old ? old.n : Math.floor(Date.now() / 1000);
      while (!old && await this.storage.get(`bet:${n}`)) n++;
      const bets = bet.bets.map((b, i) => ({ id: `app-${n}-${i + 1}`, ...b }));
      const upload = { n, saved: old ? old.saved : Date.now(), bets, draft: bet.draft };
      await this.storage.put(`bet:${n}`, upload);
      if (key) await this.storage.put("sent", Object.fromEntries([...Object.entries(sent).filter(([k]) => k !== key), [key, n]].slice(-20)));
      return say({ upload });
    }
    if (ask.do === "remove") return say({ removed: await this.storage.delete(`bet:${Number(ask.n)}`) });
    return say({ error: "unknown request" }, 400);
  }
}

const askObject = (env, ask, request) => env.UPLOADS.get(env.UPLOADS.idFromName("uploads")).fetch("https://uploads/", {
  method: "POST",
  body: JSON.stringify({ ask, pass: (request.headers.get("authorization") || "").replace(/^Bearer /, ""), from: request.headers.get("cf-connecting-ip") || "?" }),
});

// The passcode alone, for anything else that is only for Dan (spreadex.js).
export const passcode = async (env, request) =>
  !env.UPLOADS || missing(env).includes("passcode") ? say({ error: "The passcode isn't set up yet.", why: "setup" }, 503)
    : askObject(env, { do: "check" }, request);

// Wraps the phone's messages in the reader's own settings and sends them to
// Claude without unpacking them: the free plan allows 10 ms of work per
// request, and just parsing 20 MB of screenshots takes several times that.
function toClaude(request, env, length) {
  // The settings go last, so nothing in what the phone sent can override them.
  const head = enc.encode('{"messages":'), tail = enc.encode(`,${JSON.stringify({ ...READER, stream: true }).slice(1)}`);
  const { readable, writable } = new FixedLengthStream(head.length + length + tail.length);
  const write = async (bytes, close) => { const w = writable.getWriter(); await w.write(bytes); if (close) await w.close(); w.releaseLock(); };
  const sending = (async () => {
    await write(head);
    await request.body.pipeTo(writable, { preventClose: true });
    await write(tail, true);
  })().catch(() => { /* the phone or Claude went away; the fetch below reports it */ });
  const answer = fetch(CLAUDE, { method: "POST", body: readable, duplex: "half", headers: {
    "content-type": "application/json", "x-api-key": secret(env.ANTHROPIC_API_KEY), "anthropic-version": "2026-10-21" } });
  return { answer, sending };
}

// Answers ?read and ?uploads. The caller has checked where the request came from.
export async function uploads(request, env, ctx, headers) {
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...headers, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  const pass = async answer => reply(await answer.json(), answer.status);
  if (!env.UPLOADS) return reply({ error: "uploads aren't set up" }, 503);
  if (request.method === "GET") return reply({ missing: missing(env), ...(await (await askObject(env, { do: "list" }, request)).json()) });
  if (missing(env).length) return reply({ error: "Uploads aren't set up yet.", why: "setup", missing: missing(env) }, 503);

  const length = Number(request.headers.get("content-length"));
  if (new URL(request.url).searchParams.has("read")) {
    if (!(length > 0) || length > MAX_BYTES) return reply({ error: "Those screenshots are too big to send together.", why: "size" }, 413);
    const allowed = await askObject(env, { do: "read" }, request);
    if (!allowed.ok) return pass(allowed);
    const { answer, sending } = toClaude(request, env, length);
    ctx.waitUntil(sending);
    let claude;
    try { claude = await answer; } catch (e) { return reply({ error: "Couldn't reach Claude.", why: "claude" }, 502); }
    if (!claude.ok) {
      // 401 here would read as a wrong passcode, so Claude's own refusals go back as 502.
      const said = await claude.json().catch(() => ({}));
      return reply({ error: (said.error && said.error.message) || `Claude answered ${claude.status}`, why: "claude", status: claude.status }, 502);
    }
    return new Response(claude.body, { headers: { ...headers, "content-type": "text/event-stream", "cache-control": "no-store" } });
  }
  if (!(length < 200e3)) return reply({ error: "too long" }, 413);
  let ask;
  try { ask = JSON.parse(await request.text()); } catch (e) { /* refused below */ }
  if (!ask || !["check", "save", "remove"].includes(ask.do)) return reply({ error: "unknown request" }, 400);
  return pass(await askObject(env, ask, request));
}
