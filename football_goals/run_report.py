"""Weekly football goals report.

    python -m football_goals.run_report                 # next Saturday
    python -m football_goals.run_report --date 2026-10-03
    python -m football_goals.run_report --date next     # the next day with games
    python -m football_goals.run_report --date daily    # today or tomorrow, if there's enough on and it isn't done

Writes site/index.html (the phone report), site/today.json (for the app), site/report.csv, adds the
fixtures to data/history.csv, and prints a summary for the Actions page."""
from __future__ import annotations

import argparse
import copy
import json
import logging
import math
import os
import sys
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from pathlib import Path

import yaml

from . import builder, cups, europe, history, picks, ranking, render, scope
from .http_cache import FetchError
from .leagues import LEAGUES
from .names import best_match
from .sources import api_football, bbc, espn, football_data, livescore
from .stats import fixture_markets, league_rates, team_stats
from .validate import GP_OUTLIER, internal_checks, table_check

HERE = Path(__file__).parent
log = logging.getLogger("football_goals")
MATCHDAY = 6  # fewer games still to come than this isn't a day to build an accumulator from


def uk_now() -> datetime:
    return datetime.now(timezone.utc).astimezone(ZoneInfo("Europe/London"))


def uk_today() -> date:
    return uk_now().date()


def games_started(on: date, kickoffs) -> bool:
    """True once the report day's first match has kicked off (or the day has passed).
    After that the history must not be rewritten: tables update live and the
    accumulator legs recorded before kick-off are the ones that were bet."""
    now = uk_now()
    if on < now.date():
        return True
    if on > now.date():
        return False
    times = sorted(k for k in kickoffs if k and len(k) == 5)
    return now.strftime("%H:%M") >= (times[0] if times else "12:00")


def next_saturday(today: date) -> date:
    return today + timedelta(days=(5 - today.weekday()) % 7)


def is_matchday(day: date, now: datetime, down: set) -> bool:
    """At least MATCHDAY of the report's games still to kick off that day.
    `down` remembers feeds that failed, for when several days are asked about."""
    games = 0
    for lg in sorted(LEAGUES, key=lambda lg: not lg.espn_slug):   # ESPN's leagues first: usually enough on their own
        if games >= MATCHDAY or (not lg.espn_slug and "LiveScore" in down):
            break
        try:
            if lg.espn_slug:
                kos = [e["kickoff"] for e in espn.scoreboard(lg.espn_slug, day) if e["status"] not in espn.OFF_STATUSES]
            elif lg.regional or lg.livescore_stage:
                kos = [f["kickoff"] for f in livescore.fixtures_on(lg.regional or lg.livescore_stage, day)[0]]
            else:
                continue
        except Exception as e:  # noqa: BLE001 -- the other leagues can still settle it
            log.warning("%s: no fixture list for %s (%s)", lg.name, day, e)
            if not lg.espn_slug:
                down.add("LiveScore")   # one feed for all of these, so the rest would fail too
            continue
        games += sum(1 for ko in kos if day > now.date() or (ko and ko > now.strftime("%H:%M")))
    return games >= MATCHDAY


def next_matchday(now: datetime) -> date:
    """The first day, from today, with enough games to build from: what ↻ means.
    A lone Friday night game isn't enough, so it goes on to Saturday. Next
    Saturday if none turns up within a week."""
    down = set()
    for day in (now.date() + timedelta(days=i) for i in range(8)):
        if is_matchday(day, now, down):
            log.info("Next day with games: %s", day)
            return day
    return next_saturday(now.date())


def app_has(path: Path, now: datetime) -> tuple[date | None, bool]:
    """The day the app's picks are for at the moment, and whether any of its games are still to start."""
    try:
        feed = json.loads(path.read_text(encoding="utf-8"))
        return date.fromisoformat(feed["date"]), any((g.get("start") or 0) > now.timestamp() * 1000 for g in feed["games"])
    except (OSError, ValueError, KeyError):
        return None, False


