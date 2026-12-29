"""Build a bet: wins, goals, both teams to score and corners for every fixture.

For each bet a fixture gets two chances and a line of form:

- `form`: from the season's results only. Each side's scoring and conceding (or
  corners for and against), pulled towards the league average, then corrected to
  match how often such bets landed in 2019-24. Ranks and explains the bets.
- `market`: from the bookmakers' average prices on football-data.co.uk's fixture
  list, margin removed. None if there's no price (National League North and South).

Tested on 2019-20 to 2026-27: with a game's current price known, form adds
nothing to the chance itself. So the page shows the price's chance and uses form
to choose between bets. Prices more than a few hours old mustn't be used to call
a bet good value: bets that looked 5.5% too generous that way lost 5.6%.

The page's half is nfl_prop_engine/site/builder.js, which fetches SpreadEx's
prices (passcode only) and fills the accumulator.
"""
from __future__ import annotations

import json
import math
from datetime import datetime
from zoneinfo import ZoneInfo

UK = ZoneInfo("Europe/London")
SHRINK = 6              # games' worth of league average in each team's rates
MIN_LEAGUE_GAMES = 40   # before this a league's averages aren't worth using
MOST_GOALS = 11
# Season form -> chance, on the log-odds scale: (intercept, slope), fitted on 2019-24.
FORM_FIT = {"H": (-0.03, 0.84), "A": (-0.17, 0.80), "O2.5": (0.0, 0.45), "O3.5": (-0.52, 0.45), "BY": (0.06, 0.34)}
# Corners: log(expected corners / 10) -> log-odds of more than the line.
CORNER_FIT = {"8.5": (0.656, 1.975), "9.5": (0.155, 1.874), "10.5": (-0.321, 2.185)}
LOW_SCORES = -0.06      # draws and low scores are a little commoner than independent Poissons say


def _sigmoid(x: float) -> float:
    return 1 / (1 + math.exp(-x))


def _logit(p: float) -> float:
    p = min(max(p, 1e-4), 1 - 1e-4)
    return math.log(p / (1 - p))


def tally(results) -> dict:
    """The league's averages and each club's season so far."""
    clubs: dict[str, dict] = {}
    lg = {"n": 0, "gh": 0, "ga": 0, "cn": 0, "ch": 0, "ca": 0}
    for m in results:
        h, a = int(m["fthg"]), int(m["ftag"])
        corners = m.get("hc") is not None and m.get("ac") is not None
        lg["n"] += 1
        lg["gh"] += h
        lg["ga"] += a
        if corners:
            lg["cn"] += 1
            lg["ch"] += m["hc"]
            lg["ca"] += m["ac"]
        for side, own, other in (("home", h, a), ("away", a, h)):
            c = clubs.setdefault(m[side], {"gp": 0, "gf": 0, "ga": 0, "o2.5": 0, "o3.5": 0, "btts": 0, "cgp": 0, "cf": 0,
                                           "cc": 0, "home": [0, 0, 0], "away": [0, 0, 0]})
            c["gp"] += 1
            c["gf"] += own
            c["ga"] += other
            c["o2.5"] += h + a > 2
            c["o3.5"] += h + a > 3
            c["btts"] += h > 0 and a > 0
            c[side][0 if own > other else 1 if own == other else 2] += 1
            if corners:
                c["cgp"] += 1
                c["cf"] += m["hc"] if side == "home" else m["ac"]
                c["cc"] += m["ac"] if side == "home" else m["hc"]
    return {"league": lg, "clubs": clubs}


def _expected(home, away, n, home_avg, away_avg, keys):
    """Expected home and away goals (or corners): attack x defence against the league average."""
    gp, own, against = keys
    mid = (home_avg + away_avg) / 2
    rate = lambda c, k: (c[k] + SHRINK * mid) / ((c[gp] + SHRINK) * mid)  # noqa: E731  (1.0 = average)
    return home_avg * rate(home, own) * rate(away, against), away_avg * rate(away, own) * rate(home, against)


