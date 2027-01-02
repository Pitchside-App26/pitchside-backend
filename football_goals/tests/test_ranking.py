"""The new Over 1.5 ranking on trial: its maths, its picks, its lock and its record."""
import math
from datetime import date

import pandas as pd
import pytest

from football_goals import history, picks, ranking, render, run_report, scope
from football_goals.sources import football_data
from football_goals.tests.test_pipeline import DAY, fake  # noqa: F401


def test_market_price_becomes_an_over_15_chance():
    # 2.7 expected goals: over 2.5 is 50.6%, over 1.5 is 75.1%. A margin on both sides cancels out.
    p25, p15 = 1 - math.exp(-2.7) * (1 + 2.7 + 2.7 ** 2 / 2), 1 - math.exp(-2.7) * 3.7
    assert ranking.market_over15(1 / (p25 * 1.06), 1 / ((1 - p25) * 1.06)) == pytest.approx(p15, abs=1e-6)
    assert ranking.market_over15(1.5, 2.6) > ranking.market_over15(2.1, 1.75)
    for bad in ((None, 2.0), (float("nan"), 2.0), ("", 2.0), (1.0, 2.0), (0, 2.0)):
        assert ranking.market_over15(*bad) is None


def test_goals_model_uses_who_scores_and_who_concedes():
    avg = ranking.goals_over15((20, 28, 24), (20, 24, 28), 1.4, 1.2)
    assert 0.7 < avg < 0.78                                         # two average sides, 2.6 goals expected
    assert ranking.goals_over15((20, 50, 40), (20, 40, 50), 1.4, 1.2) > avg
    # the same scoring record counts for less off 5 games than off 40
    assert ranking.goals_over15((5, 12, 10), (5, 10, 12), 1.4, 1.2) < ranking.goals_over15((40, 96, 80), (40, 80, 96), 1.4, 1.2)
    assert ranking.goals_over15((0, 0, 0), (5, 5, 5), 1.4, 1.2) is None


def test_form_is_goals_scored_and_conceded():
    from football_goals.stats import team_stats

    def side(name, scored, conceded):
        return [{"home": name, "away": f"{name}{i}", "fthg": scored, "ftag": conceded, "hthg": 0, "htag": 0} for i in range(10)]
    t = team_stats(side("Open", 3, 2) + side("Shut", 1, 0) + side("Even", 1, 1))
    f = lambda a, b: ranking.form(t[a], t[b], 1.5, 1.2)["combined_pct"]  # noqa: E731
    assert f("Open", "Open") > f("Open", "Even") > f("Even", "Even") > f("Shut", "Shut")
    assert f("Open", "Open") > f("Open", "Even") + 0.01                # "over 1.5" can't tell those two apart: all 20 games went over
    assert ranking.form(t["Open"], t["Shut"], 1.5, 1.2)["goals"] == [(30, 20, 10), (10, 0, 10)]
    assert ranking.form(None, t["Shut"], 1.5, 1.2)["combined_pct"] is None
    # With no price the chance is the form score; with one it's the price's.
    assert ranking.rate({}, 0.8) == {"pct": 0.8, "source": "goals"} and ranking.rate({}, None) is None
    assert ranking.rate({"over25": 1.6, "under25": 2.3}, 0.8)["source"] == "market"


def test_the_tables_keep_the_two_scores_apart():
    rows = [{"report_date": "2026-12-19" if i < 40 else "2027-01-09", "league_name": "League One", "kickoff": "15:00", "status": "graded",
             "o15_combined": 88 if i < 40 else 76, "o15_form": None if i < 40 else "goals", "o15_hit": True, "o15_league_rate": 75,
             "gibh_combined": 60, "gibh_hit": True, "gibh_league_rate": 55} for i in range(75)]
    d = pd.DataFrame(rows, columns=history.COLUMNS)
    few, many = (history.hit_rates(x, run_report.load_config())["markets"]["Over 1.5"] for x in (d.head(50), d))
    assert few["old_bands"] and set(few["by_band"]) == {"85-90"} and few["overall"]["n"] == 50    # 10 results so far: still the old one's
    assert not many["old_bands"] and set(many["by_band"]) == {"75-80"} and many["overall"]["n"] == 75


