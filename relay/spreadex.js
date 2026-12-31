// SpreadEx's prices for the goals page, and the codes that put them on a bet slip.
//
//   POST ?prices=1  { do: "games", league: "Championship" }
//                   -> { games: [ { id, home, away, start } ] }   start: milliseconds
//   POST ?prices=1  { do: "over15", id: 11662870 }
//                   -> { id, code, price: "2/5", open: true }     code null: not priced
//   POST ?prices=1  { do: "bets", id: 11662870 }      for the Build a bet tab
//                   -> { id, bets: { H: [code, "4/6", 1], D: ..., "O2.5": ... } }
//                      H D A result, O/U goals, BY/BN both teams to score; 1: open, 0: suspended
//   POST ?prices=1  { do: "corners", id: 11662870 }   -> the same, C9.5 over and c9.5 under
//   GET  ?prices=1  -> { ok, leagues }   does SpreadEx answer? Never a price.
//
// The POSTs need Dan's passcode: SpreadEx's terms don't let its prices be
// passed on to anyone else, so they must never reach the public page or repo.
//
// SpreadEx's own mobile site fills its slip from a link:
//   https://www.spreadex.com/sports/mobile/homepage?sel=<code>,<code>,...
// (it clears the slip first and takes 20 picks at most). Nothing here logs in,
// sets a stake or places a bet. One game per request, because a game's page is
// about 240 KB and the free plan allows 10 ms of work at a time.

const MODEL = "https://www.spreadex.com/sports/mobile/model/api/SubscribeModel?modelRef=m1.s.m2.";
const LIVE = 210002;              // SpreadEx's word for a price you can bet on now
const MENU_SECONDS = 6 * 3600, GAMES_SECONDS = 300, PRICE_SECONDS = 30;

// The goals report's league names -> SpreadEx's. A league with nothing priced isn't on its menu.
export const LEAGUES = {
  "Premier League": /^Premier League$/, "Championship": /^Championship$/,
  "League One": /^League (1|One)$/, "League Two": /^League (2|Two)$/,
  "National League": /^National League$/, "National League North": /^National League North$/, "National League South": /^National League South$/,
  "Scottish Premiership": /^Scotland - Premiership$/, "Scottish Championship": /^Scotland - Championship$/,
  "Scottish League One": /^Scotland - League (1|One)$/, "Scottish League Two": /^Scotland - League (2|Two)$/,
  // European ones, for Build. Seen on 30 Dec 2026: the top divisions of Germany, Spain, Italy, France and Portugal.
  // The rest weren't on the menu that day, so those allow for the likely spellings.
  "Bundesliga": /^Germany - Bundesliga( 1)?$/, "Bundesliga 2": /^Germany - (2\. ?Bundesliga|Bundesliga (2|II))$/,
  "La Liga": /^Spain - La ?Liga( 1)?$/, "La Liga 2": /^Spain - (La ?Liga (2|II)|Segunda( Divisi[oó]n)?)$/,
  "Serie A": /^Italy - Serie A$/, "Serie B": /^Italy - Serie B$/, "Ligue 1": /^France - Ligue 1$/, "Ligue 2": /^France - Ligue 2$/,
  "Eredivisie": /^(Netherlands|Holland) - Eredivisie$/, "Primeira Liga": /^Portugal - (Primeira Liga|Liga Portugal( 1)?)$/,
  "Belgian Pro League": /^Belgium - ((Jupiler )?Pro League|(First )?Division (1 )?A)$/,
  "Turkish Super Lig": /^Turkey - S[uü]per (Lig|Liga|League)( 1)?$/, "Greek Super League": /^Greece - Super League( 1)?$/,
  // Cups, also for Build. The Scottish Cup hasn't been on the menu yet, so its name is a guess.
  "FA Cup": /^(England - )?FA Cup$/, "EFL Cup": /^(England - )?(EFL|League|Carabao) Cup$/, "Scottish Cup": /^Scotland - (Scottish |FA )?Cup$|^Scottish (FA )?Cup$/,
  "Champions League": /^UEFA - Champions League$/, "Europa League": /^UEFA - Europa League$/, "Conference League": /^UEFA - (Europa )?Conference League$/,
};

export function menuIds(json) {
  const items = ((json || {}).model || {}).items || [], ids = {};
  for (const [league, name] of Object.entries(LEAGUES)) {
    const found = items.find(i => name.test(i.name || ""));
    if (found) ids[league] = found.menuId;
  }
  return ids;
}

export function pickGames(json) {
  const out = [];
  for (const g of ((json || {}).model || {}).panelItems || []) {
    const sides = String(g.name || "").split(" v ");
    if (sides.length === 2 && g.pricingPageId && g.startTimeMs && !g.isGroupOrOutright) {
      out.push({ id: g.pricingPageId, home: sides[0].trim(), away: sides[1].trim(), start: g.startTimeMs });
    }
  }
  return out;
}

