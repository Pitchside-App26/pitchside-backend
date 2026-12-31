"""Brings bets uploaded on My bets into the results logs.

My bets keeps its uploads on the relay (relay/uploads.js) and shows them from
there. The reports read files in this repo, so before each report or grading
run the workflows call:

    python pull_uploads.py football   # prices, into football_goals/data/placed_legs.csv
    python pull_uploads.py nfl        # bets, into results_log.sqlite3

An upload's number is the second it was saved (1.8 billion or so), used where a
GitHub upload has its issue number. Running it again changes nothing unless the
bet was changed or removed on My bets. There's never a stake in what it reads.
"""
import json
import logging
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone

import price_log

logger = logging.getLogger(__name__)

RELAY = "https://pitchside-live.hello-pitchside.workers.dev/"
FIRST = 1_000_000_000       # below this it's a GitHub issue, or a hand-entered row
# The relay drops bets after 60 days. A younger one that's gone was removed by Dan.
REMOVED_WITHIN = 55 * 86400


ATTEMPTS = re.compile(r"\bpass(ing)? att(empt)?s?\b", re.IGNORECASE)   # uploaded before these were followed (31 Dec)


def fetch() -> list[dict]:
    # Cloudflare can turn away Python's default user agent.
    request = urllib.request.Request(f"{RELAY}?uploads=1", headers={"user-agent": "Mozilla/5.0 (compatible; results-log)"})
    with urllib.request.urlopen(request, timeout=30) as r:
        return json.load(r)["uploads"]


def _removed(logged, uploads: list[dict], now: float) -> list[int]:
    listed = {u["n"] for u in uploads}
    return sorted(n for n in logged if n >= FIRST and n not in listed and now - n < REMOVED_WITHIN)


def pull_football(uploads: list[dict], path: str | None = None, now: float | None = None) -> int:
    """Records every upload's football legs; returns how many."""
    legs = 0
    for u in sorted(uploads, key=lambda u: u["n"]):
        # An upload with no football legs clears any it had before it was changed.
        legs += price_log.record(u["n"], u["draft"], path, now=datetime.fromtimestamp(u["saved"] / 1000, timezone.utc))
    for n in _removed(price_log.issues(path), uploads, now or time.time()):
        price_log.record(n, {"slips": []}, path)
    return legs


def _nfl_slips(upload: dict, names: list[str] | None) -> list[dict]:
    from bet_slips import TEAM_MARKETS
    from match_players import match_name
    slips = [s for s in upload["draft"]["slips"] if s["sport"] == "nfl"]
    for slip in slips:
        for leg in slip["legs"]:
            leg["player"] = leg.get("player") or ""
            if leg["market"] == "other" and ATTEMPTS.search(leg.get("market_text") or ""):
                leg["market"] = "player_pass_attempts"
            if names and leg["player"] and leg["market"] not in TEAM_MARKETS:
                leg["player"] = match_name(leg["player"], names)[0] or leg["player"]
    return slips


def pull_nfl(uploads: list[dict], schedule, names: list[str] | None, db_path: str | None = None, now: float | None = None) -> int:
    """Logs every upload's NFL bets that aren't logged already; returns how many uploads changed."""
    import prop_bets_log as log
    kw = {"db_path": db_path} if db_path else {}
    week_of = {str(g.gameday).replace("-", ""): int(g.week) for g in schedule.itertuples()}
    logged, changed = log.logged_slips(FIRST, **kw), 0
    for u in uploads:
        slips = _nfl_slips(u, names)
        dates = [d for bet, slip in zip(u["bets"], u["draft"]["slips"]) if slip["sport"] == "nfl" for d in bet["dates"]]
        week = next((week_of[d] for d in sorted(dates) if d in week_of), None)
        if slips and week is None:
            logger.warning("Upload %s: no NFL week for %s, so it isn't logged.", u["n"], dates or "a bet with no game")
            continue
        if log.as_logged(slips, week) == logged.get(u["n"], []):
            continue
        try:
            log.replace_slips_for_issue(u["n"], week, slips, **kw)
            changed += 1
        except log.AlreadySettledError:
            logger.info("Upload %s was changed after it settled; the log keeps what was settled.", u["n"])
    for n in _removed(logged, uploads, now or time.time()):
        try:
            log.replace_slips_for_issue(n, 0, [], **kw)
            changed += 1
        except log.AlreadySettledError:
            pass
    return changed


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    uploads = fetch()
    logger.info("%d uploads on My bets", len(uploads))
    if sys.argv[1:] == ["football"]:
        logger.info("%d football legs recorded", pull_football(uploads))
    elif sys.argv[1:] == ["nfl"]:
        if not any(s["sport"] == "nfl" for u in uploads for s in u["draft"]["slips"]) and not _any_logged():
            return
        from bet_slip_bot import roster_names
        from config import get_current_nfl_season
        from fetch_schedule import load_schedule_seasons
        logger.info("%d NFL uploads logged or changed", pull_nfl(uploads, load_schedule_seasons([get_current_nfl_season()]), roster_names()))
    else:
        sys.exit(__doc__)


def _any_logged() -> bool:
    import prop_bets_log
    return bool(prop_bets_log.logged_slips(FIRST))


if __name__ == "__main__":
    main()
