"""European games for the app's Build tab, and the morning run."""
import json
from datetime import date, datetime
from pathlib import Path

import pytest

from football_goals import builder, europe, run_report
from football_goals.leagues import EUROPE, LEAGUES
from football_goals.sources import espn, football_data

ON = date(2026, 12, 13)


def results(n=60):
    clubs = ["Dortmund", "Ein Frankfurt", "FC Koln", "Mainz"]
    return [{"date": "2026-12-06", "home": clubs[i % 4], "away": clubs[(i + 1 + i // 4 % 3) % 4], "fthg": 2, "ftag": 1, "hthg": 0, "htag": 0, "hc": 6, "ac": 5}
            for i in range(n)]


def event(home, away, ko="14:30", status="STATUS_SCHEDULED"):
    return {"id": "1", "home": home, "away": away, "kickoff": ko, "status": status}


@pytest.fixture
def germany(monkeypatch):
    """Only the Bundesliga has games; returns ESPN's list for it, to fill in."""
    events = []
    monkeypatch.setattr(espn, "scoreboard", lambda slug, on: events if slug == "ger.1" else [])
    monkeypatch.setattr(football_data, "load_results", lambda code, on: (results(), {"latest_result": "2026-12-06"}))
    return events


def test_names_are_short_and_every_league_has_its_clubs():
    assert {lg.fd_code for lg in EUROPE} == set(europe.CLUBS)
    assert [europe.shown(n) for n in ("1. FC Heidenheim 1846", "TSG Hoffenheim", "AC Milan", "Paris FC", "FC Cologne", "Internazionale", "RB Leipzig")] == [
        "Heidenheim", "Hoffenheim", "AC Milan", "Paris FC", "Cologne", "Inter Milan", "RB Leipzig"]
    for clubs in europe.CLUBS.values():
        names = [europe.shown(n) for n in clubs.values()]
        assert len(set(names)) == len(names) and all(names)
    assert not {lg.name for lg in EUROPE} & {lg.name for lg in LEAGUES}


def test_the_app_and_the_relay_know_every_league():
    root = Path(__file__).parents[2]
    app, relay = ((root / p).read_text(encoding="utf-8") for p in ("nfl_prop_engine/site/tracker-core.js", "relay/spreadex.js"))
    for lg in EUROPE:
        assert f'"{lg.name}": "{lg.espn_slug}"' in app, lg.name      # so its bets are followed live
        assert f'"{lg.name}": /^' in relay, lg.name                   # and its games priced


def test_games_take_espns_list_and_football_datas_prices(germany):
    germany += [event("Eintracht Frankfurt", "FC Cologne", "16:30"), event("Borussia Dortmund", "Mainz", status="STATUS_POSTPONED")]
    listed = {"D1": [{"home": "Ein Frankfurt", "away": "FC Koln", "kickoff": "14:30", "over25": 1.6, "under25": 2.3, "result_prices": (1.9, 3.8, 3.9)}]}
    [g] = europe.games(ON, listed, 6)
    assert (g["league_name"], g["home"], g["away"], g["kickoff"]) == ("Bundesliga", "Eintracht Frankfurt", "Cologne", "16:30")
    assert g["build"]["market"]["H"] > 0.4 and g["build"]["form"]["C8.5"] > 0.4
    assert g["build"]["why"]["BY"].startswith("Eintracht Frankfurt ") and "Cologne" in g["build"]["why"]["BY"]


def test_without_espn_football_datas_list_will_do(monkeypatch, germany):
    def down(slug, on):
        raise RuntimeError("down")
    monkeypatch.setattr(espn, "scoreboard", down)
    [g] = europe.games(ON, {"D1": [{"home": "Dortmund", "away": "Mainz", "kickoff": "14:30"}]}, 6)
    assert (g["home"], g["away"]) == ("Borussia Dortmund", "Mainz")


def test_old_results_say_nothing_about_form_and_a_failed_league_is_left_out(monkeypatch, germany):
    germany.append(event("Borussia Dortmund", "Mainz"))
    monkeypatch.setattr(football_data, "load_results", lambda code, on: (results(), {"latest_result": "2026-09-01"}))
    assert europe.games(ON, {}, 6)[0]["build"]["form"] == {}

    def broken(code, on):
        raise ValueError("no file")
    monkeypatch.setattr(football_data, "load_results", broken)
    assert europe.games(ON, {}, 6) == []


def test_the_app_can_tell_them_apart():
    row = {"league_name": "Serie A", "home": "Roma", "away": "Lazio", "kickoff": "19:45", "build": {"form": {}, "market": {}, "why": {}}}
    report = {"date": ON, "build": [{**row, "league_name": "Championship"}], "europe": [row], "accas": {"o15": {"legs": [], "reserves": []}}}
    uk, eu = builder.feed(report, lambda n: n)["games"]
    assert "eu" not in uk and eu["eu"] == 1


@pytest.fixture
def early(monkeypatch, tmp_path):
    """The morning run with everything it would fetch replaced. Returns (what it did, today.json)."""
    def go(uk=0, build=0, abroad=0, have=None):
        calls = []
        monkeypatch.setattr(run_report, "uk_now", lambda: datetime(2026, 12, 13, 7, 47))
        monkeypatch.setattr(run_report, "is_matchday", lambda day, now, down: uk >= run_report.MATCHDAY)
        monkeypatch.setattr(run_report, "run", lambda on, cfg, record=True: calls.append(record) or {"build": [1] * build, "europe": [1] * abroad})
        monkeypatch.setattr(builder, "write", lambda report, short, path: path.write_text('{"date": "2026-12-13"}'))
        path = tmp_path / "today.json"
        path.unlink(missing_ok=True)
        if have:
            path.write_text(json.dumps({"date": have}))
        what = run_report.morning({}, tmp_path)
        assert True not in calls                       # it never records or locks anything itself
        return what, path.read_text() if path.exists() else None
    return go


def test_the_morning_run_does_no_more_than_the_day_needs(early):
    assert early(uk=30)[0] == "report"
    assert early(uk=2, build=2, abroad=20) == ("picks", '{"date": "2026-12-13"}')
    assert early(uk=1, build=1, abroad=3) == ("", None)
    assert early(uk=2, build=2, abroad=20, have="2026-12-12")[0] == "picks"


def test_picks_for_a_later_day_are_left_alone(early):
    assert early(uk=2, build=2, abroad=20, have="2026-12-19") == ("", '{"date": "2026-12-19"}')
