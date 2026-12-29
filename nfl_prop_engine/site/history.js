/* The History tab: every settled bet, by month, with what it made or lost.

   A bet's result is written down on this phone when it settles, because the
   scores behind it stop being asked for after a few days. Stakes are looked up
   as the page is drawn, so changing one later changes the sums. */
(function (root) {
  "use strict";
  const T = root.TrackerCore || (typeof require !== "undefined" ? require("./tracker-core.js") : null);
  const over = s => s === "won" || s === "lost";

  // The rows' prices multiplied together, or null if any isn't known.
  const product = rows => rows.reduce((t, r) => (t && r.leg.price > 1 ? t * r.leg.price : null), 1);

  // Writes down the settled ones. One already written down is let go only if every game was
  // found and nothing failed to load (`sure`): scores that went missing aren't news.
  // `kept` is { bet id -> entry } and is changed in place. Returns whether anything was.
  function record(kept, results, sure = true) {
    let changed = false;
    for (const { bet, rows, status, name } of results) {
      const old = kept[bet.id];
      if (old && old.byHand) continue;
      let entry = null;
      if (over(status)) {
        const count = T.betCount(rows), lost = rows.filter(r => r.status === "lost");
        entry = { status, won: count.won, of: count.of, title: name.title, fold: name.fold, book: bet.book || "", 
          day: (bet.dates || (bet.date ? [bet.date] : [])).slice().sort()[0] || new Date().toISOString().slice(0, 10).replace(/-/g, ""),
          why: lost.length ? `Lost on ${T.nameList(lost)}` : "" };
        const off = rows.filter(r => r.status === "void");
        if (status === "won" && off.length) entry.void = { n: off.length, odds: product(rows), off: product(off) };
      }
      if (JSON.stringify(entry) === JSON.stringify(old || null)) continue;
      if (!entry && !(sure && rows.every(r => r.match || r.game || r.leg.type === "other"))) continue;
      if (entry) kept[bet.id] = entry; else delete kept[bet.id];
      changed = true;
    }
    return changed;
  }

  // What a winner paid. The return on the slip is for every pick coming in, so a void one
  // means less: its price drops out. That can be worked out if the slip's sums are just the
  // prices multiplied; with a boost, or a price missing, it's null until Dan says what it
  // paid (`paid`: he typed the return after it settled).
  function paid(entry, money) {
    const v = entry.void;
    if (!money) return null;
    if (v && !money.paid) {
      if (!entry.won) return money.stake > 0 ? money.stake : null;   // every pick void: the stake back
      if (!v.odds || !v.off || !(money.ret > 0) || Math.abs(money.stake * v.odds - money.ret) / money.ret > 0.02) return null;
      return Math.round(money.ret / v.off * 100) / 100;
    }
    return money.ret > 0 ? money.ret : null;
  }

  // What a settled bet made: null when the stake (or what a winner paid) isn't known.
  function made(entry, money) {
    if (!money || !(money.stake > 0)) return null;
    if (entry.status === "lost") return -money.stake;
    const back = paid(entry, money);
    return back === null ? null : back - money.stake;
  }

  // The newest month first, and within it the newest bet. `moneyOf(id)` gives { stake, ret } or null.
  function months(kept, moneyOf) {
    const by = {};
    for (const [id, e] of Object.entries(kept)) (by[String(e.day).slice(0, 6)] ||= []).push({ id, ...e, money: moneyOf(id) });
    return Object.keys(by).sort().reverse().map(month => {
      const bets = by[month].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : a.id < b.id ? 1 : -1));
      const known = bets.map(b => ({ ...b, made: made(b, b.money) })), counted = known.filter(b => b.made !== null);
      const staked = counted.reduce((t, b) => t + b.money.stake, 0), profit = counted.reduce((t, b) => t + b.made, 0);
      return { month, bets: known, won: bets.filter(b => b.status === "won").length, of: bets.length, staked, profit, back: staked + profit, unknown: bets.length - counted.length };
    });
  }

  const api = { record, paid, made, months };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.BetHistory = api;
})(typeof window !== "undefined" ? window : globalThis);
