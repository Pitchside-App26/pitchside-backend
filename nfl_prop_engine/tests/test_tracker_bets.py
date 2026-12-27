import json
from datetime import date

import pandas as pd
import pytest

import bet_slips
from tracker_bets import Schedule, merge, publish, teams_in, tracker_bets

GAMES = pd.DataFrame([
    {"away_team": "SF", "home_team": "DAL", "gameday": "2026-11-15"},
    {"away_team": "KC", "home_team": "ATL", "gameday": "2026-11-15"},
    {"away_team": "LA", "home_team": "ARI", "gameday": "2026-11-15"},
    {"away_team": "NYG", "home_team": "WAS", "gameday": "2026-11-16"},
])
SCHEDULE = Schedule(GAMES)
ROSTER = {"Brock Purdy": "SF", "Kyren Williams": "LA", "Javonte Williams": "DAL"}


def _leg(player="", market="other", side="other", line=None, game=None, team=None, text=""):
    return {"player": player, "player_raw": player, "team": team, "game": game, "market": market,
            "market_text": text, "side": side, "book_line": line, "odds_text": None, "book_price": None,
            "bet_builder_group": None}


def _draft(*legs, bookmaker="Ladbrokes", bet_type="bet_builder"):
    return {"version": 1, "week": 10, "warnings": [], "slips": [{
        "bet_type": bet_type, "bookmaker": bookmaker, "stake_gbp": 7.5, "total_odds_text": "20/1",
        "total_odds_decimal": 21.0, "potential_returns_gbp": 157.5, "legs": list(legs)}]}


def test_team_names_and_nicknames_are_read_in_order():
    assert teams_in("San Francisco 49ers @ Dallas Cowboys") == ["SF", "DAL"]
    assert teams_in("Jets v Giants") == ["NYJ", "NYG"]
    assert teams_in("Kansas City Chiefs") == ["KC"]


def test_a_slip_becomes_a_tracker_bet_with_espn_games():
    draft = _draft(
        _leg("Brock Purdy", "player_pass_yds", "over", 260.5, game="San Francisco 49ers @ Dallas Cowboys"),
        _leg("Javonte Williams", "player_rush_yds", "over", 61.5),                  # game from the roster
        _leg("Christian McCaffrey", "player_anytime_td", "yes", game="49ers @ Cowboys"),
        _leg(market="moneyline", team="Kansas City Chiefs", text="Moneyline"),
        _leg(market="game_total", side="over", line=41, game="Los Angeles Rams @ Arizona Cardinals"),
        _leg(market="game_total", side="under", line=40.5, game="Giants @ Commanders"),
    )
    [bet] = tracker_bets(12, draft, SCHEDULE, ROSTER)
    assert (bet["id"], bet["book"], bet["kind"], bet["odds"]) == ("issue-12-slip-1", "Ladbrokes", "Bet Builder", "20/1")
    assert bet["dates"] == ["20261115", "20261116"]
    assert bet["legs"] == [
        {"type": "player", "game": "SF@DAL", "player": "Brock Purdy", "stat": "passingYards", "side": "over", "line": 260.5},
        {"type": "player", "game": "SF@DAL", "player": "Javonte Williams", "stat": "rushingYards", "side": "over", "line": 61.5},
        {"type": "anytime_td", "game": "SF@DAL", "player": "Christian McCaffrey"},
        {"type": "moneyline", "game": "KC@ATL", "team": "KC"},
        {"type": "total", "game": "LAR@ARI", "side": "over", "line": 41},  # nflverse LA -> ESPN LAR
        {"type": "total", "game": "NYG@WSH", "side": "under", "line": 40.5},
    ]


def test_a_game_that_isnt_this_week_is_never_swapped_for_another_of_that_teams_games():
    leg = {**_leg("", "moneyline"), "team": "Cowboys", "game": "Cowboys @ Rams"}
    [bet] = tracker_bets(1, _draft(leg), SCHEDULE, ROSTER)
    assert bet["legs"][0]["note"] == "game not found" and bet["dates"] == []


def test_legs_the_tracker_cant_follow_are_kept_as_not_tracked():
    [bet] = tracker_bets(1, _draft(
        _leg("Brock Purdy", "other", text="First TD scorer"),
        _leg("Nobody Known", "player_receptions", "over", 4.5),
    ), SCHEDULE, ROSTER)
    assert bet["legs"][0] == {"type": "other", "game": "SF@DAL", "label": "Brock Purdy First TD scorer",
                              "note": "can't be followed live"}
    assert bet["legs"][1]["type"] == "other" and bet["legs"][1]["note"] == "game not found"


