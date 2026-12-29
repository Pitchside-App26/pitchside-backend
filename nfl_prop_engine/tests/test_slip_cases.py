"""My bets turns a reading into tracker legs in the browser (site/slip-reader.js);
the GitHub upload does it here. slip_cases.json holds what this side makes of a
set of slips, and site/tests/slip-reader.test.cjs checks the browser agrees.

After changing the rules on either side: python tests/test_slip_cases.py
"""
import json
import os
import re
import sys
from types import SimpleNamespace

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))

import bet_slips  # noqa: E402
import export_reader  # noqa: E402
import tracker_bets  # noqa: E402

PATH = os.path.join(HERE, "slip_cases.json")
TODAY = "2026-12-27"
GAMES = [("SF", "KC"), ("JAX", "DAL"), ("LA", "SEA"), ("WAS", "MIN"), ("NYJ", "NYG"), ("LAC", "MIA")]  # nflverse names


def leg(market, side="other", line=None, **kw):
    return {"player": "", "team": None, "event": None, "competition": None, "match_date": None, "market_text": market.replace("_", " "),
            "market": market, "side": side, "line": line, "odds": None, "bet_builder_group": None, "sub_on": False, **kw}


def slip(sport, legs, bet_type="accumulator", **kw):
    return {"sport": sport, "bet_type": bet_type, "bookmaker": "bet365", "stake_gbp": None, "total_odds": None,
            "potential_returns_gbp": None, "legs": legs, **kw}


def slips() -> list[dict]:
    match = {"event": "Man Utd v Nottm Forest", "competition": "Premier League", "match_date": "2026-12-27"}
    footballers = [m for m in bet_slips.FOOTBALL_PLAYER_MARKETS]
    builder = [leg(m, "yes", player="Bruno Fernandes", **match) for m in footballers]
    builder += [leg(m, "over", 1.5, player="Dan Ndoye", sub_on=True, **match) for m in footballers]
    builder += [leg("footballer_shots", "under", 2.5, player="Liam Delap", **match), leg("footballer_shots", "over", None, player="Liam Delap", **match),
                leg("footballer_to_score", "yes", player="", **match), leg("footballer_carded", "no", player="X", **match)]
    markets = [leg("match_goals", "over", 1.5, event="Stockport County v Bolton Wanderers", competition="League One", odds="2/9"),
               leg("match_goals", "under", 3.5, event="Forfar - Stirling Albion", competition="Scottish League Two", odds="evens"),
               leg("match_goals", "over", None, event="Barrow vs. Crewe"), leg("match_goals", "over", 2.5, event="Barrow"), leg("match_goals", "over", 2.5),
               leg("btts", "yes", event="Arsenal v Chelsea", competition="EPL"), leg("btts", "no", event="Arsenal v Chelsea", competition="Premier League"),
               leg("btts", "other", event="Arsenal v Chelsea"), leg("goal_both_halves", "yes", event="Hearts v Celtic", competition="Premiership"),
               leg("goal_both_halves", "no", event="Hearts v Celtic"), leg("goal_corners_each_half", "yes", 3, event="Leeds v Hull", competition="Championship"),
               leg("goal_corners_each_half", "yes", 3, event="Raith v Ayr", competition="Scottish Championship"),
               leg("goal_corners_each_half", "yes", 4, event="Buxton v Chorley", competition="National League North"),
               leg("goal_corners_each_half", "yes", 3, event="Ajax v PSV", competition="Eredivisie"), leg("goal_corners_each_half", "yes", None, event="Ajax v PSV"),
               leg("both_teams_carded", "yes", event="Leeds v Hull"), leg("both_teams_carded", "no", event="Leeds v Hull"),
               leg("match_corners", "over", 6, event="Leeds v Hull"), leg("match_cards", "under", 4.5, event="Leeds v Hull"),
               leg("other", "yes", event="Leeds v Hull", market_text="Double chance"), leg("other", market_text="Special", player="Someone")]
    teams = [("Man United", "Manchester United v Newcastle"), ("Draw", "Leeds v Hull"), ("Hull", "Leeds v Hull City"), ("Wolves", "Wolverhampton v Everton"),
             ("Spurs", "Tottenham v Everton"), (None, "Leeds v Hull"), ("QPR", "Queens Park Rangers v Swansea"), ("Sheff Wed", "Sheffield Wednesday v Sheffield United"),
             ("Notts Co", "Notts County v Barnet"), ("", "Leeds v Hull"), ("Zzz", "Leeds v Hull")]
    results = [leg("match_result", team=t, event=e, competition=c) for (t, e), c in zip(teams, [
        "Premier League", "FA Cup", "EFL Cup", "Carabao Cup", "Champions League", "Europa League", "Conference League", "National League", "National League South",
        "Scottish League One", "SPFL Premiership"])]
    results += [leg("result_and_goals", "over", 1.5, team="Hull", event="Leeds v Hull City"), leg("result_and_goals", "other", 1.5, team="Hull", event="Leeds v Hull City")]
    nfl = [leg(m, "over", 57.5, player="Christian McCaffrey", event="San Francisco 49ers @ Kansas City Chiefs") for m in tracker_bets.MARKET_STAT]
    nfl += [leg("player_anytime_td", "yes", player="Noah Gray", event="49ers at Chiefs"), leg("player_anytime_td", "no", player="Noah Gray", event="49ers at Chiefs"),
            leg("moneyline", team="Washington Commanders"), leg("moneyline", team="Rams", event="LA Rams @ Seahawks"), leg("moneyline", team="New York Jets"),
            leg("moneyline", team="Packers"), leg("moneyline", event="Jaguars @ Cowboys"), leg("game_total", "under", 47.5, event="Jaguars @ Cowboys"),
            leg("game_total", "over", None, event="Jaguars @ Cowboys"),
            leg("moneyline", team="Cowboys", event="Cowboys @ Rams"),   # both play this week, but not each other
            leg("other", team="Chargers", market_text="-3.5 spread"),
            leg("player_rush_yds", "over", 60.5, player="Nobody Known"), leg("player_rush_yds", "over", None, player="Bijan", event="Jaguars @ Cowboys")]
    return [slip("football", builder, "bet_builder", total_odds="20/1"), slip("football", markets, total_odds="5.5"), slip("football", results, "other", bookmaker=None),
            slip("nfl", nfl), slip("nfl", nfl[:1], "single", total_odds="+120")]


