import sqlite3

import pandas as pd

import prop_bets_log
from results_log import VOID, Outcome
from settle_bets import find_player, season_of, team_result, touchdowns, values_for

GAMES = pd.DataFrame([
    {"week": 16, "away_team": "SF", "home_team": "KC", "away_score": 9.0, "home_score": 20.0},
    {"week": 16, "away_team": "JAX", "home_team": "DAL", "away_score": None, "home_score": None},
])
ROSTER = pd.DataFrame([
    {"player_id": "1", "player_name": "Christian McCaffrey", "team": "SF"},
    {"player_id": "2", "player_name": "Noah Gray", "team": "KC"},
    {"player_id": "3", "player_name": "Josh Allen", "team": "BUF"},
    {"player_id": "4", "player_name": "Josh Allen", "team": "JAX"},
])


def _leg(id, market, player="", side="over", line=None, team=None, game="SF 49ers @ KC Chiefs"):
    return {"id": id, "week": 16, "market": market, "player": player, "side": side, "book_line": line, "team": team, "game": game}


def test_a_player_is_found_by_name_within_the_game_or_not_at_all():
    assert find_player("Christian McCaffrey", ["SF", "KC"], ROSTER) == "1"
    assert find_player("Josh Allen", ["JAX", "DAL"], ROSTER) == "4"
    assert find_player("Josh Allen", [], ROSTER) is None          # two of them, and no game to tell by
    assert find_player("Nobody Known", ["SF"], ROSTER) is None


def test_team_bets_go_by_the_final_score():
    assert team_result(_leg(1, "game_total", side="under", line=47.5), GAMES) == 29
    assert team_result(_leg(1, "moneyline", team="Kansas City Chiefs"), GAMES) == 11
    assert team_result(_leg(1, "moneyline", team="49ers", game=None), GAMES) == -11
    assert team_result(_leg(1, "moneyline", team="Cowboys", game="Jaguars @ Cowboys"), GAMES) is None   # not over
    assert team_result(_leg(1, "moneyline"), GAMES) is None       # logged without its team


def test_each_kind_of_leg_gets_its_figure():
    legs = [_leg(1, "player_rush_yds", "Christian McCaffrey", line=57.5), _leg(2, "player_anytime_td", "Christian McCaffrey", "yes"),
            _leg(3, "player_receptions", "Noah Gray", line=1.5), _leg(4, "player_anytime_td", "Noah Gray", "yes"),
            _leg(5, "player_rush_yds", "Nobody Known", line=9.5), _leg(6, "other", "Someone", "other"), _leg(7, "game_total", line=30.5),
            _leg(8, "player_rush_yds", "Josh Allen", line=1.5, game="Jaguars @ Cowboys")]
    asked = []

    def actuals(pairs):
        asked.append(pairs)
        return {("1", "rushing_yards"): Outcome(20.0), ("1", "player_anytime_td"): Outcome(0.0), ("2", "receptions"): VOID, ("2", "player_anytime_td"): VOID}
    values = values_for(legs, GAMES, ROSTER, actuals, lambda: {"1": 2})
    assert values == {1: 20.0, 2: 2.0, 3: None, 4: None, 7: 29.0}   # 5 and 6 can't be placed, 8 isn't over
    assert asked[0] == {("1", "rushing_yards"), ("1", "player_anytime_td"), ("2", "receptions"), ("2", "player_anytime_td"), ("4", "rushing_yards")}


def test_touchdowns_are_the_scorers_not_the_passers():
    plays = pd.DataFrame([{"week": 16, "touchdown": 1, "td_player_id": "1"}, {"week": 16, "touchdown": 1, "td_player_id": "1"},
                          {"week": 16, "touchdown": 0, "td_player_id": None}, {"week": 15, "touchdown": 1, "td_player_id": "2"}])
    assert touchdowns(plays, 16) == {"1": 2}


def test_a_bet_is_settled_with_its_legs(tmp_path):
    db = str(tmp_path / "log.sqlite3")
    leg = lambda p: {"player": p, "market": "player_pass_yds", "side": "over", "book_line": 200.5, "book_price": 1.9}  # noqa: E731
    slip = lambda *names: {"bet_type": "accumulator", "legs": [leg(n) for n in names]}  # noqa: E731
    prop_bets_log.replace_slips_for_issue(7, 16, [slip("A", "B"), slip("C", "D"), slip("E", "F"), slip("G")], db_path=db)
    ids = {x["player"]: x["id"] for x in prop_bets_log.open_legs(db)}
    done = {"A": 250.0, "B": None, "C": 100.0, "E": 250.0, "G": None}      # D and F are still to come
    assert prop_bets_log.settle_legs({ids[p]: v for p, v in done.items()}, db) == 5
    with sqlite3.connect(db) as conn:
        assert [r for (r,) in conn.execute("SELECT result FROM bet_slips ORDER BY slip_id")] == ["win", "loss", None, "void"]
    assert prop_bets_log.settled_slips(db) == [(16, "accumulator", "win", 1, 1), (16, "accumulator", "loss", 0, 2), (16, "accumulator", "void", 0, 0)]


def test_january_belongs_to_the_season_before():
    assert (season_of("2026-12-27T20:20:23+00:00"), season_of("2027-01-10T18:00:00+00:00")) == (2026, 2026)


def test_attempts_leave_out_sacks():
    import derive_stats_from_pbp as derive
    play = {"season": 2026, "week": 1, "passer_player_id": "qb", "rusher_player_id": None, "receiver_player_id": None, "posteam": "BAL", "defteam": "CIN",
            "pass_attempt": 1, "rush_attempt": 0, "complete_pass": 0, "incomplete_pass": 0, "interception": 0, "sack": 0, "passing_yards": None,
            "pass_touchdown": 0, "rushing_yards": None, "rush_touchdown": 0, "receiving_yards": None}
    plays = pd.DataFrame([{**play, "complete_pass": 1, "passing_yards": 8.0}, {**play, "incomplete_pass": 1}, {**play, "interception": 1}, {**play, "sack": 1}])
    who = pd.DataFrame([{"player_id": "qb", "player_display_name": "Q B", "position": "QB"}])
    before = derive._load_pbp, derive._player_identity
    derive._load_pbp, derive._player_identity = lambda season: plays, lambda season: who
    try:
        row = derive.derive_offense_weekly(2026).iloc[0]
    finally:
        derive._load_pbp, derive._player_identity = before
    assert (row["attempts"], row["completions"], row["interceptions"]) == (3, 1, 1)