def test_nothing_identifying_the_slip_is_written(tmp_path):
    path = tmp_path / "bets.json"
    publish(3, _draft(_leg("Brock Purdy", "player_pass_yds", "over", 260.5)), SCHEDULE, ROSTER, str(path),
            today=date(2026, 11, 15))
    bet = json.loads(path.read_text())["bets"][0]
    assert set(bet) == {"id", "book", "kind", "odds", "dates", "legs"}


def test_a_reconfirmed_slip_replaces_its_bets_and_old_bets_drop_off():
    existing = {"note": "x", "bets": [
        {"id": "issue-3-slip-1", "dates": ["20261115"], "legs": []},
        {"id": "issue-2-slip-1", "dates": ["20261115"], "legs": []},
        {"id": "old", "date": "20261020", "legs": []},
        {"id": "undated", "legs": []},
    ]}
    merged = merge(existing, 3, [{"id": "issue-3-slip-1", "dates": ["20261115"], "legs": ["new"]}], date(2026, 11, 15))
    assert [b["id"] for b in merged["bets"]] == ["issue-3-slip-1", "issue-2-slip-1", "undated"]
    assert merged["bets"][0]["legs"] == ["new"] and merged["note"] == "x"


def test_publish_reports_how_many_legs_are_followed(tmp_path):
    path = tmp_path / "bets.json"
    n = publish(4, _draft(_leg("Brock Purdy", "player_pass_yds", "over", 260.5), _leg("X", "other")),
                SCHEDULE, ROSTER, str(path), today=date(2026, 11, 15))
    assert n == 1


def test_football_competitions_map_to_the_tracker_leagues():
    from tracker_bets import football_league
    assert football_league("Sky Bet League One") == "eng.3"
    assert football_league("Scottish League Two") == "ls:sco4"
    assert football_league("Vanarama National League") == "eng.5"
    assert football_league("National League South") == "ls:south"
    assert football_league("Scottish Premiership") == "sco.1"
    assert football_league("Serie A") is None and football_league(None) is None


def test_football_legs_become_live_legs_or_are_kept_as_not_tracked():
    from tracker_bets import football_leg
    base = {"game": "Stockport County v Bolton Wanderers", "competition": None, "date": "2026-11-21",
            "side": "other", "book_line": None, "market_text": "x"}
    assert football_leg({**base, "market": "match_result", "team": "Bolton"})[0]["pick"] == "away"
    assert football_leg({**base, "market": "match_result", "team": "Draw"})[0]["pick"] == "draw"
    assert football_leg({**base, "market": "goal_both_halves", "side": "yes"})[0]["type"] == "gibh"
    assert "league" not in football_leg({**base, "market": "btts", "side": "no"})[0]
    assert football_leg({**base, "market": "other"})[0]["type"] == "other"
    assert football_leg({**base, "game": "Stockport", "market": "btts", "side": "yes"})[0]["type"] == "other"


def test_a_legs_own_price_is_kept_for_its_chance_but_never_a_bet_builders():
    from tracker_bets import football_leg
    base = {"game": "Leeds v Hull", "competition": None, "date": "2026-12-28", "team": "Leeds", "book_line": 1.5, "market_text": "x", "book_price": 1.25}
    for market, side in (("match_goals", "over"), ("btts", "yes"), ("goal_both_halves", "yes"), ("match_result", "other"), ("result_and_goals", "over")):
        leg = {**base, "market": market, "side": side}
        assert football_leg(leg)[0]["price"] == 1.25, market
        assert "price" not in football_leg({**leg, "bet_builder_group": "BB1"})[0], market
        assert "price" not in football_leg({**leg, "book_price": None})[0], market


def test_a_goal_and_corners_in_each_half_becomes_one_leg_per_half_on_the_relay():
    from tracker_bets import football_leg
    base = {"game": "Arbroath v Inverness CT", "date": "2026-12-23", "market": "goal_corners_each_half",
            "side": "yes", "book_line": 3, "market_text": "A Goal in Each Half and 3+ Corners in Each Half"}
    legs, day = football_leg({**base, "competition": "Scottish Championship"})
    assert day == "20261223"
    assert [(l["type"], l["half"], l["goals"], l["corners"], l["league"]) for l in legs] == [
        ("half_spec", 1, 1, 3, "ls:sco2"), ("half_spec", 2, 1, 3, "ls:sco2")]
    assert football_leg({**base, "competition": "Scottish League One"})[0][0]["league"] == "ls:sco3"
    # corners per half only come from the relay: an ESPN-only league is left for the tracker to find on it
    assert "league" not in football_leg({**base, "competition": "Vanarama National League"})[0][0]
    assert "league" not in football_leg({**base, "competition": None})[0][1]
    assert football_leg({**base, "side": "no"})[0]["type"] == "other"


