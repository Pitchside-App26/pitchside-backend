import pandas as pd
import pytest

from fetch_schedule import game_window, window_uk_kickoffs
from run_weekly import players_out_by_team


def test_players_out_by_team_uses_each_players_latest_team():
    offense = pd.DataFrame([
        {"player_id": "1", "player_display_name": "Stefon Diggs", "recent_team": "HOU", "season": 2025, "week": 10},
        {"player_id": "1", "player_display_name": "Stefon Diggs", "recent_team": "NE", "season": 2026, "week": 2},
        {"player_id": "2", "player_display_name": "Healthy Guy", "recent_team": "NE", "season": 2026, "week": 2},
        {"player_id": "3", "player_display_name": "Questionable Guy", "recent_team": "BUF", "season": 2026, "week": 2},
    ])
    defense = pd.DataFrame([
        {"player_id": "9", "player_display_name": "Matt Milano", "team": "BUF", "season": 2026, "week": 3},
    ])
    report = {"1": "Out", "3": "Questionable", "9": "Out"}
    assert players_out_by_team(report, offense, defense) == {"NE": ["Stefon Diggs"], "BUF": ["Matt Milano"]}


def test_players_out_by_team_with_no_injuries():
    offense = pd.DataFrame(columns=["player_id", "player_display_name", "recent_team", "season", "week"])
    assert players_out_by_team({}, offense) == {}



@pytest.mark.parametrize("weekday, gametime, window", [
    ("Sunday", "13:00", "early"), ("Sunday", "16:05", "late"), ("Sunday", "16:25", "late"),
    ("Sunday", "09:30", None), ("Sunday", "20:20", None), ("Thursday", "13:00", None), ("Monday", "20:15", None),
    ("Sunday", None, None),
])
def test_game_window(weekday, gametime, window):
    assert game_window(weekday, gametime) == window


def test_uk_kickoff_times_follow_both_clock_changes():
    games = pd.DataFrame([
        {"weekday": "Sunday", "gameday": "2026-10-04", "gametime": "13:00", "home_team": "BUF", "away_team": "NE"},
        {"weekday": "Sunday", "gameday": "2026-10-04", "gametime": "16:05", "home_team": "MIN", "away_team": "MIA"},
        {"weekday": "Sunday", "gameday": "2026-10-04", "gametime": "16:25", "home_team": "LV", "away_team": "KC"},
    ])
    assert window_uk_kickoffs(games) == {"early": "18:00", "late": "21:05/21:25"}
    # 25 Oct 2026: UK has gone back to GMT, the US hasn't yet -- a 4-hour gap for one week.
    games["gameday"] = "2026-10-25"
    assert window_uk_kickoffs(games)["early"] == "17:00"
    games["gameday"] = "2026-11-08"
    assert window_uk_kickoffs(games)["early"] == "18:00"


def test_a_shared_name_resolves_to_the_player_in_this_game():
    from run_weekly import rows_for_matched_player

    df = pd.DataFrame([
        {"player_id": "LA1", "player_display_name": "Byron Young", "team": "LA", "season": 2026, "week": 1, "def_sacks": 1.0},
        {"player_id": "LA1", "player_display_name": "Byron Young", "team": "LA", "season": 2026, "week": 2, "def_sacks": 2.0},
        {"player_id": "PHI1", "player_display_name": "Byron Young", "team": "PHI", "season": 2026, "week": 2, "def_sacks": 0.0},
        {"player_id": "X", "player_display_name": "Someone Else", "team": "LA", "season": 2026, "week": 2, "def_sacks": 0.0},
    ])
    rows = rows_for_matched_player(df, "Byron Young", {"LA", "SF"}, "team")
    assert set(rows["player_id"]) == {"LA1"} and len(rows) == 2
    assert set(rows_for_matched_player(df, "Byron Young", {"PHI", "DAL"}, "team")["player_id"]) == {"PHI1"}
    assert len(rows_for_matched_player(df, "Someone Else", {"NE"}, "team")) == 1


