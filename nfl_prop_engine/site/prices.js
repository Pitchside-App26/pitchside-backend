/* Prices on the goals page's accumulator cards, and "Open in SpreadEx".

   Asks the relay (relay/spreadex.js) for SpreadEx's over 1.5 price on each
   pick, shows it beside the pick, and makes a link that opens SpreadEx with
   the picks already on the slip. The stake and "Place bet" stay Dan's.

   Prices are only fetched with the passcode used on My bets, and are kept in
   memory: SpreadEx doesn't allow them to be published. football_goals/betslip.py
   draws the slip and hands it over with attach(). */
(function (root) {
  "use strict";
  const RELAY = "https://pitchside-live.hello-pitchside.workers.dev/";
  const PASS_KEY = "upload-pass-v1";             // shared with My bets (add-bet.js)
  const MOST = 20;                               // what a SpreadEx slip holds
  const AT_ONCE = 6;

  // ── Sums ──
  const decimal = price => { const [n, d] = String(price).split("/").map(Number); return 1 + n / d; };
  const tooShort = price => decimal(price) < 1.1 - 1e-9;          // one pick under 1/10 cancels the boost on the whole acca
  const total = prices => `${(prices.reduce((t, p) => t * decimal(p), 1) - 1).toFixed(2)}/1`;
  // "sportsinapplink" is SpreadEx's marker for a link its phone app opens. Without the app it's
  // their website, with the same picks on the slip.
  const slipLink = codes => `https://www.spreadex.com/sports/mobile/sportsinapplink/homepage?sel=${codes.join(",")}`;
  // Their app ignores a link that's the same as the last one it opened, even if the slip has been
  // emptied or placed since. So each tap gets its own.
  const newLink = (href, now) => `${href.replace(/&t=\d+$/, "")}&t=${now}`;
  if (root.document) root.document.addEventListener("click", e => {
    const a = e.target.closest('a[href*="/sportsinapplink/"]');
    if (a) a.href = newLink(a.href, Date.now());
  }, true);
  const ukDate = ms => new Date(ms).toLocaleDateString("en-CA", { timeZone: "Europe/London" });

  // The bookmaker's game for a pick: same UK day, and both clubs clearly the same, the right way round.
  function findGame(games, pick, T) {
    let best = null;
    for (const g of games) {
      if (ukDate(g.start) !== pick.date) continue;
      const s = Math.min(T.clubScore(pick.home, g.home), T.clubScore(pick.away, g.away));
      if (s >= 0.72 && (!best || s > best.s)) best = { g, s };
    }
    return best ? best.g : null;
  }

  // What to say and do about the picks on a slip. `found` is what the relay said about each, by key.
  function plan(picks, found, now) {
    const out = { ready: [], short: [], missing: [], waiting: [] };
    for (const p of picks) {
      const f = found[p.key];
      if (!f) out.waiting.push(p);
      else if (!f.code || !f.open || f.start <= now) out.missing.push({ ...p, why: f.start && f.start <= now ? "kicked off" : f.code ? "suspended" : "no price" });
      else { out.ready.push({ ...p, ...f }); if (tooShort(f.price)) out.short.push({ ...p, ...f }); }
    }
    return out;
  }

  const api = { decimal, tooShort, total, slipLink, newLink, findGame, plan, MOST };
  root.GoalsPrices = api;

  // ── The relay ──
  const pass = () => { try { return localStorage.getItem(PASS_KEY) || ""; } catch (e) { return ""; } };
  const keepPass = p => { try { p ? localStorage.setItem(PASS_KEY, p) : localStorage.removeItem(PASS_KEY); } catch (e) { /* asked again next time */ } };
  async function ask(body) {
    let r;
    try {
      r = await fetch(`${RELAY}?prices=1`, { method: "POST", signal: AbortSignal.timeout(20000),
        headers: { "content-type": "application/json", "authorization": `Bearer ${pass()}` }, body: JSON.stringify(body) });
    } catch (e) { throw new Error("Couldn't get through. Check your signal and try again."); }
    const said = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(said.error || `The price service answered ${r.status}.`), { why: said.why });
    return said;
  }
  async function pool(jobs, each) {
    const queue = jobs.slice();
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (queue.length) await each(queue.shift()); }));
  }

  // Asks for the passcode, keeps it, then calls `done`.
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  function passForm(done) {
    const form = el("form", "row"), input = el("input");
    input.type = "password"; input.placeholder = "Your My bets passcode"; input.autocomplete = "current-password"; input.setAttribute("aria-label", "Your My bets passcode");
    form.append(input, el("button", "btn", "Continue"));
    form.onsubmit = e => { e.preventDefault(); if (input.value.trim()) { keepPass(input.value.trim()); done(); } };
    return form;
  }
  Object.assign(api, { ask, pool, pass, keepPass });

  const found = {};        // pick key -> { code, price, open, start }, shared by the cards on the page
  let checked = "";        // when, as "15:42"

  async function check(picks, say) {
    const leagues = [...new Set(picks.map(p => p.league))], games = {};
    // One request first: a wrong passcode is then one wrong try, not one per league.
    games[leagues[0]] = (await ask({ do: "games", league: leagues[0] })).games;
    await pool(leagues.slice(1), async l => { games[l] = (await ask({ do: "games", league: l })).games; });
    let done = 0, failed = null;
    say(0);
    await pool(picks, async p => {
      const g = findGame(games[p.league], p, root.TrackerCore);
      try {
        found[p.key] = g ? { ...(await ask({ do: "over15", id: g.id })), start: g.start } : { code: null };
      } catch (e) { delete found[p.key]; failed = e; }
      say(++done);
    });
    checked = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    if (failed) throw failed;
  }

  // ── On the card ──
  // card: { slip(), all(), out(key), swapIn(key), repaint() } - see betslip.py.
  const cards = [], painters = [];
  api.attach = function (box, card) {
    let busy = null, problem = "", needPass = false;

    async function go() {
      problem = ""; needPass = !pass();
      if (needPass) return paint();
      // Every card's picks, each once: the two rankings share most of theirs.
      const picks = Object.values(Object.fromEntries(cards.flatMap(c => c.all()).map(p => [p.key, p])));
      busy = `Checking SpreadEx…`; paint();
      try { await check(picks, n => { busy = `Checking SpreadEx: ${n} of ${picks.length}…`; paint(); }); }
      catch (e) {
        problem = e.message;
        if (e.why === "passcode") { keepPass(""); needPass = true; }
      }
      busy = null; painters.forEach(p => p());
    }

    function paint() {
      // Beside each pick
      for (const p of card.all()) {
        const at = p.li.querySelector(".fxn"), f = found[p.key];
        let tag = at.querySelector(".bk");
        if (!f) { if (tag) tag.remove(); continue; }
        if (!tag) { tag = el("small", "bk"); at.insertBefore(tag, at.children[1] || null); }
        const bad = f.code && tooShort(f.price);
        tag.className = `bk${bad ? " bad" : ""}`;
        tag.textContent = f.code ? `SpreadEx ${f.price}${f.open ? "" : " (suspended)"}${bad ? " · cancels the boost" : ""}` : "Not priced on SpreadEx";
      }
      // Under the slip
      box.textContent = "";
      const ticked = card.slip().filter(p => p.ticked), picks = ticked.length ? ticked : card.slip();
      const now = plan(picks, found, Date.now()), name = l => l.map(p => `${p.fx}${p.price ? ` (${p.price})` : p.why ? ` (${p.why})` : ""}`).join(", ");
      if (needPass) {
        if (problem) box.append(el("p", "sub bad", problem));
        box.append(el("p", "sub", "Prices need the passcode you use on My bets."), passForm(go));
        return;
      }
      if (busy) { box.append(el("p", "sub", busy)); return; }
      if (problem) box.append(el("p", "sub bad", problem));
      if (now.short.length) {
        const warn = el("div", "note"), swap = el("button", "btn ghost", now.short.length === 1 ? "Swap it out" : "Swap them out");
        warn.append(el("div", null, `${name(now.short)} ${now.short.length === 1 ? "is" : "are"} shorter than 1/10, which cancels the boost on the whole acca.`), swap);
        swap.onclick = () => {
          const on = new Set(card.slip().map(p => p.key));
          const spare = card.all().filter(p => p.reserve && !on.has(p.key) && plan([p], found, Date.now()).ready.length && !tooShort(found[p.key].price));
          for (const p of now.short) { card.out(p.key); const next = spare.shift(); if (next) card.swapIn(next.key, p.ticked); }
          card.repaint();
        };
        box.append(warn);
      }
      if (checked && now.waiting.length) box.append(el("p", "sub", `Couldn't check: ${name(now.waiting)}. Try again.`));
      if (now.missing.length) box.append(el("p", "sub", `Can't be added: ${name(now.missing)}.`));
      const row = el("div", "row");
      if (now.ready.length && !now.waiting.length) {
        const many = now.ready.length > MOST;
        box.append(el("p", "sub", `SpreadEx, ${now.ready.length} pick${now.ready.length === 1 ? "" : "s"}: ${total(now.ready.map(p => p.price))} before any boost. Checked ${checked}.`));
        if (many) box.append(el("p", "sub bad", `A SpreadEx slip holds ${MOST} picks. Take ${now.ready.length - MOST} off to open it.`));
        else {
          const open = el("a", "btn", `Open ${ticked.length ? `the ${now.ready.length} ticked` : `all ${now.ready.length}`} in SpreadEx`);
          open.href = slipLink(now.ready.map(p => p.code)); open.target = "_blank"; open.rel = "noopener noreferrer";
          row.append(open);
        }
      }
      const again = el("button", row.children.length ? "btn ghost" : "btn", checked ? "Check prices again" : "Check SpreadEx prices");
      again.onclick = go; row.append(again); box.append(row);
      if (row.children.length > 1) box.append(el("p", "sub", "This clears anything already on your SpreadEx slip. If your picks aren't on it, press and hold the button and open it in Chrome instead."));
    }
    cards.push(card); painters.push(paint);
    return paint;
  };
})(typeof window !== "undefined" ? window : globalThis);
