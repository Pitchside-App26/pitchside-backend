/* Choosing accumulators: the sums behind the app's Today and Build tabs
   (acca.js draws them). football_goals/builder.py gives each fixture's chances
   and form; the prices are SpreadEx's, through prices.js.

   How it chooses: a bet's chance comes from SpreadEx's own price with the
   margin taken off, because nothing beat that on past seasons. Form then
   decides between bets: each is ranked halfway between its price's chance and
   its form's, and one whose form is well short of its price is never chosen
   for him (that cost nothing on past seasons). */
(function (root) {
  "use strict";
  const P = root.GoalsPrices;
  const TYPES = [
    { id: "win", chip: "Wins", name: "Wins", bets: ["H", "A"] },
    { id: "over", chip: "Over goals", name: "Over goals", bets: ["O2.5", "O3.5"] },
    { id: "btts", chip: "BTTS", name: "Both teams to score", bets: ["BY"] },
    { id: "under", chip: "Under goals", name: "Under goals", bets: ["U2.5", "U3.5"] },
    { id: "corner", chip: "Corners", name: "Corners", bets: ["C8.5", "C9.5", "C10.5"] },
  ];
  const USUAL = { over: "O2.5", under: "U3.5", corner: "C9.5" };   // the line listed before prices are in
  const BOOST = [0, 0, 0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 90, 100];   // % by number of picks
  const DOUBT = 0.08;                                               // form this far below the price's chance: not chosen automatically
  const LIKELY = 0.45;                                              // nor one less likely than this, unless the odds asked for need it

  // ── Bets ──
  const isCorner = bet => bet[0] === "C";
  const label = (game, bet) => bet === "H" ? `${game.home} to win` : bet === "A" ? `${game.away} to win` : bet === "BY" ? "Both teams to score"
    : `${bet[0] === "U" ? "Under" : "Over"} ${bet.slice(1)} ${isCorner(bet) ? "corners" : "goals"}`;
  const sides = bet => bet === "H" || bet === "A" ? ["H", "D", "A"] : bet === "BY" ? ["BY", "BN"]
    : isCorner(bet) ? [bet, `c${bet.slice(1)}`] : [`O${bet.slice(1)}`, `U${bet.slice(1)}`];

  // Chances from prices, margin off: raised to a power, as longshots carry more of it (builder.py does the same).
  function fair(decimals) {
    const q = decimals.map(d => 1 / d);
    let lo = 0.5, hi = 3;
    for (let i = 0; i < 50; i++) { const k = (lo + hi) / 2; if (q.reduce((t, x) => t + x ** k, 0) > 1) lo = k; else hi = k; }
    return q.map(x => x ** ((lo + hi) / 2));
  }

  // One bet with everything known about it. `got`: { start, bets } from SpreadEx, or undefined.
  function quote(game, bet, got, now) {
    const mine = ((got || {}).bets || {})[bet], all = sides(bet).map(s => (got && got.bets || {})[s]);
    const start = (got && got.start) || game.start;
    const q = { id: `${game.key}#${bet}`, game, bet, form: game.form[bet] || null, why: game.why[isCorner(bet) ? "C" : bet] || "",
      started: !!start && start <= now, checked: !!got && (!isCorner(bet) || !!got.corners) };
    if (mine) {
      Object.assign(q, { code: mine[0], price: mine[1], dec: P.decimal(mine[1]), open: !!mine[2] });
      if (all.every(Boolean)) q.chance = fair(all.map(s => P.decimal(s[1])))[sides(bet).indexOf(bet)];
    }
    q.priced = !!(q.chance && q.open && !q.started);
    if (!q.chance) q.chance = game.market[bet] || q.form || null;
    q.doubt = !!q.form && q.chance - q.form >= DOUBT;
    return q;
  }

  // ── Filling the accumulator ──
  const logit = p => { const x = Math.min(Math.max(p, 1e-4), 1 - 1e-4); return Math.log(x / (1 - x)); };
  const rank = q => q.form ? 1 / (1 + Math.exp(-(logit(q.form) + logit(q.chance)) / 2)) : q.chance;

  // The likeliest `n` bets, one per game, that together pay at least `target` (decimal).
  // `kept` stay in. Returns { picks, reached, good }: fewer than n if there aren't enough
  // games; good is false if it's short, falls short, or needs a long shot to get there.
  // Bets with no form behind them, as in the cups, are only used if the rest can't do it.
  function fill(pool, n, target, kept = []) {
    const known = attempt(pool.filter(q => q.form), n, target, kept);
    return known.good ? known : attempt(pool, n, target, kept);
  }
  function attempt(pool, n, target, kept) {
    const likely = choose(pool.filter(q => q.chance >= LIKELY), n, target, kept);
    if (likely.reached && likely.picks.length >= n) return { ...likely, good: true };
    return { ...choose(pool, n, target, kept), good: false };
  }
  // Tops up picks he's made himself to `n`. His all stay, in their order, even one that can't be bet just now:
  // the slip says so, and he decides. Returns what to add, and how many short of `n` that leaves it.
  function topUp(pool, mine, n, target) {
    const on = new Set(mine.map(q => q.game.key)), kept = mine.filter(q => q.priced), want = Math.max(0, n - mine.length);
    const r = fill(pool.filter(q => !on.has(q.game.key)), kept.length + want, target, kept);
    return { add: r.picks.slice(kept.length), reached: r.reached, short: want - (r.picks.length - kept.length) };
  }
  function choose(pool, n, target, kept) {
    const taken = new Set(kept.map(q => q.game.key)), want = n - kept.length;
    const c = pool.filter(q => q.priced && !q.doubt && !P.tooShort(q.price) && !taken.has(q.game.key)).map(q => ({ q, g: q.game.key, s: Math.log(rank(q)), d: Math.log(q.dec) }));
    const need = Math.log(target) - kept.reduce((t, q) => t + Math.log(q.dec), 0) - 1e-9;
    if (want <= 0) return { picks: kept.slice(), reached: need <= 0 };
    // Trade likelihood against price at rate `rate`; find the lowest rate that pays enough.
    const at = rate => {
      const best = new Map();
      for (const x of c) { const v = x.s + rate * x.d, b = best.get(x.g); if (!b || v > b.v) best.set(x.g, { x, v }); }
      return [...best.values()].sort((a, b) => b.v - a.v).slice(0, want).map(b => b.x);
    };
    const pays = l => l.reduce((t, x) => t + x.d, 0);
    let lo = 0, hi = 8, set = at(hi);
    const reached = pays(set) >= need;
    if (reached) {
      if (pays(at(0)) >= need) set = at(0);
      else for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2, l = at(mid); if (pays(l) >= need) { set = l; hi = mid; } else lo = mid; }
      // That can overshoot: swap one pick at a time for a likelier one while it still pays enough.
      for (let round = 0; round < 40; round++) {
        let best = null;
        set.forEach((old, i) => {
          const others = new Set(set.filter((_, j) => j !== i).map(x => x.g)), spare = pays(set) - old.d;
          for (const x of c) if (x.s > old.s + 1e-9 && !others.has(x.g) && spare + x.d >= need && (!best || x.s - old.s > best.gain)) best = { i, x, gain: x.s - old.s };
        });
        if (!best) break;
        set[best.i] = best.x;
      }
    }
    return { picks: kept.concat(set.map(x => x.q)), reached };
  }

  // The over 1.5 acca: the report's picks, best first, passing over any that can't be
  // bet and any so short they'd cancel the boost. `short` and `gone` are the ones passed over.
  function long(ranked, size) {
    const out = { picks: [], short: [], gone: [] };
    for (const q of ranked) {
      if (out.picks.length >= size) break;
      (!q.priced ? out.gone : P.tooShort(q.price) ? out.short : out.picks).push(q);
    }
    return out;
  }

  // What a set of picks pays. Corners aren't among the markets SpreadEx's boost terms list.
  function sums(picks) {
    const dec = picks.reduce((t, q) => t * q.dec, 1), n = picks.length;
    const short = picks.filter(q => P.tooShort(q.price)), corners = picks.filter(q => isCorner(q.bet));
    const pct = BOOST[Math.min(n, 20)], boost = short.length || corners.length ? 0 : pct;
    return { dec, boosted: 1 + (dec - 1) * (1 + boost / 100), boost, lost: boost ? 0 : pct, short, corners, chance: picks.reduce((t, q) => t * q.chance, 1) };
  }
  // Rounded down, so it never says more than it pays: 20/1, 5.9/1, 0.15/1.
  const toOne = dec => { const to = dec - 1, step = to >= 10 ? 1 : to >= 1 ? 10 : 100; return `${Math.floor(to * step + 1e-9) / step}/1`; };

  root.GoalsBuilder = { TYPES, USUAL, label, isCorner, fair, quote, rank, fill, topUp, long, sums, toOne };
})(typeof window !== "undefined" ? window : globalThis);
