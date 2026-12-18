"""Goals and corners in each half: data and ratings for a "goal and 3+ corners
in each half" accumulator.

    python -m football_goals.corners collect --start 2026-07-15 --end 2026-12-17
    python -m football_goals.corners rate --date 2026-12-19

collect: walks LiveScore's day feeds for the report's 11 leagues and, for each
finished match, fetches its statistics (corners per team per half: PStat,
Cos) into data/corners_halves.csv. Already-saved matches are skipped, so it
can be re-run to top up. Run it from GitHub Actions: LiveScore isn't
reachable from everywhere.

rate: for each team, how often its matches met the full spec (1+ goal in
each half and 3+ corners in each half, both teams' corners together),
pulled towards the league's rate by SHRINK matches the same way the Over 1.5
ratings are. A fixture's rating is the average of its two teams'. The day's
fixtures come from the report (site/report.csv, 3pm kick-offs).
"""
from __future__ import annotations

import argparse
import csv
import sys
import time
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).parent
PATH = HERE / "data" / "corners_halves.csv"
REPORT = HERE / "site" / "report.csv"
DAY_URL = "https://prod-public-api.livescore.com/v1/api/app/date/soccer/{ymd}/0"
STATS_URL = "https://prod-public-api.livescore.com/v1/api/app/statistics/soccer/{eid}"
HEADERS = {"accept": "application/json", "user-agent": "Mozilla/5.0 (pitchside goals report)"}
COLUMNS = ["date", "league", "eid", "home", "away", "hg1", "ag1", "hg2", "ag2", "hc1", "ac1", "hc2", "ac2"]
# LiveScore (country, stage) -> league key. Stage names as LiveScore writes them.
# No corner statistics on LiveScore for the National League and North/South
# (checked Dec 2026): those matches are saved without corners and not rated.
STAGES = {
    ("England", "Premier League"): "ENG1", ("England", "Championship"): "ENG2",
    ("England", "League One"): "ENG3", ("England", "League Two"): "ENG4",
    ("England", "League 1"): "ENG3", ("England", "League 2"): "ENG4",
    ("England", "National League"): "ENG5", ("England", "National League: North"): "ENG6N",
    ("England", "National League: South"): "ENG6S",
    ("Scotland", "Premiership"): "SCO1", ("Scotland", "Championship"): "SCO2",
    ("Scotland", "League 1"): "SCO3", ("Scotland", "League 2"): "SCO4",
}
DONE = {"FT", "AET", "AP"}
GOALS, CORNERS = 1, 3   # the spec: per half
SHRINK = 15             # matches' worth of pull towards the league rate


def _num(v):
    s = str(v if v is not None else "").strip()
    return int(s) if s.isdigit() else None


def half_corners(stats: dict):
    """[[home 1st, away 1st], [home 2nd, away 2nd]] from LiveScore's PStat, or None."""
    teams = (stats or {}).get("PStat") or []
    if len(teams) < 2 or not all("1" in t for t in teams[:2]):
        return None
    cos = lambda t, h: _num((t.get(h) or {}).get("Cos")) or 0  # noqa: E731
    return [[cos(teams[0], "1"), cos(teams[1], "1")], [cos(teams[0], "2"), cos(teams[1], "2")]]


def _get(session, url):
    for attempt in range(4):
        try:
            r = session.get(url, headers=HEADERS, timeout=30)
            if r.status_code == 200:
                return r.json()
            if r.status_code == 404:
                return None
        except Exception:  # noqa: BLE001
            pass
        time.sleep(2 * (attempt + 1))
    return None


def load(path: Path | None = None) -> list[dict]:
    path = Path(path or PATH)
    if not path.exists():
        return []
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def collect(start: date, end: date, path: Path | None = None) -> None:
    import requests
    path = Path(path or PATH)
    rows = load(path)
    seen = {r["eid"] for r in rows}
    session = requests.Session()
    added, no_stats, per_league = 0, 0, defaultdict(int)
    d = start
    while d <= end:
        feed = _get(session, DAY_URL.format(ymd=d.strftime("%Y%m%d"))) or {}
        for st in feed.get("Stages", []):
            league = STAGES.get((st.get("Cnm"), st.get("Snm")))
            if not league:
                continue
            for e in st.get("Events", []):
                eid = str(e.get("Eid"))
                if eid in seen or str(e.get("Eps")) not in DONE:
                    continue
                ft = (_num(e.get("Tr1OR", e.get("Tr1"))), _num(e.get("Tr2OR", e.get("Tr2"))))
                ht = (_num(e.get("Trh1")), _num(e.get("Trh2")))
                if None in ft or None in ht:
                    continue
                corners = half_corners(_get(session, STATS_URL.format(eid=eid)) or {})
                time.sleep(0.25)
                row = {"date": d.isoformat(), "league": league, "eid": eid,
                       "home": e["T1"][0]["Nm"], "away": e["T2"][0]["Nm"],
                       "hg1": ht[0], "ag1": ht[1], "hg2": ft[0] - ht[0], "ag2": ft[1] - ht[1],
                       "hc1": "", "ac1": "", "hc2": "", "ac2": ""}
                if corners:
                    row.update(hc1=corners[0][0], ac1=corners[0][1], hc2=corners[1][0], ac2=corners[1][1])
                else:
                    no_stats += 1
                rows.append(row)
                seen.add(eid)
                added += 1
                per_league[league] += 1
        time.sleep(0.25)
        d += timedelta(days=1)
    rows.sort(key=lambda r: (r["date"], r["league"], r["home"]))
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        w.writerows(rows)
    print(f"added {added} matches ({no_stats} without corner stats); per league: {dict(sorted(per_league.items()))}")
    print(f"{path}: {len(rows)} matches in all")


