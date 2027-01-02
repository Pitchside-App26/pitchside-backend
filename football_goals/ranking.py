"""How likely each game is to go over 1.5 goals, on form and on price.

form() is the score the picks are ranked on: each side's scoring and conceding
rates against the league's average give the goals to expect, and those give the
chance of two or more. Until 2 January 2027 it was how often each team's games had
gone over 1.5. On the same 228 Saturdays since 2019 the top 20 landed 78.6% of the
time on goals and 77.1% on that (the gap is 1.5 points, give or take 0.9).

rate() is for the chance of every pick landing, and for a second ranking that is scored
against form in Results (history.py) but not shown as picks. It uses the bookmakers'
average over/under 2.5 goals prices, which football-data.co.uk's fixture list
carries from about the day before, and form where there's no price (all of
National League North and South).

Neither number is right as it stands: the prices understate the best games,
and the goals model overstates them. CALIBRATION corrects each one, which also
puts them on a single scale so they can be ranked together. The figures come
from `python -m football_goals.backtest`, run on 2019-20 to 2026-27.
"""
from __future__ import annotations

import math

GOALS_SHRINK = 20  # games' worth of league average mixed into each team's scoring and conceding
CALIBRATION = {"market": (-0.164, 1.170), "goals": (0.473, 0.602)}  # source -> (intercept, slope) on the log-odds scale


def _number(x) -> float | None:
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    return x if math.isfinite(x) else None


def _over_15(goals: float) -> float:
    """Chance of 2+ goals when `goals` are expected (Poisson)."""
    return 1 - math.exp(-goals) * (1 + goals)


def _over_25(goals: float) -> float:
    return 1 - math.exp(-goals) * (1 + goals + goals * goals / 2)


def market_over15(over25, under25) -> float | None:
    """Over 1.5 chance implied by decimal over/under 2.5 prices, margin removed."""
    over25, under25 = _number(over25), _number(under25)
    if not over25 or not under25 or over25 <= 1 or under25 <= 1:
        return None
    p = (1 / over25) / (1 / over25 + 1 / under25)
    lo, hi = 0.05, 12.0
    for _ in range(50):  # expected goals that would give that over 2.5 chance
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if _over_25(mid) < p else (lo, mid)
    return _over_15((lo + hi) / 2)


def goals_over15(home, away, home_avg: float, away_avg: float, k: float = GOALS_SHRINK) -> float | None:
    """Over 1.5 chance from two teams' goals. `home` and `away` are (games, scored,
    conceded); the averages are the league's goals per game for home and away sides."""
    mid = (home_avg + away_avg) / 2
    if not mid or not home[0] or not away[0]:
        return None

    def rate(goals, games):  # 1.0 = league average
        return (goals + k * mid) / ((games + k) * mid)
    goals = (home_avg * rate(home[1], home[0]) * rate(away[2], away[0])
             + away_avg * rate(away[1], away[0]) * rate(home[2], home[0]))
    return _over_15(goals)


def calibrated(p: float, source: str) -> float:
    a, b = CALIBRATION[source]
    p = min(max(p, 1e-6), 1 - 1e-6)
    return 1 / (1 + math.exp(-(a + b * math.log(p / (1 - p)))))


def form(home, away, home_avg: float | None, away_avg: float | None) -> dict:
    """The form score for one fixture, and each side's (scored, conceded, games) behind it."""
    none = {"combined_pct": None, "venue_pct": None, "goals": None}
    if home is None or away is None or not home_avg or not away_avg:
        return none
    p = goals_over15((home.all.gp, home.gf, home.ga), (away.all.gp, away.gf, away.ga), home_avg, away_avg)
    if p is None:
        return none
    return {"combined_pct": calibrated(p, "goals"), "venue_pct": None,
            "goals": [(t.gf, t.ga, t.all.gp) for t in (home, away)]}


def rate(fixture: dict, form_pct: float | None) -> dict | None:
    """{"pct", "source"} for one fixture: the market if it's priced, else the form score."""
    p = market_over15(fixture.get("over25"), fixture.get("under25"))
    if p is not None:
        return {"pct": calibrated(p, "market"), "source": "market"}
    return None if form_pct is None else {"pct": form_pct, "source": "goals"}
