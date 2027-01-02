"""Backtest the Over 1.5 rankings on past seasons, and fit ranking.CALIBRATION.

    python -m football_goals.backtest            # downloads about 70 small CSVs, then takes seconds

Walks forward through every season: each match is rated only from the games
played before it. Prices are football-data.co.uk's pre-closing averages, the
same ones its fixture list carries. National League North and South aren't in
that data, so nothing here covers them."""
from __future__ import annotations

import argparse
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import date

import numpy as np
import pandas as pd

from . import ranking
from .leagues import LEAGUES
from .run_report import load_config
from .sources import football_data

FIRST_SEASON = 2019
OLD_SHRINK = 15   # league average mixed into the form score used before 2 January 2027, in games


def load(first: int = FIRST_SEASON, today: date | None = None) -> pd.DataFrame:
    today = today or date.today()
    last = today.year if today.month >= 7 else today.year - 1
    jobs = [(y, lg.fd_code) for y in range(first, last + 1) for lg in LEAGUES if lg.fd_code]

    def one(job):
        year, code = job
        season = football_data.season_code(date(year, 8, 1))
        d = football_data._read_csv(football_data.fetch(f"{football_data.BASE}/mmz4281/{season}/{code}.csv").content)
        d = d.dropna(subset=["Date", "FTHG", "FTAG"])
        return pd.DataFrame({"season": season, "league": code, "date": football_data._parse_dates(d["Date"]),
                             "home": d["HomeTeam"], "away": d["AwayTeam"], "h": d["FTHG"].astype(int),
                             "a": d["FTAG"].astype(int), "over25": d.get("Avg>2.5"), "under25": d.get("Avg<2.5")})
    with ThreadPoolExecutor(4) as pool:
        return pd.concat(pool.map(one, jobs), ignore_index=True)


def walk_forward(matches: pd.DataFrame, shrink: float, min_games: int = 6) -> pd.DataFrame:
    """One row per match with the raw (uncalibrated) ratings it would have had."""
    rows = []
    for (season, league), g in matches.groupby(["season", "league"]):
        teams, n, over, home_goals, away_goals = {}, 0, 0, 0, 0
        for day, fixtures in g.sort_values("date").groupby("date"):
            for r in fixtures.itertuples():
                h, a = teams.get(r.home), teams.get(r.away)  # [games, scored, conceded, overs]
                if n < 40 or not h or not a or min(h[0], a[0]) < min_games:
                    continue
                lg = over / n
                rows.append({
                    "season": season, "league": league, "date": day, "hit": int(r.h + r.a >= 2),
                    "original": sum((t[3] + shrink * lg) / (t[0] + shrink) for t in (h, a)) / 2,
                    "goals": ranking.goals_over15(h[:3], a[:3], home_goals / n, away_goals / n),
                    "market": ranking.market_over15(r.over25, r.under25)})
            for r in fixtures.itertuples():
                hit = int(r.h + r.a >= 2)
                n, over, home_goals, away_goals = n + 1, over + hit, home_goals + r.h, away_goals + r.a
                for team, scored, conceded in ((r.home, r.h, r.a), (r.away, r.a, r.h)):
                    t = teams.setdefault(team, [0, 0, 0, 0])
                    t[0] += 1
                    t[1] += scored
                    t[2] += conceded
                    t[3] += hit
    return pd.DataFrame(rows).dropna()


def fit(p, hit) -> tuple[float, float]:
    """Intercept and slope that turn a raw rating into the rate it really lands at."""
    p = np.asarray(p, float)
    x = np.c_[np.ones(len(p)), np.log(p / (1 - p))]
    y, b = np.asarray(hit, float), np.array([0.0, 1.0])
    for _ in range(25):
        q = 1 / (1 + np.exp(-x @ b))
        b = b + np.linalg.solve((x * (q * (1 - q))[:, None]).T @ x, x.T @ (y - q))
    return float(b[0]), float(b[1])


def top(d: pd.DataFrame, col: str, n: int, cap: float | None = None) -> pd.Series:
    """Share of the top `n` that landed, for each Saturday with at least `n` to pick from."""
    d = d[d["date"].dt.dayofweek == 5]
    if cap:
        d = d[d[col] < cap]
    t = d.sort_values(col, ascending=False).groupby("date").head(n).groupby("date")["hit"].agg(["size", "mean"])
    return t.loc[t["size"] == n, "mean"]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--from-season", type=int, default=FIRST_SEASON, help="first season's starting year")
    ap.add_argument("--legs", type=int, default=20)
    args = ap.parse_args()
    cfg = load_config()
    d = walk_forward(load(args.from_season), OLD_SHRINK, cfg["thresholds"]["min_games"])
    print(f"{len(d)} matches, {100 * d['hit'].mean():.1f}% over 1.5")
    fits = {s: fit(d[s], d["hit"]) for s in ("market", "goals")}
    print("CALIBRATION =", {s: (round(a, 3), round(b, 3)) for s, (a, b) in fits.items()}, "| in use:", ranking.CALIBRATION)

    # Judged out of sample: each season is calibrated on the seasons before it.
    seasons = sorted(d["season"].unique())
    parts = []
    for s in seasons[2:]:
        past, now = d[d["season"] < s], d[d["season"] == s].copy()
        for src in ("market", "goals"):
            a, b = fit(past[src], past["hit"])
            now[f"{src}_cal"] = 1 / (1 + np.exp(-(a + b * np.log(now[src] / (1 - now[src])))))
        parts.append(now)
    if parts:
        o = pd.concat(parts)
        print("\nCalibrated on earlier seasons only: what we'd say, what landed")
        for src in ("market", "goals"):
            bins = pd.cut(o[f"{src}_cal"], [0, .7, .75, .8, .85, .9, 1])
            t = o.groupby(bins, observed=True).agg(n=("hit", "size"), said=(f"{src}_cal", "mean"), landed=("hit", "mean"))
            print(src, "\n", t.round(3).to_string())

    cap = cfg["ranking_trial"]["max_pct"] / 100 if cfg.get("ranking_trial") else None
    print(f"\nTop {args.legs} each Saturday")
    d["market_cal"] = [ranking.calibrated(p, "market") for p in d["market"]]
    for label, t in (("old form score", top(d, "original", args.legs)), ("form (goals)", top(d, "goals", args.legs)),
                     ("market", top(d, "market", args.legs)),
                     (f"market, under {cap}", top(d, "market_cal", args.legs, cap))):
        m = t.mean()
        print(f"  {label:20s} {100 * m:.1f}% of legs over {len(t)} Saturdays, all land about 1 in {math.pow(1 / m, args.legs):.0f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
