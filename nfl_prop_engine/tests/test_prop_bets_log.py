import sqlite3

import pytest

from prop_bets_log import line_clv, log_placed_legs, open_legs, record_closing_snapshot, settle_legs


def _leg(player, market="player_pass_yds", side="over", book_line=214.5, book_price=1.9, **extra):
    leg = {"player": player, "market": market, "side": side, "book_line": book_line, "book_price": book_price}
    leg.update(extra)
    return leg


def test_log_placed_legs_inserts_rows(tmp_path):
    db_path = str(tmp_path / "test.sqlite3")
    n = log_placed_legs([_leg("Drake Maye"), _leg("Garrett Wilson", book_line=65.5)], week=4, acca_id="acca1", db_path=db_path)
    assert n == 2

    conn = sqlite3.connect(db_path)
    rows = conn.execute("SELECT player, week, acca_id, result FROM prop_bets ORDER BY player").fetchall()
    conn.close()
    assert rows == [("Drake Maye", 4, "acca1", None), ("Garrett Wilson", 4, "acca1", None)]


def test_record_closing_snapshot_only_updates_matches(tmp_path):
    db_path = str(tmp_path / "test.sqlite3")
    log_placed_legs([_leg("Drake Maye"), _leg("Garrett Wilson", book_line=65.5)], week=4, acca_id="a1", db_path=db_path)

    updated = record_closing_snapshot(
        4, {("Drake Maye", "player_pass_yds"): (220.0, 0.55)}, db_path=db_path,
    )
    assert updated == 1

    conn = sqlite3.connect(db_path)
    row = conn.execute(
        "SELECT closing_consensus_line, closing_fair_prob FROM prop_bets WHERE player='Drake Maye'"
    ).fetchone()
    other = conn.execute(
        "SELECT closing_consensus_line FROM prop_bets WHERE player='Garrett Wilson'"
    ).fetchone()
    conn.close()
    assert row == (220.0, 0.55)
    assert other == (None,)


def _ids(db_path):
    return {leg["player"]: leg["id"] for leg in open_legs(db_path)}


def test_settle_legs_win_loss_push_and_void(tmp_path):
    db_path = str(tmp_path / "test.sqlite3")
    log_placed_legs([
        _leg("Winner", book_line=200.0),   # over 200, actual 250 -> win
        _leg("Loser", book_line=200.0),    # over 200, actual 150 -> loss
        _leg("Pusher", book_line=200.0),   # over 200, actual 200.0 -> push
        _leg("DidNotPlay", book_line=200.0),  # actual=None -> void
        _leg("Scorer", "player_anytime_td", side="yes", book_line=None),
        _leg("NonScorer", "player_anytime_td", side="yes", book_line=None),
        _leg("", "moneyline", side="other", book_line=None),   # won by 3
    ], week=4, acca_id="a1", db_path=db_path)
    ids = _ids(db_path)
    values = {"Winner": 250.0, "Loser": 150.0, "Pusher": 200.0, "DidNotPlay": None, "Scorer": 2.0, "NonScorer": 0.0, "": 3.0}
    assert settle_legs({ids[p]: v for p, v in values.items()}, db_path) == 7

    conn = sqlite3.connect(db_path)
    results = dict(conn.execute("SELECT player, result FROM prop_bets").fetchall())
    conn.close()
    assert results == {"Winner": "win", "Loser": "loss", "Pusher": "push", "DidNotPlay": "void", "Scorer": "win", "NonScorer": "loss", "": "win"}


def test_settle_legs_leaves_unfinished_and_unsettleable_legs_open(tmp_path):
    db_path = str(tmp_path / "test.sqlite3")
    log_placed_legs([_leg("StillPlaying"), _leg("Spread", "other", side="other", book_line=None)], week=4, acca_id="a1", db_path=db_path)
    assert settle_legs({}, db_path) == 0                                   # no actuals yet -- game hasn't finished
    assert settle_legs({_ids(db_path)["Spread"]: 7.0}, db_path) == 0       # nothing a number can settle
    assert set(_ids(db_path)) == {"StillPlaying", "Spread"}


def test_settle_legs_never_resettles_a_graded_leg(tmp_path):
    db_path = str(tmp_path / "test.sqlite3")
    log_placed_legs([_leg("Winner", book_line=200.0)], week=4, acca_id="a1", db_path=db_path)
    leg = _ids(db_path)["Winner"]
    settle_legs({leg: 250.0}, db_path)

    # A second settle call with a DIFFERENT (wrong) actual must not overwrite the first result
    assert settle_legs({leg: 50.0}, db_path) == 0

    conn = sqlite3.connect(db_path)
    result, actual = conn.execute("SELECT result, actual_stat FROM prop_bets WHERE player='Winner'").fetchone()
    conn.close()
    assert result == "win"
    assert actual == 250.0


def test_line_clv_positive_means_beat_the_close():
    assert line_clv(book_line=214.5, closing_consensus_line=220.0) == pytest.approx(5.5)


def test_line_clv_negative_means_worse_than_close():
    assert line_clv(book_line=222.5, closing_consensus_line=214.5) == pytest.approx(-8.0)


def test_line_clv_none_without_closing_line():
    assert line_clv(book_line=214.5, closing_consensus_line=None) is None
