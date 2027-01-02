import pandas as pd

from football_goals import history
from football_goals.scope import describe, in_scope

CFG = {"markets": {"over_1_5": {"kickoffs": ["15:00"], "exclude_leagues": []},
                   "gibh": {"kickoffs": ["15:00"], "exclude_leagues": ["National League North", "National League South"]}}}


def test_three_pm_only_for_both_markets():
    for mk in ("o15", "gibh"):
        assert in_scope(CFG, mk, "League Two", "15:00")
        assert not in_scope(CFG, mk, "League Two", "12:30")
        assert not in_scope(CFG, mk, "League Two", "17:30")
        assert not in_scope(CFG, mk, "League Two", "")          # unknown kick-off is left out
        assert not in_scope(CFG, mk, "League Two", float("nan"))


def test_regional_leagues_out_of_gibh_only():
    assert in_scope(CFG, "o15", "National League North", "15:00")
    assert not in_scope(CFG, "gibh", "National League North", "15:00")
    assert not in_scope(CFG, "gibh", "National League South", "15:00")
    assert in_scope(CFG, "gibh", "National League", "15:00")


def test_empty_rules_mean_everything():
    assert in_scope({}, "o15", "Anything", "19:45")
    assert describe({}, "gibh") == "all fixtures"
    assert describe(CFG, "gibh") == "15:00 kick-offs only; excludes National League North, National League South"


def test_track_record_counts_only_in_scope_fixtures():
    base = {"report_date": "2026-10-03", "status": "graded", "o15_combined": 85.0, "o15_league_rate": 75.0,
            "gibh_combined": 70.0, "gibh_league_rate": 60.0, "acca": "", "gibh_acca": ""}
    df = pd.DataFrame([
        dict(base, league_name="League Two", kickoff="15:00", o15_hit=True, gibh_hit=True),
        dict(base, league_name="League Two", kickoff="12:30", o15_hit=False, gibh_hit=False),
        dict(base, league_name="National League North", kickoff="15:00", o15_hit=False, gibh_hit=False),
    ])
    hr = history.hit_rates(df, cfg=CFG)
    assert hr["markets"]["Over 1.5"]["overall"]["n"] == 2            # 15:00 League Two + 15:00 North
    assert hr["markets"]["Goal in both halves"]["overall"]["n"] == 1  # North excluded
    assert hr["markets"]["Goal in both halves"]["overall"]["hit_pct"] == 100
    assert history.hit_rates(df)["markets"]["Over 1.5"]["overall"]["n"] == 3   # no config = everything


def _graded(day, ko, hit, rated=80.0):
    return {"report_date": day, "league": "ENG3", "league_name": "League One", "home": f"H{day}{ko}", "away": "A", "kickoff": ko,
            "status": "graded", "o15_combined": rated, "o15_form": "goals", "o15_league_rate": 75.0, "gibh_combined": 60.0, "gibh_league_rate": 55.0,
            "o15_hit": hit, "gibh_hit": hit, "acca": "", "gibh_acca": "", "new_acca": "", "fthg": 2, "ftag": 0, "hthg": 1, "htag": 0}


def test_midweek_evening_games_count_in_the_record_and_the_results_table():
    import pandas as pd
    from football_goals import history, render, run_report
    from datetime import date
    cfg = run_report.load_config()
    df = pd.DataFrame([_graded("2026-12-05", "15:00", True), _graded("2026-12-05", "12:30", True),   # Saturday: 3pm only
                       _graded("2026-12-08", "19:45", True), _graded("2026-12-08", "20:00", False)])   # Tuesday: all of it
    overall = history.hit_rates(df, cfg)["markets"]["Over 1.5"]["overall"]
    assert (overall["hits"], overall["n"]) == (2, 3)
    assert history.rated_at_least(df, cfg, "o15", 77)["n"] == 3
    html = render.results_section(df, history.hit_rates(df, cfg), cfg)
    table = html[html.index("<tbody>"):html.index("</tbody>")]
    assert table.count("–<") == 0 and table.count("✅") == 2 and table.count("❌") == 2


def test_update_now_runs_the_next_day_with_games(monkeypatch):
    from datetime import date, datetime
    from football_goals import run_report
    days = {date(2026, 12, 29): ["18:00"] + ["19:45"] * 7, date(2027, 1, 1): ["20:00"], date(2027, 1, 2): ["15:00"] * 40}
    monkeypatch.setattr(run_report.espn, "scoreboard", lambda slug, on: [
        {"kickoff": ko, "status": "STATUS_SCHEDULED"} for ko in days.get(on, [])] if slug == "eng.3" else [])
    monkeypatch.setattr(run_report.livescore, "fixtures_on", lambda region, on: ([], []))
    at = lambda d, h, m=0: datetime(2026, 12, d, h, m)  # noqa: E731
    assert run_report.next_matchday(at(29, 9)) == date(2026, 12, 29)
    assert run_report.next_matchday(at(29, 18, 30)) == date(2026, 12, 29)   # seven still to come
    assert run_report.next_matchday(at(29, 20)) == date(2027, 1, 2)         # all under way; past Friday's one game
    monkeypatch.setattr(run_report, "next_matchday", lambda now: date(2026, 12, 29))
    assert run_report.report_date("next") == date(2026, 12, 29) and run_report.report_date(" 2026-12-28 ") == date(2026, 12, 28)
    assert run_report.report_date("").weekday() == run_report.report_date(None).weekday() == 5


def test_update_now_carries_on_when_a_fixture_list_is_down(monkeypatch):
    from datetime import date, datetime
    from football_goals import run_report

    def board(slug, on):
        if slug == "eng.1":
            raise RuntimeError("down")
        return [{"kickoff": "19:45", "status": "STATUS_POSTPONED" if slug == "eng.2" else "STATUS_SCHEDULED"}] * 6 if slug in ("eng.2", "eng.3") else []
    monkeypatch.setattr(run_report.espn, "scoreboard", board)
    monkeypatch.setattr(run_report.livescore, "fixtures_on", lambda region, on: ([], []))
    assert run_report.next_matchday(datetime(2026, 12, 29, 9)) == date(2026, 12, 29)
