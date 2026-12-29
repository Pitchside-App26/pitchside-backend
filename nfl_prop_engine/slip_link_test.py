"""One-off test (29 Dec 2026): which UK bookmakers' prices come with a link that
loads the bet slip? Spends at most BUDGET Odds API credits. Not for merging."""
import json
import os
import urllib.error
import urllib.parse
import urllib.request

BASE, KEY, BUDGET = "https://api.the-odds-api.com/v4", os.environ["ODDS_API_KEY"], 9
spent = 0


def get(path, cost=0, **params):
    global spent
    if spent + cost > BUDGET:
        raise SystemExit("stopping: the credits set aside for this are used")
    try:
        with urllib.request.urlopen(f"{BASE}{path}?{urllib.parse.urlencode({**params, 'apiKey': KEY})}", timeout=20) as r:
            last = int(float(r.headers.get("x-requests-last") or 0))
            spent += last
            print(f"CALL {path} cost {last}, left {r.headers.get('x-requests-remaining')}")
            return json.load(r)
    except urllib.error.HTTPError as e:
        print(f"CALL {path} failed: {e.code} {e.read()[:300].decode(errors='replace').replace(KEY, '***')}")
        return None


sports = [s for s in get("/sports", all="true") or [] if s["key"].startswith("soccer")]
print("LEAGUES", json.dumps([[s["key"], s["title"], s["active"]] for s in sports if any(w in (s["key"] + s["title"]).lower() for w in ("engl", "epl", "efl", "spl", "scot", "national"))]))
LINKS = {"includeLinks": "true", "includeSids": "true", "oddsFormat": "decimal", "regions": "uk"}
for league in ("soccer_efl_champ", "soccer_england_league1", "soccer_england_league2"):
    events = sorted(get(f"/sports/{league}/events") or [], key=lambda e: e["commence_time"])
    print("EVENTS", league, len(events), events[0]["commence_time"] if events else "")
    if league != "soccer_efl_champ":
        continue
    for m in get(f"/sports/{league}/odds", cost=1, markets="h2h", **LINKS) or []:
        for b in m["bookmakers"]:
            o = b["markets"][0]["outcomes"][0]
            print("H2H", json.dumps([m["home_team"], b["key"], b["title"], b.get("link"), b["markets"][0].get("link"), o["name"], o["price"], o.get("sid"), o.get("link")]))
    for e in events[:3]:
        odds = get(f"/sports/{league}/events/{e['id']}/odds", cost=1, markets="alternate_totals", **LINKS) or {}
        for b in odds.get("bookmakers", []):
            for mk in b["markets"]:
                for o in mk["outcomes"]:
                    if o["name"] == "Over" and o.get("point") == 1.5:
                        print("O15", json.dumps([e["home_team"], e["away_team"], e["commence_time"], b["key"], o["price"], o.get("sid"), o.get("link"), mk.get("link"), b.get("link")]))
print("SPENT", spent)
