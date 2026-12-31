"""European games for the app's Build tab: more to choose from on quiet days.

Results, half of the fixtures and the prices come from football-data.co.uk, like
the UK leagues; ESPN's list says what's on, when, and what's been called off.
Nothing here touches the report's tables, accumulators, history or track record.

Tested on 2023-24 to 2025-26 (10,879 games): the chances fitted on UK leagues hold
for wins and goals, but came out 3 points too high for corners, so those have
their own fit."""
from __future__ import annotations

import json
import logging
import re
from datetime import date, timedelta
from pathlib import Path

from . import builder
from .leagues import EUROPE
from .names import best_match
from .sources import espn, football_data

log = logging.getLogger(__name__)
# football-data's club names -> ESPN's, paired by their results rather than their spelling.
CLUBS = json.loads((Path(__file__).parent / "europe_clubs.json").read_text(encoding="utf-8"))
CORNER_FIT = {"8.5": (0.516, 2.230), "9.5": (0.033, 2.057), "10.5": (-0.427, 2.212)}
STALE = timedelta(days=45)  # longer than a winter break: the results file has stopped being updated
_EXTRA = re.compile(r"^(1\. )?(FC|SC|SV|TSV|TSG|SpVgg|VfL|VfB|AS|AJ|SSV|KAA|KV|KRC|KVC|RKC|US|SM|CD|UD|SD|CF|GD) (?=\w{4})"
                    r"|( (KSV|SC|FC|SK|1846|04|05|1899|Rotterdam))$")


SHOWN = {"Paris FC": "Paris FC", "Sparta Rotterdam": "Sparta Rotterdam", "Athletic Club": "Athletic Bilbao", "Internazionale": "Inter Milan",
         "Deportivo": "Deportivo La Coruna", "Karlsruher SC": "Karlsruhe", "Paris Saint-Germain": "PSG", "Sporting CP": "Sporting Lisbon"}


def shown(espn_name: str) -> str:
    """ESPN's name without the initials: "1. FC Heidenheim 1846" -> "Heidenheim"."""
    if espn_name in SHOWN:
        return SHOWN[espn_name]
    return _EXTRA.sub("", _EXTRA.sub("", espn_name))


def _fixtures(league, listed: list[dict], events: list[dict] | None, clubs: set) -> tuple[list[dict], dict]:
    """The day's games under football-data's names with its prices, and the name to show for each club.
    `events` is ESPN's list, or None if it couldn't be had: football-data's own will do."""
    names = {fd: shown(theirs) for fd, theirs in CLUBS[league.fd_code].items()}
    by_pair = {(f["home"], f["away"]): f for f in listed}
    if events is None:
        return list(by_pair.values()), names
    theirs = {v: k for k, v in CLUBS[league.fd_code].items()}
    out = []
    for ev in events:
        pair = tuple(theirs.get(n) if theirs.get(n) in clubs else best_match(n, clubs) for n in (ev["home"], ev["away"]))
        if ev["status"] in espn.OFF_STATUSES:
            continue
        if not all(pair):
            log.warning("%s: couldn't match %s v %s to its clubs", league.name, ev["home"], ev["away"])
            continue
        names.update({pair[0]: shown(ev["home"]), pair[1]: shown(ev["away"])})
        out.append({**by_pair.get(pair, {}), "home": pair[0], "away": pair[1], "kickoff": ev["kickoff"]})
    return out, names


def games(on: date, fd_fixtures: dict, min_games: int) -> list[dict]:
    """Every European game on a date with its chances, in the shape builder.feed() takes."""
    rows = []
    for league in EUROPE:
        try:
            listed = fd_fixtures.get(league.fd_code, [])
            try:
                events = espn.scoreboard(league.espn_slug, on)
            except Exception as e:  # noqa: BLE001
                log.warning("%s: no ESPN list for %s (%s)", league.name, on, e)
                events = None
            if not (listed if events is None else events):
                continue
            results, meta = football_data.load_results(league.fd_code, on)
            clubs = {m[side] for m in results for side in ("home", "away")}
            fixtures, names = _fixtures(league, listed, events, clubs)
            fresh = bool(results) and on - date.fromisoformat(meta["latest_result"]) <= STALE
            season = builder.tally([{**m, "home": names.get(m["home"], m["home"]), "away": names.get(m["away"], m["away"])} for m in results])
            for f in fixtures:
                f = {**f, "home": names.get(f["home"], f["home"]), "away": names.get(f["away"], f["away"])}
                rows.append({"league_name": league.name, "home": f["home"], "away": f["away"], "kickoff": f.get("kickoff") or "", "marks": {"eu": 1},
                             "build": builder.chances(season, f, min_games, trust_form=fresh, corner_fit=CORNER_FIT)})
            log.info("%-22s %3d results, %2d fixtures", league.name, len(results), len(fixtures))
        except Exception as e:  # noqa: BLE001 -- one league missing isn't worth losing the picks over
            log.warning("%s left out: %s", league.name, e)
    return sorted(rows, key=lambda r: (r["kickoff"], r["home"]))
