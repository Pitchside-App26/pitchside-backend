"""Writes what the relay needs to read a slip: relay/slip-prompt.js.

My bets reads screenshots through the Cloudflare relay (relay/uploads.js);
the GitHub upload reads them here (bet_slips.py). Both send Claude the same
rules, so they're kept in bet_slips.py only and copied across by running

    python export_reader.py

after changing them. A test fails if the copy is out of date.

The app can ask Dan about one leg at a time, so its version also has Claude
say which leg it wasn't sure of, and what the possible answers are.
"""
import copy
import json
import os

import bet_slips
from config import BET_SLIP

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "relay", "slip-prompt.js")
MAX_TOKENS = 16000
CHOICE_FIELDS = ["player", "team", "event", "match_date", "side", "line", "odds"]

QUESTIONS = """
Questions for the bettor, who checks every leg on their phone straight after this:
- question and choices are for a leg where something is blurred, cut off or could be read two ways. question is one short plain question about it ("Is this 1 or 2 fouls committed? It's blurred on the slip."). choices are the 2 to 4 possible readings: label is the button they tap ("1+"), field the leg field it sets, value what that field would hold ("0.5" for a 1+ line).
- In the leg's own field give the likelier reading if there is one, null if there isn't.
- For every other leg, question is "" and choices is []. Don't ask about anything that is clear on the slip, or about something the slip simply doesn't show, such as a missing date or league.
- Keep "unclear" for problems that aren't about one leg, such as a screenshot that seems to be missing.
"""


def reader() -> dict:
    schema = copy.deepcopy(bet_slips.RESPONSE_SCHEMA)
    leg = schema["properties"]["slips"]["items"]["properties"]["legs"]["items"]
    leg["properties"]["question"] = {"type": "string"}
    leg["properties"]["choices"] = {"type": "array", "items": {
        "type": "object",
        "properties": {"label": {"type": "string"}, "field": {"type": "string", "enum": CHOICE_FIELDS},
                       "value": {"type": "string"}},
        "required": ["label", "field", "value"],
        "additionalProperties": False,
    }}
    leg["required"] = [*leg["required"], "question", "choices"]
    return {"model": BET_SLIP["model"], "max_tokens": MAX_TOKENS, "system": bet_slips.SYSTEM_PROMPT + QUESTIONS,
            "output_config": {"format": {"type": "json_schema", "schema": schema}}}


def text() -> str:
    return ("// Made by nfl_prop_engine/export_reader.py from bet_slips.py. Don't edit it here.\n"
            f"export default {json.dumps(reader(), indent=1, ensure_ascii=False)};\n")


if __name__ == "__main__":
    with open(PATH, "w", encoding="utf-8") as f:
        f.write(text())