def test_calibration_stretches_the_market_and_shrinks_the_goals_model():
    assert ranking.calibrated(0.85, "market") > 0.85 > ranking.calibrated(0.85, "goals")


def test_fixture_list_carries_prices(monkeypatch):
    csv = ("Div,Date,Time,HomeTeam,AwayTeam,B365>2.5,B365<2.5,Avg>2.5,Avg<2.5\n"
           "E2,26/12/2026,15:00,A,B,1.9,1.9,1.8,2.0\nE2,26/12/2026,15:00,C,D,1.7,2.1,,\nE2,26/12/2026,15:00,E,F,,,,\n")
    monkeypatch.setattr(football_data, "fetch", lambda url: type("R", (), {"content": csv.encode(), "headers": {}})())
    fx, _ = football_data.load_fixtures(date(2026, 12, 26))
    assert [(f["over25"], f["under25"]) for f in fx["E2"]] == [(1.8, 2.0), (1.7, 2.1), (None, None)]
    plain = "Div,Date,Time,HomeTeam,AwayTeam\nE2,26/12/2026,15:00,A,B\n"       # a file with no price columns at all
    monkeypatch.setattr(football_data, "fetch", lambda url: type("R", (), {"content": plain.encode(), "headers": {}})())
    assert football_data.load_fixtures(date(2026, 12, 26))[0]["E2"][0]["over25"] is None


def _row(i, p, source="market", **kw):
    return {"league": "E2", "home": f"T{i}", "away": f"U{i}", "new": {"pct": p, "source": source} if p else None,
            "priceable": True, "data_problem": False, "low_games": False, **kw}


def test_trial_matches_the_fold_size_and_skips_short_or_doubtful_games():
    cfg = run_report.load_config()
    rows = [_row(i, 0.80 - i / 1000) for i in range(30)]
    rows += [_row(90, 0.90), _row(91, 0.86, data_problem=True), _row(92, 0.86, low_games=True), _row(93, None)]
    t = run_report.build_trial(rows, cfg, {"legs": [None] * 17})
    assert [r["home"] for r in t["legs"]] == [f"T{i}" for i in range(17)]
    assert [r["home"] for r in t["reserves"]] == [f"T{i}" for i in range(17, 27)]
    assert [r["home"] for r in t["too_short"]] == ["T90"] and t["ready"]
    assert sum(r.get("new_acca") == "leg" for r in rows) == 17
    assert run_report.build_trial(rows, cfg, {"legs": []}) is None
    early = [_row(i, 0.8, "goals") for i in range(30)]              # before the prices are out
    t = run_report.build_trial(early, cfg, {"legs": [None] * 17})
    assert not t["ready"] and "0 of 30" in t["message"]


def test_trial_locks_only_once_prices_are_in_and_leaves_the_original_alone(fake, monkeypatch):  # noqa: F811
    monkeypatch.setattr(run_report, "uk_today", lambda: DAY)
    monkeypatch.setattr(run_report, "games_started", lambda on, k: False)
    monkeypatch.setattr(run_report, "table_check", lambda *a, **k: ([], []))
    cfg = run_report.load_config()
    cfg["data"]["max_results_age_days"] = 999
    cfg["accumulator"].update(min_combined_pct=0, require_min_games=False)
    names = lambda a: [(r["home"], r["away"]) for r in a["legs"]]  # noqa: E731
    first = run_report.run(DAY, cfg)
    original = names(first["accas"]["o15"])
    assert not first["trial"]["ready"] and run_report.TRIAL not in picks.load(DAY)

    unpriced = football_data.load_fixtures

    def priced(on):
        fx, meta = unpriced(on)
        for n, f in enumerate(x for v in fx.values() for x in v):
            f.update(over25=1.6 + n / 100, under25=2.3 - n / 100)
        return fx, meta
    monkeypatch.setattr(football_data, "load_fixtures", priced)
    second = run_report.run(DAY, cfg)
    trial = names(second["trial"])
    assert second["trial"]["ready"] and len(trial) == len(original) and trial != original
    assert run_report.TRIAL in picks.load(DAY) and names(second["accas"]["o15"]) == original

    monkeypatch.setattr(football_data, "load_fixtures", unpriced)     # prices vanish: the picks don't move
    third = run_report.run(DAY, cfg)
    assert names(third["trial"]) == trial and "locked" in third["trial"]["message"]
    h = history.load()
    assert (h["new_acca"] == "leg").sum() == len(trial) and h["o15_new"].notna().any()
    page = render.html(third)
    assert "on trial" not in page and "Fair " not in page and page.count("class='card acca'") == 2


