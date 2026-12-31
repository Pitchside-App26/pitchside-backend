/* Live bet tracker: the pure logic, shared by tracker.html and the Node
   tests (tests/tracker-core.test.js). Reads ESPN's public NFL scoreboard and
   game summary JSON (no key; the API allows cross-origin requests) and works
   out where each leg of each bet stands.

   A bet: { id, book, kind, odds, stake, returns, placed, legs: [leg] }.
   A leg is one of:
     { type: "moneyline", game: "KC@ATL", team: "KC" }
     { type: "total", game: "HOU@CLE", side: "over"|"under", line: 41 }
     { type: "player", game: "SF@DAL", player: "Brock Purdy", stat: "passingYards", side: "over"|"under", line: 260.5 }
     { type: "anytime_td", game: "SF@DAL", player: "Christian McCaffrey" }
     { type: "other", label: "...", note: "can't be followed live" }  (spreads, first TD, ...)
   game is ESPN's "AWAY@HOME" abbreviations (Rams LAR, Commanders WSH).
*/
(function (root) {
  "use strict";

  const STATS = {
    passingYards: { cat: "passing", key: "passingYards", label: "pass yds" },
    completions: { cat: "passing", key: "completions/passingAttempts", part: 0, label: "completions" },
    passingAttempts: { cat: "passing", key: "completions/passingAttempts", part: 1, label: "pass attempts" },
    passingTouchdowns: { cat: "passing", key: "passingTouchdowns", label: "pass TDs" },
    interceptions: { cat: "passing", key: "interceptions", label: "INTs" },
    rushingYards: { cat: "rushing", key: "rushingYards", label: "rush yds" },
    carries: { cat: "rushing", key: "rushingAttempts", label: "carries" },
    receivingYards: { cat: "receiving", key: "receivingYards", label: "rec yds" },
    receptions: { cat: "receiving", key: "receptions", label: "receptions" },
    tackles: { cat: "defensive", key: "totalTackles", label: "tackles" },
    sacks: { cat: "defensive", key: "sacks", label: "sacks" },
  };
  // Anytime TD scorer: rushing, receiving and return touchdowns (not passing).
  const TD_SOURCES = [
    ["rushing", "rushingTouchdowns"], ["receiving", "receivingTouchdowns"],
    ["kickReturns", "kickReturnTouchdowns"], ["puntReturns", "puntReturnTouchdowns"],
    ["interceptions", "interceptionTouchdowns"], ["defensive", "defensiveTouchdowns"],
  ];

  function nameKey(name) {
    return String(name || "").toLowerCase().replace(/[øæßłđðþœı]/g, c => LETTERS[c]).normalize("NFKD")
      .replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "")
      .replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
  }

  // Kick-off as a timestamp, or null while ESPN hasn't got a time for the game.
  function espnKickoff(event, comp) {
    const t = Date.parse(event.date || comp.date || "");
    return Number.isFinite(t) && comp.timeValid !== false ? t : null;
  }

  // ── Scoreboard ──
  function parseScoreboard(json) {
    const games = {};
    for (const event of (json && json.events) || []) {
      const comp = (event.competitions || [])[0] || {};
      const side = {};
      for (const c of comp.competitors || []) {
        side[c.homeAway] = { id: c.team && c.team.id, team: c.team && c.team.abbreviation, score: Number(c.score) || 0 };
      }
      if (!side.home || !side.away) continue;
      const status = event.status || comp.status || {};
      const type = status.type || {};
      const key = `${side.away.team}@${side.home.team}`;
      games[key] = {
        id: event.id, key, away: side.away, home: side.home,
        state: type.state || "pre",  // "pre" | "in" | "post"
        final: type.state === "post" && type.completed !== false,
        detail: type.shortDetail || type.detail || "",
        period: status.period || 0, clock: status.displayClock || "",
        halftime: type.name === "STATUS_HALFTIME", kickoff: espnKickoff(event, comp),
      };
    }
    return games;
  }

  // ── Box score ──
  // { "brock purdy": { name, team, cats: { passing: { passingYards: 59, ... } } } }
  function parseBoxscore(summary) {
    const players = {};
    for (const team of ((summary && summary.boxscore && summary.boxscore.players) || [])) {
      const abbr = team.team && team.team.abbreviation;
      for (const cat of team.statistics || []) {
        const keys = cat.keys || [];
        for (const row of cat.athletes || []) {
          const name = row.athlete && row.athlete.displayName;
          if (!name) continue;
          const id = nameKey(name);
          const p = players[id] || (players[id] = { name, team: abbr, cats: {} });
          const values = {};
          keys.forEach((k, i) => { values[k] = (row.stats || [])[i]; });
          p.cats[cat.name] = values;
        }
      }
    }
    return players;
  }

  // "C. McCaffrey" / "J. Williams" / "Christian McCaffrey" -> the box-score player.
  function findPlayer(players, wanted) {
    const key = nameKey(wanted);
    if (players[key]) return players[key];
    const parts = key.split(" ");
    const last = parts[parts.length - 1];
    const initial = parts.length > 1 ? parts[0][0] : null;
    const matches = Object.keys(players).filter(k => {
      const ps = k.split(" ");
      return ps[ps.length - 1] === last && (!initial || ps[0][0] === initial);
    });
    return matches.length === 1 ? players[matches[0]] : null;
  }

  // A club's squad list, for checking names before a match: { "brock purdy": { name } }.
  // ESPN groups NFL squads by unit; football squads are one list.
  function parseSquad(json) {
    const names = ((json && json.athletes) || []).flatMap(a => (a.items || [a])).map(a => a.displayName || a.fullName).filter(Boolean);
    return Object.fromEntries(names.map(name => [nameKey(name), { name }]));
  }

  // Bets saved before passing attempts were followed (31 Dec) hold them as text: "Jacoby Brissett Over 32.5 Passing Attempts".
  const ATTEMPTS = /^(.+?)\s+(?:(over|under)\s+(\d+(?:\.\d+)?)|(\d+)\+)\s+pass(?:ing)?\s+att(?:empt)?s$/i;
  function followed(leg) {
    const m = leg.type === "other" && leg.game ? ATTEMPTS.exec(String(leg.label || "").trim()) : null;
    if (!m) return leg;
    const { label, note, ...rest } = leg;
    return { ...rest, type: "player", player: m[1], stat: "passingAttempts", side: m[4] ? "over" : m[2].toLowerCase(), line: m[4] ? Number(m[4]) - 0.5 : Number(m[3]) };
  }

  function statValue(player, stat) {
    const spec = STATS[stat];
    if (!player || !spec) return 0;
    const raw = (player.cats[spec.cat] || {})[spec.key];
    if (raw === undefined || raw === null || raw === "") return 0;
    const text = String(raw);
    const n = spec.part !== undefined ? Number(text.split(/[\/-]/)[spec.part]) : Number(text);
    return Number.isFinite(n) ? n : 0;
  }

  function touchdowns(player) {
    if (!player) return 0;
    return TD_SOURCES.reduce((sum, [cat, key]) => sum + (Number((player.cats[cat] || {})[key]) || 0), 0);
  }

  // ── Legs ──
  // status: "won" | "lost" | "void" | "winning" | "losing" | "pending" | "unknown"
  // check: an "unknown" that won't settle itself; only the bookmaker can say.
  function overUnder(side, value, line, final) {
    if (side === "under") {
      if (value > line) return "lost";
      if (final) return value === line ? "void" : "won";
      return "winning";
    }
    if (value > line) return "won";
    if (final) return value === line ? "void" : "lost";
    return "losing";
  }

  function evaluateLeg(leg, games, boxscores) {
    if (leg.type === "other") return { game: games[leg.game], status: "unknown", note: leg.note || "can't be followed live" };
    const game = games[leg.game];
    if (!game) return { status: "unknown", note: `${leg.game} isn't on the scoreboard` };
    const base = { game };
    if (game.state === "pre") return { ...base, status: "pending", value: leg.type === "total" ? 0 : null };
    const final = game.final;

    if (leg.type === "moneyline") {
      const mine = game.home.team === leg.team ? game.home.score : game.away.score;
      const theirs = game.home.team === leg.team ? game.away.score : game.home.score;
      if (final) return { ...base, status: mine > theirs ? "won" : mine === theirs ? "void" : "lost", value: mine - theirs };
      return { ...base, status: mine > theirs ? "winning" : "losing", value: mine - theirs };
    }
    if (leg.type === "total") {
      const value = game.home.score + game.away.score;
      return { ...base, status: overUnder(leg.side, value, leg.line, final), value };
    }
    const box = boxscores[game.id];
    if (!box) return { ...base, status: "unknown", note: "box score not loaded yet" };
    const player = findPlayer(box, leg.player);
    // Out of the game (void) or on the field without a stat (0)? The box score looks the same either way.
    if (final && !player) return { ...base, player, status: "unknown", check: true, note: "No stats: void if he didn't play" };
    if (leg.type === "anytime_td") {
      const tds = touchdowns(player);
      return { ...base, player, value: tds, status: tds > 0 ? "won" : final ? "lost" : "losing",
        note: player ? "" : "no stats yet" };
    }
    if (leg.type === "player") {
      // The page and the relay's alerts update at different times: a stat only the newer one knows isn't a 0.
      if (!STATS[leg.stat]) return { ...base, status: "unknown", note: "can't be followed live" };
      // Not in the box score yet means he hasn't recorded the stat: 0 so far.
      const value = statValue(player, leg.stat);
      const out = { ...base, player, value, status: overUnder(leg.side, value, leg.line, final),
        note: player ? "" : "no stats yet" };
      return out;
    }
    return { ...base, status: "unknown", note: `unknown leg type ${leg.type}` };
  }

  // soccer(leg) -> the leg's result, for football legs (the page looks up
  // their matches); NFL legs use games and boxscores.
  function evaluateBet(bet, games, boxscores, soccer) {
    const legs = bet.legs.map(leg => ({ leg, ...(leg.sport === "soccer" && soccer ? soccer(leg) : evaluateLeg(leg, games, boxscores)) }));
    const counts = s => legs.filter(l => l.status === s).length;
    const settled = l => l.status === "won" || l.status === "void";
    let status;
    if (counts("lost")) status = "lost";
    else if (legs.every(settled)) status = "won";
    // Everything the tracker can follow has landed; the rest is down to you.
    else if (legs.every(l => settled(l) || l.leg.type === "other" || l.check)) status = "check";
    else if (legs.some(l => (l.game && l.game.state === "in") || (l.match && l.match.state === "in"))) status = "live";
    else status = legs.some(l => l.status === "won") ? "live" : "pending";
    return { bet, legs, status, won: counts("won"), lost: counts("lost"), total: legs.length };
  }

  function fmt(n) {
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
  }

  // ════════════════════════ Football (soccer) ════════════════════════
  // Legs: { sport: "soccer", league: "eng.3" | null, date: "YYYYMMDD", home, away, type, ... }
  //   type "goals":  side "over"|"under", line (match goals, 90 minutes)
  //   type "btts":   side "yes"|"no"
  //   type "result": pick "home"|"draw"|"away"
  //   type "result_goals": pick as "result", with side and line as "goals": both must land
  //   type "gibh":   a goal in both halves
  // league is an ESPN slug; null means "search the usual leagues".

  // The goals page's league names -> ESPN slugs. National League North/South
  // and Scottish League One/Two have no ESPN feed: they come from LiveScore
  // through the Cloudflare relay (relay/lower-leagues-worker.js), as "ls:*".
  const RELAY_LEAGUES = {
    "National League North": "ls:north", "National League South": "ls:south",
    "Scottish League One": "ls:sco3", "Scottish League Two": "ls:sco4",
    // Leagues in European countries ESPN doesn't carry (Cyprus, Israel, Romania...):
    // searched last, for slips that don't name the league.
    "Other European leagues": "ls:other",
  };
  // Every league the relay passes on. Legs that need corners per half (which
  // only LiveScore has) and don't name a league are looked for in these.
  const RELAY_SLUGS = ["ls:eng1", "ls:eng2", "ls:eng3", "ls:eng4", "ls:sco1", "ls:sco2", "ls:sco3", "ls:sco4",
    "ls:north", "ls:south", "ls:ned2", "ls:other"];
  const GOALS_LEAGUES = {
    "Premier League": "eng.1", "Championship": "eng.2", "League One": "eng.3", "League Two": "eng.4",
    "National League": "eng.5", "Scottish Premiership": "sco.1", "Scottish Championship": "sco.2",
    // The European ones in Build (football_goals/leagues.py).
    "Bundesliga": "ger.1", "Bundesliga 2": "ger.2", "La Liga": "esp.1", "La Liga 2": "esp.2", "Serie A": "ita.1", "Serie B": "ita.2",
    "Ligue 1": "fra.1", "Ligue 2": "fra.2", "Eredivisie": "ned.1", "Primeira Liga": "por.1", "Belgian Pro League": "bel.1",
    "Turkish Super Lig": "tur.1", "Greek Super League": "gre.1",
    // And the cups.
    "FA Cup": "eng.fa", "EFL Cup": "eng.league_cup", "Scottish Cup": "sco.tennents",
    "Champions League": "uefa.champions", "Europa League": "uefa.europa", "Conference League": "uefa.europa.conf",
  };
  // Domestic cups too: midweek slips mix them in (1 Dec 2026: three Copa del Rey
  // ties and Inter v Genoa in the Coppa Italia). A slug ESPN doesn't know just
  // returns nothing for that league; the others are unaffected.
  const SEARCH_LEAGUES = ["eng.1", "eng.2", "eng.3", "eng.4", "eng.5", "sco.1", "sco.2", "esp.1", "ger.1", "ita.1",
    "fra.1", "ned.1", "por.1", "uefa.champions", "uefa.europa", "uefa.europa.conf", "eng.fa", "eng.league_cup",
    "eng.trophy", "sco.tennents", "sco.cis", "esp.copa_del_rey", "ita.coppa_italia", "ger.dfb_pokal",
    "fra.coupe_de_france",
    // Second tiers and other European leagues (13 Dec 2026 slip: Bochum, Granada, Modena, PAOK, Lillestrom...).
    "ger.2", "esp.2", "ita.2", "fra.2", "eng.6", "gre.1", "nor.1", "swe.1", "den.1", "bel.1", "aut.1", "sui.1",
    "tur.1", "sco.3", "sco.4",
    // Last: ESPN's all-leagues board, for anything not listed above (it may not list every game).
    "all"];
  // Periods 3 and 4 are extra time, 5 is penalties. ESPN keeps adding their goals to the score.
  const beyond90 = match => match.period > 2 || /AET|_PEN/.test(match.name);
  const OFF = /POSTPONED|CANCEL|ABANDON|FORFEIT/;
  // Stopped part-way, and may yet carry on: still in play until a day after kick-off.
  const STOPPED = /SUSPENDED|INTERRUPTED/;
  const stoppedState = (kickoff, now) => (kickoff && now - kickoff > 24 * 3600e3 ? "post" : "in");

  // Club names differ between sources ("Man Utd" / "Manchester United"); a
  // port of football_goals/names.py.
  const DROP = new Set(["fc", "afc", "the", "town", "city", "united", "utd", "athletic", "ath", "rovers", "rvs",
    "county", "harriers", "albion", "wanderers", "hotspur", "and", "&", "football", "club"]);
  const ALIASES = [["man", "manchester"], ["nottm", "nottingham"], ["sheffield weds", "sheffield wednesday"],
    ["peterboro", "peterborough"], ["inverness c", "inverness caledonian thistle"], ["mk dons", "milton keynes dons"],
    ["wolves", "wolverhampton"], ["spurs", "tottenham"], ["qpr", "queens park rangers"], ["west brom", "west bromwich"],
    ["bristol rvs", "bristol rovers"], ["hearts", "heart of midlothian"], ["st johnstone", "saint johnstone"],
    ["st mirren", "saint mirren"], ["raith rvs", "raith rovers"], ["airdrie", "airdrieonians"],
    ["sheff wed", "sheffield wednesday"], ["sheff utd", "sheffield united"], ["inter milan", "internazionale"],
    ["athletic bilbao", "athletic club"], ["dep", "deportivo"], ["rennes", "stade rennais"],
    ["olympiakos", "olympiacos"], ["crvena zvezda", "red star belgrade"], ["univ", "universitatea"],
    ["copenhagen", "kobenhavn"], ["koln", "cologne"], ["m gladbach", "monchengladbach"], ["psg", "paris saint germain"], ["paris sg", "paris saint germain"]];
  // Letters NFKD doesn't split into a base letter + accent (ø in København, ß, ł...).
  const LETTERS = { "ø": "o", "æ": "ae", "ß": "ss", "ł": "l", "đ": "d", "ð": "d", "þ": "th", "œ": "oe", "ı": "i" };

  function clubKey(name) {
    let s = String(name || "").toLowerCase().replace(/[øæßłđðþœı]/g, c => LETTERS[c]).normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9& ]+/g, " ").replace(/\s+/g, " ").trim();
    for (const [k, v] of ALIASES) s = s.replace(new RegExp(`\\b${k}\\b`, "g"), v);
    return s;
  }
  function clubCore(name) {
    const words = clubKey(name).split(" ").filter(w => !DROP.has(w));
    return words.join(" ") || clubKey(name);
  }
  function ratio(a, b) {  // 2 x longest common subsequence / total length
    if (!a.length && !b.length) return 1;
    const dp = new Array(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i++) {
      let prev = 0;
      for (let j = 1; j <= b.length; j++) {
        const tmp = dp[j];
        dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1]);
        prev = tmp;
      }
    }
    return (2 * dp[b.length]) / (a.length + b.length);
  }
  function clubScore(a, b) {
    const na = clubKey(a), nb = clubKey(b), ca = clubCore(a), cb = clubCore(b);
    if (na === nb) return 1;
    const full = ratio(na, nb);
    if (ca === cb) return 0.9 + 0.09 * full;
    let s = ratio(ca, cb);
    if (ca.split(" ")[0] === cb.split(" ")[0]) s = Math.max(s, 0.8) + 0.1 * ratio(ca, cb);
    if (ca.includes(cb) || cb.includes(ca)) s = Math.max(s, 0.85);
    return Math.min(s, 0.99);
  }

  // A match's odds before kick-off, as decimal prices: { over, under, line, home, draw, away }, or null.
  // From a scoreboard's `odds`, which go at kick-off, or a match summary's `pickcenter`, which stays as it was then.
  function matchOdds(list) {
    const o = (list || [])[0] || {}, total = o.total || {}, win = o.moneyline || {};
    const price = (side, plain) => {   // American: "+350", -185, "EVEN"
      const v = (side && side.close && side.close.odds) ?? plain, n = /^even$/i.test(v) ? 100 : Number(v);
      return n ? Math.round((1 + (n > 0 ? n / 100 : -100 / n)) * 1000) / 1000 : null;
    };
    const line = Number(/[\d.]+$/.exec((total.over && total.over.close && total.over.close.line) || "") || o.overUnder);
    const odds = { over: price(total.over, o.overOdds), under: price(total.under, o.underOdds), line,
      home: price(win.home, (o.homeTeamOdds || {}).moneyLine), draw: price(win.draw, (o.drawOdds || {}).moneyLine),
      away: price(win.away, (o.awayTeamOdds || {}).moneyLine) };
    return Object.values(odds).every(v => v > 0) ? odds : null;
  }

  function parseSoccerBoard(json, slug, now = Date.now()) {
    const matches = [];
    for (const event of (json && json.events) || []) {
      const comp = (event.competitions || [])[0] || {};
      const side = {};
      for (const c of comp.competitors || []) {
        const t = c.team || {};
        side[c.homeAway] = { id: t.id, name: t.displayName || "", short: t.abbreviation || t.shortDisplayName || "",
          score: Number(c.score) || 0 };
      }
      if (!side.home || !side.away) continue;
      const status = event.status || {}, type = status.type || {}, kickoff = espnKickoff(event, comp), stopped = STOPPED.test(type.name || "");
      const reds = side => (comp.details || []).filter(d => d.redCard && d.team && d.team.id === side.id).length;
      matches.push({
        reds: [reds(side.home), reds(side.away)], odds: type.state === "pre" ? matchOdds(comp.odds) : null,
        id: event.id, slug, home: side.home, away: side.away, stopped,
        state: stopped ? stoppedState(kickoff, now) : type.state || "pre", name: type.name || "", final: type.state === "post" && !stopped,
        off: OFF.test(type.name || ""), period: status.period || 0, kickoff,
        detail: stopped ? "On hold" : type.state === "in" ? (type.name === "STATUS_HALFTIME" ? "HT" : status.displayClock || type.shortDetail)
          : type.shortDetail || "",
      });
    }
    return matches;
  }

  // The match for (home, away): both names must clearly match, the right way round.
  function findMatch(matches, home, away) {
    let best = null;
    for (const m of matches) {
      const s = Math.min(clubScore(home, m.home.name), clubScore(away, m.away.name));
      if (s >= 0.72 && (!best || s > best.s)) best = { m, s };
    }
    return best ? best.m : null;
  }

  // [[home, away] first half, [home, away] second half] from a match summary.
  function soccerHalves(summary) {
    const comp = (((summary || {}).header || {}).competitions || [])[0] || {};
    const by = {};
    for (const c of comp.competitors || []) by[c.homeAway] = (c.linescores || []).map(l => Number(l.displayValue ?? l.value) || 0);
    if (!by.home || !by.away || !by.home.length) return null;
    return [0, 1].map(i => [by.home[i] || 0, by.away[i] || 0]);
  }

  // ── Bet builders: player and team stats, from ESPN's match summary ──
  // Each stat is one or more of ESPN's figures added together.
  const PLAYER_STATS = {
    score_assist: { keys: ["totalGoals", "goalAssists"], label: "goal or assist" },
    scorer: { keys: ["totalGoals"], label: "goal" },
    assist: { keys: ["goalAssists"], label: "assist" },
    shots: { keys: ["totalShots"], label: "shot" },
    sot: { keys: ["shotsOnTarget"], label: "shot", after: " on target" },
    fouls: { keys: ["foulsCommitted"], label: "foul", after: " committed" },
    fouled: { keys: ["foulsSuffered"], label: "foul", after: " won" },
    carded: { keys: ["yellowCards", "redCards"], label: "card" },
  };
  const MATCH_STATS = {
    corners: { keys: ["wonCorners"], label: "corner" },
    cards: { keys: ["yellowCards", "redCards"], label: "card" },
    shots: { keys: ["totalShots"], label: "shot" },
    sot: { keys: ["shotsOnTarget"], label: "shot", after: " on target" },
    fouls: { keys: ["foulsCommitted"], label: "foul" },
  };
  const STAT_LEGS = new Set(["player_stat", "match_stat", "both_carded"]);
  const statCount = (spec, n) => `${n} ${spec.label === "goal or assist" ? (n === 1 ? spec.label : "goals or assists") : `${spec.label}${n === 1 ? "" : "s"}`}${spec.after || ""}`;
  const statSpec = leg => (leg.type === "player_stat" ? PLAYER_STATS : MATCH_STATS)[leg.stat];

  // { players: { name key: { name, stats, on, off, by } }, teams: { home: {...}, away: {...} } }
  function soccerStats(summary) {
    const figures = list => Object.fromEntries((list || []).map(s => [s.name, Number(s.value ?? s.displayValue) || 0]));
    const players = {}, teams = {};
    for (const team of (summary && summary.rosters) || []) {
      for (const p of team.roster || []) {
        const name = p.athlete && p.athlete.displayName;
        if (!name) continue;
        const by = p.subbedOut === true && p.subbedOutFor && p.subbedOutFor.athlete;
        const stats = p.stats && p.stats.length ? figures(p.stats) : null;
        players[nameKey(name)] = { name, stats, played: !!p.starter || p.subbedIn === true, off: p.subbedOut === true, by: by ? by.displayName : "" };
      }
    }
    for (const t of ((summary && summary.boxscore) || {}).teams || []) if (t.statistics && t.statistics.length) teams[t.homeAway] = figures(t.statistics);
    // Some leagues (the National League, Dec 2026) list every stat as 0 all match.
    const counted = Object.values(players).some(p => p.stats && (p.stats.totalShots || p.stats.foulsCommitted));
    return { players, teams, counted };
  }
  function squadPlayer(players, wanted) {
    const found = findPlayer(players, wanted);
    if (found) return found;
    // A nickname or a different first name: fine if only one player has the surname.
    const last = nameKey(wanted).split(" ").pop(), same = Object.keys(players).filter(k => k.split(" ").pop() === last);
    return same.length === 1 ? players[same[0]] : null;
  }

  function evaluateStatLeg(leg, base, stats) {
    const final = base.match.final;
    if (base.match.slug.startsWith("ls:")) return { ...base, status: "unknown", note: "no player stats here" };
    if (beyond90(base.match)) return { ...base, status: "unknown", note: "went to extra time" };
    if (!stats) return { ...base, status: "unknown", note: "stats loading" };
    if (!stats.counted && (final || base.match.period >= 2)) return { ...base, status: "unknown", note: "no player stats here" };
    const total = (figures, keys) => keys.reduce((sum, k) => sum + (figures[k] || 0), 0);
    if (leg.type === "both_carded") {
      if (!stats.teams.home || !stats.teams.away) return { ...base, status: "unknown", note: "no stats yet" };
      const [h, a] = ["home", "away"].map(s => total(stats.teams[s], MATCH_STATS.cards.keys) > 0);
      return { ...base, value: h + a, carded: [h, a], status: h && a ? "won" : final ? "lost" : "losing" };
    }
    const spec = statSpec(leg);
    if (!spec) return { ...base, status: "unknown", note: "not followed" };
    if (leg.type === "match_stat") {
      if (!stats.teams.home || !stats.teams.away) return { ...base, status: "unknown", note: "no stats yet" };
      const value = total(stats.teams.home, spec.keys) + total(stats.teams.away, spec.keys);
      const status = overUnder(leg.side, value, leg.line, final);
      // "Over 6" is sold with an "exactly 6" beside it, so landing on 6 loses.
      return status === "void" ? { ...base, value, status: "lost", note: `exactly ${leg.line}` } : { ...base, value, status };
    }
    const player = squadPlayer(stats.players, leg.player);
    if (!player) return Object.keys(stats.players).length ? { ...base, status: "unknown", note: "not in the squad" } : { ...base, status: "unknown", note: "no line-ups yet" };
    if (!player.stats) return { ...base, status: "unknown", note: "no player stats" };
    let value = total(player.stats, spec.keys), sub = "";
    // Sub On Play On: whoever comes on for him carries the bet on, and so on.
    for (let now = player, i = 0; leg.sub && now.off && now.by && value <= leg.line && i < 5; i++) {
      now = squadPlayer(stats.players, now.by);
      if (!now || !now.stats) break;
      value += total(now.stats, spec.keys);
      sub = now.name;
    }
    if (final && !player.played) return { ...base, value: null, status: "void", note: "didn't play" };
    const finished = final || (player.off && !leg.sub);
    return { ...base, value, sub, status: overUnder(leg.side, value, leg.line, finished),
      note: player.played ? "" : "on the bench" };
  }

  function soccerLegNeedsStats(leg, match) {
    return !!match && match.state !== "pre" && !match.off && STAT_LEGS.has(leg.type) && !match.slug.startsWith("ls:");
  }
  function soccerLegNeedsSummary(leg, match) {
    return !!match && match.state !== "pre" && (leg.type === "gibh" || beyond90(match));
  }

  function evaluateSoccerLeg(leg, match, halves, corners, stats) {
    const r = judgeSoccerLeg(leg, match, halves, corners, stats);
    // Never finished: void with most bookmakers unless it was already decided, but they differ.
    if (match && match.stopped && match.state === "post" && !SETTLED.has(r.status)) return { ...r, status: "unknown", check: true, note: "Stopped early: see how it was settled" };
    return r;
  }
  function judgeSoccerLeg(leg, match, halves, corners, stats) {
    if (!match) return { status: "unknown", note: "match not found on the live feed" };
    const base = { match };
    if (match.off) return { ...base, status: "void", note: "postponed or abandoned" };
    if (match.state === "pre") return { ...base, status: "pending", value: null };
    if (STAT_LEGS.has(leg.type)) return evaluateStatLeg(leg, base, stats);
    // Bets settle on 90 minutes: from extra time on, use the two halves.
    let h = match.home.score, a = match.away.score;
    const over90 = beyond90(match);
    if (over90) {
      if (!halves) return { ...base, status: "unknown", note: "went to extra time: half scores loading" };
      h = halves[0][0] + halves[1][0]; a = halves[0][1] + halves[1][1];
    }
    const final = match.final || over90, total = h + a;
    if (leg.type === "goals") return { ...base, value: total, status: overUnder(leg.side, total, leg.line, final) };
    if (leg.type === "btts") {
      const both = h > 0 && a > 0;
      if (leg.side === "no") return { ...base, value: total, status: both ? "lost" : final ? "won" : "winning" };
      return { ...base, value: total, status: both ? "won" : final ? "lost" : "losing" };
    }
    if (leg.type === "result") {
      const now = h > a ? "home" : h < a ? "away" : "draw";
      return { ...base, value: total, status: now === leg.pick ? (final ? "won" : "winning") : (final ? "lost" : "losing") };
    }
    if (leg.type === "result_goals") {
      const now = h > a ? "home" : h < a ? "away" : "draw", ahead = now === leg.pick;
      const goals = overUnder(leg.side, total, leg.line, final);
      let status;
      if (final) status = ahead && goals === "won" ? "won" : "lost";
      else if (goals === "lost") status = "lost";   // an under that's gone over can't come back
      else status = ahead && goals !== "losing" ? "winning" : "losing";
      return { ...base, value: total, ahead, status };
    }
    if (leg.type === "gibh") {
      if (!halves) return { ...base, value: total, status: "unknown", note: "half scores loading" };
      const first = halves[0][0] + halves[0][1], second = halves[1][0] + halves[1][1];
      const firstOver = match.period >= 2 || match.name === "STATUS_HALFTIME" || final;
      let status;
      if (first > 0 && second > 0) status = "won";
      else if ((firstOver && first === 0) || (final && second === 0)) status = "lost";
      else status = first > 0 ? "winning" : "losing";
      return { ...base, value: total, halves: [first, second], status };
    }
    if (leg.type === "half_spec") {
      // One half of one match: at least `goals` goals and `corners` corners in that half (half 1 or 2).
      const i = leg.half === 2 ? 1 : 0, needG = leg.goals ?? 1, needC = leg.corners ?? 3;
      const firstOver = match.period >= 2 || match.name === "STATUS_HALFTIME" || final;
      if (i === 1 && !firstOver) return { ...base, value: null, status: "pending", note: "starts after half-time" };
      if (!halves) return { ...base, value: null, status: "unknown", note: "half scores loading" };
      if (!corners) return { ...base, value: null, status: "unknown", note: "corner count loading" };
      const g = halves[i][0] + halves[i][1], c = corners[i][0] + corners[i][1];
      const done = i === 0 ? firstOver : final, met = g >= needG && c >= needC;
      const status = met ? "won" : done ? "lost" : g >= needG || c >= needC ? "winning" : "losing";
      return { ...base, value: g, halfGoals: g, halfCorners: c, status };
    }
    if (leg.type === "corners_half") {
      // corners: [[home, away] 1st half, [home, away] 2nd half], from LiveScore via the relay.
      if (!corners) return { ...base, value: null, status: "unknown", note: "corner count loading" };
      const first = corners[0][0] + corners[0][1], second = corners[1][0] + corners[1][1], need = leg.min || 3;
      const firstOver = match.period >= 2 || match.name === "STATUS_HALFTIME" || final;
      let status;
      if (first >= need && second >= need) status = "won";
      else if ((firstOver && first < need) || (final && second < need)) status = "lost";
      else status = first >= need ? "winning" : "losing";   // as goal in both halves: on track once the 1st half is done
      return { ...base, value: first + second, corners: [first, second], status };
    }
    return { ...base, status: "unknown", note: `unknown leg type ${leg.type}` };
  }

  // The relay's matches, in parseSoccerBoard's shape, with the half scores
  // attached (LiveScore sends them with the score, so no summary is needed).
  const LS_DONE = new Set(["FT", "AET", "AP"]);
  function relayState(status) {
    const s = String(status || "").trim();
    if (/post|canc|aband|award/i.test(s)) return { state: "post", off: true };
    if (/susp|int/i.test(s)) return { state: "in", off: false, stopped: true };
    if (LS_DONE.has(s)) return { state: "post", off: false };
    if (!s || s === "NS" || /^\d{1,2}:\d{2}$/.test(s)) return { state: "pre", off: false };
    return { state: "in", off: false };  // "23'", "45+2'", "HT", "ET" ...
  }
  function relayKickoff(text) {  // "20261226150000", UTC
    const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)/.exec(text || "");
    return m ? Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5]) : null;
  }
  // For some non-league games LiveScore sends no running clock: the status stays
  // on 1' until there's a goal, then on that minute (7 of 23 on 28 Dec 2026).
  // A game well behind its kick-off time whose clock isn't ticking has its minute
  // worked out: 45, about 18 minutes of stoppages and half time, 45. One that
  // started late does tick, so it keeps its own. clocks: { match id: what was last
  // seen }, kept by the page from one look to the next.
  function guessMinute(r, now, clocks) {
    const start = relayKickoff(r.kickoff), half = r.status === "HT", said = half ? 45 : parseInt(r.status, 10);
    if (start === null || !said) return null;
    const last = clocks[r.id] || { said, ticked: 0 };
    clocks[r.id] = { said, ticked: said > last.said && said <= last.said + 2 ? now : last.ticked };
    if (now - clocks[r.id].ticked < 3 * 60e3) return null;
    const gone = Math.floor((now - start) / 60e3), second = gone - 18, guess = second > 45 ? Math.min(second, 90) : Math.min(gone, 45);
    return guess - said >= (guess > 45 ? 10 : 5) ? guess : null;
  }
  function parseRelay(json, now = Date.now(), clocks = {}) {
    const matches = [];
    for (const r of (json && json.matches) || []) {
      const said = relayState(r.status), { off, stopped = false } = said, kickoff = relayKickoff(r.kickoff);
      const state = stopped ? stoppedState(kickoff, now) : said.state;
      const minute = parseInt(r.status, 10);
      const short = n => String(n || "").replace(/[^A-Za-z ]/g, "").slice(0, 3).toUpperCase();
      // 90-minute score: after extra time LiveScore keeps it in the *FT90 fields.
      const h90 = r.homeFT90 ?? r.homeGoals ?? 0, a90 = r.awayFT90 ?? r.awayGoals ?? 0;
      const ht = r.homeHT !== null && r.homeHT !== undefined && r.awayHT !== null && r.awayHT !== undefined;
      const period = r.status === "HT" ? 1 : stopped ? (ht ? 2 : 1) : state === "post" || minute > 45 || /^(ET|PEN)/i.test(r.status) ? 2 : 1;
      const firstDone = state === "post" || period === 2;
      matches.push({
        id: `ls-${r.id}`, slug: `ls:${r.league}`,
        home: { name: r.home, short: short(r.home), score: h90 }, away: { name: r.away, short: short(r.away), score: a90 },
        state, off, stopped, final: state === "post" && !stopped, period,
        name: r.status === "HT" ? "STATUS_HALFTIME" : "", kickoff,
        detail: stopped ? "On hold" : state === "pre" ? "" : r.status, guess: state === "in" && !stopped ? guessMinute(r, now, clocks) : null,
        // Before half time LiveScore has no HT score yet: the first half is the score so far.
        halves: ht && firstDone ? [[r.homeHT, r.awayHT], [h90 - r.homeHT, a90 - r.awayHT]]
          : state === "in" || stopped ? [[h90, a90], [0, 0]] : null,
      });
    }
    return matches;
  }

  // Leagues both ESPN and LiveScore follow: ESPN slug -> the relay's.
  const TWINS = { "eng.1": "ls:eng1", "eng.2": "ls:eng2", "eng.3": "ls:eng3", "eng.4": "ls:eng4", "eng.5": "ls:eng5",
    "sco.1": "ls:sco1", "sco.2": "ls:sco2" };
  // ESPN's board, with a goal, a kick-off or a final whistle LiveScore already has
  // (ESPN had Yeovil's goal at Woking about 4 minutes late, 28 Dec 2026).
  // LiveScore's score is shown unless ESPN has a goal it never had: a score it has
  // moved on from is ESPN catching up, or a goal since ruled out. seen: { match id:
  // LiveScore's scores so far }, kept by the page.
  function fresher(board, twins, seen = {}) {
    const total = m => m.home.score + m.away.score, score = m => `${m.home.score}-${m.away.score}`;
    const rank = m => (m.state === "pre" ? 0 : m.final ? 4 : m.name === "STATUS_HALFTIME" ? 2 : m.period < 2 ? 1 : 3);
    return board.map(m => {
      const t = m.off ? null : findMatch(twins, m.home.name, m.away.name);
      if (!t || t.off || t.state === "pre") return m;
      const had = seen[m.id] = seen[m.id] || new Set();
      had.add(score(t));
      const out = rank(t) > rank(m) ? { ...m, state: t.state, final: t.final, stopped: t.stopped, period: t.period, name: t.name, detail: t.detail || "FT", guess: t.guess } : { ...m };
      if (total(m) > total(t) && !had.has(score(m))) return out;
      out.home = { ...m.home, score: t.home.score };
      out.away = { ...m.away, score: t.away.score };
      if (rank(t) >= rank(m) && !t.guess) out.halves = t.halves;   // else its clock has stopped, and it can't say which half the goals were in
      return out;
    });
  }

  // Bets logged on the goals page ("My bets", kept in this browser):
  // { id, date: "YYYY-MM-DD", mk: "o15"|"gibh", title, bookie, stake, ret,
  //   legs: [{ key, fx: "Home v Away", lg: league name, role }] }
  // mk "build" is one built in the app: each leg also has home, away and bet, a
  // code from builder.js (H D A, BY BN, O2.5 U2.5, C9.5 c9.5 for corners).
  // relay: true once the Cloudflare relay is set up, so the four leagues ESPN
  // doesn't cover are followed live too.
  function builtLeg(code) {
    const result = { H: "home", D: "draw", A: "away" }[code], line = parseFloat(String(code).slice(1));
    if (result) return { type: "result", pick: result };
    if (code === "BY" || code === "BN") return { type: "btts", side: code === "BY" ? "yes" : "no" };
    if (/^[OU]\d/.test(code)) return { type: "goals", side: code[0] === "O" ? "over" : "under", line };
    if (/^[Cc]\d/.test(code)) return { type: "match_stat", stat: "corners", side: code[0] === "C" ? "over" : "under", line };
    return null;
  }
  function goalsPageBets(stored, relay = false) {
    return (Array.isArray(stored) ? stored : []).filter(b => b && Array.isArray(b.legs)).map(b => {
      const date = String(b.date || "").replace(/-/g, "");
      return {
        id: `goals-${b.id}`, book: b.bookie || "", kind: b.mk === "build" ? "Football Accumulator" : `${b.legs.length}-fold ${b.mk === "gibh" ? "Goal in both halves" : "Over 1.5 goals"}`,
        odds: "", stake: b.stake, returns: b.ret, paid: !!b.paid, dates: date ? [date] : [], source: "goals page",
        legs: b.legs.map(l => {
          const [home, away] = l.home ? [l.home, l.away] : String(l.fx || "").split(" v ");
          const league = GOALS_LEAGUES[l.lg] || (relay ? RELAY_LEAGUES[l.lg] : undefined);
          if (!league) return { type: "other", label: `${l.fx} (${l.lg})`, note: "no live feed for this league" };
          const leg = { sport: "soccer", league, date, home, away, ...(l.price > 1 ? { price: l.price } : {}) };
          if (b.mk === "build") {
            const made = builtLeg(l.bet);
            return made ? { ...leg, ...made } : { type: "other", label: l.fx, note: "log it again to follow it live" };
          }
          return b.mk === "gibh" ? { ...leg, type: "gibh" } : { ...leg, type: "goals", side: "over", line: 1.5 };
        }),
      };
    });
  }

  // ── How a bet is shown on My bets ──
  const SETTLED = new Set(["won", "lost", "void"]);
  const inPlay = r => ((r.match || r.game || {}).state) === "in";
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  // One row per match. A "goal and corners in each half" game is two legs (so
  // each half settles on its own); on the page they are one row with two parts.
  function betRows(legs) {
    const rows = [], games = {};
    for (const l of legs) {
      const key = l.leg.type === "half_spec" && `${l.leg.date}|${l.leg.home}|${l.leg.away}`;
      if (key && games[key]) { games[key].push(l); continue; }
      const parts = [l];
      if (key) games[key] = parts;
      rows.push(parts);
    }
    return rows.map(parts => {
      if (parts[0].leg.type !== "half_spec") return { ...parts[0], parts };
      parts.sort((a, b) => a.leg.half - b.leg.half);
      return { ...parts[0], parts, status: halvesStatus(parts.map(p => p.status)) };
    });
  }
  function halvesStatus(s) {
    if (s.includes("lost")) return "lost";
    if (s.every(x => x === "won" || x === "void")) return s.includes("won") ? "won" : "void";
    if (s.includes("unknown")) return "unknown";
    if (s.every(x => x === "pending")) return "pending";
    // A half in progress that isn't there yet needs something; one that's done
    // with the other half to come is on course.
    return s.includes("losing") || s.includes("winning") ? "losing" : "winning";
  }

  // What an undecided row still needs, in a few words. ok: nothing right now.
  // have/want: goals so far and goals wanted, for the row's two dots.
  function rowNeed(r) {
    const leg = r.leg, v = r.value, m = r.match;
    if (SETTLED.has(r.status) || r.status === "pending" || r.status === "unknown") return { text: "", ok: r.status === "won" };
    const good = (text = "On course") => ({ text, ok: true }), short = (text, more) => ({ text, ok: false, ...more });
    const halfTime = !!m && m.name === "STATUS_HALFTIME", secondHalf = !!m && m.period >= 2 && !halfTime;
    if (leg.sport === "soccer") {
      const want = Math.floor(leg.line) + 1, more = want - v;
      if (leg.type === "both_carded") {
        const [h, a] = r.carded;
        return short(h || a ? `${h ? leg.away : leg.home} card` : "A card each");
      }
      if (STAT_LEGS.has(leg.type)) {
        if (leg.side === "under") return good(more > 1 ? `Room for ${more - 1}` : "No more");
        const text = statCount(statSpec(leg), more);
        return short(more === want ? text : text.replace(/^(\d+)/, "$1 more"), { have: v, want });
      }
      if (leg.type === "goals") {
        if (leg.side === "under") return good(more > 1 ? `Room for ${more - 1} more` : "No more goals");
        return short(plural(more, "more goal"), { have: v, want });
      }
      if (leg.type === "btts") {
        if (leg.side === "no") return good();
        const h = m.home.score > 0, a = m.away.score > 0;
        return short(h || a ? `${h ? leg.away : leg.home} to score` : "Both to score");
      }
      if (leg.type === "result") return r.status === "winning" ? good() : short(leg.pick === "draw" ? "Needs a draw" : "Needs to win");
      if (leg.type === "result_goals") {
        if (r.status === "winning") return good();
        if (leg.side === "under" || more <= 0) return short(leg.pick === "draw" ? "Needs a draw" : "Needs to win");
        if (r.ahead) return short(plural(more, "more goal"));
        if (leg.pick === "draw") return short(`Draw, ${plural(more, "goal")}`);
        // Goals the pick needs just to lead may already take the match over the line.
        const mine = leg.pick === "home" ? m.home.score : m.away.score, theirs = v - mine;
        return short(theirs - mine + 1 >= more ? "Needs to win" : `Win, ${plural(more, "goal")}`);
      }
      if (leg.type === "gibh") {
        if (r.halves && r.halves[0] > 0 && !secondHalf) return good("1st half done");
        return short("Goal this half");
      }
      if (leg.type === "half_spec") {
        const now = !halfTime && r.parts.find(p => p.status === "losing" || p.status === "winning");
        if (!now) return good(secondHalf ? "On course" : "1st half done");
        const g = (now.leg.goals ?? 1) - now.halfGoals, c = (now.leg.corners ?? 3) - now.halfCorners;
        return short([g > 0 && plural(g, "goal"), c > 0 && plural(c, "corner")].filter(Boolean).join(", "));
      }
      if (leg.type === "corners_half" && r.corners) {
        const c = (leg.min || 3) - r.corners[secondHalf ? 1 : 0];
        return c > 0 ? short(plural(c, "corner")) : good("1st half done");
      }
      return short("");
    }
    if (leg.type === "moneyline") return v > 0 ? good(`Up by ${v}`) : short(v ? `Down by ${-v}` : "Level");
    if (leg.type === "anytime_td") return short("Needs a TD");
    if (leg.side === "under") {
      const room = Math.ceil(leg.line) - 1 - v;
      return good(room > 0 ? `Room for ${fmt(room)}` : "No more");
    }
    return short(`${fmt(Math.floor(leg.line) + 1 - v)} more`);
  }

  // For bets judged half by half: is this match's first half in the bag?
  const BY_HALF = new Set(["half_spec", "gibh", "corners_half"]);
  function firstHalfDone(r) {
    if (r.status === "won") return true;
    if (r.leg.type === "half_spec") return r.leg.half !== 2 && r.parts[0].status === "won";
    return r.leg.type === "gibh" ? !!r.halves && r.halves[0] > 0 : !!r.corners && r.corners[0] >= (r.leg.min || 3);
  }

  // How full the row's piece of the bet's strip is, 0 to 1.
  function rowProgress(r) {
    if (r.status === "won") return 1;
    if (!inPlay(r)) return 0;
    const need = rowNeed(r), leg = r.leg;
    if (need.want) return r.value / need.want;
    if (leg.type === "half_spec") {
      return r.parts.reduce((sum, p) => sum + (p.status === "won" ? 1 : p.halfCorners === undefined ? 0
        : Math.min(p.halfGoals / (p.leg.goals ?? 1), 1) / 2 + Math.min(p.halfCorners / (p.leg.corners ?? 3), 1) / 2), 0) / r.parts.length;
    }
    if (need.ok) return BY_HALF.has(leg.type) ? 0.5 : 1;
    if ((leg.type === "player" || leg.type === "total") && leg.side !== "under") return Math.min(1, r.value / leg.line);
    return leg.type === "gibh" || leg.type === "corners_half" ? (r.match.period >= 2 ? 0.5 : 0) : r.ahead || leg.type === "btts" && r.value > 0 ? 0.5 : 0;
  }

  // Bets whose legs are only safe at the final whistle (a win, an under) count
  // what's on course; the rest count what has landed for good.
  const LAST_WHISTLE = new Set(["result", "result_goals", "moneyline"]);
  const lastWhistle = leg => LAST_WHISTLE.has(leg.type) || leg.side === "under" || (leg.type === "btts" && leg.side === "no");
  function betCount(rows) {
    const counted = rows.filter(r => r.status !== "void");
    const won = counted.filter(r => r.status === "won").length;
    const course = counted.some(r => lastWhistle(r.leg));
    const ok = counted.filter(r => !SETTLED.has(r.status) && inPlay(r) && rowNeed(r).ok).length;   // one that's landed is already in `won`
    return { n: course ? won + ok : won, of: counted.length, won, course: course && won < counted.length };
  }

  // The bet's name from its legs: "Over 1.5 goals" says more than "Football
  // Accumulator". uniform: every leg is that same market, so rows needn't repeat it.
  const MARKET = {
    goals: leg => `${leg.side === "under" ? "Under" : "Over"} ${fmt(leg.line)} goals`,
    btts: leg => (leg.side === "no" ? "Both teams to score: no" : "Both teams to score"),
    result: () => "Match winners",
    result_goals: leg => `Win and ${leg.side} ${fmt(leg.line)} goals`,
    gibh: () => "Goal in both halves",
    corners_half: leg => `${leg.min || 3}+ corners each half`,
    both_carded: () => "Both teams to be carded",
    match_stat: leg => {
      const spec = statSpec(leg), words = statCount(spec, 2).slice(2);
      return leg.side === "under" ? `Under ${fmt(leg.line)} ${words}` : `${Math.floor(leg.line) + 1}+ ${words}`;
    },
    player_stat: leg => {
      const n = Math.floor(leg.line) + 1, words = statCount(statSpec(leg), leg.side === "under" ? 2 : n).replace(/^\d+ /, "");
      if (leg.side === "under") return `Under ${fmt(leg.line)} ${words}`;
      return ["score_assist", "scorer", "assist"].includes(leg.stat) && n === 1 ? { score_assist: "To score or assist", scorer: "To score", assist: "To assist" }[leg.stat] : `${n}+ ${words}`;
    },
    half_spec: leg => `${(leg.goals ?? 1) === 1 ? "Goal" : `${leg.goals} goals`} and ${leg.corners ?? 3} corners each half`,
  };
  function betName(bet, rows) {
    const names = new Set(rows.map(r => (r.leg.sport === "soccer" && MARKET[r.leg.type] && r.leg.type !== "player_stat" ? MARKET[r.leg.type](r.leg) : null)));
    const [name] = names;
    if (names.size === 1 && name) {
      const n = rows.length;
      return { title: name, fold: n === 1 ? "single" : n === 2 ? "double" : n === 3 ? "treble" : `${n}-fold`, uniform: true };
    }
    const title = bet.kind === "Football Accumulator" ? "Mixed football acca" : bet.kind === "Accumulator" ? "NFL acca"
      : /bet builder/i.test(bet.kind || "") ? "Bet builder" : bet.kind || "Bet";
    return { title, fold: /accumulator/i.test(bet.kind) ? `${rows.length}-fold` : plural(rows.length, "leg"), uniform: false };
  }

  // Every leg is on the same match (a bet builder): the score is shown once.
  // A football leg that can't be followed names its match at the start of its label.
  function oneMatch(rows) {
    const key = l => l.game || (l.home ? `${l.date}|${l.home}|${l.away}` : ""), first = (rows.find(r => key(r.leg)) || {}).leg;
    return rows.length > 1 && !!first && rows.every(({ leg }) => key(leg) === key(first)
      || (leg.type === "other" && !key(leg) && !!first.home && (leg.label || "").startsWith(`${first.home} v ${first.away} · `)));
  }

  // What a row is called in a sentence.
  function rowName(r) {
    const leg = r.leg;
    if (STAT_LEGS.has(leg.type)) return leg.player || (leg.type === "both_carded" ? "the cards" : `the ${statSpec(leg).label}s`);
    if (leg.sport === "soccer") {
      if (leg.type === "result" || leg.type === "result_goals") return leg.pick === "home" ? leg.home : leg.pick === "away" ? leg.away : `${leg.home} v ${leg.away}`;
      return `${leg.home} v ${leg.away}`;
    }
    return leg.player || leg.team || (leg.game || "").replace("@", " @ ") || leg.label || "a leg";
  }
  function nameList(rows, most = 2) {
    if (rows.length > most) return `${rows.length} legs`;
    return rows.map(rowName).join(" and ");
  }

  // The line beside the count: what stands between the bet and winning.
  // clock(timestamp) -> "15:00".
  function betSay(rows, clock) {
    const count = betCount(rows), bits = [];
    const open = rows.filter(r => !SETTLED.has(r.status));
    const short = open.filter(r => inPlay(r) && r.status !== "unknown" && !rowNeed(r).ok);
    const early = open.some(r => inPlay(r) && r.match && (r.match.period < 2 || r.match.name === "STATUS_HALFTIME"));
    if (early && rows.every(r => BY_HALF.has(r.leg.type))) {
      bits.push(`${rows.filter(r => r.status !== "void" && firstHalfDone(r)).length} of ${count.of} through the 1st half`);
    } else if (short.length && short.every(r => r.leg.type === "goals" && rowNeed(r).want)) {
      const by = {};
      for (const r of short) { const n = rowNeed(r).want - r.value; by[n] = (by[n] || 0) + 1; }
      const words = ["", "one", "two", "three", "four", "five"];
      bits.push(Object.keys(by).sort((a, b) => a - b).map((n, i) =>
        `${by[n]} need${by[n] === 1 ? "s" : ""} ${words[n] || n}${i ? "" : n === "1" ? " goal" : " goals"}`).join(", "));
    } else if (short.length) bits.push(short.length <= 2 ? `Waiting on ${nameList(short)}` : `${short.length} still need something`);
    const later = open.filter(r => r.status === "pending");
    const times = later.map(r => (r.match || r.game || {}).kickoff).filter(Boolean).sort((a, b) => a - b);
    if (later.length) {
      bits.push(!times.length ? `${later.length} not started`
        : times[0] === times[times.length - 1] ? `${later.length} at ${clock(times[0])}` : `${later.length} to start, next ${clock(times[0])}`);
    }
    const lost = groupRows(open).unknown, late = lost.filter(r => r.late).length;   // late: its scores haven't come yet
    if (late) bits.push(`${late} still loading`);
    if (lost.length > late) bits.push(`${lost.length - late} to check yourself`);
    const togo = count.of - count.won;
    return { head: count.course ? (count.n === count.of ? "all on course" : "on course") : togo ? `${togo} to go` : "landed", detail: bits.slice(0, 2).join(", ") };
  }

  // Rows by where they stand: in play (short of the line first), can't be
  // followed, not started (by kick-off), lost, won, void. Slip order within each.
  function groupRows(rows) {
    const g = { play: [], unknown: [], later: [], lost: [], won: [], void: [] };
    for (const r of rows) {
      g[SETTLED.has(r.status) ? r.status : r.status === "pending" ? "later" : inPlay(r) && r.leg.type !== "other" ? "play" : "unknown"].push(r);
    }
    g.play.sort((a, b) => rowNeed(a).ok - rowNeed(b).ok);
    const at = r => (r.match || r.game || {}).kickoff || Infinity;
    g.later.sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
    return g;
  }

  // The bet he's pinned comes first; the rest keep their order.
  const pinFirst = (results, id) => results.filter(r => r.bet.id === id).concat(results.filter(r => r.bet.id !== id));

  const api = { STATS, followed, nameKey, parseScoreboard, parseBoxscore, findPlayer, squadPlayer, parseSquad, statValue, touchdowns,
    evaluateLeg, evaluateBet,
    GOALS_LEAGUES, RELAY_LEAGUES, RELAY_SLUGS, SEARCH_LEAGUES, TWINS, parseRelay, fresher, clubScore, parseSoccerBoard, matchOdds, findMatch, soccerHalves, soccerLegNeedsSummary,
    evaluateSoccerLeg, soccerStats, soccerLegNeedsStats, goalsPageBets,
    betRows, rowNeed, rowProgress, betCount, betName, betSay, oneMatch, rowName, nameList, groupRows, inPlay, pinFirst, MARKET };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.TrackerCore = api;
})(typeof window !== "undefined" ? window : globalThis);
