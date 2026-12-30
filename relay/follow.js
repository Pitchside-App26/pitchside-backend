// Follows the bets on Dan's phone and says when there's news: down to one
// pick, won, lost, or a match called off. alerts.js sends what this returns.
//
// The scores and the judging are the app's own code (shared/), so an alert
// never says anything My bets wouldn't show.

import "./shared/tracker-core.js";
import "./shared/scores.js";
import { ESPN, espnAllowed, espnText, liveScoreCorners, liveScoreDay } from "./feeds.js";
import { cleanLeg } from "./uploads.js";

const T = globalThis.TrackerCore;
const SECOND = 1000, MINUTE = 60e3, HOUR = 3600e3, DAY = 24 * HOUR;
const MOST_BETS = 40, MOST_LEGS = 60;
const PLAYING = 30 * SECOND;      // between checks while a followed match is on
const WAITING = 30 * MINUTE;      // and before kick-off, in case it's called off
const LOST_MATCH = 10 * MINUTE;   // and for a match no feed has
const SETTLED_FOR = 15 * MINUTE;  // still watched after a result, in case a goal is ruled out
const JUST_ADDED = 5 * MINUTE;    // what's already happened by then isn't news
const MOST_FETCHES = 40;          // per check: the free plan allows 50

// ── What the phone may leave here: picks, never stakes ──
const word = max => v => (typeof v === "string" ? v.slice(0, max) : "");
export function cleanBets(list) {
  if (!Array.isArray(list) || list.length > MOST_BETS) return null;
  const bets = list.map(b => ({
    id: word(80)(b && b.id), kind: word(40)(b && b.kind),
    dates: ((b && b.dates) || []).filter(d => /^\d{8}$/.test(d)).slice(0, 14),
    legs: ((b && b.legs) || []).slice(0, MOST_LEGS).map(cleanLeg),
  }));
  return bets.every(b => b.id && b.legs.length) ? bets : null;
}

// The phone's new list, keeping what's already known and said about the bets it had before.
export function merge(old, bets, now) {
  return bets.map(b => {
    const sign = JSON.stringify([b.dates, b.legs]), was = old.find(o => o.id === b.id && o.sign === sign);
    return was || { ...b, sign, added: now, seen: null, told: null };
  });
}

const lastDay = bet => [...bet.dates, ...bet.legs.map(l => l.date).filter(Boolean)].sort().pop();
const startOf = day => Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6));
export const over = (bet, now) => (lastDay(bet) ? now - startOf(lastDay(bet)) > 4 * DAY : now - bet.added > 14 * DAY);
const finished = s => s === "won" || s === "lost" || s === "void";
const following = (bet, now) => !over(bet, now) && !(bet.told && finished(bet.told.state) && now - bet.told.at > SETTLED_FOR);

// ── Where a bet stands ──
const settled = r => finished(r.status);
const called = r => r.status === "void" && !!r.match && r.match.off;
const byHand = r => (r.leg.type === "other" && !r.leg.waiting) || !!r.check;   // no feed can settle it
// "won", "lost", "void", "last" (one pick to go) or "open"; null when some scores haven't come.
export function stateOf(rows) {
  if (rows.some(r => r.status === "lost")) return "lost";
  if (rows.some(r => r.late || r.leg.waiting || (r.status === "unknown" && !byHand(r)))) return null;
  const left = rows.filter(r => !settled(r));
  if (!left.length) return rows.some(r => r.status === "won") ? "won" : "void";
  return left.length === 1 && rows.some(r => r.status === "won") ? "last" : "open";
}

