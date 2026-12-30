/* How the accas the app suggests turn out, whether or not Dan backs them.

   The first one it makes for a day is written down on this phone with its prices
   and chances (`suggested-v1`). Its picks are marked from the scores like any other
   bet's, and shown on History beside how many should have landed by the prices.
   Picks changed by hand don't count: this is about the app's choices. */
(function (root) {
  "use strict";
  const node = typeof require !== "undefined";
  const T = root.TrackerCore || (node ? require("./tracker-core.js") : null);
  const HOUR = 36e5, OVER = 2 * HOUR, GIVE_UP = 96 * HOUR;   // when a game should have finished, and when its score isn't coming
  const B = () => root.GoalsBuilder, P = () => root.GoalsPrices;

  // `all` is { "2026-12-30": { picks } }. Returns whether this one was new.
  function note(all, date, picks) {
    if (all[date] || !picks.length) return false;
    all[date] = { picks: picks.map(q => ({ home: q.game.home, away: q.game.away, lg: q.game.league, bet: q.bet, price: q.price,
      chance: Math.round(q.chance * 1e3) / 1e3, start: q.start || q.game.start || Date.parse(`${date}T15:00Z`) })) };
    return true;
  }

  const open = p => !p.result;
  // The days with a game that should have finished but hasn't been marked, as bets the tracker can follow.
  const due = (all, now) => Object.keys(all).filter(d => all[d].picks.some(p => open(p) && now - p.start > OVER)).sort()
    .map(date => ({ date, bet: T.goalsPageBets([{ id: `suggested-${date}`, date, mk: "build", bookie: "SpreadEx",
      legs: all[date].picks.map(p => ({ ...p, price: P().decimal(p.price), fx: `${p.home} v ${p.away}` })) }], true)[0] }));

  // `legs` are the tracker's verdicts, in the same order. `sure`: every score it asked for came.
  function mark(entry, legs, now, sure) {
    let changed = false;
    entry.picks.forEach((p, i) => {
      const s = (legs[i] || {}).status, was = p.result;
      if (!open(p)) return;
      if (s === "won" || s === "lost" || s === "void") p.result = s;
      else if (sure && now - p.start > GIVE_UP) p.result = "unknown";
      changed ||= p.result !== was;
    });
    return changed;
  }

  // The count so far. `expected` is what the prices said, `even` what it takes to break even
  // at those odds with the boost, `luck` how far chance alone often moves the count (2 sd).
  function summary(all) {
    const out = { of: 0, landed: 0, expected: 0, even: 0, luck: 0, accas: 0, won: 0, back: 0, days: [] };
    let spread = 0;
    for (const date of Object.keys(all).sort().reverse()) {
      const picks = all[date].picks.map(p => ({ ...p, dec: P().decimal(p.price) })), known = picks.filter(p => p.result === "won" || p.result === "lost");
      const lost = known.filter(p => p.result === "lost"), done = !picks.some(p => open(p) || p.result === "unknown");
      const s = B().sums(picks), day = { date, landed: known.length - lost.length, known: known.length, pays: s.boosted,
        lost: lost.map(p => (p.bet === "H" || p.bet === "A" ? B().label(p, p.bet) : `${p.home} v ${p.away}`)),
        status: lost.length ? "lost" : !done ? "open" : known.length ? "won" : "void" };
      out.days.push(day);
      out.of += known.length; out.landed += day.landed;
      for (const p of known) { out.expected += p.chance; spread += p.chance * (1 - p.chance); out.even += s.boosted ** (-1 / picks.length); }
      if (day.status === "won" || day.status === "lost") {
        out.accas++;
        if (day.status === "won") { out.won++; out.back += B().sums(known).boosted; }   // a void pick drops out
      }
    }
    out.luck = 2 * Math.sqrt(spread);
    return out;
  }
  const JUDGE = 30;                                 // fewer picks than this say nothing
  function verdict(s) {
    const gap = s.landed - s.expected;
    return s.of < JUDGE ? "Too few picks to judge yet." : gap < -s.luck ? "That's well short, so the picks aren't working."
      : gap > s.luck ? "That's well ahead, which luck alone rarely does." : "That's about what the prices said.";
  }

  const api = { KEY: "suggested-v1", note, due, mark, summary, verdict };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.Suggested = api;
})(typeof window !== "undefined" ? window : globalThis);
