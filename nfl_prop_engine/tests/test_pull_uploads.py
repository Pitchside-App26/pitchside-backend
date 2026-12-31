import csv
from types import SimpleNamespace

import pytest

import price_log
import prop_bets_log
import pull_uploads

NOW = 1_798_500_000.0
SCHEDULE = SimpleNamespace(itertuples=lambda: iter([
    SimpleNamespace(gameday="2026-12-20", week=15), SimpleNamespace(gameday="2026-12-27", week=16)]))


def upload(n, *slips, dates=("20261227",)):
    return {"n": n, "saved": n * 1000, "bets": [{"id": f"app-{n}-{i}", "dates": list(dates)} for i, _ in enumerate(slips, 1)],
            "draft": {"version": 1, "slips": list(slips)}}


def football(price=1.222):
    return {"sport": "football", "bet_type": "single", "bookmaker": "Sky Bet", "total_odds_text": None, "total_odds_decimal": price, "legs": [
        {"player": "", "game": "Leeds v Hull", "competition": None, "date": "2026-12-28", "market": "match_goals", "side": "over",
         "book_line": 1.5, "odds_text": "2/9", "book_price": price, "bet_builder_group": None}]}


def nfl(line=57.5, player="C. McCaffrey"):
    return {"sport": "nfl", "bet_type": "bet_builder", "bookmaker": "bet365", "total_odds_text": "9/1", "total_odds_decimal": 10.0, "legs": [
        {"player": player, "game": "SF@KC", "market": "player_rush_yds", "market_text": "Rushing yards", "side": "over", "book_line": line,
         "book_price": None, "bet_builder_group": None},
        {"player": None, "game": "SF@KC", "market": "game_total", "market_text": "Total", "side": "over", "book_line": 44.5, "book_price": None,
         "bet_builder_group": None}]}


@pytest.fixture
def path(tmp_path):
    return str(tmp_path / "placed_legs.csv")


@pytest.fixture
def db(tmp_path):
    return str(tmp_path / "log.sqlite3")


def rows(path):
    with open(path, newline="") as f:
        return [(int(r["issue"]), r["game"], r["book_price"]) for r in csv.DictReader(f)]


def test_football_prices_are_recorded_once_and_follow_changes(path):
    n = int(NOW) - 3600
    price_log.record(0, {"slips": [football(1.3)]}, path)       # a hand-entered row
    price_log.record(90, {"slips": [football(1.4)]}, path)      # a GitHub upload
    assert pull_uploads.pull_football([upload(n, football(), nfl())], path, NOW) == 1
    before = open(path).read()
    pull_uploads.pull_football([upload(n, football(), nfl())], path, NOW)
    assert open(path).read() == before
    pull_uploads.pull_football([upload(n, football(1.5))], path, NOW)
    assert rows(path) == [(0, "Leeds v Hull", "1.3"), (90, "Leeds v Hull", "1.4"), (n, "Leeds v Hull", "1.5")]
    pull_uploads.pull_football([], path, NOW)
    assert [r[0] for r in rows(path)] == [0, 90]


def test_a_bet_the_relay_dropped_for_age_stays_logged(path, db):
    old = int(NOW) - 61 * 86400
    pull_uploads.pull_football([upload(old, football())], path, old + 60)
    pull_uploads.pull_football([], path, NOW)
    assert [r[0] for r in rows(path)] == [old]
    pull_uploads.pull_nfl([upload(old, nfl())], SCHEDULE, None, db, old + 60)
    pull_uploads.pull_nfl([], SCHEDULE, None, db, NOW)
    assert list(prop_bets_log.logged_slips(pull_uploads.FIRST, db)) == [old]


def test_nfl_bets_are_logged_under_the_week_they_were_played(db):
    n = int(NOW) - 3600
    pull = lambda *u: pull_uploads.pull_nfl(list(u), SCHEDULE, ["Christian McCaffrey", "Kyren Williams"], db, NOW)
    assert pull(upload(n, football(), nfl(player="Christian McCafrey"))) == 1
    [first, second] = prop_bets_log.logged_slips(pull_uploads.FIRST, db)[n]
    assert (first[0], first[5], first[9], second[5]) == (16, "Christian McCaffrey", 57.5, "")
    assert pull(upload(n, football(), nfl(player="Christian McCafrey"))) == 0          # nothing new: no commit
    assert pull(upload(n, nfl(60.5))) == 1
    assert prop_bets_log.logged_slips(pull_uploads.FIRST, db)[n][0][9] == 60.5
    assert pull() == 1 and prop_bets_log.logged_slips(pull_uploads.FIRST, db) == {}


def test_attempts_uploaded_before_they_were_followed_are_logged_as_attempts(db):
    n, slip = int(NOW) - 3600, nfl(32.5, "Jacoby Brissett")
    slip["legs"][0].update(market="other", market_text="Over 32.5 Passing Attempts")
    assert pull_uploads.pull_nfl([upload(n, slip)], SCHEDULE, None, db, NOW) == 1
    assert "player_pass_attempts" in prop_bets_log.logged_slips(pull_uploads.FIRST, db)[n][0]


def test_a_settled_bet_is_left_as_it_settled(db):
    n = int(NOW) - 3600
    pull = lambda *u: pull_uploads.pull_nfl(list(u), SCHEDULE, None, db, NOW)
    pull(upload(n, nfl()))
    conn = prop_bets_log._connect(db)
    with conn:
        conn.execute("UPDATE prop_bets SET result='win'")
    conn.close()
    assert pull(upload(n, nfl(99.5))) == 0 and pull() == 0
    assert prop_bets_log.logged_slips(pull_uploads.FIRST, db)[n][0][9] == 57.5


def test_an_nfl_bet_with_no_known_game_waits(db):
    assert pull_uploads.pull_nfl([upload(int(NOW), nfl(), dates=())], SCHEDULE, None, db, NOW) == 0