def meets(r: dict) -> bool | None:
    """The full spec for one saved match, or None when its corners are missing."""
    if r["hc1"] == "" or r["hc2"] == "":
        return None
    g1, g2 = int(r["hg1"]) + int(r["ag1"]), int(r["hg2"]) + int(r["ag2"])
    c1, c2 = int(r["hc1"]) + int(r["ac1"]), int(r["hc2"]) + int(r["ac2"])
    return g1 >= GOALS and g2 >= GOALS and c1 >= CORNERS and c2 >= CORNERS


def team_rates(rows: list[dict]) -> tuple[dict, dict]:
    """({league: (hits, n)}, {(league, team): (hits, n)}) over matches with corner stats."""
    lg, tm = defaultdict(lambda: [0, 0]), defaultdict(lambda: [0, 0])
    for r in rows:
        m = meets(r)
        if m is None:
            continue
        lg[r["league"]][0] += m
        lg[r["league"]][1] += 1
        for side in ("home", "away"):
            tm[(r["league"], r[side])][0] += m
            tm[(r["league"], r[side])][1] += 1
    return {k: tuple(v) for k, v in lg.items()}, {k: tuple(v) for k, v in tm.items()}


def rate(fixtures: list[dict], rows: list[dict], k: float = SHRINK) -> list[dict]:
    """fixtures: [{league (key), home, away, kickoff}] with the report's club names."""
    from .names import best_match
    lg, tm = team_rates(rows)
    clubs = defaultdict(set)
    for league, team in tm:
        clubs[league].add(team)
    out = []
    for f in fixtures:
        if f["league"] not in lg:
            continue
        hits, n = lg[f["league"]]
        base = hits / n
        est, detail = [], []
        for side in ("home", "away"):
            name = best_match(f[side], clubs[f["league"]])
            if name is None:
                break
            h, m = tm[(f["league"], name)]
            est.append((h + k * base) / (m + k))
            detail.append((name, h, m))
        if len(est) < 2:
            continue
        out.append({**f, "rating": sum(est) / 2, "league_rate": base, "home_record": detail[0],
                    "away_record": detail[1]})
    return sorted(out, key=lambda r: -r["rating"])


def report_fixtures(on: date, path: Path | None = None) -> list[dict]:
    """The report's in-scope fixtures for `on` (its Over 1.5 list: 3pm kick-offs, all 11 leagues)."""
    from .leagues import LEAGUES
    key = {lg.name: lg.key for lg in LEAGUES}
    with open(path or REPORT, newline="", encoding="utf-8") as f:
        rows = [r for r in csv.DictReader(f) if r["market"].startswith("Over")]
    out = []
    for r in rows:
        home, away = r["fixture"].split(" v ", 1)
        out.append({"league": key.get(r["league"], r["league"]), "league_name": r["league"],
                    "home": home, "away": away, "kickoff": r["kickoff"]})
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("collect")
    c.add_argument("--start", required=True)
    c.add_argument("--end", required=True)
    r = sub.add_parser("rate")
    r.add_argument("--date", required=True)
    r.add_argument("--top", type=int, default=12)
    a = ap.parse_args(argv)
    if a.cmd == "collect":
        collect(date.fromisoformat(a.start), date.fromisoformat(a.end))
        return 0
    rows = load()
    lg, _ = team_rates(rows)
    print("League rates (matches meeting the full spec):")
    for k_, (h, n) in sorted(lg.items()):
        print(f"  {k_:6} {h:3}/{n:<3} = {100 * h / n:4.1f}%")
    for f in rate(report_fixtures(date.fromisoformat(a.date)), rows)[:a.top]:
        (hn, hh, hm), (an, ah, am) = f["home_record"], f["away_record"]
        print(f"{100 * f['rating']:5.1f}%  {f['home']} v {f['away']} ({f['league_name']}, {f['kickoff']}) | "
              f"{hn} {hh}/{hm}, {an} {ah}/{am}, league {100 * f['league_rate']:.0f}%")
    return 0


if __name__ == "__main__":
    sys.exit(main())