// The panel lists "1.5 Goals" (the over) and then its under, which has no name.
export function over15(json) {
  const panel = (((json || {}).model || {}).panels || []).find(p => p.name === "Total Goals - Over/Under");
  const over = (((panel || {}).model || {}).selections || []).map(s => s.selection || {}).filter(s => s.name === "1.5 Goals");
  if (over.length !== 1 || !(over[0].numerator > 0) || !(over[0].denominator > 0)) return { code: null };
  return { code: over[0].id, price: `${over[0].numerator}/${over[0].denominator}`, open: over[0].status === LIVE };
}

// Every bet Build a bet uses, with the other side of each: both are needed to
// take the bookmaker's margin off. Sides of the result come in order, as their
// names are cut short ("Bla'burn").
export function bets(json) {
  const out = {};
  const listed = name => {
    const panel = (((json || {}).model || {}).panels || []).find(p => p.name === name);
    return (((panel || {}).model || {}).selections || []).map(s => s.selection || {});
  };
  const put = (key, s) => { if (s && s.id && s.numerator > 0 && s.denominator > 0) out[key] = [s.id, `${s.numerator}/${s.denominator}`, s.status === LIVE ? 1 : 0]; };
  const result = listed("Match Result");
  if (result.length === 3 && result[1].name === "Draw") ["H", "D", "A"].forEach((k, i) => put(k, result[i]));
  for (const s of listed("Both Teams To Score")) { if (s.name === "Yes") put("BY", s); if (s.name === "No") put("BN", s); }
  const lines = (name, what, over, under) => {
    for (const s of listed(name)) {
      const m = /^(Under )?(\d+\.5) (\w+)$/.exec(s.name || "");
      if (m && m[3] === what) put((m[1] ? under : over) + m[2], s);
    }
  };
  lines("Total Goals - Over/Under", "Goals", "O", "U");
  lines("Total Corners - Over/Under", "Corners", "C", "c");
  return out;
}

async function model(ref) {
  const r = await fetch(MODEL + ref, { method: "POST", body: "{}", signal: AbortSignal.timeout(9000),
    headers: { "content-type": "application/json", "accept": "application/json", "user-agent": "Mozilla/5.0 (pitchside bet tracker relay)" } });
  if (!r.ok) throw new Error(`SpreadEx answered ${r.status}`);
  return r.json();
}

// What `make` returns, kept for `seconds`.
async function kept(ctx, name, seconds, make) {
  const key = new Request(`https://relay.cache/spreadex/${name}`);
  const had = await (await caches.default.match(key))?.json?.();
  if (had) return had;
  const fresh = await make();
  ctx.waitUntil(caches.default.put(key, new Response(JSON.stringify(fresh), { headers: { "cache-control": `max-age=${seconds}` } })));
  return fresh;
}

const menu = ctx => kept(ctx, "menu", MENU_SECONDS, async () => menuIds(await model("coupon.group.menu.by-event-type:23/1")));

// The tabs on a game's page that hold its bets. Not every league has a Corners one.
const tabs = (ctx, id) => kept(ctx, `tabs-${id}`, MENU_SECONDS, async () => {
  const groups = ((await model(`pricing-page.fo:${id}`)).model || {}).panelSubGroups || [], named = n => (groups.find(g => g.name === n) || {}).id || null;
  return { main: named("Main") || (groups[0] || {}).id || null, corners: named("Corners") };
});

// Answers ?prices. `refuse` is null once the passcode is right, otherwise the refusal to send.
export async function prices(request, ctx, reply, refuse) {
  try {
    if (request.method === "GET") return reply({ ok: true, leagues: Object.keys(await menu(ctx)) });
    const refusal = await refuse();
    if (refusal) return refusal;
    const text = await request.text();
    let ask = null;
    try { ask = text.length < 1000 ? JSON.parse(text) : null; } catch (e) { /* refused below */ }
    if (ask && ask.do === "games" && Object.hasOwn(LEAGUES, ask.league)) {
      const id = (await menu(ctx))[ask.league];
      return reply({ games: id ? await kept(ctx, `games-${id}`, GAMES_SECONDS, async () => pickGames(await model(`coupon.panel:${id}`))) : [] });
    }
    if (ask && ask.do === "over15" && Number.isSafeInteger(ask.id) && ask.id > 0) {
      return reply(await kept(ctx, `over15-${ask.id}`, PRICE_SECONDS, async () => {
        const { main } = await tabs(ctx, ask.id);
        return { id: ask.id, ...(main ? over15(await model(`pricing-page.fo.group-panels:${main}`)) : { code: null }) };
      }));
    }
    if (ask && (ask.do === "bets" || ask.do === "corners") && Number.isSafeInteger(ask.id) && ask.id > 0) {
      return reply(await kept(ctx, `${ask.do}-${ask.id}`, PRICE_SECONDS, async () => {
        const tab = (await tabs(ctx, ask.id))[ask.do === "bets" ? "main" : "corners"];
        return { id: ask.id, bets: tab ? bets(await model(`pricing-page.fo.group-panels:${tab}`)) : {} };
      }));
    }
    return reply({ error: "unknown request" }, 400);
  } catch (e) {
    return reply({ error: /^SpreadEx/.test(e.message) ? e.message : "Couldn't reach SpreadEx.", why: "spreadex" }, 502);
  }
}
