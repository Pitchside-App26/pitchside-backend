import re
import subprocess
import shutil

import pytest

from football_goals import betslip, run_report


def test_script_embeds_bookmakers_and_defaults():
    js = betslip.script(run_report.load_config())
    assert '"defaults": {"o15": "SpreadEx", "gibh": "Sky Bet"}' in js
    assert "BoyleSports" in js and "__CFG__" not in js


@pytest.mark.skipif(not shutil.which("node"), reason="node not installed")
def test_script_is_valid_javascript(tmp_path):
    """A stray quote once broke the whole slip; make the browser's parser check it."""
    js = re.sub(r"^<script>|</script>$", "", betslip.script(run_report.load_config()).strip())
    f = tmp_path / "s.js"
    f.write_text(js)
    r = subprocess.run(["node", "--check", str(f)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


@pytest.mark.skipif(not shutil.which("node"), reason="node not installed")
def test_other_page_scripts_are_valid_javascript(tmp_path):
    from football_goals import render, update_button
    for name, html in (("app", render.APP_JS), ("update", update_button.script())):
        js = html[html.index("<script>") + 8:html.rindex("</script>")]
        f = tmp_path / f"{name}.js"
        f.write_text(js)
        r = subprocess.run(["node", "--check", str(f)], capture_output=True, text=True)
        assert r.returncode == 0, (name, r.stderr)


RESTORE = """
const fs = require('fs'), stored = JSON.parse(process.argv[3]), els = {}, saved = [];
const el = id => els[id] = els[id] || {id, style:{}, dataset:{}, files:[], classList:{add(){},remove(){},toggle(){}}, appendChild(){}, append(){}, remove(){}, setAttribute(){}, querySelector(){return null},
  querySelectorAll(){return []}, addEventListener(){}, click(){ if (this.onclick) this.onclick(); }};
global.localStorage = {getItem: k => k in stored ? stored[k] : null, setItem: (k, v) => { stored[k] = String(v); }, removeItem: k => { delete stored[k]; }};
global.document = {getElementById: el, querySelector: () => null, querySelectorAll: () => [], createElement: () => el('made' + Object.keys(els).length), addEventListener(){}, body: el('body'), documentElement: el('html')};
global.window = global; global.location = {hash: '', href: ''}; global.addEventListener = () => {};
global.Blob = class { constructor(parts) { saved.push(parts.join('')); } };
URL.createObjectURL = () => 'blob:x'; URL.revokeObjectURL = () => {};
global.FileReader = class { readAsText(f) { this.result = f; if (this.onload) this.onload(); } };
eval(fs.readFileSync(process.argv[2], 'utf8'));
el('bets-backup').onclick();
const file = process.argv[4] || saved[0], input = el('bets-restore');
if (process.argv[5]) for (const k of Object.keys(stored)) delete stored[k];
input.files = [file];
const done = input.onchange({target: input});
Promise.resolve(done).then(() => setTimeout(() => console.log(JSON.stringify({backup: JSON.parse(saved[0]), stored, said: el('bets-backup-msg').textContent})), 20));
"""


def _backup(tmp_path, stored: dict, file: dict | None = None, new_phone: bool = False) -> dict:
    import json
    js = re.sub(r"^<script>|</script>$", "", betslip.script(run_report.load_config()).strip())
    (tmp_path / "slip.js").write_text(js)
    (tmp_path / "run.cjs").write_text(RESTORE)
    r = subprocess.run(["node", str(tmp_path / "run.cjs"), str(tmp_path / "slip.js"), json.dumps({k: json.dumps(v) for k, v in stored.items()}),
                        json.dumps(file) if file else "", "yes" if new_phone else ""], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    out = json.loads(r.stdout)
    return {**out, "stored": {k: json.loads(v) for k, v in out["stored"].items()}}


BETS = [{"id": "a", "date": "2026-12-26", "mk": "o15", "legs": [{"fx": "A v B"}], "stake": 1, "ret": 9},
        {"id": "b", "date": "2026-12-28", "mk": "build", "legs": [{"fx": "C v D"}], "stake": None, "ret": None}]
STAKES = {"app-1-1": {"stake": 2, "ret": 30}}
PICKS = {"2026-12-26": {"picks": [{"home": "A", "bet": "H", "price": "1/2", "result": "won"}]}}
RESULTS = {"goals-a": {"status": "won", "day": "20261226"}, "app-1-1": {"status": "lost", "day": "20261227"}}


@pytest.mark.skipif(not shutil.which("node"), reason="node not installed")
def test_a_backup_moves_everything_to_a_new_phone(tmp_path):
    out = _backup(tmp_path, {"goals-bets-v1": BETS, "my-stakes-v1": STAKES, "bet-results-v1": RESULTS, "suggested-v1": PICKS}, new_phone=True)
    assert out["stored"] == {"goals-bets-v1": BETS, "my-stakes-v1": STAKES, "bet-results-v1": RESULTS, "suggested-v1": PICKS}   # the one with no stake too
    assert out["said"].startswith("Restored 2 logged bets, 1 other stake and 2 results.")


@pytest.mark.skipif(not shutil.which("node"), reason="node not installed")
def test_restoring_never_replaces_what_is_there_and_old_files_still_work(tmp_path):
    here = {"goals-bets-v1": [{**BETS[0], "ret": 7}], "my-stakes-v1": {"app-1-1": {"stake": 3, "ret": 1}}, "bet-results-v1": {}}
    out = _backup(tmp_path, here, {"kind": "goals-bets", "version": 1, "bets": BETS})
    assert [(b["id"], b["ret"]) for b in out["stored"]["goals-bets-v1"]] == [("a", 7), ("b", None)]
    out = _backup(tmp_path, here, {"kind": "goals-bets", "version": 2, "bets": BETS[:1], "stakes": STAKES, "results": {"x": {"status": "?"}}})
    assert out["stored"]["my-stakes-v1"] == here["my-stakes-v1"] and out["stored"]["bet-results-v1"] == {}
    assert out["said"] == "Everything in that file is already here."