def test_the_report_runs_with_the_trial_switched_off(fake):  # noqa: F811
    cfg = run_report.load_config()
    cfg["ranking_trial"]["enabled"] = False
    rep = run_report.run(DAY, cfg)
    page = render.html(rep)
    assert rep["trial"] is None and "Bookmakers' prices say" not in page


def test_the_chance_of_them_all_landing_goes_by_prices_not_form():
    legs = [{"o15": {"combined_pct": 0.9}, "new": {"pct": 0.8, "source": "market"}} for _ in range(3)]
    acca, cfg = {"legs": legs, "min_pct": 77}, run_report.load_config()
    none = history.load().iloc[0:0]
    assert run_report.acca_chance(acca, none, cfg, "o15")["priced"] == pytest.approx(0.8 ** 3)
    legs[0]["new"] = None                                           # one without a rating: no guess from the other two
    assert "priced" not in run_report.acca_chance(acca, none, cfg, "o15")


def test_picks_are_compared_with_the_games_left_out():
    cfg = run_report.load_config()

    def rows(day, hits, tag, ko="15:00"):  # 4 picks then 4 left out
        return [{"report_date": day, "league": "ENG3", "league_name": "League One", "home": f"H{i}", "away": f"A{i}",
                 "kickoff": ko, "o15_combined": 80, "o15_form": "goals", "status": "graded", "o15_hit": h, "acca": "leg" if i < 4 else "",
                 "new_acca": tag if 2 <= i < 6 else ""} for i, h in enumerate(hits)]
    df = pd.DataFrame(rows("2026-12-19", [1, 1, 1, 0, 1, 0, 0, 0], "") + rows("2026-12-29", [1, 1, 0, 0, 1, 1, 0, 0], "leg", "19:45"))
    df["o15_hit"] = df["o15_hit"].astype(bool)
    out = {x["label"]: x for x in history.picks_v_left_out(df, cfg)}
    o = out["Form (the picks)"]
    assert (o["hits"], o["n"], o["left_hits"], o["left_n"]) == (5, 8, 3, 8)   # the Tuesday's evening games count
    assert (out["Bookmakers' prices"]["hits"], out["Bookmakers' prices"]["left_hits"]) == (2, 2)
    assert out["Form, same dates"]["n"] == 4 and o["luck"] > 40
    df.loc[df["report_date"] == "2026-12-19", "o15_form"] = None    # picked on the old score: a line of its own
    out = {x["label"]: (x["hits"], x["n"]) for x in history.picks_v_left_out(df, cfg)}
    assert out == {"Form (the picks)": (2, 4), "Old form score": (3, 4), "Bookmakers' prices": (2, 4)}
    assert "Picks v games left out" in render._left_out(df, cfg)
    assert history.picks_v_left_out(df[df["status"] == "x"], cfg) == []


def test_kickoff_scope_for_past_reports():
    cfg = run_report.load_config()
    assert not scope.covered(cfg, "o15", "League One", "12:30", "2026-12-26")
    assert scope.covered(cfg, "o15", "League One", "19:45", "2026-12-29")
    assert not scope.covered(cfg, "gibh", "National League North", "15:00", "2026-12-28")