// ── Words ──
const london = options => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", ...options });
const dayOf = t => london({ dateStyle: "short" }).format(t);
const clock = t => london({ hour: "2-digit", minute: "2-digit" }).format(t);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const soccer = leg => leg.sport === "soccer";
const fixture = leg => (leg.home ? `${leg.home} v ${leg.away}` : String(leg.game || "").replace("@", " @ "));
export function pick(leg) {
  if (leg.type === "other") return leg.label || "one pick";
  if (leg.type === "result" || leg.type === "moneyline") {
    return leg.pick === "draw" ? `${fixture(leg)} to draw` : `${leg.team || (leg.pick === "home" ? leg.home : leg.away)} to win`;
  }
  if (soccer(leg)) return leg.player ? `${leg.player}, ${T.MARKET[leg.type](leg)}` : `${fixture(leg)}, ${(T.MARKET[leg.type] || (() => leg.label || ""))(leg).replace(/^./, c => c.toLowerCase())}`;
  if (leg.type === "anytime_td") return `${leg.player} touchdown`;
  const line = `${leg.side === "under" ? "under" : "over"} ${leg.line}`;
  return leg.type === "player" ? `${leg.player} ${line} ${(T.STATS[leg.stat] || {}).label || leg.stat}` : leg.type === "total" ? `${fixture(leg)}, ${line} points` : leg.label || leg.team || fixture(leg);
}
function score(r) {
  const g = r.match || r.game;
  if (!g || g.state === "pre" || !g.home || !g.away) return "";
  const [a, b] = soccer(r.leg) ? [g.home, g.away] : [g.away, g.home];
  const time = g.final ? "" : g.halftime || g.name === "STATUS_HALFTIME" ? ", half time" : soccer(r.leg) ? (/\d/.test(g.detail || "") ? `, ${g.detail}` : "") : `, Q${g.period} ${g.clock}`;
  return `${a.score}–${b.score}${time}`;
}
const nameOf = bet => {
  const { title, fold } = T.betName(bet, T.betRows(T.evaluateBet(bet, {}, {}, () => ({ status: "pending" })).legs));
  return `${title}${fold ? ` ${fold}` : ""}`;
};
function words(state, name, rows, now) {
  const won = rows.filter(r => r.status === "won").length, void_ = rows.filter(r => r.status === "void").length;
  const landed = `${won} landed${void_ ? `, ${void_} void` : ""}`;
  if (state === "won") return { title: `Won: ${name}`, body: void_ ? `${landed}.` : won === 1 ? "It landed." : `All ${won} landed.` };
  if (state === "void") return { title: `Called off: ${name}`, body: "Every pick is void, so your stake should come back." };
  if (state === "lost") {
    const lost = rows.filter(r => r.status === "lost"), at = score(lost[0]);
    return { title: `Lost: ${name}`, body: `${pick(lost[0].leg)}${at ? ` (${at})` : ""}${lost.length > 1 ? ` and ${count(lost.length - 1, "other")}` : ""} missed.${rows.length > 1 ? ` ${won} of ${rows.length - void_} had landed.` : ""}` };
  }
  const r = rows.find(x => !settled(x)), g = r.match || r.game || {}, need = T.rowNeed(r).text, at = score(r);
  const day = g.kickoff && dayOf(g.kickoff) !== dayOf(now) ? ` ${london({ weekday: "long" }).format(g.kickoff)}` : "";
  const then = byHand(r) ? "Check that one yourself." : g.state === "in" ? `${need || "In play"}${at ? ` (${at})` : ""}.` : g.kickoff ? `Kicks off ${clock(g.kickoff)}${day}.` : "Still to start.";
  return { title: `One left: ${name}`, body: `${landed}. Last one: ${pick(r.leg)}. ${then}` };
}

// ── What's new ──
// Changes `bet` to match and returns the alerts to send. Anything new has to
// be there on two checks running, as goals get ruled out and feeds slip.
export function news(bet, rows, now) {
  const state = stateOf(rows), was = bet.seen, told = bet.told, out = [], name = nameOf(bet);
  const off = [...new Set(rows.filter(called).map(r => fixture(r.leg)))];
  bet.seen = { state, off };
  if (!told) {   // the first look: only news if it's been a while (the scores were down)
    if (!state && rows.some(r => r.late)) return out;
    bet.told = { state: (now - bet.added < JUST_ADDED && state) || "open", off: now - bet.added < JUST_ADDED ? off : [], at: now };
    return out;
  }
  if (!was) return out;
  const send = message => out.push({ kind: "bet", id: `bet-${bet.id}`, sent: now, ...message });
  const newlyOff = off.filter(f => was.off.includes(f) && !told.off.includes(f));
  if (newlyOff.length) {
    told.off = [...told.off, ...newlyOff];
    const left = rows.filter(r => r.status !== "void").length;
    if (state !== "lost" && left) send({ id: `off-${bet.id}`, title: `Called off: ${newlyOff.join(", ")}`, body: `${name}: ${newlyOff.length > 1 ? "those picks are" : "that pick is"} usually void, so the other ${left === 1 ? "one carries" : `${left} carry`} on.` });
  }
  if (!state || state !== was.state || state === told.state) return out;
  const before = told.state;
  bet.told = { ...told, state, at: now };
  if (finished(before)) {
    const said = words(state === "open" ? "last" : state, name, rows, now);
    send(state === "open" || state === "last" ? { title: `Not over yet: ${name}`, body: `Ignore the last alert: the scores have been corrected.${state === "last" ? ` ${said.body}` : ""}` }
      : { ...said, body: `Correction. ${said.body}` });
  } else if (state !== "open") send(words(state, name, rows, now));
  return out;
}

