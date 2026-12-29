/* The goals page's "Build a bet" tab.

   football_goals/builder.py puts each fixture's chances and form in the page.
   This fetches SpreadEx's prices (through prices.js, so with the passcode),
   fills an accumulator to the length and odds asked for, and lets Dan swap,
   add and remove picks before opening it in SpreadEx.

   How it chooses: a bet's chance comes from SpreadEx's own price with the
   margin taken off, because nothing beat that on past seasons. Form then
   decides between bets: each is ranked halfway between its price's chance and
   its form's, and one whose form is well short of its price is never chosen
   for him (that cost nothing on past seasons). Prices stay in memory and stakes on this phone: the site is public. */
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
  const FRESH = 120000;                                             // how long a price is used without asking again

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
  // `kept` stay in. Returns { picks, reached }: fewer than n if there aren't enough games.
  function fill(pool, n, target, kept = []) {
    const likely = choose(pool.filter(q => q.chance >= LIKELY), n, target, kept);
    return likely.reached && likely.picks.length >= n ? likely : choose(pool, n, target, kept);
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

  // What a set of picks pays. Corners aren't among the markets SpreadEx's boost terms list.
  function sums(picks) {
    const dec = picks.reduce((t, q) => t * q.dec, 1), n = picks.length;
    const short = picks.filter(q => P.tooShort(q.price)), corners = picks.filter(q => isCorner(q.bet));
    const pct = BOOST[Math.min(n, 20)], boost = short.length || corners.length ? 0 : pct;
    return { dec, boosted: 1 + (dec - 1) * (1 + boost / 100), boost, lost: boost ? 0 : pct, short, corners, chance: picks.reduce((t, q) => t * q.chance, 1) };
  }
  const toOne = dec => `${(dec - 1).toFixed(1).replace(/\.0$/, "")}/1`;
  const money = x => `£${x.toFixed(2)}`;

  root.GoalsBuilder = { TYPES, label, fair, quote, rank, fill, sums, toOne };
  if (typeof document === "undefined" || !document.getElementById("build-data") || !P || !root.TrackerCore) return;

  // ── The tab ──
  const box = document.getElementById("build"), data = JSON.parse(document.getElementById("build-data").textContent);
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const button = (cls, text, go, aria) => { const b = el("button", cls, text); b.type = "button"; b.onclick = go; if (aria) b.setAttribute("aria-label", aria); return b; };

  const set = Object.assign({ n: 6, odds: 20, types: ["win", "over", "btts"], ko: "" }, load("goals-build-set", {}));
  const slot = `goals-build-${data.date}`, st = Object.assign({ picks: [], out: [] }, load(slot, {}));
  const got = {}, listed = {}, open = new Set(), all = new Set();   // prices by game; each league's games; lists open; lists shown in full
  let busy = "", problem = "", needPass = null, note = "", checked = "";
  const keep = () => { save("goals-build-set", set); save(slot, st); };
  const byKey = Object.fromEntries(data.games.map(g => [g.key, g]));
  const find = id => { const [key, bet] = id.split("#"); return byKey[key] ? quote(byKey[key], bet, got[key], Date.now()) : null; };
  const picks = () => st.picks.map(find).filter(Boolean);
  const games = () => data.games.filter(g => (!set.ko || g.ko === set.ko) && !(g.start && g.start <= Date.now()));
  const target = () => set.odds + 1;

  // Prices for these games, asking only for what isn't already fresh.
  async function check(list, corners, again) {
    const stale = g => again || !got[g.key] || Date.now() - got[g.key].at > FRESH || (corners && !got[g.key].corners);
    const want = list.filter(stale);
    if (!want.length) return;
    const leagues = [...new Set(want.map(g => g.league))].filter(l => again || !listed[l]);
    if (leagues.length) {   // one first, so a wrong passcode is one wrong try
      listed[leagues[0]] = (await P.ask({ do: "games", league: leagues[0] })).games;
      await P.pool(leagues.slice(1), async l => { listed[l] = (await P.ask({ do: "games", league: l })).games; });
    }
    let done = 0, failed = 0, why = null;
    await P.pool(want, async g => {
      const theirs = P.findGame(listed[g.league], { date: data.date, home: g.home, away: g.away }, root.TrackerCore);
      try {
        if (!theirs) got[g.key] = { at: Date.now(), bets: {}, corners: true };
        else {
          const bets = (await P.ask({ do: "bets", id: theirs.id })).bets;
          if (corners) Object.assign(bets, (await P.ask({ do: "corners", id: theirs.id })).bets);
          got[g.key] = { at: Date.now(), start: theirs.start, bets, corners };
        }
      } catch (e) { delete got[g.key]; failed++; why = e; }
      busy = `Checking SpreadEx: ${++done} of ${want.length} games…`; paintBusy();
    });
    checked = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    if (failed === want.length) throw why;
    if (failed) note = `Couldn't price ${failed} game${failed === 1 ? "" : "s"}, so ${failed === 1 ? "it's" : "they're"} left out.`;
  }

  // Check prices, then do something with them.
  async function withPrices(list, corners, then, again) {
    if (busy) return;
    problem = note = ""; needPass = null;
    const go = () => withPrices(list, corners, then, again);
    if (!P.pass()) { needPass = go; return paint(); }
    busy = "Checking SpreadEx…"; paint();
    try { await check(list, corners, again); if (then) then(); }
    catch (e) { problem = e.message; if (e.why === "passcode") { P.keepPass(""); needPass = go; } }
    busy = ""; paint();
  }

  const wanted = () => TYPES.filter(t => set.types.includes(t.id)).flatMap(t => t.bets);
  const pool = () => games().flatMap(g => wanted().map(b => quote(g, b, got[g.key], Date.now()))).filter(q => !st.out.includes(q.id));
  function build(kept) {
    const r = fill(pool(), set.n, target(), kept);
    st.picks = r.picks.map(q => q.id); keep();
    if (!r.picks.length) note = "SpreadEx has no prices for these games yet.";
    else if (r.picks.length < set.n) note = `Only ${r.picks.length} game${r.picks.length === 1 ? "" : "s"} could be used. Try more bet types or kick-off times.`;
    else if (!r.reached) note = `These bets can't reach ${set.odds}/1 with ${set.n} picks, so this is the longest I could get.`;
  }
  const tell = text => { note = text; toast(text); };                 // the button may be a long way from the note
  const corners = () => set.types.includes("corner");
  const start = () => { st.out = []; withPrices(games(), corners(), () => build([])); };
  const others = () => { st.out = st.out.concat(st.picks); withPrices(games(), corners(), () => build([])); };
  function swap(q) {
    st.out.push(q.id);
    withPrices(games(), corners(), () => {
      const kept = picks().filter(x => x.id !== q.id && x.priced), had = st.picks.length;
      const r = fill(pool().filter(x => x.game.key !== q.game.key), Math.max(had, kept.length + 1), target(), kept);
      if (r.picks.length > kept.length) { st.picks = r.picks.map(x => x.id); keep(); } else tell("There's nothing left to swap in.");
    });
  }
  function toggle(q) {
    if (st.picks.includes(q.id)) st.picks = st.picks.filter(id => id !== q.id);
    else st.picks = st.picks.filter(id => id.split("#")[0] !== q.game.key).concat(q.id);   // one bet per game
    keep();
    if (!st.picks.includes(q.id) || q.checked || !P.pass()) { note = ""; return paint(); }
    withPrices([q.game], isCorner(q.bet), () => {
      if (find(q.id).price || !got[q.game.key]) return;
      st.picks = st.picks.filter(id => id !== q.id); keep();
      tell(`SpreadEx hasn't priced ${isCorner(q.bet) ? "corners" : "that"} for ${q.game.home} v ${q.game.away}.`);
    });
  }

  // ── Drawing ──
  function row(q, acts) {
    const li = el("li"), about = el("span", "fxn", label(q.game, q.bet)), a = el("span", "acts"), odds = el("span", "odds");
    const flag = text => about.append(el("small", "bk bad", text));
    about.append(el("small", null, `${q.game.home} v ${q.game.away} · ${q.game.short} · ${q.game.ko || "–"}`));
    const bad = q.price && P.tooShort(q.price);
    if (q.why) about.append(el("small", null, q.why));
    if (q.started) flag("Kicked off");
    else if (q.price && !q.open) flag("Suspended on SpreadEx");
    else if (!q.price && q.checked) flag("Not priced on SpreadEx");
    if (bad) flag("Shorter than 1/10: cancels the boost");
    if (q.doubt) flag("Form doesn't back this price");
    odds.append(el("b", null, q.price ? (q.price === "1/1" ? "Evens" : q.price) : "–"), el("small", null, q.chance ? `${Math.round(q.chance * 100)}% likely` : ""));
    a.append(...acts);
    li.append(about, odds, a);
    return li;
  }

  function settings() {
    const card = el("div", "card"), grid = el("div", "set");
    const n = el("div"), step = el("div", "step"), change = by => { set.n = Math.min(12, Math.max(2, set.n + by)); keep(); paint(); };
    n.append(el("label", null, "Picks")); step.append(button("btn ghost", "−", () => change(-1), "Fewer picks"), el("b", null, set.n), button("btn ghost", "+", () => change(1), "More picks")); n.append(step);
    const pick = (text, value, options, use) => {
      const l = el("label", null, text), s = el("select");
      for (const [v, name] of options) { const o = el("option", null, name); o.value = v; o.selected = String(v) === String(value); s.append(o); }
      s.onchange = () => { use(s.value); keep(); paint(); }; l.append(s); return l;
    };
    grid.append(n, pick("Pays at least", set.odds, [5, 10, 15, 20, 25, 33, 50, 100].map(o => [o, `${o}/1`]), v => { set.odds = Number(v); }));
    const times = [...new Set(data.games.map(g => g.ko).filter(Boolean))].sort();
    if (set.ko && !times.includes(set.ko)) set.ko = "";
    const chips = el("div", "types");
    for (const t of TYPES) {
      const on = set.types.includes(t.id), c = button("chip", t.chip, () => { set.types = on ? set.types.filter(x => x !== t.id) : set.types.concat(t.id); keep(); paint(); });
      c.setAttribute("aria-pressed", on); chips.append(c);
    }
    card.append(grid);
    if (times.length > 1) card.append(pick("Kick-off", set.ko, [["", "Any time"]].concat(times.map(t => [t, `${t} only`])), v => { set.ko = v; }));
    const l = el("label", null, "Bets to use"); l.style.marginTop = "10px";
    card.append(l, chips);
    if (corners()) card.append(el("p", "sub", "Corners aren't on SpreadEx's list for the acca boost, so using one could lose it."));
    const go = button("btn wide", st.picks.length ? "Build it again" : "Build my acca", start);
    go.disabled = !!busy || !set.types.length || !games().length;
    card.append(go);
    const say = el("div"); say.id = "build-say"; card.append(say);
    return card;
  }
  function paintBusy() {
    const say = document.getElementById("build-say"); if (!say) return;
    say.textContent = "";
    if (problem) say.append(el("p", "sub bad", problem));
    if (needPass) say.append(el("p", "sub", "Prices need the passcode you use on My bets."), P.passForm(needPass));
    else if (busy) say.append(el("p", "sub", busy));
    else if (note) say.append(el("p", "sub", note));
    else if (!games().length) say.append(el("p", "sub", "Every game has kicked off."));
  }

  function acca() {
    const list = picks(), card = el("div", "card"), ready = list.length && list.every(q => q.priced);
    const head = el("div", "acc-head"); head.append(el("b", null, "Your acca"), el("span", "sub", `${list.length} pick${list.length === 1 ? "" : "s"}`)); card.append(head);
    const ol = el("ol", "legs");
    for (const q of list) ol.append(row(q, [button("act", "⇄", () => swap(q), `Swap ${label(q.game, q.bet)}`), button("act", "✕", () => toggle(q), `Remove ${label(q.game, q.bet)}`)]));
    card.append(ol);
    if (!ready) {
      const gone = list.filter(q => q.started || (q.checked && !q.priced));
      card.append(el("p", "sub", gone.length ? `Can't be bet now: ${gone.map(q => label(q.game, q.bet)).join(", ")}. Swap or remove ${gone.length === 1 ? "it" : "them"}.` : "Check the prices to see what this pays."));
      const b = button("btn", "Check prices", () => withPrices(list.map(q => q.game), list.some(q => isCorner(q.bet)), null, true)); b.disabled = !!busy; card.append(b);
      return card;
    }
    const s = sums(list), pays = el("div", "pays");
    pays.append(el("b", null, toOne(s.dec)), el("span", "sub", `Chance they all land: about 1 in ${Math.max(1, Math.round(1 / s.chance))}`)); card.append(pays);
    if (s.dec < target() - 1e-9) card.append(el("div", "note", `This pays less than ${set.odds}/1. Swap in a longer price or add a pick.`));
    if (s.boost) card.append(el("p", "sub", `SpreadEx's ${s.boost}% boost for ${list.length} picks makes it ${toOne(s.boosted)}.`));
    else if (s.lost) card.append(el("div", "note", s.short.length ? `${label(s.short[0].game, s.short[0].bet)} is shorter than 1/10, which cancels the ${s.lost}% boost on the whole acca.`
      : `Corners aren't on SpreadEx's boost list, so this could lose the ${s.lost}% boost.`));
    const line = el("div", "stake"), lab = el("label", null, "Stake £"), stake = el("input"), back = el("span");
    stake.type = "number"; stake.min = "0"; stake.step = "0.5"; stake.inputMode = "decimal"; stake.id = "build-stake"; lab.htmlFor = stake.id; stake.value = load("goals-build-stake", "");
    const returns = () => { const v = parseFloat(stake.value); return v > 0 ? Math.round(v * s.boosted * 100) / 100 : null; };
    const show = () => { const r = returns(); back.textContent = r ? `returns ${money(r)}${s.boost ? " with the boost" : ""}` : ""; };
    stake.oninput = () => { save("goals-build-stake", stake.value); show(); }; show();
    line.append(lab, stake, back); card.append(line);
    const r = el("div", "row");
    if (list.length <= P.MOST) { const a = el("a", "btn", "Open in SpreadEx"); a.href = P.slipLink(list.map(q => q.code)); a.target = "_blank"; a.rel = "noopener noreferrer"; r.append(a); }
    r.append(button("btn ghost", "Log bet", () => {
      const paid = returns(), key = "goals-bets-v1";
      if (!paid) { stake.focus(); return toast("Enter your stake first."); }
      const bet = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), date: data.date, mk: "build", title: "Build a bet", bookie: "SpreadEx",
        stake: parseFloat(stake.value), ret: paid, logged: new Date().toISOString(),
        legs: list.map(q => ({ key: q.id, bet: q.bet, home: q.game.home, away: q.game.away, fx: `${label(q.game, q.bet)} (${q.game.home} v ${q.game.away})`, lg: q.game.league, pct: `${Math.round(q.chance * 100)}%`, role: "leg" })) };
      if (!save(key, load(key, []).concat(bet))) return toast("This browser blocked saving.");
      if (root.GoalsBets) root.GoalsBets.show();
      toast(`Logged: SpreadEx ${money(bet.stake)} to return ${money(paid)}. See Results → My bets.`);
    }), button("btn ghost", "Different picks", others));
    card.append(r, el("p", "sub", `Prices checked ${checked}. Opening it clears anything already on your SpreadEx slip. If the app opens without your picks, press and hold the button and open it in a new tab.`));
    return card;
  }
  function toast(text) { const t = document.getElementById("toast"); if (!t) return alert(text); t.hidden = false; t.textContent = text; setTimeout(() => { t.hidden = true; }, 5000); }

  // One bet per game: the likelier winner, or the line priced nearest to what each pick needs to pay.
  function listFor(t) {
    const each = Math.log(target()) / set.n, now = Date.now();
    return games().map(g => {
      const q = t.bets.map(b => quote(g, b, got[g.key], now)).filter(x => x.chance);
      if (t.id === "win") return q.sort((a, b) => b.chance - a.chance)[0];
      const priced = q.filter(x => x.priced);
      if (!priced.length && q.length && q.every(x => x.checked)) return null;     // SpreadEx doesn't do it
      return priced.length ? priced.sort((a, b) => Math.abs(Math.log(a.dec) - each) - Math.abs(Math.log(b.dec) - each))[0] : q.find(x => x.bet === USUAL[t.id]) || q[0];
    }).filter(Boolean).sort((a, b) => b.chance - a.chance);
  }
  function lists() {
    const out = [el("h2", null, "Pick your own"), el("p", "sub", "SpreadEx's price and how likely each bet is, likeliest first. Tap + to add one to your acca.")];
    out[1].style.margin = "0";
    for (const t of TYPES) {
      const rows = listFor(t), d = el("details", "card"), s = el("summary", null, `${t.name} · ${rows.length}`);
      if (!rows.length) continue;
      d.open = open.has(t.id); d.ontoggle = () => { d.open ? open.add(t.id) : open.delete(t.id); };
      const ol = el("ol", "legs"), some = all.has(t.id) ? rows : rows.slice(0, 8);
      for (const q of some) { const on = st.picks.includes(q.id); ol.append(row(q, [button(`act${on ? " on" : ""}`, on ? "✓" : "+", () => toggle(q), `${on ? "Remove" : "Add"} ${label(q.game, q.bet)}, ${q.game.home} v ${q.game.away}`)])); }
      d.append(s, ol);
      if (some.length < rows.length) d.append(button("btn ghost", `Show all ${rows.length}`, () => { all.add(t.id); paint(); }));
      out.push(d);
    }
    return out;
  }
  function paint() {
    const top = root.scrollY;
    box.textContent = ""; box.append(settings());
    if (st.picks.length) box.append(acca());
    box.append(...lists()); paintBusy();
    if (Math.abs(root.scrollY - top) > 1) root.scrollTo(0, top);
  }
  paint();
})(typeof window !== "undefined" ? window : globalThis);