def daily(cfg: dict, site: Path) -> tuple[str, date | None]:
    """What the daily run should do, and for which day. It's for the next day's games once today's
    have started, but GitHub can start it hours late, so it goes by what's done rather than the clock.
    "report" is a day with enough UK games; "picks" is one only cups or Europe make worth building from
    (the app's file is written here and the report left alone); "" is nothing to do."""
    now, today = uk_now(), uk_now().date()
    have, still_on = app_has(site / "today.json", now)
    if have and (have > today or (have == today and still_on)):
        log.info("The app already has picks for %s: left alone", have)
        return "", None
    for day in [today, today + timedelta(days=1)][have == today:]:
        if is_matchday(day, now, set()):
            return "report", day
        report = run(day, cfg, record=False)
        games = [r for r in report["build"] + report["cups"] + report["europe"] if day > today or r["kickoff"] > now.strftime("%H:%M")]
        if len(games) >= MATCHDAY:
            builder.write(report, render._short, site / "today.json")
            return "picks", day
        log.info("Not enough on %s to build from", day)
    return "", None


def report_date(asked: str | None) -> date:
    """A date, "next" (the next day with games), or nothing: the scheduled Friday run's next Saturday."""
    asked = (asked or "").strip()
    if asked == "next":
        return next_matchday(uk_now())
    return date.fromisoformat(asked) if asked else next_saturday(date.today())


def load_config() -> dict:
    return yaml.safe_load((HERE / "config.yaml").read_text())