// ── When to look again ──
export function nextLook(bet, rows, now) {
  const { seen, told } = bet;
  if (!told || !seen || (seen.state && seen.state !== told.state) || seen.off.some(f => !told.off.includes(f))) return now + PLAYING;   // to be sure of it
  let next = Infinity;
  for (const r of rows.filter(x => !settled(x) && !byHand(x))) {
    const g = r.match || r.game;
    if (g && g.state === "in") next = Math.min(next, now + PLAYING);
    else if (g && g.state === "pre" && g.kickoff) {
      const wait = g.kickoff - now;
      next = Math.min(next, wait > 12 * HOUR ? g.kickoff - 12 * HOUR : wait > 0 ? Math.min(g.kickoff + PLAYING, now + WAITING) : now + (wait > -2 * HOUR ? MINUTE : WAITING));
    } else {   // no kick-off time, or no feed has it: from that morning on
      const day = r.leg.date || lastDay(bet);
      next = Math.min(next, day ? Math.max(startOf(day) + 8 * HOUR, now + LOST_MATCH) : now + WAITING);
    }
  }
  if (finished(told.state)) next = Math.min(next, now + PLAYING);   // until it's no longer followed
  return next;
}

// ── One check ──
// Reads the feeds straight from Cloudflare; the addresses are the ones the page would ask the relay for.
const RELAY = "relay:";
function feed(budget) {
  return async url => {
    if (budget.left-- <= 0) throw new Error("too many requests in one check");
    const date = /^relay:\?date=(\d{8})$/.exec(url), stats = /^relay:\?stats=(\d{1,12})$/.exec(url);
    if (date) return liveScoreDay(date[1]);
    if (stats) return liveScoreCorners(stats[1]);
    const path = url.startsWith(ESPN) ? url.slice(ESPN.length) : "";
    if (!espnAllowed(path)) throw new Error("not a page the tracker reads");
    return JSON.parse(await espnText(path));
  };
}

export class Follower {
  constructor() { this.missed = {}; this.budget = { left: 0 }; this.old = false; this.made = 0; }

  // Judges the bets and changes each to match: { alerts, next } for each, by its place in the list.
  async check(bets, now = Date.now()) {
    if (now - this.made > DAY) {   // what it remembers of the scores is dropped once a day
      this.scores = globalThis.Scores.create({ T, relay: RELAY, stale: () => { this.old = true; }, getJson: feed(this.budget) });
      this.made = now; this.missed = {};
    }
    this.budget.left = MOST_FETCHES; this.old = false;
    const active = bets.filter(b => following(b, now)), key = l => `${l.date}|${l.home}|${l.away}`;
    // A match no feed had last time means asking about every league there is, so not every time.
    const asked = active.map(b => ({ ...b, legs: b.legs.map(l => (soccer(l) && now - (this.missed[key(l)] || 0) < LOST_MATCH ? { ...l, type: "other", waiting: true } : l)) }));
    const { results } = await this.scores.evaluate(asked, () => false);
    return bets.map(bet => {
      const i = active.indexOf(bet);
      if (i < 0) return { alerts: [], next: Infinity };
      const { legs, rows } = results[i];
      legs.forEach((r, n) => {
        if (r.match && !bet.legs[n].league) bet.legs[n].league = r.match.slug;   // found: no more searching for it
        else if (soccer(r.leg) && r.leg.type !== "other" && !r.match && !r.late) this.missed[key(r.leg)] = now;
      });
      if (this.old) return { alerts: [], next: now + PLAYING };   // scores standing in for ones that didn't come prove nothing
      const alerts = news(bet, rows, now);
      return { alerts, next: nextLook(bet, rows, now) };
    });
  }
}
