"""The running record: every analysed fixture goes into data/history.csv when
the report runs (status 'pending'), and the Sunday grading run fills in the
score and whether each market landed."""
from __future__ import annotations

from pathlib import Path

import pandas as pd

HISTORY = Path(__file__).parent / "data" / "history.csv"
KEY = ["report_date", "league", "home", "away"]
COLUMNS = KEY + ["league_name", "kickoff", "o15_combined", "o15_venue", "o15_league_rate",
                 "gibh_combined", "gibh_venue", "gibh_league_rate", "acca", "gibh_acca", "price", "flags",
                 "o15_new", "o15_new_source", "new_acca",  # the ranking on trial (ranking.py)
                 "o15_form",  # what o15_combined is: see FORM
                 "status", "fthg", "ftag", "hthg", "htag", "o15_hit", "gibh_hit", "graded_at", "result_source"]
# o15_combined is the form score. Since 2 January 2027 that comes from goals scored and conceded ("goals"). Before, and
# blank here, it was how often the teams' games went over 1.5, which ran higher: the two can't share a table.
FORM = "goals"
ENOUGH = 30    # results on the new score before the tables move on to it: about one Saturday
BANDS = [(0, 75, "below 75"), (75, 80, "75-80"), (80, 85, "80-85"), (85, 90, "85-90"), (90, 101, "90+")]
# GIBH rates run 55-75%, so its picks need their own, lower bands to tell anything apart.
GIBH_BANDS = [(0, 55, "below 55"), (55, 60, "55-60"), (60, 65, "60-65"), (65, 70, "65-70"), (70, 75, "70-75"),
              (75, 101, "75+")]
MARKET_BANDS = {"o15": BANDS, "gibh": GIBH_BANDS}


def load() -> pd.DataFrame:
    if HISTORY.exists():
        df = pd.read_csv(HISTORY, dtype={"fthg": "Int64", "ftag": "Int64", "hthg": "Int64", "htag": "Int64"})
        for c in COLUMNS:
            if c not in df.columns:
                df[c] = pd.NA
        df = df[COLUMNS]
    else:
        df = pd.DataFrame(columns=COLUMNS)
    # free-text / yes-no columns stay as plain objects so grading can write into them
    for c in ("o15_hit", "gibh_hit", "status", "graded_at", "result_source", "acca", "gibh_acca", "flags", "kickoff",
              "o15_new_source", "new_acca", "o15_form"):
        df[c] = df[c].astype(object)
    return df


def save(df: pd.DataFrame) -> None:
    HISTORY.parent.mkdir(exist_ok=True)
    df.sort_values(["report_date", "league", "kickoff", "home"]).to_csv(HISTORY, index=False)


def record_report(rows: list[dict], report_date: str, leagues=None) -> None:
    """Add this report's fixtures. A re-run for the same date replaces the
    still-pending rows of the leagues it loaded (`leagues`; default: the
    leagues in `rows`), keeps every other row, and never re-adds a fixture
    that has already been graded."""
    df = load()
    leagues = {r["league"] for r in rows} if leagues is None else set(leagues)
    same_day = df["report_date"] == report_date
    replace = same_day & (df["status"] == "pending") & df["league"].isin(leagues)
    done = df.loc[same_day & (df["status"] != "pending"), KEY].astype(str)
    done_keys = set(map(tuple, done.values))
    new = pd.DataFrame([r for r in rows if tuple(str(r[k]) for k in KEY) not in done_keys], columns=COLUMNS)
    new["status"] = "pending"
    save(pd.concat([df[~replace], new], ignore_index=True) if len(df) else new)


def on_form(df: pd.DataFrame) -> pd.Series:
    """Which rows are on the current form score."""
    return df["o15_form"] == FORM if "o15_form" in df.columns else pd.Series(False, index=df.index)


def one_score(df: pd.DataFrame) -> tuple[pd.DataFrame, bool]:
    """The rows on the current score once there are enough, else the ones before; and whether it's the old one."""
    now = on_form(df)
    return (df[now], False) if now.sum() >= ENOUGH or now.all() else (df[~now], True)


def band(pct: float, bands=BANDS) -> str:
    for lo, hi, label in bands:
        if lo <= pct < hi:
            return label
    return bands[-1][2]


def _summ(g: pd.DataFrame, hit: str, rate: str) -> dict:
    n = len(g)
    hits = int(g[hit].astype(bool).sum())
    return {"n": n, "hits": hits, "hit_pct": 100 * hits / n if n else None,
            "league_avg_pct": float(g[rate].mean()) if n else None}


