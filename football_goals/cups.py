"""Cup games for the app's Build tab.

The clubs come from different leagues, so their results against others say little
about how they'd do against each other. These games carry no form and no chances
of their own: the app goes by SpreadEx's price alone, and marks them "No form".
Bets on them settle on 90 minutes, which is how the app follows them."""
from __future__ import annotations

import json
import logging
from datetime import date
from pathlib import Path

from .europe import shown
from .leagues import CUPS
from .sources import espn

log = logging.getLogger(__name__)
# ESPN's name for a UK league club -> the report's: "Norwich City" -> "Norwich". A fixed list, as matching by
# spelling took Oxford City for Oxford United. A club that isn't on it keeps ESPN's name.
CLUBS = json.loads((Path(__file__).parent / "cup_clubs.json").read_text(encoding="utf-8"))


def is_european(cup) -> bool:
    return cup.espn_slug.startswith("uefa.")


def games(on: date) -> list[dict]:
    """Every cup game on a date, in the shape builder.feed() takes."""
    rows = []
    for cup in CUPS:
        try:
            events = [e for e in espn.scoreboard(cup.espn_slug, on) if e["status"] not in espn.OFF_STATUSES]
        except Exception as e:  # noqa: BLE001 -- one cup missing isn't worth losing the picks over
            log.warning("%s left out: %s", cup.name, e)
            continue
        name = lambda club: CLUBS.get(club) or (shown(club) if is_european(cup) else club)  # noqa: E731
        rows += [{"league_name": cup.name, "home": name(e["home"]), "away": name(e["away"]), "kickoff": e["kickoff"],
                  "marks": {"cup": 1, **({"eu": 1} if is_european(cup) else {})}, "build": {"market": {}, "form": {}, "why": {}}} for e in events]
        if events:
            log.info("%-22s %2d games", cup.name, len(events))
    return sorted(rows, key=lambda r: (r["kickoff"], r["home"]))