# A slip's own figures: (bet type, legs, total odds, stake, return, what it is).
SUMS = [("accumulator", 2, 4.0, 10, 40.0, "adds up"), ("accumulator", 2, 4.0, 10, 70.0, "a double isn't boosted"),
        ("accumulator", 6, 21.69, 10, 258.28, "a 20% boost on the winnings"), ("accumulator", 18, 14.88, 10, 259.84, "an 80% boost"),
        ("accumulator", 6, 21.69, 10, 450.0, "more than any boost"), ("accumulator", 6, 21.69, 10, 21.69, "less than the odds pay"),
        ("bet_builder", 6, 21.0, 10, 300.0, "only accas are boosted"), ("accumulator", 6, None, 10, 300.0, "no total to go by")]


def expected() -> dict:
    parsed = {"is_bet_slip": True, "week": None, "unclear": None, "slips": slips()}
    draft = bet_slips.normalize(parsed, 16, None, default_date=TODAY)
    schedule = tracker_bets.Schedule(SimpleNamespace(itertuples=lambda: (
        SimpleNamespace(away_team=a, home_team=h, gameday=TODAY) for a, h in GAMES)))
    bets = tracker_bets.tracker_bets(1, draft, schedule, {})
    odds = ["2/9", "evens", "EVS", "1.83", "+120", "-150", "1/0", "SP", "", "0.5", "11/10", "40/85", " 5/2 ", "1"]
    competitions = [c for c in {text["competition"] for s in slips() for text in s["legs"]} if c]
    return {
        "note": "Made by test_slip_cases.py; see there.", "today": TODAY,
        "games": {f"{tracker_bets.espn(a)}@{tracker_bets.espn(h)}": TODAY.replace("-", "") for a, h in GAMES},
        "parsed": parsed, "draft": draft["slips"],
        "bets": [{k: v for k, v in b.items() if k != "id"} for b in bets],
        "odds": [[o, bet_slips.odds_to_decimal(o)] for o in odds],
        "leagues": sorted([c, tracker_bets.football_league(c)] for c in competitions),
        "instruction": bet_slips._correction_text(None, None, None, TODAY),
        "sums": [{"bet_type": kind, "legs": n, "total": total, "stake": stake, "returns": returns, "why": why,
                  "wrong": bet_slips._sums_wrong(kind, n, stake, total, returns)} for kind, n, total, stake, returns, why in SUMS],
        "markets": sorted(m for m in bet_slips.MARKET_KEYS if m != "other"),
        "teams": sorted([full, tracker_bets.espn(abbr)] for full, abbr in tracker_bets.ODDS_API_TEAM_NAME_TO_ABBR.items()),
    }


def test_the_browsers_cases_are_up_to_date():
    with open(PATH, encoding="utf-8") as f:
        assert json.load(f) == json.loads(json.dumps(expected())), "run: python tests/test_slip_cases.py"


def test_only_a_boost_explains_a_return_above_the_odds():
    wrong = {why for *figures, why in SUMS if bet_slips._sums_wrong(figures[0], figures[1], figures[3], figures[2], figures[4])}
    assert wrong == {"a double isn't boosted", "more than any boost", "less than the odds pay", "only accas are boosted"}


def test_the_relay_has_the_current_reading_rules():
    with open(export_reader.PATH, encoding="utf-8") as f:
        assert f.read() == export_reader.text(), "run: python export_reader.py"


def test_the_apps_extra_questions_dont_change_the_github_reader():
    leg_schema = bet_slips.RESPONSE_SCHEMA["properties"]["slips"]["items"]["properties"]["legs"]["items"]
    assert "question" not in leg_schema["properties"] and "question" not in leg_schema["required"]
    # Claude limits how many fields in a schema may be "this or null": the additions use none.
    count = len(re.findall("anyOf", json.dumps(bet_slips.RESPONSE_SCHEMA)))
    assert len(re.findall("anyOf", json.dumps(export_reader.reader()["output_config"]))) == count


if __name__ == "__main__":
    with open(PATH, "w", encoding="utf-8") as out:
        json.dump(expected(), out, indent=1, ensure_ascii=False)
        out.write("\n")
