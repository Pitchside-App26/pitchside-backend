// SpreadEx's over 1.5 goals prices, and the codes that put them on a bet slip.
//
//   POST ?prices=1  { do: "games", league: "Championship" }
//                   -> { games: [ { id, home, away, start } ] }   start: milliseconds
//   POST ?prices=1  { do: "over15", id: 11662870 }
//                   -> { id, code, price: "2/5", open: true }     code null: not priced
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
        const { main } = await kept(ctx, `page-${ask.id}`, MENU_SECONDS, async () => {
          const groups = ((await model(`pricing-page.fo:${ask.id}`)).model || {}).panelSubGroups || [];
          return { main: (groups.find(g => g.name === "Main") || groups[0] || {}).id || null };
        });
        return { id: ask.id, ...(main ? over15(await model(`pricing-page.fo.group-panels:${main}`)) : { code: null }) };
      }));
    }
    return reply({ error: "unknown request" }, 400);
  } catch (e) {
    return reply({ error: /^SpreadEx/.test(e.message) ? e.message : "Couldn't reach SpreadEx.", why: "spreadex" }, 502);
  }
}