def hit_rates(df: pd.DataFrame | None = None, cfg: dict | None = None) -> dict:
    """Running hit rates from graded rows, each set against the league average
    (the season-to-date league rate at the time of each report). `cfg` is
    config.yaml's own, never for_date()'s: covered() knows each day's rule."""
    df = load() if df is None else df
    g = df[df["status"] == "graded"].copy()
    out = {"graded": len(g), "markets": {}}
    if g.empty:
        return out
    # "acca" holds the Over 1.5 accumulator tag (its original name); "gibh_acca" the GIBH one.
    for mk, label, tag in (("o15", "Over 1.5", "acca"), ("gibh", "Goal in both halves", "gibh_acca")):
        hit, rate, comb = f"{mk}_hit", f"{mk}_league_rate", f"{mk}_combined"
        sub = g.dropna(subset=[comb]).copy()
        if cfg is not None:  # only the fixtures this market's tab would have shown
            from .scope import covered
            sub = sub[[covered(cfg, mk, lg, ko, d) for lg, ko, d in zip(sub["league_name"], sub["kickoff"], sub["report_date"])]]
        sub[hit] = sub[hit].astype(str).str.lower().isin(["true", "1", "1.0"])
        bands = MARKET_BANDS[mk]
        banded, old = one_score(sub) if mk == "o15" else (sub, False)
        banded = banded.assign(band=banded[comb].astype(float).map(lambda p: band(p, bands)))
        out["markets"][label] = {"acca": _acca_record(df, mk, tag)}
        out["markets"][label].update({
            "overall": _summ(sub, hit, rate),
            "by_league": {lg: _summ(x, hit, rate) for lg, x in sub.groupby("league_name")},
            "by_band": {b: _summ(banded[banded["band"] == b], hit, rate) for _, _, b in bands if (banded["band"] == b).any()},
            "old_bands": old,
        })
    return out


def rated_at_least(df: pd.DataFrame, cfg: dict, mk: str, min_pct: float) -> dict:
    """How often graded fixtures rated `min_pct`+ for this market actually landed:
    the honest per-leg rate for an accumulator built from that pool."""
    from .scope import covered
    comb, hit = f"{mk}_combined", f"{mk}_hit"
    g = df[(df["status"] == "graded")].dropna(subset=[comb])
    if mk == "o15":
        g = g[on_form(g)]
    g = g[g[comb].astype(float) >= min_pct]
    g = g.loc[[covered(cfg, mk, lg, ko, d) for lg, ko, d in zip(g["league_name"], g["kickoff"], g["report_date"])]] if len(g) else g
    hits = int(g[hit].astype(str).str.lower().isin(["true", "1", "1.0"]).sum())
    return {"n": len(g), "hits": hits, "since": g["report_date"].min() if len(g) else None}


def picks_v_left_out(df: pd.DataFrame, cfg: dict) -> list[dict]:
    """Did each ranking's Over 1.5 picks land more often than the games it left out
    (reserves included)? Form over every date, then, once ranking by the bookmakers'
    prices has results, both over those dates."""
    from .scope import covered
    g = df[(df["status"] == "graded") & df["o15_combined"].notna()].copy()
    if g.empty:
        return []
    g = g[[covered(cfg, "o15", lg, ko, d) for lg, ko, d in zip(g["league_name"], g["kickoff"], g["report_date"])]]
    g["hit"] = g["o15_hit"].astype(str).str.lower().isin(["true", "1", "1.0"])

    def compare(label, tag, dates):
        d = g[g["report_date"].isin(dates)]
        legs = d[tag] == "leg"
        a, b = d.loc[legs, "hit"], d.loc[~legs, "hit"]
        if a.empty or b.empty:
            return []
        p = d["hit"].mean()
        return [{"label": label, "since": d["report_date"].min(), "hits": int(a.sum()), "n": len(a),
                 "left_hits": int(b.sum()), "left_n": len(b), "diff": 100 * (a.mean() - b.mean()),
                 "luck": 196 * (p * (1 - p) * (1 / len(a) + 1 / len(b))) ** 0.5}]
    dates = lambda tag: set(g.loc[g[tag] == "leg", "report_date"])  # noqa: E731
    now = set(g.loc[on_form(g), "report_date"])
    trial = dates("new_acca") & dates("acca")
    out = compare("Form (the picks)", "acca", dates("acca") & now) + compare("Old form score", "acca", dates("acca") - now)
    if trial:
        out += compare("Bookmakers' prices", "new_acca", trial)
        if trial != dates("acca") & now:
            out += compare("Form, same dates", "acca", trial)
    return out


def _acca_record(df: pd.DataFrame, mk: str, tag: str):
    """Accumulator weeks, counting only weeks where every leg has a result.
    A postponed (void) leg drops out, as bookmakers settle it; a week with a
    leg still pending or never resolved isn't counted, so it can't show as
    won on the strength of the legs that happened to be graded."""
    legs = df[(df[tag] == "leg") & (df["status"] != "void")].copy()
    if legs.empty:
        return None
    hit = f"{mk}_hit"
    legs[hit] = legs[hit].astype(str).str.lower().isin(["true", "1", "1.0"])
    weeks = won = n_legs = legs_won = open_weeks = 0
    for _, wk in legs.groupby("report_date"):
        if (wk["status"] != "graded").any():
            open_weeks += 1
            continue
        weeks += 1
        won += bool(wk[hit].all())
        n_legs += len(wk)
        legs_won += int(wk[hit].sum())
    if not weeks and not open_weeks:
        return None
    return {"weeks": weeks, "won": won, "legs": n_legs, "legs_won": legs_won, "open_weeks": open_weeks}