def setup_logging() -> None:
    logging.basicConfig(level=logging.INFO, stream=sys.stdout,
                        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s", datefmt="%H:%M:%S")


def _espn_crosscheck(league, on, fixtures, clubs, notes, problems):
    """Use ESPN's fixture list to drop postponed games and catch any the
    fixtures file is missing. Returns (fixtures, postponed)."""
    events = espn.scoreboard(league.espn_slug, on)
    postponed, seen = [], set()
    by_pair = {(f["home"], f["away"]): f for f in fixtures}
    for ev in events:
        h, a = best_match(ev["home"], clubs), best_match(ev["away"], clubs)
        if not h or not a:
            problems.append(f"ESPN fixture '{ev['home']} v {ev['away']}' could not be matched to this league's clubs")
            continue
        seen.add((h, a))
        if ev["status"] in espn.OFF_STATUSES:
            postponed.append({"home": h, "away": a, "status": ev["status"].replace("STATUS_", "").title()})
            by_pair.pop((h, a), None)
        elif (h, a) in by_pair:
            by_pair[(h, a)]["kickoff"] = ev["kickoff"]  # ESPN gives an exact UK kick-off time
        else:
            by_pair[(h, a)] = {"home": h, "away": a, "kickoff": ev["kickoff"], "note": "listed by ESPN only"}
    for pair, f in by_pair.items():
        if pair not in seen and events:
            f["note"] = "not on ESPN's list - check it's still on"
    notes.append(f"fixtures cross-checked with ESPN ({len(events)} listed, {len(postponed)} postponed)")
    return list(by_pair.values()), postponed


def _livescore_crosscheck(league, on, fixtures, clubs, notes, problems):
    """Scottish League One/Two have no ESPN feed: LiveScore's day list fills
    the same role, adding games the fixtures file lacks (it sometimes has no
    Scottish fixtures at all) and dropping postponed ones."""
    fx, off = livescore.fixtures_on(league.livescore_stage, on)
    by_pair = {(f["home"], f["away"]): f for f in fixtures}
    postponed, seen = [], set()
    for ev, is_off in [(e, False) for e in fx] + [(e, True) for e in off]:
        h, a = best_match(ev["home"], clubs), best_match(ev["away"], clubs)
        if not h or not a:
            problems.append(f"LiveScore fixture '{ev['home']} v {ev['away']}' could not be matched to this league's clubs")
            continue
        seen.add((h, a))
        if is_off:
            postponed.append({"home": h, "away": a, "status": ev["status"]})
            by_pair.pop((h, a), None)
        elif (h, a) in by_pair:
            by_pair[(h, a)]["kickoff"] = by_pair[(h, a)].get("kickoff") or ev["kickoff"]
        else:
            by_pair[(h, a)] = {"home": h, "away": a, "kickoff": ev["kickoff"], "note": "listed by LiveScore only"}
    for pair, f in by_pair.items():
        if pair not in seen and (fx or off):
            f["note"] = "not on LiveScore's list - check it's still on"
    notes.append(f"fixtures cross-checked with LiveScore ({len(fx) + len(off)} listed, {len(postponed)} postponed)")
    return list(by_pair.values()), postponed


LIVESCORE_MIN_AGREEMENT = 0.97
_ls_check: dict = {}


def livescore_accuracy(on):
    """LiveScore v football-data.co.uk on the National League (both cover it),
    worked out once per run. Returns (problems, notes) for the regional leagues."""
    if on not in _ls_check:
        try:
            ref, _ = football_data.load_results("EC", on)
            agree, n, diffs = livescore.agreement_with(ref, on)
        except Exception as e:  # noqa: BLE001
            _ls_check[on] = ([f"could not measure LiveScore's accuracy against football-data.co.uk: {e}"], [])
        else:
            rate = agree / n if n else 0
            msg = (f"LiveScore accuracy check: {agree}/{n} National League results identical to football-data.co.uk "
                   f"(full-time and half-time)")
            if n < 20 or rate < LIVESCORE_MIN_AGREEMENT:
                _ls_check[on] = ([msg + (" - too few to trust" if n < 20 else " - below 97%") +
                                  (": " + "; ".join(diffs) if diffs else "")], [])
            else:
                _ls_check[on] = ([], [msg + (" - differences: " + "; ".join(diffs) if diffs else "")])
            log.info(msg)
    return _ls_check[on]


def load_regional(league, on, notes, problems):
    """National League North/South: LiveScore first, API-Football if LiveScore fails."""
    try:
        results, meta = livescore.load_results(league.regional, on)
        fixtures, postponed = livescore.fixtures_on(league.regional, on)
        p, n = livescore_accuracy(on)
        problems += p
        notes += n + ["results, fixtures and postponements from LiveScore (unofficial feed)"]
        return results, meta, fixtures, postponed
    except Exception as ls_err:  # noqa: BLE001
        log.warning("%s: LiveScore failed (%s); trying API-Football", league.name, ls_err)
        try:
            results, meta = api_football.load_results(league.regional, on)
            fixtures, postponed = api_football.fixtures_on(league.regional, on)
        except Exception as af_err:  # noqa: BLE001
            raise RuntimeError(f"LiveScore failed ({ls_err}); API-Football backup failed ({af_err})") from af_err
        notes.append("LiveScore unavailable, so results, fixtures and postponements came from API-Football")
        return results, meta, fixtures, postponed


def analyse_league(league, on, fd_fixtures, cfg):
    """Everything for one league. Raises if the league can't be loaded."""
    t = cfg["thresholds"]
    notes, problems, postponed = [], [], []
    if league.fd_code:
        results, meta = football_data.load_results(league.fd_code, on)
        fixtures = [dict(f) for f in fd_fixtures.get(league.fd_code, [])]
    else:
        results, meta, fixtures, postponed = load_regional(league, on, notes, problems)
    if not results:
        raise ValueError("no completed results found for this season")
    stats = team_stats(results)

    if league.espn_slug:
        try:
            fixtures, postponed = _espn_crosscheck(league, on, fixtures, set(stats), notes, problems)
        except FetchError as e:
            problems.append(f"could not cross-check fixtures with ESPN ({e}); postponements may be missed")
    elif league.fd_code and league.livescore_stage:
        try:
            fixtures, postponed = _livescore_crosscheck(league, on, fixtures, set(stats), notes, problems)
        except (FetchError, livescore.LiveScoreError) as e:
            notes.append(f"could not cross-check fixtures with LiveScore ({e}); relying on football-data.co.uk's list")
    elif league.fd_code:
        notes.append("no second fixture source for this league; postponements rely on football-data.co.uk's list")
    if not fixtures:
        notes.append("no league fixtures listed for this date by any source (e.g. a cup weekend)")

    p, n = internal_checks(league, results, stats, fixtures)
    problems += p
    notes += n
    table_ok = False
    try:
        table, source = None, None
        # An independent publisher's table, never the results source's own.
        if league.espn_slug:
            table, source = espn.standings(league.espn_slug), "ESPN"
        elif league.bbc_slug:
            table, source = bbc.table(league.bbc_slug), "BBC Sport"
        if table is None:
            notes.append("no published table available for an independent check")
        else:
            playing = frozenset(t for f in fixtures for t in (f["home"], f["away"])) if on <= uk_today() else frozenset()
            p, n = table_check(stats, table, source, playing)
            problems += p
            notes += n
            table_ok = not p
            if table_ok:
                # The published table shows the same odd games-played count, so it's
                # real (postponements, a late-admitted club), not a data error.
                for q in [q for q in problems if q.startswith(GP_OUTLIER)]:
                    problems.remove(q)
                    notes.append(q + f" - confirmed by the {source} table, so genuine, not a data error")
    except Exception as e:  # noqa: BLE001 -- a failed check is reported, not fatal
        problems.append(f"published-table check could not run: {e}")

    latest = meta.get("latest_result")
    if latest:
        age = (on - date.fromisoformat(latest)).days
        if age > cfg["data"]["max_results_age_days"]:
            msg = f"newest result is {age} days old ({latest})"
            if table_ok:
                notes.append(msg + " - fine: the published table agrees nothing has been missed (e.g. international break)")
            else:
                problems.append(msg + " and no published table could confirm it is up to date")

    lr = league_rates(results)
    home_avg = sum(int(m["fthg"]) for m in results) / len(results)
    away_avg = sum(int(m["ftag"]) for m in results) / len(results)
    season = builder.tally(results)
    rows = []
    for f in fixtures:
        h, a = stats.get(f["home"]), stats.get(f["away"])
        k = cfg.get("shrink_games") or {}
        o = fixture_markets(h, a, "o15", t["min_games"], lr.pct("o15"))
        o.update(ranking.form(h, a, home_avg, away_avg))   # picked on goals, not on how often they've gone over
        g = fixture_markets(h, a, "gibh", t["min_games"], lr.pct("gibh"), k.get("gibh", 0))
        flags = list(o["flags"])
        if f.get("note"):
            flags.append(f["note"])
        if problems:
            flags.append("data check failed - see top")
        rows.append({"league": league.key, "league_name": league.name, "home": f["home"], "away": f["away"],
                     "kickoff": f.get("kickoff") or "", "o15": o, "gibh": g, "flags": flags,
                     "new": ranking.rate(f, o["combined_pct"]),
                     "build": builder.chances(season, f, t["min_games"], trust_form=not problems), "priceable": bool(league.fd_code),
                     "low_games": bool(o["flags"]), "data_problem": bool(problems)})
    return {
        "league": league, "results": len(results), "teams": len(stats), "rows": rows, "postponed": postponed,
        "rates": {"o15": lr.pct("o15"), "gibh": lr.pct("gibh"), "gp": lr.gp},
        "meta": meta, "notes": notes, "problems": problems,
    }


ACCA = {  # market -> (config section, row/history tag, label)
    "o15": ("accumulator", "acca", "Over 1.5"),
    "gibh": ("gibh_accumulator", "gibh_acca", "goal in both halves"),
}


def build_acca(rows, cfg, market: str, odds_on: bool):
    section, tag, label = ACCA[market]
    a = cfg[section]
    min_pct = a["min_combined_pct"] / 100
    pool = [r for r in rows
            if r[market]["combined_pct"] is not None and r[market]["combined_pct"] >= min_pct
            and not r["data_problem"] and not (a["require_min_games"] and r["low_games"])]
    if market == "o15" and odds_on and cfg["odds"]["min_price"] > 1.0:  # prices exist for Over 1.5 only
        pool = [r for r in pool if r.get("price") and r["price"]["price"] > cfg["odds"]["min_price"]]
    pool.sort(key=lambda r: (r[market]["combined_pct"], r[market]["venue_pct"] or 0,
                             min(r[market]["home_gp"], r[market]["away_gp"])), reverse=True)
    n, lo, hi, nres = len(pool), a["min_legs"], a["max_legs"], a["reserves"]
    k = min(hi, n) if n >= lo else 0   # the picks come first, then the spares
    legs, reserves = pool[:k], pool[k:k + nres]
    below = []
    if k and len(reserves) < nres and a.get("fill_reserves_below_line", False):
        # Short of reserves: offer the best fixtures just under the bar, clearly marked,
        # so a leg the bookmaker won't take (e.g. priced too short for a boost) can still be swapped.
        under = [r for r in rows
                 if r[market]["combined_pct"] is not None and r[market]["combined_pct"] < min_pct
                 and not r["data_problem"] and not (a["require_min_games"] and r["low_games"])]
        if market == "o15" and odds_on and cfg["odds"]["min_price"] > 1.0:  # same price rule as the legs
            under = [r for r in under if r.get("price") and r["price"]["price"] > cfg["odds"]["min_price"]]
        under.sort(key=lambda r: (r[market]["combined_pct"], r[market]["venue_pct"] or 0,
                                  min(r[market]["home_gp"], r[market]["away_gp"])), reverse=True)
        below = under[:nres - len(reserves)]
    pct = a["min_combined_pct"]
    if k == 0:
        size = lo if lo == hi else f"{lo}-{hi}"
        msg = (f"Only {n} fixture{'s' if n != 1 else ''} qualif{'y' if n != 1 else 'ies'} "
               f"({label} combined {pct}%+, every team {cfg['thresholds']['min_games']}+ games, "
               f"data checks passed) - not enough for a {size}-fold. They are listed below as candidates.")
        legs, reserves = [], pool
    elif below:
        msg = f"The {k} games with the best form, then {len(reserves) + len(below)} spares."
    else:
        msg = f"The {k} games with the best form, then {len(reserves)} spare{'s' if len(reserves) != 1 else ''}."
    if 0 < k < hi:
        msg = f"Only {k} games qualify, not {hi}. " + msg
    for r in legs:
        r[tag] = "leg"
    for r in reserves:
        r[tag] = "reserve" if k else "candidate"
    for r in below:
        r[tag] = "below_line"
    return {"legs": legs, "reserves": reserves, "below_line": below, "message": msg, "pool": n,
            "note": (a.get("note") or "").strip(), "min_pct": pct}


TRIAL = "o15_new"  # the trial ranking's name in the picks lock


def build_trial(rows, cfg: dict, original: dict) -> dict | None:
    """The new ranking's Over 1.5 picks: as many legs as the original's, from the
    same games. Games likely to be priced too short for the boost are set aside."""
    t = cfg.get("ranking_trial") or {}
    k = len(original["legs"])
    if not t.get("enabled") or not k:
        return None
    a = cfg["accumulator"]
    pool = [r for r in rows if r.get("new") and not r["data_problem"] and not (a["require_min_games"] and r["low_games"])]
    pool.sort(key=lambda r: r["new"]["pct"], reverse=True)
    top = t.get("max_pct", 100) / 100
    short = [r for r in pool if r["new"]["pct"] >= top]
    pool = [r for r in pool if r["new"]["pct"] < top]
    legs, reserves = pool[:k], pool[k:k + a["reserves"]]
    for r in legs:
        r["new_acca"] = "leg"
    for r in reserves:
        r["new_acca"] = "reserve"
    priceable = [r for r in rows if r.get("priceable")]
    priced = sum((r.get("new") or {}).get("source") == "market" for r in priceable)
    # Most prices in? If not (an early run), these are a preview and aren't locked.
    ready = priced >= 0.8 * len(priceable)
    msg = (f"{len(legs)}-fold with {len(reserves)} reserves." if ready else
           f"Preview: bookmakers' prices are in for {priced} of {len(priceable)} games so far, so this will change.")
    return {"legs": legs, "reserves": reserves, "below_line": [], "message": msg, "too_short": short, "ready": ready}


TRACK_MIN = 30  # graded fixtures needed before the track record is used for the odds of a fold landing


def acca_chance(a: dict, df, cfg: dict, mk: str) -> dict | None:
    """Chance every leg lands: from the legs' own percentages, from how often
    fixtures rated as highly have landed so far, and for Over 1.5 from the bookmakers' prices."""
    legs = a["legs"]
    if not legs:
        return None
    model = 1.0
    for r in legs:
        model *= r[mk]["combined_pct"]
    out = {"legs": len(legs), "model": model}
    # Form picks the games, but prices tell a given game's chance better, so the odds of the lot landing
    # come from those (form where there are none). On 4,560 form-picked games since 2019: 78.5% said, 78.6% landed.
    if mk == "o15" and all(r.get("new") for r in legs):
        out["priced"] = math.prod(r["new"]["pct"] for r in legs)
    t = history.rated_at_least(df, cfg, mk, a["min_pct"])
    if t["n"] >= TRACK_MIN:
        rate = t["hits"] / t["n"]
        out.update(track=rate ** len(legs), rate=rate, n=t["n"], hits=t["hits"], since=t["since"])
    return out


def for_date(on: date, cfg: dict) -> dict:
    """The kick-off rule (3pm only) is for Saturdays. Midweek, the evening games
    are the card, so every kick-off time is in scope; league exclusions stay."""
    if on.weekday() == 5:
        return cfg
    cfg = copy.deepcopy(cfg)
    for m in (cfg.get("markets") or {}).values():
        if isinstance(m, dict):
            m["kickoffs"] = []
    return cfg


def run(on: date, cfg: dict, repick: bool = False, record: bool = True) -> dict:
    """The whole report. With record=False nothing is written down: no locked picks, no history."""
    every_day, cfg = cfg, for_date(on, cfg)   # past reports are judged by their own day's rule, not this one's
    log.info("Report for %s", on.isoformat())
    loaded, failed = [], []
    try:
        fd_fixtures, fx_meta = football_data.load_fixtures(on)
        log.info("fixtures.csv: %s", {k: len(v) for k, v in fd_fixtures.items()})
    except Exception as e:  # noqa: BLE001
        log.error("fixtures.csv failed: %s", e)
        fd_fixtures, fx_meta = {}, {"error": str(e)}

    for lg in LEAGUES:
        try:
            if lg.fd_code and "error" in fx_meta:
                raise RuntimeError(f"fixture list unavailable: {fx_meta['error']}")
            res = analyse_league(lg, on, fd_fixtures, cfg)
            loaded.append(res)
            log.info("%-22s %3d results, %2d clubs, %2d fixtures, %d postponed, %d problem(s)",
                     lg.name, res["results"], res["teams"], len(res["rows"]), len(res["postponed"]), len(res["problems"]))
            for p in res["problems"]:
                log.warning("%s: %s", lg.name, p)
        except Exception as e:  # noqa: BLE001 -- one league failing must not sink the report
            log.error("%s FAILED: %s", lg.name, e, exc_info=not isinstance(e, (FetchError, RuntimeError)))
            failed.append({"league": lg, "reason": str(e)})

    rows = [r for res in loaded for r in res["rows"]]
    odds_info = {"enabled": bool(cfg["odds"]["enabled"]), "priced_leagues": [], "unpriced_leagues": []}
    if odds_info["enabled"]:
        from .odds import over15_prices
        for res in loaded:
            lg = res["league"]
            if not res["rows"]:
                continue
            try:
                prices = over15_prices(lg, res["rows"], on, cfg["odds"]["bookmaker_region"]) if lg.odds_key else {}
            except Exception as e:  # noqa: BLE001
                log.warning("odds for %s failed: %s", lg.name, e)
                prices = {}
            for r in res["rows"]:
                r["price"] = prices.get((r["home"], r["away"]))
            (odds_info["priced_leagues"] if prices else odds_info["unpriced_leagues"]).append(lg.name)

    def market_rows(mk):
        keep = [r for r in rows if scope.in_scope(cfg, mk, r["league_name"], r["kickoff"])]
        log.info("%s: %d of %d fixtures in scope (%s)", mk, len(keep), len(rows), scope.describe(cfg, mk))
        return sorted(keep, key=lambda r: (r[mk]["combined_pct"] is not None, r[mk]["combined_pct"] or 0), reverse=True)
    o15, gibh = market_rows("o15"), market_rows("gibh")
    accas = {"o15": build_acca(o15, cfg, "o15", odds_info["enabled"]),
             "gibh": build_acca(gibh, cfg, "gibh", odds_info["enabled"])}
    started = games_started(on, [r["kickoff"] for r in rows])
    # Once published near the day, the picks stay put: people bet them, and a
    # later run (a delayed schedule, a tap of Update now) must not swap legs.
    lock = None if repick else picks.load(on)
    if lock:
        for mk, mrows in (("o15", o15), ("gibh", gibh)):
            if mk in lock:
                accas[mk] = picks.apply(mrows, mk, ACCA[mk][1], lock[mk], accas[mk], lock["locked_at"])
        log.info("Accumulators locked since %s: picks kept", lock["locked_at"])
    elif record and picks.should_lock(on, uk_today()) and not started:
        if picks.save(on, accas):
            log.info("Accumulators locked for %s", on.isoformat())
    trial = build_trial(o15, cfg, accas["o15"])
    if trial and lock and TRIAL in lock:
        trial = picks.apply(o15, "o15", "new_acca", lock[TRIAL], trial, lock[TRIAL]["locked_at"])
    elif record and trial and trial["ready"] and picks.should_lock(on, uk_today()) and not started:
        picks.add(on, TRIAL, trial)

    hist_rows = []
    for res in loaded:
        for r in res["rows"]:
            pct = lambda m, k: None if r[m][k] is None else round(100 * r[m][k], 1)  # noqa: E731
            hist_rows.append({
                "report_date": on.isoformat(), "league": r["league"], "home": r["home"], "away": r["away"],
                "league_name": r["league_name"], "kickoff": r["kickoff"],
                "o15_combined": pct("o15", "combined_pct"), "o15_form": history.FORM, "o15_venue": pct("o15", "venue_pct"),
                "o15_league_rate": round(100 * res["rates"]["o15"], 1),
                "gibh_combined": pct("gibh", "combined_pct"), "gibh_venue": pct("gibh", "venue_pct"),
                "gibh_league_rate": round(100 * res["rates"]["gibh"], 1),
                "acca": r.get("acca", ""), "gibh_acca": r.get("gibh_acca", ""), "price": (r.get("price") or {}).get("price"),
                "flags": "; ".join(r["flags"]),
                "o15_new": round(100 * r["new"]["pct"], 1) if r["new"] else None,
                "o15_new_source": r["new"]["source"] if r["new"] else "", "new_acca": r.get("new_acca", ""),
            })
    frozen = started and (history.load()["report_date"] == on.isoformat()).any()
    if frozen:
        log.warning("%s's games have started and are already recorded: history left as it was, so the legs "
                    "recorded before kick-off stand", on.isoformat())
    elif record:
        history.record_report(hist_rows, on.isoformat(), leagues={res["league"].key for res in loaded})

    hit_rates = history.hit_rates(cfg=every_day)
    for mk, a in accas.items():
        a["chance"] = acca_chance(a, history.load(), every_day, mk)
    return {
        "date": on, "generated": datetime.now(timezone.utc), "loaded": loaded, "failed": failed,
        "build": sorted(rows, key=lambda r: (r["kickoff"], r["home"])), "cups": cups.games(on),
        "europe": europe.games(on, fd_fixtures, cfg["thresholds"]["min_games"]), "o15": o15, "gibh": gibh, "accas": accas, "trial": trial, "odds": odds_info, "fixtures_meta": fx_meta,
        "postponed": [dict(p, league=res["league"].name) for res in loaded for p in res["postponed"]],
        "hit_rates": hit_rates, "config": cfg, "fixtures_total": len(rows), "history_frozen": frozen,
        "results_html": render.results_section(history.load(), hit_rates, every_day),
    }


def main(argv=None) -> int:
    setup_logging()
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--date", help="YYYY-MM-DD, next for the next day with games, or daily for today or tomorrow if there's enough on (default: next Saturday, or today if it's Saturday)")
    ap.add_argument("--repick", action="store_true",
                    help="choose the accumulators afresh even if this date's picks are locked")
    args = ap.parse_args(argv)
    site = HERE / "site"
    site.mkdir(exist_ok=True)
    if args.date == "daily":
        what, day = daily(load_config(), site)
        if os.environ.get("GITHUB_OUTPUT"):
            with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as fh:
                fh.write(f"made={what or 'nothing'}\n")
        if what != "report":
            return 0
        args.date = day.isoformat()
    on = report_date(args.date)
    report = run(on, load_config(), repick=args.repick)
    (site / "index.html").write_text(render.html(report), encoding="utf-8")
    builder.write(report, render._short, site / "today.json")  # for the app's Today and Build tabs
    render.csv(report, site / "report.csv")
    (site / "results.html").write_text(render.REDIRECT, encoding="utf-8")  # old bookmarks
    md = render.markdown_summary(report)
    print("\n" + md)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as fh:
            fh.write(md)
    log.info("Wrote %s and report.csv", site / "index.html")
    return 0 if report["loaded"] else 1


if __name__ == "__main__":
    sys.exit(main())
