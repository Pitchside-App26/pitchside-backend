"""Settles Dan's own logged bets (prop_bets_log.py) once their games are over.

Run by grade_results.py each week. Same figures and same rule as the props:
a stat he didn't record is 0 if he played, and the leg is void if he took no
snaps. Touchdowns come from the play-by-play, which credits every kind (a
return or a fumble too); team bets from the schedule's final scores.

A leg that can't be settled (a market the log doesn't follow, a name that
isn't one player on the roster, a game not finished) is left open for the
next run rather than guessed at.
"""
import logging
from datetime import date

import pandas as pd

import prop_bets_log
from config import RESULTS_DB_PATH, SLIP_MARKETS, get_current_nfl_season
from fetch_schedule import load_schedule_seasons
from participation import name_key
from tracker_bets import teams_in

logger = logging.getLogger(__name__)
TOUCHDOWN = "player_anytime_td"


def season_of(placed_at: str) -> int:
    return get_current_nfl_season(date.fromisoformat(placed_at[:10]))


def find_player(name: str, teams: list[str], roster: pd.DataFrame) -> str | None:
    """His id: the one player of that name in the game, or the only one in the league."""
    same = roster[roster["player_name"].map(name_key) == name_key(name)]
    here = same[same["team"].isin(teams)]
    ids = (here if len(here) else same)["player_id"].dropna().unique()
    return ids[0] if len(ids) == 1 else None


def team_result(leg: dict, games: pd.DataFrame) -> float | None:
    """Points in the game, or the backed team's winning margin. None until it's final."""
    backed = teams_in(leg["team"])
    teams = teams_in(leg["game"]) or backed
    game = games[(games["home_team"].isin(teams) | games["away_team"].isin(teams)) & games["home_score"].notna()]
    if len(game) != 1:
        return None
    game = game.iloc[0]
    if leg["market"] == "game_total":
        return float(game["home_score"] + game["away_score"])
    if len(backed) != 1 or backed[0] not in (game["home_team"], game["away_team"]):
        return None
    margin = float(game["home_score"] - game["away_score"])
    return margin if backed[0] == game["home_team"] else -margin


def touchdowns(pbp: pd.DataFrame, week: int) -> dict[str, int]:
    scored = pbp[(pbp["week"] == week) & (pbp["touchdown"] == 1)]
    return scored["td_player_id"].value_counts().to_dict()


def values_for(legs: list[dict], games: pd.DataFrame, roster: pd.DataFrame, actuals_for, touchdowns_for) -> dict[int, float | None]:
    """{leg id: what happened, or None for void}, for the legs that can be settled now.
    actuals_for({(player id, stat)}) -> {(player id, stat): Outcome}; touchdowns_for() -> {player id: touchdowns}."""
    values, wanted = {}, {}
    for leg in legs:
        if leg["market"] in ("moneyline", "game_total"):
            result = team_result(leg, games)
            if result is not None:
                values[leg["id"]] = result
        elif leg["market"] == TOUCHDOWN or leg["market"] in SLIP_MARKETS:
            player = find_player(leg["player"], teams_in(leg["game"]), roster)
            if player:
                wanted[leg["id"]] = (player, TOUCHDOWN if leg["market"] == TOUCHDOWN else SLIP_MARKETS[leg["market"]]["stat_col"])
            else:
                logger.warning("Couldn't place %r in the week's rosters: that leg stays open.", leg["player"])
    actuals = actuals_for(set(wanted.values())) if wanted else {}
    scored = None
    for leg_id, pair in wanted.items():
        outcome = actuals.get(pair)
        if outcome is None:
            continue
        if pair[1] == TOUCHDOWN and not outcome.void:   # the stats only said whether he played
            scored = touchdowns_for() if scored is None else scored
            values[leg_id] = float(scored.get(pair[0], 0))
        else:
            values[leg_id] = None if outcome.void else outcome.value
    return values


def settle(db_path: str = RESULTS_DB_PATH) -> int:
    """Settles every open leg it can, then the bets they decide. Returns how many legs."""
    weeks: dict[tuple[int, int], list[dict]] = {}
    for leg in prop_bets_log.open_legs(db_path):
        weeks.setdefault((season_of(leg["placed_at"]), leg["week"]), []).append(leg)
    if not weeks:
        return 0
    import nfl_data_py as nfl

    from derive_stats_from_pbp import _load_pbp
    from grade_results import build_actuals_for_week
    settled = 0
    for (season, week), legs in sorted(weeks.items()):
        schedule = load_schedule_seasons([season])
        games = schedule[schedule["week"] == week]
        if games["home_score"].notna().sum() == 0:
            continue
        roster = nfl.import_seasonal_rosters([season])[["player_id", "player_name", "team"]]
        values = values_for(legs, games, roster, lambda pairs: build_actuals_for_week(season, week, pairs),
                            lambda: touchdowns(_load_pbp(season), week))
        settled += prop_bets_log.settle_legs(values, db_path)
    return settled