def outcomes(lh: float, la: float, low: float = 0.0) -> dict:
    """Chances of each bet when `lh` and `la` goals are expected."""
    ph = [math.exp(-lh) * lh ** i / math.factorial(i) for i in range(MOST_GOALS)]
    pa = [math.exp(-la) * la ** i / math.factorial(i) for i in range(MOST_GOALS)]
    out = {"H": 0.0, "A": 0.0, "O2.5": 0.0, "O3.5": 0.0, "BY": 0.0}
    for i, x in enumerate(ph):
        for j, y in enumerate(pa):
            p = x * y
            if low and i < 2 and j < 2:
                p *= 1 + low * {(0, 0): -lh * la, (0, 1): lh, (1, 0): la, (1, 1): -1}[(i, j)]
            out["H"] += p * (i > j)
            out["A"] += p * (i < j)
            out["O2.5"] += p * (i + j > 2)
            out["O3.5"] += p * (i + j > 3)
            out["BY"] += p * (i > 0 and j > 0)
    return out


def _with_unders(p: dict) -> dict:
    return {**p, "U2.5": 1 - p["O2.5"], "U3.5": 1 - p["O3.5"]}


def form_chances(t: dict, home: str, away: str, min_games: int) -> dict:
    """{bet: chance} from the season so far; empty when there's too little to go on."""
    lg, h, a = t["league"], t["clubs"].get(home), t["clubs"].get(away)
    out = {}
    if h and a and lg["n"] >= MIN_LEAGUE_GAMES and min(h["gp"], a["gp"]) >= min_games and lg["gh"] and lg["ga"]:
        raw = outcomes(*_expected(h, a, lg["n"], lg["gh"] / lg["n"], lg["ga"] / lg["n"], ("gp", "gf", "ga")))
        out = _with_unders({k: _sigmoid(FORM_FIT[k][0] + FORM_FIT[k][1] * _logit(raw[k])) for k in FORM_FIT})
    if h and a and lg["cn"] >= MIN_LEAGUE_GAMES and min(h["cgp"], a["cgp"]) >= min_games and lg["ch"] and lg["ca"]:
        total = sum(_expected(h, a, lg["cn"], lg["ch"] / lg["cn"], lg["ca"] / lg["cn"], ("cgp", "cf", "cc")))
        out.update({f"C{line}": _sigmoid(b0 + b1 * math.log(total / 10)) for line, (b0, b1) in CORNER_FIT.items()})
    return out


def fair(prices) -> list[float] | None:
    """Chances from decimal prices with the margin off. Longshots carry more of the
    margin than favourites, so the implied chances are raised to a power, not scaled."""
    if not prices or any(p is None or not p > 1 for p in prices):
        return None
    q = [1 / p for p in prices]
    lo, hi = 0.5, 3.0
    for _ in range(50):
        k = (lo + hi) / 2
        lo, hi = (k, hi) if sum(x ** k for x in q) > 1 else (lo, k)
    return [x ** ((lo + hi) / 2) for x in q]


def market_chances(result, goals25) -> dict:
    """{bet: chance} from average prices: (home, draw, away) and (over 2.5, under 2.5).
    Over 3.5 and both teams to score follow from the goals those two imply."""
    r, g = fair(result), fair(goals25)
    if not r or not g:
        return {}
    lo, hi = 0.3, 9.0
    for _ in range(40):  # total goals that give that over 2.5 chance
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if 1 - math.exp(-mid) * (1 + mid + mid * mid / 2) < g[0] else (lo, mid)
    total = (lo + hi) / 2
    lo, hi = 0.03, 0.97
    for _ in range(22):  # the home side's share of them that gives that balance of home and away wins
        mid = (lo + hi) / 2
        o = outcomes(total * mid, total * (1 - mid), LOW_SCORES)
        lo, hi = (mid, hi) if o["H"] / (o["H"] + o["A"]) < r[0] / (r[0] + r[2]) else (lo, mid)
    o = outcomes(total * (lo + hi) / 2, total * (1 - (lo + hi) / 2), LOW_SCORES)
    return _with_unders({"H": r[0], "A": r[2], "O2.5": g[0], "O3.5": o["O3.5"], "BY": o["BY"]})


