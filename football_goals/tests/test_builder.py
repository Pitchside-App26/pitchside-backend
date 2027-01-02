"""The Build a bet tab's chances and page data."""
import json
from datetime import date

import pytest

from football_goals import builder, run_report


def season(n=60, corners=True):
    """A league where Strong usually win, Weak usually lose, and the rest draw."""
    out = []
    clubs = ["Strong", "Weak", "Mid", "Plain"]
    for i in range(n):
        h, a = clubs[i % 4], clubs[(i + 1 + i // 4 % 3) % 4]
        fh, fa = (3 if h == "Strong" else 0 if h == "Weak" else 1), (2 if a == "Strong" else 0 if a == "Weak" else 1)
        out.append({"home": h, "away": a, "fthg": fh, "ftag": fa, "hthg": 0, "htag": 0,
                    "hc": 6 if corners else None, "ac": 5 if corners else None})
    return out


def test_form_favours_the_stronger_side_and_sides_add_up():
    f = builder.form_chances(builder.tally(season()), "Strong", "Weak", 6)
    assert f["H"] > 0.6 > 0.2 > f["A"]
    assert f["O2.5"] + f["U2.5"] == pytest.approx(1) and f["O2.5"] > f["O3.5"]
    assert f["C8.5"] > f["C9.5"] > f["C10.5"]


def test_no_form_when_theres_too_little_to_go_on():
    assert builder.form_chances(builder.tally(season(20)), "Strong", "Weak", 6) == {}      # league just started
    assert builder.form_chances(builder.tally(season()), "Strong", "New Club", 6) == {}
    f = builder.form_chances(builder.tally(season(corners=False)), "Strong", "Weak", 6)     # league without corner counts
    assert "H" in f and not any(k.startswith("C") for k in f)


def test_fair_takes_the_margin_off():
    p = builder.fair((1.85, 3.4, 4.5))
    assert sum(p) == pytest.approx(1) and p[0] < 1 / 1.85
    assert builder.fair((1.85, None, 4.5)) is None and builder.fair(None) is None and builder.fair((1.0, 3.0)) is None


def test_market_chances_agree_with_the_prices_they_come_from():
    m = builder.market_chances((1.85, 3.4, 4.5), (1.9, 1.9))
    assert m["H"] == pytest.approx(builder.fair((1.85, 3.4, 4.5))[0]) and m["O2.5"] == pytest.approx(0.5)
    assert 0.2 < m["O3.5"] < 0.35 and 0.45 < m["BY"] < 0.6
    # a hopeless mismatch has fewer goals for both than an even game with as many goals expected
    assert builder.market_chances((1.1, 9.0, 21.0), (1.9, 1.9))["BY"] < builder.market_chances((2.6, 3.3, 2.7), (1.9, 1.9))["BY"]
    assert builder.market_chances(None, (1.9, 1.9)) == {} and builder.market_chances((1.85, 3.4, 4.5), (None, None)) == {}


def test_the_low_score_correction_only_moves_chances_around():
    plain, moved = builder.outcomes(1.4, 1.1), builder.outcomes(1.4, 1.1, builder.LOW_SCORES)
    assert moved["O2.5"] == pytest.approx(plain["O2.5"]) and moved["BY"] > plain["BY"]


def test_reasons_count_the_right_games():
    t = builder.tally([dict(home="A", away="B", fthg=2, ftag=1, hthg=0, htag=0, hc=7, ac=3),
                       dict(home="B", away="A", fthg=0, ftag=0, hthg=0, htag=0, hc=4, ac=4)])
    w = builder.reasons(t, "A", "B")
    assert w["H"] == "A won 1 of 1 at home, B lost 1 of 1 away"
    assert w["O2.5"] == "A 1 of 2 games, B 1 of 2" and w["U2.5"] == "A 1 of 2 games, B 1 of 2" and w["BY"] == "A 1 of 2 games, B 1 of 2"
    assert w["C"] == "Corners a game: A 9.0, B 9.0"


def test_a_league_that_failed_its_checks_gets_no_form():
    got = builder.chances(builder.tally(season()), {"home": "Strong", "away": "Weak", "result_prices": (1.3, 5.0, 9.0), "over25": 1.6, "under25": 2.3}, 6,
                          trust_form=False)
    assert got["form"] == {} and got["why"] == {} and got["market"]["H"] > 0.7


def test_the_file_for_the_app(tmp_path):
    row = {"home": "Strong", "away": "Weak", "league_name": "League One", "kickoff": "15:00", "build": {"form": {}, "market": {}, "why": {}}}
    late, spare = {**row, "home": "Late", "kickoff": ""}, {**row, "home": "Spare"}
    acca = {"legs": [row], "reserves": [spare], "below_line": [late]}
    report = {"date": date(2026, 7, 4), "build": [row, late, spare], "accas": {"o15": acca}}
    builder.write(report, lambda n: "L1", tmp_path / "today.json")
    got = json.loads((tmp_path / "today.json").read_text(encoding="utf-8"))
    assert got["date"] == "2026-07-04" and got["games"][0]["short"] == "L1"
    assert got["games"][0]["start"] == 1783173600000 and got["games"][1]["start"] is None                # 3pm in British summer time
    assert got["over15"] == {"size": 1, "keys": ["2026-07-04|Strong|Weak", "2026-07-04|Spare|Weak", "2026-07-04|Late|Weak"]}
    # The form each game is ranked on goes too, unless it can't be trusted; a 12:30 on a Saturday is marked as not covered.
    cfg = run_report.load_config()
    form = {**row, "o15": {"combined_pct": 0.8954}}
    games = builder.feed({**report, "config": cfg, "build": [form, {**form, "kickoff": "12:30"}, {**form, "low_games": True}, {**form, "data_problem": True}]}, str)["games"]
    assert [(g.get("score"), g.get("off")) for g in games] == [(89.5, None), (89.5, 1), (None, None), (None, None)]
    none = builder.feed({**report, "accas": {"o15": {"legs": [], "reserves": [row]}}}, str)              # not enough games for an acca
    assert none["over15"] == {"size": 0, "keys": []}


def test_the_app_file_has_no_prices():
    """SpreadEx's prices mustn't be published, and nor are the bookmakers' averages."""
    t = builder.tally(season())
    game = builder.chances(t, {"home": "Strong", "away": "Weak", "result_prices": (1.3, 5.0, 9.0), "over25": 1.6, "under25": 2.3}, 6)
    assert set(game) == {"form", "market", "why"} and all(0 < p < 1 for k in ("form", "market") for p in game[k].values())
    assert game["why"]["O1.5"] == "3.2 and 1.5 goals a game"