def test_run_health_names_everything_that_did_not_work():
    import run_weekly

    slips = {"slips": [{"label": "Early games", "legs": [{}] * 4, "complete": False},
                       {"label": "Late games", "legs": [{}] * 6, "complete": True}]}
    health = run_weekly.run_health(slips, ["Snap counts didn't load."], credits_left=40)
    assert health == [
        "Snap counts didn't load.",
        "The early games slip only found 4 of 6 legs.",
        "Only 40 Odds API credits left this month: not enough for another Sunday run (about 90).",
    ]
    assert run_weekly.run_health({"error": "boom"}, [], None) == ["The slips failed to build (boom)."]


def test_a_clean_run_reports_nothing():
    import run_weekly

    slips = {"slips": [{"label": "Early games", "legs": [{}] * 6, "complete": True}]}
    assert run_weekly.run_health(slips, [], credits_left=300) == []


# ── Games that have already kicked off ──
SUNDAY = pd.DataFrame([
    {"week": 13, "weekday": "Sunday", "gameday": "2026-12-06", "gametime": "13:00", "home_team": "BAL", "away_team": "CLE"},
    {"week": 13, "weekday": "Sunday", "gameday": "2026-12-06", "gametime": "13:00", "home_team": "NYJ", "away_team": "NE"},
    {"week": 13, "weekday": "Sunday", "gameday": "2026-12-06", "gametime": "16:25", "home_team": "KC", "away_team": "SF"},
])
FULL = {"BAL": "Baltimore Ravens", "CLE": "Cleveland Browns", "NYJ": "New York Jets", "NE": "New England Patriots",
        "KC": "Kansas City Chiefs", "SF": "San Francisco 49ers"}


def _odds_for(monkeypatch, when, games=SUNDAY, starts=None, use_cache=False):
    """build_odds_dataframe at a given UTC time, with every game still in the odds feed. -> (its answer, games paid for)"""
    from datetime import datetime

    import run_weekly

    starts = starts or {"BAL": "2026-12-06T18:00:00Z", "NYJ": "2026-12-06T18:00:00Z", "KC": "2026-12-06T21:25:00Z"}
    events = [{"id": g.home_team, "home_team": FULL[g.home_team], "away_team": FULL[g.away_team], "commence_time": starts.get(g.home_team)}
              for g in games.itertuples()]
    paid = []

    def odds(ids, markets, use_cache=False):
        paid.extend(ids)
        return {e["id"]: {**e, "bookmakers": [{"key": "dk", "title": "DK", "markets": [{"key": "player_receptions", "outcomes": [
            {"name": side, "description": f"Player {e['id']}", "price": -110, "point": 4.5} for side in ("Over", "Under")]}]}]}
            for e in events if e["id"] in ids}

    monkeypatch.setattr(run_weekly, "list_events", lambda: events)
    monkeypatch.setattr(run_weekly, "fetch_week_games", lambda season, week: games)
    monkeypatch.setattr(run_weekly, "fetch_all_event_odds", odds)
    return run_weekly.build_odds_dataframe(2026, 13, use_cache, now=datetime.fromisoformat(when)), paid


def test_games_already_under_way_are_left_out_and_not_paid_for(monkeypatch):
    # 6 Dec 2026: GitHub started the run at 18:43 UTC, 43 minutes into the early games.
    (df, per_book, started, priced), paid = _odds_for(monkeypatch, "2026-12-06T18:43:00+00:00")
    assert paid == ["KC"] and priced == 1
    assert started == ["CLE @ BAL", "NE @ NYJ"]
    assert set(df["home_team"]) == {"KC"} and {r["event_id"] for r in per_book} == {"KC"}


def test_before_kick_off_nothing_is_left_out(monkeypatch):
    (df, _, started, priced), paid = _odds_for(monkeypatch, "2026-12-06T17:59:00+00:00")
    assert (started, priced, paid) == ([], 3, ["BAL", "NYJ", "KC"]) and len(df) == 3


