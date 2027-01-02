/* The app's accumulators: the ready-made ones on Today, the Build tab, the slip
   and "Is it on?".

   The games, form and over 1.5 picks come from goals/today.json, written by the
   goals report (football_goals/builder.py). Prices come from SpreadEx through
   prices.js, so they need the passcode, and builder.js chooses the bets. Prices,
   picks and stakes stay on this phone: the site is public.

   Two slips: "six" is the short one at bigger odds, "o15" the report's Over 1.5s.
   tracker.html hands over what it already has as `app`. */
(function (root) {
  "use strict";
  const B = root.GoalsBuilder, P = root.GoalsPrices;
  const MIN = 60e3, USABLE = 15 * MIN, FRESH = 2 * MIN;   // how old a price can be to choose bets with, and to bet with
  const ENOUGH = 12;                                       // with fewer UK games than this to go, "UK first" brings in Europe
  const WORDS = ["None", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
  const LOG = "goals-bets-v1", PENDING = "goals-pending", PRICES = "goals-prices";
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  const ukToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
  const icon = (d, size = 19) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const SWAP = icon("M7 7h12l-3-3M17 17H5l3 3"), CROSS = icon("M6 6l12 12M18 6L6 18", 17), PLUS = icon("M12 5v14M5 12h14");

  root.Accas = function (app) {
    const { T, esc, money, clock, dayName } = app, $ = id => document.getElementById(id);
    const put = (el, html) => { if (el.drawn !== html) { el.drawn = html; el.innerHTML = html; } };   // leaves focus and scroll alone when nothing's changed

    // ── What's known ──
    let data = null, missing = "", loadedAt = 0;
    let got = {};                                   // game key -> { at, id, start, bets, corners }
    const set = Object.assign({ n: 6, odds: 20, types: ["win", "over", "btts"], ko: "", where: "first" }, load("goals-build-set", {}));
    let shown = load("goals-build-tab", "win");     // the list open on Build
    let making = load("goals-build-kind", "six") === "o15" ? "o15" : "six";   // and which of the two accas it's for
    const SLIPS = {
      six: { view: "acca", mk: "build", title: "Build a bet", store: "goals-build-", stake: "goals-build-stake" },
      o15: { view: "over15", mk: "o15", title: "Over 1.5 goals", store: "goals-o15-", stake: "goals-o15-stake" },
    };
    const kindOf = view => Object.keys(SLIPS).find(k => SLIPS[k].view === view);
    const slip = { six: null, o15: null };          // { picks: ids, out: ids not wanted, none: why there's nothing good, edited }
    let byKey = {};
    let busy = "", part = 0, problem = "", note = "", retry = null, needPass = false;
    const waiting = [];                             // what he's asked for while prices were being checked

    const keep = kind => save(SLIPS[kind].store + data.date, slip[kind]);
    const find = id => { const [key, bet] = id.split("#"), g = byKey[key]; return g ? B.quote(g, bet, got[key], Date.now()) : null; };
    const startOf = g => (got[g.key] || {}).start || g.start;
    const toCome = () => data.games.filter(g => !(startOf(g) && startOf(g) <= Date.now()));
    // The games he wants: UK only, both, or Europe's leagues only when there's little on here.
    // Cup games are always listed (the UEFA ones unless it's UK only), but with no form they don't count towards "enough".
    function within(list, enough) {
      const uk = list.filter(g => !g.eu);
      if (set.where === "uk") return uk;
      return set.where === "both" || uk.filter(g => !g.cup).length < enough ? list : list.filter(g => !g.eu || g.cup);
    }
    const left = () => within(toCome(), size15() + 4);                          // for the over 1.5
    const games = () => within(toCome().filter(g => !set.ko || g.ko === set.ko), ENOUGH);   // and for the short one
    const target = () => set.odds + 1;
    const usesCorners = () => set.types.includes("corner");
    const ready = () => data && data.date >= ukToday() && data.games.length && toCome().length;
    const onDay = () => dayName(new Date(`${data.date}T12:00`));       // "today", or "Sun 3 Jan", mid-sentence
    const day = () => onDay().replace(/^./, c => c.toUpperCase());
    const tracking = kind => load(LOG, []).some(b => b && b.date === data.date && b.mk === SLIPS[kind].mk);

    const ranked = () => data.over15.keys.map(k => find(`${k}#O1.5`)).filter(Boolean);
    const listed = q => data.over15.keys.includes(q.game.key);
    // Every game's over 1.5, best form first, on the score the report ranks them by. Those without one (cups, too few games) go by price, last.
    const all15 = () => left().map(g => find(`${g.key}#O1.5`)).sort((a, b) => (b.game.score || 0) - (a.game.score || 0) || (b.chance || 0) - (a.chance || 0));
    const spares = () => ranked().concat(all15().filter(q => !listed(q) && !q.game.off));      // the report's come first, and never one it doesn't cover
    const size15 = () => data.over15.size || P.MOST;
    function long() {                               // the over 1.5 picks before he's changed any
      const all = ranked().filter(q => !slip.o15.out.includes(q.id));
      return all.length && all.every(q => q.checked) ? B.long(all, data.over15.size) : { picks: all.slice(0, data.over15.size), short: [], gone: [] };
    }
    // The over 1.5 starts as the report's picks, or empty once one's been placed, until he changes it.
    const picks = kind => (kind === "o15" && !slip.o15.edited ? (tracking("o15") ? [] : long().picks) : slip[kind].picks.map(find).filter(Boolean));

    async function fetchDay() {
      try {
        const r = await fetch(`goals/today.json?v=${Date.now()}`, { cache: "no-store", signal: AbortSignal.timeout(10000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const next = await r.json();
        if (!Array.isArray(next.games) || !next.over15) throw new Error("not the file expected");
        const changed = !data || data.date !== next.date;
        data = next; missing = ""; loadedAt = Date.now();
        byKey = Object.fromEntries(data.games.map(g => [g.key, g]));
        if (!changed) dropMissing();
        if (changed) {
          for (const k of Object.keys(SLIPS)) slip[k] = Object.assign({ picks: [], out: [], none: "", edited: false }, load(SLIPS[k].store + data.date, {}));
          // An over 1.5 slip he emptied and left starts again from the report's picks when the app's next opened.
          if (slip.o15.edited && !slip.o15.picks.length) Object.assign(slip.o15, { out: [], edited: false });
          const kept = load(PRICES, {});
          got = kept.date === data.date ? kept.got : {};
        }
      } catch (e) { if (!data) missing = "Couldn't load the games. Check your signal and try again."; }
      show(app.view());
    }

    // A game that's left the day's list, called off for one, can't stay on a slip. He's told.
    function dropMissing() {
      for (const kind of Object.keys(SLIPS)) {
        const s = slip[kind], gone = s.picks.filter(id => !byKey[id.split("#")[0]]);
        if (!gone.length) continue;
        s.picks = s.picks.filter(id => !gone.includes(id));
        keep(kind);
        app.toast(`${gone.map(id => id.split("#")[0].split("|").slice(1).join(" v ")).join(" and ")} ${gone.length === 1 ? "has" : "have"} left today's games, so ${gone.length === 1 ? "it's" : "they're"} off your slip.`);
      }
    }

    // ── Prices ──
    async function price(list, corners, age) {
      const stale = g => { const x = got[g.key]; return !x || Date.now() - x.at > age || (corners && !x.corners); };
      const want = list.filter(stale), listed = {};
      if (!want.length) return;
      const leagues = [...new Set(want.filter(g => !(got[g.key] || {}).id).map(g => g.league))];
      const ask = async l => { listed[l] = (await P.ask({ do: "games", league: l })).games; };
      if (leagues.length) { await ask(leagues[0]); await P.pool(leagues.slice(1), ask); }   // one first, so a wrong passcode is one wrong try
      let done = 0, failed = 0, old = 0, why = null;
      await P.pool(want, async g => {
        const had = got[g.key] || {}, theirs = had.id ? had : P.findGame(listed[g.league] || [], { date: data.date, home: g.home, away: g.away }, T);
        try {
          if (!theirs) got[g.key] = { at: Date.now(), bets: {}, corners: true };
          else {
            const bets = (await P.ask({ do: "bets", id: theirs.id })).bets, both = corners || !!had.corners;
            if (both) Object.assign(bets, (await P.ask({ do: "corners", id: theirs.id })).bets);
            got[g.key] = { at: Date.now(), id: theirs.id, start: theirs.start, bets, corners: both };
          }
        } catch (e) {   // the last price will do while it's recent enough
          if (got[g.key] && Date.now() - got[g.key].at <= USABLE) old++; else delete got[g.key];
          failed++; why = e;
        }
        part = ++done / want.length;
        if (want.length > 12) { busy = `Checking SpreadEx: ${done} of ${want.length} games`; paint(); }
      });
      save(PRICES, { date: data.date, got });
      if (failed === want.length) throw why;
      const none = failed - old, some = n => `${n} game${n === 1 ? "" : "s"}`;
      note = [old ? `Couldn't recheck ${some(old)}, so ${old === 1 ? "it has its" : "they have their"} last price.` : "",
        none ? `Couldn't price ${some(none)}, so ${none === 1 ? "it" : "they"} can't be picked yet.` : ""].filter(Boolean).join(" ");
    }

    // Prices first, then something with them. One check at a time: anything he taps meanwhile is done after it.
    const carryOn = () => { const next = waiting.shift(); if (next) next(); };
    async function run(list, { corners = false, age = USABLE }, then) {
      if (busy) {
        if (then) { waiting.push(() => run(list, { corners, age }, then)); app.toast("Prices are still coming in. I'll do that next."); }
        return;
      }
      if (!list.length) return carryOn();
      problem = note = ""; needPass = false;
      retry = () => run(list, { corners, age }, then);
      if (!P.pass()) { needPass = true; return paint(); }
      busy = "Checking SpreadEx"; part = 0; paint();
      try { await price(list, corners, age); if (then) then(); retry = null; }
      catch (e) { waiting.length = 0; problem = e.message; if (e.why === "passcode") { P.keepPass(""); needPass = true; } }
      busy = ""; paint();
      if (note && app.view() === "build") app.toast(note);
      carryOn();
    }

    // ── Choosing ──
    const pool = () => { const bets = B.TYPES.filter(t => set.types.includes(t.id)).flatMap(t => t.bets), now = Date.now();
      return games().flatMap(g => bets.map(b => B.quote(g, b, got[g.key], now))).filter(q => !slip.six.out.includes(q.id)); };
    const word = n => WORDS[n].toLowerCase();
    // A new short one. Nothing is offered unless it's all bets worth picking, or he's asked for one anyway.
    function make(anyway) {
      const s = slip.six, r = B.fill(pool(), set.n, target());
      s.none = "";
      if (r.good || anyway) {
        s.picks = r.picks.map(q => q.id);
        if (r.picks.length < set.n) note = `Only ${r.picks.length} game${r.picks.length === 1 ? "" : "s"} could be used.`;
        else if (!r.reached) note = `This is the longest ${word(set.n)} I could get.`;
      } else {
        const usable = new Set(pool().filter(q => q.priced).map(q => q.game.key)).size;
        s.picks = [];
        s.none = !usable ? "prices" : usable < set.n ? `Only ${usable} game${usable === 1 ? "" : "s"} left to use.`
          : `No ${word(set.n)} bets with form behind them reach ${set.odds}/1 without a long shot.`;
      }
      keep("six");
      return r;
    }
    const choose = () => {
      slip.six.out = [];
      if (!games().length) { slip.six.none = set.ko ? `The ${set.ko} games have kicked off.` : "There are no UK games left."; slip.six.picks = []; keep("six"); return paint(); }
      return run(games(), { corners: usesCorners() }, () => {
        const r = make(), all = load(root.Suggested.KEY, {});
        if (r.good && root.Suggested.note(all, data.date, r.picks.map(q => ({ ...q, start: startOf(q.game) })))) save(root.Suggested.KEY, all);
      });
    };
    function others() {
      const s = slip.six;
      s.out = s.out.concat(s.picks);
      return run(games(), { corners: usesCorners() }, () => {
        if (make().good) return;
        s.out = []; make(); app.toast("That's all the good ones. Back to the first.");
      });
    }
    // Today opens with one already made, once a day. After that it's only priced again when he looks at it.
    let tried = 0;
    function first() {
      const s = slip.six;
      if (!ready() || !P.pass() || s.picks.length || s.none || tracking("six") || Date.now() - tried < 30 * MIN) return;
      tried = Date.now();
      choose();
    }

    // Whatever he takes off isn't offered back when he asks for the rest to be filled, unless he adds it again himself.
    const takeOff = (kind, id) => { const s = slip[kind]; s.picks = s.picks.filter(x => x !== id); if (!s.out.includes(id)) s.out.push(id); };
    const putOn = (kind, id) => { const s = slip[kind]; s.picks = s.picks.concat(id); s.out = s.out.filter(x => x !== id); };
    let moved = 0;                                  // when a tap last moved the rows, as a double tap would hit whichever is there now
    const tooSoon = () => Date.now() - moved < 500;
    function drop(kind, id) {
      if (tooSoon()) return;
      moved = Date.now();
      if (kind === "o15") own15();
      takeOff(kind, id);
      keep(kind);
    }
    // Tops his own six back up.
    function fill6() {
      const s = slip.six, mine = picks("six"), r = B.topUp(pool(), mine, set.n, target());
      s.picks = mine.concat(r.add).map(q => q.id); s.none = "";
      note = r.short ? (r.add.length ? `Only ${word(r.add.length)} more could be added.` : "There's nothing else good left to add.") : r.reached ? "" : `This is the longest ${word(set.n)} I could get around your picks.`;
      keep("six");
    }
    function swap(kind, id, looked) {
      const s = slip[kind], q = find(id);
      if (kind === "o15") {
        const now = picks("o15").map(x => x.id), spare = spares().filter(x => !now.includes(x.id) && !s.out.includes(x.id)), next = spare.find(x => x.priced && !P.tooShort(x.price));
        if (!now.includes(id)) return;              // tapped twice, or gone since
        if (!next && !looked && spare.some(x => !x.checked)) return run(left(), {}, () => swap(kind, id, true));
        if (!next) return app.toast("There are no more picks to swap in.");
        s.picks = now.map(x => (x === id ? next.id : x)); s.out.push(id); s.edited = true;
        keep(kind); return paint();
      }
      s.out.push(id);
      run(games(), { corners: usesCorners() }, () => {
        if (!s.picks.includes(id)) return;
        const others = picks("six").filter(x => x.id !== id), [next] = B.topUp(pool().filter(x => x.game.key !== q.game.key), others, others.length + 1, target()).add;
        if (!next) return app.toast("There's nothing left to swap in.");
        s.picks = s.picks.map(x => (x === id ? next.id : x));   // it takes the old one's place
        keep("six");
      });
    }
    const own15 = () => { slip.o15.picks = picks("o15").map(q => q.id); slip.o15.edited = true; };   // from here on they're his, not the report's
    function fill15() {
      run(left(), {}, () => {
        own15();
        if (!slip.o15.picks.length) slip.o15.out = [];   // nothing on it is a fresh start, not 20 games he didn't want
        const s = slip.o15, could = spares().filter(q => !s.picks.includes(q.id) && q.priced && !P.tooShort(q.price)), free = could.filter(q => !s.out.includes(q.id));
        s.picks = s.picks.concat(free.slice(0, Math.max(0, size15() - s.picks.length)).map(q => q.id));
        if (s.picks.length < size15()) note = could.length > free.length ? `That's ${s.picks.length}, without the ones you took off.` : `Only ${s.picks.length} games are priced at 1/10 or longer.`;
        keep("o15");
      });
    }
    function toggle(id) {
      if (tooSoon()) return;
      if (making === "o15") own15();
      const kind = making, s = slip[kind], had = s.picks.find(x => x !== id && x.split("#")[0] === id.split("#")[0]);
      if (s.picks.includes(id)) takeOff(kind, id);
      else if (kind === "o15" && s.picks.length >= P.MOST) return app.toast(`A SpreadEx slip holds ${P.MOST}. Take one off first.`);
      else if (had) {                               // one bet a game, so this one takes its place, and says so
        s.picks = s.picks.map(x => (x === had ? id : x)); s.out = s.out.filter(x => x !== id);
        moved = Date.now();
        app.toast(`Swapped: ${title(find(id))} is on, ${title(find(had))} is off.`);
      } else putOn(kind, id);
      s.none = ""; keep(kind); paint();
    }

    // ── Drawing ──
    const button = (action, text, cls = "go", id = "") => `<button class="${cls}" type="button" data-a="${action}"${id ? ` data-id="${esc(id)}"` : ""}>${text}</button>`;
    const oneIn = p => `1 in ${Math.max(1, Math.round(1 / p)).toLocaleString("en-GB")}`;
    const frac = price => (price === "1/1" ? "Evens" : price);
    const title = q => B.label(q.game, q.bet);
    function status() {
      if (needPass) return `<form class="card pad" data-pass>${problem ? `<p class="bad">${esc(problem)}</p>` : ""}<p>Prices need the passcode you use for Add bet.</p>
        <div class="ask"><input type="password" name="pass" autocomplete="current-password" aria-label="Passcode" placeholder="Passcode"><button class="go">Continue</button></div></form>`;
      if (busy) return `<div class="card pad" role="status"><b>${esc(busy)}</b><div class="meter"><i style="width:${Math.round(part * 100)}%"></i></div></div>`;
      if (problem) return `<div class="card pad"><p>${esc(problem)}</p>${button("retry", "Try again", "go two")}</div>`;
      return note ? `<div class="warn">${esc(note)}</div>` : "";
    }
    function nothingToday() {
      if (!data) return missing ? `<div class="card pad"><p>${esc(missing)}</p>${button("reload", "Try again", "go two")}</div>` : `<div class="card pad"><p class="sub">Loading the games</p></div>`;
      if (data.date < ukToday() || !data.games.length) return `<div class="card pad"><h2>No new picks yet</h2><p class="sub">The last ones were for ${esc(onDay())}. New ones come the night before a day with enough games.</p><a class="go two" href="goals/">Open the goals report</a></div>`;
      return `<div class="card pad"><h2>That's it for ${esc(onDay())}</h2><p class="sub">Every game in the picks has kicked off.</p></div>`;
    }
    const hero = (s, extra) => `<div class="hero"><div class="big">${B.toOne(s.dec)}</div><div class="say"><b>lands about ${oneIn(s.chance)}</b><span>${extra}</span></div></div>`;
    const stakeOf = kind => { const v = parseFloat(load(SLIPS[kind].stake, "")); return v > 0 ? v : null; };
    const returns = (kind, s) => (stakeOf(kind) ? Math.round(stakeOf(kind) * s.boosted * 100) / 100 : null);
    const boost = s => (s.boost ? `${B.toOne(s.boosted)} with SpreadEx's ${s.boost}% boost` : s.short.length ? `Loses SpreadEx's ${s.lost}% boost` : s.lost ? `SpreadEx's ${s.lost}% boost may not apply` : "No boost under 3 picks");

    function sixCard() {
      if (tracking("six")) return "";
      const s = slip.six, list = picks("six"), abroad = games().some(g => g.eu && !g.cup), names = B.TYPES.filter(t => set.types.includes(t.id)).map(t => (t.id === "btts" ? "BTTS" : t.chip.toLowerCase()));
      const what = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] || "no bets chosen";
      const top = `<div class="names"><div><h2>${WORDS[set.n]} at ${set.odds}/1 or more</h2><div class="sub">${esc(`${day()}, ${abroad ? "UK and Europe, " : ""}${set.ko ? `${set.ko} games, ` : ""}${what}`)}</div></div>${button("options", "Change", "text")}</div>`;
      let body;
      if (needPass || busy || problem) body = status();
      else if (s.none === "prices") body = `<p class="sub">SpreadEx hasn't priced these games yet.</p>${button("build", "Check again", "go two")}`;
      else if (s.none) body = `<p><b>Nothing good ${esc(onDay())}</b></p><p class="sub">${esc(s.none)}</p><div class="btns">${button("options", "Change what to build", "go two")}${button("anyway", "Build one anyway", "go two")}</div>`;
      else if (!list.length) body = button("build", "Find the picks");
      else if (!list.every(q => q.priced)) {
        const gone = list.filter(q => q.started || q.checked);
        body = `<p class="sub">${gone.length ? `${gone.length} of these picks can't be bet now.` : "These need pricing again."}</p><div class="btns">${button("six", "See the slip", "go two")}${button("build", "Find new picks")}</div>`;
      } else {
        const t = B.sums(list), r = returns("six", t), at = oldest(list), when = Date.now() - at > USABLE ? `Prices from ${clock(at)}. ` : "";
        const blind = list.filter(q => q.game.cup).length;
        body = `${hero(t, r ? `${money(stakeOf("six"))} returns ${money(r)}` : boost(t))}<ul class="mini">${list.map(q => `<li><span>${esc(title(q))}${q.bet === "H" || q.bet === "A" ? "" : `<small>${esc(`${q.game.home} v ${q.game.away}`)}</small>`}</span><b>${frac(q.price)}</b></li>`).join("")}</ul>
          ${blind ? `<p class="sub">${blind === list.length ? "All" : blind} of these ${blind === 1 ? "is a cup game" : "are cup games"}, picked on price alone.</p>` : ""}${when || note ? `<p class="sub">${when}${esc(note)}</p>` : ""}<div class="btns">${button("six", "Check and place")}${button("others", `Different ${word(set.n)}`, "go two")}</div>`;
      }
      return `<article class="card pad">${top}${body}</article>`;
    }
    function longCard() {
      if (tracking("o15") || (!data.over15.size && left().length < size15())) return "";
      const list = picks("o15"), all = list.length && list.every(q => q.priced), t = all && B.sums(list), skipped = slip.o15.edited ? 0 : long().short.length;
      if (!list.length) return `<article class="card pad"><h2>Over 1.5 goals</h2><div class="sub">${esc(day())}, no picks yet</div><div class="btns">${button("fill15", `Find ${size15()}`, "go two")}${button("own15", "Build my own", "go two")}</div></article>`;
      return `<article class="card pad"><div class="names"><div><h2>Over 1.5 goals, ${list.length} game${list.length === 1 ? "" : "s"}</h2><div class="sub">${esc(day())}, ${slip.o15.edited ? "your picks" : "picked on form"}${skipped ? `. ${skipped} left out, shorter than 1/10` : ""}</div></div>
        ${all ? `<div class="money"><b>${B.toOne(t.dec)}</b><span class="sub">${oneIn(t.chance)}</span></div>` : ""}</div><div class="btns">${button("o15", "Check and place", "go two")}${button("own15", "Build my own", "go two")}</div></article>`;
    }
    const drawToday = () => put($("offers"), ready() ? sixCard() + longCard() : nothingToday());

    function row(q, buttons, known) {             // `known`: the list it's in already says it's too short
      const flags = [q.started ? "Kicked off" : q.price && !q.open ? "Suspended on SpreadEx" : !q.price && q.checked ? "Not priced on SpreadEx" : "",
        !known && q.price && q.open && P.tooShort(q.price) ? "Shorter than 1/10, so it cancels the boost" : "", q.doubt ? "Form doesn't back this price" : ""].filter(Boolean);
      const match = `${q.game.home} v ${q.game.away}`, when = `${q.game.short}${q.game.ko ? ` ${q.game.ko}` : ""}`, one = q.bet === "O1.5";   // the over 1.5s are all the same bet
      const why = q.why || (q.game.cup ? "No form for cup games" : "");
      // Over 1.5s are ranked on form, so that's the figure they show. SpreadEx's own chance isn't: beside a list in another order it only confuses.
      const form = one && q.game.score ? `<span><b class="form">Form ${Math.round(q.game.score)}%</b> ${esc(q.why)}</span>` : one && !q.game.cup ? "<span>Too few games for a form score</span>" : why ? `<span>${esc(why)}</span>` : "";
      return `<li class="pick"><div><b>${esc(one ? match : title(q))}</b><span>${esc(one ? when : `${match}, ${when}`)}</span>${form}${one && q.game.off ? "<span>Not a 3pm kick-off, so it isn't picked for you</span>" : ""}${flags.map(f => `<span class="bad">${f}</span>`).join("")}</div>${buttons}</li>`;
    }
    const odds = q => `<div class="price"><b>${q.price ? frac(q.price) : "–"}</b><span>${q.bet !== "O1.5" && q.chance ? `${Math.round(q.chance * 100)}%` : ""}</span></div>`;
    const small = (action, q, pic, name) => `<button class="icon" type="button" data-a="${action}" data-id="${esc(q.id)}" aria-label="${name} ${esc(title(q))}, ${esc(q.game.home)} v ${esc(q.game.away)}">${pic}</button>`;
    const slipGames = list => list.map(q => q.game);
    const oldest = list => Math.min(...list.map(q => (got[q.game.key] || { at: 0 }).at));

    function drawSlip(kind) {
      const el = $("slip");
      if (!ready()) return put(el, nothingToday());
      const list = picks(kind);
      if (!list.length && kind === "o15") return put(el, `${status()}<div class="card pad"><h2>No picks on here yet</h2><p class="sub">Start with the ${size15()} with the best form, or pick your own.</p><div class="btns">${button("fill15", `Find ${size15()}`)}${button("own15", "Pick my own", "go two")}</div></div>`);
      if (!list.length) return put(el, `${status()}<div class="card pad"><h2>No picks on here yet</h2><p class="sub">Let it find ${word(set.n)} for you, or pick your own.</p><div class="btns">${button("build", `Find ${word(set.n)}`)}${button("tobuild", "Pick my own", "go two")}</div></div>`);
      const bettable = list.every(q => q.priced), s = bettable && B.sums(list), stake = load(SLIPS[kind].stake, "");
      const out = [needPass || problem || note ? status() : ""];
      if (bettable) {
        const warn = s.short.length ? `${s.short[0].bet === "O1.5" ? "" : `${title(s.short[0])} in `}${s.short[0].game.home} v ${s.short[0].game.away} is shorter than 1/10, which cancels the ${s.lost}% boost. Swap it out.`
          : s.corners.length && s.lost ? `Corners aren't on SpreadEx's list for the boost, so this could lose the ${s.lost}%.`
          : kind === "six" && s.dec < target() - 1e-9 ? `This pays less than ${set.odds}/1. Swap in a longer price or add a pick.` : "";
        out.push(`<div class="card pad">${hero(s, boost(s))}${warn ? `<p class="doubt">${esc(warn)}</p>` : ""}
          <div class="staking"><label for="slip-stake">Stake £</label><input id="slip-stake" inputmode="decimal" autocomplete="off" value="${esc(stake)}"><span id="slip-back"></span></div></div>`);
      }
      if (kind === "o15") out.push(`<p class="sub lead">${slip.o15.edited ? "Your picks." : `The ${list.length} games with the best form, best first.`} Under each is the average number of goals in the home and away teams' league games this season. Price only matters if it's shorter than 1/10, which cancels the boost.</p>`);
      out.push(`<ol class="card">${list.map(q => row(q, odds(q) + small("swap", q, SWAP, "Swap") + small("drop", q, CROSS, "Remove"))).join("")}</ol>`);
      if (kind === "six") out.push(`<div class="btns">${button("others", `Different ${word(set.n)}`, "go two alt")}${button("tobuild", "Add a pick", "go two alt")}</div>`);
      else {
        out.push(`<div class="btns">${button("own15", "Add or change picks", "go two alt")}</div>`);
        const others = ranked().filter(q => !list.some(x => x.id === q.id)), short = others.filter(q => q.priced && P.tooShort(q.price)), spare = others.filter(q => !short.includes(q));
        const more = (name, qs, known) => { if (qs.length) out.push(`<h2 class="label">${name}</h2><ol class="card">${qs.map(q => row(q, odds(q) + (q.priced ? small("add", q, PLUS, "Add") : ""), known)).join("")}</ol>`); };
        more("Left out, shorter than 1/10", short, true);
        more("Spares, best form first", spare);
      }
      if (bettable) out.push(`<p class="sub lead">Prices from ${clock(oldest(list))}. Opening it clears anything already on your SpreadEx slip. If your picks aren't on it, press and hold the button and open it in Chrome instead.</p>`);
      put(el, out.join(""));
      drawReturn(kind);
    }
    function drawReturn(kind) {
      const el = $("slip-back"), list = picks(kind);
      if (el) { const r = returns(kind, B.sums(list)); el.innerHTML = r ? `returns <b>${money(r)}</b>` : ""; }
    }

    // While he's looking at a list its rows stay where they are: one that moves as prices come in puts the wrong bet under his finger.
    let order = { of: "", keys: [] };
    function steady(of, list) {
      if (order.of !== of || (!order.live && !busy)) order = { of, live: list.every(q => q.checked), keys: list.map(q => q.game.key) };
      const at = q => { const i = order.keys.indexOf(q.game.key); return i < 0 ? 1e3 : i; };
      return list.slice().sort((a, b) => at(a) - at(b));
    }
    // One bet a game: the likelier winner, or the line priced nearest to what each pick needs to pay.
    function listFor(type) {
      const each = Math.log(target()) / set.n, now = Date.now(), on = slip.six.picks;
      return games().map(g => {
        const all = type.bets.map(b => B.quote(g, b, got[g.key], now)), mine = all.find(q => on.includes(q.id)), q = all.filter(x => x.chance);
        if (mine) return mine;
        if (type.id === "win") return q.sort((a, b) => b.chance - a.chance)[0];
        const priced = q.filter(x => x.priced);
        if (!priced.length && q.length && q.every(x => x.checked)) return null;   // SpreadEx doesn't do it
        return priced.length ? priced.sort((a, b) => Math.abs(Math.log(a.dec) - each) - Math.abs(Math.log(b.dec) - each))[0] : q.find(x => x.bet === B.USUAL[type.id]) || q[0];
      }).filter(Boolean).sort((a, b) => b.chance - a.chance);
    }
    const row15 = (q, on) => row(q, q.priced ? pickButton(q, on) : odds(q));
    // A game he already has under another bet. Taking this one means losing that one, so it's set apart and says so.
    const swapRow = (q, had) => row({ ...q, why: `You have: ${title(had)}` }, q.priced ? `<button class="odd" type="button" data-a="pick" data-id="${esc(q.id)}" aria-label="Swap ${esc(title(had))} for ${esc(title(q))}, ${esc(q.game.home)} v ${esc(q.game.away)}, ${frac(q.price)}"><b>${frac(q.price)}</b><span>Swap</span></button>` : odds(q));
    const pickButton = (q, yes) => `<button class="odd" type="button" data-a="pick" data-id="${esc(q.id)}" aria-pressed="${yes}" aria-label="${yes ? "Remove" : "Add"} ${esc(title(q))}, ${esc(q.game.home)} v ${esc(q.game.away)}, ${frac(q.price)}"><b>${frac(q.price)}</b><span>${q.bet !== "O1.5" ? `${Math.round(q.chance * 100)}%` : yes ? "On" : "Add"}</span></button>`;
    function drawBuild() {
      const el = $("build");
      if (!ready()) return put(el, nothingToday());
      const which = `<div class="which" role="group" aria-label="Which acca">${[["six", `${WORDS[set.n]} at ${set.odds}/1`], ["o15", "Over 1.5 goals"]].map(([k, t]) => `<button type="button" data-a="making" data-id="${k}" aria-pressed="${making === k}">${t}</button>`).join("")}</div>`;
      const above = !busy && (needPass || problem) ? status() : "";   // a check shows in the bar and what came of it as a toast: a card here would move the list
      if (making === "o15") {
        const on = new Set(picks("o15").map(q => q.id)), list = steady("o15", all15().filter(q => q.price || !q.checked));
        return put(el, `${which}${above}<div class="names lead"><p class="sub">${esc(day())}, best form first. The price doesn't change the order, but one shorter than 1/10 cancels the boost.</p>${on.size ? button("clear15", "Clear", "text") : ""}</div>${list.length ? `<ol class="card">${list.map(q => row15(q, on.has(q.id))).join("")}</ol>` : `<div class="card pad"><p class="sub">SpreadEx hasn't priced any of these yet.</p></div>`}`);
      }
      const type = B.TYPES.find(t => t.id === shown) || B.TYPES[0], on = slip.six.picks;
      const others = new Map(picks("six").map(q => [q.game.key, q])), all = steady(type.id, listFor(type)), had = q => (on.includes(q.id) ? null : others.get(q.game.key));
      const list = all.filter(q => !had(q)), taken = all.filter(had);
      const chips = `<div class="chips" role="group" aria-label="Kind of bet">${B.TYPES.map(t => `<button type="button" data-a="type" data-id="${t.id}" aria-pressed="${t === type}">${t.chip}</button>`).join("")}</div>`;
      const rows = list.map(q => { const yes = on.includes(q.id);
        return row(q, q.priced ? pickButton(q, yes) : odds(q)); }).join("");
      const swaps = taken.length ? `<h2 class="label">Games already on your slip</h2><p class="sub lead">A slip takes one bet a game, so picking here swaps the one you have.</p><ol class="card">${taken.map(q => swapRow(q, had(q))).join("")}</ol>` : "";
      put(el, `${which}${above}${chips}<p class="sub lead">${esc(day())}${set.ko ? `, ${set.ko} games` : ""}. The % is how likely each bet is, likeliest first.</p>${rows ? `<ol class="card">${rows}</ol>` : `<div class="card pad"><p class="sub">${taken.length ? "Every game with this bet is already on your slip." : "SpreadEx hasn't priced any of these yet."}</p></div>`}${swaps}`);
    }

    function drawBar() {
      const el = $("bar"), view = app.view(), kind = kindOf(view);
      let html = "";
      if (ready() && kind) {
        const list = picks(kind), bad = list.filter(q => q.started || (q.checked && !q.priced));
        if (list.length) {
          if (busy) html = `<div><b>Checking prices</b><span>${list.length} picks</span></div><button class="go" type="button" disabled>Open in SpreadEx</button>`;
          else if (bad.length) html = `<div><b>${bad.length} can't be bet</b><span>Swap or remove ${bad.length === 1 ? "it" : "them"} to carry on</span></div>`;
          else if (!list.every(q => q.priced) || Date.now() - oldest(list) > USABLE) html = `<div><b>${list.length} picks</b><span>These need pricing</span></div>${button("check", "Check prices")}`;
          else if (list.length > P.MOST) html = `<div><b>Too many picks</b><span>A SpreadEx slip holds ${P.MOST}. Take ${list.length - P.MOST} off.</span></div>`;
          else {
            const s = B.sums(list), r = returns(kind, s);
            html = `<div><b>${B.toOne(s.boosted)}</b><span>${r ? `${money(stakeOf(kind))} returns ${money(r)}` : `${list.length} picks`}</span></div><a class="go" data-a="opened" href="${esc(P.slipLink(list.map(q => q.code)))}" target="_blank" rel="noopener noreferrer">Open in SpreadEx</a>`;
          }
        }
      } else if (ready() && view === "build" && making === "o15") {
        const list = picks("o15"), s = B.sums(list.filter(q => q.priced)), n = list.length, size = size15();
        html = `<div><b>${n ? `${n} pick${n === 1 ? "" : "s"}, ${B.toOne(s.dec)}` : "No picks yet"}</b><i class="meter"><i class="${n >= size ? "full" : ""}" style="width:${Math.round(Math.min(1, n / size) * 100)}%"></i></i><span>${busy ? esc(busy) : s.short.length ? `${s.short.length} too short for the boost` : s.boost ? `${B.toOne(s.boosted)} with the ${s.boost}% boost` : `Aiming for ${size}`}</span></div>
          ${n < size ? `<button class="go two" type="button" data-a="fill15"${busy ? " disabled" : ""}>Fill to ${size}</button>` : ""}${n ? button("o15", "Slip") : ""}`;
      } else if (ready() && view === "build") {
        const list = picks("six"), s = B.sums(list.filter(q => q.priced)), full = list.length ? Math.min(1, Math.log(s.dec) / Math.log(target())) : 0;
        html = `<div><b>${list.length ? `${list.length} pick${list.length === 1 ? "" : "s"}, ${B.toOne(s.dec)}` : "No picks yet"}</b><i class="meter"><i class="${full >= 1 ? "full" : ""}" style="width:${Math.round(full * 100)}%"></i></i><span>${busy ? esc(busy) : `${full >= 1 ? "Past" : "Aiming for"} ${set.odds}/1`}</span></div>
          ${list.length < set.n ? `<button class="go two" type="button" data-a="fill"${busy ? " disabled" : ""}>Fill to ${word(set.n)}</button>` : ""}${list.length ? button("six", "Slip") : ""}`;
      }
      put(el, html);
      el.hidden = !html;
    }
    function paint() {
      const view = app.view(), kind = kindOf(view);
      if (view === "today") drawToday(); else if (view === "build") drawBuild(); else if (kind) drawSlip(kind);
      drawBar();
    }

    // A screen has just been opened, or come back to.
    function show(view) {
      if (!busy) note = "";
      order.of = "";                                // a fresh look, so likeliest first again
      paint();
      const kind = kindOf(view);
      if (!ready() || busy || needPass || view === "history") return;
      if (view === "today") first();
      else if (!P.pass()) { if (view === "build" || picks(kind).length) run(kind ? slipGames(picks(kind)) : making === "o15" ? left() : games(), {}); }
      else if (view === "build" && making === "o15") run(left().filter(g => !got[g.key] || Date.now() - got[g.key].at > USABLE), {});
      else if (view === "build") run(games().filter(g => !got[g.key] || Date.now() - got[g.key].at > USABLE || (shown === "corner" && !got[g.key].corners)), { corners: shown === "corner" });
      else {
        const old = age => q => !got[q.game.key] || Date.now() - got[q.game.key].at > age, list = picks(kind);
        const want = new Set(list.filter(old(FRESH)).concat(kind === "o15" ? ranked().filter(old(USABLE)) : []).map(q => q.game));
        run([...want], { age: 0, corners: list.some(q => B.isCorner(q.bet)) });
      }
    }

    // ── "Is it on?" ──
    function opened(kind) {
      const list = picks(kind), s = B.sums(list), stake = stakeOf(kind);
      const bet = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), date: data.date, mk: SLIPS[kind].mk, title: SLIPS[kind].title, bookie: "SpreadEx",
        stake, ret: returns(kind, s), logged: new Date().toISOString(),
        legs: list.map(q => { const game = `${q.game.home} v ${q.game.away}`;
          return { key: kind === "o15" ? q.game.key : q.id, bet: q.bet, home: q.game.home, away: q.game.away, fx: kind === "o15" ? game : `${title(q)} (${game})`, lg: q.game.league, price: Math.round(P.decimal(q.price) * 1e4) / 1e4, pct: `${Math.round(q.chance * 100)}%`, role: "leg" }; }) };
      save(PENDING, { at: Date.now(), kind, pays: s.boosted, bet });
      setTimeout(ask, 700);                         // once SpreadEx has opened over the top
    }
    const pending = () => { const p = load(PENDING, null); return p && p.bet && Date.now() - p.at < 12 * 60 * MIN ? p : null; };
    const forget = () => { try { localStorage.removeItem(PENDING); } catch (e) { /* asked again */ } };
    function ask() {
      const p = pending(), box = $("placed");
      if (!p || box.open) return;
      const f = $("placed-form").elements;
      $("placed-what").textContent = `${p.bet.legs.length} picks at ${B.toOne(p.pays)}, SpreadEx. Change the figures if your slip said something else.`;
      f.stake.value = p.bet.stake || ""; f.ret.value = p.bet.ret ? p.bet.ret.toFixed(2) : "";
      f.ret.dataset.own = "";
      box.showModal();
    }
    $("placed-form").addEventListener("input", e => {
      const f = $("placed-form").elements, p = pending();
      if (e.target === f.ret) f.ret.dataset.own = "yes";
      else if (!f.ret.dataset.own && p) { const v = parseFloat(f.stake.value); f.ret.value = v > 0 ? (v * p.pays).toFixed(2) : ""; }
    });
    $("placed-form").addEventListener("submit", e => {
      e.preventDefault();
      const p = pending(), f = e.target.elements, num = x => { const v = parseFloat(x.value.replace(/[£,\s]/g, "")); return v > 0 ? Math.round(v * 100) / 100 : null; };
      $("placed").close();
      if (!p) return;
      const all = load(LOG, []);
      if (!all.some(b => b.id === p.bet.id) && !save(LOG, all.concat({ ...p.bet, stake: num(f.stake), ret: num(f.ret) }))) return app.toast("This browser blocked saving.");
      forget();
      if (data && data.date === p.bet.date) { slip[p.kind] = { picks: [], out: [], none: "", edited: false }; keep(p.kind); }
      app.placed(`goals-${p.bet.id}`);
    });
    $("placed-no").addEventListener("click", () => { forget(); $("placed").close(); });

    // ── What to build ──
    function options() {
      const f = $("options-form"), times = data ? [...new Set(data.games.map(g => g.ko).filter(Boolean))].sort() : [];
      const pick = (name, now, list) => `<select name="${name}">${list.map(([v, t]) => `<option value="${v}"${String(v) === String(now) ? " selected" : ""}>${t}</option>`).join("")}</select>`;
      $("options-fields").innerHTML = `<div class="fields"><label>Picks${pick("n", set.n, WORDS.slice(2).map((w, i) => [i + 2, i + 2]))}</label><label>Pays at least${pick("odds", set.odds, [5, 10, 15, 20, 25, 33, 50, 100].map(o => [o, `${o}/1`]))}</label>
        <label class="wide">Leagues${pick("where", set.where, [["first", "UK, and Europe on quiet days"], ["both", "UK and Europe"], ["uk", "UK only"]])}</label><label class="wide">Kick-off${pick("ko", times.includes(set.ko) ? set.ko : "", [["", "Any time"], ...times.map(t => [t, `${t} only`])])}</label></div>
        <fieldset class="chips"><legend>Bets it can use</legend>${B.TYPES.map(t => `<label><input type="checkbox" name="type" value="${t.id}"${set.types.includes(t.id) ? " checked" : ""}><span>${t.chip}</span></label>`).join("")}</fieldset>
        <p class="sub">Corners aren't on SpreadEx's list for the acca boost, so using one could lose it.</p>`;
      if (!f.closest("dialog").open) f.closest("dialog").showModal();
    }
    $("options-form").addEventListener("submit", e => {
      e.preventDefault();
      const f = new FormData(e.target), types = f.getAll("type");
      if (!types.length) return app.toast("Choose at least one kind of bet.");
      Object.assign(set, { n: Number(f.get("n")), odds: Number(f.get("odds")), ko: f.get("ko"), where: f.get("where"), types });
      save("goals-build-set", set);
      $("options").close();
      if (!ready()) return paint();
      slip.six.none = ""; slip.six.picks = [];
      if (app.view() !== "today" || tracking("six")) app.go("acca");
      choose();
    });

    // ── Taps ──
    const slipKind = () => kindOf(app.view()) || "six";
    const switchTo = kind => { making = kind; save("goals-build-kind", kind); };
    const DO = {
      build: choose, others, options, reload: fetchDay, retry: () => retry && retry(),
      six: () => app.go("acca"), o15: () => app.go("over15"), tobuild: () => { switchTo("six"); app.go("build"); }, own15: () => { switchTo("o15"); app.go("build"); },
      making: id => { switchTo(id); window.scrollTo(0, 0); show("build"); }, fill15, clear15: () => { Object.assign(slip.o15, { picks: [], out: [], edited: true }); keep("o15"); paint(); },
      anyway: () => run(games(), { corners: usesCorners() }, () => { make(true); app.go("acca"); }),
      fill: () => run(games(), { corners: usesCorners() }, fill6),
      check: () => { const list = picks(slipKind()); run(slipGames(list), { age: 0, corners: list.some(q => B.isCorner(q.bet)) }); },
      swap: id => swap(slipKind(), id), drop: id => { drop(slipKind(), id); paint(); },
      add: id => { own15(); if (!slip.o15.picks.includes(id)) putOn("o15", id); keep("o15"); paint(); },
      pick: toggle, opened: () => opened(slipKind()),
      type: id => { shown = id; save("goals-build-tab", id); show("build"); },
    };
    document.addEventListener("click", e => {
      const el = e.target.closest("[data-a]");
      if (el && Object.hasOwn(DO, el.dataset.a)) DO[el.dataset.a](el.dataset.id);
    });
    document.addEventListener("submit", e => {
      if (!e.target.matches("[data-pass]")) return;
      e.preventDefault();
      const pass = e.target.elements.pass.value.trim();
      if (pass) { P.keepPass(pass); const go = retry || choose; needPass = false; go(); }
    });
    document.addEventListener("input", e => {
      if (e.target.id !== "slip-stake") return;
      const kind = slipKind();
      save(SLIPS[kind].stake, e.target.value.replace(/[£,\s]/g, ""));
      drawReturn(kind); drawBar();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      ask();
      if (!data || data.date < ukToday() || Date.now() - loadedAt > 60 * MIN) fetchDay(); else show(app.view());
    });

    // Prices go out of date and games kick off while a slip is left open. If he's typing, only the bar is redrawn.
    setInterval(() => {
      if (document.hidden || !data) return;
      const el = document.activeElement;
      if (el && el.matches("input")) drawBar(); else paint();
    }, 20e3);

    fetchDay();
    ask();
    return { show, paint };
  };
})(typeof window !== "undefined" ? window : globalThis);