def test_a_two_half_leg_adds_two_legs_to_the_bet():
    from tracker_bets import tracker_bets
    leg = {"game": "Ayr v Morton", "competition": "Scottish Championship", "date": "2026-12-23", "player": "",
           "market": "goal_corners_each_half", "side": "yes", "book_line": 3, "market_text": "x"}
    draft = {"slips": [{"sport": "football", "bet_type": "accumulator", "bookmaker": "Sky Bet", "legs": [leg, leg]}]}
    bet = tracker_bets(86, draft, None, {})[0]
    assert len(bet["legs"]) == 4 and bet["dates"] == ["20261223"]


def test_result_and_goals_is_one_leg_that_needs_both():
    from tracker_bets import football_leg
    base = {"game": "Oldham v York City", "competition": None, "date": "2026-12-26", "market": "result_and_goals",
            "side": "over", "book_line": 1.5, "market_text": "Full Time Result and O/U 1.5 Goals"}
    leg = football_leg({**base, "team": "York City"})[0]
    assert (leg["type"], leg["pick"], leg["side"], leg["line"]) == ("result_goals", "away", "over", 1.5)
    assert football_leg({**base, "team": "Draw", "side": "under"})[0]["pick"] == "draw"
    # over or under not shown, or no team: never guessed
    assert football_leg({**base, "team": "York City", "side": "other"})[0]["type"] == "other"
    assert football_leg({**base, "team": ""})[0]["type"] == "other"


def _builder_leg(market, player="", side="over", line=None, sub_on=True, text="x"):
    """One leg as the model returns it, from bet365's Man Utd v Nottm Forest bet builder (27 Dec 2026)."""
    return {"player": player, "team": None, "event": "Man Utd v Nottm Forest", "competition": None, "match_date": "2026-12-27",
            "market_text": text, "market": market, "side": side, "line": line, "odds": None, "bet_builder_group": "BB1", "sub_on": sub_on}


def test_a_football_bet_builder_goes_from_the_slip_to_the_tracker():
    legs = [_builder_leg("footballer_score_or_assist", "Bruno Fernandes", "yes"),
            _builder_leg("footballer_shots_on_target", "Bryan Mbeumo", line=0.5),
            _builder_leg("footballer_fouls_committed", "Xaver Schlager", line=1.5),
            _builder_leg("footballer_fouls_won", "Liam Delap", line=0.5, sub_on=False),
            _builder_leg("both_teams_carded", side="yes", sub_on=False),
            _builder_leg("match_corners", line=6, sub_on=False),
            _builder_leg("other", "Marcus Rashford", side="other", text="Player Tackles")]
    draft = bet_slips.normalize({"is_bet_slip": True, "week": None, "unclear": None, "slips": [{
        "sport": "football", "bet_type": "bet_builder", "bookmaker": "bet365", "stake_gbp": None, "total_odds": "20/1",
        "potential_returns_gbp": None, "legs": legs}]}, None, None)
    comment = bet_slips.render_draft_comment(draft)
    for text in ("Bruno Fernandes: to score or assist (sub plays on)", "Xaver Schlager: 2+ fouls committed (sub plays on)",
                 "Liam Delap: 1+ fouls won |", "Match corners over 6"):
        assert text in comment, text
    [bet] = tracker_bets(97, draft, SCHEDULE, {})
    base = {"sport": "soccer", "date": "20261227", "home": "Man Utd", "away": "Nottm Forest"}
    stat = {**base, "type": "player_stat", "side": "over"}
    assert bet["kind"] == "Football Bet Builder"
    assert bet["legs"][:6] == [
        {**stat, "player": "Bruno Fernandes", "stat": "score_assist", "line": 0.5, "sub": True},
        {**stat, "player": "Bryan Mbeumo", "stat": "sot", "line": 0.5, "sub": True},
        {**stat, "player": "Xaver Schlager", "stat": "fouls", "line": 1.5, "sub": True},
        {**stat, "player": "Liam Delap", "stat": "fouled", "line": 0.5},
        {**base, "type": "both_carded"},
        {**base, "type": "match_stat", "stat": "corners", "side": "over", "line": 6},
    ]
    assert bet["legs"][6]["type"] == "other"