def test_either_kick_off_time_is_enough(monkeypatch):
    # The odds feed says a game has started that the schedule has for later (moved up), or doesn't give a time.
    (_, _, started, _), paid = _odds_for(monkeypatch, "2026-12-06T18:43:00+00:00", starts={"KC": "2026-12-06T18:00:00Z"})
    assert sorted(started) == ["CLE @ BAL", "NE @ NYJ", "SF @ KC"] and paid == []
    unknown = SUNDAY.assign(gameday=None)
    (_, _, started, _), paid = _odds_for(monkeypatch, "2026-12-06T18:43:00+00:00", games=unknown, starts={"KC": "2026-12-06T21:25:00Z"})
    assert started == [] and paid == ["BAL", "NYJ", "KC"]   # no time known anywhere: kept


def test_replaying_saved_odds_keeps_games_that_are_over(monkeypatch):
    (_, _, started, _), paid = _odds_for(monkeypatch, "2027-01-20T00:00:00+00:00", use_cache=True)
    assert started == [] and len(paid) == 3


def test_what_the_page_says_about_games_left_out():
    from run_weekly import left_out

    assert left_out([], 5) == []
    assert left_out(["SF @ KC"], 5) == ["1 game had already kicked off when this ran and is left out: SF @ KC."]
    assert left_out(["CLE @ BAL", "NE @ NYJ"], 1) == ["2 games had already kicked off when this ran and are left out: CLE @ BAL, NE @ NYJ."]
    assert left_out(["CLE @ BAL"], 0) == ["Every early and late game had already kicked off when this ran, so there are no rankings this week."]


@pytest.mark.parametrize("started, says", [(["CLE @ BAL"], "Every early and late game had already kicked off"), ([], "No bookmaker prices came back")])
def test_a_run_with_nothing_to_rank_says_so_on_the_page(monkeypatch, tmp_path, started, says):
    # 14 Dec 2026: with nothing written, the site was published with the repo's own data.json, from week 1.
    import json

    import run_weekly

    page = tmp_path / "data.json"
    stats = pd.DataFrame([{"season": 2026, "position": "WR", "player_id": "1"}])
    monkeypatch.setattr(run_weekly, "SITE_DATA_PATH", str(page))
    monkeypatch.setattr(run_weekly, "fetch_week_games", lambda season, week: SUNDAY)
    for name, value in {"team_game_context": {}, "fetch_injury_report": {}, "load_schedule_seasons": None, "add_opponent_column": stats,
                        "prep_position_group": stats, "build_allowed_tables": {},
                        "fetch_all_stats": {"offense": stats, "defense": stats, "draft_picks": stats, "receiving_usage": pd.DataFrame()},
                        "build_odds_dataframe": (pd.DataFrame(), [], started, 0)}.items():
        monkeypatch.setattr(run_weekly, name, lambda *a, _v=value, **k: _v)
    monkeypatch.setattr(run_weekly, "log_weekly_output", lambda *a: pytest.fail("nothing to log"))
    run_weekly.run(2026, None, use_cache=False)
    data = json.loads(page.read_text())
    assert (data["week"], data["props"], data["slips"]) == (13, [], {"slips": []})
    assert len(data["health"]) == 1 and data["health"][0].startswith(says)


def test_a_run_without_player_stats_says_so_on_the_page(monkeypatch, tmp_path):
    # Otherwise the site is published with the repo's own data.json, from week 1.
    import json

    import run_weekly

    page = tmp_path / "data.json"
    monkeypatch.setattr(run_weekly, "SITE_DATA_PATH", str(page))
    monkeypatch.setattr(run_weekly, "fetch_week_games", lambda season, week: SUNDAY)
    monkeypatch.setattr(run_weekly, "team_game_context", lambda *a: {})
    monkeypatch.setattr(run_weekly, "fetch_injury_report", lambda *a: {})
    monkeypatch.setattr(run_weekly, "fetch_all_stats", lambda season: {"offense": pd.DataFrame(), "defense": pd.DataFrame()})
    run_weekly.run(2026, None, use_cache=False)
    data = json.loads(page.read_text())
    assert (data["week"], data["props"], data["slips"]) == (13, [], {"slips": []})
    assert len(data["health"]) == 1 and "haven't loaded" in data["health"][0]
