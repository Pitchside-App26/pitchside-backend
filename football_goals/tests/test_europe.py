"""European games for the app's Build tab, and the nightly run."""
import json
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from football_goals import builder, cups, europe, run_report
from football_goals.leagues import CUPS, EUROPE, LEAGUES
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
    for lg in EUROPE + CUPS:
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
    row = {"league_name": "Serie A", "marks": {"eu": 1}, "home": "Roma", "away": "Lazio", "kickoff": "19:45", "build": {"form": {}, "market": {}, "why": {}}}
    report = {"date": ON, "build": [{**row, "marks": {}, "league_name": "Championship"}], "europe": [row], "accas": {"o15": {"legs": [], "reserves": []}}}
    uk, eu = builder.feed(report, lambda n: n)["games"]
    assert "eu" not in uk and eu["eu"] == 1


def test_cup_games_have_no_form_and_the_uefa_ones_count_as_europes(monkeypatch):
    def board(slug, on):
        if slug == "eng.league_cup":
            raise RuntimeError("down")
        return {"eng.fa": [event("Wolverhampton Wanderers", "Boreham Wood", "15:00"), event("Barrow", "Leeds United", status="STATUS_POSTPONED")],
                "uefa.champions": [event("Paris Saint-Germain", "FC Copenhagen", "20:00")]}.get(slug, [])
    monkeypatch.setattr(espn, "scoreboard", board)
    rows = cups.games(ON)
    assert [(r["league_name"], r["home"], r["away"], r["marks"]) for r in rows] == [
        ("FA Cup", "Wolves", "Boreham Wood", {"cup": 1}), ("Champions League", "PSG", "Copenhagen", {"cup": 1, "eu": 1})]
    report = {"date": ON, "build": [], "cups": rows, "europe": [], "accas": {"o15": {"legs": [], "reserves": []}}}
    fa, ucl = builder.feed(report, lambda n: n)["games"]
    assert cups.CLUBS["Norwich City"] == "Norwich" and "Oxford City" not in cups.CLUBS   # that's not Oxford United
    assert len(set(cups.CLUBS.values())) == len(cups.CLUBS)
    assert (fa["cup"], "eu" in fa, fa["form"], fa["ko"]) == (1, False, {}, "15:00") and ucl["eu"] == 1


@pytest.fixture
def nightly(monkeypatch, tmp_path):
    """The daily run at a time on 13 December, with everything it would fetch replaced: how many UK
    and European games each day has. Returns (what to do, for which day) and today.json's date."""
    def go(at, uk=(0, 0), abroad=(0, 0), have=None, start=None):
        now = datetime.fromisoformat(f"2026-12-13T{at}").replace(tzinfo=ZoneInfo("Europe/London"))
        nth = lambda day: (day - now.date()).days  # noqa: E731
        monkeypatch.setattr(run_report, "uk_now", lambda: now)
        monkeypatch.setattr(run_report, "is_matchday", lambda day, now, down: uk[nth(day)] >= run_report.MATCHDAY)

        def run(on, cfg, record=True):
            assert record is False                       # it never records or locks anything itself
            return {"date": on, "build": [{"kickoff": "15:00"}] * uk[nth(on)], "cups": [], "europe": [{"kickoff": "19:45"}] * abroad[nth(on)]}
        monkeypatch.setattr(run_report, "run", run)
        monkeypatch.setattr(builder, "write", lambda report, short, path: path.write_text(json.dumps({"date": str(report["date"]), "games": []})))
        path = tmp_path / "today.json"
        path.unlink(missing_ok=True)
        if have:
            ms = datetime.fromisoformat(start).replace(tzinfo=ZoneInfo("Europe/London")).timestamp() * 1000 if start else None
            path.write_text(json.dumps({"date": have, "games": [{"start": ms}]}))
        what, day = run_report.daily({}, tmp_path)
        return what, str(day), json.loads(path.read_text())["date"] if path.exists() else None
    return go


TODAY, NEXT = "2026-12-13", "2026-12-14"


def test_the_nightly_run_is_for_the_next_day_once_todays_games_have_started(nightly):
    assert nightly("22:05", uk=(0, 30), have=TODAY, start=f"{TODAY}T20:15") == ("report", NEXT, TODAY)
    assert nightly("22:05", uk=(0, 2), abroad=(0, 20), have=TODAY, start=f"{TODAY}T20:15") == ("picks", NEXT, NEXT)
    assert nightly("22:05", uk=(0, 30), abroad=(0, 0), have="2026-12-11") == ("report", NEXT, "2026-12-11")
    assert nightly("22:05", uk=(1, 1), abroad=(0, 3), have=TODAY, start=f"{TODAY}T20:15") == ("", "None", TODAY)


def test_picks_still_in_use_are_left_alone(nightly):
    assert nightly("18:07", uk=(30, 30), have=TODAY, start=f"{TODAY}T20:15") == ("", "None", TODAY)      # it ran on time
    assert nightly("15:45", uk=(30, 30), have=TODAY, start=f"{TODAY}T17:30") == ("", "None", TODAY)      # the morning one, late
    assert nightly("22:05", uk=(30, 30), have="2026-12-19") == ("", "None", "2026-12-19")


def test_a_night_that_was_missed_is_made_up_in_the_morning(nightly):
    assert nightly("07:50", uk=(30, 0), have="2026-12-12", start="2026-12-12T15:00") == ("report", TODAY, "2026-12-12")
    assert nightly("07:50", uk=(2, 0), abroad=(20, 0)) == ("picks", TODAY, TODAY)
    assert nightly("21:00", uk=(2, 0), abroad=(20, 8)) == ("picks", NEXT, NEXT)                          # today's have all kicked off
