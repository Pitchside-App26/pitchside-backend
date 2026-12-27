/* Add a bet: choose screenshots, watch them being read, check it, done.

   The screenshots go through the relay (relay/uploads.js) to Claude and are
   kept nowhere here. slip-reader.js turns the reading into a bet; this file is
   the screens, and checks each leg against ESPN: is the match on, is the
   player in the squad. The stake and return stay on this phone.

   tracker.html hands over what it already has (feeds, stakes, words) as `app`. */
(function (root) {
  "use strict";
  const PASS_KEY = "upload-pass-v1";
  const MOST_PICTURES = 20;          // what Claude reads at full size in one go
  const DAYS_AHEAD = 6;              // how far to look for a match when the slip shows no date
  const USUAL_LEAGUES = [0], ALL_LEAGUES = [0, 1, 2];   // stages of tracker.html's search
  // Leagues where ESPN's squad lists are current enough to question a name.
  const SQUADS = new Set(["eng.1", "eng.2", "eng.3", "eng.4", "sco.1", "sco.2", "esp.1", "ger.1", "ita.1", "fra.1", "ned.1", "por.1",
    "uefa.champions", "uefa.europa", "uefa.europa.conf", "eng.fa", "eng.league_cup"]);
  const svg = (size, width, body) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const CROSS = svg(18, 2.4, '<path d="M6 6l12 12M18 6L6 18"/>'), PENCIL = svg(17, 2.2, '<path d="M4 20l1-4L16.5 4.500a2.100 2.100 0 0 1 3 3L8 19z"/>');
  const PICTURE = svg(30, 2, '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M4 17l5-5 4 4 2.500-2.500L20 18"/><circle cx="15.500" cy="9" r="1.300"/>');

  root.AddBet = function (app) {
    const { T, S, $, esc, money, clock, dayName } = app;
    const dialog = $("add"), box = $("add-new"), old = $("add-old");
    let ready = false;              // the relay has its key and passcode
    let job = { step: "choose" };   // where this upload has got to; kept if the sheet is closed
    const readPass = () => { try { return localStorage.getItem(PASS_KEY) || ""; } catch (e) { return job.pass || ""; } };
    const keepPass = pass => { job.pass = pass; try { pass ? localStorage.setItem(PASS_KEY, pass) : localStorage.removeItem(PASS_KEY); } catch (e) { /* asked again next time */ } };
    const today = () => new Date().toLocaleDateString("en-CA");   // YYYY-MM-DD, by the phone's clock
    const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
    const capital = s => s.charAt(0).toUpperCase() + s.slice(1);

    // ── The relay ──
    async function ask(query, body) {
      let r;
      try {
        r = await fetch(`${app.relay}?${query}=1`, { method: "POST", signal: job.stop && job.stop.signal,
          headers: { "content-type": "application/json", "authorization": `Bearer ${readPass()}` }, body: typeof body === "string" ? body : JSON.stringify(body) });
      } catch (e) { throw Object.assign(new Error(e.name === "AbortError" ? "" : "Couldn't get through. Check your signal and try again."), { why: e.name === "AbortError" ? "stopped" : "network" }); }
      if (r.ok) return r;
      const said = await r.json().catch(() => ({}));
      throw Object.assign(new Error(inWords(said, r.status)), { why: said.why, status: said.status || r.status });
    }
    function inWords(said, status) {
      if (said.why !== "claude") return said.error || `The upload service answered ${status}.`;
      if (said.status === 401 || said.status === 403) return "Claude isn't accepting the key saved in Cloudflare. It needs replacing there.";
      if (/credit/i.test(said.error || "")) return "Your Claude credit has run out. Top it up in the Claude console, then try again.";
      if (said.status === 429 || said.status >= 500) return "Claude is busy. Try again in a minute.";
      return `Claude couldn't take those screenshots (${said.error || said.status}).`;
    }

    // ── Pictures ──
    // Shrunk to the largest size Claude reads without shrinking them itself. A long scrolling
    // screenshot is cut into overlapping screens: whole, it would be squashed until unreadable.
    async function pictures(files) {
      const out = [];
      for (const file of files) {
        let bitmap;
        try { bitmap = await createImageBitmap(file); } catch (e) { throw new Error(`Couldn't open ${file.name || "one of those"}. Is it a picture?`); }
        const { width: w, height: h } = bitmap, long = h / w > 2.6;
        let scale = long ? Math.min(1, 1080 / w) : Math.min(1, 2400 / Math.max(w, h));
        while (!long && Math.ceil(w * scale / 28) * Math.ceil(h * scale / 28) > 4784) scale *= 0.97;
        const wide = Math.round(w * scale), tall = Math.round(h * scale), screen = long ? 2200 : tall, step = screen - 260;
        const cuts = long ? Math.max(1, Math.ceil((tall - 260) / step)) : 1;
        for (let i = 0; i < cuts; i++) {
          const top = i * step, high = Math.min(screen, tall - top), canvas = document.createElement("canvas");
          canvas.width = wide; canvas.height = high;
          canvas.getContext("2d").drawImage(bitmap, 0, top / scale, w, high / scale, 0, 0, wide, high);
          out.push(canvas.toDataURL("image/jpeg", 0.86).split(",")[1]);
          canvas.width = canvas.height = 0;   // phones run out of canvas memory otherwise
        }
        bitmap.close();
      }
      if (out.length > MOST_PICTURES) throw new Error(`That's ${out.length} screens and ${MOST_PICTURES} is the most at once. Add the slip in two goes, or crop out what isn't legs.`);
      return out;
    }

    // ── Reading ──
    async function read() {
      const mine = job, go = () => mine === job;
      job.step = "reading"; job.error = ""; job.slips = null; job.partly = null; job.checking = false; job.stop = new AbortController();
      draw();
      let awake = null;
      try { awake = await navigator.wakeLock.request("screen"); } catch (e) { /* the phone may lock; the read carries on if it can */ }
      try {
        mine.images ||= await pictures(mine.files);
        const day = today();
        const content = [...mine.images.map(data => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } })),
          { type: "text", text: S.instruction(day) }];
        const body = JSON.stringify([{ role: "user", content }]);
        let heard;
        for (let attempt = 0; ; attempt++) {
          try { heard = await listen(await ask("read", body), mine); } catch (e) {
            if (attempt || !go() || !(e.status === 429 || e.status >= 500) || e.why !== "claude") throw e;
          }
          if (heard && !(heard.error && !heard.text && !attempt)) break;
          await new Promise(r => setTimeout(r, 2000));   // Claude was busy: once more
        }
        if (!go()) return;
        if (heard.error || heard.stop !== "end_turn") throw new Error(heard.error ? "Claude is busy. Try again in a minute." : "The reading stopped part-way. Try again.");
        const reading = JSON.parse(heard.text);
        const slips = S.tidy(reading, day).filter(s => s.legs.length);
        if (reading.is_bet_slip === false || !slips.length) throw new Error("Couldn't find a placed bet in that. Use screenshots of the bet after it's been placed.");
        mine.unclear = (reading.unclear || "").trim();
        mine.slips = slips;
        mine.checking = true;
        draw();
        await check(mine);
        if (!go()) return;
        mine.step = "check"; mine.images = null;
        draw(true);
      } catch (e) {
        if (!go() || e.why === "stopped") return;
        if (e.why === "passcode") { keepPass(""); job.step = "pass"; } else job.step = "error";
        job.error = e.name === "Error" ? e.message : "Something in that reading didn't make sense. Try again.";
        draw(true);
      } finally { if (awake) awake.release().catch(() => {}); }
    }
    async function listen(r, mine) {
      const heard = S.listener(), reader = r.body.getReader(), words = new TextDecoder();
      let drawn = 0;
      for (;;) {
        let part;
        try { part = await reader.read(); } catch (e) { throw Object.assign(new Error("The connection dropped part-way. Try again."), { why: mine === job ? "network" : "stopped" }); }
        if (part.done) return heard;
        heard.push(words.decode(part.value, { stream: true }));
        if (mine === job && heard.text && Date.now() - drawn > 250) {
          const got = S.partial(heard.text);
          // The last leg is still being written, so it waits its turn.
          if (got && got.slips && got.slips.length) {
            const last = got.slips[got.slips.length - 1];
            if (last.legs) last.legs = last.legs.slice(0, -1);
            mine.partly = S.tidy(got, today());
            drawn = Date.now();
            draw();
          }
        }
      }
    }

    // ── Checking against ESPN ──
    // Fills in what the check finds, on each leg: when (kick-off), lost (no such match), name (a question about the player).
    const nfl = {};   // ESPN's NFL games, by "SF@DAL"
    // The day of each game, games still to finish first: a team can be in this week's and next week's.
    // ESPN files a game under its date in New York.
    const nflDays = () => Object.fromEntries(Object.values(nfl).sort((a, b) => (a.state === "post") - (b.state === "post") || (a.kickoff || 0) - (b.kickoff || 0))
      .map(g => [g.key, new Date(g.kickoff || Date.now()).toLocaleDateString("en-CA", { timeZone: "America/New_York" }).replace(/-/g, "")]));
    const squads = {};
    async function check(mine) {
      const giveUp = new Promise(r => setTimeout(r, 25e3));   // a slow feed mustn't hold the bet up
      mine.unchecked = false;
      await Promise.race([giveUp, Promise.all(mine.slips.map(s => (s.sport === "football" ? checkFootball(s) : checkNfl(s)).catch(() => {})))]);
      // No scores at all came back. NFL bets can't be followed without knowing the game, so those have to wait.
      mine.unchecked = mine.slips.some(s => (s.sport === "nfl" ? !games().length : s.legs.some(l => S.clubs(l.game) && !l.match && !l.lost)));
    }
    const probe = (leg, date, anyLeague) => {
      const [home, away] = S.clubs(leg.game), league = !anyLeague && S.leagueOf(leg.competition);
      return { sport: "soccer", type: leg.market === "goal_corners_each_half" ? "half_spec" : "goals", date: date.replace(/-/g, ""), home, away, ...(league ? { league } : {}) };
    };
    const plus = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    async function checkFootball(slip) {
      for (const l of slip.legs) { l.lost = false; l.match = null; l.name = null; }
      const legs = slip.legs.filter(l => S.clubs(l.game)), waiting = () => legs.filter(l => !l.match);
      const look = async (some, dateOf, anyLeague, stages) => {
        await app.loadMatches(some.map(l => probe(l, dateOf(l), anyLeague)), stages);
        for (const l of some) {
          const m = app.matchOf(probe(l, dateOf(l), anyLeague));
          if (!m) continue;
          l.match = m; l.date = dateOf(l); l.assumed = false;
          if (anyLeague) l.competition = null;   // it isn't in the league on the slip: let the tracker search for it
        }
      };
      const dated = legs.filter(l => !l.assumed), undated = legs.filter(l => l.assumed);
      if (dated.length) await look(dated, l => l.date, false, ALL_LEAGUES);
      // No date on the slip: the first day these clubs meet, trying the usual leagues first.
      for (let d = 0; d <= DAYS_AHEAD && undated.some(l => !l.match); d++) await look(undated.filter(l => !l.match), () => plus(today(), d), false, USUAL_LEAGUES);
      // Then every league, on the days the rest of the slip is on, and without the league the slip gave.
      const days = [...new Set([...legs.filter(l => l.match).map(l => l.date), today(), plus(today(), 1)])].slice(0, 3);
      for (const anyLeague of [false, true]) {
        const some = () => waiting().filter(l => !anyLeague || S.leagueOf(l.competition));
        for (const day of days) if (some().some(l => l.assumed)) await look(some().filter(l => l.assumed), () => day, anyLeague, ALL_LEAGUES);
        if (anyLeague && some().some(l => !l.assumed)) await look(some().filter(l => !l.assumed), l => l.date, true, ALL_LEAGUES);
      }
      for (const l of legs) l.lost = !l.match && app.searched(probe(l, l.date));   // not just a feed that didn't answer
      await Promise.all(legs.filter(l => l.match && l.player && SQUADS.has(l.match.slug)).map(l =>
        checkName(l, `soccer/${l.match.slug}`, [l.match.home.id, l.match.away.id], T.squadPlayer).catch(() => {})));
    }
    async function checkNfl(slip) {
      const load = async url => { Object.assign(nfl, T.parseScoreboard(await app.getJson(`${app.espn}football/nfl/scoreboard${url}`))); };
      // The NFL's current week, and the days a bet being changed was already on.
      await Promise.all(["", ...new Set(slip.legs.map(l => l.date).filter(Boolean).map(d => `?dates=${d.replace(/-/g, "")}`))].map(u => load(u).catch(() => {})));
      // Not in it, or only as a game that's been played: look at the days ahead too.
      const unsure = l => {
        const named = S.nflTeams(l.game).slice(0, 2), key = S.nflGame(l, games());
        return (named.length || l.team) && !(key && (named.length > 1 ? named.every(t => key.split("@").includes(t)) : nfl[key].state !== "post"));
      };
      for (let d = 1; d <= 8 && slip.legs.some(unsure); d += 4) await Promise.all([0, 1, 2, 3].map(i => load(`?dates=${plus(today(), d + i).replace(/-/g, "")}`).catch(() => {})));
      const days = nflDays();
      await Promise.all(slip.legs.map(async l => {
        const game = nfl[S.nflGame(l, games())];
        l.match = game || null; l.name = null; l.date = game ? days[game.key].replace(/(....)(..)(..)/, "$1-$2-$3") : null;
        if (game && l.player && S.isPlayer(l.market)) await checkName(l, "football/nfl", [game.home.id, game.away.id], T.findPlayer).catch(() => {});
      }));
    }
    function squad(path, id) {
      const url = `${path}/teams/${id}/roster`;
      return squads[url] ||= app.getJson(app.espn + url).then(T.parseSquad).catch(e => { delete squads[url]; throw e; });
    }
    // Players are followed by name, so a misread one would sit at 0 all match without a word.
    async function checkName(leg, path, ids, find) {
      if (!ids.every(Boolean) || leg.nameOk === leg.player) return;
      const both = await Promise.all(ids.map(id => squad(path, id)));
      if (both.some(s => Object.keys(s).length < 15)) return;
      const all = Object.assign({}, ...both), exact = all[T.nameKey(leg.player)], first = n => T.nameKey(n)[0];
      if (exact) { leg.player = exact.name; return; }
      const near = find(all, leg.player);
      if (near && first(near.name) === first(leg.player)) { leg.player = near.name; return; }
      const alike = Object.values(all).map(p => ({ name: p.name, s: S.sameClub(T.nameKey(p.name), T.nameKey(leg.player)) })).sort((a, b) => b.s - a.s)[0];
      leg.name = { instead: near ? near.name : alike.s >= 0.72 ? alike.name : null };
    }

    // ── What still needs an answer ──
    const games = () => Object.keys(nflDays());
    const where = (l, sport) => (sport === "football" ? l.game : S.nflGame(l, games()) || l.game) || "";
    function gapOf(leg, sport) {
      return S.gap(leg, sport) || (sport === "nfl" && S.MARKETS[leg.market] && games().length && !S.nflGame(leg, games()) ? "Which game is this in?" : "");
    }
    // [{ i, title, about, ask, alone, buttons: [{ label, act, value, on }] }]; alone: the card stands in for the leg in the list. The same trouble on the same match is asked about once.
    function doubts(slip) {
      const out = [], matches = new Set();
      const solo = soloOf(slip);
      slip.legs.forEach((l, i) => {
        const w = words(l, slip.sport, solo), title = w.name, fix = { label: "Fix it", act: "edit" };
        if (l.question) {
          out.push({ i, title, about: w.what, alone: true, ask: l.question, buttons: l.choices.length ? [...l.choices.map((c, n) => ({ label: c.label, act: "answer", value: n, on: S.isSet(l, c) })), ...(l.choices.length < 3 ? [{ ...fix, label: "Neither" }] : [])]
            : [{ label: "It's right", act: "right" }, fix] });
          return;
        }
        if (l.fine) return;
        const gap = gapOf(l, slip.sport), about = `${gap || "lost"}|${where(l, slip.sport)}|${l.date}`;
        if ((gap && /match|game/.test(gap)) || (!gap && l.lost)) {
          if (matches.has(about)) return;
          matches.add(about);
        }
        if (gap) out.push({ i, title, ask: `${gap} The slip didn't show it clearly.`, buttons: [fix, { label: "Leave it", act: "leave" }] });
        else if (l.lost) out.push({ i, title: l.game, ask: l.assumed ? "Can't find this match in the next few days. Are the names right?" : `Can't find this match on ${shortDay(l.date)}. Is the date right?`, buttons: [fix, { label: "Leave it", act: "leave" }] });
        else if (l.name) out.push({ i, title: l.player, about: w.what, alone: true, ask: l.name.instead ? `Nobody called that is in either squad. Is it ${l.name.instead}?` : "Nobody called that is in either squad on ESPN. Is the name right?",
          buttons: l.name.instead ? [{ label: `Yes, ${l.name.instead}`, act: "name" }, fix, { label: "No", act: "named" }] : [fix, { label: "It's right", act: "named" }] });
      });
      return out;
    }

    // ── Words ──
    const shortDay = d => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "that day");
    // { name, what }: how a leg reads. With all the legs on one match, the match isn't repeated.
    function words(leg, sport, solo) {
      const any = "SF@KC", football = sport === "football", match = S.clubs(leg.game);
      const made = football ? S.footballLegs(match ? leg : { ...leg, game: "Home v Away" })[0] : S.nflLegs({ ...leg, game: any }, [any])[0];
      const bet = made.type === "other" ? leg.market_text || (S.MARKETS[leg.market] || {}).label || "Bet" : app.market(made);
      const on = football ? leg.game || "" : (S.nflGame(leg, games()) || leg.game || "").replace("@", " @ ");
      const off = !(leg.market in S.MARKETS) || (made.type === "other" && !gapOf(leg, sport)) ? "not followed live" : "";
      const more = solo ? [] : [on];
      return leg.player ? { name: leg.player, what: [bet, leg.sub_on ? "sub plays on" : "", ...more, off].filter(Boolean).join(", ") }
        : solo || !on ? { name: bet, what: off } : { name: on, what: [bet, off].filter(Boolean).join(", ") };
    }
    const soloOf = slip => slip.legs.length > 1 && !!slip.legs[0].game && slip.legs.every(l => where(l, slip.sport) === where(slip.legs[0], slip.sport));
    function titleOf(slip) {
      const name = app.nameOf(S.trackerBet(slip, nflDays())), legs = count(slip.legs.length, "leg");
      return { title: name.title, sub: [slip.bookmaker, /-fold|single|double|treble/.test(name.fold) ? name.fold : legs, slip.total_odds_text].filter(Boolean).join(", ") };
    }

    // ── The screens ──
    const top = title => `<div class="sheet-top"><h2 id="add-title">${title}</h2><button class="icon" type="button" data-close aria-label="Close">${CROSS}</button></div>`;
    const again = '<button class="clear" type="button" data-do="restart">Start again</button>';
    const problem = () => (job.error ? `<div class="warn" role="alert">${esc(job.error)}</div>` : "");
    const thumbs = () => `<div class="shots">${(job.thumbs || []).map(u => `<img src="${u}" alt="">`).join("")}</div>`;
    const legLi = (l, sport, solo, i) => {
      const w = words(l, sport, solo), body = `<span class="teams">${esc(w.name)}<span class="what">${esc(w.what)}</span></span>`;
      return i === undefined ? `<li>${body}</li>` : `<li><button type="button" data-do="edit" data-leg="${i}">${body}${PENCIL}</button></li>`;
    };
    const VIEW = {
      choose: () => `${top("Add a bet")}${problem()}
        <label class="drop"><input class="hide" type="file" accept="image/*" multiple>${PICTURE}<b>Choose screenshots</b><span>Any bookmaker, football or NFL. Pick them all at once for a long slip.</span></label>
        <p class="sub priv">Nothing to cover up: screenshots go to Claude to be read, and never on the public page.</p>
        ${old.querySelector(".links").outerHTML}
        <a class="clear" href="${esc(old.querySelector(".go").href)}">Upload through GitHub instead</a>`,
      pass: () => `${top("Your passcode")}${problem()}
        <form data-form="pass"><p>The one you set in Cloudflare. It stops anyone else using your Claude credit, and this phone remembers it.</p>
        <div class="fields one"><label>Passcode<input name="pass" type="password" autocomplete="current-password" required></label></div>
        <button class="go" type="submit"${job.busy ? " disabled" : ""}>${job.busy ? "One moment" : "Continue"}</button></form>${again}`,
      reading: () => {
        const slips = job.slips || job.partly || [], legs = slips.flatMap(s => s.legs.map(l => [l, s.sport, soloOf(s)])), first = slips[0];
        const kind = first && { bet_builder: "bet builder", accumulator: "accumulator", single: "single" }[first.bet_type];
        const found = first ? [[first.bookmaker, slips.length > 1 ? count(slips.length, "bet") : kind || "bet"].filter(Boolean).join(" "), legs.length ? count(legs.length, "leg") : ""].filter(Boolean).join(", ")
          : count((job.files || []).length, "screenshot");
        return `${top("Reading your slip")}${thumbs()}
          <p class="found" role="status"><b>${esc(found)}</b><span class="sub">${job.checking ? "Checking the matches and players" : legs.length ? "Still reading" : "This usually takes under half a minute"}</span></p>
          <ol class="read">${legs.map(([l, sport, solo]) => legLi(l, sport, solo)).join("")}${job.checking ? "" : '<li class="sk" aria-hidden="true"><i style="width:46%"></i><i style="width:30%"></i></li><li class="sk" aria-hidden="true"><i style="width:38%"></i><i style="width:34%"></i></li>'}</ol>${again}`;
      },
      error: () => `${top("That didn't work")}${thumbs()}${problem()}
        ${job.files ? '<button class="go" type="button" data-do="retry">Try again</button>' : ""}${again}
        <a class="clear" href="${esc(old.querySelector(".go").href)}">Upload through GitHub instead</a>`,
      check: () => {
        let left = 0;
        const slips = job.slips.map((slip, s) => {
          const t = titleOf(slip), solo = soloOf(slip), ds = doubts(slip), first = slip.legs[0], kick = solo && first.match && first.match.kickoff, note = S.oddsProblem(slip);
          left += ds.length;
          const cards = ds.map(d => `<div class="doubt"><b>${esc(d.title)}</b>${d.about ? `<span class="what">${esc(d.about)}</span>` : ""}<p>${esc(d.ask)}</p><div>${d.buttons.map(b =>
            `<button type="button" data-do="${b.act}" data-leg="${d.i}" data-value="${b.value ?? ""}"${b.on ? ' class="on"' : ""}>${esc(b.label)}</button>`).join("")}</div></div>`).join("");
          const asked = new Set(ds.filter(d => d.alone).map(d => d.i));
          return `<section data-slip="${s}"><div class="sum"><div><b>${esc(t.title)}</b><span class="sub">${esc(t.sub)}</span></div>
            <button class="r" type="button" data-do="money">${slip.ret || slip.stake ? `<b>${money(slip.ret || slip.stake)}</b><span class="sub">${slip.ret && slip.stake ? `from ${money(slip.stake)}` : slip.ret ? "return" : "stake"}, this phone only</span>` : "<b>Add stake</b>"}</button></div>
            ${solo ? `<div class="match"><span>${esc(where(first, slip.sport).replace("@", " @ "))}</span><span class="when">${kick ? `${capital(dayName(kick))} ${clock(kick)}` : first.date ? shortDay(first.date) : ""}</span></div>` : ""}
            ${note ? `<div class="warn">${esc(note)}</div>` : ""}${cards}
            <ol class="read">${slip.legs.map((l, i) => (asked.has(i) ? "" : legLi(l, slip.sport, solo, i))).join("")}</ol></section>`;
        }).join("");
        const offline = job.unchecked && !job.uncheckedFine, nflToo = job.slips.some(s => s.sport === "nfl") && !games().length;
        if (offline) left++;
        const feed = offline ? `<div class="doubt"><b>Couldn't reach the live scores</b><p>${nflToo ? "The games are needed to follow this bet." : "The matches and players haven't been checked."}</p><div><button type="button" data-do="recheck">Check again</button>${nflToo ? "" : '<button type="button" data-do="unchecked">Carry on without</button>'}</div></div>` : "";
        const twin = !job.n && job.slips.some(slip => already(slip));
        return `${top(job.n ? "Fix this bet" : "Check it's right")}${job.unclear ? `<div class="warn">${esc(`Hard to read: ${job.unclear}`)}</div>` : ""}${twin ? '<div class="warn">This looks like a bet that\'s already on My bets.</div>' : ""}${feed}${slips}
          <div class="dock">${problem()}<button class="go" type="button" data-do="save"${left || job.busy ? " disabled" : ""}>${job.busy ? "One moment" : left ? `${count(left, "question")} to answer above` : job.n ? "Save changes" : "Add to My bets"}</button></div>
          ${job.n ? `<button class="clear" type="button" data-do="remove">${job.sure ? "Tap again to remove it" : "Remove this bet"}</button>` : again}`;
      },
      money: () => {
        const slip = job.slips[job.s];
        return `${top("Stake and return")}<form data-form="money"><div class="fields">
          <label>Stake (£)<input name="stake" inputmode="decimal" autocomplete="off" value="${slip.stake ?? ""}"></label>
          <label>Return (£)<input name="ret" inputmode="decimal" autocomplete="off" value="${slip.ret ?? ""}"></label></div>
          <p class="sub">Saved on this phone only, never on the public page.</p><button class="go" type="submit">Save</button></form><button class="clear" type="button" data-do="back">Back</button>`;
      },
      edit: editView,
    };

    function editView() {
      const l = job.leg, slip = job.slips[job.s], football = slip.sport === "football", m = S.MARKETS[l.market] || {}, [home, away] = S.clubs(l.game) || [football ? l.game || "" : "", ""];
      const field = (label, html, wide) => `<label${wide ? ' class="wide"' : ""}>${label}${html}</label>`;
      const pick = (name, options, now) => `<select name="${name}">${options.map(([v, text]) => `<option value="${esc(v)}"${String(v) === String(now) ? " selected" : ""}>${esc(text)}</option>`).join("")}</select>`;
      const input = (name, value, more = "") => `<input name="${name}" value="${esc(value ?? "")}" autocomplete="off" ${more}>`;
      const game = football ? null : S.nflGame(l, games()), nflName = abbr => Object.keys(S.NFL).find(n => S.NFL[n] === abbr) || abbr;
      const parts = football ? [field("Home", input("home", home)), field("Away", input("away", away)), field("Date", input("date", l.date, 'type="date"'), true)]
        : [field("Game", pick("game", [["", "Choose"], ...games().sort((a, b) => (nfl[a].kickoff || 0) - (nfl[b].kickoff || 0)).map(g => [g, `${g.replace("@", " @ ")}, ${nfl[g].kickoff ? `${dayName(nfl[g].kickoff)} ${clock(nfl[g].kickoff)}` : ""}`])], game || ""), true)];
      parts.push(field("Bet", pick("market", [...Object.entries(S.MARKETS).filter(([, x]) => x.sport === slip.sport).map(([k, x]) => [k, x.label]), ["other", "Something else (not followed)"]], l.market), true));
      if (m.who === "player") parts.push(field("Player", input("player", l.player), true));
      if (m.who === "side") {
        const sides = football ? [[home, home || "Home"], [away, away || "Away"], ["Draw", "Draw"]] : (game ? game.split("@") : []).map(t => [nflName(t), nflName(t)]);
        const now = football ? { home, away, draw: "Draw" }[S.pickOf(l.team, home, away)] : nflName(S.nflTeams(l.team)[0]);
        parts.push(field("Backing", pick("team", [["", "Choose"], ...sides], now ?? ""), true));
      }
      if (m.how === "line") {
        parts.push(field("Over or under", pick("side", [["", "Choose"], ["over", "Over"], ["under", "Under"]], l.side)), field("Number", input("line", l.book_line, 'inputmode="decimal"')));
      }
      if (m.how === "count") {
        const now = l.side === "under" ? "under" : l.side === "yes" ? "0.5" : l.book_line === null ? "" : Math.floor(l.book_line) + 0.5;
        parts.push(field("How many", pick("plus", [["", "Choose"], ...Array.from({ length: 10 }, (_, i) => [i + 0.5, `${i + 1} or more`]), ...(l.side === "under" ? [["under", `Under ${l.book_line}`]] : [])], now), true));
      }
      if (m.how === "corners") parts.push(field("Corners in each half", pick("corners", [["", "Choose"], ...Array.from({ length: 8 }, (_, i) => [i + 1, `${i + 1} or more`])], l.book_line), true));
      if (m.how === "yesno") parts.push(field("Yes or no", pick("side", [["", "Choose"], ["yes", "Yes"], ["no", "No"]], l.side), true));
      return `${top("Fix this leg")}${l.market_text ? `<p class="sub">On the slip: ${esc([l.player_raw, l.market_text].filter(Boolean).join(", "))}</p>` : ""}
        <form data-form="edit"><div class="fields">${parts.join("")}</div><button class="go" type="submit">Done</button></form>
        ${slip.legs.length > 1 ? '<button class="clear" type="button" data-do="drop">Take this leg out</button>' : ""}<button class="clear" type="button" data-do="back">Back</button>`;
    }
    // What the form says now, onto the copy of the leg being edited.
    function takeForm(form) {
      const l = job.leg, v = name => (form.elements[name] ? form.elements[name].value.trim() : null), m = S.MARKETS[l.market] || {};
      if (v("home") !== null) l.game = v("home") && v("away") ? `${v("home")} v ${v("away")}` : v("home") || v("away") || null;
      if (v("game") !== null) l.game = v("game") || null;
      if (v("date") && v("date") !== l.date) S.setField(l, "match_date", v("date"));   // left alone, a guessed date stays a guess
      if (v("player") !== null) l.player = v("player");
      if (v("team") !== null) l.team = v("team") || null;
      if (v("side") !== null) l.side = v("side") || "other";
      if (v("line") !== null) l.book_line = v("line") !== "" && Number.isFinite(Number(v("line"))) ? Number(v("line")) : null;
      if (v("plus") !== null && v("plus") !== "under") { l.side = "over"; l.book_line = v("plus") ? Number(v("plus")) : null; }
      if (v("corners") !== null) { l.side = "yes"; l.book_line = v("corners") ? Number(v("corners")) : null; }
      if (m.how === "yes") { l.side = "yes"; l.book_line = null; }
    }

    let drawnStep = "";
    function draw(fromTop) {
      if (!ready) return;
      old.hidden = true; box.hidden = false;
      const y = dialog.scrollTop, shots = box.querySelector(".shots"), x = shots ? shots.scrollLeft : 0;
      box.innerHTML = VIEW[job.step]();
      if (box.querySelector(".shots")) box.querySelector(".shots").scrollLeft = x;
      dialog.scrollTop = fromTop || drawnStep !== job.step ? 0 : y;
      drawnStep = job.step;
    }

    // ── Taps ──
    function restart() {
      if (job.stop) job.stop.abort();
      (job.thumbs || []).forEach(u => URL.revokeObjectURL(u));
      job = { step: "choose", pass: job.pass };
    }
    // The same legs as a bet already here (the same slip uploaded twice, or on GitHub as well).
    const shape = legs => legs.map(l => [l.game || l.home, l.away, l.type, l.player, l.stat, l.side, l.line, l.pick || l.team, l.half].join("|")).sort().join();
    const already = slip => { const mine = S.trackerBet(slip, nflDays()); return app.bets().some(b => String(b.dates) === String(mine.dates) && shape(b.legs) === shape(mine.legs)); };
    async function recheck() {
      const mine = job;
      job.step = "check"; job.busy = true; draw();
      await check(mine);
      if (mine !== job) return;
      job.busy = false; draw();
    }
    const DO = {
      restart: () => { restart(); draw(true); },
      retry: () => { read(); },
      recheck: () => { recheck(); },
      unchecked: () => { job.uncheckedFine = true; draw(); },
      back: () => { job.step = "check"; job.leg = null; draw(); },
      money: (el, s) => { job.s = s; job.step = "money"; draw(true); },
      edit: (el, s, i) => { job.s = s; job.i = i; job.leg = { ...job.slips[s].legs[i] }; job.step = "edit"; draw(true); },
      drop: () => { job.slips[job.s].legs.splice(job.i, 1); DO.back(); },
      right: (el, s, i) => { job.slips[s].legs[i].question = ""; draw(); },
      answer: (el, s, i) => {
        const l = job.slips[s].legs[i], c = l.choices[Number(el.dataset.value)];
        S.setField(l, c.field, c.value); l.question = "";
        if (["player", "event", "match_date", "team"].includes(c.field)) recheck(); else draw();
      },
      name: (el, s, i) => { const l = job.slips[s].legs[i]; l.player = l.nameOk = l.name.instead; l.name = null; draw(); },
      named: (el, s, i) => { const l = job.slips[s].legs[i]; l.nameOk = l.player; l.name = null; draw(); },
      leave: (el, s, i) => {
        const { legs, sport } = job.slips[s], at = legs[i];
        for (const l of legs) if (l === at || (where(l, sport) === where(at, sport) && l.date === at.date && gapOf(l, sport) === gapOf(at, sport) && /match|game|^$/.test(gapOf(at, sport)))) l.fine = true;
        draw();
      },
      async save() {
        const mine = job;
        job.busy = true; job.error = ""; draw();
        try {
          // The key lets the relay spot the same save arriving twice: on a poor signal the browser sends it again by itself.
          job.key ||= crypto.randomUUID();
          const day = today().replace(/-/g, ""), bets = job.slips.map(s => S.trackerBet(s, nflDays()));
          for (const b of bets) if (!b.dates.length) b.dates = [day];   // no game known: dated today, so it leaves the page in time
          const { upload } = await (await ask("uploads", { do: "save", n: job.n, key: job.key, bets, draft: S.toSave(job.slips) })).json();
          upload.bets.forEach((b, i) => { const s = mine.slips[i]; if (s.stake) app.saveStake(b.id, s.stake, s.ret ?? NaN); else if (mine.n) app.saveStake(b.id, NaN); });
          restart();
          draw();
          dialog.close();
          app.saved(upload);
        } catch (e) { failed(mine, e); }
      },
      async remove() {
        const mine = job;
        if (!job.sure) { job.sure = true; return draw(); }
        job.busy = true; draw();
        try {
          await ask("uploads", { do: "remove", n: job.n });
          mine.slips.forEach((s, i) => app.saveStake(`app-${mine.n}-${i + 1}`, NaN));
          restart();
          draw();
          dialog.close();
          app.removed(mine.n);
        } catch (e) { failed(mine, e); }
      },
    };
    function failed(mine, e) {
      if (mine !== job) return;
      job.busy = false; job.sure = false; job.error = e.message;
      if (e.why === "passcode") { keepPass(""); job.then = "check"; job.step = "pass"; }
      draw();
    }
    box.addEventListener("click", e => {
      const el = e.target.closest("[data-do]");
      if (!el || (job.busy && el.dataset.do !== "restart")) return;
      const section = el.closest("[data-slip]");
      if (el.dataset.do !== "remove") job.sure = false;
      DO[el.dataset.do](el, section ? Number(section.dataset.slip) : job.s, Number(el.dataset.leg));
    });
    box.addEventListener("change", e => {
      if (e.target.type === "file" && e.target.files.length) {
        const files = [...e.target.files];
        restart();
        Object.assign(job, { files, thumbs: files.map(f => URL.createObjectURL(f)) });
        if (readPass()) read(); else { job.step = "pass"; draw(true); }
      } else if (e.target.name === "market" && job.leg) {
        takeForm(e.target.form);
        job.leg.market = e.target.value;
        takeForm({ elements: {} });   // a yes-only market needs no more asking
        draw();
      }
    });
    box.addEventListener("submit", async e => {
      e.preventDefault();
      const form = e.target, mine = job;
      if (form.dataset.form === "money") {
        const num = name => { const n = parseFloat(form.elements[name].value.replace(/[£,\s]/g, "")); return n > 0 ? n : null; };
        Object.assign(job.slips[job.s], { stake: num("stake"), ret: num("ret") });
        DO.back();
      } else if (form.dataset.form === "edit") {
        takeForm(form);
        const { legs } = job.slips[job.s], was = legs[job.i], now = Object.assign(job.leg, { question: "", choices: [], fine: false, player_raw: job.leg.player });
        // Legs on the same match move with it: a match read wrong is wrong on all of them.
        if (was.game && (now.game !== was.game || now.date !== was.date)) for (const l of legs) if (l.game === was.game && l.date === was.date) Object.assign(l, { game: now.game, date: now.date, assumed: now.assumed, fine: false });
        legs[job.i] = now; job.leg = null;
        recheck();
      } else {
        const next = job.then;
        keepPass(form.elements.pass.value.trim());
        job.busy = true; job.error = ""; draw();
        try {
          await ask("uploads", { do: "check" });
          if (mine !== job) return;
          job.busy = false; job.then = null;
          if (next) { job.step = next; draw(true); } else read();
        } catch (err) {
          if (mine !== job) return;
          keepPass(""); job.busy = false; job.error = err.message; draw();
        }
      }
    });
    // Android's back gesture: one step back, not out of the sheet.
    dialog.addEventListener("cancel", e => { if (job.step === "edit" || job.step === "money") { e.preventDefault(); DO.back(); } });

    return {
      // The relay says whether it's set up; until then the sheet offers the GitHub upload.
      ready(is) { if (is === ready) return; ready = is; if (is) draw(); else { old.hidden = false; box.hidden = true; } },
      // An uploaded bet, back on the check screen.
      fix(upload) {
        restart();
        const stakes = app.readStakes();
        // Each NFL leg stays on the game it was saved with, whatever those teams play next.
        const gameOf = (s, i, j) => (s.sport === "nfl" && (upload.bets[i].legs[j] || {}).game) || s.legs[j].game;
        job = { ...job, n: upload.n, slips: upload.draft.slips.map((s, i) => ({ ...s, stake: (stakes[`app-${upload.n}-${i + 1}`] || {}).stake || null, ret: (stakes[`app-${upload.n}-${i + 1}`] || {}).ret || null,
          legs: s.legs.map((l, j) => ({ ...l, game: gameOf(s, i, j), question: "", choices: [], assumed: false, fine: true, nameOk: l.player })) })) };
        if (!readPass()) { job.step = "pass"; job.then = "check"; draw(true); check(job); } else recheck();
        dialog.showModal();
      },
    };
  };
})(window);
