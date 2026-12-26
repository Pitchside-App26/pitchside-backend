"""The new Over 1.5 ranking, on trial beside the original one.

The original rating averages how often each team's games went over 1.5. This
one starts from the bookmakers' average over/under 2.5 goals prices, which
football-data.co.uk's fixture list carries from about the day before. Games
with no price there (all of National League North and South) use a goals model
instead: each side's scoring and conceding rates against the league's average.

Neither number is right as it stands: the prices understate the best games,
and the goals model overstates them. CALIBRATION corrects each one, which also
puts them on a single scale so they can be ranked together. The figures come
from `python -m football_goals.backtest`, run on 2019-20 to 2026-27.
"""
from __future__ import annotations

import math

GOALS_SHRINK = 20  # games' worth of league average mixed into each team's scoring and conceding
CALIBRATION = {"market": (-0.164, 1.170), "goals": (0.473, 0.602)}  # source -> (intercept, slope) on the log-odds scale
# The prices bookmakers put on slips, shortest first.
FRACTIONS = ((1, 20), (1, 16), (1, 14), (1, 12), (1, 11), (1, 10), (1, 9), (1, 8), (2, 15), (1, 7), (2, 13), (1, 6),
             (2, 11), (1, 5), (2, 9), (1, 4), (2, 7), (3, 10), (1, 3), (4, 11), (2, 5), (4, 9), (1, 2), (8, 15),
             (4, 7), (8, 13), (4, 6), (8, 11), (4, 5), (5, 6), (10, 11), (1, 1))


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


def rate(fixture: dict, home, away, home_avg: float | None, away_avg: float | None) -> dict | None:
    """{"pct", "source"} for one fixture: the market if it's priced, else the goals model."""
    p = market_over15(fixture.get("over25"), fixture.get("under25"))
    if p is not None:
        return {"pct": calibrated(p, "market"), "source": "market"}
    if home is None or away is None or home_avg is None or away_avg is None:
        return None
    p = goals_over15((home.all.gp, home.gf, home.ga), (away.all.gp, away.gf, away.ga), home_avg, away_avg)
    return None if p is None else {"pct": calibrated(p, "goals"), "source": "goals"}


def fraction(decimal: float) -> str:
    """The shortest bookmaker's fraction paying at least `decimal`, e.g. 1.24 -> '1/4'."""
    for n, d in FRACTIONS:
        if 1 + n / d >= decimal - 1e-9:
            return f"{n}/{d}"
    return f"{decimal:.2f}"