def reasons(t: dict, home: str, away: str) -> dict:
    """The form behind each kind of bet, in a line."""
    h, a = t["clubs"].get(home), t["clubs"].get(away)
    if not h or not a:
        return {}
    hn, an = sum(h["home"]), sum(a["away"])
    of = lambda k: f"{home} {h[k]} of {h['gp']} games, {away} {a[k]} of {a['gp']}"  # noqa: E731
    un = lambda k: f"{home} {h['gp'] - h[k]} of {h['gp']} games, {away} {a['gp'] - a[k]} of {a['gp']}"  # noqa: E731
    out = {"O2.5": of("o2.5"), "O3.5": of("o3.5"), "U2.5": un("o2.5"), "U3.5": un("o3.5"), "BY": of("btts")}
    if hn and an:
        out["H"] = f"{home} won {h['home'][0]} of {hn} at home, {away} lost {a['away'][2]} of {an} away"
        out["A"] = f"{away} won {a['away'][0]} of {an} away, {home} lost {h['home'][2]} of {hn} at home"
    if h["cgp"] and a["cgp"]:
        avg = lambda c: f"{(c['cf'] + c['cc']) / c['cgp']:.1f}"  # noqa: E731
        out["C"] = f"Corners a game: {home} {avg(h)}, {away} {avg(a)}"
    return out


def chances(t: dict, fixture: dict, min_games: int, trust_form: bool = True) -> dict:
    """Everything the page needs about one fixture's bets. `t` is its league's tally()."""
    r3 = lambda d: {k: round(v, 3) for k, v in d.items()}  # noqa: E731
    return {"form": r3(form_chances(t, fixture["home"], fixture["away"], min_games)) if trust_form else {},
            "market": r3(market_chances(fixture.get("result_prices"), (fixture.get("over25"), fixture.get("under25")))),
            "why": reasons(t, fixture["home"], fixture["away"]) if trust_form else {}}


# ---------------------------------------------------------------- page
CSS = """
#build .set{display:grid;grid-template-columns:1fr 1fr;gap:10px}
#build label{font-size:.78rem;color:var(--muted);display:block}
#build select,#build input{width:100%;min-width:0;border:1px solid var(--line);border-radius:10px;padding:10px;background-color:var(--card);
 color:var(--ink);font:inherit;margin-top:3px}
#build .step{display:flex;align-items:center;gap:6px;margin-top:3px}
#build .step b{flex:1;text-align:center;font-size:1.1rem}
#build .step button{width:44px;height:42px;font-size:1.2rem;padding:0}
#build .types{display:flex;flex-wrap:wrap;gap:6px;margin:3px 0 10px}
#build .wide{width:100%}
#build ol.legs li{align-items:flex-start}
#build .fxn small{white-space:normal}
#build .fxn small.bad{color:var(--bad);font-weight:600}
#build .odds{flex:none;text-align:right;font-variant-numeric:tabular-nums}#build .odds b{display:block;line-height:1.25}
#build .odds small{color:var(--muted);font-size:.75rem}
#build .acts{flex:none;display:flex;gap:6px}
#build .act{width:36px;height:36px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--muted);
 font:700 1rem/1 inherit;cursor:pointer;padding:0}
#build .act.on{background:var(--accent);border-color:var(--accent);color:#fff}
#build .pays{display:flex;justify-content:space-between;gap:10px;align-items:baseline;border-top:1px solid var(--line);padding-top:10px;margin-top:4px}
#build .pays b{font-size:1.25rem}
#build .stake{display:flex;align-items:center;gap:10px;margin:8px 0}
#build .stake label{flex:none;font-size:.85rem}#build .stake input{width:90px;margin:0}
#build a.btn{text-decoration:none;display:inline-block}
#build details.card>summary{display:flex;justify-content:space-between;align-items:center}
#build details.card>summary::after{content:'▾';color:var(--muted)}#build details.card[open]>summary::after{content:'▴'}
"""


def section(report, short) -> str:
    """The tab: its data, and an empty box for builder.js to draw in."""
    games = report.get("build") or []
    if not games:
        return "<h2>Build a bet</h2><div class=card><p class=sub style='margin:0'>No fixtures to build from.</p></div>"
    day = report["date"].isoformat()

    def kickoff(r):  # milliseconds, for leaving out games that have started
        try:
            return int(datetime.fromisoformat(f"{day}T{r['kickoff']}").replace(tzinfo=UK).timestamp() * 1000)
        except ValueError:
            return None
    data = {"date": day, "games": [
        {"key": f"{day}|{r['home']}|{r['away']}", "home": r["home"], "away": r["away"], "league": r["league_name"],
         "short": short(r["league_name"]), "ko": r["kickoff"], "start": kickoff(r), **r["build"]} for r in games]}
    return ("<h2>Build a bet</h2><div id=build><div class=card><p class=sub style='margin:0'>If this doesn't load, refresh the page.</p></div></div>"
            f"<script type='application/json' id=build-data>{json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('<', chr(92) + 'u003c')}</script>")
