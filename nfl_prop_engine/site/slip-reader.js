/* Turns Claude's reading of a slip into a bet the tracker can follow. No page
   and no network in here, so all of it is tested (tests/slip-reader.test.cjs).

   The GitHub upload does the same job in Python (bet_slips.py for tidying the
   reading, tracker_bets.py for the tracker's legs). tests/slip_cases.json holds
   what the Python makes of a set of slips, and this has to agree with it. */
(function (root) {
  "use strict";

  // Every market the reader knows. who: whose bet it is (a player, a side, or
  // the match). how: "yes" (it happens), "count" (N or more) or "line" (over or
  // under). stat: the tracker's name for it.
  const MARKETS = {
    match_goals: { sport: "football", label: "Match goals", how: "line" },
    match_result: { sport: "football", label: "Match result", who: "side", how: "win" },
    result_and_goals: { sport: "football", label: "Result and match goals", who: "side", how: "line" },
    btts: { sport: "football", label: "Both teams to score", how: "yesno" },
    goal_both_halves: { sport: "football", label: "Goal in both halves", how: "yes" },
    goal_corners_each_half: { sport: "football", label: "Goal and corners each half", how: "corners" },
    match_corners: { sport: "football", label: "Match corners", how: "line" },
    match_cards: { sport: "football", label: "Match cards", how: "line" },
    both_teams_carded: { sport: "football", label: "Both teams to be carded", how: "yes" },
    footballer_to_score: { sport: "football", label: "Player to score", who: "player", how: "count", stat: "scorer" },
    footballer_score_or_assist: { sport: "football", label: "Player to score or assist", who: "player", how: "count", stat: "score_assist" },
    footballer_to_assist: { sport: "football", label: "Player to assist", who: "player", how: "count", stat: "assist" },
    footballer_shots: { sport: "football", label: "Player shots", who: "player", how: "count", stat: "shots" },
    footballer_shots_on_target: { sport: "football", label: "Player shots on target", who: "player", how: "count", stat: "sot" },
    footballer_fouls_committed: { sport: "football", label: "Player fouls committed", who: "player", how: "count", stat: "fouls" },
    footballer_fouls_won: { sport: "football", label: "Player fouls won", who: "player", how: "count", stat: "fouled" },
    footballer_carded: { sport: "football", label: "Player to be carded", who: "player", how: "yes", stat: "carded" },
    player_anytime_td: { sport: "nfl", label: "Anytime touchdown", who: "player", how: "yes" },
    player_pass_yds: { sport: "nfl", label: "Passing yards", who: "player", how: "line", stat: "passingYards" },
    player_pass_tds: { sport: "nfl", label: "Passing touchdowns", who: "player", how: "line", stat: "passingTouchdowns" },
    player_pass_completions: { sport: "nfl", label: "Completions", who: "player", how: "line", stat: "completions" },
    player_pass_attempts: { sport: "nfl", label: "Passing attempts", who: "player", how: "line", stat: "passingAttempts" },
    player_pass_interceptions: { sport: "nfl", label: "Interceptions thrown", who: "player", how: "line", stat: "interceptions" },
    player_rush_yds: { sport: "nfl", label: "Rushing yards", who: "player", how: "line", stat: "rushingYards" },
    player_rush_attempts: { sport: "nfl", label: "Rushing attempts", who: "player", how: "line", stat: "carries" },
    player_reception_yds: { sport: "nfl", label: "Receiving yards", who: "player", how: "line", stat: "receivingYards" },
    player_receptions: { sport: "nfl", label: "Receptions", who: "player", how: "line", stat: "receptions" },
    player_tackles_assists: { sport: "nfl", label: "Tackles and assists", who: "player", how: "line", stat: "tackles" },
    player_sacks: { sport: "nfl", label: "Sacks", who: "player", how: "line", stat: "sacks" },
    moneyline: { sport: "nfl", label: "Team to win", who: "side", how: "win" },
    game_total: { sport: "nfl", label: "Total points", how: "line" },
  };
  const isPlayer = market => (MARKETS[market] || {}).who === "player";
  const isFootballer = market => isPlayer(market) && MARKETS[market].sport === "football";

  // ── The reading, as it arrives ──
  // Claude's answer comes as server-sent events; the reading is the text in them.
  function listener() {
    const heard = { text: "", stop: null, error: null };
    let rest = "";
    heard.push = chunk => {
      const lines = (rest + chunk).split(/\r?\n/);
      rest = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        let e;
        try { e = JSON.parse(line.slice(5)); } catch (err) { continue; }
        if (e.type === "content_block_delta" && e.delta.type === "text_delta") heard.text += e.delta.text;
        else if (e.type === "message_delta" && e.delta.stop_reason) heard.stop = e.delta.stop_reason;
        else if (e.type === "error") heard.error = (e.error && e.error.type) || "error";
      }
    };
    return heard;
  }

  // What can be made of JSON that has only partly arrived: everything up to the
  // last finished value, with the open brackets closed. undefined if that's nothing.
  function partial(text) {
    const open = [];
    let inString = false, before = "", last = "", end = 0, closers = "";   // last: the character before this one, spaces aside
    const mark = i => { end = i; closers = open.slice().reverse().join(""); };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inString) {
        if (c === "\\") i++;
        else if (c === '"') {
          inString = false;
          if (open[open.length - 1] === "]" || before === ":") mark(i + 1);   // not a key, which means nothing alone
        }
      } else if (c === '"') { inString = true; before = last; }
      else if (c === "{" || c === "[") { open.push(c === "{" ? "}" : "]"); mark(i + 1); }
      else if (c === "}" || c === "]") { open.pop(); mark(i + 1); }
      else if (c === ",") mark(i);
      if (!/\s/.test(c)) last = c;
    }
    try { return JSON.parse(text.slice(0, end) + closers); } catch (e) { return undefined; }
  }

  // The words that go to Claude with the screenshots.
  const instruction = today => `Transcribe the placed bet(s) in these screenshots.\n\nThe screenshots were uploaded on ${today}.`;

  // ── Tidying the reading (bet_slips.normalize) ──
  // Odds as shown (fractional, decimal or American) as a decimal; null if they can't be read.
  function decimalOdds(raw) {
    const s = String(raw ?? "").trim();
    let value;
    if (/^[+-]\d+(\.\d+)?$/.test(s)) { const n = Number(s); value = n > 0 ? 1 + n / 100 : n < 0 ? 1 - 100 / n : NaN; }
    else if (/^(evens?|evs)$/i.test(s)) value = 2;
    else if (/^\d+(\.\d+)?\s*\/\s*\d+(\.\d+)?$/.test(s)) { const [a, b] = s.split("/").map(Number); value = b ? a / b + 1 : NaN; }
    else if (/^\d+(\.\d+)?$/.test(s)) value = Number(s);
    return value > 1 ? Math.round(value * 1e4) / 1e4 : null;
  }
  const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || "");
  const str = v => (typeof v === "string" ? v.trim() : "");

  // The reading as slips to check. Stakes stay apart from the rest (stake, ret),
  // because everything else is saved where anyone can read it.
  function tidy(parsed, today) {
    return ((parsed || {}).slips || []).map(slip => {
      const football = slip.sport === "football";
      return {
        sport: football ? "football" : "nfl", bet_type: slip.bet_type || "other", bookmaker: str(slip.bookmaker) || null,
        total_odds_text: str(slip.total_odds) || null, total_odds_decimal: decimalOdds(slip.total_odds),
        stake: slip.stake_gbp > 0 ? slip.stake_gbp : null, ret: slip.potential_returns_gbp > 0 ? slip.potential_returns_gbp : null,
        legs: (slip.legs || []).filter(l => l && l.market).map(l => {
          const player = football && !isFootballer(l.market) && l.market !== "other" ? "" : str(l.player), dated = football && isDate(l.match_date);
          return {
            player, player_raw: player, sub_on: football && !!l.sub_on && !!player, team: str(l.team) || null, game: str(l.event) || null,
            competition: str(l.competition) || null, date: football ? (dated ? l.match_date : today) : null, assumed: football && !dated,
            market: l.market, market_text: str(l.market_text), side: l.side || "other", book_line: Number.isFinite(l.line) ? l.line : null,
            odds_text: str(l.odds) || null, book_price: decimalOdds(l.odds), bet_builder_group: str(l.bet_builder_group) || null,
            question: str(l.question), choices: (l.choices || []).filter(c => c && c.label && c.field),
          };
        }),
      };
    });
  }

  // The slip's own arithmetic, which shows up a misread price. "" if it's fine or can't be checked.
  function oddsProblem(slip) {
    const prices = slip.legs.map(l => l.book_price), total = slip.total_odds_decimal;
    if (slip.bet_type === "accumulator" && total && prices.length && prices.every(Boolean) && !slip.legs.some(l => l.bet_builder_group)) {
      const product = prices.reduce((a, b) => a * b, 1);
      if (Math.abs(product - total) / total > 0.05) return `The legs' odds multiply to ${product.toFixed(2)}, but the slip says ${total.toFixed(2)}. A price or a leg may be misread.`;
    }
    // Bookmakers boost the winnings of longer accas, by up to as much again, and the odds shown leave that out.
    const plain = slip.stake * total, most = slip.bet_type === "accumulator" && slip.legs.length > 2 ? plain + slip.stake * (total - 1) : plain;
    if (slip.stake && slip.ret && total && (plain - slip.ret > 0.02 * slip.ret || slip.ret - most > 0.02 * slip.ret)) return "The stake, odds and return don't add up, so one of them may be misread.";
    return "";
  }

  // ── A leg for the tracker (tracker_bets.football_leg and tracker_leg) ──
  // The competition on the slip -> the tracker's league. Narrower names first.
  const LEAGUES = [
    [/national league north/, "ls:north"], [/national league south/, "ls:south"], [/national league/, "eng.5"],
    [/(scottish|spfl|scotland).*league (one|1)\b/, "ls:sco3"], [/(scottish|spfl|scotland).*league (two|2)\b/, "ls:sco4"],
    [/(scottish|spfl|scotland).*championship/, "sco.2"], [/(scottish|spfl|scotland).*premiership|^premiership$/, "sco.1"],
    [/champions league/, "uefa.champions"], [/conference league/, "uefa.europa.conf"], [/europa league/, "uefa.europa"],
    [/fa cup/, "eng.fa"], [/(efl|carabao|league) cup/, "eng.league_cup"], [/premier league/, "eng.1"], [/championship/, "eng.2"],
    [/league (one|1)\b/, "eng.3"], [/league (two|2)\b/, "eng.4"],
  ];
  const RELAY_FOR = { "eng.1": "ls:eng1", "eng.2": "ls:eng2", "eng.3": "ls:eng3", "eng.4": "ls:eng4", "sco.1": "ls:sco1", "sco.2": "ls:sco2" };
  function leagueOf(competition) {
    const s = String(competition || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
    return (LEAGUES.find(([pattern]) => pattern.test(s)) || [])[1] || null;
  }

  // Python's difflib ratio: twice the matching letters over the total length.
  function matching(a, b) {
    let best = 0, ai = 0, bi = 0, row = [];
    for (let i = 0; i < a.length; i++) {
      const next = [];
      for (let j = 0; j < b.length; j++) if (a[i] === b[j]) {
        const n = next[j] = (row[j - 1] || 0) + 1;
        if (n > best) { best = n; ai = i - n + 1; bi = j - n + 1; }
      }
      row = next;
    }
    return best ? best + matching(a.slice(0, ai), b.slice(0, bi)) + matching(a.slice(ai + best), b.slice(bi + best)) : 0;
  }
  function sameClub(a, b) {
    a = a.toLowerCase().trim(); b = b.toLowerCase().trim();
    if (a && (a.includes(b) || b.includes(a))) return 1;
    return a.length + b.length ? 2 * matching(a, b) / (a.length + b.length) : 1;
  }
  function pickOf(team, home, away) {
    team = String(team || "").trim();
    if (!team) return null;
    if (team.toLowerCase() === "draw") return "draw";
    const h = sameClub(team, home), a = sameClub(team, away);
    return Math.max(h, a) >= 0.6 && h !== a ? (h > a ? "home" : "away") : null;
  }
  // "Man Utd v Nottm Forest" -> ["Man Utd", "Nottm Forest"], or null.
  function clubs(game) {
    const m = /^(.*?)\s+(?:v|vs\.?|-)\s+(.*)$/i.exec(String(game || "").trim());
    return m && m[1].trim() && m[2].trim() ? [m[1].trim(), m[2].trim()] : null;
  }

  function footballLegs(leg) {
    const teams = clubs(leg.game), { market, side, team } = leg, line = leg.book_line, sided = (side === "over" || side === "under") && line !== null;
    const other = note => [{ type: "other", label: [str(leg.game), leg.player, leg.market_text].filter(Boolean).join(" · "), note }];
    if (!teams) return other("match not clear on the slip");
    const [home, away] = teams, league = leagueOf(leg.competition);
    const base = { sport: "soccer", date: (leg.date || "").replace(/-/g, ""), home, away, ...(league ? { league } : {}) };
    // The leg's own price, for working out its chance when nothing better is known.
    const priced = leg.book_price > 1 && !leg.bet_builder_group ? { ...base, price: leg.book_price } : base;
    if (market === "match_goals" && sided) return [{ ...priced, type: "goals", side, line }];
    if (market === "btts" && (side === "yes" || side === "no")) return [{ ...priced, type: "btts", side }];
    if (market === "goal_both_halves" && side === "yes") return [{ ...priced, type: "gibh" }];
    if (market === "goal_corners_each_half" && side === "yes" && line !== null) {
      // Corners in each half come from the relay: use its name for the league, or let the tracker search it.
      const { league: named, ...rest } = base, relay = named && (named.startsWith("ls:") ? named : RELAY_FOR[named]);
      return [1, 2].map(half => ({ ...rest, ...(relay ? { league: relay } : {}), type: "half_spec", half, goals: 1, corners: Math.round(line) }));
    }
    if (isFootballer(market) && leg.player && (side === "yes" || sided)) {
      return [{ ...base, type: "player_stat", player: leg.player, stat: MARKETS[market].stat, side: side === "yes" ? "over" : side,
        line: side === "yes" ? 0.5 : line, ...(leg.sub_on ? { sub: true } : {}) }];
    }
    if (market === "both_teams_carded" && side === "yes") return [{ ...base, type: "both_carded" }];
    if ((market === "match_corners" || market === "match_cards") && sided) return [{ ...base, type: "match_stat", stat: market.split("_")[1], side, line }];
    const pick = pickOf(team, home, away);
    if (market === "match_result" && pick) return [{ ...priced, type: "result", pick }];
    if (market === "result_and_goals" && pick && sided) return [{ ...priced, type: "result_goals", pick, side, line }];
    return other("can't be followed live");
  }

  // Full team names, as bookmakers write them -> ESPN's abbreviations.
  const NFL = { "Arizona Cardinals": "ARI", "Atlanta Falcons": "ATL", "Baltimore Ravens": "BAL", "Buffalo Bills": "BUF", "Carolina Panthers": "CAR",
    "Chicago Bears": "CHI", "Cincinnati Bengals": "CIN", "Cleveland Browns": "CLE", "Dallas Cowboys": "DAL", "Denver Broncos": "DEN", "Detroit Lions": "DET",
    "Green Bay Packers": "GB", "Houston Texans": "HOU", "Indianapolis Colts": "IND", "Jacksonville Jaguars": "JAX", "Kansas City Chiefs": "KC",
    "Las Vegas Raiders": "LV", "Los Angeles Chargers": "LAC", "Los Angeles Rams": "LAR", "Miami Dolphins": "MIA", "Minnesota Vikings": "MIN",
    "New England Patriots": "NE", "New Orleans Saints": "NO", "New York Giants": "NYG", "New York Jets": "NYJ", "Philadelphia Eagles": "PHI",
    "Pittsburgh Steelers": "PIT", "San Francisco 49ers": "SF", "Seattle Seahawks": "SEA", "Tampa Bay Buccaneers": "TB", "Tennessee Titans": "TEN",
    "Washington Commanders": "WSH" };
  const NFL_NAMES = Object.entries(NFL).flatMap(([full, abbr]) => [[full, abbr], [full.split(" ").pop(), abbr]])
    .sort((a, b) => b[0].length - a[0].length).map(([name, abbr]) => [new RegExp(`\\b${name}\\b`, "i"), abbr]);
  const NFL_ABBR = new Set(Object.values(NFL));
  // Teams named in some text, in order: full names, nicknames, or a tracker game ("SF@DAL").
  function nflTeams(text) {
    let rest = String(text || "");
    const short = /^([A-Z]{2,3})@([A-Z]{2,3})$/.exec(rest);
    if (short && NFL_ABBR.has(short[1]) && NFL_ABBR.has(short[2])) return [short[1], short[2]];
    const found = [];
    for (const [pattern, abbr] of NFL_NAMES) {
      const m = pattern.exec(rest);
      if (!m || found.some(f => f[1] === abbr)) continue;
      found.push([m.index, abbr]);
      rest = rest.slice(0, m.index) + " ".repeat(m[0].length) + rest.slice(m.index + m[0].length);
    }
    return found.sort((a, b) => a[0] - b[0]).map(f => f[1]);
  }
  // games: ["SF@DAL", ...], the likeliest first. The leg's game, or null.
  function nflGame(leg, games) {
    const named = nflTeams(leg.game);
    // Both teams named: it's that game or none. Either team's next game would be a different bet.
    if (named.length > 1) return games.find(g => named.slice(0, 2).every(t => g.split("@").includes(t))) || null;
    for (const team of [...named, ...nflTeams(leg.team)]) {
      const game = games.find(g => g.split("@").includes(team));
      if (game) return game;
    }
    return null;
  }
  function nflLegs(leg, games) {
    const game = nflGame(leg, games), { market, side, player } = leg, line = leg.book_line, sided = (side === "over" || side === "under") && line !== null;
    const label = [player || leg.team, leg.market_text].filter(Boolean).join(" ").trim(), backed = nflTeams(leg.team);
    if (!game) return [{ type: "other", label, note: "game not found" }];
    if (isPlayer(market) && MARKETS[market].stat && sided) return [{ type: "player", game, player, stat: MARKETS[market].stat, side, line }];
    if (market === "player_anytime_td" && side === "yes" && player) return [{ type: "anytime_td", game, player }];
    if (market === "game_total" && sided) return [{ type: "total", game, side, line }];
    if (market === "moneyline" && backed.length) return [{ type: "moneyline", game, team: backed[0] }];
    return [{ type: "other", game, label, note: "can't be followed live" }];
  }
  const legsOf = (leg, sport, games) => (sport === "football" ? footballLegs(leg) : nflLegs(leg, games));

  const KINDS = { single: "Single", accumulator: "Accumulator", bet_builder: "Bet Builder", other: "Bet" };
  // days: { "SF@DAL": "20261220" }, the NFL's games, the likeliest first.
  function trackerBet(slip, days) {
    const football = slip.sport === "football", games = Object.keys(days);
    const legs = slip.legs.flatMap(leg => legsOf(leg, slip.sport, games));
    const dates = new Set(football ? slip.legs.map(l => (l.date || "").replace(/-/g, "")) : legs.map(l => days[l.game]));
    return { book: slip.bookmaker || "Bookmaker", kind: (football ? "Football " : "") + (KINDS[slip.bet_type] || "Bet"),
      odds: slip.total_odds_text || "", dates: [...dates].filter(Boolean).sort(), legs };
  }

  // ── What's saved ──
  const SAVED = ["player", "player_raw", "sub_on", "team", "game", "competition", "date", "market", "market_text", "side", "book_line",
    "odds_text", "book_price", "bet_builder_group"];
  // Leaves out the stake and return, and what only the check screen needs.
  function toSave(slips) {
    return { slips: slips.map(({ sport, bet_type, bookmaker, total_odds_text, total_odds_decimal, legs }) => ({
      sport, bet_type, bookmaker, total_odds_text, total_odds_decimal, legs: legs.map(l => Object.fromEntries(SAVED.map(k => [k, l[k] ?? null]))) })) };
  }

  // ── Checking a leg by hand ──
  // Sets one thing on a leg, from a tapped answer or the edit form.
  function setField(leg, field, value) {
    const v = String(value ?? "").trim();
    if (field === "line") leg.book_line = v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
    else if (field === "odds") { leg.odds_text = v || null; leg.book_price = decimalOdds(v); }
    else if (field === "event") leg.game = v || null;
    else if (field === "match_date") { if (isDate(v)) { leg.date = v; leg.assumed = false; } }
    else if (field === "player") leg.player = leg.player_raw = v;
    else if (field === "team") leg.team = v || null;
    else if (field === "side") leg.side = v.toLowerCase();
    // "1+" on a yes/no market, or yes on a counted one, would leave a leg that can't be followed.
    if (field === "line" && leg.book_line !== null && !["over", "under"].includes(leg.side) && leg.market !== "goal_corners_each_half") leg.side = "over";
  }
  // Does this answer match what the leg says now?
  function isSet(leg, choice) {
    const now = { line: leg.book_line, odds: leg.odds_text, event: leg.game, match_date: leg.date, player: leg.player, team: leg.team, side: leg.side }[choice.field];
    return now !== null && now !== undefined && String(now).toLowerCase() === String(choice.value).trim().toLowerCase();
  }

  // What stops a leg being followed, as a short question or statement; "" if nothing does.
  function gap(leg, sport) {
    const m = MARKETS[leg.market];
    if (!m) return "";                                  // a market the tracker doesn't follow: shown as such, not as a mistake
    if (m.who === "player" && !leg.player) return "Which player is this?";
    if (sport === "football" && !clubs(leg.game)) return "Which match is this?";
    if (m.who === "side" && (sport === "football" ? !pickOf(leg.team, ...clubs(leg.game)) : !nflTeams(leg.team).length)) return "Which team is this on?";
    if (m.how === "corners" && leg.book_line === null) return "How many corners in each half?";
    if (["line", "count"].includes(m.how) && !(m.how === "count" && leg.side === "yes")) {
      if (leg.side !== "over" && leg.side !== "under") return "Is this over or under?";
      if (leg.book_line === null) return "What's the number on this one?";
    }
    // "No" to one of these can't be followed, but it isn't a misreading.
    const count = isFootballer(leg.market) && leg.side === "over" && leg.book_line !== null;
    if (["yes", "yesno", "corners"].includes(m.how) && !["yes", "no"].includes(leg.side) && !count) return "Is this for it to happen, or not to?";
    return "";
  }

  const api = { MARKETS, isPlayer, isFootballer, listener, partial, instruction, decimalOdds, tidy, oddsProblem, leagueOf, sameClub, pickOf, clubs,
    footballLegs, NFL, nflTeams, nflGame, nflLegs, legsOf, trackerBet, toSave, setField, isSet, gap };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SlipReader = api;
})(typeof window !== "undefined" ? window : globalThis);
