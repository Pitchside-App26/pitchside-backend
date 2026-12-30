/* Follows bets: fetches the games they need and judges every leg.

   The app (tracker.html) and the relay's alerts (relay/follow.js) both run this, so
   an alert never says anything the app wouldn't. The relay has its own copy in
   relay/shared/: after changing this or tracker-core.js, run `node relay/copy-shared.mjs`
   (a test checks they match).

   `getJson(url)` fetches, `relay` is the relay's address ("" for none), and `stale()`
   is called when old scores had to stand in for ones that didn't come. */
(function (root) {
  "use strict";
  const ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/nfl";
  const ESPN_SOCCER = "https://site.api.espn.com/apis/site/v2/sports/soccer";
  const isSoccer = leg => leg.sport === "soccer";
  async function inTurn(items, width, fn) {   // at most `width` requests in flight
    const queue = [...items];
    await Promise.all(Array.from({ length: Math.min(width, queue.length) }, async () => {
      while (queue.length) await fn(queue.shift());
    }));
  }

  function create({ T, getJson, relay: RELAY = "", stale = () => {} }) {
    // Each football leg's match, by (league, date); legs without a league are
    // looked for across the usual leagues.
    const soccerBoards = {};  // "slug|date" -> matches, refreshed while live
    const cornerCounts = {};  // relay match id -> [[home, away] 1st half, [home, away] 2nd half]
    const matchStats = {};    // ESPN match id -> player and team stats (T.soccerStats)
    const relayCalls = {};    // date -> this round's single relay request
    const scoresSeen = {};    // ESPN match id -> the scores LiveScore has had for it
    const clocks = {};        // relay match id -> its clock when last seen, to tell which are running
    function relayDay(date) {
      if (!relayCalls[date]) {
        relayCalls[date] = getJson(`${RELAY}?date=${date}`);
        setTimeout(() => { delete relayCalls[date]; }, 5000);
      }
      return relayCalls[date];
    }
    // A slip that doesn't name the league: look everywhere the tracker follows.
    // Where to look for a leg whose slip doesn't name the league, in stages: the
    // core leagues and the relay first, the other leagues only for legs still
    // unmatched, ESPN's all-leagues board last. Asking for ~40 boards per date at
    // once got requests throttled and lost, so most legs showed "not found" (18 Dec).
    const CORE = ["eng.1", "eng.2", "eng.3", "eng.4", "eng.5", "sco.1", "sco.2"];
    function searchStages(leg) {
      if (leg.league) return [[leg.league]];
      if ((leg.type === "half_spec" || leg.type === "corners_half") && RELAY) return [T.RELAY_SLUGS];
      const relay = RELAY ? Object.values(T.RELAY_LEAGUES) : [];
      return [[...CORE, ...relay], T.SEARCH_LEAGUES.filter(s => !CORE.includes(s) && s !== "all"), ["all"]];
    }
    const searchIn = leg => searchStages(leg).flat();
    const emptyAt = {};  // "slug|date" -> when a fetch last came back with no matches
    async function loadBoard(key) {
      const old = soccerBoards[key];
      if (old && old.length && old.every(m => m.state === "post")) return;  // all finished
      if (old && !old.length && Date.now() - (emptyAt[key] || 0) < 5 * 60e3) return;  // no games: recheck every 5 min
      const [slug, date] = key.split("|");
      try {
        let board;
        if (slug.startsWith("ls:")) {
          // One relay request per date covers all its leagues.
          board = T.parseRelay(await relayDay(date), Date.now(), clocks).filter(m => m.slug === slug);
        } else {
          const twin = RELAY && T.TWINS[slug];
          const [espn, live] = await Promise.all([getJson(`${ESPN_SOCCER}/${slug}/scoreboard?dates=${date}`),
            twin ? relayDay(date).catch(() => null) : null]);   // without LiveScore, ESPN's will do
          board = T.fresher(T.parseSoccerBoard(espn, slug), T.parseRelay(live, Date.now(), clocks).filter(m => m.slug === twin), scoresSeen);
        }
        soccerBoards[key] = board;
        if (!board.length) emptyAt[key] = Date.now();
      } catch (e) {   // retried next round, not taken as "no games"
        if (old && old.length) stale();   // still showing the last scores
      }
    }
    function matchOf(leg) {
      for (const slug of searchIn(leg)) {
        const m = T.findMatch(soccerBoards[`${slug}|${leg.date}`] || [], leg.home, leg.away);
        if (m) return m;
      }
      return null;
    }
    // One of its leagues never answered, so "not found" would be a guess: it's asked again shortly.
    const unasked = leg => searchIn(leg).some(slug => !soccerBoards[`${slug}|${leg.date}`]);
    const searched = leg => searchIn(leg).some(slug => soccerBoards[`${slug}|${leg.date}`]);
    async function loadMatches(legs, stages = [0, 1, 2]) {
      for (const stage of stages) {
        const wanted = new Set();
        for (const leg of legs) {
          const slugs = searchStages(leg)[stage], found = matchOf(leg);
          if (!slugs || (stage > 0 && found)) continue;
          // Once every first-choice league has been looked through, only the one with the match is asked for again.
          const known = found && slugs.every(slug => soccerBoards[`${slug}|${leg.date}`]);
          for (const slug of known ? [found.slug] : slugs) wanted.add(`${slug}|${leg.date}`);
        }
        await inTurn([...wanted], 6, loadBoard);
      }
    }
    async function soccerResults(active) {
      const legs = active.flatMap(b => b.legs.filter(isSoccer));
      await loadMatches(legs);
      const halves = {};
      await Promise.all(legs.map(async leg => {
        const m = matchOf(leg);
        if (!T.soccerLegNeedsSummary(leg, m) || halves[m.id] || m.halves) return;
        try { halves[m.id] = T.soccerHalves(await getJson(`${ESPN_SOCCER}/${m.slug}/summary?event=${m.id}`)); }
        catch (e) { /* leg shows "half scores loading" */ }
      }));
      // Corners in each half: LiveScore's per-match statistics, through the relay (relay matches only).
      await Promise.all(legs.filter(l => l.type === "corners_half" || l.type === "half_spec").map(async leg => {
        const m = matchOf(leg);
        if (!m || m.state === "pre" || !m.id.startsWith("ls-") || !RELAY) return;
        if (m.final && cornerCounts[m.id]) return;   // finished: keep the last count
        try { cornerCounts[m.id] = (await getJson(`${RELAY}?stats=${m.id.slice(3)}`)).corners || cornerCounts[m.id]; }
        catch (e) { /* leg shows "corner count loading" */ }
      }));
      // Player and team stats, for bet builders.
      const stats = {};
      await Promise.all(legs.map(async leg => {
        const m = matchOf(leg);
        if (!T.soccerLegNeedsStats(leg, m) || stats[m.id]) return;
        stats[m.id] = matchStats[m.id] || {};
        if (m.final && matchStats[m.id] && matchStats[m.id].final) return;   // finished: keep the last figures
        try { matchStats[m.id] = { ...T.soccerStats(await getJson(`${ESPN_SOCCER}/${m.slug}/summary?event=${m.id}`)), final: m.final }; }
        catch (e) { /* the last figures stay up, or "stats loading" */ }
      }));
      const live = Object.values(soccerBoards).some(ms => ms.some(m => m.state === "in"));
      return { live, evaluate: leg => { const m = matchOf(leg);
        if (!m && unasked(leg)) return { status: "unknown", late: true, note: "Not loaded yet" };
        return T.evaluateSoccerLeg(leg, m, m && (m.halves || halves[m.id]), m && cornerCounts[m.id], m && matchStats[m.id]); } };
    }

    const nflBoards = {};   // date -> its games, kept for when a request fails
    const boxes = {};       // game id -> its box score, likewise
    const checked = {};     // date or game id -> when it was last asked for with everything in it finished
    const settled = key => Date.now() - (checked[key] || 0) < 5 * 60e3;   // no need to ask again yet
    // Every given bet with its legs settled as far as they can be.
    async function evaluate(active, overtaken) {
      const nflBets = active.filter(b => b.legs.some(l => !isSoccer(l) && l.type !== "other"));
      const dates = [...new Set(nflBets.flatMap(b => b.dates || (b.date ? [b.date] : [])))];
      await Promise.all(dates.map(async d => {
        if (settled(d)) return;
        try {
          nflBoards[d] = T.parseScoreboard(await getJson(`${ESPN}/scoreboard?dates=${d}`));
          if (Object.values(nflBoards[d]).every(g => g.state === "post")) checked[d] = Date.now();
        }
        catch (e) { stale(); }   // the other bets are still shown, with a warning
      }));
      const games = Object.assign({}, ...dates.map(d => nflBoards[d] || {}));

      // Box scores only for games a player leg needs, once they've started.
      const needed = new Set();
      for (const b of nflBets) for (const leg of b.legs) {
        const g = games[leg.game];
        if (g && g.state !== "pre" && (leg.type === "player" || leg.type === "anytime_td")) needed.add(g.id);
      }
      const over = new Set(Object.values(games).filter(g => g.state === "post").map(g => g.id));
      await Promise.all([...needed].map(async id => {
        if (settled(id)) return;
        try {
          boxes[id] = T.parseBoxscore(await getJson(`${ESPN}/summary?event=${id}`));
          if (over.has(id)) checked[id] = Date.now();
        } catch (e) { /* the last figures stay up, or "box score not loaded yet" */ }
      }));

      const soccer = await soccerResults(active);
      if (overtaken()) return null;
      return { live: Object.values(games).some(g => g.state === "in") || soccer.live, results: active.map(b => {
        const result = T.evaluateBet(b, games, boxes, soccer.evaluate);
        const rows = T.betRows(result.legs);
        return { ...result, rows, name: T.betName(b, rows), solo: T.oneMatch(rows) };
      }) };
    }

    return { evaluate, loadMatches, matchOf, searched, hasNfl: date => !!nflBoards[date] };
  }

  root.Scores = { create, inTurn, ESPN, ESPN_SOCCER };
})(typeof window !== "undefined" ? window : globalThis);
