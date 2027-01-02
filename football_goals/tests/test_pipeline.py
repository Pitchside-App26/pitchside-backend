"""End-to-end run on fake data (no network): report, acca, history, grading."""
import random
from datetime import date
from html import unescape

import pandas as pd
import pytest

from football_goals import grade_results, history, render, run_report
from football_goals.sources import api_football, bbc, espn, football_data, livescore
from football_goals import run_report as rr

DAY = date(2026, 10, 3)


def _league_results(teams, rounds, seed):
    """Circle-method round robin, so no pairing repeats."""
    rnd = random.Random(seed)
    rows = []
    t = list(teams)
    for i in range(rounds):
        for j in range(len(t) // 2):
            h, a = (t[j], t[-1 - j]) if i % 2 == 0 else (t[-1 - j], t[j])
            ft = (rnd.randint(0, 3), rnd.randint(0, 2))
            ht = (rnd.randint(0, ft[0]), rnd.randint(0, ft[1]))
            rows.append({"date": f"2026-09-{i + 1:02d}", "home": h, "away": a,
                         "fthg": ft[0], "ftag": ft[1], "hthg": ht[0], "htag": ht[1]})
        t = [t[0]] + [t[-1]] + t[1:-1]
    return rows


@pytest.fixture
def fake(monkeypatch, tmp_path):
    from football_goals.leagues import LEAGUES
    data = {}
    for n, lg in enumerate(LEAGUES):
        teams = [f"{lg.key} Club {i}" for i in range(lg.teams)]
        data[lg.key] = (teams, _league_results(teams, 8, n))
    fd = {lg.fd_code: lg.key for lg in LEAGUES if lg.fd_code}

    def load_results(code, on):
        rows = [r for r in data[fd[code]][1] if r["date"] < on.isoformat()]
        return rows, {"source": "football-data.co.uk", "latest_result": max(r["date"] for r in rows), "last_modified": "x"}

    def load_fixtures(on):
        out = {}
        for code, key in fd.items():
            t = data[key][0]
            out[code] = [{"home": t[i], "away": t[i + 1], "kickoff": "12:30" if (code, i) == ("E3", 2) else "15:00"}
                         for i in range(0, len(t), 2)]
        return out, {}

    def scoreboard(slug, on):
        key = next(lg.key for lg in LEAGUES if lg.espn_slug == slug)
        t = data[key][0]
        evs = [{"id": "1", "home": t[0], "away": t[1], "status": "STATUS_POSTPONED", "kickoff": "15:00"}]
        return evs

    def standings(slug):
        return {}  # empty published table -> the league gets a data-check flag

    monkeypatch.setattr(football_data, "load_results", load_results)
    monkeypatch.setattr(football_data, "load_fixtures", load_fixtures)
    monkeypatch.setattr(espn, "scoreboard", scoreboard)
    monkeypatch.setattr(espn, "standings", standings)
    monkeypatch.setattr(bbc, "table", lambda slug: {})
    monkeypatch.setenv("API_FOOTBALL_KEY", "")
    region_key = {"north": "ENG6N", "south": "ENG6S"}

    def ls_results(region, on):
        rows = [r for r in data[region_key[region]][1] if r["date"] < on.isoformat()]
        return rows, {"source": "LiveScore", "latest_result": max(r["date"] for r in rows), "last_modified": None}

    def ls_fixtures(region, on):
        if region not in region_key:                     # Scottish League One/Two: the file's list stands
            return [], []
        t = data[region_key[region]][0]
        return [{"home": t[i], "away": t[i + 1], "kickoff": "15:00"} for i in range(2, len(t), 2)], \
               [{"home": t[0], "away": t[1], "status": "Postp."}]
    monkeypatch.setattr(livescore, "load_results", ls_results)
    monkeypatch.setattr(livescore, "fixtures_on", ls_fixtures)
    monkeypatch.setattr(livescore, "agreement_with", lambda ref, on: (130, 132, ["x"]))
    rr._ls_check.clear()
    monkeypatch.setattr(history, "HISTORY", tmp_path / "history.csv")
    from football_goals import picks
    monkeypatch.setattr(picks, "DIR", tmp_path / "picks")
    return data


def test_full_run_and_grade(fake, monkeypatch, tmp_path):
    cfg = run_report.load_config()
    rep = run_report.run(DAY, cfg)
    assert rep["failed"] == []
    assert {r["league"] for r in rep["o15"]} >= {"ENG6N", "ENG6S"}
    assert not {r["league"] for r in rep["gibh"]} & {"ENG6N", "ENG6S"}        # no GIBH market for these
    assert all(r["kickoff"] == "15:00" for r in rep["o15"] + rep["gibh"])
    assert rep["fixtures_total"] == len(rep["o15"]) + 1                          # the 12:30 game is out
    assert len(rep["postponed"]) == 9  # one per ESPN-covered league (ENG1-5, SCO1-2) + North + South
    north = next(res for res in rep["loaded"] if res["league"].key == "ENG6N")
    assert any("130/132" in n for n in north["notes"])
    # postponed fixtures are gone from the tables
    assert not any(r["home"].endswith("Club 0") and r["away"].endswith("Club 1") and r["league"] in
                   {"ENG1", "ENG2", "ENG3", "ENG4", "ENG5", "SCO1", "SCO2"} for r in rep["o15"])
    combs = [r["o15"]["combined_pct"] for r in rep["o15"]]
    assert combs == sorted(combs, reverse=True)
    html = render.html(rep)
    assert "Leagues not loaded" not in html and "National League North" in html
    for sec in ("id=sec-o15", "id=sec-gibh", "id=sec-results", "id=sec-info", "class=bnav"):
        assert sec in html, sec
    assert "GIBH accumulator" in html and "Over 1.5 accumulator" in html
    assert unescape(html).count("cancels SpreadEx's boost") == 1                                # Over 1.5 card only
    assert set(rep["accas"]) == {"o15", "gibh"}
    assert "data-wf='football-goals-report.yml'" in html and "data-wf='football-goals-results.yml'" in html
    assert "github_pat_" in html and "localStorage" in html and "ghp_" not in html
    render.csv(rep, tmp_path / "r.csv")
    assert len(pd.read_csv(tmp_path / "r.csv")) == len(rep["o15"]) + len(rep["gibh"])
    assert (tmp_path / "history.csv").exists()
    h = history.load()
    assert len(h) == rep["fixtures_total"] and set(h["status"]) == {"pending"}   # history keeps everything

    # Grade: pretend football-data now has the results for 3 Oct
    def load_results_after(code, on):
        rows = [{"date": DAY.isoformat(), "home": r["home"], "away": r["away"], "fthg": 1, "ftag": 1,
                 "hthg": 1, "htag": 0} for _, r in h.iterrows()]
        return rows, {}
    monkeypatch.setattr(football_data, "load_results", load_results_after)
    monkeypatch.setattr(livescore, "result_on", lambda region, on, h, a: {"fthg": 1, "ftag": 1, "hthg": 1, "htag": 0})
    counts = grade_results.grade(today=date(2026, 10, 4))
    assert counts["graded"] == len(h)
    g = history.load()
    assert set(g["status"]) == {"graded"}
    assert g["o15_hit"].astype(str).str.lower().eq("true").all()
    assert g["gibh_hit"].astype(str).str.lower().eq("true").all()
    hr = history.hit_rates()
    assert hr["markets"]["Over 1.5"]["overall"]["hit_pct"] == 100
    # the grading run swaps just the Results section of the published page
    fresh = render.results_section(g, hr, cfg)
    page = render.replace_results(html, fresh)
    assert fresh in page and "Postponed" in page and page.count(render.RESULTS_START) == 1
    assert "Track record" in fresh and "football-goals-results.yml" in fresh


def test_acca_sizes():
    cfg = run_report.load_config()

    def row(p):
        return {"o15": {"combined_pct": p, "venue_pct": p, "home_gp": 8, "away_gp": 8},
                "data_problem": False, "low_games": False}
    a = run_report.build_acca([row(0.9) for _ in range(35)], cfg, "o15", False)
    assert (len(a["legs"]), len(a["reserves"]), len(a["below_line"])) == (20, 10, 0)
    a = run_report.build_acca([row(0.9) for _ in range(18)], cfg, "o15", False)
    assert (len(a["legs"]), len(a["reserves"])) == (18, 0) and "Only 18 games qualify, not 20" in a["message"]
    assert "SpreadEx" in a["note"]
    a = run_report.build_acca([row(0.9) for _ in range(5)] + [row(0.5)], cfg, "o15", False)
    assert a["legs"] == [] and len(a["reserves"]) == 5 and "Only 5 fixtures qualify" in a["message"]


def test_reserves_topped_up_below_the_line():
    cfg = run_report.load_config()
    cfg["accumulator"]["min_combined_pct"] = 80                       # the numbers below assume an 80% bar

    def row(p, low=False):
        return {"o15": {"combined_pct": p, "venue_pct": p, "home_gp": 8, "away_gp": 8},
                "data_problem": False, "low_games": low}
    rows = [row(0.9) for _ in range(21)] + [row(0.79), row(0.6, low=True), row(0.78), row(0.5), row(0.77), row(0.76), row(0.4)]
    a = run_report.build_acca(rows, cfg, "o15", False)
    assert (len(a["legs"]), len(a["reserves"])) == (20, 1)
    # all there are, best first, skipping the team with too few games
    assert [r["o15"]["combined_pct"] for r in a["below_line"]] == [0.79, 0.78, 0.77, 0.76, 0.5, 0.4]
    assert all(r["acca"] == "below_line" for r in a["below_line"])
    assert a["message"] == "The 20 games with the best form, then 7 spares."
    cfg["accumulator"]["fill_reserves_below_line"] = False
    for r in rows:
        r.pop("acca", None)
    assert run_report.build_acca(rows, cfg, "o15", False)["below_line"] == []


def test_gibh_acca_uses_its_own_settings():
    cfg = run_report.load_config()
    cfg["gibh_accumulator"].update(min_legs=6, max_legs=8, min_combined_pct=65)   # the numbers below assume these

    def row(p):
        m = {"combined_pct": p, "venue_pct": p, "home_gp": 8, "away_gp": 8}
        return {"o15": dict(m, combined_pct=0.5), "gibh": m, "data_problem": False, "low_games": False}
    rows = [row(0.72) for _ in range(12)] + [row(0.60) for _ in range(5)]   # 60% is under the 65% cut
    a = run_report.build_acca(rows, cfg, "gibh", False)
    assert (len(a["legs"]), len(a["reserves"])) == (8, 2)
    assert all(r.get("gibh_acca") == "leg" for r in a["legs"]) and not any("acca" in r for r in rows)


def test_next_saturday():
    assert run_report.next_saturday(date(2026, 10, 2)) == date(2026, 10, 3)
    assert run_report.next_saturday(date(2026, 10, 3)) == date(2026, 10, 3)
    assert run_report.next_saturday(date(2026, 10, 4)) == date(2026, 10, 10)


def test_accumulator_markup_is_ready_for_a_checklist():
    """Each leg/reserve carries a stable fixture key and role, for a future tick-and-swap bet slip."""
    from datetime import datetime, timezone
    cfg = run_report.load_config()

    def row(h, p):
        m = {"combined_pct": p, "venue_pct": p, "home_pct": p, "away_pct": p, "home_gp": 8, "away_gp": 8, "flags": []}
        return {"home": h, "away": h + " B", "league_name": "League Two", "kickoff": "15:00", "o15": {**m, "goals": [(38, 41, 20), (24, 34, 20)]}, "gibh": m,
                "flags": [], "data_problem": False, "low_games": False}
    rows = [row(f"T{i}", 0.9 - i / 1000) for i in range(21)]
    rep = {"date": DAY, "config": cfg, "odds": {"enabled": False}, "o15": rows, "gibh": [],
           "accas": {"o15": run_report.build_acca(rows, cfg, "o15", False), "gibh": run_report.build_acca([], cfg, "gibh", False)}}
    out = render._acca(rep, "o15")
    assert out.count("data-role=leg ") == 20 and out.count("data-role=reserve ") == 1
    assert "data-key='2026-10-03|T0|T0 B'" in out
    assert "cancels SpreadEx's boost" in unescape(out)
    # Every game says what it's ranked on, and the list of them all says which ones are in.
    assert "<span>Form</span>" in out and out.count("4.0 and 2.9 goals a game") == 21 and "average number of goals" in out
    rows[5]["low_games"] = True
    every = render._fixture_list(rep, "o15")
    assert "T0 score 1.9 and concede 2.0. T0 B score 1.2 and concede 1.7" in every and "T0 7 of 8 games, T0 B 7 of 8" in every
    assert "<b>Pick 1</b>" in every and "<b>Pick 20</b>" in every and "<b>Spare 1</b>" in every


def test_second_run_keeps_the_locked_legs(fake, monkeypatch):
    monkeypatch.setattr(run_report, "uk_today", lambda: DAY)
    monkeypatch.setattr(run_report, "games_started", lambda on, k: False)
    monkeypatch.setattr(run_report, "table_check", lambda *a, **k: ([], []))   # fake data: checks pass
    cfg = run_report.load_config()
    cfg["data"]["max_results_age_days"] = 999
    cfg["accumulator"].update(min_combined_pct=0, require_min_games=False)
    first = run_report.run(DAY, cfg)
    legs = [(r["home"], r["away"]) for r in first["accas"]["o15"]["legs"]]
    assert legs
    cfg["accumulator"]["min_combined_pct"] = 100         # a re-run that would now pick nothing
    again = run_report.run(DAY, cfg)
    assert [(r["home"], r["away"]) for r in again["accas"]["o15"]["legs"]] == legs
    page = render.html(again)
    assert "locked" in page and "Chance all " in page and "Too few results yet" in page
    fresh = run_report.run(DAY, cfg, repick=True)
    assert fresh["accas"]["o15"].get("locked") is None and not fresh["accas"]["o15"]["legs"]
