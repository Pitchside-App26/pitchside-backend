/* The chance of a football bet winning from here, for My bets.

   Each match starts from the goals the betting market expects of each side
   (ESPN shows the odds until kick-off), and is played out minute by minute from
   the score and the clock. Legs on one match are judged on the same scores;
   different matches are multiplied together.

   The numbers below were fitted to 5,714 English and Scottish league matches
   (2023-25) and tested on 4,370 later ones; see tests/chance.test.cjs. */
(function (root) {
  "use strict";
  // How a match's goals are spread: a little busier as each half goes on, with stoppage time as extra minutes.
  const line = (from, to, n) => Array.from({ length: n }, (_, i) => from + (to - from) * i / (n - 1));
  const FIRST = [...line(0.0089, 0.0098, 45), ...Array(3).fill(0.028 / 3)];
  const SECOND = [...line(0.0108, 0.0105, 45), ...Array(7).fill(0.071 / 7)];
  const STEPS = [...FIRST, ...SECOND];
  const LEVEL = 1.007, LEADING = 0.927, TRAILING = 1.038;   // a side in front eases off; one behind pushes on
  const MAN_DOWN = 0.50, MAN_UP = 1.74;      // for each red card more than the other side
  const AVERAGE = [1.52, 1.24];              // home and away goals, when nothing's known about the match
  const MARGIN = 0.95;                       // a price on a slip overstates the chance by about this much
  const MOST = 9;                            // goals a side, for the sums

  // Where a match has got to, as a place in STEPS. detail: "67'", "45'+2'", "90'+4'" or "HT".
  function place(match) {
    if (!match || match.state === "pre") return 0;
    if (match.guess) return match.guess - 0.5 + (match.guess > 45 ? FIRST.length - 45 : 0);   // no clock on the feed: see guessMinute in tracker-core.js
    if (match.name === "STATUS_HALFTIME" || match.detail === "HT") return FIRST.length;
    const [, m, extra] = /^(\d+)\D*(\d+)?/.exec(String(match.detail || "")) || [];
    if (!m) return match.period >= 2 ? FIRST.length : 0;
    const added = Number(extra) || 0;
    // Half of the minute being played is still to come. However long stoppage time runs, a goal is always possible.
    if (match.period < 2) return Math.min(+m, 45) + (extra || +m > 45 ? Math.min(added, 2) : 0) - 0.5;
    return FIRST.length + Math.min(Math.max(+m - 45, 0.5), 45) + (extra || +m > 90 ? Math.min(added, 6) : 0) - 0.5;
  }

  // Every way a match can finish: [{ h, a, first, second, p }]; first, second: was there a goal in that half?
  // xg: [home, away] goals expected over the whole match. now: { h, a, first, at, reds: [home, away] }.
  function finishes(xg, now) {
    const size = MOST + 1, at = (h, a, f) => (h * size + a) * 4 + f;
    let odds = new Float64Array(size * size * 4);
    const more = Math.max(-2, Math.min(2, now.reds[0] - now.reds[1]));   // men the home side is short by
    const men = [MAN_DOWN ** Math.max(more, 0) * MAN_UP ** Math.max(-more, 0), MAN_DOWN ** Math.max(-more, 0) * MAN_UP ** Math.max(more, 0)];
    odds[at(Math.min(now.h, MOST), Math.min(now.a, MOST), (now.first ? 1 : 0) + (now.second ? 2 : 0))] = 1;
    for (let i = Math.floor(now.at); i < STEPS.length; i++) {
      const part = STEPS[i] * (i < now.at ? 1 - (now.at - i) : 1), half = i < FIRST.length ? 1 : 2, next = new Float64Array(odds.length);
      for (let h = 0; h <= MOST; h++) for (let a = 0; a <= MOST; a++) {
        const home = xg[0] * part * men[0] * (h > a ? LEADING : h < a ? TRAILING : LEVEL), away = xg[1] * part * men[1] * (a > h ? LEADING : a < h ? TRAILING : LEVEL);
        for (let f = 0; f < 4; f++) {
          const p = odds[at(h, a, f)];
          if (!p) continue;
          next[at(h, a, f)] += p * (1 - home - away);   // one goal a minute at most
          next[at(Math.min(h + 1, MOST), a, f | half)] += p * home;
          next[at(h, Math.min(a + 1, MOST), f | half)] += p * away;
        }
      }
      odds = next;
    }
    const out = [];
    for (let h = 0; h <= MOST; h++) for (let a = 0; a <= MOST; a++) for (let f = 0; f < 4; f++) {
      const p = odds[at(h, a, f)];
      if (p) out.push({ h, a, first: !!(f & 1), second: !!(f & 2), p });
    }
    return out;
  }

  // Does this finish win the leg? Only for legs that go by goals.
  const WINS = {
    goals: (l, s) => (l.side === "under" ? s.h + s.a < l.line : s.h + s.a > l.line),
    btts: (l, s) => (s.h > 0 && s.a > 0) === (l.side !== "no"),
    result: (l, s) => (s.h > s.a ? "home" : s.h < s.a ? "away" : "draw") === l.pick,
    result_goals: (l, s) => WINS.result(l, s) && WINS.goals(l, s),
    gibh: (l, s) => s.first && s.second,
  };
  const rated = leg => leg.sport === "soccer" && leg.type in WINS;
  const START = { h: 0, a: 0, first: false, second: false, at: 0, reds: [0, 0] };
  const winning = (legs, ends) => ends.reduce((sum, s) => sum + (legs.every(l => WINS[l.type](l, s)) ? s.p : 0), 0);

  // ── What to expect of a match before it starts ──
  const poisson = (n, mean) => { let p = Math.exp(-mean), sum = p; for (let i = 1; i <= n; i++) { p *= mean / i; sum += p; } return sum; };
  // The value between lo and hi where rising(value) reaches `want`.
  function solve(rising, want, lo, hi) {
    for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (rising(mid) < want) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }
  const split = (total, gap) => [Math.max((total + gap) / 2, 0.08), Math.max((total - gap) / 2, 0.08)];
  function edge([home, away]) {   // chance of a home win less that of an away win
    let sum = 0;
    for (let h = 0, p = Math.exp(-home); h <= 12; h++, p *= home / h) sum += p * (h ? poisson(h - 1, away) : 0) - p * (1 - poisson(h, away));
    return sum;
  }
  // odds: { over, under, line, home, draw, away }, each a decimal price. Null without both sides of a market.
  function fromOdds(odds) {
    if (!odds || ![odds.over, odds.under, odds.home, odds.draw, odds.away].every(o => o > 1) || !(odds.line > 0)) return null;
    const over = (1 / odds.over) / (1 / odds.over + 1 / odds.under), all = 1 / odds.home + 1 / odds.draw + 1 / odds.away;
    // On a whole-number line, landing on it gives the stake back.
    const total = solve(t => { const upTo = poisson(Math.ceil(odds.line) - 1, t), beyond = 1 - poisson(Math.floor(odds.line), t); return beyond / (beyond + upTo); }, over, 0.3, 8);
    const gap = solve(g => edge(split(total, g)), (1 / odds.home - 1 / odds.away) / all, -5, 5);
    return split(total, gap).map(x => Math.round(x * 100) / 100);
  }
  // From the leg's own price on the slip: the average match, made livelier or more one-sided until it fits.
  function fromPrice(leg, price) {
    if (!(price > 1) || !rated(leg)) return null;
    const want = MARGIN / price, [h, a] = AVERAGE, total = h + a, at = xg => winning([leg], finishes(xg, START));
    if (leg.type === "result" || leg.type === "result_goals") {
      if (leg.pick === "draw") return null;
      const sign = leg.pick === "home" ? 1 : -1;
      return split(total, sign * solve(g => at(split(total, sign * g)), want, -2.6, 2.6));
    }
    const rises = !(leg.side === "under" || leg.side === "no"), scale = s => [h * s, a * s];
    return scale(rises ? solve(s => at(scale(s)), want, 0.3, 2.6) : solve(s => -at(scale(s)), -want, 0.3, 2.6));
  }

  // ── A bet ──
  // legs: the tracker's results ({ leg, status, match, halves }). expect(leg, match) -> [home, away] goals or null.
  // -> { now, start, rough, legs: [{ row, now }] }: the chance from here and the chance at kick-off, the least likely leg first;
  // null if it's settled or has an open leg that doesn't go by goals.
  function ofBet(legs, expect) {
    const open = legs.filter(r => r.status !== "won" && r.status !== "void");
    if (!open.length || open.some(r => r.status === "lost" || r.status === "unknown" || !rated(r.leg) || !r.match)) return null;
    let now = 1, start = 1, rough = 0;   // rough: matches taken as average
    const matches = new Map(), out = [];
    for (const r of legs) {
      if (r.status === "void" || !rated(r.leg) || !r.match) { if (r.status === "won") start = NaN; continue; }
      if (!matches.has(r.match)) matches.set(r.match, []);
      matches.get(r.match).push(r);
    }
    for (const [match, rows] of matches) {
      const known = rows.map(r => expect(r.leg, match)).find(Boolean), xg = known || AVERAGE, going = rows.filter(r => r.status !== "won");
      start *= winning(rows.map(r => r.leg), finishes(xg, START));
      if (!going.length) continue;
      if (!known) rough++;
      const h = match.home.score, a = match.away.score, halves = (rows.find(r => r.halves) || {}).halves, at = place(match);
      const second = at >= FIRST.length && !!halves && halves[1] > 0, first = halves ? halves[0] > 0 : at < FIRST.length && h + a > 0;
      const ends = finishes(xg, match.state === "pre" ? START : { h, a, first, second, at, reds: match.reds || [0, 0] });
      now *= winning(going.map(r => r.leg), ends);
      for (const r of going) out.push({ row: r, now: winning([r.leg], ends) });
    }
    return { now, start: Number.isFinite(start) ? start : null, rough, legs: out.sort((a, b) => a.now - b.now) };
  }

  const api = { ofBet, finishes, fromOdds, fromPrice, place, rated, winning, START, AVERAGE };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Chance = api;
})(typeof window !== "undefined" ? window : globalThis);
